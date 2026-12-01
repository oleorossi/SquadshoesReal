-- E5 · Replay do kit por produto, não pelo request_id inteiro.
--
-- registrar_kit_envio saía no primeiro movimento com o mesmo client_request_id.
-- No celular o id sobrevive ao timeout (TalaoQrPanel.EnvioView): se o envio
-- já gravou (Linha) e o operador marca outro material (Elástico) e confirma
-- de novo, o RPC devolvia sucesso e o Elástico não entrava em
-- atelier_kit_movements — o romaneio mentia e o "em poder" ficava curto.
-- O índice único já é (client_request_id, product_id): produto novo no mesmo
-- envio pode entrar; produto já gravado continua first-write-wins.
-- Devolução/ajuste seguem replay pelo request_id (K7: o id do envio não vira
-- devolução).

CREATE OR REPLACE FUNCTION public.registrar_kit_envio(p_talao_os_id uuid, p_items jsonb, p_client_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_os public.atelier_talao_os%ROWTYPE;
  v_it jsonb;
  v_pid uuid;
  v_qty numeric;
  v_prod public.products%ROWTYPE;
  v_n int := 0;
  v_seen uuid[] := '{}';
  v_had int := 0;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Sem permissão' USING ERRCODE = '42501';
  END IF;
  IF p_client_request_id IS NULL THEN
    RAISE EXCEPTION 'Envio sem identificador.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_os FROM public.atelier_talao_os WHERE id = p_talao_os_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'OS de talões não encontrada.' USING ERRCODE = 'P0002';
  END IF;
  IF v_os.service_order_id IS NULL THEN
    RAISE EXCEPTION 'A % foi aberta antes do envio pelo QR: o kit é registrado só nas OS novas.', v_os.os_number USING ERRCODE = '22023';
  END IF;
  IF v_os.status NOT IN ('enviada', 'parcial') THEN
    RAISE EXCEPTION 'A % já voltou: não dá para mandar kit.', v_os.os_number USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(COALESCE(p_items, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'Lista do kit inválida.' USING ERRCODE = '22023';
  END IF;

  SELECT count(*)::int INTO v_had
    FROM public.atelier_kit_movements
   WHERE client_request_id = p_client_request_id;

  FOR v_it IN SELECT x FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) x LOOP
    v_pid := NULLIF(v_it->>'productId', '')::uuid;
    v_qty := round(COALESCE(NULLIF(v_it->>'quantity', '')::numeric, 0), 6);
    IF v_pid IS NULL THEN
      RAISE EXCEPTION 'Material sem cadastro no kit.' USING ERRCODE = '22023';
    END IF;
    IF v_qty < 0 THEN
      RAISE EXCEPTION 'Quantidade do kit não pode ser negativa.' USING ERRCODE = '22023';
    END IF;
    IF v_pid = ANY(v_seen) THEN
      RAISE EXCEPTION 'Material repetido no kit.' USING ERRCODE = '22023';
    END IF;
    v_seen := v_seen || v_pid;
    CONTINUE WHEN v_qty = 0;
    IF EXISTS (
      SELECT 1 FROM public.atelier_kit_movements
       WHERE client_request_id = p_client_request_id AND product_id = v_pid
    ) THEN
      CONTINUE;
    END IF;
    SELECT * INTO v_prod FROM public.products WHERE id = v_pid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Material não encontrado.' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO public.atelier_kit_movements
      (contractor_id, talao_os_id, service_order_id, product_id, kind, quantity, unit, unit_cost, client_request_id, created_by)
    VALUES
      (v_os.contractor_id, v_os.id, v_os.service_order_id, v_pid, 'enviado', v_qty, v_prod.unit,
       NULLIF(COALESCE(NULLIF(v_prod.purchase_price, 0), v_prod.unit_price), 0), p_client_request_id, auth.uid());
    v_n := v_n + 1;
  END LOOP;

  IF v_had > 0 AND v_n = 0 THEN
    RETURN jsonb_build_object('success', true, 'replay', true,
      'itens', v_had);
  END IF;

  RETURN jsonb_build_object('success', true, 'os', v_os.os_number, 'itens', v_n + v_had);
END;
$$;

COMMENT ON FUNCTION public.registrar_kit_envio(uuid, jsonb, uuid) IS
  'E5: grava o kit enviado. Replay do mesmo client_request_id é por produto (não descarta material novo no retry).';
