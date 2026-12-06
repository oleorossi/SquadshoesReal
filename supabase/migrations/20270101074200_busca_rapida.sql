-- Busca rápida (⌘K): um único RPC indexado, com ranking de número de documento.
-- "255" prioriza PV-00255 / OC-00255 / OS-00255 / OP-…-00255 sobre um match
-- incidental no nome do cliente.
--
-- Índices GIN trigram em search_norm e no número do documento (hoje a busca
-- faz ILIKE '%termo%' em seq scan, 13 vezes em paralelo).
-- Função STABLE, SECURITY INVOKER (respeita RLS), só leitura. Sem tabela nova.
-- NÃO aplicar neste PR — o front cai no fallback atual se o RPC ainda não existir.

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

CREATE INDEX IF NOT EXISTS idx_sale_orders_search_norm_trgm
  ON public.sale_orders USING gin (search_norm extensions.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_sale_orders_order_number_trgm
  ON public.sale_orders USING gin (order_number extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_orders_search_norm_trgm
  ON public.orders USING gin (search_norm extensions.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_orders_order_number_trgm
  ON public.orders USING gin (order_number extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_clients_search_norm_trgm
  ON public.clients USING gin (search_norm extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_purchase_orders_search_norm_trgm
  ON public.purchase_orders USING gin (search_norm extensions.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_order_number_trgm
  ON public.purchase_orders USING gin (order_number extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_service_orders_search_norm_trgm
  ON public.service_orders USING gin (search_norm extensions.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_service_orders_order_number_trgm
  ON public.service_orders USING gin (order_number extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_products_search_norm_trgm
  ON public.products USING gin (search_norm extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_technical_sheets_search_norm_trgm
  ON public.technical_sheets USING gin (search_norm extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_suppliers_search_norm_trgm
  ON public.suppliers USING gin (search_norm extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_employees_search_norm_trgm
  ON public.employees USING gin (search_norm extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_contractors_search_norm_trgm
  ON public.contractors USING gin (search_norm extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_nfe_emitidas_search_norm_trgm
  ON public.nfe_emitidas USING gin (search_norm extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_product_groups_search_norm_trgm
  ON public.product_groups USING gin (search_norm extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_economic_groups_search_norm_trgm
  ON public.economic_groups USING gin (search_norm extensions.gin_trgm_ops);

CREATE OR REPLACE FUNCTION public.busca_rapida(p_query text, p_limite integer DEFAULT 8)
RETURNS TABLE(
  tipo text,
  id uuid,
  titulo text,
  subtitulo text,
  meta text,
  rank integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $fn$
  WITH params AS (
    SELECT
      btrim(p_query) AS raw,
      public.normalize_search(p_query) AS norm,
      regexp_replace(p_query, '\D', '', 'g') AS digits,
      COALESCE(NULLIF(regexp_replace(regexp_replace(p_query, '\D', '', 'g'), '^0+', ''), ''), '0') AS compact,
      lpad(
        COALESCE(NULLIF(regexp_replace(regexp_replace(p_query, '\D', '', 'g'), '^0+', ''), ''), '0'),
        5, '0'
      ) AS padded,
      GREATEST(1, LEAST(COALESCE(p_limite, 8), 20)) AS lim
  ),
  docs AS (
    SELECT * FROM params WHERE length(raw) >= 2 AND length(norm) >= 1
  )
  SELECT * FROM (
    (
      SELECT 'pv'::text,
             so.id,
             so.order_number,
             so.client_name,
             so.status,
             CASE
               WHEN upper(btrim(so.order_number)) = upper((SELECT raw FROM docs)) THEN 100
               WHEN ltrim(regexp_replace(so.order_number, '\D', '', 'g'), '0') = (SELECT compact FROM docs)
                    AND so.order_number ~* '^(PV|pv)' THEN 90
               WHEN right(regexp_replace(so.order_number, '\D', '', 'g'), 5) = (SELECT padded FROM docs) THEN 85
               WHEN so.order_number ILIKE '%' || (SELECT raw FROM docs) || '%' THEN 60
               ELSE 40
             END
        FROM public.sale_orders so, docs
       WHERE so.deleted_at IS NULL
         AND (
           so.order_number ILIKE '%' || docs.raw || '%'
           OR so.search_norm ILIKE '%' || docs.norm || '%'
           OR regexp_replace(so.order_number, '\D', '', 'g') LIKE '%' || docs.compact || '%'
         )
       ORDER BY 6 DESC, so.created_at DESC
       LIMIT (SELECT lim FROM docs)
    )
    UNION ALL
    (
      SELECT 'op'::text,
             o.id,
             o.order_number,
             NULLIF(btrim(o.color), ''),
             o.status,
             CASE
               WHEN upper(btrim(o.order_number)) = upper((SELECT raw FROM docs)) THEN 100
               WHEN right(regexp_replace(o.order_number, '\D', '', 'g'), 5) = (SELECT padded FROM docs) THEN 85
               WHEN ltrim(regexp_replace(o.order_number, '\D', '', 'g'), '0') = (SELECT compact FROM docs) THEN 80
               WHEN o.order_number ILIKE '%' || (SELECT raw FROM docs) || '%' THEN 60
               ELSE 40
             END
        FROM public.orders o, docs
       WHERE o.search_norm ILIKE '%' || docs.norm || '%'
          OR o.order_number ILIKE '%' || docs.raw || '%'
          OR regexp_replace(o.order_number, '\D', '', 'g') LIKE '%' || docs.compact || '%'
       ORDER BY 6 DESC, o.created_at DESC
       LIMIT (SELECT lim FROM docs)
    )
    UNION ALL
    (
      SELECT 'cliente'::text,
             c.id,
             COALESCE(NULLIF(btrim(c.razao_social), ''), NULLIF(btrim(c.nome_fantasia), ''), c.cnpj, 'Cliente'),
             NULLIF(btrim(c.cidade), ''),
             c.client_number,
             CASE WHEN c.search_norm ILIKE (SELECT norm FROM docs) || '%' THEN 70 ELSE 40 END
        FROM public.clients c, docs
       WHERE c.search_norm ILIKE '%' || docs.norm || '%'
       ORDER BY 6 DESC, c.razao_social
       LIMIT (SELECT lim FROM docs)
    )
    UNION ALL
    (
      SELECT 'referencia'::text,
             t.id,
             t.name,
             t.shoe_category,
             NULL,
             CASE WHEN t.search_norm ILIKE (SELECT norm FROM docs) || '%' THEN 70 ELSE 40 END
        FROM public.technical_sheets t, docs
       WHERE t.search_norm ILIKE '%' || docs.norm || '%'
         AND t.retired_at IS NULL
       ORDER BY 6 DESC, t.updated_at DESC
       LIMIT (SELECT lim FROM docs)
    )
    UNION ALL
    (
      SELECT 'oc'::text,
             po.id,
             po.order_number,
             po.supplier_name,
             po.status,
             CASE
               WHEN ltrim(regexp_replace(po.order_number, '\D', '', 'g'), '0') = (SELECT compact FROM docs)
                    AND po.order_number ~* '^(OC|oc)' THEN 90
               WHEN right(regexp_replace(po.order_number, '\D', '', 'g'), 5) = (SELECT padded FROM docs) THEN 85
               WHEN po.order_number ILIKE '%' || (SELECT raw FROM docs) || '%' THEN 60
               ELSE 40
             END
        FROM public.purchase_orders po, docs
       WHERE po.search_norm ILIKE '%' || docs.norm || '%'
          OR po.order_number ILIKE '%' || docs.raw || '%'
          OR regexp_replace(po.order_number, '\D', '', 'g') LIKE '%' || docs.compact || '%'
       ORDER BY 6 DESC, po.created_at DESC
       LIMIT (SELECT lim FROM docs)
    )
    UNION ALL
    (
      SELECT CASE
               WHEN so.canonical_strap_recipe_id IS NOT NULL
                 OR so.artisanal_recipe_id IS NOT NULL
                 OR so.service_order_domain = 'strap'
               THEN 'os_tira'
               ELSE 'os'
             END,
             so.id,
             so.order_number,
             COALESCE(NULLIF(btrim(ct.trade_name), ''), ct.name),
             COALESCE(so.target_sector, so.sector),
             CASE
               WHEN ltrim(regexp_replace(so.order_number, '\D', '', 'g'), '0') = (SELECT compact FROM docs)
                    AND so.order_number ~* '^(OS|os)' THEN 90
               WHEN right(regexp_replace(so.order_number, '\D', '', 'g'), 5) = (SELECT padded FROM docs) THEN 85
               WHEN so.order_number ILIKE '%' || (SELECT raw FROM docs) || '%' THEN 60
               ELSE 40
             END
        FROM public.service_orders so
        LEFT JOIN public.contractors ct ON ct.id = so.contractor_id
        CROSS JOIN docs
       WHERE so.search_norm ILIKE '%' || docs.norm || '%'
          OR so.order_number ILIKE '%' || docs.raw || '%'
          OR ct.search_norm ILIKE '%' || docs.norm || '%'
          OR regexp_replace(COALESCE(so.order_number, ''), '\D', '', 'g') LIKE '%' || docs.compact || '%'
       ORDER BY 6 DESC, so.created_at DESC
       LIMIT (SELECT lim FROM docs)
    )
    UNION ALL
    (
      SELECT 'produto'::text,
             p.id,
             p.name,
             NULLIF(btrim(p.color), ''),
             p.sku,
             CASE WHEN p.search_norm ILIKE (SELECT norm FROM docs) || '%' THEN 70 ELSE 40 END
        FROM public.products p, docs
       WHERE p.search_norm ILIKE '%' || docs.norm || '%'
       ORDER BY 6 DESC, p.updated_at DESC
       LIMIT (SELECT lim FROM docs)
    )
    UNION ALL
    (
      SELECT 'fornecedor'::text,
             s.id,
             COALESCE(NULLIF(btrim(s.trade_name), ''), s.name),
             s.name,
             s.cnpj,
             40
        FROM public.suppliers s, docs
       WHERE s.search_norm ILIKE '%' || docs.norm || '%'
       ORDER BY s.name
       LIMIT (SELECT lim FROM docs)
    )
    UNION ALL
    (
      SELECT 'nfe'::text,
             n.id,
             COALESCE('NF ' || n.numero, n.chave_acesso, 'NF-e'),
             n.nome_destinatario,
             n.chave_acesso,
             40
        FROM public.nfe_emitidas n, docs
       WHERE n.search_norm ILIKE '%' || docs.norm || '%'
       ORDER BY n.created_at DESC
       LIMIT (SELECT lim FROM docs)
    )
    UNION ALL
    (
      SELECT 'pessoa'::text,
             e.id,
             e.name,
             e.role,
             e.department,
             40
        FROM public.employees e, docs
       WHERE e.search_norm ILIKE '%' || docs.norm || '%'
       ORDER BY e.name
       LIMIT (SELECT lim FROM docs)
    )
    UNION ALL
    (
      SELECT 'grupo'::text,
             g.id,
             g.name,
             g.sector,
             NULL,
             40
        FROM public.product_groups g, docs
       WHERE g.search_norm ILIKE '%' || docs.norm || '%'
       ORDER BY g.name
       LIMIT (SELECT lim FROM docs)
    )
  ) r
  ORDER BY r.rank DESC, r.titulo;
$fn$;

COMMENT ON FUNCTION public.busca_rapida(text, integer) IS
  'Busca rápida do command palette: um round-trip, ranking de PV/OP/OC/OS por número (255 → PV-00255). SECURITY INVOKER, só leitura.';

REVOKE ALL ON FUNCTION public.busca_rapida(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.busca_rapida(text, integer) TO authenticated, service_role;
