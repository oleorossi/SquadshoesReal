-- Trava: ficha técnica e PV não aceitam tira/componente que não gera consumo,
-- OC nem OS.
--
-- Sintoma (PV-00268, cliente LNG, ref. NL01/NL03): linhas de tira em
-- "Comprar pronto" (Meia Cana 10mm OFF WHITE/CHAMPAGNE, Elástico forrado 7mm
-- TRASEIRA) foram salvas, mas nada aconteceu: sem demanda, sem OC, sem OS.
--
-- Causa: no caminho reference_base, "Comprar pronto" congela strap_sourcing
-- source_mode=buy_ready sem strap_variant_id e sem finished_product_id.
--   * enqueue_sale_order_strap_demands descarta buy_ready sem variante
--     (WHERE NOT (source_mode='buy_ready' AND strap_variant_id IS NULL));
--   * sync_buy_ready_strap_sku_reservations_for_sale_order só age com
--     finished_product_id (caminho do Strass).
-- A linha some em silêncio. O Strass 6mm funciona porque é
-- finished_product_group com SKU acabado (fornecedor + preço).
--
-- O que esta migration faz (não grava dado, não reprocessa PV, não liga flag):
--   1) private.strap_demand_line_kept_by_motor: o predicado EXATO com que o
--      motor decide manter uma linha. enqueue_sale_order_strap_demands passa a
--      usá-lo (troca de texto 1:1, mesma semântica de NULL; falha alto se o
--      corpo vivo divergiu).
--   2) public.strap_line_viability: função ÚNICA de viabilidade de uma linha de
--      tira (ficha ou PV). Usa as mesmas fontes do motor:
--      resolve_artisanal_strap_source_availability (variante: produção
--      interna/prestador e compra pronta), receita aprovada vigente e SKU
--      acabado do grupo comprado pronto.
--   3) public.direct_component_viability: componente direto precisa de SKU
--      existente e ativo.
--   4) public.check_strap_lines_viability / check_technical_sheet_viability:
--      RPCs de leitura para a UI (ficha e PV).
--   5) Gatilhos de trava (só linhas NOVAS ou ALTERADAS; o legado não trava
--      edição de outros campos):
--        technical_sheets  BEFORE INSERT/UPDATE OF strap_colors, direct_components
--        sale_order_items  BEFORE INSERT/UPDATE OF strap_colors, strap_sourcing,
--                          color, material_variant_id
--      O de sale_order_items cobre execute_sale_order_command (create/update),
--      mobile e qualquer outro caminho de escrita.
--
-- Nenhuma tabela nova (não precisa de aplicar_bloqueio_operador_corte).
-- Marcador: trava_tira_inviavel_20270108010000

CREATE SCHEMA IF NOT EXISTS private;

-- ---------------------------------------------------------------------------
-- 1) Predicado do motor
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.strap_demand_line_kept_by_motor(
  p_source_mode text,
  p_strap_variant_id uuid
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $fn$
  -- Mesma semântica de NULL do WHERE original:
  --   WHERE NOT (source_mode = 'buy_ready' AND strap_variant_id IS NULL)
  SELECT coalesce(NOT (p_source_mode = 'buy_ready' AND p_strap_variant_id IS NULL), false);
$fn$;

COMMENT ON FUNCTION private.strap_demand_line_kept_by_motor(text, uuid) IS
  'trava_tira_inviavel_20270108010000: true quando enqueue_sale_order_strap_demands mantém a linha. buy_ready sem variante só vive pelo caminho de SKU (finished_product_id).';

DO $patch$
DECLARE
  v_fn regprocedure := 'public.enqueue_sale_order_strap_demands(uuid,text,uuid)'::regprocedure;
  v_def text;
  v_old text := E'   WHERE NOT (\n     p.source_mode = ''buy_ready''\n     AND p.strap_variant_id IS NULL\n   );';
  v_new text := E'   -- trava_tira_inviavel_20270108010000: predicado único do motor.\n   WHERE private.strap_demand_line_kept_by_motor(p.source_mode, p.strap_variant_id);';
  v_hits integer;
BEGIN
  v_def := pg_get_functiondef(v_fn);
  IF position('trava_tira_inviavel_20270108010000' IN v_def) > 0 THEN
    RAISE NOTICE 'enqueue_sale_order_strap_demands já usa o predicado único';
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'enqueue_sale_order_strap_demands divergiu: filtro buy_ready achado % vez(es), esperado 1', v_hits;
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$patch$;

-- ---------------------------------------------------------------------------
-- 2) Textos (pt-BR) dos motivos
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.strap_viability_reason_text(p_code text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $fn$
  SELECT CASE p_code
    WHEN 'sem_item_pronto' THEN
      'não há item pronto cadastrado para comprar (variante com produto acabado, fornecedor e preço por metro)'
    WHEN 'buy_ready_not_enabled' THEN
      'o item pronto desta cor não está liberado para compra (Hub de Tiras: "Comprar pronto" desligado na variante)'
    WHEN 'commercial_data_inactive_or_invalid' THEN
      'o item pronto está sem dados de compra (preço de compra, unidade de compra, conversão, lote mínimo, múltiplo ou prazo de preparo)'
    WHEN 'finished_product_inactive_or_invalid' THEN
      'o produto acabado da variante está inativo ou não está em metros'
    WHEN 'variant_administratively_blocked' THEN
      'a variante está bloqueada no Hub de Tiras'
    WHEN 'sem_variante_producao' THEN
      'não há receita aprovada nem variante de produção para esta medida e material'
    WHEN 'approved_current_recipe_missing' THEN
      'falta receita aprovada e vigente (material-base → tira)'
    WHEN 'official_base_color_discontinued' THEN
      'falta o SKU oficial do material-base nesta cor'
    WHEN 'official_base_width_invalid' THEN
      'a largura do material-base oficial não bate com a receita'
    WHEN 'internal_production_disabled' THEN
      'produção por prestador desligada nesta variante'
    WHEN 'canonical_color_discontinued' THEN
      'a cor canônica foi descontinuada'
    WHEN 'type_or_measure_inactive' THEN
      'o tipo ou a medida da tira está inativo'
    WHEN 'tira_pronta_sem_prestador' THEN
      'tira comprada pronta não vai para prestador'
    WHEN 'grupo_acabado_invalido' THEN
      'o grupo de tira pronta não existe ou não é de tira comprada pronta'
    WHEN 'medida_ausente' THEN
      'falta a medida da tira (tipo/família e largura)'
    WHEN 'motor_descarta' THEN
      'Comprar pronto sem variante e sem SKU acabado: o motor de tiras descarta a linha'
    WHEN 'componente_sem_item' THEN
      'falta escolher o item (SKU) do componente'
    WHEN 'componente_item_inexistente' THEN
      'o item (SKU) do componente não existe mais'
    WHEN 'componente_item_inativo' THEN
      'o item (SKU) do componente está inativo'
    ELSE coalesce(p_code, 'cadastro incompleto')
  END;
$fn$;

-- ---------------------------------------------------------------------------
-- 3) Viabilidade de UMA linha de tira
-- ---------------------------------------------------------------------------
-- p_scope:
--   'ficha' → a linha precisa de PELO MENOS um caminho viável (o PV escolhe a
--             origem; a UI do PV desabilita a origem inviável).
--   'pv'    → a origem escolhida (pv_origem / strap_sourcing / padrão do
--             catálogo) precisa ser viável para a cor e o material da linha.
-- p_sourcing: entrada de strap_sourcing da linha (PV), opcional.
-- p_sheet_base_group_id: material-base da ficha (follow_reference), opcional.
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
  v_identity_group uuid := public.try_parse_uuid(p_line ->> 'identity_group_id');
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

  IF p_scope = 'ficha' THEN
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
  'trava_tira_inviavel_20270108010000: viabilidade única (ficha/PV) de uma linha de tira — se gera consumo e OC (comprar pronto) ou OS (prestador). Mesmas fontes do motor.';

-- ---------------------------------------------------------------------------
-- 4) Componente direto
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.direct_component_viability(p_component jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_pid uuid := public.try_parse_uuid(p_component ->> 'product_id');
  v_label text := coalesce(
    nullif(btrim(p_component ->> 'product_name'), ''),
    nullif(btrim(p_component ->> 'group_name'), ''),
    'Componente');
  v_product public.products%ROWTYPE;
  v_code text;
BEGIN
  IF v_pid IS NULL THEN
    v_code := 'componente_sem_item';
  ELSE
    SELECT * INTO v_product FROM public.products WHERE id = v_pid;
    IF v_product.id IS NULL THEN
      v_code := 'componente_item_inexistente';
    ELSIF v_product.active IS NOT TRUE THEN
      v_code := 'componente_item_inativo';
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'product_id', v_pid,
    'label', coalesce(nullif(btrim(v_product.name), ''), v_label),
    'viable', v_code IS NULL,
    'reasons', CASE WHEN v_code IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object(
      'code', v_code, 'message', private.strap_viability_reason_text(v_code))) END
  );
END;
$fn$;

-- ---------------------------------------------------------------------------
-- 5) RPCs de leitura para a UI
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_strap_lines_viability(
  p_lines jsonb,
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
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Permission denied';
  END IF;
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(public.strap_line_viability(
             l.value, p_scope,
             CASE WHEN jsonb_typeof(p_sourcing) = 'object'
               THEN p_sourcing -> coalesce(nullif(l.value ->> 'technical_strap_line_id', ''), l.value ->> 'id')
             END,
             p_sheet_base_group_id) ORDER BY l.ord)
      FROM jsonb_array_elements(p_lines) WITH ORDINALITY l(value, ord)
     WHERE jsonb_typeof(l.value) = 'object'
  ), '[]'::jsonb);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.check_technical_sheet_viability(
  p_strap_colors jsonb,
  p_direct_components jsonb DEFAULT '[]'::jsonb,
  p_strap_base_group_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_straps jsonb;
  v_components jsonb;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Permission denied';
  END IF;
  v_straps := public.check_strap_lines_viability(p_strap_colors, 'ficha', NULL, p_strap_base_group_id);
  v_components := coalesce((
    SELECT jsonb_agg(public.direct_component_viability(c.value) ORDER BY c.ord)
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(p_direct_components) = 'array' THEN p_direct_components ELSE '[]'::jsonb END
      ) WITH ORDINALITY c(value, ord)
     WHERE jsonb_typeof(c.value) = 'object'
  ), '[]'::jsonb);
  RETURN jsonb_build_object(
    'viable', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_straps) s WHERE NOT (s.value ->> 'viable')::boolean)
          AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_components) c WHERE NOT (c.value ->> 'viable')::boolean),
    'straps', v_straps,
    'components', v_components
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.strap_line_viability(jsonb, text, jsonb, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.direct_component_viability(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.check_strap_lines_viability(jsonb, text, jsonb, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.check_technical_sheet_viability(jsonb, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_strap_lines_viability(jsonb, text, jsonb, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.check_technical_sheet_viability(jsonb, jsonb, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.strap_line_viability(jsonb, text, jsonb, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.direct_component_viability(jsonb) TO service_role;

-- ---------------------------------------------------------------------------
-- 6) Gatilhos de trava (só o que mudou)
-- ---------------------------------------------------------------------------
-- Projeção que decide a viabilidade; consumo/numeração/label não entram.
CREATE OR REPLACE FUNCTION private.strap_line_viability_key(p_line jsonb, p_sourcing jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $fn$
  SELECT jsonb_build_object(
    'identity_basis', p_line ->> 'identity_basis',
    'identity_group_id', p_line ->> 'identity_group_id',
    'measure_id', p_line ->> 'measure_id',
    'material_mode', p_line ->> 'material_mode',
    'material_group_id', p_line ->> 'material_group_id',
    'allowed_material_group_ids', p_line -> 'allowed_material_group_ids',
    'base_group_id', p_line ->> 'base_group_id',
    'color_id', p_line ->> 'color_id',
    'pv_origem', p_line ->> 'pv_origem',
    'finished_product_id', p_line ->> 'finished_product_id',
    'src_mode', p_sourcing ->> 'source_mode',
    'src_variant', p_sourcing ->> 'strap_variant_id',
    'src_finished', p_sourcing ->> 'finished_product_id',
    'src_base', p_sourcing ->> 'base_group_id',
    'src_color', p_sourcing ->> 'color_id'
  );
$fn$;

CREATE OR REPLACE FUNCTION private.tg_block_inviable_sheet_lines()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_line jsonb;
  v_old_line jsonb;
  v_id text;
  v_res jsonb;
  v_msgs text[] := ARRAY[]::text[];
  v_comp jsonb;
  v_old_pids text[];
BEGIN
  -- trava_tira_inviavel_20270108010000
  IF NEW.retired_at IS NOT NULL THEN RETURN NEW; END IF;

  IF jsonb_typeof(NEW.strap_colors) = 'array'
     AND (TG_OP = 'INSERT' OR NEW.strap_colors IS DISTINCT FROM OLD.strap_colors) THEN
    FOR v_line IN SELECT value FROM jsonb_array_elements(NEW.strap_colors) LOOP
      CONTINUE WHEN jsonb_typeof(v_line) <> 'object';
      v_id := coalesce(nullif(v_line ->> 'technical_strap_line_id', ''), nullif(v_line ->> 'id', ''));
      v_old_line := NULL;
      IF TG_OP = 'UPDATE' AND jsonb_typeof(OLD.strap_colors) = 'array' AND v_id IS NOT NULL THEN
        SELECT o.value INTO v_old_line
          FROM jsonb_array_elements(OLD.strap_colors) o(value)
         WHERE coalesce(nullif(o.value ->> 'technical_strap_line_id', ''), nullif(o.value ->> 'id', '')) = v_id
         LIMIT 1;
      END IF;
      CONTINUE WHEN v_old_line IS NOT NULL
        AND private.strap_line_viability_key(v_old_line, NULL) = private.strap_line_viability_key(v_line, NULL)
        AND OLD.strap_base_group_id IS NOT DISTINCT FROM NEW.strap_base_group_id;
      v_res := public.strap_line_viability(v_line, 'ficha', NULL, NEW.strap_base_group_id);
      IF NOT (v_res ->> 'viable')::boolean THEN
        v_msgs := v_msgs || format('%s (%s): %s',
          v_res ->> 'label',
          coalesce(nullif(v_res ->> 'group_name', ''), 'tira'),
          (SELECT string_agg(r.value ->> 'message', '; ') FROM jsonb_array_elements(v_res -> 'reasons') r(value)));
      END IF;
    END LOOP;
  END IF;

  IF jsonb_typeof(NEW.direct_components) = 'array'
     AND (TG_OP = 'INSERT' OR NEW.direct_components IS DISTINCT FROM OLD.direct_components) THEN
    IF TG_OP = 'UPDATE' AND jsonb_typeof(OLD.direct_components) = 'array' THEN
      SELECT array_agg(o.value ->> 'product_id') INTO v_old_pids
        FROM jsonb_array_elements(OLD.direct_components) o(value);
    END IF;
    FOR v_comp IN SELECT value FROM jsonb_array_elements(NEW.direct_components) LOOP
      CONTINUE WHEN jsonb_typeof(v_comp) <> 'object';
      CONTINUE WHEN (v_comp ->> 'product_id') = ANY(coalesce(v_old_pids, ARRAY[]::text[]));
      v_res := public.direct_component_viability(v_comp);
      IF NOT (v_res ->> 'viable')::boolean THEN
        v_msgs := v_msgs || format('Componente %s: %s', v_res ->> 'label',
          (SELECT string_agg(r.value ->> 'message', '; ') FROM jsonb_array_elements(v_res -> 'reasons') r(value)));
      END IF;
    END LOOP;
  END IF;

  IF cardinality(v_msgs) > 0 THEN
    RAISE EXCEPTION 'Ficha não salva: não gera consumo, ordem de compra nem OS — %. Corrija o cadastro antes de salvar.',
      array_to_string(v_msgs, ' | ')
      USING ERRCODE = 'check_violation',
            HINT = 'Cadastre o item pronto (variante com produto acabado, fornecedor e preço) ou a receita aprovada no Hub de Tiras.';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_zzzz_block_inviable_sheet_lines ON public.technical_sheets;
CREATE TRIGGER trg_zzzz_block_inviable_sheet_lines
  BEFORE INSERT OR UPDATE OF strap_colors, direct_components ON public.technical_sheets
  FOR EACH ROW EXECUTE FUNCTION private.tg_block_inviable_sheet_lines();

CREATE OR REPLACE FUNCTION private.tg_block_inviable_sale_order_item_straps()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_line jsonb;
  v_old_line jsonb;
  v_id text;
  v_src jsonb;
  v_old_src jsonb;
  v_res jsonb;
  v_msgs text[] := ARRAY[]::text[];
  v_ref text;
  v_order text;
BEGIN
  -- trava_tira_inviavel_20270108010000
  IF NEW.production_excluded_at IS NOT NULL THEN RETURN NEW; END IF;
  IF jsonb_typeof(NEW.strap_colors) IS DISTINCT FROM 'array' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.strap_colors IS NOT DISTINCT FROM OLD.strap_colors
     AND NEW.strap_sourcing IS NOT DISTINCT FROM OLD.strap_sourcing
     AND NEW.color IS NOT DISTINCT FROM OLD.color
     AND NEW.material_variant_id IS NOT DISTINCT FROM OLD.material_variant_id THEN
    RETURN NEW;
  END IF;
  SELECT so.order_number INTO v_order FROM public.sale_orders so WHERE so.id = NEW.sale_order_id;
  -- PV encerrado não muda de origem: não trava retrabalho de histórico.
  IF EXISTS (
    SELECT 1 FROM public.sale_orders so
     WHERE so.id = NEW.sale_order_id
       AND so.status IN ('Faturado', 'Finalizado s/ NF', 'Concluído', 'Cancelado')
  ) THEN
    RETURN NEW;
  END IF;

  FOR v_line IN SELECT value FROM jsonb_array_elements(NEW.strap_colors) LOOP
    CONTINUE WHEN jsonb_typeof(v_line) <> 'object';
    v_id := coalesce(nullif(v_line ->> 'technical_strap_line_id', ''), nullif(v_line ->> 'id', ''));
    v_src := CASE WHEN jsonb_typeof(NEW.strap_sourcing) = 'object' AND v_id IS NOT NULL
      THEN NEW.strap_sourcing -> v_id END;
    IF TG_OP = 'UPDATE' AND v_id IS NOT NULL THEN
      v_old_line := NULL;
      IF jsonb_typeof(OLD.strap_colors) = 'array' THEN
        SELECT o.value INTO v_old_line
          FROM jsonb_array_elements(OLD.strap_colors) o(value)
         WHERE coalesce(nullif(o.value ->> 'technical_strap_line_id', ''), nullif(o.value ->> 'id', '')) = v_id
         LIMIT 1;
      END IF;
      v_old_src := CASE WHEN jsonb_typeof(OLD.strap_sourcing) = 'object' THEN OLD.strap_sourcing -> v_id END;
      CONTINUE WHEN v_old_line IS NOT NULL
        AND private.strap_line_viability_key(v_old_line, v_old_src)
            = private.strap_line_viability_key(v_line, v_src);
    END IF;
    v_res := public.strap_line_viability(v_line, 'pv', v_src, NULL);
    IF NOT (v_res ->> 'viable')::boolean THEN
      v_msgs := v_msgs || format('%s (%s%s) em "%s": %s',
        v_res ->> 'label',
        coalesce(nullif(v_res ->> 'group_name', ''), 'tira'),
        CASE WHEN nullif(v_res ->> 'color', '') IS NOT NULL THEN ' · ' || (v_res ->> 'color') ELSE '' END,
        CASE v_res ->> 'origin' WHEN 'comprar_pronto' THEN 'Comprar pronto' ELSE 'Prestador' END,
        (SELECT string_agg(r.value ->> 'message', '; ') FROM jsonb_array_elements(v_res -> 'reasons') r(value)));
    END IF;
  END LOOP;

  IF cardinality(v_msgs) > 0 THEN
    SELECT ts.code INTO v_ref FROM public.technical_sheets ts WHERE ts.id = NEW.reference_id;
    RAISE EXCEPTION '%', format(
      'Item %s%s%s não salvo: a tira não gera consumo, ordem de compra nem OS — %s. Escolha outra origem ou cadastre o que falta no Hub de Tiras.',
      coalesce(v_ref, 'do pedido'),
      CASE WHEN v_order IS NOT NULL THEN ' (' || v_order || ')' ELSE '' END,
      CASE WHEN nullif(NEW.color, '') IS NOT NULL THEN ' · ' || NEW.color ELSE '' END,
      array_to_string(v_msgs, ' | '))
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_zzzz_block_inviable_sale_order_item_straps ON public.sale_order_items;
CREATE TRIGGER trg_zzzz_block_inviable_sale_order_item_straps
  BEFORE INSERT OR UPDATE OF strap_colors, strap_sourcing, color, material_variant_id ON public.sale_order_items
  FOR EACH ROW EXECUTE FUNCTION private.tg_block_inviable_sale_order_item_straps();
