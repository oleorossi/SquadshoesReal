-- Ateliê › Tiras (prestador): o botão deixa de comprar a base (napa).
--
-- A base da tira (ex.: GLOW METALIC para Meia Cana) já é comprada
-- AUTOMATICAMENTE pelo motor strap_demand (OC "Pedido de tiras"). O botão antigo
-- (generate_atelier_strap_purchase_and_service) criava uma segunda OC da mesma
-- napa. Esta função cria só a OS de mão de obra e o trabalho do Ateliê
-- (strap_atelier_jobs, sem OC), para o recebimento continuar como antes.
-- Reserva de estoque pronto (p_strap_m = 0) segue igual.
--
-- A função antiga continua no banco (não é removida). Não liga flags.
-- Marcador: atelier_tiras_prestador_gerar_os_sem_oc_20270107020000

CREATE OR REPLACE FUNCTION public.generate_atelier_strap_service(
  p_sale_order_id uuid,
  p_product_id uuid,
  p_strap_m numeric,
  p_napa_product_id uuid DEFAULT NULL::uuid,
  p_contractor_id uuid DEFAULT NULL::uuid,
  p_labor_cost_per_m numeric DEFAULT NULL::numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_strap public.products%ROWTYPE;
  v_group public.product_groups%ROWTYPE;
  v_napa public.products%ROWTYPE;
  v_napa_group uuid;
  v_yield numeric;
  v_napa_m numeric;
  v_price numeric;
  v_contractor public.contractors%ROWTYPE;
  v_labor numeric;
  v_order_number text;
  v_job_id uuid := gen_random_uuid();
  v_color_id uuid;
  v_allocated jsonb;
  v_so_id uuid;
  v_qty integer;
BEGIN
  IF NOT public.is_approved_user()
     OR NOT public.user_has_any_role(ARRAY['admin', 'gerente']) THEN
    RAISE EXCEPTION 'Gerar OS exige Administração ou Gerência'
      USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_strap_m, 0) < 0 THEN
    RAISE EXCEPTION 'Metros de tira inválidos';
  END IF;
  SELECT * INTO v_strap FROM public.products WHERE id = p_product_id;
  SELECT * INTO v_group FROM public.product_groups WHERE id = v_strap.group_id;
  IF v_strap.id IS NULL THEN
    RAISE EXCEPTION 'O produto informado não é uma tira';
  END IF;
  PERFORM private._assert_atelier_strap_is_artisanal(v_group);
  v_color_id := public.resolve_strap_canonical_color_id(v_strap.color);
  v_allocated := private.allocate_atelier_finished_strap_stock(v_group.id, v_color_id, NULL);
  IF coalesce(p_strap_m, 0) <= 0 THEN
    RETURN jsonb_build_object(
      'ok', true,
      'purchase_order_created', false,
      'purchase_order_id', NULL,
      'allocated_stock', v_allocated,
      'reason', 'somente_reserva_estoque'
    );
  END IF;
  SELECT so.order_number INTO v_order_number FROM public.sale_orders so WHERE so.id = p_sale_order_id;

  v_napa_group := private.strap_product_napa_group(p_product_id, p_sale_order_id);
  IF v_napa_group IS NULL THEN
    RAISE EXCEPTION 'Não sei de que napa é a tira % — confira a napa da tira no PV', v_strap.name;
  END IF;
  SELECT y.yield_m_per_m INTO v_yield
    FROM public.strap_group_napa_yields y
   WHERE y.strap_group_id = v_group.id AND y.napa_group_id = v_napa_group;
  IF v_yield IS NULL THEN
    RAISE EXCEPTION 'Informe o rendimento de % na napa antes de gerar a OS', v_group.name;
  END IF;
  SELECT * INTO v_napa FROM public.products
   WHERE id = coalesce(p_napa_product_id, private.strap_napa_product_for(p_product_id, v_napa_group));
  IF v_napa.id IS NULL THEN
    RAISE EXCEPTION 'Não há napa da cor % para a tira %', v_strap.color, v_strap.name;
  END IF;
  v_price := coalesce(nullif(v_napa.purchase_price, 0), nullif(v_napa.unit_price, 0), 0);
  SELECT * INTO v_contractor FROM public.contractors
   WHERE id = coalesce(p_contractor_id, v_group.strap_default_contractor_id);
  IF v_contractor.id IS NULL THEN
    RAISE EXCEPTION 'Escolha o prestador da tira (o grupo % não tem prestador padrão)', v_group.name;
  END IF;
  v_labor := coalesce(p_labor_cost_per_m, v_group.strap_labor_cost_per_m, 0);
  v_napa_m := ceil(p_strap_m / v_yield * 100) / 100;

  v_qty := greatest(ceil(p_strap_m)::integer, 1);
  INSERT INTO public.service_orders (
    contractor_id, description, quantity, unit_price, total_value, status, notes,
    material_name, material_meters, material_color, sale_order_id, service_order_domain
  ) VALUES (
    v_contractor.id,
    'Tira ' || v_strap.name || coalesce(' — ' || v_order_number, ''),
    v_qty,
    v_labor,
    round(v_qty * v_labor, 2),
    'Pendente',
    'Mão de obra de tira: ' || round(p_strap_m, 2) || ' m × R$ ' || round(v_labor, 4) || '/m. '
      || 'Napa: ' || v_napa_m || ' m de ' || v_napa.name
      || ' (comprada automaticamente na OC "Pedido de tiras").',
    v_napa.name,
    v_napa_m,
    v_napa.color,
    p_sale_order_id,
    'generic'
  ) RETURNING id INTO v_so_id;

  INSERT INTO public.strap_atelier_jobs (
    id, sale_order_id, product_id, origin, strap_m, napa_product_id, napa_m, napa_unit_cost,
    yield_m_per_m, contractor_id, labor_cost_per_m, purchase_order_id, service_order_id,
    napa_settled, status, created_by
  ) VALUES (
    v_job_id, p_sale_order_id, p_product_id, 'prestador', p_strap_m, v_napa.id, v_napa_m, v_price,
    v_yield, v_contractor.id, v_labor, NULL, v_so_id,
    true, 'aberto', auth.uid()
  );

  RETURN jsonb_build_object(
    'ok', true, 'job_id', v_job_id,
    'purchase_order_created', false,
    'service_order_id', v_so_id,
    'napa', v_napa.name, 'napa_m', v_napa_m,
    'contractor', v_contractor.name
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.generate_atelier_strap_service(uuid, uuid, numeric, uuid, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_atelier_strap_service(uuid, uuid, numeric, uuid, uuid, numeric) TO authenticated, service_role;

COMMENT ON FUNCTION public.generate_atelier_strap_service(uuid, uuid, numeric, uuid, uuid, numeric) IS
  'atelier_tiras_prestador_gerar_os_sem_oc_20270107020000: só OS de mão de obra; a base é comprada pelo motor strap_demand.';
