-- A ficha aceita reference_base quando o grupo de estoque já é tira artesanal
-- e a medida do Hub não tem origem nenhuma (sem variante, sem receita, sem
-- tira pronta). Espelha technicalStrapSourceDecision no front.
-- Tira pronta como reference_base e linha sem grupo continuam recusadas.
-- Não grava cadastro nem saldo. Não cria tabela.

CREATE OR REPLACE FUNCTION public.tg_validate_technical_strap_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_line jsonb;
  v_basis text;
  v_color_mode text;
  v_group_id uuid;
  v_legacy_group_id uuid;
  v_line_group_id uuid;
  v_measure_id uuid;
  v_strap_type_id uuid;
  v_origem text;
  v_mapped_group uuid;
BEGIN
  -- tira_pronta_ficha_sem_napa_20270101063000
  -- ficha_tira_artesanal_sem_origem_hub_20270109100000
  IF NEW.strap_colors IS NULL THEN RETURN NEW; END IF;
  IF jsonb_typeof(NEW.strap_colors) <> 'array' THEN
    RAISE EXCEPTION 'strap_colors deve ser array JSON';
  END IF;

  FOR v_line IN SELECT value FROM jsonb_array_elements(NEW.strap_colors)
  LOOP
    PERFORM private.validate_strap_material_policy(v_line);
    v_group_id := NULL;
    v_legacy_group_id := NULL;
    v_line_group_id := NULL;
    v_measure_id := NULL;
    v_strap_type_id := NULL;
    v_origem := NULL;
    v_mapped_group := NULL;
    v_basis := coalesce(nullif(v_line ->> 'identity_basis', ''), 'reference_base');

    IF v_basis NOT IN ('reference_base', 'finished_product_group') THEN
      RAISE EXCEPTION 'Linha tecnica possui identity_basis invalido';
    END IF;
    v_color_mode := nullif(v_line ->> 'color_mode', '');
    IF v_color_mode IS NOT NULL
       AND v_color_mode NOT IN ('follow_main', 'select_on_order') THEN
      RAISE EXCEPTION 'Linha tecnica possui color_mode invalido';
    END IF;
    IF v_basis = 'finished_product_group'
       AND v_color_mode = 'follow_main' THEN
      RAISE EXCEPTION 'Tira comprada pronta exige color_mode select_on_order';
    END IF;

    BEGIN
      v_measure_id := nullif(v_line ->> 'measure_id', '')::uuid;
      v_strap_type_id := nullif(v_line ->> 'strap_type_id', '')::uuid;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Linha tecnica possui familia ou medida canonica invalida';
    END;

    IF (v_measure_id IS NULL) <> (v_strap_type_id IS NULL) THEN
      RAISE EXCEPTION 'Linha tecnica exige familia e medida canonicas juntas';
    END IF;

    IF v_measure_id IS NOT NULL AND NOT EXISTS (
      SELECT 1
        FROM public.artisanal_strap_measures measure
        JOIN public.artisanal_strap_types strap_type
          ON strap_type.id = measure.strap_type_id
       WHERE measure.id = v_measure_id
         AND measure.strap_type_id = v_strap_type_id
         AND measure.active
         AND strap_type.active
    ) THEN
      RAISE EXCEPTION 'Linha tecnica possui familia ou medida inativa ou divergente';
    END IF;

    IF v_basis = 'finished_product_group' THEN
      BEGIN
        v_group_id := nullif(v_line ->> 'identity_group_id', '')::uuid;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'Linha tecnica comprada pronta possui identity_group_id invalido';
      END;
      IF v_group_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.product_groups product_group WHERE product_group.id = v_group_id
      ) THEN
        RAISE EXCEPTION 'Linha tecnica comprada pronta exige identity_group_id existente';
      END IF;
    END IF;

    IF v_measure_id IS NOT NULL THEN
      SELECT m.origem_padrao INTO v_origem
        FROM public.artisanal_strap_measures m
       WHERE m.id = v_measure_id;
      SELECT map.strap_group_id INTO v_mapped_group
        FROM public.strap_hub_measure_group_map map
       WHERE map.measure_id = v_measure_id;

      IF v_basis = 'reference_base'
         AND (
           v_origem = 'sempre_sku_acabado'
           OR public.is_ready_made_strap_group(v_mapped_group)
         ) THEN
        RAISE EXCEPTION
          'Esta tira é comprada pronta e não usa material base. Selecione o grupo de estoque acabado (Comprar pronto).'
          USING ERRCODE = '23514';
      END IF;

      IF v_basis = 'reference_base' AND NOT (
        EXISTS (
          SELECT 1 FROM public.artisanal_strap_variants variant
           WHERE variant.measure_id = v_measure_id
             AND variant.status = 'active'
             AND variant.identity_basis = 'reference_base'
             AND variant.internal_production_enabled
        ) OR EXISTS (
          SELECT 1 FROM public.artisanal_strap_recipes recipe
           WHERE recipe.measure_id = v_measure_id
             AND recipe.status = 'approved'
             AND recipe.valid_from <= now()
             AND (recipe.valid_to IS NULL OR recipe.valid_to > now())
        )
      ) THEN
        BEGIN
          v_line_group_id := nullif(v_line ->> 'identity_group_id', '')::uuid;
        EXCEPTION WHEN OTHERS THEN
          v_line_group_id := NULL;
        END;
        IF v_line_group_id IS NULL THEN
          BEGIN
            v_line_group_id := nullif(v_line ->> 'group_id', '')::uuid;
          EXCEPTION WHEN OTHERS THEN
            v_line_group_id := NULL;
          END;
        END IF;

        -- Sem grupo, tira pronta ou medida que já tem origem de SKU acabado:
        -- continua recusando. Grupo artesanal sem origem nenhuma no Hub passa.
        IF NOT (
          v_line_group_id IS NOT NULL
          AND v_origem IS DISTINCT FROM 'sempre_sku_acabado'
          AND NOT public.is_ready_made_strap_group(v_line_group_id)
          AND NOT EXISTS (
            SELECT 1 FROM public.artisanal_strap_variants finished
             WHERE finished.measure_id = v_measure_id
               AND finished.status = 'active'
               AND finished.identity_basis = 'finished_product_group'
          )
          AND EXISTS (
            SELECT 1 FROM public.product_groups strap_group
             WHERE strap_group.id = v_line_group_id
               AND (
                 strap_group.is_artisanal_strap
                 OR strap_group.strap_origin IN ('prestador', 'fabrica')
               )
          )
        ) THEN
          RAISE EXCEPTION 'Medida da tira sem producao interna cadastrada; selecione uma identidade comprada pronta ou cadastre a receita'
            USING ERRCODE = '23514';
        END IF;
      ELSIF v_basis = 'finished_product_group' AND NOT EXISTS (
        SELECT 1 FROM public.artisanal_strap_variants variant
        JOIN public.products product ON product.id = variant.finished_product_id
          AND product.active AND product.unit = 'm'
          AND product.group_id = variant.base_group_id
         WHERE variant.measure_id = v_measure_id
           AND variant.base_group_id = v_group_id
           AND variant.status = 'active'
           AND variant.identity_basis = 'finished_product_group'
      ) THEN
        IF NOT (
          public.is_ready_made_strap_group(v_group_id)
          AND EXISTS (
            SELECT 1 FROM public.products product
             WHERE product.group_id = v_group_id
               AND product.active
               AND product.unit = 'm'
          )
        ) THEN
          RAISE EXCEPTION 'Grupo comprado pronto nao pertence ao catalogo ativo desta medida de tira'
            USING ERRCODE = '23514';
        END IF;
      END IF;
    END IF;

    BEGIN
      v_legacy_group_id := nullif(v_line ->> 'group_id', '')::uuid;
    EXCEPTION WHEN OTHERS THEN
      v_legacy_group_id := NULL;
    END;
    IF public.is_ready_made_strap_group(v_legacy_group_id)
       AND (
         v_basis <> 'finished_product_group'
         OR v_group_id IS DISTINCT FROM v_legacy_group_id
       ) THEN
      RAISE EXCEPTION
        'Esta tira é comprada pronta e não usa material base. Selecione o grupo de estoque acabado (Comprar pronto).';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$function$;

COMMENT ON FUNCTION public.tg_validate_technical_strap_identity() IS
  'Valida identidade das tiras da ficha. reference_base passa com receita/variante ou com grupo artesanal sem origem no Hub. Tira pronta como reference_base e linha sem grupo continuam recusadas.';
