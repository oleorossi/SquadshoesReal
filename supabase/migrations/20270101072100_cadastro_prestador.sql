-- =============================================================================
-- E1 · Cadastro do prestador + trava de estorno em fechamento aberto
--
-- 1) contractors ganha:
--      person_type  'pf' | 'mei' | 'pj' (NULL = não informado — NÃO preenche
--                   nada nos cadastros existentes)
--      pix_key      chave PIX para o pagamento do fechamento (vazia por padrão)
--    e o prazo padrão de produção (default_lead_days, já existente) ganha limite
--    de 1 a 120 dias corridos/úteis (NULL continua = usa o padrão do sistema).
--
-- 2) get_contractor_settlement passa a devolver person_type e pix_key (recibo).
--    contractor_settlement_candidates: um estorno feito depois do fim do período
--    agora também tira o retorno original do fechamento (achado no teste C7).
--
-- 3) Trava: não dá para estornar um retorno que está num fechamento ainda não
--    pago (ativo, título pendente sem pagamento, ou fechamento sem título).
--    Sem a trava, cancelar esse fechamento depois devolvia o título original a
--    "pendente" mesmo com o retorno estornado (pagamento em dobro). Fechamento
--    já pago (total ou parcial) continua aceitando o estorno, que entra como
--    desconto no próximo fechamento. Vale para todo caminho de estorno
--    (conferência do ateliê, retorno manual), porque fica no INSERT.
-- =============================================================================

ALTER TABLE public.contractors
  ADD COLUMN IF NOT EXISTS person_type text,
  ADD COLUMN IF NOT EXISTS pix_key text NOT NULL DEFAULT '';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contractors_person_type_ck') THEN
    ALTER TABLE public.contractors
      ADD CONSTRAINT contractors_person_type_ck
      CHECK (person_type IS NULL OR person_type IN ('pf', 'mei', 'pj'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contractors_default_lead_days_ck') THEN
    ALTER TABLE public.contractors
      ADD CONSTRAINT contractors_default_lead_days_ck
      CHECK (default_lead_days IS NULL OR default_lead_days BETWEEN 1 AND 120);
  END IF;
END $$;

COMMENT ON COLUMN public.contractors.person_type IS
  'Tipo do prestador: pf (pessoa física), mei ou pj (CNPJ). NULL = não informado.';
COMMENT ON COLUMN public.contractors.pix_key IS
  'Chave PIX para pagar o fechamento do prestador.';

-- ── 2) Detalhe do fechamento com tipo e PIX ────────────────────────────────────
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
             'phone', c.phone, 'city', c.city, 'state', c.state,
             'person_type', c.person_type, 'pix_key', c.pix_key),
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

-- ── 2b) Candidatos: estorno posterior ao período tira o original ────────────────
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
  -- Estorno feito DEPOIS do fim do período também tira o original do fechamento
  -- (antes só olhava estornos dentro do período e a perda estornada seguia
  -- descontando).
  reversed AS (
    SELECT DISTINCT r.reverses_return_id AS id
      FROM public.service_order_returns r
      JOIN public.service_orders so ON so.id = r.service_order_id
     WHERE r.reverses_return_id IS NOT NULL
       AND COALESCE(r.contractor_id, so.contractor_id) = p_contractor_id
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

-- ── 3) Trava de estorno dentro de fechamento não pago ──────────────────────────
CREATE OR REPLACE FUNCTION public.tg_block_reversal_in_open_settlement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_number text;
BEGIN
  IF NEW.reverses_return_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT s.settlement_number INTO v_number
    FROM public.contractor_settlement_lines l
    JOIN public.contractor_settlements s ON s.id = l.settlement_id
    LEFT JOIN public.accounts_payable ap ON ap.id = s.accounts_payable_id
   WHERE l.active
     AND l.source_type = 'service_order_return'
     AND l.source_id = NEW.reverses_return_id
     AND s.status = 'fechado'
     AND (
       s.accounts_payable_id IS NULL
       OR (COALESCE(ap.amount_paid, 0) = 0
           AND lower(btrim(COALESCE(ap.status, ''))) NOT IN ('paid', 'pago', 'quitado'))
     )
   ORDER BY s.closed_at DESC
   LIMIT 1;
  IF v_number IS NOT NULL THEN
    RAISE EXCEPTION 'Este retorno está no fechamento % (ainda não pago). Cancele o fechamento antes de estornar.', v_number
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.tg_block_reversal_in_open_settlement() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_block_reversal_in_open_settlement ON public.service_order_returns;
CREATE TRIGGER trg_block_reversal_in_open_settlement
  BEFORE INSERT ON public.service_order_returns
  FOR EACH ROW EXECUTE FUNCTION public.tg_block_reversal_in_open_settlement();
