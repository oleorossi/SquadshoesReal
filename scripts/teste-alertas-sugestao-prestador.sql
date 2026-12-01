-- E6 · teste leve em rollback (rodar junto com a migration 20270101073500 dentro de BEGIN … ROLLBACK).
-- Não grava OS, retorno nem movimento: só lê e, no fim, gera um snapshot do A fazer que o ROLLBACK desfaz.
CREATE TEMP TABLE _e6(k text, v jsonb) ON COMMIT DROP;
DO $$
DECLARE a uuid; p uuid; lots uuid[]; b jsonb; snap_before int; n int; r jsonb;
BEGIN
  SELECT user_id INTO a FROM user_roles WHERE role = 'admin' LIMIT 1;
  SELECT ur.user_id INTO p FROM user_roles ur WHERE role = 'producao'
     AND NOT EXISTS (SELECT 1 FROM user_roles x WHERE x.user_id = ur.user_id AND x.role IN ('admin', 'gerente')) LIMIT 1;
  SELECT array_agg(id) INTO lots FROM (
    SELECT l.id FROM order_lots l JOIN orders o ON o.id = l.order_id
     ORDER BY l.created_at DESC LIMIT 4) s;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  INSERT INTO _e6 SELECT 'S1 sugestao admin', prestador_sugestao(lots);
  INSERT INTO _e6 SELECT 'S2 desempenho admin', prestador_desempenho(90);
  b := list_os_board();
  INSERT INTO _e6 SELECT 'S3 quadro atrasado/vence',
    jsonb_build_object('atrasado', (SELECT count(*) FROM jsonb_array_elements(b->'os') e WHERE e->>'deadlineState' = 'atrasado' AND NOT (e->>'internal')::boolean),
                       'vence', (SELECT count(*) FROM jsonb_array_elements(b->'os') e WHERE e->>'deadlineState' = 'vence' AND NOT (e->>'internal')::boolean));
  INSERT INTO _e6 SELECT 'S4 a fazer prestador', COALESCE(jsonb_agg(to_jsonb(x)), '[]') FROM private.a_fazer_prestador_rows() x;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  r := prestador_desempenho(90);
  INSERT INTO _e6 SELECT 'S5 producao sem R$',
    jsonb_build_object('canSeeMoney', r->'canSeeMoney',
                       'algum_preco', (SELECT count(*) FROM jsonb_array_elements(r->'items') e WHERE e->>'avgPrice' IS NOT NULL));
  r := prestador_sugestao(lots);
  INSERT INTO _e6 SELECT 'S6 producao sugestao sem R$', jsonb_build_object('tem_preco', r::text ~ 'price|Price');

  PERFORM set_config('request.jwt.claims', '{}', true);
  BEGIN
    PERFORM prestador_sugestao(lots);
    INSERT INTO _e6 VALUES ('S7 anonimo', '"PASSOU (ruim)"');
  EXCEPTION WHEN OTHERS THEN INSERT INTO _e6 VALUES ('S7 anonimo', to_jsonb('negado: ' || SQLERRM));
  END;

  SELECT count(*) INTO snap_before FROM a_fazer_items i WHERE i.snapshot_id = (SELECT id FROM a_fazer_snapshots ORDER BY generated_at DESC LIMIT 1);
  n := refresh_a_fazer_snapshot();
  INSERT INTO _e6 SELECT 'S8 snapshot', jsonb_build_object('antes', snap_before, 'novo', n,
     'prestador', (SELECT count(*) FROM a_fazer_items i WHERE i.snapshot_id = (SELECT id FROM a_fazer_snapshots ORDER BY generated_at DESC LIMIT 1) AND i.categoria = 'Prestadores'));
  INSERT INTO _e6 SELECT 'S9 grants', jsonb_build_object(
    'anon_sugestao', has_function_privilege('anon', 'public.prestador_sugestao(uuid[])', 'execute'),
    'anon_desempenho', has_function_privilege('anon', 'public.prestador_desempenho(int)', 'execute'),
    'auth_metricas', has_function_privilege('authenticated', 'private.prestador_metricas(int)', 'execute'),
    'auth_rows', has_function_privilege('authenticated', 'private.a_fazer_prestador_rows()', 'execute'));
END $$;
SELECT k, left(v::text, 3000) AS v FROM _e6 ORDER BY k;
