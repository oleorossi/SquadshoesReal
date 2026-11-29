-- Backfill de talões nas OPs já existentes (autorizado pelo Leonardo).
-- Idempotente. NÃO toca PV-00249, PV-00251, atelier_lots, estoque, OC,
-- financeiro nem apontamentos. Flags do motor não são alteradas.
-- Só gera order_lots (grade musical, tamanho da ficha / padrão 120).
-- OPs com apontamento ou quantidade já processada são puladas e listadas
-- (não redistribui no escuro). Não aplicar em produção antes da aprovação.

CREATE OR REPLACE FUNCTION public.backfill_taloes_ops_existentes()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rec record;
  v_size integer;
  v_lots jsonb;
  v_i integer;
  v_g jsonb;
  v_q integer;
  v_created jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
  v_n integer;
  v_sum integer;
  v_progress boolean;
  v_atelie integer;
BEGIN
  -- Guarda: lotes do Ateliê (incl. LOTE-00004) permanecem intocados.
  SELECT count(*) INTO v_atelie FROM public.atelier_lots;

  FOR v_rec IN
    SELECT o.id, o.order_number AS op, o.quantity, o.grade,
           so.order_number AS pv, NULLIF(btrim(so.client_order_number), '') AS pedido_cliente
      FROM public.orders o
      JOIN public.sale_orders so ON so.id = o.sale_order_id
     WHERE o.deleted_at IS NULL
       AND COALESCE(o.status, '') NOT IN ('Cancelada', 'Finalizado')
       AND o.grade IS NOT NULL
       AND COALESCE(o.quantity, 0) > 0
     ORDER BY so.order_number, o.order_number
  LOOP
    IF v_rec.pv IN ('PV-00249', 'PV-00251') THEN
      v_skipped := v_skipped || jsonb_build_object('op', v_rec.op, 'pv', v_rec.pv, 'motivo', 'excluido');
      CONTINUE;
    END IF;

    IF EXISTS (SELECT 1 FROM public.order_lots WHERE order_id = v_rec.id) THEN
      v_skipped := v_skipped || jsonb_build_object('op', v_rec.op, 'pv', v_rec.pv, 'motivo', 'ja_tem_taloes');
      CONTINUE;
    END IF;

    SELECT EXISTS (
             SELECT 1 FROM public.production_pointings pp WHERE pp.order_id = v_rec.id
           )
        OR EXISTS (
             SELECT 1 FROM public.order_stages os
              WHERE os.order_id = v_rec.id AND COALESCE(os.quantity_processed, 0) > 0
           )
      INTO v_progress;
    IF v_progress THEN
      v_skipped := v_skipped || jsonb_build_object('op', v_rec.op, 'pv', v_rec.pv, 'motivo', 'tem_apontamento');
      CONTINUE;
    END IF;

    v_size := public.talao_size_for_order(v_rec.id);
    v_lots := public.talao_split_grade(v_rec.grade, v_size);
    IF v_lots IS NULL OR jsonb_array_length(v_lots) < 1 THEN
      v_skipped := v_skipped || jsonb_build_object('op', v_rec.op, 'pv', v_rec.pv, 'motivo', 'grade_invalida');
      CONTINUE;
    END IF;

    SELECT SUM((e.value)::integer) INTO v_sum
      FROM jsonb_array_elements(v_lots) l, jsonb_each_text(l.value) e;
    IF v_sum IS DISTINCT FROM v_rec.quantity THEN
      v_skipped := v_skipped || jsonb_build_object(
        'op', v_rec.op, 'pv', v_rec.pv, 'motivo', 'grade_nao_fecha',
        'soma', v_sum, 'quantidade', v_rec.quantity);
      CONTINUE;
    END IF;

    FOR v_i IN 0..jsonb_array_length(v_lots)-1 LOOP
      v_g := v_lots -> v_i;
      SELECT SUM((value)::integer) INTO v_q FROM jsonb_each_text(v_g);
      INSERT INTO public.order_lots (order_id, lot_number, quantity, status, grade)
      VALUES (v_rec.id, v_i + 1, v_q, 'pending', v_g);
    END LOOP;

    v_created := v_created || jsonb_build_object(
      'op', v_rec.op, 'pv', v_rec.pv, 'pedido_cliente', v_rec.pedido_cliente,
      'pares', v_rec.quantity, 'taloes', jsonb_array_length(v_lots), 'tamanho', v_size);
  END LOOP;

  IF (SELECT count(*) FROM public.atelier_lots) IS DISTINCT FROM v_atelie THEN
    RAISE EXCEPTION 'backfill não pode alterar atelier_lots' USING ERRCODE = 'P0001';
  END IF;

  RETURN jsonb_build_object('created', v_created, 'skipped', v_skipped, 'atelier_lots', v_atelie);
END;
$$;

REVOKE ALL ON FUNCTION public.backfill_taloes_ops_existentes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.backfill_taloes_ops_existentes() TO service_role;

COMMENT ON FUNCTION public.backfill_taloes_ops_existentes() IS
  'Gera order_lots nas OPs abertas que ainda não têm talão. Idempotente. Exclui PV-00249 e PV-00251. Não altera Ateliê, estoque, OC, financeiro nem apontamentos. Pula OP com produção já lançada.';

-- Executa o backfill ao aplicar esta migration (reaplicar é no-op nas OPs já preenchidas).
SELECT public.backfill_taloes_ops_existentes();
