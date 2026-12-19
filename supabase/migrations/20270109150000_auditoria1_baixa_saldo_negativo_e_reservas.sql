-- Auditoria 1 (19/12/2026): baixa teórica na finalização, solado por numeração,
-- fatia do compromisso do PV e liberação de reservas no fechamento.
--
-- Vale daqui para frente. Não debita OP histórica já finalizada.
-- Tiras continuam no writer canônico; este arquivo não altera esse caminho.
-- Sem tabela nova: aplicar_bloqueio_operador_corte() não se aplica.
-- Sequências, flags do motor e contador de lote ficam como estão.

-- ---------------------------------------------------------------------------
-- 1. Saldo negativo controlado: só com o GUC da baixa de produção.
-- ---------------------------------------------------------------------------
ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_qty_nonneg;

ALTER TABLE public.stock_movements
  DROP CONSTRAINT IF EXISTS stock_movements_new_stock_non_negative;
ALTER TABLE public.stock_movements
  DROP CONSTRAINT IF EXISTS stock_movements_previous_stock_non_negative;

CREATE OR REPLACE FUNCTION public.prevent_negative_product_stock()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.quantity IS NOT NULL AND NEW.quantity < 0
     AND coalesce(current_setting('app.allow_negative_stock', true), '') <> '1' THEN
    RAISE EXCEPTION 'Estoque negativo nao permitido para o produto % (id=%): tentativa de definir quantity = %',
      COALESCE(NEW.name, '?'), NEW.id, NEW.quantity
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;

COMMENT ON FUNCTION public.prevent_negative_product_stock() IS
  'Bloqueia quantity negativa, exceto na baixa de produção com app.allow_negative_stock=1. A entrada de OC abate o saldo negativo.';

CREATE OR REPLACE FUNCTION public.check_grade_quantity_coherence()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_total       numeric := 0;
  v_new_buckets integer := 0;
  v_old_buckets integer := 0;
BEGIN
  IF NEW.stock_grade IS NULL THEN
    RETURN NEW;
  END IF;

  IF jsonb_typeof(NEW.stock_grade) <> 'object' THEN
    RAISE EXCEPTION 'stock_grade deve ser um objeto JSON (produto %)', NEW.id;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM jsonb_each(NEW.stock_grade) AS g(k, v)
     WHERE left(g.k, 1) <> '_'
       AND jsonb_typeof(g.v) IS DISTINCT FROM 'number'
  ) THEN
    RAISE EXCEPTION 'stock_grade contém quantidade não numérica (produto %)', NEW.id;
  END IF;

  -- Saldo negativo por numeração só na baixa de produção (mesmo GUC da quantity).
  IF EXISTS (
    SELECT 1
      FROM jsonb_each(NEW.stock_grade) AS g(k, v)
     WHERE left(g.k, 1) <> '_'
       AND (g.v #>> '{}')::numeric < 0
  ) AND coalesce(current_setting('app.allow_negative_stock', true), '') <> '1' THEN
    RAISE EXCEPTION 'stock_grade contém quantidade negativa (produto %)', NEW.id;
  END IF;

  IF public.is_discrete_stock_unit(NEW.unit) AND EXISTS (
    SELECT 1
      FROM jsonb_each(NEW.stock_grade) AS g(k, v)
     WHERE left(g.k, 1) <> '_'
       AND (g.v #>> '{}')::numeric <> trunc((g.v #>> '{}')::numeric)
  ) THEN
    RAISE EXCEPTION 'stock_grade contém fração em unidade discreta % (produto %)', NEW.unit, NEW.id;
  END IF;

  SELECT count(*)
    INTO v_new_buckets
    FROM jsonb_each(NEW.stock_grade) AS g(k, v)
   WHERE left(g.k, 1) <> '_';

  IF v_new_buckets = 0 THEN
    IF TG_OP <> 'UPDATE' THEN
      RETURN NEW;
    END IF;

    IF OLD.stock_grade IS NOT NULL AND jsonb_typeof(OLD.stock_grade) = 'object' THEN
      SELECT count(*)
        INTO v_old_buckets
        FROM jsonb_each(OLD.stock_grade) AS g(k, v)
       WHERE left(g.k, 1) <> '_';
    END IF;

    IF v_old_buckets = 0 THEN
      RETURN NEW;
    END IF;
  END IF;

  SELECT COALESCE(sum((g.v #>> '{}')::numeric), 0)
    INTO v_total
    FROM jsonb_each(NEW.stock_grade) AS g(k, v)
   WHERE left(g.k, 1) <> '_';

  IF abs(v_total - COALESCE(NEW.quantity, 0)) > 0.0001 THEN
    RAISE EXCEPTION
      'Incoerência de grade no produto %: soma % difere de quantity %',
      NEW.id, v_total, COALESCE(NEW.quantity, 0);
  END IF;

  RETURN NEW;
END;
$function$;

COMMENT ON FUNCTION public.check_grade_quantity_coherence() IS
  'Grade e quantity precisam bater. Bucket negativo só com app.allow_negative_stock=1. Produto sem numeração ({}) continua fora da conferência.';

-- ---------------------------------------------------------------------------
-- 2. Quanto esta OP já baixou deste produto (movimento da OP + ateliê do item).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.op_product_already_debited(
  p_order_id uuid,
  p_product_id uuid
)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_item uuid;
  v_net numeric := 0;
  v_atelier numeric := 0;
BEGIN
  IF p_order_id IS NULL OR p_product_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT o.sale_order_item_id
    INTO v_item
    FROM public.orders o
   WHERE o.id = p_order_id;

  SELECT greatest(
           coalesce(sum(
             CASE
               WHEN sm.movement_type = 'out' THEN sm.quantity
               WHEN sm.movement_type = 'in' THEN -sm.quantity
               ELSE 0
             END
           ), 0),
           0
         )
    INTO v_net
    FROM public.stock_movements sm
   WHERE sm.order_id = p_order_id
     AND sm.product_id = p_product_id;

  -- Envio ao ateliê grava o movimento sem order_id. Conta só o que ainda não
  -- entrou no líquido da OP, para não descontar duas vezes.
  IF v_item IS NOT NULL THEN
    SELECT coalesce(sum(d.quantity), 0)
      INTO v_atelier
      FROM public.cabedal_prep_stock_debits d
     WHERE d.sale_order_item_id = v_item
       AND d.product_id = p_product_id
       AND (
         d.stock_movement_id IS NULL
         OR NOT EXISTS (
           SELECT 1
             FROM public.stock_movements sm
            WHERE sm.id = d.stock_movement_id
              AND sm.order_id = p_order_id
         )
       );
  END IF;

  RETURN coalesce(v_net, 0) + coalesce(v_atelier, 0);
END;
$function$;

REVOKE ALL ON FUNCTION public.op_product_already_debited(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.op_product_already_debited(uuid, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Baixa escalar com saldo negativo controlado.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.debit_product_allow_negative(
  p_product_id uuid,
  p_qty numeric,
  p_order_id uuid,
  p_reservation_id uuid,
  p_description text,
  p_correlation uuid
)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_prev numeric;
  v_name text;
  v_grade jsonb;
  v_buckets integer;
BEGIN
  IF p_product_id IS NULL OR coalesce(p_qty, 0) <= 0.0000001 THEN
    RETURN 0;
  END IF;

  PERFORM set_config('app.allow_negative_stock', '1', true);

  SELECT p.quantity, p.name, p.stock_grade
    INTO v_prev, v_name, v_grade
    FROM public.products p
   WHERE p.id = p_product_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  SELECT count(*)
    INTO v_buckets
    FROM jsonb_each(coalesce(v_grade, '{}'::jsonb)) g(k, v)
   WHERE left(g.k, 1) <> '_';

  -- Produto com numeração não baixa pelo escalar: a grade manda.
  IF v_buckets > 0 THEN
    RETURN 0;
  END IF;

  UPDATE public.products
     SET quantity = coalesce(quantity, 0) - p_qty,
         updated_at = now()
   WHERE id = p_product_id;

  INSERT INTO public.stock_movements (
    product_id, movement_type, quantity, previous_stock, new_stock,
    description, movement_reason, order_id, material_reservation_id,
    origin_type, correlation_id
  ) VALUES (
    p_product_id, 'out', p_qty, coalesce(v_prev, 0), coalesce(v_prev, 0) - p_qty,
    p_description, 'consumo_op', p_order_id, p_reservation_id,
    'production_order', p_correlation
  );

  RETURN p_qty;
END;
$function$;

REVOKE ALL ON FUNCTION public.debit_product_allow_negative(uuid, numeric, uuid, uuid, text, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.debit_product_allow_negative(uuid, numeric, uuid, uuid, text, uuid)
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Baixa de solado por numeração, inclusive abaixo de zero.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.debit_sole_grade_allow_negative(
  p_product_id uuid,
  p_grade jsonb,
  p_order_id uuid,
  p_reservation_id uuid,
  p_description text,
  p_correlation uuid
)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_grade jsonb;
  v_new jsonb;
  v_prev_total numeric := 0;
  v_size text;
  v_need numeric;
  v_have numeric;
  v_debited numeric := 0;
  v_name text;
BEGIN
  IF p_product_id IS NULL OR p_grade IS NULL OR jsonb_typeof(p_grade) <> 'object' THEN
    RETURN 0;
  END IF;

  PERFORM set_config('app.allow_negative_stock', '1', true);

  SELECT coalesce(p.stock_grade, '{}'::jsonb), p.name
    INTO v_grade, v_name
    FROM public.products p
   WHERE p.id = p_product_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  FOR v_size IN
    SELECT k FROM jsonb_object_keys(v_grade) AS k WHERE left(k, 1) <> '_'
  LOOP
    v_prev_total := v_prev_total + coalesce((v_grade ->> v_size)::numeric, 0);
  END LOOP;

  v_new := v_grade;
  FOR v_size, v_need IN
    SELECT g.key, g.value::numeric
      FROM jsonb_each_text(p_grade) AS g(key, value)
     WHERE left(g.key, 1) <> '_'
       AND g.value ~ '^-?[0-9]+(\.[0-9]+)?$'
       AND g.value::numeric > 0
  LOOP
    v_have := coalesce((v_new ->> v_size)::numeric, 0);
    v_new := jsonb_set(v_new, ARRAY[v_size], to_jsonb(v_have - v_need));
    v_debited := v_debited + v_need;
  END LOOP;

  IF v_debited <= 0 THEN
    RETURN 0;
  END IF;

  UPDATE public.products
     SET stock_grade = v_new,
         quantity = v_prev_total - v_debited,
         updated_at = now()
   WHERE id = p_product_id;

  INSERT INTO public.stock_movements (
    product_id, movement_type, quantity, previous_stock, new_stock,
    previous_grade, new_grade,
    description, movement_reason, order_id, material_reservation_id,
    origin_type, correlation_id
  ) VALUES (
    p_product_id, 'out', v_debited, v_prev_total, v_prev_total - v_debited,
    v_grade, v_new,
    p_description || ' (' || coalesce(v_name, '') || ')',
    'consumo_op', p_order_id, p_reservation_id,
    'production_order', p_correlation
  );

  RETURN v_debited;
END;
$function$;

REVOKE ALL ON FUNCTION public.debit_sole_grade_allow_negative(uuid, jsonb, uuid, uuid, text, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.debit_sole_grade_allow_negative(uuid, jsonb, uuid, uuid, text, uuid)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.sole_grade_debited_sizes(p_order_id uuid, p_product_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_out jsonb := '{}'::jsonb;
  v_mov record;
  v_size text;
  v_delta numeric;
BEGIN
  FOR v_mov IN
    SELECT sm.movement_type, sm.previous_grade, sm.new_grade
      FROM public.stock_movements sm
     WHERE sm.order_id = p_order_id
       AND sm.product_id = p_product_id
       AND sm.previous_grade IS NOT NULL
       AND sm.new_grade IS NOT NULL
  LOOP
    FOR v_size IN
      SELECT k FROM jsonb_object_keys(v_mov.previous_grade) AS k WHERE left(k, 1) <> '_'
      UNION
      SELECT k FROM jsonb_object_keys(v_mov.new_grade) AS k WHERE left(k, 1) <> '_'
    LOOP
      v_delta := coalesce((v_mov.previous_grade ->> v_size)::numeric, 0)
               - coalesce((v_mov.new_grade ->> v_size)::numeric, 0);
      IF v_mov.movement_type = 'in' THEN
        v_delta := -v_delta;
      ELSIF v_mov.movement_type IS DISTINCT FROM 'out' THEN
        v_delta := 0;
      END IF;
      IF v_delta <> 0 THEN
        v_out := jsonb_set(
          v_out,
          ARRAY[v_size],
          to_jsonb(coalesce((v_out ->> v_size)::numeric, 0) + v_delta)
        );
      END IF;
    END LOOP;
  END LOOP;
  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION public.sole_grade_debited_sizes(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sole_grade_debited_sizes(uuid, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Solagem: baixa a fatia apontada mesmo sem estoque. Idempotente com a
--    finalização porque a finalização desconta o que o movimento já registrou.
-- ---------------------------------------------------------------------------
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
       AND mr.status = 'reserved'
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
      UPDATE public.material_reservations
         SET quantity_reserved = GREATEST(0, COALESCE(quantity_reserved, 0) - v_take_total),
             quantity_consumed = COALESCE(quantity_consumed, 0) + v_take_total,
             status = 'partially_consumed',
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
  'Baixa solado por numeração até p_quantity, inclusive com saldo negativo. Não cria pendência de falta. A finalização desconta o que estes movimentos já baixaram.';

-- ---------------------------------------------------------------------------
-- 6. Finalização: debita o consumo teórico da OP, menos o que já saiu.
--    Compromisso do PV: só a fatia desta OP; o resto segue reservado.
-- ---------------------------------------------------------------------------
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

REVOKE ALL ON FUNCTION public.settle_op_theoretical_consumption(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.settle_op_theoretical_consumption(uuid, text) TO authenticated, service_role;

COMMENT ON FUNCTION public.settle_op_theoretical_consumption(uuid, text) IS
  'Debita ficha × grade da OP, menos movimento já feito e envio ao ateliê. Saldo pode ficar negativo. Compromisso do PV baixa só a fatia desta OP.';

CREATE OR REPLACE FUNCTION public.settle_open_reservations_for_order(
  p_order_id uuid,
  p_reason text DEFAULT 'finalizacao'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_strap record;
  v_strap_result jsonb;
  v_gap_result jsonb := '{}'::jsonb;
  v_theoretical jsonb := '{}'::jsonb;
  v_debited_count integer := 0;
  v_pending_count integer := 0;
  v_pending_qty numeric := 0;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('settle_reservations:' || p_order_id::text, 0)
  );

  -- Falta registrada: a necessidade inteira entra na baixa teórica abaixo.
  UPDATE public.material_reservations mr
     SET quantity_reserved = coalesce(mr.quantity_reserved, 0) + mr.quantity_short,
         quantity_short = 0,
         updated_at = pg_catalog.now()
   WHERE mr.order_id = p_order_id
     AND mr.status IN ('reserved', 'partially_consumed')
     AND mr.quantity_short > 0;

  -- Tira canônica continua no writer UUID. O loop genérico não escreve esses SKUs.
  FOR v_strap IN
    SELECT mr.id
      FROM public.material_reservations mr
     WHERE mr.order_id = p_order_id
       AND mr.status IN ('reserved', 'partially_consumed')
       AND (
         coalesce(mr.source, '') IN (
           'strap_engine_finished', 'strap_engine_base', 'strap_demand',
           'strap_buy_ready_sku'
         )
         OR mr.strap_variant_id IS NOT NULL
         OR mr.sale_order_strap_demand_id IS NOT NULL
         OR mr.strap_stock_floor_contribution_id IS NOT NULL
         OR mr.strap_batch_item_id IS NOT NULL
         OR mr.service_order_item_id IS NOT NULL
         OR mr.base_product_id IS NOT NULL
         OR mr.finished_product_id IS NOT NULL
         OR EXISTS (
           SELECT 1
             FROM public.artisanal_strap_variants sv
            WHERE sv.finished_product_id = mr.product_id
         )
         OR EXISTS (
           SELECT 1
             FROM public.orders strap_order
             JOIN public.sale_order_strap_demands demand
               ON demand.sale_order_item_id = strap_order.sale_order_item_id
              AND demand.is_current
            WHERE strap_order.id = p_order_id
              AND demand.finished_product_id = mr.product_id
         )
         OR public.product_requires_strap_engine_write(mr.product_id)
       )
     ORDER BY mr.created_at, mr.id
  LOOP
    BEGIN
      v_strap_result := public.settle_canonical_strap_reservation_for_order(
        v_strap.id,
        p_reason
      );
      v_debited_count := v_debited_count
        + coalesce((v_strap_result ->> 'debited')::integer, 0);
      v_pending_count := v_pending_count
        + coalesce((v_strap_result ->> 'pending')::integer, 0);
      v_pending_qty := v_pending_qty
        + coalesce((v_strap_result ->> 'pending_qty')::numeric, 0);
    EXCEPTION WHEN OTHERS THEN
      BEGIN
        PERFORM public.record_op_reserve_failure_alert(
          p_order_id,
          'Writer canônico de tira falhou para reserva ' || v_strap.id || ': ' || SQLERRM,
          'settlement_tira_canonica_falhou',
          'critical'
        );
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING
          '[settle_open_reservations_for_order] alerta da tira % também falhou: %',
          v_strap.id, SQLERRM;
      END;
      RAISE WARNING
        '[settle_open_reservations_for_order] writer canônico de tira % falhou: %',
        v_strap.id, SQLERRM;
    END;
  END LOOP;

  -- Materiais gerais e solado: consumo teórico da OP, saldo negativo permitido.
  BEGIN
    v_theoretical := public.settle_op_theoretical_consumption(p_order_id, p_reason);
    v_debited_count := v_debited_count
      + coalesce((v_theoretical ->> 'debited')::integer, 0);
  EXCEPTION WHEN OTHERS THEN
    BEGIN
      PERFORM public.record_op_reserve_failure_alert(
        p_order_id,
        'Baixa teórica da finalização falhou: ' || SQLERRM,
        'settlement_finalizacao_falhou',
        'critical'
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING
        '[settle_open_reservations_for_order] alerta da baixa teórica também falhou: %',
        SQLERRM;
    END;
    RAISE WARNING
      '[settle_open_reservations_for_order] baixa teórica falhou para OP %: %',
      p_order_id, SQLERRM;
  END;

  -- Detector permanece como rede: se a baixa cobriu o teórico, não cria pendência.
  BEGIN
    v_gap_result := public.expose_expected_consumption_gaps_for_order(p_order_id, p_reason);
    v_pending_count := v_pending_count
      + coalesce((v_gap_result ->> 'pending_affected')::integer, 0);
    v_pending_qty := v_pending_qty
      + coalesce((v_gap_result ->> 'pending_qty')::numeric, 0);
  EXCEPTION WHEN OTHERS THEN
    BEGIN
      PERFORM public.record_op_reserve_failure_alert(
        p_order_id,
        'Falha ao expor consumo esperado sem reserva: ' || SQLERRM,
        'exposicao_furo_reserva_falhou',
        'critical'
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING
        '[settle_open_reservations_for_order] o alerta da exposição também falhou para OP %: %',
        p_order_id, SQLERRM;
    END;
    RAISE WARNING
      '[settle_open_reservations_for_order] exposição de lacunas falhou para OP %: %',
      p_order_id, SQLERRM;
  END;

  RETURN pg_catalog.jsonb_build_object(
    'order_id', p_order_id,
    'debited', v_debited_count,
    'pending', v_pending_count,
    'pending_qty', v_pending_qty,
    'expected_gap_result', v_gap_result,
    'theoretical', v_theoretical
  );
END;
$function$;

COMMENT ON FUNCTION public.settle_open_reservations_for_order(uuid, text) IS
  'Finalização: tira vai ao writer UUID; material geral e solado baixam o teórico da OP com saldo negativo controlado. Não reconcilia OP histórica.';

-- ---------------------------------------------------------------------------
-- 7. PV faturado, cancelado, finalizado ou apagado libera reserva aberta.
--    Não estorna baixa já feita e não debita OP histórica.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.release_open_reservations_for_closed_sale_order(
  p_sale_order_id uuid,
  p_reason text DEFAULT 'pedido fechado'
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_count integer := 0;
  v_product uuid;
BEGIN
  IF p_sale_order_id IS NULL THEN
    RETURN 0;
  END IF;

  WITH released AS (
    UPDATE public.material_reservations r
       SET status = 'cancelled',
           quantity_reserved = coalesce(r.quantity_consumed, 0),
           quantity_short = 0,
           updated_at = now(),
           notes = concat_ws(' · ', nullif(r.notes, ''), coalesce(p_reason, 'pedido fechado'))
     WHERE r.status IN ('reserved', 'partially_consumed', 'pending_reconciliation')
       AND (
         r.sale_order_id = p_sale_order_id
         OR r.order_id IN (
           SELECT o.id FROM public.orders o WHERE o.sale_order_id = p_sale_order_id
         )
         OR r.sale_order_strap_demand_id IN (
           SELECT d.id FROM public.sale_order_strap_demands d WHERE d.sale_order_id = p_sale_order_id
         )
       )
       -- OS de tira já enviada continua com a reserva: o documento não se desfaz.
       AND NOT EXISTS (
         SELECT 1
           FROM public.strap_production_batch_contributions c
           JOIN public.service_order_items i ON i.id = c.service_order_item_id
          WHERE c.sale_order_strap_demand_id = r.sale_order_strap_demand_id
            AND i.sent_at IS NOT NULL
       )
    RETURNING r.product_id
  )
  SELECT count(*)::integer INTO v_count FROM released;

  FOR v_product IN
    SELECT DISTINCT mr.product_id
      FROM public.material_reservations mr
     WHERE mr.product_id IS NOT NULL
       AND (
         mr.sale_order_id = p_sale_order_id
         OR mr.order_id IN (SELECT o.id FROM public.orders o WHERE o.sale_order_id = p_sale_order_id)
       )
  LOOP
    PERFORM public.sync_product_reserved_stock(v_product);
  END LOOP;

  RETURN coalesce(v_count, 0);
END;
$function$;

REVOKE ALL ON FUNCTION public.release_open_reservations_for_closed_sale_order(uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_open_reservations_for_closed_sale_order(uuid, text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.on_sale_order_closed(
  p_sale_order_id uuid,
  p_reason text DEFAULT 'pedido fechado'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_reason text := coalesce(nullif(btrim(p_reason), ''), 'pedido fechado');
  v_demands integer := 0;
  v_reservations integer := 0;
  v_contrib integer := 0;
  v_batch integer := 0;
  v_cabedal integer := 0;
  v_jobs integer := 0;
  v_dublagem integer := 0;
  v_mrp integer := 0;
  v_pend_po integer := 0;
  v_pend_os integer := 0;
  v_enqueued integer := 0;
  v_closed_ids uuid[] := ARRAY[]::uuid[];
  v_variants uuid[] := ARRAY[]::uuid[];
  v_variant uuid;
  v_key text;
BEGIN
  IF NOT public.sale_order_is_closed_for_demand(p_sale_order_id) THEN
    RETURN jsonb_build_object(
      'skipped', true,
      'reason', 'pv_aberto',
      'sale_order_id', p_sale_order_id
    );
  END IF;

  WITH closed AS (
    UPDATE public.sale_order_strap_demands d
       SET status = 'cancelled',
           cancelled_m = greatest(
             coalesce(d.cancelled_m, 0),
             d.gross_required_m - coalesce(d.fulfilled_m, 0)
           ),
           finished_stock_reserved_m = 0,
           base_reserved_m = 0,
           suspension_reason = 'pedido fechado',
           calculation_explanation = coalesce(d.calculation_explanation, '{}'::jsonb)
             || jsonb_build_object(
               'closed_reason', 'pedido fechado',
               'closed_detail', v_reason,
               'closed_by', 'on_sale_order_closed'
             ),
           updated_at = now()
     WHERE d.sale_order_id = p_sale_order_id
       AND d.is_current
       AND d.status NOT IN ('cancelled', 'superseded')
       AND (
         d.status IN ('pending', 'planned', 'suspended', 'allocated')
         OR (d.status = 'fulfilled' AND coalesce(d.fulfilled_m, 0) = 0)
       )
    RETURNING d.id, d.strap_variant_id
  )
  SELECT coalesce(count(*)::integer, 0),
         coalesce(array_agg(id), ARRAY[]::uuid[]),
         coalesce(array_agg(DISTINCT strap_variant_id), ARRAY[]::uuid[])
    INTO v_demands, v_closed_ids, v_variants
    FROM closed;

  IF v_closed_ids IS NULL THEN
    v_closed_ids := ARRAY[]::uuid[];
  END IF;
  IF v_variants IS NULL THEN
    v_variants := ARRAY[]::uuid[];
  END IF;

  -- Libera reserva e compromisso abertos do PV, inclusive solado e linha presa
  -- só na OP. Não mexe em estoque físico.
  v_reservations := public.release_open_reservations_for_closed_sale_order(
    p_sale_order_id,
    v_reason
  );

  UPDATE public.purchase_demand_contributions c
     SET status = 'cancelled',
         suspension_reason = 'pedido fechado',
         updated_at = now()
   WHERE c.sale_order_id = p_sale_order_id
     AND c.purchase_order_id IS NULL
     AND c.status IN ('proposed', 'awaiting_approval', 'suspended');
  GET DIAGNOSTICS v_contrib = ROW_COUNT;

  UPDATE public.strap_production_batch_contributions c
     SET status = 'superseded',
         updated_at = now()
   WHERE c.sale_order_strap_demand_id = ANY (v_closed_ids)
     AND c.status = 'planned'
     AND c.service_order_item_id IS NULL;
  GET DIAGNOSTICS v_batch = ROW_COUNT;

  UPDATE public.cabedal_prep_demands d
     SET status = 'cancelled',
         stale_reason = 'pedido fechado',
         updated_at = now()
   WHERE d.sale_order_id = p_sale_order_id
     AND d.status IN ('open', 'planned', 'stale');
  GET DIAGNOSTICS v_cabedal = ROW_COUNT;

  UPDATE public.cabedal_prep_jobs j
     SET pipeline_status = 'cancelled',
         updated_at = now()
   WHERE j.sale_order_id = p_sale_order_id
     AND j.pipeline_status IS DISTINCT FROM 'cancelled'
     AND j.sent_at IS NULL
     AND j.received_at IS NULL
     AND j.service_order_id IS NULL;
  GET DIAGNOSTICS v_jobs = ROW_COUNT;

  UPDATE public.dublagem_demands d
     SET status = 'cancelled',
         notes = concat_ws(E'\n', nullif(d.notes, ''), 'pedido fechado'),
         updated_at = now()
   WHERE d.sale_order_id = p_sale_order_id
     AND d.status IN ('open', 'reserved');
  GET DIAGNOSTICS v_dublagem = ROW_COUNT;

  UPDATE public.mrp_suggestions s
     SET status = 'cancelled',
         resolved_at = now(),
         resolved_by = 'system:pedido_fechado',
         notes = concat_ws(E'\n', nullif(s.notes, ''), 'pedido fechado'),
         updated_at = now()
   WHERE s.status IN ('open', 'accepted')
     AND (
       s.sale_order_id = p_sale_order_id
       OR s.order_id IN (
         SELECT o.id FROM public.orders o WHERE o.sale_order_id = p_sale_order_id
       )
     );
  GET DIAGNOSTICS v_mrp = ROW_COUNT;

  INSERT INTO public.closed_order_document_pendencies (
    sale_order_id, document_kind, purchase_order_id, reason, detail
  )
  SELECT p_sale_order_id, 'purchase_order', po.id, 'pedido fechado', v_reason
    FROM public.purchase_orders po
   WHERE po.source_type IN ('per_pv', 'auto_pv', 'cabedal_prep', 'strap_demand')
     AND po.cancelled_at IS NULL
     AND lower(btrim(coalesce(po.status, ''))) IN (
       'draft', 'suggested', 'pending', 'pendente', 'approved', 'aprovada'
     )
     AND NOT public.purchase_order_document_is_frozen(po.id)
     AND (
       p_sale_order_id = ANY (coalesce(po.source_pv_ids, '{}'::uuid[]))
       OR p_sale_order_id = ANY (coalesce(po.linked_sale_order_ids, '{}'::uuid[]))
       OR EXISTS (
         SELECT 1
           FROM public.purchase_demand_contributions c
          WHERE c.purchase_order_id = po.id
            AND c.sale_order_id = p_sale_order_id
            AND c.status NOT IN ('cancelled', 'superseded')
       )
     )
     AND NOT EXISTS (
       SELECT 1
         FROM public.closed_order_document_pendencies p
        WHERE p.sale_order_id = p_sale_order_id
          AND p.purchase_order_id = po.id
          AND p.status = 'open'
     );
  GET DIAGNOSTICS v_pend_po = ROW_COUNT;

  INSERT INTO public.closed_order_document_pendencies (
    sale_order_id, document_kind, service_order_id, reason, detail
  )
  SELECT DISTINCT p_sale_order_id, 'service_order', so.id, 'pedido fechado', v_reason
    FROM public.service_orders so
   WHERE lower(btrim(coalesce(so.status, ''))) IN ('pendente', 'pending', 'draft', 'rascunho')
     AND (
       so.sale_order_id = p_sale_order_id
       OR EXISTS (
         SELECT 1
           FROM public.cabedal_prep_jobs j
          WHERE j.service_order_id = so.id
            AND j.sale_order_id = p_sale_order_id
       )
       OR EXISTS (
         SELECT 1
           FROM public.service_order_items i
           JOIN public.strap_production_batch_contributions c
             ON c.service_order_item_id = i.id
          WHERE i.service_order_id = so.id
            AND (
              c.sale_order_strap_demand_id = ANY (v_closed_ids)
              OR EXISTS (
                SELECT 1
                  FROM public.sale_order_strap_demands d
                 WHERE d.id = c.sale_order_strap_demand_id
                   AND d.sale_order_id = p_sale_order_id
              )
            )
       )
     )
     AND NOT EXISTS (
       SELECT 1
         FROM public.service_order_items i
        WHERE i.service_order_id = so.id
          AND i.sent_at IS NOT NULL
     )
     AND NOT EXISTS (
       SELECT 1
         FROM public.closed_order_document_pendencies p
        WHERE p.sale_order_id = p_sale_order_id
          AND p.service_order_id = so.id
          AND p.status = 'open'
     );
  GET DIAGNOSTICS v_pend_os = ROW_COUNT;

  FOREACH v_variant IN ARRAY v_variants LOOP
    v_key := format('pedido-fechado:%s:%s', p_sale_order_id, v_variant);
    IF NOT EXISTS (
      SELECT 1
        FROM public.strap_demand_jobs j
       WHERE j.idempotency_key = v_key
         AND j.status IN ('queued', 'retry', 'processing', 'completed')
    ) THEN
      PERFORM public.enqueue_strap_demand_job(
        'strap_variant',
        v_variant,
        0,
        0,
        'sale_order_cancelled',
        jsonb_build_object(
          'strap_variant_id', v_variant,
          'reason', 'pedido_fechado',
          'sale_order_id', p_sale_order_id
        ),
        v_key,
        gen_random_uuid()
      );
      v_enqueued := v_enqueued + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'closed', true,
    'reason', 'pedido fechado',
    'detail', v_reason,
    'sale_order_id', p_sale_order_id,
    'strap_demands', v_demands,
    'reservations_released', v_reservations,
    'strap_contributions_without_po', v_contrib,
    'batch_contributions_released', v_batch,
    'cabedal_demands', v_cabedal,
    'cabedal_jobs_without_os', v_jobs,
    'dublagem_demands', v_dublagem,
    'mrp_suggestions', v_mrp,
    'purchase_order_pendencies', v_pend_po,
    'service_order_pendencies', v_pend_os,
    'variant_jobs', v_enqueued
  );
END;
$function$;

COMMENT ON FUNCTION public.on_sale_order_closed(uuid, text) IS
  'PV faturado, cancelado, finalizado ou excluído: encerra demanda e libera reserva/compromisso aberto. Não debita nem estorna estoque.';

-- Soft-delete: além das reservas da OP, solta compromisso do PV sem order_id.
CREATE OR REPLACE FUNCTION public.tg_release_reservations_on_sale_order_soft_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    PERFORM public.release_open_reservations_for_closed_sale_order(NEW.id, 'soft_delete');
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_zz_release_reservations_on_sale_order_soft_delete ON public.sale_orders;
CREATE TRIGGER trg_zz_release_reservations_on_sale_order_soft_delete
  AFTER UPDATE OF deleted_at ON public.sale_orders
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_release_reservations_on_sale_order_soft_delete();

-- Cancelamento do PV também solta compromisso, não só o excesso.
CREATE OR REPLACE FUNCTION public.tg_release_pv_commitments_on_cancel()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF public.is_closed_sale_order_status(NEW.status)
     AND OLD.status IS DISTINCT FROM NEW.status THEN
    PERFORM public.release_open_reservations_for_closed_sale_order(
      NEW.id,
      'status_' || NEW.status
    );
  END IF;
  RETURN NEW;
END;
$function$;

-- Reservas reserved/partially_consumed presas em PV já fechado ou apagado.
-- Não toca pending_reconciliation de OP histórica (furo de baixa fica para o inventário)
-- e não gera movimento de estoque.
DO $release_closed$
DECLARE
  v_pv uuid;
BEGIN
  FOR v_pv IN
    SELECT DISTINCT so.id
      FROM public.sale_orders so
     WHERE (so.deleted_at IS NOT NULL OR public.is_closed_sale_order_status(so.status))
       AND EXISTS (
         SELECT 1
           FROM public.material_reservations mr
          WHERE mr.status IN ('reserved', 'partially_consumed')
            AND (
              mr.sale_order_id = so.id
              OR mr.order_id IN (SELECT o.id FROM public.orders o WHERE o.sale_order_id = so.id)
            )
       )
  LOOP
    UPDATE public.material_reservations r
       SET status = 'cancelled',
           quantity_reserved = coalesce(r.quantity_consumed, 0),
           quantity_short = 0,
           updated_at = now(),
           notes = concat_ws(' · ', nullif(r.notes, ''), 'liberada: PV já fechado')
     WHERE r.status IN ('reserved', 'partially_consumed')
       AND (
         r.sale_order_id = v_pv
         OR r.order_id IN (SELECT o.id FROM public.orders o WHERE o.sale_order_id = v_pv)
       );
  END LOOP;

  PERFORM public.sync_product_reserved_stock(p.id)
    FROM public.products p
   WHERE EXISTS (
     SELECT 1 FROM public.material_reservations mr WHERE mr.product_id = p.id
   );
END;
$release_closed$;
