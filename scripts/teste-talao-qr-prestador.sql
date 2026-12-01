-- Teste do E4 (envio e retorno pelo QR do talão). Rodar num BEGIN depois da
-- migration 20270101073300; o bloco termina em RAISE e nada persiste.
-- A sequência das OS (so_number_seq) não é transacional: o bloco devolve o
-- valor original antes do RAISE para não abrir buraco na numeração real.
DO $t$
DECLARE
  v_admin uuid := (SELECT ur.user_id FROM public.user_roles ur JOIN public.profiles p ON p.id = ur.user_id
                    WHERE ur.role = 'admin' AND p.approved LIMIT 1);
  v_plain uuid := (SELECT p.id FROM public.profiles p WHERE p.approved
                     AND NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.id AND ur.role IN ('admin', 'gerente'))
                   LIMIT 1);
  v_sheet uuid := (SELECT ts.id FROM public.technical_sheets ts WHERE ts.retired_at IS NULL ORDER BY ts.created_at LIMIT 1);
  v_seq bigint; v_seq_called boolean;
  v_c uuid := gen_random_uuid();
  v_c2 uuid := gen_random_uuid();
  v_pv uuid := gen_random_uuid();
  v_pv_del uuid := gen_random_uuid();
  v_op1 uuid := gen_random_uuid(); v_op2 uuid := gen_random_uuid(); v_op3 uuid := gen_random_uuid();
  v_op4 uuid := gen_random_uuid(); v_op5 uuid := gen_random_uuid();
  v_la uuid := gen_random_uuid(); v_lb uuid := gen_random_uuid(); v_lc uuid := gen_random_uuid();
  v_ld uuid := gen_random_uuid(); v_le uuid := gen_random_uuid(); v_lf uuid := gen_random_uuid();
  v_req uuid := gen_random_uuid();
  v_g jsonb := '{"36":15,"37":15,"38":15,"39":15}';
  v_r jsonb; v_s jsonb; v_e jsonb; v_so uuid; v_tos uuid; v_n int; v_x numeric;
  v_ok text := '';
BEGIN
  IF v_admin IS NULL OR v_sheet IS NULL THEN RAISE EXCEPTION 'sem admin ou ficha para o teste'; END IF;
  SELECT last_value, is_called INTO v_seq, v_seq_called FROM public.so_number_seq;

  BEGIN
  -- T1 sem usuário aprovado → recusado
  PERFORM set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.talao_prestador_buscar('0001-T01');
    RAISE EXCEPTION 'T1 buscou sem usuário aprovado';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  v_ok := v_ok || 'T1 ';

  -- Fixtures: prestador com tarifa de costura 1,20 e prazo 4 dias; outro sem tarifa;
  -- PV rascunho e PV apagado; OPs novas e uma anterior ao corte dos talões.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  INSERT INTO public.contractors (id, name, active, payment_days, payment_period, default_lead_days)
  VALUES (v_c, 'PRESTADOR TESTE TALAO', true, 7, 'semanal', 4),
         (v_c2, 'PRESTADOR TESTE SEM TARIFA', true, 7, 'semanal', NULL);
  INSERT INTO public.contractor_service_rates (contractor_id, sector, price_per_pair, valid_from)
  VALUES (v_c, 'costura', 1.20, CURRENT_DATE - 30);
  INSERT INTO public.sale_orders (id, order_number, client_name, status)
  VALUES (v_pv, 'PV-TESTE-TQ', 'CLIENTE TESTE', 'Rascunho'),
         (v_pv_del, 'PV-TESTE-TD', 'CLIENTE TESTE', 'Rascunho');
  PERFORM set_config('app.production_order_command_internal', '1', true);
  INSERT INTO public.orders (id, order_number, reference_id, quantity, grade, status, sale_order_id, color, created_at)
  VALUES (v_op1, 'OP-2099-9901', v_sheet, 120, '{"36":30,"37":30,"38":30,"39":30}', 'Pendente', v_pv, 'PRETO', now()),
         (v_op2, 'OP-2099-9902', v_sheet, 60, v_g, 'Pendente', v_pv_del, 'PRETO', now()),
         (v_op3, 'OP-2099-9903', v_sheet, 60, v_g, 'Pendente', v_pv, 'PRETO', now() - interval '400 days'),
         (v_op4, 'OP-2099-9904', v_sheet, 60, v_g, 'Pendente', v_pv, 'PRETO', now()),
         (v_op5, 'OP-2099-9905', v_sheet, 60, v_g, 'Pendente', v_pv, 'PRETO', now());
  PERFORM set_config('app.production_order_command_internal', '', true);
  DELETE FROM public.order_lots WHERE order_id IN (v_op1, v_op2, v_op3, v_op4, v_op5);
  INSERT INTO public.order_lots (id, order_id, lot_number, quantity, grade, status)
  VALUES (v_la, v_op1, 1, 60, v_g, 'pending'), (v_lb, v_op1, 2, 60, v_g, 'pending'),
         (v_lc, v_op2, 1, 60, v_g, 'pending'), (v_ld, v_op3, 1, 60, v_g, 'pending'),
         (v_le, v_op4, 1, 60, v_g, 'pending'), (v_lf, v_op5, 1, 60, v_g, 'pending');
  UPDATE public.sale_orders SET deleted_at = now() WHERE id = v_pv_del;

  -- T2 bipar pelo QR e pelo código digitado
  v_r := public.talao_prestador_buscar('SQ:TALAO:OP-2099-9901:T01');
  IF v_r->>'lotId' <> v_la::text OR v_r->>'state' <> 'livre' OR v_r->>'codigo' <> '9901-T01'
     OR (v_r->>'quantity')::int <> 60 OR v_r->>'pv' <> 'PV-TESTE-TQ' THEN
    RAISE EXCEPTION 'T2 QR: %', v_r;
  END IF;
  v_r := public.talao_prestador_buscar(' 9901-t02 ');
  IF v_r->>'lotId' <> v_lb::text THEN RAISE EXCEPTION 'T2 digitado: %', v_r; END IF;
  BEGIN PERFORM public.talao_prestador_buscar('9901-T09'); RAISE EXCEPTION 'T2 achou talão inexistente';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN PERFORM public.talao_prestador_buscar('abc'); RAISE EXCEPTION 'T2 aceitou lixo';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  v_ok := v_ok || 'T2 ';

  -- T3 bloqueios: PV apagado e OP antiga
  v_r := public.talao_prestador_buscar('9902-T01');
  IF v_r->>'state' <> 'bloqueado' OR v_r->>'message' NOT LIKE '%PV-TESTE-TD%apagado%' THEN RAISE EXCEPTION 'T3 PV apagado: %', v_r; END IF;
  v_r := public.talao_prestador_buscar('9903-T01');
  IF v_r->>'state' <> 'bloqueado' OR v_r->>'message' NOT LIKE '%anterior%' THEN RAISE EXCEPTION 'T3 OP antiga: %', v_r; END IF;
  BEGIN
    PERFORM public.enviar_taloes_prestador(v_c, ARRAY[v_la, v_lc], NULL, NULL, NULL, NULL);
    RAISE EXCEPTION 'T3 enviou talão de PV apagado';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  v_ok := v_ok || 'T3 ';

  -- T4 sugestão: R$ 1,20 do setor, volta em 4 dias úteis
  v_s := public.talao_prestador_sugestao(v_c, ARRAY[v_la, v_lb]);
  IF (v_s->>'unitPrice')::numeric <> 1.20 OR v_s->>'source' <> 'setor' OR (v_s->>'leadDays')::int <> 4
     OR (v_s->>'dueBackOn')::date <> public.add_business_days(CURRENT_DATE, 4) OR NOT (v_s->>'canEditPrice')::boolean THEN
    RAISE EXCEPTION 'T4 sugestão: %', v_s;
  END IF;
  v_s := public.talao_prestador_sugestao(v_c2, ARRAY[v_la]);
  IF v_s->>'unitPrice' IS NOT NULL THEN RAISE EXCEPTION 'T4 sem tarifa sugeriu preço: %', v_s; END IF;
  v_ok := v_ok || 'T4 ';

  -- T5 usuário sem gestão: não muda o R$/par e não envia sem tarifa
  IF v_plain IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_plain, 'role', 'authenticated')::text, true);
    BEGIN
      PERFORM public.enviar_taloes_prestador(v_c, ARRAY[v_la], 2.00, NULL, NULL, NULL);
      RAISE EXCEPTION 'T5 operador mudou o preço';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
      PERFORM public.enviar_taloes_prestador(v_c2, ARRAY[v_la], NULL, NULL, NULL, NULL);
      RAISE EXCEPTION 'T5 enviou sem tarifa';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    v_ok := v_ok || 'T5 ';
  ELSE
    v_ok := v_ok || 'T5(sem operador) ';
  END IF;

  -- T6 envio de 2 talões (60 + 60) → OS oficial + OS de talões, mesmo número
  v_r := public.enviar_taloes_prestador(v_c, ARRAY[v_la, v_lb, v_la], NULL, NULL, 'teste', v_req);
  v_so := (v_r->>'service_order_id')::uuid; v_tos := (v_r->>'os_id')::uuid;
  IF (v_r->>'taloes')::int <> 2 OR (v_r->>'pares')::int <> 120 OR (v_r->>'unitPrice')::numeric <> 1.20
     OR (v_r->>'dueBackOn')::date <> public.add_business_days(CURRENT_DATE, 4) THEN
    RAISE EXCEPTION 'T6 retorno: %', v_r;
  END IF;
  PERFORM 1 FROM public.service_orders so
   WHERE so.id = v_so AND so.order_number = v_r->>'os' AND so.contractor_id = v_c AND so.quantity = 120
     AND so.unit_price = 1.20 AND so.total_value = 144 AND so.dispatch_tracked
     AND public.normalize_service_order_status(so.status) = 'Em Andamento'
     AND so.quoted_deadline = public.add_business_days(CURRENT_DATE, 4) AND so.sale_order_id = v_pv;
  IF NOT FOUND THEN RAISE EXCEPTION 'T6 OS oficial: %', (SELECT row_to_json(so) FROM public.service_orders so WHERE so.id = v_so); END IF;
  SELECT count(*) INTO v_n FROM public.service_order_items WHERE service_order_id = v_so AND line_status = 'Pendente' AND quantity = 60;
  IF v_n <> 2 THEN RAISE EXCEPTION 'T6 linhas %', v_n; END IF;
  SELECT sum(qty_dispatched) INTO v_n FROM public.service_order_dispatches WHERE service_order_id = v_so;
  IF v_n <> 120 THEN RAISE EXCEPTION 'T6 despachos %', v_n; END IF;
  PERFORM 1 FROM public.atelier_talao_os WHERE id = v_tos AND service_order_id = v_so AND os_number = v_r->>'os'
     AND status = 'enviada' AND unit_price = 1.20;
  IF NOT FOUND THEN RAISE EXCEPTION 'T6 OS de talões'; END IF;
  IF public.talao_prestador_buscar('9901-T01')->>'state' <> 'na_rua' THEN RAISE EXCEPTION 'T6 talão não ficou na rua'; END IF;
  SELECT e INTO v_e FROM jsonb_array_elements(public.list_os_board()->'os') e WHERE e->>'id' = v_so::text;
  IF v_e IS NULL OR v_e->>'stage' <> 'na_rua' OR (v_e->>'street')::int <> 120 THEN RAISE EXCEPTION 'T6 quadro: %', v_e; END IF;
  v_r := public.talao_prestador_painel();
  SELECT e INTO v_e FROM jsonb_array_elements(v_r) e WHERE e->>'id' = v_tos::text;
  IF v_e IS NULL OR jsonb_array_length(v_e->'taloes') <> 2 OR (v_e->>'unitPrice')::numeric <> 1.20
     OR (v_e->'taloes'->0->>'pending')::int <> 60 OR (v_e->>'legacy')::boolean THEN
    RAISE EXCEPTION 'T14 painel: %', v_e;
  END IF;
  v_ok := v_ok || 'T14 ';
  v_r := public.enviar_taloes_prestador(v_c, ARRAY[v_la, v_lb], NULL, NULL, 'teste', v_req);
  IF NOT COALESCE((v_r->>'replay')::boolean, false) OR (v_r->>'os_id')::uuid <> v_tos THEN RAISE EXCEPTION 'T6 replay: %', v_r; END IF;
  v_ok := v_ok || 'T6 ';

  -- T7 o mesmo talão não vai duas vezes; T8 "voltou" simples recusado
  BEGIN
    PERFORM public.enviar_taloes_prestador(v_c, ARRAY[v_la], NULL, NULL, NULL, NULL);
    RAISE EXCEPTION 'T7 talão foi duas vezes';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  v_ok := v_ok || 'T7 ';
  BEGIN
    PERFORM public.receber_talao_os(v_la, NULL);
    RAISE EXCEPTION 'T8 voltou simples num talão do QR';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  v_ok := v_ok || 'T8 ';

  -- T9 conferência do talão A: soma errada, defeito sem motivo, depois 58 bons + 2 defeito
  BEGIN PERFORM public.conferir_talao_prestador(v_la, 50, 0, 0, NULL, NULL, NULL); RAISE EXCEPTION 'T9 aceitou soma errada';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM public.conferir_talao_prestador(v_la, 58, 2, 0, '  ', NULL, NULL); RAISE EXCEPTION 'T9 defeito sem motivo';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  v_r := public.conferir_talao_prestador(v_la, 58, 2, 0, 'costura torta', 'https://exemplo/foto.jpg', gen_random_uuid());
  IF (v_r->>'pendingTalao')::int <> 2 OR (v_r->>'amount')::numeric <> 69.60 OR (v_r->>'faltaTaloes')::int <> 2 THEN
    RAISE EXCEPTION 'T9 retorno: %', v_r;
  END IF;
  SELECT amount INTO v_x FROM public.accounts_payable
   WHERE reference_type = 'service_order_return' AND reference_id = (v_r->>'return_id')::uuid AND status = 'pending';
  IF v_x IS DISTINCT FROM 69.60 THEN RAISE EXCEPTION 'T9 conta a pagar %', v_x; END IF;
  SELECT sum(qty_dispatched) INTO v_n FROM public.service_order_dispatches WHERE service_order_id = v_so;
  IF v_n <> 122 THEN RAISE EXCEPTION 'T9 retrabalho não voltou ao prestador: % despachados', v_n; END IF;
  v_e := public.talao_prestador_buscar('9901-T01');
  IF v_e->>'state' <> 'na_rua' OR (v_e->>'pending')::int <> 2 OR (v_e->>'rework')::int <> 2 THEN RAISE EXCEPTION 'T9 cartão: %', v_e; END IF;
  PERFORM 1 FROM public.service_order_returns WHERE id = (v_r->>'return_id')::uuid AND signed_photo_url = 'https://exemplo/foto.jpg'
     AND defect_notes LIKE 'Talão 9901-T01%costura torta%';
  IF NOT FOUND THEN RAISE EXCEPTION 'T9 foto/motivo no retorno'; END IF;
  v_ok := v_ok || 'T9 ';

  -- T10 retrabalho volta bom → talão A fecha, linha concluída
  v_r := public.conferir_talao_prestador(v_la, 2, 0, 0, NULL, NULL, NULL);
  IF (v_r->>'pendingTalao')::int <> 0 OR (v_r->>'faltaTaloes')::int <> 1 THEN RAISE EXCEPTION 'T10 retorno: %', v_r; END IF;
  PERFORM 1 FROM public.atelier_talao_os_items WHERE order_lot_id = v_la AND status = 'retornado';
  IF NOT FOUND THEN RAISE EXCEPTION 'T10 talão não fechou'; END IF;
  PERFORM 1 FROM public.service_order_items WHERE service_order_id = v_so AND source_item_key = 'talao:' || v_la AND line_status = 'Concluído';
  IF NOT FOUND THEN RAISE EXCEPTION 'T10 linha não concluiu'; END IF;
  IF public.talao_prestador_buscar('9901-T01')->>'state' <> 'retornado' THEN RAISE EXCEPTION 'T10 cartão não ficou retornado'; END IF;
  v_ok := v_ok || 'T10 ';

  -- T11 talão B: 59 bons + 1 perda → OS concluída, entra no fechamento (119 bons, 1 perda)
  v_r := public.conferir_talao_prestador(v_lb, 59, 0, 1, NULL, NULL, NULL);
  IF (v_r->>'faltaTaloes')::int <> 0 THEN RAISE EXCEPTION 'T11 retorno: %', v_r; END IF;
  PERFORM 1 FROM public.atelier_talao_os WHERE id = v_tos AND status = 'retornada';
  IF NOT FOUND THEN RAISE EXCEPTION 'T11 OS de talões não fechou'; END IF;
  PERFORM 1 FROM public.service_orders WHERE id = v_so AND public.normalize_service_order_status(status) = 'Concluído';
  IF NOT FOUND THEN RAISE EXCEPTION 'T11 OS oficial não concluiu: %', (SELECT status FROM public.service_orders WHERE id = v_so); END IF;
  SELECT COALESCE(sum(k.quantity) FILTER (WHERE k.line_kind = 'servico'), 0) INTO v_n
    FROM public.contractor_settlement_candidates(v_c, CURRENT_DATE - 7, CURRENT_DATE + 7) k;
  IF v_n <> 119 THEN RAISE EXCEPTION 'T11 fechamento bons %', v_n; END IF;
  SELECT COALESCE(sum(k.quantity) FILTER (WHERE k.line_kind = 'perda'), 0) INTO v_n
    FROM public.contractor_settlement_candidates(v_c, CURRENT_DATE - 7, CURRENT_DATE + 7) k;
  IF v_n <> 1 THEN RAISE EXCEPTION 'T11 fechamento perda %', v_n; END IF;
  v_ok := v_ok || 'T11 ';

  -- T12 operador confere sem ver valor
  v_r := public.enviar_taloes_prestador(v_c, ARRAY[v_le], NULL, NULL, NULL, NULL);
  IF v_plain IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_plain, 'role', 'authenticated')::text, true);
    v_e := public.talao_prestador_buscar('9904-T01');
    IF v_e->'os'->>'unitPrice' IS NOT NULL THEN RAISE EXCEPTION 'T12 operador viu o preço: %', v_e; END IF;
    v_r := public.conferir_talao_prestador(v_le, 60, 0, 0, NULL, NULL, NULL);
    IF v_r->>'amount' IS NOT NULL THEN RAISE EXCEPTION 'T12 operador viu o valor: %', v_r; END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    v_ok := v_ok || 'T12 ';
  ELSE
    v_ok := v_ok || 'T12(sem operador) ';
  END IF;

  -- T13 OS antiga sem preço: conferência recusada, "voltou" simples segue
  v_r := public.enviar_os_taloes(v_c, ARRAY[v_lf], NULL, NULL, NULL);
  BEGIN
    PERFORM public.conferir_talao_prestador(v_lf, 60, 0, 0, NULL, NULL, NULL);
    RAISE EXCEPTION 'T13 conferiu OS antiga';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  IF NOT (public.talao_prestador_buscar('9905-T01')->'os'->>'legacy')::boolean THEN RAISE EXCEPTION 'T13 cartão sem legacy'; END IF;
  v_r := public.receber_talao_os(v_lf, NULL);
  IF (v_r->>'falta')::int <> 0 THEN RAISE EXCEPTION 'T13 voltou simples: %', v_r; END IF;
  v_ok := v_ok || 'T13 ';

  RAISE EXCEPTION 'RESULTADO_ROLLBACK: %', v_ok;
  EXCEPTION WHEN OTHERS THEN
    -- passe ou falhe: devolve a numeração das OS (o RAISE desfaz o resto)
    PERFORM setval('public.so_number_seq', v_seq, v_seq_called);
    RAISE;
  END;
END
$t$;
