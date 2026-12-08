-- A ficha deixa de recusar tira artesanal sem receita no Hub.
-- strap_line_viability marca o caso como aviso (viable) na ficha.
-- Os demais casos inviáveis continuam bloqueando, inclusive no PV.
-- CREATE OR REPLACE. SECURITY DEFINER, search_path e ACL iguais aos de 20270108010000.
-- Não grava cadastro nem saldo. Não cria tabela.

CREATE OR REPLACE FUNCTION public.strap_line_viability(
  p_line jsonb,
  p_scope text DEFAULT 'pv',
  p_sourcing jsonb DEFAULT NULL,
  p_sheet_base_group_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_line jsonb := coalesce(p_line, '{}'::jsonb);
  v_src jsonb := CASE WHEN jsonb_typeof(p_sourcing) = 'object' THEN p_sourcing ELSE '{}'::jsonb END;
  v_basis text := coalesce(nullif(p_line ->> 'identity_basis', ''), 'reference_base');
  v_line_id text := coalesce(nullif(p_line ->> 'technical_strap_line_id', ''), nullif(p_line ->> 'id', ''));
  v_label text := coalesce(nullif(btrim(p_line ->> 'label'), ''), 'Tira');
  v_group_name text := coalesce(nullif(btrim(p_line ->> 'group_name'), ''), nullif(btrim(p_line ->> 'base_group_name'), ''), '');
  v_color text := nullif(btrim(coalesce(p_line ->> 'color', '')), '');
  v_measure public.artisanal_strap_measures%ROWTYPE;
  v_measure_id uuid := public.try_parse_uuid(p_line ->> 'measure_id');
  v_identity_group uuid := coalesce(public.try_parse_uuid(p_line ->> 'identity_group_id'), public.try_parse_uuid(p_line ->> 'group_id'));
  v_color_id uuid := coalesce(public.try_parse_uuid(p_line ->> 'color_id'), public.try_parse_uuid(v_src ->> 'color_id'));
  v_base_group uuid;
  v_material_mode text := coalesce(nullif(p_line ->> 'material_mode', ''), 'follow_reference');
  v_base_set uuid[];
  v_pinned uuid := coalesce(public.try_parse_uuid(v_src ->> 'finished_product_id'), public.try_parse_uuid(p_line ->> 'finished_product_id'));
  v_src_variant uuid := public.try_parse_uuid(v_src ->> 'strap_variant_id');
  v_src_mode text := nullif(v_src ->> 'source_mode', '');
  v_pv_origem text := nullif(p_line ->> 'pv_origem', '');
  v_origin text;
  v_default_origin text;
  v_prest_ok boolean := false;
  v_prest_code text;
  v_buy_ok boolean := false;
  v_buy_code text;
  v_avail jsonb;
  v_variant record;
  v_exact boolean;
  v_reasons jsonb := '[]'::jsonb;
  v_warnings jsonb := '[]'::jsonb;
  v_viable boolean;
  v_has_m_sku boolean;
  v_sku_supplier boolean;
  v_sku_price boolean;
  v_sheet_warning boolean := false;
BEGIN
  IF p_scope NOT IN ('ficha', 'pv') THEN
    RAISE EXCEPTION 'strap_line_viability: escopo inválido %', p_scope;
  END IF;

  -- Material-base da linha.
  v_base_group := coalesce(
    public.try_parse_uuid(p_line ->> 'base_group_id'),
    public.try_parse_uuid(v_src ->> 'base_group_id'),
    CASE WHEN v_material_mode = 'fixed_group' THEN public.try_parse_uuid(p_line ->> 'material_group_id') END
  );
  IF v_base_group IS NOT NULL THEN
    v_base_set := ARRAY[v_base_group];
  ELSIF v_material_mode = 'select_on_order'
        AND jsonb_typeof(p_line -> 'allowed_material_group_ids') = 'array'
        AND jsonb_array_length(p_line -> 'allowed_material_group_ids') > 0 THEN
    SELECT array_agg(public.try_parse_uuid(x.value #>> '{}'))
      INTO v_base_set
      FROM jsonb_array_elements(p_line -> 'allowed_material_group_ids') x(value);
  ELSIF p_sheet_base_group_id IS NOT NULL THEN
    v_base_set := ARRAY[p_sheet_base_group_id];
  END IF;

  -- Linha legada sem medida do Hub: o grupo de estoque da tira identifica a
  -- medida pela ponte strap_hub_measure_group_map (mesma ponte do motor e do
  -- tg_validate_technical_strap_identity). Sem isso, I110/110750/101363/SP117/
  -- I90I seriam travadas por engano.
  IF v_measure_id IS NULL THEN
    SELECT map.measure_id INTO v_measure_id
      FROM public.strap_hub_measure_group_map map
     WHERE map.strap_group_id = public.try_parse_uuid(p_line ->> 'group_id')
     LIMIT 1;
  END IF;
  IF v_measure_id IS NOT NULL THEN
    SELECT * INTO v_measure FROM public.artisanal_strap_measures WHERE id = v_measure_id;
  END IF;

  -- ── Tira comprada pronta por identidade (Strass): SKU do grupo acabado ──
  IF v_basis = 'finished_product_group' THEN
    v_prest_ok := false;
    v_prest_code := 'tira_pronta_sem_prestador';
    IF v_identity_group IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.product_groups g WHERE g.id = v_identity_group) THEN
      SELECT
        coalesce(bool_or(true), false),
        coalesce(bool_or(p.supplier_id IS NOT NULL OR p.preferred_supplier_id IS NOT NULL), false),
        coalesce(bool_or(coalesce(nullif(p.purchase_price, 0), nullif(p.unit_price, 0)) > 0), false)
        INTO v_has_m_sku, v_sku_supplier, v_sku_price
        FROM public.products p
       WHERE p.group_id = v_identity_group AND p.active AND p.unit = 'm';
      IF v_pinned IS NOT NULL THEN
        v_buy_ok := EXISTS (
          SELECT 1 FROM public.products p
           WHERE p.id = v_pinned AND p.active AND p.unit = 'm' AND p.group_id = v_identity_group
        );
        v_buy_code := CASE WHEN v_buy_ok THEN NULL ELSE 'finished_product_inactive_or_invalid' END;
      ELSE
        -- Sem SKU ainda, o PV cria o SKU do grupo ao salvar (resolve_strap_sku).
        v_buy_ok := v_has_m_sku OR public.is_ready_made_strap_group(v_identity_group);
        v_buy_code := CASE WHEN v_buy_ok THEN NULL ELSE 'grupo_acabado_invalido' END;
      END IF;
      IF v_buy_ok AND NOT v_has_m_sku THEN
        v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
          'code', 'sku_criado_no_pedido',
          'message', 'Grupo sem SKU ativo: o pedido cria o SKU e a OC sai sem fornecedor ("A definir").'));
      ELSIF v_buy_ok AND NOT v_sku_supplier THEN
        v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
          'code', 'sku_sem_fornecedor',
          'message', 'Nenhum SKU do grupo tem fornecedor: a OC sai em "A definir".'));
      ELSIF v_buy_ok AND NOT v_sku_price THEN
        v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
          'code', 'sku_sem_preco',
          'message', 'Nenhum SKU do grupo tem preço: a OC sai em rascunho para preencher o preço.'));
      END IF;
    ELSE
      v_buy_ok := false;
      v_buy_code := 'grupo_acabado_invalido';
    END IF;
    v_origin := 'comprar_pronto';
    v_default_origin := 'comprar_pronto';

  -- ── Tira por material-base (napa): prestador × comprar pronto ──
  ELSE
    IF v_measure.id IS NULL THEN
      v_prest_code := 'medida_ausente';
      v_buy_code := 'medida_ausente';
    ELSE
      v_exact := p_scope = 'pv' AND v_base_group IS NOT NULL AND v_color_id IS NOT NULL;

      FOR v_variant IN
        SELECT v.id
          FROM public.artisanal_strap_variants v
         WHERE v.measure_id = v_measure.id
           AND v.identity_basis = 'reference_base'
           AND (v_base_set IS NULL OR v.base_group_id = ANY(v_base_set))
           AND (NOT v_exact OR (v.base_group_id = v_base_group AND v.color_id = v_color_id))
         ORDER BY (v.status = 'active') DESC, v.updated_at DESC NULLS LAST
      LOOP
        v_avail := public.resolve_artisanal_strap_source_availability(v_variant.id);
        IF coalesce((v_avail ->> 'internal_production_allowed')::boolean, false) THEN
          v_prest_ok := true;
        ELSIF v_prest_code IS NULL THEN
          v_prest_code := nullif(v_avail ->> 'internal_block_reason', '');
        END IF;
        IF coalesce((v_avail ->> 'buy_ready_purchase_allowed')::boolean, false) THEN
          v_buy_ok := true;
        ELSIF v_buy_code IS NULL THEN
          v_buy_code := nullif(v_avail ->> 'buy_ready_block_reason', '');
        END IF;
      END LOOP;

      -- Prestador sem variante exata: o PV cadastra a variante na hora
      -- (ensure_sale_order_internal_strap_materials) se houver receita aprovada
      -- para a medida + material e o SKU oficial do material na cor.
      IF NOT v_prest_ok AND (v_prest_code IS NULL OR NOT v_exact) THEN
        IF EXISTS (
          SELECT 1 FROM public.artisanal_strap_recipes r
           WHERE r.measure_id = v_measure.id
             AND (v_base_set IS NULL OR r.base_group_id = ANY(v_base_set))
             AND r.status = 'approved'
             AND r.valid_from <= now()
             AND (r.valid_to IS NULL OR r.valid_to > now())
             AND (
               NOT v_exact
               OR EXISTS (
                 SELECT 1
                   FROM public.base_material_color_official_products op
                   JOIN public.products bp ON bp.id = op.official_product_id AND bp.active
                  WHERE op.base_group_id = v_base_group
                    AND op.color_id = v_color_id
                    AND op.status = 'active'
               )
             )
        ) THEN
          v_prest_ok := true;
          v_prest_code := NULL;
        ELSIF v_prest_code IS NULL THEN
          v_prest_code := 'sem_variante_producao';
        END IF;
      END IF;
      IF v_prest_ok THEN v_prest_code := NULL; END IF;

      -- Comprar pronto: SKU acabado fixado no sourcing também é caminho válido
      -- (sync_buy_ready_strap_sku_reservations_for_sale_order).
      IF NOT v_buy_ok AND v_pinned IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.products p WHERE p.id = v_pinned AND p.active AND p.unit = 'm'
      ) THEN
        v_buy_ok := true;
      END IF;
      IF v_buy_ok THEN
        v_buy_code := NULL;
      ELSIF v_buy_code IS NULL THEN
        v_buy_code := 'sem_item_pronto';
      END IF;
    END IF;

    v_default_origin := CASE
      WHEN v_measure.origem_padrao = 'sempre_sku_acabado' THEN 'comprar_pronto'
      ELSE 'prestador'
    END;
    v_origin := CASE
      WHEN v_pv_origem = 'sku_acabado' THEN 'comprar_pronto'
      WHEN v_pv_origem IN ('fabrica', 'prestador') THEN 'prestador'
      WHEN v_src_mode = 'buy_ready' THEN 'comprar_pronto'
      WHEN v_src_mode = 'internal' THEN 'prestador'
      ELSE v_default_origin
    END;
  END IF;

  -- ficha_tira_sem_os_ate_receita_20270109110000
  -- Grupo: identity_group_id e, só se faltar, group_id (v_identity_group).
  -- reference_base sem receita nem variante, com grupo artesanal e sem origem
  -- de tira pronta: a ficha salva. Aviso, não bloqueio. O PV continua exigindo
  -- receita para prometer OS.
  IF v_basis = 'reference_base'
     AND NOT v_prest_ok
     AND v_measure.id IS NOT NULL
     AND v_measure.origem_padrao IS DISTINCT FROM 'sempre_sku_acabado'
     AND v_identity_group IS NOT NULL
     AND NOT public.is_ready_made_strap_group(v_identity_group)
     AND NOT EXISTS (
       SELECT 1 FROM public.artisanal_strap_variants finished
        WHERE finished.measure_id = v_measure.id
          AND finished.status = 'active'
          AND finished.identity_basis = 'finished_product_group'
     )
     AND EXISTS (
       SELECT 1 FROM public.product_groups strap_group
        WHERE strap_group.id = v_identity_group
          AND (
            strap_group.is_artisanal_strap
            OR strap_group.strap_origin IN ('prestador', 'fabrica')
          )
     )
  THEN
    v_sheet_warning := true;
  END IF;

  IF p_scope = 'ficha' AND v_sheet_warning THEN
    v_viable := true;
    v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
      'code', 'sem_receita_sem_os',
      'origin', 'prestador',
      'message', 'A ficha salva com aviso. Esta tira não gera ordem de compra nem OS até ter receita aprovada e prestador.'
    ));
  ELSIF p_scope = 'ficha' THEN
    v_viable := v_prest_ok OR v_buy_ok;
    IF NOT v_viable THEN
      v_reasons := jsonb_build_array(jsonb_build_object(
        'code', coalesce(CASE WHEN v_basis = 'finished_product_group' THEN v_buy_code ELSE v_prest_code END, 'cadastro_incompleto'),
        'origin', CASE WHEN v_basis = 'finished_product_group' THEN 'comprar_pronto' ELSE 'prestador' END,
        'message', private.strap_viability_reason_text(
          CASE WHEN v_basis = 'finished_product_group' THEN v_buy_code ELSE v_prest_code END)
      ));
      IF v_basis <> 'finished_product_group' AND v_buy_code IS DISTINCT FROM v_prest_code THEN
        v_reasons := v_reasons || jsonb_build_array(jsonb_build_object(
          'code', v_buy_code, 'origin', 'comprar_pronto',
          'message', private.strap_viability_reason_text(v_buy_code)));
      END IF;
    ELSIF v_default_origin = 'prestador' AND NOT v_prest_ok THEN
      v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
        'code', 'padrao_inviavel',
        'message', 'Prestador (padrão do catálogo) não gera OS: ' || private.strap_viability_reason_text(v_prest_code)
          || '. No pedido, só "Comprar pronto" fica liberado.'));
    ELSIF v_default_origin = 'comprar_pronto' AND NOT v_buy_ok THEN
      v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
        'code', 'padrao_inviavel',
        'message', 'Comprar pronto (padrão do catálogo) não gera OC: ' || private.strap_viability_reason_text(v_buy_code)
          || '. No pedido, só "Prestador" fica liberado.'));
    END IF;
  ELSE
    v_viable := CASE v_origin WHEN 'comprar_pronto' THEN v_buy_ok ELSE v_prest_ok END;
    IF NOT v_viable THEN
      v_reasons := jsonb_build_array(jsonb_build_object(
        'code', CASE v_origin WHEN 'comprar_pronto' THEN v_buy_code ELSE v_prest_code END,
        'origin', v_origin,
        'message', private.strap_viability_reason_text(
          CASE v_origin WHEN 'comprar_pronto' THEN v_buy_code ELSE v_prest_code END)));
    END IF;
    -- Estado já congelado que o motor descartaria (independe do cadastro).
    IF v_basis = 'reference_base'
       AND v_src_mode = 'buy_ready'
       AND v_src_variant IS NULL
       AND public.try_parse_uuid(v_src ->> 'finished_product_id') IS NULL
       AND NOT v_buy_ok THEN
      v_reasons := v_reasons || jsonb_build_array(jsonb_build_object(
        'code', 'motor_descarta', 'origin', 'comprar_pronto',
        'message', private.strap_viability_reason_text('motor_descarta')));
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'line_id', v_line_id,
    'measure_id', v_measure_id,
    'base_group_id', CASE WHEN coalesce(array_length(v_base_set, 1), 0) = 1 THEN v_base_set[1] END,
    'color_id', v_color_id,
    'label', v_label,
    'group_name', v_group_name,
    'color', v_color,
    'scope', p_scope,
    'identity_basis', v_basis,
    'origin', v_origin,
    'default_origin', v_default_origin,
    'viable', v_viable,
    'options', jsonb_build_object(
      'prestador', jsonb_build_object('ok', v_prest_ok, 'code', v_prest_code,
        'message', CASE WHEN v_prest_ok THEN NULL ELSE private.strap_viability_reason_text(v_prest_code) END),
      'comprar_pronto', jsonb_build_object('ok', v_buy_ok, 'code', v_buy_code,
        'message', CASE WHEN v_buy_ok THEN NULL ELSE private.strap_viability_reason_text(v_buy_code) END)
    ),
    'reasons', v_reasons,
    'warnings', v_warnings
  );
END;
$fn$;


COMMENT ON FUNCTION public.strap_line_viability(jsonb, text, jsonb, uuid) IS
  'ficha_tira_sem_os_ate_receita_20270109110000: reference_base artesanal sem origem no Hub salva a ficha com aviso e não gera OC/OS. Demais casos inviáveis continuam bloqueando.';

REVOKE ALL ON FUNCTION public.strap_line_viability(jsonb, text, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.strap_line_viability(jsonb, text, jsonb, uuid) TO service_role;

-- Selo de mão de obra: o board passa a dizer se o grupo tem prestador, sem expor valor.
CREATE OR REPLACE FUNCTION public.list_strap_measure_yield_board()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_result jsonb := '[]'::jsonb;
  m record;
  v_strap_group_id uuid;
  v_uses_napa boolean;
  v_band numeric;
  v_families jsonb;
  v_geometries jsonb;
  v_has_yield boolean;
  v_sample_yield numeric;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Não autorizado' USING ERRCODE = '42501';
  END IF;

  FOR m IN
    SELECT meas.id AS measure_id,
           meas.display_name,
           meas.finished_width_mm,
           meas.active AS measure_active,
           t.id AS type_id,
           t.name AS type_name,
           t.active AS type_active,
           map.strap_group_id,
           g.name AS strap_group_name,
           coalesce(g.strap_uses_napa, true) AS uses_napa,
           g.strap_cut_band_width_mm,
           g.strap_origin,
           g.strap_labor_cost_per_m,
           (g.strap_default_contractor_id IS NOT NULL) AS strap_has_contractor
      FROM public.artisanal_strap_measures meas
      JOIN public.artisanal_strap_types t ON t.id = meas.strap_type_id
      LEFT JOIN public.strap_hub_measure_group_map map ON map.measure_id = meas.id
      LEFT JOIN public.product_groups g ON g.id = map.strap_group_id
     WHERE meas.active
     ORDER BY t.name, meas.finished_width_mm, meas.display_name
  LOOP
    v_strap_group_id := m.strap_group_id;
    v_uses_napa := coalesce(m.uses_napa, true);
    v_band := m.strap_cut_band_width_mm;
    v_families := '[]'::jsonb;
    v_geometries := '[]'::jsonb;
    v_has_yield := false;
    v_sample_yield := NULL;

    IF v_strap_group_id IS NOT NULL AND v_uses_napa THEN
      SELECT coalesce(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.napa_group_name), '[]'::jsonb)
        INTO v_families
        FROM (
          SELECT g.id AS napa_group_id,
                 g.name AS napa_group_name,
                 d.width_mm,
                 d.length_mm,
                 y.yield_m_per_m,
                 (SELECT n.min_mm FROM public.napa_geometry_normalized(d.width_mm, d.length_mm) n) AS geom_min_mm,
                 (SELECT n.max_mm FROM public.napa_geometry_normalized(d.width_mm, d.length_mm) n) AS geom_max_mm
            FROM public.product_groups g
            CROSS JOIN LATERAL public.napa_group_sheet_dims(g.id) d
            LEFT JOIN public.strap_group_napa_yields y
              ON y.strap_group_id = v_strap_group_id AND y.napa_group_id = g.id
           WHERE public.strap_base_group_is_eligible(g.id)
        ) x;

      SELECT coalesce(bool_or(y.yield_m_per_m > 0), false),
             max(y.yield_m_per_m)
        INTO v_has_yield, v_sample_yield
        FROM public.strap_group_napa_yields y
       WHERE y.strap_group_id = v_strap_group_id;

      -- Agrupa famílias por geometria para a UI (um campo por bobina).
      SELECT coalesce(jsonb_agg(row_to_json(g)::jsonb ORDER BY g.geom_max_mm DESC, g.geom_min_mm), '[]'::jsonb)
        INTO v_geometries
        FROM (
          SELECT
            (SELECT n.min_mm FROM public.napa_geometry_normalized(f.width_mm, f.length_mm) n) AS geom_min_mm,
            (SELECT n.max_mm FROM public.napa_geometry_normalized(f.width_mm, f.length_mm) n) AS geom_max_mm,
            max(f.yield_m_per_m) AS yield_m_per_m,
            count(*)::int AS family_count,
            jsonb_agg(f.napa_group_name ORDER BY f.napa_group_name) AS family_names,
            bool_or(coalesce(f.yield_m_per_m, 0) > 0) AS has_yield
          FROM jsonb_to_recordset(v_families) AS f(
            napa_group_id uuid,
            napa_group_name text,
            width_mm numeric,
            length_mm numeric,
            yield_m_per_m numeric,
            geom_min_mm numeric,
            geom_max_mm numeric
          )
          GROUP BY 1, 2
        ) g;
    END IF;

    v_result := v_result || jsonb_build_array(jsonb_build_object(
      'measure_id', m.measure_id,
      'type_id', m.type_id,
      'type_name', m.type_name,
      'display_name', m.display_name,
      'finished_width_mm', m.finished_width_mm,
      'measure_active', m.measure_active AND m.type_active,
      'strap_group_id', v_strap_group_id,
      'strap_group_name', m.strap_group_name,
      'uses_napa', v_uses_napa,
      'cut_band_width_mm', v_band,
      'strap_origin', m.strap_origin,
      'strap_labor_cost_per_m', m.strap_labor_cost_per_m,
      'strap_has_contractor', coalesce(m.strap_has_contractor, false),
      'has_yield', v_has_yield,
      'sample_yield_m_per_m', v_sample_yield,
      'missing_yield', v_uses_napa AND v_strap_group_id IS NOT NULL AND NOT v_has_yield,
      'families', v_families,
      'geometries', v_geometries
    ));
  END LOOP;

  RETURN v_result;
END;
$fn$;


COMMENT ON FUNCTION public.list_strap_measure_yield_board() IS
  'Inclui strap_has_contractor para o selo de mão de obra, sem devolver o valor.';
