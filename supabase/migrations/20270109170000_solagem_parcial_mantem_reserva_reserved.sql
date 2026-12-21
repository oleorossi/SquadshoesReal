-- Solagem parcial: a auditoria 1 (20270109150000) marcava a reserva-mãe
-- sole_grade como partially_consumed e somava quantity_consumed na mesma
-- linha em que reduzia quantity_reserved.
--
-- reserved_stock = soma(quantity_reserved - quantity_consumed) em
-- reserved/partially_consumed. Depois de apontar 40 de 100 pares, a linha
-- ficava reserved=60 consumed=40 → empenho 20 em vez de 60. Os 40 pares
-- apareciam livres e outra OP podia reservá-los.
--
-- O loop da baixa só lia status='reserved', então o segundo apontamento
-- não via a reserva e caía no fallback "sem reserva aberta".
--
-- Daqui pra frente a fatia parcial permanece reserved, com
-- quantity_reserved = pares que ainda faltam na grade e consumed=0.
-- A finalização fecha a reserva da OP se o teórico já tiver saído.

CREATE OR REPLACE FUNCTION public.debit_sole_grade_for_solagem_pointing(
  p_order_id uuid,
  p_quantity integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_res record;
  v_effective_grade jsonb;
  v_take_grade jsonb;
  v_remaining_grade jsonb;
  v_size text;
  v_size_qty numeric;
  v_available numeric;
  v_remaining_total numeric;
  v_left_to_take numeric;
  v_take_total numeric;
  v_synced uuid[] := '{}';
  v_debited_count integer := 0;
  v_debited_pairs numeric := 0;
  v_product uuid;
  v_grade jsonb;
  v_already jsonb;
  v_need jsonb;
  v_corr uuid;
BEGIN
  IF p_order_id IS NULL OR COALESCE(p_quantity, 0) <= 0 THEN
    RETURN jsonb_build_object(
      'order_id', p_order_id,
      'debited_pairs', 0,
      'debited_reservations', 0,
      'pending_reservations', 0,
      'skipped', true
    );
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('stock_debit:' || p_order_id::text));
  v_left_to_take := p_quantity::numeric;

  FOR v_res IN
    SELECT *
      FROM public.material_reservations mr
     WHERE mr.order_id = p_order_id
       AND mr.status IN ('reserved', 'partially_consumed')
       AND COALESCE(mr.metadata->>'kind', '') = 'sole_grade'
     ORDER BY mr.created_at, mr.id
     FOR UPDATE
  LOOP
    EXIT WHEN v_left_to_take <= 0;

    v_effective_grade := v_res.metadata -> 'effective_grade';
    IF v_effective_grade IS NULL OR jsonb_typeof(v_effective_grade) <> 'object' THEN
      CONTINUE;
    END IF;

    v_take_grade := public.sole_grade_take_pairs(v_effective_grade, v_left_to_take);
    v_take_total := 0;
    FOR v_size, v_size_qty IN
      SELECT g.key, g.value::numeric
        FROM jsonb_each_text(v_take_grade) AS g(key, value)
       WHERE g.value::numeric > 0
    LOOP
      v_take_total := v_take_total + v_size_qty;
    END LOOP;
    IF v_take_total <= 0 THEN
      CONTINUE;
    END IF;

    v_corr := coalesce(
      v_res.correlation_id,
      md5(format('solagem:%s:%s:%s', p_order_id, v_res.id, v_take_total))::uuid
    );

    v_debited_pairs := v_debited_pairs + public.debit_sole_grade_allow_negative(
      v_res.product_id,
      v_take_grade,
      p_order_id,
      v_res.id,
      'Baixa Solagem — Solado por grade',
      v_corr
    );
    v_debited_count := v_debited_count + 1;

    v_remaining_grade := '{}'::jsonb;
    v_remaining_total := 0;
    FOR v_size, v_size_qty IN
      SELECT g.key, g.value::numeric
        FROM jsonb_each_text(v_effective_grade) AS g(key, value)
       WHERE left(g.key, 1) <> '_'
         AND g.value::numeric > 0
    LOOP
      v_available := GREATEST(v_size_qty - COALESCE((v_take_grade ->> v_size)::numeric, 0), 0);
      IF v_available > 0 THEN
        v_remaining_grade := jsonb_set(v_remaining_grade, ARRAY[v_size], to_jsonb(v_available));
        v_remaining_total := v_remaining_total + v_available;
      END IF;
    END LOOP;

    IF v_remaining_total > 0 THEN
      -- Continua 'reserved': o próximo apontamento e o reserved_stock
      -- somam quantity_reserved - quantity_consumed. Marcar
      -- partially_consumed e somar consumed na mesma linha soltava
      -- pares (estoque livre demais) e o loop só via 'reserved' ignorava
      -- a reserva na próxima Solagem.
      UPDATE public.material_reservations
         SET quantity_reserved = v_remaining_total,
             quantity_consumed = 0,
             quantity_short = 0,
             status = 'reserved',
             metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{effective_grade}', v_remaining_grade)
               || jsonb_build_object('last_solagem_debit_at', now()),
             updated_at = now()
       WHERE id = v_res.id;
    ELSE
      UPDATE public.material_reservations
         SET status = 'converted',
             reservation_type = 'hard',
             quantity_reserved = COALESCE(quantity_consumed, 0) + v_take_total,
             quantity_consumed = COALESCE(quantity_consumed, 0) + v_take_total,
             quantity_short = 0,
             consumed_at = now(),
             updated_at = now(),
             metadata = COALESCE(metadata, '{}'::jsonb)
               || jsonb_build_object('solagem_pointing', true, 'settled_on', 'solagem_pointing')
       WHERE id = v_res.id;
    END IF;

    v_left_to_take := v_left_to_take - v_take_total;
    IF NOT (v_res.product_id = ANY (v_synced)) THEN
      v_synced := v_synced || v_res.product_id;
    END IF;
  END LOOP;

  -- Sem reserva aberta: ainda baixa a fatia apontada a partir da grade da OP,
  -- descontando o que os movimentos desta OP já tiraram.
  IF v_left_to_take > 0 THEN
    SELECT (line.value ->> 'product_id')::uuid
      INTO v_product
      FROM jsonb_array_elements(coalesce(public.op_expected_consumption_lines(p_order_id), '[]'::jsonb)) line(value)
     WHERE coalesce(line.value ->> 'component', '') = 'Solado'
       AND coalesce(line.value ->> 'product_id', '') ~ '^[0-9a-fA-F-]{36}$'
     LIMIT 1;

    IF v_product IS NOT NULL THEN
      SELECT public.resolve_effective_op_grade(o.grade, coalesce(o.quantity, 0)::numeric)
        INTO v_grade
        FROM public.orders o
       WHERE o.id = p_order_id;

      v_already := public.sole_grade_debited_sizes(p_order_id, v_product);
      v_need := '{}'::jsonb;
      IF v_grade IS NOT NULL THEN
        FOR v_size, v_size_qty IN
          SELECT g.key, g.value::numeric
            FROM jsonb_each_text(v_grade) AS g(key, value)
           WHERE left(g.key, 1) <> '_' AND g.value::numeric > 0
        LOOP
          v_available := greatest(v_size_qty - coalesce((v_already ->> v_size)::numeric, 0), 0);
          IF v_available > 0 THEN
            v_need := jsonb_set(v_need, ARRAY[v_size], to_jsonb(v_available));
          END IF;
        END LOOP;
      END IF;

      v_take_grade := public.sole_grade_take_pairs(v_need, v_left_to_take);
      v_take_total := 0;
      FOR v_size, v_size_qty IN
        SELECT g.key, g.value::numeric
          FROM jsonb_each_text(coalesce(v_take_grade, '{}'::jsonb)) AS g(key, value)
         WHERE g.value::numeric > 0
      LOOP
        v_take_total := v_take_total + v_size_qty;
      END LOOP;

      IF v_take_total > 0 THEN
        v_debited_pairs := v_debited_pairs + public.debit_sole_grade_allow_negative(
          v_product,
          v_take_grade,
          p_order_id,
          NULL,
          'Baixa Solagem — Solado por grade',
          md5(format('solagem-sem-reserva:%s:%s', p_order_id, v_take_total))::uuid
        );
        v_debited_count := v_debited_count + 1;
        v_left_to_take := v_left_to_take - v_take_total;
        IF NOT (v_product = ANY (v_synced)) THEN
          v_synced := v_synced || v_product;
        END IF;
      END IF;
    END IF;
  END IF;

  BEGIN
    PERFORM public.sync_product_reserved_stock(pid) FROM unnest(v_synced) AS pid;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[debit_sole_grade_for_solagem_pointing] sync reserved_stock falhou OP %: %',
      p_order_id, SQLERRM;
  END;

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'requested_pairs', p_quantity,
    'debited_pairs', v_debited_pairs,
    'debited_reservations', v_debited_count,
    'pending_reservations', 0,
    'remaining_request', greatest(v_left_to_take, 0)
  );
END;
$function$;

COMMENT ON FUNCTION public.debit_sole_grade_for_solagem_pointing(uuid, integer) IS
  'Baixa solado por numeração até p_quantity, inclusive com saldo negativo. Fatia parcial permanece reserved com a grade restante, para o próximo apontamento e o reserved_stock. A finalização desconta o que estes movimentos já baixaram.';

CREATE OR REPLACE FUNCTION public.settle_op_theoretical_consumption(
  p_order_id uuid,
  p_reason text DEFAULT 'finalizacao'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_line record;
  v_required numeric;
  v_already numeric;
  v_missing numeric;
  v_debited numeric;
  v_res_id uuid;
  v_corr uuid;
  v_grade jsonb;
  v_already_sizes jsonb;
  v_need jsonb;
  v_size text;
  v_size_qty numeric;
  v_left numeric;
  v_synced uuid[] := '{}';
  v_debited_count integer := 0;
  v_siblings boolean;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('order_id', p_order_id, 'debited', 0);
  END IF;

  FOR v_line IN
    SELECT
      (line.value ->> 'product_id')::uuid AS product_id,
      sum((line.value ->> 'required')::numeric) AS required_qty,
      string_agg(DISTINCT coalesce(nullif(line.value ->> 'component', ''), 'Material'), ', ') AS components,
      bool_or(coalesce(line.value ->> 'component', '') = 'Solado'
              OR coalesce(line.value ->> 'source', '') IN ('primary_sole', 'variant_sole')) AS is_sole
    FROM jsonb_array_elements(coalesce(public.op_expected_consumption_lines(p_order_id), '[]'::jsonb)) line(value)
    WHERE coalesce(line.value ->> 'product_id', '')
            ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      AND coalesce(line.value ->> 'required', '') ~ '^[0-9]+([.][0-9]+)?$'
      AND (line.value ->> 'required')::numeric > 0
      AND NOT public.product_requires_strap_engine_write((line.value ->> 'product_id')::uuid)
      AND NOT EXISTS (
        SELECT 1 FROM public.artisanal_strap_variants sv
         WHERE sv.finished_product_id = (line.value ->> 'product_id')::uuid
      )
    GROUP BY (line.value ->> 'product_id')::uuid
  LOOP
    v_required := v_line.required_qty;
    v_already := public.op_product_already_debited(p_order_id, v_line.product_id);
    v_missing := greatest(v_required - v_already, 0);
    IF v_missing <= 0.0001 THEN
      -- Solagem já baixou o teórico. Fecha a reserva da OP para não
      -- deixar pares empenhados depois da finalização.
      UPDATE public.material_reservations mr
         SET status = 'consumed',
             reservation_type = 'hard',
             quantity_consumed = greatest(
               coalesce(mr.quantity_consumed, 0),
               coalesce(mr.quantity_reserved, 0)
             ),
             quantity_reserved = greatest(
               coalesce(mr.quantity_consumed, 0),
               coalesce(mr.quantity_reserved, 0)
             ),
             quantity_short = 0,
             consumed_at = coalesce(mr.consumed_at, now()),
             updated_at = now(),
             metadata = coalesce(mr.metadata, '{}'::jsonb)
               || jsonb_build_object('settled_on', p_reason, 'settled_already_debited', true)
       WHERE mr.order_id = p_order_id
         AND mr.product_id = v_line.product_id
         AND mr.status IN ('reserved', 'partially_consumed', 'pending_reconciliation')
         AND coalesce(mr.metadata ->> 'kind', '') IS DISTINCT FROM 'pv_commitment'
         AND NOT public.product_requires_strap_engine_write(mr.product_id);
      IF NOT v_line.product_id = ANY (v_synced) THEN
        v_synced := v_synced || v_line.product_id;
      END IF;
      CONTINUE;
    END IF;

    SELECT mr.id
      INTO v_res_id
      FROM public.material_reservations mr
     WHERE mr.product_id = v_line.product_id
       AND mr.status IN ('reserved', 'partially_consumed', 'pending_reconciliation')
       AND (
         mr.order_id = p_order_id
         OR (
           mr.sale_order_id = v_order.sale_order_id
           AND coalesce(mr.metadata ->> 'kind', '') IN ('pv_commitment', 'component', 'atelier_prep')
         )
       )
     ORDER BY CASE WHEN mr.order_id = p_order_id THEN 0 ELSE 1 END, mr.created_at
     LIMIT 1;

    v_corr := md5(format('op-theoretical:%s:%s', p_order_id, v_line.product_id))::uuid;

    IF v_line.is_sole THEN
      v_grade := public.resolve_effective_op_grade(v_order.grade, coalesce(v_order.quantity, 0)::numeric);
      IF v_grade IS NULL THEN
        SELECT mr.metadata -> 'effective_grade'
          INTO v_grade
          FROM public.material_reservations mr
         WHERE mr.order_id = p_order_id
           AND mr.product_id = v_line.product_id
           AND coalesce(mr.metadata ->> 'kind', '') = 'sole_grade'
         ORDER BY mr.created_at
         LIMIT 1;
      END IF;
      v_already_sizes := public.sole_grade_debited_sizes(p_order_id, v_line.product_id);
      v_need := '{}'::jsonb;
      IF v_grade IS NOT NULL AND jsonb_typeof(v_grade) = 'object' THEN
        FOR v_size, v_size_qty IN
          SELECT g.key, g.value::numeric
            FROM jsonb_each_text(v_grade) AS g(key, value)
           WHERE left(g.key, 1) <> '_' AND g.value::numeric > 0
        LOOP
          v_left := greatest(v_size_qty - coalesce((v_already_sizes ->> v_size)::numeric, 0), 0);
          IF v_left > 0 THEN
            v_need := jsonb_set(v_need, ARRAY[v_size], to_jsonb(v_left));
          END IF;
        END LOOP;
      END IF;
      -- Movimento antigo sem foto da grade: o líquido em pares limita a fatia,
      -- para a Solagem e a finalização não baixarem o mesmo par duas vezes.
      v_need := public.sole_grade_take_pairs(v_need, v_missing);
      v_debited := public.debit_sole_grade_allow_negative(
        v_line.product_id,
        v_need,
        p_order_id,
        v_res_id,
        'Baixa na finalização — Solado por grade',
        v_corr
      );
    ELSE
      v_debited := public.debit_product_allow_negative(
        v_line.product_id,
        v_missing,
        p_order_id,
        v_res_id,
        'Baixa na finalização — ' || coalesce(v_line.components, 'Material'),
        v_corr
      );
    END IF;

    IF coalesce(v_debited, 0) > 0 THEN
      v_debited_count := v_debited_count + 1;
    END IF;

    -- Fatia da OP no compromisso do PV. O restante continua reservado enquanto
    -- houver OP irmã aberta.
    IF v_order.sale_order_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
          FROM public.orders o
         WHERE o.sale_order_id = v_order.sale_order_id
           AND o.id IS DISTINCT FROM p_order_id
           AND o.deleted_at IS NULL
           AND coalesce(o.status, '') NOT IN ('Finalizado', 'FINALIZADO', 'Cancelada', 'Cancelado', 'cancelled')
      ) INTO v_siblings;

      UPDATE public.material_reservations mr
         SET quantity_consumed = coalesce(mr.quantity_consumed, 0) + coalesce(v_debited, 0),
             quantity_reserved = CASE
               WHEN v_siblings THEN greatest(
                 coalesce(mr.quantity_reserved, 0) - coalesce(v_debited, 0),
                 0
               )
               ELSE coalesce(mr.quantity_consumed, 0) + coalesce(v_debited, 0)
             END,
             quantity_short = CASE
               WHEN v_siblings THEN greatest(coalesce(mr.quantity_short, 0) - coalesce(v_debited, 0), 0)
               ELSE 0
             END,
             status = CASE
               WHEN NOT v_siblings THEN 'consumed'
               WHEN greatest(coalesce(mr.quantity_reserved, 0) - coalesce(v_debited, 0), 0) <= 0.0001
                 THEN 'consumed'
               WHEN coalesce(mr.quantity_consumed, 0) + coalesce(v_debited, 0) > 0.0001
                 THEN 'partially_consumed'
               ELSE 'reserved'
             END,
             updated_at = now(),
             metadata = coalesce(mr.metadata, '{}'::jsonb)
               || jsonb_build_object('settled_slice_op', p_order_id, 'settled_on', p_reason)
       WHERE mr.sale_order_id = v_order.sale_order_id
         AND mr.product_id = v_line.product_id
         AND mr.status IN ('reserved', 'partially_consumed')
         AND coalesce(mr.metadata ->> 'kind', '') IN ('pv_commitment', 'component', 'atelier_prep');
    END IF;

    UPDATE public.material_reservations mr
       SET status = 'consumed',
           reservation_type = 'hard',
           quantity_consumed = coalesce(mr.quantity_consumed, 0) + coalesce(v_debited, 0),
           quantity_reserved = coalesce(mr.quantity_consumed, 0) + coalesce(v_debited, 0),
           quantity_short = 0,
           consumed_at = now(),
           updated_at = now(),
           metadata = coalesce(mr.metadata, '{}'::jsonb)
             || jsonb_build_object('settled_on', p_reason)
     WHERE mr.order_id = p_order_id
       AND mr.product_id = v_line.product_id
       AND mr.status IN ('reserved', 'partially_consumed', 'pending_reconciliation')
       AND coalesce(mr.metadata ->> 'kind', '') IS DISTINCT FROM 'pv_commitment'
       AND NOT public.product_requires_strap_engine_write(mr.product_id);

    IF NOT v_line.product_id = ANY (v_synced) THEN
      v_synced := v_synced || v_line.product_id;
    END IF;
  END LOOP;

  BEGIN
    PERFORM public.sync_product_reserved_stock(pid) FROM unnest(v_synced) AS pid;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[settle_op_theoretical_consumption] sync falhou OP %: %', p_order_id, SQLERRM;
  END;

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'debited', v_debited_count,
    'reason', p_reason
  );
END;
$function$;

COMMENT ON FUNCTION public.settle_op_theoretical_consumption(uuid, text) IS
  'Debita ficha × grade da OP, menos movimento já feito e envio ao ateliê. Saldo pode ficar negativo. Compromisso do PV baixa só a fatia desta OP. Se o teórico já saiu (Solagem), fecha a reserva da OP.';


REVOKE ALL ON FUNCTION public.debit_sole_grade_for_solagem_pointing(uuid, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.debit_sole_grade_for_solagem_pointing(uuid, integer)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.settle_op_theoretical_consumption(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.settle_op_theoretical_consumption(uuid, text) TO authenticated, service_role;
