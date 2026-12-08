-- Estorno de solado: reserva convertida volta, correção de fichas também desfaz.
--
-- 20270109080000 credita a saída física e cancela fatia pending, mas:
--   1. a reserva-mãe converted continua com quantity_consumed → already_debited
--      não cai → relançar Solagem não debita (estoque inflado).
--   2. corrigir_fichas_setor só grava o apontamento negativo: Solagem (e pulo)
--      fica com fatia/saída do tamanho antigo. "Corrigir 20→12 fichas" deixa
--      8 pares consumidos sem produção.
--
-- Esta migration não mexe em dado de produção, não faz setval, não cria tabela.
-- estorno_solado_corrigir_20270109090000

-- ---------------------------------------------------------------------------
-- Reserva convertida/parcial volta quando a saída física é creditada.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.restaurar_reserva_solado_apos_estorno(
  p_reservation_id uuid,
  p_qty numeric,
  p_grade jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_status text;
  v_consumed numeric;
  v_reserved numeric;
  v_grade jsonb;
  v_qty numeric := GREATEST(0, COALESCE(p_qty, 0));
BEGIN
  IF p_reservation_id IS NULL OR v_qty <= 0 THEN
    RETURN;
  END IF;

  SELECT m.status,
         COALESCE(m.quantity_consumed, 0),
         COALESCE(m.quantity_reserved, 0),
         COALESCE(m.metadata->'effective_grade', '{}'::jsonb)
    INTO v_status, v_consumed, v_reserved, v_grade
    FROM public.material_reservations m
   WHERE m.id = p_reservation_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_status = 'converted' THEN
    -- A grade da convertida já é a que saiu. Consumed cai; a linha volta a
    -- reserved para o relançamento achar. quantity_reserved permanece o total.
    UPDATE public.material_reservations
       SET status = 'reserved',
           reservation_type = 'soft',
           quantity_consumed = GREATEST(0, v_consumed - v_qty),
           consumed_at = CASE WHEN (v_consumed - v_qty) <= 0 THEN NULL ELSE consumed_at END,
           quantity_short = 0,
           updated_at = pg_catalog.now(),
           metadata = (COALESCE(metadata, '{}'::jsonb) - 'settled_on')
             || pg_catalog.jsonb_build_object('solagem_estorno_em', pg_catalog.now()),
           notes = left(COALESCE(notes, '') || ' [estornado: reserva convertida voltou a reserved]', 2000)
     WHERE id = p_reservation_id;
  ELSIF v_status IN ('reserved', 'partially_consumed') THEN
    UPDATE public.material_reservations
       SET quantity_reserved = v_reserved + v_qty,
           metadata = pg_catalog.jsonb_set(
             COALESCE(metadata, '{}'::jsonb),
             '{effective_grade}',
             public.somar_grades_json(v_grade, COALESCE(p_grade, '{}'::jsonb))
           ) || pg_catalog.jsonb_build_object('solagem_estorno_em', pg_catalog.now()),
           updated_at = pg_catalog.now(),
           notes = left(COALESCE(notes, '') || ' [grade devolvida do estorno da Solagem]', 2000)
     WHERE id = p_reservation_id;
  ELSIF v_status = 'cancelled' THEN
    UPDATE public.material_reservations
       SET status = 'reserved',
           reservation_type = 'soft',
           quantity_reserved = v_reserved + v_qty,
           quantity_consumed = 0,
           quantity_short = 0,
           consumed_at = NULL,
           metadata = pg_catalog.jsonb_set(
             COALESCE(metadata, '{}'::jsonb),
             '{effective_grade}',
             public.somar_grades_json(v_grade, COALESCE(p_grade, '{}'::jsonb))
           ) || pg_catalog.jsonb_build_object('solagem_estorno_em', pg_catalog.now()),
           updated_at = pg_catalog.now(),
           notes = left(COALESCE(notes, '') || ' [estornado: reserva cancelada reaberta]', 2000)
     WHERE id = p_reservation_id;
  END IF;
END;
$$;

COMMENT ON FUNCTION public.restaurar_reserva_solado_apos_estorno(uuid, numeric, jsonb) IS
  'estorno_solado_corrigir_20270109090000: depois de creditar a saída, a reserva converted/reservada acompanha. Sem isso already_debited não cai e o relançamento não debita.';

REVOKE ALL ON FUNCTION public.restaurar_reserva_solado_apos_estorno(uuid, numeric, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restaurar_reserva_solado_apos_estorno(uuid, numeric, jsonb) TO service_role;

-- 4 args (80000) → 5 args com teto da correção parcial. DEFAULT NULL = desfaz tudo o que resta.
DROP FUNCTION IF EXISTS public.estornar_efeito_solado_lancamento(uuid, uuid[], timestamptz, timestamptz);

CREATE OR REPLACE FUNCTION public.estornar_efeito_solado_lancamento(
  p_order_id uuid,
  p_pointing_ids uuid[],
  p_desde timestamptz,
  p_ate timestamptz,
  p_pares numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slice record;
  v_out record;
  v_mother uuid;
  v_grade jsonb;
  v_qty numeric;
  v_prev numeric;
  v_grade_stock jsonb;
  v_new_grade jsonb;
  v_size text;
  v_add numeric;
  v_cancel integer := 0;
  v_pares_cancel numeric := 0;
  v_credit integer := 0;
  v_pares_credit numeric := 0;
  v_synced uuid[] := '{}';
  v_unlimited boolean := p_pares IS NULL;
  v_left numeric := GREATEST(0, COALESCE(p_pares, 0));
  v_take numeric;
  v_take_grade jsonb;
  v_neg jsonb;
  v_debited jsonb;
  v_already numeric;
  v_remain numeric;
BEGIN
  IF p_order_id IS NULL OR COALESCE(cardinality(p_pointing_ids), 0) = 0 THEN
    RETURN pg_catalog.jsonb_build_object('cancelled_slices', 0, 'credited_movements', 0);
  END IF;
  IF NOT v_unlimited AND v_left <= 0 THEN
    RETURN pg_catalog.jsonb_build_object('cancelled_slices', 0, 'credited_movements', 0, 'capped', true);
  END IF;

  FOR v_slice IN
    SELECT mr.*
      FROM public.material_reservations mr
     WHERE mr.order_id = p_order_id
       AND mr.status = 'pending_reconciliation'
       AND (
         mr.correlation_id = ANY (p_pointing_ids)
         OR (mr.metadata->>'pointing_id')::uuid = ANY (p_pointing_ids)
         OR (
           COALESCE(mr.metadata->>'solagem_pointing', '') IN ('true', 't')
           AND mr.metadata->>'pointing_id' IS NULL
           AND mr.correlation_id IS NULL
           AND p_desde IS NOT NULL
           AND mr.created_at >= p_desde
           AND mr.created_at < COALESCE(p_ate, p_desde + interval '15 seconds')
         )
       )
     ORDER BY mr.created_at DESC
     FOR UPDATE
  LOOP
    EXIT WHEN NOT v_unlimited AND v_left <= 0;
    v_qty := COALESCE(v_slice.quantity_reserved, 0);
    IF v_qty <= 0 THEN CONTINUE; END IF;
    v_take := CASE WHEN v_unlimited THEN v_qty ELSE LEAST(v_qty, v_left) END;
    IF v_take <= 0 THEN CONTINUE; END IF;
    v_grade := COALESCE(v_slice.metadata->'effective_grade', '{}'::jsonb);
    IF v_take >= v_qty THEN
      v_take_grade := v_grade;
    ELSE
      v_take_grade := public.sole_grade_take_pairs(v_grade, v_take);
    END IF;
    v_mother := NULLIF(v_slice.metadata->>'partial_of', '')::uuid;

    IF v_take >= v_qty THEN
      UPDATE public.material_reservations
         SET status = 'cancelled',
             updated_at = pg_catalog.now(),
             notes = left(COALESCE(notes, '') || ' [estornado: lançamento de Solagem desfeito, fatia cancelada]', 2000)
       WHERE id = v_slice.id;
    ELSE
      v_neg := '{}'::jsonb;
      FOR v_size, v_add IN
        SELECT g.key, g.value::numeric
          FROM jsonb_each_text(COALESCE(v_take_grade, '{}'::jsonb)) g
         WHERE left(g.key, 1) <> '_' AND g.value ~ '^-?[0-9]+(\.[0-9]+)?$'
      LOOP
        v_neg := pg_catalog.jsonb_set(v_neg, ARRAY[v_size], to_jsonb(-v_add));
      END LOOP;
      UPDATE public.material_reservations
         SET quantity_reserved = v_qty - v_take,
             updated_at = pg_catalog.now(),
             metadata = pg_catalog.jsonb_set(
               COALESCE(metadata, '{}'::jsonb),
               '{effective_grade}',
               public.somar_grades_json(v_grade, v_neg)
             ),
             notes = left(COALESCE(notes, '') || ' [estornado parcial: ' || v_take::text || ' pares]', 2000)
       WHERE id = v_slice.id;
    END IF;

    IF v_mother IS NOT NULL THEN
      UPDATE public.material_reservations m
         SET status = CASE WHEN m.status = 'cancelled' THEN 'reserved' ELSE m.status END,
             quantity_reserved = COALESCE(m.quantity_reserved, 0) + v_take,
             quantity_short = 0,
             metadata = pg_catalog.jsonb_set(
               COALESCE(m.metadata, '{}'::jsonb),
               '{effective_grade}',
               public.somar_grades_json(m.metadata->'effective_grade', v_take_grade)
             ) || pg_catalog.jsonb_build_object('solagem_estorno_em', pg_catalog.now()),
             updated_at = pg_catalog.now(),
             notes = left(COALESCE(m.notes, '') || ' [grade devolvida do estorno da Solagem]', 2000)
       WHERE m.id = v_mother;
    END IF;

    v_cancel := v_cancel + 1;
    v_pares_cancel := v_pares_cancel + v_take;
    IF NOT v_unlimited THEN v_left := v_left - v_take; END IF;
    IF v_slice.product_id IS NOT NULL AND NOT (v_slice.product_id = ANY (v_synced)) THEN
      v_synced := v_synced || v_slice.product_id;
    END IF;
  END LOOP;

  FOR v_out IN
    SELECT sm.*
      FROM public.stock_movements sm
     WHERE sm.order_id = p_order_id
       AND sm.movement_type = 'out'
       AND sm.production_pointing_id = ANY (p_pointing_ids)
     ORDER BY sm.created_at DESC
     FOR UPDATE
  LOOP
    EXIT WHEN NOT v_unlimited AND v_left <= 0;
    SELECT COALESCE(sum(i.quantity), 0) INTO v_already
      FROM public.stock_movements i
     WHERE i.correlation_id = v_out.id
       AND i.movement_type = 'in'
       AND i.movement_reason = 'estorno'
       AND i.production_pointing_id IS NOT DISTINCT FROM v_out.production_pointing_id;
    v_remain := GREATEST(0, COALESCE(v_out.quantity, 0) - COALESCE(v_already, 0));
    v_take := CASE WHEN v_unlimited THEN v_remain ELSE LEAST(v_remain, v_left) END;
    IF v_take <= 0 THEN CONTINUE; END IF;

    SELECT p.quantity, COALESCE(p.stock_grade, '{}'::jsonb)
      INTO v_prev, v_grade_stock
      FROM public.products p
     WHERE p.id = v_out.product_id
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Estorno do solado falhou: o produto % da baixa % não existe. Nada foi devolvido.',
        v_out.product_id, v_out.id
        USING ERRCODE = 'P0001';
    END IF;

    v_debited := '{}'::jsonb;
    IF v_out.previous_grade IS NOT NULL AND v_out.new_grade IS NOT NULL
       AND pg_catalog.jsonb_typeof(v_out.previous_grade) = 'object' THEN
      FOR v_size, v_add IN
        SELECT g.key, g.value::numeric
          FROM jsonb_each_text(v_out.previous_grade) g
         WHERE left(g.key, 1) <> '_' AND g.value ~ '^-?[0-9]+(\.[0-9]+)?$'
      LOOP
        v_debited := pg_catalog.jsonb_set(
          v_debited,
          ARRAY[v_size],
          to_jsonb(GREATEST(0, v_add - COALESCE((v_out.new_grade ->> v_size)::numeric, 0)))
        );
      END LOOP;
    END IF;
    IF v_take < v_remain THEN
      v_take_grade := public.sole_grade_take_pairs(v_debited, v_take);
    ELSE
      v_take_grade := v_debited;
    END IF;

    v_new_grade := v_grade_stock;
    FOR v_size, v_add IN
      SELECT g.key, g.value::numeric
        FROM jsonb_each_text(COALESCE(v_take_grade, '{}'::jsonb)) g
       WHERE left(g.key, 1) <> '_' AND g.value ~ '^-?[0-9]+(\.[0-9]+)?$' AND g.value::numeric > 0
    LOOP
      v_new_grade := pg_catalog.jsonb_set(
        v_new_grade,
        ARRAY[v_size],
        to_jsonb(COALESCE((v_new_grade ->> v_size)::numeric, 0) + v_add)
      );
    END LOOP;

    UPDATE public.products
       SET quantity = COALESCE(quantity, 0) + v_take,
           stock_grade = v_new_grade,
           updated_at = pg_catalog.now()
     WHERE id = v_out.product_id;

    INSERT INTO public.stock_movements (
      product_id, movement_type, quantity, previous_stock, new_stock,
      previous_grade, new_grade, description, movement_reason, order_id,
      material_reservation_id, origin_type, correlation_id, production_pointing_id, user_id
    ) VALUES (
      v_out.product_id,
      'in',
      v_take,
      COALESCE(v_prev, 0),
      COALESCE(v_prev, 0) + v_take,
      v_grade_stock,
      v_new_grade,
      'Estorno Solagem — devolução do solado',
      'estorno',
      p_order_id,
      v_out.material_reservation_id,
      NULL,
      v_out.id,
      v_out.production_pointing_id,
      auth.uid()
    );

    PERFORM public.restaurar_reserva_solado_apos_estorno(
      v_out.material_reservation_id, v_take, v_take_grade);

    v_credit := v_credit + 1;
    v_pares_credit := v_pares_credit + v_take;
    IF NOT v_unlimited THEN v_left := v_left - v_take; END IF;
    IF NOT (v_out.product_id = ANY (v_synced)) THEN
      v_synced := v_synced || v_out.product_id;
    END IF;
  END LOOP;

  BEGIN
    PERFORM public.sync_product_reserved_stock(pid) FROM unnest(v_synced) AS pid;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[estornar_efeito_solado] sync reserved_stock OP %: %', p_order_id, SQLERRM;
  END;

  RETURN pg_catalog.jsonb_build_object(
    'cancelled_slices', v_cancel,
    'cancelled_pairs', v_pares_cancel,
    'credited_movements', v_credit,
    'credited_pairs', v_pares_credit
  );
END;
$$;

COMMENT ON FUNCTION public.estornar_efeito_solado_lancamento(uuid, uuid[], timestamptz, timestamptz, numeric) IS
  'Cancela fatia pending (sem apagar), credita a saída no ledger e devolve a reserva converted. p_pares limita a correção parcial (20→12 fichas não devolve o apontamento inteiro).';

REVOKE ALL ON FUNCTION public.estornar_efeito_solado_lancamento(uuid, uuid[], timestamptz, timestamptz, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.estornar_efeito_solado_lancamento(uuid, uuid[], timestamptz, timestamptz, numeric) TO service_role;


CREATE OR REPLACE FUNCTION public.corrigir_fichas_setor(
  p_order_id uuid,
  p_setor text,
  p_fichas integer,
  p_client_request_id uuid,
  p_motivo text,
  p_confirmar_cascata boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_admin boolean;
  v_setor text;
  v_bloqueio text;
  v_atual integer := 0;
  v_delta integer;
  v_lot record;
  v_ficha jsonb;
  v_gcd integer;
  v_k text;
  v_v integer;
  v_take integer;
  v_sizes jsonb;
  v_batch uuid;
  v_new_batch uuid;
  v_res jsonb;
  v_itens integer := 0;
  v_pares integer := 0;
  v_motivo text := NULLIF(btrim(COALESCE(p_motivo, '')), '');
  v_owner uuid;
  v_quando timestamptz;
  v_seguintes text[];
  v_netk integer;
  v_lots uuid[];
  v_solagem_ids uuid[];
  v_desde timestamptz;
  v_ate timestamptz;
  v_solado jsonb := '{}'::jsonb;
BEGIN
  v_admin := v_uid IS NOT NULL AND public.has_role(v_uid, 'admin'::public.app_role);
  IF v_uid IS NULL OR NOT (v_admin OR public.has_role(v_uid, 'gerente'::public.app_role)) THEN
    RAISE EXCEPTION 'Só administrador ou encarregado corrige lançamento.' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL OR p_client_request_id IS NULL OR NULLIF(btrim(COALESCE(p_setor, '')), '') IS NULL THEN
    RAISE EXCEPTION 'OP, setor e client_request_id são obrigatórios.' USING ERRCODE = '22004';
  END IF;
  IF v_motivo IS NULL THEN
    RAISE EXCEPTION 'Informe o motivo da correção.' USING ERRCODE = '22023';
  END IF;
  IF p_fichas IS NULL OR p_fichas < 0 THEN
    RAISE EXCEPTION 'Informe quantas fichas o setor deve ficar.' USING ERRCODE = '22023';
  END IF;
  v_setor := public.canonical_stage_name(p_setor);
  v_bloqueio := public.op_bloqueia_estorno(p_order_id);
  IF v_bloqueio IS NOT NULL THEN
    RAISE EXCEPTION '% — lançamento encerrado, não dá para corrigir.', v_bloqueio USING ERRCODE = '22023';
  END IF;

  v_new_batch := md5('corrigir-fichas:' || p_client_request_id::text)::uuid;
  IF EXISTS (SELECT 1 FROM public.production_pointings WHERE launch_batch_id = v_new_batch) THEN
    RETURN pg_catalog.jsonb_build_object('success', true, 'idempotent', true, 'batch_id', v_new_batch);
  END IF;

  v_atual := 0;
  FOR v_lot IN
    SELECT l.id, l.grade, l.lot_number
      FROM public.order_lots l
     WHERE l.order_id = p_order_id AND l.status <> 'cancelled' AND l.grade IS NOT NULL
     ORDER BY l.lot_number, l.id
  LOOP
    v_gcd := 0;
    FOR v_k, v_v IN
      SELECT g.key, trunc(g.value::numeric)::integer
        FROM jsonb_each_text(v_lot.grade) g
       WHERE left(g.key, 1) <> '_' AND g.value ~ '^[0-9]+$' AND g.value::numeric > 0
    LOOP
      IF v_gcd = 0 THEN v_gcd := v_v; ELSE v_gcd := public.gcd_pair(v_gcd, v_v); END IF;
    END LOOP;
    IF v_gcd <= 0 THEN CONTINUE; END IF;
    v_take := NULL;
    FOR v_k, v_v IN
      SELECT g.key, trunc(g.value::numeric)::integer / v_gcd
        FROM jsonb_each_text(v_lot.grade) g
       WHERE left(g.key, 1) <> '_' AND g.value ~ '^[0-9]+$' AND g.value::numeric > 0
    LOOP
      SELECT COALESCE(sum((e.value)::integer), 0) INTO v_netk
        FROM public.production_pointings pp
        CROSS JOIN LATERAL jsonb_each_text(COALESCE(pp.lot_size_breakdown, '{}'::jsonb)) e
       WHERE pp.order_lot_id = v_lot.id
         AND public.canonical_stage_name(pp.stage_name) = v_setor
         AND e.key = v_k;
      IF v_v <= 0 THEN CONTINUE; END IF;
      v_take := LEAST(COALESCE(v_take, 1000000), floor(v_netk::numeric / v_v)::integer);
    END LOOP;
    v_atual := v_atual + COALESCE(v_take, 0);
  END LOOP;

  IF p_fichas > v_atual THEN
    RAISE EXCEPTION 'O setor tem % fichas. Para aumentar, lance na Gestão. A correção só estorna a diferença.', v_atual
      USING ERRCODE = '22023';
  END IF;
  IF p_fichas = v_atual THEN
    RETURN pg_catalog.jsonb_build_object('success', true, 'antes', v_atual, 'depois', p_fichas, 'pares', 0, 'itens', 0);
  END IF;
  v_delta := v_atual - p_fichas;

  -- Setor seguinte com mais pares do que o saldo novo (p_fichas × pares da ficha, aproximado pelo que sobra).
  SELECT COALESCE(array_agg(DISTINCT later.setor), '{}') INTO v_seguintes
    FROM (
      SELECT public.canonical_stage_name(pp.stage_name) AS setor, sum(pp.quantity) AS q
        FROM public.production_pointings pp
       WHERE pp.order_id = p_order_id AND pp.quantity <> 0
       GROUP BY 1
      HAVING sum(pp.quantity) > 0
    ) later
   WHERE public.canonical_stage_order(later.setor) > public.canonical_stage_order(v_setor)
     AND later.q > (
       SELECT COALESCE(sum(pp.quantity), 0) * p_fichas / NULLIF(v_atual, 0)
         FROM public.production_pointings pp
        WHERE pp.order_id = p_order_id
          AND public.canonical_stage_name(pp.stage_name) = v_setor
     );
  IF COALESCE(cardinality(v_seguintes), 0) > 0 AND NOT COALESCE(p_confirmar_cascata, false) THEN
    IF NOT v_admin THEN
      RAISE EXCEPTION 'Encarregado só corrige se nenhum setor seguinte tiver lançado mais do que o saldo novo: %.',
        array_to_string(v_seguintes, ', ') USING ERRCODE = '42501';
    END IF;
    RAISE EXCEPTION 'SETORES_SEGUINTES: %', array_to_string(v_seguintes, ', ')
      USING ERRCODE = 'P0001', HINT = 'Desfaça esses setores também.';
  END IF;

  IF NOT v_admin THEN
    SELECT pp.created_by, max(pp.created_at) INTO v_owner, v_quando
      FROM public.production_pointings pp
     WHERE pp.order_id = p_order_id
       AND public.canonical_stage_name(pp.stage_name) = v_setor
       AND pp.quantity > 0
     GROUP BY pp.created_by
     ORDER BY max(pp.created_at) DESC
     LIMIT 1;
    IF v_owner IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Encarregado só corrige lançamento que ele mesmo fez.' USING ERRCODE = '42501';
    END IF;
    IF v_quando < pg_catalog.now() - interval '24 hours' THEN
      RAISE EXCEPTION 'Encarregado só corrige lançamento das últimas 24 horas.' USING ERRCODE = '42501';
    END IF;
  END IF;

  PERFORM pg_catalog.set_config('app.estorno_autorizado', '1', true);
  v_pares := 0;
  v_itens := 0;

  FOR v_lot IN
    SELECT l.id, l.grade
      FROM public.order_lots l
     WHERE l.order_id = p_order_id AND l.status <> 'cancelled' AND l.grade IS NOT NULL
     ORDER BY (
       SELECT max(pp.created_at) FROM public.production_pointings pp
        WHERE pp.order_lot_id = l.id AND public.canonical_stage_name(pp.stage_name) = v_setor
     ) DESC NULLS LAST, l.lot_number DESC
  LOOP
    EXIT WHEN v_delta <= 0;
    v_gcd := 0;
    FOR v_k, v_v IN
      SELECT g.key, trunc(g.value::numeric)::integer
        FROM jsonb_each_text(v_lot.grade) g
       WHERE left(g.key, 1) <> '_' AND g.value ~ '^[0-9]+$' AND g.value::numeric > 0
    LOOP
      IF v_gcd = 0 THEN v_gcd := v_v; ELSE v_gcd := public.gcd_pair(v_gcd, v_v); END IF;
    END LOOP;
    IF v_gcd <= 0 THEN CONTINUE; END IF;
    v_take := NULL;
    v_ficha := '{}'::jsonb;
    FOR v_k, v_v IN
      SELECT g.key, trunc(g.value::numeric)::integer / v_gcd
        FROM jsonb_each_text(v_lot.grade) g
       WHERE left(g.key, 1) <> '_' AND g.value ~ '^[0-9]+$' AND g.value::numeric > 0
    LOOP
      v_ficha := pg_catalog.jsonb_set(v_ficha, ARRAY[v_k], to_jsonb(v_v));
      SELECT COALESCE(sum((e.value)::integer), 0) INTO v_netk
        FROM public.production_pointings pp
        CROSS JOIN LATERAL jsonb_each_text(COALESCE(pp.lot_size_breakdown, '{}'::jsonb)) e
       WHERE pp.order_lot_id = v_lot.id
         AND public.canonical_stage_name(pp.stage_name) = v_setor
         AND e.key = v_k;
      IF v_v > 0 THEN
        v_take := LEAST(COALESCE(v_take, 1000000), floor(GREATEST(v_netk, 0)::numeric / v_v)::integer);
      END IF;
    END LOOP;
    v_take := LEAST(COALESCE(v_take, 0), v_delta);
    IF v_take <= 0 THEN CONTINUE; END IF;
    v_sizes := '{}'::jsonb;
    FOR v_k, v_v IN SELECT g.key, (g.value)::integer FROM jsonb_each_text(v_ficha) g LOOP
      v_sizes := pg_catalog.jsonb_set(v_sizes, ARRAY[v_k], to_jsonb(-(v_v * v_take)));
    END LOOP;
    SELECT COALESCE(pp.launch_batch_id, pp.id) INTO v_batch
      FROM public.production_pointings pp
     WHERE pp.order_lot_id = v_lot.id
       AND public.canonical_stage_name(pp.stage_name) = v_setor
       AND pp.quantity > 0
     ORDER BY pp.created_at DESC
     LIMIT 1;
    v_res := public.apontar_talao_registrado(
      v_lot.id, v_setor, v_sizes,
      md5(p_client_request_id::text || ':' || v_lot.id::text || ':' || v_setor)::uuid,
      v_new_batch, 'estorno_admin', v_batch, NULL);
    IF COALESCE((v_res ->> 'needs_confirmation')::boolean, false) THEN
      RAISE EXCEPTION 'A correção pediu confirmação: %', v_res -> 'warnings' USING ERRCODE = '22023';
    END IF;
    v_itens := v_itens + 1;
    v_lots := (
      SELECT COALESCE(array_agg(DISTINCT x), '{}')
        FROM unnest(COALESCE(v_lots, ARRAY[]::uuid[]) || v_lot.id) u(x)
    );
    v_delta := v_delta - v_take;
    SELECT COALESCE(sum(abs((g.value)::integer)), 0) INTO v_netk FROM jsonb_each_text(v_sizes) g;
    v_pares := v_pares + COALESCE(v_netk, 0);
  END LOOP;

  IF v_itens = 0 THEN
    RAISE EXCEPTION 'Não foi possível montar o estorno da diferença.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.production_pointings
     SET note = left('Correção para ' || p_fichas::text || ' fichas: ' || v_motivo, 500),
         created_by = COALESCE(created_by, v_uid)
   WHERE launch_batch_id = v_new_batch;

  -- Talão volta para o setor mais à frente que ainda tem saldo (igual o estorno).
  UPDATE public.order_lots ol
     SET current_sector = r.stage_name
    FROM (
      SELECT DISTINCT ON (n.order_lot_id) n.order_lot_id, os.stage_name
        FROM (
          SELECT pp.order_lot_id, public.canonical_stage_name(pp.stage_name) AS setor, sum(pp.quantity) AS q
            FROM public.production_pointings pp
           WHERE pp.order_lot_id = ANY (COALESCE(v_lots, ARRAY[]::uuid[]))
           GROUP BY 1, 2
          HAVING sum(pp.quantity) > 0
        ) n
        JOIN public.order_lots l ON l.id = n.order_lot_id
        JOIN public.order_stages os
          ON os.order_id = l.order_id
         AND public.canonical_stage_name(os.stage_name) = n.setor
       ORDER BY n.order_lot_id, public.canonical_stage_order(n.setor) DESC, os.stage_order DESC
    ) r
   WHERE ol.id = r.order_lot_id;

  -- A correção gera o mesmo tipo de apontamento negativo. Sem este passo a
  -- Solagem (e o pulo) deixava fatia pendente e saída física no tamanho antigo.
  SELECT COALESCE(array_agg(DISTINCT pp.id), '{}'),
         min(pp.created_at), max(pp.created_at) + interval '15 seconds'
    INTO v_solagem_ids, v_desde, v_ate
    FROM public.production_pointings rev
    JOIN public.production_pointings pp
      ON COALESCE(pp.launch_batch_id, pp.id) = rev.reverses_batch_id
     AND pp.order_lot_id IS NOT DISTINCT FROM rev.order_lot_id
     AND public.canonical_stage_name(pp.stage_name) = public.canonical_stage_name(rev.stage_name)
     AND pp.quantity > 0
   WHERE rev.launch_batch_id = v_new_batch;
  IF COALESCE(cardinality(v_solagem_ids), 0) > 0 THEN
    v_solado := public.estornar_efeito_solado_lancamento(
      p_order_id, v_solagem_ids, v_desde, v_ate, v_pares);
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'batch_id', v_new_batch,
    'antes', v_atual,
    'depois', p_fichas,
    'fichas', v_atual - p_fichas,
    'itens', v_itens,
    'pares', v_pares,
    'motivo', v_motivo,
    'solado', v_solado
  );
END;
$$;


REVOKE ALL ON FUNCTION public.corrigir_fichas_setor(uuid, text, integer, uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.corrigir_fichas_setor(uuid, text, integer, uuid, text, boolean) TO authenticated, service_role;

COMMENT ON FUNCTION public.corrigir_fichas_setor(uuid, text, integer, uuid, text, boolean) IS
  'Corrige o setor para N fichas gerando estorno auditado da diferença. Desfaz solado até os pares estornados e devolve o talão ao setor com saldo. Não faz UPDATE direto no estágio.';
