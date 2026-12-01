-- Teste do fechamento do prestador (E2). Roda a migration + cenários num BEGIN
-- que termina em RAISE: nada persiste. Rodar colando o arquivo da migration
-- antes deste bloco (ver /workspace/previa-prestadores-E2/rodar-teste.sh).
DO $t$
DECLARE
  v_admin uuid := (SELECT ur.user_id FROM public.user_roles ur JOIN public.profiles p ON p.id = ur.user_id
                    WHERE ur.role = 'admin' AND p.approved LIMIT 1);
  v_c uuid := gen_random_uuid();
  v_os uuid := gen_random_uuid();
  v_r1 uuid := gen_random_uuid();
  v_r2 uuid := gen_random_uuid();
  v_r3 uuid := gen_random_uuid();
  v_r4 uuid := gen_random_uuid();
  v_p jsonb; v_res jsonb; v_s uuid; v_s2 uuid; v_n int; v_num numeric; v_txt text;
  v_ok text := '';
  v_d1 date; v_d2 date;
BEGIN
  IF v_admin IS NULL THEN RAISE EXCEPTION 'sem admin aprovado para o teste'; END IF;

  -- Fixtures (somem no fim: o bloco termina em RAISE).
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  INSERT INTO public.contractors (id, name, active, payment_days, payment_period)
  VALUES (v_c, 'PRESTADOR TESTE FECHAMENTO', true, 7, 'semanal');
  INSERT INTO public.service_orders (id, contractor_id, order_number, description, quantity, unit_price,
                                     total_value, status, dispatch_tracked, service_date, is_avulsa)
  VALUES (v_os, v_c, 'OS-TESTE-FP', 'Costura teste', 300, 1.20, 360, 'Em Andamento', true, '2026-11-17', true);
  INSERT INTO public.service_order_dispatches (service_order_id, qty_dispatched, contractor_id, dispatched_at)
  VALUES (v_os, 300, v_c, '2026-11-17 09:00-03');

  -- Retornos com os gatilhos reais (o título por retorno nasce aqui).
  INSERT INTO public.service_order_returns (id, service_order_id, contractor_id, returned_at, qty_good, qty_defect, qty_loss)
  VALUES (v_r3, v_os, v_c, '2026-11-18 10:00-03', 50, 0, 0),
         (v_r1, v_os, v_c, '2026-11-24 10:00-03', 118, 2, 0),
         (v_r2, v_os, v_c, '2026-11-26 15:00-03', 100, 0, 2),
         (v_r4, v_os, v_c, '2026-12-02 09:00-03', 20, 0, 0);
  SELECT count(*), sum(amount) INTO v_n, v_num FROM public.accounts_payable
   WHERE reference_type = 'service_order_return' AND reference_id IN (v_r1, v_r2, v_r3, v_r4) AND status = 'pending';
  IF v_n <> 4 OR v_num <> 345.60 THEN RAISE EXCEPTION 'T0 títulos por retorno: % / %', v_n, v_num; END IF;
  v_ok := v_ok || 'T0 ';

  -- T1 períodos
  SELECT period_start, period_end INTO v_d1, v_d2 FROM public.contractor_settlement_period('semanal', '2026-11-26');
  IF v_d1 <> '2026-11-23' OR v_d2 <> '2026-11-29' THEN RAISE EXCEPTION 'T1 semanal % %', v_d1, v_d2; END IF;
  SELECT period_start, period_end INTO v_d1, v_d2 FROM public.contractor_settlement_period('semanal', '2026-11-29');
  IF v_d1 <> '2026-11-23' OR v_d2 <> '2026-11-29' THEN RAISE EXCEPTION 'T1 domingo % %', v_d1, v_d2; END IF;
  SELECT period_start, period_end INTO v_d1, v_d2 FROM public.contractor_settlement_period('quinzenal', '2026-11-16');
  IF v_d1 <> '2026-11-16' OR v_d2 <> '2026-11-30' THEN RAISE EXCEPTION 'T1 quinzenal2 % %', v_d1, v_d2; END IF;
  SELECT period_start, period_end INTO v_d1, v_d2 FROM public.contractor_settlement_period('quinzenal', '2026-02-15');
  IF v_d1 <> '2026-02-01' OR v_d2 <> '2026-02-15' THEN RAISE EXCEPTION 'T1 quinzenal1 % %', v_d1, v_d2; END IF;
  SELECT period_start, period_end INTO v_d1, v_d2 FROM public.contractor_settlement_period('mensal', '2028-02-10');
  IF v_d1 <> '2028-02-01' OR v_d2 <> '2028-02-29' THEN RAISE EXCEPTION 'T1 mensal bissexto % %', v_d1, v_d2; END IF;
  v_ok := v_ok || 'T1 ';

  -- T2 prévia: 3 serviços (1 de semana anterior) + 1 perda (só serviço, material 0)
  v_p := public.preview_contractor_settlement(v_c, '2026-11-23', '2026-11-29');
  SELECT count(*), sum((l->>'amount')::numeric) INTO v_n, v_num FROM jsonb_array_elements(v_p->'lines') l;
  IF v_n <> 4 OR v_num <> 319.20 THEN RAISE EXCEPTION 'T2 prévia % linhas, líquido %', v_n, v_num; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_p->'lines') l
                  WHERE l->>'source_id' = v_r3::text AND (l->>'previous_period')::boolean) THEN
    RAISE EXCEPTION 'T2 pendência anterior não marcada';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_p->'lines') l WHERE l->>'source_id' = v_r4::text) THEN
    RAISE EXCEPTION 'T2 retorno depois do período entrou';
  END IF;
  v_ok := v_ok || 'T2 ';

  -- T3 regra do prestador: material R$ 3/par → perda = 2×(1,20+3,00) = 8,40
  PERFORM public.set_contractor_settlement_rules(v_c, 'semanal', true, true, 3);
  v_p := public.preview_contractor_settlement(v_c, '2026-11-23', '2026-11-29');
  SELECT sum((l->>'amount')::numeric) INTO v_num FROM jsonb_array_elements(v_p->'lines') l;
  IF v_num <> 313.20 THEN RAISE EXCEPTION 'T3 com material: %', v_num; END IF;
  -- perda desligada → sem linha de perda
  PERFORM public.set_contractor_settlement_rules(v_c, 'semanal', false, true, 3);
  v_p := public.preview_contractor_settlement(v_c, '2026-11-23', '2026-11-29');
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_p->'lines') l WHERE l->>'line_kind' = 'perda') THEN
    RAISE EXCEPTION 'T3 perda desligada ainda desconta';
  END IF;
  -- serviço sem material → só valor do serviço
  PERFORM public.set_contractor_settlement_rules(v_c, 'semanal', true, false, 3);
  v_p := public.preview_contractor_settlement(v_c, '2026-11-23', '2026-11-29');
  SELECT sum((l->>'amount')::numeric) INTO v_num FROM jsonb_array_elements(v_p->'lines') l;
  IF v_num <> 319.20 THEN RAISE EXCEPTION 'T3 sem material: %', v_num; END IF;
  PERFORM public.set_contractor_settlement_rules(v_c, 'semanal', true, true, 3);
  BEGIN
    PERFORM public.set_contractor_settlement_rules(v_c, 'anual', true, true, 3);
    RAISE EXCEPTION 'T3 aceitou período inválido';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'T3%' THEN RAISE; END IF;
  END;
  v_ok := v_ok || 'T3 ';

  -- T4 permissão: usuário sem papel não vê nem fecha
  PERFORM set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.preview_contractor_settlement(v_c, '2026-11-23', '2026-11-29');
    RAISE EXCEPTION 'T4 sem papel conseguiu ver';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.close_contractor_settlement(v_c, '2026-11-23', '2026-11-29');
    RAISE EXCEPTION 'T4 sem papel conseguiu fechar';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  v_ok := v_ok || 'T4 ';

  -- T5 valor diferente do que a tela mostrou → bloqueia
  BEGIN
    PERFORM public.close_contractor_settlement(v_c, '2026-11-23', '2026-11-29', '[]', '{}', NULL, NULL, 999);
    RAISE EXCEPTION 'T5 fechou com valor errado';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'O valor mudou%' THEN RAISE; END IF;
  END;
  -- líquido negativo → bloqueia
  BEGIN
    PERFORM public.close_contractor_settlement(v_c, '2026-11-23', '2026-11-29',
      '[{"description":"teste","amount":-10000}]');
    RAISE EXCEPTION 'T5 fechou negativo';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Os descontos%' THEN RAISE; END IF;
  END;
  v_ok := v_ok || 'T5 ';

  -- T6 fecha com adiantamento de 50 e material ajustado na linha (R$ 2/par)
  -- serviço 321,60 − perda 2×(1,20+2,00)=6,40 − 50 = 265,20
  v_res := public.close_contractor_settlement(v_c, '2026-11-23', '2026-11-29',
    '[{"description":"Adiantamento 25/11","amount":-50}]',
    jsonb_build_object(v_r2::text, 2), NULL, 'teste', 265.20);
  v_s := (v_res->>'settlement_id')::uuid;
  SELECT net_amount, due_date::text INTO v_num, v_txt FROM public.contractor_settlements WHERE id = v_s;
  IF v_num <> 265.20 OR v_txt <> '2026-12-06' THEN RAISE EXCEPTION 'T6 fechamento % venc %', v_num, v_txt; END IF;
  SELECT count(*) INTO v_n FROM public.accounts_payable
   WHERE reference_type = 'contractor_settlement' AND reference_id = v_s AND status = 'pending'
     AND amount = 265.20 AND contractor_id = v_c;
  IF v_n <> 1 THEN RAISE EXCEPTION 'T6 título do fechamento'; END IF;
  SELECT count(*) INTO v_n FROM public.accounts_payable
   WHERE reference_type = 'service_order_return' AND reference_id IN (v_r1, v_r2, v_r3) AND status = 'cancelled';
  IF v_n <> 3 THEN RAISE EXCEPTION 'T6 títulos avulsos não consolidados: %', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.accounts_payable
   WHERE reference_type = 'service_order_return' AND reference_id = v_r4 AND status = 'pending';
  IF v_n <> 1 THEN RAISE EXCEPTION 'T6 título fora do período mexido'; END IF;
  v_ok := v_ok || 'T6 ';

  -- T7 não fecha duas vezes; próximo período só tem o retorno de 02/12
  BEGIN
    PERFORM public.close_contractor_settlement(v_c, '2026-11-23', '2026-11-29');
    RAISE EXCEPTION 'T7 fechou duas vezes';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Nada a fechar%' THEN RAISE; END IF;
  END;
  v_p := public.preview_contractor_settlement(v_c, '2026-11-30', '2026-12-06');
  SELECT count(*), sum((l->>'amount')::numeric) INTO v_n, v_num FROM jsonb_array_elements(v_p->'lines') l;
  IF v_n <> 1 OR v_num <> 24.00 THEN RAISE EXCEPTION 'T7 próximo período % %', v_n, v_num; END IF;
  v_ok := v_ok || 'T7 ';

  -- T8 cancelar devolve tudo
  v_res := public.cancel_contractor_settlement(v_s, 'teste de cancelamento');
  SELECT count(*) INTO v_n FROM public.accounts_payable
   WHERE reference_type = 'service_order_return' AND reference_id IN (v_r1, v_r2, v_r3) AND status = 'pending';
  IF v_n <> 3 THEN RAISE EXCEPTION 'T8 títulos não voltaram: %', v_n; END IF;
  IF (SELECT status FROM public.accounts_payable WHERE reference_type = 'contractor_settlement' AND reference_id = v_s) <> 'cancelled' THEN
    RAISE EXCEPTION 'T8 título do fechamento não cancelou';
  END IF;
  v_p := public.preview_contractor_settlement(v_c, '2026-11-23', '2026-11-29');
  SELECT count(*) INTO v_n FROM jsonb_array_elements(v_p->'lines');
  IF v_n <> 4 THEN RAISE EXCEPTION 'T8 linhas não liberadas: %', v_n; END IF;
  v_ok := v_ok || 'T8 ';

  -- T9 fechamento pago não cancela
  v_res := public.close_contractor_settlement(v_c, '2026-11-23', '2026-11-29');
  v_s2 := (v_res->>'settlement_id')::uuid;
  IF (v_res->>'net_amount')::numeric <> 313.20 THEN RAISE EXCEPTION 'T9 líquido %', v_res->>'net_amount'; END IF;
  UPDATE public.accounts_payable SET amount_paid = 313.20, payment_date = '2026-12-07'
   WHERE reference_type = 'contractor_settlement' AND reference_id = v_s2;
  IF (SELECT status FROM public.accounts_payable WHERE reference_type = 'contractor_settlement' AND reference_id = v_s2) <> 'paid' THEN
    RAISE EXCEPTION 'T9 título não ficou pago';
  END IF;
  BEGIN
    PERFORM public.cancel_contractor_settlement(v_s2, 'teste');
    RAISE EXCEPTION 'T9 cancelou pago';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE '%já tem pagamento%' THEN RAISE; END IF;
  END;
  SELECT count(*) INTO v_n FROM jsonb_array_elements(public.list_contractor_settlements(v_c, 10)) e
   WHERE e->>'payable_status' = 'paid';
  IF v_n <> 1 THEN RAISE EXCEPTION 'T9 lista não mostra pago'; END IF;
  IF jsonb_array_length(public.get_contractor_settlement(v_s2)->'lines') <> 4 THEN
    RAISE EXCEPTION 'T9 recibo sem linhas';
  END IF;
  v_ok := v_ok || 'T9 ';

  -- T10 estorno de retorno já fechado vira desconto no próximo fechamento
  INSERT INTO public.service_order_returns (service_order_id, contractor_id, returned_at, qty_good,
                                            reverses_return_id, adjustment_kind)
  VALUES (v_os, v_c, '2026-12-01 08:00-03', 118, v_r1, 'reversal');
  v_p := public.preview_contractor_settlement(v_c, '2026-11-30', '2026-12-06');
  SELECT sum((l->>'amount')::numeric) INTO v_num FROM jsonb_array_elements(v_p->'lines') l
   WHERE l->>'line_kind' = 'estorno';
  IF v_num IS DISTINCT FROM -141.60 THEN RAISE EXCEPTION 'T10 estorno %', v_num; END IF;
  v_ok := v_ok || 'T10 ';

  -- T11 RLS: sem papel, a tabela fica vazia; escrita direta é negada
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_n FROM public.contractor_settlements;
  IF v_n <> 0 THEN RAISE EXCEPTION 'T11 sem papel viu % fechamentos', v_n; END IF;
  BEGIN
    INSERT INTO public.contractor_settlements (contractor_id, period_kind, period_start, period_end, net_amount, due_date)
    VALUES (v_c, 'semanal', '2026-12-07', '2026-12-13', 1, '2026-12-20');
    RAISE EXCEPTION 'T11 insert direto passou';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_n FROM public.contractor_settlements WHERE contractor_id = v_c;
  IF v_n <> 2 THEN RAISE EXCEPTION 'T11 admin vê % fechamentos', v_n; END IF;
  EXECUTE 'RESET ROLE';
  v_ok := v_ok || 'T11 ';

  RAISE EXCEPTION 'RESULTADO_ROLLBACK: %', v_ok;
END
$t$;
