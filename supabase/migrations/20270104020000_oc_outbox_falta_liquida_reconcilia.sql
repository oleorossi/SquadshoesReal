-- =============================================================================
-- OC automática: compra só a falta líquida e acompanha o PV      20270104020000
--
-- (b) A outbox comprava a NECESSIDADE TOTAL do PV sempre que havia falta (Q1):
--     OC-01342 960 para 321 faltando, OC-01302 4320/1724, OC-01304 3000/1000.
--     Agora compra só a falta líquida (estoque já alocado ao PV descontado),
--     arredondada pelo múltiplo de compra.
-- (c) Mover item entre PVs e (d) alterar a ficha depois da aprovação deixavam a
--     OC aprovada intacta e abriam alerta "reconciliação manual". Agora a OC
--     PRÓPRIA do PV, aprovada pelo sistema (dispensado) e ainda NÃO enviada /
--     exportada / recebida / segurada, sem edição humana (digest igual ao último
--     aplicado), acompanha a necessidade: entra, sai ou ajusta linha; sem
--     contribuinte, é cancelada. Continua aprovada (regra de 29/11).
--     Alteração de ficha também passa a reenfileirar a compra dos PVs abertos.
--
-- Segurança financeira: 'oc_auto_reconcile_since' é o corte de criação. Decisão
-- do Leonardo (05/12/2026): INCLUIR as OCs automáticas aprovadas já existentes,
-- então o corte nasce em 2000-01-01. Continuam valendo as salvaguardas: só OC
-- automática por PV aprovada pelo sistema (dispensado), sem PDF, exportação,
-- recebimento, aprovação humana ou hold, e com digest igual ao último aplicado.
-- Simulação (rollback): OC-01302 4320→1724 un, OC-01397 163,297→161,9 m e o
-- rascunho OC-01304 3000→1000 un; nenhum cancelamento.
-- Excedente de alçada nunca é aplicado sozinho: vira alerta.
-- OC-01313/OC-01314 e PV-00249/PV-00251 continuam fora.
-- =============================================================================

INSERT INTO public.system_settings(key, value, description, updated_at)
VALUES (
  'oc_auto_reconcile_since',
  to_jsonb('2000-01-01T00:00:00-03'::text),
  'OCs automáticas por PV criadas a partir desta data/hora (corte 2000-01-01: inclui as existentes) acompanham a necessidade do PV '
  'enquanto não forem enviadas (ficha alterada, item movido). 20270104020000.',
  now()
)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.oc_auto_reconcile_since()
RETURNS timestamptz
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_raw text;
BEGIN
  -- oc_outbox_reconcilia_aprovada_20270104020000
  SELECT s.value #>> '{}' INTO v_raw
    FROM public.system_settings s
   WHERE s.key = 'oc_auto_reconcile_since';
  RETURN COALESCE(NULLIF(btrim(COALESCE(v_raw, '')), '')::timestamptz, 'infinity'::timestamptz);
EXCEPTION WHEN OTHERS THEN
  RETURN 'infinity'::timestamptz;
END;
$fn$;

REVOKE ALL ON FUNCTION public.oc_auto_reconcile_since() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.oc_auto_reconcile_since() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.pv_purchase_order_is_system_reconcilable(
  p_purchase_order_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
  -- oc_outbox_reconcilia_aprovada_20270104020000
  SELECT EXISTS (
    SELECT 1
      FROM public.purchase_orders po
     WHERE po.id = p_purchase_order_id
       AND COALESCE(po.auto_generated, false)
       AND po.source_type = 'per_pv'
       AND po.idempotency_key LIKE 'auto_pv:outbox:supplier:%:pv:%'
       AND po.status = 'approved'
       AND po.approval_status = 'dispensado'
       AND po.approved_by IS NULL
       AND po.cancelled_at IS NULL
       AND po.exported_at IS NULL
       AND po.snapshot_locked_at IS NULL
       AND po.pdf_storage_path IS NULL
       AND NOT COALESCE(po.dispatch_hold, false)
       AND po.order_number <> ALL (ARRAY['OC-01313', 'OC-01314'])
       AND po.created_at >= public.oc_auto_reconcile_since()
       AND NOT EXISTS (
         SELECT 1 FROM public.purchase_order_items poi
          WHERE poi.purchase_order_id = po.id
            AND COALESCE(poi.received_quantity, 0) > 0
       )
       AND NOT EXISTS (
         SELECT 1 FROM public.purchase_order_approvals a
          WHERE a.purchase_order_id = po.id
       )
       AND public.sale_order_outbox_purchase_order_digest(po.id)
           IS NOT DISTINCT FROM public.pv_purchase_order_last_applied_digest(po.id)
  );
$fn$;

COMMENT ON FUNCTION public.pv_purchase_order_is_system_reconcilable(uuid) IS
  'OC própria de PV aprovada pelo sistema (dispensado), não enviada/exportada/recebida/segurada, '
  'sem edição humana e criada após oc_auto_reconcile_since: o sistema pode ajustá-la. 20270104020000.';

REVOKE ALL ON FUNCTION public.pv_purchase_order_is_system_reconcilable(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pv_purchase_order_is_system_reconcilable(uuid)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.pv_purchase_order_matches_payload(
  p_purchase_order_id uuid,
  p_items jsonb
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
  -- oc_outbox_reconcilia_aprovada_20270104020000: mesma quantidade por
  -- produto+cor nos dois sentidos (preço/estoque do payload não contam).
  WITH desired AS (
    SELECT (it.value ->> 'product_id')::uuid AS product_id,
           COALESCE(it.value ->> 'color', '') AS color,
           sum(COALESCE((it.value ->> 'quantity')::numeric, 0)) AS qty
      FROM jsonb_array_elements(
             CASE WHEN jsonb_typeof(p_items) = 'array' THEN p_items ELSE '[]'::jsonb END
           ) it(value)
     GROUP BY 1, 2
  ), current_items AS (
    SELECT poi.product_id, COALESCE(poi.color, '') AS color, sum(poi.quantity) AS qty
      FROM public.purchase_order_items poi
     WHERE poi.purchase_order_id = p_purchase_order_id
     GROUP BY 1, 2
  )
  SELECT NOT EXISTS (
    SELECT 1
      FROM desired d
      FULL JOIN current_items c
        ON c.product_id = d.product_id AND c.color = d.color
     WHERE abs(COALESCE(d.qty, 0) - COALESCE(c.qty, 0)) > 0.0001
  );
$fn$;

REVOKE ALL ON FUNCTION public.pv_purchase_order_matches_payload(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pv_purchase_order_matches_payload(uuid, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.reconcile_approved_pv_purchase_order(
  p_purchase_order_id uuid,
  p_sale_order_id uuid,
  p_order_version bigint
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_pvs uuid[];
  v_total numeric;
  v_desired_total numeric;
  v_digest text;
  v_note text;
BEGIN
  -- oc_outbox_reconcilia_aprovada_20270104020000
  IF NOT public.is_service_role_request_128() THEN
    RAISE EXCEPTION 'reconcile_approved_pv_purchase_order exige service_role'
      USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT e.sale_order_id), ARRAY[]::uuid[])
    INTO v_pvs
    FROM public.sale_order_purchase_shortage_effects e
   WHERE e.purchase_order_id = p_purchase_order_id
     AND e.effect_status = 'editable';

  v_note := '[SISTEMA] ' || to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI')
            || ' itens ajustados à necessidade do pedido (ficha alterada ou item movido), antes do envio.';

  IF cardinality(v_pvs) = 0 THEN
    PERFORM public.close_pv_purchase_order_without_contributors(p_purchase_order_id);
    UPDATE public.purchase_orders
       SET notes = concat_ws(E'\n', NULLIF(notes, ''),
             '[SISTEMA] OC aprovada automaticamente e ainda não enviada: cancelada porque o pedido deixou de precisar destes materiais.')
     WHERE id = p_purchase_order_id;
    RETURN NULL;
  END IF;

  SELECT COALESCE(sum(COALESCE((i ->> 'quantity')::numeric, 0) * COALESCE((i ->> 'unit_price')::numeric, 0)), 0)
    INTO v_desired_total
    FROM public.sale_order_purchase_shortage_effects e,
         LATERAL jsonb_array_elements(COALESCE(e.desired_payload -> 'items', '[]'::jsonb)) i
   WHERE e.purchase_order_id = p_purchase_order_id
     AND e.effect_status = 'editable';

  -- Ajuste que passaria a exigir alçada não é feito sozinho.
  IF (SELECT t.id FROM public.po_alcada_tier(v_desired_total) t) IS NOT NULL THEN
    UPDATE public.sale_order_purchase_shortage_effects
       SET effect_status = 'attention_required',
           attention_reason = 'reconciliacao_excede_alcada',
           updated_at = now()
     WHERE purchase_order_id = p_purchase_order_id
       AND sale_order_id = p_sale_order_id;
    PERFORM public.emit_sale_order_purchase_attention(
      p_sale_order_id, p_order_version,
      'oc_aprovada_reconciliacao_excede_alcada',
      jsonb_build_object('purchase_order_id', p_purchase_order_id, 'desired_total', v_desired_total)
    );
    RETURN public.sale_order_outbox_purchase_order_digest(p_purchase_order_id);
  END IF;

  PERFORM public.replace_pv_purchase_order_items_from_effects(p_purchase_order_id);

  SELECT COALESCE(sum(quantity * unit_price), 0) INTO v_total
    FROM public.purchase_order_items WHERE purchase_order_id = p_purchase_order_id;

  UPDATE public.purchase_orders
     SET total_value = v_total,
         source_pv_ids = v_pvs,
         linked_sale_order_ids = v_pvs,
         commercial_revision = COALESCE(commercial_revision, 0) + 1,
         commercial_digest = NULL,
         notes = concat_ws(
           E'\n',
           NULLIF(btrim(regexp_replace(COALESCE(notes, ''),
             '\n?\[SISTEMA\] [0-9]{2}/[0-9]{2} [0-9]{2}:[0-9]{2} itens ajustados[^\n]*', '', 'g')), ''),
           v_note
         ),
         updated_at = now()
   WHERE id = p_purchase_order_id;

  v_digest := public.sale_order_outbox_purchase_order_digest(p_purchase_order_id);
  UPDATE public.sale_order_purchase_shortage_effects
     SET applied_digest = v_digest,
         last_applied_at = now(),
         updated_at = now()
   WHERE purchase_order_id = p_purchase_order_id
     AND effect_status = 'editable';
  RETURN v_digest;
END;
$fn$;

COMMENT ON FUNCTION public.reconcile_approved_pv_purchase_order(uuid, uuid, bigint) IS
  'Remonta os itens de uma OC própria de PV aprovada pelo sistema e ainda não enviada, mantendo '
  'a aprovação (dispensado). Sem contribuinte: cancela. Acima de alçada: alerta. 20270104020000.';

REVOKE ALL ON FUNCTION public.reconcile_approved_pv_purchase_order(uuid, uuid, bigint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_approved_pv_purchase_order(uuid, uuid, bigint)
  TO service_role;

-- -----------------------------------------------------------------------------
-- Necessidade usada pela outbox (cópia do motor canônico + exclusão das OCs
-- reconciliáveis da cobertura). A tela continua usando compute_per_pv_purchase_needs.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.compute_per_pv_purchase_needs_outbox(p_pv_ids uuid[])
 RETURNS TABLE(material_id uuid, product_name text, unit text, color text, needed_qty numeric, stock_qty numeric, shortage numeric, supplier_id uuid, supplier_name text, last_unit_price numeric, is_artisanal boolean, grade jsonb, color_mismatch boolean, conversion_warning text, shortage_grade jsonb, open_purchase_warning text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
  WITH scope AS (
    SELECT COALESCE(array_agg(DISTINCT id), ARRAY[]::uuid[]) AS ids
      FROM (
        SELECT so.id
          FROM public.sale_orders so
         WHERE so.deleted_at IS NULL
           AND so.status IN ('Aprovado', 'Em Produção')
        UNION
        SELECT unnest(COALESCE(p_pv_ids, ARRAY[]::uuid[]))
      ) ids
  ),
  lines AS (
    SELECT l.*,
           public.resolve_billing_week_for_order(l.sale_order_id) AS billing_week,
           so.created_at AS sale_order_created_at
      FROM public.compute_allocated_per_pv_purchase_need_lines(
             (SELECT ids FROM scope),
             NULL
           ) l
      JOIN public.sale_orders so ON so.id = l.sale_order_id
  ),
  cover AS (
    SELECT poi.product_id,
           -- oc_unidade_normalizada_20270104010000: saldo aberto na unidade de
           -- ESTOQUE (linha em m de produto em cm conta 100x), igual à falta.
           sum(public.po_item_open_qty_stock_unit(
             poi.quantity, poi.received_quantity, poi.unit,
             poi.product_id, poi.conversion_rate_snapshot
           )) AS open_qty
      FROM public.purchase_order_items poi
      JOIN public.purchase_orders po ON po.id = poi.purchase_order_id
     WHERE poi.product_id IS NOT NULL
       AND lower(COALESCE(po.status, '')) NOT IN (
             'cancelled', 'canceled', 'cancelada',
             'received', 'recebida', 'receiving'
           )
       AND NOT (
         COALESCE(po.auto_generated, false)
         AND po.source_type = 'per_pv'
         AND lower(COALESCE(po.status, '')) IN ('draft', 'suggested')
       )
       -- atelie_kit_estoque_e_oc: OC automática nunca aprovada que só atende PV
       -- encerrado (faturado/finalizado/cancelado/excluído) não é "a caminho".
       AND NOT public.purchase_order_is_orphan_auto_draft(po.id)
       -- oc_outbox_liquida_estoque_20270104020000: OC própria de PV que o
       -- sistema ainda pode reconciliar (aprovada automaticamente, não enviada,
       -- sem recebimento) é a compra DAQUELE PV: não cobre a falta de ninguém
       -- (nem a do próprio PV, senão a falta some e a OC nunca acompanha a
       -- ficha nem a movimentação de item).
       AND NOT public.pv_purchase_order_is_system_reconcilable(po.id)
       -- Napa da aba Tiras vai para o prestador. Não cobre a falta da fábrica.
       AND NOT EXISTS (
         SELECT 1
           FROM public.strap_atelier_jobs j
          WHERE j.purchase_order_id = po.id
       )
     GROUP BY poi.product_id
  ),
  ordered AS (
    SELECT l.*,
           COALESCE(sum(GREATEST(l.shortage, 0)) OVER (
             PARTITION BY l.material_id
             ORDER BY l.billing_week NULLS LAST,
                      l.sale_order_created_at,
                      l.sale_order_id,
                      COALESCE(l.color, '')
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
           ), 0) AS prior_shortage
      FROM lines l
  ),
  netted AS (
    SELECT o.*,
           public.sale_order_purchase_allocated_shortage(
             o.shortage,
             COALESCE(c.open_qty, 0),
             o.prior_shortage
           ) AS net_shortage,
           COALESCE(o.supplier_id, p.preferred_supplier_id) AS resolved_supplier_id,
           COALESCE(pref.name, o.supplier_name) AS resolved_supplier_name
      FROM ordered o
      LEFT JOIN cover c ON c.product_id = o.material_id
      LEFT JOIN public.products p ON p.id = o.material_id
      LEFT JOIN public.suppliers pref
        ON pref.id = COALESCE(o.supplier_id, p.preferred_supplier_id)
  ),
  target AS (
    SELECT n.*,
           CASE
             WHEN n.shortage > 0
              AND n.net_shortage < n.shortage
              AND jsonb_typeof(n.shortage_grade) = 'object'
             THEN (
               SELECT COALESCE(jsonb_object_agg(
                        e.key,
                        round((e.value #>> '{}')::numeric * n.net_shortage / n.shortage, 4)
                        ORDER BY e.key
                      ), '{}'::jsonb)
                 FROM jsonb_each(n.shortage_grade) e(key, value)
                WHERE left(e.key, 1) <> '_'
                  AND jsonb_typeof(e.value) = 'number'
                  AND round((e.value #>> '{}')::numeric * n.net_shortage / n.shortage, 4) > 0
             )
             ELSE n.shortage_grade
           END AS net_shortage_grade
      FROM netted n
     WHERE n.sale_order_id = ANY(COALESCE(p_pv_ids, ARRAY[]::uuid[]))
  ),
  grouped AS (
    SELECT t.material_id,
           max(t.product_name) AS product_name,
           max(t.unit) AS unit,
           t.color,
           sum(t.needed_qty) AS needed_qty,
           sum(GREATEST(0, t.needed_qty - t.net_shortage)) AS stock_qty,
           sum(t.net_shortage) AS shortage,
           max(t.resolved_supplier_id::text)::uuid AS supplier_id,
           max(t.resolved_supplier_name) AS supplier_name,
           max(t.last_unit_price) AS last_unit_price,
           bool_or(t.is_artisanal) AS is_artisanal,
           bool_or(t.color_mismatch) AS color_mismatch,
           max(t.conversion_warning) AS conversion_warning,
           max(t.open_purchase_warning) AS open_purchase_warning
      FROM target t
     GROUP BY t.material_id, t.color
  ),
  demand_grade_values AS (
    SELECT t.material_id,
           t.color,
           ge.key,
           sum((ge.value #>> '{}')::numeric) AS quantity
      FROM target t
      CROSS JOIN LATERAL jsonb_each(
        CASE WHEN jsonb_typeof(t.grade) = 'object' THEN t.grade ELSE '{}'::jsonb END
      ) ge(key, value)
     WHERE left(ge.key, 1) <> '_'
       AND jsonb_typeof(ge.value) = 'number'
     GROUP BY t.material_id, t.color, ge.key
  ),
  demand_grades AS (
    SELECT d.material_id,
           d.color,
           jsonb_object_agg(d.key, d.quantity ORDER BY d.key) AS grade
      FROM demand_grade_values d
     WHERE d.quantity > 0
     GROUP BY d.material_id, d.color
  ),
  shortage_grades AS (
    SELECT s.material_id,
           s.color,
           jsonb_object_agg(s.key, s.quantity ORDER BY s.key) AS shortage_grade
      FROM (
        SELECT t.material_id,
               t.color,
               e.key,
               sum((e.value #>> '{}')::numeric) AS quantity
          FROM target t
          CROSS JOIN LATERAL jsonb_each(
            CASE WHEN jsonb_typeof(t.net_shortage_grade) = 'object'
                 THEN t.net_shortage_grade ELSE '{}'::jsonb END
          ) e(key, value)
         WHERE left(e.key, 1) <> '_'
           AND jsonb_typeof(e.value) = 'number'
         GROUP BY t.material_id, t.color, e.key
      ) s
     WHERE s.quantity > 0
     GROUP BY s.material_id, s.color
  )
  SELECT g.material_id,
         g.product_name,
         g.unit,
         g.color,
         g.needed_qty,
         g.stock_qty,
         g.shortage,
         g.supplier_id,
         g.supplier_name,
         g.last_unit_price,
         g.is_artisanal,
         dg.grade,
         g.color_mismatch,
         g.conversion_warning,
         sg.shortage_grade,
         g.open_purchase_warning
    FROM grouped g
    LEFT JOIN demand_grades dg
      ON dg.material_id = g.material_id
     AND dg.color IS NOT DISTINCT FROM g.color
    LEFT JOIN shortage_grades sg
      ON sg.material_id = g.material_id
     AND sg.color IS NOT DISTINCT FROM g.color
   ORDER BY g.supplier_name NULLS LAST, g.product_name, COALESCE(g.color, '');
$function$;

REVOKE ALL ON FUNCTION public.compute_per_pv_purchase_needs_outbox(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.compute_per_pv_purchase_needs_outbox(uuid[]) TO service_role;

-- -----------------------------------------------------------------------------
-- Outbox (process_sale_order_purchase_shortages): falta líquida + reconciliação
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.process_sale_order_purchase_shortages(p_sale_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_status text;
  v_order_version bigint;
  v_desired_groups jsonb := '[]'::jsonb;
  v_blocked jsonb := '[]'::jsonb;
  v_group record;
  v_group_data jsonb;
  v_effect public.sale_order_purchase_shortage_effects%ROWTYPE;
  v_po public.purchase_orders%ROWTYPE;
  v_supplier_key text;
  v_supplier_id uuid;
  v_supplier_name text;
  v_idem text;
  v_scope text;
  v_shared boolean;
  v_desired_digest text;
  v_current_digest text;
  v_po_id uuid;
  v_conflict_po_id uuid;
  v_is_new boolean;
  v_detached uuid;
  v_created integer := 0;
  v_updated integer := 0;
  v_reused integer := 0;
  v_cancelled integer := 0;
  v_attention integer := 0;
  v_purchase_product_ids uuid[];
  v_compute_version bigint;
  -- oc_auto_aprovada_na_aprovacao_20270103070000
  v_auto boolean := false;
  v_order_number text;
  v_promoted integer := 0;
  v_promo record;
  v_reconcile boolean := false;
BEGIN
  IF NOT public.is_service_role_request_128() THEN
    RAISE EXCEPTION 'process_sale_order_purchase_shortages exige service_role'
      USING ERRCODE = '42501';
  END IF;
  IF p_sale_order_id IS NULL THEN
    RAISE EXCEPTION 'sale_order_id obrigatório' USING ERRCODE = '22023';
  END IF;

  PERFORM set_config('statement_timeout', '90s', true);

  PERFORM pg_advisory_xact_lock(hashtextextended(
    'sale-order-purchase-shortages:' || p_sale_order_id::text,
    0
  ));

  SELECT so.status, so.order_version, so.order_number
    INTO v_status, v_order_version, v_order_number
    FROM public.sale_orders so
   WHERE so.id = p_sale_order_id
     AND so.deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('skipped', true, 'reason', 'sale_order_not_found');
  END IF;
  v_compute_version := v_order_version;

  -- Alinha empenho/falta do PV antes de calcular a compra
  -- (spec integracao-estoque-pv-compras, defeito 2).
  IF v_status IN ('Aprovado', 'Em Produção') THEN
    BEGIN
      PERFORM public.recompute_sale_order_material_commitments(p_sale_order_id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'recompute commitments falhou para %: %', p_sale_order_id, SQLERRM;
    END;
  END IF;

  -- OC do PV ou do grupo econômico do cliente (Q10)
  v_scope := 'week:' || to_char(public.purchase_week_start(p_sale_order_id), 'YYYY-MM-DD');
  v_shared := true;

  -- Regra de 29/11 (t196s1470): com auto_purchase_orders_enabled ligada, o PV
  -- aprovado/em produção ganha OC PRÓPRIA por fornecedor (chave por PV, não
  -- semanal compartilhada), que nasce aprovada no fim desta função. Itens sem
  -- fornecedor continuam na OC 'A definir' em rascunho. PV-00249/251 ficam de
  -- fora (fluxo antigo, intocado).
  v_auto := public.auto_purchase_orders_is_enabled()
            AND v_status IN ('Aprovado', 'Em Produção')
            AND COALESCE(v_order_number, '') <> ALL (ARRAY['PV-00249', 'PV-00251']);
  IF v_auto THEN
    v_scope := 'pv:' || p_sale_order_id::text;
    v_shared := false;
  END IF;

  SELECT COALESCE(array_agg(x.product_id ORDER BY x.product_id), ARRAY[]::uuid[])
    INTO v_purchase_product_ids
    FROM (
      SELECT DISTINCT need.material_id AS product_id
        FROM public.compute_per_pv_purchase_needs_unallocated(
          ARRAY[p_sale_order_id]
        ) need
       WHERE need.material_id IS NOT NULL
      UNION
      SELECT DISTINCT poi.product_id
        FROM public.sale_order_purchase_shortage_effects e
        JOIN public.purchase_order_items poi
          ON poi.purchase_order_id = e.purchase_order_id
       WHERE e.sale_order_id = p_sale_order_id
         AND poi.product_id IS NOT NULL
    ) x;

  IF v_status IN ('Aprovado', 'Em Produção') THEN
    WITH material_rows AS (
      SELECT need.*, p.min_stock, p.max_stock, p.active,
             p.category AS product_category,
             p.min_order_quantity,
             COALESCE(NULLIF(btrim(need.unit), ''), p.unit, 'un') AS input_unit,
             COALESCE(NULLIF(p.purchase_multiple, 0), NULLIF(pg.purchase_multiple, 0)) AS purchase_multiple,
             -- oc_outbox_liquida_estoque_20270104020000 (substitui a Q1): compra
             -- só a FALTA LÍQUIDA do PV, já descontado o estoque alocado a ele e
             -- as OCs que de fato cobrem (manuais/enviadas). Antes comprava a
             -- necessidade TOTAL (ex.: OC-01342 960 para 321 faltando).
             -- Material com grade: soma da grade da falta.
             COALESCE(
               (SELECT sum((g.value #>> '{}')::numeric)
                  FROM jsonb_each(CASE WHEN jsonb_typeof(need.shortage_grade) = 'object'
                                       THEN need.shortage_grade ELSE '{}'::jsonb END) g
                 WHERE left(g.key, 1) <> '_'
                   AND jsonb_typeof(g.value) = 'number'
                HAVING sum((g.value #>> '{}')::numeric) > 0),
               need.shortage
             ) AS buy_qty
        FROM public.compute_per_pv_purchase_needs_outbox(ARRAY[p_sale_order_id]) need
        LEFT JOIN public.products p ON p.id = need.material_id
        LEFT JOIN public.product_groups pg ON pg.id = p.group_id
       WHERE COALESCE(need.shortage, 0) > 0
         AND NOT COALESCE(pg.is_artisanal_strap, false)
         AND need.material_id NOT IN (
           SELECT f.product_id
             FROM public.dublagem_finished_product_ids(p_sale_order_id) f
         )
    ), valid_rows AS (
      SELECT m.*,
             -- Q14: arredonda PARA CIMA pelo múltiplo de compra
             CASE WHEN COALESCE(m.purchase_multiple, 0) > 0
                  THEN CEIL(n.out_qty / m.purchase_multiple) * m.purchase_multiple
                  ELSE n.out_qty END AS out_qty,
             n.out_unit,
             n.out_unit_price
        FROM material_rows m
        CROSS JOIN LATERAL public.po_normalize_line(
          m.material_id,
          m.buy_qty,
          m.input_unit,
          COALESCE(m.last_unit_price, 0)
        ) n
       WHERE m.active
         AND NOT COALESCE(m.is_artisanal, false)
         AND NOT COALESCE(m.color_mismatch, false)
         AND COALESCE(m.last_unit_price, 0) > 0
         AND NULLIF(btrim(COALESCE(m.conversion_warning, '')), '') IS NULL
    ), grouped AS (
      SELECT CASE
               WHEN v.supplier_id IS NULL THEN 'none'
               ELSE 'supplier:' || v.supplier_id::text
             END AS supplier_key,
             v.supplier_id,
             COALESCE(NULLIF(btrim(max(v.supplier_name)), ''), 'A definir')
               AS supplier_name,
             jsonb_agg(
               jsonb_build_object(
                 'product_id', v.material_id,
                 'product_name', v.product_name,
                 'quantity', v.out_qty,
                 'unit_price', v.out_unit_price,
                 'unit', v.out_unit,
                 'current_stock', COALESCE(v.stock_qty, 0),
                 'min_stock', COALESCE(v.min_stock, 0),
                 'max_stock', COALESCE(v.max_stock, 0),
                 'grade', public.sale_order_outbox_safe_shortage_grade(
                   v.product_category,
                   COALESCE(v.shortage_grade, v.grade),
                   COALESCE(v.shortage_grade, v.grade),
                   v.buy_qty,
                   v.out_qty
                 ),
                 'color', NULLIF(v.color, ''),
                 'min_order_warning', CASE
                   WHEN COALESCE(v.min_order_quantity, 0) > v.out_qty
                   THEN format(
                     'Mínimo de compra de %s é %s %s e não foi aplicado (pedido %s).',
                     v.product_name,
                     v.min_order_quantity,
                     v.out_unit,
                     trim(to_char(v.out_qty, 'FM999999990.999'))
                   )
                   ELSE NULL
                 END
               )
               ORDER BY v.product_name, v.material_id, COALESCE(v.color, '')
             ) AS items
        FROM valid_rows v
       WHERE v.out_qty > 0
       GROUP BY v.supplier_id
    )
    SELECT COALESCE(jsonb_agg(
             jsonb_build_object(
               'supplier_key', g.supplier_key,
               'supplier_id', g.supplier_id,
               'supplier_name', g.supplier_name,
               'items', g.items
             ) ORDER BY g.supplier_key
           ), '[]'::jsonb)
      INTO v_desired_groups
      FROM grouped g;

    SELECT COALESCE(jsonb_agg(
             jsonb_build_object(
               'product_id', need.material_id,
               'product_name', need.product_name,
               'color', need.color,
               'shortage', need.shortage,
               'reason', CASE
                 WHEN p.id IS NULL OR NOT COALESCE(p.active, false)
                   THEN 'produto_inativo_ou_ausente'
                 WHEN COALESCE(need.is_artisanal, false)
                   THEN 'material_artesanal'
                 WHEN COALESCE(need.color_mismatch, false)
                   THEN 'cor_sem_produto_exato'
                 WHEN COALESCE(need.last_unit_price, 0) <= 0
                   THEN 'preco_de_compra_ausente'
                 ELSE need.conversion_warning
               END
             ) ORDER BY need.product_name, need.material_id
           ), '[]'::jsonb)
      INTO v_blocked
      FROM public.compute_per_pv_purchase_needs_outbox(ARRAY[p_sale_order_id]) need
      LEFT JOIN public.products p ON p.id = need.material_id
     WHERE COALESCE(need.shortage, 0) > 0
       AND (
         p.id IS NULL
         OR NOT COALESCE(p.active, false)
         OR COALESCE(need.is_artisanal, false)
         OR COALESCE(need.color_mismatch, false)
         OR COALESCE(need.last_unit_price, 0) <= 0
         OR NULLIF(btrim(COALESCE(need.conversion_warning, '')), '') IS NOT NULL
       );
  END IF;

  PERFORM public.lock_sale_order_purchase_allocation();
  SELECT so.status, so.order_version
    INTO v_status, v_order_version
    FROM public.sale_orders so
   WHERE so.id = p_sale_order_id
     AND so.deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('skipped', true, 'reason', 'sale_order_not_found');
  END IF;
  IF v_order_version IS DISTINCT FROM v_compute_version THEN
    RAISE EXCEPTION 'Os produtos demandados mudaram durante a compra; repita'
      USING ERRCODE = '40001';
  END IF;
  IF v_status NOT IN ('Aprovado', 'Em Produção') THEN
    v_desired_groups := '[]'::jsonb;
    v_blocked := '[]'::jsonb;
  END IF;
  PERFORM public.lock_sale_order_purchase_products(v_purchase_product_ids);

  IF jsonb_array_length(v_blocked) > 0 THEN
    PERFORM public.emit_sale_order_purchase_attention(
      p_sale_order_id,
      v_order_version,
      'materiais_bloqueados_para_compra_automatica',
      jsonb_build_object('blocked', v_blocked)
    );
    v_attention := v_attention + 1;
  END IF;

  FOR v_group IN
    SELECT value AS data
      FROM jsonb_array_elements(v_desired_groups)
  LOOP
    v_group_data := v_group.data;
    v_supplier_key := v_group_data ->> 'supplier_key';
    v_supplier_id := NULLIF(v_group_data ->> 'supplier_id', '')::uuid;
    v_supplier_name := COALESCE(
      NULLIF(btrim(v_group_data ->> 'supplier_name'), ''),
      'A definir'
    );
    v_idem := 'auto_pv:outbox:' || v_supplier_key || ':' || v_scope;
    v_desired_digest := md5(v_group_data::text);
    v_po_id := NULL;
    v_conflict_po_id := NULL;
    v_is_new := false;
    v_effect := NULL;

    -- Vários PVs do grupo podem escrever na mesma OC: serializa por OC.
    PERFORM pg_advisory_xact_lock(hashtextextended(v_idem, 0));

    SELECT e.*
      INTO v_effect
      FROM public.sale_order_purchase_shortage_effects e
     WHERE e.sale_order_id = p_sale_order_id
       AND e.supplier_key = v_supplier_key
     FOR UPDATE;
    v_detached := NULL;
    IF v_effect.id IS NOT NULL THEN
      v_po_id := v_effect.purchase_order_id;
    END IF;
    IF v_po_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.purchase_orders po
          WHERE po.id = v_po_id
            AND po.idempotency_key = v_idem
       )
       AND public.pv_purchase_order_is_system_editable(v_po_id, false)
       AND NOT EXISTS (
         SELECT 1 FROM public.purchase_orders po
          WHERE po.idempotency_key = v_idem
       )
       AND (
         NOT v_auto
         OR COALESCE((SELECT po.source_pv_ids FROM public.purchase_orders po
                       WHERE po.id = v_po_id), ARRAY[]::uuid[])
            <@ ARRAY[p_sale_order_id]
       ) THEN
      UPDATE public.purchase_orders
         SET idempotency_key = v_idem,
             status = 'draft'
       WHERE id = v_po_id;
    ELSIF v_po_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.purchase_orders po
          WHERE po.id = v_po_id
            AND po.idempotency_key = v_idem
       )
       AND public.pv_purchase_order_is_system_editable(v_po_id, false) THEN
      v_detached := v_po_id;
      v_po_id := NULL;
    END IF;

    -- OC fechada (cancelada/recebida) não recebe contribuição nova.
    IF v_po_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.purchase_orders closed_po
       WHERE closed_po.id = v_po_id
         AND closed_po.status IN ('cancelled', 'received', 'receiving')
    ) AND v_effect.effect_status IN ('no_shortage', 'superseded') THEN
      v_po_id := NULL;
    END IF;

    -- OC manual/legada já vinculada ao PV + fornecedor é decisão humana.
    SELECT po.id
      INTO v_conflict_po_id
      FROM public.purchase_orders po
     WHERE po.id IS DISTINCT FROM v_po_id
       AND po.id IS DISTINCT FROM v_detached
       AND po.idempotency_key IS DISTINCT FROM v_idem
       AND po.status NOT IN ('cancelled', 'received', 'receiving')
       AND po.supplier_id IS NOT DISTINCT FROM v_supplier_id
       AND (
         COALESCE(po.source_pv_ids, ARRAY[]::uuid[]) @> ARRAY[p_sale_order_id]
         OR COALESCE(po.linked_sale_order_ids, ARRAY[]::uuid[])
              @> ARRAY[p_sale_order_id]
       )
     ORDER BY po.created_at, po.id
     LIMIT 1
     FOR UPDATE;

    IF v_conflict_po_id IS NOT NULL THEN
      INSERT INTO public.sale_order_purchase_shortage_effects(
        sale_order_id, supplier_key, supplier_id, purchase_order_id,
        source_order_version, desired_digest, applied_digest,
        desired_payload, effect_status, attention_reason, updated_at
      ) VALUES (
        p_sale_order_id, v_supplier_key, v_supplier_id, v_po_id,
        v_order_version, v_desired_digest, v_effect.applied_digest,
        v_group_data, 'attention_required',
        'existing_linked_purchase_order', now()
      )
      ON CONFLICT (sale_order_id, supplier_key) DO UPDATE SET
        supplier_id = EXCLUDED.supplier_id,
        source_order_version = EXCLUDED.source_order_version,
        desired_digest = EXCLUDED.desired_digest,
        desired_payload = EXCLUDED.desired_payload,
        effect_status = EXCLUDED.effect_status,
        attention_reason = EXCLUDED.attention_reason,
        updated_at = now();
      PERFORM public.emit_sale_order_purchase_attention(
        p_sale_order_id,
        v_order_version,
        'oc_ja_vinculada_ao_pv_exige_reconciliacao',
        jsonb_build_object(
          'supplier_key', v_supplier_key,
          'conflicting_purchase_order_id', v_conflict_po_id,
          'managed_purchase_order_id', v_po_id,
          'desired_digest', v_desired_digest
        )
      );
      v_attention := v_attention + 1;
      CONTINUE;
    END IF;

    IF v_po_id IS NULL THEN
      SELECT po.id
        INTO v_conflict_po_id
        FROM public.purchase_orders po
       WHERE po.idempotency_key = v_idem
         AND po.status NOT IN ('cancelled', 'received', 'receiving')
       LIMIT 1
       FOR UPDATE;
      IF v_conflict_po_id IS NOT NULL AND v_shared THEN
        -- Q10: o PV adere à OC aberta do seu grupo econômico.
        v_po_id := v_conflict_po_id;
      ELSIF v_conflict_po_id IS NOT NULL THEN
        INSERT INTO public.sale_order_purchase_shortage_effects(
          sale_order_id, supplier_key, supplier_id, source_order_version,
          desired_digest, desired_payload, effect_status, attention_reason,
          updated_at
        ) VALUES (
          p_sale_order_id, v_supplier_key, v_supplier_id, v_order_version,
          v_desired_digest, v_group_data, 'attention_required',
          'untracked_automatic_purchase_order', now()
        )
        ON CONFLICT (sale_order_id, supplier_key) DO UPDATE SET
          supplier_id = EXCLUDED.supplier_id,
          source_order_version = EXCLUDED.source_order_version,
          desired_digest = EXCLUDED.desired_digest,
          desired_payload = EXCLUDED.desired_payload,
          effect_status = EXCLUDED.effect_status,
          attention_reason = EXCLUDED.attention_reason,
          updated_at = now();
        PERFORM public.emit_sale_order_purchase_attention(
          p_sale_order_id,
          v_order_version,
          'oc_automatica_sem_contribuicao_rastreada',
          jsonb_build_object(
            'supplier_key', v_supplier_key,
            'purchase_order_id', v_conflict_po_id,
            'desired_digest', v_desired_digest
          )
        );
        v_attention := v_attention + 1;
        CONTINUE;
      ELSE
        INSERT INTO public.purchase_orders(
          supplier_id, supplier_name, notes, total_value, auto_generated,
          status, approval_status, source_type, source_pv_ids,
          linked_sale_order_ids, idempotency_key
        ) VALUES (
          v_supplier_id,
          v_supplier_name,
          'Sugestão versionada pela outbox do PV ' || p_sale_order_id::text,
          0,
          true,
          'draft',
          'pendente_aprovacao',
          'per_pv',
          ARRAY[p_sale_order_id],
          ARRAY[p_sale_order_id],
          v_idem
        ) RETURNING id INTO v_po_id;
        v_is_new := true;
        v_created := v_created + 1;
      END IF;
    END IF;

    SELECT po.*
      INTO v_po
      FROM public.purchase_orders po
     WHERE po.id = v_po_id
     FOR UPDATE;
    IF v_po.id IS NULL THEN
      UPDATE public.sale_order_purchase_shortage_effects
         SET purchase_order_id = NULL,
             source_order_version = v_order_version,
             desired_digest = v_desired_digest,
             desired_payload = v_group_data,
             effect_status = 'attention_required',
             attention_reason = 'managed_purchase_order_missing',
             updated_at = now()
       WHERE sale_order_id = p_sale_order_id
         AND supplier_key = v_supplier_key;
      PERFORM public.emit_sale_order_purchase_attention(
        p_sale_order_id,
        v_order_version,
        'oc_automatica_rastreada_nao_encontrada',
        jsonb_build_object('supplier_key', v_supplier_key)
      );
      v_attention := v_attention + 1;
      CONTINUE;
    END IF;

    -- OC própria do PV já aprovada pelo sistema e mesma necessidade: reaproveita
    -- sem abrir alerta a cada evento do PV.
    -- (compara por cobertura de quantidade, não pelo digest: estoque e
    -- reservas mudam o payload sem mudar o que a OC já cobre).
    IF v_auto
       AND NOT v_is_new
       AND v_effect.id IS NOT NULL
       AND v_effect.purchase_order_id IS NOT DISTINCT FROM v_po_id
       AND v_po.idempotency_key = v_idem
       AND v_po.status = 'approved'
       AND v_po.approval_status IN ('dispensado', 'aprovado')
       AND NOT EXISTS (
         SELECT 1
           FROM jsonb_array_elements(
                  CASE WHEN jsonb_typeof(v_group_data -> 'items') = 'array'
                       THEN v_group_data -> 'items' ELSE '[]'::jsonb END
                ) it(value)
          WHERE COALESCE((it.value ->> 'quantity')::numeric, 0)
                > COALESCE((
                    SELECT sum(poi.quantity)
                      FROM public.purchase_order_items poi
                     WHERE poi.purchase_order_id = v_po_id
                       AND poi.product_id = (it.value ->> 'product_id')::uuid
                       AND COALESCE(poi.color, '') = COALESCE(it.value ->> 'color', '')
                  ), 0) + 0.0001
       )
       -- oc_outbox_reconcilia_aprovada_20270104020000: OC ainda reconciliável
       -- só é reaproveitada se bater exatamente com a necessidade (para mais
       -- E para menos); senão segue para a reconciliação abaixo.
       AND (
         NOT public.pv_purchase_order_is_system_reconcilable(v_po_id)
         OR public.pv_purchase_order_matches_payload(v_po_id, v_group_data -> 'items')
       ) THEN
      UPDATE public.sale_order_purchase_shortage_effects
         SET source_order_version = v_order_version,
             desired_digest = v_desired_digest,
             desired_payload = v_group_data,
             effect_status = 'editable',
             attention_reason = NULL,
             updated_at = now()
       WHERE id = v_effect.id;
      v_reused := v_reused + 1;
      CONTINUE;
    END IF;

    v_current_digest := public.sale_order_outbox_purchase_order_digest(v_po_id);
    -- oc_outbox_reconcilia_aprovada_20270104020000: OC própria do PV aprovada
    -- pelo sistema e ainda não enviada acompanha a necessidade (ficha alterada,
    -- item movido) em vez de virar alerta de reconciliação manual.
    v_reconcile := NOT v_is_new
                   AND v_auto
                   AND public.pv_purchase_order_is_system_reconcilable(v_po_id);

    IF NOT v_reconcile
       AND NOT public.pv_purchase_order_is_system_editable(v_po_id, v_is_new) THEN
      INSERT INTO public.sale_order_purchase_shortage_effects(
        sale_order_id, supplier_key, supplier_id, purchase_order_id,
        source_order_version, desired_digest, applied_digest,
        desired_payload, effect_status, attention_reason, updated_at
      ) VALUES (
        p_sale_order_id, v_supplier_key, v_supplier_id, v_po_id,
        v_order_version, v_desired_digest, v_current_digest,
        v_group_data, 'attention_required',
        'purchase_order_not_system_editable', now()
      )
      ON CONFLICT (sale_order_id, supplier_key) DO UPDATE SET
        supplier_id = EXCLUDED.supplier_id,
        purchase_order_id = EXCLUDED.purchase_order_id,
        source_order_version = EXCLUDED.source_order_version,
        desired_digest = EXCLUDED.desired_digest,
        desired_payload = EXCLUDED.desired_payload,
        effect_status = EXCLUDED.effect_status,
        attention_reason = EXCLUDED.attention_reason,
        updated_at = now();
      PERFORM public.emit_sale_order_purchase_attention(
        p_sale_order_id,
        v_order_version,
        'oc_nao_editavel_exige_reconciliacao_manual',
        jsonb_build_object(
          'supplier_key', v_supplier_key,
          'purchase_order_id', v_po_id,
          'purchase_order_status', v_po.status,
          'approval_status', v_po.approval_status,
          'expected_applied_digest', public.pv_purchase_order_last_applied_digest(v_po_id),
          'current_digest', v_current_digest,
          'desired_digest', v_desired_digest
        )
      );
      v_attention := v_attention + 1;
      CONTINUE;
    END IF;

    IF NOT v_is_new
       AND v_effect.id IS NOT NULL
       AND v_effect.purchase_order_id IS NOT DISTINCT FROM v_po_id
       AND v_effect.desired_digest = v_desired_digest
       AND v_effect.effect_status = 'editable' THEN
      UPDATE public.sale_order_purchase_shortage_effects
         SET source_order_version = v_order_version,
             desired_payload = v_group_data,
             attention_reason = NULL,
             updated_at = now()
       WHERE id = v_effect.id;
      v_reused := v_reused + 1;
      CONTINUE;
    END IF;

    -- Grava a contribuição deste PV e remonta a OC com TODOS os contribuintes.
    INSERT INTO public.sale_order_purchase_shortage_effects(
      sale_order_id, supplier_key, supplier_id, purchase_order_id,
      source_order_version, desired_digest, applied_digest,
      desired_payload, effect_status, attention_reason,
      last_applied_at, updated_at
    ) VALUES (
      p_sale_order_id, v_supplier_key, v_supplier_id, v_po_id,
      v_order_version, v_desired_digest, NULL,
      v_group_data, 'editable', NULL, now(), now()
    )
    ON CONFLICT (sale_order_id, supplier_key) DO UPDATE SET
      supplier_id = EXCLUDED.supplier_id,
      purchase_order_id = EXCLUDED.purchase_order_id,
      source_order_version = EXCLUDED.source_order_version,
      desired_digest = EXCLUDED.desired_digest,
      desired_payload = EXCLUDED.desired_payload,
      effect_status = 'editable',
      attention_reason = NULL,
      updated_at = now();

    UPDATE public.purchase_orders
       SET supplier_id = v_supplier_id,
           supplier_name = v_supplier_name
     WHERE id = v_po_id;

    IF v_detached IS NOT NULL AND v_detached IS DISTINCT FROM v_po_id THEN
      PERFORM public.rebuild_pv_purchase_order_from_effects(v_detached);
    END IF;
    IF v_reconcile THEN
      PERFORM public.reconcile_approved_pv_purchase_order(v_po_id, p_sale_order_id, v_order_version);
    ELSE
      PERFORM public.rebuild_pv_purchase_order_from_effects(v_po_id);
    END IF;

    IF NOT v_is_new THEN
      v_updated := v_updated + 1;
    END IF;
  END LOOP;

  -- Contribuição que deixou de existir (falta resolvida, fornecedor mudou, PV
  -- cancelado/faturado): sai da OC ainda editável (Q13). OC compartilhada é
  -- remontada com os outros PVs; sem ninguém, é cancelada. OC aprovada ou
  -- mexida por gente fica intacta e vira alerta.
  FOR v_effect IN
    SELECT e.*
      FROM public.sale_order_purchase_shortage_effects e
     WHERE e.sale_order_id = p_sale_order_id
       AND NOT EXISTS (
         SELECT 1
           FROM jsonb_array_elements(v_desired_groups) d
          WHERE d ->> 'supplier_key' = e.supplier_key
       )
     FOR UPDATE
  LOOP
    IF v_effect.purchase_order_id IS NULL
       OR v_effect.effect_status IN ('no_shortage', 'superseded') THEN
      UPDATE public.sale_order_purchase_shortage_effects
         SET source_order_version = v_order_version,
             desired_digest = NULL,
             desired_payload = '{}'::jsonb,
             effect_status = CASE WHEN v_effect.purchase_order_id IS NULL
                                  THEN 'no_shortage' ELSE effect_status END,
             attention_reason = NULL,
             updated_at = now()
       WHERE id = v_effect.id;
      CONTINUE;
    END IF;

    SELECT po.*
      INTO v_po
      FROM public.purchase_orders po
     WHERE po.id = v_effect.purchase_order_id
     FOR UPDATE;
    -- OC própria do PV já aprovada pelo sistema: a falta sumiu porque a própria
    -- OC passou a cobrir. Fica como está, sem alerta.
    IF v_auto
       AND v_po.id IS NOT NULL
       AND v_po.idempotency_key = 'auto_pv:outbox:' || v_effect.supplier_key || ':' || v_scope
       AND v_po.status = 'approved'
       AND v_po.approval_status IN ('dispensado', 'aprovado')
       -- oc_outbox_reconcilia_aprovada_20270104020000: a reconciliável sai abaixo.
       AND NOT public.pv_purchase_order_is_system_reconcilable(v_po.id) THEN
      UPDATE public.sale_order_purchase_shortage_effects
         SET source_order_version = v_order_version,
             attention_reason = NULL,
             updated_at = now()
       WHERE id = v_effect.id;
      v_reused := v_reused + 1;
      CONTINUE;
    END IF;
    IF v_po.id IS NULL THEN
      UPDATE public.sale_order_purchase_shortage_effects
         SET purchase_order_id = NULL,
             source_order_version = v_order_version,
             desired_digest = NULL,
             desired_payload = '{}'::jsonb,
             effect_status = 'superseded',
             attention_reason = NULL,
             updated_at = now()
       WHERE id = v_effect.id;
      CONTINUE;
    END IF;

    IF v_po.status IN ('cancelled', 'received', 'receiving') THEN
      UPDATE public.sale_order_purchase_shortage_effects
         SET source_order_version = v_order_version,
             desired_digest = NULL,
             desired_payload = '{}'::jsonb,
             effect_status = 'superseded',
             attention_reason = NULL,
             updated_at = now()
       WHERE id = v_effect.id;
      CONTINUE;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(COALESCE(v_po.idempotency_key, v_po.id::text), 0));

    IF v_auto AND public.pv_purchase_order_is_system_reconcilable(v_po.id) THEN
      -- oc_outbox_reconcilia_aprovada_20270104020000: o PV deixou de precisar
      -- deste fornecedor (item movido/ficha alterada) e a OC aprovada pelo
      -- sistema ainda não foi enviada: sai a contribuição; sem ninguém, cancela.
      UPDATE public.sale_order_purchase_shortage_effects
         SET source_order_version = v_order_version,
             desired_digest = NULL,
             desired_payload = '{}'::jsonb,
             effect_status = 'no_shortage',
             attention_reason = NULL,
             updated_at = now()
       WHERE id = v_effect.id;
      IF public.reconcile_approved_pv_purchase_order(v_po.id, p_sale_order_id, v_order_version) IS NULL THEN
        v_cancelled := v_cancelled + 1;
      ELSE
        v_updated := v_updated + 1;
      END IF;
    ELSIF public.pv_purchase_order_is_system_editable(v_po.id, false) THEN
      UPDATE public.sale_order_purchase_shortage_effects
         SET source_order_version = v_order_version,
             desired_digest = NULL,
             desired_payload = '{}'::jsonb,
             effect_status = 'no_shortage',
             attention_reason = NULL,
             updated_at = now()
       WHERE id = v_effect.id;
      IF public.rebuild_pv_purchase_order_from_effects(v_po.id) IS NULL THEN
        v_cancelled := v_cancelled + 1;
      ELSE
        v_updated := v_updated + 1;
      END IF;
    ELSE
      v_current_digest := public.sale_order_outbox_purchase_order_digest(v_po.id);
      UPDATE public.sale_order_purchase_shortage_effects
         SET source_order_version = v_order_version,
             desired_digest = NULL,
             desired_payload = '{}'::jsonb,
             effect_status = 'attention_required',
             attention_reason = 'obsolete_purchase_order_not_system_editable',
             updated_at = now()
       WHERE id = v_effect.id;
      PERFORM public.emit_sale_order_purchase_attention(
        p_sale_order_id,
        v_order_version,
        'oc_obsoleta_exige_reconciliacao_manual',
        jsonb_build_object(
          'supplier_key', v_effect.supplier_key,
          'purchase_order_id', v_po.id,
          'purchase_order_status', v_po.status,
          'approval_status', v_po.approval_status,
          'expected_applied_digest', public.pv_purchase_order_last_applied_digest(v_po.id),
          'current_digest', v_current_digest
        )
      );
      v_attention := v_attention + 1;
    END IF;
  END LOOP;

  -- OC própria do PV com fornecedor nasce aprovada (status approved,
  -- approval_status dispensado; a alçada, se houver, é aplicada pelo trigger
  -- tg_enforce_po_alcada). Só OCs do próprio PV, montadas pelo sistema e ainda
  -- intocadas por gente; 'A definir' fica em rascunho.
  IF v_auto THEN
    FOR v_promo IN
      SELECT po.id
        FROM public.sale_order_purchase_shortage_effects e
        JOIN public.purchase_orders po ON po.id = e.purchase_order_id
       WHERE e.sale_order_id = p_sale_order_id
         AND e.effect_status = 'editable'
         AND e.supplier_id IS NOT NULL
         AND po.supplier_id = e.supplier_id
         AND po.idempotency_key = 'auto_pv:outbox:' || e.supplier_key || ':' || v_scope
         AND COALESCE(po.source_pv_ids, ARRAY[]::uuid[]) = ARRAY[p_sale_order_id]
         AND po.order_number <> ALL (ARRAY['OC-01313', 'OC-01314'])
         AND EXISTS (
           SELECT 1 FROM public.purchase_order_items poi
            WHERE poi.purchase_order_id = po.id
              AND COALESCE(poi.quantity, 0) > 0
         )
         AND public.pv_purchase_order_is_system_editable(po.id, false)
       ORDER BY po.created_at, po.id
       FOR UPDATE OF po
    LOOP
      UPDATE public.purchase_orders po
         SET status = 'approved',
             approval_status = 'dispensado',
             approved_at = now(),
             notes = concat_ws(
               E'\n',
               'OC de compra do pedido ' || v_order_number,
               NULLIF(btrim(regexp_replace(
                 COALESCE(po.notes, ''),
                 '^(Rascunho semanal por fornecedor[^\n]*|Sugestão versionada pela outbox[^\n]*)\n?',
                 ''
               )), '')
             ),
             updated_at = now()
       WHERE po.id = v_promo.id
         AND po.status IN ('draft', 'suggested');
      IF FOUND THEN
        v_promoted := v_promoted + 1;
      END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'skipped', false,
    'auto_approved_scope', v_auto,
    'promoted', v_promoted,
    'sale_order_status', v_status,
    'source_order_version', v_order_version,
    'purchase_scope', v_scope,
    'desired_supplier_groups', jsonb_array_length(v_desired_groups),
    'created', v_created,
    'updated', v_updated,
    'reused', v_reused,
    'cancelled', v_cancelled,
    'attention_required', v_attention,
    'blocked', v_blocked
  );
END;
$function$;

-- -----------------------------------------------------------------------------
-- (d) Ficha alterada depois da aprovação: reenfileira a compra dos PVs abertos
-- que usam a ficha (com ou sem OP). Nunca aborta o save da ficha.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.enqueue_purchase_recheck_for_sheet(p_sheet_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_n integer := 0;
BEGIN
  -- oc_ficha_reenfileira_compra_20270104020000
  IF p_sheet_id IS NULL OR NOT public.auto_purchase_orders_is_enabled() THEN
    RETURN 0;
  END IF;
  BEGIN
    INSERT INTO public.sale_order_command_outbox(
      sale_order_id, aggregate_key, event_type, aggregate_version,
      idempotency_key, payload
    )
    SELECT so.id, so.id::text, 'sale_order.purchase_recheck_requested',
           COALESCE(so.order_version, 0),
           'purchase-recheck:sheet:' || p_sheet_id::text || ':tx:' || txid_current()::text,
           jsonb_build_object('reason', 'technical_sheet_changed', 'sheet_id', p_sheet_id)
      FROM public.sale_orders so
     WHERE so.deleted_at IS NULL
       AND so.status IN ('Aprovado', 'Em Produção')
       AND COALESCE(so.order_number, '') <> ALL (ARRAY['PV-00249', 'PV-00251'])
       AND (
         EXISTS (
           SELECT 1 FROM public.orders o
            WHERE o.sale_order_id = so.id
              AND o.reference_id = p_sheet_id
              AND o.deleted_at IS NULL
         )
         OR EXISTS (
           SELECT 1 FROM public.technical_sheet_snapshots tss
            WHERE tss.sale_order_id = so.id
              AND tss.sheet_id = p_sheet_id
         )
       )
    ON CONFLICT (event_type, aggregate_key, idempotency_key) DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'enqueue_purchase_recheck_for_sheet(%) falhou: %', p_sheet_id, SQLERRM;
    RETURN 0;
  END;
  RETURN v_n;
END;
$fn$;

REVOKE ALL ON FUNCTION private.enqueue_purchase_recheck_for_sheet(uuid)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.tg_auto_resync_consumption_on_sheet_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  -- ficha_alteracao_atualiza_consumo_457
  IF TG_OP <> 'UPDATE' THEN
    RETURN NEW;
  END IF;
  PERFORM private.auto_resync_sheet_consumption_safe(NEW.id);
  -- oc_ficha_reenfileira_compra_20270104020000
  PERFORM private.enqueue_purchase_recheck_for_sheet(NEW.id);
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION private.tg_auto_resync_consumption_on_sheet_child()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_sheet_id uuid;
BEGIN
  -- ficha_alteracao_atualiza_consumo_457
  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN
    RETURN NEW;
  END IF;
  v_sheet_id := COALESCE(NEW.sheet_id, OLD.sheet_id);
  PERFORM private.auto_resync_sheet_consumption_safe(v_sheet_id);
  -- oc_ficha_reenfileira_compra_20270104020000
  PERFORM private.enqueue_purchase_recheck_for_sheet(v_sheet_id);
  IF TG_OP = 'UPDATE' AND NEW.sheet_id IS DISTINCT FROM OLD.sheet_id THEN
    PERFORM private.auto_resync_sheet_consumption_safe(OLD.sheet_id);
    PERFORM private.enqueue_purchase_recheck_for_sheet(OLD.sheet_id);
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$function$;
