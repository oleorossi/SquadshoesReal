-- Reservas canônicas no estoque futuro / bloqueio ao vivo, e received_at
-- só quando a OC fecha. A Fase 2 (20270109200000) leu status que o empenho
-- nunca grava ('pending','partial','shortage') e somou quantity_reserved
-- cheio. A Fase 1 (20270109190000) carimbou purchase_orders.received_at no
-- primeiro parcial — motor_material_eta trata isso como OC já recebida.
-- Não mexe em PV-00249, PV-00251, LOTE-00004, OC-01396.
-- Sem DELETE de histórico e sem tabela nova.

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
  'Estoque futuro por dia útil. Reserva viva = reserved/partially_consumed, saldo = reserved − consumed. OC entra pelo saldo em aberto. received_at da OC só conta quando ela fecha.';

-- received_at da OC é o carimbo de fechamento (status received). Recibo parcial
-- continua em purchase_receipts / received_date; não pode apagar a ETA do motor.
DO $patch_receive_at$
DECLARE
  v_def text;
  v_old text;
  v_new text := $new$received_at = CASE WHEN v_is_complete THEN COALESCE(purchase_order.received_at, pg_catalog.now()) ELSE purchase_order.received_at END$new$;
BEGIN
  IF to_regprocedure('public.execute_purchase_order_command(text,jsonb,uuid,uuid,timestamptz)') IS NULL THEN
    RETURN;
  END IF;
  v_def := pg_get_functiondef('public.execute_purchase_order_command(text,jsonb,uuid,uuid,timestamptz)'::regprocedure);
  IF v_def LIKE '%received_at = CASE WHEN v_is_complete THEN COALESCE(purchase_order.received_at, pg_catalog.now()) ELSE purchase_order.received_at END%'
     OR v_def LIKE '%received_at = CASE WHEN v_is_complete THEN pg_catalog.now() ELSE purchase_order.received_at END%' THEN
    RETURN;
  END IF;
  v_old := 'received_at = COALESCE(purchase_order.received_at, pg_catalog.now())';
  IF position(v_old IN v_def) = 0 THEN
    v_old := 'received_at = COALESCE(purchase_order.received_at, now())';
  END IF;
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'execute_purchase_order_command: âncora de received_at parcial não encontrada';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_receive_at$;

-- OCs que já receberam parcial depois da Fase 1 ficaram com received_at e
-- sumiram da ETA. received_date (primeiro recibo) permanece.
UPDATE public.purchase_orders po
   SET received_at = NULL
 WHERE po.received_at IS NOT NULL
   AND lower(btrim(COALESCE(po.status, ''))) IN ('parcial', 'partial')
   AND COALESCE(po.order_number, '') IS DISTINCT FROM 'OC-01396'
   AND EXISTS (
     SELECT 1
       FROM public.purchase_order_items poi
      WHERE poi.purchase_order_id = po.id
        AND COALESCE(poi.received_quantity, 0) < poi.quantity - 0.0001
   );
