-- 20270109030000_os_tira_automatica_prestador.sql
-- Marcador: os_tira_automatica_prestador_20270109030000
--
-- Dono, 07/12/2026:
--   * só a overlock 5 mm é produzida na fábrica;
--   * as outras tiras vão para o prestador e a OS nasce sozinha no motor
--     (ensure_strap_production_contribution, receita executor_type = contractor);
--   * a overlock mantém a OS interna do pseudo-prestador FÁBRICA, para custo;
--   * rendimento oficial da meia cana = 52 m de tira por m de napa
--     (o Ateliê ainda lia 55 em strap_group_napa_yields).
--
-- Esta migration NÃO altera artisanal_strap_recipes nem contractors.
-- Prestador e preço das chatas ainda vão ser definidos. A trava nova de
-- receita vale só no INSERT de versão nova: um UPDATE (supersede, status)
-- nas receitas vigentes quebraria o cadastro que já está aprovado.
--
-- Sem tabela nova, então não há bloqueio extra de operador de corte.
-- Idempotente: CREATE OR REPLACE e UPDATE só onde o rendimento ainda é 55.

CREATE OR REPLACE FUNCTION public.strap_measure_is_meia_cana(p_measure_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $fn$
  SELECT EXISTS (
    SELECT 1
      FROM public.artisanal_strap_measures m
      JOIN public.artisanal_strap_types t ON t.id = m.strap_type_id
     WHERE m.id = p_measure_id
       AND t.name_norm = 'meia cana'
  );
$fn$;

REVOKE ALL ON FUNCTION public.strap_measure_is_meia_cana(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.strap_measure_is_meia_cana(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.strap_measure_is_meia_cana(uuid) IS
  'os_tira_automatica_prestador_20270109030000: medida da família meia cana.';

CREATE OR REPLACE FUNCTION public.strap_group_is_meia_cana(p_group_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $fn$
  SELECT EXISTS (
    SELECT 1
      FROM public.strap_hub_measure_group_map map
      JOIN public.artisanal_strap_measures m ON m.id = map.measure_id
      JOIN public.artisanal_strap_types t ON t.id = m.strap_type_id
     WHERE map.strap_group_id = p_group_id
       AND t.name_norm = 'meia cana'
  )
  OR EXISTS (
    SELECT 1
      FROM public.product_groups g
     WHERE g.id = p_group_id
       AND public.normalize_strap_catalog_text(g.name) LIKE '%meia cana%'
  );
$fn$;

REVOKE ALL ON FUNCTION public.strap_group_is_meia_cana(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.strap_group_is_meia_cana(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.strap_group_is_meia_cana(uuid) IS
  'os_tira_automatica_prestador_20270109030000: grupo de estoque da meia cana.';

-- Alinha a tabela que o Ateliê e o preview de consumo leem. Não mexe em receita.
UPDATE public.strap_group_napa_yields y
   SET yield_m_per_m = 52,
       updated_at = now()
 WHERE public.strap_group_is_meia_cana(y.strap_group_id)
   AND y.yield_m_per_m = 55;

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
  -- os_tira_automatica_prestador_20270109030000
  -- A falta desconta metros de itens de OS do motor (domínio strap) que não
  -- estão cancelados. O número da OS vai no details para o card abrir a OS.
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
      g.strap_default_contractor_id,
      coalesce(mos.open_m, 0) AS motor_open_m,
      mos.service_order_id,
      mos.service_order_number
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
    CASE
      WHEN public.strap_group_is_meia_cana(g.group_id)
           AND coalesce(y.yield_m_per_m, g.yield_snap, 55) = 55
        THEN 52::numeric
      ELSE coalesce(y.yield_m_per_m, g.yield_snap)
    END,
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
      WHEN CASE
             WHEN public.strap_group_is_meia_cana(g.group_id)
                  AND coalesce(y.yield_m_per_m, g.yield_snap, 55) = 55
               THEN 52::numeric
             ELSE coalesce(y.yield_m_per_m, g.yield_snap)
           END > 0
        THEN round(
          greatest(
            g.shortage_m
            - least(g.finished_available_m, g.shortage_m)
            - coalesce(j.in_progress_m, 0),
            0
          )
          / CASE
              WHEN public.strap_group_is_meia_cana(g.group_id)
                   AND coalesce(y.yield_m_per_m, g.yield_snap, 55) = 55
                THEN 52::numeric
              ELSE coalesce(y.yield_m_per_m, g.yield_snap)
            END,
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
$fn$;

REVOKE ALL ON FUNCTION public.list_atelier_strap_shortages() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_atelier_strap_shortages() TO authenticated, service_role;

COMMENT ON FUNCTION public.list_atelier_strap_shortages() IS
  'os_tira_automatica_prestador_20270109030000: falta desconta OS do motor não cancelada; meia cana em 55 vira 52.';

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
AS $fn$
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
  v_existing_os text;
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

  -- os_tira_automatica_prestador_20270109030000
  -- A OS do prestador já nasce no motor. Não cria uma segunda.
  SELECT so_os.order_number INTO v_existing_os
    FROM public.sale_order_strap_demands d
    JOIN public.service_order_items soi_os ON soi_os.sale_order_strap_demand_id = d.id
    JOIN public.service_orders so_os ON so_os.id = soi_os.service_order_id
   WHERE d.is_current
     AND d.finished_product_id = p_product_id
     AND (p_sale_order_id IS NULL OR d.sale_order_id = p_sale_order_id)
     AND so_os.service_order_domain = 'strap'
     AND so_os.archived_at IS NULL
     AND lower(btrim(coalesce(so_os.status, ''))) NOT IN ('cancelado', 'cancelada', 'cancelled')
     AND lower(btrim(coalesce(soi_os.line_status, ''))) NOT IN ('cancelado', 'cancelada', 'cancelled')
   ORDER BY so_os.created_at, so_os.id
   LIMIT 1;
  IF v_existing_os IS NOT NULL THEN
    RAISE EXCEPTION 'Já existe OS do motor para esta demanda (%). Abra a OS automática; não gere outra.', v_existing_os
      USING ERRCODE = '23505';
  END IF;

  SELECT so.order_number INTO v_order_number FROM public.sale_orders so WHERE so.id = p_sale_order_id;

  v_napa_group := private.strap_product_napa_group(p_product_id, p_sale_order_id);
  IF v_napa_group IS NULL THEN
    RAISE EXCEPTION 'Não sei de que napa é a tira % — confira a napa da tira no PV', v_strap.name;
  END IF;
  SELECT y.yield_m_per_m INTO v_yield
    FROM public.strap_group_napa_yields y
   WHERE y.strap_group_id = v_group.id AND y.napa_group_id = v_napa_group;
  IF public.strap_group_is_meia_cana(v_group.id) AND coalesce(v_yield, 55) = 55 THEN
    v_yield := 52;
  END IF;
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
$fn$;

REVOKE ALL ON FUNCTION public.generate_atelier_strap_service(uuid, uuid, numeric, uuid, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_atelier_strap_service(uuid, uuid, numeric, uuid, uuid, numeric) TO authenticated, service_role;

COMMENT ON FUNCTION public.generate_atelier_strap_service(uuid, uuid, numeric, uuid, uuid, numeric) IS
  'os_tira_automatica_prestador_20270109030000: recusa OS quando o motor já tem uma. Reserva de estoque (metros 0) segue. Meia cana 55 vira 52.';

-- Pendência de cadastro: medida de prestador sem prestador ativo e preço > 0.
-- A overlock 5 mm fica de fora (OS interna da FÁBRICA).
CREATE OR REPLACE FUNCTION public.list_strap_setup_pendencias()
 RETURNS TABLE(kind text, sheet_id uuid, sheet_label text, line_label text, group_id uuid, message text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $fn$
  SELECT x.kind, x.sheet_id, x.sheet_label, x.line_label, x.group_id, x.message
    FROM (
      SELECT 'ficha_sem_grupo'::text AS kind,
             ts.id AS sheet_id,
             coalesce(nullif(ts.code, ''), nullif(ts.name, ''), ts.id::text) AS sheet_label,
             coalesce(nullif(l.value ->> 'label', ''), 'TIRA ' || l.ord) AS line_label,
             NULL::uuid AS group_id,
             'A linha de tira não diz qual tira (grupo de estoque) usar — edite a ficha e escolha o grupo.'::text AS message
        FROM public.technical_sheets ts
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(ts.strap_colors) = 'array' THEN ts.strap_colors ELSE '[]'::jsonb END
        ) WITH ORDINALITY l(value, ord)
       WHERE ts.retired_at IS NULL
         AND coalesce(l.value ->> 'group_id', '') !~* '^[0-9a-f-]{36}$'
         AND coalesce(l.value ->> 'identity_group_id', '') !~* '^[0-9a-f-]{36}$'
      UNION ALL
      SELECT 'grupo_sem_origem',
             NULL::uuid,
             g.name,
             ''::text,
             g.id,
             'Grupo de tira sem origem — defina Comprar pronto, Fábrica ou Prestador na janela do grupo (Estoque → Grupos). Até lá a falta vai para a compra.'
        FROM public.product_groups g
       WHERE coalesce(g.is_artisanal_strap, false)
         AND g.strap_origin IS NULL
      UNION ALL
      SELECT 'sem_prestador_padrao',
             NULL::uuid,
             t.name,
             m.display_name,
             map.strap_group_id,
             'Falta prestador padrão'
        FROM public.artisanal_strap_measures m
        JOIN public.artisanal_strap_types t ON t.id = m.strap_type_id
        LEFT JOIN public.strap_hub_measure_group_map map ON map.measure_id = m.id
       WHERE m.active
         AND t.active
         AND NOT (t.name_norm = 'tira overlock' AND m.finished_width_mm = 5)
         AND NOT EXISTS (
           SELECT 1
             FROM public.artisanal_strap_recipes ok
             JOIN public.contractors c2 ON c2.id = ok.default_contractor_id AND c2.active
            WHERE ok.measure_id = m.id
              AND ok.status = 'approved'
              AND ok.valid_to IS NULL
              AND ok.executor_type = 'contractor'
              AND coalesce(ok.transformation_cost_per_m, 0) > 0
              AND public.normalize_strap_catalog_text(c2.name) IS DISTINCT FROM 'fabrica'
         )
         AND (
           EXISTS (
             SELECT 1
               FROM public.artisanal_strap_recipes r
               LEFT JOIN public.contractors c ON c.id = r.default_contractor_id
              WHERE r.measure_id = m.id
                AND r.status = 'approved'
                AND r.valid_to IS NULL
                AND (
                  (
                    r.executor_type = 'contractor'
                    AND (
                      r.default_contractor_id IS NULL
                      OR NOT coalesce(c.active, false)
                      OR coalesce(r.transformation_cost_per_m, 0) <= 0
                      OR public.normalize_strap_catalog_text(c.name) = 'fabrica'
                    )
                  )
                  OR (
                    r.executor_type = 'factory'
                    AND m.origem_padrao IS DISTINCT FROM 'sempre_fabrica'
                  )
                )
           )
           OR (
             m.origem_padrao = 'sempre_prestador'
             AND NOT EXISTS (
               SELECT 1
                 FROM public.artisanal_strap_recipes r
                WHERE r.measure_id = m.id
                  AND r.status = 'approved'
                  AND r.valid_to IS NULL
             )
           )
         )
    ) x
   WHERE public.is_approved_user()
   ORDER BY x.kind, x.sheet_label, x.line_label;
$fn$;

REVOKE ALL ON FUNCTION public.list_strap_setup_pendencias() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_strap_setup_pendencias() TO authenticated, service_role;

COMMENT ON FUNCTION public.list_strap_setup_pendencias() IS
  'os_tira_automatica_prestador_20270109030000: inclui sem_prestador_padrao (Falta prestador padrão). Overlock 5 mm não entra.';

CREATE OR REPLACE FUNCTION public.tg_validate_artisanal_strap_recipe()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_profile public.base_material_width_profiles%ROWTYPE;
  v_origem text;
  v_type_norm text;
  v_width numeric;
  v_contractor_norm text;
BEGIN
  SELECT * INTO v_profile
    FROM public.base_material_width_profiles
   WHERE id = NEW.base_width_profile_id;

  IF NOT FOUND OR v_profile.base_group_id <> NEW.base_group_id THEN
    RAISE EXCEPTION 'Perfil de largura nao pertence a base da receita';
  END IF;
  IF abs(v_profile.usable_width_mm - NEW.usable_base_width_mm_snapshot) > 0.000001 THEN
    RAISE EXCEPTION 'Snapshot de largura deve ser exatamente o perfil escolhido';
  END IF;

  IF NEW.status IN ('pending_approval', 'approved') THEN
    IF v_profile.status <> 'approved' OR v_profile.valid_to IS NOT NULL THEN
      RAISE EXCEPTION 'Receita pendente/aprovada exige perfil vigente aprovado';
    END IF;
    IF NOT EXISTS (
      SELECT 1
        FROM public.artisanal_strap_measures m
        JOIN public.artisanal_strap_types t ON t.id = m.strap_type_id
       WHERE m.id = NEW.measure_id AND m.active AND t.active
    ) THEN
      RAISE EXCEPTION 'Medida/familia inativa nao aceita receita vigente';
    END IF;
  END IF;

  IF NEW.executor_type = 'contractor' AND NOT EXISTS (
    SELECT 1 FROM public.contractors c
     WHERE c.id = NEW.default_contractor_id AND c.active
  ) THEN
    RAISE EXCEPTION 'Terceirizado padrao inexistente ou inativo';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status IN ('approved', 'superseded', 'archived') THEN
    IF OLD.status = 'approved' AND NEW.status NOT IN ('approved', 'superseded', 'suspended') THEN
      RAISE EXCEPTION 'Transicao invalida de receita aprovada';
    ELSIF OLD.status IN ('superseded', 'archived') AND to_jsonb(NEW) <> to_jsonb(OLD) THEN
      RAISE EXCEPTION 'Receita superseded/archived e imutavel';
    END IF;
  END IF;

  -- os_tira_automatica_prestador_20270109030000
  -- Só INSERT de versão nova. Receitas vigentes de chata ainda não têm
  -- prestador nem preço: aplicar no UPDATE impediria superseder a linha atual.
  IF TG_OP = 'INSERT' THEN
    SELECT m.origem_padrao, t.name_norm, m.finished_width_mm
      INTO v_origem, v_type_norm, v_width
      FROM public.artisanal_strap_measures m
      JOIN public.artisanal_strap_types t ON t.id = m.strap_type_id
     WHERE m.id = NEW.measure_id;

    IF NEW.executor_type = 'factory' AND v_origem IS DISTINCT FROM 'sempre_fabrica' THEN
      RAISE EXCEPTION 'Executor fábrica só é aceito quando a medida tem origem padrão sempre_fabrica';
    END IF;

    IF NEW.executor_type = 'contractor' AND coalesce(NEW.transformation_cost_per_m, 0) <= 0 THEN
      RAISE EXCEPTION 'Receita de prestador exige custo de mão de obra maior que zero';
    END IF;

    IF NEW.default_contractor_id IS NOT NULL THEN
      SELECT public.normalize_strap_catalog_text(c.name)
        INTO v_contractor_norm
        FROM public.contractors c
       WHERE c.id = NEW.default_contractor_id;
      IF v_contractor_norm = 'fabrica'
         AND NOT (v_type_norm = 'tira overlock' AND v_width = 5) THEN
        RAISE EXCEPTION 'O prestador FÁBRICA só é aceito na overlock 5 mm';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION public.tg_validate_artisanal_strap_recipe() IS
  'os_tira_automatica_prestador_20270109030000: no INSERT, fábrica só com sempre_fabrica; contractor com custo > 0; FÁBRICA só na overlock 5 mm. UPDATE de receita vigente não aplica essa trava.';

-- Motor: snapshot 55 da meia cana passa a 52 na contribuição e no replanejamento.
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
  -- os_tira_automatica_prestador_20270109030000
  -- Meia cana oficial: 52 m de tira por m de napa. O 55 era o rendimento velho
  -- que o Ateliê ainda lia. Snapshot nulo ou 55 passa a 52; outro número fica.
  IF public.strap_measure_is_meia_cana(v_recipe.measure_id)
     AND coalesce(v_yield, 55) = 55 THEN
    v_yield := 52;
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
      confirmed_yield_snapshot = CASE
        WHEN public.strap_measure_is_meia_cana(v_recipe.measure_id) THEN v_yield
        ELSE i.confirmed_yield_snapshot
      END,
      planned_base_m = x.total_m / CASE
        WHEN public.strap_measure_is_meia_cana(v_recipe.measure_id) THEN v_yield
        ELSE i.confirmed_yield_snapshot
      END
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
      confirmed_yield_snapshot = CASE
        WHEN public.strap_measure_is_meia_cana(v_recipe.measure_id) THEN v_yield
        ELSE confirmed_yield_snapshot
      END,
      planned_base_m = (planned_finished_m + p_finished_m) / CASE
        WHEN public.strap_measure_is_meia_cana(v_recipe.measure_id) THEN v_yield
        ELSE confirmed_yield_snapshot
      END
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
  'os_tira_automatica_prestador_20270109030000: meia cana com rendimento 55 ou nulo usa 52 m/m. OS de contractor continua automática.';
