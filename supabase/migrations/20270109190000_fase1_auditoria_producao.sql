-- Fase 1 da auditoria de produção (23/12/2026).
-- Não altera PV-00249, PV-00251, LOTE-00004 nem OC-01396.
-- Não mexe em flags do motor, no contador FP nem na sequência de PV.
-- Sem backfill de recebimento histórico.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Uma assinatura canônica de sale_order_item_strap_needs.
--    A auditoria 2 criou (uuid) sem remover (uuid, jsonb, numeric).
--    Chamada com um uuid ficou ambígua ("is not unique").
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.sale_order_item_strap_needs_scoped(
  p_item_id uuid,
  p_grade jsonb DEFAULT NULL,
  p_quantity numeric DEFAULT NULL
) RETURNS TABLE(
  technical_strap_line_id uuid,
  label text,
  product_id uuid,
  product_name text,
  required_m numeric,
  origin text,
  group_id uuid,
  base_group_id uuid,
  color_id uuid
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_item public.sale_order_items%ROWTYPE;
  v_line jsonb;
  v_src jsonb;
  v_lid text;
BEGIN
  SELECT * INTO v_item FROM public.sale_order_items i WHERE i.id = p_item_id;
  IF NOT FOUND OR jsonb_typeof(v_item.strap_colors) IS DISTINCT FROM 'array' THEN
    RETURN;
  END IF;
  FOR v_line IN SELECT l.value FROM jsonb_array_elements(v_item.strap_colors) l(value)
  LOOP
    v_lid := coalesce(nullif(v_line ->> 'technical_strap_line_id', ''), v_line ->> 'id');
    v_src := coalesce(v_item.strap_sourcing, '{}'::jsonb) -> v_lid;
    IF v_src IS NULL OR coalesce(v_src ->> 'product_id', '') !~* '^[0-9a-f-]{36}$' THEN
      CONTINUE;
    END IF;
    technical_strap_line_id := v_lid::uuid;
    label := coalesce(nullif(v_line ->> 'label', ''), 'TIRA');
    product_id := (v_src ->> 'product_id')::uuid;
    product_name := v_src ->> 'product_name';
    required_m := private.strap_line_required_m(
      v_line,
      coalesce(p_grade, v_item.grade),
      coalesce(p_quantity, v_item.quantity::numeric)
    );
    origin := coalesce(nullif(v_src ->> 'origin', ''), 'comprar_pronto');
    group_id := nullif(v_line ->> 'group_id', '')::uuid;
    base_group_id := nullif(v_src ->> 'base_group_id', '')::uuid;
    color_id := nullif(v_src ->> 'color_id', '')::uuid;
    IF required_m > 0 THEN
      RETURN NEXT;
    END IF;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.sale_order_item_strap_needs_scoped(uuid, jsonb, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sale_order_item_strap_needs_scoped(uuid, jsonb, numeric) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION private.order_strap_consumption_items(
  p_item_id uuid,
  p_grade jsonb,
  p_quantity numeric
) RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'product_id', n.product_id,
           'product_name', p.name,
           'required', n.required_m,
           'unit', 'm',
           'debit_mode', 'soft',
           'component', 'Tira',
           'source', 'strap',
           'matched_by', 'strap_sku'
         ) ORDER BY p.name), '[]'::jsonb)
    FROM (
      SELECT sn.product_id, sum(sn.required_m) AS required_m
        FROM public.sale_order_item_strap_needs_scoped(p_item_id, p_grade, p_quantity) sn
       GROUP BY sn.product_id
    ) n
    JOIN public.products p ON p.id = n.product_id
   WHERE p_item_id IS NOT NULL;
$function$;

CREATE OR REPLACE FUNCTION public.strap_needs_batch(p_requests jsonb)
RETURNS TABLE(
  request_key text,
  sale_order_item_id uuid,
  technical_strap_line_id uuid,
  label text,
  product_id uuid,
  product_name text,
  required_m numeric,
  origin text,
  group_id uuid,
  base_group_id uuid,
  color_id uuid
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT r.value ->> 'key',
         public.try_parse_uuid(r.value ->> 'sale_order_item_id'),
         n.technical_strap_line_id, n.label, n.product_id, n.product_name,
         n.required_m, n.origin, n.group_id, n.base_group_id, n.color_id
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(p_requests) = 'array' THEN p_requests ELSE '[]'::jsonb END
    ) r(value)
    CROSS JOIN LATERAL public.sale_order_item_strap_needs_scoped(
      public.try_parse_uuid(r.value ->> 'sale_order_item_id'),
      CASE WHEN jsonb_typeof(r.value -> 'grade') = 'object' THEN r.value -> 'grade' END,
      CASE WHEN coalesce(r.value ->> 'quantity', '') ~ '^\s*[0-9]+(\.[0-9]+)?\s*$'
           THEN (r.value ->> 'quantity')::numeric END
    ) n
   WHERE public.is_approved_user();
$function$;

CREATE OR REPLACE FUNCTION private.purchasable_strap_consumption_lines(p_item_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_out jsonb;
BEGIN
  IF p_item_id IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'product_id', x.product_id,
           'product_name', p.name,
           'color', coalesce(p.color, ''),
           'required', x.required_m,
           'unit', 'm',
           'component', 'Tira',
           'matched_by', 'strap_sku'
         )), '[]'::jsonb)
    INTO v_out
    FROM (
      SELECT sn.product_id, sum(sn.required_m) AS required_m
        FROM public.sale_order_item_strap_needs(p_item_id) sn
       WHERE sn.product_id IS NOT NULL
         AND (
           sn.source_mode = 'buy_ready'
           OR sn.origem = 'sku_acabado'
         )
       GROUP BY sn.product_id
    ) x
    JOIN public.products p ON p.id = x.product_id
   WHERE x.required_m > 0;
  RETURN v_out;
END;
$function$;

DROP FUNCTION IF EXISTS public.sale_order_item_strap_needs(uuid, jsonb, numeric);

COMMENT ON FUNCTION public.sale_order_item_strap_needs(uuid) IS
  'Necessidade de tira do item. Assinatura canônica única. Grade/quantidade de OP usam sale_order_item_strap_needs_scoped.';

-- ---------------------------------------------------------------------------
-- 2. OC vencida não chega hoje. Solado sem data confirmada não desbloqueia.
--    Com data confirmada, a OP pode seguir até o setor anterior à Solagem.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.motor_material_eta(p_product_id uuid, p_sale_order_id uuid DEFAULT NULL)
RETURNS date
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH oc AS (
    SELECT po.promised_date AS eta,
           (p_sale_order_id IS NOT NULL
            AND (p_sale_order_id = ANY (COALESCE(po.linked_sale_order_ids, ARRAY[]::uuid[]))
                 OR p_sale_order_id = ANY (COALESCE(po.source_pv_ids, ARRAY[]::uuid[])))) AS linked
      FROM public.purchase_orders po
      JOIN public.purchase_order_items poi ON poi.purchase_order_id = po.id
     WHERE poi.product_id = p_product_id
       AND COALESCE(po.status, '') IN ('pending', 'approved', 'sent', 'parcial')
       AND po.cancelled_at IS NULL
       AND po.received_at IS NULL
       AND poi.received_at IS NULL
       AND po.promised_date IS NOT NULL
       AND po.promised_date >= public.br_today()
  )
  SELECT COALESCE(
    (SELECT min(eta) FROM oc WHERE linked),
    (SELECT min(eta) FROM oc)
  );
$function$;

COMMENT ON FUNCTION public.motor_material_eta(uuid, uuid) IS
  'Chegada confirmada do material: menor promised_date ainda vigente de OC aberta. OC vencida, sem data ou só rascunho devolve NULL — não conta como chegada hoje.';

ALTER TABLE public.production_motor_state
  ADD COLUMN IF NOT EXISTS sole_eta date,
  ADD COLUMN IF NOT EXISTS sole_arrival_confirmed boolean NOT NULL DEFAULT false;

DO $patch_gate$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := pg_get_functiondef('public.recompute_production_schedule_impl_249(text)'::regprocedure);

  v_old := $old$         (SELECT MAX(e.eta) FROM _rq_short s JOIN _rq_eta e
             ON e.product_id = s.product_id AND e.sale_order_id IS NOT DISTINCT FROM s.sale_order_id
           WHERE s.order_id = q.order_id AND s.is_sole) AS sole_eta,$old$;
  v_new := $new$         (SELECT MAX(e.eta) FROM _rq_short s JOIN _rq_eta e
             ON e.product_id = s.product_id AND e.sale_order_id IS NOT DISTINCT FROM s.sale_order_id
           WHERE s.order_id = q.order_id AND s.is_sole) AS sole_eta,
         EXISTS (
           SELECT 1 FROM _rq_short s
            WHERE s.order_id = q.order_id AND s.is_sole
         ) AS sole_short,
         (
           EXISTS (SELECT 1 FROM _rq_short s WHERE s.order_id = q.order_id AND s.is_sole)
           AND NOT EXISTS (
             SELECT 1
               FROM _rq_short s
               JOIN _rq_eta e
                 ON e.product_id = s.product_id
                AND e.sale_order_id IS NOT DISTINCT FROM s.sale_order_id
              WHERE s.order_id = q.order_id
                AND s.is_sole
                AND e.eta IS NULL
           )
         ) AS sole_confirmed,$new$;
  IF position('AS sole_confirmed' IN v_def) = 0 THEN
    IF position(v_old IN v_def) = 0 THEN
      RAISE EXCEPTION 'recompute: âncora sole_eta não encontrada';
    END IF;
    v_def := replace(v_def, v_old, v_new);
  END IF;

  v_old := $old$             CASE WHEN b.sector = 'Solagem' THEN gt.sole_eta END$old$;
  v_new := $new$             CASE
               WHEN b.sector = 'Solagem' AND gt.sole_short AND NOT gt.sole_confirmed
                 THEN DATE '9999-12-31'
               WHEN b.sector = 'Solagem' THEN gt.sole_eta
             END$new$;
  IF position('gt.sole_short AND NOT gt.sole_confirmed' IN v_def) = 0 THEN
    IF position(v_old IN v_def) = 0 THEN
      RAISE EXCEPTION 'recompute: âncora Solagem não encontrada';
    END IF;
    v_def := replace(v_def, v_old, v_new);
  END IF;

  v_old := $old$    earliest_start, cabedal_expected_return, material_eta, wait_reason,
    projected_completion, recalc_run_id, computed_at
  )
  SELECT q.order_id, q.real_order_id, q.sale_order_id, q.sale_order_item_id, q.is_virtual, q.item_class,
         q.billing_anchor, q.is_urgent, q.pv_progress, q.prio, q.pairs,
         GREATEST(
           CASE WHEN q.item_class = 'complexo' THEN g.cab_ready END,
           CASE WHEN g.not_started THEN g.mat_eta END
         ),
         g.cab_ready,
         CASE WHEN g.not_started THEN g.mat_eta END,
         CASE
           WHEN q.item_class = 'complexo' AND g.cab_ready IS NOT NULL AND g.cab_ready > v_today
             THEN 'aguardando_prestador'
           WHEN g.not_started AND g.mat_eta IS NOT NULL AND g.mat_eta > v_today
             THEN 'aguardando_material'
           WHEN g.sole_eta IS NOT NULL AND g.sole_eta > v_today
             THEN 'aguardando_solado'
         END,$old$;
  v_new := $new$    earliest_start, cabedal_expected_return, material_eta, wait_reason,
    projected_completion, recalc_run_id, computed_at,
    sole_eta, sole_arrival_confirmed
  )
  SELECT q.order_id, q.real_order_id, q.sale_order_id, q.sale_order_item_id, q.is_virtual, q.item_class,
         q.billing_anchor, q.is_urgent, q.pv_progress, q.prio, q.pairs,
         GREATEST(
           CASE WHEN q.item_class = 'complexo' THEN g.cab_ready END,
           CASE WHEN g.not_started THEN g.mat_eta END,
           CASE WHEN g.not_started AND EXISTS (
             SELECT 1 FROM _rq_short s
              WHERE s.order_id = q.order_id AND NOT s.is_sole
           ) AND g.mat_eta IS NULL THEN DATE '9999-12-31' END
         ),
         g.cab_ready,
         CASE WHEN g.not_started THEN g.mat_eta END,
         CASE
           WHEN q.item_class = 'complexo' AND g.cab_ready IS NOT NULL AND g.cab_ready > v_today
             THEN 'aguardando_prestador'
           WHEN g.not_started AND EXISTS (
             SELECT 1 FROM _rq_short s
              WHERE s.order_id = q.order_id AND NOT s.is_sole
           ) AND (g.mat_eta IS NULL OR g.mat_eta > v_today)
             THEN 'aguardando_material'
           WHEN g.sole_short AND (NOT g.sole_confirmed OR g.sole_eta > v_today)
             THEN 'aguardando_solado'
         END,$new$;
  IF position('sole_arrival_confirmed' IN v_def) = 0 THEN
    IF position(v_old IN v_def) = 0 THEN
      RAISE EXCEPTION 'recompute: âncora wait_reason não encontrada';
    END IF;
    v_def := replace(v_def, v_old, v_new);
  END IF;

  v_old := $old$         CASE
           WHEN g.sole_short AND (NOT g.sole_confirmed OR g.sole_eta > v_today)
             THEN 'aguardando_solado'
         END,
         (SELECT MAX(a.date) FROM _rq_out a WHERE a.order_id = q.order_id),
         v_run, now()$old$;
  v_new := $new$         CASE
           WHEN g.sole_short AND (NOT g.sole_confirmed OR g.sole_eta > v_today)
             THEN 'aguardando_solado'
         END,
         (SELECT MAX(a.date) FROM _rq_out a WHERE a.order_id = q.order_id),
         v_run, now(),
         g.sole_eta,
         COALESCE(g.sole_confirmed, false)$new$;
  IF position('COALESCE(g.sole_confirmed, false)' IN v_def) = 0 THEN
    IF position(v_old IN v_def) = 0 THEN
      RAISE EXCEPTION 'recompute: âncora insert sole não encontrada';
    END IF;
    v_def := replace(v_def, v_old, v_new);
  END IF;

  EXECUTE v_def;
END;
$patch_gate$;

DO $patch_candidates$
DECLARE
  v_def text;
  v_old text := $old$           COALESCE(
             s.wait_reason IS NOT NULL
             AND (s.wait_reason = 'aguardando_solado' OR s.earliest_start > public.br_today()),
             false
           ) AS blocked$old$;
  v_new text := $new$           COALESCE(
             (
               s.wait_reason = 'aguardando_solado'
               AND NOT COALESCE(s.sole_arrival_confirmed, false)
             )
             OR (
               s.wait_reason IS NOT NULL
               AND s.wait_reason IS DISTINCT FROM 'aguardando_solado'
               AND s.earliest_start > public.br_today()
             )
             OR (
               s.wait_reason = 'aguardando_solado'
               AND COALESCE(s.sole_arrival_confirmed, false)
               AND s.earliest_start > public.br_today()
             ),
             false
           ) AS blocked$new$;
BEGIN
  v_def := pg_get_functiondef('public.production_motor_candidates()'::regprocedure);
  IF position('sole_arrival_confirmed' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'production_motor_candidates: âncora blocked não encontrada';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_candidates$;

DO $patch_material_gate$
DECLARE
  v_def text;
  v_old text := $old$          SELECT pg_catalog.max(coalesce(po.promised_date, po.purchase_by_date))
            FROM public.purchase_orders po
            JOIN public.purchase_order_items poi ON poi.purchase_order_id = po.id
           WHERE poi.product_id = n.product_id
             AND pg_catalog.lower(coalesce(po.status, '')) NOT IN (
               'cancelled', 'canceled', 'cancelado', 'cancelada',
               'received', 'recebido', 'completed', 'concluido', 'concluído'
             )$old$;
  v_new text := $new$          SELECT pg_catalog.max(po.promised_date)
            FROM public.purchase_orders po
            JOIN public.purchase_order_items poi ON poi.purchase_order_id = po.id
           WHERE poi.product_id = n.product_id
             AND po.promised_date IS NOT NULL
             AND po.promised_date >= CURRENT_DATE
             AND pg_catalog.lower(coalesce(po.status, '')) IN (
               'pending', 'approved', 'sent', 'parcial'
             )$new$;
BEGIN
  v_def := pg_get_functiondef('public.check_order_material_gate(uuid)'::regprocedure);
  IF position('po.promised_date >= CURRENT_DATE' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'check_order_material_gate: âncora de ETA não encontrada';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_material_gate$;

CREATE OR REPLACE VIEW public.v_mrp_needs AS
 WITH demand AS (
         SELECT d_1.product_id,
            d_1.product_name,
            d_1.total_required,
            d_1.earliest_deadline,
            d_1.orders_count,
            d_1.order_ids,
            d_1.conversion_warning
           FROM fn_projected_demand() d_1(product_id, product_name, total_required, earliest_deadline, orders_count, order_ids, conversion_warning)
        ), po_open AS (
         SELECT poi.product_id,
            sum(poi.quantity) AS qty_in_pipeline
           FROM purchase_order_items poi
             JOIN purchase_orders po_1 ON po_1.id = poi.purchase_order_id
          WHERE po_1.status <> ALL (ARRAY['cancelled'::text, 'received'::text, 'suggested'::text])
            AND po_1.promised_date IS NOT NULL
            AND po_1.promised_date >= CURRENT_DATE
          GROUP BY poi.product_id
        ), reserved AS (
         SELECT mr.product_id,
            sum(mr.quantity_reserved - mr.quantity_consumed) AS qty_reserved
           FROM material_reservations mr
          WHERE mr.status = ANY (ARRAY['reserved'::text, 'partially_consumed'::text])
          GROUP BY mr.product_id
        ), wave_deadline AS (
         SELECT sm.product_id,
            min(pw.purchase_deadline) AS wave_purchase_deadline
           FROM production_waves pw
             JOIN production_wave_items pwi ON pwi.wave_id = pw.id
             JOIN production_wave_item_sources pwis ON pwis.wave_item_id = pwi.id
             JOIN sale_order_items soi ON soi.id = pwis.sale_order_item_id
             JOIN sheet_materials sm ON sm.sheet_id = soi.reference_id
          WHERE (pw.status::text <> ALL (ARRAY['finished'::text, 'cancelled'::text])) AND pw.purchase_deadline IS NOT NULL AND soi.production_excluded_at IS NULL
          GROUP BY sm.product_id
        ), box_po AS (
         SELECT poi.box_type_id,
            sum(poi.quantity) AS qty_in_pipeline
           FROM purchase_order_items poi
             JOIN purchase_orders po_1 ON po_1.id = poi.purchase_order_id
          WHERE poi.box_type_id IS NOT NULL
            AND (po_1.status <> ALL (ARRAY['cancelled'::text, 'received'::text, 'suggested'::text]))
            AND po_1.promised_date IS NOT NULL
            AND po_1.promised_date >= CURRENT_DATE
          GROUP BY poi.box_type_id
        ), pkg_demand AS (
         SELECT d.box_type_id,
            d.boxes_required,
            d.earliest_deadline,
            d.orders_count
           FROM fn_projected_packaging_demand() d(box_type_id, boxes_required, earliest_deadline, orders_count)
        )
 SELECT p.id AS product_id,
    p.name AS product_name,
    p.sku,
    p.category,
    p.unit,
    p.unit_price,
    p.purchase_order_unit,
    COALESCE(p.conversion_rate, 1::numeric) AS conversion_rate,
    p.min_order_quantity,
    p.lead_time_days,
    p.preferred_supplier_id,
    s.name AS supplier_name,
    p.min_stock,
    p.quantity AS on_hand,
    COALESCE(r.qty_reserved, 0::numeric) AS reserved,
    GREATEST(p.quantity - COALESCE(r.qty_reserved, 0::numeric), 0::numeric) AS available_now,
    COALESCE(po.qty_in_pipeline, 0::numeric) AS qty_in_po,
    COALESCE(d.total_required, 0::numeric) AS projected_demand,
    d.earliest_deadline,
    d.orders_count,
    GREATEST(COALESCE(d.total_required, 0::numeric) + p.min_stock - p.quantity - COALESCE(po.qty_in_pipeline, 0::numeric), 0::numeric) AS suggested_qty,
    COALESCE(wd.wave_purchase_deadline, compute_po_purchase_by_date(d.order_ids), add_business_days(d.earliest_deadline, - COALESCE(p.lead_time_days, 0))) AS order_by_date,
    d.conversion_warning,
    false AS is_packaging,
    COALESCE(p.is_artisanal, false) AS is_artisanal
   FROM products p
     LEFT JOIN demand d ON d.product_id = p.id
     LEFT JOIN po_open po ON po.product_id = p.id
     LEFT JOIN reserved r ON r.product_id = p.id
     LEFT JOIN wave_deadline wd ON wd.product_id = p.id
     LEFT JOIN suppliers s ON s.id = p.preferred_supplier_id
  WHERE COALESCE(d.total_required, 0::numeric) > 0::numeric OR p.quantity < p.min_stock OR d.conversion_warning IS NOT NULL
UNION ALL
 SELECT bt.id AS product_id,
    bt.nome AS product_name,
    NULL::text AS sku,
    'Embalagem'::text AS category,
        CASE
            WHEN bt.tipo::text = 'fitilho'::text THEN 'm'::text
            ELSE 'cx'::text
        END AS unit,
    bt.unit_price,
        CASE
            WHEN bt.tipo::text = 'fitilho'::text THEN 'm'::text
            ELSE 'cx'::text
        END AS purchase_order_unit,
    1::numeric AS conversion_rate,
    NULL::numeric AS min_order_quantity,
    0 AS lead_time_days,
    bt.supplier_id AS preferred_supplier_id,
    s.name AS supplier_name,
    bt.min_stock,
    bt.quantity AS on_hand,
    0::numeric AS reserved,
    GREATEST(bt.quantity - 0::numeric, 0::numeric) AS available_now,
    COALESCE(bpo.qty_in_pipeline, 0::numeric) AS qty_in_po,
    COALESCE(pd.boxes_required, 0::numeric) AS projected_demand,
    pd.earliest_deadline,
    pd.orders_count,
    GREATEST(COALESCE(pd.boxes_required, 0::numeric) + COALESCE(bt.min_stock, 0::numeric) - bt.quantity - COALESCE(bpo.qty_in_pipeline, 0::numeric), 0::numeric) AS suggested_qty,
    pd.earliest_deadline AS order_by_date,
    NULL::text AS conversion_warning,
    true AS is_packaging,
    false AS is_artisanal
   FROM box_types bt
     LEFT JOIN pkg_demand pd ON pd.box_type_id = bt.id
     LEFT JOIN box_po bpo ON bpo.box_type_id = bt.id
     LEFT JOIN suppliers s ON s.id = bt.supplier_id
  WHERE bt.active = true AND (COALESCE(pd.boxes_required, 0::numeric) > 0::numeric OR bt.quantity < COALESCE(bt.min_stock, 0::numeric));

-- ---------------------------------------------------------------------------
-- 3. Recebimento grava recibo, data e quantidade. Parcial também marca a data.
-- ---------------------------------------------------------------------------

ALTER TABLE public.purchase_receipts
  ALTER COLUMN invoice_number DROP NOT NULL,
  ALTER COLUMN invoice_issue_date DROP NOT NULL;

ALTER TABLE public.purchase_receipts
  DROP CONSTRAINT IF EXISTS purchase_receipts_invoice_ck;

ALTER TABLE public.purchase_receipts
  ADD CONSTRAINT purchase_receipts_invoice_ck CHECK (
    (
      invoice_number IS NULL
      AND invoice_key IS NULL
    )
    OR (
      NULLIF(btrim(invoice_number), ''::text) IS NOT NULL
      AND (invoice_key IS NULL OR NULLIF(btrim(invoice_key), ''::text) IS NOT NULL)
    )
  );

CREATE OR REPLACE FUNCTION public.record_generic_purchase_receipt(
  p_purchase_order_id uuid,
  p_received_items jsonb,
  p_received_date date,
  p_invoice_id uuid,
  p_actor_id uuid,
  p_idempotency_key text,
  p_payload_hash text,
  p_correlation_id uuid
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_receipt_id uuid;
  v_item jsonb;
  v_poi public.purchase_order_items%ROWTYPE;
  v_invoice_number text;
  v_invoice_key text;
  v_invoice_date date;
  v_price numeric;
  v_rate numeric;
  v_qty numeric;
  v_stock numeric;
BEGIN
  IF p_purchase_order_id IS NULL OR p_idempotency_key IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT id INTO v_receipt_id
    FROM public.purchase_receipts
   WHERE operation_type = 'generic_purchase_receipt'
     AND idempotency_key = p_idempotency_key;
  IF v_receipt_id IS NOT NULL THEN
    RETURN v_receipt_id;
  END IF;

  IF p_invoice_id IS NOT NULL THEN
    SELECT NULLIF(btrim(i.invoice_number), ''),
           NULLIF(btrim(i.invoice_key), ''),
           i.issue_date
      INTO v_invoice_number, v_invoice_key, v_invoice_date
      FROM public.invoices i
     WHERE i.id = p_invoice_id;
  END IF;

  INSERT INTO public.purchase_receipts (
    purchase_order_id, invoice_number, invoice_key, invoice_issue_date, received_at,
    installments_snapshot, status, confirmed_by,
    operation_type, idempotency_key, payload_hash, correlation_id
  ) VALUES (
    p_purchase_order_id, v_invoice_number, v_invoice_key, v_invoice_date,
    COALESCE(p_received_date::timestamptz, now()),
    '[]'::jsonb, 'confirmed',
    CASE WHEN EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = p_actor_id)
         THEN p_actor_id END,
    'generic_purchase_receipt', p_idempotency_key,
    COALESCE(p_payload_hash, p_idempotency_key),
    COALESCE(p_correlation_id, gen_random_uuid())
  )
  RETURNING id INTO v_receipt_id;

  FOR v_item IN
    SELECT value FROM jsonb_array_elements(COALESCE(p_received_items, '[]'::jsonb))
  LOOP
    IF NULLIF(v_item ->> 'product_id', '') IS NULL THEN
      CONTINUE;
    END IF;
    SELECT * INTO v_poi
      FROM public.purchase_order_items
     WHERE id = NULLIF(v_item ->> 'item_id', '')::uuid;
    v_qty := COALESCE((v_item ->> 'purchase_quantity')::numeric, 0);
    v_stock := COALESCE((v_item ->> 'stock_quantity')::numeric, v_qty);
    v_rate := COALESCE(NULLIF((v_item ->> 'conversion_factor')::numeric, 0), 1);
    v_price := GREATEST(COALESCE(v_poi.unit_price, 0), 0.0001);
    IF v_qty <= 0 THEN
      CONTINUE;
    END IF;
    INSERT INTO public.purchase_receipt_items (
      purchase_receipt_id, purchase_order_id, purchase_order_item_id, product_id,
      delivered_quantity, accepted_quantity, rejected_quantity, accepted_stock_quantity,
      conversion_rate_snapshot, actual_unit_price_purchase, effective_unit_cost_stock,
      received_at, received_by, operation_type, idempotency_key, payload_hash, correlation_id
    ) VALUES (
      v_receipt_id, p_purchase_order_id, v_poi.id, (v_item ->> 'product_id')::uuid,
      v_qty, v_qty, 0, GREATEST(v_stock, 0),
      v_rate, v_price, v_price / v_rate,
      COALESCE(p_received_date::timestamptz, now()),
      CASE WHEN EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = p_actor_id)
           THEN p_actor_id END,
      'generic_purchase_receipt_item',
      p_idempotency_key || ':' || COALESCE(v_item ->> 'item_id', v_item ->> 'product_id'),
      COALESCE(p_payload_hash, p_idempotency_key),
      COALESCE(p_correlation_id, gen_random_uuid())
    );
  END LOOP;

  RETURN v_receipt_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_generic_purchase_receipt(uuid, jsonb, date, uuid, uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_generic_purchase_receipt(uuid, jsonb, date, uuid, uuid, text, text, uuid) TO authenticated, service_role;

DO $patch_receive$
DECLARE
  v_def text;
  v_old text := $old$    UPDATE public.purchase_orders purchase_order SET
      status = CASE WHEN v_is_complete THEN 'received' ELSE 'parcial' END,
      received_date = CASE WHEN v_is_complete
        THEN COALESCE(NULLIF(v_payload ->> 'received_date', '')::date, CURRENT_DATE)
        ELSE purchase_order.received_date END,
      received_at = CASE WHEN v_is_complete THEN pg_catalog.now() ELSE purchase_order.received_at END,
      updated_at = pg_catalog.now()
    WHERE purchase_order.id = v_po.id
    RETURNING * INTO v_po;$old$;
  v_new text := $new$    UPDATE public.purchase_orders purchase_order SET
      status = CASE WHEN v_is_complete THEN 'received' ELSE 'parcial' END,
      received_date = COALESCE(
        purchase_order.received_date,
        NULLIF(v_payload ->> 'received_date', '')::date,
        CURRENT_DATE
      ),
      received_at = COALESCE(purchase_order.received_at, pg_catalog.now()),
      updated_at = pg_catalog.now()
    WHERE purchase_order.id = v_po.id
    RETURNING * INTO v_po;
    PERFORM public.record_generic_purchase_receipt(
      v_po.id,
      v_received_items,
      COALESCE(NULLIF(v_payload ->> 'received_date', '')::date, CURRENT_DATE),
      NULLIF(v_payload ->> 'invoice_id', '')::uuid,
      v_actor_id,
      p_client_request_id::text,
      v_request_hash,
      p_client_request_id
    );$new$;
BEGIN
  v_def := pg_get_functiondef('public.execute_purchase_order_command(text,jsonb,uuid,uuid,timestamptz)'::regprocedure);
  IF position('record_generic_purchase_receipt' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'execute_purchase_order_command: âncora de recebimento não encontrada';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_receive$;

-- ---------------------------------------------------------------------------
-- 4. Falha de consumo na finalização vira alerta crítico rastreável.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tg_record_consumption_on_finalize()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  BEGIN
    PERFORM public.record_order_consumption(NEW.id, 'finalizacao');
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'record_order_consumption falhou para OP %: %', NEW.id, SQLERRM;
    PERFORM public.record_op_reserve_failure_alert(
      NEW.id,
      'record_order_consumption falhou na finalização: ' || SQLERRM,
      'consumo_finalizacao_falhou',
      'critical'
    );
  END;
  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.tg_record_consumption_on_finalize() FROM public, anon;

COMMIT;
