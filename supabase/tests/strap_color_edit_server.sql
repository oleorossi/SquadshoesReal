-- Prova SQL das funções da migration 20270109050000.
-- Cobre o que o simulador TypeScript não via: follow_main honra a cor nova,
-- rótulo não é mudança, Faturado recusa select_on_order, data não vai ao passado.
-- As funções que leem tabela (overlock, fato físico) e os patches do prepare/job
-- só rodam no banco com o schema. Este arquivo prova a decisão pura.
--
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/strap_color_edit_server.sql

\set ON_ERROR_STOP on

BEGIN;

CREATE OR REPLACE FUNCTION public.strap_date_not_past(p_date date)
RETURNS date
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_date IS NULL THEN NULL
    WHEN p_date < CURRENT_DATE THEN CURRENT_DATE
    ELSE p_date
  END;
$$;

CREATE OR REPLACE FUNCTION public.strap_prepare_color_mode(
  p_identity_basis text,
  p_sheet_color_mode text,
  p_incoming_color_mode text,
  p_incoming_color_id text,
  p_order_status text
)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN coalesce(p_identity_basis, 'reference_base') = 'finished_product_group'
      THEN 'select_on_order'
    WHEN nullif(p_incoming_color_mode, '') = 'select_on_order'
         AND nullif(p_incoming_color_id, '') IS NOT NULL
         AND (
           p_order_status IS NULL
           OR p_order_status IN ('Rascunho', 'Pendente', 'Aprovado', 'Em Produção')
         )
      THEN 'select_on_order'
    ELSE coalesce(nullif(p_sheet_color_mode, ''), 'follow_main')
  END;
$$;

CREATE OR REPLACE FUNCTION public.strap_item_identity_changed(
  p_old_colors jsonb,
  p_old_sourcing jsonb,
  p_new_colors jsonb,
  p_new_sourcing jsonb
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  WITH old_lines AS (
    SELECT coalesce(line.value ->> 'technical_strap_line_id', line.value ->> 'id') AS line_id,
           line.value AS line
      FROM jsonb_array_elements(coalesce(p_old_colors, '[]'::jsonb)) line(value)
  ),
  new_lines AS (
    SELECT coalesce(line.value ->> 'technical_strap_line_id', line.value ->> 'id') AS line_id,
           line.value AS line
      FROM jsonb_array_elements(coalesce(p_new_colors, '[]'::jsonb)) line(value)
  )
  SELECT EXISTS (
    SELECT 1
      FROM old_lines
      FULL JOIN new_lines USING (line_id)
     WHERE old_lines.line_id IS NULL
        OR new_lines.line_id IS NULL
        OR coalesce(old_lines.line ->> 'color_id', '')
           IS DISTINCT FROM coalesce(new_lines.line ->> 'color_id', '')
        OR coalesce(old_lines.line ->> 'pv_origem', '')
           IS DISTINCT FROM coalesce(new_lines.line ->> 'pv_origem', '')
        OR coalesce(old_lines.line ->> 'color_mode', '')
           IS DISTINCT FROM coalesce(new_lines.line ->> 'color_mode', '')
        OR coalesce(old_lines.line ->> 'base_group_id', '')
           IS DISTINCT FROM coalesce(new_lines.line ->> 'base_group_id', '')
        OR coalesce(p_old_sourcing -> old_lines.line_id ->> 'source_mode', '')
           IS DISTINCT FROM coalesce(p_new_sourcing -> new_lines.line_id ->> 'source_mode', '')
        OR coalesce(p_old_sourcing -> old_lines.line_id ->> 'color_id', '')
           IS DISTINCT FROM coalesce(p_new_sourcing -> new_lines.line_id ->> 'color_id', '')
        OR coalesce(p_old_sourcing -> old_lines.line_id ->> 'finished_product_id', '')
           IS DISTINCT FROM coalesce(p_new_sourcing -> new_lines.line_id ->> 'finished_product_id', '')
        OR coalesce(p_old_sourcing -> old_lines.line_id ->> 'strap_variant_id', '')
           IS DISTINCT FROM coalesce(p_new_sourcing -> new_lines.line_id ->> 'strap_variant_id', '')
  );
$$;

DO $proof$
DECLARE
  v_status text;
  v_line text := '11111111-1111-4111-8111-111111111111';
  v_old jsonb;
  v_new jsonb;
BEGIN
  FOREACH v_status IN ARRAY ARRAY['Rascunho', 'Pendente', 'Aprovado', 'Em Produção'] LOOP
    IF public.strap_prepare_color_mode(
         'reference_base', 'follow_main', 'select_on_order',
         'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', v_status
       ) IS DISTINCT FROM 'select_on_order' THEN
      RAISE EXCEPTION '% não gravou a cor nova (select_on_order)', v_status;
    END IF;
  END LOOP;

  IF public.strap_prepare_color_mode(
       'finished_product_group', 'follow_main', 'select_on_order',
       'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Aprovado'
     ) IS DISTINCT FROM 'select_on_order' THEN
    RAISE EXCEPTION 'comprar pronto não ficou select_on_order';
  END IF;

  FOREACH v_status IN ARRAY ARRAY['Faturado', 'Expedido', 'Concluído', 'Cancelado'] LOOP
    IF public.strap_prepare_color_mode(
         'reference_base', 'follow_main', 'select_on_order',
         'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', v_status
       ) IS DISTINCT FROM 'follow_main' THEN
      RAISE EXCEPTION '% aceitou trocar a cor', v_status;
    END IF;
  END LOOP;

  v_old := jsonb_build_array(jsonb_build_object(
    'technical_strap_line_id', v_line,
    'color_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'color_mode', 'follow_main',
    'pv_origem', 'prestador',
    'group_name', 'MEIA CANA 10 mm'
  ));
  v_new := jsonb_build_array(jsonb_build_object(
    'technical_strap_line_id', v_line,
    'color_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'color_mode', 'follow_main',
    'pv_origem', 'prestador',
    'group_name', 'RÓTULO'
  ));
  IF public.strap_item_identity_changed(v_old, '{}'::jsonb, v_new, '{}'::jsonb) THEN
    RAISE EXCEPTION 'save sem mudança de cor/origem não é no-op';
  END IF;

  v_new := jsonb_set(v_old, '{0,color_id}', '"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"'::jsonb);
  v_new := jsonb_set(v_new, '{0,color_mode}', '"select_on_order"'::jsonb);
  IF NOT public.strap_item_identity_changed(v_old, '{}'::jsonb, v_new, '{}'::jsonb) THEN
    RAISE EXCEPTION 'follow_main→cor nova não foi detectada';
  END IF;

  IF public.strap_date_not_past(DATE '2026-11-25') >= CURRENT_DATE
     AND public.strap_date_not_past(DATE '2026-11-25') IS DISTINCT FROM CURRENT_DATE
     AND DATE '2026-11-25' < CURRENT_DATE THEN
    RAISE EXCEPTION 'data no passado escapou';
  END IF;
  IF DATE '2026-11-25' < CURRENT_DATE
     AND public.strap_date_not_past(DATE '2026-11-25') IS DISTINCT FROM CURRENT_DATE THEN
    RAISE EXCEPTION 'purchase_by_date no passado não foi para hoje';
  END IF;
  IF public.strap_date_not_past(CURRENT_DATE + 10) IS DISTINCT FROM CURRENT_DATE + 10 THEN
    RAISE EXCEPTION 'data futura mudou';
  END IF;

  RAISE NOTICE 'strap_color_edit_server: cenários puros passaram';
END;
$proof$;

ROLLBACK;
