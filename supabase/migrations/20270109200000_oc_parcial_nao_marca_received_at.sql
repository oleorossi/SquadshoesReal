-- #917 passou a gravar purchase_orders.received_at no primeiro recebimento,
-- inclusive parcial. motor_material_eta (e o lead time do fornecedor) tratam
-- received_at no cabeçalho como OC fechada: a fatia que ainda vai chegar
-- some da ETA e a Solagem fica em 9999-12-31 enquanto o saldo não cobre.
--
-- received_date no primeiro lote continua — a auditoria pedia a data do
-- recibo. received_at no cabeçalho volta a ser só o fechamento completo,
-- como o trigger tg_purchase_orders_set_received_at e o DRE.

BEGIN;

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
  'Chegada confirmada do material: menor promised_date ainda vigente de OC aberta. Item já recebido (poi.received_at) não conta. Cabeçalho received_at não fecha OC parcial — o status received é que fecha.';

DO $patch_receive$
DECLARE
  v_def text;
  v_old text := $old$      received_at = COALESCE(purchase_order.received_at, pg_catalog.now()),$old$;
  v_new text := $new$      received_at = CASE
        WHEN v_is_complete THEN COALESCE(purchase_order.received_at, pg_catalog.now())
        ELSE purchase_order.received_at
      END,$new$;
BEGIN
  v_def := pg_get_functiondef('public.execute_purchase_order_command(text,jsonb,uuid,uuid,timestamptz)'::regprocedure);
  IF position('WHEN v_is_complete THEN COALESCE(purchase_order.received_at, pg_catalog.now())' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'execute_purchase_order_command: âncora received_at do recebimento não encontrada';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_receive$;

-- OCs que #917 marcou received_at no primeiro lote, ainda com saldo aberto.
UPDATE public.purchase_orders po
   SET received_at = NULL
 WHERE po.status = 'parcial'
   AND po.received_at IS NOT NULL
   AND EXISTS (
     SELECT 1
       FROM public.purchase_order_items item
      WHERE item.purchase_order_id = po.id
        AND COALESCE(item.received_quantity, 0) < item.quantity - 0.0001
   );

COMMIT;
