-- Origem da medida no assistente do Hub, numa transação só.
-- Grava origem no grupo JÁ mapeado para esta medida e aprova a receita de napa.
-- Não altera outras medidas nem faz backfill.
--
-- A política da ficha (allowsReferenceBase) aceita receita aprovada vigente
-- OU variante reference_base ativa. A receita aprovada é o que libera a ficha
-- antes da primeira cor — o mesmo contrato de "receita antes da variante por cor".
-- artisanal_strap_variants exige cor e SKU acabado (NOT NULL). Criar essa linha
-- aqui inventaria estoque; a variante por cor continua nascendo no pedido.
-- Nenhuma tabela nova → aplicar_bloqueio_operador_corte() não se aplica.

BEGIN;

CREATE OR REPLACE FUNCTION public.register_strap_measure_hub_origin(
  p_measure_id uuid,
  p_napa_group_id uuid,
  p_yield_m_per_m numeric,
  p_cut_band_width_mm numeric,
  p_origin text,
  p_contractor_id uuid DEFAULT NULL,
  p_transformation_cost_per_m numeric DEFAULT 0,
  p_reason text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_measure public.artisanal_strap_measures%ROWTYPE;
  v_type public.artisanal_strap_types%ROWTYPE;
  v_strap_group_id uuid;
  v_type_norm text;
  v_overlock_5 boolean;
  v_executor text;
  v_reason text := public.require_strap_change_reason(
    p_reason,
    'Origem da medida no assistente do Hub'
  );
  v_payload jsonb;
  v_result jsonb;
BEGIN
  IF p_origin NOT IN ('fabrica', 'prestador') THEN
    RAISE EXCEPTION 'Origem da tira inválida. Use fábrica ou prestador.';
  END IF;
  IF p_napa_group_id IS NULL THEN
    RAISE EXCEPTION 'Selecione a napa-base da receita.';
  END IF;
  IF p_yield_m_per_m IS NULL OR p_yield_m_per_m <= 0 THEN
    RAISE EXCEPTION 'Informe o rendimento (m de tira por m de napa).';
  END IF;
  IF p_cut_band_width_mm IS NULL OR p_cut_band_width_mm <= 0 THEN
    RAISE EXCEPTION 'Informe a banda de corte (mm).';
  END IF;

  SELECT * INTO v_measure
    FROM public.artisanal_strap_measures
   WHERE id = p_measure_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Medida de tira não encontrada.';
  END IF;

  SELECT * INTO v_type
    FROM public.artisanal_strap_types
   WHERE id = v_measure.strap_type_id;
  IF NOT FOUND OR NOT v_type.active OR NOT v_measure.active THEN
    RAISE EXCEPTION 'Tipo ou medida inativos. Reative o cadastro antes de gravar a origem.';
  END IF;

  SELECT map.strap_group_id INTO v_strap_group_id
    FROM public.strap_hub_measure_group_map map
   WHERE map.measure_id = p_measure_id;
  IF v_strap_group_id IS NULL THEN
    RAISE EXCEPTION 'Medida sem grupo de estoque. Crie o grupo da medida antes da receita.';
  END IF;

  v_type_norm := public.normalize_strap_catalog_text(v_type.name);
  v_overlock_5 := v_type_norm LIKE '%overlock%'
    AND v_measure.finished_width_mm = 5;
  IF p_origin = 'fabrica' AND NOT v_overlock_5 THEN
    RAISE EXCEPTION 'Só a tira overlock 5 mm é feita na fábrica. As demais vão para prestador.';
  END IF;

  IF p_origin = 'prestador' THEN
    IF p_contractor_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.contractors c
       WHERE c.id = p_contractor_id AND c.active
    ) THEN
      RAISE EXCEPTION 'Escolha o prestador da tira.';
    END IF;
    v_executor := 'contractor';
  ELSE
    v_executor := 'factory';
  END IF;

  UPDATE public.product_groups
     SET is_artisanal_strap = true,
         strap_uses_napa = true,
         strap_origin = p_origin,
         strap_default_contractor_id = CASE
           WHEN p_origin = 'prestador' THEN p_contractor_id
           ELSE NULL
         END,
         strap_cut_band_width_mm = p_cut_band_width_mm,
         updated_at = now()
   WHERE id = v_strap_group_id;

  v_payload := jsonb_build_object(
    'type', jsonb_build_object('id', v_type.id),
    'measure', jsonb_build_object('id', v_measure.id),
    'base_group_id', p_napa_group_id,
    'recipe', jsonb_build_object(
      'cut_band_width_mm', p_cut_band_width_mm,
      'confirmed_yield_m_per_m', p_yield_m_per_m,
      'executor_type', v_executor,
      'default_contractor_id', CASE WHEN v_executor = 'contractor' THEN p_contractor_id ELSE NULL END,
      'transformation_cost_per_m', coalesce(p_transformation_cost_per_m, 0)
    )
  );

  v_result := public.confirm_artisanal_strap_material_conversion(v_payload, v_reason);

  RETURN coalesce(v_result, '{}'::jsonb) || jsonb_build_object(
    'measure_id', v_measure.id,
    'strap_group_id', v_strap_group_id,
    'identity_basis', 'reference_base',
    'strap_origin', p_origin,
    'incomplete', false
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.register_strap_measure_hub_origin(
  uuid, uuid, numeric, numeric, text, uuid, numeric, text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_strap_measure_hub_origin(
  uuid, uuid, numeric, numeric, text, uuid, numeric, text
) TO authenticated, service_role;

COMMENT ON FUNCTION public.register_strap_measure_hub_origin(
  uuid, uuid, numeric, numeric, text, uuid, numeric, text
) IS
  'Grava origem (prestador/fábrica) no grupo desta medida e aprova a receita de napa. A receita aprovada é a origem reference_base que a ficha aceita. Não cria SKU nem variante por cor.';

COMMIT;
