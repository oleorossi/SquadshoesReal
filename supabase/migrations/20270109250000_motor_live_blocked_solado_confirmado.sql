-- Bloqueio ao vivo da Fase 2 (20270109200000): check_order_material_gate
-- devolve ok=false em QUALQUER falta de estoque, inclusive solado. A regra
-- da Fase 1 — solado com data confirmada não trava a OP até a Solagem —
-- ficava morta. A Sequência mandava a cor para o fim da semana e a
-- realocação (motor_position) encolhia napa/solado empenhados dessa OP.
-- Não mexe em PV-00249, PV-00251, LOTE-00004, OC-01396.
-- Sem DELETE, sem tabela nova, sem flag do motor.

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

  -- SKU da cor sem cadastro trava sempre.
  IF COALESCE((v_gate->>'pendencias_cadastrais')::int, 0) > 0 THEN
    RETURN true;
  END IF;

  -- Falta de napa/forro/etc. trava agora. Falta SÓ de solado cai na regra
  -- abaixo: data confirmada libera a OP até a Solagem (Fase 1).
  IF COALESCE((v_gate->>'ok')::boolean, true) IS NOT TRUE THEN
    IF EXISTS (
      SELECT 1
        FROM jsonb_array_elements(COALESCE(v_gate->'faltas', '[]'::jsonb)) f
        JOIN public.products p
          ON p.id = CASE
               WHEN (f->>'product_id')
                      ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
               THEN (f->>'product_id')::uuid
             END
       WHERE COALESCE((f->>'shortage')::numeric, 0) > 0
         AND lower(btrim(COALESCE(p.category, ''))) NOT LIKE 'solado%'
         AND lower(btrim(COALESCE(p.category, ''))) IS DISTINCT FROM 'sola'
         AND NOT EXISTS (
           SELECT 1
             FROM public.material_reservations mr
            WHERE mr.order_id = p_order_id
              AND mr.product_id = p.id
              AND COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'
         )
    ) THEN
      RETURN true;
    END IF;
  END IF;

  -- Solado: falta sem data confirmada, ou data confirmada ainda no futuro.
  -- Sem solado reservado a OP não é tratada como liberada para a Solagem.
  -- Status vivos = reserved/partially_consumed (o empenho nunca grava
  -- pending/partial/shortage).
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
  'Bloqueio atual da OP. Falta que não é solado trava agora. Solado com promised_date confirmada não trava até a Solagem.';
