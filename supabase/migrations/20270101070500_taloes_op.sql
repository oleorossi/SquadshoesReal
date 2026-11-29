-- Talões de produção (modelo B): a OP continua sendo o item do PV; o chão anda
-- por talão de N grades musicais inteiras (padrão 120 pares), com apontamento
-- por talão que soma na OP pelo command canônico. Não mexe em faturamento,
-- reserva, OC nem nas flags do motor. Só OPs criadas depois desta migration.

-- 1) Configuração (linha única) + tamanho por ficha técnica
CREATE TABLE IF NOT EXISTS public.production_lot_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT true,
  default_size integer NOT NULL DEFAULT 120 CHECK (default_size BETWEEN 12 AND 2000),
  cutover_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.production_lot_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.production_lot_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS production_lot_settings_select ON public.production_lot_settings;
CREATE POLICY production_lot_settings_select ON public.production_lot_settings
  FOR SELECT TO authenticated USING (true);
REVOKE ALL ON public.production_lot_settings FROM anon;
GRANT SELECT ON public.production_lot_settings TO authenticated;

ALTER TABLE public.technical_sheets
  ADD COLUMN IF NOT EXISTS talao_size integer CHECK (talao_size IS NULL OR talao_size BETWEEN 12 AND 2000);
COMMENT ON COLUMN public.technical_sheets.talao_size IS
  'Pares por talão desta ficha. NULL = padrão de production_lot_settings (120).';

-- 2) Grade do talão e vínculo do apontamento
ALTER TABLE public.order_lots ADD COLUMN IF NOT EXISTS grade jsonb;
ALTER TABLE public.production_pointings
  ADD COLUMN IF NOT EXISTS order_lot_id uuid REFERENCES public.order_lots(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS lot_size_breakdown jsonb;
CREATE INDEX IF NOT EXISTS production_pointings_order_lot_idx
  ON public.production_pointings (order_lot_id) WHERE order_lot_id IS NOT NULL;

-- 3) Quebra pura: grade jsonb -> array de grades dos talões (equilibrada)
CREATE OR REPLACE FUNCTION public.talao_split_grade(p_grade jsonb, p_size integer)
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
  v_k integer;
  v_base integer;
  v_extra integer;
  v_i integer;
  v_c integer;
  v_out jsonb := '[]'::jsonb;
  v_lot jsonb;
  r record;
  a integer; b integer; t integer;
  v_q integer; v_rem integer; v_off integer := 0;
BEGIN
  IF p_grade IS NULL OR jsonb_typeof(p_grade) <> 'object' OR COALESCE(p_size, 0) <= 0 THEN
    RETURN '[]'::jsonb;
  END IF;
  FOR r IN SELECT key, trunc((value)::numeric)::integer AS v FROM jsonb_each_text(p_grade)
            WHERE left(key,1) <> '_' AND value ~ '^[0-9]+(\.0+)?$' AND trunc((value)::numeric) > 0 LOOP
    v_total := v_total + r.v;
    a := v_gcd; b := r.v;
    WHILE b <> 0 LOOP t := a % b; a := b; b := t; END LOOP;
    v_gcd := a;
  END LOOP;
  IF v_total = 0 THEN RETURN '[]'::jsonb; END IF;
  IF v_total <= p_size THEN
    RETURN jsonb_build_array((SELECT jsonb_object_agg(key, trunc((value)::numeric)::integer)
      FROM jsonb_each_text(p_grade) WHERE left(key,1) <> '_' AND value ~ '^[0-9]+(\.0+)?$' AND trunc((value)::numeric) > 0));
  END IF;

  v_per := v_total / v_gcd; -- pares de 1 grade mínima
  IF v_per <= p_size AND v_gcd > 1 THEN
    -- Grade musical: cada talão leva grades mínimas inteiras, quebra equilibrada.
    v_gpt := GREATEST(1, p_size / v_per);
    v_k := ceil(v_gcd::numeric / v_gpt)::integer;
    v_base := v_gcd / v_k; v_extra := v_gcd % v_k;
    FOR v_i IN 0..v_k-1 LOOP
      v_c := v_base + CASE WHEN v_i < v_extra THEN 1 ELSE 0 END;
      SELECT jsonb_object_agg(key, (trunc((value)::numeric)::integer / v_gcd) * v_c)
        INTO v_lot FROM jsonb_each_text(p_grade)
       WHERE left(key,1) <> '_' AND value ~ '^[0-9]+(\.0+)?$' AND trunc((value)::numeric) > 0;
      v_out := v_out || jsonb_build_array(v_lot);
    END LOOP;
    RETURN v_out;
  END IF;

  -- Grade irregular: distribui cada numeração pelos talões (resto em rodízio).
  v_k := ceil(v_total::numeric / p_size)::integer;
  FOR v_i IN 0..v_k-1 LOOP v_out := v_out || jsonb_build_array('{}'::jsonb); END LOOP;
  FOR r IN SELECT key, trunc((value)::numeric)::integer AS v FROM jsonb_each_text(p_grade)
            WHERE left(key,1) <> '_' AND value ~ '^[0-9]+(\.0+)?$' AND trunc((value)::numeric) > 0
            ORDER BY key LOOP
    v_q := r.v / v_k; v_rem := r.v % v_k;
    FOR v_i IN 0..v_k-1 LOOP
      v_c := v_q + CASE WHEN ((v_i - v_off + v_k) % v_k) < v_rem THEN 1 ELSE 0 END;
      IF v_c > 0 THEN
        v_out := jsonb_set(v_out, ARRAY[v_i::text, r.key], to_jsonb(v_c));
      END IF;
    END LOOP;
    v_off := (v_off + v_rem) % v_k;
  END LOOP;
  RETURN v_out;
END;
$$;
REVOKE ALL ON FUNCTION public.talao_split_grade(jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_split_grade(jsonb, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.talao_size_for_order(p_order_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT COALESCE(ts.talao_size, s.default_size, 120)
    FROM public.orders o
    LEFT JOIN public.technical_sheets ts ON ts.id = o.reference_id
    CROSS JOIN LATERAL (SELECT default_size FROM public.production_lot_settings LIMIT 1) s
   WHERE o.id = p_order_id;
$$;
REVOKE ALL ON FUNCTION public.talao_size_for_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_size_for_order(uuid) TO authenticated, service_role;

-- 4) split_order_into_lots refeito: grades inteiras em vez do gargalo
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
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'OP nao encontrada' USING ERRCODE = 'P0002';
  END IF;
  SELECT COUNT(*) INTO v_existing FROM public.order_lots WHERE order_id = p_order_id;
  IF v_existing > 0 THEN
    RAISE EXCEPTION 'OP ja tem % talões. Use reset_order_lots para refazer.', v_existing
      USING ERRCODE = '22023';
  END IF;

  v_size := public.talao_size_for_order(p_order_id);
  v_lots := public.talao_split_grade(v_order.grade, v_size);
  IF jsonb_array_length(v_lots) <= 1 THEN
    RAISE EXCEPTION 'OP de % pares cabe em 1 talão (% pares).', v_order.quantity, v_size
      USING ERRCODE = '22023';
  END IF;
  -- A soma dos talões tem de fechar a OP; grade divergente não gera talão.
  IF (SELECT SUM((e.value)::integer) FROM jsonb_array_elements(v_lots) l, jsonb_each_text(l.value) e)
     IS DISTINCT FROM v_order.quantity THEN
    RAISE EXCEPTION 'Grade da OP (%) não fecha a quantidade (%).',
      (SELECT SUM((e.value)::integer) FROM jsonb_array_elements(v_lots) l, jsonb_each_text(l.value) e),
      v_order.quantity USING ERRCODE = '22023';
  END IF;

  FOR v_i IN 0..jsonb_array_length(v_lots)-1 LOOP
    v_g := v_lots -> v_i;
    SELECT SUM((value)::integer) INTO v_q FROM jsonb_each_text(v_g);
    INSERT INTO public.order_lots (order_id, lot_number, quantity, status, grade)
    VALUES (p_order_id, v_i + 1, v_q, 'pending', v_g);
  END LOOP;

  RETURN jsonb_build_object('order_id', p_order_id, 'lot_size', v_size,
    'n_lots', jsonb_array_length(v_lots), 'total_quantity', v_order.quantity);
END;
$$;
REVOKE ALL ON FUNCTION public.split_order_into_lots(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.split_order_into_lots(uuid) TO service_role;

-- 5) Geração automática: só OPs novas (created_at >= cutover), sem apontamento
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
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL; -- cabe em 1 talão ou grade não fecha: a OP segue sem talões
  END;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.tg_orders_auto_taloes() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_orders_auto_taloes ON public.orders;
CREATE TRIGGER trg_orders_auto_taloes
  AFTER INSERT OR UPDATE OF grade, quantity ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.tg_orders_auto_taloes();

-- 6) Grava o talão no apontamento (GUC publicado por apontar_talao)
CREATE OR REPLACE FUNCTION public.tg_capture_pointing_lot()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw text;
  v_payload jsonb;
BEGIN
  v_raw := current_setting('app.pointing_lot', true);
  IF v_raw IS NULL OR btrim(v_raw) = '' THEN RETURN NEW; END IF;
  v_payload := v_raw::jsonb;
  IF (v_payload ->> 'order_id')::uuid IS DISTINCT FROM NEW.order_id
     OR public.canonical_stage_name(COALESCE(v_payload ->> 'stage', ''))
        IS DISTINCT FROM public.canonical_stage_name(NEW.stage_name)
     OR (v_payload ->> 'quantity')::integer IS DISTINCT FROM NEW.quantity THEN
    RETURN NEW;
  END IF;
  NEW.order_lot_id := (v_payload ->> 'lot_id')::uuid;
  NEW.lot_size_breakdown := v_payload -> 'sizes';
  PERFORM set_config('app.pointing_lot', '', true);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.tg_capture_pointing_lot() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_ab_capture_pointing_lot ON public.production_pointings;
CREATE TRIGGER trg_ab_capture_pointing_lot
  BEFORE INSERT ON public.production_pointings
  FOR EACH ROW EXECUTE FUNCTION public.tg_capture_pointing_lot();

-- 7) Saldo do talão por setor e numeração
CREATE OR REPLACE FUNCTION public.talao_stage_done(p_lot_id uuid, p_stage_name text)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT COALESCE(jsonb_object_agg(k, s) FILTER (WHERE s <> 0), '{}'::jsonb)
    FROM (
      SELECT e.key AS k, SUM((e.value)::integer) AS s
        FROM public.production_pointings pp
        CROSS JOIN LATERAL jsonb_each_text(COALESCE(pp.lot_size_breakdown, '{}'::jsonb)) e
       WHERE pp.order_lot_id = p_lot_id
         AND public.canonical_stage_name(pp.stage_name) = public.canonical_stage_name(p_stage_name)
       GROUP BY e.key
    ) x;
$$;
REVOKE ALL ON FUNCTION public.talao_stage_done(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_stage_done(uuid, text) TO authenticated, service_role;

-- 8) Apontamento por talão: trava por numeração e soma na OP (command canônico)
CREATE OR REPLACE FUNCTION public.apontar_talao(
  p_lot_id uuid,
  p_stage_name text,
  p_sizes jsonb,
  p_client_request_id uuid,
  p_operator_employee_id uuid DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_confirmed_warnings text[] DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lot record;
  v_stage record;
  v_done jsonb;
  v_clean jsonb := '{}'::jsonb;
  v_sum integer := 0;
  v_key text;
  v_val integer;
  v_cap integer;
  v_mode text;
  v_result jsonb;
  v_finalize boolean;
  v_receipt jsonb;
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('postgres', 'service_role') THEN
    RAISE EXCEPTION 'Sem sessão' USING ERRCODE = '42501';
  END IF;
  IF p_client_request_id IS NULL THEN
    RAISE EXCEPTION 'client_request_id é obrigatório' USING ERRCODE = '22004';
  END IF;

  -- Repetição do mesmo pedido (rede caiu): devolve o recibo sem somar de novo.
  SELECT r.response INTO v_receipt FROM public.operational_command_receipts r
   WHERE r.client_request_id = p_client_request_id;
  IF FOUND THEN RETURN v_receipt; END IF;

  SELECT ol.*, o.reference_id INTO v_lot
    FROM public.order_lots ol JOIN public.orders o ON o.id = ol.order_id
   WHERE ol.id = p_lot_id FOR UPDATE OF ol;
  IF NOT FOUND THEN RAISE EXCEPTION 'Talão não encontrado' USING ERRCODE = 'P0002'; END IF;
  IF v_lot.grade IS NULL THEN RAISE EXCEPTION 'Talão sem grade' USING ERRCODE = '22023'; END IF;
  IF v_lot.status = 'cancelled' THEN RAISE EXCEPTION 'Talão cancelado' USING ERRCODE = '22023'; END IF;

  SELECT os.* INTO v_stage FROM public.order_stages os
   WHERE os.order_id = v_lot.order_id
     AND public.canonical_stage_name(os.stage_name) = public.canonical_stage_name(p_stage_name)
   ORDER BY os.stage_order LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A OP não passa pelo setor %', p_stage_name USING ERRCODE = '22023';
  END IF;

  v_done := public.talao_stage_done(p_lot_id, p_stage_name);
  FOR v_key, v_val IN
    SELECT key, trunc((value)::numeric)::integer FROM jsonb_each_text(COALESCE(p_sizes, '{}'::jsonb))
     WHERE left(key, 1) <> '_' AND value ~ '^-?[0-9]+$'
  LOOP
    IF v_val = 0 THEN CONTINUE; END IF;
    IF NOT (v_lot.grade ? v_key) THEN
      RAISE EXCEPTION 'Numeração % não existe neste talão.', v_key USING ERRCODE = '22023';
    END IF;
    v_cap := (v_lot.grade ->> v_key)::integer - COALESCE((v_done ->> v_key)::integer, 0);
    IF v_val > 0 AND v_val > v_cap THEN
      RAISE EXCEPTION 'Nº %: % passa o que falta neste talão (% pares).', v_key, v_val, v_cap
        USING ERRCODE = '22023';
    END IF;
    IF v_val < 0 AND abs(v_val) > COALESCE((v_done ->> v_key)::integer, 0) THEN
      RAISE EXCEPTION 'Nº %: não há % pares lançados para estornar.', v_key, abs(v_val)
        USING ERRCODE = '22023';
    END IF;
    v_clean := jsonb_set(v_clean, ARRAY[v_key], to_jsonb(v_val));
    v_sum := v_sum + v_val;
  END LOOP;
  IF v_sum = 0 THEN RAISE EXCEPTION 'Nada para lançar' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each_text(v_clean) WHERE (value)::integer < 0)
     AND EXISTS (SELECT 1 FROM jsonb_each_text(v_clean) WHERE (value)::integer > 0) THEN
    RAISE EXCEPTION 'Lance ou estorne, não os dois juntos.' USING ERRCODE = '22023';
  END IF;

  -- Fecha o setor na OP só quando o último par da OP neste setor entrar.
  v_finalize := v_sum > 0
    AND COALESCE(v_stage.quantity_processed, 0) + v_sum >= COALESCE(v_stage.quantity_total, 0)
    AND COALESCE(v_stage.quantity_total, 0) > 0;

  PERFORM pg_catalog.set_config('app.pointing_lot', jsonb_build_object(
    'lot_id', p_lot_id, 'order_id', v_lot.order_id,
    'stage', public.canonical_stage_name(v_stage.stage_name),
    'quantity', v_sum, 'sizes', v_clean)::text, true);

  SELECT CASE
           WHEN COALESCE(bool_or(s.point_by_size_mode = 'knife_range'), false) THEN 'knife_range'
           WHEN COALESCE(bool_or(s.point_by_size), false) OR COALESCE(bool_or(s.point_by_size_mode = 'size'), false) THEN 'size'
           ELSE 'total' END
    INTO v_mode FROM public.sector_settings s
   WHERE public.canonical_stage_name(s.sector) = public.canonical_stage_name(v_stage.stage_name);

  BEGIN
    IF v_mode = 'size' THEN
      v_result := public.execute_production_pointing_by_size(
        v_lot.order_id, v_stage.stage_name, v_sum, p_operator_employee_id,
        COALESCE(p_note, 'Talão ' || v_lot.lot_number), v_finalize, p_confirmed_warnings,
        v_stage.updated_at, p_client_request_id, NULL, v_clean);
    ELSE
      -- Faixa de faca / total: a OP recebe o total; o detalhe por nº fica no talão.
      v_result := public.execute_production_pointing_command(
        v_lot.order_id, v_stage.stage_name, v_sum, p_operator_employee_id,
        COALESCE(p_note, 'Talão ' || v_lot.lot_number), v_finalize, p_confirmed_warnings,
        v_stage.updated_at, p_client_request_id, NULL);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_catalog.set_config('app.pointing_lot', '', true);
    RAISE;
  END;
  PERFORM pg_catalog.set_config('app.pointing_lot', '', true);

  IF COALESCE((v_result ->> 'needs_confirmation')::boolean, false) THEN
    RETURN v_result;
  END IF;

  UPDATE public.order_lots
     SET status = CASE WHEN status = 'pending' THEN 'in_progress' ELSE status END,
         current_sector = v_stage.stage_name,
         started_at = COALESCE(started_at, now())
   WHERE id = p_lot_id;

  RETURN v_result || jsonb_build_object(
    'lot_id', p_lot_id,
    'lot_done', public.talao_stage_done(p_lot_id, v_stage.stage_name));
END;
$$;
REVOKE ALL ON FUNCTION public.apontar_talao(uuid, text, jsonb, uuid, uuid, text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apontar_talao(uuid, text, jsonb, uuid, uuid, text, text[]) TO authenticated, service_role;

-- 9) Painel (leitura leve): OPs ativas com talões, ordenadas pela fila do motor
CREATE OR REPLACE FUNCTION public.get_taloes_painel()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH ops AS (
    SELECT o.id, o.order_number, o.color, o.quantity, o.grade, o.status, o.reference_id,
           so.order_number AS pv, so.client_name,
           NULLIF(btrim(so.client_order_number), '') AS pedido_cliente,
           so.billing_week, so.delivery_deadline,
           ts.name AS ref, ms.motor_position, ms.wait_reason
      FROM public.orders o
      JOIN public.sale_orders so ON so.id = o.sale_order_id
      LEFT JOIN public.technical_sheets ts ON ts.id = o.reference_id
      LEFT JOIN public.production_motor_state ms ON ms.order_id = o.id
     WHERE o.deleted_at IS NULL
       AND o.status NOT IN ('Cancelada', 'Finalizado')
       AND EXISTS (SELECT 1 FROM public.order_lots l WHERE l.order_id = o.id)
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'order_id', ops.id, 'op', ops.order_number, 'pv', ops.pv, 'pedido_cliente', ops.pedido_cliente, 'client', ops.client_name,
    'ref', ops.ref, 'color', ops.color, 'quantity', ops.quantity, 'grade', ops.grade,
    'status', ops.status, 'billing_week', ops.billing_week, 'deadline', ops.delivery_deadline,
    'motor_position', ops.motor_position, 'wait_reason', ops.wait_reason,
    'stages', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                 'name', os.stage_name, 'order', os.stage_order, 'status', os.status,
                 'processed', COALESCE(os.quantity_processed, 0), 'total', COALESCE(os.quantity_total, 0))
                 ORDER BY os.stage_order), '[]'::jsonb)
               FROM public.order_stages os WHERE os.order_id = ops.id),
    'lots', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'id', l.id, 'n', l.lot_number, 'quantity', l.quantity, 'grade', l.grade,
               'status', l.status, 'sector', l.current_sector,
               'done', (SELECT COALESCE(jsonb_object_agg(z.st, z.d), '{}'::jsonb) FROM (
                          SELECT y.st, jsonb_object_agg(y.k, y.s) AS d FROM (
                            SELECT public.canonical_stage_name(pp.stage_name) AS st, e.key AS k,
                                   SUM((e.value)::integer) AS s
                              FROM public.production_pointings pp
                              CROSS JOIN LATERAL jsonb_each_text(COALESCE(pp.lot_size_breakdown,'{}'::jsonb)) e
                             WHERE pp.order_lot_id = l.id
                             GROUP BY 1, 2) y
                          GROUP BY y.st) z))
               ORDER BY l.lot_number), '[]'::jsonb)
             FROM public.order_lots l WHERE l.order_id = ops.id)
  ) ORDER BY ops.motor_position NULLS LAST, ops.order_number), '[]'::jsonb)
  FROM ops
  WHERE auth.uid() IS NOT NULL OR current_user IN ('postgres', 'service_role');
$$;
REVOKE ALL ON FUNCTION public.get_taloes_painel() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_taloes_painel() TO authenticated, service_role;

COMMENT ON FUNCTION public.apontar_talao(uuid, text, jsonb, uuid, uuid, text, text[]) IS
  'Apontamento por talão e numeração. Trava no que falta do talão; soma na OP pelo command canônico.';
