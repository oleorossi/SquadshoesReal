-- =============================================================================
-- OC: soma de unidades normalizada (metro × centímetro)            20270104010000
--
-- Defeito: a cobertura de OC somava poi.quantity na unidade DA LINHA (ex.: 216 m
-- de Elástico 6MM na OC-01396) e comparava com a falta na unidade de ESTOQUE
-- (cm). Resultado: 216 "cobria" 216 cm em vez de 21.600 cm, a prévia pedia
-- +21.384 e o apply fazia greatest(216, 21384) = 21.384 METROS.
--
-- Correção:
--   1) public.po_item_open_qty_stock_unit(): saldo aberto da linha convertido
--      para a unidade de estoque (snapshot congelado → fator; legado → fator do
--      cadastro; fallback 1).
--   2) Cobertura em compute_per_pv_purchase_needs, preview_auto_purchase_orders
--      (_base: cov/strap_cov; faces do dublado; serviço) usa o helper.
--   3) apply_auto_purchase_orders soma o RESÍDUO convertido para a unidade da
--      linha (antes: greatest() misturando unidades). Linha legada sem
--      conversão congelada é pulada (o trigger 157 recusaria a mudança).
--
-- Não recalcula OCs existentes. Relatório antes/depois: PR (BEGIN…ROLLBACK).
-- =============================================================================

CREATE OR REPLACE FUNCTION public.po_item_open_qty_stock_unit(
  p_quantity numeric,
  p_received numeric,
  p_unit text,
  p_product_id uuid,
  p_snapshot_factor numeric
)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_open numeric := greatest(COALESCE(p_quantity, 0) - COALESCE(p_received, 0), 0);
  v_p record;
  v_stock_unit text;
  v_factor numeric;
BEGIN
  -- oc_unidade_normalizada_20270104010000
  IF v_open = 0 THEN
    RETURN 0;
  END IF;
  -- Linha com conversão congelada (trigger 157): fator da própria linha
  -- (1 quando a linha já está na unidade de estoque).
  IF p_snapshot_factor IS NOT NULL AND p_snapshot_factor > 0 THEN
    RETURN v_open * p_snapshot_factor;
  END IF;

  SELECT p.unit, p.purchase_unit, p.purchase_order_unit, p.conversion_rate,
         p.dimensions_width, p.dimensions_unit, p.name
    INTO v_p
    FROM public.products p
   WHERE p.id = p_product_id;
  IF NOT FOUND THEN
    RETURN v_open;
  END IF;
  v_stock_unit := COALESCE(NULLIF(btrim(v_p.unit), ''), 'un');
  IF public.po_norm_unit(COALESCE(p_unit, v_stock_unit)) = public.po_norm_unit(v_stock_unit) THEN
    RETURN v_open;
  END IF;

  BEGIN
    v_factor := public.purchase_order_receipt_factor_121(
      p_unit,
      v_stock_unit,
      COALESCE(NULLIF(btrim(v_p.purchase_unit), ''),
               NULLIF(btrim(v_p.purchase_order_unit), ''),
               v_stock_unit),
      v_p.conversion_rate,
      v_p.dimensions_width,
      v_p.dimensions_unit,
      v_p.name
    );
  EXCEPTION WHEN OTHERS THEN
    v_factor := NULL;
  END;
  IF v_factor IS NULL OR v_factor <= 0 THEN
    v_factor := public.convert_to_product_unit(1, p_unit, v_stock_unit);
  END IF;
  IF v_factor IS NULL OR v_factor <= 0 THEN
    v_factor := 1;
  END IF;
  RETURN v_open * v_factor;
END;
$fn$;

COMMENT ON FUNCTION public.po_item_open_qty_stock_unit(numeric, numeric, text, uuid, numeric) IS
  'Saldo aberto (quantidade − recebido) de uma linha de OC na unidade de ESTOQUE do produto. '
  'Usa o fator congelado da linha; legado sem snapshot usa o cadastro. 20270104010000.';

REVOKE ALL ON FUNCTION public.po_item_open_qty_stock_unit(numeric, numeric, text, uuid, numeric)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.po_item_open_qty_stock_unit(numeric, numeric, text, uuid, numeric)
  TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Cobertura do motor canônico (tela Faltas / Por pedido / outbox)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.compute_per_pv_purchase_needs(p_pv_ids uuid[])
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

-- -----------------------------------------------------------------------------
-- Prévia da OC automática (aprovação do PV)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.preview_auto_purchase_orders_base(p_sale_order_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS TABLE(sale_order_number text, sale_order_id uuid, product_id uuid, channel text, action text, oc_number text, supplier_id uuid, supplier_name text, product_name text, color text, quantity numeric, unit text, status_would_be text, approval_status_would_be text, notes text, reason text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_frozen text[] := ARRAY['OC-01313', 'OC-01314'];
  v_exclude text[] := ARRAY['PV-00249', 'PV-00251'];
BEGIN
  RETURN QUERY
  WITH pvs AS (
    SELECT so.id, so.order_number, so.status
      FROM public.sale_orders so
     WHERE so.deleted_at IS NULL
       AND so.status IN ('Aprovado', 'Em Produção')
       AND so.order_number <> ALL (v_exclude)
       AND (
         p_sale_order_ids IS NULL
         OR so.id = ANY (p_sale_order_ids)
       )
  ),
  need AS (
    SELECT p.id AS sale_order_id, p.order_number,
           m.material_id, m.product_name, m.color, m.unit,
           m.shortage, m.supplier_id, m.supplier_name
      FROM pvs p
      CROSS JOIN LATERAL public.compute_materials_per_pv(ARRAY[p.id]) m
     WHERE m.shortage > 0.0001
  ),
  cov AS (
    SELECT so.id AS sale_order_id, poi.product_id,
           sum(public.po_item_open_qty_stock_unit(poi.quantity, poi.received_quantity, poi.unit, poi.product_id, poi.conversion_rate_snapshot)) AS covered_qty,
           array_agg(DISTINCT po.order_number ORDER BY po.order_number) AS ocs
      FROM public.purchase_orders po
      JOIN public.purchase_order_items poi ON poi.purchase_order_id = po.id
      JOIN public.sale_orders so
        ON so.id = ANY (coalesce(po.linked_sale_order_ids, '{}'))
        OR so.id = ANY (coalesce(po.source_pv_ids, '{}'))
     WHERE so.id IN (SELECT id FROM pvs)
       AND po.status NOT IN ('cancelled', 'canceled', 'received')
     GROUP BY so.id, poi.product_id
  ),
  strap_products AS (
    SELECT DISTINCT d.sale_order_id,
           coalesce(d.purchase_product_id, d.base_product_id) AS product_id
      FROM public.sale_order_strap_demands d
     WHERE d.is_current
       AND d.sale_order_id IN (SELECT id FROM pvs)
       AND coalesce(d.purchase_product_id, d.base_product_id) IS NOT NULL
  ),
  strap_need AS (
    SELECT d.sale_order_id, so.order_number,
           coalesce(d.purchase_product_id, d.base_product_id) AS product_id,
           p.name AS product_name, p.color, p.unit,
           coalesce(p.supplier_id, p.preferred_supplier_id) AS supplier_id,
           s.name AS supplier_name,
           sum(coalesce(nullif(d.purchase_shortage_stock_unit, 0), d.base_shortage_m)) AS shortage
      FROM public.sale_order_strap_demands d
      JOIN public.sale_orders so ON so.id = d.sale_order_id
      JOIN public.products p ON p.id = coalesce(d.purchase_product_id, d.base_product_id)
      LEFT JOIN public.suppliers s
        ON s.id = coalesce(p.supplier_id, p.preferred_supplier_id)
     WHERE d.is_current
       AND d.status IN ('pending', 'awaiting_approval', 'awaiting_purchase')
       AND so.id IN (SELECT id FROM pvs)
     GROUP BY 1,2,3,4,5,6,7,8
    HAVING sum(coalesce(nullif(d.purchase_shortage_stock_unit, 0), d.base_shortage_m)) > 0.0001
  ),
  strap_cov AS (
    SELECT so.id AS sale_order_id, poi.product_id,
           sum(public.po_item_open_qty_stock_unit(poi.quantity, poi.received_quantity, poi.unit, poi.product_id, poi.conversion_rate_snapshot)) AS covered_qty,
           array_agg(DISTINCT po.order_number ORDER BY po.order_number) AS ocs
      FROM public.purchase_orders po
      JOIN public.purchase_order_items poi ON poi.purchase_order_id = po.id
      JOIN public.sale_orders so
        ON so.id = ANY (coalesce(po.linked_sale_order_ids, '{}'))
        OR so.id = ANY (coalesce(po.source_pv_ids, '{}'))
     WHERE so.id IN (SELECT id FROM pvs)
       AND po.source_type = 'strap_demand'
       AND po.status NOT IN ('cancelled', 'canceled', 'received')
     GROUP BY so.id, poi.product_id
  ),
  existing_a_definir AS (
    SELECT DISTINCT ON (so.id)
           so.id AS sale_order_id,
           po.order_number,
           po.status,
           po.source_type
      FROM public.purchase_orders po
      JOIN public.sale_orders so
        ON so.id = ANY (coalesce(po.linked_sale_order_ids, '{}'))
        OR so.id = ANY (coalesce(po.source_pv_ids, '{}'))
     WHERE so.id IN (SELECT id FROM pvs)
       AND po.supplier_id IS NULL
       AND po.status IN ('draft', 'suggested')
       AND po.order_number <> ALL (v_frozen)
       AND po.status NOT IN ('cancelled', 'canceled', 'received')
     ORDER BY so.id,
              CASE WHEN po.source_type = 'per_pv' THEN 0 ELSE 1 END,
              po.created_at, po.id
  ),
  mat_rows AS (
    SELECT n.order_number AS sale_order_number,
           n.sale_order_id,
           n.material_id AS product_id,
           'materiais'::text AS channel,
           CASE
             WHEN greatest(n.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN 'coberto'
             WHEN n.supplier_id IS NULL AND ad.order_number IS NOT NULL
               THEN 'atualizar'
             WHEN n.supplier_id IS NULL
               THEN 'criar'
             ELSE 'criar'
           END AS action,
           CASE
             WHEN greatest(n.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN c.ocs[1]
             WHEN n.supplier_id IS NULL
               THEN ad.order_number
             ELSE NULL
           END AS oc_number,
           n.supplier_id,
           CASE
             WHEN n.supplier_id IS NULL THEN 'A definir'
             ELSE n.supplier_name
           END AS supplier_name,
           n.product_name,
           n.color,
           CASE
             WHEN greatest(n.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN n.shortage
             ELSE greatest(n.shortage - coalesce(c.covered_qty, 0), 0)
           END AS quantity,
           n.unit,
           CASE
             WHEN greatest(n.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN NULL
             WHEN n.supplier_id IS NULL THEN 'draft'
             ELSE 'approved'
           END AS status_would_be,
           CASE
             WHEN greatest(n.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN NULL
             WHEN n.supplier_id IS NULL THEN 'pendente_aprovacao'
             ELSE 'dispensado'
           END AS approval_status_would_be,
           CASE
             WHEN greatest(n.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN NULL
             WHEN n.supplier_id IS NULL
               THEN 'Itens sem fornecedor (A definir). Aguardando definição de fornecedor. '
                    || n.order_number
             ELSE 'OC de compra do pedido ' || n.order_number
           END AS notes,
           CASE
             WHEN greatest(n.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN 'cobertura_oc_aberta_sem_alterar'
             WHEN n.supplier_id IS NULL AND ad.order_number IS NOT NULL
               THEN 'agrupa_na_oc_a_definir_aberta'
             WHEN n.supplier_id IS NULL
               THEN 'nova_oc_a_definir'
             ELSE 'nova_oc_per_pv_sem_alterar_abertas'
           END AS reason
      FROM need n
      LEFT JOIN cov c
        ON c.sale_order_id = n.sale_order_id AND c.product_id = n.material_id
      LEFT JOIN strap_products sp
        ON sp.sale_order_id = n.sale_order_id AND sp.product_id = n.material_id
      LEFT JOIN existing_a_definir ad
        ON ad.sale_order_id = n.sale_order_id
     WHERE sp.product_id IS NULL
        OR greatest(n.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
  ),
  strap_rows AS (
    SELECT s.order_number AS sale_order_number,
           s.sale_order_id,
           s.product_id,
           'tiras'::text AS channel,
           CASE
             WHEN greatest(s.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN 'coberto'
             WHEN s.supplier_id IS NULL
               THEN CASE WHEN ad.order_number IS NOT NULL THEN 'atualizar' ELSE 'criar' END
             WHEN coalesce(c.ocs, '{}') && v_frozen
              AND greatest(s.shortage - coalesce(c.covered_qty, 0), 0) < 1
               THEN 'residual_ignorado'
             ELSE 'criar'
           END AS action,
           CASE
             WHEN greatest(s.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN c.ocs[1]
             WHEN s.supplier_id IS NULL
               THEN ad.order_number
             WHEN coalesce(c.ocs, '{}') && v_frozen
              AND greatest(s.shortage - coalesce(c.covered_qty, 0), 0) < 1
               THEN (SELECT x FROM unnest(c.ocs) x WHERE x = ANY (v_frozen) LIMIT 1)
             ELSE NULL
           END AS oc_number,
           s.supplier_id,
           CASE WHEN s.supplier_id IS NULL THEN 'A definir' ELSE s.supplier_name END,
           s.product_name,
           s.color,
           greatest(s.shortage - coalesce(c.covered_qty, 0), 0) AS quantity,
           s.unit,
           CASE
             WHEN greatest(s.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               OR (
                 coalesce(c.ocs, '{}') && v_frozen
                 AND greatest(s.shortage - coalesce(c.covered_qty, 0), 0) < 1
               )
               THEN NULL
             WHEN s.supplier_id IS NULL THEN 'draft'
             ELSE 'approved'
           END AS status_would_be,
           CASE
             WHEN greatest(s.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               OR (
                 coalesce(c.ocs, '{}') && v_frozen
                 AND greatest(s.shortage - coalesce(c.covered_qty, 0), 0) < 1
               )
               THEN NULL
             WHEN s.supplier_id IS NULL THEN 'pendente_aprovacao'
             ELSE 'dispensado'
           END AS approval_status_would_be,
           CASE
             WHEN s.supplier_id IS NULL
               THEN 'Itens sem fornecedor (A definir). Aguardando definição de fornecedor. '
                    || s.order_number
             ELSE 'Pedido de tiras. ' || s.order_number
           END AS notes,
           CASE
             WHEN greatest(s.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN 'cobertura_oc_strap_aberta'
             WHEN s.supplier_id IS NULL AND ad.order_number IS NOT NULL
               THEN 'agrupa_na_oc_a_definir_aberta'
             WHEN s.supplier_id IS NULL
               THEN 'nova_oc_a_definir'
             WHEN coalesce(c.ocs, '{}') && v_frozen
              AND greatest(s.shortage - coalesce(c.covered_qty, 0), 0) < 1
               THEN 'residual_ficha_vs_motor_01313_01314_intactas'
             ELSE 'nova_oc_strap_demand_uso_separado_do_cabedal'
           END AS reason
      FROM strap_need s
      LEFT JOIN strap_cov c
        ON c.sale_order_id = s.sale_order_id AND c.product_id = s.product_id
      LEFT JOIN existing_a_definir ad
        ON ad.sale_order_id = s.sale_order_id
  )
  SELECT *
    FROM (
      SELECT * FROM mat_rows
      UNION ALL
      SELECT * FROM strap_rows
    ) x
   ORDER BY x.sale_order_number, x.channel, x.action, x.supplier_name NULLS LAST, x.product_name, x.color;
END;
$function$;

CREATE OR REPLACE FUNCTION public.preview_auto_purchase_orders(p_sale_order_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS TABLE(sale_order_number text, sale_order_id uuid, product_id uuid, channel text, action text, oc_number text, supplier_id uuid, supplier_name text, product_name text, color text, quantity numeric, unit text, status_would_be text, approval_status_would_be text, notes text, reason text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
BEGIN
  IF NOT public.dublado_faces_is_enabled() THEN
    RETURN QUERY SELECT * FROM public.preview_auto_purchase_orders_base(p_sale_order_ids);
    RETURN;
  END IF;

  RETURN QUERY
  WITH base AS (
    SELECT b.* FROM public.preview_auto_purchase_orders_base(p_sale_order_ids) b
  ),
  -- SKU dublado de grupo em modo faces, sem OC "de verdade" (com fornecedor).
  cand AS (
    SELECT b.*, g.id AS gid, g.dublado_purchase_mode AS mode,
           g.dublagem_supplier_id, g.dublagem_service_product_id
      FROM base b
      JOIN public.products p ON p.id = b.product_id
      JOIN public.product_groups g ON g.id = p.group_id
     WHERE b.channel = 'materiais'
       AND g.dublado_purchase_mode IN ('faces_dubladora', 'faces_interna')
       AND (
         b.action IN ('criar', 'atualizar')
         OR (b.action = 'coberto' AND EXISTS (
               SELECT 1 FROM public.purchase_orders po
                WHERE po.order_number = b.oc_number
                  AND po.supplier_id IS NULL
                  AND po.status IN ('draft', 'suggested')))
       )
  ),
  faces AS (
    SELECT c.sale_order_number, c.sale_order_id, c.product_id AS dub_id, c.mode,
           c.dublagem_supplier_id, c.dublagem_service_product_id, c.quantity AS dub_qty,
           c.product_name AS dub_name, c.color AS dub_color, f.*
      FROM cand c
      CROSS JOIN LATERAL public.dublado_face_lines(c.product_id, c.quantity) f
  ),
  -- Só troca quando TODAS as faces têm SKU cadastrado.
  swap AS (
    SELECT c.* FROM cand c
     WHERE EXISTS (SELECT 1 FROM faces f WHERE f.sale_order_id = c.sale_order_id AND f.dub_id = c.product_id)
       AND NOT EXISTS (SELECT 1 FROM faces f WHERE f.sale_order_id = c.sale_order_id AND f.dub_id = c.product_id AND f.product_id IS NULL)
  ),
  face_need AS (
    SELECT f.sale_order_id, f.sale_order_number, f.product_id, f.product_name, f.color, f.unit,
           f.supplier_id, f.supplier_name,
           sum(f.quantity) AS qty,
           string_agg(DISTINCT f.dub_name || ' ' || coalesce(f.dub_color, ''), ', ') AS dub_list
      FROM faces f
      JOIN swap s ON s.sale_order_id = f.sale_order_id AND s.product_id = f.dub_id
     GROUP BY 1,2,3,4,5,6,7,8
  ),
  face_avail AS (
    SELECT fn.*,
           -- Saldo livre (current_stock − reservado) só quando o SKU não é falta
           -- em outro uso do mesmo PV (ex.: Glow puro no forro).
           CASE WHEN EXISTS (SELECT 1 FROM base b WHERE b.sale_order_id = fn.sale_order_id
                                AND b.product_id = fn.product_id)
                THEN 0
                ELSE greatest(coalesce(p.current_stock, 0) - coalesce((
                       SELECT sum(mr.quantity_reserved - coalesce(mr.quantity_consumed, 0))
                         FROM public.material_reservations mr
                        WHERE mr.product_id = p.id
                          AND mr.status IN ('reserved', 'partially_consumed')), 0), 0)
           END AS free_stock,
           -- Cobertura: só OCs de faces do próprio PV (chave auto_pv:dublado:*) ou
           -- itens da OC "A definir" do PV que não são de outro uso.
           coalesce((
             SELECT sum(public.po_item_open_qty_stock_unit(poi.quantity, poi.received_quantity, poi.unit, poi.product_id, poi.conversion_rate_snapshot))
               FROM public.purchase_orders po
               JOIN public.purchase_order_items poi ON poi.purchase_order_id = po.id
              WHERE poi.product_id = fn.product_id
                AND po.status NOT IN ('cancelled', 'canceled', 'received')
                AND (po.linked_sale_order_ids @> ARRAY[fn.sale_order_id] OR po.source_pv_ids @> ARRAY[fn.sale_order_id])
                AND (po.idempotency_key LIKE 'auto_pv:dublado:%'
                     OR (po.supplier_id IS NULL AND po.status IN ('draft', 'suggested')
                         AND NOT EXISTS (SELECT 1 FROM base b WHERE b.sale_order_id = fn.sale_order_id
                                           AND b.product_id = fn.product_id)))
           ), 0) AS covered
      FROM face_need fn
      JOIN public.products p ON p.id = fn.product_id
  ),
  face_rows AS (
    SELECT fa.sale_order_number, fa.sale_order_id, fa.product_id,
           'dublado_faces'::text AS channel,
           CASE WHEN greatest(fa.qty - fa.free_stock - fa.covered, 0) <= 0.0001 THEN 'coberto'
                WHEN fa.supplier_id IS NULL AND ad.oc IS NOT NULL THEN 'atualizar'
                ELSE 'criar' END AS action,
           CASE WHEN fa.supplier_id IS NULL THEN ad.oc END AS oc_number,
           fa.supplier_id,
           coalesce(fa.supplier_name, 'A definir'),
           fa.product_name, fa.color,
           CASE WHEN greatest(fa.qty - fa.free_stock - fa.covered, 0) <= 0.0001 THEN fa.qty
                ELSE round(greatest(fa.qty - fa.free_stock - fa.covered, 0), 4) END AS quantity,
           fa.unit,
           CASE WHEN greatest(fa.qty - fa.free_stock - fa.covered, 0) <= 0.0001 THEN NULL
                WHEN fa.supplier_id IS NULL THEN 'draft' ELSE 'approved' END,
           CASE WHEN greatest(fa.qty - fa.free_stock - fa.covered, 0) <= 0.0001 THEN NULL
                WHEN fa.supplier_id IS NULL THEN 'pendente_aprovacao' ELSE 'dispensado' END,
           CASE WHEN fa.supplier_id IS NULL
                THEN 'Itens sem fornecedor (A definir). Aguardando definição de fornecedor. ' || fa.sale_order_number
                ELSE 'Faces do dublado (' || fa.dub_list || '). ' || fa.sale_order_number END,
           CASE WHEN greatest(fa.qty - fa.free_stock - fa.covered, 0) <= 0.0001 THEN 'dublado_face_coberta_estoque_ou_oc'
                WHEN fa.supplier_id IS NULL THEN 'dublado_face_sem_fornecedor_a_definir'
                ELSE 'dublado_face_oc_por_fornecedor' END
      FROM face_avail fa
      LEFT JOIN LATERAL (
        SELECT b.oc_number AS oc FROM base b
         WHERE b.sale_order_id = fa.sale_order_id AND b.supplier_id IS NULL AND b.oc_number IS NOT NULL
           AND EXISTS (SELECT 1 FROM public.purchase_orders po WHERE po.order_number = b.oc_number
                         AND po.supplier_id IS NULL AND po.status IN ('draft', 'suggested'))
         LIMIT 1
      ) ad ON true
  ),
  service_rows AS (
    SELECT s.sale_order_number, s.sale_order_id, s.dublagem_service_product_id,
           'dublado_servico'::text,
           CASE WHEN s.dublagem_service_product_id IS NULL THEN 'pendente_cadastro'
                WHEN coalesce((SELECT sum(public.po_item_open_qty_stock_unit(poi.quantity, poi.received_quantity, poi.unit, poi.product_id, poi.conversion_rate_snapshot))
                                 FROM public.purchase_orders po
                                 JOIN public.purchase_order_items poi ON poi.purchase_order_id = po.id
                                WHERE poi.product_id = s.dublagem_service_product_id
                                  AND po.status NOT IN ('cancelled', 'canceled', 'received')
                                  AND (po.linked_sale_order_ids @> ARRAY[s.sale_order_id]
                                       OR po.source_pv_ids @> ARRAY[s.sale_order_id])), 0) >= s.quantity - 0.0001
                  THEN 'coberto'
                ELSE 'criar' END,
           NULL::text,
           s.dublagem_supplier_id,
           coalesce((SELECT x.name FROM public.suppliers x WHERE x.id = s.dublagem_supplier_id), 'A definir'),
           'Serviço de dublagem · ' || s.product_name,
           s.color,
           s.quantity,
           'm'::text,
           CASE WHEN s.dublagem_service_product_id IS NULL THEN NULL
                WHEN s.dublagem_supplier_id IS NULL THEN 'draft' ELSE 'approved' END,
           CASE WHEN s.dublagem_service_product_id IS NULL THEN NULL
                WHEN s.dublagem_supplier_id IS NULL THEN 'pendente_aprovacao' ELSE 'dispensado' END,
           'Serviço de dublagem. ' || s.sale_order_number,
           CASE WHEN s.dublagem_service_product_id IS NULL THEN 'dublado_servico_sem_sku_de_servico'
                ELSE 'dublado_servico_dubladora' END
      FROM swap s
     WHERE s.mode = 'faces_dubladora'
  ),
  swapped_rows AS (
    SELECT s.sale_order_number, s.sale_order_id, s.product_id, 'dublado_pronto'::text,
           'substituir'::text, s.oc_number, s.supplier_id, s.supplier_name, s.product_name, s.color,
           s.quantity, s.unit, NULL::text, NULL::text,
           'Dublado pronto trocado pelas faces (modo ' || s.mode || ').',
           'dublado_troca_pronto_por_faces'::text
      FROM swap s
  ),
  missing_rows AS (
    SELECT DISTINCT ON (f.sale_order_id, f.dub_id, f.face)
           f.sale_order_number, f.sale_order_id, f.dub_id, 'dublado_faces'::text, 'pendente_cadastro'::text,
           NULL::text, NULL::uuid, 'A definir'::text,
           'Face ' || f.face || ' sem SKU: ' || f.missing_label, f.dub_color, f.quantity, 'm'::text,
           NULL::text, NULL::text,
           'Cadastre o SKU ' || f.missing_label || ' para trocar o dublado pronto pelas faces.',
           'dublado_face_sem_sku_mantem_pronto'::text
      FROM faces f
     WHERE f.product_id IS NULL
  )
  SELECT * FROM (
    SELECT b.* FROM base b
     WHERE NOT EXISTS (SELECT 1 FROM swap s WHERE s.sale_order_id = b.sale_order_id
                         AND s.product_id = b.product_id AND b.channel = 'materiais')
    UNION ALL SELECT * FROM face_rows
    UNION ALL SELECT * FROM service_rows
    UNION ALL SELECT * FROM swapped_rows
    UNION ALL SELECT * FROM missing_rows
  ) x
  ORDER BY 1, 4, 5, 8 NULLS LAST, 9, 10;
END;
$function$;

-- -----------------------------------------------------------------------------
-- Apply: soma o resíduo na unidade da linha
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_auto_purchase_orders(p_sale_order_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record;
  v_created integer := 0;
  v_updated integer := 0;
  v_skipped_items integer := 0;
  v_po public.purchase_orders;
  v_po_id uuid;
  v_idem text;
  v_frozen text[] := ARRAY['OC-01313', 'OC-01314'];
  v_exclude text[] := ARRAY['PV-00249', 'PV-00251'];
  v_unit_price numeric;
  v_unit text;
  v_removed_ready integer := 0;
BEGIN
  -- Marker oc_automatica_materiais_20270101069900_dublado
  IF NOT public.auto_purchase_orders_is_enabled() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'skipped', true,
      'reason', 'auto_purchase_orders_enabled=false',
      'created', 0,
      'updated', 0,
      'promoted', 0
    );
  END IF;

  PERFORM set_config('app.strap_po_engine', '1', true);

  FOR r IN
    SELECT *
      FROM public.preview_auto_purchase_orders(p_sale_order_ids)
     WHERE action IN ('criar', 'atualizar')
  LOOP
    IF r.sale_order_number = ANY (v_exclude) THEN
      v_skipped_items := v_skipped_items + 1;
      CONTINUE;
    END IF;
    IF r.oc_number = ANY (v_frozen) THEN
      v_skipped_items := v_skipped_items + 1;
      CONTINUE;
    END IF;

    v_po_id := NULL;
    v_po := NULL::public.purchase_orders;

    IF r.action = 'atualizar' THEN
      IF r.oc_number IS NULL THEN
        v_skipped_items := v_skipped_items + 1;
        CONTINUE;
      END IF;
      SELECT * INTO v_po
        FROM public.purchase_orders po
       WHERE po.order_number = r.oc_number
       FOR UPDATE;
      IF v_po.id IS NULL
         OR v_po.order_number = ANY (v_frozen)
         OR v_po.supplier_id IS NOT NULL
         OR v_po.status NOT IN ('draft', 'suggested')
      THEN
        v_skipped_items := v_skipped_items + 1;
        CONTINUE;
      END IF;
      v_po_id := v_po.id;
    END IF;

    IF r.action = 'criar' THEN
      IF r.supplier_id IS NULL THEN
        v_idem := format('auto_pv:nosupplier:%s', r.sale_order_id::text);
        SELECT * INTO v_po
          FROM public.purchase_orders po
         WHERE po.order_number <> ALL (v_frozen)
           AND po.supplier_id IS NULL
           AND po.status IN ('draft', 'suggested')
           AND (
             po.idempotency_key = v_idem
             OR po.idempotency_key = format('auto_pv:outbox:none:%s', r.sale_order_id::text)
             OR (
               po.linked_sale_order_ids @> ARRAY[r.sale_order_id]
               OR po.source_pv_ids @> ARRAY[r.sale_order_id]
             )
           )
         ORDER BY
           CASE WHEN po.source_type = 'per_pv' THEN 0 ELSE 1 END,
           po.created_at, po.id
         FOR UPDATE
         LIMIT 1;
        IF v_po.id IS NOT NULL THEN
          v_po_id := v_po.id;
        ELSE
          INSERT INTO public.purchase_orders(
            supplier_id, supplier_name, notes, total_value, auto_generated,
            status, approval_status, source_type,
            source_pv_ids, linked_sale_order_ids, idempotency_key
          ) VALUES (
            NULL,
            'A definir',
            r.notes,
            0,
            true,
            'draft',
            'pendente_aprovacao',
            'per_pv',
            ARRAY[r.sale_order_id],
            ARRAY[r.sale_order_id],
            v_idem
          ) RETURNING id INTO v_po_id;
          v_created := v_created + 1;
        END IF;
      ELSIF r.channel = 'tiras' THEN
        v_idem := format(
          'strap-po-pv:%s:%s:%s',
          r.supplier_id::text,
          r.sale_order_id::text,
          false
        );
        SELECT * INTO v_po
          FROM public.purchase_orders po
         WHERE po.idempotency_key = v_idem
           AND po.status NOT IN ('cancelled', 'canceled', 'received')
           AND po.order_number <> ALL (v_frozen)
         FOR UPDATE
         LIMIT 1;
        IF v_po.id IS NOT NULL THEN
          v_po_id := v_po.id;
        ELSE
          INSERT INTO public.purchase_orders(
            supplier_id, supplier_name, notes, total_value, auto_generated,
            status, approval_status, source_type,
            source_pv_ids, linked_sale_order_ids, idempotency_key
          ) VALUES (
            r.supplier_id,
            coalesce(r.supplier_name, 'A definir'),
            r.notes,
            0,
            true,
            'approved',
            'dispensado',
            'per_pv',
            ARRAY[r.sale_order_id],
            ARRAY[r.sale_order_id],
            v_idem
          ) RETURNING id INTO v_po_id;
          v_created := v_created + 1;
        END IF;
      ELSE
        v_idem := format(
          CASE WHEN r.channel LIKE 'dublado%%'
               THEN 'auto_pv:dublado:supplier:%s:%s'
               ELSE 'auto_pv:approved:supplier:%s:%s' END,
          r.supplier_id::text,
          r.sale_order_id::text
        );
        SELECT * INTO v_po
          FROM public.purchase_orders po
         WHERE po.idempotency_key = v_idem
           AND po.status NOT IN ('cancelled', 'canceled', 'received')
           AND po.order_number <> ALL (v_frozen)
         FOR UPDATE
         LIMIT 1;
        IF v_po.id IS NOT NULL THEN
          v_po_id := v_po.id;
        ELSE
          INSERT INTO public.purchase_orders(
            supplier_id, supplier_name, notes, total_value, auto_generated,
            status, approval_status, source_type,
            source_pv_ids, linked_sale_order_ids, idempotency_key
          ) VALUES (
            r.supplier_id,
            coalesce(r.supplier_name, 'A definir'),
            r.notes,
            0,
            true,
            'approved',
            'dispensado',
            'per_pv',
            ARRAY[r.sale_order_id],
            ARRAY[r.sale_order_id],
            v_idem
          ) RETURNING id INTO v_po_id;
          v_created := v_created + 1;
        END IF;
      END IF;
    END IF;

    IF v_po_id IS NULL THEN
      v_skipped_items := v_skipped_items + 1;
      CONTINUE;
    END IF;

    SELECT * INTO v_po FROM public.purchase_orders po WHERE po.id = v_po_id FOR UPDATE;
    IF v_po.order_number = ANY (v_frozen) THEN
      v_skipped_items := v_skipped_items + 1;
      CONTINUE;
    END IF;
    IF r.action = 'atualizar' AND v_po.supplier_id IS NOT NULL THEN
      v_skipped_items := v_skipped_items + 1;
      CONTINUE;
    END IF;

    IF r.action IN ('criar', 'atualizar') AND r.quantity > 0.0001 AND r.product_id IS NOT NULL THEN
      SELECT p.unit,
             coalesce(
               nullif(p.purchase_price, 0),
               nullif(p.unit_price, 0),
               (
                 SELECT poi.unit_price
                   FROM public.purchase_order_items poi
                   JOIN public.purchase_orders po ON po.id = poi.purchase_order_id
                  WHERE poi.product_id = r.product_id
                    AND coalesce(poi.unit_price, 0) > 0
                  ORDER BY po.created_at DESC, poi.id DESC
                  LIMIT 1
               )
             )
        INTO v_unit, v_unit_price
        FROM public.products p
       WHERE p.id = r.product_id;
      IF r.channel = 'dublado_servico' AND (v_unit_price IS NULL OR v_unit_price <= 0) THEN
        SELECT nullif(g.dublagem_service_price_per_m, 0) INTO v_unit_price
          FROM public.product_groups g
         WHERE g.dublagem_service_product_id = r.product_id
         LIMIT 1;
      END IF;
      IF v_unit_price IS NULL OR v_unit_price <= 0 THEN
        IF r.supplier_id IS NULL THEN
          v_unit_price := 0.01;
        ELSE
          RAISE EXCEPTION 'Produto % sem preço de compra positivo para OC automática',
            r.product_name;
        END IF;
      END IF;

      IF EXISTS (
        SELECT 1 FROM public.purchase_order_items poi
         WHERE poi.purchase_order_id = v_po_id
           AND poi.product_id = r.product_id
      ) THEN
        -- oc_unidade_normalizada_20270104010000: r.quantity é o RESÍDUO da
        -- falta na unidade de ESTOQUE (a cobertura já conta esta linha). Soma o
        -- resíduo convertido para a unidade da linha (ex.: 21384 cm → 213,84 m)
        -- em vez de greatest(), que misturava m com cm. Linha legada sem
        -- conversão congelada não aceita mudança de quantidade: fica como está.
        UPDATE public.purchase_order_items poi
           SET quantity = poi.quantity + round(
                 r.quantity / public.po_item_open_qty_stock_unit(1, 0, poi.unit, poi.product_id, poi.conversion_rate_snapshot),
                 4),
               suggested_quantity = coalesce(poi.suggested_quantity, 0) + round(
                 r.quantity / public.po_item_open_qty_stock_unit(1, 0, poi.unit, poi.product_id, poi.conversion_rate_snapshot),
                 4)
         WHERE poi.id = (
           SELECT x.id FROM public.purchase_order_items x
            WHERE x.purchase_order_id = v_po_id
              AND x.product_id = r.product_id
            ORDER BY x.id LIMIT 1
         )
           AND poi.generic_conversion_snapshot_version = 1;
        IF NOT FOUND THEN
          v_skipped_items := v_skipped_items + 1;
          CONTINUE;
        END IF;
      ELSE
        INSERT INTO public.purchase_order_items(
          purchase_order_id, product_id, quantity, suggested_quantity,
          unit_price, unit, color
        ) VALUES (
          v_po_id, r.product_id, r.quantity, r.quantity,
          coalesce(v_unit_price, 0), coalesce(r.unit, v_unit), r.color
        );
      END IF;

      v_updated := v_updated + 1;
    END IF;

  END LOOP;

  -- Dublado trocado pelas faces: tira o SKU pronto das OCs "A definir" em
  -- rascunho do mesmo PV (nunca de OC aprovada/com fornecedor).
  IF public.dublado_faces_is_enabled() THEN
    FOR r IN
      SELECT *
        FROM public.preview_auto_purchase_orders(p_sale_order_ids)
       WHERE action = 'substituir' AND channel = 'dublado_pronto'
    LOOP
      IF r.sale_order_number = ANY (v_exclude) THEN
        CONTINUE;
      END IF;
      DELETE FROM public.purchase_order_items poi
       USING public.purchase_orders po
       WHERE po.id = poi.purchase_order_id
         AND poi.product_id = r.product_id
         AND po.supplier_id IS NULL
         AND po.status IN ('draft', 'suggested')
         AND po.order_number <> ALL (v_frozen)
         AND (po.linked_sale_order_ids @> ARRAY[r.sale_order_id]
              OR po.source_pv_ids @> ARRAY[r.sale_order_id]);
      IF FOUND THEN
        v_removed_ready := v_removed_ready + 1;
      END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'skipped', false,
    'reason', 'applied',
    'dublado_pronto_removido', v_removed_ready,
    'created', v_created,
    'updated', v_updated,
    'promoted', 0,
    'skipped_items', v_skipped_items
  );
END;
$function$;
