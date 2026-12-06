-- Solado sob pedido: solicitação de injeção integrada ao estoque (prazo de
-- faturamento), visão pedido a pedido, alerta de falta por numeração e a OC
-- automática de solado na mesma fila. Segurança/quebra opcionais e desligadas.
-- Spec: specs/solado-gestao-sob-pedido.md (aprovado pelo dono em 06/12/2026, t431u,
-- a partir da Page "Solado injetado: contagem, baixa e gestão").
--
-- O que NÃO muda (regra do dono):
--   • A baixa física continua na Solagem (debit_sole_grade_for_solagem_pointing /
--     debit_sole_grade_up_to). Nada aqui toca products, stock_movements,
--     material_reservations, purchase_orders nem a OC automática.
--   • O alerta é AVISO: nenhuma função aqui trava OP, talão ou setor.
--   • Parâmetros nascem DESLIGADOS: a tabela sole_supply_policy fica VAZIA.
--     Sem linha ⇒ quebra 0 % e segurança só sugerida (não entra na conta).
--     auto_motor_enabled / urgent_release_without_material não são tocados.
--
-- Reaproveita: sole_commitment_lines (empenho dos PVs aprovados/em produção),
-- resolve_billing_week_for_order (mesma fila de sole_commitment_orders), a regra
-- de "OC em aberto" de sole_balance_for_products, e as reservas sole_grade
-- convertidas para medir o giro real por numeração. A contagem física é lançada
-- uma vez pelo Ajuste de /estoque (execute_stock_command) — nada novo aqui.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) Política de abastecimento (vazia = desligada)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.sole_supply_policy (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- NULL = padrão de todos os solados; preenchido = exceção daquele código/cor.
  product_id     uuid REFERENCES public.products(id) ON DELETE CASCADE,
  breakage_pct   numeric(5,2) NOT NULL DEFAULT 0 CHECK (breakage_pct >= 0 AND breakage_pct <= 30),
  safety_enabled boolean      NOT NULL DEFAULT false,
  coverage_days  integer      NOT NULL DEFAULT 7  CHECK (coverage_days BETWEEN 1 AND 60),
  history_days   integer      NOT NULL DEFAULT 90 CHECK (history_days BETWEEN 14 AND 365),
  -- Numerações que somam esta fatia do consumo contam como "giro alto".
  top_share      numeric(4,2) NOT NULL DEFAULT 0.60 CHECK (top_share > 0 AND top_share <= 1),
  notes          text,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  updated_by     uuid DEFAULT auth.uid()
);

CREATE UNIQUE INDEX IF NOT EXISTS sole_supply_policy_scope_uq
  ON public.sole_supply_policy ((COALESCE(product_id, '00000000-0000-0000-0000-000000000000'::uuid)));

ALTER TABLE public.sole_supply_policy ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sole_supply_policy_select ON public.sole_supply_policy;
CREATE POLICY sole_supply_policy_select ON public.sole_supply_policy
  FOR SELECT TO authenticated
  USING (public.is_approved_user());

DROP POLICY IF EXISTS sole_supply_policy_admin_write ON public.sole_supply_policy;
CREATE POLICY sole_supply_policy_admin_write ON public.sole_supply_policy
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.sole_supply_policy TO authenticated;
GRANT ALL ON public.sole_supply_policy TO service_role;

COMMENT ON TABLE public.sole_supply_policy IS
  'Quebra % e estoque de segurança do solado (padrão global com product_id NULL, ou por código/cor). Vazia = quebra 0 e segurança só sugerida.';

-- Regra da casa: toda tabela nova recebe o bloqueio do operador de corte.
SELECT public.aplicar_bloqueio_operador_corte();

-- Política efetiva por solado (linha do produto > linha global > padrão desligado).
CREATE OR REPLACE FUNCTION public.sole_supply_policy_for(p_product_id uuid)
 RETURNS TABLE(breakage_pct numeric, safety_enabled boolean, coverage_days integer,
               history_days integer, top_share numeric, configured boolean)
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(p.breakage_pct, g.breakage_pct, 0),
         COALESCE(p.safety_enabled, g.safety_enabled, false),
         COALESCE(p.coverage_days, g.coverage_days, 7),
         COALESCE(p.history_days, g.history_days, 90),
         COALESCE(p.top_share, g.top_share, 0.60),
         (p.id IS NOT NULL OR g.id IS NOT NULL)
    FROM (SELECT 1) one
    LEFT JOIN public.sole_supply_policy p ON p.product_id = p_product_id
    LEFT JOIN public.sole_supply_policy g ON g.product_id IS NULL;
$function$;

REVOKE ALL ON FUNCTION public.sole_supply_policy_for(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sole_supply_policy_for(uuid) TO service_role;

-- Solados ativos (mesma regra de categoria da planilha de Ajuste).
CREATE OR REPLACE FUNCTION public.sole_active_product_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(array_agg(p.id), '{}'::uuid[])
    FROM public.products p
   WHERE COALESCE(p.active, true)
     AND (lower(COALESCE(p.category, '')) LIKE 'solado%' OR lower(COALESCE(p.category, '')) = 'sola');
$function$;

REVOKE ALL ON FUNCTION public.sole_active_product_ids() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sole_active_product_ids() TO service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) Giro real por numeração (reservas sole_grade convertidas na Solagem)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.sole_size_turnover(
  p_product_ids uuid[] DEFAULT NULL,
  p_days integer DEFAULT NULL
)
 RETURNS TABLE(product_id uuid, size_key text, size_ord integer, pares numeric,
               ops integer, dias integer, participacao numeric, participacao_acum numeric,
               giro_alto boolean)
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE
  v_ids uuid[] := COALESCE(p_product_ids, public.sole_active_product_ids());
BEGIN
  IF NOT public.is_approved_user() OR cardinality(v_ids) = 0 THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH pol AS (
    SELECT pid, pp.history_days, pp.top_share
      FROM unnest(v_ids) pid,
           LATERAL public.sole_supply_policy_for(pid) pp
  ),
  cons AS (
    SELECT mr.product_id AS pid, g.key AS k,
           sum(g.value::numeric) AS qty,
           count(DISTINCT mr.order_id)::integer AS n_ops
      FROM public.material_reservations mr
      JOIN pol ON pol.pid = mr.product_id
      LEFT JOIN public.orders o ON o.id = mr.order_id
      CROSS JOIN LATERAL jsonb_each_text(
        CASE WHEN jsonb_typeof(mr.metadata -> 'effective_grade') = 'object'
             THEN mr.metadata -> 'effective_grade' ELSE '{}'::jsonb END) g
     WHERE COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'
       AND mr.status IN ('converted', 'consumed')
       AND COALESCE(mr.quantity_consumed, 0) > 0
       AND COALESCE(mr.consumed_at, mr.updated_at)
             >= now() - make_interval(days => COALESCE(p_days, pol.history_days))
       AND (o.id IS NULL OR o.deleted_at IS NULL)
       AND left(g.key, 1) <> '_'
       AND g.value ~ '^[0-9]+(\.[0-9]+)?$'
       AND g.value::numeric > 0
     GROUP BY mr.product_id, g.key
  ),
  ranked AS (
    SELECT c.*,
           c.qty / NULLIF(sum(c.qty) OVER (PARTITION BY c.pid), 0) AS share,
           sum(c.qty) OVER (PARTITION BY c.pid ORDER BY c.qty DESC, c.k
                            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
             / NULLIF(sum(c.qty) OVER (PARTITION BY c.pid), 0) AS cum_share,
           sum(c.qty) OVER (PARTITION BY c.pid ORDER BY c.qty DESC, c.k
                            ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)
             / NULLIF(sum(c.qty) OVER (PARTITION BY c.pid), 0) AS prev_share
      FROM cons c
  )
  SELECT r.pid,
         r.k,
         NULLIF(regexp_replace(split_part(r.k, '/', 1), '\D', '', 'g'), '')::integer,
         r.qty,
         r.n_ops,
         COALESCE(p_days, pol.history_days),
         round(r.share, 4),
         round(r.cum_share, 4),
         -- entra no "giro alto" a numeração que começa antes de fechar a fatia.
         COALESCE(r.prev_share, 0) < pol.top_share
    FROM ranked r
    JOIN pol ON pol.pid = r.pid
   ORDER BY r.pid, r.qty DESC, r.k;
END;
$function$;

REVOKE ALL ON FUNCTION public.sole_size_turnover(uuid[], integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sole_size_turnover(uuid[], integer) TO authenticated, service_role;

COMMENT ON FUNCTION public.sole_size_turnover(uuid[], integer) IS
  'Giro de solado por numeração: pares que passaram pela Solagem (reservas sole_grade convertidas) no período da política (90 dias). giro_alto = numerações que somam a fatia top_share (60 %).';

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) Solicitação de injeção: estoque por prioridade de faturamento, pedido a pedido
-- ─────────────────────────────────────────────────────────────────────────────
-- Regra do dono (06/12/2026, t433u): conto o físico e lanço a sobra uma vez no
-- Ajuste. A solicitação de injeção olha o estoque livre por código/cor/numeração
-- e cobre os PVs em ordem de PRAZO DE FATURAMENTO (mais cedo primeiro). O que o
-- estoque cobre não é pedido; o resto, descontado o que já está em OC, é injetar.
--
-- Por PV × solado × numeração:
--   necessario      empenho vivo (sole_commitment_lines) ou furo a reconciliar
--   coberto_estoque parte coberta pelo físico (furo primeiro, depois faturamento)
--   em_oc           parte coberta por OC em aberto: OC de um PV só é do PV;
--                   OC sem PV/de vários PVs e sobra de OC própria viram um
--                   "bolsão" que cobre pela mesma prioridade
--   quebra          % sobre o que vai ser injetado (política; padrão 0)
--   a_injetar       necessario − coberto − em_oc + quebra (nunca negativo)
-- Linha "Segurança" (sale_order_id NULL) só aparece se a segurança estiver ligada
-- ou for pedida na simulação; vai por último na fila.
CREATE OR REPLACE FUNCTION public.sole_injection_plan(
  p_product_ids uuid[] DEFAULT NULL,
  p_breakage_pct numeric DEFAULT NULL,
  p_apply_safety boolean DEFAULT NULL
)
 RETURNS TABLE(
   sale_order_id uuid, order_number text, client_name text, pv_status text,
   billing_week text, fila integer, origem text,
   product_id uuid, sku text, sole_name text, color text,
   size_key text, size_ord integer,
   necessario numeric, coberto_estoque numeric, em_oc numeric, oc_numeros text,
   quebra numeric, a_injetar numeric, fisico numeric
 )
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE
  v_ids uuid[] := COALESCE(p_product_ids, public.sole_active_product_ids());
BEGIN
  IF NOT public.is_approved_user() OR cardinality(v_ids) = 0 THEN
    RETURN;
  END IF;
  IF p_breakage_pct IS NOT NULL AND (p_breakage_pct < 0 OR p_breakage_pct > 30) THEN
    RAISE EXCEPTION 'Quebra deve ficar entre 0 e 30 %%.' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH alvo AS MATERIALIZED (
    SELECT pr.id, pr.sku, pr.name, pr.color, pr.stock_grade
      FROM public.products pr WHERE pr.id = ANY (v_ids)
  ),
  pol AS (
    SELECT a.id AS pid, pp.breakage_pct, pp.safety_enabled, pp.coverage_days
      FROM alvo a, LATERAL public.sole_supply_policy_for(a.id) pp
  ),
  fis AS (
    SELECT a.id AS pid, g.key AS k, greatest(g.value::numeric, 0) AS qty
      FROM alvo a,
           LATERAL jsonb_each_text(
             CASE WHEN jsonb_typeof(a.stock_grade) = 'object' THEN a.stock_grade ELSE '{}'::jsonb END) g
     WHERE left(g.key, 1) <> '_' AND g.value ~ '^-?[0-9]+(\.[0-9]+)?$'
  ),
  emp AS (
    SELECT l.sale_order_id AS so_id, l.product_id AS pid, l.size_key AS k,
           sum(l.pares) AS qty, min(l.origem) AS origem
      FROM public.sole_commitment_lines(ARRAY(SELECT a.id FROM alvo a)) l
     GROUP BY l.sale_order_id, l.product_id, l.size_key
  ),
  furo AS (
    -- Solagem passou sem saldo: a próxima entrada é baixada aqui primeiro
    -- (reconcile_stock_debit_hole), então vai na frente da fila.
    SELECT COALESCE(mr.sale_order_id, o.sale_order_id) AS so_id, mr.product_id AS pid,
           g.key AS k, sum(g.value::numeric) AS qty, 'furo'::text AS origem
      FROM public.material_reservations mr
      JOIN alvo a ON a.id = mr.product_id
      LEFT JOIN public.orders o ON o.id = mr.order_id
      JOIN public.sale_orders so ON so.id = COALESCE(mr.sale_order_id, o.sale_order_id)
      CROSS JOIN LATERAL jsonb_each_text(
        CASE WHEN jsonb_typeof(mr.metadata -> 'effective_grade') = 'object'
             THEN mr.metadata -> 'effective_grade' ELSE '{}'::jsonb END) g
     WHERE COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'
       AND mr.status = 'pending_reconciliation'
       AND (o.id IS NULL OR o.deleted_at IS NULL)
       AND so.deleted_at IS NULL AND so.status <> 'Cancelado'
       AND left(g.key, 1) <> '_'
       AND g.value ~ '^[0-9]+(\.[0-9]+)?$' AND g.value::numeric > 0
     GROUP BY 1, 2, 3
  ),
  giro AS (
    SELECT t.product_id AS pid, t.size_key AS k, t.pares, t.dias, t.giro_alto
      FROM public.sole_size_turnover(ARRAY(SELECT a.id FROM alvo a), NULL) t
  ),
  seg AS (
    SELECT NULL::uuid AS so_id, gi.pid, gi.k,
           ceil(gi.pares / gi.dias * pol.coverage_days) AS qty, 'seguranca'::text AS origem
      FROM giro gi JOIN pol ON pol.pid = gi.pid
     WHERE gi.giro_alto AND gi.dias > 0
       AND COALESCE(p_apply_safety, pol.safety_enabled)
  ),
  dem AS (
    SELECT * FROM furo
    UNION ALL SELECT so_id, pid, k, qty, origem FROM emp
    UNION ALL SELECT so_id, pid, k, qty, origem FROM seg WHERE qty > 0
  ),
  pv AS (
    SELECT so.id, so.order_number, so.client_name, so.status,
           public.resolve_billing_week_for_order(so.id) AS fat,
           so.billing_week,
           public.material_reservation_cover_priority(so.id, NULL) AS prio
      FROM public.sale_orders so
     WHERE so.id IN (SELECT DISTINCT dem.so_id FROM dem WHERE dem.so_id IS NOT NULL)
  ),
  fila AS (
    SELECT d.*, p.order_number, p.client_name, p.status, p.billing_week, p.fat, p.prio,
           row_number() OVER (
             PARTITION BY d.pid, d.k
             ORDER BY CASE d.origem WHEN 'furo' THEN 0 WHEN 'seguranca' THEN 2 ELSE 1 END,
                      p.fat ASC NULLS LAST, p.prio NULLS LAST, p.order_number NULLS LAST
           ) AS pos
      FROM dem d LEFT JOIN pv p ON p.id = d.so_id
  ),
  cobre AS (
    SELECT f.*,
           COALESCE(sum(f.qty) OVER (PARTITION BY f.pid, f.k ORDER BY f.pos
                     ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS antes,
           COALESCE(fi.qty, 0) AS fis_qty
      FROM fila f LEFT JOIN fis fi ON fi.pid = f.pid AND fi.k = f.k
  ),
  resto AS (
    SELECT c.*,
           least(c.qty, greatest(c.fis_qty - c.antes, 0)) AS cob,
           c.qty - least(c.qty, greatest(c.fis_qty - c.antes, 0)) AS falta
      FROM cobre c
  ),
  -- OC em aberto: o que falta receber, por OC × numeração (mesma regra do saldo).
  oc AS (
    SELECT po.id AS po_id, po.order_number AS po_num, poi.product_id AS pid, g.key AS k,
           CASE WHEN cardinality(COALESCE(po.source_pv_ids, '{}'::uuid[])) = 1
                THEN po.source_pv_ids[1] END AS dono,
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
             END) AS qty
      FROM public.purchase_order_items poi
      JOIN public.purchase_orders po ON po.id = poi.purchase_order_id,
           LATERAL jsonb_each_text(
             CASE WHEN jsonb_typeof(poi.grade) = 'object' THEN poi.grade ELSE '{}'::jsonb END) g
     WHERE poi.product_id = ANY (SELECT a.id FROM alvo a)
       AND po.status NOT IN ('cancelled', 'received', 'suggested', 'draft')
       AND left(g.key, 1) <> '_' AND g.value ~ '^[0-9]+(\.[0-9]+)?$'
     GROUP BY po.id, po.order_number, poi.product_id, g.key, 5
  ),
  oc_dono AS (
    SELECT oc.dono AS so_id, oc.pid, oc.k, round(sum(oc.qty), 0) AS qty,
           string_agg(oc.po_num, ', ' ORDER BY oc.po_num) AS nums
      FROM oc WHERE oc.dono IS NOT NULL AND oc.qty > 0
     GROUP BY oc.dono, oc.pid, oc.k
  ),
  passo1 AS (
    SELECT r.*,
           CASE WHEN r.origem = 'furo' THEN 0
                ELSE least(r.falta, COALESCE(od.qty, 0)) END AS oc_proprio,
           CASE WHEN r.origem = 'furo' THEN NULL ELSE od.nums END AS nums
      FROM resto r
      LEFT JOIN oc_dono od ON od.so_id = r.so_id AND od.pid = r.pid AND od.k = r.k
  ),
  bolsao AS (
    -- OC sem PV dono (ou de vários PVs) + sobra das OCs próprias.
    SELECT x.pid, x.k, sum(x.qty) AS qty, string_agg(DISTINCT x.nums, ', ') AS nums
      FROM (
        SELECT oc.pid, oc.k, round(oc.qty, 0) AS qty, oc.po_num AS nums
          FROM oc WHERE oc.dono IS NULL AND oc.qty > 0
        UNION ALL
        SELECT od.pid, od.k,
               greatest(od.qty - COALESCE((SELECT sum(p1.oc_proprio) FROM passo1 p1
                                            WHERE p1.so_id = od.so_id AND p1.pid = od.pid
                                              AND p1.k = od.k), 0), 0),
               od.nums
          FROM oc_dono od
      ) x
     WHERE x.qty > 0
     GROUP BY x.pid, x.k
  ),
  passo2 AS (
    SELECT p1.*,
           COALESCE(sum(p1.falta - p1.oc_proprio) OVER (PARTITION BY p1.pid, p1.k ORDER BY p1.pos
                     ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS antes_b,
           COALESCE(b.qty, 0) AS b_qty, b.nums AS b_nums
      FROM passo1 p1 LEFT JOIN bolsao b ON b.pid = p1.pid AND b.k = p1.k
  ),
  final AS (
    SELECT p2.*,
           least(p2.falta - p2.oc_proprio, greatest(p2.b_qty - p2.antes_b, 0)) AS oc_bolsao
      FROM passo2 p2
  )
  SELECT f.so_id,
         CASE WHEN f.origem = 'seguranca' THEN 'Segurança' ELSE f.order_number END,
         f.client_name, f.status,
         COALESCE(f.billing_week, f.fat::text),
         f.pos::integer,
         f.origem,
         f.pid, a.sku, a.name, a.color,
         f.k,
         NULLIF(regexp_replace(split_part(f.k, '/', 1), '\D', '', 'g'), '')::integer,
         f.qty,
         f.cob,
         f.oc_proprio + f.oc_bolsao,
         NULLIF(concat_ws(', ',
           CASE WHEN f.oc_proprio > 0 THEN f.nums END,
           CASE WHEN f.oc_bolsao > 0 THEN f.b_nums END), ''),
         CASE WHEN f.origem = 'furo' THEN 0
              ELSE ceil(greatest(f.falta - f.oc_proprio - f.oc_bolsao, 0)
                        * COALESCE(p_breakage_pct, pol.breakage_pct) / 100.0) END,
         greatest(f.falta - f.oc_proprio - f.oc_bolsao, 0)
           + CASE WHEN f.origem = 'furo' THEN 0
                  ELSE ceil(greatest(f.falta - f.oc_proprio - f.oc_bolsao, 0)
                            * COALESCE(p_breakage_pct, pol.breakage_pct) / 100.0) END,
         f.fis_qty
    FROM final f
    JOIN alvo a ON a.id = f.pid
    JOIN pol ON pol.pid = f.pid
   ORDER BY a.name, a.color, a.sku,
            NULLIF(regexp_replace(split_part(f.k, '/', 1), '\D', '', 'g'), '')::integer NULLS LAST,
            f.k, f.pos;
END;
$function$;

REVOKE ALL ON FUNCTION public.sole_injection_plan(uuid[], numeric, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sole_injection_plan(uuid[], numeric, boolean) TO authenticated, service_role;

COMMENT ON FUNCTION public.sole_injection_plan(uuid[], numeric, boolean) IS
  'Solicitação de injeção de solado pedido a pedido: necessário, coberto pelo estoque (furo primeiro, depois prazo de faturamento), já em OC e a injetar por numeração. Só leitura; quebra/segurança da simulação não gravam nada.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 4) Alerta de falta por numeração (antes de liberar OP / lançar Solagem)
-- ─────────────────────────────────────────────────────────────────────────────
-- Para cada OP: o que ainda falta passar pela Solagem por numeração (reserva
-- sole_grade viva) contra o físico. Concorrência: quanto as OUTRAS OPs abertas
-- também esperam daquela numeração. Aviso apenas — a baixa segue lançando só o
-- saldo e o resto vira furo, como hoje.
CREATE OR REPLACE FUNCTION public.sole_shortage_for_orders(p_order_ids uuid[])
 RETURNS TABLE(
   order_id uuid, order_number text, product_id uuid, sku text, sole_name text, color text,
   size_key text, size_ord integer,
   precisa numeric, fisico numeric, outras_ops numeric, falta numeric, furo numeric
 )
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
BEGIN
  IF p_order_ids IS NULL OR cardinality(p_order_ids) = 0 OR NOT public.is_approved_user() THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH vivas AS (
    SELECT mr.order_id AS oid, mr.product_id AS pid, mr.status AS st, g.key AS k,
           g.value::numeric AS qty
      FROM public.material_reservations mr
      JOIN public.orders o ON o.id = mr.order_id
      CROSS JOIN LATERAL jsonb_each_text(
        CASE WHEN jsonb_typeof(mr.metadata -> 'effective_grade') = 'object'
             THEN mr.metadata -> 'effective_grade' ELSE '{}'::jsonb END) g
     WHERE COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'
       AND mr.status IN ('reserved', 'partially_consumed', 'pending_reconciliation')
       AND o.deleted_at IS NULL
       AND o.status NOT IN ('Finalizado', 'Cancelada')
       AND left(g.key, 1) <> '_'
       AND g.value ~ '^[0-9]+(\.[0-9]+)?$'
       AND g.value::numeric > 0
  ),
  alvo AS (
    SELECT v.oid, v.pid, v.k,
           sum(v.qty) FILTER (WHERE v.st <> 'pending_reconciliation') AS precisa,
           sum(v.qty) FILTER (WHERE v.st = 'pending_reconciliation')  AS furo
      FROM vivas v
     WHERE v.oid = ANY (p_order_ids)
     GROUP BY v.oid, v.pid, v.k
  ),
  todas AS (
    SELECT v.pid, v.k, v.oid, sum(v.qty) FILTER (WHERE v.st <> 'pending_reconciliation') AS qty
      FROM vivas v GROUP BY v.pid, v.k, v.oid
  )
  SELECT a.oid, o.order_number, a.pid, pr.sku, pr.name, pr.color,
         a.k,
         NULLIF(regexp_replace(split_part(a.k, '/', 1), '\D', '', 'g'), '')::integer,
         COALESCE(a.precisa, 0),
         COALESCE(NULLIF(pr.stock_grade ->> a.k, '')::numeric, 0),
         COALESCE((SELECT sum(t.qty) FROM todas t
                    WHERE t.pid = a.pid AND t.k = a.k AND t.oid <> a.oid), 0),
         greatest(COALESCE(a.precisa, 0)
                  - greatest(COALESCE(NULLIF(pr.stock_grade ->> a.k, '')::numeric, 0), 0), 0),
         COALESCE(a.furo, 0)
    FROM alvo a
    JOIN public.orders o    ON o.id = a.oid
    JOIN public.products pr ON pr.id = a.pid
   ORDER BY o.order_number, pr.name, pr.color,
            NULLIF(regexp_replace(split_part(a.k, '/', 1), '\D', '', 'g'), '')::integer NULLS LAST;
END;
$function$;

REVOKE ALL ON FUNCTION public.sole_shortage_for_orders(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sole_shortage_for_orders(uuid[]) TO authenticated, service_role;

COMMENT ON FUNCTION public.sole_shortage_for_orders(uuid[]) IS
  'Aviso de falta de solado por OP × numeração (o que falta passar pela Solagem vs físico, mais o que outras OPs abertas esperam). Não trava nada.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 5) OC automática de solado segue a MESMA fila (prazo de faturamento)
-- ─────────────────────────────────────────────────────────────────────────────
-- Antes: na grade, o estoque cobria os PVs por data de criação. Agora cobre por
-- semana de faturamento (resolve_billing_week_for_order), depois a prioridade de
-- cobertura do sistema e só então a criação — a OC pede só o que o estoque não
-- cobre nesta ordem, sem duplicar a solicitação de injeção. Corpo idêntico à
-- versão em produção em 06/12/2026, exceto a ordem da fila na grade. O caminho
-- sem grade (materiais comuns) não muda. As OCs existentes não são alteradas
-- aqui; a próxima reconciliação (outbox) é que recalcula.
CREATE OR REPLACE FUNCTION public.compute_allocated_per_pv_purchase_need_lines(p_target_pv_ids uuid[], p_product_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS TABLE(sale_order_id uuid, material_id uuid, product_name text, unit text, color text, needed_qty numeric, stock_qty numeric, shortage numeric, supplier_id uuid, supplier_name text, last_unit_price numeric, is_artisanal boolean, grade jsonb, color_mismatch boolean, conversion_warning text, shortage_grade jsonb, open_purchase_warning text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
  WITH eligible_pvs AS (
    -- Competidores vivos + os PVs ALVO mesmo em Rascunho/Pendente.
    -- Rascunho fora de p_target_pv_ids NÃO entra (não rouba estoque de outro PV).
    SELECT so.id AS sale_order_id, so.created_at
      FROM public.sale_orders so
     WHERE so.deleted_at IS NULL
       AND (
         so.status IN ('Aprovado', 'Em Produção')
         OR (
           so.id = ANY(COALESCE(p_target_pv_ids, ARRAY[]::uuid[]))
           AND so.status IN ('Rascunho', 'Pendente')
         )
       )
  ), demand AS (
    SELECT pv.sale_order_id,
           pv.created_at AS sale_order_created_at,
           need.*
      FROM eligible_pvs pv
      CROSS JOIN LATERAL public.compute_per_pv_purchase_needs_unallocated(
        ARRAY[pv.sale_order_id]
      ) need
     WHERE p_product_ids IS NULL
        OR need.material_id = ANY(p_product_ids)
  ), own_reservations AS (
    SELECT o.sale_order_id,
           mr.product_id,
           sum(greatest(
             0,
             COALESCE(mr.quantity_reserved, 0)
               - COALESCE(mr.quantity_consumed, 0)
           )) AS own_reserved
      FROM public.material_reservations mr
      JOIN public.orders o ON o.id = mr.order_id
      JOIN eligible_pvs pv ON pv.sale_order_id = o.sale_order_id
     WHERE mr.status IN ('reserved', 'partially_consumed')
       AND mr.sale_order_strap_demand_id IS NULL
       AND mr.strap_stock_floor_contribution_id IS NULL
     GROUP BY o.sale_order_id, mr.product_id
  ), annotated AS (
    SELECT d.*,
           greatest(0, COALESCE(p.quantity, 0)
             - COALESCE(p.reserved_stock, 0)) AS free_stock,
           COALESCE(p.stock_grade, '{}'::jsonb) AS stock_grade,
           COALESCE(orr.own_reserved, 0) AS own_reserved,
           EXISTS (
             SELECT 1
               FROM jsonb_each(
                 CASE WHEN jsonb_typeof(d.grade) = 'object'
                   THEN d.grade ELSE '{}'::jsonb END
               ) ge(key, value)
              WHERE left(ge.key, 1) <> '_'
                AND jsonb_typeof(ge.value) = 'number'
                AND (ge.value #>> '{}')::numeric > 0
           ) AS has_positive_grade
      FROM demand d
      JOIN public.products p ON p.id = d.material_id
      LEFT JOIN own_reservations orr
        ON orr.sale_order_id = d.sale_order_id
       AND orr.product_id = d.material_id
  ), scalar_with_own_before AS (
    SELECT a.*,
           COALESCE(sum(greatest(0, a.needed_qty)) OVER (
             PARTITION BY a.sale_order_id, a.material_id
             ORDER BY COALESCE(a.color, '')
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
           ), 0) AS own_demand_before
      FROM annotated a
     WHERE NOT a.has_positive_grade
  ), scalar_effective AS (
    SELECT s.*,
           least(
             greatest(0, s.needed_qty),
             greatest(0, s.own_reserved - s.own_demand_before)
           ) AS own_allocated,
           greatest(
             0,
             greatest(0, s.needed_qty)
               - least(
                   greatest(0, s.needed_qty),
                   greatest(0, s.own_reserved - s.own_demand_before)
                 )
           ) AS shared_demand
      FROM scalar_with_own_before s
  ), scalar_with_prior AS (
    SELECT s.*,
           COALESCE(sum(s.shared_demand) OVER (
             PARTITION BY s.material_id
             ORDER BY s.sale_order_created_at, s.sale_order_id,
                      COALESCE(s.color, '')
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
           ), 0) AS prior_shared_demand
      FROM scalar_effective s
  ), scalar_allocated AS (
    SELECT s.sale_order_id,
           s.material_id,
           s.color,
           public.sale_order_purchase_allocated_shortage(
             s.shared_demand,
             s.free_stock,
             s.prior_shared_demand
           ) AS allocated_shortage
      FROM scalar_with_prior s
  ), grade_entries AS (
    SELECT a.sale_order_id,
           a.sale_order_created_at,
           -- Solado (grade): estoque cobre primeiro quem FATURA ANTES (decisão do
           -- dono 06/12/2026, t433u), igual a sole_injection_plan.
           public.resolve_billing_week_for_order(a.sale_order_id) AS billing_monday,
           public.material_reservation_cover_priority(a.sale_order_id, NULL) AS cover_priority,
           a.material_id,
           a.color,
           ge.key AS size_key,
           (ge.value #>> '{}')::numeric AS demand_qty,
           greatest(
             0,
             COALESCE(NULLIF(a.stock_grade ->> ge.key, '')::numeric, 0)
           ) AS size_onhand
      FROM annotated a
      CROSS JOIN LATERAL jsonb_each(a.grade) ge(key, value)
     WHERE a.has_positive_grade
       AND left(ge.key, 1) <> '_'
       AND jsonb_typeof(ge.value) = 'number'
       AND (ge.value #>> '{}')::numeric > 0
  ), grade_with_prior AS (
    SELECT ge.*,
           COALESCE(sum(ge.demand_qty) OVER (
             PARTITION BY ge.material_id, ge.size_key
             ORDER BY ge.billing_monday ASC NULLS LAST,
                      ge.cover_priority NULLS LAST,
                      ge.sale_order_created_at, ge.sale_order_id,
                      COALESCE(ge.color, '')
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
           ), 0) AS prior_size_demand
      FROM grade_entries ge
  ), grade_allocated AS (
    SELECT gp.*,
           public.sale_order_purchase_allocated_shortage(
             gp.demand_qty,
             gp.size_onhand,
             gp.prior_size_demand
           ) AS size_shortage
      FROM grade_with_prior gp
  ), grade_rollup AS (
    SELECT ga.sale_order_id,
           ga.material_id,
           ga.color,
           sum(ga.size_shortage) AS allocated_shortage,
           COALESCE(
             jsonb_object_agg(
               ga.size_key,
               ga.size_shortage
               ORDER BY ga.size_key
             ) FILTER (WHERE ga.size_shortage > 0),
             '{}'::jsonb
           ) AS allocated_shortage_grade
      FROM grade_allocated ga
     GROUP BY ga.sale_order_id, ga.material_id, ga.color
  ), conflicting_open AS (
    SELECT pv.sale_order_id,
           poi.product_id,
           string_agg(DISTINCT po.order_number, ', ' ORDER BY po.order_number)
             AS order_numbers
      FROM eligible_pvs pv
      CROSS JOIN public.purchase_order_items poi
      JOIN public.purchase_orders po ON po.id = poi.purchase_order_id
     WHERE lower(COALESCE(po.status, '')) NOT IN (
             'cancelled', 'canceled', 'cancelada',
             'received', 'recebida', 'receiving'
           )
       AND po.source_type IS DISTINCT FROM 'strap_demand'
       -- Sugestão automática de OUTRO PV é a contribuição em trânsito dele e
       -- não bloqueia este. A sugestão do próprio PV continua sendo conflito.
       AND (
         NOT (
           COALESCE(po.auto_generated, false)
           AND po.source_type = 'per_pv'
         )
         OR COALESCE(po.source_pv_ids, ARRAY[]::uuid[])
              @> ARRAY[pv.sale_order_id]
         OR COALESCE(po.linked_sale_order_ids, ARRAY[]::uuid[])
              @> ARRAY[pv.sale_order_id]
       )
       AND greatest(
             0,
             COALESCE(poi.quantity, 0) - COALESCE(poi.received_quantity, 0)
           ) > 0
     GROUP BY pv.sale_order_id, poi.product_id
  )
  SELECT a.sale_order_id,
         a.material_id,
         a.product_name,
         a.unit,
         a.color,
         a.needed_qty,
         greatest(
           0,
           a.needed_qty - CASE WHEN a.has_positive_grade
             THEN COALESCE(gr.allocated_shortage, a.needed_qty)
             ELSE COALESCE(sa.allocated_shortage, a.needed_qty)
           END
         ) AS stock_qty,
         CASE WHEN a.has_positive_grade
           THEN COALESCE(gr.allocated_shortage, a.needed_qty)
           ELSE COALESCE(sa.allocated_shortage, a.needed_qty)
         END AS shortage,
         a.supplier_id,
         a.supplier_name,
         a.last_unit_price,
         a.is_artisanal,
         a.grade,
         a.color_mismatch,
         a.conversion_warning,
         CASE WHEN a.has_positive_grade
           THEN COALESCE(gr.allocated_shortage_grade, '{}'::jsonb)
           ELSE NULL
         END AS shortage_grade,
         CASE WHEN co.product_id IS NOT NULL THEN format(
           'Já existe compra manual/MRP aberta para "%s" nas OCs %s. '
           || 'Confira ou autorize explicitamente antes de comprar novamente.',
           a.product_name,
           co.order_numbers
         ) ELSE NULL END AS open_purchase_warning
    FROM annotated a
    LEFT JOIN scalar_allocated sa
      ON sa.sale_order_id = a.sale_order_id
     AND sa.material_id = a.material_id
     AND sa.color IS NOT DISTINCT FROM a.color
    LEFT JOIN grade_rollup gr
      ON gr.sale_order_id = a.sale_order_id
     AND gr.material_id = a.material_id
     AND gr.color IS NOT DISTINCT FROM a.color
    LEFT JOIN conflicting_open co ON co.product_id = a.material_id
      AND co.sale_order_id = a.sale_order_id
   WHERE a.sale_order_id = ANY(p_target_pv_ids)
   ORDER BY a.supplier_name NULLS LAST,
            a.product_name,
            a.sale_order_created_at,
            a.sale_order_id,
            COALESCE(a.color, '');
$function$;
