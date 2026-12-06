-- 20270108020000_tira_oc_base_consolidada_e_preco_os_replanejado.sql (idempotente: CREATE OR REPLACE)
-- Duas correcoes encontradas ao simular PV-00268 com Meia Cana/Elastico via prestador externo:
--  A) tg_validate_purchase_order_item: linha de OC 'strap_demand' com varias variantes (ex.: GLOW CHAMPAGNE
--     usado pela Meia Cana 10mm e pelo Elastico 7mm) ficava com strap_variant_id NULL e era rejeitada
--     ('OC canonica exige variante e produto estruturalmente compativeis') porque a excecao de base consolidada
--     so valia para OC draft/pending; as OCs de tira com fornecedor nascem 'approved/dispensado'.
--     Agora vale tambem para 'approved' sem snapshot_locked_at (mesma regra que o materializador ja usa para
--     reabrir/emendar a OC).
--  B) ensure_strap_production_contribution: ao replanejar uma contribuicao ja existente, o UPDATE da linha da OS
--     zerava unit_price/total_value (R$ 0) mesmo com sent_at IS NULL. Agora recalcula pelo mesmo
--     strap_remessa_unit_price_per_m usado na criacao da linha.
CREATE OR REPLACE FUNCTION public.tg_validate_purchase_order_item()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_stock_unit text;
  v_purchase_unit text;
  v_is_artisanal boolean;
  v_group_is_strap boolean;
  v_is_strap_product boolean;
  v_is_buyable_strap boolean;
  v_is_migration_strap boolean;
  v_open_strap_po boolean := false;
  v_po_source text;
  v_engine_mutable boolean := false;
BEGIN
  IF NEW.product_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT coalesce(nullif(btrim(p.unit), ''), 'un'),
         coalesce(nullif(btrim(p.purchase_unit), ''),
                  nullif(btrim(p.unit), ''), 'un'),
         coalesce(p.is_artisanal, false),
         coalesce(pg.is_artisanal_strap, false),
         EXISTS (
           SELECT 1 FROM public.artisanal_strap_variants v
            WHERE v.finished_product_id = p.id
         ),
         EXISTS (
           SELECT 1 FROM public.artisanal_strap_variants v
            WHERE v.finished_product_id = p.id
              AND v.status = 'active'
              AND v.purchase_enabled
         ),
         public.is_legacy_strap_migration_controlled_product(p.id)
    INTO v_stock_unit, v_purchase_unit, v_is_artisanal, v_group_is_strap,
         v_is_strap_product, v_is_buyable_strap, v_is_migration_strap
    FROM public.products p
    LEFT JOIN public.product_groups pg ON pg.id = p.group_id
   WHERE p.id = NEW.product_id;
  IF v_stock_unit IS NULL THEN
    RAISE EXCEPTION 'Produto da linha de OC nao encontrado';
  END IF;

  SELECT po.source_type,
         po.source_type = 'strap_demand'
           AND po.snapshot_locked_at IS NULL
           AND po.status IN ('draft', 'pending', 'Pendente'),
         po.source_type = 'strap_demand'
           AND po.snapshot_locked_at IS NULL
           AND po.status IN ('draft', 'pending', 'Pendente', 'approved')
    INTO v_po_source, v_open_strap_po, v_engine_mutable
    FROM public.purchase_orders po
   WHERE po.id = NEW.purchase_order_id;

  v_is_strap_product := coalesce(v_is_strap_product, false)
    OR coalesce(v_group_is_strap, false)
    OR coalesce(v_is_artisanal, false)
    OR coalesce(v_is_migration_strap, false);
  IF v_is_strap_product AND v_po_source IS DISTINCT FROM 'strap_demand' THEN
    RAISE EXCEPTION 'Produto legado/canonico de tira nao pode ser comprado/recebido por OC generica';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.artisanal_strap_variants v
     WHERE v.finished_product_id = NEW.product_id
  ) AND NOT v_is_buyable_strap THEN
    RAISE EXCEPTION 'Material artesanal nao compravel: produza por lote/OS';
  END IF;
  IF v_po_source = 'strap_demand'
     AND NOT public.strap_purchase_item_identity_is_valid(
       NEW.product_id,
       NEW.strap_variant_id,
       current_setting('app.strap_po_engine', true) = '1'
         AND coalesce(v_engine_mutable, false)
     ) THEN
    RAISE EXCEPTION 'OC canonica exige variante e produto estruturalmente compativeis';
  END IF;
  IF public.po_norm_unit(coalesce(NEW.unit, '')) NOT IN (
    public.po_norm_unit(v_stock_unit),
    public.po_norm_unit(v_purchase_unit)
  ) THEN
    RAISE EXCEPTION 'Unidade de OC invalida; compra %, estoque %',
      v_purchase_unit, v_stock_unit;
  END IF;
  IF NOT v_open_strap_po
     AND (coalesce(NEW.quantity, 0) <= 0
       OR coalesce(NEW.unit_price, 0) <= 0) THEN
    RAISE EXCEPTION 'Quantidade e preco da linha de OC devem ser positivos';
  END IF;
  IF v_open_strap_po
     AND (coalesce(NEW.quantity, 0) < 0
       OR coalesce(NEW.unit_price, 0) < 0) THEN
    RAISE EXCEPTION 'Quantidade/preco bloqueado nao pode ser negativo';
  END IF;
  RETURN NEW;
END;
$function$;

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

  SELECT * INTO v_capacity FROM public.strap_executor_capacities c
   WHERE c.executor_type = v_recipe.executor_type
     AND c.contractor_id IS NOT DISTINCT FROM v_recipe.default_contractor_id
     AND c.status = 'active'
     AND c.valid_from <= greatest(coalesce(v_required_at,current_date),current_date)
     AND (c.valid_to IS NULL
       OR c.valid_to >= greatest(coalesce(v_required_at,current_date),current_date))
   ORDER BY c.version DESC LIMIT 1;
  IF NOT FOUND THEN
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
      planned_base_m = x.total_m / i.confirmed_yield_snapshot
    FROM (
      SELECT coalesce(sum(c.planned_m),0) AS total_m
      FROM public.strap_production_batch_contributions c
      WHERE c.batch_item_id = v_contribution.batch_item_id
        AND c.status IN ('planned','in_progress','partial')
    ) x WHERE i.id = v_contribution.batch_item_id;
    PERFORM set_config('app.strap_engine_write','1',true);
    UPDATE public.service_order_items SET meters = p_finished_m, quantity = p_finished_m,
      unit_price = public.strap_remessa_unit_price_per_m(v_recipe_id, v_recipe.default_contractor_id),
      total_value = public.strap_remessa_unit_price_per_m(v_recipe_id, v_recipe.default_contractor_id) * p_finished_m
     WHERE id = v_contribution.service_order_item_id AND sent_at IS NULL;
    UPDATE public.strap_service_order_financial_snapshots SET planned_m=p_finished_m,updated_at=now()
     WHERE service_order_item_id=v_contribution.service_order_item_id;
    PERFORM public.schedule_strap_batch_item(v_contribution.batch_item_id,
      'Atualizacao de contribuicao da demanda',p_correlation_id);
    RETURN v_contribution.id;
  END IF;

  SELECT * INTO v_week FROM public.get_previous_strap_open_week(v_main_start, v_capacity.calendar_id);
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
      p_finished_m, p_finished_m / v_yield, 'draft'
    ) RETURNING * INTO v_item;
  ELSE
    UPDATE public.strap_production_batch_items SET
      planned_finished_m = planned_finished_m + p_finished_m,
      planned_base_m = (planned_finished_m + p_finished_m) / confirmed_yield_snapshot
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
