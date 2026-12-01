-- =============================================================================
-- E2 · Fechamento do prestador (substitui a planilha "Prestadores de Serviço")
--
-- O que muda:
--   1. contractors ganha as regras do fechamento:
--        payment_period ('semanal' | 'quinzenal' | 'mensal', padrão 'mensal'),
--        loss_discount_enabled (padrão LIGADO: toda perda vira desconto),
--        loss_discount_material (padrão LIGADO: desconta serviço + material),
--        loss_material_cost_per_pair (R$ de material por par perdido, padrão 0).
--      Só colunas novas com padrão; nenhum dado existente é alterado.
--   2. contractor_settlements (+ linhas): um fechamento por prestador e período,
--      número FP-00001…, gera UMA conta a pagar (reference_type
--      'contractor_settlement') e cancela os títulos avulsos por retorno que ele
--      consolida (eles voltam a 'pending' se o fechamento for cancelado).
--   3. RPCs (todas exigem admin/gerente aprovado, como o RLS de contas a pagar):
--        contractor_settlement_period(kind, date)            → início/fim
--        preview_contractor_settlement(contractor, start, end)
--        close_contractor_settlement(...)                    → fecha e gera título
--        cancel_contractor_settlement(id, motivo)            → só sem pagamento
--        list_contractor_settlements(contractor, limit)
--        get_contractor_settlement(id)                       → recibo
--        set_contractor_settlement_rules(...)
--
-- Regras do cálculo (iguais em src/lib/contractorSettlement.ts):
--   • Serviço  = título pendente (sem nada pago) de cada retorno conferido
--               (o mesmo valor que o trigger tg_ap_per_service_order_return gera:
--               pares bons × R$/par) ou da OS concluída sem despacho rastreado.
--   • Perda    = qty_loss (exceto linhas 'scrap') + qty_defect_scrapped.
--               Desconto = pares perdidos × (R$/par da OS + material/par),
--               material só se loss_discount_material.
--   • Estorno  = retorno estornado (reverses_return_id) cujo original já entrou
--               num fechamento ativo: devolve o valor com sinal invertido.
--   • Entra tudo que ainda não foi fechado com data até o fim do período
--     (inclui pendências de períodos anteriores, marcadas como "anterior").
--   • Líquido negativo bloqueia o fechamento; líquido 0 fecha sem título.
-- =============================================================================

ALTER TABLE public.contractors
  ADD COLUMN IF NOT EXISTS payment_period text NOT NULL DEFAULT 'mensal',
  ADD COLUMN IF NOT EXISTS loss_discount_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS loss_discount_material boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS loss_material_cost_per_pair numeric(12,4) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contractors_payment_period_ck') THEN
    ALTER TABLE public.contractors
      ADD CONSTRAINT contractors_payment_period_ck
      CHECK (payment_period IN ('semanal', 'quinzenal', 'mensal'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contractors_loss_material_cost_ck') THEN
    ALTER TABLE public.contractors
      ADD CONSTRAINT contractors_loss_material_cost_ck
      CHECK (loss_material_cost_per_pair >= 0);
  END IF;
END $$;

COMMENT ON COLUMN public.contractors.payment_period IS
  'Período do fechamento do prestador: semanal (seg–dom), quinzenal (1–15 / 16–fim) ou mensal.';
COMMENT ON COLUMN public.contractors.loss_discount_enabled IS
  'Toda perda vira desconto no fechamento (padrão ligado).';
COMMENT ON COLUMN public.contractors.loss_discount_material IS
  'O desconto de perda inclui o material (além do valor do serviço).';
COMMENT ON COLUMN public.contractors.loss_material_cost_per_pair IS
  'R$ de material descontado por par perdido (pode ser ajustado por linha no fechamento).';

CREATE SEQUENCE IF NOT EXISTS public.contractor_settlement_number_seq;

CREATE TABLE IF NOT EXISTS public.contractor_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_number text NOT NULL UNIQUE
    DEFAULT ('FP-' || lpad(nextval('public.contractor_settlement_number_seq')::text, 5, '0')),
  contractor_id uuid NOT NULL REFERENCES public.contractors(id) ON DELETE RESTRICT,
  period_kind text NOT NULL CHECK (period_kind IN ('semanal', 'quinzenal', 'mensal')),
  period_start date NOT NULL,
  period_end date NOT NULL,
  good_pairs integer NOT NULL DEFAULT 0,
  lost_pairs integer NOT NULL DEFAULT 0,
  gross_amount numeric(14,2) NOT NULL DEFAULT 0,
  loss_discount numeric(14,2) NOT NULL DEFAULT 0,
  reversal_amount numeric(14,2) NOT NULL DEFAULT 0,
  adjustments_amount numeric(14,2) NOT NULL DEFAULT 0,
  net_amount numeric(14,2) NOT NULL CHECK (net_amount >= 0),
  due_date date NOT NULL,
  status text NOT NULL DEFAULT 'fechado' CHECK (status IN ('fechado', 'cancelado')),
  accounts_payable_id uuid REFERENCES public.accounts_payable(id) ON DELETE RESTRICT,
  notes text,
  closed_by uuid DEFAULT auth.uid(),
  closed_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by uuid,
  cancelled_at timestamptz,
  cancel_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT contractor_settlements_period_ck CHECK (period_end >= period_start)
);

CREATE INDEX IF NOT EXISTS contractor_settlements_contractor_idx
  ON public.contractor_settlements (contractor_id, period_end DESC);

CREATE TABLE IF NOT EXISTS public.contractor_settlement_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_id uuid NOT NULL REFERENCES public.contractor_settlements(id) ON DELETE CASCADE,
  line_kind text NOT NULL CHECK (line_kind IN ('servico', 'perda', 'estorno', 'ajuste')),
  source_type text NOT NULL CHECK (source_type IN ('service_order_return', 'service_order', 'manual')),
  source_id uuid,
  service_order_id uuid,
  os_number text,
  line_date date,
  description text,
  quantity numeric(14,2) NOT NULL DEFAULT 0,
  unit_price numeric(14,4) NOT NULL DEFAULT 0,
  material_per_pair numeric(14,4) NOT NULL DEFAULT 0,
  service_amount numeric(14,2) NOT NULL DEFAULT 0,
  material_amount numeric(14,2) NOT NULL DEFAULT 0,
  amount numeric(14,2) NOT NULL,
  replaced_payable_id uuid REFERENCES public.accounts_payable(id) ON DELETE SET NULL,
  previous_period boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS contractor_settlement_lines_settlement_idx
  ON public.contractor_settlement_lines (settlement_id);
-- Uma origem só entra em UM fechamento ativo por tipo de linha.
CREATE UNIQUE INDEX IF NOT EXISTS contractor_settlement_lines_source_uq
  ON public.contractor_settlement_lines (line_kind, source_type, source_id)
  WHERE active AND source_id IS NOT NULL;

ALTER TABLE public.contractor_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contractor_settlement_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS contractor_settlements_select ON public.contractor_settlements;
CREATE POLICY contractor_settlements_select ON public.contractor_settlements
  FOR SELECT TO authenticated
  USING ((SELECT public.user_has_any_role(ARRAY['admin', 'gerente'])));
DROP POLICY IF EXISTS contractor_settlement_lines_select ON public.contractor_settlement_lines;
CREATE POLICY contractor_settlement_lines_select ON public.contractor_settlement_lines
  FOR SELECT TO authenticated
  USING ((SELECT public.user_has_any_role(ARRAY['admin', 'gerente'])));

-- Escrita só pelas RPCs (SECURITY DEFINER).
REVOKE ALL ON public.contractor_settlements FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.contractor_settlement_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.contractor_settlements TO authenticated;
GRANT SELECT ON public.contractor_settlement_lines TO authenticated;
GRANT ALL ON public.contractor_settlements TO service_role;
GRANT ALL ON public.contractor_settlement_lines TO service_role;
REVOKE ALL ON SEQUENCE public.contractor_settlement_number_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.contractor_settlement_number_seq TO service_role;

-- ---------------------------------------------------------------------------
-- Período: semanal = seg–dom da semana da data; quinzenal = 1–15 ou 16–fim;
-- mensal = mês da data.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.contractor_settlement_period(p_kind text, p_ref date)
RETURNS TABLE (period_start date, period_end date)
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT
    CASE p_kind
      WHEN 'semanal' THEN (p_ref - (extract(isodow FROM p_ref)::int - 1))
      WHEN 'quinzenal' THEN CASE WHEN extract(day FROM p_ref) <= 15
                                 THEN date_trunc('month', p_ref)::date
                                 ELSE (date_trunc('month', p_ref)::date + 15) END
      ELSE date_trunc('month', p_ref)::date
    END,
    CASE p_kind
      WHEN 'semanal' THEN (p_ref - (extract(isodow FROM p_ref)::int - 1) + 6)
      WHEN 'quinzenal' THEN CASE WHEN extract(day FROM p_ref) <= 15
                                 THEN (date_trunc('month', p_ref)::date + 14)
                                 ELSE (date_trunc('month', p_ref) + interval '1 month - 1 day')::date END
      ELSE (date_trunc('month', p_ref) + interval '1 month - 1 day')::date
    END;
$$;

GRANT EXECUTE ON FUNCTION public.contractor_settlement_period(text, date) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.contractor_settlement_require_manager()
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT public.user_has_any_role(ARRAY['admin', 'gerente']) THEN
    RAISE EXCEPTION 'Só administrador ou gerente pode ver ou fechar o pagamento de prestador.'
      USING ERRCODE = '42501';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.contractor_settlement_require_manager() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contractor_settlement_require_manager() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Candidatos ao fechamento (núcleo do cálculo; interno).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.contractor_settlement_candidates(
  p_contractor_id uuid,
  p_period_start date,
  p_period_end date
)
RETURNS TABLE (
  line_kind text,
  source_type text,
  source_id uuid,
  service_order_id uuid,
  os_number text,
  line_date date,
  description text,
  quantity numeric,
  unit_price numeric,
  material_per_pair numeric,
  service_amount numeric,
  material_amount numeric,
  amount numeric,
  replaced_payable_id uuid,
  previous_period boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH c AS (
    SELECT ct.id, ct.loss_discount_enabled, ct.loss_discount_material,
           ct.loss_material_cost_per_pair
      FROM public.contractors ct
     WHERE ct.id = p_contractor_id
  ),
  rets AS (
    SELECT r.*, so.order_number, so.unit_price AS so_unit_price,
           COALESCE(NULLIF(so.description, ''), so.material_name, 'OS') AS so_desc,
           so.internal_execution,
           (r.returned_at AT TIME ZONE 'America/Sao_Paulo')::date AS local_date
      FROM public.service_order_returns r
      JOIN public.service_orders so ON so.id = r.service_order_id
     WHERE COALESCE(r.contractor_id, so.contractor_id) = p_contractor_id
       AND NOT COALESCE(so.internal_execution, false)
       AND (r.returned_at AT TIME ZONE 'America/Sao_Paulo')::date <= p_period_end
  ),
  reversed AS (
    SELECT DISTINCT r.reverses_return_id AS id FROM rets r WHERE r.reverses_return_id IS NOT NULL
  ),
  servico_ret AS (
    SELECT 'servico'::text, 'service_order_return'::text, r.id, r.service_order_id, r.order_number,
           r.local_date,
           r.so_desc || ' · ' || r.qty_good || ' pares bons',
           r.qty_good::numeric, COALESCE(r.so_unit_price, 0)::numeric, 0::numeric,
           ap.amount, 0::numeric, ap.amount, ap.id, r.local_date < p_period_start
      FROM rets r
      JOIN public.accounts_payable ap
        ON ap.reference_type = 'service_order_return' AND ap.reference_id = r.id
     WHERE r.reverses_return_id IS NULL
       AND r.id NOT IN (SELECT id FROM reversed)
       AND lower(btrim(ap.status)) IN ('pending', 'pendente', 'open', 'aberto')
       AND COALESCE(ap.amount_paid, 0) = 0
       AND ap.amount > 0
  ),
  servico_os AS (
    SELECT 'servico'::text, 'service_order'::text, so.id, so.id, so.order_number,
           (COALESCE(so.delivered_at, ap.created_at) AT TIME ZONE 'America/Sao_Paulo')::date,
           COALESCE(NULLIF(so.description, ''), 'OS') || ' · OS concluída',
           COALESCE(so.quantity, 0)::numeric, COALESCE(so.unit_price, 0)::numeric, 0::numeric,
           ap.amount, 0::numeric, ap.amount, ap.id,
           (COALESCE(so.delivered_at, ap.created_at) AT TIME ZONE 'America/Sao_Paulo')::date < p_period_start
      FROM public.service_orders so
      JOIN public.accounts_payable ap
        ON ap.reference_type = 'service_order' AND ap.reference_id = so.id
     WHERE so.contractor_id = p_contractor_id
       AND NOT COALESCE(so.internal_execution, false)
       AND lower(btrim(ap.status)) IN ('pending', 'pendente', 'open', 'aberto')
       AND COALESCE(ap.amount_paid, 0) = 0
       AND ap.amount > 0
       AND (COALESCE(so.delivered_at, ap.created_at) AT TIME ZONE 'America/Sao_Paulo')::date <= p_period_end
  ),
  perda AS (
    SELECT 'perda'::text, 'service_order_return'::text, r.id, r.service_order_id, r.order_number,
           r.local_date,
           r.so_desc || ' · ' || lost.n || ' pares perdidos',
           lost.n::numeric, COALESCE(r.so_unit_price, 0)::numeric,
           CASE WHEN c.loss_discount_material THEN c.loss_material_cost_per_pair ELSE 0 END,
           round(lost.n * COALESCE(r.so_unit_price, 0), 2),
           round(lost.n * CASE WHEN c.loss_discount_material THEN c.loss_material_cost_per_pair ELSE 0 END, 2),
           -(round(lost.n * COALESCE(r.so_unit_price, 0), 2)
             + round(lost.n * CASE WHEN c.loss_discount_material THEN c.loss_material_cost_per_pair ELSE 0 END, 2)),
           NULL::uuid, r.local_date < p_period_start
      FROM rets r
      CROSS JOIN c
      CROSS JOIN LATERAL (
        SELECT (CASE WHEN COALESCE(r.adjustment_kind, '') = 'scrap' THEN 0 ELSE COALESCE(r.qty_loss, 0) END
                + COALESCE(r.qty_defect_scrapped, 0)) AS n
      ) lost
     WHERE c.loss_discount_enabled
       AND r.reverses_return_id IS NULL
       AND r.id NOT IN (SELECT id FROM reversed)
       AND lost.n > 0
  ),
  estorno AS (
    SELECT 'estorno'::text, 'service_order_return'::text, r.id, r.service_order_id, r.order_number,
           r.local_date,
           'Estorno do retorno já fechado em ' || s.settlement_number,
           0::numeric, 0::numeric, 0::numeric,
           0::numeric, 0::numeric, -sum(l.amount), NULL::uuid, r.local_date < p_period_start
      FROM rets r
      JOIN public.contractor_settlement_lines l
        ON l.source_type = 'service_order_return' AND l.source_id = r.reverses_return_id
       AND l.active AND l.line_kind IN ('servico', 'perda')
      JOIN public.contractor_settlements s ON s.id = l.settlement_id
     WHERE r.reverses_return_id IS NOT NULL
     GROUP BY r.id, r.service_order_id, r.order_number, r.local_date, s.settlement_number
  ),
  allc (line_kind, source_type, source_id, service_order_id, os_number, line_date, description,
        quantity, unit_price, material_per_pair, service_amount, material_amount, amount,
        replaced_payable_id, previous_period) AS (
    SELECT * FROM servico_ret
    UNION ALL SELECT * FROM servico_os
    UNION ALL SELECT * FROM perda
    UNION ALL SELECT * FROM estorno
  )
  SELECT a.*
    FROM allc a
   WHERE EXISTS (SELECT 1 FROM c)
     AND NOT EXISTS (
       SELECT 1 FROM public.contractor_settlement_lines l
        WHERE l.active AND l.line_kind = a.line_kind
          AND l.source_type = a.source_type AND l.source_id = a.source_id
     );
$$;

REVOKE ALL ON FUNCTION public.contractor_settlement_candidates(uuid, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.contractor_settlement_candidates(uuid, date, date) TO service_role;

-- ---------------------------------------------------------------------------
-- Prévia (nada é gravado).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.preview_contractor_settlement(
  p_contractor_id uuid,
  p_period_start date,
  p_period_end date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_c public.contractors%ROWTYPE;
  v_lines jsonb;
  v_paid jsonb;
BEGIN
  PERFORM public.contractor_settlement_require_manager();
  IF p_period_end < p_period_start THEN
    RAISE EXCEPTION 'Período inválido: o fim vem antes do início.';
  END IF;
  SELECT * INTO v_c FROM public.contractors WHERE id = p_contractor_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Prestador não encontrado.'; END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.line_date, x.os_number, x.line_kind), '[]'::jsonb)
    INTO v_lines
    FROM public.contractor_settlement_candidates(p_contractor_id, p_period_start, p_period_end) x;

  -- Títulos do prestador já pagos fora do fechamento no período (só informação).
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'payable_id', ap.id, 'description', ap.description,
           'amount', ap.amount, 'amount_paid', ap.amount_paid, 'status', ap.status,
           'due_date', ap.due_date) ORDER BY ap.due_date), '[]'::jsonb)
    INTO v_paid
    FROM public.accounts_payable ap
    LEFT JOIN public.service_order_returns r
      ON ap.reference_type = 'service_order_return' AND r.id = ap.reference_id
    LEFT JOIN public.service_orders so
      ON so.id = CASE WHEN ap.reference_type = 'service_order' THEN ap.reference_id ELSE r.service_order_id END
   WHERE ap.reference_type IN ('service_order_return', 'service_order')
     AND COALESCE(r.contractor_id, so.contractor_id) = p_contractor_id
     AND (COALESCE(ap.amount_paid, 0) > 0 OR lower(btrim(ap.status)) = 'paid')
     AND (ap.created_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN p_period_start AND p_period_end;

  RETURN jsonb_build_object(
    'contractor', jsonb_build_object(
      'id', v_c.id, 'name', COALESCE(NULLIF(v_c.trade_name, ''), v_c.name),
      'payment_period', v_c.payment_period, 'payment_days', v_c.payment_days,
      'loss_discount_enabled', v_c.loss_discount_enabled,
      'loss_discount_material', v_c.loss_discount_material,
      'loss_material_cost_per_pair', v_c.loss_material_cost_per_pair),
    'period_start', p_period_start,
    'period_end', p_period_end,
    'lines', v_lines,
    'paid_outside', v_paid
  );
END;
$$;

REVOKE ALL ON FUNCTION public.preview_contractor_settlement(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.preview_contractor_settlement(uuid, date, date) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Fechar: grava o fechamento, cancela os títulos avulsos consolidados e cria
-- UM título em contas a pagar. p_material_overrides = {"<return_id>": R$/par}.
-- p_adjustments = [{"description": "...", "amount": -50}] (negativo = desconto
-- ou adiantamento; positivo = acréscimo). p_expected_net protege contra
-- fechar com valor diferente do que a tela mostrou.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.close_contractor_settlement(
  p_contractor_id uuid,
  p_period_start date,
  p_period_end date,
  p_adjustments jsonb DEFAULT '[]'::jsonb,
  p_material_overrides jsonb DEFAULT '{}'::jsonb,
  p_due_date date DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_expected_net numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_c public.contractors%ROWTYPE;
  v_s public.contractor_settlements%ROWTYPE;
  v_gross numeric := 0;
  v_loss numeric := 0;
  v_rev numeric := 0;
  v_adj numeric := 0;
  v_net numeric := 0;
  v_good integer := 0;
  v_lost integer := 0;
  v_n integer := 0;
  v_due date;
  v_ap_id uuid;
  v_adj_row jsonb;
  v_adj_amount numeric;
BEGIN
  PERFORM public.contractor_settlement_require_manager();
  IF p_period_end < p_period_start THEN
    RAISE EXCEPTION 'Período inválido: o fim vem antes do início.';
  END IF;
  IF jsonb_typeof(COALESCE(p_adjustments, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'Ajustes devem ser uma lista.';
  END IF;

  -- Serializa fechamentos do mesmo prestador.
  SELECT * INTO v_c FROM public.contractors WHERE id = p_contractor_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Prestador não encontrado.'; END IF;

  CREATE TEMP TABLE IF NOT EXISTS _settle_lines (LIKE public.contractor_settlement_lines INCLUDING DEFAULTS) ON COMMIT DROP;
  TRUNCATE _settle_lines;

  INSERT INTO _settle_lines (settlement_id, line_kind, source_type, source_id, service_order_id, os_number,
                             line_date, description, quantity, unit_price, material_per_pair,
                             service_amount, material_amount, amount, replaced_payable_id, previous_period)
  SELECT '00000000-0000-0000-0000-000000000000'::uuid, x.line_kind, x.source_type, x.source_id,
         x.service_order_id, x.os_number, x.line_date, x.description, x.quantity, x.unit_price,
         x.material_per_pair, x.service_amount, x.material_amount, x.amount, x.replaced_payable_id,
         x.previous_period
    FROM public.contractor_settlement_candidates(p_contractor_id, p_period_start, p_period_end) x;

  -- Ajuste de material por linha de perda.
  IF p_material_overrides IS NOT NULL AND jsonb_typeof(p_material_overrides) = 'object' THEN
    UPDATE _settle_lines l
       SET material_per_pair = GREATEST(0, (p_material_overrides ->> l.source_id::text)::numeric),
           material_amount = round(l.quantity * GREATEST(0, (p_material_overrides ->> l.source_id::text)::numeric), 2),
           amount = -(l.service_amount + round(l.quantity * GREATEST(0, (p_material_overrides ->> l.source_id::text)::numeric), 2))
     WHERE l.line_kind = 'perda'
       AND p_material_overrides ? l.source_id::text;
  END IF;

  FOR v_adj_row IN SELECT * FROM jsonb_array_elements(COALESCE(p_adjustments, '[]'::jsonb)) LOOP
    v_adj_amount := round(COALESCE((v_adj_row ->> 'amount')::numeric, 0), 2);
    IF v_adj_amount = 0 THEN CONTINUE; END IF;
    IF btrim(COALESCE(v_adj_row ->> 'description', '')) = '' THEN
      RAISE EXCEPTION 'Todo ajuste precisa de descrição.';
    END IF;
    INSERT INTO _settle_lines (settlement_id, line_kind, source_type, line_date, description, amount)
    VALUES ('00000000-0000-0000-0000-000000000000'::uuid, 'ajuste', 'manual', p_period_end,
            btrim(v_adj_row ->> 'description'), v_adj_amount);
  END LOOP;

  SELECT count(*),
         COALESCE(sum(amount) FILTER (WHERE line_kind = 'servico'), 0),
         COALESCE(-sum(amount) FILTER (WHERE line_kind = 'perda'), 0),
         COALESCE(sum(amount) FILTER (WHERE line_kind = 'estorno'), 0),
         COALESCE(sum(amount) FILTER (WHERE line_kind = 'ajuste'), 0),
         COALESCE(sum(quantity) FILTER (WHERE line_kind = 'servico'), 0)::int,
         COALESCE(sum(quantity) FILTER (WHERE line_kind = 'perda'), 0)::int
    INTO v_n, v_gross, v_loss, v_rev, v_adj, v_good, v_lost
    FROM _settle_lines;

  IF v_n = 0 THEN
    RAISE EXCEPTION 'Nada a fechar para este prestador até %.', to_char(p_period_end, 'DD/MM/YYYY');
  END IF;

  v_net := round(v_gross - v_loss + v_rev + v_adj, 2);
  IF v_net < 0 THEN
    RAISE EXCEPTION 'Os descontos (R$ %) passam do valor a pagar (R$ %). Revise as perdas ou os ajustes.',
      to_char(v_loss - v_rev - v_adj, 'FM999G999G990D00'), to_char(v_gross, 'FM999G999G990D00');
  END IF;
  IF p_expected_net IS NOT NULL AND abs(round(p_expected_net, 2) - v_net) > 0.005 THEN
    RAISE EXCEPTION 'O valor mudou desde a prévia (tela R$ %, agora R$ %). Recarregue e confira.',
      round(p_expected_net, 2), v_net;
  END IF;

  v_due := COALESCE(p_due_date, p_period_end + LEAST(GREATEST(COALESCE(v_c.payment_days, 0), 0), 120));

  INSERT INTO public.contractor_settlements (
    contractor_id, period_kind, period_start, period_end, good_pairs, lost_pairs,
    gross_amount, loss_discount, reversal_amount, adjustments_amount, net_amount, due_date, notes
  ) VALUES (
    p_contractor_id, v_c.payment_period, p_period_start, p_period_end, v_good, v_lost,
    v_gross, v_loss, v_rev, v_adj, v_net, v_due, NULLIF(btrim(COALESCE(p_notes, '')), '')
  ) RETURNING * INTO v_s;

  INSERT INTO public.contractor_settlement_lines (
    settlement_id, line_kind, source_type, source_id, service_order_id, os_number, line_date,
    description, quantity, unit_price, material_per_pair, service_amount, material_amount, amount,
    replaced_payable_id, previous_period
  )
  SELECT v_s.id, line_kind, source_type, source_id, service_order_id, os_number, line_date,
         description, quantity, unit_price, material_per_pair, service_amount, material_amount, amount,
         replaced_payable_id, previous_period
    FROM _settle_lines;

  -- Os títulos avulsos agora estão dentro do fechamento.
  UPDATE public.accounts_payable ap
     SET status = 'cancelled',
         notes = concat_ws(' ', ap.notes, 'Consolidado no fechamento ' || v_s.settlement_number || '.'),
         updated_at = now()
   WHERE ap.id IN (SELECT replaced_payable_id FROM _settle_lines WHERE replaced_payable_id IS NOT NULL)
     AND COALESCE(ap.amount_paid, 0) = 0;

  IF v_net > 0 THEN
    INSERT INTO public.accounts_payable (
      description, supplier_id, contractor_id, category, due_date, amount, status,
      reference_id, reference_type, notes
    ) VALUES (
      'Fechamento ' || v_s.settlement_number || ' — ' || COALESCE(NULLIF(v_c.trade_name, ''), v_c.name)
        || ' (' || to_char(p_period_start, 'DD/MM') || ' a ' || to_char(p_period_end, 'DD/MM/YYYY') || ')',
      v_c.financial_supplier_id, p_contractor_id, 'service', v_due, v_net, 'pending',
      v_s.id, 'contractor_settlement',
      v_good || ' pares bons · ' || v_lost || ' perdidos · bruto R$ ' || to_char(v_gross, 'FM999G999G990D00')
        || ' · descontos R$ ' || to_char(v_loss, 'FM999G999G990D00')
    ) RETURNING id INTO v_ap_id;

    UPDATE public.contractor_settlements SET accounts_payable_id = v_ap_id WHERE id = v_s.id;
  END IF;

  RETURN jsonb_build_object(
    'settlement_id', v_s.id, 'settlement_number', v_s.settlement_number,
    'net_amount', v_net, 'accounts_payable_id', v_ap_id, 'lines', v_n, 'due_date', v_due
  );
END;
$$;

REVOKE ALL ON FUNCTION public.close_contractor_settlement(uuid, date, date, jsonb, jsonb, date, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_contractor_settlement(uuid, date, date, jsonb, jsonb, date, text, numeric) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Cancelar: só se o título do fechamento não tem nada pago. Devolve os títulos
-- avulsos a 'pending' e libera as linhas para um novo fechamento.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_contractor_settlement(p_settlement_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_s public.contractor_settlements%ROWTYPE;
  v_ap public.accounts_payable%ROWTYPE;
BEGIN
  PERFORM public.contractor_settlement_require_manager();
  IF btrim(COALESCE(p_reason, '')) = '' THEN
    RAISE EXCEPTION 'Informe o motivo do cancelamento.';
  END IF;
  SELECT * INTO v_s FROM public.contractor_settlements WHERE id = p_settlement_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Fechamento não encontrado.'; END IF;
  IF v_s.status = 'cancelado' THEN
    RETURN jsonb_build_object('settlement_id', v_s.id, 'status', 'cancelado', 'action', 'exists');
  END IF;
  IF v_s.accounts_payable_id IS NOT NULL THEN
    SELECT * INTO v_ap FROM public.accounts_payable WHERE id = v_s.accounts_payable_id FOR UPDATE;
    IF COALESCE(v_ap.amount_paid, 0) > 0 OR lower(btrim(v_ap.status)) = 'paid' THEN
      RAISE EXCEPTION 'O fechamento % já tem pagamento lançado. Estorne o pagamento antes de cancelar.',
        v_s.settlement_number;
    END IF;
    UPDATE public.accounts_payable
       SET status = 'cancelled',
           notes = concat_ws(' ', notes, 'Fechamento cancelado: ' || btrim(p_reason)),
           updated_at = now()
     WHERE id = v_s.accounts_payable_id;
  END IF;

  UPDATE public.accounts_payable ap
     SET status = 'pending',
         notes = concat_ws(' ', ap.notes, 'Voltou a pendente: ' || v_s.settlement_number || ' cancelado.'),
         updated_at = now()
   WHERE ap.id IN (SELECT l.replaced_payable_id FROM public.contractor_settlement_lines l
                    WHERE l.settlement_id = v_s.id AND l.replaced_payable_id IS NOT NULL)
     AND lower(btrim(ap.status)) = 'cancelled';

  UPDATE public.contractor_settlement_lines SET active = false WHERE settlement_id = v_s.id;
  UPDATE public.contractor_settlements
     SET status = 'cancelado', cancelled_by = auth.uid(), cancelled_at = now(),
         cancel_reason = btrim(p_reason)
   WHERE id = v_s.id;

  RETURN jsonb_build_object('settlement_id', v_s.id, 'status', 'cancelado', 'action', 'cancelled');
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_contractor_settlement(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_contractor_settlement(uuid, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Lista e detalhe (para a tela e o recibo).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_contractor_settlements(
  p_contractor_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 60
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM public.contractor_settlement_require_manager();
  SELECT COALESCE(jsonb_agg(row_to_json(t)::jsonb ORDER BY t.period_end DESC, t.settlement_number DESC), '[]'::jsonb)
    INTO v
    FROM (
      SELECT s.id, s.settlement_number, s.contractor_id,
             COALESCE(NULLIF(c.trade_name, ''), c.name) AS contractor_name,
             s.period_kind, s.period_start, s.period_end, s.good_pairs, s.lost_pairs,
             s.gross_amount, s.loss_discount, s.reversal_amount, s.adjustments_amount, s.net_amount,
             s.due_date, s.status, s.closed_at, s.cancel_reason, s.accounts_payable_id,
             ap.status AS payable_status, COALESCE(ap.amount_paid, 0) AS amount_paid, ap.payment_date
        FROM public.contractor_settlements s
        JOIN public.contractors c ON c.id = s.contractor_id
        LEFT JOIN public.accounts_payable ap ON ap.id = s.accounts_payable_id
       WHERE p_contractor_id IS NULL OR s.contractor_id = p_contractor_id
       ORDER BY s.period_end DESC, s.settlement_number DESC
       LIMIT LEAST(GREATEST(COALESCE(p_limit, 60), 1), 300)
    ) t;
  RETURN v;
END;
$$;

REVOKE ALL ON FUNCTION public.list_contractor_settlements(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_contractor_settlements(uuid, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_contractor_settlement(p_settlement_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM public.contractor_settlement_require_manager();
  SELECT to_jsonb(s) || jsonb_build_object(
           'contractor', jsonb_build_object(
             'id', c.id, 'name', c.name, 'trade_name', c.trade_name, 'cnpj_cpf', c.cnpj_cpf,
             'phone', c.phone, 'city', c.city, 'state', c.state),
           'payable', CASE WHEN ap.id IS NULL THEN NULL ELSE jsonb_build_object(
             'id', ap.id, 'status', ap.status, 'amount', ap.amount, 'amount_paid', ap.amount_paid,
             'payment_date', ap.payment_date, 'payment_method', ap.payment_method) END,
           'lines', COALESCE((
             SELECT jsonb_agg(to_jsonb(l) ORDER BY l.line_date, l.os_number, l.line_kind)
               FROM public.contractor_settlement_lines l WHERE l.settlement_id = s.id), '[]'::jsonb))
    INTO v
    FROM public.contractor_settlements s
    JOIN public.contractors c ON c.id = s.contractor_id
    LEFT JOIN public.accounts_payable ap ON ap.id = s.accounts_payable_id
   WHERE s.id = p_settlement_id;
  IF v IS NULL THEN RAISE EXCEPTION 'Fechamento não encontrado.'; END IF;
  RETURN v;
END;
$$;

REVOKE ALL ON FUNCTION public.get_contractor_settlement(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_contractor_settlement(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.set_contractor_settlement_rules(
  p_contractor_id uuid,
  p_payment_period text,
  p_loss_discount_enabled boolean,
  p_loss_discount_material boolean,
  p_loss_material_cost_per_pair numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  PERFORM public.contractor_settlement_require_manager();
  IF p_payment_period NOT IN ('semanal', 'quinzenal', 'mensal') THEN
    RAISE EXCEPTION 'Período inválido: use semanal, quinzenal ou mensal.';
  END IF;
  IF COALESCE(p_loss_material_cost_per_pair, 0) < 0 THEN
    RAISE EXCEPTION 'Custo de material por par não pode ser negativo.';
  END IF;
  UPDATE public.contractors
     SET payment_period = p_payment_period,
         loss_discount_enabled = COALESCE(p_loss_discount_enabled, true),
         loss_discount_material = COALESCE(p_loss_discount_material, true),
         loss_material_cost_per_pair = COALESCE(p_loss_material_cost_per_pair, 0),
         updated_at = now()
   WHERE id = p_contractor_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Prestador não encontrado.'; END IF;
  RETURN jsonb_build_object('contractor_id', p_contractor_id, 'payment_period', p_payment_period);
END;
$$;

REVOKE ALL ON FUNCTION public.set_contractor_settlement_rules(uuid, text, boolean, boolean, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_contractor_settlement_rules(uuid, text, boolean, boolean, numeric) TO authenticated, service_role;
