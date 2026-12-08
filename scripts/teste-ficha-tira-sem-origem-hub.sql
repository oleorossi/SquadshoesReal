-- Ensaio com rollback. Precisa do schema completo (não roda no Postgres vazio do CI).
-- Aceita: TIRA CHATA 15MM sem receita; Strass pinado; TIRA CHATA 20MM.
-- Recusa: Strass 15mm como reference_base; 15mm sem grupo; chata 16mm pronta;
-- medida 15mm com grupo Strass.
-- Não deixa dados.

BEGIN;

CREATE TEMP TABLE ensaio_ficha_tira (
  caso text PRIMARY KEY,
  ok boolean NOT NULL,
  detalhe text
);

CREATE OR REPLACE FUNCTION pg_temp.ficha_tira_aceitou(p_msg text)
RETURNS boolean
LANGUAGE sql
AS $f$
  SELECT p_msg IS NULL
      OR p_msg ILIKE '%kit do solado unicolor%';
$f$;

CREATE OR REPLACE FUNCTION pg_temp.ficha_tira_recusou(p_msg text)
RETURNS boolean
LANGUAGE sql
AS $f$
  SELECT p_msg ILIKE '%comprada pronta%'
      OR p_msg ILIKE '%producao interna cadastrada%'
      OR p_msg ILIKE '%não gera consumo%'
      OR p_msg ILIKE '%nao gera consumo%'
      OR p_msg ILIKE '%selecione o tipo/família da tira%'
      OR p_msg ILIKE '%selecione o tipo/familia da tira%';
$f$;

DO $$
DECLARE
  v_msg text;
  v_code text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  v_chata_type uuid;
  v_chata_15_group uuid;
  v_chata_15_measure uuid;
  v_chata_20_group uuid;
  v_chata_20_measure uuid;
  v_chata_20_type uuid;
  v_strass_group uuid;
  v_strass_measure uuid;
  v_strass_type uuid;
  v_pronta_type uuid;
  v_pronta_group uuid;
  v_pronta_measure uuid;
BEGIN
  SELECT t.id INTO v_chata_type
    FROM public.artisanal_strap_types t
   WHERE t.active AND public.normalize_strap_catalog_text(t.name) = 'tira chata'
   LIMIT 1;
  SELECT g.id INTO v_chata_15_group
    FROM public.product_groups g
   WHERE upper(btrim(g.name)) = 'TIRA CHATA 15MM'
   ORDER BY g.is_artisanal_strap DESC NULLS LAST
   LIMIT 1;
  SELECT m.id INTO v_chata_15_measure
    FROM public.artisanal_strap_measures m
   WHERE m.active AND m.strap_type_id = v_chata_type AND m.finished_width_mm = 15
   ORDER BY m.updated_at DESC
   LIMIT 1;

  SELECT g.id INTO v_chata_20_group
    FROM public.product_groups g
   WHERE upper(btrim(g.name)) IN ('TIRA CHATA 20MM', 'TIRA CHATA 20 MM')
   LIMIT 1;
  SELECT m.id, m.strap_type_id INTO v_chata_20_measure, v_chata_20_type
    FROM public.artisanal_strap_measures m
    JOIN public.artisanal_strap_types t ON t.id = m.strap_type_id
   WHERE m.active AND t.active AND m.finished_width_mm = 20
     AND public.normalize_strap_catalog_text(t.name) = 'tira chata'
   ORDER BY m.updated_at DESC
   LIMIT 1;

  SELECT g.id INTO v_strass_group
    FROM public.product_groups g
   WHERE upper(btrim(g.name)) IN ('TIRA STRASS 15MM', 'TIRA STRASS 15 MM')
   LIMIT 1;
  SELECT m.id, m.strap_type_id INTO v_strass_measure, v_strass_type
    FROM public.artisanal_strap_measures m
    JOIN public.artisanal_strap_types t ON t.id = m.strap_type_id
   WHERE m.active AND t.active AND m.finished_width_mm = 15
     AND public.normalize_strap_catalog_text(t.name) = 'tira strass'
   ORDER BY m.updated_at DESC
   LIMIT 1;

  IF v_chata_15_group IS NULL OR v_chata_15_measure IS NULL OR v_chata_type IS NULL THEN
    RAISE EXCEPTION 'Fixture ausente: TIRA CHATA 15MM';
  END IF;
  IF v_chata_20_group IS NULL OR v_chata_20_measure IS NULL THEN
    RAISE EXCEPTION 'Fixture ausente: TIRA CHATA 20MM';
  END IF;
  IF v_strass_group IS NULL OR v_strass_measure IS NULL THEN
    RAISE EXCEPTION 'Fixture ausente: TIRA STRASS 15MM';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.artisanal_strap_recipes r
     WHERE r.measure_id = v_chata_15_measure AND r.status = 'approved'
       AND r.valid_from <= now() AND (r.valid_to IS NULL OR r.valid_to > now())
  ) OR EXISTS (
    SELECT 1 FROM public.artisanal_strap_variants v
     WHERE v.measure_id = v_chata_15_measure AND v.status = 'active'
       AND v.identity_basis = 'reference_base' AND v.internal_production_enabled
  ) THEN
    RAISE EXCEPTION 'TIRA CHATA 15MM já tem origem no Hub; o caso sem receita não está no banco';
  END IF;

  INSERT INTO public.artisanal_strap_types (name, active)
  VALUES ('ENSAIO CHATA PRONTA ' || v_code, true)
  RETURNING id INTO v_pronta_type;
  INSERT INTO public.product_groups (
    name, sector, is_artisanal_strap, strap_uses_napa, strap_origin, consumption_unit, is_family, shared_specs
  ) VALUES (
    'ENSAIO CHATA 16MM ' || v_code, 'Material Base', false, false, 'comprar_pronto', 'm', false, true
  ) RETURNING id INTO v_pronta_group;
  INSERT INTO public.artisanal_strap_measures (
    strap_type_id, display_name, finished_width_mm, active, origem_padrao
  ) VALUES (
    v_pronta_type, '16 mm', 16, true, 'sempre_sku_acabado'
  ) RETURNING id INTO v_pronta_measure;

  BEGIN
    INSERT INTO public.technical_sheets (name, code, status_ficha, has_straps, strap_colors)
    VALUES (
      'ENSAIO-CHATA-15-' || v_code, 'E15' || v_code, 'rascunho', true,
      jsonb_build_array(jsonb_build_object(
        'technical_strap_line_id', gen_random_uuid(), 'label', 'TIRA 1',
        'identity_basis', 'reference_base', 'group_id', v_chata_15_group,
        'group_name', 'TIRAS › TIRA CHATA 15MM', 'measure_id', v_chata_15_measure,
        'strap_type_id', v_chata_type, 'color_mode', 'follow_main',
        'material_mode', 'follow_reference', 'consumption', 20
      ))
    );
    INSERT INTO ensaio_ficha_tira VALUES ('15 mm sem receita aceita', true, null);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    INSERT INTO ensaio_ficha_tira VALUES ('15 mm sem receita aceita', pg_temp.ficha_tira_aceitou(v_msg), v_msg);
  END;

  BEGIN
    INSERT INTO public.technical_sheets (name, code, status_ficha, has_straps, strap_colors)
    VALUES (
      'ENSAIO-STRASS15-REF-' || v_code, 'SR' || v_code, 'rascunho', true,
      jsonb_build_array(jsonb_build_object(
        'technical_strap_line_id', gen_random_uuid(), 'label', 'TIRA 1',
        'identity_basis', 'reference_base', 'group_id', v_strass_group,
        'group_name', 'TIRA STRASS 15MM', 'measure_id', v_strass_measure,
        'strap_type_id', v_strass_type, 'color_mode', 'follow_main',
        'material_mode', 'follow_reference', 'consumption', 20
      ))
    );
    INSERT INTO ensaio_ficha_tira VALUES ('Strass 15mm reference_base', false, 'inseriu e não deveria');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    INSERT INTO ensaio_ficha_tira VALUES ('Strass 15mm reference_base', pg_temp.ficha_tira_recusou(v_msg), v_msg);
  END;

  BEGIN
    INSERT INTO public.technical_sheets (name, code, status_ficha, has_straps, strap_colors)
    VALUES (
      'ENSAIO-15-SEM-GRUPO-' || v_code, 'SG' || v_code, 'rascunho', true,
      jsonb_build_array(jsonb_build_object(
        'technical_strap_line_id', gen_random_uuid(), 'label', 'TIRA 1',
        'identity_basis', 'reference_base', 'measure_id', v_chata_15_measure,
        'strap_type_id', v_chata_type, 'color_mode', 'follow_main',
        'material_mode', 'follow_reference', 'consumption', 20
      ))
    );
    INSERT INTO ensaio_ficha_tira VALUES ('15mm sem grupo', false, 'inseriu e não deveria');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    INSERT INTO ensaio_ficha_tira VALUES ('15mm sem grupo', pg_temp.ficha_tira_recusou(v_msg), v_msg);
  END;

  BEGIN
    INSERT INTO public.technical_sheets (name, code, status_ficha, has_straps, strap_colors)
    VALUES (
      'ENSAIO-16-PRONTA-' || v_code, 'P16' || v_code, 'rascunho', true,
      jsonb_build_array(jsonb_build_object(
        'technical_strap_line_id', gen_random_uuid(), 'label', 'TIRA 1',
        'identity_basis', 'reference_base', 'group_id', v_pronta_group,
        'group_name', 'ENSAIO CHATA 16MM', 'measure_id', v_pronta_measure,
        'strap_type_id', v_pronta_type, 'color_mode', 'follow_main',
        'material_mode', 'follow_reference', 'consumption', 20
      ))
    );
    INSERT INTO ensaio_ficha_tira VALUES ('chata 16mm pronta', false, 'inseriu e não deveria');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    INSERT INTO ensaio_ficha_tira VALUES ('chata 16mm pronta', pg_temp.ficha_tira_recusou(v_msg), v_msg);
  END;

  BEGIN
    INSERT INTO public.technical_sheets (name, code, status_ficha, has_straps, strap_colors)
    VALUES (
      'ENSAIO-15-STRASS-' || v_code, 'GS' || v_code, 'rascunho', true,
      jsonb_build_array(jsonb_build_object(
        'technical_strap_line_id', gen_random_uuid(), 'label', 'TIRA 1',
        'identity_basis', 'reference_base', 'group_id', v_strass_group,
        'group_name', 'TIRA STRASS 15MM', 'measure_id', v_chata_15_measure,
        'strap_type_id', v_chata_type, 'color_mode', 'follow_main',
        'material_mode', 'follow_reference', 'consumption', 20
      ))
    );
    INSERT INTO ensaio_ficha_tira VALUES ('medida 15mm com grupo Strass', false, 'inseriu e não deveria');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    INSERT INTO ensaio_ficha_tira VALUES ('medida 15mm com grupo Strass', pg_temp.ficha_tira_recusou(v_msg), v_msg);
  END;

  BEGIN
    INSERT INTO public.technical_sheets (name, code, status_ficha, has_straps, strap_colors)
    VALUES (
      'ENSAIO-STRASS-PIN-' || v_code, 'SP' || v_code, 'rascunho', true,
      jsonb_build_array(jsonb_build_object(
        'technical_strap_line_id', gen_random_uuid(), 'label', 'TIRA 1',
        'identity_basis', 'finished_product_group', 'identity_group_id', v_strass_group,
        'group_id', v_strass_group, 'group_name', 'TIRA STRASS 15MM',
        'measure_id', v_strass_measure, 'strap_type_id', v_strass_type,
        'color_mode', 'select_on_order', 'material_mode', 'follow_reference', 'consumption', 20
      ))
    );
    INSERT INTO ensaio_ficha_tira VALUES ('Strass pinado aceito', true, null);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    INSERT INTO ensaio_ficha_tira VALUES ('Strass pinado aceito', pg_temp.ficha_tira_aceitou(v_msg), v_msg);
  END;

  BEGIN
    INSERT INTO public.technical_sheets (name, code, status_ficha, has_straps, strap_colors)
    VALUES (
      'ENSAIO-CHATA-20-' || v_code, 'E20' || v_code, 'rascunho', true,
      jsonb_build_array(jsonb_build_object(
        'technical_strap_line_id', gen_random_uuid(), 'label', 'TIRA 1',
        'identity_basis', 'reference_base', 'group_id', v_chata_20_group,
        'group_name', 'TIRA CHATA 20MM', 'measure_id', v_chata_20_measure,
        'strap_type_id', v_chata_20_type, 'color_mode', 'follow_main',
        'material_mode', 'follow_reference', 'consumption', 20
      ))
    );
    INSERT INTO ensaio_ficha_tira VALUES ('20 mm aceito', true, null);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    INSERT INTO ensaio_ficha_tira VALUES ('20 mm aceito', pg_temp.ficha_tira_aceitou(v_msg), v_msg);
  END;

  IF EXISTS (SELECT 1 FROM ensaio_ficha_tira WHERE NOT ok) THEN
    RAISE EXCEPTION 'Ensaio da ficha falhou: %',
      (SELECT string_agg(caso || ': ' || coalesce(detalhe, 'sem detalhe'), ' | ')
         FROM ensaio_ficha_tira WHERE NOT ok);
  END IF;
END $$;

SELECT * FROM ensaio_ficha_tira;

ROLLBACK;
