-- =============================================================================
-- E6 · Alertas e sugestão de prestador (plano DES-45, mockup 05)
--
-- 1. private.prestador_metricas(dias)  desempenho por prestador numa janela
--    (padrão 90 dias): pares na rua, capacidade/dia (cadastro do Ateliê),
--    pontualidade (OS que voltaram inteiras no prazo × atrasadas, mais as que
--    estão atrasadas agora), % de defeito e perda dos retornos, prazo médio
--    (1º envio → último retorno) e R$/par médio dos bons.
-- 2. private.prestador_ranking(fichas, pares)  nota 0–100 de costura, com o
--    porquê em palavras: pontualidade 45 %, defeito 30 %, fila 25 %
--    (dias de fila = (na rua + pares novos) ÷ capacidade/dia). Sem histórico
--    ou sem capacidade a parte vale 70/60 (neutro) e aparece o aviso.
-- 3. public.prestador_sugestao(talões)  ranking para o Enviar (E4). Só sugere:
--    quem escolhe o prestador continua sendo a pessoa. R$ só para a gestão.
-- 4. public.prestador_desempenho(dias)  tabela do mockup 05 no Quadro (E3).
-- 5. A fazer: OS de prestador atrasada (Urgente, com a melhor alternativa
--    para redistribuir), vence hoje/amanhã (Hoje) e material do kit (E5) há
--    mais de 30 dias com o prestador (Atenção). Entra no snapshot da manhã;
--    se esta parte falhar, o A fazer continua saindo sem ela (WARNING).
--
-- Nada é gravado fora do snapshot do A fazer. Mesmo recorte do Quadro:
-- OS ativa, não arquivada, PV fechado ou apagado fica de fora. Produção
-- interna não gera alerta. Remessa fiscal 150/180 dias fica para a E7.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS private;

-- ---------------------------------------------------------------------------
-- 1. Métricas por prestador
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.prestador_metricas(p_days int DEFAULT 90)
RETURNS TABLE (
  contractor_id uuid,
  contractor_name text,
  service_type text,
  costura boolean,
  street_pairs int,
  open_os int,
  capacity_day numeric,
  on_time int,
  late int,
  overdue_open int,
  punctuality_pct numeric,
  returned_pairs int,
  defect_pairs int,
  loss_pairs int,
  defect_pct numeric,
  avg_turnaround_days numeric,
  avg_price numeric,
  last_return_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO public
AS $$
  WITH params AS (
    SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS today,
           now() - make_interval(days => GREATEST(7, LEAST(COALESCE(p_days, 90), 365))) AS since
  ),
  c AS (
    SELECT ct.id, COALESCE(NULLIF(btrim(ct.trade_name), ''), NULLIF(btrim(ct.name), ''), 'Prestador') AS name,
           ct.service_type,
           (COALESCE(ct.service_type, '') ~* '(pesponto|costura)'
            OR EXISTS (SELECT 1 FROM public.contractor_service_rates r
                        WHERE r.contractor_id = ct.id AND r.sector IN ('costura', 'costura_cabedal'))
            OR EXISTS (SELECT 1 FROM public.atelier_contractor_sectors s
                        WHERE s.contractor_id = ct.id AND s.active AND s.sector IN ('costura', 'costura_cabedal'))) AS costura
      FROM public.contractors ct
     WHERE ct.active AND COALESCE(ct.payment_days, 0) < 999
  ),
  os AS (
    SELECT so.id, so.contractor_id, so.unit_price,
           public.normalize_service_order_status(so.status) AS st,
           COALESCE(so.quoted_deadline,
                    (SELECT min(p.return_on) FROM public.atelier_job_parts p WHERE p.service_order_id = so.id)) AS deadline,
           COALESCE(b.qty_sent, 0)::int AS sent,
           COALESCE(b.qty_in_field, 0)::int AS street,
           b.last_return_at,
           (SELECT min(d.dispatched_at) FROM public.service_order_dispatches d WHERE d.service_order_id = so.id) AS first_dispatch,
           (so.archived_at IS NULL AND (pv.id IS NULL OR (pv.deleted_at IS NULL AND btrim(COALESCE(pv.status, '')) NOT IN
              ('Faturado', 'Expedido', 'Concluído', 'Finalizado s/ NF', 'Cancelado', 'Cancelada')))) AS on_board
      FROM public.service_orders so
      JOIN c ON c.id = so.contractor_id
      LEFT JOIN public.sale_orders pv ON pv.id = COALESCE(so.sale_order_id, so.source_sale_order_id)
      LEFT JOIN public.v_service_order_balance b ON b.service_order_id = so.id
     WHERE NOT COALESCE(so.internal_execution, false)
       AND public.normalize_service_order_status(so.status) <> 'Cancelado'
  ),
  os_m AS (
    SELECT o.contractor_id,
           COALESCE(sum(o.street) FILTER (WHERE o.st <> 'Concluído' AND o.on_board), 0)::int AS street_pairs,
           count(*) FILTER (WHERE o.st <> 'Concluído' AND o.on_board AND o.street > 0)::int AS open_os,
           count(*) FILTER (WHERE o.sent > 0 AND o.street = 0 AND o.deadline IS NOT NULL AND o.last_return_at >= p.since
                              AND (o.last_return_at AT TIME ZONE 'America/Sao_Paulo')::date <= o.deadline)::int AS on_time,
           count(*) FILTER (WHERE o.sent > 0 AND o.street = 0 AND o.deadline IS NOT NULL AND o.last_return_at >= p.since
                              AND (o.last_return_at AT TIME ZONE 'America/Sao_Paulo')::date > o.deadline)::int AS late,
           count(*) FILTER (WHERE o.st <> 'Concluído' AND o.on_board AND o.street > 0
                              AND o.deadline IS NOT NULL AND o.deadline < p.today)::int AS overdue_open,
           round(avg((o.last_return_at AT TIME ZONE 'America/Sao_Paulo')::date
                     - (o.first_dispatch AT TIME ZONE 'America/Sao_Paulo')::date)
                 FILTER (WHERE o.sent > 0 AND o.street = 0 AND o.first_dispatch IS NOT NULL
                           AND o.last_return_at >= p.since), 1) AS avg_turnaround_days
      FROM os o CROSS JOIN params p
     GROUP BY o.contractor_id
  ),
  ret AS (
    SELECT COALESCE(r.contractor_id, so.contractor_id) AS contractor_id,
           sum(public.service_order_return_physical_sign(r.adjustment_kind, r.reverses_return_id) * r.qty_good)::int AS good,
           sum(public.service_order_return_physical_sign(r.adjustment_kind, r.reverses_return_id) * r.qty_defect)::int AS defect,
           sum(public.service_order_return_physical_sign(r.adjustment_kind, r.reverses_return_id) * r.qty_loss)::int AS loss,
           sum(public.service_order_return_physical_sign(r.adjustment_kind, r.reverses_return_id) * r.qty_good * so.unit_price)
             FILTER (WHERE so.unit_price > 0) AS good_value,
           sum(public.service_order_return_physical_sign(r.adjustment_kind, r.reverses_return_id) * r.qty_good)
             FILTER (WHERE so.unit_price > 0) AS good_priced,
           max(r.returned_at) AS last_return_at
      FROM public.service_order_returns r
      JOIN public.service_orders so ON so.id = r.service_order_id
      CROSS JOIN params p
     WHERE COALESCE(r.returned_at, r.created_at) >= p.since
       AND NOT COALESCE(so.internal_execution, false)
     GROUP BY 1
  ),
  cap AS (
    SELECT s.contractor_id, max(s.capacity_pairs_per_day) AS capacity_day
      FROM public.atelier_contractor_sectors s
     WHERE s.active AND s.sector IN ('costura', 'costura_cabedal') AND s.capacity_pairs_per_day > 0
     GROUP BY 1
  )
  SELECT c.id, c.name, c.service_type, c.costura,
         COALESCE(m.street_pairs, 0), COALESCE(m.open_os, 0), cap.capacity_day,
         COALESCE(m.on_time, 0), COALESCE(m.late, 0), COALESCE(m.overdue_open, 0),
         CASE WHEN COALESCE(m.on_time, 0) + COALESCE(m.late, 0) + COALESCE(m.overdue_open, 0) > 0
              THEN round(100.0 * m.on_time / (m.on_time + m.late + m.overdue_open), 0) END,
         COALESCE(ret.good, 0) + COALESCE(ret.defect, 0) + COALESCE(ret.loss, 0),
         COALESCE(ret.defect, 0), COALESCE(ret.loss, 0),
         CASE WHEN COALESCE(ret.good, 0) + COALESCE(ret.defect, 0) + COALESCE(ret.loss, 0) > 0
              THEN round(100.0 * (COALESCE(ret.defect, 0) + COALESCE(ret.loss, 0))
                         / (COALESCE(ret.good, 0) + COALESCE(ret.defect, 0) + COALESCE(ret.loss, 0)), 1) END,
         m.avg_turnaround_days,
         CASE WHEN ret.good_priced > 0 THEN round(ret.good_value / ret.good_priced, 2) END,
         ret.last_return_at
    FROM c
    LEFT JOIN os_m m ON m.contractor_id = c.id
    LEFT JOIN ret ON ret.contractor_id = c.id
    LEFT JOIN cap ON cap.contractor_id = c.id;
$$;
REVOKE ALL ON FUNCTION private.prestador_metricas(int) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Ranking de costura (nota e porquê)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.prestador_ranking(p_sheets uuid[], p_pairs int)
RETURNS TABLE (
  contractor_id uuid,
  contractor_name text,
  score int,
  street_pairs int,
  capacity_day numeric,
  capacity_source text,
  queue_days numeric,
  on_time int,
  late int,
  overdue_open int,
  punctuality_pct numeric,
  returned_pairs int,
  defect_pct numeric,
  avg_turnaround_days numeric,
  has_rate boolean,
  reasons text[],
  warnings text[]
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO public
AS $$
  WITH m AS (SELECT * FROM private.prestador_metricas(90) x WHERE x.costura),
  shaped AS (
    SELECT m.*,
           mc.cap AS model_cap,
           COALESCE(mc.cap, m.capacity_day) AS cap,
           CASE WHEN mc.cap IS NOT NULL THEN 'modelo' WHEN m.capacity_day IS NOT NULL THEN 'setor' END AS cap_src,
           CASE WHEN COALESCE(mc.cap, m.capacity_day) > 0
                THEN ceil((m.street_pairs + GREATEST(COALESCE(p_pairs, 0), 0)) / COALESCE(mc.cap, m.capacity_day)) END AS q,
           (EXISTS (SELECT 1 FROM unnest(COALESCE(p_sheets, '{}'::uuid[])) sh
                     CROSS JOIN LATERAL public.atelier_suggested_pair_price(m.contractor_id, 'costura', sh, CURRENT_DATE) pp
                     WHERE pp.price > 0)
            OR COALESCE(public.get_contractor_rate(m.contractor_id, 'costura', CURRENT_DATE), 0) > 0) AS rate_ok
      FROM m
      LEFT JOIN LATERAL (
        SELECT min(cmc.capacity_pairs_per_day)::numeric AS cap
          FROM public.contractor_model_capacities cmc
         WHERE cmc.contractor_id = m.contractor_id
           AND cmc.technical_sheet_id = ANY(COALESCE(p_sheets, '{}'::uuid[]))
           AND cmc.sector IN ('costura', 'costura_cabedal')
           AND cmc.capacity_pairs_per_day > 0
      ) mc ON true
  ),
  scored AS (
    SELECT s.*,
           round(0.45 * COALESCE(s.punctuality_pct, 70)
               + 0.30 * CASE WHEN s.defect_pct IS NULL THEN 70 ELSE GREATEST(0, 100 - s.defect_pct * 10) END
               + 0.25 * CASE WHEN s.q IS NULL THEN 60 WHEN s.q <= 2 THEN 100 WHEN s.q <= 5 THEN 70
                             WHEN s.q <= 10 THEN 40 ELSE 10 END)::int AS sc
      FROM shaped s
  )
  SELECT s.contractor_id, s.contractor_name, s.sc, s.street_pairs, s.cap, s.cap_src, s.q,
         s.on_time, s.late, s.overdue_open, s.punctuality_pct, s.returned_pairs, s.defect_pct,
         s.avg_turnaround_days, s.rate_ok,
         array_remove(ARRAY[
           CASE WHEN s.punctuality_pct IS NOT NULL
                THEN s.punctuality_pct::int || '% no prazo (' || (s.on_time + s.late + s.overdue_open) || ' OS)' END,
           CASE WHEN s.defect_pct IS NOT NULL
                THEN regexp_replace(replace(trim(to_char(s.defect_pct, 'FM990.0')), '.', ','), ',0$', '')
                     || '% defeito/perda em ' || s.returned_pairs || ' pares' END,
           CASE WHEN s.q IS NOT NULL
                THEN 'fila de ' || s.q || CASE WHEN s.q = 1 THEN ' dia' ELSE ' dias' END
                     || ' (' || s.street_pairs || ' na rua, ' || trim(to_char(s.cap, 'FM999990')) || '/dia'
                     || CASE WHEN s.cap_src = 'modelo' THEN ' neste modelo' ELSE '' END || ')' END
         ], NULL),
         array_remove(ARRAY[
           CASE WHEN s.overdue_open > 0
                THEN s.overdue_open || CASE WHEN s.overdue_open = 1 THEN ' OS atrasada agora' ELSE ' OS atrasadas agora' END END,
           CASE WHEN s.punctuality_pct IS NULL AND s.defect_pct IS NULL THEN 'sem histórico em 90 dias' END,
           CASE WHEN s.cap IS NULL THEN 'sem capacidade cadastrada' END,
           CASE WHEN NOT s.rate_ok THEN 'sem tarifa de costura' END
         ], NULL)
    FROM scored s
   ORDER BY s.sc DESC, s.overdue_open, s.street_pairs, s.contractor_name;
$$;
REVOKE ALL ON FUNCTION private.prestador_ranking(uuid[], int) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Sugestão no Enviar (talões bipados)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prestador_sugestao(p_lot_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO public
AS $$
DECLARE
  v_sheets uuid[];
  v_pairs int;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Sem permissão' USING ERRCODE = '42501';
  END IF;
  SELECT array_agg(DISTINCT o.reference_id) FILTER (WHERE o.reference_id IS NOT NULL),
         COALESCE(sum(l.quantity), 0)::int
    INTO v_sheets, v_pairs
    FROM public.order_lots l JOIN public.orders o ON o.id = l.order_id
   WHERE l.id = ANY(COALESCE(p_lot_ids, '{}'::uuid[]));

  RETURN jsonb_build_object(
    'pares', v_pairs,
    'regra', 'Nota 0–100: pontualidade 45%, defeito/perda 30%, fila 25% (últimos 90 dias). Só sugere — a escolha é sua.',
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'contractorId', r.contractor_id,
               'name', r.contractor_name,
               'score', r.score,
               'rank', r.rn,
               'streetPairs', r.street_pairs,
               'capacityDay', r.capacity_day,
               'capacitySource', r.capacity_source,
               'queueDays', r.queue_days,
               'onTime', r.on_time,
               'late', r.late,
               'overdueOpen', r.overdue_open,
               'punctualityPct', r.punctuality_pct,
               'returnedPairs', r.returned_pairs,
               'defectPct', r.defect_pct,
               'avgTurnaroundDays', r.avg_turnaround_days,
               'hasRate', r.has_rate,
               'reasons', to_jsonb(r.reasons),
               'warnings', to_jsonb(r.warnings)
             ) ORDER BY r.rn)
        FROM (SELECT k.*, row_number() OVER () AS rn FROM private.prestador_ranking(v_sheets, v_pairs) k) r
    ), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.prestador_sugestao(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prestador_sugestao(uuid[]) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Desempenho (mockup 05) — R$/par só para a gestão
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prestador_desempenho(p_days int DEFAULT 90)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO public
AS $$
DECLARE
  v_money boolean;
  v_days int := GREATEST(7, LEAST(COALESCE(p_days, 90), 365));
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Sem permissão' USING ERRCODE = '42501';
  END IF;
  v_money := public.user_has_any_role(ARRAY['admin', 'gerente']);
  RETURN jsonb_build_object(
    'days', v_days,
    'canSeeMoney', v_money,
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'contractorId', m.contractor_id,
               'name', m.contractor_name,
               'serviceType', NULLIF(btrim(COALESCE(m.service_type, '')), ''),
               'costura', m.costura,
               'streetPairs', m.street_pairs,
               'openOs', m.open_os,
               'capacityDay', m.capacity_day,
               'onTime', m.on_time,
               'late', m.late,
               'overdueOpen', m.overdue_open,
               'punctualityPct', m.punctuality_pct,
               'returnedPairs', m.returned_pairs,
               'defectPct', m.defect_pct,
               'avgTurnaroundDays', m.avg_turnaround_days,
               'avgPrice', CASE WHEN v_money THEN m.avg_price END,
               'lastReturnAt', m.last_return_at
             ) ORDER BY (m.street_pairs > 0 OR m.returned_pairs > 0) DESC, m.street_pairs DESC, m.contractor_name)
        FROM private.prestador_metricas(v_days) m
    ), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.prestador_desempenho(int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prestador_desempenho(int) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Itens de prestador no A fazer
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.a_fazer_prestador_rows()
RETURNS TABLE (
  item_key text, prioridade text, categoria text, descricao text, ref_label text,
  link text, porque text, sort_w integer, payload jsonb
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO public, private
AS $$
  WITH params AS (SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS today),
  os AS (
    SELECT so.id, so.order_number, so.contractor_id,
           COALESCE(NULLIF(btrim(c.trade_name), ''), NULLIF(btrim(c.name), ''), 'prestador') AS cname,
           (so.canonical_strap_recipe_id IS NOT NULL OR so.artisanal_recipe_id IS NOT NULL
             OR EXISTS (SELECT 1 FROM public.v_strap_service_orders v WHERE v.id = so.id)) AS is_tira,
           COALESCE(so.quoted_deadline,
                    (SELECT min(p.return_on) FROM public.atelier_job_parts p WHERE p.service_order_id = so.id)) AS deadline,
           COALESCE(b.qty_in_field, 0)::int AS street,
           pv.order_number AS pv_number
      FROM public.service_orders so
      JOIN public.contractors c ON c.id = so.contractor_id
      LEFT JOIN public.sale_orders pv ON pv.id = COALESCE(so.sale_order_id, so.source_sale_order_id)
      LEFT JOIN public.v_service_order_balance b ON b.service_order_id = so.id
     WHERE public.normalize_service_order_status(so.status) NOT IN ('Concluído', 'Cancelado')
       AND so.archived_at IS NULL
       AND NOT COALESCE(so.internal_execution, false)
       AND (pv.id IS NULL OR (pv.deleted_at IS NULL AND btrim(COALESCE(pv.status, '')) NOT IN
             ('Faturado', 'Expedido', 'Concluído', 'Finalizado s/ NF', 'Cancelado', 'Cancelada')))
  ),
  late AS (
    SELECT o.*, p.today - o.deadline AS days_late, p.today
      FROM os o CROSS JOIN params p
     WHERE o.street > 0 AND o.deadline IS NOT NULL AND o.deadline <= p.today + 1
  ),
  alt AS (
    SELECT r.contractor_id, r.contractor_name, r.score, r.overdue_open
      FROM private.prestador_ranking(NULL, 0) r
     WHERE r.overdue_open = 0
  ),
  kit AS (
    SELECT k.contractor_id,
           COALESCE(NULLIF(btrim(c.trade_name), ''), NULLIF(btrim(c.name), ''), 'prestador') AS cname,
           max((now() AT TIME ZONE 'America/Sao_Paulo')::date - (k.desde AT TIME ZONE 'America/Sao_Paulo')::date) AS dias,
           count(*) AS n,
           string_agg(pr.name, ', ' ORDER BY pr.name) AS nomes
      FROM public.kit_prestador_linhas(NULL) k
      JOIN public.contractors c ON c.id = k.contractor_id
      JOIN public.products pr ON pr.id = k.product_id
     WHERE k.em_poder > 0 AND k.desde IS NOT NULL
       AND (now() AT TIME ZONE 'America/Sao_Paulo')::date - (k.desde AT TIME ZONE 'America/Sao_Paulo')::date > 30
     GROUP BY k.contractor_id, c.trade_name, c.name
  )
  SELECT
    CASE WHEN l.days_late > 0 THEN 'os-atrasada:' ELSE 'os-vence:' END || l.order_number,
    CASE WHEN l.days_late > 0 THEN 'Urgente' ELSE 'Hoje' END,
    'Prestadores',
    CASE
      WHEN l.days_late > 0 THEN
        'A ' || l.order_number || ' com ' || l.cname || ' atrasou ' || l.days_late
        || CASE WHEN l.days_late = 1 THEN ' dia' ELSE ' dias' END || ': '
        || l.street || CASE WHEN l.is_tira THEN ' m' ELSE ' pares' END || ' ainda na rua.'
      WHEN l.days_late = 0 THEN
        'A ' || l.order_number || ' com ' || l.cname || ' vence hoje: '
        || l.street || CASE WHEN l.is_tira THEN ' m' ELSE ' pares' END || ' na rua.'
      ELSE
        'A ' || l.order_number || ' com ' || l.cname || ' vence amanhã: '
        || l.street || CASE WHEN l.is_tira THEN ' m' ELSE ' pares' END || ' na rua.'
    END,
    l.order_number,
    '/terceirizados?tab=quadro',
    'Prazo ' || to_char(l.deadline, 'DD/MM') || COALESCE(' · ' || l.pv_number, '')
      || CASE
           WHEN l.days_late > 0 AND NOT l.is_tira AND a.contractor_name IS NOT NULL
             THEN ' · cobrar a volta ou redistribuir (melhor nota agora: ' || a.contractor_name || ', ' || a.score || ')'
           WHEN l.days_late > 0 THEN ' · cobrar a volta'
           ELSE ' · confirmar a volta com o prestador'
         END,
    CASE WHEN l.days_late > 0 THEN 15 ELSE 45 END,
    jsonb_build_object('service_order_id', l.id, 'contractor_id', l.contractor_id,
                       'days_late', l.days_late, 'street', l.street,
                       'alternative_contractor_id', CASE WHEN l.days_late > 0 AND NOT l.is_tira THEN a.contractor_id END)
  FROM late l
  LEFT JOIN LATERAL (
    SELECT x.contractor_id, x.contractor_name, x.score FROM alt x
     WHERE x.contractor_id <> l.contractor_id ORDER BY x.score DESC, x.contractor_name LIMIT 1
  ) a ON true

  UNION ALL

  SELECT
    'kit-antigo:' || k.contractor_id::text,
    'Atenção',
    'Prestadores',
    'Material do kit com ' || k.cname || ' há ' || k.dias || ' dias: ' || k.nomes || '.',
    k.cname,
    '/terceirizados?tab=bipar',
    'Mais de 30 dias com o prestador · revisar a sobra ou registrar a devolução (aba Material).',
    70,
    jsonb_build_object('contractor_id', k.contractor_id, 'dias', k.dias, 'materiais', k.n)
  FROM kit k;
$$;
REVOKE ALL ON FUNCTION private.a_fazer_prestador_rows() FROM PUBLIC, anon, authenticated;

-- O snapshot da manhã ganha os itens de prestador. Se essa parte falhar,
-- o A fazer sai igual a antes (só com os itens de sempre).
CREATE OR REPLACE FUNCTION public.refresh_a_fazer_snapshot()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public, private
AS $fn$
DECLARE
  v_id uuid;
  v_date date := ((now() AT TIME ZONE 'America/Sao_Paulo')::date);
  v_count integer;
  v_extra integer := 0;
BEGIN
  INSERT INTO public.a_fazer_snapshots (generated_for_date)
  VALUES (v_date)
  RETURNING id INTO v_id;

  INSERT INTO public.a_fazer_items (
    snapshot_id, item_key, prioridade, categoria, descricao, ref_label, link, porque, sort_w, payload
  )
  SELECT v_id, item_key, prioridade, categoria, descricao, ref_label, link, porque, sort_w, payload
  FROM private.build_a_fazer_item_rows();

  GET DIAGNOSTICS v_count = ROW_COUNT;

  BEGIN
    INSERT INTO public.a_fazer_items (
      snapshot_id, item_key, prioridade, categoria, descricao, ref_label, link, porque, sort_w, payload
    )
    SELECT v_id, r.item_key, r.prioridade, r.categoria, r.descricao, r.ref_label, r.link, r.porque, r.sort_w, r.payload
    FROM private.a_fazer_prestador_rows() r
    ON CONFLICT (snapshot_id, item_key) DO NOTHING;
    GET DIAGNOSTICS v_extra = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'A fazer: itens de prestador ficaram de fora (%)', SQLERRM;
    v_extra := 0;
  END;

  v_count := v_count + v_extra;
  UPDATE public.a_fazer_snapshots SET item_count = v_count WHERE id = v_id;

  DELETE FROM public.a_fazer_snapshots
  WHERE generated_at < now() - interval '14 days'
    AND id <> v_id;

  RETURN v_count;
END;
$fn$;

COMMENT ON FUNCTION public.prestador_sugestao(uuid[]) IS
  'E6 · Sugestão de prestador no envio pelo talão: nota 0–100 (pontualidade 45%, defeito 30%, fila 25%) com o porquê. Só sugere.';
COMMENT ON FUNCTION public.prestador_desempenho(int) IS
  'E6 · Desempenho por prestador (janela em dias): na rua, capacidade, pontualidade, defeito, prazo médio; R$/par só gestão.';
