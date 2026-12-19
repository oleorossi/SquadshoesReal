-- Auditoria 2 (19/12/2026): fonte única de tiras, origem canônica e OS idempotente.
-- Não cria tabela nova e não altera sequências nem chaves do motor.
-- Pedido faturado, cancelado ou apagado não gera demanda, OS nem OC.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Origem canônica: só overlock 5 mm é fábrica, salvo exceção registrada.
-- ---------------------------------------------------------------------------

ALTER TABLE public.artisanal_strap_measures
  ADD COLUMN IF NOT EXISTS origem_excecao text;

ALTER TABLE public.artisanal_strap_measures
  DROP CONSTRAINT IF EXISTS artisanal_strap_measures_origem_excecao_chk;

ALTER TABLE public.artisanal_strap_measures
  ADD CONSTRAINT artisanal_strap_measures_origem_excecao_chk
  CHECK (origem_excecao IS NULL OR origem_excecao IN ('fabrica', 'prestador', 'sku_acabado'));

COMMENT ON COLUMN public.artisanal_strap_measures.origem_excecao IS
  'Exceção explícita à regra canônica. NULL = segue a regra: só overlock 5 mm é fábrica; tira comprada pronta continua sku_acabado; as demais fabricadas vão ao prestador.';

CREATE OR REPLACE FUNCTION public.canonical_strap_measure_origin(p_measure_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_exception text;
  v_default text;
  v_type text;
  v_width numeric;
BEGIN
  SELECT m.origem_excecao, m.origem_padrao, public.normalize_strap_catalog_text(t.name), m.finished_width_mm
    INTO v_exception, v_default, v_type, v_width
    FROM public.artisanal_strap_measures m
    JOIN public.artisanal_strap_types t ON t.id = m.strap_type_id
   WHERE m.id = p_measure_id;

  IF NOT FOUND THEN
    RETURN 'prestador';
  END IF;

  IF v_exception IN ('fabrica', 'prestador', 'sku_acabado') THEN
    RETURN v_exception;
  END IF;

  IF v_default = 'sempre_sku_acabado' THEN
    RETURN 'sku_acabado';
  END IF;

  IF v_type = 'tira overlock' AND v_width = 5 THEN
    RETURN 'fabrica';
  END IF;

  RETURN 'prestador';
END;
$$;

REVOKE ALL ON FUNCTION public.canonical_strap_measure_origin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.canonical_strap_measure_origin(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.strap_line_effective_origem(p_line jsonb)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_measure uuid;
  v_canonical text;
  v_pv text;
BEGIN
  IF coalesce(nullif(p_line ->> 'identity_basis', ''), 'reference_base') = 'finished_product_group' THEN
    RETURN 'sku_acabado';
  END IF;

  BEGIN
    v_measure := nullif(p_line ->> 'measure_id', '')::uuid;
  EXCEPTION WHEN OTHERS THEN
    v_measure := NULL;
  END;

  v_canonical := public.canonical_strap_measure_origin(v_measure);
  v_pv := nullif(p_line ->> 'pv_origem', '');

  -- Comprar pronto explícito só vale quando a medida canônica também é SKU acabado.
  IF v_pv = 'sku_acabado' AND v_canonical = 'sku_acabado' THEN
    RETURN 'sku_acabado';
  END IF;

  -- pv_origem não manda chata 8 mm nem outra tira fabricada para a fábrica.
  -- A única fábrica é a origem canônica (overlock 5 mm, ou exceção registrada).
  RETURN v_canonical;
END;
$$;

REVOKE ALL ON FUNCTION public.strap_line_effective_origem(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.strap_line_effective_origem(jsonb) TO authenticated, service_role;

-- Catálogo: medidas fabricadas que não são overlock 5 mm deixam de escolher no PV.
UPDATE public.artisanal_strap_measures m
   SET origem_padrao = CASE public.canonical_strap_measure_origin(m.id)
         WHEN 'fabrica' THEN 'sempre_fabrica'
         WHEN 'sku_acabado' THEN 'sempre_sku_acabado'
         ELSE 'sempre_prestador'
       END,
       updated_at = now()
 WHERE m.origem_excecao IS NULL
   AND m.origem_padrao IS DISTINCT FROM CASE public.canonical_strap_measure_origin(m.id)
         WHEN 'fabrica' THEN 'sempre_fabrica'
         WHEN 'sku_acabado' THEN 'sempre_sku_acabado'
         ELSE 'sempre_prestador'
       END;

UPDATE public.product_groups g
   SET strap_origin = CASE
         WHEN g.strap_origin = 'comprar_pronto' THEN 'comprar_pronto'
         WHEN public.normalize_strap_catalog_text(g.name) LIKE '%overlock%5%'
           OR g.name = 'TIRA OVERLOCK 5MM' THEN 'fabrica'
         WHEN g.is_artisanal_strap THEN 'prestador'
         ELSE g.strap_origin
       END,
       updated_at = now()
 WHERE g.strap_origin IS NOT NULL
   AND g.strap_origin IS DISTINCT FROM CASE
         WHEN g.strap_origin = 'comprar_pronto' THEN 'comprar_pronto'
         WHEN g.name = 'TIRA OVERLOCK 5MM' THEN 'fabrica'
         WHEN g.is_artisanal_strap THEN 'prestador'
         ELSE g.strap_origin
       END;

-- Receitas vigentes: overlock 5 mm na fábrica; demais fabricadas no prestador.
-- Não inventa prestador. Usa o do grupo, ou o já gravado na receita.
UPDATE public.artisanal_strap_recipes r
   SET executor_type = 'factory',
       default_contractor_id = NULL,
       updated_at = now()
  FROM public.artisanal_strap_measures m
  JOIN public.artisanal_strap_types t ON t.id = m.strap_type_id
 WHERE r.measure_id = m.id
   AND r.status = 'approved'
   AND public.canonical_strap_measure_origin(m.id) = 'fabrica'
   AND (r.executor_type IS DISTINCT FROM 'factory' OR r.default_contractor_id IS NOT NULL);

UPDATE public.artisanal_strap_recipes r
   SET executor_type = 'contractor',
       default_contractor_id = coalesce(
         r.default_contractor_id,
         g.strap_default_contractor_id,
         (
           SELECT r2.default_contractor_id
             FROM public.artisanal_strap_recipes r2
            WHERE r2.measure_id = r.measure_id
              AND r2.status = 'approved'
              AND r2.default_contractor_id IS NOT NULL
            ORDER BY r2.updated_at DESC NULLS LAST
            LIMIT 1
         )
       ),
       updated_at = now()
  FROM public.artisanal_strap_measures m
  LEFT JOIN public.strap_hub_measure_group_map map ON map.measure_id = m.id
  LEFT JOIN public.product_groups g ON g.id = map.strap_group_id
 WHERE r.measure_id = m.id
   AND r.status = 'approved'
   AND public.canonical_strap_measure_origin(m.id) = 'prestador'
   AND r.executor_type IS DISTINCT FROM 'contractor';

CREATE OR REPLACE FUNCTION public.tg_canonical_strap_recipe_origin()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_origin text;
BEGIN
  v_origin := public.canonical_strap_measure_origin(NEW.measure_id);
  IF v_origin = 'fabrica' THEN
    NEW.executor_type := 'factory';
    NEW.default_contractor_id := NULL;
  ELSIF v_origin = 'prestador' THEN
    NEW.executor_type := 'contractor';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_canonical_strap_recipe_origin ON public.artisanal_strap_recipes;
CREATE TRIGGER trg_canonical_strap_recipe_origin
  BEFORE INSERT OR UPDATE OF executor_type, measure_id, default_contractor_id
  ON public.artisanal_strap_recipes
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_canonical_strap_recipe_origin();

REVOKE ALL ON FUNCTION public.tg_canonical_strap_recipe_origin() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Necessidade do item lê sale_order_strap_demands.
--    Rascunho sem demanda corrente ainda usa o cálculo de prévia.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.sale_order_item_strap_needs(p_sale_order_item_id uuid)
RETURNS TABLE(
  product_id uuid,
  product_name text,
  color text,
  group_id uuid,
  required_m numeric,
  resolved boolean,
  base_product_id uuid,
  base_required_m numeric,
  source_mode text,
  origem text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_item public.sale_order_items%ROWTYPE;
  v_so public.sale_orders%ROWTYPE;
  v_has_demand boolean;
BEGIN
  SELECT * INTO v_item FROM public.sale_order_items WHERE id = p_sale_order_item_id;
  IF NOT FOUND OR v_item.production_excluded_at IS NOT NULL THEN
    RETURN;
  END IF;

  SELECT * INTO v_so FROM public.sale_orders WHERE id = v_item.sale_order_id;
  IF NOT FOUND
     OR v_so.deleted_at IS NOT NULL
     OR public.is_closed_sale_order_status(v_so.status) THEN
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM public.sale_order_strap_demands d
     WHERE d.sale_order_item_id = p_sale_order_item_id
       AND d.is_current
       AND d.status NOT IN ('cancelled', 'superseded')
  ) INTO v_has_demand;

  IF v_has_demand THEN
    RETURN QUERY
    SELECT
      d.finished_product_id,
      coalesce(fp.name, d.identity_snapshot -> 'resolved' ->> 'strap_product_name', 'Tira'),
      coalesce(d.identity_snapshot -> 'resolved' ->> 'strap_color_name', fp.color, ''),
      fp.group_id,
      d.gross_required_m,
      d.finished_product_id IS NOT NULL,
      d.base_product_id,
      d.base_required_m,
      d.source_mode,
      CASE
        WHEN d.source_mode = 'buy_ready' THEN 'sku_acabado'
        ELSE public.canonical_strap_measure_origin(
          nullif(d.identity_snapshot -> 'resolved' -> 'catalog' ->> 'measure_id', '')::uuid
        )
      END
    FROM public.sale_order_strap_demands d
    LEFT JOIN public.products fp ON fp.id = d.finished_product_id
    WHERE d.sale_order_item_id = p_sale_order_item_id
      AND d.is_current
      AND d.status NOT IN ('cancelled', 'superseded')
      AND coalesce(d.gross_required_m, 0) > 0;
    RETURN;
  END IF;

  -- Prévia de rascunho: ainda não há demanda materializada.
  RETURN QUERY
  SELECT
    sn.product_id,
    sn.product_name,
    sn.color,
    sn.group_id,
    sn.required_m,
    sn.resolved,
    NULL::uuid,
    NULL::numeric,
    NULL::text,
    NULL::text
  FROM public.order_strap_needs(v_item.strap_colors, v_item.quantity::numeric, v_item.grade) sn;
END;
$$;

REVOKE ALL ON FUNCTION public.sale_order_item_strap_needs(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sale_order_item_strap_needs(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.sale_order_item_strap_needs(uuid) IS
  'Necessidade de tira do item. Com demanda corrente, metragem, SKU e napa-base saem de sale_order_strap_demands. Pedido fechado ou apagado não devolve linha.';

DO $patch_wave$
DECLARE
  v_def text;
BEGIN
  v_def := pg_get_functiondef('public.get_wave_material_needs_core(uuid[],date,boolean)'::regprocedure);
  IF position('sale_order_item_strap_needs(soi.id)' IN v_def) = 0 THEN
    v_def := replace(
      v_def,
      'CROSS JOIN LATERAL public.order_strap_needs(soi.strap_colors, soi.quantity::numeric, soi.grade) sn',
      'CROSS JOIN LATERAL public.sale_order_item_strap_needs(soi.id) sn'
    );
    IF position('sale_order_item_strap_needs(soi.id)' IN v_def) = 0 THEN
      RAISE EXCEPTION 'get_wave_material_needs_core: chamada legada de order_strap_needs não encontrada';
    END IF;
    EXECUTE v_def;
  END IF;
END;
$patch_wave$;

DO $patch_mrp$
DECLARE
  v_def text;
BEGIN
  v_def := pg_get_functiondef('public.fn_projected_demand()'::regprocedure);
  IF position('sale_order_item_strap_needs(soi.id)' IN v_def) = 0 THEN
    v_def := replace(
      v_def,
      'CROSS JOIN LATERAL public.order_strap_needs(soi.strap_colors, soi.quantity::numeric, soi.grade) sn',
      'CROSS JOIN LATERAL public.sale_order_item_strap_needs(soi.id) sn'
    );
    IF position('sale_order_item_strap_needs(soi.id)' IN v_def) = 0 THEN
      RAISE EXCEPTION 'fn_projected_demand: chamada legada de order_strap_needs não encontrada';
    END IF;
    EXECUTE v_def;
  END IF;
END;
$patch_mrp$;

DO $patch_cost$
DECLARE
  v_def text;
BEGIN
  v_def := pg_get_functiondef('public.calculate_order_cost_item(uuid,boolean)'::regprocedure);
  IF position('sale_order_item_strap_needs(p_sale_order_item_id)' IN v_def) = 0 THEN
    v_def := replace(
      v_def,
      'FROM public.order_strap_needs(v_strap_colors, v_qty, v_grade) sn',
      'FROM public.sale_order_item_strap_needs(p_sale_order_item_id) sn'
    );
    IF position('sale_order_item_strap_needs(p_sale_order_item_id)' IN v_def) = 0 THEN
      RAISE EXCEPTION 'calculate_order_cost_item: chamada legada de order_strap_needs não encontrada';
    END IF;
    EXECUTE v_def;
  END IF;
END;
$patch_cost$;

DO $patch_consume$
DECLARE
  v_def text;
BEGIN
  v_def := pg_get_functiondef('public.record_order_consumption(uuid,text)'::regprocedure);
  IF position('sale_order_item_strap_needs(v_o.sale_order_item_id)' IN v_def) = 0 THEN
    v_def := replace(
      v_def,
      E'FROM public.order_strap_needs(v_strap_colors, COALESCE(v_o.quantity, 0),\n             COALESCE(v_grade_efetiva, v_o.grade)) sn',
      'FROM public.sale_order_item_strap_needs(v_o.sale_order_item_id) sn'
    );
    IF position('sale_order_item_strap_needs(v_o.sale_order_item_id)' IN v_def) = 0 THEN
      RAISE EXCEPTION 'record_order_consumption: chamada legada de order_strap_needs não encontrada';
    END IF;
    EXECUTE v_def;
  END IF;
END;
$patch_consume$;

DO $patch_resolve$
DECLARE
  v_def text;
BEGIN
  v_def := pg_get_functiondef('public.resolve_strap_stock_lines(uuid,uuid,jsonb,numeric,jsonb)'::regprocedure);
  IF position('sale_order_item_strap_needs(p_sale_order_item_id)' IN v_def) = 0 THEN
    v_def := replace(
      v_def,
      'SELECT * FROM public.order_strap_needs(p_strap_colors, p_order_quantity, p_order_grade)',
      'SELECT product_id, product_name, color, group_id, required_m, resolved FROM public.sale_order_item_strap_needs(p_sale_order_item_id)'
    );
    IF position('sale_order_item_strap_needs(p_sale_order_item_id)' IN v_def) = 0 THEN
      RAISE EXCEPTION 'resolve_strap_stock_lines: chamada legada de order_strap_needs não encontrada';
    END IF;
    EXECUTE v_def;
  END IF;
END;
$patch_resolve$;

DO $patch_debit$
DECLARE
  v_def text;
BEGIN
  v_def := pg_get_functiondef('public.debit_consistency_report(date,date,boolean)'::regprocedure);
  IF position('sale_order_item_strap_needs(ops.sale_order_item_id)' IN v_def) = 0 THEN
    v_def := replace(
      v_def,
      'SELECT o.id, o.order_number, o.status, o.reference_id, o.quantity, o.color, o.grade,',
      'SELECT o.id, o.sale_order_item_id, o.order_number, o.status, o.reference_id, o.quantity, o.color, o.grade,'
    );
    v_def := replace(
      v_def,
      'LATERAL public.order_strap_needs(ops.strap_colors, COALESCE(ops.quantity, 0), ops.grade_efetiva) sn',
      'LATERAL public.sale_order_item_strap_needs(ops.sale_order_item_id) sn'
    );
    IF position('sale_order_item_strap_needs(ops.sale_order_item_id)' IN v_def) = 0 THEN
      RAISE EXCEPTION 'debit_consistency_report: chamada legada de order_strap_needs não encontrada';
    END IF;
    EXECUTE v_def;
  END IF;
END;
$patch_debit$;

-- ---------------------------------------------------------------------------
-- 3. Virada de dia não recria demanda nem linha de OS quando só a agenda mudou.
-- ---------------------------------------------------------------------------

DO $patch_job$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := pg_get_functiondef('public.process_strap_demand_job(uuid,text)'::regprocedure);
  IF position('auditoria2_os_idempotente' IN v_def) > 0 THEN
    RETURN;
  END IF;

  v_old := $old$
        IF v_existing.id IS NOT NULL
           AND v_existing.source_mode IS NOT DISTINCT FROM v_source_mode
           AND v_existing.strap_variant_id IS NOT DISTINCT FROM v_variant_id
           AND v_existing.finished_product_id IS NOT DISTINCT FROM v_finished_product_id
           AND abs(coalesce(v_existing.gross_required_m, 0) - coalesce(v_gross, 0)) < 0.0001
           AND v_existing.required_at IS NOT DISTINCT FROM v_week.window_end
           AND v_existing.strap_start IS NOT DISTINCT FROM v_week.window_start
           AND v_existing.strap_deadline IS NOT DISTINCT FROM v_week.window_end
           AND v_existing.main_production_start IS NOT DISTINCT FROM v_main_start THEN
          CONTINUE;
        END IF;
        IF v_existing.id IS NOT NULL AND v_existing.payload_hash=v_line_hash THEN
          CONTINUE;
        END IF;
$old$;

  v_new := $new$
        -- auditoria2_os_idempotente: quantidade, material, receita e origem
        -- iguais mantêm a demanda e a linha da OS. A virada de dia só atualiza
        -- a agenda na própria linha corrente.
        IF v_existing.id IS NOT NULL
           AND v_existing.source_mode IS NOT DISTINCT FROM v_source_mode
           AND v_existing.strap_variant_id IS NOT DISTINCT FROM v_variant_id
           AND v_existing.finished_product_id IS NOT DISTINCT FROM v_finished_product_id
           AND v_existing.base_product_id IS NOT DISTINCT FROM v_base_product_id
           AND v_existing.recipe_id IS NOT DISTINCT FROM v_recipe_id
           AND abs(coalesce(v_existing.gross_required_m, 0) - coalesce(v_gross, 0)) < 0.0001 THEN
          UPDATE public.sale_order_strap_demands SET
            required_at = v_week.window_end,
            main_production_start = v_main_start,
            strap_start = v_week.window_start,
            strap_deadline = v_week.window_end,
            target_week = v_week.target_week,
            schedule_revision = v_job.schedule_revision,
            billing_anchor = (v_job.payload->>'billing_anchor')::date,
            billing_year = (v_job.payload->>'billing_year')::integer,
            billing_month = (v_job.payload->>'billing_month')::integer,
            billing_fortnight = (v_job.payload->>'billing_fortnight')::smallint,
            payload_hash = v_line_hash,
            correlation_id = v_job.correlation_id
          WHERE id = v_existing.id
            AND (
              required_at IS DISTINCT FROM v_week.window_end
              OR main_production_start IS DISTINCT FROM v_main_start
              OR strap_start IS DISTINCT FROM v_week.window_start
              OR strap_deadline IS DISTINCT FROM v_week.window_end
              OR schedule_revision IS DISTINCT FROM v_job.schedule_revision
              OR payload_hash IS DISTINCT FROM v_line_hash
            );
          CONTINUE;
        END IF;
$new$;

  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'process_strap_demand_job: bloco de igualdade diária não encontrado';
  END IF;
  v_def := replace(v_def, v_old, v_new);
  EXECUTE v_def;
END;
$patch_job$;

COMMIT;
