-- DES-30 · Central em 1 RPC, crons de minuto saem cedo, lista do Ateliê só lê.
-- Não muda o que os jobs fazem nem dado nenhum. Testado em BEGIN…ROLLBACK.

-- ── 1. Crons de minuto: sair cedo quando não há trabalho ───────────────────
-- Antes: a cada minuto os dois gatilhos liam o vault e faziam um POST para a
-- Edge Function, que lia o segredo, chamava o claim (vazio) e gravava log.
-- Agora o gatilho só dispara quando o claim teria o que pegar. A condição é a
-- MESMA do claim (claim_sale_order_* não mudam).

-- 1a. Índice para o "evento anterior do mesmo PV" (NOT EXISTS do claim).
CREATE INDEX IF NOT EXISTS sale_order_command_outbox_aggregate_open_idx
  ON public.sale_order_command_outbox (aggregate_key, aggregate_version, created_at, id)
  WHERE status IN ('pending', 'failed', 'processing', 'dead_letter');

-- 1b. Há trabalho para a outbox? (mesmo predicado de claim_sale_order_outbox
-- com lease de 300 s, que é o que a Edge Function usa, mais a varredura de
-- holds standalone vencidos que a Edge Function faz em toda passada.)
CREATE OR REPLACE FUNCTION public.sale_order_outbox_has_work()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    EXISTS (
      -- lease vencido com tentativas esgotadas → o claim promove a dead_letter
      SELECT 1 FROM public.sale_order_command_outbox o
       WHERE o.status = 'processing'
         AND o.attempts >= 8
         AND o.locked_at < now() - interval '300 seconds'
    )
    OR EXISTS (
      SELECT 1
        FROM public.sale_order_command_outbox o
       WHERE o.available_at <= now()
         AND o.event_type NOT IN (
           'sale_order.material_plan_commit_failed',
           'sale_order.material_plan_compensation_required',
           'sale_order.purchase_attention_required'
         )
         AND (
           o.status IN ('pending', 'failed')
           OR (o.status = 'processing' AND o.locked_at < now() - interval '300 seconds')
         )
         AND o.attempts < 8
         AND NOT EXISTS (
           SELECT 1
             FROM public.sale_order_command_outbox earlier
            WHERE earlier.aggregate_key = o.aggregate_key
              AND earlier.event_type NOT IN (
                'sale_order.material_plan_commit_failed',
                'sale_order.material_plan_compensation_required',
                'sale_order.purchase_attention_required'
              )
              AND earlier.status IN ('pending', 'failed', 'processing', 'dead_letter')
              AND (earlier.aggregate_version, earlier.created_at, earlier.id)
                < (o.aggregate_version, o.created_at, o.id)
         )
    )
    OR EXISTS (
      SELECT 1
        FROM public.standalone_nfe_stock_holds h
        LEFT JOIN public.nfe_emitidas n ON n.id = h.nfe_id
       WHERE h.status = 'prepared'
         AND h.expires_at <= now()
         AND (h.nfe_id IS NULL OR n.status IN ('rejeitada', 'cancelada'))
    );
$function$;

REVOKE ALL ON FUNCTION public.sale_order_outbox_has_work() FROM PUBLIC, anon, authenticated;

-- 1c. Gatilho da outbox: sem trabalho, sai sem POST. A cada 5 min dispara
-- mesmo assim, para o registro de execução (sale_order_outbox_runs) seguir vivo.
CREATE OR REPLACE FUNCTION public.trigger_sale_order_outbox_cron()
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'vault', 'net'
AS $function$
DECLARE
  v_secret text;
  v_request_id bigint;
  v_project_url text;
BEGIN
  -- DES-30: fila vazia sai cedo (antes do vault e do POST).
  IF extract(minute FROM now())::int % 5 <> 0
     AND NOT public.sale_order_outbox_has_work() THEN
    RETURN NULL;
  END IF;

  SELECT max(decrypted_secret) FILTER (WHERE name = 'nfe_sync_cron_secret'),
         max(decrypted_secret) FILTER (WHERE name = 'project_url')
    INTO v_secret, v_project_url
    FROM vault.decrypted_secrets
   WHERE name IN ('nfe_sync_cron_secret', 'project_url');
  IF v_secret IS NULL THEN
    RAISE EXCEPTION 'nfe_sync_cron_secret não encontrado no vault';
  END IF;
  IF v_project_url IS NULL THEN
    RAISE EXCEPTION 'project_url não encontrado no vault';
  END IF;
  v_project_url := regexp_replace(btrim(v_project_url), '/+$', '');
  IF v_project_url !~ '^https://[a-z0-9-]+[.]supabase[.]co$' THEN
    RAISE EXCEPTION 'project_url inválido para o ambiente atual';
  END IF;
  SELECT net.http_post(
    url := v_project_url || '/functions/v1/process-sale-order-outbox',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Cron-Secret', v_secret
    ),
    body := '{"limit":20}'::jsonb,
    timeout_milliseconds := 55000
  ) INTO v_request_id;
  RETURN v_request_id;
END;
$function$;

-- 1d. Gatilho da materialização: sem job para pegar, sai sem POST. A Edge
-- Function só faz claim; com fila vazia ela não fazia nada.
CREATE OR REPLACE FUNCTION public.trigger_sale_order_materialization_worker()
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'vault', 'net'
AS $function$
DECLARE
  v_secret text;
  v_request_id bigint;
  v_project_url text;
BEGIN
  -- DES-30: mesmo universo do claim (pending/failed/processing) e da
  -- limpeza de PV preso em 'processing' com job em dead_letter.
  IF NOT EXISTS (
       SELECT 1 FROM public.sale_order_materialization_jobs j
        WHERE j.status IN ('pending', 'failed', 'processing')
     )
     AND NOT EXISTS (
       SELECT 1
         FROM public.sale_order_materialization_jobs j
         JOIN public.sale_orders so ON so.command_job_id = j.id
        WHERE j.status = 'dead_letter'
          AND so.command_phase = 'processing'
     ) THEN
    RETURN NULL;
  END IF;

  SELECT max(decrypted_secret) FILTER (WHERE name = 'nfe_sync_cron_secret'),
         max(decrypted_secret) FILTER (WHERE name = 'project_url')
    INTO v_secret, v_project_url
    FROM vault.decrypted_secrets
   WHERE name IN ('nfe_sync_cron_secret', 'project_url');
  IF v_secret IS NULL OR v_project_url IS NULL THEN
    RETURN NULL;
  END IF;
  v_project_url := regexp_replace(btrim(v_project_url), '/+$', '');
  IF v_project_url !~ '^https://[a-z0-9-]+[.]supabase[.]co$' THEN
    RETURN NULL;
  END IF;
  SELECT net.http_post(
    url := v_project_url || '/functions/v1/process-sale-order-materialization',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Cron-Secret', v_secret
    ),
    body := '{"limit":1}'::jsonb,
    timeout_milliseconds := 120000
  ) INTO v_request_id;
  RETURN v_request_id;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'trigger_sale_order_materialization_worker: %', SQLERRM;
  RETURN NULL;
END;
$function$;

-- ── 2. Central: fila + adiantamento + status do PV + etapas + gate em 1 RPC ─
-- SECURITY INVOKER: as mesmas políticas de RLS das consultas que substitui.
CREATE OR REPLACE FUNCTION public.get_production_board()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $function$
  WITH q AS MATERIALIZED (
    SELECT v.order_id, v.sale_order_id, v.queue_position, to_jsonb(v) AS j
      FROM public.v_production_queue_detail v
  )
  SELECT jsonb_build_object(
    'generated_at', now(),
    'queue', COALESCE((SELECT jsonb_agg(q.j ORDER BY q.queue_position) FROM q), '[]'::jsonb),
    'orders', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', o.id,
               'is_ahead_of_schedule', o.is_ahead_of_schedule,
               'sale_order_item_id', o.sale_order_item_id,
               'material_ready_date', o.material_ready_date,
               'material_gate_reason', o.material_gate_reason))
        FROM public.orders o
       WHERE o.id IN (SELECT q.order_id FROM q)
    ), '[]'::jsonb),
    'sale_orders', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', so.id, 'status', so.status, 'deleted_at', so.deleted_at))
        FROM public.sale_orders so
       WHERE so.id IN (SELECT q.sale_order_id FROM q)
    ), '[]'::jsonb),
    'stages', COALESCE((
      SELECT jsonb_agg(to_jsonb(s) ORDER BY s.order_id, s.stage_order)
        FROM (
          SELECT st.id, st.order_id, st.stage_name, st.stage_order, st.status,
                 st.started_at, st.completed_at, st.completed_by,
                 st.quantity_processed, st.quantity_total, st.observations,
                 st.defects, st.created_at, st.updated_at,
                 st.standard_time_minutes, st.cost_per_hour,
                 st.actual_time_minutes, st.cost_per_pair
            FROM public.order_stages st
           WHERE st.order_id IN (SELECT q.order_id FROM q)
        ) s
    ), '[]'::jsonb)
  );
$function$;

REVOKE ALL ON FUNCTION public.get_production_board() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_production_board() TO authenticated;

-- ── 3. Ateliê: a lista não grava mais a cada leitura ──────────────────────
-- Antes: para cada lote cortado, atelier_refresh_lot_kit_gate (FOR UPDATE +
-- UPDATE atelier_lots) a cada abertura da tela. Toda ação do Ateliê (corte,
-- liberação, divisão, envio) já recalcula e grava o gate antes de decidir;
-- a lista só precisa MOSTRAR o gate atual, calculado na hora.
CREATE OR REPLACE FUNCTION public.atelier_lot_kit_gate_calc(p_lot_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  -- Mesma regra de atelier_refresh_lot_kit_gate, sem gravar.
  SELECT CASE
           WHEN count(*) = 0 THEN 'ready_to_send'
           WHEN bool_or(r.available < r.required - 1e-9) THEN 'awaiting_components'
           ELSE 'ready_to_send'
         END
    FROM public.atelier_lot_release_lines(p_lot_id) r;
$function$;

REVOKE ALL ON FUNCTION public.atelier_lot_kit_gate_calc(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.list_atelier_lots_with_gate_refresh()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  -- DES-30: só leitura. Lote cortado sai com o gate calculado agora.
  SELECT COALESCE(
           jsonb_agg(
             CASE WHEN t.e ->> 'status' = 'cut'
                  THEN jsonb_set(t.e, '{kit_gate}',
                         COALESCE(to_jsonb(public.atelier_lot_kit_gate_calc((t.e ->> 'id')::uuid)), 'null'::jsonb))
                  ELSE t.e
             END
             ORDER BY t.o),
           '[]'::jsonb)
    FROM jsonb_array_elements(public.list_atelier_lots()) WITH ORDINALITY AS t(e, o);
$function$;

NOTIFY pgrst, 'reload schema';
