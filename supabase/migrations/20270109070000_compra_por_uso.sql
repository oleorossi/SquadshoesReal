-- =============================================================================
-- Peso por componente da ficha, para repartir a compra por uso
-- =============================================================================
-- Só leitura. Não grava OC, pedido, estoque nem demanda. Não cria tabela.
--
-- O componente é o mesmo campo de calculate_order_consumption_by_grade
-- (Cabedal, Forração, Forração Palmilha, Palmilha, Solado…). A classificação
-- Forração / Cabedal / Tiras / Outros fica no cliente, com nome desconhecido
-- em "Sem classificação". Esta função não renomeia Forração Palmilha.
--
-- A parcela de tira não sai daqui: o próprio motor de material documenta que
-- o consumo por grade não emite tira. Tira continua na demanda de tira.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.list_compra_componentes_peso()
RETURNS TABLE (
  sale_order_id uuid,
  product_id uuid,
  component text,
  peso numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
BEGIN
  -- compra_por_uso_20270109070000
  IF NOT public.is_approved_user() THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH ativos AS (
    SELECT so.id
      FROM public.sale_orders so
     WHERE so.deleted_at IS NULL
       AND so.status IN ('Aprovado', 'Em Produção')
       AND NOT public.is_closed_sale_order_status(so.status)
  ),
  item_cons AS (
    SELECT soi.sale_order_id,
           coalesce(public.filter_caixa_by_packaging_mode(
             public.calculate_order_consumption_by_grade(
               soi.reference_id,
               public.scale_grade_to_total(soi.grade, soi.quantity),
               coalesce(soi.color, ''),
               soi.material_variant_id
             ), so.packaging_mode), '[]'::jsonb) AS cons
      FROM public.sale_orders so
      JOIN public.sale_order_items soi ON soi.sale_order_id = so.id
      JOIN ativos a ON a.id = so.id
     WHERE soi.production_excluded_at IS NULL
       AND soi.reference_id IS NOT NULL
       AND soi.grade IS NOT NULL
       AND jsonb_typeof(soi.grade) = 'object'
  ),
  exploded AS (
    SELECT ic.sale_order_id,
           (line->>'product_id')::uuid AS product_id,
           NULLIF(btrim(line->>'component'), '') AS component,
           line->>'unit' AS unit,
           line->>'conversion_warning' AS conversion_warning,
           (line->>'required')::numeric AS required
      FROM item_cons ic
      CROSS JOIN LATERAL jsonb_array_elements(ic.cons) AS line
     WHERE line->>'product_id' IS NOT NULL
  )
  SELECT peso.sale_order_id,
         peso.product_id,
         peso.component,
         peso.peso
    FROM (
      SELECT e.sale_order_id,
             e.product_id,
             e.component,
             coalesce(sum(e.required) FILTER (
               WHERE e.unit IS NULL AND e.conversion_warning IS NULL
             ), 0) / greatest(coalesce((
               SELECT conv.dm2_per_unit
                 FROM public.get_material_conversion_info(e.product_id) conv
                LIMIT 1
             ), 1), 1)
             + coalesce(sum(e.required) FILTER (
               WHERE e.unit IS NOT NULL AND e.conversion_warning IS NULL
             ), 0) AS peso
        FROM exploded e
       GROUP BY e.sale_order_id, e.product_id, e.component
    ) peso
   WHERE peso.peso > 0.0000001;
END;
$fn$;

COMMENT ON FUNCTION public.list_compra_componentes_peso() IS
  'Peso por componente da ficha (nome cru) para repartir a compra por uso. Não grava. 20270109070000.';

REVOKE ALL ON FUNCTION public.list_compra_componentes_peso() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_compra_componentes_peso() TO authenticated, service_role;
