-- E6 · cenário de alertas em rollback: muda só o PRAZO de OS reais (sem criar OS, sem consumir
-- numeração) e um movimento de kit fictício de 40 dias; tudo é desfeito pelo ROLLBACK.
CREATE TEMP TABLE _e6c(k text, v jsonb) ON COMMIT DROP;
DO $$
DECLARE t date := (now() AT TIME ZONE 'America/Sao_Paulo')::date; tos record; prod uuid; n int;
BEGIN
  BEGIN
    UPDATE service_orders SET quoted_deadline = t - 2 WHERE order_number = 'OS-00391';
    UPDATE service_orders SET quoted_deadline = t + 1 WHERE order_number = 'OS-00393';
    UPDATE service_orders SET quoted_deadline = t     WHERE order_number = 'OS-00392';
    INSERT INTO _e6c VALUES ('C0 prazos', '"ok"');
  EXCEPTION WHEN OTHERS THEN INSERT INTO _e6c VALUES ('C0 prazos', to_jsonb('trigger recusou: ' || SQLERRM));
  END;
  SELECT o.id, o.service_order_id, so.contractor_id, o.status INTO tos
    FROM atelier_talao_os o JOIN service_orders so ON so.id = o.service_order_id
   WHERE o.status IN ('enviada', 'parcial') LIMIT 1;
  SELECT id INTO prod FROM products ORDER BY created_at LIMIT 1;
  IF tos.id IS NOT NULL AND prod IS NOT NULL THEN
    INSERT INTO atelier_kit_movements (contractor_id, talao_os_id, service_order_id, product_id, kind, quantity, unit, created_at)
    VALUES (tos.contractor_id, tos.id, tos.service_order_id, prod, 'enviado', 1, 'un', now() - interval '40 days');
    INSERT INTO _e6c VALUES ('C1 kit fictício', '"inserido (rollback)"');
  ELSE
    INSERT INTO _e6c VALUES ('C1 kit fictício', to_jsonb('sem OS de talão aberta: ' || COALESCE(tos.status, 'nenhuma')));
  END IF;
  INSERT INTO _e6c SELECT 'C2 itens', COALESCE(jsonb_agg(jsonb_build_object('key', x.item_key, 'prio', x.prioridade, 'desc', x.descricao, 'porque', x.porque) ORDER BY x.sort_w, x.item_key), '[]')
    FROM private.a_fazer_prestador_rows() x;
  n := refresh_a_fazer_snapshot();
  INSERT INTO _e6c SELECT 'C3 snapshot', jsonb_build_object('total', n,
    'prestador', (SELECT count(*) FROM a_fazer_items i WHERE i.snapshot_id = (SELECT id FROM a_fazer_snapshots ORDER BY generated_at DESC LIMIT 1) AND i.categoria = 'Prestadores'));
  INSERT INTO _e6c SELECT 'C4 ranking (com atraso)', COALESCE(jsonb_agg(jsonb_build_object('n', r.contractor_name, 's', r.score, 'w', r.warnings, 'p', r.punctuality_pct)), '[]')
    FROM private.prestador_ranking(NULL, 0) r;
END $$;
SELECT k, left(v::text, 3000) AS v FROM _e6c ORDER BY k;
