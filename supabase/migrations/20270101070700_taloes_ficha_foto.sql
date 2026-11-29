-- Foto da sandália na ficha do talão (opção B): cor exata do cadastro,
-- senão a imagem da referência (technical_sheets.images / image_url).
-- Não aplicar em produção antes da aprovação desta ficha.

CREATE OR REPLACE FUNCTION public.get_taloes_painel()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH ops AS (
    SELECT o.id, o.order_number, o.color, o.quantity, o.grade, o.status, o.reference_id,
           so.order_number AS pv, so.client_name,
           NULLIF(btrim(so.client_order_number), '') AS pedido_cliente,
           so.billing_week, so.delivery_deadline,
           ts.name AS ref, ms.motor_position, ms.wait_reason,
           NULLIF(btrim(cor.image_url), '') AS color_image,
           COALESCE(
             CASE
               WHEN jsonb_typeof(ts.images) = 'array' AND jsonb_typeof(ts.images->0) = 'string'
                 THEN NULLIF(btrim(ts.images->>0), '')
               WHEN jsonb_typeof(ts.images) = 'array'
                 THEN NULLIF(btrim(ts.images->0->>'url'), '')
               ELSE NULL
             END,
             NULLIF(btrim(ts.image_url), '')
           ) AS sheet_image
      FROM public.orders o
      JOIN public.sale_orders so ON so.id = o.sale_order_id
      LEFT JOIN public.technical_sheets ts ON ts.id = o.reference_id
      LEFT JOIN public.production_motor_state ms ON ms.order_id = o.id
      LEFT JOIN LATERAL (
        SELECT v.image_url
          FROM public.reference_color_variants v
         WHERE v.reference_id = o.reference_id
           AND lower(btrim(v.color)) = lower(btrim(o.color))
         LIMIT 1
      ) cor ON true
     WHERE o.deleted_at IS NULL
       AND o.status NOT IN ('Cancelada', 'Finalizado')
       AND EXISTS (SELECT 1 FROM public.order_lots l WHERE l.order_id = o.id)
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'order_id', ops.id, 'op', ops.order_number, 'pv', ops.pv, 'pedido_cliente', ops.pedido_cliente, 'client', ops.client_name,
    'ref', ops.ref, 'color', ops.color, 'quantity', ops.quantity, 'grade', ops.grade,
    'status', ops.status, 'billing_week', ops.billing_week, 'deadline', ops.delivery_deadline,
    'motor_position', ops.motor_position, 'wait_reason', ops.wait_reason,
    'photo', jsonb_build_object(
      'url', COALESCE(ops.color_image, ops.sheet_image),
      'match', CASE
                 WHEN ops.color_image IS NOT NULL THEN 'exact'
                 WHEN ops.sheet_image IS NOT NULL THEN 'fallback'
                 ELSE 'missing'
               END,
      'source', CASE
                  WHEN ops.color_image IS NOT NULL THEN 'color'
                  WHEN ops.sheet_image IS NOT NULL THEN 'ref'
                  ELSE NULL
                END
    ),
    'stages', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                 'name', os.stage_name, 'order', os.stage_order, 'status', os.status,
                 'processed', COALESCE(os.quantity_processed, 0), 'total', COALESCE(os.quantity_total, 0))
                 ORDER BY os.stage_order), '[]'::jsonb)
               FROM public.order_stages os WHERE os.order_id = ops.id),
    'lots', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'id', l.id, 'n', l.lot_number, 'quantity', l.quantity, 'grade', l.grade,
               'status', l.status, 'sector', l.current_sector,
               'done', (SELECT COALESCE(jsonb_object_agg(z.st, z.d), '{}'::jsonb) FROM (
                          SELECT y.st, jsonb_object_agg(y.k, y.s) AS d FROM (
                            SELECT public.canonical_stage_name(pp.stage_name) AS st, e.key AS k,
                                   SUM((e.value)::integer) AS s
                              FROM public.production_pointings pp
                              CROSS JOIN LATERAL jsonb_each_text(COALESCE(pp.lot_size_breakdown,'{}'::jsonb)) e
                             WHERE pp.order_lot_id = l.id
                             GROUP BY 1, 2) y
                          GROUP BY y.st) z))
               ORDER BY l.lot_number), '[]'::jsonb)
             FROM public.order_lots l WHERE l.order_id = ops.id)
  ) ORDER BY ops.motor_position NULLS LAST, ops.order_number), '[]'::jsonb)
  FROM ops
  WHERE auth.uid() IS NOT NULL OR current_user IN ('postgres', 'service_role');
$$;
REVOKE ALL ON FUNCTION public.get_taloes_painel() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_taloes_painel() TO authenticated, service_role;
