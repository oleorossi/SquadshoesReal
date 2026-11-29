-- P1: matriz de solado por modelo — a carteira (compute_allocated_per_pv
-- _purchase_need_lines) é calculada UMA vez para todos os product_ids
-- do modelo, não uma vez por cor. A RPC antiga sole_stock_matrix(uuid)
-- passa a delegar para a versão em lote (mesmo resultado).
--
-- Regras de negócio inalteradas (spec estoque-solado-por-numeracao.md):
--   Empenhado/Falta = reserva sole_grade de PV em produção
--   Carteira = demanda de PV Aprovado + Em Produção
--   Em compra exclui suggested/draft/cancelled/received
--   a_pedir = ceil(falta/10)*10
--
-- A função em lote devolve product_id extra. A tela /solados prefetcha
-- todas as cores do modelo numa query só.

CREATE OR REPLACE FUNCTION public.sole_stock_matrix_for_products(p_product_ids uuid[])
 RETURNS TABLE(
   product_id uuid,
   size_key text,
   size_ord integer,
   estoque numeric,
   empenhado numeric,
   livre numeric,
   falta numeric,
   em_compra numeric,
   projetado numeric,
   projetado_carteira numeric,
   a_pedir numeric
 )
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_product_ids IS NULL
     OR cardinality(p_product_ids) = 0
     OR NOT public.is_approved_user() THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH alvo AS MATERIALIZED (
    SELECT pr.id, pr.stock_grade
      FROM public.products pr
     WHERE pr.id = ANY(p_product_ids)
  ),
  abertos AS MATERIALIZED (
    SELECT so.id
      FROM public.sale_orders so
     WHERE so.deleted_at IS NULL
       AND so.status IN ('Aprovado', 'Em Produção')
  ),
  estoque_cte AS (
    SELECT alvo.id AS product_id, g.key AS size_key, g.value::numeric AS qty
      FROM alvo, LATERAL jsonb_each_text(COALESCE(alvo.stock_grade, '{}'::jsonb)) g
     WHERE left(g.key, 1) <> '_'
  ),
  res AS (
    SELECT mr.product_id, mr.metadata AS md
      FROM public.material_reservations mr
      LEFT JOIN public.orders o ON o.id = mr.order_id
      LEFT JOIN public.sale_orders so ON so.id = COALESCE(mr.sale_order_id, o.sale_order_id)
     WHERE mr.product_id = ANY (SELECT a.id FROM alvo a)
       AND COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'
       AND public.material_reservation_is_pv_managed(mr)
       AND so.status = 'Em Produção'
  ),
  empenhado_cte AS (
    SELECT res.product_id, g.key AS size_key, sum(g.value::numeric) AS qty
      FROM res, LATERAL jsonb_each_text(COALESCE(res.md -> 'covered_grade', '{}'::jsonb)) g
     GROUP BY res.product_id, g.key
  ),
  falta_cte AS (
    SELECT res.product_id, g.key AS size_key, sum(g.value::numeric) AS qty
      FROM res, LATERAL jsonb_each_text(COALESCE(res.md -> 'shortage_grade', '{}'::jsonb)) g
     GROUP BY res.product_id, g.key
  ),
  compra_cte AS (
    SELECT poi.product_id, g.key AS size_key, sum(g.value::numeric) AS qty
      FROM public.purchase_order_items poi
      JOIN public.purchase_orders po ON po.id = poi.purchase_order_id,
           LATERAL jsonb_each_text(COALESCE(poi.grade, '{}'::jsonb)) g
     WHERE poi.product_id = ANY (SELECT a.id FROM alvo a)
       AND po.status NOT IN ('cancelled', 'received', 'suggested', 'draft')
     GROUP BY poi.product_id, g.key
  ),
  carteira_cte AS MATERIALIZED (
    SELECT l.material_id AS product_id, g.key AS size_key, sum(g.value::numeric) AS qty
      FROM public.compute_allocated_per_pv_purchase_need_lines(
             ARRAY(SELECT id FROM abertos),
             ARRAY(SELECT id FROM alvo)) l,
           LATERAL jsonb_each_text(COALESCE(l.grade, '{}'::jsonb)) g
     GROUP BY l.material_id, g.key
  ),
  keys AS (
    SELECT e.product_id, e.size_key FROM estoque_cte e
    UNION
    SELECT em.product_id, em.size_key FROM empenhado_cte em
    UNION
    SELECT f.product_id, f.size_key FROM falta_cte f
    UNION
    SELECT c.product_id, c.size_key FROM compra_cte c
    UNION
    SELECT ca.product_id, ca.size_key FROM carteira_cte ca
  )
  SELECT k.product_id,
         k.size_key,
         NULLIF(regexp_replace(split_part(k.size_key, '/', 1), '\\D', '', 'g'), '')::integer AS size_ord,
         COALESCE(e.qty, 0)  AS estoque,
         COALESCE(em.qty, 0) AS empenhado,
         COALESCE(e.qty, 0) - COALESCE(em.qty, 0) AS livre,
         COALESCE(f.qty, 0)  AS falta,
         COALESCE(c.qty, 0)  AS em_compra,
         COALESCE(e.qty, 0) - COALESCE(em.qty, 0) - COALESCE(f.qty, 0) + COALESCE(c.qty, 0) AS projetado,
         COALESCE(e.qty, 0) - COALESCE(ca.qty, 0) + COALESCE(c.qty, 0) AS projetado_carteira,
         CASE WHEN COALESCE(f.qty, 0) > 0
              THEN ceil(COALESCE(f.qty, 0) / 10.0) * 10
              ELSE 0 END AS a_pedir
    FROM keys k
    LEFT JOIN estoque_cte   e  ON e.product_id  = k.product_id AND e.size_key  = k.size_key
    LEFT JOIN empenhado_cte em ON em.product_id = k.product_id AND em.size_key = k.size_key
    LEFT JOIN falta_cte     f  ON f.product_id  = k.product_id AND f.size_key  = k.size_key
    LEFT JOIN compra_cte    c  ON c.product_id  = k.product_id AND c.size_key  = k.size_key
    LEFT JOIN carteira_cte  ca ON ca.product_id = k.product_id AND ca.size_key = k.size_key
   ORDER BY k.product_id, size_ord NULLS LAST, k.size_key;
END;
$function$;

REVOKE ALL ON FUNCTION public.sole_stock_matrix_for_products(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sole_stock_matrix_for_products(uuid[])
  TO authenticated, service_role;

COMMENT ON FUNCTION public.sole_stock_matrix_for_products(uuid[]) IS
  'Matriz de estoque de solado por numeração, para vários SKUs de um modelo, com a carteira calculada uma vez.';

-- API antiga: mesmo retorno, uma cor. Delega para o lote.
CREATE OR REPLACE FUNCTION public.sole_stock_matrix(p_product_id uuid)
 RETURNS TABLE(
   size_key text,
   size_ord integer,
   estoque numeric,
   empenhado numeric,
   livre numeric,
   falta numeric,
   em_compra numeric,
   projetado numeric,
   projetado_carteira numeric,
   a_pedir numeric
 )
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT m.size_key,
         m.size_ord,
         m.estoque,
         m.empenhado,
         m.livre,
         m.falta,
         m.em_compra,
         m.projetado,
         m.projetado_carteira,
         m.a_pedir
    FROM public.sole_stock_matrix_for_products(ARRAY[p_product_id]) m
   ORDER BY m.size_ord NULLS LAST, m.size_key;
$function$;
