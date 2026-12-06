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
-- Meia cana NÃO é comprada pronta: a napa vai ao prestador externo (Rodrigo,
-- Nova Serrana, R$ 1,20/m). A correção certa dessas linhas é trocar a origem
-- para Prestador — a tela de Correção sugere isso; a regra aqui não muda.
--
-- O que esta migration faz (não altera ficha/PV/cadastro, não reprocessa PV,
-- não liga flag; só cria a tabela de pendências e a semeia — seção 9):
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

-- ---------------------------------------------------------------------------
-- 7) Fila de Correção (Hub de Tiras › Controle › Correção)
-- ---------------------------------------------------------------------------
-- Uma linha por (ficha|PV, item, tira) inviável, com a chave de correção
-- (medida + material + cor + origem) para agrupar: um cadastro resolve vários.
CREATE OR REPLACE FUNCTION public.list_strap_viability_issues()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_out jsonb;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Permission denied';
  END IF;
  WITH f AS (
    SELECT 'ficha'::text AS kind, ts.id AS sheet_id, coalesce(nullif(ts.code, ''), ts.name) AS ref,
           ts.version, NULL::uuid AS sale_order_id, NULL::text AS order_number, NULL::text AS item_color,
           NULL::uuid AS item_id,
           l.value AS line,
           public.strap_line_viability(l.value, 'ficha', NULL, ts.strap_base_group_id) AS v
      FROM public.technical_sheets ts,
           jsonb_array_elements(CASE WHEN jsonb_typeof(ts.strap_colors) = 'array' THEN ts.strap_colors ELSE '[]'::jsonb END) l(value)
     WHERE ts.retired_at IS NULL AND jsonb_typeof(l.value) = 'object'
  ), p AS (
    SELECT 'pv'::text, ts.id, coalesce(nullif(ts.code, ''), ts.name), ts.version, so.id, so.order_number, i.color,
           i.id,
           l.value,
           public.strap_line_viability(
             l.value, 'pv',
             CASE WHEN jsonb_typeof(i.strap_sourcing) = 'object'
               THEN i.strap_sourcing -> coalesce(nullif(l.value ->> 'technical_strap_line_id', ''), l.value ->> 'id') END,
             NULL)
      FROM public.sale_order_items i
      JOIN public.sale_orders so ON so.id = i.sale_order_id
      LEFT JOIN public.technical_sheets ts ON ts.id = i.reference_id,
           jsonb_array_elements(CASE WHEN jsonb_typeof(i.strap_colors) = 'array' THEN i.strap_colors ELSE '[]'::jsonb END) l(value)
     WHERE so.deleted_at IS NULL
       AND so.status IN ('Rascunho', 'Aprovado', 'Em Produção')
       AND i.production_excluded_at IS NULL
       AND jsonb_typeof(l.value) = 'object'
  ), c AS (
    SELECT 'componente'::text, ts.id, coalesce(nullif(ts.code, ''), ts.name), ts.version,
           NULL::uuid, NULL::text, NULL::text, NULL::uuid, c.value,
           public.direct_component_viability(c.value)
      FROM public.technical_sheets ts,
           jsonb_array_elements(CASE WHEN jsonb_typeof(ts.direct_components) = 'array' THEN ts.direct_components ELSE '[]'::jsonb END) c(value)
     WHERE ts.retired_at IS NULL AND jsonb_typeof(c.value) = 'object'
  ), allrows AS (
    SELECT * FROM f UNION ALL SELECT * FROM p UNION ALL SELECT * FROM c
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'kind', a.kind,
           'sheet_id', a.sheet_id,
           'ref', a.ref,
           'version', a.version,
           'sale_order_id', a.sale_order_id,
           'order_number', a.order_number,
           'item_color', a.item_color,
           'label', coalesce(a.v ->> 'label', a.line ->> 'label'),
           'group_name', coalesce(a.v ->> 'group_name', a.line ->> 'group_name'),
           'color', a.v ->> 'color',
           'origin', a.v ->> 'origin',
           'measure_id', coalesce(a.v ->> 'measure_id', a.line ->> 'measure_id'),
           'base_group_id', coalesce(a.v ->> 'base_group_id', a.line ->> 'base_group_id', a.line ->> 'material_group_id'),
           'base_group_name', a.line ->> 'base_group_name',
           'color_id', coalesce(a.v ->> 'color_id', a.line ->> 'color_id'),
           'sale_order_item_id', a.item_id,
           'line_id', coalesce(a.v ->> 'line_id', a.line ->> 'technical_strap_line_id', a.line ->> 'id'),
           'reasons', a.v -> 'reasons',
           'options', a.v -> 'options',
           'fix_key', concat_ws('|', a.v ->> 'origin', coalesce(a.v ->> 'measure_id', a.line ->> 'measure_id'),
             coalesce(a.v ->> 'base_group_id', a.line ->> 'base_group_id', a.line ->> 'material_group_id'),
             coalesce(a.v ->> 'color_id', a.line ->> 'color_id'), a.line ->> 'group_id', a.line ->> 'product_id')
         ) ORDER BY a.kind, a.ref, a.order_number), '[]'::jsonb)
    INTO v_out
    FROM allrows a
   WHERE NOT coalesce((a.v ->> 'viable')::boolean, true);
  RETURN v_out;
END;
$fn$;

REVOKE ALL ON FUNCTION public.list_strap_viability_issues() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_strap_viability_issues() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8) Cadastro do que falta: liberar "Comprar pronto" numa variante
-- ---------------------------------------------------------------------------
-- Preenche os dados de compra do produto acabado da variante exata
-- (medida + material + cor) e liga purchase_enabled. Só roda quando alguém
-- usa a tela; a migration em si não grava nada.
CREATE OR REPLACE FUNCTION public.enable_strap_variant_buy_ready(
  p_measure_id uuid,
  p_base_group_id uuid,
  p_color_id uuid,
  p_supplier_id uuid,
  p_purchase_price numeric,
  p_min_order_quantity numeric DEFAULT 1,
  p_purchase_multiple numeric DEFAULT 1,
  p_preparation_days integer DEFAULT 0,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_variant public.artisanal_strap_variants%ROWTYPE;
  v_product public.products%ROWTYPE;
  v_reason text := public.require_strap_change_reason(
    coalesce(nullif(btrim(p_reason), ''), 'Liberar Comprar pronto (correção de tira sem OC)'),
    'Cadastro de variante de tira');
BEGIN
  PERFORM public.assert_artisanal_strap_capability('manage_strap_catalog');
  IF p_supplier_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.id = p_supplier_id) THEN
    RAISE EXCEPTION 'Escolha o fornecedor do item pronto' USING ERRCODE = '23514';
  END IF;
  IF coalesce(p_purchase_price, 0) <= 0 THEN
    RAISE EXCEPTION 'Informe o preço de compra por metro' USING ERRCODE = '23514';
  END IF;
  IF coalesce(p_min_order_quantity, 0) <= 0 OR coalesce(p_purchase_multiple, 0) <= 0
     OR coalesce(p_preparation_days, -1) < 0 THEN
    RAISE EXCEPTION 'Lote mínimo e múltiplo devem ser maiores que zero; prazo não pode ser negativo'
      USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_variant
    FROM public.artisanal_strap_variants
   WHERE measure_id = p_measure_id
     AND base_group_id = p_base_group_id
     AND color_id = p_color_id
     AND identity_basis = 'reference_base'
     AND status = 'active'
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Não existe variante ativa desta tira nesta cor e material. Cadastre a variante no Hub de Tiras (Configuração › Variantes) primeiro.'
      USING ERRCODE = '23514';
  END IF;
  SELECT * INTO v_product FROM public.products WHERE id = v_variant.finished_product_id FOR UPDATE;
  IF v_product.id IS NULL OR NOT v_product.active OR v_product.unit <> 'm' THEN
    RAISE EXCEPTION 'O produto acabado da variante está inativo ou não está em metros' USING ERRCODE = '23514';
  END IF;

  UPDATE public.products
     SET supplier_id = p_supplier_id,
         purchase_price = p_purchase_price,
         purchase_unit = coalesce(nullif(btrim(purchase_unit), ''), 'm'),
         conversion_rate = CASE
           WHEN coalesce(nullif(btrim(purchase_unit), ''), 'm') = unit THEN 1
           ELSE coalesce(nullif(conversion_rate, 0), 1) END,
         min_order_quantity = p_min_order_quantity,
         purchase_multiple = p_purchase_multiple,
         material_preparation_days = p_preparation_days
   WHERE id = v_product.id;

  UPDATE public.artisanal_strap_variants
     SET purchase_enabled = true,
         review_reason = left(v_reason, 500),
         updated_at = now()
   WHERE id = v_variant.id;

  -- Pendências do motor (seção 9) dos PVs abertos: revalida na hora, para o
  -- aviso do "A fazer" sumir no próximo snapshot sem esperar o PV ser salvo.
  IF to_regclass('public.strap_viability_pendencies') IS NOT NULL THEN
    PERFORM private.record_strap_viability_pendencies(x.sale_order_id)
       FROM (SELECT DISTINCT sale_order_id FROM public.strap_viability_pendencies WHERE resolved_at IS NULL) x;
  END IF;

  RETURN public.resolve_artisanal_strap_source_availability(v_variant.id)
    || jsonb_build_object('variant_id', v_variant.id, 'finished_product_id', v_product.id);
END;
$fn$;

REVOKE ALL ON FUNCTION public.enable_strap_variant_buy_ready(uuid, uuid, uuid, uuid, numeric, numeric, numeric, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enable_strap_variant_buy_ready(uuid, uuid, uuid, uuid, numeric, numeric, numeric, integer, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9) O motor não descarta mais em silêncio: pendência + aviso clicável
-- ---------------------------------------------------------------------------
-- Toda vez que o motor processa as tiras de um PV, as linhas inviáveis viram
-- pendência aberta (e as que voltaram a ser viáveis são encerradas). O painel
-- "A fazer" mostra um aviso por PV que abre Hub de Tiras › Correção.
CREATE TABLE IF NOT EXISTS public.strap_viability_pendencies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_order_id uuid NOT NULL REFERENCES public.sale_orders(id) ON DELETE CASCADE,
  sale_order_item_id uuid NOT NULL REFERENCES public.sale_order_items(id) ON DELETE CASCADE,
  technical_strap_line_id text NOT NULL,
  label text,
  group_name text,
  color text,
  origin text,
  reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  fix_key text,
  detected_by text NOT NULL DEFAULT 'motor_tiras',
  first_detected_at timestamptz NOT NULL DEFAULT now(),
  last_detected_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS strap_viability_pendencies_open_uq
  ON public.strap_viability_pendencies (sale_order_item_id, technical_strap_line_id)
  WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS strap_viability_pendencies_order_open_idx
  ON public.strap_viability_pendencies (sale_order_id)
  WHERE resolved_at IS NULL;

ALTER TABLE public.strap_viability_pendencies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.strap_viability_pendencies FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS strap_viability_pendencies_select ON public.strap_viability_pendencies;
CREATE POLICY strap_viability_pendencies_select ON public.strap_viability_pendencies
  FOR SELECT TO authenticated USING (public.is_approved_user());
GRANT SELECT ON public.strap_viability_pendencies TO authenticated;

-- Regra da casa: toda tabela nova passa pelo bloqueio do operador de corte.
SELECT public.aplicar_bloqueio_operador_corte();

CREATE OR REPLACE FUNCTION private.record_strap_viability_pendencies(p_sale_order_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_open integer := 0;
  v_row record;
  v_seen text[] := ARRAY[]::text[];
BEGIN
  IF p_sale_order_id IS NULL THEN RETURN 0; END IF;
  FOR v_row IN
    SELECT i.id AS item_id,
           coalesce(nullif(l.value ->> 'technical_strap_line_id', ''), l.value ->> 'id') AS line_id,
           l.value AS line,
           public.strap_line_viability(
             l.value, 'pv',
             CASE WHEN jsonb_typeof(i.strap_sourcing) = 'object'
               THEN i.strap_sourcing -> coalesce(nullif(l.value ->> 'technical_strap_line_id', ''), l.value ->> 'id') END,
             NULL) AS v
      FROM public.sale_order_items i,
           jsonb_array_elements(CASE WHEN jsonb_typeof(i.strap_colors) = 'array' THEN i.strap_colors ELSE '[]'::jsonb END) l(value)
     WHERE i.sale_order_id = p_sale_order_id
       AND i.production_excluded_at IS NULL
       AND jsonb_typeof(l.value) = 'object'
  LOOP
    CONTINUE WHEN v_row.line_id IS NULL;
    IF NOT coalesce((v_row.v ->> 'viable')::boolean, true) THEN
      v_seen := v_seen || (v_row.item_id::text || '|' || v_row.line_id);
      INSERT INTO public.strap_viability_pendencies AS p (
        sale_order_id, sale_order_item_id, technical_strap_line_id, label, group_name,
        color, origin, reasons, fix_key
      ) VALUES (
        p_sale_order_id, v_row.item_id, v_row.line_id, v_row.v ->> 'label', v_row.v ->> 'group_name',
        v_row.v ->> 'color', v_row.v ->> 'origin', coalesce(v_row.v -> 'reasons', '[]'::jsonb),
        concat_ws('|', v_row.v ->> 'origin', v_row.v ->> 'measure_id', v_row.v ->> 'base_group_id', v_row.v ->> 'color_id')
      )
      ON CONFLICT (sale_order_item_id, technical_strap_line_id) WHERE resolved_at IS NULL
      DO UPDATE SET reasons = EXCLUDED.reasons,
                    origin = EXCLUDED.origin,
                    color = EXCLUDED.color,
                    fix_key = EXCLUDED.fix_key,
                    last_detected_at = now();
      v_open := v_open + 1;
    END IF;
  END LOOP;

  UPDATE public.strap_viability_pendencies p
     SET resolved_at = now()
   WHERE p.sale_order_id = p_sale_order_id
     AND p.resolved_at IS NULL
     AND NOT ((p.sale_order_item_id::text || '|' || p.technical_strap_line_id) = ANY(v_seen));
  RETURN v_open;
END;
$fn$;

-- O motor registra a pendência ANTES de filtrar as linhas (texto 1:1, marcador
-- próprio). Falha no registro nunca derruba o processamento do PV.
DO $patch$
DECLARE
  v_fn regprocedure := 'public.enqueue_sale_order_strap_demands(uuid,text,uuid)'::regprocedure;
  v_def text;
  v_old text := E'  IF p_correlation_id IS NULL THEN\n    RAISE EXCEPTION ''correlation_id obrigatorio para evento de tiras do PV'';\n  END IF;';
  v_new text := v_old || E'\n  -- trava_tira_pendencia_20270108010000: linha inviável vira pendência + aviso.\n'
    || E'  BEGIN\n    PERFORM private.record_strap_viability_pendencies(p_sale_order_id);\n'
    || E'  EXCEPTION WHEN OTHERS THEN\n    RAISE WARNING ''pendencias de tira do PV % nao registradas: %'', p_sale_order_id, SQLERRM;\n  END;';
  v_hits integer;
BEGIN
  v_def := pg_get_functiondef(v_fn);
  IF position('trava_tira_pendencia_20270108010000' IN v_def) > 0 THEN
    RAISE NOTICE 'enqueue_sale_order_strap_demands já registra pendências';
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'enqueue_sale_order_strap_demands divergiu: guarda de correlation_id achada % vez(es), esperado 1', v_hits;
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$patch$;

-- Aviso clicável no "A fazer" (um por PV), que abre a Correção já filtrada.
DO $patch$
DECLARE
  v_fn regprocedure := 'private.build_a_fazer_item_rows()'::regprocedure;
  v_def text;
  v_old text := E')\nSELECT item_key, prioridade, categoria, descricao, ref_label, link, porque, sort_w, payload\nFROM items';
  v_new text := E'\n  UNION ALL\n\n'
    || E'  -- trava_tira_aviso_20270108010000: tira que não gera consumo, OC nem OS\n'
    || E'  SELECT\n'
    || E'    ''tira-inviavel:'' || so.order_number,\n'
    || E'    ''Hoje'',\n'
    || E'    ''Tiras'',\n'
    || E'    ''O '' || so.order_number || '' de '' || btrim(so.client_name) || '' tem ''\n'
    || E'      || count(*)::text || CASE WHEN count(*) = 1 THEN '' tira que não gera'' ELSE '' tiras que não geram'' END\n'
    || E'      || '' consumo, compra nem OS. Abra a correção para cadastrar o que falta.'',\n'
    || E'    so.order_number,\n'
    || E'    ''/tiras-artesanais?tab=correcao&pv='' || so.id::text,\n'
    || E'    string_agg(DISTINCT coalesce(pd.label, ''Tira'') || '' ('' || coalesce(pd.group_name, ''tira'')\n'
    || E'      || coalesce('' · '' || pd.color, '''') || ''): ''\n'
    || E'      || coalesce(pd.reasons -> 0 ->> ''message'', ''cadastro incompleto''), '' | ''),\n'
    || E'    20,\n'
    || E'    jsonb_build_object(''sale_order_id'', so.id, ''count'', count(*))\n'
    || E'  FROM strap_viability_pendencies pd\n'
    || E'  JOIN open_pv so ON so.id = pd.sale_order_id\n'
    || E'  WHERE pd.resolved_at IS NULL\n'
    || E'  GROUP BY so.id, so.order_number, so.client_name\n'
    || v_old;
  v_hits integer;
BEGIN
  v_def := pg_get_functiondef(v_fn);
  IF position('trava_tira_aviso_20270108010000' IN v_def) > 0 THEN
    RAISE NOTICE 'build_a_fazer_item_rows já tem o aviso de tira inviável';
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'build_a_fazer_item_rows divergiu: fechamento do CTE achado % vez(es), esperado 1', v_hits;
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$patch$;

-- Semeia as pendências dos PVs abertos já existentes (o aviso aparece no
-- próximo snapshot do "A fazer" sem esperar alguém salvar o PV). Idempotente:
-- o índice único parcial só mantém uma pendência aberta por linha.
DO $seed$
DECLARE
  v_so record;
BEGIN
  FOR v_so IN
    SELECT so.id FROM public.sale_orders so
     WHERE so.deleted_at IS NULL
       AND so.status IN ('Rascunho', 'Aprovado', 'Em Produção')
       AND EXISTS (SELECT 1 FROM public.sale_order_items i
                    WHERE i.sale_order_id = so.id
                      AND jsonb_typeof(i.strap_colors) = 'array'
                      AND jsonb_array_length(i.strap_colors) > 0)
  LOOP
    BEGIN
      PERFORM private.record_strap_viability_pendencies(v_so.id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'pendencias de tira do PV % nao semeadas: %', v_so.id, SQLERRM;
    END;
  END LOOP;
END
$seed$;

-- ---------------------------------------------------------------------------
-- 10) Troca administrativa Comprar pronto → Prestador (PV já aprovado)
-- ---------------------------------------------------------------------------
-- Usa o RPC existente public.override_sale_order_item_strap_sourcing (só admin,
-- exige motivo, neutraliza promessas, bloqueia com saldo físico/documental).
--   * preview_strap_line_origin_switch: o que vai mudar (demanda, OC, OS,
--     bloqueios, receita/rendimento atuais) — só leitura.
--   * switch_strap_line_to_prestador: monta o sourcing interno da linha com a
--     variante/receita ATUAIS (nunca herda snapshot), chama o override, alinha
--     pv_origem, roda o motor e fecha a pendência.
-- Não grava nada na migration; só quando um admin confirma na tela.
-- Defeito do RPC existente: override_sale_order_item_strap_sourcing grava a
-- auditoria com action = 'override_source', mas o CHECK da tabela não aceita
-- esse valor — a troca administrativa sempre aborta no último passo. Idempotente.
DO $audit$
DECLARE
  v_def text;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO v_def
    FROM pg_constraint c
   WHERE c.conname = 'artisanal_strap_operational_audit_action_ck'
     AND c.conrelid = 'public.artisanal_strap_operational_audit_log'::regclass;
  IF v_def IS NULL THEN
    RAISE NOTICE 'CHECK de action da auditoria não encontrado; nada a fazer';
  ELSIF position('override_source' IN v_def) = 0 THEN
    ALTER TABLE public.artisanal_strap_operational_audit_log
      DROP CONSTRAINT artisanal_strap_operational_audit_action_ck;
    ALTER TABLE public.artisanal_strap_operational_audit_log
      ADD CONSTRAINT artisanal_strap_operational_audit_action_ck
      CHECK (action = ANY (ARRAY['insert','update','suspend','resume','cancel','receive','send','approve',
        'reject','close_cycle','reconcile','retry','dead_letter','override_source']));
  END IF;
END
$audit$;

-- Defeito 2 do RPC existente: o override considera "trocada" toda demanda cuja
-- variante/modo difere da ENTRADA de sourcing, mesmo quando a entrada não mudou
-- (tiras Comprar pronto por SKU acabado: entrada sem variante, demanda com a
-- variante do SKU). Resultado: uma troca em uma linha neutraliza as promessas
-- das outras e, se o motor não refizer a demanda (já estava atualizada), a
-- pós-condição aborta com "promessa antiga sem neutralizar". Passa a considerar
-- trocada só a demanda cuja entrada realmente mudou em relação à persistida.
DO $patch$
DECLARE
  v_fn regprocedure := to_regprocedure('public.override_sale_order_item_strap_sourcing_pre_05500(uuid,integer,jsonb,text,uuid)');
  v_def text;
  v_old text := E'AND d.is_current\n     AND (nullif(p_lines->d.technical_strap_line_id::text->>''strap_variant_id'','''')::uuid';
  v_new text := E'AND d.is_current\n     AND (p_lines->d.technical_strap_line_id::text)\n          IS DISTINCT FROM (v_item.strap_sourcing->d.technical_strap_line_id::text) -- override_so_entrada_trocada_20270108010000\n     AND (nullif(p_lines->d.technical_strap_line_id::text->>''strap_variant_id'','''')::uuid';
  v_hits integer;
BEGIN
  IF v_fn IS NULL THEN
    RAISE NOTICE 'override_sale_order_item_strap_sourcing_pre_05500 não existe; nada a fazer';
    RETURN;
  END IF;
  v_def := pg_get_functiondef(v_fn);
  IF position('override_so_entrada_trocada_20270108010000' IN v_def) > 0 THEN
    RAISE NOTICE 'override já considera só entradas trocadas';
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'override_pre_05500 divergiu: trecho de demandas trocadas achado % vez(es), esperado 1', v_hits;
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$patch$;

CREATE OR REPLACE FUNCTION public.preview_strap_line_origin_switch(
  p_sale_order_item_id uuid,
  p_line_id text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_item public.sale_order_items%ROWTYPE;
  v_so public.sale_orders%ROWTYPE;
  v_line jsonb;
  v_src jsonb;
  v_via jsonb;
  v_measure uuid;
  v_base uuid;
  v_color uuid;
  v_variant public.artisanal_strap_variants%ROWTYPE;
  v_avail jsonb;
  v_recipe public.artisanal_strap_recipes%ROWTYPE;
  v_is_admin boolean := public.user_has_any_role(ARRAY['admin']);
  v_draft boolean;
  v_demand_ids uuid[];
  v_demands jsonb;
  v_ocs jsonb;
  v_os jsonb;
  v_blockers jsonb := '[]'::jsonb;
  v_code text;
  v_msg text;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Permission denied';
  END IF;
  SELECT * INTO v_item FROM public.sale_order_items WHERE id = p_sale_order_item_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item do PV não encontrado'; END IF;
  SELECT * INTO v_so FROM public.sale_orders WHERE id = v_item.sale_order_id;
  v_draft := v_so.status = 'Rascunho';

  SELECT l.value INTO v_line
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_item.strap_colors) = 'array' THEN v_item.strap_colors ELSE '[]'::jsonb END) l(value)
   WHERE coalesce(nullif(l.value ->> 'technical_strap_line_id', ''), l.value ->> 'id') = p_line_id
   LIMIT 1;
  IF v_line IS NULL THEN RAISE EXCEPTION 'Linha de tira não encontrada neste item'; END IF;
  v_src := CASE WHEN jsonb_typeof(v_item.strap_sourcing) = 'object' THEN v_item.strap_sourcing -> p_line_id END;
  v_via := public.strap_line_viability(v_line, 'pv', v_src, NULL);
  v_measure := public.try_parse_uuid(v_via ->> 'measure_id');
  v_base := public.try_parse_uuid(v_via ->> 'base_group_id');
  v_color := public.try_parse_uuid(v_via ->> 'color_id');

  SELECT coalesce(array_agg(d.id ORDER BY d.id), ARRAY[]::uuid[]),
         coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'status', d.status, 'source_mode', d.source_mode,
           'gross_required_m', d.gross_required_m, 'yield', d.confirmed_yield_snapshot) ORDER BY d.id), '[]'::jsonb)
    INTO v_demand_ids, v_demands
    FROM public.sale_order_strap_demands d
   WHERE d.sale_order_item_id = v_item.id AND d.technical_strap_line_id::text = p_line_id AND d.is_current;

  SELECT coalesce(jsonb_agg(jsonb_build_object('oc', po.order_number, 'oc_status', po.status,
           'contribution_status', c.status, 'committed_m', c.committed_quantity_stock_unit)), '[]'::jsonb)
    INTO v_ocs
    FROM public.purchase_demand_contributions c
    LEFT JOIN public.purchase_orders po ON po.id = c.purchase_order_id
   WHERE c.sale_order_strap_demand_id = ANY(v_demand_ids);
  SELECT coalesce(jsonb_agg(jsonb_build_object('os', so2.order_number, 'line_status', soi.line_status,
           'sent_at', soi.sent_at, 'meters', soi.meters)), '[]'::jsonb)
    INTO v_os
    FROM public.service_order_items soi
    LEFT JOIN public.service_orders so2 ON so2.id = soi.service_order_id
   WHERE soi.sale_order_strap_demand_id = ANY(v_demand_ids);
  IF cardinality(v_demand_ids) > 0 THEN
    v_blockers := coalesce(public.inspect_strap_source_override_state(v_demand_ids) -> 'immutable_blockers', '[]'::jsonb);
  END IF;

  IF v_measure IS NOT NULL AND v_base IS NOT NULL AND v_color IS NOT NULL THEN
    SELECT * INTO v_variant FROM public.artisanal_strap_variants v
     WHERE v.measure_id = v_measure AND v.base_group_id = v_base AND v.color_id = v_color
       AND v.identity_basis = 'reference_base' AND v.status = 'active'
     LIMIT 1;
  END IF;
  IF v_variant.id IS NOT NULL THEN
    v_avail := public.resolve_artisanal_strap_source_availability(v_variant.id);
    IF (v_avail ->> 'recipe_id') IS NOT NULL THEN
      SELECT * INTO v_recipe FROM public.artisanal_strap_recipes WHERE id = (v_avail ->> 'recipe_id')::uuid;
    END IF;
  END IF;

  IF coalesce(v_line ->> 'identity_basis', 'reference_base') = 'finished_product_group' THEN
    v_code := 'tira_pronta'; v_msg := 'Tira comprada pronta por identidade (ex.: Strass) não vai para prestador.';
  ELSIF v_variant.id IS NULL THEN
    v_code := 'sem_variante';
    v_msg := 'Ainda não existe variante de produção para esta medida, material e cor. '
      || CASE WHEN v_draft THEN 'Como o pedido está em Rascunho, troque a origem no próprio pedido (o pedido cria a variante).'
           ELSE 'Cadastre a variante no Hub de Tiras (Configuração › Variantes).' END;
  ELSIF NOT coalesce((v_avail ->> 'internal_production_allowed')::boolean, false) THEN
    v_code := coalesce(v_avail ->> 'internal_block_reason', 'prestador_inviavel');
    v_msg := 'O Prestador não gera OS: ' || private.strap_viability_reason_text(v_code);
  ELSIF jsonb_array_length(v_blockers) > 0 THEN
    v_code := 'saldo_aberto';
    v_msg := 'Há saldo físico/documental aberto nesta tira (OC aprovada/enviada, OS enviada ou custódia). Concilie antes de trocar.';
  ELSIF NOT v_is_admin THEN
    v_code := 'somente_admin';
    v_msg := 'Peça ao administrador: a troca de origem de um pedido aprovado só pode ser feita por ele.';
  END IF;

  RETURN jsonb_build_object(
    'sale_order_item_id', v_item.id,
    'sale_order_id', v_so.id,
    'order_number', v_so.order_number,
    'order_status', v_so.status,
    'mode', CASE WHEN v_draft THEN 'editar_pedido' ELSE 'override_admin' END,
    'is_admin', v_is_admin,
    'line_id', p_line_id,
    'label', v_via ->> 'label',
    'group_name', v_via ->> 'group_name',
    'color', v_via ->> 'color',
    'current_origin', v_via ->> 'origin',
    'target_origin', 'prestador',
    'revision', v_item.strap_sourcing_revision,
    'can_apply', v_code IS NULL,
    'block_code', v_code,
    'block_message', v_msg,
    'target', CASE WHEN v_variant.id IS NULL THEN NULL ELSE jsonb_build_object(
      'strap_variant_id', v_variant.id,
      'recipe_id', v_recipe.id,
      'recipe_version', v_recipe.version,
      'confirmed_yield_m_per_m', v_recipe.confirmed_yield_m_per_m,
      'executor_type', v_recipe.executor_type,
      'default_contractor_id', v_recipe.default_contractor_id,
      'transformation_cost_per_m', v_recipe.transformation_cost_per_m,
      'base_product_id', v_avail ->> 'base_product_id') END,
    'current_demands', v_demands,
    'purchase_orders', v_ocs,
    'service_orders', v_os,
    'blockers', v_blockers,
    'suggested_reason', 'Trocar ' || coalesce(v_via ->> 'label', 'tira') || ' ('
      || coalesce(v_via ->> 'group_name', '') || coalesce(' · ' || (v_via ->> 'color'), '')
      || ') de Comprar pronto para Prestador: Comprar pronto não gera OC (sem item pronto liberado); o Prestador gera OS.'
  );
END;
$fn$;

CREATE OR REPLACE FUNCTION public.switch_strap_line_to_prestador(
  p_sale_order_item_id uuid,
  p_line_id text,
  p_reason text,
  p_expected_revision integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_prev jsonb;
  v_item public.sale_order_items%ROWTYPE;
  v_entry jsonb;
  v_lines jsonb;
  v_override jsonb;
  v_corr uuid := gen_random_uuid();
  v_job uuid;
  v_job_status text;
  v_worker text;
  v_engine jsonb;
  v_new_demands jsonb;
  v_open integer;
BEGIN
  IF NOT public.user_has_any_role(ARRAY['admin']) THEN
    RAISE EXCEPTION 'Peça ao administrador: somente ele troca a origem de um pedido aprovado' USING ERRCODE = '42501';
  END IF;
  IF nullif(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'Informe o motivo da troca' USING ERRCODE = '23514';
  END IF;
  v_prev := public.preview_strap_line_origin_switch(p_sale_order_item_id, p_line_id);
  IF v_prev ->> 'mode' <> 'override_admin' THEN
    RAISE EXCEPTION 'Pedido em Rascunho: troque a origem no próprio pedido' USING ERRCODE = '23514';
  END IF;
  IF NOT (v_prev ->> 'can_apply')::boolean THEN
    RAISE EXCEPTION '%', v_prev ->> 'block_message' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_item FROM public.sale_order_items WHERE id = p_sale_order_item_id FOR UPDATE;
  IF p_expected_revision IS NOT NULL AND v_item.strap_sourcing_revision <> p_expected_revision THEN
    RAISE EXCEPTION 'Edição concorrente: revisão atual %, esperada %', v_item.strap_sourcing_revision, p_expected_revision
      USING ERRCODE = '40001';
  END IF;

  -- Entrada interna com a variante/receita ATUAIS; nada herdado da entrada antiga
  -- (a antiga era buy_ready sem variante). gross_required_m e prazos são
  -- recalculados pelo motor a partir da entrada do item.
  v_entry := (v_item.strap_sourcing -> p_line_id)
    - 'finished_product_id' - 'strap_variant_id' - 'recipe_id' - 'base_product_id' - 'source_mode'
    || jsonb_build_object(
         'source_mode', 'internal',
         'strap_variant_id', v_prev -> 'target' ->> 'strap_variant_id',
         'recipe_id', v_prev -> 'target' ->> 'recipe_id',
         'base_product_id', v_prev -> 'target' ->> 'base_product_id');
  v_lines := v_item.strap_sourcing || jsonb_build_object(p_line_id, v_entry);

  -- pv_origem da linha PRIMEIRO: a trava de viabilidade lê pv_origem antes do
  -- sourcing; com 'fabrica' a linha já é avaliada como Prestador (viável) quando
  -- o override grava o sourcing interno.
  -- (marcador oficial do guard de DML direto: edição só de strap_colors da referência)
  PERFORM set_config('app.strap_source_rpc', '1', true);
  PERFORM set_config('app.sale_order_item_strap_context_reference_id', v_item.reference_id::text, true);
  UPDATE public.sale_order_items i
     SET strap_colors = (
       SELECT jsonb_agg(CASE WHEN coalesce(nullif(l.value ->> 'technical_strap_line_id', ''), l.value ->> 'id') = p_line_id
                          THEN l.value || jsonb_build_object('pv_origem', 'fabrica') ELSE l.value END ORDER BY l.ord)
         FROM jsonb_array_elements(i.strap_colors) WITH ORDINALITY l(value, ord))
   WHERE i.id = p_sale_order_item_id;
  PERFORM set_config('app.sale_order_item_strap_context_reference_id', '', true);

  v_override := public.override_sale_order_item_strap_sourcing(
    p_sale_order_item_id, v_item.strap_sourcing_revision, v_lines, p_reason, v_corr);

  -- Roda o motor. Se o override não precisou (a linha não tinha demanda — caso do
  -- descarte silencioso), os jobs enfileirados pelas edições da transação ainda
  -- estão pendentes: processa todos; se não houver nenhum, enfileira um novo.
  SET CONSTRAINTS
    trg_enqueue_strap_demands_on_item_change,
    trg_enqueue_strap_demands_on_item_change_on_update
    IMMEDIATE;
  SET CONSTRAINTS
    trg_enqueue_strap_demands_on_item_change,
    trg_enqueue_strap_demands_on_item_change_on_update
    DEFERRED;
  v_worker := 'admin-switch:' || v_corr::text;
  IF NOT EXISTS (SELECT 1 FROM public.strap_demand_jobs j
                  WHERE j.source_id = v_item.sale_order_id AND j.status IN ('queued', 'retry')) THEN
    PERFORM public.enqueue_sale_order_strap_demands(v_item.sale_order_id, 'item_updated', gen_random_uuid());
  END IF;
  FOR v_job IN
    SELECT j.id FROM public.strap_demand_jobs j
     WHERE j.source_id = v_item.sale_order_id AND j.status IN ('queued', 'retry')
     ORDER BY j.created_at, j.id
  LOOP
    UPDATE public.strap_demand_jobs SET status = 'processing', attempts = attempts + 1,
           locked_at = now(), locked_by = v_worker, last_error = NULL
     WHERE id = v_job AND status IN ('queued', 'retry');
    SELECT status INTO v_job_status FROM public.strap_demand_jobs WHERE id = v_job;
    IF v_job_status = 'processing' THEN
      PERFORM public.process_strap_demand_job(v_job, v_worker);
      SELECT status, result INTO v_job_status, v_engine FROM public.strap_demand_jobs WHERE id = v_job;
      IF v_job_status <> 'completed' OR coalesce(v_engine ? 'error', false)
         OR coalesce((v_engine ->> 'blocked')::integer, 0) > 0 THEN
        RAISE EXCEPTION 'O motor não conseguiu reprocessar o pedido (job %): %', v_job_status, v_engine
          USING ERRCODE = '55000';
      END IF;
    END IF;
  END LOOP;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'status', d.status, 'source_mode', d.source_mode,
           'strap_variant_id', d.strap_variant_id, 'recipe_id', d.recipe_id, 'recipe_version', d.recipe_version_snapshot,
           'gross_required_m', d.gross_required_m, 'yield', d.confirmed_yield_snapshot, 'is_current', d.is_current,
           'suspension_reason', d.suspension_reason)), '[]'::jsonb)
    INTO v_new_demands
    FROM public.sale_order_strap_demands d
   WHERE d.sale_order_item_id = p_sale_order_item_id AND d.technical_strap_line_id::text = p_line_id AND d.is_current;

  v_open := private.record_strap_viability_pendencies(v_item.sale_order_id);
  RETURN jsonb_build_object(
    'code', 'strap_line_switched_to_prestador',
    'sale_order_item_id', p_sale_order_item_id, 'line_id', p_line_id,
    'correlation_id', v_corr, 'job_id', v_job, 'engine', v_engine,
    'override', v_override, 'new_demands', v_new_demands,
    'open_pendencies_of_order', v_open);
END;
$fn$;

REVOKE ALL ON FUNCTION public.preview_strap_line_origin_switch(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.switch_strap_line_to_prestador(uuid, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.preview_strap_line_origin_switch(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.switch_strap_line_to_prestador(uuid, text, text, integer) TO authenticated, service_role;
