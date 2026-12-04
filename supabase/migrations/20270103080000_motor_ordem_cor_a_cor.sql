-- ════════════════════════════════════════════════════════════════════════════
-- Motor de produção · ordem "cor a cor" (decisão do Leonardo, t391u).
--
-- Só troca funções. Nenhuma tabela, nenhum dado, nenhum backfill. Não liga
-- auto_motor_enabled nem urgent_release_without_material.
--
-- Ordem oficial (a mesma na Sequência, no Kanban e na agenda):
--   1. fixados (pin)
--   2. congelados (já apontaram o 1º setor) — posição congelada, NÃO se move
--   3. continuação da cor em andamento: itens ainda não iniciados da cor que o
--      chão está cortando agora, da 1ª semana de faturamento aberta (só os que
--      podem começar). É o "urgente entra depois da cor em andamento".
--   4. PV urgente (por semana de faturamento)
--   5. semana de faturamento (quem fatura antes, produz antes)
--   dentro de cada semana (ou do bloco urgente):
--   6. COR (nome canônico do item) → referência
--        · cor com algum item que pode começar vem antes de cor 100% bloqueada
--          (falta de material, cabedal no prestador ou solado): item bloqueado
--          não "segura" a cor, a próxima cor que pode começar sobe;
--        · dentro da cor, itens que podem começar vêm antes dos bloqueados;
--        · dentro da cor, complexo e simples se alternam por pares
--          (proporcional, como antes — mas só entre itens da MESMA cor);
--   7. desempate: avanço do PV (pares produzidos) → número do PV → criação
--   Montagem não para: se uma sequência do mesmo tipo (complexo ou simples)
--   passar de 2 dias de Montagem (2 × pares/dia do setor de montagem), o motor
--   traz o próximo item do OUTRO tipo (da mesma cor primeiro; se a cor só tem um
--   tipo, da próxima cor que pode começar) — só dentro da mesma semana.
--
-- "Bloqueado" lê o estado gravado pela última agenda (production_motor_state:
-- wait_reason / earliest_start). Esse estado não depende da ordem (é só chegada
-- de material, volta do prestador e solado), então não há ciclo.
--
-- Congelados: a chave antiga (urgente → semana → avanço → mescla por pares →
-- cor → ref) continua valendo só como desempate entre congelados de mesma
-- posição congelada, para NENHUM deles trocar de lugar.
--
-- Também: a Fila de Corte (list_corte_wip_for_sector) passa a seguir a ordem do
-- motor, e deixa de referenciar sale_order_items.technical_sheet_id (coluna que
-- não existe — a função falhava em produção).
-- ════════════════════════════════════════════════════════════════════════════

-- ─── 1. Regra pura de "Montagem não para" (sem acesso a tabela) ─────────────
-- Recebe a lista de um grupo (mesmo bloco de semana) JÁ na ordem natural
-- cor → mescla na cor, e devolve a mesma lista com os itens do outro tipo
-- trazidos para a frente só quando a sequência do mesmo tipo passou do limite.
CREATE OR REPLACE FUNCTION public.production_motor_reorder_group(
  p_keys uuid[],
  p_classes text[],
  p_pairs integer[],
  p_blocked boolean[],
  p_run_limit integer
)
RETURNS uuid[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $function$
DECLARE
  n int := COALESCE(array_length(p_keys, 1), 0);
  v_used boolean[] := ARRAY[]::boolean[];
  v_out uuid[] := ARRAY[]::uuid[];
  v_run_class text := NULL;
  v_run_pairs int := 0;
  v_i int;
  v_j int;
  v_pick int;
  v_step int;
BEGIN
  IF n = 0 THEN
    RETURN ARRAY[]::uuid[];
  END IF;

  FOR v_i IN 1..n LOOP
    v_used := v_used || false;
  END LOOP;

  FOR v_step IN 1..n LOOP
    v_pick := NULL;
    FOR v_i IN 1..n LOOP
      IF NOT v_used[v_i] THEN
        v_pick := v_i;
        EXIT;
      END IF;
    END LOOP;

    -- A sequência do mesmo tipo já passou do limite: traz o 1º item do outro
    -- tipo que pode começar (a ordem natural põe os da mesma cor na frente).
    IF v_run_class IS NOT NULL
       AND p_classes[v_pick] = v_run_class
       AND v_run_pairs >= GREATEST(COALESCE(p_run_limit, 0), 1) THEN
      FOR v_j IN (v_pick + 1)..n LOOP
        IF NOT v_used[v_j]
           AND p_classes[v_j] IS DISTINCT FROM v_run_class
           AND NOT COALESCE(p_blocked[v_j], false) THEN
          v_pick := v_j;
          EXIT;
        END IF;
      END LOOP;
    END IF;

    v_used[v_pick] := true;
    v_out := v_out || p_keys[v_pick];
    IF p_classes[v_pick] IS NOT DISTINCT FROM v_run_class THEN
      v_run_pairs := v_run_pairs + GREATEST(COALESCE(p_pairs[v_pick], 0), 0);
    ELSE
      v_run_class := p_classes[v_pick];
      v_run_pairs := GREATEST(COALESCE(p_pairs[v_pick], 0), 0);
    END IF;
  END LOOP;

  RETURN v_out;
END;
$function$;

COMMENT ON FUNCTION public.production_motor_reorder_group(uuid[], text[], integer[], boolean[], integer) IS
  'Montagem não para: dentro de um bloco de semana, quando a sequência do mesmo tipo (complexo/simples) passa de p_run_limit pares, traz o próximo item do outro tipo que pode começar. Função pura, sem acesso a tabela.';

-- ─── 2. Candidatos: linhas do motor + colunas da regra de cor ───────────────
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
           pv.order_number AS pv_number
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
           -- bloqueado = não pode começar: material faltando, cabedal no
           -- prestador (earliest_start futuro) ou solado faltando.
           COALESCE(
             s.wait_reason IS NOT NULL
             AND (s.wait_reason = 'aguardando_solado' OR s.earliest_start > public.br_today()),
             false
           ) AS blocked
      FROM leg l
      LEFT JOIN public.production_motor_state s ON s.order_key = l.order_key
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
    SELECT p.phase, p.billing_anchor, p.color_norm, bool_and(p.blocked) AS grp_blocked
      FROM ph p
     WHERE p.phase >= 2
     GROUP BY p.phase, p.billing_anchor, p.color_norm
  ),
  -- Mescla complexo/simples só DENTRO da cor (proporcional por pares).
  col AS (
    SELECT p.*, g.grp_blocked,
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
  'Linhas do motor com as colunas da regra cor a cor (fase, bloqueado, posição natural). Usada por production_motor_order(); não é para a tela.';

-- ─── 3. Ordem única: cor a cor dentro da semana de faturamento ──────────────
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
    -- 2 dias de Montagem (o setor-porta do motor) de um mesmo tipo, no máximo.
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
                    -- fixados/congelados: chave antiga, só para desempatar
                    CASE WHEN c.phase < 2 THEN CASE WHEN c.is_urgent THEN 0 ELSE 1 END END,
                    CASE WHEN c.phase < 2 THEN c.billing_anchor END NULLS LAST,
                    CASE WHEN c.phase < 2 THEN c.pv_progress END DESC,
                    CASE WHEN c.phase < 2 THEN c.legacy_key END NULLS LAST,
                    CASE WHEN c.phase < 2 THEN lower(btrim(COALESCE(c.color, ''))) END,
                    CASE WHEN c.phase < 2 THEN lower(btrim(COALESCE(c.reference_code, ''))) END,
                    -- demais: semana de faturamento → cor a cor (com Montagem não para)
                    CASE WHEN c.phase >= 2 THEN c.billing_anchor END NULLS LAST,
                    ord.part_pos,
                    c.created_at, c.order_key
         )::int AS motor_position
    FROM c
    LEFT JOIN o ord ON ord.order_key = c.order_key;
$function$;

COMMENT ON FUNCTION public.production_motor_order() IS
  'Ordem única do motor: pin → congelado → cor em andamento → urgente → semana de faturamento → COR → ref (complexo/simples se alternam dentro da cor; Montagem não para) → avanço/número do PV. Item bloqueado não segura a cor. Inclui item complexo ainda no prestador (is_virtual).';

-- ─── 4. Fila de Corte segue a ordem do motor ────────────────────────────────
CREATE OR REPLACE FUNCTION public.list_corte_wip_for_sector(p_sector text)
RETURNS TABLE(
  order_id uuid, order_number text, sale_order_id uuid, sale_order_number text,
  client_name text, reference_name text, color text, pairs numeric,
  stage_name text, stage_status text, is_ahead boolean, corte_unlocked boolean,
  all_cuts_done boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_kind text;
BEGIN
  IF NOT public.is_approved_user() THEN RAISE EXCEPTION 'Não autorizado'; END IF;
  v_kind := public.corte_cut_kind_from_stage(p_sector);
  IF v_kind IS NULL THEN
    v_kind := CASE trim(p_sector)
      WHEN 'Corte Cabedal' THEN 'cabedal'
      WHEN 'Corte Fibra' THEN 'fibra'
      WHEN 'Corte Palmilha' THEN 'fibra'
      WHEN 'Corte Forração' THEN 'forracao'
      ELSE NULL END;
  END IF;
  IF v_kind IS NULL THEN RAISE EXCEPTION 'Setor de corte inválido: %', p_sector; END IF;
  RETURN QUERY
  SELECT o.id, o.order_number::text, o.sale_order_id, so.order_number::text,
         coalesce(c.nome_fantasia, c.razao_social, so.client_name, '')::text,
         coalesce(ts.name, ts.code, '')::text,
         coalesce(soi.color, o.color, '')::text,
         coalesce(o.quantity, 0)::numeric,
         os.stage_name::text, os.status::text,
         coalesce(o.is_ahead_of_schedule, false),
         o.corte_ahead_unlocked_at IS NOT NULL,
         NOT EXISTS (
           SELECT 1 FROM public.order_stages os2
            WHERE os2.order_id = o.id AND public.corte_is_cutting_stage(os2.stage_name)
              AND os2.status IS DISTINCT FROM 'concluido'
         )
  FROM public.orders o
  JOIN public.order_stages os ON os.order_id = o.id
  LEFT JOIN public.sale_orders so ON so.id = o.sale_order_id
  LEFT JOIN public.clients c ON c.id = so.client_id
  LEFT JOIN public.sale_order_items soi ON soi.id = o.sale_order_item_id
  LEFT JOIN public.technical_sheets ts ON ts.id = COALESCE(soi.reference_id, o.reference_id)
  LEFT JOIN public.production_motor_order() mo ON mo.order_id = o.id
  WHERE o.status NOT IN ('Cancelada', 'Cancelado', 'Finalizado', 'Rascunho')
    AND public.corte_cut_kind_from_stage(os.stage_name) = v_kind
    AND os.status IS DISTINCT FROM 'concluido'
  ORDER BY mo.motor_position NULLS LAST, so.delivery_deadline NULLS LAST, o.order_number;
END; $function$;

COMMENT ON FUNCTION public.list_corte_wip_for_sector(text) IS
  'Fila de Corte do setor, na mesma ordem do motor (production_motor_order): quem não está na fila do motor vai para o fim, por prazo de entrega e número da OP.';

-- ─── 5. Permissões (mesmo padrão das funções do motor) ──────────────────────
REVOKE ALL ON FUNCTION public.production_motor_reorder_group(uuid[], text[], integer[], boolean[], integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.production_motor_candidates() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.production_motor_order() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.list_corte_wip_for_sector(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_motor_reorder_group(uuid[], text[], integer[], boolean[], integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.production_motor_candidates() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.production_motor_order() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_corte_wip_for_sector(text) TO authenticated, service_role;
