-- pv_neutral_save_persiste_dublagem_atelier_20270103090000
-- #843 passou a tratar dublagem_mode / atelier_execution_mode como decisão
-- de produção no cliente (itemDemandIntentKey): mudar só isso NÃO entra no
-- save de cabeçalho e o payload leva o valor novo.
--
-- O servidor ainda classifica o save como production-neutral (os dois campos
-- não entram em sale_order_update_is_production_neutral) e o writer neutro
-- (#24100 / #844) só gravava unit_price e observation. O sync de dublagem
-- injetado em execute_sale_order_command fica DENTRO de
-- `IF NOT v_production_neutral` (rematerializar OP). Resultado: abrir um PV
-- existente, marcar Dublagem Interna (ou Ateliê interno/prestador) e salvar
-- (com ou sem NF) gravava o cabeçalho e devolvia sucesso; ao reabrir, o
-- modo continuava null. Compra/reserva seguia o acabado, não as faces.
--
-- Mesmo padrão da embalagem em #844: continua no caminho neutro (não cancela
-- OP) e o writer persiste o campo. A atualização da linha dispara os
-- gatilhos de costs_dirty / outbox; materialize_dublagem_demands roda aí,
-- não no teardown.

CREATE OR REPLACE FUNCTION public.apply_sale_order_production_neutral_update(p_sale_order_id uuid, p_header jsonb, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_total numeric;
  v_so public.sale_orders%ROWTYPE;
  v_mode text;
  v_grouping text;
  v_packaging jsonb := NULL;
BEGIN
  -- pv_header_save_skips_op_rewrite_20270101024100
  PERFORM public.apply_sale_order_documentary_header(p_sale_order_id, p_header);

  -- pv_embalagem_sem_cancelar_op_20270102011000
  SELECT * INTO v_so FROM public.sale_orders so WHERE so.id = p_sale_order_id FOR UPDATE;
  v_mode := CASE WHEN p_header ? 'packaging_mode'
                 THEN NULLIF(lower(btrim(p_header ->> 'packaging_mode')), '') END;
  v_grouping := CASE WHEN p_header ? 'box_grouping'
                     THEN NULLIF(btrim(p_header ->> 'box_grouping'), '') END;
  IF (v_mode IS NOT NULL AND v_mode IS DISTINCT FROM v_so.packaging_mode)
     OR (v_grouping IS NOT NULL AND v_grouping IS DISTINCT FROM v_so.box_grouping) THEN
    IF v_so.status IN ('Faturado', 'Finalizado s/ NF', 'Expedido', 'Cancelado', 'Concluído') THEN
      RAISE EXCEPTION 'Status % não permite alterar embalagem', v_so.status
        USING ERRCODE = 'PZ119';
    END IF;
    IF v_mode IS NOT NULL AND v_mode NOT IN (
      'individual_master', 'colmeia', 'individual_fitilho', 'individual_amarrado'
    ) THEN
      RAISE EXCEPTION 'Modo de embalagem inválido: %', v_mode USING ERRCODE = '22023';
    END IF;
    IF v_grouping IS NOT NULL AND v_grouping NOT IN ('grade', 'numeracao_unica') THEN
      RAISE EXCEPTION 'box_grouping inválido: %', v_grouping USING ERRCODE = '22023';
    END IF;
    -- O trigger trg_reconcile_packaging_on_sale_order_mode estorna/baixa.
    UPDATE public.sale_orders so
       SET packaging_mode = COALESCE(v_mode, so.packaging_mode),
           box_grouping = COALESCE(v_grouping, so.box_grouping),
           updated_at = now()
     WHERE so.id = p_sale_order_id;
    IF v_mode IS NOT NULL AND v_mode IS DISTINCT FROM v_so.packaging_mode THEN
      v_packaging := jsonb_build_object(
        'previous_packaging_mode', v_so.packaging_mode,
        'packaging_mode', v_mode,
        'lines', public.sale_order_packaging_moves_in_tx(p_sale_order_id)
      );
    END IF;
  END IF;

  IF jsonb_typeof(p_items) = 'array' THEN
    UPDATE public.sale_order_items soi
       SET unit_price = COALESCE(
             NULLIF(item.value ->> 'unit_price', '')::numeric,
             soi.unit_price
           ),
           observation = CASE
             WHEN item.value ? 'observation'
               THEN NULLIF(item.value ->> 'observation', '')
             ELSE soi.observation
           END
      FROM jsonb_array_elements(p_items) AS item(value)
     WHERE soi.sale_order_id = p_sale_order_id
       AND soi.id = NULLIF(item.value ->> 'id', '')::uuid;

    -- pv_neutral_save_persiste_dublagem_atelier_20270103090000
    PERFORM public.sync_sale_order_items_dublagem_mode(p_sale_order_id, p_items);
    PERFORM public.sync_sale_order_items_atelier_execution_mode(p_sale_order_id, p_items);
  END IF;

  v_total := public.recalc_sale_order_total(p_sale_order_id);

  RETURN jsonb_build_object(
    'production_neutral', true,
    'order_id', p_sale_order_id,
    'total', v_total,
    'packaging_reconcile', v_packaging
  );
END;
$function$;

COMMENT ON FUNCTION public.apply_sale_order_production_neutral_update(uuid, jsonb, jsonb) IS
  'Update de PV sem teardown/rematerialização: cabeçalho documental, embalagem, preço/obs, dublagem_mode e atelier_execution_mode.';
