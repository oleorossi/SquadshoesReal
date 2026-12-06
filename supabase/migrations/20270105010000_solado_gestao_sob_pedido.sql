-- Solado sob pedido: solicitação de injeção integrada ao estoque (prazo de
-- faturamento), visão pedido a pedido, PDF por PV, entrada pedido a pedido,
-- estoque mínimo por numeração e a OC automática de solado na mesma fila.
-- Spec: specs/solado-gestao-sob-pedido.md (dono: t431u, t433u, t435u–t439u).
--
-- Regras do dono:
--   • Pede para injetar = necessário do PV − estoque livre − OC aberta
--     + reposição até o estoque mínimo (só curva A; linha separada "Segurança").
--   • Estoque mínimo = produção mensal planejada ÷ dias úteis × dias de
--     cobertura, pelo mix de grade. Seed: 10.000 pares/mês × 3 dias (LIGADO).
--     Mínimo manual por numeração prevalece (sole_safety_min_override).
--   • Entrada pedido a pedido reusa o recebimento de OC e o Ajuste de estoque;
--     o que passar do PV vira estoque LIVRE e cobre a fila de faturamento.
--   • A baixa física continua na Solagem. O alerta de falta é AVISO (não trava).
--   • auto_motor_enabled / urgent_release_without_material não são tocados.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) Política de abastecimento (segurança LIGADA pelo dono: 10.000 pares/mês × 3 dias)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.sole_supply_policy (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- NULL = padrão de todos os solados; preenchido = exceção daquele código/cor.
  product_id     uuid REFERENCES public.products(id) ON DELETE CASCADE,
  breakage_pct   numeric(5,2) NOT NULL DEFAULT 0 CHECK (breakage_pct >= 0 AND breakage_pct <= 30),
  safety_enabled boolean      NOT NULL DEFAULT false,
  -- Dias úteis de produção que a segurança cobre (t438u: 3 dias).
  coverage_days  integer      NOT NULL DEFAULT 3  CHECK (coverage_days BETWEEN 1 AND 60),
  -- Janela do mix de grade (PVs dos últimos N dias + abertos).
  history_days   integer      NOT NULL DEFAULT 90 CHECK (history_days BETWEEN 14 AND 365),
  -- Curva A: numerações que somam esta fatia do volume recebem a segurança.
  top_share      numeric(4,2) NOT NULL DEFAULT 0.80 CHECK (top_share > 0 AND top_share <= 1),
  -- Produção mensal planejada (pares/mês), editável para ir progredindo.
  monthly_production_pairs integer NOT NULL DEFAULT 10000
                 CHECK (monthly_production_pairs BETWEEN 0 AND 500000),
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
  'Quebra % e estoque de segurança do solado (padrão global com product_id NULL, ou por código/cor). Segurança = produção mensal planejada ÷ dias úteis do mês × dias de cobertura, distribuída pelo mix de grade na curva A.';

-- Regra da casa: toda tabela nova recebe o bloqueio do operador de corte.
SELECT public.aplicar_bloqueio_operador_corte();

-- Seed (t436u/t438u, aprovado pelo dono): segurança LIGADA, 10.000 pares/mês,
-- 3 dias úteis de cobertura, curva A = 80 % do volume, quebra 0 %.
-- Só entra no banco quando o PR for mergeado (workflow de migration).
INSERT INTO public.sole_supply_policy
  (product_id, breakage_pct, safety_enabled, coverage_days, history_days, top_share,
   monthly_production_pairs, notes, updated_by)
SELECT NULL, 0, true, 3, 90, 0.80, 10000,
       'Ativado pelo dono em 06/12/2026 (t436u/t438u): 10.000 pares/mês × 3 dias úteis, curva A 80 %.',
       NULL
 WHERE NOT EXISTS (SELECT 1 FROM public.sole_supply_policy WHERE product_id IS NULL);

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
         COALESCE(p.coverage_days, g.coverage_days, 3),
         COALESCE(p.history_days, g.history_days, 90),
         COALESCE(p.top_share, g.top_share, 0.80),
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
-- 2b) Estoque mínimo (segurança) por numeração — t438u/t439u
--   Meta total = produção mensal planejada ÷ dias úteis do mês corrente
--                (is_business_day) × dias de cobertura.
--   Distribuída pelo mix real de grade dos PVs (reservas de solado dos últimos
--   history_days + abertas) por solado/cor/numeração, só na curva A
--   (numerações que somam top_share do volume).
--   Mínimo MANUAL por numeração (sole_safety_min_override) prevalece sobre o
--   cálculo; apagar a linha volta ao automático.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.sole_safety_min_override (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id  uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  size_key    text NOT NULL CHECK (size_key <> '' AND left(size_key, 1) <> '_'),
  min_pairs   integer NOT NULL CHECK (min_pairs BETWEEN 0 AND 100000),
  notes       text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid DEFAULT auth.uid(),
  UNIQUE (product_id, size_key)
);

ALTER TABLE public.sole_safety_min_override ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sole_safety_min_override_select ON public.sole_safety_min_override;
CREATE POLICY sole_safety_min_override_select ON public.sole_safety_min_override
  FOR SELECT TO authenticated
  USING (public.is_approved_user());

DROP POLICY IF EXISTS sole_safety_min_override_admin_write ON public.sole_safety_min_override;
CREATE POLICY sole_safety_min_override_admin_write ON public.sole_safety_min_override
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.sole_safety_min_override TO authenticated;
GRANT ALL ON public.sole_safety_min_override TO service_role;

COMMENT ON TABLE public.sole_safety_min_override IS
  'Estoque mínimo MANUAL de solado por numeração. Prevalece sobre o cálculo (produção mensal × dias de cobertura × mix). Sem linha = automático.';

SELECT public.aplicar_bloqueio_operador_corte();

CREATE OR REPLACE FUNCTION public.sole_safety_targets(
  p_product_ids uuid[] DEFAULT NULL,
  p_monthly_pairs integer DEFAULT NULL,
  p_coverage_days numeric DEFAULT NULL
)
 RETURNS TABLE(
   product_id uuid, size_key text, size_ord integer,
   pares_mix numeric, participacao numeric, participacao_acum numeric, curva_a boolean,
   meta_auto numeric, meta_manual numeric, meta numeric, origem text,
   producao_mensal integer, dias_uteis integer, dias_cobertura numeric, meta_total numeric,
   seguranca_ligada boolean
 )
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE
  v_ids uuid[] := COALESCE(p_product_ids, public.sole_active_product_ids());
  v_all uuid[] := public.sole_active_product_ids();
  v_monthly integer;
  v_cov numeric;
  v_hist integer;
  v_top numeric;
  v_on boolean;
  v_uteis integer;
  v_meta numeric;
BEGIN
  IF NOT public.is_approved_user() OR cardinality(v_ids) = 0 THEN
    RETURN;
  END IF;
  IF p_monthly_pairs IS NOT NULL AND (p_monthly_pairs < 0 OR p_monthly_pairs > 500000) THEN
    RAISE EXCEPTION 'Produção mensal fora do limite (0 a 500.000).' USING ERRCODE = '22023';
  END IF;
  IF p_coverage_days IS NOT NULL AND (p_coverage_days < 0 OR p_coverage_days > 60) THEN
    RAISE EXCEPTION 'Dias de cobertura fora do limite (0 a 60).' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(p_monthly_pairs, g.monthly_production_pairs, 10000),
         COALESCE(p_coverage_days, g.coverage_days, 3),
         COALESCE(g.history_days, 90),
         COALESCE(g.top_share, 0.80),
         COALESCE(g.safety_enabled, false)
    INTO v_monthly, v_cov, v_hist, v_top, v_on
    FROM (SELECT 1) one
    LEFT JOIN public.sole_supply_policy g ON g.product_id IS NULL;

  SELECT count(*) FILTER (WHERE public.is_business_day(d::date))::integer
    INTO v_uteis
    FROM generate_series(date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo')::date,
                         (date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo') + interval '1 month - 1 day')::date,
                         interval '1 day') d;
  v_uteis := greatest(COALESCE(v_uteis, 22), 1);
  v_meta := round(v_monthly::numeric / v_uteis * v_cov, 0);

  RETURN QUERY
  WITH mix AS (
    -- Grade real dos PVs: reservas de solado abertas + as dos últimos N dias.
    SELECT mr.product_id AS pid, g.key AS k, sum(g.value::numeric) AS qty
      FROM public.material_reservations mr
      LEFT JOIN public.orders o ON o.id = mr.order_id
      CROSS JOIN LATERAL jsonb_each_text(
        CASE WHEN jsonb_typeof(mr.metadata -> 'effective_grade') = 'object'
             THEN mr.metadata -> 'effective_grade' ELSE '{}'::jsonb END) g
     WHERE mr.product_id = ANY (v_all)
       AND COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'
       AND mr.status <> 'cancelled'
       AND (mr.status IN ('reserved', 'partially_consumed', 'pending_reconciliation')
            OR mr.created_at >= now() - make_interval(days => v_hist))
       AND (o.id IS NULL OR o.deleted_at IS NULL)
       AND left(g.key, 1) <> '_'
       AND g.value ~ '^[0-9]+(\.[0-9]+)?$' AND g.value::numeric > 0
     GROUP BY mr.product_id, g.key
  ),
  ranked AS (
    SELECT m.*,
           m.qty / NULLIF(sum(m.qty) OVER (), 0) AS share,
           sum(m.qty) OVER (ORDER BY m.qty DESC, m.pid, m.k
                            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
             / NULLIF(sum(m.qty) OVER (), 0) AS cum_share,
           COALESCE(sum(m.qty) OVER (ORDER BY m.qty DESC, m.pid, m.k
                            ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)
             / NULLIF(sum(m.qty) OVER (), 0) AS prev_share
      FROM mix m
  ),
  curva AS (
    SELECT r.*, COALESCE(r.prev_share, 0) < v_top AS em_a
      FROM ranked r
  ),
  auto AS (
    SELECT c.*,
           CASE WHEN c.em_a
                THEN round(v_meta * c.qty / NULLIF(sum(c.qty) FILTER (WHERE c.em_a) OVER (), 0), 0)
                ELSE 0 END AS meta_auto
      FROM curva c
  ),
  manual AS (
    SELECT ov.product_id AS pid, ov.size_key AS k, ov.min_pairs::numeric AS qty
      FROM public.sole_safety_min_override ov
     WHERE ov.product_id = ANY (v_all)
  ),
  todos AS (
    SELECT COALESCE(a.pid, mn.pid) AS pid, COALESCE(a.k, mn.k) AS k,
           COALESCE(a.qty, 0) AS qty, a.share, a.cum_share, COALESCE(a.em_a, false) AS em_a,
           COALESCE(a.meta_auto, 0) AS meta_auto, mn.qty AS meta_manual
      FROM auto a
      FULL JOIN manual mn ON mn.pid = a.pid AND mn.k = a.k
  )
  SELECT t.pid, t.k,
         NULLIF(regexp_replace(split_part(t.k, '/', 1), '\D', '', 'g'), '')::integer,
         t.qty, round(COALESCE(t.share, 0), 4), round(COALESCE(t.cum_share, 0), 4), t.em_a,
         t.meta_auto, t.meta_manual,
         COALESCE(t.meta_manual, t.meta_auto),
         CASE WHEN t.meta_manual IS NOT NULL THEN 'manual' ELSE 'auto' END,
         v_monthly, v_uteis, v_cov, v_meta, v_on
    FROM todos t
   WHERE t.pid = ANY (v_ids)
   ORDER BY t.pid, NULLIF(regexp_replace(split_part(t.k, '/', 1), '\D', '', 'g'), '')::integer NULLS LAST, t.k;
END;
$function$;

REVOKE ALL ON FUNCTION public.sole_safety_targets(uuid[], integer, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sole_safety_targets(uuid[], integer, numeric) TO authenticated, service_role;

COMMENT ON FUNCTION public.sole_safety_targets(uuid[], integer, numeric) IS
  'Estoque mínimo de solado por numeração: produção mensal ÷ dias úteis × dias de cobertura, pelo mix de grade (curva A). Manual prevalece. Parâmetros opcionais = simulação.';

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
  p_apply_safety boolean DEFAULT NULL,
  p_monthly_pairs integer DEFAULT NULL,
  p_coverage_days numeric DEFAULT NULL
)
 RETURNS TABLE(
   sale_order_id uuid, order_number text, client_name text, pv_status text,
   billing_week text, fila integer, origem text,
   product_id uuid, sku text, sole_name text, color text,
   size_key text, size_ord integer,
   necessario numeric, coberto_estoque numeric, em_oc numeric, oc_numeros text,
   quebra numeric, a_injetar numeric, fisico numeric,
   do_pedido numeric, coberto_livre numeric, injetor text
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
    SELECT pr.id, pr.sku, pr.name, pr.color, pr.stock_grade, su.name AS injetor
      FROM public.products pr
      LEFT JOIN public.suppliers su ON su.id = COALESCE(pr.preferred_supplier_id, pr.supplier_id)
     WHERE pr.id = ANY (v_ids)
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
  -- Entrada pedido a pedido: o que o rateio da entrada já vinculou a cada PV
  -- (covered_grade das reservas de solado ativas). É "do pedido"; o resto do
  -- físico é LIVRE e cobre a fila de faturamento.
  vinc AS (
    SELECT COALESCE(mr.sale_order_id, o.sale_order_id) AS so_id, mr.product_id AS pid,
           g.key AS k, sum(g.value::numeric) AS qty
      FROM public.material_reservations mr
      JOIN alvo a ON a.id = mr.product_id
      LEFT JOIN public.orders o ON o.id = mr.order_id
      CROSS JOIN LATERAL jsonb_each_text(
        CASE WHEN jsonb_typeof(mr.metadata -> 'covered_grade') = 'object'
             THEN mr.metadata -> 'covered_grade' ELSE '{}'::jsonb END) g
     WHERE COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'
       AND mr.status IN ('reserved', 'partially_consumed')
       AND left(g.key, 1) <> '_'
       AND g.value ~ '^[0-9]+(\.[0-9]+)?$' AND g.value::numeric > 0
     GROUP BY 1, 2, 3
  ),
  -- Estoque mínimo (produção mensal × dias de cobertura, mix na curva A; manual
  -- prevalece). Vai por ÚLTIMO na fila: o físico livre e as OCs cobrem os PVs
  -- antes; a injeção só repõe o que faltar até a meta.
  seg AS (
    SELECT NULL::uuid AS so_id, st.product_id AS pid, st.size_key AS k,
           st.meta AS qty, 'seguranca'::text AS origem
      FROM public.sole_safety_targets(ARRAY(SELECT a.id FROM alvo a), p_monthly_pairs, p_coverage_days) st
     WHERE st.meta > 0
       AND COALESCE(p_apply_safety, st.seguranca_ligada)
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
  -- 1º o que já é do pedido (vinculado na entrada), limitado ao físico;
  -- 2º o físico LIVRE cobre o restante pela fila.
  ped0 AS (
    SELECT f.*,
           CASE WHEN f.origem IN ('reserva', 'pedido')
                THEN least(f.qty, COALESCE(v.qty, 0)) ELSE 0 END AS vin,
           COALESCE(fi.qty, 0) AS fis_qty
      FROM fila f
      LEFT JOIN vinc v ON v.so_id = f.so_id AND v.pid = f.pid AND v.k = f.k
      LEFT JOIN fis fi ON fi.pid = f.pid AND fi.k = f.k
  ),
  ped1 AS (
    SELECT p0.*,
           least(p0.vin, greatest(p0.fis_qty - COALESCE(sum(p0.vin) OVER (
             PARTITION BY p0.pid, p0.k ORDER BY p0.pos
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0), 0)) AS ped
      FROM ped0 p0
  ),
  cobre AS (
    SELECT p1.*,
           greatest(p1.fis_qty - sum(p1.ped) OVER (PARTITION BY p1.pid, p1.k), 0) AS livre_qty,
           COALESCE(sum(p1.qty - p1.ped) OVER (PARTITION BY p1.pid, p1.k ORDER BY p1.pos
                     ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS antes
      FROM ped1 p1
  ),
  resto AS (
    SELECT c.*,
           least(c.qty - c.ped, greatest(c.livre_qty - c.antes, 0)) AS liv,
           c.ped + least(c.qty - c.ped, greatest(c.livre_qty - c.antes, 0)) AS cob,
           c.qty - c.ped - least(c.qty - c.ped, greatest(c.livre_qty - c.antes, 0)) AS falta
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
         f.fis_qty,
         f.ped,
         f.liv,
         a.injetor
    FROM final f
    JOIN alvo a ON a.id = f.pid
    JOIN pol ON pol.pid = f.pid
   ORDER BY a.name, a.color, a.sku,
            NULLIF(regexp_replace(split_part(f.k, '/', 1), '\D', '', 'g'), '')::integer NULLS LAST,
            f.k, f.pos;
END;
$function$;

REVOKE ALL ON FUNCTION public.sole_injection_plan(uuid[], numeric, boolean, integer, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sole_injection_plan(uuid[], numeric, boolean, integer, numeric) TO authenticated, service_role;

COMMENT ON FUNCTION public.sole_injection_plan(uuid[], numeric, boolean, integer, numeric) IS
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
-- 4b) Entrada de solado PEDIDO A PEDIDO (t435u)
--   Escolhe o PV, digita o que chegou por numeração. Reusa os fluxos existentes:
--   • a parte que cabe na OC → execute_purchase_order_command('receive')
--     (recebimento parcial por grade; mesma trilha da tela de Compras);
--   • o que passar do saldo da OC ("a mais") → execute_stock_command
--     ('adjust_products'), o mesmo Ajuste de /estoque, como ESTOQUE LIVRE;
--   • o rateio da entrada → apply_inbound_allocation_edit: primeiro o próprio
--     PV (do pedido), o resto cobre os outros PVs pela fila de faturamento.
--   Nada de entrada avulsa paralela: cada par entra por UM caminho.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.sole_open_oc_lines(p_product_ids uuid[])
 RETURNS TABLE(
   purchase_order_id uuid, po_number text, po_status text, po_updated_at timestamptz,
   supplier_name text, source_pv_ids uuid[], item_id uuid, product_id uuid,
   item_quantity numeric, item_received numeric, size_key text, restante numeric
 )
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT po.id, po.order_number, po.status, po.updated_at, po.supplier_name,
         COALESCE(po.source_pv_ids, '{}'::uuid[]), poi.id, poi.product_id,
         poi.quantity, COALESCE(poi.received_quantity, 0), g.key,
         CASE
           WHEN jsonb_typeof(poi.received_grade) = 'object'
             THEN greatest(g.value::numeric
                    - COALESCE(NULLIF(poi.received_grade ->> g.key, '')::numeric, 0), 0)
           WHEN COALESCE(poi.quantity, 0) > 0
             THEN round(g.value::numeric
                  * greatest(poi.quantity - COALESCE(poi.received_quantity, 0), 0) / poi.quantity, 0)
           ELSE g.value::numeric
         END
    FROM public.purchase_order_items poi
    JOIN public.purchase_orders po ON po.id = poi.purchase_order_id,
         LATERAL jsonb_each_text(
           CASE WHEN jsonb_typeof(poi.grade) = 'object' THEN poi.grade ELSE '{}'::jsonb END) g
   WHERE public.is_approved_user()
     AND poi.product_id = ANY (p_product_ids)
     AND po.status NOT IN ('cancelled', 'received', 'suggested', 'draft')
     AND COALESCE(poi.received_quantity, 0) < poi.quantity - 0.0001
     AND poi.received_at IS NULL
     AND left(g.key, 1) <> '_' AND g.value ~ '^[0-9]+(\.[0-9]+)?$'
   ORDER BY po.order_number, g.key;
$function$;

REVOKE ALL ON FUNCTION public.sole_open_oc_lines(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sole_open_oc_lines(uuid[]) TO authenticated, service_role;

COMMENT ON FUNCTION public.sole_open_oc_lines(uuid[]) IS
  'Saldo aberto por OC × numeração dos solados (para a entrada pedido a pedido). Só leitura.';

CREATE OR REPLACE FUNCTION public.sole_receive_for_order(
  p_sale_order_id uuid,
  p_product_id uuid,
  p_purchase_order_id uuid,
  p_received jsonb,
  p_request_id uuid,
  p_excess_to_free boolean DEFAULT true
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_since timestamptz := now();
  v_so public.sale_orders%ROWTYPE;
  v_po public.purchase_orders%ROWTYPE;
  v_item public.purchase_order_items%ROWTYPE;
  v_prod public.products%ROWTYPE;
  v_k text;
  v_q numeric;
  v_rest numeric;
  v_via jsonb := '{}'::jsonb;
  v_extra jsonb := '{}'::jsonb;
  v_ped jsonb := '{}'::jsonb;
  v_livre jsonb := '{}'::jsonb;
  v_fila jsonb := '{}'::jsonb;
  v_via_total numeric := 0;
  v_extra_total numeric := 0;
  v_alloc jsonb := '[]'::jsonb;
  v_left numeric;
  v_take numeric;
  v_free numeric;
  v_r record;
  v_new_grade jsonb;
  v_po_result jsonb;
  v_stock_result jsonb;
  v_alloc_result jsonb;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Usuário não aprovado' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'Entrada sem identificador de requisição' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_received) IS DISTINCT FROM 'object' OR EXISTS (
       SELECT 1 FROM jsonb_each_text(p_received) e
        WHERE left(e.key, 1) = '_' OR e.value !~ '^[0-9]+$') THEN
    RAISE EXCEPTION 'Informe a quantidade recebida por numeração (pares inteiros).' USING ERRCODE = '22023';
  END IF;
  IF COALESCE((SELECT sum(e.value::numeric) FROM jsonb_each_text(p_received) e), 0) <= 0 THEN
    RAISE EXCEPTION 'Nada recebido.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_so FROM public.sale_orders so
   WHERE so.id = p_sale_order_id AND so.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PV não encontrado' USING ERRCODE = 'P0002';
  END IF;

  IF p_purchase_order_id IS NOT NULL THEN
    SELECT * INTO v_po FROM public.purchase_orders po WHERE po.id = p_purchase_order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'OC não encontrada' USING ERRCODE = 'P0002';
    END IF;
    SELECT * INTO v_item FROM public.purchase_order_items poi
     WHERE poi.purchase_order_id = v_po.id AND poi.product_id = p_product_id
       AND COALESCE(poi.received_quantity, 0) < poi.quantity - 0.0001
       AND poi.received_at IS NULL
     ORDER BY poi.id LIMIT 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'A OC % não tem saldo aberto deste solado', v_po.order_number USING ERRCODE = '22023';
    END IF;
  END IF;

  -- 1) separa: cabe na OC × a mais
  FOR v_k, v_q IN
    SELECT e.key, e.value::numeric FROM jsonb_each_text(p_received) e WHERE e.value::numeric > 0
  LOOP
    v_rest := 0;
    IF v_item.id IS NOT NULL AND jsonb_typeof(v_item.grade) = 'object' THEN
      v_rest := greatest(
        COALESCE(NULLIF(v_item.grade ->> v_k, '')::numeric, 0)
        - CASE WHEN jsonb_typeof(v_item.received_grade) = 'object'
               THEN COALESCE(NULLIF(v_item.received_grade ->> v_k, '')::numeric, 0) ELSE 0 END, 0);
    END IF;
    IF least(v_q, v_rest) > 0 THEN
      v_via := v_via || jsonb_build_object(v_k, least(v_q, v_rest));
      v_via_total := v_via_total + least(v_q, v_rest);
    END IF;
    IF v_q - least(v_q, v_rest) > 0 THEN
      v_extra := v_extra || jsonb_build_object(v_k, v_q - least(v_q, v_rest));
      v_extra_total := v_extra_total + v_q - least(v_q, v_rest);
    END IF;
  END LOOP;

  IF v_extra_total > 0 AND NOT COALESCE(p_excess_to_free, false) THEN
    RAISE EXCEPTION 'Chegaram % pares acima do saldo da OC. Marque "lançar o a mais como estoque livre" ou corrija as quantidades.', v_extra_total
      USING ERRCODE = '22023';
  END IF;

  -- 2) parte da OC: o recebimento de OC que já existe (parcial por grade)
  IF v_via_total > 0 THEN
    v_po_result := public.execute_purchase_order_command(
      'receive',
      jsonb_build_object(
        'receipts', jsonb_build_array(jsonb_build_object(
          'item_id', v_item.id,
          'quantity', v_via_total,
          'expected_received_quantity', COALESCE(v_item.received_quantity, 0),
          'grade', v_via)),
        'received_date', to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD'),
        'reason', format('Entrada solado %s — OC %s (pedido a pedido)', v_so.order_number, v_po.order_number)),
      p_request_id, v_po.id, v_po.updated_at);
  END IF;

  -- 3) a mais: o mesmo Ajuste de /estoque, como estoque livre
  IF v_extra_total > 0 THEN
    SELECT * INTO v_prod FROM public.products pr WHERE pr.id = p_product_id;
    v_new_grade := CASE WHEN jsonb_typeof(v_prod.stock_grade) = 'object' THEN v_prod.stock_grade ELSE '{}'::jsonb END;
    FOR v_k, v_q IN SELECT e.key, e.value::numeric FROM jsonb_each_text(v_extra) e LOOP
      v_new_grade := v_new_grade || jsonb_build_object(v_k,
        COALESCE(NULLIF(v_new_grade ->> v_k, '')::numeric, 0) + v_q);
    END LOOP;
    v_stock_result := public.execute_stock_command(
      'adjust_products',
      jsonb_build_object('items', jsonb_build_array(jsonb_build_object(
        'product_id', p_product_id,
        'expected_previous_qty', COALESCE(v_prod.quantity, 0),
        'new_qty', COALESCE(v_prod.quantity, 0) + v_extra_total,
        'reason', format('Solado a mais na entrada do %s — estoque livre', v_so.order_number),
        'expected_grade', v_prod.stock_grade,
        'new_grade', v_new_grade))),
      md5(p_request_id::text || ':livre')::uuid,
      jsonb_build_object('products', jsonb_build_array(jsonb_build_object(
        'product_id', p_product_id,
        'quantity', COALESCE(v_prod.quantity, 0),
        'stock_grade', v_prod.stock_grade))));
  END IF;

  -- 4) rateio: 1º o próprio PV (do pedido), depois a fila de faturamento
  SELECT * INTO v_prod FROM public.products pr WHERE pr.id = p_product_id;
  FOR v_k, v_q IN
    SELECT e.key, e.value::numeric FROM jsonb_each_text(p_received) e WHERE e.value::numeric > 0
  LOOP
    -- livre de verdade nesta numeração, desfeito o rateio automático desta entrada
    SELECT greatest(
             COALESCE(NULLIF(v_prod.stock_grade ->> v_k, '')::numeric, 0)
             - COALESCE(sum(COALESCE(NULLIF(mr.metadata -> 'covered_grade' ->> v_k, '')::numeric, 0)), 0)
             + COALESCE((SELECT sum(a.quantity) FROM public.stock_inbound_allocations a
                          WHERE a.product_id = p_product_id AND a.size_key = v_k
                            AND a.created_at >= v_since AND a.reason = 'entrada'), 0), 0)
      INTO v_free
      FROM public.material_reservations mr
     WHERE mr.product_id = p_product_id
       AND mr.status IN ('reserved', 'partially_consumed')
       AND COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade';
    v_left := least(v_q, v_free);

    FOR v_r IN
      SELECT mr.id,
             COALESCE(mr.sale_order_id, o.sale_order_id) = p_sale_order_id AS proprio,
             COALESCE(NULLIF(mr.metadata -> 'shortage_grade' ->> v_k, '')::numeric, 0)
             + COALESCE((SELECT sum(a.quantity) FROM public.stock_inbound_allocations a
                          WHERE a.reservation_id = mr.id AND a.size_key = v_k
                            AND a.created_at >= v_since AND a.reason = 'entrada'), 0) AS falta
        FROM public.material_reservations mr
        LEFT JOIN public.orders o ON o.id = mr.order_id
        JOIN public.sale_orders so ON so.id = COALESCE(mr.sale_order_id, o.sale_order_id)
       WHERE mr.product_id = p_product_id
         AND mr.status IN ('reserved', 'partially_consumed')
         AND COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'
         AND so.deleted_at IS NULL
       ORDER BY (COALESCE(mr.sale_order_id, o.sale_order_id) = p_sale_order_id) DESC,
                public.resolve_billing_week_for_order(so.id) ASC NULLS LAST,
                public.material_reservation_cover_priority(so.id, NULL) NULLS LAST,
                so.order_number, mr.created_at, mr.id
    LOOP
      EXIT WHEN v_left <= 0;
      CONTINUE WHEN v_r.falta <= 0;
      v_take := least(v_left, v_r.falta);
      v_alloc := v_alloc || jsonb_build_array(jsonb_build_object(
        'reservation_id', v_r.id, 'size_key', v_k, 'quantity', v_take));
      IF v_r.proprio THEN
        v_ped := v_ped || jsonb_build_object(v_k, COALESCE((v_ped ->> v_k)::numeric, 0) + v_take);
      ELSE
        v_fila := v_fila || jsonb_build_object(v_k, COALESCE((v_fila ->> v_k)::numeric, 0) + v_take);
      END IF;
      v_left := v_left - v_take;
    END LOOP;
    IF v_q - COALESCE((v_ped ->> v_k)::numeric, 0) > 0 THEN
      v_livre := v_livre || jsonb_build_object(v_k, v_q - COALESCE((v_ped ->> v_k)::numeric, 0));
    END IF;
  END LOOP;

  IF jsonb_array_length(v_alloc) > 0 OR EXISTS (
       SELECT 1 FROM public.stock_inbound_allocations a
        WHERE a.product_id = p_product_id AND a.created_at >= v_since AND a.reason = 'entrada') THEN
    v_alloc_result := public.apply_inbound_allocation_edit(p_product_id, v_since, v_alloc);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'sale_order', v_so.order_number,
    'purchase_order', v_po.order_number,
    'pela_oc', v_via, 'pela_oc_total', v_via_total,
    'a_mais', v_extra, 'a_mais_total', v_extra_total,
    'do_pedido', v_ped,
    'livre', v_livre,
    'livre_cobriu_fila', v_fila,
    'oc', v_po_result, 'ajuste', v_stock_result, 'rateio', v_alloc_result);
END;
$function$;

REVOKE ALL ON FUNCTION public.sole_receive_for_order(uuid, uuid, uuid, jsonb, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sole_receive_for_order(uuid, uuid, uuid, jsonb, uuid, boolean) TO authenticated, service_role;

COMMENT ON FUNCTION public.sole_receive_for_order(uuid, uuid, uuid, jsonb, uuid, boolean) IS
  'Entrada de solado pedido a pedido: recebe na OC (parcial por grade), lança o a mais como estoque livre pelo Ajuste e rateia 1º para o PV, depois pela fila de faturamento.';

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
