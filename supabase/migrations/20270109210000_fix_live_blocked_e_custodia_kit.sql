-- Correção das regressões da Fase 2/3 (20270109200000).
--
-- 1) production_motor_live_blocked misturava qualquer reserva com falta de
--    solado e comparava products.quantity (estoque global) com
--    quantity_reserved desta OP. Empenho descoberto vive em quantity_short +
--    metadata.kind = sole_grade (Fase 1). Sem isso, OP sem solado alocado
--    (reserved=0, short>0) nunca bloqueava, e OP com solado confirmado para
--    hoje ficava no fim da fila por causa do gate de onda (ok=false em
--    qualquer falta física).
-- 2) trg_custody_from_atelier_kit_movement gravava envio de kit de cabedal
--    em contractor_material_custody_movements. Essa tabela é do motor de
--    tiras: strap_base_available_now subtrai o saldo em custódia da napa
--    disponível na fábrica. Kit de costura não é remessa de tira — o saldo
--    do kit já está em atelier_kit_movements (mig 20270101073400).

-- ─── 1. Bloqueio ao vivo: falta real de solado / material, ETA canônica ─────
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
  v_so uuid;
  v_sole_short boolean := false;
  v_sole_confirmed boolean := false;
  v_sole_eta date;
  v_mat_block boolean := false;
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

  -- Só pendência de cadastro (cor sem SKU). Falta física com OC confirmada
  -- para hoje não pode empurrar a OP para o fim da fila — a Fase 1 deixa a
  -- OP seguir até o setor anterior à Solagem.
  v_gate := public.check_order_material_gate(p_order_id);
  IF COALESCE((v_gate->>'pendencias_cadastrais')::integer, 0) > 0 THEN
    RETURN true;
  END IF;

  SELECT o.sale_order_id INTO v_so
    FROM public.orders o
   WHERE o.id = p_order_id;

  -- Material que não é solado: falta sem chegada confirmada, ou chegada no futuro.
  SELECT EXISTS (
           SELECT 1
             FROM public.material_reservations mr
            WHERE mr.order_id = p_order_id
              AND mr.status IN ('reserved', 'partially_consumed')
              AND COALESCE(mr.metadata ->> 'kind', '') IS DISTINCT FROM 'sole_grade'
              AND COALESCE(mr.quantity_short, 0) > 0
              AND (
                public.motor_material_eta(mr.product_id, v_so) IS NULL
                OR public.motor_material_eta(mr.product_id, v_so) > public.br_today()
              )
         )
    INTO v_mat_block;
  IF v_mat_block THEN
    RETURN true;
  END IF;

  -- Solado: empenho descoberto = kind sole_grade + quantity_short > 0.
  -- NÃO comparar products.quantity (global) com quantity_reserved desta OP:
  -- reserved=0 e short>0 é o caso típico de "ainda não tem solado", e
  -- quantity global maior que a reserva de UMA OP esconde a falta.
  SELECT EXISTS (
           SELECT 1
             FROM public.material_reservations mr
            WHERE mr.order_id = p_order_id
              AND mr.status IN ('reserved', 'partially_consumed')
              AND COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'
              AND COALESCE(mr.quantity_short, 0) > 0
         )
    INTO v_sole_short;

  IF NOT v_sole_short THEN
    RETURN false;
  END IF;

  -- Confirmado só se TODA falta de solado tem ETA (espelho da Fase 1).
  SELECT
         NOT EXISTS (
           SELECT 1
             FROM public.material_reservations mr
            WHERE mr.order_id = p_order_id
              AND mr.status IN ('reserved', 'partially_consumed')
              AND COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'
              AND COALESCE(mr.quantity_short, 0) > 0
              AND public.motor_material_eta(mr.product_id, v_so) IS NULL
         ),
         (
           SELECT MAX(public.motor_material_eta(mr.product_id, v_so))
             FROM public.material_reservations mr
            WHERE mr.order_id = p_order_id
              AND mr.status IN ('reserved', 'partially_consumed')
              AND COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'
              AND COALESCE(mr.quantity_short, 0) > 0
         )
    INTO v_sole_confirmed, v_sole_eta;

  -- Falta sem data confirmada, ou data confirmada ainda no futuro.
  RETURN (NOT COALESCE(v_sole_confirmed, false))
      OR (v_sole_eta IS NOT NULL AND v_sole_eta > public.br_today());
END;
$function$;

REVOKE ALL ON FUNCTION public.production_motor_live_blocked(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_motor_live_blocked(uuid, uuid, boolean) TO authenticated, service_role;

COMMENT ON FUNCTION public.production_motor_live_blocked(uuid, uuid, boolean) IS
  'Bloqueio atual da OP. Solado: quantity_short + kind=sole_grade e motor_material_eta. Kit de cabedal não entra.';

-- ─── 2. Kit de cabedal não é custódia de tira ───────────────────────────────
DROP TRIGGER IF EXISTS trg_custody_from_atelier_kit_movement ON public.atelier_kit_movements;
DROP FUNCTION IF EXISTS public.tg_custody_from_atelier_kit_movement();

-- Só linhas que o gatilho da Fase 2 criou (operation_type atelier_kit_*).
-- Não apaga remessa/retorno/ajuste do motor de tiras (custody_send etc.).
DELETE FROM public.contractor_material_custody_movements
 WHERE operation_type IN (
   'atelier_kit_enviado',
   'atelier_kit_devolvido',
   'atelier_kit_ajuste'
 );
