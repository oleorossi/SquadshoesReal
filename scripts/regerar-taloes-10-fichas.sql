-- Regerar talões já existentes na regra de 10 fichas (último com o resto).
-- NÃO RODAR sem aprovação do Leonardo. Pré-requisito: migration 20270101074000.
-- Termina em ROLLBACK: para aplicar, troque a última linha por COMMIT.
--
-- Parte A (sem progresso): só mexe em talão 'pending' sem apontamento, sem OS
--   de prestador, sem retorno e sem componente pronto. Talão com progresso tem
--   que ficar igual ao da regra nova; senão a OP inteira é pulada.
--   Hoje (01/12/2026) muda só a OP-2026-06199: T04..T08 (108 cada) → T04..T07
--   com 120 e T08 com 60. T01..T03 (com Palmilha lançada) já são 120 e ficam.
-- Parte B (OP-2026-06227, com Palmilha · Fibra e Forração lançadas nos 4
--   talões): só roda com SET LOCAL regen.incluir_06227 = 'sim'. Passa 1 ficha
--   (12 pares, 1-1-1-1-2-2-1-1-1-1) do T04 para cada um de T01..T03 e ajusta os
--   8 apontamentos do talão (total da OP por setor continua 420). Exige mover
--   fisicamente 3 corrugados da caixa do T04 para T01..T03 e reimprimir etiquetas.
-- Nunca toca PV-00249, PV-00251, LOTE-00004, OPs excluídas, estoque, OC, financeiro.

BEGIN;

-- Descomente para incluir a Parte B:
-- SET LOCAL regen.incluir_06227 = 'sim';

CREATE TEMP TABLE _regen_log (op text, talao int, antes int, depois int, acao text) ON COMMIT DROP;

DO $regen$
DECLARE
  v_op record;
  v_new jsonb;
  v_n_new int;
  v_n_old int;
  v_i int;
  v_lot record;
  v_g jsonb;
  v_q int;
  v_ok boolean;
BEGIN
  -- ------------------------------ Parte A ------------------------------
  FOR v_op IN
    SELECT o.id, o.order_number, o.quantity
      FROM public.orders o
      JOIN public.sale_orders so ON so.id = o.sale_order_id
     WHERE o.deleted_at IS NULL
       AND COALESCE(o.status, '') NOT IN ('Cancelada', 'Finalizado')
       AND so.order_number NOT IN ('PV-00249', 'PV-00251')
       AND EXISTS (SELECT 1 FROM public.order_lots l WHERE l.order_id = o.id)
     ORDER BY o.order_number
  LOOP
    v_new := public.talao_lots_for_order(v_op.id);
    v_n_new := jsonb_array_length(v_new);
    SELECT count(*) INTO v_n_old FROM public.order_lots WHERE order_id = v_op.id;

    -- Igual à regra nova? nada a fazer.
    IF NOT EXISTS (
      SELECT 1 FROM generate_series(1, GREATEST(v_n_new, v_n_old)) n
        LEFT JOIN public.order_lots l ON l.order_id = v_op.id AND l.lot_number = n
       WHERE l.grade IS DISTINCT FROM (v_new -> (n - 1))
    ) THEN
      CONTINUE;
    END IF;

    -- Todo talão que difere precisa estar sem progresso nenhum.
    SELECT bool_and(
             l.status = 'pending'
             AND NOT EXISTS (SELECT 1 FROM public.production_pointings p WHERE p.order_lot_id = l.id)
             AND NOT EXISTS (SELECT 1 FROM public.atelier_talao_os_items i WHERE i.order_lot_id = l.id)
             AND NOT EXISTS (SELECT 1 FROM public.atelier_talao_os_returns r WHERE r.order_lot_id = l.id)
             AND NOT EXISTS (SELECT 1 FROM public.order_lot_components c WHERE c.order_lot_id = l.id AND c.ready_at IS NOT NULL))
      INTO v_ok
      FROM public.order_lots l
     WHERE l.order_id = v_op.id
       AND l.grade IS DISTINCT FROM (v_new -> (l.lot_number - 1));
    IF NOT COALESCE(v_ok, true) THEN
      INSERT INTO _regen_log VALUES (v_op.order_number, NULL, NULL, NULL, 'pulada: talão com progresso difere da regra nova');
      CONTINUE;
    END IF;

    FOR v_i IN 1..GREATEST(v_n_new, v_n_old) LOOP
      SELECT * INTO v_lot FROM public.order_lots WHERE order_id = v_op.id AND lot_number = v_i;
      v_g := v_new -> (v_i - 1);
      IF v_g IS NULL THEN
        DELETE FROM public.order_lots WHERE id = v_lot.id;
        INSERT INTO _regen_log VALUES (v_op.order_number, v_i, v_lot.quantity, 0, 'talão removido');
      ELSIF v_lot.id IS NULL THEN
        SELECT sum(value::int) INTO v_q FROM jsonb_each_text(v_g);
        INSERT INTO public.order_lots (order_id, lot_number, quantity, status, grade)
        VALUES (v_op.id, v_i, v_q, 'pending', v_g);
        INSERT INTO _regen_log VALUES (v_op.order_number, v_i, 0, v_q, 'talão criado');
      ELSIF v_lot.grade IS DISTINCT FROM v_g THEN
        SELECT sum(value::int) INTO v_q FROM jsonb_each_text(v_g);
        UPDATE public.order_lots SET grade = v_g, quantity = v_q WHERE id = v_lot.id;
        INSERT INTO _regen_log VALUES (v_op.order_number, v_i, v_lot.quantity, v_q, 'grade refeita');
      END IF;
    END LOOP;

    IF (SELECT sum(quantity) FROM public.order_lots WHERE order_id = v_op.id) IS DISTINCT FROM v_op.quantity::bigint THEN
      RAISE EXCEPTION 'Soma dos talões da % não fecha a OP', v_op.order_number;
    END IF;
  END LOOP;

  -- ------------------------------ Parte B ------------------------------
  IF current_setting('regen.incluir_06227', true) = 'sim' THEN
    SELECT o.id, o.order_number, o.quantity INTO v_op
      FROM public.orders o WHERE o.order_number = 'OP-2026-06227' AND o.deleted_at IS NULL;
    v_new := public.talao_lots_for_order(v_op.id);

    -- Guardas: 4 talões; cada um com exatamente Fibra + Forração do talão inteiro;
    -- sem OS, retorno ou componente; nenhum outro setor lançado.
    IF (SELECT count(*) FROM public.order_lots WHERE order_id = v_op.id) <> 4
       OR jsonb_array_length(v_new) <> 4
       OR EXISTS (SELECT 1 FROM public.order_lots l
                   WHERE l.order_id = v_op.id
                     AND ((SELECT count(*) FROM public.production_pointings p
                            WHERE p.order_lot_id = l.id AND p.quantity = l.quantity
                              AND p.lot_size_breakdown = l.grade
                              AND p.stage_name IN ('Palmilha · Fibra', 'Palmilha · Forração')) <> 2
                          OR (SELECT count(*) FROM public.production_pointings p WHERE p.order_lot_id = l.id) <> 2
                          OR EXISTS (SELECT 1 FROM public.atelier_talao_os_items i WHERE i.order_lot_id = l.id)
                          OR EXISTS (SELECT 1 FROM public.atelier_talao_os_returns r WHERE r.order_lot_id = l.id)
                          OR EXISTS (SELECT 1 FROM public.order_lot_components c WHERE c.order_lot_id = l.id AND c.ready_at IS NOT NULL)))
       OR EXISTS (SELECT 1 FROM public.production_pointings p
                   WHERE p.order_id = v_op.id AND p.order_lot_id IS NULL) THEN
      RAISE EXCEPTION 'OP-2026-06227 mudou desde 01/12/2026; não regera no escuro';
    END IF;

    FOR v_lot IN SELECT * FROM public.order_lots WHERE order_id = v_op.id ORDER BY lot_number LOOP
      v_g := v_new -> (v_lot.lot_number - 1);
      SELECT sum(value::int) INTO v_q FROM jsonb_each_text(v_g);
      UPDATE public.production_pointings
         SET quantity = v_q, lot_size_breakdown = v_g, size_breakdown = v_g
       WHERE order_lot_id = v_lot.id;
      UPDATE public.order_lots SET grade = v_g, quantity = v_q WHERE id = v_lot.id;
      INSERT INTO _regen_log VALUES (v_op.order_number, v_lot.lot_number, v_lot.quantity, v_q, 'grade + 2 apontamentos refeitos');
    END LOOP;

    IF (SELECT sum(quantity) FROM public.production_pointings WHERE order_id = v_op.id AND stage_name = 'Palmilha · Fibra') <> 420
       OR (SELECT sum(quantity) FROM public.production_pointings WHERE order_id = v_op.id AND stage_name = 'Palmilha · Forração') <> 420 THEN
      RAISE EXCEPTION 'Total apontado da OP-2026-06227 mudou; abortando';
    END IF;
  END IF;
END
$regen$;

SELECT * FROM _regen_log ORDER BY op, talao;

ROLLBACK;
