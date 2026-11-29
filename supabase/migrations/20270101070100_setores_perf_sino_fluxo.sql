-- =============================================================================
-- Setores · desempenho + fluxo (DES-29, 29/11/2026)
--
-- Medido em produção (pg_stat_statements 15–29/11 + edge logs de sexta 27/11):
--   • O sino do topo dispara 11 requisições a cada carga/10 min, em 2 ondas.
--     Média na borda: 300–1000 ms cada; somam ~1,3 s de banco por ciclo.
--   • RLS com is_approved_user()/user_has_any_role() SEM (select …) roda a
--     função SECURITY DEFINER uma vez POR LINHA. Em orders (577 linhas) a
--     leitura completa cai de 22,8 ms → 0,4 ms só embrulhando em (select …).
--   • v_strap_purchase_order_notifications_operational ordena ~6 mil linhas
--     pra devolver 30: índice em created_at DESC derruba 29,8 → 1,5 ms.
--
-- Nada aqui altera dados. As políticas mantêm a MESMA regra (só muda a forma
-- de avaliação: uma vez por consulta em vez de uma vez por linha).
-- =============================================================================

-- ── 1. RLS: helpers avaliados uma vez por consulta ──────────────────────────
ALTER POLICY orders_select_approved ON public.orders
  USING ((SELECT public.is_approved_user()) AND deleted_at IS NULL);

ALTER POLICY approved_select_production_queue ON public.production_queue
  USING ((SELECT public.is_approved_user()));

ALTER POLICY approved_pin_production_queue ON public.production_queue
  USING ((SELECT public.is_approved_user()))
  WITH CHECK ((SELECT public.is_approved_user()));

ALTER POLICY approved_select_production_schedule ON public.production_schedule
  USING ((SELECT public.is_approved_user()));

ALTER POLICY approved_select_sector_settings ON public.sector_settings
  USING ((SELECT public.is_approved_user()));

ALTER POLICY approved_update_sector_settings ON public.sector_settings
  USING ((SELECT public.is_approved_user()))
  WITH CHECK ((SELECT public.is_approved_user()));

ALTER POLICY cabedal_prep_jobs_all ON public.cabedal_prep_jobs
  USING ((SELECT public.is_approved_user()))
  WITH CHECK ((SELECT public.is_approved_user()));

ALTER POLICY approved_select_production_pointings ON public.production_pointings
  USING ((SELECT public.is_approved_user()));

ALTER POLICY purchase_orders_select_approved ON public.purchase_orders
  USING ((SELECT public.is_approved_user()));

ALTER POLICY rls_purchase_orders_all ON public.purchase_orders
  USING ((SELECT public.user_has_any_role(ARRAY['admin'::text, 'gerente'::text])))
  WITH CHECK ((SELECT public.user_has_any_role(ARRAY['admin'::text, 'gerente'::text])));

ALTER POLICY employee_advances_rh_select ON public.employee_advances
  USING ((SELECT public.user_has_any_role(ARRAY['admin'::text, 'gerente'::text, 'rh'::text])));

ALTER POLICY "approved users crm_int" ON public.crm_interactions
  USING ((SELECT public.is_approved_user()))
  WITH CHECK ((SELECT public.is_approved_user()));

-- ── 2. Índice: últimas notificações de OC de tira ───────────────────────────
CREATE INDEX IF NOT EXISTS strap_operational_notifications_created_idx
  ON public.strap_operational_notifications (created_at DESC);

-- ── 3. Sino: uma ida ao servidor no lugar de 11 ─────────────────────────────
-- SECURITY INVOKER: cada bloco respeita a RLS de quem chama, exatamente como
-- as consultas avulsas faziam (quem não vê contas a pagar recebe lista vazia).
-- Mesmos filtros e limites de apiService.getDashboardNotifications +
-- useNotifications. "Hoje" no fuso da fábrica (antes era o dia UTC do browser).
CREATE OR REPLACE FUNCTION public.get_notification_bell_feed()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH d AS (
    SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS today
  )
  SELECT jsonb_build_object(
    'overduePayables', coalesce((
      SELECT jsonb_agg(x) FROM (
        SELECT ap.id, ap.amount, ap.amount_paid
          FROM accounts_payable ap, d
         WHERE ap.due_date < d.today AND NOT (ap.status = 'paid')
         LIMIT 20) x), '[]'::jsonb),
    'overdueReceivables', coalesce((
      SELECT jsonb_agg(x) FROM (
        SELECT ar.id, ar.amount, ar.amount_received
          FROM accounts_receivable ar, d
         WHERE ar.due_date < d.today
           AND NOT (ar.status = ANY (ARRAY['received', 'cancelled']))
         LIMIT 20) x), '[]'::jsonb),
    'pendingPOs', coalesce((
      SELECT jsonb_agg(x) FROM (
        SELECT po.id, po.auto_generated
          FROM purchase_orders po
         WHERE po.status = 'pending'
         LIMIT 50) x), '[]'::jsonb),
    'pendingAdvances', coalesce((
      SELECT jsonb_agg(x) FROM (
        SELECT ea.id, ea.amount
          FROM employee_advances ea
         WHERE ea.payroll_run_id IS NULL AND ea.status IN ('pending', 'paid')
         LIMIT 20) x), '[]'::jsonb),
    'staleOrders', coalesce((
      SELECT jsonb_agg(x) FROM (
        SELECT o.id, o.order_number
          FROM orders o
         WHERE o.status = 'Em Produção' AND o.created_at < now() - interval '15 days'
         LIMIT 50) x), '[]'::jsonb),
    'sectorNotifications', coalesce((
      SELECT jsonb_agg(to_jsonb(x)) FROM (
        SELECT n.*
          FROM notifications n
         WHERE n.read = false
         ORDER BY n.created_at DESC
         LIMIT 20) x), '[]'::jsonb),
    'bottlenecks', coalesce((
      SELECT jsonb_agg(x) FROM (
        SELECT b.sector, b.week_start, b.ops_count, b.total_pairs_planned, b.severity, b.utilization_pct
          FROM v_sector_bottlenecks b
         WHERE b.is_bottleneck = true
         ORDER BY b.week_start
         LIMIT 10) x), '[]'::jsonb),
    'crm', coalesce((
      SELECT jsonb_agg(x) FROM (
        SELECT ci.id, ci.subject, ci.scheduled_for, ci.interaction_type, ci.external_contact_name,
               CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object('razao_social', c.razao_social) END AS clients
          FROM crm_interactions ci
          LEFT JOIN clients c ON c.id = ci.client_id
         WHERE ci.completed_at IS NULL
           AND ci.scheduled_for IS NOT NULL
           AND ci.scheduled_for <= now() + interval '3 days'
         ORDER BY ci.scheduled_for
         LIMIT 30) x), '[]'::jsonb),
    'strapPurchase', coalesce((
      SELECT jsonb_agg(x) FROM (
        SELECT v.id, v.event_type, v.purchase_order_id, v.order_number, v.criticality, v.title, v.message, v.created_at
          FROM v_strap_purchase_order_notifications_operational v
         ORDER BY v.created_at DESC
         LIMIT 30) x), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.get_notification_bell_feed() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_notification_bell_feed() TO authenticated;

COMMENT ON FUNCTION public.get_notification_bell_feed() IS
  'Sino do topo: 11 consultas em 1 ida (SECURITY INVOKER, respeita RLS). DES-29.';

-- ── 4. Fluxo entre setores: OPs paradas + lead time ─────────────────────────
-- Somente leitura. Para as OPs pedidas devolve o último movimento REAL
-- (apontamento, início ou fim de etapa — não updated_at, que o motor mexe ao
-- ressincronizar) e desde quando a OP existe. Mais o lead time das OPs
-- finalizadas nos últimos 60 dias (criação → última etapa concluída).
CREATE OR REPLACE FUNCTION public.get_sector_flow_stats(p_order_ids uuid[])
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH ids AS (
    SELECT DISTINCT unnest(coalesce(p_order_ids, '{}'::uuid[])) AS order_id
  ),
  mv AS (
    SELECT i.order_id,
           o.created_at AS created_at,
           greatest(
             (SELECT max(pp.created_at) FROM production_pointings pp WHERE pp.order_id = i.order_id),
             (SELECT max(greatest(s.started_at, s.completed_at)) FROM order_stages s WHERE s.order_id = i.order_id)
           ) AS last_movement_at,
           (SELECT count(*) FROM production_pointings pp WHERE pp.order_id = i.order_id) AS pointings
      FROM ids i
      JOIN orders o ON o.id = i.order_id
  ),
  fin AS (
    SELECT o.id, o.created_at, max(s.completed_at) AS done_at
      FROM orders o
      JOIN order_stages s ON s.order_id = o.id
     WHERE o.status = 'Finalizado' AND o.deleted_at IS NULL
     GROUP BY o.id, o.created_at
    HAVING max(s.completed_at) > now() - interval '60 days'
  )
  SELECT jsonb_build_object(
    'generated_at', now(),
    'ops', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'order_id', mv.order_id,
        'created_at', mv.created_at,
        'last_movement_at', mv.last_movement_at,
        'pointings', mv.pointings)) FROM mv), '[]'::jsonb),
    'lead_time', (
      SELECT jsonb_build_object(
        'window_days', 60,
        'ops', count(*),
        'median_days', round((percentile_cont(0.5) WITHIN GROUP (
          ORDER BY extract(epoch FROM done_at - created_at) / 86400))::numeric, 1),
        'avg_days', round(avg(extract(epoch FROM done_at - created_at) / 86400)::numeric, 1))
      FROM fin)
  );
$$;

REVOKE ALL ON FUNCTION public.get_sector_flow_stats(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sector_flow_stats(uuid[]) TO authenticated;

COMMENT ON FUNCTION public.get_sector_flow_stats(uuid[]) IS
  'Gestão · Setores: último movimento real por OP + lead time 60 dias. Somente leitura. DES-29.';

NOTIFY pgrst, 'reload schema';
