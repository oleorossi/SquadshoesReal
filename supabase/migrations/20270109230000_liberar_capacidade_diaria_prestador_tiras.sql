-- 20270109230000_liberar_capacidade_diaria_prestador_tiras.sql
-- Marcador: liberar_capacidade_diaria_prestador_20270109230000
--
-- Dono: capacidade diaria de producao so vale para a fabrica
-- (executor_type = factory, Tira Overlock 5 mm). Tiras terceirizadas
-- (executor_type = contractor) nao exigem cadastro de capacidade diaria
-- nem sao suspensas por falta dela — a capacidade e problema do prestador.
--
-- Sem tabela nova. Sem UPDATE de dado vivo: demandas ja suspensas por
-- capacidade de prestador so voltam no proximo reprocessamento/replanejamento
-- depois que esta migration for aplicada pelo pipeline.
-- Esta migration NAO deve ser aplicada manualmente neste PR.

ALTER TABLE public.strap_production_batches
  ALTER COLUMN capacity_profile_id DROP NOT NULL,
  ALTER COLUMN capacity_m_per_open_day_snapshot DROP NOT NULL;

ALTER TABLE public.strap_production_batches
  DROP CONSTRAINT IF EXISTS strap_production_batches_capacity_ck;

ALTER TABLE public.strap_production_batches
  ADD CONSTRAINT strap_production_batches_capacity_ck CHECK (
    (
      executor_type = 'factory'
      AND capacity_profile_id IS NOT NULL
      AND capacity_m_per_open_day_snapshot IS NOT NULL
      AND capacity_m_per_open_day_snapshot > 0
    )
    OR (
      executor_type = 'contractor'
      AND (
        (
          capacity_profile_id IS NULL
          AND capacity_m_per_open_day_snapshot IS NULL
        )
        OR (
          capacity_m_per_open_day_snapshot IS NOT NULL
          AND capacity_m_per_open_day_snapshot > 0
        )
      )
    )
  );


CREATE OR REPLACE FUNCTION public.schedule_strap_batch_item(
  p_batch_item_id uuid,
  p_reason text,
  p_correlation_id uuid DEFAULT gen_random_uuid()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item public.strap_production_batch_items%ROWTYPE;
  v_batch public.strap_production_batches%ROWTYPE;
  v_capacity public.strap_executor_capacities%ROWTYPE;
  v_bucket public.strap_executor_daily_capacity_buckets%ROWTYPE;
  v_day date;
  v_remaining numeric;
  v_available numeric;
  v_alloc numeric;
  v_total numeric := 0;
  v_first date;
  v_contract_key text;
  v_executor_type text;
  v_before_allocations jsonb;
  v_after_allocations jsonb;
BEGIN
  IF auth.role()<>'service_role' AND session_user NOT IN ('postgres','supabase_admin')
     AND NOT public.has_artisanal_strap_capability('execute_strap_batch')
     AND NOT public.user_has_any_role(ARRAY['admin']) THEN
    RAISE EXCEPTION 'Permission denied';
  END IF;
  IF nullif(btrim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'Motivo do agendamento e obrigatorio'; END IF;
  SELECT b.executor_type,coalesce(b.contractor_id::text,'factory')
    INTO v_executor_type,v_contract_key
    FROM public.strap_production_batch_items i
    JOIN public.strap_production_batches b ON b.id=i.batch_id
   WHERE i.id=p_batch_item_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item de lote nao encontrado'; END IF;
  -- Ordem global de lock: executor -> item -> lote -> dia. O mesmo contrato e
  -- usado pela reconciliacao e pelas RPCs de configuracao.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    format('strap-schedule:%s:%s',v_executor_type,v_contract_key),0));
  SELECT * INTO v_item FROM public.strap_production_batch_items
   WHERE id = p_batch_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item de lote nao encontrado'; END IF;
  SELECT * INTO v_batch FROM public.strap_production_batches
   WHERE id = v_item.batch_id FOR UPDATE;

  IF v_item.started_at IS NOT NULL OR v_batch.started_at IS NOT NULL THEN
    RETURN jsonb_build_object('batch_item_id', v_item.id, 'immutable', true,
      'scheduled_m', v_item.scheduled_m, 'unscheduled_m', v_item.unscheduled_m);
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'allocation_id',a.id,'capacity_bucket_id',cb.id,'work_date',cb.work_date,
    'capacity_profile_id',cb.capacity_profile_id,
    'capacity_m_snapshot',cb.capacity_m_snapshot,'scheduled_m',a.scheduled_m,
    'allocation_status',a.status,'bucket_status',cb.status
  ) ORDER BY cb.work_date,a.id),'[]'::jsonb)
    INTO v_before_allocations
    FROM public.strap_executor_daily_capacity_allocations a
    JOIN public.strap_executor_daily_capacity_buckets cb ON cb.id=a.capacity_bucket_id
   WHERE a.batch_item_id=v_item.id AND a.status='active';

  -- Lotes ainda nao iniciados sempre adotam a versao de capacidade vigente
  -- para o seu prazo. Lotes iniciados retornam acima e preservam o snapshot
  -- historico. As RPCs de configuracao refazem, em conjunto, os buckets
  -- globais; esta defesa evita que um replanejamento manual reutilize um
  -- profile obsoleto.
  -- Prestador nao entra na grade diaria da fabrica: agenda a metragem inteira.
  IF v_batch.executor_type = 'contractor' THEN
    IF v_item.status IN ('in_progress', 'partial', 'completed') THEN
      RETURN jsonb_build_object('batch_item_id', v_item.id, 'immutable', true,
        'scheduled_m', v_item.scheduled_m, 'unscheduled_m', v_item.unscheduled_m);
    END IF;

    SELECT * INTO v_capacity FROM public.strap_executor_capacities c
     WHERE c.executor_type=v_batch.executor_type
       AND c.contractor_id IS NOT DISTINCT FROM v_batch.contractor_id
       AND c.status='active' AND c.valid_from<=greatest(v_batch.deadline,current_date)
       AND (c.valid_to IS NULL OR c.valid_to>=greatest(v_batch.deadline,current_date))
     ORDER BY c.version DESC LIMIT 1;
    IF FOUND AND (
      v_batch.capacity_profile_id IS DISTINCT FROM v_capacity.id
      OR v_batch.capacity_m_per_open_day_snapshot IS DISTINCT FROM v_capacity.capacity_m_per_open_day
    ) THEN
      UPDATE public.strap_production_batches
         SET capacity_profile_id=v_capacity.id,
             capacity_m_per_open_day_snapshot=v_capacity.capacity_m_per_open_day,
             updated_at=now()
       WHERE id=v_batch.id
       RETURNING * INTO v_batch;
    END IF;

    UPDATE public.strap_executor_daily_capacity_allocations
       SET status = 'superseded'
     WHERE batch_item_id = v_item.id AND status = 'active';

    UPDATE public.strap_production_batch_items
       SET scheduled_m = planned_finished_m,
           unscheduled_m = 0,
           status = CASE
             WHEN status IN ('in_progress', 'partial', 'completed') THEN status
             ELSE 'planned'
           END
     WHERE id = v_item.id
     RETURNING * INTO v_item;

    -- O prazo do lote e a semana fabril anterior (get_previous_strap_open_week).
    -- PV da semana corrente tem deadline no passado; current_date > deadline
    -- viola strap_production_batches_dates_ck e desfaz OS, lote e reservas.
    UPDATE public.strap_production_batches
       SET production_start_date = coalesce(production_start_date, least(current_date, deadline)),
           status = CASE
             WHEN status IN ('in_progress', 'partial', 'completed') THEN status
             ELSE 'planned'
           END,
           suspension_reason = CASE
             WHEN status IN ('in_progress', 'partial', 'completed') THEN suspension_reason
             ELSE NULL
           END,
           updated_at = now()
     WHERE id = v_batch.id
     RETURNING * INTO v_batch;

    INSERT INTO public.artisanal_strap_operational_audit_log(
      entity_type,entity_id,action,before_data,after_data,reason,correlation_id,actor_id)
    VALUES('strap_production_batch_item',v_item.id,'reconcile',
      jsonb_build_object('item',to_jsonb(v_item),'allocations',v_before_allocations),
      jsonb_build_object('scheduled_m',v_item.scheduled_m,'unscheduled_m',0,
        'capacity_profile_id',v_batch.capacity_profile_id,'contractor_capacity_optional',true),
      btrim(p_reason),p_correlation_id,auth.uid());

    RETURN jsonb_build_object('batch_item_id', v_item.id,
      'scheduled_m', v_item.scheduled_m, 'unscheduled_m', 0,
      'production_start_date', v_batch.production_start_date,'correlation_id',p_correlation_id);
  END IF;

  SELECT * INTO v_capacity FROM public.strap_executor_capacities c
   WHERE c.executor_type=v_batch.executor_type
     AND c.contractor_id IS NOT DISTINCT FROM v_batch.contractor_id
     AND c.status='active' AND c.valid_from<=greatest(v_batch.deadline,current_date)
     AND (c.valid_to IS NULL OR c.valid_to>=greatest(v_batch.deadline,current_date))
   ORDER BY c.version DESC LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Capacidade vigente do executor nao encontrada para o prazo do lote';
  END IF;
  IF v_batch.capacity_profile_id IS DISTINCT FROM v_capacity.id
     OR v_batch.capacity_m_per_open_day_snapshot IS DISTINCT FROM v_capacity.capacity_m_per_open_day THEN
    UPDATE public.strap_production_batches
       SET capacity_profile_id=v_capacity.id,
           capacity_m_per_open_day_snapshot=v_capacity.capacity_m_per_open_day,
           updated_at=now()
     WHERE id=v_batch.id
     RETURNING * INTO v_batch;
  END IF;

  UPDATE public.strap_executor_daily_capacity_allocations
     SET status = 'superseded'
   WHERE batch_item_id = v_item.id AND status = 'active';

  v_remaining := greatest(v_item.planned_finished_m - v_item.delivered_m, 0);
  v_day := v_batch.deadline;
  -- Comeca pela semana fabril imediatamente anterior e, quando necessario,
  -- estende para dias fabris anteriores sem jamais prometer data passada. O
  -- horizonte inferior operacional e hoje; o saldo que nao couber fica
  -- explicitamente nao programado.
  WHILE v_remaining > 0 AND v_day >= current_date LOOP
    IF public.is_strap_calendar_open(v_capacity.calendar_id, v_day) THEN
      PERFORM pg_advisory_xact_lock(hashtextextended(format(
        'strap-capacity:%s:%s:%s', v_batch.executor_type, v_contract_key, v_day), 0));

      SELECT * INTO v_bucket
        FROM public.strap_executor_daily_capacity_buckets b
       WHERE b.executor_type = v_batch.executor_type
         AND b.contractor_id IS NOT DISTINCT FROM v_batch.contractor_id
         AND b.work_date = v_day AND b.status = 'active'
       FOR UPDATE;
      IF NOT FOUND THEN
        INSERT INTO public.strap_executor_daily_capacity_buckets (
          executor_type, contractor_id, work_date, capacity_profile_id,
          capacity_m_snapshot, schedule_revision, status
        ) VALUES (
          v_batch.executor_type, v_batch.contractor_id, v_day, v_capacity.id,
          v_capacity.capacity_m_per_open_day, v_batch.schedule_revision, 'active'
        ) RETURNING * INTO v_bucket;
      END IF;

      SELECT greatest(0, v_bucket.capacity_m_snapshot - coalesce(sum(a.scheduled_m),0))
        INTO v_available
        FROM public.strap_executor_daily_capacity_allocations a
       WHERE a.capacity_bucket_id = v_bucket.id AND a.status = 'active';
      v_alloc := least(v_remaining, v_available);
      IF v_alloc > 0 THEN
        INSERT INTO public.strap_executor_daily_capacity_allocations (
          capacity_bucket_id, batch_item_id, scheduled_m, status
        ) VALUES (v_bucket.id, v_item.id, v_alloc, 'active');
        v_remaining := v_remaining - v_alloc;
        v_total := v_total + v_alloc;
        v_first := least(coalesce(v_first, v_day), v_day);
      END IF;
    END IF;
    v_day := v_day - 1;
  END LOOP;

  UPDATE public.strap_production_batch_items
     SET scheduled_m = v_total, unscheduled_m = v_remaining,
         status = CASE WHEN v_total > 0 THEN 'planned' ELSE 'suspended' END
   WHERE id = v_item.id;
  UPDATE public.strap_production_batches b SET
    production_start_date = x.first_day,
    status = CASE WHEN x.scheduled > 0 THEN 'planned' ELSE 'suspended' END,
    suspension_reason = CASE WHEN x.scheduled > 0 THEN NULL
      ELSE 'Sem capacidade disponivel entre hoje e o prazo da tira' END
  FROM (
    SELECT min(cb.work_date) AS first_day, coalesce(sum(a.scheduled_m),0) AS scheduled
      FROM public.strap_production_batch_items bi
      LEFT JOIN public.strap_executor_daily_capacity_allocations a
        ON a.batch_item_id = bi.id AND a.status = 'active'
      LEFT JOIN public.strap_executor_daily_capacity_buckets cb
        ON cb.id = a.capacity_bucket_id
     WHERE bi.batch_id = v_batch.id
  ) x
  WHERE b.id = v_batch.id;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'allocation_id',a.id,'capacity_bucket_id',cb.id,'work_date',cb.work_date,
    'capacity_profile_id',cb.capacity_profile_id,
    'capacity_m_snapshot',cb.capacity_m_snapshot,'scheduled_m',a.scheduled_m,
    'allocation_status',a.status,'bucket_status',cb.status
  ) ORDER BY cb.work_date,a.id),'[]'::jsonb)
    INTO v_after_allocations
    FROM public.strap_executor_daily_capacity_allocations a
    JOIN public.strap_executor_daily_capacity_buckets cb ON cb.id=a.capacity_bucket_id
   WHERE a.batch_item_id=v_item.id AND a.status='active';
  INSERT INTO public.artisanal_strap_operational_audit_log(
    entity_type,entity_id,action,before_data,after_data,reason,correlation_id,actor_id)
  VALUES('strap_production_batch_item',v_item.id,'reconcile',
    jsonb_build_object('item',to_jsonb(v_item),'allocations',v_before_allocations),
    jsonb_build_object('scheduled_m',v_total,'unscheduled_m',v_remaining,
      'capacity_profile_id',v_capacity.id,'allocations',v_after_allocations),
    btrim(p_reason),p_correlation_id,auth.uid());

  RETURN jsonb_build_object('batch_item_id', v_item.id,
    'scheduled_m', v_total, 'unscheduled_m', v_remaining,
    'production_start_date', v_first,'correlation_id',p_correlation_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.ensure_strap_production_contribution(p_sale_order_strap_demand_id uuid, p_stock_floor_contribution_id uuid, p_finished_m numeric, p_correlation_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_variant_id uuid;
  v_recipe_id uuid;
  v_base_product_id uuid;
  v_finished_product_id uuid;
  v_yield numeric;
  v_required_at date;
  v_main_start date;
  v_target_week date;
  v_schedule_revision integer;
  v_sale_order_id uuid;
  v_source_label text;
  v_recipe public.artisanal_strap_recipes%ROWTYPE;
  v_capacity public.strap_executor_capacities%ROWTYPE;
  v_calendar_id uuid;
  v_week record;
  v_batch public.strap_production_batches%ROWTYPE;
  v_item public.strap_production_batch_items%ROWTYPE;
  v_contribution public.strap_production_batch_contributions%ROWTYPE;
  v_batch_revision integer;
  v_os_id uuid;
  v_soi_id uuid;
  v_existing_os uuid;
BEGIN
  PERFORM set_config('app.strap_engine_write','1',true);
  IF num_nonnulls(p_sale_order_strap_demand_id, p_stock_floor_contribution_id) <> 1 THEN
    RAISE EXCEPTION 'Contribuicao de producao exige exatamente uma origem';
  END IF;
  IF coalesce(p_finished_m,0) <= 0 THEN RETURN NULL; END IF;

  IF p_sale_order_strap_demand_id IS NOT NULL THEN
    SELECT d.strap_variant_id, d.recipe_id, d.base_product_id, d.finished_product_id,
           d.confirmed_yield_snapshot, d.required_at, d.main_production_start,
           d.target_week, d.schedule_revision, d.sale_order_id,
           so.order_number
      INTO v_variant_id, v_recipe_id, v_base_product_id, v_finished_product_id,
           v_yield, v_required_at, v_main_start, v_target_week,
           v_schedule_revision, v_sale_order_id, v_source_label
      FROM public.sale_order_strap_demands d
      JOIN public.sale_orders so ON so.id = d.sale_order_id
     WHERE d.id = p_sale_order_strap_demand_id;
  ELSE
    SELECT f.strap_variant_id, f.recipe_id, f.base_product_id, f.finished_product_id,
           f.confirmed_yield_snapshot, f.needed_at, f.needed_at + 7,
           date_trunc('week', f.needed_at)::date, f.schedule_revision,
           NULL::uuid, 'Reposicao de estoque minimo'
      INTO v_variant_id, v_recipe_id, v_base_product_id, v_finished_product_id,
           v_yield, v_required_at, v_main_start, v_target_week,
           v_schedule_revision, v_sale_order_id, v_source_label
      FROM public.strap_stock_floor_contributions f
     WHERE f.id = p_stock_floor_contribution_id;
  END IF;
  IF v_variant_id IS NULL OR v_recipe_id IS NULL THEN RAISE EXCEPTION 'Origem interna sem receita exata'; END IF;
  SELECT * INTO v_recipe FROM public.artisanal_strap_recipes WHERE id = v_recipe_id;
  -- os_tira_automatica_prestador_20270109030000
  -- Meia cana oficial: 52 m de tira por m de napa. O 55 era o rendimento velho
  -- que o Ateliê ainda lia. Snapshot nulo ou 55 passa a 52; outro número fica.
  IF public.strap_measure_is_meia_cana(v_recipe.measure_id)
     AND coalesce(v_yield, 55) = 55 THEN
    v_yield := 52;
  END IF;

  -- Capacidade diaria so e obrigatoria na producao interna (factory / Overlock 5 mm).
  -- Prestador: a capacidade e problema do contratado; falta de cadastro nao suspende.
  IF v_recipe.executor_type = 'contractor' AND v_recipe.default_contractor_id IS NULL THEN
    IF p_sale_order_strap_demand_id IS NOT NULL THEN
      UPDATE public.sale_order_strap_demands SET suspended_from_status = status,
        status = 'suspended', suspension_reason = 'Prestador padrao nao definido na receita da tira',
        suspended_at = now(), suspended_by = auth.uid()
       WHERE id = p_sale_order_strap_demand_id;
    ELSE
      UPDATE public.strap_stock_floor_contributions SET suspended_from_status = status,
        status = 'suspended', suspension_reason = 'Prestador padrao nao definido na receita da tira',
        suspended_at = now(), suspended_by = auth.uid()
       WHERE id = p_stock_floor_contribution_id;
    END IF;
    RETURN NULL;
  END IF;

  SELECT * INTO v_capacity FROM public.strap_executor_capacities c
   WHERE c.executor_type = v_recipe.executor_type
     AND c.contractor_id IS NOT DISTINCT FROM v_recipe.default_contractor_id
     AND c.status = 'active'
     AND c.valid_from <= greatest(coalesce(v_required_at,current_date),current_date)
     AND (c.valid_to IS NULL
       OR c.valid_to >= greatest(coalesce(v_required_at,current_date),current_date))
   ORDER BY c.version DESC LIMIT 1;
  IF NOT FOUND THEN
    IF v_recipe.executor_type = 'factory' THEN
      IF p_sale_order_strap_demand_id IS NOT NULL THEN
        UPDATE public.sale_order_strap_demands SET suspended_from_status = status,
          status = 'suspended', suspension_reason = 'Capacidade diaria do executor nao cadastrada',
          suspended_at = now(), suspended_by = auth.uid()
         WHERE id = p_sale_order_strap_demand_id;
      ELSE
        UPDATE public.strap_stock_floor_contributions SET suspended_from_status = status,
          status = 'suspended', suspension_reason = 'Capacidade diaria do executor nao cadastrada',
          suspended_at = now(), suspended_by = auth.uid()
         WHERE id = p_stock_floor_contribution_id;
      END IF;
      RETURN NULL;
    END IF;
    v_capacity := NULL;
  END IF;

  v_calendar_id := v_capacity.calendar_id;
  IF v_calendar_id IS NULL THEN
    SELECT calendar.id INTO v_calendar_id
      FROM public.strap_operational_calendars calendar
     WHERE calendar.calendar_type = v_recipe.executor_type
       AND calendar.contractor_id IS NOT DISTINCT FROM v_recipe.default_contractor_id
       AND calendar.status = 'active'
     ORDER BY calendar.created_at DESC, calendar.id
     LIMIT 1;
  END IF;

  -- Serializa a busca/edicao do lote antes de adquirir qualquer row lock de
  -- contribuicao, na mesma ordem usada pelo scheduler e pelo replanejamento
  -- de configuracao.
  PERFORM pg_advisory_xact_lock(hashtextextended(format(
    'strap-schedule:%s:%s',v_recipe.executor_type,
    coalesce(v_recipe.default_contractor_id::text,'factory')),0));

  SELECT c.* INTO v_contribution
    FROM public.strap_production_batch_contributions c
    JOIN public.strap_production_batch_items i ON i.id = c.batch_item_id
    JOIN public.strap_production_batches b ON b.id = i.batch_id
   WHERE c.status IN ('planned','suspended')
     AND b.started_at IS NULL AND i.started_at IS NULL
     AND ((p_sale_order_strap_demand_id IS NOT NULL
       AND c.sale_order_strap_demand_id = p_sale_order_strap_demand_id)
       OR (p_stock_floor_contribution_id IS NOT NULL
       AND c.stock_floor_contribution_id = p_stock_floor_contribution_id))
   FOR UPDATE OF c, i, b
   LIMIT 1;
  IF FOUND THEN
    UPDATE public.strap_production_batch_contributions
       SET planned_m = p_finished_m, correlation_id = p_correlation_id, status = 'planned'
     WHERE id = v_contribution.id;
    UPDATE public.strap_production_batch_items i SET
      planned_finished_m = x.total_m,
      confirmed_yield_snapshot = CASE
        WHEN public.strap_measure_is_meia_cana(v_recipe.measure_id) THEN v_yield
        ELSE i.confirmed_yield_snapshot
      END,
      planned_base_m = public.calculate_strap_base_napa_m(
        x.total_m,
        CASE
          WHEN public.strap_measure_is_meia_cana(v_recipe.measure_id) THEN v_yield
          ELSE i.confirmed_yield_snapshot
        END,
        CASE WHEN public.strap_measure_is_meia_cana(v_recipe.measure_id) THEN 'meia cana' ELSE NULL END,
        false
      )
    FROM (
      SELECT coalesce(sum(c.planned_m),0) AS total_m
      FROM public.strap_production_batch_contributions c
      WHERE c.batch_item_id = v_contribution.batch_item_id
        AND c.status IN ('planned','in_progress','partial')
    ) x WHERE i.id = v_contribution.batch_item_id;
    PERFORM set_config('app.strap_engine_write','1',true);
    UPDATE public.service_order_items SET meters = p_finished_m, quantity = p_finished_m,
      unit_price = public.strap_remessa_unit_price_per_m(v_recipe_id, v_recipe.default_contractor_id),
      total_value = public.strap_remessa_unit_price_per_m(v_recipe_id, v_recipe.default_contractor_id) * p_finished_m,
      confirmed_yield_snapshot = CASE
        WHEN public.strap_measure_is_meia_cana(v_recipe.measure_id)
             AND coalesce(confirmed_yield_snapshot, 55) = 55 THEN 52
        ELSE confirmed_yield_snapshot
      END
     WHERE id = v_contribution.service_order_item_id AND sent_at IS NULL;
    UPDATE public.strap_service_order_financial_snapshots SET planned_m=p_finished_m,updated_at=now()
     WHERE service_order_item_id=v_contribution.service_order_item_id;
    PERFORM public.schedule_strap_batch_item(v_contribution.batch_item_id,
      'Atualizacao de contribuicao da demanda',p_correlation_id);
    RETURN v_contribution.id;
  END IF;

  SELECT * INTO v_week FROM public.get_previous_strap_open_week(v_main_start, v_calendar_id);
  v_target_week := v_week.target_week;
  v_batch_revision := v_schedule_revision;
  PERFORM pg_advisory_xact_lock(hashtextextended(format(
    'strap-batch:%s:%s:%s',v_target_week,v_recipe.executor_type,
    coalesce(v_recipe.default_contractor_id::text,'factory')),0));

  -- schedule_revision e snapshot da origem, nao parte da compatibilidade do
  -- lote ainda nao iniciado. Revisoes distintas compartilham o mesmo lote e,
  -- principalmente, a mesma grade global executor x dia.
  SELECT * INTO v_batch FROM public.strap_production_batches b
   WHERE b.target_week = v_target_week
     AND b.executor_type = v_recipe.executor_type
     AND b.contractor_id IS NOT DISTINCT FROM v_recipe.default_contractor_id
     AND b.status IN ('draft','planned','suspended')
     AND b.started_at IS NULL
   ORDER BY b.created_at, b.id FOR UPDATE LIMIT 1;

  IF v_batch.id IS NULL AND EXISTS (
    SELECT 1 FROM public.strap_production_batches b
     WHERE b.target_week = v_target_week
       AND b.executor_type = v_recipe.executor_type
       AND b.contractor_id IS NOT DISTINCT FROM v_recipe.default_contractor_id
       AND b.status IN ('in_progress','partial')
  ) THEN
    SELECT coalesce(max(b.schedule_revision), v_batch_revision) + 1 INTO v_batch_revision
      FROM public.strap_production_batches b
     WHERE b.target_week = v_target_week
       AND b.executor_type = v_recipe.executor_type
       AND b.contractor_id IS NOT DISTINCT FROM v_recipe.default_contractor_id;
  END IF;

  IF v_batch.id IS NULL THEN
    INSERT INTO public.strap_production_batches (
      target_week, executor_type, contractor_id, deadline, schedule_revision,
      capacity_profile_id, capacity_m_per_open_day_snapshot, calendar_exception,
      status, correlation_id
    ) VALUES (
      v_target_week, v_recipe.executor_type, v_recipe.default_contractor_id,
      v_week.window_end, v_batch_revision, v_capacity.id,
      v_capacity.capacity_m_per_open_day, v_week.calendar_exception, 'draft', p_correlation_id
    ) RETURNING * INTO v_batch;
  END IF;

  SELECT * INTO v_item FROM public.strap_production_batch_items i
   WHERE i.batch_id = v_batch.id AND i.strap_variant_id = v_variant_id
     AND i.recipe_id = v_recipe_id FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.strap_production_batch_items (
      batch_id, strap_variant_id, recipe_id, recipe_version_snapshot,
      base_product_id, finished_product_id, confirmed_yield_snapshot,
      planned_finished_m, planned_base_m, status
    ) VALUES (
      v_batch.id, v_variant_id, v_recipe_id, v_recipe.version,
      v_base_product_id, v_finished_product_id, v_yield,
      p_finished_m, public.calculate_strap_base_napa_m(p_finished_m, v_yield, CASE WHEN public.strap_measure_is_meia_cana(v_recipe.measure_id) THEN 'meia cana' ELSE NULL END, false), 'draft'
    ) RETURNING * INTO v_item;
  ELSE
    UPDATE public.strap_production_batch_items SET
      planned_finished_m = planned_finished_m + p_finished_m,
      confirmed_yield_snapshot = CASE
        WHEN public.strap_measure_is_meia_cana(v_recipe.measure_id) THEN v_yield
        ELSE confirmed_yield_snapshot
      END,
      planned_base_m = public.calculate_strap_base_napa_m(
        planned_finished_m + p_finished_m,
        CASE
          WHEN public.strap_measure_is_meia_cana(v_recipe.measure_id) THEN v_yield
          ELSE confirmed_yield_snapshot
        END,
        CASE WHEN public.strap_measure_is_meia_cana(v_recipe.measure_id) THEN 'meia cana' ELSE NULL END,
        false
      )
     WHERE id = v_item.id RETURNING * INTO v_item;
  END IF;

  INSERT INTO public.strap_production_batch_contributions (
    batch_item_id, sale_order_strap_demand_id, stock_floor_contribution_id,
    planned_m, priority, status, correlation_id
  ) VALUES (
    v_item.id, p_sale_order_strap_demand_id, p_stock_floor_contribution_id,
    p_finished_m, CASE WHEN p_sale_order_strap_demand_id IS NOT NULL THEN 100 ELSE 1000000 END,
    'planned', p_correlation_id
  ) RETURNING * INTO v_contribution;

  IF v_recipe.executor_type = 'contractor' THEN
    PERFORM set_config('app.strap_engine_write','1',true);
    PERFORM pg_advisory_xact_lock(hashtextextended(
      CASE WHEN v_sale_order_id IS NULL
        THEN 'strap-open-os:' || v_recipe.default_contractor_id::text
        ELSE 'strap-pv-remessa:' || v_sale_order_id::text || ':' || v_recipe.default_contractor_id::text
      END, 0));
    SELECT so.id INTO v_existing_os FROM public.service_orders so
     WHERE so.contractor_id = v_recipe.default_contractor_id
       AND so.sale_order_id IS NOT DISTINCT FROM v_sale_order_id
       AND so.service_order_domain = 'strap'
       AND so.artisanal_recipe_id IS NULL
       AND so.canonical_strap_recipe_id IS NULL
       AND nullif(btrim(coalesce(so.artisanal_output_name, '')), '') IS NULL
       AND nullif(btrim(coalesce(so.artisanal_output_color, '')), '') IS NULL
       AND coalesce(so.artisanal_output_meters, 0) = 0
       AND coalesce(so.artisanal_for_order_meters, 0) = 0
       AND coalesce(so.artisanal_for_stock_meters, 0) = 0
       AND nullif(btrim(coalesce(so.artisanal_base_color, '')), '') IS NULL
       AND NOT coalesce(so.artisanal_stock_entry_done, false)
       AND lower(btrim(so.status)) IN ('pendente','pending')
       AND NOT EXISTS (SELECT 1 FROM public.service_order_items x
         WHERE x.service_order_id = so.id AND x.sent_at IS NOT NULL)
     ORDER BY so.created_at, so.id FOR UPDATE LIMIT 1;
    IF v_existing_os IS NULL THEN
      INSERT INTO public.service_orders (
        contractor_id, status, service_date, description, notes,
        source_sale_order_id, sale_order_id, linked_sale_order_ids, is_avulsa, service_order_domain
      ) VALUES (
        v_recipe.default_contractor_id, 'Pendente', current_date,
        'Transformacao de tiras artesanais com napa da empresa',
        'OS de remessa do PV (1 OS por pedido; napa da empresa)',
        v_sale_order_id, v_sale_order_id,
        CASE WHEN v_sale_order_id IS NULL THEN ARRAY[]::uuid[] ELSE ARRAY[v_sale_order_id] END,
        v_sale_order_id IS NULL, 'strap'
      ) RETURNING id INTO v_existing_os;
    END IF;
    v_os_id := v_existing_os;

    INSERT INTO public.service_order_items (
      service_order_id, sale_order_id, material_name, description, color,
      quantity, unit, meters, unit_price, total_value, line_status, source_item_key,
      strap_variant_id, strap_recipe_id, strap_batch_item_id,
      sale_order_strap_demand_id, strap_stock_floor_contribution_id,
      base_product_id, finished_product_id, recipe_version_snapshot,
      confirmed_yield_snapshot
    ) VALUES (
      v_os_id, v_sale_order_id,
      (SELECT p.name FROM public.products p WHERE p.id = v_finished_product_id),
      v_source_label,
      (SELECT c.name FROM public.artisanal_strap_variants v
        JOIN public.canonical_colors c ON c.id = v.color_id WHERE v.id = v_variant_id),
      p_finished_m, 'm', p_finished_m,
      public.strap_remessa_unit_price_per_m(v_recipe_id, v_recipe.default_contractor_id),
      public.strap_remessa_unit_price_per_m(v_recipe_id, v_recipe.default_contractor_id) * p_finished_m,
      'Pendente',
      format('strap:%s:%s', coalesce(p_sale_order_strap_demand_id,p_stock_floor_contribution_id), v_contribution.id),
      v_variant_id, v_recipe_id, v_item.id, p_sale_order_strap_demand_id,
      p_stock_floor_contribution_id, v_base_product_id, v_finished_product_id,
      v_recipe.version, v_yield
    ) RETURNING id INTO v_soi_id;
    INSERT INTO public.strap_service_order_financial_snapshots(
      service_order_item_id,recipe_id,recipe_version_snapshot,
      transformation_cost_per_m_snapshot,planned_m)
    VALUES(v_soi_id,v_recipe.id,v_recipe.version,v_recipe.transformation_cost_per_m,p_finished_m);
    UPDATE public.strap_production_batch_contributions
       SET service_order_item_id = v_soi_id WHERE id = v_contribution.id;
  END IF;

  PERFORM public.schedule_strap_batch_item(v_item.id,
    'Inclusao de contribuicao da demanda',p_correlation_id);
  RETURN v_contribution.id;
END;
$function$;

COMMENT ON FUNCTION public.ensure_strap_production_contribution(uuid, uuid, numeric, uuid) IS
  'liberar_capacidade_diaria_prestador_20270109230000: capacidade diaria obrigatoria so para factory. Contractor sem cadastro de capacidade segue o lote e a OS; sem prestador padrao suspende com motivo proprio.';

CREATE OR REPLACE FUNCTION public.list_strap_canonical_action_queue()
RETURNS TABLE(
  issue_code text,
  severity text,
  entity_type text,
  entity_id uuid,
  sale_order_id uuid,
  action_required text,
  blocking_reason text,
  details jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF session_user NOT IN ('postgres', 'supabase_admin', 'service_role')
     AND coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
     AND NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Permission denied';
  END IF;

  RETURN QUERY
  SELECT
    'migration_review_required'::text,
    'high'::text,
    ri.entity_type,
    ri.id,
    NULL::uuid,
    CASE
      WHEN ri.entity_type = 'buy_ready_strap_product'
        THEN 'Revisar/criar a variante buy-ready pelo bundle canônico'
      ELSE 'Resolver manualmente o item de migração com os UUIDs confirmados'
    END,
    ri.reason,
    jsonb_build_object(
      'legacy_id', ri.legacy_id,
      'candidates', ri.candidates,
      'resolution_operation', 'resolve_artisanal_strap_migration_review_item'
    )
  FROM public.artisanal_strap_migration_review_items ri
  WHERE ri.status = 'review_required'

  UNION ALL

  SELECT
    'napa_width_inverted'::text,
    'high'::text,
    'product_group'::text,
    d.entity_id,
    NULL::uuid,
    'Confirmar largura física e corrigir dimensions_width; não usar GREATEST nem trocar comprimento automaticamente'::text,
    'Largura de napa diverge da ficha de componente'::text,
    d.details
  FROM public.artisanal_strap_catalog_diagnostics() d
  WHERE d.issue_code = 'napa_width_inverted'

  UNION ALL

  SELECT
    'executor_calendar_missing'::text,
    'critical'::text,
    'strap_executor'::text,
    coalesce(r.default_contractor_id, r.id),
    NULL::uuid,
    'Cadastrar o calendário real do executor na tela canônica de Planejamento de Tiras'::text,
    'Receita aprovada sem calendário operacional ativo'::text,
    jsonb_build_object(
      'executor_type', r.executor_type,
      'contractor_id', r.default_contractor_id,
      'sample_recipe_id', r.id,
      'save_operation', 'save_strap_operational_calendar'
    )
  FROM (
    SELECT DISTINCT ON (recipe.executor_type, recipe.default_contractor_id)
      recipe.id,
      recipe.executor_type,
      recipe.default_contractor_id
    FROM public.artisanal_strap_recipes recipe
    WHERE recipe.status = 'approved'
      AND recipe.valid_from <= now()
      AND (recipe.valid_to IS NULL OR recipe.valid_to > now())
    ORDER BY recipe.executor_type, recipe.default_contractor_id,
      recipe.version DESC, recipe.id
  ) r
  WHERE NOT EXISTS (
    SELECT 1
      FROM public.strap_operational_calendars calendar
     WHERE calendar.calendar_type = r.executor_type
       AND calendar.contractor_id IS NOT DISTINCT FROM r.default_contractor_id
       AND calendar.status = 'active'
  )

  UNION ALL

  SELECT
    'executor_capacity_missing'::text,
    'critical'::text,
    'strap_executor'::text,
    coalesce(r.default_contractor_id, r.id),
    NULL::uuid,
    'Cadastrar a capacidade real do executor na tela canônica de Planejamento de Tiras'::text,
    'Receita aprovada sem capacidade vigente'::text,
    jsonb_build_object(
      'executor_type', r.executor_type,
      'contractor_id', r.default_contractor_id,
      'sample_recipe_id', r.id,
      'save_operation', 'save_strap_executor_capacity'
    )
  FROM (
    SELECT DISTINCT ON (recipe.executor_type, recipe.default_contractor_id)
      recipe.id,
      recipe.executor_type,
      recipe.default_contractor_id
    FROM public.artisanal_strap_recipes recipe
    WHERE recipe.status = 'approved'
      AND recipe.executor_type = 'factory'
      AND recipe.valid_from <= now()
      AND (recipe.valid_to IS NULL OR recipe.valid_to > now())
    ORDER BY recipe.executor_type, recipe.default_contractor_id,
      recipe.version DESC, recipe.id
  ) r
  WHERE NOT EXISTS (
      SELECT 1
        FROM public.strap_executor_capacities c
       WHERE c.executor_type = r.executor_type
         AND c.contractor_id IS NOT DISTINCT FROM r.default_contractor_id
         AND c.status = 'active'
         AND c.valid_from <= current_date
         AND (c.valid_to IS NULL OR c.valid_to >= current_date)
    )

  UNION ALL

  SELECT
    'strap_demand_capacity_suspended'::text,
    'critical'::text,
    'sale_order_strap_demand'::text,
    d.id,
    d.sale_order_id,
    'Reprocessar o planejamento após configurar a capacidade do executor'::text,
    coalesce(d.suspension_reason, 'Demanda suspensa')::text,
    jsonb_build_object(
      'strap_variant_id', d.strap_variant_id,
      'gross_required_m', d.gross_required_m,
      'status', d.status,
      'required_at', d.required_at
    )
  FROM public.sale_order_strap_demands d
  JOIN public.artisanal_strap_recipes recipe ON recipe.id = d.recipe_id
  WHERE d.is_current
    AND d.status = 'suspended'
    AND d.suspension_reason = 'Capacidade diaria do executor nao cadastrada'
    AND recipe.executor_type = 'factory'

  UNION ALL

  SELECT
    'strap_identity_dead_letter'::text,
    'critical'::text,
    'strap_demand_job'::text,
    j.id,
    CASE WHEN j.source_type = 'sale_order' THEN j.source_id ELSE NULL END,
    CASE
      WHEN public.strap_dead_letter_identity_is_unambiguous(j.id)
        THEN 'Reencaminhar com requeue_unambiguous_strap_identity_dead_letters'
      ELSE 'Corrigir o vínculo estrutural de variante/produto antes do retry'
    END,
    coalesce(j.last_error, 'Job em dead-letter')::text,
    jsonb_build_object(
      'source_type', j.source_type,
      'source_id', j.source_id,
      'event_type', j.event_type,
      'attempts', j.attempts,
      'identity_unambiguous',
        public.strap_dead_letter_identity_is_unambiguous(j.id)
    )
  FROM public.strap_demand_jobs j
  WHERE j.status = 'dead_letter'

  UNION ALL

  SELECT
    'strap_batch_unscheduled_balance'::text,
    'high'::text,
    'strap_production_batch_item'::text,
    bi.id,
    sale_ids.sale_order_ids[1],
    'Cadastrar capacidade real e replanejar o lote antes de iniciar'::text,
    'Parte da metragem do lote não cabe na agenda vigente'::text,
    jsonb_build_object(
      'batch_id', bi.batch_id,
      'strap_variant_id', bi.strap_variant_id,
      'planned_finished_m', bi.planned_finished_m,
      'scheduled_m', bi.scheduled_m,
      'unscheduled_m', bi.unscheduled_m,
      'sale_order_ids', to_jsonb(coalesce(sale_ids.sale_order_ids, ARRAY[]::uuid[]))
    )
  FROM public.strap_production_batch_items bi
  JOIN public.strap_production_batches b ON b.id = bi.batch_id
  CROSS JOIN LATERAL (
    SELECT array_agg(DISTINCT d.sale_order_id ORDER BY d.sale_order_id)
      AS sale_order_ids
      FROM public.strap_production_batch_contributions c
      JOIN public.sale_order_strap_demands d
        ON d.id = c.sale_order_strap_demand_id
     WHERE c.batch_item_id = bi.id
  ) sale_ids
  WHERE bi.status NOT IN ('completed', 'cancelled')
    AND bi.unscheduled_m > 0
    AND b.executor_type = 'factory'

  UNION ALL

  SELECT
    'legacy_billed_strap_service_order_open'::text,
    'medium'::text,
    'service_order'::text,
    so.id,
    linked.sale_order_ids[1],
    'Reconciliar manualmente a OS histórica; não fechar pelo status Faturado do PV'::text,
    'OS de tira histórica ligada a PV faturado continua aberta'::text,
    jsonb_build_object(
      'status', so.status,
      'sale_order_ids', to_jsonb(linked.sale_order_ids),
      'canonical_item_count', 0,
      'auto_close_allowed', false
    )
  FROM public.service_orders so
  CROSS JOIN LATERAL (
    SELECT array_agg(DISTINCT candidate.sale_order_id ORDER BY candidate.sale_order_id)
      AS sale_order_ids
      FROM (
        SELECT so.source_sale_order_id AS sale_order_id
        WHERE so.source_sale_order_id IS NOT NULL
        UNION
        SELECT so.sale_order_id
        WHERE so.sale_order_id IS NOT NULL
        UNION
        SELECT unnest(coalesce(so.linked_sale_order_ids, ARRAY[]::uuid[]))
        UNION
        SELECT coalesce(i.sale_order_id, o.sale_order_id)
          FROM public.service_order_items i
          LEFT JOIN public.orders o ON o.id = i.order_id
         WHERE i.service_order_id = so.id
      ) candidate
      JOIN public.sale_orders billed ON billed.id = candidate.sale_order_id
     WHERE billed.status = 'Faturado'
       AND billed.deleted_at IS NULL
  ) linked
  WHERE so.service_order_domain = 'strap'
    AND cardinality(linked.sale_order_ids) > 0
    AND lower(btrim(coalesce(so.status, ''))) NOT IN (
      'concluído', 'concluido', 'finalizado', 'received',
      'cancelado', 'cancelada', 'entregue'
    )
    AND NOT EXISTS (
      SELECT 1
        FROM public.service_order_items i
       WHERE i.service_order_id = so.id
         AND i.strap_variant_id IS NOT NULL
    )

  UNION ALL

  SELECT
    'strap_production_receipt_stock_ledger_gap'::text,
    'critical'::text,
    'strap_production_receipt'::text,
    r.id,
    receipt_sales.sale_order_ids[1],
    'Reconciliar movimentos físicos do recebimento antes de encerrar lote/OS'::text,
    'Baixa da napa ou entrada da tira não fecha com o recebimento aprovado'::text,
    jsonb_build_object(
      'batch_item_id', r.batch_item_id,
      'base_product_id', r.base_product_id,
      'finished_product_id', r.finished_product_id,
      'base_consumed_m', r.base_consumed_m,
      'base_posted_m', physical.base_posted_m,
      'approved_m', r.approved_m,
      'finished_posted_m', physical.finished_posted_m,
      'has_base_deficit_reconciliation', physical.has_base_deficit_reconciliation,
      'sale_order_ids', to_jsonb(coalesce(receipt_sales.sale_order_ids, ARRAY[]::uuid[]))
    )
  FROM public.strap_production_receipts r
  CROSS JOIN LATERAL (
    SELECT
      coalesce(sum(m.quantity) FILTER (
        WHERE m.product_id = r.base_product_id AND m.movement_type = 'out'
      ), 0) AS base_posted_m,
      coalesce(sum(m.quantity) FILTER (
        WHERE m.product_id = r.finished_product_id AND m.movement_type = 'in'
      ), 0) AS finished_posted_m,
      EXISTS (
        SELECT 1
          FROM public.strap_pending_reconciliations pr
         WHERE pr.production_receipt_id = r.id
           AND pr.reconciliation_type = 'base_stock_deficit'
           AND pr.expected_quantity = r.base_consumed_m
      ) AS has_base_deficit_reconciliation
    FROM public.stock_movements m
    WHERE m.strap_production_receipt_id = r.id
  ) physical
  CROSS JOIN LATERAL (
    SELECT array_agg(DISTINCT d.sale_order_id ORDER BY d.sale_order_id)
      AS sale_order_ids
      FROM public.strap_production_receipt_allocations ra
      JOIN public.strap_production_batch_contributions c
        ON c.id = ra.batch_contribution_id
      JOIN public.sale_order_strap_demands d
        ON d.id = c.sale_order_strap_demand_id
     WHERE ra.production_receipt_id = r.id
  ) receipt_sales
  WHERE (
      abs(physical.base_posted_m - r.base_consumed_m) > 0.000001
      AND NOT physical.has_base_deficit_reconciliation
    )
    OR abs(physical.finished_posted_m - r.approved_m) > 0.000001;
END;
$$;
-- 20270109230000 fim da fila
