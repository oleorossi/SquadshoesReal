-- Unificação do motor de tiras (padrão indústria calçadista).
-- Só redefine funções e a view operacional. Não cria tabela, não altera
-- sequência, não grava dado de PV/OC/OS e não liga flag de motor.
-- Aplicar somente pelo pipeline de migrations; este arquivo não deve ser
-- executado à mão contra produção por esta entrega.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Metragem única: ignora chave "_", valida número e arredonda em 4 casas.
--    Assinatura e retorno permanecem (jsonb, numeric, jsonb) → numeric.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.calculate_strap_line_required_m(
  p_line jsonb,
  p_order_quantity numeric,
  p_order_grade jsonb DEFAULT NULL
)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'public'
AS $$
DECLARE
  v_per_size jsonb := p_line -> 'consumption_per_size';
  v_default_cm numeric := 0;
  v_total_cm numeric := 0;
  v_grade_total numeric := 0;
  v_size text;
  v_pairs numeric;
  v_cm numeric;
BEGIN
  IF coalesce(p_order_quantity, 0) <= 0 THEN
    RETURN 0;
  END IF;

  IF coalesce(p_line ->> 'consumption', '') ~ '^\s*[0-9]+(\.[0-9]+)?\s*$' THEN
    v_default_cm := greatest((p_line ->> 'consumption')::numeric, 0);
  END IF;

  IF jsonb_typeof(v_per_size) = 'object'
     AND jsonb_typeof(p_order_grade) = 'object' THEN
    FOR v_size, v_pairs IN
      SELECT g.key, g.value::numeric
        FROM jsonb_each_text(p_order_grade) g
       WHERE left(g.key, 1) <> '_'
         AND g.value ~ '^\s*[0-9]+(\.[0-9]+)?\s*$'
         AND g.value::numeric > 0
    LOOP
      v_cm := coalesce(public.pick_consumption_for_size(v_per_size, v_size), v_default_cm);
      IF v_cm IS NULL OR v_cm < 0 THEN
        v_cm := v_default_cm;
      END IF;
      v_total_cm := v_total_cm + v_pairs * v_cm;
      v_grade_total := v_grade_total + v_pairs;
    END LOOP;
    IF v_grade_total > 0 THEN
      -- Fração exata: quantidade ÷ soma da grade, sem ceil de ficha.
      RETURN round((v_total_cm * (p_order_quantity / v_grade_total)) / 100, 4);
    END IF;
  END IF;

  RETURN round((v_default_cm * p_order_quantity) / 100, 4);
END;
$$;

COMMENT ON FUNCTION public.calculate_strap_line_required_m(jsonb, numeric, jsonb) IS
  'unificacao_motor_tiras_calcadista: metragem canônica da linha. Ignora chave iniciada em _, valida número e arredonda em 4 casas.';

CREATE OR REPLACE FUNCTION private.strap_line_required_m(
  p_line jsonb,
  p_grade jsonb,
  p_quantity numeric
) RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $$
  SELECT public.calculate_strap_line_required_m(p_line, p_quantity, p_grade);
$$;

COMMENT ON FUNCTION private.strap_line_required_m(jsonb, jsonb, numeric) IS
  'unificacao_motor_tiras_calcadista: delega a metragem para public.calculate_strap_line_required_m.';

CREATE OR REPLACE FUNCTION public.order_strap_needs(
  p_strap_colors jsonb,
  p_order_quantity numeric,
  p_order_grade jsonb DEFAULT NULL::jsonb
)
RETURNS TABLE(product_id uuid, product_name text, color text, group_id uuid, required_m numeric, resolved boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_strap jsonb; v_group_id uuid; v_color text; v_color_norm text;
  v_pid uuid; v_pname text; v_per_size jsonb; v_consumption numeric;
  v_required numeric; v_label text; v_has_config boolean;
BEGIN
  IF p_strap_colors IS NULL OR jsonb_typeof(p_strap_colors) <> 'array'
     OR jsonb_array_length(p_strap_colors) = 0 THEN
    RETURN;
  END IF;
  FOR v_strap IN SELECT value FROM jsonb_array_elements(p_strap_colors) AS value
  LOOP
    v_color := v_strap ->> 'color';
    BEGIN v_group_id := (v_strap ->> 'group_id')::uuid; EXCEPTION WHEN OTHERS THEN v_group_id := NULL; END;
    IF v_group_id IS NULL THEN CONTINUE; END IF;

    v_label := COALESCE(NULLIF(trim(v_strap ->> 'label'), ''), 'Tira');
    v_per_size := v_strap -> 'consumption_per_size';
    v_consumption := COALESCE((v_strap ->> 'consumption')::numeric, 0);
    IF v_consumption < 0 THEN v_consumption := 0; END IF;
    v_has_config := v_consumption > 0
      OR (v_per_size IS NOT NULL AND jsonb_typeof(v_per_size) = 'object'
          AND EXISTS (
            SELECT 1 FROM jsonb_each_text(v_per_size) ps
             WHERE left(ps.key, 1) <> '_'
               AND ps.value ~ '^\s*[0-9]+(\.[0-9]+)?\s*$'
               AND ps.value::numeric > 0
          ));

    -- Metragem única. Avisos de cor vazia e consumo zero continuam abaixo.
    v_required := public.calculate_strap_line_required_m(v_strap, p_order_quantity, p_order_grade);

    IF v_required <= 0 THEN
      IF p_order_quantity > 0 AND NOT v_has_config THEN
        product_id := NULL;
        product_name := v_label || ' (sem consumo configurado)';
        color := COALESCE(v_color, '');
        group_id := v_group_id; required_m := 0; resolved := false;
        RETURN NEXT;
      END IF;
      CONTINUE;
    END IF;

    IF v_color IS NULL OR v_color = '' THEN
      product_id := NULL;
      product_name := v_label || ' (sem cor definida no PV)';
      color := v_label || ' (sem cor)';
      group_id := v_group_id; required_m := v_required; resolved := false;
      RETURN NEXT;
      CONTINUE;
    END IF;

    v_color_norm := lower(trim(unaccent(v_color)));
    SELECT p.id, p.name INTO v_pid, v_pname FROM public.products p
     WHERE p.active = true AND p.group_id = v_group_id
       AND lower(trim(unaccent(p.color))) = v_color_norm LIMIT 1;
    IF v_pid IS NULL THEN
      SELECT p.id, p.name INTO v_pid, v_pname FROM public.products p
       WHERE p.active = true AND p.group_id = v_group_id
         AND (p.color IS NULL OR trim(p.color) = '') LIMIT 1;
    END IF;
    product_id := v_pid; product_name := v_pname; color := v_color;
    group_id := v_group_id; required_m := v_required; resolved := (v_pid IS NOT NULL);
    RETURN NEXT;
  END LOOP;
END;
$function$;

COMMENT ON FUNCTION public.order_strap_needs(jsonb, numeric, jsonb) IS
  'unificacao_motor_tiras_calcadista: required_m sai de calculate_strap_line_required_m. Mantém os avisos de cor vazia e consumo zero.';

-- ---------------------------------------------------------------------------
-- 2. Napa única. Meia cana com rendimento 55 (legado) usa 52.
--    Cálculo interno em 4 casas; ceil para 2 casas só quando a compra pede.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.calculate_strap_base_napa_m(
  p_strap_m numeric,
  p_yield_m_per_m numeric,
  p_measure_label text DEFAULT NULL,
  p_round_up_cents boolean DEFAULT false
)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'public'
AS $$
DECLARE
  v_yield numeric := p_yield_m_per_m;
  v_label text;
  v_raw numeric;
BEGIN
  IF coalesce(p_strap_m, 0) <= 0 THEN
    RETURN 0;
  END IF;

  v_label := lower(translate(
    coalesce(p_measure_label, ''),
    'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇç',
    'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCc'
  ));
  IF v_label LIKE '%meia cana%' AND coalesce(v_yield, 55) = 55 THEN
    v_yield := 52;
  END IF;

  IF coalesce(v_yield, 0) <= 0 THEN
    RETURN NULL;
  END IF;

  v_raw := p_strap_m / v_yield;
  IF coalesce(p_round_up_cents, false) THEN
    RETURN ceil(v_raw * 100) / 100;
  END IF;
  RETURN round(v_raw, 4);
END;
$$;

REVOKE ALL ON FUNCTION public.calculate_strap_base_napa_m(numeric, numeric, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.calculate_strap_base_napa_m(numeric, numeric, text, boolean) TO authenticated, service_role;

COMMENT ON FUNCTION public.calculate_strap_base_napa_m(numeric, numeric, text, boolean) IS
  'unificacao_motor_tiras_calcadista: napa = tira ÷ rendimento. Meia cana em 55 vira 52. 4 casas no cálculo; ceil em 2 casas só com p_round_up_cents.';

-- Preview do rascunho: a napa da linha passa pela função canônica.
DO $patch_preview$
DECLARE
  v_def text;
  v_old text := $old$THEN v_gross / nullif((v_catalog ->> 'confirmed_yield_m_per_m')::numeric, 0)$old$;
  v_new text := $new$THEN public.calculate_strap_base_napa_m(v_gross, nullif((v_catalog ->> 'confirmed_yield_m_per_m')::numeric, 0), (SELECT m.display_name FROM public.artisanal_strap_measures m WHERE m.id = v_measure_id), false)$new$;
BEGIN
  IF to_regprocedure('public.preview_sale_order_strap_demand_draft_pre_05500(jsonb)') IS NULL THEN
    RETURN;
  END IF;
  v_def := pg_get_functiondef('public.preview_sale_order_strap_demand_draft_pre_05500(jsonb)'::regprocedure);
  IF position('calculate_strap_base_napa_m' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'preview_sale_order_strap_demand_draft_pre_05500: divisão de napa não encontrada';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_preview$;

-- Reconcile: base_required da falta e do piso usam a função canônica.
DO $patch_reconcile$
DECLARE
  v_def text;
BEGIN
  IF to_regprocedure('public.reconcile_strap_variant_local_202701(uuid,uuid,text)') IS NULL THEN
    RETURN;
  END IF;
  v_def := pg_get_functiondef('public.reconcile_strap_variant_local_202701(uuid,uuid,text)'::regprocedure);
  IF position('calculate_strap_base_napa_m' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position('v_base_required := v_shortage / v_demand.confirmed_yield_snapshot;' IN v_def) = 0 THEN
    RAISE EXCEPTION 'reconcile_strap_variant_local_202701: divisão da falta não encontrada';
  END IF;
  v_def := replace(
    v_def,
    'v_base_required := v_shortage / v_demand.confirmed_yield_snapshot;',
    'v_base_required := public.calculate_strap_base_napa_m(v_shortage, v_demand.confirmed_yield_snapshot, NULL, false);'
  );
  IF position('v_base_required := v_floor_needed/v_floor.confirmed_yield_snapshot;' IN v_def) > 0 THEN
    v_def := replace(
      v_def,
      'v_base_required := v_floor_needed/v_floor.confirmed_yield_snapshot;',
      'v_base_required := public.calculate_strap_base_napa_m(v_floor_needed, v_floor.confirmed_yield_snapshot, NULL, false);'
    );
  ELSIF position('v_base_required := v_floor_needed / v_floor.confirmed_yield_snapshot;' IN v_def) > 0 THEN
    v_def := replace(
      v_def,
      'v_base_required := v_floor_needed / v_floor.confirmed_yield_snapshot;',
      'v_base_required := public.calculate_strap_base_napa_m(v_floor_needed, v_floor.confirmed_yield_snapshot, NULL, false);'
    );
  END IF;
  EXECUTE v_def;
END;
$patch_reconcile$;

-- Contribuição de produção: planned_base_m sai da função canônica.
DO $patch_contrib$
DECLARE
  v_def text;
BEGIN
  IF to_regprocedure('public.ensure_strap_production_contribution(uuid,uuid,numeric,uuid)') IS NULL THEN
    RETURN;
  END IF;
  v_def := pg_get_functiondef('public.ensure_strap_production_contribution(uuid,uuid,numeric,uuid)'::regprocedure);
  IF position('calculate_strap_base_napa_m' IN v_def) > 0 THEN
    RETURN;
  END IF;

  v_def := replace(
    v_def,
    $old$planned_base_m = x.total_m / CASE
        WHEN public.strap_measure_is_meia_cana(v_recipe.measure_id) THEN v_yield
        ELSE i.confirmed_yield_snapshot
      END$old$,
    $new$planned_base_m = public.calculate_strap_base_napa_m(
        x.total_m,
        CASE
          WHEN public.strap_measure_is_meia_cana(v_recipe.measure_id) THEN v_yield
          ELSE i.confirmed_yield_snapshot
        END,
        CASE WHEN public.strap_measure_is_meia_cana(v_recipe.measure_id) THEN 'meia cana' ELSE NULL END,
        false
      )$new$
  );

  v_def := replace(
    v_def,
    'p_finished_m, p_finished_m / v_yield, ''draft''',
    'p_finished_m, public.calculate_strap_base_napa_m(p_finished_m, v_yield, CASE WHEN public.strap_measure_is_meia_cana(v_recipe.measure_id) THEN ''meia cana'' ELSE NULL END, false), ''draft'''
  );

  v_def := replace(
    v_def,
    $old$planned_base_m = (planned_finished_m + p_finished_m) / CASE
        WHEN public.strap_measure_is_meia_cana(v_recipe.measure_id) THEN v_yield
        ELSE confirmed_yield_snapshot
      END$old$,
    $new$planned_base_m = public.calculate_strap_base_napa_m(
        planned_finished_m + p_finished_m,
        CASE
          WHEN public.strap_measure_is_meia_cana(v_recipe.measure_id) THEN v_yield
          ELSE confirmed_yield_snapshot
        END,
        CASE WHEN public.strap_measure_is_meia_cana(v_recipe.measure_id) THEN 'meia cana' ELSE NULL END,
        false
      )$new$
  );

  IF position('calculate_strap_base_napa_m' IN v_def) = 0 THEN
    RAISE EXCEPTION 'ensure_strap_production_contribution: nenhuma divisão de napa foi substituída';
  END IF;
  EXECUTE v_def;
END;
$patch_contrib$;

-- ---------------------------------------------------------------------------
-- 3. Ateliê: origem canônica, pedido fechado fora, rendimento da receita,
--    napa pela função única. Mesma assinatura de retorno.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.list_atelier_strap_shortages()
 RETURNS TABLE(
   sale_order_id uuid,
   order_number text,
   client_name text,
   product_id uuid,
   product_name text,
   group_id uuid,
   group_name text,
   origin text,
   color text,
   color_id uuid,
   napa_group_id uuid,
   napa_group_name text,
   needed_m numeric,
   reserved_m numeric,
   shortage_m numeric,
   in_progress_m numeric,
   to_produce_m numeric,
   yield_m_per_m numeric,
   labor_cost_per_m numeric,
   default_contractor_id uuid,
   default_contractor_name text,
   napa_product_id uuid,
   napa_product_name text,
   napa_stock_m numeric,
   napa_unit_price numeric,
   napa_supplier_name text,
   napa_in_purchase_m numeric,
   finished_sku text,
   finished_stock_m numeric,
   in_stock_m numeric,
   napa_required_m numeric,
   demand_ids uuid[],
   details jsonb
 )
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO ''
AS $fn$
  -- unificacao_motor_tiras_calcadista
  WITH open_demands AS (
    SELECT
      d.id AS demand_id,
      d.sale_order_id,
      so.order_number,
      coalesce(nullif(c.nome_fantasia, ''), c.razao_social) AS client_name,
      ts.name AS ficha,
      p.group_id,
      g.name AS group_name,
      CASE public.canonical_strap_measure_origin(
        coalesce(
          nullif(d.identity_snapshot #>> '{resolved,catalog,measure_id}', '')::uuid,
          nullif(d.identity_snapshot #>> '{resolved,measure_id}', '')::uuid,
          (
            SELECT map.measure_id
              FROM public.strap_hub_measure_group_map map
             WHERE map.strap_group_id = g.id
             ORDER BY map.measure_id
             LIMIT 1
          )
        )
      )
        WHEN 'fabrica' THEN 'fabrica'
        ELSE 'prestador'
      END AS origin,
      public.resolve_strap_canonical_color_id(coalesce(p.color, soi.color)) AS color_id,
      coalesce(
        nullif(cc.name, ''),
        nullif(p.color, ''),
        nullif(soi.color, ''),
        'SEM COR'
      ) AS color,
      coalesce(
        nullif(d.identity_snapshot #>> '{resolved,catalog,base_group_id}', '')::uuid,
        nullif(d.identity_snapshot #>> '{resolved,base_group_id}', '')::uuid,
        p.strap_base_group_id
      ) AS napa_group_id,
      p.id AS finished_product_id,
      p.name AS finished_name,
      p.sku AS finished_sku,
      coalesce(p.quantity, 0) AS finished_stock_m,
      greatest(coalesce(p.quantity, 0) - coalesce(p.reserved_stock, 0), 0) AS finished_available_m,
      d.gross_required_m,
      d.finished_stock_reserved_m,
      d.replenishment_required_m,
      -- Rendimento: receita confirmada primeiro; strap_group_napa_yields só se a receita não tiver valor.
      coalesce(
        nullif(r.confirmed_yield_m_per_m, 0),
        nullif(d.confirmed_yield_snapshot, 0)
      ) AS recipe_yield,
      g.strap_labor_cost_per_m,
      g.strap_default_contractor_id,
      coalesce(mos.open_m, 0) AS motor_open_m,
      mos.service_order_id,
      mos.service_order_number,
      coalesce(
        nullif(d.identity_snapshot #>> '{resolved,measure_name}', ''),
        g.name
      ) AS measure_label
    FROM public.sale_order_strap_demands d
    JOIN public.sale_orders so
      ON so.id = d.sale_order_id
     AND so.deleted_at IS NULL
     AND NOT public.is_closed_sale_order_status(so.status)
     AND so.status IS DISTINCT FROM 'Rascunho'
    JOIN public.sale_order_items soi ON soi.id = d.sale_order_item_id
    LEFT JOIN public.clients c ON c.id = so.client_id
    LEFT JOIN public.technical_sheets ts ON ts.id = soi.reference_id
    JOIN public.products p ON p.id = d.finished_product_id
    JOIN public.product_groups g ON g.id = p.group_id
    LEFT JOIN public.artisanal_strap_recipes r ON r.id = d.recipe_id
    LEFT JOIN public.canonical_colors cc
      ON cc.id = public.resolve_strap_canonical_color_id(coalesce(p.color, soi.color))
    LEFT JOIN LATERAL (
      SELECT
        coalesce(sum(coalesce(soi_os.meters, soi_os.quantity, 0)), 0) AS open_m,
        (array_agg(so_os.id ORDER BY so_os.created_at, so_os.id))[1] AS service_order_id,
        (array_agg(so_os.order_number ORDER BY so_os.created_at, so_os.id))[1] AS service_order_number
      FROM public.service_order_items soi_os
      JOIN public.service_orders so_os ON so_os.id = soi_os.service_order_id
      WHERE soi_os.sale_order_strap_demand_id = d.id
        AND so_os.service_order_domain = 'strap'
        AND so_os.archived_at IS NULL
        AND lower(btrim(coalesce(so_os.status, ''))) NOT IN ('cancelado', 'cancelada', 'cancelled')
        AND lower(btrim(coalesce(soi_os.line_status, ''))) NOT IN ('cancelado', 'cancelada', 'cancelled')
    ) mos ON true
   WHERE d.is_current
     AND d.source_mode = 'internal'
     AND d.status NOT IN ('cancelled', 'superseded', 'fulfilled')
     AND d.replenishment_required_m > 0
     AND coalesce(g.is_artisanal_strap, false)
     AND NOT public.is_ready_made_strap_group(g.id)
     AND public.is_approved_user()
  ), jobs AS (
    SELECT
      p.group_id,
      public.resolve_strap_canonical_color_id(p.color) AS color_id,
      sum(greatest(j.strap_m - j.received_m, 0)) AS in_progress_m
    FROM public.strap_atelier_jobs j
    JOIN public.products p ON p.id = j.product_id
    WHERE j.status IN ('aberto', 'recebido_parcial')
    GROUP BY 1, 2
  ), grouped AS (
    SELECT
      d.group_id,
      d.group_name,
      d.color_id,
      d.color,
      d.origin,
      d.napa_group_id,
      (array_agg(d.finished_product_id ORDER BY d.order_number, d.demand_id))[1] AS product_id,
      max(d.finished_name) AS product_name,
      max(d.finished_sku) AS finished_sku,
      max(d.finished_stock_m) AS finished_stock_m,
      max(d.finished_available_m) AS finished_available_m,
      round(sum(d.gross_required_m), 4) AS needed_m,
      round(sum(d.finished_stock_reserved_m), 4) AS reserved_m,
      round(greatest(sum(d.replenishment_required_m) - sum(d.motor_open_m), 0), 4) AS shortage_m,
      round(sum(d.motor_open_m), 4) AS motor_open_m,
      max(d.recipe_yield) AS yield_snap,
      max(d.measure_label) AS measure_label,
      max(d.strap_labor_cost_per_m) AS labor_cost_per_m,
      (array_agg(d.strap_default_contractor_id ORDER BY d.order_number, d.demand_id))[1] AS default_contractor_id,
      min(d.order_number) AS first_order,
      (array_agg(d.sale_order_id ORDER BY d.order_number, d.demand_id))[1] AS sale_order_id,
      (array_agg(d.order_number ORDER BY d.order_number, d.demand_id))[1] AS order_number,
      (array_agg(d.client_name ORDER BY d.order_number, d.demand_id))[1] AS client_name,
      array_agg(d.demand_id ORDER BY d.order_number, d.demand_id) AS demand_ids,
      jsonb_agg(
        jsonb_build_object(
          'sale_order_id', d.sale_order_id,
          'order_number', d.order_number,
          'client_name', d.client_name,
          'ficha', d.ficha,
          'demand_id', d.demand_id,
          'needed_m', d.gross_required_m,
          'shortage_m', greatest(d.replenishment_required_m - d.motor_open_m, 0),
          'motor_os_m', d.motor_open_m,
          'service_order_id', d.service_order_id,
          'service_order_number', d.service_order_number
        ) ORDER BY d.order_number, d.demand_id
      ) AS details
    FROM open_demands d
    GROUP BY d.group_id, d.group_name, d.color_id, d.color, d.origin, d.napa_group_id
  )
  SELECT
    g.sale_order_id,
    g.order_number,
    g.client_name,
    g.product_id,
    g.product_name,
    g.group_id,
    g.group_name,
    g.origin,
    g.color,
    g.color_id,
    g.napa_group_id,
    ng.name,
    g.needed_m,
    g.reserved_m,
    g.shortage_m,
    round(coalesce(j.in_progress_m, 0), 4),
    round(
      greatest(
        g.shortage_m
        - least(g.finished_available_m, g.shortage_m)
        - coalesce(j.in_progress_m, 0),
        0
      ),
      4
    ),
    coalesce(g.yield_snap, y.yield_m_per_m),
    g.labor_cost_per_m,
    g.default_contractor_id,
    ct.name,
    np.id,
    np.name,
    np.quantity,
    coalesce(nullif(np.purchase_price, 0), np.unit_price),
    sup.name,
    coalesce((
      SELECT round(sum(greatest(poi.quantity - coalesce(poi.received_quantity, 0), 0)), 4)
        FROM public.purchase_order_items poi
        JOIN public.purchase_orders po ON po.id = poi.purchase_order_id
       WHERE poi.product_id = np.id
         AND po.status NOT IN ('cancelled', 'received', 'canceled')
    ), 0),
    g.finished_sku,
    g.finished_stock_m,
    round(least(g.finished_available_m, g.shortage_m), 4),
    public.calculate_strap_base_napa_m(
      greatest(
        g.shortage_m
        - least(g.finished_available_m, g.shortage_m)
        - coalesce(j.in_progress_m, 0),
        0
      ),
      coalesce(g.yield_snap, y.yield_m_per_m),
      g.measure_label,
      false
    ),
    g.demand_ids,
    g.details
  FROM grouped g
  LEFT JOIN jobs j
    ON j.group_id = g.group_id AND j.color_id IS NOT DISTINCT FROM g.color_id
  LEFT JOIN public.product_groups ng ON ng.id = g.napa_group_id
  LEFT JOIN public.strap_group_napa_yields y
    ON y.strap_group_id = g.group_id AND y.napa_group_id = g.napa_group_id
  LEFT JOIN public.contractors ct ON ct.id = g.default_contractor_id
  LEFT JOIN public.products np
    ON np.id = private.resolve_napa_product_for_color(g.napa_group_id, g.color_id)
  LEFT JOIN public.suppliers sup ON sup.id = coalesce(np.supplier_id, np.preferred_supplier_id)
  ORDER BY g.color, ng.name, g.group_name, g.origin;
$fn$;

REVOKE ALL ON FUNCTION public.list_atelier_strap_shortages() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_atelier_strap_shortages() TO authenticated, service_role;

COMMENT ON FUNCTION public.list_atelier_strap_shortages() IS
  'unificacao_motor_tiras_calcadista: origem por canonical_strap_measure_origin; pedido fechado fora por is_closed_sale_order_status; rendimento da receita; napa por calculate_strap_base_napa_m.';

-- ---------------------------------------------------------------------------
-- 4. View operacional: aliases gross_required_m e shortage_m no fim,
--    sem mudar a ordem das colunas já existentes.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.v_strap_demands_operational
WITH (security_invoker = false)
AS
SELECT
  d.id,
  'sale_order'::text AS origin_type,
  d.sale_order_id,
  d.sale_order_item_id,
  d.technical_strap_line_id,
  d.strap_variant_id,
  d.recipe_id,
  d.base_product_id,
  d.finished_product_id,
  d.source_mode,
  d.gross_required_m AS required_m,
  d.fulfilled_m,
  d.finished_stock_reserved_m,
  d.committed_finished_inbound_m,
  d.replenishment_required_m,
  d.base_required_m,
  d.base_reserved_m,
  d.base_inbound_allocated_m,
  d.base_shortage_m,
  d.required_at AS needed_at,
  d.main_production_start,
  d.target_week,
  d.schedule_revision,
  d.billing_anchor,
  d.billing_year,
  d.billing_month,
  d.billing_fortnight,
  d.status,
  CASE
    WHEN d.gross_required_m - d.fulfilled_m - d.cancelled_m <= 0 THEN 'Normal'
    WHEN current_date > d.strap_deadline THEN 'Urgente'
    WHEN current_date > d.strap_start THEN 'Atrasada'
    ELSE 'Normal'
  END AS criticality,
  so.order_number AS origin_label,
  d.correlation_id,
  d.created_at,
  d.updated_at,
  d.gross_required_m,
  d.replenishment_required_m AS shortage_m
FROM public.sale_order_strap_demands d
JOIN public.sale_orders so ON so.id = d.sale_order_id
WHERE d.is_current
  AND public.is_approved_user()
  AND so.deleted_at IS NULL
  AND NOT public.is_closed_sale_order_status(so.status)
UNION ALL
SELECT
  f.id,
  'stock_floor'::text,
  NULL::uuid,
  NULL::uuid,
  NULL::uuid,
  f.strap_variant_id,
  f.recipe_id,
  f.base_product_id,
  f.finished_product_id,
  f.source_mode,
  f.required_m,
  f.fulfilled_m,
  0::numeric,
  f.committed_finished_inbound_m,
  f.replenishment_required_m,
  f.base_required_m,
  f.base_reserved_m,
  f.base_inbound_allocated_m,
  f.base_shortage_m,
  f.needed_at,
  NULL::date,
  date_trunc('week', f.needed_at)::date,
  f.schedule_revision,
  f.billing_anchor,
  f.billing_year,
  f.billing_month,
  f.billing_fortnight,
  f.status,
  CASE
    WHEN f.required_m - f.fulfilled_m <= 0 THEN 'Normal'
    WHEN current_date > f.needed_at THEN 'Urgente'
    ELSE 'Normal'
  END,
  'Reposicao de estoque minimo'::text,
  f.correlation_id,
  f.created_at,
  f.updated_at,
  f.required_m,
  f.replenishment_required_m
FROM public.strap_stock_floor_contributions f
WHERE f.is_current AND public.is_approved_user();

COMMENT ON VIEW public.v_strap_demands_operational IS
  'Demandas operacionais de tira: PV vivo + reposição. Expõe gross_required_m, shortage_m, base_required_m e base_shortage_m.';

REVOKE ALL ON TABLE public.v_strap_demands_operational FROM PUBLIC;
REVOKE ALL ON TABLE public.v_strap_demands_operational FROM anon;
GRANT SELECT ON TABLE public.v_strap_demands_operational TO authenticated;
GRANT SELECT ON TABLE public.v_strap_demands_operational TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Caminhos legados de OS paralela: authenticated e anon não executam.
--    service_role permanece para manutenção interna.
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.generate_atelier_strap_service(uuid, uuid, numeric, uuid, uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_atelier_strap_service(uuid, uuid, numeric, uuid, uuid, numeric) TO service_role;

REVOKE ALL ON FUNCTION public.generate_atelier_strap_purchase_and_service(uuid, uuid, numeric, uuid, uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_atelier_strap_purchase_and_service(uuid, uuid, numeric, uuid, uuid, numeric) TO service_role;

COMMIT;
