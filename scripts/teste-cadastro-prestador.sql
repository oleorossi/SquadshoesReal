-- Teste do E1 (cadastro do prestador + trava de estorno em fechamento aberto).
-- Rodar num BEGIN depois da migration 20270101072100; o bloco termina em RAISE
-- e nada persiste.
DO $t$
DECLARE
  v_admin uuid := (SELECT ur.user_id FROM public.user_roles ur JOIN public.profiles p ON p.id = ur.user_id
                    WHERE ur.role = 'admin' AND p.approved LIMIT 1);
  v_c uuid := gen_random_uuid();
  v_os uuid := gen_random_uuid();
  v_r1 uuid := gen_random_uuid();   -- serviço (100 bons)
  v_r2 uuid := gen_random_uuid();   -- só perda (0 bons, 3 perdidos, sem título)
  v_r3 uuid := gen_random_uuid();   -- fora do período (não fechado)
  v_res jsonb; v_s uuid; v_n int; v_num numeric; v_txt text;
  v_ok text := '';
BEGIN
  IF v_admin IS NULL THEN RAISE EXCEPTION 'sem admin aprovado para o teste'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);

  -- C1 nada real preenchido: todos os cadastros existentes seguem sem tipo e sem PIX
  SELECT count(*) INTO v_n FROM public.contractors WHERE person_type IS NOT NULL OR pix_key <> '';
  IF v_n <> 0 THEN RAISE EXCEPTION 'C1 % cadastros reais com tipo/PIX', v_n; END IF;
  v_ok := v_ok || 'C1 ';

  -- C2 padrões de um cadastro novo
  INSERT INTO public.contractors (id, name, active, payment_days, payment_period)
  VALUES (v_c, 'PRESTADOR TESTE CADASTRO', true, 7, 'semanal');
  SELECT person_type, pix_key INTO v_txt, v_res FROM (SELECT person_type, to_jsonb(pix_key) AS pix_key FROM public.contractors WHERE id = v_c) x;
  IF v_txt IS NOT NULL OR v_res <> '""'::jsonb THEN RAISE EXCEPTION 'C2 padrões % %', v_txt, v_res; END IF;
  v_ok := v_ok || 'C2 ';

  -- C3 restrições: tipo inválido e prazo fora de 1..120 recusados; válidos aceitos
  BEGIN
    UPDATE public.contractors SET person_type = 'xx' WHERE id = v_c;
    RAISE EXCEPTION 'C3 tipo inválido passou';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.contractors SET default_lead_days = 0 WHERE id = v_c;
    RAISE EXCEPTION 'C3 prazo 0 passou';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.contractors SET default_lead_days = 121 WHERE id = v_c;
    RAISE EXCEPTION 'C3 prazo 121 passou';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE public.contractors SET person_type = 'mei' WHERE id = v_c;
  UPDATE public.contractors SET person_type = 'pj' WHERE id = v_c;
  UPDATE public.contractors SET person_type = 'pf', pix_key = 'teste@exemplo.com', default_lead_days = 5,
         cnpj_cpf = '000.000.000-00' WHERE id = v_c;
  v_ok := v_ok || 'C3 ';

  -- Fixtures de OS/retornos com os gatilhos reais
  INSERT INTO public.service_orders (id, contractor_id, order_number, description, quantity, unit_price,
                                     total_value, status, dispatch_tracked, service_date, is_avulsa)
  VALUES (v_os, v_c, 'OS-TESTE-E1', 'Costura teste', 300, 1.20, 360, 'Em Andamento', true, '2026-11-17', true);
  INSERT INTO public.service_order_dispatches (service_order_id, qty_dispatched, contractor_id, dispatched_at)
  VALUES (v_os, 300, v_c, '2026-11-17 09:00-03');
  INSERT INTO public.service_order_returns (id, service_order_id, contractor_id, returned_at, qty_good, qty_defect, qty_loss)
  VALUES (v_r1, v_os, v_c, '2026-11-24 10:00-03', 100, 0, 0),
         (v_r2, v_os, v_c, '2026-11-25 10:00-03', 0, 0, 3),
         (v_r3, v_os, v_c, '2026-12-02 10:00-03', 10, 0, 0);
  IF EXISTS (SELECT 1 FROM public.accounts_payable WHERE reference_type = 'service_order_return' AND reference_id = v_r2) THEN
    RAISE EXCEPTION 'fixture: retorno só com perda ganhou título';
  END IF;

  -- C4 recibo devolve tipo e PIX
  v_res := public.close_contractor_settlement(v_c, '2026-11-23', '2026-11-29');
  v_s := (v_res->>'settlement_id')::uuid;
  IF (v_res->>'net_amount')::numeric <> 116.40 THEN RAISE EXCEPTION 'C4 líquido %', v_res->>'net_amount'; END IF;
  v_res := public.get_contractor_settlement(v_s);
  IF v_res->'contractor'->>'person_type' <> 'pf' OR v_res->'contractor'->>'pix_key' <> 'teste@exemplo.com' THEN
    RAISE EXCEPTION 'C4 recibo sem tipo/PIX: %', v_res->'contractor';
  END IF;
  v_ok := v_ok || 'C4 ';

  -- C5 TRAVA: estornar o retorno só com perda dentro do fechamento aberto → recusado
  BEGIN
    INSERT INTO public.service_order_returns (service_order_id, contractor_id, returned_at, qty_good, qty_loss,
                                              reverses_return_id, adjustment_kind)
    VALUES (v_os, v_c, '2026-11-30 08:00-03', 0, 3, v_r2, 'reversal');
    RAISE EXCEPTION 'C5 estorno de perda em fechamento aberto passou';
  EXCEPTION WHEN invalid_parameter_value THEN
    IF SQLERRM NOT LIKE '%FP-%Cancele o fechamento%' THEN RAISE; END IF;
  END;
  -- e o retorno de serviço também
  BEGIN
    INSERT INTO public.service_order_returns (service_order_id, contractor_id, returned_at, qty_good,
                                              reverses_return_id, adjustment_kind)
    VALUES (v_os, v_c, '2026-11-30 08:00-03', 100, v_r1, 'reversal');
    RAISE EXCEPTION 'C5 estorno de serviço em fechamento aberto passou';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  v_ok := v_ok || 'C5 ';

  -- C6 retorno fora de fechamento estorna normalmente
  INSERT INTO public.service_order_returns (service_order_id, contractor_id, returned_at, qty_good,
                                            reverses_return_id, adjustment_kind)
  VALUES (v_os, v_c, '2026-12-03 08:00-03', 10, v_r3, 'reversal');
  v_ok := v_ok || 'C6 ';

  -- C7 depois de cancelar o fechamento, o estorno passa e o título não volta em dobro
  PERFORM public.cancel_contractor_settlement(v_s, 'teste E1');
  INSERT INTO public.service_order_returns (service_order_id, contractor_id, returned_at, qty_good, qty_loss,
                                            reverses_return_id, adjustment_kind)
  VALUES (v_os, v_c, '2026-11-30 08:00-03', 0, 3, v_r2, 'reversal');
  v_res := public.preview_contractor_settlement(v_c, '2026-11-23', '2026-11-29');
  SELECT count(*), COALESCE(sum((l->>'amount')::numeric), 0) INTO v_n, v_num FROM jsonb_array_elements(v_res->'lines') l;
  IF v_n <> 1 OR v_num <> 120.00 THEN RAISE EXCEPTION 'C7 prévia depois do estorno: % linhas / %', v_n, v_num; END IF;
  v_ok := v_ok || 'C7 ';

  -- C8 fechamento PAGO aceita o estorno (vira desconto no próximo)
  v_res := public.close_contractor_settlement(v_c, '2026-11-23', '2026-11-29');
  v_s := (v_res->>'settlement_id')::uuid;
  UPDATE public.accounts_payable SET amount_paid = 120.00, payment_date = '2026-12-07'
   WHERE reference_type = 'contractor_settlement' AND reference_id = v_s;
  INSERT INTO public.service_order_returns (service_order_id, contractor_id, returned_at, qty_good,
                                            reverses_return_id, adjustment_kind)
  VALUES (v_os, v_c, '2026-12-01 08:00-03', 100, v_r1, 'reversal');
  v_res := public.preview_contractor_settlement(v_c, '2026-11-30', '2026-12-06');
  SELECT sum((l->>'amount')::numeric) INTO v_num FROM jsonb_array_elements(v_res->'lines') l
   WHERE l->>'line_kind' = 'estorno';
  IF v_num IS DISTINCT FROM -120.00 THEN RAISE EXCEPTION 'C8 estorno pós-pagamento %', v_num; END IF;
  v_ok := v_ok || 'C8 ';

  RAISE EXCEPTION 'RESULTADO_ROLLBACK: %', v_ok;
END
$t$;
