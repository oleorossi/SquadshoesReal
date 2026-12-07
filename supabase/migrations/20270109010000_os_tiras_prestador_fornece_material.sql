-- 20270109010000_os_tiras_prestador_fornece_material.sql
-- Idempotente: ADD COLUMN IF NOT EXISTS, CREATE TABLE IF NOT EXISTS, CREATE OR REPLACE.
-- NÃO altera OCs/OS existentes (OC-01510, OC-01528, OC-01534, OS-00433, OS-00440
-- e qualquer outra já gravada). NÃO liga strap_supplies_material em prestador
-- nenhum. NÃO mexe em auto_motor_enabled, urgent_release_without_material,
-- FP-00001, pv_number_seq, OC-01396, PV-00249, PV-00251, LOTE-00004.
--
-- Modo novo (quando o cadastro do prestador marcar strap_supplies_material):
--   a OS nasce com linha de mão de obra + linha de material (metros de napa ×
--   preço/m), e a demanda de napa deixa de entrar na OC agrupada.
-- Preço do material: cadastro contractor_strap_material_prices; se ainda não
-- houver, usa provisoriamente purchase_price ou unit_price da napa.
--
-- Marcador: os_tiras_prestador_fornece_material_20270109010000

-- ---------------------------------------------------------------------------
-- 1) Colunas e cadastro de preço do material por prestador
-- ---------------------------------------------------------------------------
ALTER TABLE public.contractors
  ADD COLUMN IF NOT EXISTS strap_supplies_material boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.contractors.strap_supplies_material IS
  'os_tiras_prestador_fornece_material_20270109010000: quando true, o prestador compra a napa e cobra na OS (material + mão de obra); a napa não entra na OC agrupada nem no estoque da fábrica. Padrão false (napa da empresa, como hoje).';

ALTER TABLE public.service_orders
  ADD COLUMN IF NOT EXISTS strap_material_supply_mode text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'service_orders_strap_material_supply_mode_chk'
  ) THEN
    ALTER TABLE public.service_orders
      ADD CONSTRAINT service_orders_strap_material_supply_mode_chk
      CHECK (strap_material_supply_mode IS NULL
          OR strap_material_supply_mode IN ('company', 'contractor'));
  END IF;
END $$;

COMMENT ON COLUMN public.service_orders.strap_material_supply_mode IS
  'Snapshot na criação da OS de tira: company = napa da empresa (remessa); contractor = prestador fornece material. NULL nas OS já existentes = company (não reescrever).';

ALTER TABLE public.service_order_items
  ADD COLUMN IF NOT EXISTS line_kind text NOT NULL DEFAULT 'labor';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'service_order_items_line_kind_chk'
  ) THEN
    ALTER TABLE public.service_order_items
      ADD CONSTRAINT service_order_items_line_kind_chk
      CHECK (line_kind IN ('labor', 'material'));
  END IF;
END $$;

COMMENT ON COLUMN public.service_order_items.line_kind IS
  'labor = mão de obra da tira (metros acabados); material = napa cobrada pelo prestador (metros de base). Linhas antigas = labor.';

ALTER TABLE public.strap_service_order_financial_snapshots
  ADD COLUMN IF NOT EXISTS material_unit_price_snapshot numeric(24,9),
  ADD COLUMN IF NOT EXISTS planned_base_m numeric(24,9),
  ADD COLUMN IF NOT EXISTS material_total_snapshot numeric(24,9),
  ADD COLUMN IF NOT EXISTS material_price_provisional boolean;

CREATE TABLE IF NOT EXISTS public.contractor_strap_material_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contractor_id uuid NOT NULL REFERENCES public.contractors(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id),
  price_per_m numeric(24,9) NOT NULL CHECK (price_per_m > 0),
  valid_from date NOT NULL DEFAULT CURRENT_DATE,
  valid_to date,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT contractor_strap_material_prices_dates_chk
    CHECK (valid_to IS NULL OR valid_to >= valid_from)
);

CREATE UNIQUE INDEX IF NOT EXISTS contractor_strap_material_prices_uq
  ON public.contractor_strap_material_prices (contractor_id, product_id, valid_from);

COMMENT ON TABLE public.contractor_strap_material_prices IS
  'Preço da napa cobrado pelo prestador (R$/m) quando ele fornece o material na OS de tiras.';

ALTER TABLE public.contractor_strap_material_prices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS contractor_strap_material_prices_select ON public.contractor_strap_material_prices;
CREATE POLICY contractor_strap_material_prices_select
  ON public.contractor_strap_material_prices
  FOR SELECT TO authenticated
  USING ((SELECT public.is_approved_user()));

DROP POLICY IF EXISTS contractor_strap_material_prices_write ON public.contractor_strap_material_prices;
CREATE POLICY contractor_strap_material_prices_write
  ON public.contractor_strap_material_prices
  FOR ALL TO authenticated
  USING ((SELECT public.user_has_any_role(ARRAY['admin', 'gerente'])))
  WITH CHECK ((SELECT public.user_has_any_role(ARRAY['admin', 'gerente'])));

SELECT public.aplicar_bloqueio_operador_corte();

-- Índice único aberto: uma linha de mão de obra e uma de material por demanda.
DROP INDEX IF EXISTS public.service_order_items_open_strap_demand_uq;
CREATE UNIQUE INDEX service_order_items_open_strap_demand_uq
  ON public.service_order_items (sale_order_strap_demand_id, line_kind)
  WHERE sale_order_strap_demand_id IS NOT NULL
    AND line_status <> ALL (ARRAY['Entregue'::text, 'Cancelado'::text]);

DROP INDEX IF EXISTS public.service_order_items_open_strap_floor_uq;
CREATE UNIQUE INDEX service_order_items_open_strap_floor_uq
  ON public.service_order_items (strap_stock_floor_contribution_id, line_kind)
  WHERE strap_stock_floor_contribution_id IS NOT NULL
    AND line_status <> ALL (ARRAY['Entregue'::text, 'Cancelado'::text]);

-- ---------------------------------------------------------------------------
-- 2) Funções auxiliares
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.strap_contractor_supplies_material(p_contractor_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT coalesce((
    SELECT c.strap_supplies_material
      FROM public.contractors c
     WHERE c.id = p_contractor_id
  ), false);
$function$;

CREATE OR REPLACE FUNCTION public.strap_demand_contractor_supplies_material(p_demand_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT coalesce((
    SELECT c.strap_supplies_material
      FROM public.sale_order_strap_demands d
      JOIN public.artisanal_strap_recipes r ON r.id = d.recipe_id
      JOIN public.contractors c ON c.id = r.default_contractor_id
     WHERE d.id = p_demand_id
       AND r.executor_type = 'contractor'
  ), false);
$function$;

CREATE OR REPLACE FUNCTION public.strap_os_uses_contractor_material(p_service_order_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT coalesce((
    SELECT so.strap_material_supply_mode = 'contractor'
      FROM public.service_orders so
     WHERE so.id = p_service_order_id
  ), false);
$function$;

CREATE OR REPLACE FUNCTION public.strap_os_item_skips_napa_remessa(p_service_order_item_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT public.strap_os_uses_contractor_material((
    SELECT i.service_order_id
      FROM public.service_order_items i
     WHERE i.id = p_service_order_item_id
  ));
$function$;

CREATE OR REPLACE FUNCTION public.strap_os_material_unit_price(
  p_contractor_id uuid,
  p_product_id uuid,
  OUT price numeric,
  OUT provisional boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_catalog numeric;
  v_fallback numeric;
BEGIN
  SELECT p.price_per_m INTO v_catalog
    FROM public.contractor_strap_material_prices p
   WHERE p.contractor_id = p_contractor_id
     AND p.product_id = p_product_id
     AND p.valid_from <= CURRENT_DATE
     AND (p.valid_to IS NULL OR p.valid_to >= CURRENT_DATE)
   ORDER BY p.valid_from DESC, p.created_at DESC
   LIMIT 1;
  IF v_catalog IS NOT NULL THEN
    price := v_catalog;
    provisional := false;
    RETURN;
  END IF;
  SELECT coalesce(nullif(pr.purchase_price, 0), nullif(pr.unit_price, 0), 0)
    INTO v_fallback
    FROM public.products pr
   WHERE pr.id = p_product_id;
  price := coalesce(v_fallback, 0);
  provisional := true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.refresh_strap_service_order_totals(p_service_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_total numeric;
BEGIN
  IF p_service_order_id IS NULL THEN
    RETURN;
  END IF;
  SELECT coalesce(sum(i.total_value), 0) INTO v_total
    FROM public.service_order_items i
   WHERE i.service_order_id = p_service_order_id
     AND i.line_status IS DISTINCT FROM 'Cancelado';
  UPDATE public.service_orders
     SET total_value = v_total, updated_at = now()
   WHERE id = p_service_order_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sync_strap_os_material_line(p_labor_item_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_labor public.service_order_items%ROWTYPE;
  v_os public.service_orders%ROWTYPE;
  v_price numeric;
  v_provisional boolean;
  v_base_m numeric;
  v_napa public.products%ROWTYPE;
  v_material_id uuid;
  v_key text;
BEGIN
  PERFORM set_config('app.strap_engine_write', '1', true);
  SELECT * INTO v_labor FROM public.service_order_items WHERE id = p_labor_item_id;
  IF NOT FOUND OR coalesce(v_labor.line_kind, 'labor') IS DISTINCT FROM 'labor' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_os FROM public.service_orders WHERE id = v_labor.service_order_id;
  IF NOT public.strap_os_uses_contractor_material(v_os.id) THEN
    RETURN NULL;
  END IF;
  IF v_labor.line_status = 'Cancelado' OR v_labor.base_product_id IS NULL THEN
    RETURN NULL;
  END IF;
  IF coalesce(v_labor.confirmed_yield_snapshot, 0) <= 0 THEN
    RAISE EXCEPTION 'Linha de material exige rendimento confirmado na linha de mão de obra';
  END IF;
  v_base_m := round(v_labor.meters / v_labor.confirmed_yield_snapshot, 9);
  SELECT * INTO v_napa FROM public.products WHERE id = v_labor.base_product_id;
  SELECT p.price, p.provisional
    INTO v_price, v_provisional
    FROM public.strap_os_material_unit_price(v_os.contractor_id, v_labor.base_product_id) p;
  v_key := regexp_replace(coalesce(v_labor.source_item_key, ''), '^strap:', 'strap-material:');
  IF v_key = '' OR v_key = v_labor.source_item_key THEN
    v_key := format('strap-material:%s', v_labor.id);
  END IF;

  SELECT i.id INTO v_material_id
    FROM public.service_order_items i
   WHERE i.service_order_id = v_os.id
     AND i.line_kind = 'material'
     AND i.line_status IS DISTINCT FROM 'Cancelado'
     AND (
       (v_labor.sale_order_strap_demand_id IS NOT NULL
        AND i.sale_order_strap_demand_id = v_labor.sale_order_strap_demand_id)
       OR (v_labor.strap_stock_floor_contribution_id IS NOT NULL
        AND i.strap_stock_floor_contribution_id = v_labor.strap_stock_floor_contribution_id)
     )
   FOR UPDATE;

  IF v_material_id IS NULL THEN
    INSERT INTO public.service_order_items (
      service_order_id, sale_order_id, material_name, description, color,
      quantity, unit, meters, unit_price, total_value, line_status, source_item_key,
      strap_variant_id, strap_recipe_id,
      sale_order_strap_demand_id, strap_stock_floor_contribution_id,
      base_product_id, finished_product_id, recipe_version_snapshot,
      confirmed_yield_snapshot, line_kind
    ) VALUES (
      v_os.id, v_labor.sale_order_id,
      v_napa.name,
      format('Material (napa do prestador)%s',
        CASE WHEN v_provisional THEN ' — preço provisório (cadastro da fábrica)' ELSE '' END),
      v_napa.color,
      v_base_m, 'm', v_base_m,
      v_price, round(v_base_m * v_price, 6),
      'Pendente', v_key,
      v_labor.strap_variant_id, v_labor.strap_recipe_id,
      v_labor.sale_order_strap_demand_id, v_labor.strap_stock_floor_contribution_id,
      v_labor.base_product_id, v_labor.finished_product_id,
      v_labor.recipe_version_snapshot, v_labor.confirmed_yield_snapshot,
      'material'
    ) RETURNING id INTO v_material_id;
  ELSE
    UPDATE public.service_order_items SET
      material_name = v_napa.name,
      description = format('Material (napa do prestador)%s',
        CASE WHEN v_provisional THEN ' — preço provisório (cadastro da fábrica)' ELSE '' END),
      color = v_napa.color,
      quantity = v_base_m,
      meters = v_base_m,
      unit_price = v_price,
      total_value = round(v_base_m * v_price, 6),
      source_item_key = v_key,
      updated_at = now()
     WHERE id = v_material_id
       AND sent_at IS NULL;
  END IF;

  UPDATE public.strap_service_order_financial_snapshots SET
    planned_base_m = v_base_m,
    material_unit_price_snapshot = v_price,
    material_total_snapshot = round(v_base_m * v_price, 6),
    material_price_provisional = v_provisional,
    updated_at = now()
   WHERE service_order_item_id = v_labor.id;

  RETURN v_material_id;
END;
$function$;

-- Prévia somente leitura: como ficaria a OS no modo prestador-fornece,
-- sem gravar nada. p_assume_external default true aplica aos prestadores
-- externos (não à FÁBRICA), mesmo com a flag ainda desligada.
CREATE OR REPLACE FUNCTION public.preview_contractor_supplied_strap_os(
  p_sale_order_id uuid,
  p_assume_external_contractors boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_pv text;
BEGIN
  IF p_sale_order_id IS NULL THEN
    RAISE EXCEPTION 'Pedido é obrigatório';
  END IF;
  SELECT so.order_number INTO v_pv FROM public.sale_orders so WHERE so.id = p_sale_order_id;
  IF v_pv IS NULL THEN
    RAISE EXCEPTION 'Pedido não encontrado';
  END IF;
  RETURN (
    WITH labor AS (
      SELECT so.id AS os_id, so.order_number AS os_number, c.id AS contractor_id, c.name AS prestador,
             c.strap_supplies_material AS flag_atual,
             soi.id AS labor_item_id, soi.line_status, soi.meters AS finished_m,
             soi.unit_price AS labor_price, soi.total_value AS labor_total,
             soi.confirmed_yield_snapshot AS yield, soi.base_product_id,
             bp.name AS napa, bp.color AS napa_color,
             t.name AS tipo, m.display_name AS medida,
             r.executor_type,
             (r.executor_type = 'contractor'
              AND c.name IS DISTINCT FROM 'FÁBRICA'
              AND (c.strap_supplies_material OR p_assume_external_contractors)) AS applies
      FROM public.service_orders so
      JOIN public.contractors c ON c.id = so.contractor_id
      JOIN public.service_order_items soi ON soi.service_order_id = so.id
      LEFT JOIN public.products bp ON bp.id = soi.base_product_id
      LEFT JOIN public.artisanal_strap_variants v ON v.id = soi.strap_variant_id
      LEFT JOIN public.artisanal_strap_measures m ON m.id = v.measure_id
      LEFT JOIN public.artisanal_strap_types t ON t.id = m.strap_type_id
      LEFT JOIN public.artisanal_strap_recipes r ON r.id = soi.strap_recipe_id
      WHERE so.sale_order_id = p_sale_order_id
        AND so.service_order_domain = 'strap'
        AND coalesce(soi.line_kind, 'labor') = 'labor'
        AND soi.line_status IS DISTINCT FROM 'Cancelado'
    ),
    priced AS (
      SELECT l.*,
             CASE WHEN l.yield > 0 THEN round(l.finished_m / l.yield, 9) ELSE 0 END AS napa_m,
             pr.price AS napa_price,
             pr.provisional AS napa_price_provisional,
             CASE WHEN l.yield > 0 THEN round(round(l.finished_m / l.yield, 9) * pr.price, 6) ELSE 0 END AS material_total
        FROM labor l
        LEFT JOIN LATERAL public.strap_os_material_unit_price(l.contractor_id, l.base_product_id) pr ON true
    ),
    lines AS (
      SELECT jsonb_build_object(
               'os', os_number,
               'prestador', prestador,
               'flag_atual', flag_atual,
               'aplica_modo_novo', applies,
               'tipo', tipo,
               'medida', medida,
               'napa', napa,
               'napa_cor', napa_color,
               'mao_de_obra_m', finished_m,
               'mao_de_obra_preco_m', labor_price,
               'mao_de_obra_total', labor_total,
               'napa_m', napa_m,
               'napa_preco_m', napa_price,
               'napa_preco_provisorio', napa_price_provisional,
               'material_total', CASE WHEN applies THEN material_total ELSE 0 END,
               'total_linha', labor_total + CASE WHEN applies THEN material_total ELSE 0 END
             ) AS obj,
             os_number, prestador, applies, flag_atual,
             labor_total, CASE WHEN applies THEN material_total ELSE 0 END AS material_total
        FROM priced
    ),
    os_agg AS (
      SELECT os_number, prestador, bool_or(applies) AS aplica_modo_novo, bool_or(flag_atual) AS flag_atual,
             sum(labor_total) AS mao_de_obra_total,
             sum(material_total) AS material_total,
             sum(labor_total + material_total) AS total_os,
             jsonb_agg(obj) AS linhas
        FROM lines
       GROUP BY os_number, prestador
    )
    SELECT jsonb_build_object(
      'marker', 'os_tiras_prestador_fornece_material_20270109010000',
      'pedido', v_pv,
      'somente_leitura', true,
      'aviso', 'Prévia. Nada é gravado. OS/OC existentes permanecem como estão até o modo ser ligado e nascer uma OS nova.',
      'ordens', coalesce((SELECT jsonb_agg(to_jsonb(o) - 'linhas' || jsonb_build_object('linhas', o.linhas) ) FROM os_agg o), '[]'::jsonb)
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.strap_contractor_supplies_material(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.strap_demand_contractor_supplies_material(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.strap_os_uses_contractor_material(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.strap_os_item_skips_napa_remessa(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.strap_os_material_unit_price(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.refresh_strap_service_order_totals(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sync_strap_os_material_line(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.preview_contractor_supplied_strap_os(uuid, boolean) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.strap_contractor_supplies_material(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.strap_demand_contractor_supplies_material(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.strap_os_uses_contractor_material(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.strap_os_item_skips_napa_remessa(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.strap_os_material_unit_price(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.refresh_strap_service_order_totals(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sync_strap_os_material_line(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.preview_contractor_supplied_strap_os(uuid, boolean) TO authenticated, service_role;

COMMENT ON FUNCTION public.preview_contractor_supplied_strap_os(uuid, boolean) IS
  'os_tiras_prestador_fornece_material_20270109010000: prévia somente leitura da OS com material + mão de obra.';

-- ---------------------------------------------------------------------------
-- 3) Motor: OC deixa de nascer; OS ganha linha de material em OS novas
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.upsert_strap_purchase_contribution(p_sale_order_strap_demand_id uuid, p_stock_floor_contribution_id uuid, p_purchase_product_id uuid, p_required_quantity_stock_unit numeric, p_needed_at date, p_billing_anchor date, p_billing_year integer, p_billing_month integer, p_billing_fortnight smallint, p_correlation_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_product public.products%ROWTYPE;
  v_supplier public.suppliers%ROWTYPE;
  v_existing public.purchase_demand_contributions%ROWTYPE;
  v_source_type text;
  v_sale_order_id uuid;
  v_sale_order_item_id uuid;
  v_variant_id uuid;
  v_stock_unit text;
  v_purchase_unit text;
  v_rate numeric;
  v_moq numeric;
  v_multiple numeric;
  v_price numeric;
  v_terms jsonb;
  v_lead integer;
  v_prep integer;
  v_status text := 'proposed';
  v_reason text;
  v_provisional boolean;
  v_revision integer;
  v_payload jsonb;
  v_hash text;
  v_id uuid;
  v_before jsonb;
  v_after jsonb;
BEGIN
  IF num_nonnulls(p_sale_order_strap_demand_id, p_stock_floor_contribution_id) <> 1 THEN
    RAISE EXCEPTION 'Contribuicao de compra exige exatamente uma origem';
  END IF;
  IF coalesce(p_required_quantity_stock_unit, 0) < 0 THEN
    RAISE EXCEPTION 'Quantidade pre-netted nao pode ser negativa';
  END IF;

  SELECT * INTO v_product FROM public.products WHERE id = p_purchase_product_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Produto de compra nao encontrado'; END IF;

  IF p_sale_order_strap_demand_id IS NOT NULL THEN
    v_source_type := 'pv_automatico';
    SELECT d.sale_order_id, d.sale_order_item_id, d.strap_variant_id
      INTO v_sale_order_id, v_sale_order_item_id, v_variant_id
      FROM public.sale_order_strap_demands d
     WHERE d.id = p_sale_order_strap_demand_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Demanda de tira nao encontrada'; END IF;
  ELSE
    v_source_type := 'strap_stock_floor';
    SELECT f.strap_variant_id INTO v_variant_id
      FROM public.strap_stock_floor_contributions f
     WHERE f.id = p_stock_floor_contribution_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Contribuicao de piso nao encontrada'; END IF;
  END IF;

  -- os_tiras_prestador_fornece_material_20270109010000:
  -- se o prestador fornece a napa, não cria contribuição nova e não reescreve
  -- contribuição já existente (OCs atuais ficam intocadas).
  IF p_sale_order_strap_demand_id IS NOT NULL
     AND public.strap_demand_contractor_supplies_material(p_sale_order_strap_demand_id) THEN
    SELECT c.id INTO v_id
      FROM public.purchase_demand_contributions c
     WHERE c.sale_order_strap_demand_id = p_sale_order_strap_demand_id
       AND c.purchase_product_id = p_purchase_product_id
       AND c.status IN ('proposed','awaiting_approval','suspended')
     FOR UPDATE;
    RETURN v_id;
  END IF;

  v_stock_unit := coalesce(nullif(btrim(v_product.unit), ''), 'un');
  v_purchase_unit := nullif(btrim(v_product.purchase_unit), '');
  v_rate := coalesce(v_product.conversion_rate, CASE WHEN v_purchase_unit = v_stock_unit THEN 1 ELSE 0 END);
  v_moq := coalesce(v_product.min_order_quantity, 0);
  v_multiple := coalesce(v_product.purchase_multiple, 0);
  -- tira_base_preco_unit_price_20270107010000: preço de compra, senão preço cadastrado.
  v_price := coalesce(nullif(v_product.purchase_price, 0), nullif(v_product.unit_price, 0), 0);
  v_prep := coalesce(v_product.material_preparation_days, 2);

  IF v_product.supplier_id IS NOT NULL THEN
    SELECT * INTO v_supplier FROM public.suppliers
     WHERE id = v_product.supplier_id;
  END IF;
  -- Sem preço algum: OC provisória (draft) em vez de linha de OC aprovada com preço 0.
  v_provisional := v_supplier.id IS NULL OR v_price <= 0;
  IF v_supplier.lead_time_days IS NOT NULL AND v_supplier.lead_time_days < 0 THEN
    v_lead := 15;
    v_reason := 'Lead time negativo no fornecedor; corrija o cadastro';
  ELSE
    v_lead := coalesce(nullif(v_supplier.lead_time_days,0),15);
  END IF;
  v_terms:=coalesce(
    v_supplier.payment_terms_structured,
    public.normalize_strap_payment_terms(v_supplier.payment_terms)
  );

  IF v_reason IS NOT NULL THEN
    NULL;
  ELSIF v_stock_unit <> 'm' THEN
    v_reason := format('Unidade de estoque invalida para tira/napa: %s', v_stock_unit);
  ELSIF v_purchase_unit IS NULL THEN
    v_reason := 'Unidade de compra ausente';
  ELSIF v_rate <= 0 OR (v_purchase_unit = v_stock_unit AND v_rate <> 1) THEN
    v_reason := 'Conversao de compra invalida';
  ELSIF v_moq <= 0 THEN
    v_reason := 'Quantidade minima de compra ausente/invalida';
  ELSIF v_multiple <= 0 THEN
    v_reason := 'Multiplo/pacote de compra ausente/invalido';
  ELSIF v_price <= 0 THEN
    v_reason := 'Preco de compra ausente/invalido';
  ELSIF NOT public.is_valid_strap_payment_terms(v_terms) THEN
    v_reason := 'Condicao de pagamento vazia ou nao calculavel';
  ELSIF v_prep < 0 OR v_lead < 0 THEN
    v_reason := 'Lead time ou preparo invalido';
  END IF;
  -- Cadastro incompleto bloqueia aprovacao, mas nao equivale a rejeicao
  -- administrativa. Suspensao e sempre uma acao atomica sobre a OC inteira.

  SELECT * INTO v_existing
    FROM public.purchase_demand_contributions c
   WHERE c.purchase_product_id = p_purchase_product_id
     -- Deve espelhar o conjunto do indice unico de contribuicao aberta. Uma
     -- suspensao administrativa e uma fotografia preservada, nao permissao
     -- para inserir uma segunda contribuicao concorrente.
     AND c.status IN ('proposed','awaiting_approval','suspended')
     AND ((p_sale_order_strap_demand_id IS NOT NULL
       AND c.sale_order_strap_demand_id = p_sale_order_strap_demand_id)
       OR (p_stock_floor_contribution_id IS NOT NULL
       AND c.strap_stock_floor_contribution_id = p_stock_floor_contribution_id))
   FOR UPDATE;

  IF v_existing.id IS NOT NULL AND v_existing.status='suspended' THEN
    -- A demanda corrente continua sendo recalculada no PV, mas a fotografia
    -- comercial rejeitada pelo Administrador nao e reescrita nem duplicada.
    UPDATE public.purchase_demand_contributions
       SET correlation_id=p_correlation_id
     WHERE id=v_existing.id;
    RETURN v_existing.id;
  END IF;

  IF p_required_quantity_stock_unit = 0 THEN
    IF v_existing.id IS NOT NULL THEN
      v_before:=to_jsonb(v_existing);
      UPDATE public.purchase_demand_contributions
         SET status = 'cancelled', suspended_from_status = NULL,
             suspension_reason = 'Falta liquida zerada por reconciliacao'
       WHERE id = v_existing.id RETURNING to_jsonb(purchase_demand_contributions.*) INTO v_after;
      INSERT INTO public.artisanal_strap_operational_audit_log(
        entity_type,entity_id,action,before_data,after_data,reason,correlation_id,actor_id)
      VALUES('purchase_demand_contribution',v_existing.id,'cancel',v_before,v_after,
        'Falta liquida zerada por reconciliacao',p_correlation_id,auth.uid());
      RETURN v_existing.id;
    END IF;
    RETURN NULL;
  END IF;

  v_payload := jsonb_build_object(
    'source_type', v_source_type,
    'sale_order_strap_demand_id', p_sale_order_strap_demand_id,
    'stock_floor_contribution_id', p_stock_floor_contribution_id,
    'product_id', p_purchase_product_id,
    'required_stock_unit', p_required_quantity_stock_unit,
    'needed_at', p_needed_at,
    'billing_anchor', p_billing_anchor,
    'billing_year', p_billing_year,
    'billing_month', p_billing_month,
    'billing_fortnight', p_billing_fortnight,
    'supplier_id', v_supplier.id,
    'stock_unit', v_stock_unit,
    'purchase_unit', v_purchase_unit,
    'conversion_rate', v_rate,
    'min_order_quantity', v_moq,
    'purchase_multiple', v_multiple,
    'purchase_price', v_price,
    'payment_terms', v_terms,
    'lead_time_days', v_lead,
    'preparation_days', v_prep,
    'status', v_status,
    'suspension_reason', v_reason
  );
  v_hash := public.strap_payload_hash(v_payload);

  IF v_existing.id IS NOT NULL THEN
    IF v_existing.payload_hash = v_hash THEN
      UPDATE public.purchase_demand_contributions
         SET correlation_id = p_correlation_id WHERE id = v_existing.id;
      RETURN v_existing.id;
    END IF;
    v_before:=to_jsonb(v_existing);
    UPDATE public.purchase_demand_contributions
       SET supplier_id = v_supplier.id,
           required_quantity_stock_unit = p_required_quantity_stock_unit,
           needed_at = p_needed_at,
           expected_at = p_needed_at,
           billing_anchor = p_billing_anchor,
           billing_year = p_billing_year,
           billing_month = p_billing_month,
           billing_fortnight = p_billing_fortnight,
           stock_unit = v_stock_unit,
           purchase_unit_snapshot = v_purchase_unit,
           conversion_rate_snapshot = greatest(v_rate, 0),
           min_order_quantity_snapshot = greatest(v_moq, 0),
           purchase_multiple_snapshot = greatest(v_multiple, 0),
           purchase_price_snapshot = greatest(v_price, 0),
           supplier_lead_time_days_snapshot = greatest(v_lead, 0),
           material_preparation_days_snapshot = greatest(v_prep, 0),
           payment_condition_snapshot = v_supplier.payment_terms,
           payment_terms_snapshot = v_terms,
           provisional = v_provisional,
           status = CASE WHEN v_existing.purchase_order_id IS NOT NULL
             THEN 'awaiting_approval' ELSE 'proposed' END,
           suspended_from_status = NULL,
           suspension_reason = v_reason,
           payload_hash = v_hash,
           correlation_id = p_correlation_id
     WHERE id = v_existing.id
     RETURNING id,to_jsonb(purchase_demand_contributions.*) INTO v_id,v_after;
    INSERT INTO public.artisanal_strap_operational_audit_log(
      entity_type,entity_id,action,before_data,after_data,reason,correlation_id,actor_id)
    VALUES('purchase_demand_contribution',v_id,'reconcile',v_before,v_after,
      coalesce(v_reason,'Contribuicao recalculada'),p_correlation_id,auth.uid());
    RETURN v_id;
  END IF;

  SELECT coalesce(max(c.contribution_revision), 0) + 1 INTO v_revision
    FROM public.purchase_demand_contributions c
   WHERE c.purchase_product_id = p_purchase_product_id
     AND ((p_sale_order_strap_demand_id IS NOT NULL
       AND c.sale_order_strap_demand_id = p_sale_order_strap_demand_id)
       OR (p_stock_floor_contribution_id IS NOT NULL
       AND c.strap_stock_floor_contribution_id = p_stock_floor_contribution_id));

  INSERT INTO public.purchase_demand_contributions (
    source_type, sale_order_id, sale_order_item_id, sale_order_strap_demand_id,
    strap_stock_floor_contribution_id, purchase_product_id, strap_variant_id,
    supplier_id, required_quantity_stock_unit, needed_at, expected_at,
    billing_anchor, billing_year, billing_month, billing_fortnight,
    stock_unit, purchase_unit_snapshot, conversion_rate_snapshot,
    min_order_quantity_snapshot, purchase_multiple_snapshot, purchase_price_snapshot,
    supplier_lead_time_days_snapshot, material_preparation_days_snapshot,
    payment_condition_snapshot, provisional, contribution_revision, status,
    payment_terms_snapshot,
    suspended_from_status, suspension_reason, operation_type, idempotency_key,
    payload_hash, correlation_id
  ) VALUES (
    v_source_type, v_sale_order_id, v_sale_order_item_id, p_sale_order_strap_demand_id,
    p_stock_floor_contribution_id, p_purchase_product_id, v_variant_id,
    v_supplier.id, p_required_quantity_stock_unit, p_needed_at, p_needed_at,
    p_billing_anchor, p_billing_year, p_billing_month, p_billing_fortnight,
    v_stock_unit, v_purchase_unit, greatest(v_rate, 0), greatest(v_moq, 0),
    greatest(v_multiple, 0), greatest(v_price, 0), greatest(v_lead, 0),
    greatest(v_prep, 0), v_supplier.payment_terms, v_provisional, v_revision, v_status,
    v_terms,
    NULL, v_reason,
    'strap_purchase_contribution',
    format('%s:%s:%s:r%s', v_source_type,
      coalesce(p_sale_order_strap_demand_id, p_stock_floor_contribution_id),
      p_purchase_product_id, v_revision),
    v_hash, p_correlation_id
  ) RETURNING id INTO v_id;
  SELECT to_jsonb(c) INTO v_after FROM public.purchase_demand_contributions c WHERE c.id=v_id;
  INSERT INTO public.artisanal_strap_operational_audit_log(
    entity_type,entity_id,action,before_data,after_data,reason,correlation_id,actor_id)
  VALUES('purchase_demand_contribution',v_id,'insert',NULL,v_after,
    coalesce(v_reason,'Contribuicao automatica criada'),p_correlation_id,auth.uid());
  RETURN v_id;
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
  v_supply_mode text;
  v_labor_price numeric;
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
     WHERE id = v_contribution.service_order_item_id AND sent_at IS NULL
       AND coalesce(line_kind, 'labor') = 'labor';
    UPDATE public.strap_service_order_financial_snapshots SET planned_m=p_finished_m,updated_at=now()
     WHERE service_order_item_id=v_contribution.service_order_item_id;
    -- Só sincroniza material se a OS já nasceu no modo prestador-fornece; OS antigas
    -- (napa da empresa) permanecem só com mão de obra.
    IF public.strap_os_uses_contractor_material(
         (SELECT i.service_order_id FROM public.service_order_items i
           WHERE i.id = v_contribution.service_order_item_id)
       ) THEN
      PERFORM public.sync_strap_os_material_line(v_contribution.service_order_item_id);
    END IF;
    PERFORM public.refresh_strap_service_order_totals(
      (SELECT i.service_order_id FROM public.service_order_items i
        WHERE i.id = v_contribution.service_order_item_id));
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
      v_supply_mode := CASE
        WHEN public.strap_contractor_supplies_material(v_recipe.default_contractor_id)
        THEN 'contractor' ELSE 'company' END;
      INSERT INTO public.service_orders (
        contractor_id, status, service_date, description, notes,
        source_sale_order_id, sale_order_id, linked_sale_order_ids, is_avulsa, service_order_domain,
        strap_material_supply_mode
      ) VALUES (
        v_recipe.default_contractor_id, 'Pendente', current_date,
        CASE WHEN v_supply_mode = 'contractor'
          THEN 'Ordem de serviço de tiras: material (napa do prestador) + mão de obra'
          ELSE 'Transformacao de tiras artesanais com napa da empresa' END,
        CASE WHEN v_supply_mode = 'contractor'
          THEN 'OS única do PV (1 OS por pedido; prestador compra a napa e cobra junto)'
          ELSE 'OS de remessa do PV (1 OS por pedido; napa da empresa)' END,
        v_sale_order_id, v_sale_order_id,
        CASE WHEN v_sale_order_id IS NULL THEN ARRAY[]::uuid[] ELSE ARRAY[v_sale_order_id] END,
        v_sale_order_id IS NULL, 'strap',
        v_supply_mode
      ) RETURNING id INTO v_existing_os;
    ELSE
      SELECT coalesce(so.strap_material_supply_mode, 'company')
        INTO v_supply_mode
        FROM public.service_orders so
       WHERE so.id = v_existing_os;
    END IF;
    v_os_id := v_existing_os;

    v_labor_price := public.strap_remessa_unit_price_per_m(v_recipe_id, v_recipe.default_contractor_id);
    INSERT INTO public.service_order_items (
      service_order_id, sale_order_id, material_name, description, color,
      quantity, unit, meters, unit_price, total_value, line_status, source_item_key,
      strap_variant_id, strap_recipe_id, strap_batch_item_id,
      sale_order_strap_demand_id, strap_stock_floor_contribution_id,
      base_product_id, finished_product_id, recipe_version_snapshot,
      confirmed_yield_snapshot, line_kind
    ) VALUES (
      v_os_id, v_sale_order_id,
      (SELECT p.name FROM public.products p WHERE p.id = v_finished_product_id),
      v_source_label,
      (SELECT c.name FROM public.artisanal_strap_variants v
        JOIN public.canonical_colors c ON c.id = v.color_id WHERE v.id = v_variant_id),
      p_finished_m, 'm', p_finished_m,
      v_labor_price,
      v_labor_price * p_finished_m,
      'Pendente',
      format('strap:%s:%s', coalesce(p_sale_order_strap_demand_id,p_stock_floor_contribution_id), v_contribution.id),
      v_variant_id, v_recipe_id, v_item.id, p_sale_order_strap_demand_id,
      p_stock_floor_contribution_id, v_base_product_id, v_finished_product_id,
      v_recipe.version, v_yield, 'labor'
    ) RETURNING id INTO v_soi_id;
    INSERT INTO public.strap_service_order_financial_snapshots(
      service_order_item_id,recipe_id,recipe_version_snapshot,
      transformation_cost_per_m_snapshot,planned_m)
    VALUES(v_soi_id,v_recipe.id,v_recipe.version,v_recipe.transformation_cost_per_m,p_finished_m);
    UPDATE public.strap_production_batch_contributions
       SET service_order_item_id = v_soi_id WHERE id = v_contribution.id;
    IF v_supply_mode = 'contractor' THEN
      PERFORM public.sync_strap_os_material_line(v_soi_id);
    END IF;
    PERFORM public.refresh_strap_service_order_totals(v_os_id);
  END IF;

  PERFORM public.schedule_strap_batch_item(v_item.id,
    'Inclusao de contribuicao da demanda',p_correlation_id);
  RETURN v_contribution.id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.register_strap_production_receipt(p_batch_item_id uuid, p_service_order_item_id uuid, p_delivered_m numeric, p_approved_m numeric, p_rejected_m numeric, p_base_consumed_m numeric, p_idempotency_key text, p_base_returned_m numeric DEFAULT 0, p_document_number text DEFAULT NULL::text, p_occurred_at timestamp with time zone DEFAULT now(), p_notes text DEFAULT NULL::text, p_correlation_id uuid DEFAULT gen_random_uuid(), p_allocations jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_item public.strap_production_batch_items%ROWTYPE;
  v_batch public.strap_production_batches%ROWTYPE;
  v_line public.service_order_items%ROWTYPE;
  v_os public.service_orders%ROWTYPE;
  v_base public.products%ROWTYPE;
  v_finished public.products%ROWTYPE;
  v_receipt public.strap_production_receipts%ROWTYPE;
  v_existing public.strap_production_receipts%ROWTYPE;
  v_batch_item_id uuid;
  v_payload jsonb;
  v_hash text;
  v_balance numeric;
  v_posted_base numeric;
  v_new_finished numeric;
  v_finished_unit_cost numeric;
  v_base_cost_snapshot numeric;
  v_base_for_approved numeric;
  v_base_for_rejected numeric;
  v_new_wac numeric;
  v_transform_cost numeric;
  v_remaining numeric;
  v_take numeric;
  v_contribution public.strap_production_batch_contributions%ROWTYPE;
  v_reservation public.material_reservations%ROWTYPE;
  v_reservation_remaining numeric;
  v_reservation_take numeric;
  v_cycle uuid;
  v_schedule uuid;
  v_schedule_timezone text;
  v_before jsonb;
  v_allocation jsonb;
  v_contribution_id uuid;
  v_receipt_allocation_id uuid;
  v_applied_allocations jsonb:='[]'::jsonb;
  v_item_complete boolean;
  v_batch_complete boolean;
  v_line_was_suspended boolean:=false;
  v_item_was_suspended boolean:=false;
  v_batch_was_suspended boolean:=false;
  v_has_physical_commitment boolean:=false;
  v_explicit_allocation_total numeric:=0;
  v_eligible_allocation_total numeric:=0;
BEGIN
  PERFORM set_config('app.strap_engine_write','1',true);
  IF NOT public.has_artisanal_strap_capability('execute_strap_batch')
     AND NOT public.user_has_any_role(ARRAY['admin']) THEN
    RAISE EXCEPTION 'Permission denied';
  END IF;
  IF num_nonnulls(p_batch_item_id,p_service_order_item_id) <> 1 THEN
    RAISE EXCEPTION 'Informe exatamente batch_item_id ou service_order_item_id';
  END IF;
  IF coalesce(p_delivered_m,0) <= 0 OR coalesce(p_approved_m,-1) < 0
     OR coalesce(p_rejected_m,-1) < 0
     OR p_delivered_m IS DISTINCT FROM p_approved_m + p_rejected_m
     OR coalesce(p_base_consumed_m,-1) < 0 OR coalesce(p_base_returned_m,-1) < 0 THEN
    RAISE EXCEPTION 'Quantidades invalidas no recebimento';
  END IF;
  IF nullif(btrim(p_idempotency_key),'') IS NULL THEN RAISE EXCEPTION 'idempotency_key obrigatoria'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('strap-idempotency:'||p_idempotency_key,0));

  v_payload := jsonb_build_object('batch_item_id',p_batch_item_id,
    'service_order_item_id',p_service_order_item_id,'delivered_m',p_delivered_m,
    'approved_m',p_approved_m,'rejected_m',p_rejected_m,
    'base_consumed_m',p_base_consumed_m,'base_returned_m',p_base_returned_m,
    'document_number',p_document_number,'occurred_at',p_occurred_at,'notes',p_notes,
    'allocations',p_allocations);
  v_hash := public.strap_payload_hash(v_payload);
  SELECT * INTO v_existing FROM public.strap_production_receipts
   WHERE operation_type='strap_production_receipt' AND idempotency_key=p_idempotency_key;
  IF FOUND THEN
    IF v_existing.payload_hash <> v_hash THEN RAISE EXCEPTION 'Replay idempotente divergente'; END IF;
    RETURN jsonb_build_object('receipt_id',v_existing.id,'replayed',true,
      'approved_m',v_existing.approved_m,'rejected_m',v_existing.rejected_m);
  END IF;

  PERFORM public.lock_strap_physical_operation_scope(
    p_service_order_item_id,p_batch_item_id);
  IF p_service_order_item_id IS NOT NULL THEN
    SELECT * INTO v_line FROM public.service_order_items
     WHERE id=p_service_order_item_id FOR UPDATE;
    IF NOT FOUND OR v_line.strap_batch_item_id IS NULL THEN RAISE EXCEPTION 'Linha de OS de tira inexistente'; END IF;
    IF v_line.line_status IN ('Cancelado','Entregue') THEN
      RAISE EXCEPTION 'Linha de OS nao aceita recebimento no estado atual';
    END IF;
    v_line_was_suspended:=v_line.suspended_at IS NOT NULL OR v_line.line_status='Suspensa';
    v_batch_item_id := v_line.strap_batch_item_id;
    SELECT * INTO v_os FROM public.service_orders WHERE id=v_line.service_order_id FOR UPDATE;
  ELSE
    v_batch_item_id := p_batch_item_id;
  END IF;

  v_base_for_approved:=CASE WHEN p_delivered_m>0
    THEN p_base_consumed_m*(p_approved_m/p_delivered_m) ELSE 0 END;
  v_base_for_rejected:=greatest(0,p_base_consumed_m-v_base_for_approved);

  SELECT * INTO v_item FROM public.strap_production_batch_items
   WHERE id=v_batch_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item de lote inexistente'; END IF;
  SELECT * INTO v_batch FROM public.strap_production_batches WHERE id=v_item.batch_id FOR UPDATE;
  v_item_was_suspended:=v_item.status='suspended';
  v_batch_was_suspended:=v_batch.status='suspended';
  IF v_item.status IN ('cancelled','completed') OR v_batch.status IN ('cancelled','completed') THEN
    RAISE EXCEPTION 'Lote/item nao aceita recebimento no estado atual';
  END IF;
  v_has_physical_commitment:=v_item.started_at IS NOT NULL OR v_batch.started_at IS NOT NULL
    OR EXISTS(SELECT 1 FROM public.strap_production_receipts r
      WHERE r.batch_item_id=v_item.id)
    OR (p_service_order_item_id IS NOT NULL AND (
      v_line.sent_at IS NOT NULL OR EXISTS(
        SELECT 1 FROM public.contractor_material_custody_movements m
         WHERE m.service_order_item_id=v_line.id AND m.movement_type='sent'
      )
    ));
  IF (v_line_was_suspended OR v_item_was_suspended OR v_batch_was_suspended)
     AND NOT v_has_physical_commitment THEN
    RAISE EXCEPTION 'Recebimento suspenso exige lote iniciado ou napa previamente enviada';
  END IF;
  IF p_service_order_item_id IS NULL AND v_batch.executor_type <> 'factory' THEN
    RAISE EXCEPTION 'Recebimento de terceiro exige service_order_item_id';
  END IF;
  IF p_service_order_item_id IS NOT NULL AND v_batch.executor_type <> 'contractor' THEN
    RAISE EXCEPTION 'service_order_item_id so e valido para lote terceirizado';
  END IF;
  IF p_service_order_item_id IS NOT NULL
     AND NOT public.strap_os_item_skips_napa_remessa(p_service_order_item_id)
     AND (
       v_line.sent_at IS NULL OR v_line.sent_at>p_occurred_at
       OR NOT EXISTS(
         SELECT 1 FROM public.contractor_material_custody_movements m
          WHERE m.service_order_item_id=v_line.id
            AND m.service_order_id=v_line.service_order_id
            AND m.base_product_id=v_item.base_product_id
            AND m.movement_type='sent' AND m.occurred_at<=p_occurred_at)
     ) THEN
    RAISE EXCEPTION 'Recebimento terceirizado exige remessa estrutural anterior da napa';
  END IF;
  IF p_service_order_item_id IS NOT NULL
     AND NOT public.strap_os_item_skips_napa_remessa(p_service_order_item_id)
     AND p_base_consumed_m<=0 THEN
    RAISE EXCEPTION 'Recebimento terceirizado com metragem entregue exige consumo positivo de napa';
  END IF;

  IF p_allocations IS NOT NULL THEN
    IF jsonb_typeof(p_allocations)<>'array' THEN
      RAISE EXCEPTION 'allocations deve ser array JSON';
    END IF;
    IF EXISTS(
      SELECT 1 FROM jsonb_array_elements(p_allocations) x(value)
       WHERE jsonb_typeof(x.value)<>'object'
          OR nullif(x.value->>'contribution_id','') IS NULL
          OR coalesce((x.value->>'approved_m')::numeric,0)<=0
    ) THEN
      RAISE EXCEPTION 'Cada allocation exige contribution_id e approved_m positivo';
    END IF;
    IF EXISTS(
      SELECT 1 FROM jsonb_array_elements(p_allocations) x(value)
       GROUP BY x.value->>'contribution_id' HAVING count(*)>1
    ) THEN
      RAISE EXCEPTION 'contribution_id duplicado em allocations';
    END IF;
    SELECT coalesce(sum((x.value->>'approved_m')::numeric),0)
      INTO v_explicit_allocation_total
      FROM jsonb_array_elements(p_allocations) x(value);

    -- Bloqueia todas as contribuicoes informadas em UUID order antes de
    -- validar saldos, impedindo duas parciais concorrentes de alocar o mesmo PV.
    PERFORM 1 FROM public.strap_production_batch_contributions c
     WHERE c.id IN (SELECT (x.value->>'contribution_id')::uuid
       FROM jsonb_array_elements(p_allocations) x(value))
     ORDER BY c.id FOR UPDATE;
    SELECT coalesce(sum(greatest(0,c.planned_m-c.delivered_m)),0)
      INTO v_eligible_allocation_total
      FROM public.strap_production_batch_contributions c
     WHERE c.batch_item_id=v_item.id
       AND c.status IN ('planned','in_progress','partial','suspended')
       AND (p_service_order_item_id IS NULL
         OR c.service_order_item_id=p_service_order_item_id);
    IF abs(v_explicit_allocation_total
      -least(p_approved_m,v_eligible_allocation_total))>0.000001 THEN
      RAISE EXCEPTION 'Soma de allocations deve ser % (minimo entre aprovado e saldo elegivel)',
        least(p_approved_m,v_eligible_allocation_total);
    END IF;
    IF EXISTS(
      SELECT 1
        FROM jsonb_array_elements(p_allocations) x(value)
        LEFT JOIN public.strap_production_batch_contributions c
          ON c.id=(x.value->>'contribution_id')::uuid
       WHERE c.id IS NULL OR c.batch_item_id<>v_item.id
          OR c.status NOT IN ('planned','in_progress','partial','suspended')
          OR (p_service_order_item_id IS NOT NULL
            AND c.service_order_item_id IS DISTINCT FROM p_service_order_item_id)
          OR (x.value->>'approved_m')::numeric
             > greatest(0,c.planned_m-c.delivered_m)+0.000001
    ) THEN
      RAISE EXCEPTION 'Allocation nao pertence a linha/lote ou excede saldo elegivel';
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('strap-stock:'||least(v_item.base_product_id::text,v_item.finished_product_id::text),0));
  PERFORM pg_advisory_xact_lock(hashtextextended('strap-stock:'||greatest(v_item.base_product_id::text,v_item.finished_product_id::text),0));
  SELECT * INTO v_base FROM public.products WHERE id=v_item.base_product_id FOR UPDATE;
  SELECT * INTO v_finished FROM public.products WHERE id=v_item.finished_product_id FOR UPDATE;
  v_before:=jsonb_build_object('batch',to_jsonb(v_batch),'batch_item',to_jsonb(v_item),
    'service_order_item',CASE WHEN p_service_order_item_id IS NULL THEN NULL ELSE to_jsonb(v_line) END,
    'base_stock_m',v_base.quantity,'finished_stock_m',v_finished.quantity);

  IF p_service_order_item_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(
      format('strap-custody:%s:%s',v_line.id,v_item.base_product_id),0));
    SELECT x.balance_m,x.unit_cost INTO v_balance,v_base_cost_snapshot
      FROM public.strap_custody_open_value(v_line.id,v_item.base_product_id) x;
    IF p_base_consumed_m + p_base_returned_m > coalesce(v_balance,0) THEN
      RAISE EXCEPTION 'Consumo/devolucao excede saldo em custodia %',coalesce(v_balance,0);
    END IF;
    SELECT transformation_cost_per_m_snapshot INTO v_transform_cost
      FROM public.strap_service_order_financial_snapshots
     WHERE service_order_item_id=v_line.id;
    v_transform_cost:=coalesce(v_transform_cost,0);
  ELSE
    v_balance := NULL;
    v_base_cost_snapshot:=coalesce(v_base.unit_price,0);
    SELECT transformation_cost_per_m INTO v_transform_cost
      FROM public.artisanal_strap_recipes WHERE id=v_item.recipe_id;
  END IF;

  INSERT INTO public.strap_production_receipts(
    batch_item_id,service_order_item_id,strap_variant_id,recipe_id,
    base_product_id,finished_product_id,delivered_m,approved_m,rejected_m,
    base_consumed_m,base_returned_m,base_lost_m,balance_in_custody_snapshot,
    document_number,notes,occurred_at,recorded_by,idempotency_key,payload_hash,correlation_id
  ) VALUES (
    v_batch_item_id,p_service_order_item_id,v_item.strap_variant_id,v_item.recipe_id,
    v_item.base_product_id,v_item.finished_product_id,p_delivered_m,p_approved_m,p_rejected_m,
    p_base_consumed_m,p_base_returned_m,0,
    CASE WHEN v_balance IS NULL THEN NULL ELSE v_balance-p_base_consumed_m-p_base_returned_m END,
    p_document_number,p_notes,p_occurred_at,auth.uid(),p_idempotency_key,v_hash,p_correlation_id
  ) RETURNING * INTO v_receipt;

  INSERT INTO public.strap_production_receipt_financial_snapshots(
    production_receipt_id,base_consumed_m_snapshot,approved_m_snapshot,
    rejected_m_snapshot,base_unit_cost_snapshot,transformation_cost_per_m_snapshot
  ) VALUES (
    v_receipt.id,p_base_consumed_m,p_approved_m,p_rejected_m,
    v_base_cost_snapshot,coalesce(v_transform_cost,0)
  );

  IF p_service_order_item_id IS NOT NULL AND p_base_consumed_m > 0 THEN
    INSERT INTO public.contractor_material_custody_movements(
      service_order_id,service_order_item_id,contractor_id,base_product_id,movement_type,
      quantity,base_unit_cost_snapshot,production_receipt_id,document_number,occurred_at,
      recorded_by,operation_type,idempotency_key,payload_hash,correlation_id
    ) VALUES(v_line.service_order_id,v_line.id,v_os.contractor_id,v_item.base_product_id,
      'consumed',p_base_consumed_m,v_base_cost_snapshot,v_receipt.id,p_document_number,
      p_occurred_at,auth.uid(),'custody_consumption','receipt:'||v_receipt.id||':consumed',
      v_hash,p_correlation_id);
  END IF;
  IF p_service_order_item_id IS NOT NULL AND p_base_returned_m > 0 THEN
    INSERT INTO public.contractor_material_custody_movements(
      service_order_id,service_order_item_id,contractor_id,base_product_id,movement_type,
      quantity,base_unit_cost_snapshot,production_receipt_id,document_number,occurred_at,
      recorded_by,operation_type,idempotency_key,payload_hash,correlation_id
    ) VALUES(v_line.service_order_id,v_line.id,v_os.contractor_id,v_item.base_product_id,
      'returned',p_base_returned_m,v_base_cost_snapshot,v_receipt.id,p_document_number,
      p_occurred_at,auth.uid(),'custody_return_on_receipt','receipt:'||v_receipt.id||':returned',
      v_hash,p_correlation_id);
  END IF;

  -- Na fabrica, a baixa fisica liquida primeiro as reservas do proprio item.
  -- No terceiro, a remessa ja retirou a reserva da fabrica e a custodia passa a
  -- ser o saldo fisico correspondente, portanto nao se consome reserva outra vez.
  IF p_service_order_item_id IS NULL AND p_base_consumed_m > 0 THEN
    v_reservation_remaining := p_base_consumed_m;
    FOR v_reservation IN
      SELECT r.* FROM public.material_reservations r
       WHERE r.strap_batch_item_id=v_item.id
         AND r.product_id=v_item.base_product_id
         AND r.status IN ('reserved','partially_consumed')
       ORDER BY r.created_at,r.id FOR UPDATE
    LOOP
      EXIT WHEN v_reservation_remaining<=0;
      v_reservation_take:=least(v_reservation_remaining,
        greatest(0,v_reservation.quantity_reserved-v_reservation.quantity_consumed));
      IF v_reservation_take>0 THEN
        UPDATE public.material_reservations SET
          quantity_consumed=quantity_consumed+v_reservation_take,
          status=CASE WHEN quantity_consumed+v_reservation_take>=quantity_reserved
            THEN 'consumed' ELSE 'partially_consumed' END,
          metadata=metadata||jsonb_build_object('last_strap_production_receipt_id',v_receipt.id)
         WHERE id=v_reservation.id;
        v_reservation_remaining:=v_reservation_remaining-v_reservation_take;
      END IF;
    END LOOP;
  END IF;

  v_posted_base := least(coalesce(v_base.quantity,0),p_base_consumed_m);
  IF v_posted_base > 0 THEN
    UPDATE public.products SET quantity=quantity-v_posted_base,current_stock=quantity-v_posted_base
     WHERE id=v_base.id;
    INSERT INTO public.stock_movements(product_id,movement_type,quantity,previous_stock,new_stock,
      description,movement_reason,strap_variant_id,base_product_id,strap_batch_item_id,
      service_order_item_id,strap_production_receipt_id,strap_recipe_id,
      strap_recipe_version_snapshot,origin_type,effective_unit_cost,correlation_id)
    VALUES(v_base.id,'out',v_posted_base,v_base.quantity,v_base.quantity-v_posted_base,
      'Consumo de napa no recebimento de tira','consumo_op',v_item.strap_variant_id,
      v_base.id,v_item.id,p_service_order_item_id,v_receipt.id,v_item.recipe_id,
      v_item.recipe_version_snapshot,
      CASE WHEN p_service_order_item_id IS NULL THEN 'internal_factory' ELSE 'internal_contractor' END,
      v_base_cost_snapshot,p_correlation_id);
  END IF;
  IF v_posted_base < p_base_consumed_m THEN
    INSERT INTO public.strap_pending_reconciliations(reconciliation_type,product_id,
      strap_variant_id,production_receipt_id,expected_quantity,posted_quantity,correlation_id)
    VALUES('base_stock_deficit',v_base.id,v_item.strap_variant_id,v_receipt.id,
      p_base_consumed_m,v_posted_base,p_correlation_id);
  END IF;

  IF v_base_for_rejected>0 THEN
    INSERT INTO public.strap_pending_reconciliations(reconciliation_type,product_id,
      strap_variant_id,production_receipt_id,expected_quantity,posted_quantity,correlation_id)
    VALUES('rejected_base_review',v_base.id,v_item.strap_variant_id,v_receipt.id,
      v_base_for_rejected,0,p_correlation_id);
  END IF;

  IF p_approved_m > 0 THEN
    v_finished_unit_cost := (v_base_for_approved*v_base_cost_snapshot/p_approved_m)
      + coalesce(v_transform_cost,0);
    v_new_finished := coalesce(v_finished.quantity,0)+p_approved_m;
    v_new_wac := CASE WHEN v_new_finished>0 THEN
      ((coalesce(v_finished.quantity,0)*coalesce(v_finished.unit_price,0))
       +(p_approved_m*v_finished_unit_cost))/v_new_finished ELSE v_finished_unit_cost END;
    UPDATE public.products SET quantity=v_new_finished,current_stock=v_new_finished,
      unit_price=v_new_wac WHERE id=v_finished.id;
    INSERT INTO public.stock_movements(product_id,movement_type,quantity,previous_stock,new_stock,
      description,movement_reason,strap_variant_id,base_product_id,finished_product_id,
      strap_batch_item_id,service_order_item_id,strap_production_receipt_id,
      strap_recipe_id,strap_recipe_version_snapshot,origin_type,effective_unit_cost,correlation_id)
    VALUES(v_finished.id,'in',p_approved_m,v_finished.quantity,v_new_finished,
      'Entrada aprovada de producao de tira','ajuste',v_item.strap_variant_id,v_base.id,
      v_finished.id,v_item.id,p_service_order_item_id,v_receipt.id,v_item.recipe_id,
      v_item.recipe_version_snapshot,
      CASE WHEN p_service_order_item_id IS NULL THEN 'internal_factory' ELSE 'internal_contractor' END,
      v_finished_unit_cost,p_correlation_id);
  END IF;

  v_remaining := p_approved_m;
  IF p_allocations IS NULL THEN
    -- Sugestao normativa: prazo/prioridade. A UI pode revisar enviando o
    -- payload explicito; sem payload, este continua sendo o default canonico.
    FOR v_contribution IN
      SELECT c.* FROM public.strap_production_batch_contributions c
       WHERE c.batch_item_id=v_item.id
         AND c.status IN ('planned','in_progress','partial','suspended')
         AND (p_service_order_item_id IS NULL OR c.service_order_item_id=p_service_order_item_id)
       ORDER BY c.priority,c.created_at,c.id FOR UPDATE
    LOOP
      EXIT WHEN v_remaining<=0;
      v_take:=least(v_remaining,greatest(0,v_contribution.planned_m-v_contribution.delivered_m));
      IF v_take>0 THEN
        INSERT INTO public.strap_production_receipt_allocations(
          production_receipt_id,batch_contribution_id,approved_m)
        VALUES(v_receipt.id,v_contribution.id,v_take)
        RETURNING id INTO v_receipt_allocation_id;
        UPDATE public.strap_production_batch_contributions SET delivered_m=delivered_m+v_take,
          status=CASE WHEN delivered_m+v_take>=planned_m THEN 'fulfilled'
            WHEN status='suspended' THEN 'suspended' ELSE 'partial' END,
          correlation_id=p_correlation_id WHERE id=v_contribution.id;
        v_applied_allocations:=v_applied_allocations||jsonb_build_array(jsonb_build_object(
          'receipt_allocation_id',v_receipt_allocation_id,
          'contribution_id',v_contribution.id,'approved_m',v_take,'mode','suggested'));
        v_remaining:=v_remaining-v_take;
      END IF;
    END LOOP;
  ELSE
    FOR v_allocation IN
      SELECT x.value FROM jsonb_array_elements(p_allocations) WITH ORDINALITY x(value,ord)
       ORDER BY x.ord
    LOOP
      v_contribution_id:=(v_allocation->>'contribution_id')::uuid;
      v_take:=(v_allocation->>'approved_m')::numeric;
      SELECT * INTO v_contribution FROM public.strap_production_batch_contributions
       WHERE id=v_contribution_id FOR UPDATE;
      INSERT INTO public.strap_production_receipt_allocations(
        production_receipt_id,batch_contribution_id,approved_m)
      VALUES(v_receipt.id,v_contribution.id,v_take)
      RETURNING id INTO v_receipt_allocation_id;
      UPDATE public.strap_production_batch_contributions SET delivered_m=delivered_m+v_take,
        status=CASE WHEN delivered_m+v_take>=planned_m THEN 'fulfilled'
          WHEN status='suspended' THEN 'suspended' ELSE 'partial' END,
        correlation_id=p_correlation_id WHERE id=v_contribution.id;
      v_applied_allocations:=v_applied_allocations||jsonb_build_array(jsonb_build_object(
        'receipt_allocation_id',v_receipt_allocation_id,
        'contribution_id',v_contribution.id,'approved_m',v_take,'mode','operator'));
      v_remaining:=v_remaining-v_take;
    END LOOP;
  END IF;
  -- O aprovado excedente permanece no estoque acabado como saldo livre. Apenas
  -- a parte coberta pelo planejamento e vinculada a contribuicoes.

  SELECT NOT EXISTS(
    SELECT 1 FROM public.strap_production_batch_contributions c
     WHERE c.batch_item_id=v_item.id
       AND c.status NOT IN ('fulfilled','cancelled','superseded')
  ) INTO v_item_complete;
  UPDATE public.strap_production_batch_items SET
    delivered_m=delivered_m+p_delivered_m,approved_m=approved_m+p_approved_m,
    rejected_m=rejected_m+p_rejected_m,base_consumed_m=base_consumed_m+p_base_consumed_m,
    started_at=coalesce(started_at,p_occurred_at),
    completed_at=CASE WHEN v_item_complete THEN coalesce(completed_at,p_occurred_at) ELSE NULL END,
    status=CASE WHEN v_item_complete THEN 'completed'
      WHEN v_item_was_suspended THEN 'suspended' ELSE 'partial' END
   WHERE id=v_item.id;

  -- Ao atender todas as contribuicoes, qualquer napa ainda reservada para o
  -- item deixa de ser compromisso. Libera somente o saldo nao consumido e
  -- preserva o consumo historico na propria reserva.
  IF v_item_complete THEN
    UPDATE public.material_reservations SET
      quantity_reserved=quantity_consumed,
      status=CASE WHEN quantity_consumed>0 THEN 'consumed' ELSE 'cancelled' END,
      notes=coalesce(notes,'')||' | saldo liberado apos conclusao do item de tira',
      metadata=metadata||jsonb_build_object(
        'released_after_strap_completion',true,
        'completion_receipt_id',v_receipt.id,
        'correlation_id',p_correlation_id)
     WHERE strap_batch_item_id=v_item.id
       AND source='strap_engine_base'
       AND status IN ('reserved','partially_consumed');
  END IF;

  IF p_service_order_item_id IS NOT NULL THEN
    UPDATE public.service_order_items SET delivered_qty=coalesce(delivered_qty,0)+p_approved_m,
      delivered_at=CASE WHEN coalesce(delivered_qty,0)+p_approved_m>=coalesce(meters,0)
          AND coalesce(v_balance,0)-p_base_consumed_m-p_base_returned_m<=0.000001
        THEN p_occurred_at ELSE delivered_at END,
      line_status=CASE WHEN coalesce(delivered_qty,0)+p_approved_m>=coalesce(meters,0)
          AND coalesce(v_balance,0)-p_base_consumed_m-p_base_returned_m<=0.000001
        THEN 'Entregue' WHEN v_line_was_suspended THEN 'Suspensa' ELSE 'Parcial' END
     WHERE id=v_line.id;
    IF p_approved_m>0 THEN
      v_cycle:=public.resolve_contractor_payment_cycle(v_os.contractor_id,p_occurred_at);
      SELECT c.schedule_version_id,s.timezone INTO v_schedule,v_schedule_timezone
        FROM public.contractor_payment_cycles c
        JOIN public.contractor_payment_schedules s ON s.id=c.schedule_version_id
       WHERE c.id=v_cycle;
      INSERT INTO public.contractor_accruals(contractor_id,schedule_version_id,payment_cycle_id,
        production_receipt_id,service_order_id,service_order_item_id,accepted_m,
        transformation_cost_per_m_snapshot,accrual_date,status,idempotency_key,payload_hash,correlation_id)
      VALUES(v_os.contractor_id,v_schedule,v_cycle,v_receipt.id,v_line.service_order_id,v_line.id,
        p_approved_m,coalesce(v_transform_cost,0),
        (p_occurred_at AT TIME ZONE v_schedule_timezone)::date,'open',
        'receipt:'||v_receipt.id,v_hash,p_correlation_id);
    END IF;
  END IF;

  SELECT NOT EXISTS(
    SELECT 1 FROM public.strap_production_batch_items x
     WHERE x.batch_id=v_batch.id AND x.status NOT IN ('completed','cancelled')
  ) INTO v_batch_complete;
  UPDATE public.strap_production_batches b SET
    started_at=coalesce(started_at,p_occurred_at),
    completed_at=CASE WHEN v_batch_complete THEN coalesce(completed_at,p_occurred_at) ELSE NULL END,
    status=CASE WHEN v_batch_complete THEN 'completed'
      WHEN v_batch_was_suspended THEN 'suspended' ELSE 'partial' END
   WHERE b.id=v_batch.id;

  PERFORM public.reconcile_strap_variant(v_item.strap_variant_id,p_correlation_id,'production_receipt');
  INSERT INTO public.artisanal_strap_operational_audit_log(
    entity_type,entity_id,action,before_data,after_data,reason,correlation_id,actor_id)
  VALUES('strap_production_receipt',v_receipt.id,'receive',v_before,
    to_jsonb(v_receipt)||jsonb_build_object(
      'base_stock_m',(SELECT quantity FROM public.products WHERE id=v_base.id),
      'finished_stock_m',(SELECT quantity FROM public.products WHERE id=v_finished.id),
      'batch_item_status',(SELECT status FROM public.strap_production_batch_items WHERE id=v_item.id),
      'applied_allocations',v_applied_allocations,
      'free_finished_m',greatest(v_remaining,0)),
    coalesce(nullif(btrim(p_notes),''),'Recebimento parcial de producao'),
    p_correlation_id,auth.uid());
  IF p_service_order_item_id IS NOT NULL THEN
    PERFORM public.reconcile_strap_service_order_completion(v_line.id,p_correlation_id,
      coalesce(nullif(btrim(p_notes),''),'Reconciliacao apos recebimento de producao'));
  END IF;
  RETURN jsonb_build_object('receipt_id',v_receipt.id,'approved_m',p_approved_m,
    'rejected_m',p_rejected_m,'base_posted_m',v_posted_base,
    'free_finished_m',greatest(v_remaining,0),
    'applied_allocations',v_applied_allocations,
    'finished_unit_cost',CASE WHEN public.can_see_strap_financial_values()
      THEN v_finished_unit_cost ELSE NULL END,'correlation_id',p_correlation_id);
END;
$function$;

-- View operacional: só linhas de mão de obra (material aparece como colunas).
CREATE OR REPLACE VIEW public.v_strap_service_order_items_operational AS
 SELECT soi.id AS service_order_item_id,
    so.id AS service_order_id,
    so.order_number AS service_order_number,
    so.status AS service_order_status,
    so.contractor_id,
    ct.name AS contractor_name,
    so.strap_material_supply_mode,
    soi.strap_batch_item_id AS batch_item_id,
    bi.batch_id,
    bi.status AS batch_item_status,
    bi.started_at AS batch_item_started_at,
    b.status AS batch_status,
    b.started_at AS batch_started_at,
    soi.strap_variant_id,
    soi.strap_recipe_id AS recipe_id,
    soi.base_product_id,
    bp.name AS base_product_name,
    soi.finished_product_id,
    fp.name AS finished_product_name,
    soi.recipe_version_snapshot,
    soi.confirmed_yield_snapshot,
        CASE
            WHEN can_see_strap_financial_values() THEN sfs.transformation_cost_per_m_snapshot
            ELSE NULL::numeric
        END AS transformation_cost_per_m_snapshot,
        CASE
            WHEN can_see_strap_financial_values() THEN soi.unit_price
            ELSE NULL::numeric
        END AS unit_price,
        CASE
            WHEN can_see_strap_financial_values() THEN sfs.material_unit_price_snapshot
            ELSE NULL::numeric
        END AS material_unit_price_snapshot,
        CASE
            WHEN can_see_strap_financial_values() THEN sfs.material_total_snapshot
            ELSE NULL::numeric
        END AS material_total_snapshot,
    sfs.planned_base_m AS snapshot_planned_base_m,
    sfs.material_price_provisional,
    soi.meters AS planned_m,
    soi.meters / NULLIF(soi.confirmed_yield_snapshot, 0::numeric) AS planned_base_m,
    b.deadline AS needed_at,
    COALESCE(( SELECT jsonb_agg(jsonb_build_object('production_receipt_id', x.production_receipt_id, 'document_number', x.document_number, 'occurred_at', x.occurred_at, 'delivered_m', x.delivered_m, 'approved_m', x.approved_m, 'rejected_m', x.rejected_m, 'rejected_base_m', x.rejected_base_m, 'claimed_base_m', x.claimed_base_m, 'available_unclaimed_base_m', x.available_unclaimed_base_m) ORDER BY x.occurred_at, x.production_receipt_id) AS jsonb_agg
           FROM ( SELECT r.id AS production_receipt_id,
                    r.document_number,
                    r.occurred_at,
                    r.delivered_m,
                    r.approved_m,
                    r.rejected_m,
                    r.base_consumed_m * r.rejected_m / NULLIF(r.delivered_m, 0::numeric) AS rejected_base_m,
                    COALESCE(sum(cl.lost_quantity) FILTER (WHERE cl.status = ANY (ARRAY['pending'::text, 'approved'::text, 'applied'::text])), 0::numeric) AS claimed_base_m,
                    GREATEST(0::numeric, r.base_consumed_m * r.rejected_m / NULLIF(r.delivered_m, 0::numeric) - COALESCE(sum(cl.lost_quantity) FILTER (WHERE cl.status = ANY (ARRAY['pending'::text, 'approved'::text, 'applied'::text])), 0::numeric)) AS available_unclaimed_base_m
                   FROM strap_production_receipts r
                     LEFT JOIN contractor_loss_claims cl ON cl.production_receipt_id = r.id
                  WHERE r.service_order_item_id = soi.id AND r.rejected_m > 0::numeric
                  GROUP BY r.id
                 HAVING GREATEST(0::numeric, r.base_consumed_m * r.rejected_m / NULLIF(r.delivered_m, 0::numeric) - COALESCE(sum(cl.lost_quantity) FILTER (WHERE cl.status = ANY (ARRAY['pending'::text, 'approved'::text, 'applied'::text])), 0::numeric)) > 0::numeric) x), '[]'::jsonb) AS loss_receipt_candidates,
    COALESCE(soi.delivered_qty, 0::numeric) AS delivered_m,
    soi.line_status,
    soi.line_kind,
    soi.sent_at,
    soi.delivered_at,
    COALESCE(( SELECT jsonb_agg(jsonb_build_object('contribution_id', c.id, 'origin_type',
                CASE
                    WHEN c.sale_order_strap_demand_id IS NULL THEN 'stock_floor'::text
                    ELSE 'sale_order'::text
                END, 'sale_order_strap_demand_id', c.sale_order_strap_demand_id, 'stock_floor_contribution_id', c.stock_floor_contribution_id, 'label', COALESCE(pv_c.order_number, 'Reposicao de estoque minimo'::text), 'planned_m', c.planned_m, 'delivered_m', c.delivered_m, 'remaining_m', GREATEST(0::numeric, c.planned_m - c.delivered_m), 'priority', c.priority, 'status', c.status) ORDER BY c.priority, c.created_at, c.id) AS jsonb_agg
           FROM strap_production_batch_contributions c
             LEFT JOIN sale_order_strap_demands d_c ON d_c.id = c.sale_order_strap_demand_id
             LEFT JOIN sale_orders pv_c ON pv_c.id = d_c.sale_order_id
          WHERE c.service_order_item_id = soi.id), '[]'::jsonb) AS contributions
   FROM service_order_items soi
     JOIN service_orders so ON so.id = soi.service_order_id
     JOIN contractors ct ON ct.id = so.contractor_id
     JOIN strap_production_batch_items bi ON bi.id = soi.strap_batch_item_id
     JOIN strap_production_batches b ON b.id = bi.batch_id
     LEFT JOIN strap_service_order_financial_snapshots sfs ON sfs.service_order_item_id = soi.id
     LEFT JOIN products bp ON bp.id = soi.base_product_id
     LEFT JOIN products fp ON fp.id = soi.finished_product_id
  WHERE soi.strap_variant_id IS NOT NULL
    AND coalesce(soi.line_kind, 'labor') = 'labor'
    AND is_approved_user();

NOTIFY pgrst, 'reload schema';

-- Funções redefinidas já existem; grants anteriores permanecem.
COMMENT ON FUNCTION public.upsert_strap_purchase_contribution(uuid,uuid,uuid,numeric,date,date,integer,integer,smallint,uuid) IS
  'os_tiras_prestador_fornece_material_20270109010000: não cria OC de napa quando o prestador fornece o material; contribuições já existentes ficam intocadas.';
COMMENT ON FUNCTION public.ensure_strap_production_contribution(uuid,uuid,numeric,uuid) IS
  'os_tiras_prestador_fornece_material_20270109010000: OS nova no modo contractor ganha linha de material; OS existente no modo company permanece só com mão de obra.';
COMMENT ON FUNCTION public.register_strap_production_receipt(uuid,uuid,numeric,numeric,numeric,numeric,text,numeric,text,timestamp with time zone,text,uuid,jsonb) IS
  'os_tiras_prestador_fornece_material_20270109010000: OS com material do prestador não exige remessa nem consumo de napa da fábrica.';
