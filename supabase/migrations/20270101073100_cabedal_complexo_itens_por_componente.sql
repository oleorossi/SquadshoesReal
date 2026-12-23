-- =============================================================================
-- Correção do cabedal complexo por item (#809), achada no teste com pedidos reais
-- (30/11/2026, PV-00250 e PV-00255, tudo em BEGIN…ROLLBACK):
--
-- 1. Tira marcada puxava a FORRAÇÃO DA PALMILHA (e o cabedal) para a OC do kit:
--    o alvo da tira casava por grupo de material contra as linhas de consumo do
--    item. Ex.: I701 só com as tiras marcadas → kit = GLOW METALIC 14,06 m, que é
--    a forração da palmilha; I90 → NAPA 19,68 + 12,05 (forração); SP143 → NAPA
--    210,86 m = cabedal 108 + forração 102,86. A base da tira já é comprada pelo
--    "Pedido de tiras" (OC separada), então a tira marcada NÃO entra na OC do
--    kit; ela continua no kit para reserva (aviamento) e para o motor.
-- 2. Cabedal marcado não achava nada quando o PV usa variante de material:
--    o alvo vinha do material da ficha (I701: NAPA SOFT + MASSABOX), mas o
--    consumo do PV-00250 é da variante (GLOW METALIC + MASSABOX - CHAMPAGNE
--    8,40 m). Agora o cabedal marcado = linhas "Cabedal" do consumo do item.
-- 3. Reserva do setor de cabedal usava o material da ficha mesmo com variante
--    (I701 reservava NAPA SOFT + MASSABOX em vez de GLOW METALIC + MASSABOX).
--
-- Só CREATE OR REPLACE de duas funções. Nenhum dado é alterado.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.atelier_pv_kit_lines(p_sale_order_id uuid)
RETURNS TABLE (sale_order_item_id uuid, product_id uuid, required numeric, kit_mode text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.sale_order_items soi
     WHERE soi.sale_order_id = p_sale_order_id
       AND soi.reference_id IS NOT NULL
       AND soi.production_excluded_at IS NULL
       AND public.atelier_reference_kit_mode(soi.reference_id) IS NOT NULL
  ) THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH cx AS (
    SELECT soi.id, soi.reference_id, public.atelier_reference_kit_mode(soi.reference_id) AS mode
      FROM public.sale_order_items soi
     WHERE soi.sale_order_id = p_sale_order_id
       AND soi.reference_id IS NOT NULL
       AND soi.production_excluded_at IS NULL
  ),
  dl AS (
    SELECT d.sale_order_item_id AS item_id, d.product_id AS pid, d.required AS req,
           COALESCE(d.component, '') AS comp
      FROM public.sale_order_material_demand_lines(p_sale_order_id) d
  ),
  tg AS (
    SELECT cx.id AS item_id, t.item_kind, t.item_key, t.product_ids, t.group_ids
      FROM cx CROSS JOIN LATERAL public.atelier_complex_item_targets(cx.reference_id) t
     WHERE cx.mode = 'items'
  )
  SELECT dl.item_id, dl.pid, SUM(dl.req)::numeric, 'legacy'::text
    FROM dl JOIN cx ON cx.id = dl.item_id AND cx.mode = 'legacy'
   GROUP BY dl.item_id, dl.pid
  UNION ALL
  SELECT dl.item_id, dl.pid, SUM(dl.req)::numeric, 'items'::text
    FROM dl
    JOIN cx ON cx.id = dl.item_id AND cx.mode = 'items'
    JOIN public.products p ON p.id = dl.pid
   WHERE EXISTS (
           SELECT 1 FROM tg
            WHERE tg.item_id = dl.item_id
              AND (
                -- cabedal: a linha "Cabedal" do consumo (respeita a variante do PV)
                (tg.item_kind = 'upper' AND dl.comp = 'Cabedal')
                -- BOM/componente/acessório: SKU exato; grupo só fora de cabedal e forração
                OR (tg.item_kind IN ('bom', 'direct', 'accessory')
                    AND (dl.pid = ANY (tg.product_ids)
                         OR (p.group_id = ANY (tg.group_ids)
                             AND dl.comp NOT IN ('Cabedal', 'Forração Palmilha', 'Palmilha'))))
                -- tira: não entra na OC do kit (a base vai no Pedido de tiras)
              )
         )
   GROUP BY dl.item_id, dl.pid;
END;
$function$;

CREATE OR REPLACE FUNCTION public.atelier_resolve_sector_product_ids(p_sale_order_item_id uuid, p_sector text)
 RETURNS TABLE(product_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ref uuid;
  v_color text;
  v_upper_pid uuid;
  v_upper_gid uuid;
  v_kit uuid[];
  v_out uuid[] := ARRAY[]::uuid[];
BEGIN
  -- Variante do PV tem prioridade sobre o material da ficha (o consumo já usa a variante).
  SELECT soi.reference_id, soi.color,
         CASE WHEN v.upper_material_product_id IS NOT NULL OR v.upper_material_group_id IS NOT NULL
              THEN v.upper_material_product_id ELSE ts.upper_material_product_id END,
         CASE WHEN v.upper_material_product_id IS NOT NULL OR v.upper_material_group_id IS NOT NULL
              THEN v.upper_material_group_id ELSE ts.upper_material_group_id END
    INTO v_ref, v_color, v_upper_pid, v_upper_gid
    FROM public.sale_order_items soi
    JOIN public.technical_sheets ts ON ts.id = soi.reference_id
    LEFT JOIN public.reference_material_variants v ON v.id = soi.material_variant_id
   WHERE soi.id = p_sale_order_item_id;

  IF v_ref IS NULL THEN
    RETURN;
  END IF;

  IF p_sector IN ('corte_cabedal', 'costura_cabedal') THEN
    IF v_upper_pid IS NOT NULL THEN
      v_out := ARRAY[v_upper_pid];
    ELSIF v_upper_gid IS NOT NULL THEN
      SELECT COALESCE(array_agg(x.id), ARRAY[]::uuid[]) INTO v_out FROM (
        SELECT p.id
          FROM public.products p
         WHERE p.group_id = v_upper_gid
           AND COALESCE(p.active, true)
           AND (
             v_color IS NULL OR btrim(v_color) = ''
             OR lower(btrim(COALESCE(p.color, ''))) = lower(btrim(v_color))
           )
         ORDER BY p.name
         LIMIT 5
      ) x;
    END IF;
  ELSIF p_sector = 'aviamento' THEN
    SELECT COALESCE(array_agg(DISTINCT y.pid), ARRAY[]::uuid[]) INTO v_out FROM (
      SELECT d.finished_product_id AS pid
        FROM public.sale_order_strap_demands d
       WHERE d.sale_order_item_id = p_sale_order_item_id
         AND d.finished_product_id IS NOT NULL
      UNION
      SELECT d.base_product_id
        FROM public.sale_order_strap_demands d
       WHERE d.sale_order_item_id = p_sale_order_item_id
         AND d.base_product_id IS NOT NULL
    ) y;
  END IF;

  -- cabedal_complexo_itens: com itens marcados, só o que é do kit.
  v_kit := public.atelier_item_kit_product_ids(p_sale_order_item_id);
  RETURN QUERY
    SELECT DISTINCT o.pid
      FROM unnest(v_out) o(pid)
     WHERE o.pid IS NOT NULL
       AND (v_kit IS NULL OR o.pid = ANY (v_kit));
END;
$function$;
