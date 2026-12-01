-- Teste do E5 (kit e material em poder do prestador). Rodar num BEGIN depois das
-- migrations 20270101073300 (E4) e 20270101073400 (E5); o bloco termina em
-- RAISE e nada persiste. A so_number_seq é devolvida ao valor original.
DO $t$
DECLARE
  v_admin uuid := (SELECT ur.user_id FROM public.user_roles ur JOIN public.profiles p ON p.id = ur.user_id
                    WHERE ur.role = 'admin' AND p.approved LIMIT 1);
  v_plain uuid := (SELECT p.id FROM public.profiles p WHERE p.approved
                     AND NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.id AND ur.role IN ('admin', 'gerente'))
                   LIMIT 1);
  -- ficha com material de Costura e ficha sem
  v_sheet uuid := (SELECT sm.sheet_id FROM public.sheet_materials sm JOIN public.technical_sheets ts ON ts.id = sm.sheet_id
                    WHERE ts.retired_at IS NULL AND COALESCE(sm.is_active, true) AND COALESCE(sm.include_in_consumption, true)
                      AND lower(COALESCE(NULLIF(sm.consumption_sector, ''), sm.sector, '')) = 'costura'
                    GROUP BY sm.sheet_id HAVING count(*) = 1 ORDER BY sm.sheet_id LIMIT 1);
  v_sheet2 uuid := (SELECT ts.id FROM public.technical_sheets ts WHERE ts.retired_at IS NULL
                      AND NOT EXISTS (SELECT 1 FROM public.sheet_materials sm WHERE sm.sheet_id = ts.id
                        AND lower(COALESCE(NULLIF(sm.consumption_sector, ''), sm.sector, '')) = 'costura')
                    ORDER BY ts.created_at LIMIT 1);
  v_extra uuid;
  v_seq bigint; v_seq_called boolean;
  v_c uuid := gen_random_uuid();
  v_pv uuid := gen_random_uuid();
  v_op1 uuid := gen_random_uuid(); v_op2 uuid := gen_random_uuid(); v_op3 uuid := gen_random_uuid();
  v_la uuid := gen_random_uuid(); v_lb uuid := gen_random_uuid(); v_lc uuid := gen_random_uuid(); v_ld uuid := gen_random_uuid();
  v_req uuid := gen_random_uuid(); v_req2 uuid := gen_random_uuid();
  v_g jsonb := '{"36":15,"37":15,"38":15,"39":15}';
  v_r jsonb; v_s jsonb; v_e jsonb; v_m jsonb; v_tos uuid; v_n int;
  v_linha uuid; v_extra2 uuid; v_kq numeric; v_cost numeric; v_x numeric;
  v_ok text := '';
BEGIN
  IF v_admin IS NULL OR v_sheet IS NULL OR v_sheet2 IS NULL THEN RAISE EXCEPTION 'sem admin ou fichas para o teste'; END IF;
  SELECT last_value, is_called INTO v_seq, v_seq_called FROM public.so_number_seq;

  BEGIN
  -- K1 sem usuário aprovado
  PERFORM set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  BEGIN PERFORM public.talao_kit_sugestao(ARRAY[gen_random_uuid()]); RAISE EXCEPTION 'K1 sugestão sem usuário aprovado';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.kit_prestador_saldo(); RAISE EXCEPTION 'K1 saldo sem usuário aprovado';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  v_ok := v_ok || 'K1 ';

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  INSERT INTO public.contractors (id, name, active, payment_days, payment_period, default_lead_days)
  VALUES (v_c, 'PRESTADOR TESTE KIT', true, 7, 'semanal', 4);
  INSERT INTO public.contractor_service_rates (contractor_id, sector, price_per_pair, valid_from)
  VALUES (v_c, 'costura', 1.20, CURRENT_DATE - 30);
  INSERT INTO public.sale_orders (id, order_number, client_name, status)
  VALUES (v_pv, 'PV-TESTE-KIT', 'CLIENTE TESTE', 'Rascunho');
  PERFORM set_config('app.production_order_command_internal', '1', true);
  INSERT INTO public.orders (id, order_number, reference_id, quantity, grade, status, sale_order_id, color, created_at)
  VALUES (v_op1, 'OP-2099-9911', v_sheet, 120, '{"36":30,"37":30,"38":30,"39":30}', 'Pendente', v_pv, 'PRETO', now()),
         (v_op2, 'OP-2099-9912', v_sheet2, 60, v_g, 'Pendente', v_pv, 'PRETO', now()),
         (v_op3, 'OP-2099-9913', v_sheet, 60, v_g, 'Pendente', v_pv, 'PRETO', now());
  PERFORM set_config('app.production_order_command_internal', '', true);
  DELETE FROM public.order_lots WHERE order_id IN (v_op1, v_op2, v_op3);
  INSERT INTO public.order_lots (id, order_id, lot_number, quantity, grade, status)
  VALUES (v_la, v_op1, 1, 60, v_g, 'pending'), (v_lb, v_op1, 2, 60, v_g, 'pending'),
         (v_lc, v_op2, 1, 60, v_g, 'pending'), (v_ld, v_op3, 1, 60, v_g, 'pending');

  -- K2 lista de separação: material de Costura da ficha na grade do talão; talão sem kit avisado
  v_s := public.talao_kit_sugestao(ARRAY[v_la, v_lb, v_lc]);
  IF (v_s->>'pares')::int <> 180 OR jsonb_array_length(v_s->'items') <> 1 THEN RAISE EXCEPTION 'K2 sugestão: %', v_s; END IF;
  v_linha := (v_s->'items'->0->>'productId')::uuid;
  v_kq := (v_s->'items'->0->>'quantity')::numeric;
  SELECT sm.quantity_per_unit * 120 * (1 + COALESCE(sm.wastage_percentage, 0) / 100.0) INTO v_x
    FROM public.sheet_materials sm WHERE sm.sheet_id = v_sheet
     AND lower(COALESCE(NULLIF(sm.consumption_sector, ''), sm.sector, '')) = 'costura' LIMIT 1;
  IF v_kq <= 0 OR abs(v_kq - v_x) > v_x * 0.5 OR (v_s->'items'->0->>'taloes')::int <> 2 THEN
    RAISE EXCEPTION 'K2 quantidade % (ficha %): %', v_kq, v_x, v_s;
  END IF;
  IF NOT (v_s->'semKit') ? '9912-T01' THEN RAISE EXCEPTION 'K2 semKit: %', v_s; END IF;
  v_ok := v_ok || 'K2 ';

  -- K3 envio com kit numa transação só (linha + um material extra); replay não duplica
  v_extra := (SELECT p.id FROM public.products p WHERE p.id <> v_linha AND COALESCE(p.active, true) ORDER BY p.name LIMIT 1);
  v_r := public.enviar_taloes_prestador_com_kit(v_c, ARRAY[v_la, v_lb], NULL, NULL, 'teste kit', v_req,
           jsonb_build_array(jsonb_build_object('productId', v_linha, 'quantity', v_kq),
                             jsonb_build_object('productId', v_extra, 'quantity', 2),
                             jsonb_build_object('productId', gen_random_uuid()::text, 'quantity', 0)));
  v_tos := (v_r->>'os_id')::uuid;
  IF (v_r->>'kitItens')::int <> 2 OR (v_r->>'pares')::int <> 120 THEN RAISE EXCEPTION 'K3 envio: %', v_r; END IF;
  SELECT count(*) INTO v_n FROM public.atelier_kit_movements WHERE talao_os_id = v_tos AND kind = 'enviado' AND contractor_id = v_c;
  IF v_n <> 2 THEN RAISE EXCEPTION 'K3 movimentos %', v_n; END IF;
  v_r := public.enviar_taloes_prestador_com_kit(v_c, ARRAY[v_la, v_lb], NULL, NULL, 'teste kit', v_req,
           jsonb_build_array(jsonb_build_object('productId', v_linha, 'quantity', v_kq)));
  IF NOT COALESCE((v_r->>'replay')::boolean, false) THEN RAISE EXCEPTION 'K3 replay: %', v_r; END IF;
  SELECT count(*) INTO v_n FROM public.atelier_kit_movements WHERE talao_os_id = v_tos;
  IF v_n <> 2 THEN RAISE EXCEPTION 'K3 replay duplicou: %', v_n; END IF;
  IF jsonb_array_length(public.talao_kit_da_os(v_tos)) <> 2 THEN RAISE EXCEPTION 'K3 kit da OS'; END IF;
  v_ok := v_ok || 'K3 ';

  -- K4 kit inválido: negativo, repetido, OS antiga sem preço
  BEGIN PERFORM public.registrar_kit_envio(v_tos, jsonb_build_array(jsonb_build_object('productId', v_linha, 'quantity', -1)), gen_random_uuid());
    RAISE EXCEPTION 'K4 aceitou negativo'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM public.registrar_kit_envio(v_tos, jsonb_build_array(jsonb_build_object('productId', v_linha, 'quantity', 1),
                                                                    jsonb_build_object('productId', v_linha, 'quantity', 1)), gen_random_uuid());
    RAISE EXCEPTION 'K4 aceitou repetido'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  v_r := public.enviar_os_taloes(v_c, ARRAY[v_ld], NULL, NULL, NULL);
  BEGIN PERFORM public.registrar_kit_envio((v_r->>'os_id')::uuid, jsonb_build_array(jsonb_build_object('productId', v_linha, 'quantity', 1)), gen_random_uuid());
    RAISE EXCEPTION 'K4 kit em OS antiga: %', v_r; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  v_ok := v_ok || 'K4 ';

  -- K5 saldo: tudo em poder, 1 OS aberta, valor só para a gestão
  SELECT COALESCE(NULLIF(purchase_price, 0), unit_price) INTO v_cost FROM public.products WHERE id = v_linha;
  SELECT e INTO v_e FROM jsonb_array_elements(public.kit_prestador_saldo()) e WHERE e->>'contractorId' = v_c::text;
  SELECT m INTO v_m FROM jsonb_array_elements(v_e->'materials') m WHERE m->>'productId' = v_linha::text;
  IF v_m IS NULL OR (v_m->>'emPoder')::numeric <> v_kq OR (v_m->>'consumo')::numeric <> 0 OR (v_m->>'osAbertas')::int <> 1
     OR (v_m->>'dias')::int <> 0 OR (v_cost > 0 AND (v_m->>'value')::numeric IS DISTINCT FROM round(v_kq * v_cost, 2)) THEN
    RAISE EXCEPTION 'K5 saldo: % (custo %)', v_m, v_cost;
  END IF;
  IF jsonb_array_length(v_e->'materials') <> 2 THEN RAISE EXCEPTION 'K5 materiais: %', v_e; END IF;
  v_ok := v_ok || 'K5 ';

  -- K6 voltou metade (talão A, 60 bons) → consumo previsto = metade
  PERFORM public.conferir_talao_prestador(v_la, 60, 0, 0, NULL, NULL, gen_random_uuid());
  SELECT m INTO v_m FROM jsonb_array_elements(public.kit_prestador_saldo()) e, jsonb_array_elements(e->'materials') m
   WHERE e->>'contractorId' = v_c::text AND m->>'productId' = v_linha::text;
  IF abs((v_m->>'consumo')::numeric - v_kq / 2) > 0.000002 OR abs((v_m->>'emPoder')::numeric - v_kq / 2) > 0.000002 THEN
    RAISE EXCEPTION 'K6 consumo: %', v_m;
  END IF;
  v_ok := v_ok || 'K6 ';

  -- K7 devolução: acima do saldo recusada; parte da sobra volta
  BEGIN PERFORM public.registrar_kit_devolucao(v_c, jsonb_build_array(jsonb_build_object('productId', v_linha, 'quantity', v_kq)), NULL, gen_random_uuid());
    RAISE EXCEPTION 'K7 devolveu mais que o saldo'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  v_r := public.registrar_kit_devolucao(v_c, jsonb_build_array(jsonb_build_object('productId', v_extra, 'quantity', 0.5)), 'sobra', v_req);
  -- mesmo id do envio: idempotência trata como replay (nada novo)
  IF NOT COALESCE((v_r->>'replay')::boolean, false) THEN RAISE EXCEPTION 'K7 replay devolução: %', v_r; END IF;
  v_r := public.registrar_kit_devolucao(v_c, jsonb_build_array(jsonb_build_object('productId', v_extra, 'quantity', 0.5)), 'sobra', gen_random_uuid());
  SELECT m INTO v_m FROM jsonb_array_elements(public.kit_prestador_saldo()) e, jsonb_array_elements(e->'materials') m
   WHERE e->>'contractorId' = v_c::text AND m->>'productId' = v_extra::text;
  IF (v_m->>'devolvido')::numeric <> 0.5 OR abs((v_m->>'emPoder')::numeric - 0.5) > 0.000002 THEN RAISE EXCEPTION 'K7 saldo extra: %', v_m; END IF;
  v_ok := v_ok || 'K7 ';

  -- K8 ajuste: só gestão, com motivo, sem deixar negativo; vai para o audit_logs
  IF v_plain IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_plain, 'role', 'authenticated')::text, true);
    BEGIN PERFORM public.ajustar_kit_prestador(v_c, v_extra, -0.5, 'perda', gen_random_uuid());
      RAISE EXCEPTION 'K8 operador ajustou'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    -- K10 sem gestão: vê o saldo, sem valores
    SELECT e INTO v_e FROM jsonb_array_elements(public.kit_prestador_saldo()) e WHERE e->>'contractorId' = v_c::text;
    IF v_e->>'value' IS NOT NULL OR v_e->'materials'->0->>'value' IS NOT NULL OR v_e->'materials'->0->>'unitCost' IS NOT NULL THEN
      RAISE EXCEPTION 'K10 operador viu valor: %', v_e;
    END IF;
    IF jsonb_array_length(public.talao_kit_sugestao(ARRAY[v_ld])->'items') <> 1 THEN RAISE EXCEPTION 'K10 operador sem sugestão'; END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    v_ok := v_ok || 'K10 ';
  ELSE
    v_ok := v_ok || 'K10(sem operador) ';
  END IF;
  BEGIN PERFORM public.ajustar_kit_prestador(v_c, v_extra, -0.5, '  ', gen_random_uuid());
    RAISE EXCEPTION 'K8 ajuste sem motivo'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM public.ajustar_kit_prestador(v_c, v_extra, -5, 'perda', gen_random_uuid());
    RAISE EXCEPTION 'K8 saldo negativo'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM public.ajustar_kit_prestador(v_c, v_extra, -0.5, 'perda de material no prestador', gen_random_uuid());
  PERFORM 1 FROM public.audit_logs WHERE action = 'ajuste_kit_prestador' AND resource_id = v_c::text;
  IF NOT FOUND THEN RAISE EXCEPTION 'K8 sem audit'; END IF;
  SELECT m INTO v_m FROM jsonb_array_elements(public.kit_prestador_saldo()) e, jsonb_array_elements(e->'materials') m
   WHERE e->>'contractorId' = v_c::text AND m->>'productId' = v_extra::text;
  IF (v_m->>'emPoder')::numeric <> 0 THEN RAISE EXCEPTION 'K8 saldo extra após ajuste: %', v_m; END IF;
  v_ok := v_ok || 'K8 ';

  -- K9 OS volta inteira → linha consumida, nada em poder; prestador sai do painel
  PERFORM public.conferir_talao_prestador(v_lb, 59, 0, 1, NULL, NULL, gen_random_uuid());
  PERFORM 1 FROM public.atelier_talao_os WHERE id = v_tos AND status = 'retornada';
  IF NOT FOUND THEN RAISE EXCEPTION 'K9 OS não voltou'; END IF;
  SELECT e INTO v_e FROM jsonb_array_elements(public.kit_prestador_saldo()) e WHERE e->>'contractorId' = v_c::text;
  IF v_e IS NOT NULL THEN RAISE EXCEPTION 'K9 prestador ainda no painel: %', v_e; END IF;
  SELECT k.consumo, k.em_poder INTO v_x, v_kq FROM public.kit_prestador_linhas(v_c) k WHERE k.product_id = v_linha;
  IF v_kq <> 0 OR v_x <= 0 THEN RAISE EXCEPTION 'K9 linha: consumo % em poder %', v_x, v_kq; END IF;
  BEGIN PERFORM public.registrar_kit_envio(v_tos, jsonb_build_array(jsonb_build_object('productId', v_linha, 'quantity', 1)), gen_random_uuid());
    RAISE EXCEPTION 'K9 kit em OS que já voltou'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  v_ok := v_ok || 'K9 ';

  -- K11 escrita direta recusada para authenticated
  IF has_table_privilege('authenticated', 'public.atelier_kit_movements', 'INSERT') THEN RAISE EXCEPTION 'K11 insert direto liberado'; END IF;
  IF has_function_privilege('authenticated', 'public.talao_kit_itens(uuid[])', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.kit_prestador_linhas(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'K11 funções internas expostas';
  END IF;
  v_ok := v_ok || 'K11 ';

  -- K3b timeout + material a mais no mesmo request_id: grava o novo (v_lc ainda livre)
  v_extra2 := (SELECT p.id FROM public.products p WHERE p.id NOT IN (v_linha, v_extra) AND COALESCE(p.active, true) ORDER BY p.name LIMIT 1);
  IF v_extra2 IS NOT NULL THEN
    v_r := public.enviar_taloes_prestador_com_kit(v_c, ARRAY[v_lc], NULL, NULL, 'teste kit extra', v_req2,
             jsonb_build_array(jsonb_build_object('productId', v_extra, 'quantity', 1)));
    v_tos := (v_r->>'os_id')::uuid;
    IF (v_r->>'kitItens')::int <> 1 THEN RAISE EXCEPTION 'K3b envio: %', v_r; END IF;
    v_r := public.enviar_taloes_prestador_com_kit(v_c, ARRAY[v_lc], NULL, NULL, 'teste kit extra', v_req2,
             jsonb_build_array(jsonb_build_object('productId', v_extra, 'quantity', 1),
                               jsonb_build_object('productId', v_extra2, 'quantity', 1)));
    SELECT count(*) INTO v_n FROM public.atelier_kit_movements WHERE talao_os_id = v_tos AND kind = 'enviado';
    IF v_n <> 2 THEN RAISE EXCEPTION 'K3b não gravou linha extra: n=% r=%', v_n, v_r; END IF;
    v_ok := v_ok || 'K3b ';
  ELSE
    v_ok := v_ok || 'K3b(sem 3o produto) ';
  END IF;

  RAISE EXCEPTION 'RESULTADO_ROLLBACK: %', v_ok;
  EXCEPTION WHEN OTHERS THEN
    PERFORM setval('public.so_number_seq', v_seq, v_seq_called);
    RAISE;
  END;
END $t$;
