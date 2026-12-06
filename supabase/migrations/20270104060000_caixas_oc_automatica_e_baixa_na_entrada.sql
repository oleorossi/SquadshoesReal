-- =============================================================================
-- Caixas na OC automática + baixa de caixa completada na entrada   20270104060000
--
-- Decisões do Leonardo (06/12/2026, card t424s3104):
--  (2) Incluir caixas na OC automática: a falta LÍQUIDA de caixa do PV
--      (necessidade do PV − já baixado nas OPs dele − estoque alocado em ordem de
--      faturamento − OC de caixa aberta que de fato cobre) entra no mesmo grupo
--      por fornecedor da OC própria do PV. Sem fornecedor = OC 'A definir'
--      (rascunho, regra atual). Reaproveitamento, reconciliação e cancelamento
--      seguem exatamente o fluxo dos materiais. Flag auto_purchase_boxes_enabled
--      (nasce false; ligada à parte, depois da conferência).
--  (3) Manter a baixa de caixa na reserva da OP e completá-la quando a caixa der
--      entrada (OC, NF, ajuste ou estorno): trigger em box_types.quantity sobe →
--      complete_pending_packaging_debits baixa o pendente das OPs (Reservado, Em
--      Produção e Finalizado) de PV Aprovado/Em Produção (primeiro) ou Concluído,
--      por ordem de criação. PV faturado/expedido não entra.
--      Nunca deixa saldo negativo. Flag packaging_debit_complete_on_entry (true).
--
-- Compatibilidade: o digest das OCs só ganha box_type_id em linha de caixa, então
-- OCs existentes (só produtos) mantêm o mesmo digest e continuam reconciliáveis.
-- Sem tabela nova. PV-00249/PV-00251 continuam fora. Não mexe em
-- auto_motor_enabled / urgent_release_without_material nem em pv_number_seq.
-- =============================================================================

INSERT INTO public.system_settings(key, value, description, updated_at)
VALUES
  ('auto_purchase_boxes_enabled', 'false'::jsonb,
   'Inclui a falta líquida de caixas (box_types) nas OCs automáticas por PV. 20270104060000.', now()),
  ('packaging_debit_complete_on_entry', 'true'::jsonb,
   'Quando a caixa dá entrada, completa a baixa pendente das OPs (sem saldo negativo). 20270104060000.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.auto_purchase_boxes_is_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
  -- caixas_oc_automatica_20270104060000
  SELECT COALESCE((
    SELECT CASE
             WHEN s.value = 'true'::jsonb THEN true
             WHEN lower(COALESCE(s.value #>> '{}', '')) IN ('true', '1', 'yes') THEN true
             ELSE false
           END
      FROM public.system_settings s
     WHERE s.key = 'auto_purchase_boxes_enabled'
  ), false);
$fn$;

REVOKE ALL ON FUNCTION public.auto_purchase_boxes_is_enabled() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.auto_purchase_boxes_is_enabled() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.packaging_debit_complete_on_entry_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
  -- caixas_baixa_na_entrada_20270104060000
  SELECT COALESCE((
    SELECT CASE
             WHEN s.value = 'true'::jsonb THEN true
             WHEN lower(COALESCE(s.value #>> '{}', '')) IN ('true', '1', 'yes') THEN true
             ELSE false
           END
      FROM public.system_settings s
     WHERE s.key = 'packaging_debit_complete_on_entry'
  ), false);
$fn$;

REVOKE ALL ON FUNCTION public.packaging_debit_complete_on_entry_enabled() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.packaging_debit_complete_on_entry_enabled() TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Falta líquida de caixa por PV (mesma lógica de alocação dos materiais)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.compute_per_pv_box_purchase_need_lines(p_pv_ids uuid[])
RETURNS TABLE(
  sale_order_id uuid, box_type_id uuid, box_name text, unit text,
  needed_qty numeric, debited_qty numeric, remaining_qty numeric,
  stock_alloc numeric, cover_qty numeric, shortage numeric,
  supplier_id uuid, supplier_name text, unit_price numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $fn$
  -- caixas_oc_automatica_20270104060000
  WITH open_pvs AS (
    SELECT so.id, so.created_at, so.packaging_mode,
           public.resolve_billing_week_for_order(so.id) AS billing_week
      FROM public.sale_orders so
     WHERE so.deleted_at IS NULL
       AND so.status IN ('Aprovado', 'Em Produção')
  ), raw_lines AS (
    SELECT pv.id AS sale_order_id, pk.box_type_id, pk.required
      FROM open_pvs pv
      JOIN public.sale_order_items soi ON soi.sale_order_id = pv.id
      CROSS JOIN LATERAL public.calculate_packaging_consumption(
        soi.reference_id, COALESCE(soi.quantity, 0)::numeric, pv.packaging_mode, soi.grade
      ) pk
     WHERE soi.reference_id IS NOT NULL
       AND COALESCE(soi.quantity, 0) > 0
       AND pk.box_type_id IS NOT NULL
       AND pk.warning IS NULL
       AND COALESCE(pk.required, 0) > 0
  ), demand AS (
    SELECT r.sale_order_id, r.box_type_id, sum(r.required) AS needed_qty
      FROM raw_lines r
     GROUP BY r.sale_order_id, r.box_type_id
  ), debited AS (
    -- Débito de embalagem grava stock_movements.product_id = box_types.id.
    SELECT o.sale_order_id, sm.product_id AS box_type_id,
           sum(CASE sm.movement_type WHEN 'out' THEN sm.quantity
                                     WHEN 'in' THEN -sm.quantity ELSE 0 END) AS qty
      FROM public.stock_movements sm
      JOIN public.orders o ON o.id = sm.order_id
     WHERE o.sale_order_id IN (SELECT op.id FROM open_pvs op)
       AND sm.product_id IN (SELECT d.box_type_id FROM demand d)
     GROUP BY o.sale_order_id, sm.product_id
  ), remaining AS (
    SELECT d.sale_order_id, d.box_type_id, d.needed_qty,
           GREATEST(COALESCE(x.qty, 0), 0) AS debited_qty,
           GREATEST(0, d.needed_qty - GREATEST(COALESCE(x.qty, 0), 0)) AS remaining_qty,
           pv.billing_week, pv.created_at
      FROM demand d
      JOIN open_pvs pv ON pv.id = d.sale_order_id
      LEFT JOIN debited x
        ON x.sale_order_id = d.sale_order_id AND x.box_type_id = d.box_type_id
  ), ordered AS (
    SELECT r.*,
           COALESCE(sum(r.remaining_qty) OVER (
             PARTITION BY r.box_type_id
             ORDER BY r.billing_week NULLS LAST, r.created_at, r.sale_order_id
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
           ), 0) AS prior_remaining
      FROM remaining r
  ), allocated AS (
    SELECT o.*, bt.nome, bt.tipo, bt.supplier_id AS bt_supplier_id, bt.unit_price AS bt_price,
           LEAST(o.remaining_qty,
                 GREATEST(0, GREATEST(COALESCE(bt.quantity, 0), 0) - o.prior_remaining)) AS stock_alloc,
           public.sale_order_purchase_allocated_shortage(
             o.remaining_qty, GREATEST(COALESCE(bt.quantity, 0), 0), o.prior_remaining
           ) AS stock_shortage
      FROM ordered o
      JOIN public.box_types bt ON bt.id = o.box_type_id AND bt.active
  ), cover AS (
    -- Mesmo critério de "a caminho" dos materiais: OC própria de PV que o
    -- sistema ainda reconcilia e rascunho automático não cobrem ninguém.
    SELECT poi.box_type_id,
           sum(GREATEST(0, COALESCE(poi.quantity, 0) - COALESCE(poi.received_quantity, 0))) AS open_qty
      FROM public.purchase_order_items poi
      JOIN public.purchase_orders po ON po.id = poi.purchase_order_id
     WHERE poi.box_type_id IS NOT NULL
       AND lower(COALESCE(po.status, '')) NOT IN (
             'cancelled', 'canceled', 'cancelada', 'received', 'recebida', 'receiving')
       AND NOT (
         COALESCE(po.auto_generated, false)
         AND po.source_type = 'per_pv'
         AND lower(COALESCE(po.status, '')) IN ('draft', 'suggested')
       )
       AND NOT public.purchase_order_is_orphan_auto_draft(po.id)
       AND NOT public.pv_purchase_order_is_system_reconcilable(po.id)
     GROUP BY poi.box_type_id
  ), ordered_short AS (
    SELECT a.*,
           COALESCE(sum(a.stock_shortage) OVER (
             PARTITION BY a.box_type_id
             ORDER BY a.billing_week NULLS LAST, a.created_at, a.sale_order_id
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
           ), 0) AS prior_shortage
      FROM allocated a
  )
  SELECT s.sale_order_id,
         s.box_type_id,
         s.nome,
         CASE WHEN s.tipo::text = 'fitilho' THEN 'm' ELSE 'un' END,
         s.needed_qty,
         s.debited_qty,
         s.remaining_qty,
         s.stock_alloc,
         COALESCE(c.open_qty, 0),
         CEIL(public.sale_order_purchase_allocated_shortage(
           s.stock_shortage, COALESCE(c.open_qty, 0), s.prior_shortage
         )),
         s.bt_supplier_id,
         sup.name,
         COALESCE(s.bt_price, 0)
    FROM ordered_short s
    LEFT JOIN cover c ON c.box_type_id = s.box_type_id
    LEFT JOIN public.suppliers sup ON sup.id = s.bt_supplier_id
   WHERE p_pv_ids IS NULL OR s.sale_order_id = ANY(p_pv_ids);
$fn$;

REVOKE ALL ON FUNCTION public.compute_per_pv_box_purchase_need_lines(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.compute_per_pv_box_purchase_need_lines(uuid[]) TO service_role;

-- -----------------------------------------------------------------------------
-- Itens da OC a partir dos efeitos: aceita linha de caixa (box_type_id)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.replace_pv_purchase_order_items_from_effects(p_purchase_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- caixas_oc_automatica_20270104060000: product_id XOR box_type_id.
  DELETE FROM public.purchase_order_items WHERE purchase_order_id = p_purchase_order_id;

  WITH items AS (
    SELECT (i ->> 'product_id')::uuid AS product_id,
           (i ->> 'box_type_id')::uuid AS box_type_id,
           NULLIF(i ->> 'color', '') AS color,
           COALESCE((i ->> 'quantity')::numeric, 0) AS quantity,
           COALESCE((i ->> 'unit_price')::numeric, 0) AS unit_price,
           COALESCE(NULLIF(i ->> 'unit', ''), 'un') AS unit,
           COALESCE((i ->> 'current_stock')::numeric, 0) AS current_stock,
           COALESCE((i ->> 'min_stock')::numeric, 0) AS min_stock,
           COALESCE((i ->> 'max_stock')::numeric, 0) AS max_stock,
           NULLIF(i -> 'grade', 'null'::jsonb) AS grade
      FROM public.sale_order_purchase_shortage_effects e,
           LATERAL jsonb_array_elements(COALESCE(e.desired_payload -> 'items', '[]'::jsonb)) i
     WHERE e.purchase_order_id = p_purchase_order_id
       AND e.effect_status = 'editable'
  ), valid_items AS (
    SELECT * FROM items
     WHERE (items.product_id IS NULL) <> (items.box_type_id IS NULL)
  ), grade_sum AS (
    SELECT it.product_id, it.box_type_id, it.color, g.key, sum((g.value #>> '{}')::numeric) AS qty
      FROM valid_items it,
           LATERAL jsonb_each(CASE WHEN jsonb_typeof(it.grade) = 'object' THEN it.grade ELSE '{}'::jsonb END) g
     WHERE jsonb_typeof(g.value) = 'number'
     GROUP BY it.product_id, it.box_type_id, it.color, g.key
  ), grades AS (
    SELECT product_id, box_type_id, color, jsonb_object_agg(key, qty ORDER BY key) AS grade
      FROM grade_sum GROUP BY product_id, box_type_id, color
  )
  INSERT INTO public.purchase_order_items(
    purchase_order_id, product_id, box_type_id, quantity, suggested_quantity,
    unit_price, unit, current_stock, min_stock, max_stock, grade, color
  )
  SELECT p_purchase_order_id, it.product_id, it.box_type_id, sum(it.quantity), sum(it.quantity),
         max(it.unit_price), max(it.unit), max(it.current_stock),
         max(it.min_stock), max(it.max_stock), gr.grade, it.color
    FROM valid_items it
    LEFT JOIN grades gr
      ON gr.product_id IS NOT DISTINCT FROM it.product_id
     AND gr.box_type_id IS NOT DISTINCT FROM it.box_type_id
     AND gr.color IS NOT DISTINCT FROM it.color
   GROUP BY it.product_id, it.box_type_id, it.color, gr.grade;
END;
$$;

REVOKE ALL ON FUNCTION public.replace_pv_purchase_order_items_from_effects(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_pv_purchase_order_items_from_effects(uuid) TO service_role;

-- -----------------------------------------------------------------------------
-- Digest: box_type_id só entra em linha de caixa (OCs existentes não mudam)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sale_order_outbox_purchase_order_digest(
  p_purchase_order_id uuid
)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  -- caixas_oc_automatica_20270104060000
  SELECT md5(COALESCE((
    SELECT jsonb_build_object(
      'supplier_id', po.supplier_id,
      'supplier_name', po.supplier_name,
      'total_value', po.total_value,
      'source_pv_ids', po.source_pv_ids,
      'linked_sale_order_ids', po.linked_sale_order_ids,
      'approval_preflight_token', po.approval_preflight_token,
      'approval_preflight_by', po.approval_preflight_by,
      'approval_preflight_actor_name', po.approval_preflight_actor_name,
      'approval_preflight_at', po.approval_preflight_at,
      'approval_preflight_revision', po.approval_preflight_revision,
      'approval_preflight_digest', po.approval_preflight_digest,
      'items', COALESCE((
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', poi.id,
            'product_id', poi.product_id,
            'quantity', poi.quantity,
            'suggested_quantity', poi.suggested_quantity,
            'unit_price', poi.unit_price,
            'unit', poi.unit,
            'current_stock', poi.current_stock,
            'min_stock', poi.min_stock,
            'max_stock', poi.max_stock,
            'grade', poi.grade,
            'color', poi.color,
            'received_quantity', poi.received_quantity
          )
          || CASE WHEN poi.box_type_id IS NOT NULL
                  THEN jsonb_build_object('box_type_id', poi.box_type_id)
                  ELSE '{}'::jsonb END
          ORDER BY poi.product_id, COALESCE(poi.color, ''), poi.id
        )
          FROM public.purchase_order_items poi
         WHERE poi.purchase_order_id = po.id
      ), '[]'::jsonb)
    )::text
      FROM public.purchase_orders po
     WHERE po.id = p_purchase_order_id
  ), 'missing'));
$$;

REVOKE ALL ON FUNCTION public.sale_order_outbox_purchase_order_digest(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sale_order_outbox_purchase_order_digest(uuid) TO service_role;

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
  -- oc_outbox_reconcilia_aprovada_20270104020000 + caixas_oc_automatica_20270104060000:
  -- mesma quantidade por item (produto ou caixa) + cor nos dois sentidos.
  WITH desired AS (
    SELECT COALESCE((it.value ->> 'product_id')::uuid, (it.value ->> 'box_type_id')::uuid) AS item_id,
           COALESCE(it.value ->> 'color', '') AS color,
           sum(COALESCE((it.value ->> 'quantity')::numeric, 0)) AS qty
      FROM jsonb_array_elements(
             CASE WHEN jsonb_typeof(p_items) = 'array' THEN p_items ELSE '[]'::jsonb END
           ) it(value)
     GROUP BY 1, 2
  ), current_items AS (
    SELECT COALESCE(poi.product_id, poi.box_type_id) AS item_id,
           COALESCE(poi.color, '') AS color, sum(poi.quantity) AS qty
      FROM public.purchase_order_items poi
     WHERE poi.purchase_order_id = p_purchase_order_id
     GROUP BY 1, 2
  )
  SELECT NOT EXISTS (
    SELECT 1
      FROM desired d
      FULL JOIN current_items c
        ON c.item_id = d.item_id AND c.color = d.color
     WHERE abs(COALESCE(d.qty, 0) - COALESCE(c.qty, 0)) > 0.0001
  );
$fn$;

REVOKE ALL ON FUNCTION public.pv_purchase_order_matches_payload(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pv_purchase_order_matches_payload(uuid, jsonb) TO service_role;

-- -----------------------------------------------------------------------------
-- Outbox: materiais + caixas (só os dois trechos marcados mudam)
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

  -- caixas_oc_automatica_20270104060000: falta líquida de CAIXA do PV entra
  -- no mesmo grupo por fornecedor (sem fornecedor = OC 'A definir'), com as
  -- mesmas regras de reaproveitamento/reconciliação. Só com a flag
  -- auto_purchase_boxes_enabled e no escopo da OC própria do PV. Falha no
  -- cálculo de caixa nunca derruba a compra dos materiais.
  IF v_status IN ('Aprovado', 'Em Produção')
     AND v_auto
     AND public.auto_purchase_boxes_is_enabled() THEN
    BEGIN
      WITH box_need AS (
        SELECT b.*
          FROM public.compute_per_pv_box_purchase_need_lines(ARRAY[p_sale_order_id]) b
         WHERE b.sale_order_id = p_sale_order_id
           AND COALESCE(b.shortage, 0) > 0
      ), box_ok AS (
        SELECT * FROM box_need WHERE COALESCE(box_need.unit_price, 0) > 0
      ), box_grouped AS (
        SELECT CASE WHEN bo.supplier_id IS NULL THEN 'none'
                    ELSE 'supplier:' || bo.supplier_id::text END AS supplier_key,
               bo.supplier_id,
               COALESCE(NULLIF(btrim(max(bo.supplier_name)), ''), 'A definir') AS supplier_name,
               jsonb_agg(
                 jsonb_build_object(
                   'box_type_id', bo.box_type_id,
                   'product_name', bo.box_name,
                   'quantity', bo.shortage,
                   'unit_price', bo.unit_price,
                   'unit', bo.unit,
                   'current_stock', COALESCE(bo.stock_alloc, 0),
                   'min_stock', 0,
                   'max_stock', 0,
                   'grade', NULL,
                   'color', NULL,
                   'min_order_warning', NULL
                 ) ORDER BY bo.box_name, bo.box_type_id
               ) AS items
          FROM box_ok bo
         GROUP BY bo.supplier_id
      ), box_groups AS (
        SELECT g.supplier_key,
               jsonb_build_object(
                 'supplier_key', g.supplier_key,
                 'supplier_id', g.supplier_id,
                 'supplier_name', g.supplier_name,
                 'items', g.items
               ) AS grp
          FROM box_grouped g
      ), material_groups AS (
        SELECT d.value ->> 'supplier_key' AS supplier_key, d.value AS grp
          FROM jsonb_array_elements(v_desired_groups) d
      ), merged AS (
        SELECT COALESCE(m.supplier_key, b.supplier_key) AS supplier_key,
               CASE
                 WHEN m.grp IS NULL THEN b.grp
                 WHEN b.grp IS NULL THEN m.grp
                 ELSE jsonb_set(
                   m.grp, '{items}',
                   COALESCE(m.grp -> 'items', '[]'::jsonb) || COALESCE(b.grp -> 'items', '[]'::jsonb)
                 )
               END AS grp
          FROM material_groups m
          FULL JOIN box_groups b ON b.supplier_key = m.supplier_key
      )
      SELECT COALESCE(jsonb_agg(mg.grp ORDER BY mg.supplier_key), '[]'::jsonb),
             v_blocked || COALESCE((
               SELECT jsonb_agg(
                        jsonb_build_object(
                          'box_type_id', bn.box_type_id,
                          'product_name', bn.box_name,
                          'color', NULL,
                          'shortage', bn.shortage,
                          'reason', 'preco_de_compra_ausente'
                        ) ORDER BY bn.box_name, bn.box_type_id
                      )
                 FROM box_need bn
                WHERE COALESCE(bn.unit_price, 0) <= 0
             ), '[]'::jsonb)
        INTO v_desired_groups, v_blocked
        FROM merged mg;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'caixas na OC automática falharam para o PV %: %', p_sale_order_id, SQLERRM;
    END;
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
                       -- caixas_oc_automatica_20270104060000: item de caixa casa por box_type_id.
                       AND COALESCE(poi.product_id, poi.box_type_id)
                           = COALESCE((it.value ->> 'product_id')::uuid, (it.value ->> 'box_type_id')::uuid)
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

REVOKE ALL ON FUNCTION public.process_sale_order_purchase_shortages(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_sale_order_purchase_shortages(uuid) TO service_role;

-- -----------------------------------------------------------------------------
-- Baixa de caixa completada na entrada
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.complete_pending_packaging_debits(p_box_type_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $fn$
DECLARE
  v_cand    record;
  v_stock   numeric;
  v_req     numeric;
  v_name    text;
  v_actual  numeric;
  v_pending numeric;
  v_change  numeric;
  v_done    jsonb := '[]'::jsonb;
BEGIN
  -- caixas_baixa_na_entrada_20270104060000
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Permission denied: usuário não aprovado' USING ERRCODE = '42501';
  END IF;
  IF p_box_type_id IS NULL THEN
    RETURN v_done;
  END IF;

  PERFORM set_config('app.packaging_completing', '1', true);

  FOR v_cand IN
    SELECT o.id, o.order_number, so.order_number AS sale_order_number
      FROM public.orders o
      JOIN public.sale_orders so ON so.id = o.sale_order_id
      JOIN public.technical_sheets ts ON ts.id = o.reference_id
      JOIN public.product_groups pg ON pg.id = ts.sole_group_id
     WHERE o.deleted_at IS NULL
       AND so.deleted_at IS NULL
       AND o.status IN ('Reservado', 'Em Produção', 'Finalizado')
       -- PV faturado/expedido/cancelado não volta a consumir caixa.
       AND so.status IN ('Aprovado', 'Em Produção', 'Concluído')
       AND COALESCE(so.order_number, '') <> ALL (ARRAY['PV-00249', 'PV-00251'])
       AND p_box_type_id IN (pg.box_type_id, pg.box_type_master_id,
                             pg.box_type_colmeia_id, pg.box_type_fitilho_id)
     ORDER BY CASE WHEN so.status IN ('Aprovado', 'Em Produção') THEN 0 ELSE 1 END,
              o.created_at, o.id
  LOOP
    SELECT bt.quantity INTO v_stock
      FROM public.box_types bt
     WHERE bt.id = p_box_type_id AND bt.active
     FOR UPDATE;
    IF NOT FOUND OR COALESCE(v_stock, 0) <= 0 THEN
      EXIT;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('packaging_debit:' || v_cand.id::text));

    SELECT COALESCE(sum(p.required_quantity), 0), max(p.box_name)
      INTO v_req, v_name
      FROM public.plan_packaging_for_order(v_cand.id) p
     WHERE p.box_type_id = p_box_type_id;
    IF COALESCE(v_req, 0) <= 0 THEN
      CONTINUE;
    END IF;

    SELECT COALESCE(sum(CASE sm.movement_type WHEN 'out' THEN sm.quantity
                                              WHEN 'in' THEN -sm.quantity ELSE 0 END), 0)
      INTO v_actual
      FROM public.stock_movements sm
     WHERE sm.order_id = v_cand.id AND sm.product_id = p_box_type_id;

    v_pending := v_req - GREATEST(v_actual, 0);
    IF v_pending <= 0 THEN
      CONTINUE;
    END IF;

    v_change := LEAST(v_pending, v_stock);
    UPDATE public.box_types
       SET quantity = GREATEST(0, quantity - v_change), updated_at = now()
     WHERE id = p_box_type_id;
    INSERT INTO public.stock_movements(
      product_id, movement_type, quantity, previous_stock, new_stock, description, order_id
    ) VALUES (
      p_box_type_id, 'out', v_change, v_stock, GREATEST(0, v_stock - v_change),
      'Débito embalagem ' || COALESCE(v_name, '') || ' — complemento na entrada da caixa'
        || CASE WHEN v_change < v_pending
                THEN ' (parcial ' || round(v_change, 3) || ' de ' || round(v_pending, 3) || ')'
                ELSE '' END,
      v_cand.id
    );
    v_done := v_done || jsonb_build_array(jsonb_build_object(
      'order_id', v_cand.id,
      'order_number', v_cand.order_number,
      'sale_order_number', v_cand.sale_order_number,
      'pending_before', v_pending,
      'debited', v_change
    ));
  END LOOP;

  PERFORM set_config('app.packaging_completing', '', true);
  RETURN v_done;
END;
$fn$;

COMMENT ON FUNCTION public.complete_pending_packaging_debits(uuid) IS
  'Completa a baixa pendente de uma caixa nas OPs (Reservado/Em Produção/Finalizado), PV aberto primeiro, '
  'por ordem de criação, até acabar o saldo. Nunca deixa saldo negativo. 20270104060000.';

REVOKE ALL ON FUNCTION public.complete_pending_packaging_debits(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_pending_packaging_debits(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tg_complete_packaging_on_box_entry()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $fn$
BEGIN
  -- caixas_baixa_na_entrada_20270104060000: nunca derruba a entrada.
  IF COALESCE(current_setting('app.packaging_completing', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  IF NOT COALESCE(NEW.active, false)
     OR COALESCE(NEW.quantity, 0) <= COALESCE(OLD.quantity, 0) THEN
    RETURN NEW;
  END IF;
  IF NOT public.packaging_debit_complete_on_entry_enabled() THEN
    RETURN NEW;
  END IF;
  BEGIN
    PERFORM public.complete_pending_packaging_debits(NEW.id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'complemento da baixa de embalagem falhou para a caixa %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END;
$fn$;

REVOKE ALL ON FUNCTION public.tg_complete_packaging_on_box_entry() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_complete_packaging_on_box_entry ON public.box_types;
CREATE TRIGGER trg_complete_packaging_on_box_entry
  AFTER UPDATE OF quantity ON public.box_types
  FOR EACH ROW
  WHEN (NEW.quantity > OLD.quantity)
  EXECUTE FUNCTION public.tg_complete_packaging_on_box_entry();
