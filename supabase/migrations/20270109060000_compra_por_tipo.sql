-- =============================================================================
-- Compra por tipo — leitura agrupável (Ordens de compra › Por tipo)
-- =============================================================================
-- Carimbo 20270109060000 (acima de 20270109050000, que está em outro PR).
--
-- Só leitura. Não grava OC, pedido, estoque, demanda nem reserva.
-- Não há tabela nova — o bloqueio do operador de corte vale para tabela,
-- e esta função não cria nenhuma.
--
-- Demanda: sale_orders Aprovado e Em Produção, não excluídos e não fechados
-- (is_closed_sale_order_status: Faturado, Expedido, Concluído, Finalizado s/ NF,
-- Cancelado, Cancelada). Rascunho e Pendente ficam de fora.
--
-- Linha de necessidade:
--   * material — compute_allocated_per_pv_purchase_need_lines (solado, napa,
--     palmilha, componente, embalagem). shortage já descontou o estoque livre.
--   * tira_pronta — demanda corrente buy_ready (ou compra do próprio SKU).
--     Não repete a linha se o motor de material já devolveu o mesmo produto.
--   * tira_interna — a tira é produzida; a compra é a napa (purchase_product).
--     O metro da tira não vira saldo a comprar do SKU acabado.
--
-- OC: saldo aberto na unidade de estoque (po_item_open_qty_stock_unit).
-- Cobre o saldo: pending, approved, sent, parcial.
-- Rascunho e sugerida aparecem e NÃO cobrem (o worker reescreve o rascunho
-- automático do PV). Cancelada e recebida não entram. OC de ateliê (napa que
-- vai ao prestador) não entra — não é estoque da fábrica.
-- po_source_type distingue a OC de tira (strap_demand) da OC de cabedal.
-- A tela desconta strap_demand só na tira feita em casa. Essa OC não cobre
-- a napa do motor, porque o motor não inclui o metro da tira.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.list_compra_por_tipo()
RETURNS TABLE (
  linha text,
  origem text,
  group_key text,
  group_name text,
  product_id uuid,
  product_name text,
  color text,
  unit text,
  stock_qty numeric,
  sale_order_id uuid,
  pv_number text,
  client_name text,
  pv_status text,
  delivery_date date,
  billing_week text,
  needed_at date,
  needed_qty numeric,
  shortage_qty numeric,
  base_product_id uuid,
  base_product_name text,
  base_group_name text,
  base_unit text,
  base_shortage_qty numeric,
  purchase_order_id uuid,
  po_number text,
  po_status text,
  po_open_qty numeric,
  po_need_date date,
  po_counts_as_cover boolean,
  po_pv_ids uuid[],
  supplier_name text,
  po_source_type text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
BEGIN
  -- compra_por_tipo_20270109060000
  IF NOT public.is_approved_user() THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH ativos AS (
    SELECT so.id,
           so.order_number,
           so.client_name,
           so.status,
           so.delivery_deadline,
           so.billing_week
      FROM public.sale_orders so
     WHERE so.deleted_at IS NULL
       AND so.status IN ('Aprovado', 'Em Produção')
       AND NOT public.is_closed_sale_order_status(so.status)
  ),
  alvo AS (
    SELECT COALESCE(array_agg(a.id), ARRAY[]::uuid[]) AS ids
      FROM ativos a
  ),
  engine AS (
    SELECT l.sale_order_id,
           l.material_id,
           l.needed_qty,
           l.shortage,
           l.color AS engine_color,
           l.unit AS engine_unit,
           l.product_name AS engine_name
      FROM public.compute_allocated_per_pv_purchase_need_lines(
             (SELECT ids FROM alvo),
             NULL
           ) l
     WHERE COALESCE(l.needed_qty, 0) > 0.0000001
        OR COALESCE(l.shortage, 0) > 0.0000001
  ),
  tiras AS (
    SELECT d.sale_order_id,
           d.finished_product_id,
           d.purchase_product_id,
           d.gross_required_m,
           d.replenishment_required_m,
           d.purchase_shortage_stock_unit,
           d.finished_stock_reserved_m,
           d.required_at,
           d.strap_deadline,
           d.base_purchase_by,
           CASE
             WHEN d.source_mode = 'buy_ready'
               OR d.purchase_product_id IS NOT DISTINCT FROM d.finished_product_id
             THEN 'tira_pronta'
             ELSE 'tira_interna'
           END AS origem_tira
      FROM public.sale_order_strap_demands d
      JOIN ativos so ON so.id = d.sale_order_id
     WHERE d.is_current
       AND d.status IN ('planned', 'pending', 'allocated', 'open')
  ),
  necessidade AS (
    SELECT 'necessidade'::text AS linha,
           'material'::text AS origem,
           COALESCE(pg.id::text, 'produto:' || p.id::text) AS group_key,
           COALESCE(NULLIF(btrim(pg.name), ''), p.name, e.engine_name) AS group_name,
           p.id AS product_id,
           COALESCE(p.name, e.engine_name) AS product_name,
           NULLIF(btrim(COALESCE(p.color, e.engine_color, '')), '') AS color,
           COALESCE(NULLIF(btrim(p.unit), ''), e.engine_unit) AS unit,
           COALESCE(p.quantity, 0) AS stock_qty,
           so.id AS sale_order_id,
           so.order_number AS pv_number,
           so.client_name,
           so.status AS pv_status,
           so.delivery_deadline AS delivery_date,
           so.billing_week,
           so.delivery_deadline AS needed_at,
           COALESCE(e.needed_qty, 0) AS needed_qty,
           COALESCE(e.shortage, 0) AS shortage_qty,
           NULL::uuid AS base_product_id,
           NULL::text AS base_product_name,
           NULL::text AS base_group_name,
           NULL::text AS base_unit,
           0::numeric AS base_shortage_qty,
           NULL::uuid AS purchase_order_id,
           NULL::text AS po_number,
           NULL::text AS po_status,
           NULL::numeric AS po_open_qty,
           NULL::date AS po_need_date,
           false AS po_counts_as_cover,
           NULL::uuid[] AS po_pv_ids,
           NULL::text AS supplier_name,
           NULL::text AS po_source_type
      FROM engine e
      JOIN ativos so ON so.id = e.sale_order_id
      JOIN public.products p ON p.id = e.material_id
      LEFT JOIN public.product_groups pg ON pg.id = p.group_id

    UNION ALL

    SELECT 'necessidade'::text,
           t.origem_tira,
           COALESCE(pg.id::text, 'produto:' || p.id::text),
           COALESCE(NULLIF(btrim(pg.name), ''), p.name),
           p.id,
           p.name,
           NULLIF(btrim(COALESCE(p.color, '')), ''),
           NULLIF(btrim(p.unit), ''),
           COALESCE(p.quantity, 0),
           so.id,
           so.order_number,
           so.client_name,
           so.status,
           so.delivery_deadline,
           so.billing_week,
           COALESCE(t.required_at, t.strap_deadline, t.base_purchase_by, so.delivery_deadline),
           COALESCE(t.gross_required_m, t.replenishment_required_m, 0),
           CASE
             WHEN t.origem_tira = 'tira_pronta'
               THEN COALESCE(t.purchase_shortage_stock_unit, 0)
             ELSE GREATEST(
               0,
               COALESCE(t.gross_required_m, 0) - COALESCE(t.finished_stock_reserved_m, 0)
             )
           END,
           CASE WHEN t.origem_tira = 'tira_interna' THEN bp.id ELSE NULL END,
           CASE WHEN t.origem_tira = 'tira_interna' THEN bp.name ELSE NULL END,
           CASE WHEN t.origem_tira = 'tira_interna' THEN bpg.name ELSE NULL END,
           CASE WHEN t.origem_tira = 'tira_interna' THEN NULLIF(btrim(bp.unit), '') ELSE NULL END,
           CASE
             WHEN t.origem_tira = 'tira_interna'
               THEN COALESCE(t.purchase_shortage_stock_unit, 0)
             ELSE 0
           END,
           NULL::uuid,
           NULL::text,
           NULL::text,
           NULL::numeric,
           NULL::date,
           false,
           NULL::uuid[],
           NULL::text,
           NULL::text
      FROM tiras t
      JOIN ativos so ON so.id = t.sale_order_id
      JOIN public.products p
        ON p.id = CASE
             WHEN t.origem_tira = 'tira_pronta'
               THEN COALESCE(t.purchase_product_id, t.finished_product_id)
             ELSE t.finished_product_id
           END
      LEFT JOIN public.product_groups pg ON pg.id = p.group_id
      LEFT JOIN public.products bp
        ON bp.id = t.purchase_product_id
       AND t.origem_tira = 'tira_interna'
      LEFT JOIN public.product_groups bpg ON bpg.id = bp.group_id
     WHERE (
            t.origem_tira = 'tira_interna'
            AND (
              COALESCE(t.gross_required_m, 0) > 0.0000001
              OR COALESCE(t.purchase_shortage_stock_unit, 0) > 0.0000001
            )
           )
        OR (
            t.origem_tira = 'tira_pronta'
            AND (
              COALESCE(t.gross_required_m, t.replenishment_required_m, 0) > 0.0000001
              OR COALESCE(t.purchase_shortage_stock_unit, 0) > 0.0000001
            )
            AND NOT EXISTS (
              SELECT 1
                FROM engine e
               WHERE e.sale_order_id = t.sale_order_id
                 AND e.material_id = COALESCE(t.purchase_product_id, t.finished_product_id)
            )
           )
  ),
  produtos AS (
    SELECT n.product_id AS id
      FROM necessidade n
     WHERE n.product_id IS NOT NULL
    UNION
    SELECT n.base_product_id
      FROM necessidade n
     WHERE n.base_product_id IS NOT NULL
  ),
  ocs AS (
    SELECT 'oc'::text AS linha,
           'oc'::text AS origem,
           COALESCE(pg.id::text, 'produto:' || p.id::text) AS group_key,
           COALESCE(NULLIF(btrim(pg.name), ''), p.name) AS group_name,
           p.id AS product_id,
           p.name AS product_name,
           NULLIF(btrim(COALESCE(p.color, '')), '') AS color,
           NULLIF(btrim(p.unit), '') AS unit,
           COALESCE(p.quantity, 0) AS stock_qty,
           NULL::uuid AS sale_order_id,
           NULL::text AS pv_number,
           NULL::text AS client_name,
           NULL::text AS pv_status,
           NULL::date AS delivery_date,
           NULL::text AS billing_week,
           NULL::date AS needed_at,
           0::numeric AS needed_qty,
           0::numeric AS shortage_qty,
           NULL::uuid AS base_product_id,
           NULL::text AS base_product_name,
           NULL::text AS base_group_name,
           NULL::text AS base_unit,
           0::numeric AS base_shortage_qty,
           po.id AS purchase_order_id,
           po.order_number AS po_number,
           po.status AS po_status,
           sum(public.po_item_open_qty_stock_unit(
             poi.quantity,
             poi.received_quantity,
             poi.unit,
             poi.product_id,
             poi.conversion_rate_snapshot
           )) AS po_open_qty,
           COALESCE(
             po.sector_need_date,
             po.purchase_by_date,
             po.promised_date,
             po.strap_manual_purchase_by_date
           ) AS po_need_date,
           lower(COALESCE(po.status, '')) IN ('pending', 'approved', 'sent', 'parcial')
             AS po_counts_as_cover,
           COALESCE(po.source_pv_ids, ARRAY[]::uuid[])
             || COALESCE(po.linked_sale_order_ids, ARRAY[]::uuid[]) AS po_pv_ids,
           s.name AS supplier_name,
           po.source_type AS po_source_type
      FROM public.purchase_order_items poi
      JOIN public.purchase_orders po ON po.id = poi.purchase_order_id
      JOIN produtos pr ON pr.id = poi.product_id
      JOIN public.products p ON p.id = poi.product_id
      LEFT JOIN public.product_groups pg ON pg.id = p.group_id
      LEFT JOIN public.suppliers s ON s.id = po.supplier_id
     WHERE poi.product_id IS NOT NULL
       AND lower(COALESCE(po.status, '')) NOT IN (
             'cancelled', 'canceled', 'cancelada',
             'received', 'recebida', 'receiving'
           )
       AND NOT EXISTS (
         SELECT 1
           FROM public.strap_atelier_jobs j
          WHERE j.purchase_order_id = po.id
       )
     GROUP BY po.id, p.id, pg.id, s.name
    HAVING sum(public.po_item_open_qty_stock_unit(
             poi.quantity,
             poi.received_quantity,
             poi.unit,
             poi.product_id,
             poi.conversion_rate_snapshot
           )) > 0.0000001
  )
  SELECT n.linha, n.origem, n.group_key, n.group_name, n.product_id, n.product_name,
         n.color, n.unit, n.stock_qty, n.sale_order_id, n.pv_number, n.client_name,
         n.pv_status, n.delivery_date, n.billing_week, n.needed_at, n.needed_qty,
         n.shortage_qty, n.base_product_id, n.base_product_name, n.base_group_name,
         n.base_unit, n.base_shortage_qty, n.purchase_order_id, n.po_number,
         n.po_status, n.po_open_qty, n.po_need_date, n.po_counts_as_cover,
         n.po_pv_ids, n.supplier_name, n.po_source_type
    FROM necessidade n
  UNION ALL
  SELECT o.linha, o.origem, o.group_key, o.group_name, o.product_id, o.product_name,
         o.color, o.unit, o.stock_qty, o.sale_order_id, o.pv_number, o.client_name,
         o.pv_status, o.delivery_date, o.billing_week, o.needed_at, o.needed_qty,
         o.shortage_qty, o.base_product_id, o.base_product_name, o.base_group_name,
         o.base_unit, o.base_shortage_qty, o.purchase_order_id, o.po_number,
         o.po_status, o.po_open_qty, o.po_need_date, o.po_counts_as_cover,
         o.po_pv_ids, o.supplier_name, o.po_source_type
    FROM ocs o;
END;
$fn$;

COMMENT ON FUNCTION public.list_compra_por_tipo() IS
  'Leitura da compra por tipo de item (grupo do cadastro) para pedidos Aprovado e Em Produção. Não grava OC, pedido nem estoque. 20270109060000.';

REVOKE ALL ON FUNCTION public.list_compra_por_tipo() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_compra_por_tipo() TO authenticated, service_role;
