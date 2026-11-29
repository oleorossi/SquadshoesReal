-- Ateliê → aba Tiras: lista demandas internas (sale_order_strap_demands)
-- agrupáveis por família+cor, com napa resolvida e metros de base por tipo.
-- Produzido consome a napa resolvida, entra no SKU canônico (sem criar SKU)
-- e atende sale_order_strap_demand. NÃO gera OC.
-- t190u: desconta tira pronta do SKU canônico (em estoque X / a produzir Y);
-- reserva o saldo no Produzido/Gerar OC; napa só sobre o restante.

-- Napa canônica da cor, priorizando saldo (products.quantity).
CREATE OR REPLACE FUNCTION private.resolve_napa_product_for_color(
  p_napa_group_id uuid,
  p_color_id uuid
) RETURNS uuid
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
AS $function$
  SELECT napa.id
    FROM public.products napa
   WHERE napa.group_id = p_napa_group_id
     AND napa.active
     AND public.resolve_strap_canonical_color_id(napa.color) = p_color_id
   ORDER BY (coalesce(napa.quantity, 0) > 0) DESC,
            napa.quantity DESC NULLS LAST,
            napa.created_at,
            napa.id
   LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION private.resolve_napa_product_for_color(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.resolve_napa_product_for_color(uuid, uuid) TO service_role;

DROP FUNCTION IF EXISTS public.list_atelier_strap_shortages();

CREATE FUNCTION public.list_atelier_strap_shortages()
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
AS $function$
  -- atelier_tiras_familia_cor_20270101068500
  WITH open_demands AS (
    SELECT
      d.id AS demand_id,
      d.sale_order_id,
      so.order_number,
      coalesce(nullif(c.nome_fantasia, ''), c.razao_social) AS client_name,
      ts.name AS ficha,
      p.group_id,
      g.name AS group_name,
      CASE
        WHEN g.strap_origin IN ('fabrica', 'prestador') THEN g.strap_origin
        ELSE 'fabrica'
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
      d.confirmed_yield_snapshot,
      g.strap_labor_cost_per_m,
      g.strap_default_contractor_id
    FROM public.sale_order_strap_demands d
    JOIN public.sale_orders so
      ON so.id = d.sale_order_id
     AND so.deleted_at IS NULL
     AND so.status NOT IN ('Cancelado', 'Rascunho')
    JOIN public.sale_order_items soi ON soi.id = d.sale_order_item_id
    LEFT JOIN public.clients c ON c.id = so.client_id
    LEFT JOIN public.technical_sheets ts ON ts.id = soi.reference_id
    JOIN public.products p ON p.id = d.finished_product_id
    JOIN public.product_groups g ON g.id = p.group_id
    LEFT JOIN public.canonical_colors cc
      ON cc.id = public.resolve_strap_canonical_color_id(coalesce(p.color, soi.color))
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
      round(sum(d.replenishment_required_m), 4) AS shortage_m,
      max(d.confirmed_yield_snapshot) AS yield_snap,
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
          'shortage_m', d.replenishment_required_m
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
    coalesce(y.yield_m_per_m, g.yield_snap),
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
    CASE
      WHEN coalesce(y.yield_m_per_m, g.yield_snap, 0) > 0
        THEN round(
          greatest(
            g.shortage_m
            - least(g.finished_available_m, g.shortage_m)
            - coalesce(j.in_progress_m, 0),
            0
          )
          / coalesce(y.yield_m_per_m, g.yield_snap),
          4
        )
      ELSE NULL
    END,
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
$function$;

REVOKE ALL ON FUNCTION public.list_atelier_strap_shortages() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_atelier_strap_shortages() TO authenticated, service_role;

COMMENT ON FUNCTION public.list_atelier_strap_shortages() IS
  'Ateliê Tiras: faltas internas agrupadas por família+cor, a partir de sale_order_strap_demands. Não gera OC.';

-- Reserva tira PRONTA do SKU canônico (tipo + cor) nas demandas, FIFO.
-- Não roda na listagem: só no clique de Produzido / Gerar OC / Reservar estoque.
CREATE OR REPLACE FUNCTION private.allocate_atelier_finished_strap_stock(
  p_group_id uuid,
  p_color_id uuid,
  p_demand_ids uuid[] DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
AS $function$
DECLARE
  v_pid uuid;
  v_available numeric;
  v_remain numeric;
  v_alloc numeric;
  v_open numeric;
  v_d public.sale_order_strap_demands%ROWTYPE;
  v_yield numeric;
  v_base_delta numeric;
  v_allocated jsonb := '[]'::jsonb;
  v_total numeric := 0;
  v_corr uuid := gen_random_uuid();
BEGIN
  -- atelier_tiras_familia_cor_20270101068500 t190u
  IF p_group_id IS NULL OR p_color_id IS NULL THEN
    RETURN jsonb_build_object('allocated_m', 0, 'reservations', '[]'::jsonb);
  END IF;

  PERFORM set_config('app.artisanal_strap_catalog_write', '1', true);
  PERFORM set_config('app.strap_engine_write', '1', true);

  SELECT p.id
    INTO v_pid
    FROM public.sale_order_strap_demands d
    JOIN public.sale_orders so ON so.id = d.sale_order_id AND so.deleted_at IS NULL
    JOIN public.products p ON p.id = d.finished_product_id
   WHERE d.is_current
     AND d.source_mode = 'internal'
     AND d.status NOT IN ('cancelled', 'superseded', 'fulfilled')
     AND p.group_id = p_group_id
     AND public.resolve_strap_canonical_color_id(p.color) = p_color_id
     AND (p_demand_ids IS NULL OR d.id = ANY (p_demand_ids))
   ORDER BY so.order_number, d.required_at, d.id
   LIMIT 1;

  IF v_pid IS NULL THEN
    RETURN jsonb_build_object('allocated_m', 0, 'reservations', '[]'::jsonb);
  END IF;

  SELECT greatest(coalesce(p.quantity, 0) - coalesce(p.reserved_stock, 0), 0)
    INTO v_available
    FROM public.products p
   WHERE p.id = v_pid
   FOR UPDATE;

  IF coalesce(v_available, 0) <= 0 THEN
    RETURN jsonb_build_object(
      'allocated_m', 0,
      'product_id', v_pid,
      'reservations', '[]'::jsonb
    );
  END IF;

  v_remain := v_available;
  FOR v_d IN
    SELECT d.*
      FROM public.sale_order_strap_demands d
      JOIN public.sale_orders so ON so.id = d.sale_order_id AND so.deleted_at IS NULL
      JOIN public.products p ON p.id = d.finished_product_id
     WHERE d.is_current
       AND d.source_mode = 'internal'
       AND d.status NOT IN ('cancelled', 'superseded', 'fulfilled')
       AND p.group_id = p_group_id
       AND public.resolve_strap_canonical_color_id(p.color) = p_color_id
       AND (p_demand_ids IS NULL OR d.id = ANY (p_demand_ids))
       AND greatest(d.replenishment_required_m, 0) > 0
     ORDER BY so.order_number, d.required_at, d.id
     FOR UPDATE OF d
  LOOP
    EXIT WHEN v_remain <= 0;
    v_open := greatest(v_d.replenishment_required_m, 0);
    v_alloc := least(v_remain, v_open);
    CONTINUE WHEN v_alloc <= 0;
    v_yield := nullif(v_d.confirmed_yield_snapshot, 0);
    v_base_delta := CASE WHEN v_yield IS NOT NULL THEN round(v_alloc / v_yield, 9) ELSE 0 END;

    INSERT INTO public.material_reservations (
      order_id, product_id, quantity_reserved, quantity_consumed, status,
      reservation_type, source, notes, metadata, strap_variant_id,
      sale_order_strap_demand_id, finished_product_id, correlation_id
    ) VALUES (
      v_d.sale_order_id,
      v_pid,
      v_alloc, 0, 'reserved', 'soft',
      'strap_engine_finished',
      'Reserva de tira pronta no Ateliê (SKU canônico)',
      jsonb_build_object(
        'consumption_sector', 'Tiras artesanais',
        'coverage_mode', 'atelier_stock_first',
        'atelier_t190u', true
      ),
      v_d.strap_variant_id,
      v_d.id,
      v_pid,
      v_corr
    );

    UPDATE public.sale_order_strap_demands d
       SET finished_stock_reserved_m = d.finished_stock_reserved_m + v_alloc,
           replenishment_required_m = greatest(0, d.replenishment_required_m - v_alloc),
           base_required_m = greatest(0, d.base_required_m - v_base_delta),
           base_shortage_m = greatest(0, d.base_shortage_m - v_base_delta),
           status = CASE
             WHEN d.fulfilled_m + d.finished_stock_reserved_m + v_alloc
                    >= d.gross_required_m - d.cancelled_m
               THEN 'fulfilled'
             ELSE d.status
           END,
           correlation_id = coalesce(d.correlation_id, v_corr)
     WHERE d.id = v_d.id;

    v_remain := v_remain - v_alloc;
    v_total := v_total + v_alloc;
    v_allocated := v_allocated || jsonb_build_array(jsonb_build_object(
      'demand_id', v_d.id,
      'sale_order_id', v_d.sale_order_id,
      'allocated_m', v_alloc
    ));
  END LOOP;

  PERFORM public.sync_product_reserved_stock(v_pid);

  RETURN jsonb_build_object(
    'allocated_m', round(v_total, 4),
    'product_id', v_pid,
    'reservations', v_allocated
  );
END;
$function$;

REVOKE ALL ON FUNCTION private.allocate_atelier_finished_strap_stock(uuid, uuid, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.allocate_atelier_finished_strap_stock(uuid, uuid, uuid[]) TO service_role;

-- Produção interna por família+cor: consome napa resolvida, entra no SKU canônico
-- (sem criar SKU novo) e atende as demandas. Não gera OC.
CREATE OR REPLACE FUNCTION public.register_atelier_internal_strap_produced(
  p_group_id uuid,
  p_color_id uuid,
  p_strap_m numeric,
  p_napa_product_id uuid,
  p_napa_m numeric,
  p_demand_ids uuid[] DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
AS $function$
DECLARE
  v_napa_group uuid;
  v_sku jsonb;
  v_pid uuid;
  v_pname text;
  v_napa public.products%ROWTYPE;
  v_napa_resolved uuid;
  v_unit_cost numeric;
  v_job_id uuid;
  v_remain numeric;
  v_alloc numeric;
  v_d public.sale_order_strap_demands%ROWTYPE;
  v_yield numeric;
  v_base_delta numeric;
  v_fulfilled jsonb := '[]'::jsonb;
  v_open numeric;
  v_allocated jsonb;
BEGIN
  IF NOT public.is_approved_user()
     OR NOT public.user_has_any_role(ARRAY['admin', 'gerente', 'producao', 'almoxarifado']) THEN
    RAISE EXCEPTION 'Somente Produção/Almoxarifado/Gerência registra tira produzida'
      USING ERRCODE = '42501';
  END IF;
  IF p_group_id IS NULL OR p_color_id IS NULL THEN
    RAISE EXCEPTION 'Informe a família e a cor da tira';
  END IF;
  IF coalesce(p_strap_m, 0) < 0 THEN
    RAISE EXCEPTION 'Metros de tira inválidos';
  END IF;

  SELECT coalesce(
           nullif(d.identity_snapshot #>> '{resolved,catalog,base_group_id}', '')::uuid,
           nullif(d.identity_snapshot #>> '{resolved,base_group_id}', '')::uuid,
           p.strap_base_group_id
         )
    INTO v_napa_group
    FROM public.sale_order_strap_demands d
    JOIN public.sale_orders so ON so.id = d.sale_order_id AND so.deleted_at IS NULL
    JOIN public.products p ON p.id = d.finished_product_id
   WHERE d.is_current
     AND d.source_mode = 'internal'
     AND p.group_id = p_group_id
     AND public.resolve_strap_canonical_color_id(p.color) = p_color_id
   ORDER BY d.updated_at DESC NULLS LAST, d.id DESC
   LIMIT 1;

  -- p_create=false: não inventa SKU (ex.: cor nova sem cadastro).
  v_sku := private.resolve_strap_sku(p_group_id, v_napa_group, p_color_id, false);
  v_pid := nullif(v_sku ->> 'product_id', '')::uuid;
  v_pname := v_sku ->> 'product_name';
  IF v_pid IS NULL THEN
    RAISE EXCEPTION 'Não há SKU canônico para % — não será criado automaticamente',
      coalesce(v_pname, 'esta família e cor');
  END IF;

  -- t190u: reserva tira pronta do canônico antes de produzir o restante.
  v_allocated := private.allocate_atelier_finished_strap_stock(
    p_group_id, p_color_id, p_demand_ids
  );
  IF coalesce(p_strap_m, 0) <= 0 THEN
    RETURN jsonb_build_object(
      'ok', true,
      'strap', v_pname,
      'product_id', v_pid,
      'strap_m', 0,
      'allocated_stock', v_allocated,
      'purchase_order_created', false
    );
  END IF;
  IF coalesce(p_napa_m, 0) <= 0 THEN
    RAISE EXCEPTION 'Informe os metros de napa usados';
  END IF;

  v_napa_resolved := private.resolve_napa_product_for_color(v_napa_group, p_color_id);
  IF p_napa_product_id IS NOT NULL THEN
    SELECT * INTO v_napa FROM public.products WHERE id = p_napa_product_id AND active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Napa informada não existe ou está inativa';
    END IF;
    IF v_napa_group IS NOT NULL AND v_napa.group_id IS DISTINCT FROM v_napa_group THEN
      RAISE EXCEPTION 'A napa informada não pertence ao grupo resolvido';
    END IF;
  ELSE
    SELECT * INTO v_napa FROM public.products WHERE id = v_napa_resolved;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Não foi possível resolver a napa desta cor';
    END IF;
  END IF;

  PERFORM set_config('app.artisanal_strap_catalog_write', '1', true);
  PERFORM set_config('app.strap_engine_write', '1', true);

  v_unit_cost := coalesce(v_napa.unit_price, 0) * p_napa_m / p_strap_m;

  PERFORM private.strap_atelier_stock_move(
    v_napa.id, -p_napa_m, NULL,
    'Ateliê: napa usada na tira ' || v_pname
  );
  PERFORM private.strap_atelier_stock_move(
    v_pid, p_strap_m, v_unit_cost,
    'Ateliê: tira produzida (SKU canônico)'
  );

  INSERT INTO public.strap_atelier_jobs (
    sale_order_id, product_id, origin, strap_m, napa_product_id, napa_m,
    napa_unit_cost, yield_m_per_m, received_m, napa_settled, status, created_by
  ) VALUES (
    NULL, v_pid, 'fabrica', p_strap_m, v_napa.id, p_napa_m,
    v_napa.unit_price, round(p_strap_m / p_napa_m, 4), p_strap_m, true, 'concluido', auth.uid()
  ) RETURNING id INTO v_job_id;

  v_remain := p_strap_m;
  FOR v_d IN
    SELECT d.*
      FROM public.sale_order_strap_demands d
      JOIN public.sale_orders so ON so.id = d.sale_order_id AND so.deleted_at IS NULL
      JOIN public.products p ON p.id = d.finished_product_id
     WHERE d.is_current
       AND d.source_mode = 'internal'
       AND d.status NOT IN ('cancelled', 'superseded', 'fulfilled')
       AND p.group_id = p_group_id
       AND public.resolve_strap_canonical_color_id(p.color) = p_color_id
       AND (p_demand_ids IS NULL OR d.id = ANY (p_demand_ids))
       AND greatest(d.replenishment_required_m, 0) > 0
     ORDER BY so.order_number, d.required_at, d.id
     FOR UPDATE OF d
  LOOP
    EXIT WHEN v_remain <= 0;
    v_open := greatest(v_d.replenishment_required_m, 0);
    v_alloc := least(v_remain, v_open);
    v_yield := nullif(v_d.confirmed_yield_snapshot, 0);
    v_base_delta := CASE WHEN v_yield IS NOT NULL THEN round(v_alloc / v_yield, 9) ELSE 0 END;

    UPDATE public.sale_order_strap_demands d
       SET fulfilled_m = d.fulfilled_m + v_alloc,
           finished_stock_reserved_m = d.finished_stock_reserved_m + v_alloc,
           replenishment_required_m = greatest(0, d.replenishment_required_m - v_alloc),
           base_required_m = greatest(0, d.base_required_m - v_base_delta),
           base_shortage_m = greatest(0, d.base_shortage_m - v_base_delta),
           status = CASE
             WHEN d.fulfilled_m + v_alloc >= d.gross_required_m - d.cancelled_m
               THEN 'fulfilled'
             ELSE d.status
           END,
           correlation_id = coalesce(d.correlation_id, gen_random_uuid())
     WHERE d.id = v_d.id;

    v_remain := v_remain - v_alloc;
    v_fulfilled := v_fulfilled || jsonb_build_array(jsonb_build_object(
      'demand_id', v_d.id,
      'sale_order_id', v_d.sale_order_id,
      'allocated_m', v_alloc
    ));
  END LOOP;

  -- Não chama materialize_strap_purchase_orders / generate_* / auto OC.
  RETURN jsonb_build_object(
    'ok', true,
    'job_id', v_job_id,
    'strap', v_pname,
    'product_id', v_pid,
    'strap_m', p_strap_m,
    'napa', v_napa.name,
    'napa_product_id', v_napa.id,
    'napa_m', p_napa_m,
    'unit_cost', round(v_unit_cost, 4),
    'fulfilled', v_fulfilled,
    'unallocated_m', round(v_remain, 4),
    'allocated_stock', v_allocated,
    'purchase_order_created', false
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.register_atelier_internal_strap_produced(uuid, uuid, numeric, uuid, numeric, uuid[])
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_atelier_internal_strap_produced(uuid, uuid, numeric, uuid, numeric, uuid[])
  TO authenticated, service_role;

COMMENT ON FUNCTION public.register_atelier_internal_strap_produced(uuid, uuid, numeric, uuid, numeric, uuid[]) IS
  'Produção interna de tira por família+cor: reserva tira pronta do SKU canônico, baixa napa do restante, entra no canônico e atende demandas. Não gera OC nem cria SKU.';

-- Wrapper da assinatura antiga: resolve família+cor do produto e atende
-- só as demandas daquele PV.
CREATE OR REPLACE FUNCTION public.register_atelier_strap_produced(
  p_sale_order_id uuid,
  p_product_id uuid,
  p_strap_m numeric,
  p_napa_product_id uuid,
  p_napa_m numeric
) RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
AS $function$
DECLARE
  v_group uuid;
  v_color uuid;
  v_ids uuid[];
BEGIN
  SELECT p.group_id, public.resolve_strap_canonical_color_id(p.color)
    INTO v_group, v_color
    FROM public.products p
   WHERE p.id = p_product_id;
  IF v_group IS NULL OR v_color IS NULL THEN
    RAISE EXCEPTION 'O produto informado não é uma tira com família e cor';
  END IF;
  SELECT array_agg(d.id)
    INTO v_ids
    FROM public.sale_order_strap_demands d
    JOIN public.products p ON p.id = d.finished_product_id
   WHERE d.sale_order_id = p_sale_order_id
     AND d.is_current
     AND d.source_mode = 'internal'
     AND p.group_id = v_group
     AND public.resolve_strap_canonical_color_id(p.color) = v_color;
  RETURN public.register_atelier_internal_strap_produced(
    v_group, v_color, p_strap_m, p_napa_product_id, p_napa_m, v_ids
  );
END;
$function$;
