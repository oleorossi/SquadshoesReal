-- Talões: aceitar 1 talão, escalar curva-base (ficha 12/15/18 × N),
-- guardar restos em talão menor, não engolir erro do split em silêncio.
-- Etapas de OP de PV rascunho não disparam recompute nem tiras de outros PVs.
-- Grade: total múltiplo de 12, 15 ou 18 e soma da grade = quantidade é válida
-- (não exige que cada numeração divida o nº de fichas).
-- Não aplica sozinha. Não toca PV-00249, PV-00251, LOTE-00004, flags do motor.

-- ---------------------------------------------------------------------------
-- 1) Grade da ficha: aceita total múltiplo de 12/15/18 quando a grade fecha
-- ---------------------------------------------------------------------------
-- Regra corrigida (o que passa):
--   a) curva-base: soma da grade é 12, 15 ou 18 e a quantidade é múltiplo dela;
--   b) grade total (soma = quantidade) e a quantidade é múltiplo de 12, 15 ou 18
--      — cada numeração NÃO precisa ser divisível pelo nº de fichas; fichas
--      podem misturar numerações (ex.: 240 pares com 34:24 … fecha em 20×12);
--   c) curva multiplicada (soma ≠ quantidade, quantidade % soma = 0) que
--      reduz a um corrugado 12/15/18, como antes.
-- Continua inválido: quantidade que não é múltiplo de 12, 15 nem 18
-- (ex.: 13 pares), ou grade vazia com quantidade > 0.
-- "Por ficha" (curva uniforme) só existe quando cada numeração divide o nº
-- de fichas; isso é apresentação, não critério de recusa.

CREATE OR REPLACE FUNCTION public.grade_ficha_violation_message(
  p_total numeric,
  p_grade jsonb
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_total numeric := COALESCE(p_total, 0);
  v_sum numeric := 0;
  v_grid jsonb := '{}'::jsonb;
  v_cell record;
  v_c integer;
  v_k numeric;
  v_ok boolean;
  v_curve text;
  v_add integer;
  v_best_add integer;
  v_best_c integer;
BEGIN
  IF p_grade IS NOT NULL AND jsonb_typeof(p_grade) = 'object' THEN
    FOR v_cell IN SELECT key, value FROM jsonb_each_text(p_grade) LOOP
      IF left(v_cell.key, 1) = '_' THEN
        CONTINUE;
      END IF;
      IF v_cell.value ~ '^[0-9]+(\.[0-9]+)?$' AND v_cell.value::numeric > 0 THEN
        v_grid := v_grid || jsonb_build_object(v_cell.key, v_cell.value::numeric);
        v_sum := v_sum + v_cell.value::numeric;
      END IF;
    END LOOP;
  END IF;

  IF v_total <= 0 AND v_sum <= 0 THEN
    RETURN NULL;
  END IF;

  IF v_total > 0 AND v_sum > 0 THEN
    -- a) curva-base de um corrugado
    IF v_sum IN (12, 15, 18) AND v_total % v_sum = 0 THEN
      RETURN NULL;
    END IF;
    -- b) grade total cujo total fecha em 12, 15 ou 18 (numerações podem ser irregulares)
    IF v_sum = v_total THEN
      FOREACH v_c IN ARRAY ARRAY[12, 15, 18] LOOP
        IF v_total % v_c = 0 AND v_total / v_c >= 1 THEN
          RETURN NULL;
        END IF;
      END LOOP;
    END IF;
    -- c) curva multiplicada que reduz a um corrugado válido
    IF v_sum <> v_total AND v_total % v_sum = 0 THEN
      FOREACH v_c IN ARRAY ARRAY[12, 15, 18] LOOP
        IF v_sum % v_c <> 0 THEN
          CONTINUE;
        END IF;
        v_k := v_sum / v_c;
        v_ok := true;
        FOR v_cell IN SELECT value FROM jsonb_each_text(v_grid) LOOP
          IF v_cell.value::numeric % v_k <> 0 THEN
            v_ok := false;
          END IF;
        END LOOP;
        IF v_ok THEN
          RETURN NULL;
        END IF;
      END LOOP;
    END IF;
  END IF;

  SELECT string_agg(part.key || ':' || part.value, ' ' ORDER BY part.key)
    INTO v_curve
    FROM jsonb_each_text(v_grid) part;
  v_curve := CASE WHEN COALESCE(v_curve, '') = '' THEN ' Sem grade por numeração.'
                  ELSE ' Grade ' || v_curve || '.' END;

  v_best_add := NULL;
  v_best_c := NULL;
  IF v_total > 0 THEN
    FOREACH v_c IN ARRAY ARRAY[12, 15, 18] LOOP
      v_add := v_c - (v_total % v_c);
      IF v_total % v_c = 0 THEN
        CONTINUE;
      END IF;
      IF v_best_add IS NULL OR v_add < v_best_add THEN
        v_best_add := v_add;
        v_best_c := v_c;
      END IF;
    END LOOP;
  END IF;

  RETURN format(
    'A grade não fecha em ficha de 12, 15 ou 18. Total %s pares.%s%s',
    v_total,
    v_curve,
    CASE WHEN v_best_add IS NULL THEN ''
         ELSE format(' Faltam %s pares para fechar em %s.', v_best_add, v_best_c) END
  );
END;
$$;

COMMENT ON FUNCTION public.grade_ficha_violation_message(numeric, jsonb) IS
  'NULL se a grade é válida: (a) curva-base 12/15/18 e quantidade múltipla; (b) soma=quantidade e o total é múltiplo de 12, 15 ou 18, mesmo com numeração irregular; (c) curva multiplicada que reduz a um corrugado. Não exige que cada numeração divida o nº de fichas.';

REVOKE ALL ON FUNCTION public.grade_ficha_violation_message(numeric, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.grade_ficha_violation_message(numeric, jsonb)
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2) Escala curva-base × N e quebra em talões (1 talão ou restos menores)
-- ---------------------------------------------------------------------------
-- Enche talões até p_size com curvas mínimas inteiras; o resto vai no último.
CREATE OR REPLACE FUNCTION public.talao_split_grade_fill(p_grade jsonb, p_size integer)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_gcd integer := 0;
  v_total integer := 0;
  v_per integer;
  v_gpt integer;
  v_full integer;
  v_rem integer;
  v_i integer;
  v_c integer;
  v_out jsonb := '[]'::jsonb;
  v_lot jsonb;
  r record;
  a integer; b integer; tt integer;
BEGIN
  IF p_grade IS NULL OR jsonb_typeof(p_grade) <> 'object' OR COALESCE(p_size, 0) <= 0 THEN
    RETURN '[]'::jsonb;
  END IF;
  FOR r IN
    SELECT key, trunc((value)::numeric)::integer AS v
      FROM jsonb_each_text(p_grade)
     WHERE left(key, 1) <> '_' AND value ~ '^[0-9]+(\.0+)?$' AND trunc((value)::numeric) > 0
  LOOP
    v_total := v_total + r.v;
    a := v_gcd; b := r.v;
    WHILE b <> 0 LOOP tt := a % b; a := b; b := tt; END LOOP;
    v_gcd := a;
  END LOOP;
  IF v_total = 0 THEN
    RETURN '[]'::jsonb;
  END IF;
  IF v_total <= p_size THEN
    RETURN jsonb_build_array((
      SELECT jsonb_object_agg(key, trunc((value)::numeric)::integer)
        FROM jsonb_each_text(p_grade)
       WHERE left(key, 1) <> '_' AND value ~ '^[0-9]+(\.0+)?$' AND trunc((value)::numeric) > 0
    ));
  END IF;

  v_per := v_total / v_gcd;
  IF v_per <= p_size AND v_gcd >= 1 THEN
    v_gpt := GREATEST(1, p_size / v_per);
    v_full := v_gcd / v_gpt;
    v_rem := v_gcd % v_gpt;
    FOR v_i IN 1..v_full LOOP
      SELECT jsonb_object_agg(key, (trunc((value)::numeric)::integer / v_gcd) * v_gpt)
        INTO v_lot
        FROM jsonb_each_text(p_grade)
       WHERE left(key, 1) <> '_' AND value ~ '^[0-9]+(\.0+)?$' AND trunc((value)::numeric) > 0;
      v_out := v_out || jsonb_build_array(v_lot);
    END LOOP;
    IF v_rem > 0 THEN
      SELECT jsonb_object_agg(key, (trunc((value)::numeric)::integer / v_gcd) * v_rem)
        INTO v_lot
        FROM jsonb_each_text(p_grade)
       WHERE left(key, 1) <> '_' AND value ~ '^[0-9]+(\.0+)?$' AND trunc((value)::numeric) > 0;
      v_out := v_out || jsonb_build_array(v_lot);
    END IF;
    RETURN v_out;
  END IF;

  -- Irregular: deixa a quebra equilibrada de talao_split_grade (chamada depois).
  RETURN '[]'::jsonb;
END;
$$;

COMMENT ON FUNCTION public.talao_split_grade_fill(jsonb, integer) IS
  'Quebra musical enchendo talões de até p_size pares (curvas mínimas inteiras) e deixando o resto no último talão. Se a grade não é musical, devolve array vazio para o chamador usar talao_split_grade.';

REVOKE ALL ON FUNCTION public.talao_split_grade_fill(jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_split_grade_fill(jsonb, integer)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.talao_lots_for_grade(
  p_grade jsonb,
  p_size integer,
  p_quantity integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_sum integer := 0;
  v_factor integer;
  v_grade jsonb := p_grade;
  v_lots jsonb;
  v_lots_sum integer;
  r record;
BEGIN
  IF v_grade IS NULL OR jsonb_typeof(v_grade) <> 'object' OR COALESCE(p_size, 0) <= 0 THEN
    RETURN '[]'::jsonb;
  END IF;

  FOR r IN
    SELECT key, trunc((value)::numeric)::integer AS v
      FROM jsonb_each_text(v_grade)
     WHERE left(key, 1) <> '_' AND value ~ '^[0-9]+(\.0+)?$' AND trunc((value)::numeric) > 0
  LOOP
    v_sum := v_sum + r.v;
  END LOOP;
  IF v_sum <= 0 THEN
    RETURN '[]'::jsonb;
  END IF;

  -- Curva de 1 ficha (soma 12/15/18 ou qualquer base) × quantidade do pedido.
  IF p_quantity IS NOT NULL AND p_quantity > 0
     AND p_quantity % v_sum = 0 AND p_quantity <> v_sum THEN
    v_factor := p_quantity / v_sum;
    SELECT jsonb_object_agg(key, trunc((value)::numeric)::integer * v_factor)
      INTO v_grade
      FROM jsonb_each_text(p_grade)
     WHERE left(key, 1) <> '_' AND value ~ '^[0-9]+(\.0+)?$' AND trunc((value)::numeric) > 0;
    v_sum := p_quantity;
  END IF;

  -- Enche talões de p_size (curva mínima inteira) e deixa o resto no último.
  v_lots := public.talao_split_grade_fill(v_grade, p_size);
  IF v_lots IS NULL OR jsonb_typeof(v_lots) IS DISTINCT FROM 'array'
     OR jsonb_array_length(v_lots) = 0 THEN
    v_lots := public.talao_split_grade(v_grade, p_size);
  END IF;
  IF v_lots IS NULL OR jsonb_typeof(v_lots) IS DISTINCT FROM 'array'
     OR jsonb_array_length(v_lots) = 0 THEN
    RETURN jsonb_build_array(v_grade);
  END IF;

  SELECT COALESCE(SUM((e.value)::integer), 0) INTO v_lots_sum
    FROM jsonb_array_elements(v_lots) l,
         LATERAL jsonb_each_text(l) e;

  -- Se a quebra não fechou, devolve a grade inteira em 1 talão (nunca some pares).
  IF v_lots_sum IS DISTINCT FROM v_sum THEN
    RETURN jsonb_build_array(v_grade);
  END IF;

  RETURN v_lots;
END;
$$;

COMMENT ON FUNCTION public.talao_lots_for_grade(jsonb, integer, integer) IS
  'Quebra a grade em talões de até p_size pares. Se a grade for curva-base (soma < quantidade e quantidade % soma = 0), escala antes. Aceita 1 talão quando cabe. Restos ficam num talão menor. Nunca devolve array vazio se houver pares.';

REVOKE ALL ON FUNCTION public.talao_lots_for_grade(jsonb, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_lots_for_grade(jsonb, integer, integer)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.split_order_into_lots(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order record;
  v_size integer;
  v_lots jsonb;
  v_existing integer;
  v_i integer;
  v_g jsonb;
  v_q integer;
  v_n integer;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'OP nao encontrada' USING ERRCODE = 'P0002';
  END IF;
  SELECT COUNT(*) INTO v_existing FROM public.order_lots WHERE order_id = p_order_id;
  IF v_existing > 0 THEN
    RAISE EXCEPTION 'OP ja tem % talões. Use reset_order_lots para refazer.', v_existing
      USING ERRCODE = 'P0001';
  END IF;

  v_size := public.talao_size_for_order(p_order_id);
  v_lots := public.talao_lots_for_grade(v_order.grade, v_size, v_order.quantity);
  v_n := COALESCE(jsonb_array_length(v_lots), 0);
  IF v_n = 0 THEN
    RAISE EXCEPTION 'Não foi possível gerar talões para a OP (grade vazia).'
      USING ERRCODE = 'P0001';
  END IF;

  FOR v_i IN 0..v_n-1 LOOP
    v_g := v_lots -> v_i;
    SELECT COALESCE(SUM((value)::integer), 0) INTO v_q FROM jsonb_each_text(v_g);
    INSERT INTO public.order_lots (order_id, lot_number, quantity, status, grade)
    VALUES (p_order_id, v_i + 1, v_q, 'pending', v_g);
  END LOOP;

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'lot_size', v_size,
    'n_lots', v_n,
    'total_quantity', v_order.quantity
  );
END;
$$;

REVOKE ALL ON FUNCTION public.split_order_into_lots(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.split_order_into_lots(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.tg_orders_auto_taloes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_set record;
  v_started boolean;
BEGIN
  SELECT * INTO v_set FROM public.production_lot_settings LIMIT 1;
  IF NOT FOUND OR NOT v_set.enabled THEN RETURN NULL; END IF;
  IF NEW.deleted_at IS NOT NULL OR NEW.sale_order_id IS NULL
     OR NEW.created_at < v_set.cutover_at
     OR COALESCE(NEW.status, '') IN ('Cancelada', 'Finalizado')
     OR NEW.grade IS NULL OR COALESCE(NEW.quantity, 0) <= 0 THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.grade IS NOT DISTINCT FROM OLD.grade AND NEW.quantity IS NOT DISTINCT FROM OLD.quantity THEN
      RETURN NULL;
    END IF;
    SELECT EXISTS (SELECT 1 FROM public.order_lots
                    WHERE order_id = NEW.id AND status <> 'pending')
        OR EXISTS (SELECT 1 FROM public.production_pointings WHERE order_id = NEW.id)
      INTO v_started;
    IF v_started THEN RETURN NULL; END IF;
    DELETE FROM public.order_lots WHERE order_id = NEW.id;
  ELSIF EXISTS (SELECT 1 FROM public.order_lots WHERE order_id = NEW.id) THEN
    RETURN NULL;
  END IF;

  BEGIN
    PERFORM public.split_order_into_lots(NEW.id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Auto-talões da OP % falhou e a OP ficou sem talão: %',
      COALESCE(NEW.order_number, NEW.id::text), SQLERRM;
  END;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.tg_orders_auto_taloes() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_orders_auto_taloes ON public.orders;
CREATE TRIGGER trg_orders_auto_taloes
  AFTER INSERT OR UPDATE OF grade, quantity ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.tg_orders_auto_taloes();

-- ---------------------------------------------------------------------------
-- 3) Recompute: OP de PV rascunho não rebuilda a agenda nem tiras de outros PVs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_recompute_production_schedule()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_status text;
  v_order_id uuid;
BEGIN
  IF TG_ARGV[0] = 'stages_change' THEN
    IF TG_OP = 'DELETE' THEN
      v_order_id := OLD.order_id;
    ELSE
      v_order_id := NEW.order_id;
    END IF;
    SELECT so.status INTO v_status
      FROM public.orders o
      JOIN public.sale_orders so ON so.id = o.sale_order_id
     WHERE o.id = v_order_id;
    IF v_status IS NULL OR v_status NOT IN ('Aprovado', 'Em Produção') THEN
      RETURN NULL;
    END IF;
  END IF;

  IF current_setting('app.recompute_txid', true) = txid_current()::text THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('app.recompute_txid', txid_current()::text, true);

  BEGIN
    PERFORM public.recompute_production_schedule(TG_ARGV[0]);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'recompute_production_schedule(%) não aborta o lançamento: %',
      TG_ARGV[0], SQLERRM;
  END;
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.tg_recompute_production_schedule() IS
  'Rebuild da agenda no máximo uma vez por transação. Mudança de etapas de OP cujo PV não está Aprovado/Em Produção (ex.: Rascunho) não dispara o recompute nem o enqueue de tiras de outros PVs. Falha do recompute vira WARNING e não impede o INSERT/UPDATE.';
