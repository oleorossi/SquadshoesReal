-- Solado: saldo por numeração = físico − empenho de TODOS os pedidos aprovados.
-- Spec: specs/solado-empenho-pedidos-aprovados.md (pedido do dono em 03/12/2026).
--
-- O dono quer ver, por solado/cor/numeração, quantos pares precisa DAR ENTRADA
-- para produzir os pedidos que já estão aprovados — mesmo sem pedido novo — com
-- o saldo NEGATIVO quando falta ("5 mil pares aprovados, 3 mil em estoque ⇒ −2.000").
--
-- O que estava errado (medido em 03/12/2026, só SELECT):
--   1. `sole_stock_matrix_for_products` lia o Empenhado de `covered_grade` (só a
--      parte que JÁ tinha estoque). Com estoque 0, Empenhado = 0 e Livre = 0 —
--      nunca negativo. A demanda sem estoque ficava escondida em `shortage_grade`.
--   2. A matriz só somava reserva de PV `Em Produção`. PV `Aprovado` já tem OP e
--      reserva de solado (`sole_grade`, nasce na materialização da aprovação),
--      mas ficava FORA: SL01-02 tinha 8.040 pares de PV-00255 e PV-00268 invisíveis.
--   3. A verificação do pedido novo (/sales/new) cobria a grade com o
--      `stock_grade` BRUTO — sem descontar o que outros pedidos já empenharam.
--
-- O que esta migration faz (só funções de LEITURA; nenhuma tabela, nenhum trigger,
-- nenhuma escrita):
--   • `sole_commitment_lines`: o empenho por PV × solado × numeração.
--       Fonte 1 — reserva `sole_grade` viva (`effective_grade`) de PV Aprovado
--                 ou Em Produção (Concluído NÃO empenha — decisão do dono
--                 em 03/12/2026). A Solagem já desconta o
--                 `effective_grade` ao dar a baixa física
--                 (`debit_sole_grade_for_solagem_pointing`), então o empenho
--                 encolhe sozinho conforme a produção consome.
--       Fonte 2 — PV aprovado que AINDA não tem reserva de solado (OP não
--                 materializou): demanda do PV pelo motor
--                 (`compute_allocated_per_pv_purchase_need_lines`). Assim o
--                 empenho aparece no instante da aprovação.
--     PV reprovado (volta a Rascunho), cancelado ou excluído sai do conjunto.
--     Editar itens mexe na reserva/demanda e o empenho acompanha — é tudo lido na hora.
--   • `sole_balance_for_products`: físico, empenhado, saldo (pode ser negativo),
--     dar entrada, em compra, saldo após compras, a pedir (múltiplo de 10).
--     Aceita `p_exclude_sale_order_id` para o PV que está sendo editado.
--   • `sole_commitment_orders`: lista de PVs com pares por numeração e quanto
--     do empenho já tem estoque: quem fatura antes é coberto primeiro.
--   • `sole_balance_summary`: um total por solado para a lista lateral de /solados.
--
-- ⚠ A BAIXA FÍSICA NÃO MUDA: continua na Solagem. Nada aqui toca `products`,
--   `material_reservations` ou `stock_movements`. Entrada de solado (ajuste,
--   recebimento de OC) aumenta o `stock_grade` e o saldo negativo diminui sozinho.
-- ⚠ Sem tabela nova ⇒ `aplicar_bloqueio_operador_corte()` não se aplica (as
--   funções exigem `is_approved_user()`, que já barra operador de corte).
-- ⚠ Sem backfill: o empenho é derivado das reservas e da demanda que já existem.
--   PVs aprovados antes desta migration entram no cálculo assim que ela é aplicada.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) Linhas de empenho
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.sole_commitment_lines(p_product_ids uuid[])
 RETURNS TABLE(sale_order_id uuid, product_id uuid, size_key text, pares numeric, origem text)
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE
  v_sem_reserva uuid[];
BEGIN
  IF p_product_ids IS NULL OR cardinality(p_product_ids) = 0 THEN
    RETURN;
  END IF;

  -- Fonte 1: reserva sole_grade viva. effective_grade = pares que ainda não
  -- passaram pela Solagem (a baixa física reduz este jsonb).
  RETURN QUERY
  SELECT so.id,
         mr.product_id,
         g.key,
         sum(g.value::numeric),
         'reserva'::text
    FROM public.material_reservations mr
    LEFT JOIN public.orders o ON o.id = mr.order_id
    JOIN public.sale_orders so ON so.id = COALESCE(mr.sale_order_id, o.sale_order_id)
    CROSS JOIN LATERAL jsonb_each_text(
      CASE WHEN jsonb_typeof(mr.metadata -> 'effective_grade') = 'object'
           THEN mr.metadata -> 'effective_grade' ELSE '{}'::jsonb END) g
   WHERE mr.product_id = ANY (p_product_ids)
     AND COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'
     AND public.material_reservation_is_pv_managed(mr)
     AND so.deleted_at IS NULL
     AND so.status IN ('Aprovado', 'Em Produção')
     AND left(g.key, 1) <> '_'
     AND g.value ~ '^[0-9]+(\.[0-9]+)?$'
     AND g.value::numeric > 0
   GROUP BY so.id, mr.product_id, g.key;

  -- Fonte 2: PV aprovado sem NENHUMA reserva de solado não cancelada
  -- (a OP ainda não nasceu). Empenha pela demanda do pedido.
  v_sem_reserva := ARRAY(
    SELECT so.id
      FROM public.sale_orders so
     WHERE so.deleted_at IS NULL
       AND so.status IN ('Aprovado', 'Em Produção')
       AND NOT EXISTS (
             SELECT 1
               FROM public.material_reservations mr
               LEFT JOIN public.orders o ON o.id = mr.order_id
              WHERE COALESCE(mr.sale_order_id, o.sale_order_id) = so.id
                AND COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'
                AND mr.status <> 'cancelled'
           )
  );

  IF cardinality(v_sem_reserva) > 0 THEN
    RETURN QUERY
    SELECT l.sale_order_id,
           l.material_id,
           g.key,
           sum(g.value::numeric),
           'pedido'::text
      FROM public.compute_allocated_per_pv_purchase_need_lines(v_sem_reserva, p_product_ids) l
      CROSS JOIN LATERAL jsonb_each_text(
        CASE WHEN jsonb_typeof(l.grade) = 'object' THEN l.grade ELSE '{}'::jsonb END) g
     WHERE l.material_id = ANY (p_product_ids)
       AND left(g.key, 1) <> '_'
       AND g.value ~ '^[0-9]+(\.[0-9]+)?$'
       AND g.value::numeric > 0
     GROUP BY l.sale_order_id, l.material_id, g.key;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.sole_commitment_lines(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sole_commitment_lines(uuid[]) TO service_role;

COMMENT ON FUNCTION public.sole_commitment_lines(uuid[]) IS
  'Empenho de solado por PV × numeração: reserva sole_grade viva de PV aprovado/em produção (concluído não empenha), ou demanda do PV aprovado que ainda não tem reserva. Interna (sem acesso direto do app).';

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) Saldo por numeração
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.sole_balance_for_products(
  p_product_ids uuid[],
  p_exclude_sale_order_id uuid DEFAULT NULL
)
 RETURNS TABLE(
   product_id uuid,
   size_key text,
   size_ord integer,
   fisico numeric,
   empenhado numeric,
   saldo numeric,
   dar_entrada numeric,
   em_compra numeric,
   saldo_com_compra numeric,
   a_pedir numeric,
   pedidos integer
 )
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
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
     WHERE pr.id = ANY (p_product_ids)
  ),
  fis AS (
    SELECT alvo.id AS pid, g.key AS k, g.value::numeric AS qty
      FROM alvo,
           LATERAL jsonb_each_text(
             CASE WHEN jsonb_typeof(alvo.stock_grade) = 'object'
                  THEN alvo.stock_grade ELSE '{}'::jsonb END) g
     WHERE left(g.key, 1) <> '_'
       AND g.value ~ '^-?[0-9]+(\.[0-9]+)?$'
  ),
  lin AS MATERIALIZED (
    SELECT l.*
      FROM public.sole_commitment_lines(ARRAY(SELECT a.id FROM alvo a)) l
     WHERE p_exclude_sale_order_id IS NULL
        OR l.sale_order_id <> p_exclude_sale_order_id
  ),
  emp AS (
    SELECT lin.product_id AS pid, lin.size_key AS k,
           sum(lin.pares) AS qty,
           count(DISTINCT lin.sale_order_id)::integer AS pvs
      FROM lin
     GROUP BY lin.product_id, lin.size_key
  ),
  compra AS (
    -- OC aberta: o que ainda falta receber, por numeração.
    SELECT poi.product_id AS pid, g.key AS k,
           sum(
             CASE
               WHEN jsonb_typeof(poi.received_grade) = 'object'
                 THEN greatest(g.value::numeric
                        - COALESCE(NULLIF(poi.received_grade ->> g.key, '')::numeric, 0), 0)
               WHEN COALESCE(poi.quantity, 0) > 0
                 THEN g.value::numeric
                      * greatest(poi.quantity - COALESCE(poi.received_quantity, 0), 0)
                      / poi.quantity
               ELSE g.value::numeric
             END
           ) AS qty
      FROM public.purchase_order_items poi
      JOIN public.purchase_orders po ON po.id = poi.purchase_order_id,
           LATERAL jsonb_each_text(
             CASE WHEN jsonb_typeof(poi.grade) = 'object' THEN poi.grade ELSE '{}'::jsonb END) g
     WHERE poi.product_id = ANY (SELECT a.id FROM alvo a)
       AND po.status NOT IN ('cancelled', 'received', 'suggested', 'draft')
       AND left(g.key, 1) <> '_'
       AND g.value ~ '^[0-9]+(\.[0-9]+)?$'
     GROUP BY poi.product_id, g.key
  ),
  chaves AS (
    SELECT fis.pid, fis.k FROM fis
    UNION SELECT emp.pid, emp.k FROM emp
    UNION SELECT compra.pid, compra.k FROM compra WHERE compra.qty > 0
  ),
  base AS (
    SELECT c.pid, c.k,
           COALESCE(f.qty, 0) AS fisico,
           COALESCE(e.qty, 0) AS empenhado,
           COALESCE(cp.qty, 0) AS em_compra,
           COALESCE(e.pvs, 0) AS pvs
      FROM chaves c
      LEFT JOIN fis f     ON f.pid = c.pid AND f.k = c.k
      LEFT JOIN emp e     ON e.pid = c.pid AND e.k = c.k
      LEFT JOIN compra cp ON cp.pid = c.pid AND cp.k = c.k
  )
  SELECT b.pid,
         b.k,
         NULLIF(regexp_replace(split_part(b.k, '/', 1), '\D', '', 'g'), '')::integer,
         b.fisico,
         b.empenhado,
         b.fisico - b.empenhado                                  AS saldo,
         greatest(b.empenhado - b.fisico, 0)                     AS dar_entrada,
         b.em_compra,
         b.fisico - b.empenhado + b.em_compra                    AS saldo_com_compra,
         CASE WHEN b.fisico - b.empenhado + b.em_compra < 0
              THEN ceil((b.empenhado - b.fisico - b.em_compra) / 10.0) * 10
              ELSE 0 END                                         AS a_pedir,
         b.pvs
    FROM base b
   ORDER BY b.pid,
            NULLIF(regexp_replace(split_part(b.k, '/', 1), '\D', '', 'g'), '')::integer NULLS LAST,
            b.k;
END;
$function$;

REVOKE ALL ON FUNCTION public.sole_balance_for_products(uuid[], uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sole_balance_for_products(uuid[], uuid)
  TO authenticated, service_role;

COMMENT ON FUNCTION public.sole_balance_for_products(uuid[], uuid) IS
  'Saldo de solado por numeração: físico − empenho de todos os PVs aprovados (pode ficar negativo = dar entrada). p_exclude_sale_order_id tira o PV em edição da conta.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) Pedidos que empenham um solado
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.sole_commitment_orders(p_product_id uuid)
 RETURNS TABLE(
   sale_order_id uuid,
   order_number text,
   client_name text,
   pv_status text,
   billing_monday date,
   priority numeric,
   origem text,
   size_key text,
   size_ord integer,
   empenhado numeric,
   com_estoque numeric,
   sem_estoque numeric
 )
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
BEGIN
  IF p_product_id IS NULL OR NOT public.is_approved_user() THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH lin AS MATERIALIZED (
    SELECT l.sale_order_id AS so_id, l.size_key AS k,
           sum(l.pares) AS pares, min(l.origem) AS origem
      FROM public.sole_commitment_lines(ARRAY[p_product_id]) l
     GROUP BY l.sale_order_id, l.size_key
  ),
  pv AS (
    SELECT so.id, so.order_number, so.client_name, so.status,
           public.resolve_billing_week_for_order(so.id) AS fat,
           public.material_reservation_cover_priority(so.id, NULL) AS prio
      FROM public.sale_orders so
     WHERE so.id IN (SELECT DISTINCT lin.so_id FROM lin)
  ),
  fis AS (
    SELECT g.key AS k, g.value::numeric AS qty
      FROM public.products pr,
           LATERAL jsonb_each_text(
             CASE WHEN jsonb_typeof(pr.stock_grade) = 'object'
                  THEN pr.stock_grade ELSE '{}'::jsonb END) g
     WHERE pr.id = p_product_id
       AND left(g.key, 1) <> '_'
       AND g.value ~ '^-?[0-9]+(\.[0-9]+)?$'
  ),
  acum AS (
    -- Estoque parcial: cobre primeiro quem FATURA ANTES (semana de faturamento
    -- mais cedo; decisão do dono em 03/12/2026). Empate: prioridade de
    -- cobertura do sistema e depois número do PV. O saldo total não muda
    -- (físico − empenhado); só o "coberto"/"falta" por PV segue esta ordem.
    SELECT lin.*, pv.order_number, pv.client_name, pv.status, pv.prio, pv.fat,
           COALESCE(sum(lin.pares) OVER (
             PARTITION BY lin.k
             ORDER BY pv.fat ASC NULLS LAST, pv.prio NULLS LAST, pv.order_number
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS antes
      FROM lin
      JOIN pv ON pv.id = lin.so_id
  )
  SELECT a.so_id,
         a.order_number,
         a.client_name,
         a.status,
         a.fat,
         a.prio,
         a.origem,
         a.k,
         NULLIF(regexp_replace(split_part(a.k, '/', 1), '\D', '', 'g'), '')::integer,
         a.pares,
         least(a.pares, greatest(COALESCE(f.qty, 0) - a.antes, 0)) AS com_estoque,
         a.pares - least(a.pares, greatest(COALESCE(f.qty, 0) - a.antes, 0)) AS sem_estoque
    FROM acum a
    LEFT JOIN fis f ON f.k = a.k
   ORDER BY a.fat ASC NULLS LAST, a.prio NULLS LAST, a.order_number,
            NULLIF(regexp_replace(split_part(a.k, '/', 1), '\D', '', 'g'), '')::integer NULLS LAST;
END;
$function$;

REVOKE ALL ON FUNCTION public.sole_commitment_orders(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sole_commitment_orders(uuid)
  TO authenticated, service_role;

COMMENT ON FUNCTION public.sole_commitment_orders(uuid) IS
  'PVs aprovados/em produção que empenham o solado, por numeração, com a parte coberta pelo estoque físico: quem fatura antes é coberto primeiro.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 4) Resumo por solado (lista lateral de /solados)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.sole_balance_summary(p_product_ids uuid[] DEFAULT NULL)
 RETURNS TABLE(
   product_id uuid,
   fisico numeric,
   empenhado numeric,
   saldo numeric,
   dar_entrada numeric,
   em_compra numeric,
   pedidos integer
 )
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE
  v_ids uuid[];
BEGIN
  IF NOT public.is_approved_user() THEN
    RETURN;
  END IF;

  v_ids := COALESCE(p_product_ids, ARRAY(
    SELECT pr.id FROM public.products pr
     WHERE pr.active
       AND (lower(COALESCE(pr.category, '')) IN ('solado', 'sola')
            OR lower(COALESCE(pr.category, '')) LIKE 'solado%')
  ));
  IF cardinality(v_ids) = 0 THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH bal AS (
    SELECT * FROM public.sole_balance_for_products(v_ids, NULL)
  ),
  pvs AS (
    SELECT l.product_id AS pid, count(DISTINCT l.sale_order_id)::integer AS n
      FROM public.sole_commitment_lines(v_ids) l
     GROUP BY l.product_id
  )
  SELECT b.product_id,
         sum(b.fisico),
         sum(b.empenhado),
         sum(b.saldo),
         -- Dar entrada soma por NUMERAÇÃO: sobra no 35 não cobre falta no 37.
         sum(b.dar_entrada),
         sum(b.em_compra),
         COALESCE(max(p.n), 0)
    FROM bal b
    LEFT JOIN pvs p ON p.pid = b.product_id
   GROUP BY b.product_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.sole_balance_summary(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sole_balance_summary(uuid[])
  TO authenticated, service_role;

COMMENT ON FUNCTION public.sole_balance_summary(uuid[]) IS
  'Total por solado: físico, empenhado por PVs aprovados, saldo e pares a dar entrada (soma por numeração).';
