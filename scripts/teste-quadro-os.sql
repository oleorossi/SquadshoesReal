-- Teste do E3 (quadro único de OS). Rodar num BEGIN depois da migration
-- 20270101073100; o bloco termina em RAISE e nada persiste.
DO $t$
DECLARE
  v_admin uuid := (SELECT ur.user_id FROM public.user_roles ur JOIN public.profiles p ON p.id = ur.user_id
                    WHERE ur.role = 'admin' AND p.approved LIMIT 1);
  v_plain uuid := (SELECT p.id FROM public.profiles p WHERE p.approved
                     AND NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.id AND ur.role IN ('admin', 'gerente'))
                   LIMIT 1);
  v_today date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_c uuid := gen_random_uuid();
  v_pv_open uuid := gen_random_uuid();
  v_pv_fat uuid := gen_random_uuid();
  v_os_env uuid := gen_random_uuid();
  v_os_late uuid := gen_random_uuid();
  v_os_soon uuid := gen_random_uuid();
  v_os_ok uuid := gen_random_uuid();
  v_os_fat uuid := gen_random_uuid();
  v_b jsonb; v_e jsonb; v_n int; v_real int;
  v_ok text := '';
  v_closed text;
BEGIN
  IF v_admin IS NULL THEN RAISE EXCEPTION 'sem admin aprovado para o teste'; END IF;

  -- Q1 sem usuário aprovado → recusado
  PERFORM set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.list_os_board();
    RAISE EXCEPTION 'Q1 quadro abriu sem usuário aprovado';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  v_ok := v_ok || 'Q1 ';

  -- Q2 roda sobre os dados reais (só leitura) antes das fixtures
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  v_b := public.list_os_board();
  v_real := jsonb_array_length(v_b->'os');
  IF NOT (v_b->>'canSeeMoney')::boolean THEN RAISE EXCEPTION 'Q2 admin sem valores'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_b->'os') e
              WHERE e->>'saleOrderStatus' IN ('Faturado', 'Expedido', 'Concluído', 'Finalizado s/ NF', 'Cancelado')) THEN
    RAISE EXCEPTION 'Q2 OS de PV fechado no quadro real';
  END IF;
  v_ok := v_ok || 'Q2 ';

  -- Fixtures
  INSERT INTO public.contractors (id, name, active, payment_days, payment_period)
  VALUES (v_c, 'PRESTADOR TESTE QUADRO', true, 7, 'semanal');
  -- PV de teste nasce como rascunho (PV confirmado só pelo writer atômico) e o
  -- "fechado" vai para Faturado; se o guarda de status não deixar, apagado.
  INSERT INTO public.sale_orders (id, order_number, client_name, status)
  VALUES (v_pv_open, 'PV-TESTE-QA', 'CLIENTE TESTE', 'Rascunho'),
         (v_pv_fat, 'PV-TESTE-QF', 'CLIENTE TESTE', 'Rascunho');
  BEGIN
    UPDATE public.sale_orders SET status = 'Faturado' WHERE id = v_pv_fat;
    v_closed := 'Faturado';
  EXCEPTION WHEN OTHERS THEN
    -- O guarda de status só aceita transição pelo comando do PV: no teste o
    -- "fechado" vira PV apagado (deleted_at), que cai na mesma exclusão.
    UPDATE public.sale_orders SET deleted_at = now() WHERE id = v_pv_fat;
    v_closed := 'apagado';
  END;
  INSERT INTO public.service_orders (id, contractor_id, order_number, description, quantity, unit_price, total_value,
                                     status, dispatch_tracked, service_date, quoted_deadline, is_avulsa, sale_order_id)
  VALUES (v_os_env,  v_c, 'OS-TESTE-Q1', 'Costura a enviar', 100, 1.20, 120, 'Em Andamento', true, v_today, v_today + 10, true, v_pv_open),
         (v_os_late, v_c, 'OS-TESTE-Q2', 'Costura atrasada', 100, 1.20, 120, 'Em Andamento', true, v_today - 10, v_today - 2, true, v_pv_open),
         (v_os_soon, v_c, 'OS-TESTE-Q3', 'Costura vence',    100, 1.20, 120, 'Em Andamento', true, v_today - 5, v_today + 1, true, NULL),
         (v_os_ok,   v_c, 'OS-TESTE-Q4', 'Costura no prazo', 100, 1.20, 120, 'Em Andamento', true, v_today, v_today + 9, true, NULL),
         (v_os_fat,  v_c, 'OS-TESTE-Q5', 'Costura PV faturado', 100, 1.20, 120, 'Em Andamento', true, v_today - 3, v_today + 3, true, v_pv_fat);
  INSERT INTO public.service_order_dispatches (service_order_id, qty_dispatched, contractor_id, dispatched_at)
  VALUES (v_os_late, 100, v_c, now() - interval '9 days'),
         (v_os_soon, 100, v_c, now() - interval '4 days'),
         (v_os_ok, 60, v_c, now()),
         (v_os_fat, 100, v_c, now() - interval '2 days');
  INSERT INTO public.service_order_returns (service_order_id, contractor_id, returned_at, qty_good, qty_defect, qty_loss)
  VALUES (v_os_late, v_c, now() - interval '1 day', 40, 0, 2);

  v_b := public.list_os_board();

  -- Q3 etapas e semáforo
  SELECT e INTO v_e FROM jsonb_array_elements(v_b->'os') e WHERE e->>'id' = v_os_env::text;
  IF v_e->>'stage' <> 'a_enviar' OR v_e->>'deadlineState' IS NOT NULL OR (v_e->>'toSend')::int <> 100 THEN
    RAISE EXCEPTION 'Q3 a enviar: %', v_e;
  END IF;
  SELECT e INTO v_e FROM jsonb_array_elements(v_b->'os') e WHERE e->>'id' = v_os_late::text;
  IF v_e->>'stage' <> 'na_rua' OR v_e->>'deadlineState' <> 'atrasado' OR (v_e->>'daysLate')::int <> 2
     OR (v_e->>'street')::int <> 58 OR (v_e->>'valueOnStreet')::numeric <> 69.60 THEN
    RAISE EXCEPTION 'Q3 atrasada: %', v_e;
  END IF;
  SELECT e INTO v_e FROM jsonb_array_elements(v_b->'os') e WHERE e->>'id' = v_os_soon::text;
  IF v_e->>'deadlineState' <> 'vence' THEN RAISE EXCEPTION 'Q3 vence: %', v_e; END IF;
  SELECT e INTO v_e FROM jsonb_array_elements(v_b->'os') e WHERE e->>'id' = v_os_ok::text;
  IF v_e->>'deadlineState' <> 'no_prazo' OR (v_e->>'street')::int <> 60 OR (v_e->>'toSend')::int <> 40 THEN
    RAISE EXCEPTION 'Q3 no prazo / envio parcial: %', v_e;
  END IF;
  v_ok := v_ok || 'Q3 ';

  -- Q4 PV faturado fora; PV aberto dentro
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_b->'os') e WHERE e->>'id' = v_os_fat::text) THEN
    RAISE EXCEPTION 'Q4 OS de PV faturado apareceu';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_b->'os') e
                  WHERE e->>'id' = v_os_env::text AND e->>'saleOrderNumber' = 'PV-TESTE-QA') THEN
    RAISE EXCEPTION 'Q4 OS de PV aberto sumiu';
  END IF;
  IF jsonb_array_length(v_b->'os') <> v_real + 4 THEN
    RAISE EXCEPTION 'Q4 contagem % (real % + 4)', jsonb_array_length(v_b->'os'), v_real;
  END IF;
  v_ok := v_ok || 'Q4(' || v_closed || ') ';

  -- Q5 a fechar do prestador: 40 bons (48,00) − 2 perdidos (2,40) = 45,60
  SELECT e INTO v_e FROM jsonb_array_elements(v_b->'fechar') e WHERE e->>'contractorId' = v_c::text;
  IF v_e IS NULL OR (v_e->>'goodPairs')::numeric <> 40 OR (v_e->>'lostPairs')::numeric <> 2
     OR (v_e->>'netAmount')::numeric <> 45.60 OR v_e->>'paymentPeriod' <> 'semanal' THEN
    RAISE EXCEPTION 'Q5 a fechar: %', v_e;
  END IF;
  v_ok := v_ok || 'Q5 ';

  -- Q6 usuário aprovado sem admin/gerente: vê o quadro, sem valores
  IF v_plain IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_plain, 'role', 'authenticated')::text, true);
    v_b := public.list_os_board();
    IF (v_b->>'canSeeMoney')::boolean THEN RAISE EXCEPTION 'Q6 sem papel viu valores'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_b->'os') e WHERE e->>'valueOnStreet' IS NOT NULL)
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_b->'fechar') e WHERE e->>'netAmount' IS NOT NULL) THEN
      RAISE EXCEPTION 'Q6 valores vazaram';
    END IF;
    IF jsonb_array_length(v_b->'os') <> v_real + 4 THEN RAISE EXCEPTION 'Q6 quadro diferente para produção'; END IF;
    v_ok := v_ok || 'Q6 ';
  ELSE
    v_ok := v_ok || 'Q6(sem-usuario) ';
  END IF;

  -- Q7 depois do fechamento, sai do "a fechar"; OS concluída sai do quadro
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  PERFORM public.close_contractor_settlement(v_c, (public.contractor_settlement_period('semanal', v_today)).period_start,
                                             (public.contractor_settlement_period('semanal', v_today)).period_end);
  UPDATE public.service_orders SET status = 'Cancelado' WHERE id = v_os_env;
  v_b := public.list_os_board();
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_b->'fechar') e WHERE e->>'contractorId' = v_c::text) THEN
    RAISE EXCEPTION 'Q7 continua a fechar depois do fechamento';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_b->'os') e WHERE e->>'id' = v_os_env::text) THEN
    RAISE EXCEPTION 'Q7 OS cancelada no quadro';
  END IF;
  v_ok := v_ok || 'Q7 ';

  -- Q8 nada foi gravado pela leitura (função STABLE)
  SELECT provolatile INTO v_e FROM (SELECT to_jsonb(p.provolatile::text) AS provolatile FROM pg_proc p WHERE p.proname = 'list_os_board') x;
  IF v_e <> '"s"'::jsonb THEN RAISE EXCEPTION 'Q8 função não é STABLE'; END IF;
  v_ok := v_ok || 'Q8 ';

  RAISE EXCEPTION 'RESULTADO_ROLLBACK: %', v_ok;
END
$t$;
