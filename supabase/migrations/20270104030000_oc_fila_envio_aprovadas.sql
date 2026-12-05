-- =============================================================================
-- Fila de envio: mostra também as OCs automáticas aprovadas ainda não enviadas
--                                                                20270104030000
-- Antes a view só listava rascunhos (status suggested/draft/pending) do canal
-- per_pv: as 28 OCs aprovadas automaticamente na aprovação do PV (regra de
-- 29/11) nunca apareciam para envio. Agora entram as automáticas aprovadas sem
-- exportação (per_pv, strap_demand "Pedido de tiras", cabedal_prep) e as
-- enviadas nos últimos 7 dias (histórico curto). Novo dispatch_state 'to_send'.
-- Colunas iguais (CREATE OR REPLACE VIEW), security_invoker mantido.
-- =============================================================================

CREATE OR REPLACE VIEW public.v_purchase_dispatch_queue
WITH (security_invoker = true)
AS
SELECT po.id,
    po.order_number,
    po.status,
    po.approval_status,
    po.supplier_id,
    po.supplier_name,
    po.total_value,
    po.auto_generated,
    po.source_type,
    po.source_pv_ids,
    po.linked_sale_order_ids,
    po.source_pv_labels,
    po.purchase_by_date,
    po.promised_date,
    po.sector_need_date,
    po.setup_days_applied,
    po.dispatch_hold,
    po.dispatch_hold_at,
    po.dispatch_hold_reason,
    po.exported_at,
    po.export_xml_path,
    po.pdf_storage_path,
    po.created_at,
    po.updated_at,
    COALESCE(s.export_xml_layout, false) AS supplier_export_xml,
        CASE
            WHEN po.exported_at IS NOT NULL THEN 'exported'::text
            WHEN po.dispatch_hold THEN 'held'::text
            WHEN (po.status = ANY (ARRAY['suggested'::text, 'draft'::text])) AND po.purchase_by_date IS NOT NULL AND po.purchase_by_date <= CURRENT_DATE THEN 'due'::text
            WHEN po.status = ANY (ARRAY['suggested'::text, 'draft'::text]) THEN 'ready'::text
            -- oc_fila_envio_aprovadas_20270104030000
            WHEN po.status = 'approved'::text THEN 'to_send'::text
            ELSE po.status
        END AS dispatch_state,
    ( SELECT COALESCE(jsonb_agg(jsonb_build_object('product_id', poi.product_id, 'product_name', p.name, 'color', poi.color, 'quantity', poi.quantity, 'unit', poi.unit) ORDER BY p.name, poi.color), '[]'::jsonb) AS "coalesce"
           FROM purchase_order_items poi
             LEFT JOIN products p ON p.id = poi.product_id
          WHERE poi.purchase_order_id = po.id) AS items_summary
   FROM purchase_orders po
     LEFT JOIN suppliers s ON s.id = po.supplier_id
  WHERE po.auto_generated
    AND po.cancelled_at IS NULL
    AND (
      (po.source_type = 'per_pv'::text
       AND po.status = ANY (ARRAY['suggested'::text, 'draft'::text, 'pending'::text]))
      OR (po.source_type = ANY (ARRAY['per_pv'::text, 'strap_demand'::text, 'cabedal_prep'::text])
          AND po.status = 'approved'::text
          AND (po.exported_at IS NULL OR po.exported_at >= now() - interval '7 days'))
    );

COMMENT ON VIEW public.v_purchase_dispatch_queue IS
  'Fila de envio: rascunhos per_pv + OCs automáticas aprovadas ainda não enviadas (to_send) e '
  'enviadas nos últimos 7 dias. 20270104030000.';

-- Segurar/liberar envio também vale para a OC automática aprovada ainda não
-- enviada (antes só rascunho). Segurada, o sistema deixa de reconciliá-la.
CREATE OR REPLACE FUNCTION public.set_purchase_order_dispatch_hold(
  p_purchase_order_id uuid,
  p_hold boolean,
  p_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'não autorizado' USING ERRCODE = '42501';
  END IF;

  UPDATE public.purchase_orders
     SET dispatch_hold = p_hold,
         dispatch_hold_at = CASE WHEN p_hold THEN now() ELSE NULL END,
         dispatch_hold_by = CASE WHEN p_hold THEN auth.uid() ELSE NULL END,
         dispatch_hold_reason = CASE WHEN p_hold THEN NULLIF(btrim(p_reason), '') ELSE NULL END,
         updated_at = now()
   WHERE id = p_purchase_order_id
     AND exported_at IS NULL
     AND (
       status IN ('suggested', 'draft', 'pending')
       -- oc_fila_envio_aprovadas_20270104030000
       OR (status = 'approved' AND COALESCE(auto_generated, false))
     );

  IF NOT FOUND THEN
    RAISE EXCEPTION 'OC não elegível para hold' USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object('ok', true, 'hold', p_hold);
END;
$function$;
