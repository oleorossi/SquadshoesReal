-- ============================================================================
-- RelatórioPresença (#915) grava saída após meia-noite (`02:22+`) na CAUDA
-- do dia para o motor (#916) somar +1440. `merge_time_record_punches` ordenava
-- por HH:MM e mandava 02:22 pro começo: n≥4 virava turno noturno
-- (02:22→08:01 + …) e a folha pagava a virada a menos.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.merge_time_record_punches(
  p_existing jsonb,
  p_incoming jsonb
)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $fn$
  WITH incoming_base AS (
    SELECT
      value AS raw,
      left(regexp_replace(value, '[*"]', '', 'g'), 5) AS punch_key,
      ordinality AS ord
    FROM jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(p_incoming) = 'array' THEN p_incoming ELSE '[]'::jsonb END
    ) WITH ORDINALITY
  ),
  incoming AS (
    SELECT DISTINCT ON (punch_key) raw, punch_key, ord
    FROM incoming_base
    WHERE punch_key <> ''
    ORDER BY punch_key, ord DESC
  ),
  incoming_first_ord AS (
    SELECT punch_key, min(ord) AS first_ord
    FROM incoming_base
    WHERE punch_key <> ''
    GROUP BY punch_key
  ),
  existing_manual_base AS (
    SELECT
      value AS raw,
      left(regexp_replace(value, '[*"]', '', 'g'), 5) AS punch_key,
      ordinality AS ord
    FROM jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(p_existing) = 'array' THEN p_existing ELSE '[]'::jsonb END
    ) WITH ORDINALITY
    WHERE position('*' IN value) > 0
  ),
  existing_manual AS (
    SELECT DISTINCT ON (punch_key) raw, punch_key, ord
    FROM existing_manual_base manual
    WHERE punch_key <> ''
      AND NOT EXISTS (
        SELECT 1 FROM incoming WHERE incoming.punch_key = manual.punch_key
      )
    ORDER BY punch_key, ord DESC
  ),
  existing_manual_first_ord AS (
    SELECT punch_key, min(ord) AS first_ord
    FROM existing_manual_base
    WHERE punch_key <> ''
    GROUP BY punch_key
  ),
  merged AS (
    SELECT i.raw, i.punch_key, 0 AS source_order, f.first_ord AS ord
    FROM incoming i
    JOIN incoming_first_ord f ON f.punch_key = i.punch_key
    UNION ALL
    SELECT m.raw, m.punch_key, 1 AS source_order, coalesce(mf.first_ord, m.ord) AS ord
    FROM existing_manual m
    LEFT JOIN existing_manual_first_ord mf ON mf.punch_key = m.punch_key
  )
  SELECT COALESCE(
    jsonb_agg(raw ORDER BY source_order, ord),
    '[]'::jsonb
  )
  FROM merged;
$fn$;

REVOKE ALL ON FUNCTION public.merge_time_record_punches(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merge_time_record_punches(jsonb, jsonb)
  TO authenticated, service_role;

COMMENT ON FUNCTION public.merge_time_record_punches(jsonb, jsonb) IS
  'Novo arquivo substitui as batidas brutas do dia, preservando horários manuais (*) '
  'que ainda não vieram do relógio e a ordem de leitura (saída de virada na cauda). '
  'Se o horário vier, a marca manual é removida.';

COMMIT;
