-- Proposta. NÃO APLICAR nesta etapa. Não grava dado e não mexe em lançamento já feito.
--
-- Quando o encarregado ou o admin lança por apontar_talao ou apontar_talao_lote,
-- os pares do rascunho operador_corte_numeros daquele talão e setor que este
-- lançamento cobriu saem do rascunho. O que o operador digitou a mais fica.
-- O que não estava no rascunho não é inventado. Nada fica negativo.
--
-- apontar_talao_lote não é reescrito: ele chama apontar_talao_registrado, que
-- chama apontar_talao. A limpeza mora neste último, uma vez, depois do
-- apontamento ter entrado. Recibo repetido volta antes e não limpa de novo.
-- Estorno não repõe o rascunho.
--
-- fechar_fichas_corte_operador e lancar_fichas_operador já tiram os mesmos
-- pares depois de apontar. current_query() ainda é a chamada deles, então
-- esta limpeza não roda — senão o par saía duas vezes.
--
-- Nenhuma tabela nova (a de rascunho já é a da 20270109120000). Sem tabela
-- nova, não há aplicar_bloqueio_operador_corte aqui. Se a tabela ainda não
-- existir, a função devolve 0 e o lançamento segue.

CREATE OR REPLACE FUNCTION public.limpar_rascunho_corte_coberto(
  p_lot_id uuid,
  p_sector text,
  p_sizes jsonb
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_key text;
  v_val integer;
  v_antes integer;
  v_come integer;
  v_total integer := 0;
BEGIN
  IF p_lot_id IS NULL OR p_sector IS NULL OR p_sizes IS NULL THEN
    RETURN 0;
  END IF;
  IF to_regclass('public.operador_corte_numeros') IS NULL THEN
    RETURN 0;
  END IF;

  FOR v_key, v_val IN
    SELECT e.key, trunc((e.value)::numeric)::integer
      FROM jsonb_each_text(p_sizes) e
     WHERE left(e.key, 1) <> '_'
       AND e.value ~ '^[0-9]+$'
  LOOP
    IF v_val <= 0 THEN
      CONTINUE;
    END IF;
    SELECT n.pairs INTO v_antes
      FROM public.operador_corte_numeros n
     WHERE n.order_lot_id = p_lot_id
       AND public.canonical_stage_name(n.sector) = public.canonical_stage_name(p_sector)
       AND n.size_label = v_key
     FOR UPDATE;
    IF NOT FOUND OR COALESCE(v_antes, 0) <= 0 THEN
      CONTINUE;
    END IF;
    v_come := LEAST(v_antes, v_val);
    v_total := v_total + v_come;
    UPDATE public.operador_corte_numeros
       SET pairs = v_antes - v_come,
           updated_at = now()
     WHERE order_lot_id = p_lot_id
       AND public.canonical_stage_name(sector) = public.canonical_stage_name(p_sector)
       AND size_label = v_key;
  END LOOP;

  DELETE FROM public.operador_corte_numeros
   WHERE order_lot_id = p_lot_id
     AND public.canonical_stage_name(sector) = public.canonical_stage_name(p_sector)
     AND pairs <= 0;

  RETURN v_total;
END;
$$;

REVOKE ALL ON FUNCTION public.limpar_rascunho_corte_coberto(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.limpar_rascunho_corte_coberto(uuid, text, jsonb) TO service_role;

COMMENT ON FUNCTION public.limpar_rascunho_corte_coberto(uuid, text, jsonb) IS
  'Tira do rascunho do operador, naquele talão e setor, só os pares que o lançamento cobriu. LEAST com o digitado: não zera o que sobrou e não fica negativo.';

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

  -- Encarregado/admin: tira do rascunho só o que este lançamento cobriu.
  -- fechar_fichas_corte_operador e lancar_fichas_operador já consomem depois
  -- e passam por aqui — não limpar de novo (contaria duas vezes).
  -- Estorno (v_sum < 0) não devolve par ao rascunho.
  IF v_sum > 0
     AND position('fechar_fichas_corte_operador' IN lower(COALESCE(pg_catalog.current_query(), ''))) = 0
     AND position('lancar_fichas_operador' IN lower(COALESCE(pg_catalog.current_query(), ''))) = 0
  THEN
    PERFORM public.limpar_rascunho_corte_coberto(p_lot_id, v_stage.stage_name, v_clean);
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

COMMENT ON FUNCTION public.apontar_talao(uuid, text, jsonb, uuid, uuid, text, text[]) IS
  'Apontamento por talão e numeração. Depois de lançar (não no estorno nem no recibo repetido), limpa do rascunho operador_corte_numeros os pares cobertos. apontar_talao_lote chega aqui via apontar_talao_registrado. O fechamento do próprio operador não limpa de novo.';
