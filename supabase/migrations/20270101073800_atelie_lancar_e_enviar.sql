-- Ateliê › Lançar: "Lançar e enviar" numa transação só.
--
-- Pedido do Leonardo (01/12/2026): na hora do lançamento já dar baixa e já
-- enviar ao prestador. Antes eram passos separados (Lançar/Reservar → Corte →
-- Gerir envios → ressalva → Enviar).
--
-- Ordem, tudo ou nada:
--   1. Kit do lote fechado? Se não fechou e p_ressalva = false, para com a
--      mensagem de sempre (atelier_kit_send_block_message). Nada é gravado.
--   2. Com p_ressalva = true: atelier_confirm_open_kit_send — a falta entra no
--      estoque e é baixada na hora para o lote (o estoque nunca fica negativo).
--   3. atelier_confirm_lot_release — baixa dos componentes/tiras do kit ainda
--      sem débito de liberação. Idempotente: o que já foi baixado é ignorado.
--   4. atelier_send_split — uma OS por prestador e o envio de hoje.
--
-- Não cria tabela. Não muda as funções chamadas.
CREATE OR REPLACE FUNCTION public.atelier_lancar_e_enviar(
  p_job_id uuid,
  p_parts jsonb,
  p_ressalva boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_job public.cabedal_prep_jobs%ROWTYPE;
  v_closed boolean := true;
  v_ressalva jsonb := NULL;
  v_release jsonb := NULL;
  v_send jsonb;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Usuário não aprovado' USING ERRCODE = '42501';
  END IF;
  IF p_job_id IS NULL THEN
    RAISE EXCEPTION 'Informe a cor do pedido' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_job FROM public.cabedal_prep_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Job Ateliê não encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_job.pipeline_status NOT IN ('cut', 'partially_sent') THEN
    RAISE EXCEPTION 'Esta cor não está em saldo de envio (status %).', v_job.pipeline_status
      USING ERRCODE = '22023';
  END IF;

  IF v_job.lot_id IS NOT NULL THEN
    v_closed := public.atelier_lot_kit_is_closed(v_job.lot_id);
    IF NOT v_closed THEN
      IF NOT COALESCE(p_ressalva, false) THEN
        RAISE EXCEPTION '%', public.atelier_kit_send_block_message(v_job.lot_id)
          USING ERRCODE = '22023';
      END IF;
      v_ressalva := public.atelier_confirm_open_kit_send(v_job.lot_id);
    END IF;
    v_release := public.atelier_confirm_lot_release(v_job.lot_id);
  END IF;

  v_send := public.atelier_send_split(p_job_id, p_parts);

  RETURN jsonb_build_object(
    'ok', true,
    'kit_was_closed', v_closed,
    'ressalva', v_ressalva,
    'release', v_release,
    'service_order_ids', COALESCE(v_send -> 'service_order_ids', '[]'::jsonb),
    'remaining_pairs', v_send -> 'remaining_pairs'
  );
END;
$function$;

COMMENT ON FUNCTION public.atelier_lancar_e_enviar(uuid, jsonb, boolean) IS
  'Ateliê › Lançar: ressalva do kit (se pedida), baixa da liberação do lote e envio dividido (OS por prestador) numa transação.';

REVOKE ALL ON FUNCTION public.atelier_lancar_e_enviar(uuid, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atelier_lancar_e_enviar(uuid, jsonb, boolean) TO authenticated, service_role;
