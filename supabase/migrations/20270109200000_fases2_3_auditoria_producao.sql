-- Fases 2 e 3 da auditoria de produção (23/12/2026).
-- Não aplica sozinha neste PR: o merge e o db push ficam para revisão.
-- Não mexe em PV-00249, PV-00251, LOTE-00004, OC-01396.
-- Não altera as flags do motor.
-- Não mexe na sequência de PV nem no contador FP.
-- Sem DELETE de histórico e sem backfill destrutivo.
--
-- Desempate na mesma semana (decisão do Leonardo, 23/12/2026):
-- mantém o agrupamento por cor e troca a ordem alfabética pela cor que
-- fecha faturamento antes. Regra SQL, dentro da mesma fase e da mesma
-- semana de faturamento:
--   1. cor com algum item liberado antes de cor 100% bloqueada;
--   2. cor em andamento;
--   3. menor COALESCE(sale_orders.delivery_deadline, billing_anchor)
--      dos itens daquela cor  (= data em que a cor fecha faturamento);
--   4. maior avanço do PV (production_sequence_close_score);
--   5. menor número de PV;
--   6. nome da cor, só para estabilidade.
-- Prioridade de cliente (A/B/C) NÃO entra.
-- OP sem solado reservado continua na regra da Fase 1.

-- ─── Bloqueio ao vivo ──────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.production_motor_live_blocked(
  p_order_id uuid,
  p_sale_order_item_id uuid,
  p_is_virtual boolean
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_gate jsonb;
  v_sole_short boolean := false;
  v_sole_confirmed boolean := false;
  v_sole_eta date;
BEGIN
  IF COALESCE(p_is_virtual, false) THEN
    RETURN EXISTS (
      SELECT 1
        FROM public.cabedal_prep_jobs j
       WHERE j.sale_order_item_id = p_sale_order_item_id
         AND j.pipeline_status IS DISTINCT FROM 'cancelled'
         AND j.pipeline_status IS DISTINCT FROM 'received_at_factory'
    );
  END IF;

  IF p_order_id IS NULL THEN
    RETURN false;
  END IF;

  -- OP que já apontou não é reordenada pelo bloqueio: a posição congelada manda.
  IF EXISTS (
    SELECT 1 FROM public.orders o
     WHERE o.id = p_order_id AND o.sequence_frozen_at IS NOT NULL
  ) THEN
    RETURN false;
  END IF;

  v_gate := public.check_order_material_gate(p_order_id);
  IF COALESCE((v_gate->>'ok')::boolean, true) IS NOT TRUE THEN
    RETURN true;
  END IF;

  -- Solado: falta sem data confirmada, ou data confirmada ainda no futuro.
  -- Sem solado reservado a OP não é tratada como liberada para a Solagem.
  -- Status vivos = reserved/partially_consumed (mesmo recorte de v_mrp_needs).
  SELECT EXISTS (
           SELECT 1
             FROM public.material_reservations mr
             JOIN public.products p ON p.id = mr.product_id
            WHERE mr.order_id = p_order_id
              AND mr.status IN ('reserved', 'partially_consumed')
              AND COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'
              AND COALESCE(p.quantity, 0) < GREATEST(
                    COALESCE(mr.quantity_reserved, 0) - COALESCE(mr.quantity_consumed, 0), 0)
         )
    INTO v_sole_short;

  SELECT MIN(po.promised_date)
    INTO v_sole_eta
    FROM public.purchase_orders po
    JOIN public.purchase_order_items poi ON poi.purchase_order_id = po.id
   WHERE poi.product_id IN (
           SELECT mr.product_id
             FROM public.material_reservations mr
            WHERE mr.order_id = p_order_id
              AND mr.status IN ('reserved', 'partially_consumed')
              AND COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'
         )
     AND po.promised_date IS NOT NULL
     AND po.promised_date >= CURRENT_DATE
     AND po.cancelled_at IS NULL
     AND po.received_at IS NULL
     AND GREATEST(COALESCE(poi.quantity, 0) - COALESCE(poi.received_quantity, 0), 0) > 0
     AND lower(COALESCE(po.status, '')) IN ('pending', 'approved', 'sent', 'parcial');

  v_sole_confirmed := v_sole_eta IS NOT NULL;

  IF v_sole_short AND (NOT v_sole_confirmed OR v_sole_eta > public.br_today()) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$function$;

REVOKE ALL ON FUNCTION public.production_motor_live_blocked(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_motor_live_blocked(uuid, uuid, boolean) TO authenticated, service_role;

COMMENT ON FUNCTION public.production_motor_live_blocked(uuid, uuid, boolean) IS
  'Bloqueio atual da OP para a ordem do motor. Não lê production_motor_state da execução anterior.';

-- ─── Congelamento: posição única, contígua e estável ────────────────────────
CREATE OR REPLACE FUNCTION public.normalize_frozen_sequence_positions()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_n integer := 0;
BEGIN
  -- Reescreve só sequence_frozen_position. Não apaga OP, PV, lote nem OC.
  -- PV-00249 e PV-00251 ficam de fora: a posição gravada neles não muda.
  WITH ranked AS (
    SELECT q.order_id,
           row_number() OVER (
             ORDER BY q.sequence_frozen_position NULLS LAST,
                      o.sequence_frozen_at NULLS LAST,
                      o.created_at,
                      o.id
           ) AS new_pos
      FROM public.production_queue q
      JOIN public.orders o ON o.id = q.order_id
      LEFT JOIN public.sale_orders so ON so.id = o.sale_order_id
     WHERE o.sequence_frozen_at IS NOT NULL
       AND o.deleted_at IS NULL
       AND COALESCE(so.order_number, '') NOT IN ('PV-00249', 'PV-00251')
  )
  UPDATE public.production_queue q
     SET sequence_frozen_position = ranked.new_pos
    FROM ranked
   WHERE q.order_id = ranked.order_id
     AND q.sequence_frozen_position IS DISTINCT FROM ranked.new_pos;

  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$function$;

REVOKE ALL ON FUNCTION public.normalize_frozen_sequence_positions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.normalize_frozen_sequence_positions() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tg_freeze_production_sequence_on_first_sector()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_stage text;
  v_is_first boolean := false;
  v_pos integer;
BEGIN
  IF NEW.quantity IS NULL OR NEW.quantity <= 0 OR NEW.order_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.orders o
     WHERE o.id = NEW.order_id
       AND o.sequence_frozen_at IS NOT NULL
  ) THEN
    RETURN NEW;
  END IF;

  v_stage := COALESCE(NEW.stage_name, '');
  v_is_first := lower(trim(v_stage)) IN (
    'corte cabedal',
    'corte forração', 'corte forracao',
    'corte fibra',
    'corte palmilha',
    'palmilha · fibra', 'palmilha · forração', 'palmilha · forracao',
    'palmilha - fibra', 'palmilha - forração'
  );

  IF NOT v_is_first THEN
    RETURN NEW;
  END IF;

  -- Próxima posição livre entre as já congeladas (não a posição viva da fila,
  -- que mistura OP ainda não iniciada e gera 5, 5, 6, 10).
  SELECT COALESCE(MAX(q.sequence_frozen_position), 0) + 1
    INTO v_pos
    FROM public.production_queue q
    JOIN public.orders o ON o.id = q.order_id
   WHERE o.sequence_frozen_at IS NOT NULL;

  UPDATE public.orders
     SET sequence_frozen_at = now(),
         updated_at = now()
   WHERE id = NEW.order_id
     AND sequence_frozen_at IS NULL;

  UPDATE public.production_queue
     SET sequence_frozen_position = v_pos
   WHERE order_id = NEW.order_id
     AND sequence_frozen_position IS NULL;

  PERFORM public.normalize_frozen_sequence_positions();
  RETURN NEW;
END;
$function$;

-- ─── Pin: trava somente a OP escolhida ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.pin_order_at(p_order_id uuid, p_target_position integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_k int;
  v_pin_count int;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Permission denied: usuário não aprovado';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM production_queue WHERE order_id = p_order_id) THEN
    RAISE EXCEPTION 'OP não está na fila do motor.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('pin_order_at'));

  SELECT count(*)::int INTO v_pin_count
    FROM production_queue
   WHERE pinned_position IS NOT NULL
     AND order_id <> p_order_id;

  v_k := LEAST(GREATEST(COALESCE(p_target_position, 1), 1), v_pin_count + 1);

  -- Abre espaço só entre as OPs JÁ pinadas. Não pina nenhuma outra OP.
  UPDATE production_queue
     SET pinned_position = pinned_position + 1,
         updated_at = now()
   WHERE pinned_position IS NOT NULL
     AND order_id <> p_order_id
     AND pinned_position >= v_k;

  UPDATE production_queue
     SET pinned_position = v_k,
         pinned_by = COALESCE(auth.uid(), pinned_by),
         pinned_at = now(),
         updated_at = now()
   WHERE order_id = p_order_id;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.pin_order_at(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pin_order_at(uuid, integer) TO authenticated, service_role;

COMMENT ON FUNCTION public.pin_order_at(uuid, integer) IS
  'Fixa somente a OP escolhida na posição pedida dentro do bloco de pins. Não arrasta outras OPs.';


DROP FUNCTION IF EXISTS public.production_motor_order();
DROP FUNCTION IF EXISTS public.production_motor_candidates();

CREATE OR REPLACE FUNCTION public.production_motor_candidates()
RETURNS TABLE(
  order_key uuid, order_id uuid, sale_order_id uuid, sale_order_item_id uuid,
  is_virtual boolean, item_class text, reference_id uuid, reference_code text,
  color text, pairs integer, due_date date, billing_anchor date, is_urgent boolean,
  pv_progress numeric, legacy_key numeric, color_key numeric, pinned_position integer,
  is_frozen boolean, frozen_position integer, pv_number text, created_at timestamptz,
  blocked boolean, phase integer, nat_pos integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH live AS (
    SELECT o.id AS order_key, o.id AS order_id, o.sale_order_id, o.sale_order_item_id,
           false AS is_virtual, o.reference_id, o.color,
           GREATEST(COALESCE(o.quantity, 0), 0)::int AS pairs,
           q.due_date, q.pinned_position, q.sequence_frozen_position,
           o.sequence_frozen_at, o.created_at
      FROM public.production_queue q
      JOIN public.orders o ON o.id = q.order_id
      LEFT JOIN public.sale_orders so ON so.id = o.sale_order_id
     WHERE o.deleted_at IS NULL
       AND (so.id IS NULL OR so.deleted_at IS NULL)
       AND COALESCE(o.status, '') NOT IN (
         'Cancelada', 'Cancelado', 'cancelled',
         'Finalizado', 'FINALIZADO', 'Finalizado s/ NF',
         'Concluída', 'Concluida', 'Concluído', 'Concluido', 'completed',
         'Faturado', 'Rascunho'
       )
       AND NOT EXISTS (
         SELECT 1 FROM public.sale_order_items qi
          WHERE qi.id = o.sale_order_item_id AND qi.production_excluded_at IS NOT NULL
       )
       AND NOT EXISTS (
         SELECT 1 FROM public.technical_sheets qs
          WHERE qs.id = o.reference_id AND qs.retired_at IS NOT NULL
       )
  ),
  virt AS (
    SELECT soi.id AS order_key, NULL::uuid AS order_id, so.id AS sale_order_id, soi.id AS sale_order_item_id,
           true AS is_virtual, soi.reference_id, soi.color,
           GREATEST(COALESCE(soi.quantity, 0), 0)::int AS pairs,
           COALESCE(so.delivery_deadline, public.cabedal_prep_billing_start(so.billing_week)) AS due_date,
           NULL::int AS pinned_position, NULL::int AS sequence_frozen_position,
           NULL::timestamptz AS sequence_frozen_at, soi.created_at
      FROM public.sale_order_items soi
      JOIN public.sale_orders so ON so.id = soi.sale_order_id
     WHERE so.deleted_at IS NULL
       AND so.status IN ('Aprovado', 'Em Produção')
       AND soi.production_excluded_at IS NULL
       AND COALESCE(soi.quantity, 0) > 0
       AND EXISTS (
         SELECT 1 FROM public.cabedal_prep_jobs j
          WHERE j.sale_order_item_id = soi.id AND j.pipeline_status <> 'cancelled'
       )
       AND cardinality(public.atelier_reference_street_sectors(soi.reference_id)) > 0
       AND NOT EXISTS (
         SELECT 1 FROM public.orders o
          WHERE o.sale_order_item_id = soi.id
            AND o.deleted_at IS NULL
            AND COALESCE(o.status, '') NOT IN ('Cancelada', 'Cancelado', 'cancelled')
       )
       AND NOT EXISTS (
         SELECT 1 FROM public.technical_sheets qs
          WHERE qs.id = soi.reference_id AND qs.retired_at IS NOT NULL
       )
  ),
  allr AS (
    SELECT * FROM live
    UNION ALL
    SELECT * FROM virt
  ),
  pv AS (
    SELECT so.id,
           so.order_number,
           so.delivery_deadline,
           COALESCE(public.cabedal_prep_billing_start(so.billing_week), so.delivery_deadline) AS anchor,
           (lower(btrim(COALESCE(so.order_type, ''))) = 'urgente') AS is_urgent,
           ROUND(public.production_sequence_close_score(so.id), 1) AS progress
      FROM public.sale_orders so
     WHERE so.id IN (SELECT DISTINCT a.sale_order_id FROM allr a WHERE a.sale_order_id IS NOT NULL)
  ),
  enr AS (
    SELECT a.*,
           ts.code AS reference_code,
           ts.name AS reference_name,
           public.production_motor_item_class(a.reference_id) AS item_class,
           COALESCE(pv.anchor, a.due_date) AS billing_anchor,
           COALESCE(pv.is_urgent, false) AS is_urgent,
           COALESCE(pv.progress, 0) AS pv_progress,
           pv.order_number AS pv_number,
           pv.delivery_deadline
      FROM allr a
      LEFT JOIN pv ON pv.id = a.sale_order_id
      LEFT JOIN public.technical_sheets ts ON ts.id = a.reference_id
  ),
  -- Chave antiga (mescla por pares na semana inteira): só desempata CONGELADOS.
  leg AS (
    SELECT e.*,
           (SUM(e.pairs) OVER w - e.pairs / 2.0)
             / NULLIF(SUM(e.pairs) OVER (PARTITION BY e.billing_anchor, e.pv_progress, e.item_class), 0)
             AS legacy_key
      FROM enr e
    WINDOW w AS (
      PARTITION BY e.billing_anchor, e.pv_progress, e.item_class
      ORDER BY e.pv_number NULLS LAST, lower(btrim(COALESCE(e.color, ''))),
               lower(btrim(COALESCE(e.reference_code, ''))), e.created_at, e.order_key
      ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    )
  ),
  -- Cor em andamento: cor da OP que apontou por último num setor-raiz do chão
  -- (mesma lista do congelamento da sequência).
  cur AS (
    SELECT lower(btrim(COALESCE(l.color, ''))) AS color_norm
      FROM live l
      JOIN public.production_pointings pp ON pp.order_id = l.order_id
     WHERE COALESCE(pp.quantity, 0) > 0
       AND lower(btrim(COALESCE(pp.stage_name, ''))) IN (
         'corte cabedal', 'corte forração', 'corte forracao', 'corte fibra', 'corte palmilha',
         'palmilha · fibra', 'palmilha · forração', 'palmilha · forracao',
         'palmilha - fibra', 'palmilha - forração'
       )
     ORDER BY pp.created_at DESC, pp.id
     LIMIT 1
  ),
  base AS (
    SELECT l.*,
           lower(btrim(COALESCE(l.color, ''))) AS color_norm,
           -- referência: código; se o cadastro está sem código, o nome (como a Gestão mostra)
           lower(btrim(COALESCE(NULLIF(btrim(l.reference_code), ''), l.reference_name, ''))) AS ref_norm,
           (l.sequence_frozen_at IS NOT NULL) AS is_frozen,
           l.sequence_frozen_position AS frozen_position,
           -- Bloqueio AO VIVO (não o estado da execução anterior da agenda).
           public.production_motor_live_blocked(l.order_id, l.sale_order_item_id, l.is_virtual) AS blocked
      FROM leg l
  ),
  first_open AS (
    SELECT MIN(b.billing_anchor) AS anchor
      FROM base b
     WHERE b.pinned_position IS NULL AND NOT b.is_frozen AND NOT b.is_urgent
  ),
  ph AS (
    SELECT b.*,
           CASE
             WHEN b.pinned_position IS NOT NULL THEN 0
             WHEN b.is_frozen THEN 1
             WHEN NOT b.is_urgent AND NOT b.blocked
                  AND b.color_norm = (SELECT c.color_norm FROM cur c)
                  AND b.billing_anchor IS NOT DISTINCT FROM (SELECT f.anchor FROM first_open f) THEN 2
             WHEN b.is_urgent THEN 3
             ELSE 4
           END AS phase
      FROM base b
  ),
  grp AS (
    SELECT p.phase, p.billing_anchor, p.color_norm, bool_and(p.blocked) AS grp_blocked,
           -- Fechamento de faturamento da cor, dentro da mesma fase e semana:
           -- 1) menor data de entrega/faturamento dos PVs daquela cor;
           -- 2) maior avanço (PV mais perto de fechar);
           -- 3) menor número de PV.
           -- Prioridade de cliente NÃO entra.
           MIN(COALESCE(p.delivery_deadline, p.billing_anchor)) AS color_close_deadline,
           MAX(p.pv_progress) AS color_close_progress,
           MIN(p.pv_number) AS color_close_pv
      FROM ph p
     WHERE p.phase >= 2
     GROUP BY p.phase, p.billing_anchor, p.color_norm
  ),
  -- Mescla complexo/simples só DENTRO da cor (proporcional por pares).
  col AS (
    SELECT p.*, g.grp_blocked, g.color_close_deadline, g.color_close_progress, g.color_close_pv,
           (SUM(p.pairs) OVER w - p.pairs / 2.0)
             / NULLIF(SUM(p.pairs) OVER (PARTITION BY p.phase, p.billing_anchor, p.color_norm, p.item_class), 0)
             AS color_key
      FROM ph p
      JOIN grp g ON g.phase = p.phase
               AND g.billing_anchor IS NOT DISTINCT FROM p.billing_anchor
               AND g.color_norm = p.color_norm
     WHERE p.phase >= 2
    WINDOW w AS (
      PARTITION BY p.phase, p.billing_anchor, p.color_norm, p.item_class
      ORDER BY p.blocked, p.ref_norm, p.pv_progress DESC, p.pv_number NULLS LAST, p.created_at, p.order_key
      ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    )
  ),
  nat AS (
    SELECT c.order_key,
           c.color_key,
           row_number() OVER (
             PARTITION BY c.phase, c.billing_anchor
             ORDER BY c.grp_blocked,
                      CASE WHEN c.color_norm = (SELECT cu.color_norm FROM cur cu) THEN 0 ELSE 1 END,
                      c.color_close_deadline NULLS LAST,
                      c.color_close_progress DESC NULLS LAST,
                      c.color_close_pv NULLS LAST,
                      c.color_norm,
                      c.blocked,
                      c.color_key,
                      c.ref_norm,
                      c.pv_progress DESC,
                      c.pv_number NULLS LAST,
                      c.created_at,
                      c.order_key
           )::int AS nat_pos
      FROM col c
  )
  SELECT p.order_key, p.order_id, p.sale_order_id, p.sale_order_item_id, p.is_virtual,
         p.item_class, p.reference_id, p.reference_code, p.color, p.pairs, p.due_date,
         p.billing_anchor, p.is_urgent, p.pv_progress, p.legacy_key, n.color_key,
         p.pinned_position, p.is_frozen, p.frozen_position, p.pv_number, p.created_at,
         p.blocked, p.phase, n.nat_pos
    FROM ph p
    LEFT JOIN nat n ON n.order_key = p.order_key;
$function$;

COMMENT ON FUNCTION public.production_motor_candidates() IS
  'Linhas do motor. Bloqueio ao vivo. Na mesma semana a cor segue a data em que fecha faturamento, sem prioridade de cliente.';

CREATE OR REPLACE FUNCTION public.production_motor_order()
RETURNS TABLE(
  order_key uuid, order_id uuid, sale_order_id uuid, sale_order_item_id uuid,
  is_virtual boolean, item_class text, reference_id uuid, reference_code text,
  color text, pairs integer, due_date date, billing_anchor date, is_urgent boolean,
  pv_progress numeric, interleave_key numeric, pinned_position integer,
  is_frozen boolean, motor_position integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH c AS (
    SELECT * FROM public.production_motor_candidates()
  ),
  lim AS (
    SELECT GREATEST(1, 2 * COALESCE((
             SELECT ss.daily_capacity_pairs
               FROM public.sector_settings ss
              WHERE ss.sector = COALESCE(
                      (SELECT s.motor_cabedal_gate_sector FROM public.atelier_settings s WHERE s.id = 1),
                      'Montagem')
           ), 600))::int AS run_limit
  ),
  g AS (
    SELECT c.phase, c.billing_anchor,
           public.production_motor_reorder_group(
             array_agg(c.order_key ORDER BY c.nat_pos),
             array_agg(c.item_class ORDER BY c.nat_pos),
             array_agg(c.pairs ORDER BY c.nat_pos),
             array_agg(c.blocked ORDER BY c.nat_pos),
             (SELECT l.run_limit FROM lim l)
           ) AS keys
      FROM c
     WHERE c.phase >= 2
     GROUP BY c.phase, c.billing_anchor
  ),
  o AS (
    SELECT g.phase, g.billing_anchor, u.k AS order_key, u.n AS part_pos
      FROM g
      CROSS JOIN LATERAL unnest(g.keys) WITH ORDINALITY AS u(k, n)
  )
  SELECT c.order_key, c.order_id, c.sale_order_id, c.sale_order_item_id, c.is_virtual,
         c.item_class, c.reference_id, c.reference_code, c.color, c.pairs, c.due_date,
         c.billing_anchor, c.is_urgent, c.pv_progress,
         COALESCE(c.color_key, c.legacy_key) AS interleave_key,
         c.pinned_position, c.is_frozen,
         row_number() OVER (
           ORDER BY (c.pinned_position IS NULL), c.pinned_position,
                    CASE WHEN c.is_frozen THEN 0 ELSE 1 END,
                    COALESCE(c.frozen_position, 2147483647),
                    c.phase,
                    CASE WHEN c.phase < 2 THEN CASE WHEN c.is_urgent THEN 0 ELSE 1 END END,
                    CASE WHEN c.phase < 2 THEN c.billing_anchor END NULLS LAST,
                    CASE WHEN c.phase < 2 THEN c.pv_progress END DESC,
                    CASE WHEN c.phase < 2 THEN c.legacy_key END NULLS LAST,
                    CASE WHEN c.phase < 2 THEN lower(btrim(COALESCE(c.color, ''))) END,
                    CASE WHEN c.phase < 2 THEN lower(btrim(COALESCE(c.reference_code, ''))) END,
                    CASE WHEN c.phase >= 2 THEN c.billing_anchor END NULLS LAST,
                    ord.part_pos,
                    c.created_at, c.order_key
         )::int AS motor_position
    FROM c
    LEFT JOIN o ord ON ord.order_key = c.order_key;
$function$;

COMMENT ON FUNCTION public.production_motor_order() IS
  'Ordem única: pin (só a OP fixada) → congelado → cor em andamento → urgente → semana → cor que fecha faturamento antes → ref. Sem prioridade de cliente.';

REVOKE ALL ON FUNCTION public.production_motor_candidates() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.production_motor_order() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_motor_candidates() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.production_motor_order() TO authenticated, service_role;

-- ─── Sequência: motivo legível da posição ───────────────────────────────────
DROP FUNCTION IF EXISTS public.list_production_sequence();
CREATE FUNCTION public.list_production_sequence()
RETURNS TABLE(
  order_id uuid, sale_order_id uuid, sale_order_item_id uuid, order_number text,
  color text, reference_code text, due_date date, pinned_position integer,
  close_score numeric, sequence_position integer, is_pinned boolean, is_frozen boolean,
  sequence_frozen_at timestamp with time zone, block_reason text,
  item_class text, billing_anchor date, is_urgent boolean,
  earliest_start date, wait_reason text, projected_completion date,
  position_reason text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    o.id AS order_id,
    o.sale_order_id,
    o.sale_order_item_id,
    o.order_number,
    o.color,
    ts.code AS reference_code,
    q.due_date,
    q.pinned_position,
    m.pv_progress AS close_score,
    row_number() OVER (ORDER BY m.motor_position)::integer AS sequence_position,
    (q.pinned_position IS NOT NULL) AS is_pinned,
    (o.sequence_frozen_at IS NOT NULL) AS is_frozen,
    o.sequence_frozen_at,
    CASE
      WHEN q.pinned_position IS NOT NULL THEN NULL
      WHEN public.cabedal_motor_is_enabled()
           AND h.status = 'aguardando_material' THEN 'Aguardando material'
      WHEN public.cabedal_motor_is_enabled()
           AND h.status = 'aguardando_cabedal'
           AND NOT public.cabedal_motor_corte_released(o.sale_order_item_id) THEN 'Aguardando cabedal'
      ELSE COALESCE(
        public.sale_order_item_factory_gate_block_reason(o.sale_order_item_id),
        CASE st.wait_reason
          WHEN 'aguardando_prestador' THEN 'Aguardando prestador · volta ' || to_char(st.cabedal_expected_return, 'DD/MM')
          WHEN 'aguardando_material' THEN 'Aguardando material · chega ' || to_char(st.material_eta, 'DD/MM')
          WHEN 'aguardando_solado' THEN 'Aguardando solado'
        END
      )
    END AS block_reason,
    m.item_class,
    m.billing_anchor,
    m.is_urgent,
    st.earliest_start,
    st.wait_reason,
    st.projected_completion,
    CASE
      WHEN q.pinned_position IS NOT NULL THEN
        'Fixada à mão na posição ' || q.pinned_position::text
      WHEN o.sequence_frozen_at IS NOT NULL THEN
        'Congelada na posição ' || COALESCE(q.sequence_frozen_position, 0)::text
      WHEN m.is_urgent THEN
        'PV urgente · semana ' || COALESCE(to_char(m.billing_anchor, 'DD/MM'), '—')
      WHEN public.production_motor_live_blocked(o.id, o.sale_order_item_id, false) THEN
        'Bloqueada agora · semana ' || COALESCE(to_char(m.billing_anchor, 'DD/MM'), '—')
          || ' · cor ' || COALESCE(o.color, '—')
      ELSE
        'Semana ' || COALESCE(to_char(m.billing_anchor, 'DD/MM'), '—')
          || ' · cor ' || COALESCE(o.color, '—')
          || ' fecha faturamento pela menor entrega da cor'
          || CASE WHEN m.pv_progress IS NOT NULL
               THEN ' · PV ' || round(m.pv_progress)::text || '% fechado'
               ELSE '' END
    END AS position_reason
  FROM public.production_motor_order() m
  JOIN public.production_queue q ON q.order_id = m.order_id
  JOIN public.orders o ON o.id = m.order_id
  LEFT JOIN public.sale_orders so ON so.id = o.sale_order_id
  LEFT JOIN public.technical_sheets ts ON ts.id = o.reference_id
  LEFT JOIN public.cabedal_motor_item_holds h ON h.sale_order_item_id = o.sale_order_item_id
  LEFT JOIN public.production_motor_state st ON st.order_key = o.id
  WHERE NOT m.is_virtual
    AND (so.id IS NULL OR so.deleted_at IS NULL)
    AND public.is_approved_user();
$function$;

REVOKE ALL ON FUNCTION public.list_production_sequence() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_production_sequence() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.recompute_production_schedule(
  p_triggered_by text DEFAULT 'manual'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_result jsonb;
BEGIN
  PERFORM public.normalize_frozen_sequence_positions();
  PERFORM set_config('app.skip_schedule_strap_enqueue', '1', true);
  v_result := public.recompute_production_schedule_impl_249(p_triggered_by);

  IF COALESCE(p_triggered_by, '') IS DISTINCT FROM 'apontamento' THEN
    PERFORM public.enqueue_sale_order_strap_demands(
      d.sale_order_id,
      'schedule_changed',
      md5(format(
        'production_schedule_recompute:%s:%s',
        pg_catalog.pg_current_xact_id()::text,
        d.sale_order_id::text
      ))::uuid
    )
    FROM (
      SELECT DISTINCT d.sale_order_id
        FROM public.sale_order_strap_demands d
        JOIN public.sale_orders so ON so.id = d.sale_order_id
       WHERE d.is_current
         AND so.deleted_at IS NULL
         AND so.status IN ('Aprovado', 'Em Produção')
    ) d;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.recompute_production_schedule(text) FROM PUBLIC, anon;

-- Corrige posições congeladas já gravadas (5, 5, 6, 10 → 1..n), sem mexer
-- nos PVs protegidos e sem apagar linha nenhuma.
SELECT public.normalize_frozen_sequence_positions();

-- ─── Reserva de material e de solado na ordem do motor ──────────────────────
DO $patch_reallocate$
DECLARE
  v_def text;
  v_old_asc text := 'ORDER BY public.billing_fortnight_start(public.resolve_billing_week_for_order(mr.sale_order_id)) NULLS LAST, public.atelier_inbound_cover_tier(mr.sale_order_id, mr.product_id) ASC, public.material_reservation_cover_priority(mr.sale_order_id, mr.order_id) ASC, mr.created_at ASC, mr.id ASC';
  v_new_asc text := 'ORDER BY COALESCE((SELECT mo.motor_position FROM public.production_motor_order() mo WHERE mo.order_id = mr.order_id LIMIT 1), 2147483647) ASC, public.billing_fortnight_start(public.resolve_billing_week_for_order(mr.sale_order_id)) NULLS LAST, public.atelier_inbound_cover_tier(mr.sale_order_id, mr.product_id) ASC, public.material_reservation_cover_priority(mr.sale_order_id, mr.order_id) ASC, mr.created_at ASC, mr.id ASC';
  v_old_desc text := 'ORDER BY public.billing_fortnight_start(public.resolve_billing_week_for_order(mr.sale_order_id)) DESC NULLS FIRST, public.atelier_inbound_cover_tier(mr.sale_order_id, mr.product_id) DESC, public.material_reservation_cover_priority(mr.sale_order_id, mr.order_id) DESC, mr.created_at DESC, mr.id DESC';
  v_new_desc text := 'ORDER BY COALESCE((SELECT mo.motor_position FROM public.production_motor_order() mo WHERE mo.order_id = mr.order_id LIMIT 1), 2147483647) DESC, public.billing_fortnight_start(public.resolve_billing_week_for_order(mr.sale_order_id)) DESC NULLS FIRST, public.atelier_inbound_cover_tier(mr.sale_order_id, mr.product_id) DESC, public.material_reservation_cover_priority(mr.sale_order_id, mr.order_id) DESC, mr.created_at DESC, mr.id DESC';
BEGIN
  SELECT pg_get_functiondef('public.reallocate_product_commitments(uuid, uuid)'::regprocedure) INTO v_def;
  IF v_def IS NULL THEN
    RAISE EXCEPTION 'reallocate_product_commitments não encontrada';
  END IF;
  IF position('production_motor_order()' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(v_old_asc IN v_def) = 0 OR position(v_old_desc IN v_def) = 0 THEN
    RAISE EXCEPTION 'reallocate: âncora de ORDER BY não encontrada';
  END IF;
  v_def := replace(v_def, v_old_asc, v_new_asc);
  v_def := replace(v_def, v_old_desc, v_new_desc);
  EXECUTE v_def;
END
$patch_reallocate$;

-- ─── Custódia: envio, retorno e ressalva ────────────────────────────────────
ALTER TABLE public.contractor_material_custody_movements
  ALTER COLUMN service_order_id DROP NOT NULL;
ALTER TABLE public.contractor_material_custody_movements
  ALTER COLUMN service_order_item_id DROP NOT NULL;

ALTER TABLE public.atelier_settings
  ADD COLUMN IF NOT EXISTS ressalva_auto_adjust_limit numeric;

COMMENT ON COLUMN public.atelier_settings.ressalva_auto_adjust_limit IS
  'Limite de ajuste automático da ressalva. NULL = Leonardo ainda não definiu; nenhum valor rígido bloqueia o código.';

CREATE OR REPLACE FUNCTION public.tg_custody_from_atelier_kit_movement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_type text;
  v_item uuid;
  v_cost numeric;
BEGIN
  v_type := CASE NEW.kind
    WHEN 'enviado' THEN 'sent'
    WHEN 'devolvido' THEN 'returned'
    WHEN 'ajuste' THEN 'adjusted'
    ELSE NULL
  END;
  IF v_type IS NULL THEN
    RETURN NEW;
  END IF;
  IF v_type = 'adjusted' AND COALESCE(NEW.created_by, auth.uid()) IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT soi.id INTO v_item
    FROM public.service_order_items soi
   WHERE soi.service_order_id = NEW.service_order_id
   ORDER BY soi.created_at, soi.id
   LIMIT 1;

  SELECT COALESCE(NULLIF(p.purchase_price, 0), p.unit_price, 0)
    INTO v_cost
    FROM public.products p
   WHERE p.id = NEW.product_id;

  INSERT INTO public.contractor_material_custody_movements (
    service_order_id, service_order_item_id, contractor_id, base_product_id,
    movement_type, quantity, base_unit_cost_snapshot, reason, approved_by,
    occurred_at, recorded_by, operation_type, idempotency_key, payload_hash, correlation_id
  ) VALUES (
    NEW.service_order_id,
    v_item,
    NEW.contractor_id,
    NEW.product_id,
    v_type,
    CASE WHEN v_type = 'adjusted' THEN NEW.quantity ELSE abs(NEW.quantity) END,
    COALESCE(v_cost, 0),
    COALESCE(NULLIF(btrim(NEW.reason), ''), CASE NEW.kind WHEN 'enviado' THEN 'envio' WHEN 'devolvido' THEN 'retorno' ELSE 'ressalva' END),
    CASE WHEN v_type = 'adjusted' THEN COALESCE(NEW.created_by, auth.uid()) ELSE NULL END,
    COALESCE(NEW.created_at, now()),
    NEW.created_by,
    'atelier_kit_' || NEW.kind,
    NEW.id::text,
    md5(NEW.id::text || NEW.kind || NEW.quantity::text),
    COALESCE(NEW.client_request_id, NEW.id)
  )
  ON CONFLICT (operation_type, idempotency_key) DO NOTHING;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_custody_from_atelier_kit_movement ON public.atelier_kit_movements;
CREATE TRIGGER trg_custody_from_atelier_kit_movement
  AFTER INSERT ON public.atelier_kit_movements
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_custody_from_atelier_kit_movement();

-- Ressalva: o limite fica em atelier_settings.ressalva_auto_adjust_limit.
-- NULL significa que Leonardo ainda não definiu o teto. Com NULL a ressalva
-- continua só registrando a falta, sem ajuste automático de estoque.
-- Quando o limite existir, o ajuste de kit (kind = ajuste) já entra na custódia
-- pelo gatilho de atelier_kit_movements, e o valor absoluto acima do limite
-- continua exigindo o fluxo manual de ajuste.

CREATE OR REPLACE FUNCTION public.list_contractor_custody_balances()
RETURNS TABLE(
  contractor_id uuid,
  contractor_name text,
  product_id uuid,
  product_name text,
  balance_in_custody numeric,
  last_movement_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT m.contractor_id,
         COALESCE(c.trade_name, c.name, '')::text,
         m.base_product_id,
         COALESCE(p.name, '')::text,
         SUM(CASE m.movement_type
               WHEN 'sent' THEN m.quantity
               WHEN 'adjusted' THEN m.quantity
               WHEN 'consumed' THEN -m.quantity
               WHEN 'returned' THEN -m.quantity
               WHEN 'lost' THEN -m.quantity
               ELSE 0
             END) AS balance_in_custody,
         MAX(m.occurred_at) AS last_movement_at
    FROM public.contractor_material_custody_movements m
    LEFT JOIN public.contractors c ON c.id = m.contractor_id
    LEFT JOIN public.products p ON p.id = m.base_product_id
   WHERE public.is_approved_user()
   GROUP BY m.contractor_id, c.trade_name, c.name, m.base_product_id, p.name
   HAVING SUM(CASE m.movement_type
               WHEN 'sent' THEN m.quantity
               WHEN 'adjusted' THEN m.quantity
               WHEN 'consumed' THEN -m.quantity
               WHEN 'returned' THEN -m.quantity
               WHEN 'lost' THEN -m.quantity
               ELSE 0
             END) <> 0
   ORDER BY 2, 4;
$function$;

REVOKE ALL ON FUNCTION public.list_contractor_custody_balances() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_contractor_custody_balances() TO authenticated, service_role;

-- ─── Onde é usado: todos os pontos da ficha ────────────────────────────────
CREATE OR REPLACE FUNCTION public.list_material_usage(
  p_product_id uuid DEFAULT NULL,
  p_group_id uuid DEFAULT NULL
)
RETURNS TABLE(
  source text,
  sheet_id uuid,
  sheet_code text,
  sheet_name text,
  detail text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH sheets AS (
    SELECT ts.*
      FROM public.technical_sheets ts
     WHERE ts.retired_at IS NULL
  )
  SELECT 'sheet_materials'::text, s.id, s.code, s.name,
         COALESCE(sm.part_name, 'BOM')
    FROM public.sheet_materials sm
    JOIN sheets s ON s.id = sm.sheet_id
   WHERE public.is_approved_user()
     AND (
       (p_product_id IS NOT NULL AND sm.product_id = p_product_id)
       OR (p_group_id IS NOT NULL AND sm.group_id = p_group_id)
     )
  UNION ALL
  SELECT 'cabedal', s.id, s.code, s.name, 'Cabedal'
    FROM sheets s
   WHERE (p_product_id IS NOT NULL AND s.upper_material_product_id = p_product_id)
      OR (p_group_id IS NOT NULL AND s.upper_material_group_id = p_group_id)
  UNION ALL
  SELECT 'forro', s.id, s.code, s.name, 'Forro do cabedal'
    FROM sheets s
   WHERE p_product_id IS NOT NULL AND s.lining_material_product_id = p_product_id
  UNION ALL
  SELECT 'palmilha', s.id, s.code, s.name, 'Palmilha'
    FROM sheets s
   WHERE p_product_id IS NOT NULL AND (
     s.insole_plate_product = p_product_id::text
     OR s.insole_material = (SELECT p.name FROM public.products p WHERE p.id = p_product_id)
   )
  UNION ALL
  SELECT 'solado', s.id, s.code, s.name, 'Solado da ficha'
    FROM sheets s
   WHERE (p_product_id IS NOT NULL AND s.primary_sole_id = p_product_id)
      OR (p_group_id IS NOT NULL AND s.sole_group_id = p_group_id)
  UNION ALL
  SELECT 'solado_cor', s.id, s.code, s.name, 'Solado por cor · ' || sc.product_color
    FROM public.technical_sheet_sole_colors sc
    JOIN sheets s ON s.id = sc.sheet_id
   WHERE (p_product_id IS NOT NULL AND sc.sole_product_id = p_product_id)
      OR (p_group_id IS NOT NULL AND sc.sole_group_id = p_group_id)
  UNION ALL
  SELECT 'tira_base', s.id, s.code, s.name, 'Napa-base da tira'
    FROM sheets s
   WHERE p_group_id IS NOT NULL AND s.strap_base_group_id = p_group_id
  UNION ALL
  SELECT 'componente_direto', s.id, s.code, s.name, 'Componente direto'
    FROM sheets s
   WHERE p_product_id IS NOT NULL
     AND s.direct_components @> jsonb_build_array(jsonb_build_object('product_id', p_product_id::text))
  UNION ALL
  SELECT 'variante', s.id, s.code, s.name, 'Variante ' || COALESCE(v.sku, v.material_name, '')
    FROM public.reference_material_variants v
    JOIN sheets s ON s.id = v.reference_id
   WHERE v.active
     AND (
       (p_product_id IS NOT NULL AND p_product_id IN (
          v.upper_material_product_id, v.lining_material_product_id,
          v.insole_material_product_id, v.sole_material_product_id
       ))
       OR (p_group_id IS NOT NULL AND p_group_id IN (
          v.upper_material_group_id, v.lining_material_group_id,
          v.insole_material_group_id, v.main_material_group_id
       ))
     )
  UNION ALL
  SELECT 'solado_spec', s.id, s.code, s.name, 'Spec do solado'
    FROM public.sole_technical_specs sp
    JOIN sheets s ON s.primary_sole_id = sp.sole_id OR s.sole_group_id IS NOT NULL
   WHERE p_product_id IS NOT NULL
     AND sp.sole_id = p_product_id
     AND (s.primary_sole_id = p_product_id OR s.sole_group_id = (SELECT p.group_id FROM public.products p WHERE p.id = p_product_id))
  UNION ALL
  SELECT 'item_padrao_solado', s.id, s.code, s.name, 'Item padrão do solado · ' || COALESCE(gi.role, '')
    FROM public.sole_group_standard_items gi
    JOIN sheets s ON s.sole_group_id = gi.sole_group_id
   WHERE p_product_id IS NOT NULL AND gi.material_product_id = p_product_id
  UNION ALL
  SELECT 'tira_acabada', s.id, s.code, s.name, 'Tira acabada'
    FROM public.artisanal_strap_variants av
    JOIN sheets s ON s.strap_base_group_id = av.base_group_id
   WHERE (p_product_id IS NOT NULL AND av.finished_product_id = p_product_id)
      OR (p_group_id IS NOT NULL AND av.base_group_id = p_group_id);
$function$;

REVOKE ALL ON FUNCTION public.list_material_usage(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_material_usage(uuid, uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.list_material_usage(uuid, uuid) IS
  'Onde é usado: lê sheet_materials, cabedal, forro, palmilha, solado, tiras, componentes diretos, variantes e itens padrão do solado.';

-- ─── Estoque futuro por data ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.list_future_stock_projection(p_days integer DEFAULT 28)
RETURNS TABLE(
  product_id uuid,
  product_name text,
  day date,
  physical_qty numeric,
  reserved_qty numeric,
  incoming_qty numeric,
  projected_qty numeric,
  purchase_multiple numeric,
  min_order_quantity numeric,
  box_multiple numeric,
  suggested_purchase_qty numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH days AS (
    SELECT d::date AS day
      FROM generate_series(public.br_today(), public.br_today() + GREATEST(COALESCE(p_days, 28), 1), interval '1 day') d
     WHERE public.is_business_day(d::date)
  ),
  mats AS (
    SELECT p.id, p.name, p.quantity,
           COALESCE(p.purchase_multiple, g.purchase_multiple, 1) AS purchase_multiple,
           COALESCE(p.min_order_quantity, 0) AS min_order_quantity,
           COALESCE(g.pairs_per_box_colmeia, 0) AS box_multiple
      FROM public.products p
      LEFT JOIN public.product_groups g ON g.id = p.group_id
     WHERE p.active IS DISTINCT FROM false
  ),
  reserved AS (
    SELECT mr.product_id,
           SUM(GREATEST(COALESCE(mr.quantity_reserved, 0) - COALESCE(mr.quantity_consumed, 0), 0)) AS qty
      FROM public.material_reservations mr
     WHERE mr.status IN ('reserved', 'partially_consumed')
     GROUP BY mr.product_id
  ),
  incoming AS (
    SELECT poi.product_id, po.promised_date AS day,
           SUM(GREATEST(COALESCE(poi.quantity, 0) - COALESCE(poi.received_quantity, 0), 0)) AS qty
      FROM public.purchase_order_items poi
      JOIN public.purchase_orders po ON po.id = poi.purchase_order_id
     WHERE po.promised_date IS NOT NULL
       AND po.promised_date >= public.br_today()
       AND po.cancelled_at IS NULL
       AND lower(COALESCE(po.status, '')) IN ('pending', 'approved', 'sent', 'parcial')
       AND GREATEST(COALESCE(poi.quantity, 0) - COALESCE(poi.received_quantity, 0), 0) > 0
     GROUP BY poi.product_id, po.promised_date
  )
  SELECT m.id, m.name, d.day,
         m.quantity,
         COALESCE(r.qty, 0),
         COALESCE((
           SELECT SUM(i.qty) FROM incoming i
            WHERE i.product_id = m.id AND i.day <= d.day
         ), 0),
         m.quantity - COALESCE(r.qty, 0) + COALESCE((
           SELECT SUM(i.qty) FROM incoming i
            WHERE i.product_id = m.id AND i.day <= d.day
         ), 0),
         m.purchase_multiple,
         m.min_order_quantity,
         m.box_multiple,
         CASE
           WHEN (m.quantity - COALESCE(r.qty, 0) + COALESCE((
             SELECT SUM(i.qty) FROM incoming i WHERE i.product_id = m.id AND i.day <= d.day
           ), 0)) >= 0 THEN 0
           ELSE GREATEST(
             m.min_order_quantity,
             CEIL(
               ABS(m.quantity - COALESCE(r.qty, 0) + COALESCE((
                 SELECT SUM(i.qty) FROM incoming i WHERE i.product_id = m.id AND i.day <= d.day
               ), 0))
               / NULLIF(GREATEST(m.purchase_multiple, 1), 0)
             ) * GREATEST(m.purchase_multiple, 1)
           )
         END
    FROM mats m
    CROSS JOIN days d
    LEFT JOIN reserved r ON r.product_id = m.id
   WHERE public.is_approved_user()
     AND (
       COALESCE(r.qty, 0) > 0
       OR EXISTS (SELECT 1 FROM incoming i WHERE i.product_id = m.id)
     );
$function$;

REVOKE ALL ON FUNCTION public.list_future_stock_projection(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_future_stock_projection(integer) TO authenticated, service_role;

COMMENT ON FUNCTION public.list_future_stock_projection(integer) IS
  'Estoque futuro por dia útil (feriados do banco). OC vencida não entra como chegada. Compra sugerida respeita mínimo, múltiplo e caixa. Capacidade diária continua em sector_settings.';

-- Nenhuma tabela nova. A chamada abaixo só se aplica quando nasce tabela;
-- fica registrada para o contrato da migration não depender de memória.
-- SELECT public.aplicar_bloqueio_operador_corte();
