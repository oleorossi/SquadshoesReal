-- Ateliê · Com prestadores: ver e ajustar o saldo que está com cada prestador.
--
-- RASCUNHO PARA REVISÃO — NÃO APLICAR sem a autorização do Leonardo.
--
-- O que muda:
--  1. tg_lock_service_order_terms_after_dispatch aceita um marcador de transação
--     (app.atelier_ajuste_parte) só para mudar quantidade/valor; prestador, setor
--     e preço seguem congelados. Hoje, com remessa feita, nem a RPC existente
--     redistribute_service_order consegue mexer na OS (testado com rollback).
--  2. atelier_post_receipt_return e a trava de atelier_job_receipts aceitam recibo só
--     de perda/defeito (cancelar saldo).
--  3. tg_apply_service_order_return deixa de contar devolução sem produção como
--     par bom (a view v_service_order_balance já não contava).
--  4. Tabela de histórico atelier_part_adjustments (imutável, com motivo).
--  5. atelier_os_financeiro / atelier_recibo_financeiro (leitura): o que a OS já
--     tem de título aberto, pago ou em fechamento, e o que acontece com cada recibo.
--  6. list_atelier_saldo_prestador (leitura) e atelier_ajustar_parte (5 ajustes:
--     devolução parcial, transferência, corrigir envio, cancelar saldo e desfazer
--     devolução). Cada ajuste, na MESMA transação: ajusta a OS (quantidade, valor,
--     evento 'quantity_adjusted' = revisão para reimprimir), recalcula o financeiro
--     do prestador (título em aberto ajustado pela tarifa; título pago ou fechado
--     nunca é alterado: vira débito/crédito no próximo fechamento), move saldo e
--     grava o histórico + auditoria.
--  7. Transferência usa a TARIFA DO PRESTADOR DE DESTINO (atelier_destino_preco).
--     Sem tarifa cadastrada, a tela pede o R$/par (origem 'manual'); nunca usa o
--     da origem em silêncio. redistribute_service_order aceita unit_price no movimento.
--  8. Cancelar saldo (perda/refugo): os pares VOLTAM para "a enviar" (mesmo
--     movimento do corrigir envio) e geram débito no próximo fechamento
--     (atelier_perda_debito, base parametrizável atelier_perda_debito_base, padrão
--     custo_kit). contractor_settlement_candidates lê o débito congelado no ajuste.
--  9. atelier_ajuste_previa (somente leitura): o "antes → depois" mostrado antes de
--     confirmar, com a mesma conta da gravação.
-- 10. OS concluída ou cancelada: ajuste travado (mensagem clara).

-- 1) congelamento de termos da OS, com exceção controlada
CREATE OR REPLACE FUNCTION public.tg_lock_service_order_terms_after_dispatch()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.role() = 'service_role' THEN RETURN NEW; END IF;
  -- Ajuste de saldo com prestador: só a RPC atelier_ajustar_parte carrega este
  -- marcador (vale só nesta transação). Preço e prestador continuam congelados.
  IF COALESCE(current_setting('app.atelier_ajuste_parte', true), '')
       = 'x:' || pg_current_xact_id()::text
     AND NEW.contractor_id IS NOT DISTINCT FROM OLD.contractor_id
     AND NEW.target_sector IS NOT DISTINCT FROM OLD.target_sector
     AND NEW.unit_price IS NOT DISTINCT FROM OLD.unit_price THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.service_order_dispatches WHERE service_order_id = NEW.id
  ) AND (
    NEW.contractor_id IS DISTINCT FROM OLD.contractor_id
    OR NEW.target_sector IS DISTINCT FROM OLD.target_sector
    OR NEW.unit_price IS DISTINCT FROM OLD.unit_price
    OR NEW.total_value IS DISTINCT FROM OLD.total_value
    OR NEW.quantity IS DISTINCT FROM OLD.quantity
  ) THEN
    RAISE EXCEPTION
      'A OS já possui remessa. Prestador, setor, quantidade e valores ficam congelados; cancele e reemita para alterar o contrato.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;

-- 3) devolução sem produção não conta como par bom
CREATE OR REPLACE FUNCTION public.tg_apply_service_order_return()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_os_id uuid := COALESCE(NEW.service_order_id, OLD.service_order_id);
  v_so public.service_orders%ROWTYPE;
  v_good bigint := 0;
  v_defect bigint := 0;
  v_loss bigint := 0;
  v_scrapped bigint := 0;
  v_explicit_dispatch bigint := 0;
  v_gross_dispatch bigint := 0;
  v_rework_credit bigint := 0;
  v_rework_to_dispatch bigint := 0;
  v_last timestamptz;
BEGIN
  IF v_os_id IS NULL THEN RETURN COALESCE(NEW, OLD); END IF;

  SELECT * INTO v_so FROM public.service_orders WHERE id = v_os_id;
  IF NOT FOUND THEN RETURN COALESCE(NEW, OLD); END IF;

  SELECT
    COALESCE(sum(CASE WHEN r.reverses_return_id IS NOT NULL THEN -r.qty_good WHEN r.adjustment_kind IN ('scrap', 'unproduced_return') THEN 0 ELSE r.qty_good END), 0)::bigint,
    COALESCE(sum(CASE WHEN r.reverses_return_id IS NOT NULL THEN -r.qty_defect WHEN r.adjustment_kind IN ('scrap', 'unproduced_return') THEN 0 ELSE r.qty_defect END), 0)::bigint,
    COALESCE(sum(CASE WHEN r.reverses_return_id IS NOT NULL THEN -r.qty_loss WHEN r.adjustment_kind IN ('scrap', 'unproduced_return') THEN 0 ELSE r.qty_loss END), 0)::bigint,
    COALESCE(sum(CASE WHEN r.reverses_return_id IS NOT NULL THEN -r.qty_defect_scrapped ELSE r.qty_defect_scrapped END), 0)::bigint,
    max(r.returned_at)
  INTO v_good, v_defect, v_loss, v_scrapped, v_last
  FROM public.service_order_returns r
  WHERE r.service_order_id = v_os_id;

  SELECT COALESCE(sum(d.qty_dispatched), 0)::bigint
    INTO v_explicit_dispatch
    FROM public.service_order_dispatches d
   WHERE d.service_order_id = v_os_id;

  v_gross_dispatch := CASE
    WHEN COALESCE(v_so.dispatch_tracked, false) THEN v_explicit_dispatch
    ELSE v_so.quantity::bigint + v_explicit_dispatch
  END;
  v_rework_credit := GREATEST(0::bigint, v_defect - v_scrapped);
  v_rework_to_dispatch := GREATEST(
    0::bigint,
    v_so.quantity::bigint + v_rework_credit - v_gross_dispatch
  );

  IF v_so.quantity > 0
     AND NOT COALESCE(v_so.accepting_shipments, false)
     AND v_good + v_loss + v_scrapped >= v_so.quantity
     AND v_rework_to_dispatch = 0 THEN
    UPDATE public.service_orders
       SET status = 'Concluído', delivered_at = v_last, updated_at = now()
     WHERE id = v_os_id
       AND public.normalize_service_order_status(status) NOT IN ('Concluído', 'Cancelado');
  ELSE
    UPDATE public.service_orders
       SET status = 'Em Andamento', updated_at = now()
     WHERE id = v_os_id
       AND public.normalize_service_order_status(status) NOT IN ('Concluído', 'Cancelado')
       AND status IS DISTINCT FROM 'Em Andamento';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$function$;

-- ---------------------------------------------------------------------------
-- Histórico imutável dos ajustes de saldo com prestador.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.atelier_part_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid DEFAULT auth.uid(),
  kind text NOT NULL CHECK (kind IN ('reduzir_envio', 'receber_parcial', 'transferir', 'cancelar_saldo', 'estornar_devolucao')),
  part_id uuid,
  job_id uuid,
  service_order_id uuid,
  order_number text,
  contractor_id uuid,
  target_contractor_id uuid,
  pairs integer NOT NULL CHECK (pairs > 0),
  defect_pairs integer NOT NULL DEFAULT 0 CHECK (defect_pairs >= 0),
  grade jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  before_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  after_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  receipt_id uuid,
  return_id uuid,
  os_revision integer,
  financial jsonb NOT NULL DEFAULT '{}'::jsonb
);
COMMENT ON TABLE public.atelier_part_adjustments IS
  'Ajustes de saldo com prestador (Ateliê): quem, quando, por quê, antes e depois. Só a RPC atelier_ajustar_parte grava; não se edita nem se apaga.';
CREATE INDEX IF NOT EXISTS idx_atelier_part_adjustments_part ON public.atelier_part_adjustments (part_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_atelier_part_adjustments_os ON public.atelier_part_adjustments (service_order_id);
CREATE INDEX IF NOT EXISTS idx_atelier_part_adjustments_contractor ON public.atelier_part_adjustments (contractor_id, created_at DESC);

ALTER TABLE public.atelier_part_adjustments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.atelier_part_adjustments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.atelier_part_adjustments TO authenticated;
GRANT ALL ON public.atelier_part_adjustments TO service_role;
DROP POLICY IF EXISTS atelier_part_adjustments_select ON public.atelier_part_adjustments;
CREATE POLICY atelier_part_adjustments_select ON public.atelier_part_adjustments
  FOR SELECT TO authenticated USING (public.is_approved_user());

CREATE OR REPLACE FUNCTION public.tg_atelier_part_adjustment_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.role() = 'service_role' THEN RETURN COALESCE(NEW, OLD); END IF;
  RAISE EXCEPTION 'O histórico de ajustes é imutável. Registre um novo ajuste em vez de editar.'
    USING ERRCODE = 'check_violation';
END;
$function$;
DROP TRIGGER IF EXISTS trg_atelier_part_adjustment_immutable ON public.atelier_part_adjustments;
CREATE TRIGGER trg_atelier_part_adjustment_immutable
  BEFORE UPDATE OR DELETE ON public.atelier_part_adjustments
  FOR EACH ROW EXECUTE FUNCTION public.tg_atelier_part_adjustment_immutable();

SELECT public.aplicar_bloqueio_operador_corte();


-- ---------------------------------------------------------------------------
-- Financeiro da OS e do recibo, só leitura (usado na prévia e no ajuste).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.atelier_os_financeiro(p_os uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH so AS (
    SELECT id, COALESCE(quantity, 0) AS quantity, COALESCE(total_value, 0) AS total_value, COALESCE(unit_price, 0) AS unit_price
      FROM public.service_orders WHERE id = p_os
  ),
  titles AS (
    SELECT ap.id, ap.amount, COALESCE(ap.amount_paid, 0) AS paid,
           lower(btrim(ap.status)) AS status, ap.reference_type, ap.reference_id
      FROM public.accounts_payable ap
     WHERE (ap.reference_type = 'service_order' AND ap.reference_id = p_os)
        OR (ap.reference_type = 'service_order_return' AND ap.reference_id IN (
              SELECT r.id FROM public.service_order_returns r WHERE r.service_order_id = p_os))
  )
  SELECT jsonb_build_object(
    'quantity', (SELECT quantity FROM so),
    'unit_price', (SELECT unit_price FROM so),
    'value', (SELECT total_value FROM so),
    -- pares bons já viraram título (um por conferência)
    'titled', COALESCE((SELECT SUM(amount) FROM titles WHERE reference_type = 'service_order_return' AND status NOT IN ('cancelled', 'cancelado')), 0),
    'pending', COALESCE((SELECT SUM(amount - paid) FROM titles WHERE status IN ('pending', 'pendente', 'open', 'aberto')), 0),
    'pending_titles', (SELECT COUNT(*) FROM titles WHERE status IN ('pending', 'pendente', 'open', 'aberto')),
    'pending_os_level', COALESCE((SELECT SUM(amount - paid) FROM titles WHERE reference_type = 'service_order' AND status IN ('pending', 'pendente', 'open', 'aberto')), 0),
    'paid', COALESCE((SELECT SUM(paid) FROM titles), 0),
    'closed_titles', (
      SELECT COUNT(DISTINCT l.source_id)
        FROM public.contractor_settlement_lines l
        JOIN public.contractor_settlements st ON st.id = l.settlement_id AND st.status = 'fechado'
       WHERE l.active AND l.source_type = 'service_order_return'
         AND l.source_id IN (SELECT r.id FROM public.service_order_returns r WHERE r.service_order_id = p_os))
  );
$function$;
REVOKE ALL ON FUNCTION public.atelier_os_financeiro(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atelier_os_financeiro(uuid) TO authenticated, service_role;

-- Título de um recibo: se já foi pago/fechado, o estorno vira débito no próximo fechamento.
CREATE OR REPLACE FUNCTION public.atelier_recibo_financeiro(p_receipt uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'amount', COALESCE(ap.amount, 0),
    'status', COALESCE(lower(btrim(ap.status)), 'sem_titulo'),
    'paid', COALESCE(ap.amount_paid, 0),
    'settlement', st.settlement_number,
    'settlement_paid', COALESCE(sap.amount_paid, 0) > 0 OR lower(btrim(COALESCE(sap.status, ''))) IN ('paid', 'pago', 'quitado'),
    'mode', CASE
      WHEN ap.id IS NULL THEN 'sem_titulo'
      WHEN st.id IS NULL AND COALESCE(ap.amount_paid, 0) = 0 AND lower(btrim(ap.status)) IN ('pending', 'pendente', 'open', 'aberto') THEN 'cancela_titulo'
      WHEN st.id IS NOT NULL AND NOT (COALESCE(sap.amount_paid, 0) > 0 OR lower(btrim(COALESCE(sap.status, ''))) IN ('paid', 'pago', 'quitado')) THEN 'bloqueia_fechamento'
      ELSE 'debito_proximo_fechamento'
    END)
  FROM public.service_order_returns r
  LEFT JOIN public.accounts_payable ap ON ap.reference_type = 'service_order_return' AND ap.reference_id = r.id
  LEFT JOIN public.contractor_settlement_lines l ON l.active AND l.source_type = 'service_order_return' AND l.source_id = r.id AND l.line_kind = 'servico'
  LEFT JOIN public.contractor_settlements st ON st.id = l.settlement_id AND st.status = 'fechado'
  LEFT JOIN public.accounts_payable sap ON sap.id = st.accounts_payable_id
  WHERE r.atelier_job_receipt_id = p_receipt
  LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public.atelier_recibo_financeiro(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atelier_recibo_financeiro(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Leitura: o que está com cada prestador (uma linha por envio/parte).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_atelier_saldo_prestador(p_include_closed boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Usuário não aprovado' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(row_json ORDER BY contractor_name, sent_at DESC NULLS LAST)
    FROM (
      SELECT
        COALESCE(NULLIF(c.trade_name, ''), c.name) AS contractor_name,
        p.sent_at,
        jsonb_build_object(
          'part_id', p.id,
          'job_id', p.job_id,
          'contractor_id', p.contractor_id,
          'contractor_name', COALESCE(NULLIF(c.trade_name, ''), c.name),
          'service_order_id', so.id,
          'order_number', so.order_number,
          'os_status', so.status,
          'sale_order_number', s.order_number,
          'reference_code', j.reference_code,
          'color', j.color,
          'sector', j.sector,
          'technical_sheet_id', j.technical_sheet_id,
          'sent_at', p.sent_at,
          'return_on', p.return_on,
          'pairs', p.pairs,
          'received_pairs', COALESCE(p.received_pairs, 0),
          'grade', COALESCE(p.grade, '{}'::jsonb),
          'unit_price', p.unit_price,
          'os_quantity', so.quantity,
          'os_total_value', so.total_value,
          'os_revision', (SELECT COUNT(*) FROM public.service_order_events ev WHERE ev.service_order_id = so.id AND ev.event_type = 'quantity_adjusted'),
          'receipt_list', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('id', r.id, 'pairs', r.pairs, 'defect', COALESCE(r.qty_defect, 0),
                     'loss', COALESCE(r.qty_loss, 0), 'created_at', r.created_at, 'note', r.note,
                     'fin', public.atelier_recibo_financeiro(r.id)) ORDER BY r.created_at DESC)
              FROM public.atelier_job_receipts r
             WHERE r.part_id = p.id AND r.reversed_at IS NULL AND r.rework_resolution_id IS NULL), '[]'::jsonb),
          'receipts', (
            SELECT jsonb_build_object(
              'good', COALESCE(SUM(r.pairs), 0),
              'defect', COALESCE(SUM(r.qty_defect), 0),
              'loss', COALESCE(SUM(r.qty_loss), 0))
              FROM public.atelier_job_receipts r
             WHERE r.part_id = p.id AND r.reversed_at IS NULL AND r.rework_resolution_id IS NULL),
          -- grade que já voltou/fechou por ajuste (recibo antigo não guarda tamanho)
          'adjusted_closed_grade', COALESCE((
            SELECT jsonb_object_agg(g.key, g.total)
              FROM (
                SELECT e.key, SUM(e.value::int) AS total
                  FROM public.atelier_part_adjustments a
                  CROSS JOIN LATERAL jsonb_each_text(a.grade) e
                 WHERE a.part_id = p.id AND a.kind = 'receber_parcial'
                 GROUP BY e.key) g), '{}'::jsonb),
          'adjusted_closed_pairs', COALESCE((
            SELECT SUM(a.pairs) FROM public.atelier_part_adjustments a
             WHERE a.part_id = p.id AND a.kind = 'receber_parcial'), 0),
          'history', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                     'id', a.id, 'created_at', a.created_at, 'kind', a.kind, 'pairs', a.pairs,
                     'grade', a.grade, 'reason', a.reason, 'created_by', a.created_by,
                     'target_contractor_id', a.target_contractor_id,
                     'loss_debit', a.financial -> 'loss_debit', 'dest', a.financial -> 'destino') ORDER BY a.created_at DESC)
              FROM (SELECT * FROM public.atelier_part_adjustments x
                     WHERE x.part_id = p.id ORDER BY x.created_at DESC LIMIT 10) a), '[]'::jsonb)
        ) AS row_json
      FROM public.atelier_job_parts p
      JOIN public.cabedal_prep_jobs j ON j.id = p.job_id
      LEFT JOIN public.contractors c ON c.id = p.contractor_id
      LEFT JOIN public.service_orders so ON so.id = p.service_order_id
      LEFT JOIN public.sale_orders s ON s.id = j.sale_order_id
      WHERE p.execution_mode = 'contractor'
        AND p.sent_at IS NOT NULL
        AND j.sector IN ('costura_cabedal', 'aviamento')
        AND (p_include_closed OR COALESCE(p.received_pairs, 0) + 1e-9 < p.pairs)
    ) t
  ), '[]'::jsonb);
END;
$function$;
REVOKE ALL ON FUNCTION public.list_atelier_saldo_prestador(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_atelier_saldo_prestador(boolean) TO authenticated, service_role;


-- ---------------------------------------------------------------------------
-- Preço da OS de destino na transferência: tarifa do PRESTADOR DE DESTINO.
--   1. OS do destino já aberta no mesmo pedido → o contrato dela (preço congelado);
--   2. tarifa própria dele: da referência (contractor_reference_rates) ou do setor
--      (contractor_service_rates), via atelier_suggested_pair_price;
--   3. sem tarifa → precisa_preco = true: a tela pede o R$/par (origem 'manual').
-- Nunca usa o R$/par da origem por conta própria.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.atelier_destino_preco(
  p_part_id uuid,
  p_target uuid,
  p_typed numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_part public.atelier_job_parts%ROWTYPE;
  v_so public.service_orders%ROWTYPE;
  v_tgt public.service_orders%ROWTYPE;
  v_job public.cabedal_prep_jobs%ROWTYPE;
  v_name text;
  v_price numeric;
  v_src text;
BEGIN
  SELECT * INTO v_part FROM public.atelier_job_parts WHERE id = p_part_id;
  SELECT * INTO v_so FROM public.service_orders WHERE id = v_part.service_order_id;
  SELECT * INTO v_job FROM public.cabedal_prep_jobs WHERE id = v_part.job_id;
  SELECT COALESCE(NULLIF(trade_name, ''), name) INTO v_name FROM public.contractors WHERE id = p_target;
  IF v_so.sale_order_id IS NOT NULL THEN
    SELECT * INTO v_tgt FROM public.service_orders
     WHERE id <> v_so.id AND dispatch_tracked AND accepting_shipments
       AND public.normalize_service_order_status(status) NOT IN ('Concluído', 'Cancelado')
       AND sale_order_id IS NOT DISTINCT FROM v_so.sale_order_id
       AND contractor_id = p_target AND NOT COALESCE(internal_execution, false)
     ORDER BY created_at, id LIMIT 1;
  END IF;
  IF v_tgt.id IS NOT NULL AND COALESCE(v_tgt.unit_price, 0) > 0 THEN
    v_price := v_tgt.unit_price;
    v_src := 'os_destino';
  ELSE
    SELECT s.price, s.source INTO v_price, v_src
      FROM public.atelier_suggested_pair_price(p_target, v_job.sector, v_job.technical_sheet_id, CURRENT_DATE) s
     WHERE s.source IN ('referencia', 'setor') AND s.price > 0
     LIMIT 1;
    IF v_price IS NULL AND COALESCE(p_typed, 0) > 0 THEN
      v_price := round(p_typed, 2);
      v_src := 'manual';
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'contractor_name', v_name,
    'target_os_id', v_tgt.id,
    'order_number', v_tgt.order_number,
    'nova_os', v_tgt.id IS NULL,
    'qty_before', COALESCE(v_tgt.quantity, 0),
    'value_before', COALESCE(v_tgt.total_value, 0),
    'unit_price', v_price,
    'price_source', v_src,
    'precisa_preco', v_price IS NULL,
    'source_unit_price', v_so.unit_price,
    'sector', v_job.sector,
    'reference_code', v_job.reference_code);
END;
$function$;
REVOKE ALL ON FUNCTION public.atelier_destino_preco(uuid, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atelier_destino_preco(uuid, uuid, numeric) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Débito do par perdido/refugado no fechamento do prestador.
-- Base parametrizável em system_settings.atelier_perda_debito_base:
--   'custo_kit' (padrão) → custo do material/kit do par: o prejuízo real da fábrica.
--                          A tarifa não é prejuízo: par perdido já não gera título.
--   'tarifa_servico'      → R$/par do serviço da OS.
--   'custo_kit_mais_tarifa'.
-- Custo do kit: contractors.loss_material_cost_per_pair (regras do Fechamento);
-- sem cadastro, a tela pede o valor (origem 'manual'). Respeita loss_discount_enabled
-- e loss_discount_material do prestador. Nada altera título pago: o débito entra
-- como linha 'perda' no próximo fechamento (contractor_settlement_candidates).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.atelier_perda_debito(
  p_part_id uuid,
  p_pairs integer,
  p_typed numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_part public.atelier_job_parts%ROWTYPE;
  v_so public.service_orders%ROWTYPE;
  v_c public.contractors%ROWTYPE;
  v_base text;
  v_tarifa numeric;
  v_kit numeric;
  v_kit_src text;
  v_srv numeric := 0;
  v_mat numeric := 0;
  v_n integer := GREATEST(COALESCE(p_pairs, 0), 0);
BEGIN
  SELECT * INTO v_part FROM public.atelier_job_parts WHERE id = p_part_id;
  SELECT * INTO v_so FROM public.service_orders WHERE id = v_part.service_order_id;
  SELECT * INTO v_c FROM public.contractors WHERE id = v_part.contractor_id;
  SELECT value #>> '{}' INTO v_base FROM public.system_settings WHERE key = 'atelier_perda_debito_base';
  IF v_base IS NULL OR v_base NOT IN ('custo_kit', 'tarifa_servico', 'custo_kit_mais_tarifa') THEN
    v_base := 'custo_kit';
  END IF;
  v_tarifa := COALESCE(v_part.unit_price, v_so.unit_price, 0);

  IF NOT COALESCE(v_c.loss_discount_enabled, true) THEN
    RETURN jsonb_build_object('enabled', false, 'base', v_base, 'pairs', v_n, 'per_pair', 0,
      'service_per_pair', 0, 'kit_per_pair', 0, 'amount', 0, 'source', 'sem_desconto',
      'precisa_valor', false, 'nota', 'Este prestador está sem desconto de perda nas regras do Fechamento.');
  END IF;

  IF v_base IN ('custo_kit', 'custo_kit_mais_tarifa') AND COALESCE(v_c.loss_discount_material, true) THEN
    IF COALESCE(v_c.loss_material_cost_per_pair, 0) > 0 THEN
      v_kit := v_c.loss_material_cost_per_pair;
      v_kit_src := 'custo_kit_cadastro';
    ELSIF COALESCE(p_typed, 0) > 0 THEN
      v_kit := round(p_typed, 2);
      v_kit_src := 'manual';
    END IF;
    v_mat := COALESCE(v_kit, 0);
  END IF;
  IF v_base IN ('tarifa_servico', 'custo_kit_mais_tarifa') THEN
    v_srv := v_tarifa;
  END IF;

  RETURN jsonb_build_object(
    'enabled', true,
    'base', v_base,
    'pairs', v_n,
    'service_per_pair', v_srv,
    'kit_per_pair', v_mat,
    'per_pair', v_srv + v_mat,
    'amount', round(v_n * (v_srv + v_mat), 2),
    'source', CASE WHEN v_base = 'tarifa_servico' THEN 'tarifa_servico'
                   WHEN NOT COALESCE(v_c.loss_discount_material, true) THEN 'sem_desconto_material'
                   ELSE COALESCE(v_kit_src, 'sem_custo') END,
    'precisa_valor', v_base IN ('custo_kit', 'custo_kit_mais_tarifa')
                     AND COALESCE(v_c.loss_discount_material, true) AND v_kit IS NULL,
    'nota', NULL);
END;
$function$;
REVOKE ALL ON FUNCTION public.atelier_perda_debito(uuid, integer, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atelier_perda_debito(uuid, integer, numeric) TO authenticated, service_role;


-- ---------------------------------------------------------------------------
-- Fechamento: o débito da perda lançada no ajuste entra como linha 'perda'.
-- ---------------------------------------------------------------------------
ALTER TABLE public.contractor_settlement_lines DROP CONSTRAINT IF EXISTS contractor_settlement_lines_source_type_check;
ALTER TABLE public.contractor_settlement_lines
  ADD CONSTRAINT contractor_settlement_lines_source_type_check
  CHECK (source_type = ANY (ARRAY['service_order_return'::text, 'service_order'::text, 'manual'::text, 'atelier_part_adjustment'::text]));

CREATE OR REPLACE FUNCTION public.contractor_settlement_candidates(p_contractor_id uuid, p_period_start date, p_period_end date)
 RETURNS TABLE(line_kind text, source_type text, source_id uuid, service_order_id uuid, os_number text, line_date date, description text, quantity numeric, unit_price numeric, material_per_pair numeric, service_amount numeric, material_amount numeric, amount numeric, replaced_payable_id uuid, previous_period boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  -- Perda/refugo lançada no ajuste de saldo do Ateliê (cancelar saldo): débito
  -- calculado e congelado no ajuste (atelier_part_adjustments.financial.loss_debit).
  perda_ajuste AS (
    SELECT 'perda'::text, 'atelier_part_adjustment'::text, a.id, a.service_order_id, a.order_number,
           (a.created_at AT TIME ZONE 'America/Sao_Paulo')::date,
           'Perda/refugo no ateliê · ' || a.pairs || ' pares · ' || a.reason,
           a.pairs::numeric,
           COALESCE((a.financial -> 'loss_debit' ->> 'service_per_pair')::numeric, 0),
           COALESCE((a.financial -> 'loss_debit' ->> 'kit_per_pair')::numeric, 0),
           round(a.pairs * COALESCE((a.financial -> 'loss_debit' ->> 'service_per_pair')::numeric, 0), 2),
           round(a.pairs * COALESCE((a.financial -> 'loss_debit' ->> 'kit_per_pair')::numeric, 0), 2),
           -COALESCE((a.financial -> 'loss_debit' ->> 'amount')::numeric, 0),
           NULL::uuid,
           (a.created_at AT TIME ZONE 'America/Sao_Paulo')::date < p_period_start
      FROM public.atelier_part_adjustments a
     WHERE a.kind = 'cancelar_saldo'
       AND a.contractor_id = p_contractor_id
       AND COALESCE((a.financial -> 'loss_debit' ->> 'amount')::numeric, 0) > 0
       AND (a.created_at AT TIME ZONE 'America/Sao_Paulo')::date <= p_period_end
  ),
  allc (line_kind, source_type, source_id, service_order_id, os_number, line_date, description,
        quantity, unit_price, material_per_pair, service_amount, material_amount, amount,
        replaced_payable_id, previous_period) AS (
    SELECT * FROM servico_ret
    UNION ALL SELECT * FROM servico_os
    UNION ALL SELECT * FROM perda
    UNION ALL SELECT * FROM estorno
    UNION ALL SELECT * FROM perda_ajuste
  )
  SELECT a.*
    FROM allc a
   WHERE EXISTS (SELECT 1 FROM c)
     AND NOT EXISTS (
       SELECT 1 FROM public.contractor_settlement_lines l
        WHERE l.active AND l.line_kind = a.line_kind
          AND l.source_type = a.source_type AND l.source_id = a.source_id
     );
$function$;

-- ---------------------------------------------------------------------------
-- Transferência: redistribute_service_order aceita o preço do destino no movimento
-- ('unit_price' + 'price_source'). OS do destino já aberta mantém o contrato dela.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.redistribute_service_order(p_source uuid, p_reason text, p_take jsonb, p_moves jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_so public.service_orders%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_take jsonb;
  v_sum jsonb := '{}'::jsonb;
  v_move jsonb;
  v_key text;
  v_qty int;
  v_explicit bigint;
  v_physical bigint;
  v_gross bigint;
  v_unsent int;
  v_street int;
  v_take_pairs int;
  v_from_unsent int;
  v_from_street int;
  v_planned jsonb;
  v_movable jsonb;
  v_split jsonb;
  v_street_grade jsonb;
  v_unsent_grade jsonb;
  v_part public.atelier_job_parts%ROWTYPE;
  v_pulled jsonb;
  v_new_grade jsonb;
  v_new_pairs int;
  v_pool jsonb := '[]'::jsonb;
  v_return_id uuid;
  v_payable numeric := 0;
  v_left_street int;
  v_dest_grade jsonb;
  v_dest_pairs int;
  v_dest_street int;
  v_dest_split jsonb;
  v_target uuid;
  v_target_number text;
  v_internal boolean;
  v_contractor uuid;
  v_name text;
  v_alloc jsonb;
  v_piece jsonb;
  v_job uuid;
  v_part_id uuid;
  v_part_sent int;
  v_header_dispatch int;
  v_price numeric;
  v_due date;
  v_cap numeric;
  v_offset int;
  v_sheet uuid;
  v_sector text;
  v_alerts jsonb := '[]'::jsonb;
  v_moves_out jsonb := '[]'::jsonb;
  v_week int;
  v_open int;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Sem permissão para redistribuir' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_reason) < 3 THEN
    RAISE EXCEPTION 'Diga o motivo da redistribuição' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_take) IS DISTINCT FROM 'object' OR jsonb_typeof(p_moves) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'A redistribuição precisa da grade e dos destinos' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_each_text(p_take) g
     WHERE (g.key <> 'pares' AND g.key !~ '^[0-9]+(/[0-9]+)?$')
        OR g.value !~ '^[0-9]+$'
  ) THEN
    RAISE EXCEPTION 'A grade só aceita pares inteiros, sem fração e sem negativo' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_so FROM public.service_orders WHERE id = p_source FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ordem de serviço não encontrada' USING ERRCODE = '22023';
  END IF;
  IF public.normalize_service_order_status(v_so.status) IN ('Concluído', 'Cancelado') THEN
    RAISE EXCEPTION 'OS % já está encerrada', COALESCE(v_so.order_number, v_so.id::text) USING ERRCODE = '22023';
  END IF;

  v_take := public.os_grade_clean(p_take);
  v_take_pairs := public.os_grade_total(v_take);
  IF v_take_pairs <= 0 THEN
    RAISE EXCEPTION 'Informe ao menos 1 par para sair desta OS' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_moves) = 0 THEN
    RAISE EXCEPTION 'Inclua ao menos um destino' USING ERRCODE = '22023';
  END IF;

  FOR v_move IN SELECT value FROM jsonb_array_elements(p_moves) LOOP
    IF EXISTS (
      SELECT 1 FROM jsonb_each_text(COALESCE(v_move -> 'grade', '{}'::jsonb)) g
       WHERE (g.key <> 'pares' AND g.key !~ '^[0-9]+(/[0-9]+)?$')
          OR g.value !~ '^[0-9]+$'
    ) THEN
      RAISE EXCEPTION 'A grade só aceita pares inteiros, sem fração e sem negativo' USING ERRCODE = '22023';
    END IF;
    v_internal := COALESCE((v_move ->> 'internal')::boolean, false);
    v_contractor := NULLIF(v_move ->> 'contractor_id', '')::uuid;
    IF v_internal AND v_contractor IS NOT NULL THEN
      RAISE EXCEPTION 'Produção interna não leva prestador' USING ERRCODE = '22023';
    END IF;
    IF NOT v_internal AND v_contractor IS NULL THEN
      RAISE EXCEPTION 'Escolha o prestador de destino' USING ERRCODE = '22023';
    END IF;
    IF NOT v_internal AND v_contractor = v_so.contractor_id AND NOT COALESCE(v_so.internal_execution, false) THEN
      RAISE EXCEPTION 'O destino é o mesmo prestador da OS' USING ERRCODE = '22023';
    END IF;
    IF v_internal AND COALESCE(v_so.internal_execution, false) THEN
      RAISE EXCEPTION 'O destino é a mesma produção interna' USING ERRCODE = '22023';
    END IF;
    IF public.os_grade_total(v_move -> 'grade') <= 0 THEN
      RAISE EXCEPTION 'Cada destino precisa de ao menos 1 par' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  v_sum := '{}'::jsonb;
  FOR v_move IN SELECT value FROM jsonb_array_elements(p_moves) LOOP
    FOR v_key, v_qty IN
      SELECT g.key, g.value::int FROM jsonb_each_text(public.os_grade_clean(v_move -> 'grade')) g
    LOOP
      v_sum := jsonb_set(
        v_sum,
        ARRAY[v_key],
        to_jsonb(COALESCE((v_sum ->> v_key)::int, 0) + v_qty),
        true
      );
    END LOOP;
  END LOOP;
  IF public.os_grade_clean(v_sum) IS DISTINCT FROM v_take THEN
    RAISE EXCEPTION 'A soma dos destinos não fecha o total que sai da OS' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(sum(d.qty_dispatched), 0) INTO v_explicit
    FROM public.service_order_dispatches d
   WHERE d.service_order_id = v_so.id;
  SELECT COALESCE(sum(
    public.service_order_return_physical_sign(r.adjustment_kind, r.reverses_return_id)
    * (r.qty_good + r.qty_defect + r.qty_loss)
  ), 0) INTO v_physical
    FROM public.service_order_returns r
   WHERE r.service_order_id = v_so.id;

  v_gross := CASE
    WHEN COALESCE(v_so.dispatch_tracked, false) THEN v_explicit
    ELSE v_so.quantity::bigint + v_explicit
  END;
  v_unsent := CASE
    WHEN COALESCE(v_so.dispatch_tracked, false) THEN GREATEST(0, v_so.quantity - v_explicit)::int
    ELSE 0
  END;
  v_street := GREATEST(0, v_gross - v_physical)::int;
  IF v_take_pairs > v_unsent + v_street THEN
    RAISE EXCEPTION 'Só dá para mover % pares. O restante já voltou como produção', v_unsent + v_street
      USING ERRCODE = '22023';
  END IF;

  SELECT CASE
    WHEN public.os_grade_total(g.grade) > 0 THEN g.grade
    ELSE jsonb_build_object('pares', v_so.quantity)
  END
    INTO v_planned
    FROM (
      SELECT COALESCE(jsonb_object_agg(s.key, s.qty), '{}'::jsonb) AS grade
        FROM (
          SELECT e.key, sum(e.value::int)::int AS qty
            FROM public.atelier_job_parts p
            CROSS JOIN LATERAL jsonb_each_text(public.os_grade_clean(p.grade)) e
           WHERE p.service_order_id = v_so.id
           GROUP BY e.key
        ) s
    ) g;
  v_movable := public.os_shrink_grade(
    v_planned,
    GREATEST(0, public.os_grade_total(v_planned) - (v_unsent + v_street))
  );
  FOR v_key, v_qty IN SELECT e.key, e.value::int FROM jsonb_each_text(v_take) e LOOP
    IF v_qty > COALESCE((v_movable ->> v_key)::int, 0) THEN
      RAISE EXCEPTION 'O tamanho % passa do saldo: % de %',
        CASE WHEN v_key = 'pares' THEN 'pares' ELSE v_key END,
        v_qty,
        COALESCE((v_movable ->> v_key)::int, 0)
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  v_from_unsent := LEAST(v_unsent, v_take_pairs);
  v_from_street := v_take_pairs - v_from_unsent;
  v_split := public.os_split_grade_front(v_take, v_from_street);
  v_street_grade := v_split -> 'front';
  v_unsent_grade := v_split -> 'rest';

  FOR v_part IN
    SELECT * FROM public.atelier_job_parts
     WHERE service_order_id = v_so.id
       AND sent_at IS NOT NULL
     ORDER BY created_at, id
     FOR UPDATE
  LOOP
    v_pulled := public.os_pull_grade(v_part.grade, v_street_grade);
    IF public.os_grade_total(v_pulled -> 'taken') <= 0 THEN
      CONTINUE;
    END IF;
    v_street_grade := v_pulled -> 'need';
    v_new_grade := v_pulled -> 'have';
    v_new_pairs := public.os_grade_total(v_new_grade);
    IF v_new_pairs < ceil(COALESCE(v_part.received_pairs, 0))::int THEN
      RAISE EXCEPTION 'A grade inclui pares que já voltaram como produção' USING ERRCODE = '22023';
    END IF;
    IF v_new_pairs = 0 AND COALESCE(v_part.received_pairs, 0) = 0 THEN
      UPDATE public.service_order_items
         SET line_status = 'Cancelado', quantity = 0, total_value = 0, updated_at = now()
       WHERE atelier_part_id = v_part.id;
      DELETE FROM public.atelier_job_parts WHERE id = v_part.id;
    ELSE
      UPDATE public.atelier_job_parts
         SET grade = v_new_grade,
             pairs = v_new_pairs,
             updated_at = now()
       WHERE id = v_part.id;
      UPDATE public.service_order_items
         SET quantity = v_new_pairs,
             total_value = round(v_new_pairs * COALESCE(unit_price, 0), 2),
             updated_at = now()
       WHERE atelier_part_id = v_part.id;
    END IF;
    v_pool := v_pool || jsonb_build_array(jsonb_build_object(
      'job_id', to_jsonb(v_part.job_id),
      'grade', v_pulled -> 'taken',
      'sent', true,
      'unit_price', COALESCE(v_part.unit_price, v_so.unit_price)
    ));
  END LOOP;

  FOR v_part IN
    SELECT * FROM public.atelier_job_parts
     WHERE service_order_id = v_so.id
       AND sent_at IS NULL
     ORDER BY created_at, id
     FOR UPDATE
  LOOP
    v_pulled := public.os_pull_grade(v_part.grade, v_unsent_grade);
    IF public.os_grade_total(v_pulled -> 'taken') <= 0 THEN
      CONTINUE;
    END IF;
    v_unsent_grade := v_pulled -> 'need';
    v_new_grade := v_pulled -> 'have';
    v_new_pairs := public.os_grade_total(v_new_grade);
    IF v_new_pairs = 0 THEN
      UPDATE public.service_order_items
         SET line_status = 'Cancelado', quantity = 0, total_value = 0, updated_at = now()
       WHERE atelier_part_id = v_part.id;
      DELETE FROM public.atelier_job_parts WHERE id = v_part.id;
    ELSE
      UPDATE public.atelier_job_parts
         SET grade = v_new_grade, pairs = v_new_pairs, updated_at = now()
       WHERE id = v_part.id;
      UPDATE public.service_order_items
         SET quantity = v_new_pairs,
             total_value = round(v_new_pairs * COALESCE(unit_price, 0), 2),
             updated_at = now()
       WHERE atelier_part_id = v_part.id;
    END IF;
    v_pool := v_pool || jsonb_build_array(jsonb_build_object(
      'job_id', to_jsonb(v_part.job_id),
      'grade', v_pulled -> 'taken',
      'sent', false,
      'unit_price', COALESCE(v_part.unit_price, v_so.unit_price)
    ));
  END LOOP;

  IF v_from_street > 0 THEN
    INSERT INTO public.service_order_returns (
      service_order_id, contractor_id, returned_at,
      qty_good, qty_defect, qty_loss, defect_notes, created_by, adjustment_kind
    ) VALUES (
      v_so.id, v_so.contractor_id, now(),
      v_from_street, 0, 0,
      'Devolução sem produção: ' || v_reason,
      auth.uid(), 'unproduced_return'
    ) RETURNING id INTO v_return_id;
    v_payable := public.adjust_undue_service_order_payable(v_so.id, v_from_street);
  END IF;

  UPDATE public.service_orders
     SET quantity = quantity - v_take_pairs,
         total_value = round(GREATEST(quantity - v_take_pairs, 0) * COALESCE(unit_price, 0), 2),
         updated_at = now()
   WHERE id = v_so.id;

  v_left_street := v_from_street;
  FOR v_move IN SELECT value FROM jsonb_array_elements(p_moves) LOOP
    v_internal := COALESCE((v_move ->> 'internal')::boolean, false);
    v_contractor := NULLIF(v_move ->> 'contractor_id', '')::uuid;
    v_dest_grade := public.os_grade_clean(v_move -> 'grade');
    v_dest_pairs := public.os_grade_total(v_dest_grade);
    v_dest_street := LEAST(v_dest_pairs, v_left_street);
    v_left_street := v_left_street - v_dest_street;
    v_name := CASE
      WHEN v_internal THEN 'Produção interna'
      ELSE (
        SELECT COALESCE(NULLIF(trade_name, ''), NULLIF(name, ''), 'Prestador')
          FROM public.contractors WHERE id = v_contractor
      )
    END;
    IF NOT v_internal AND v_name IS NULL THEN
      RAISE EXCEPTION 'Prestador de destino não encontrado' USING ERRCODE = '22023';
    END IF;

    v_target := NULL;
    IF v_so.sale_order_id IS NOT NULL THEN
      SELECT id INTO v_target
        FROM public.service_orders
       WHERE id <> v_so.id
         AND dispatch_tracked
         AND accepting_shipments
         AND public.normalize_service_order_status(status) NOT IN ('Concluído', 'Cancelado')
         AND sale_order_id IS NOT DISTINCT FROM v_so.sale_order_id
         AND (
           (v_internal AND internal_execution AND contractor_id IS NULL)
           OR (NOT v_internal AND contractor_id = v_contractor AND NOT COALESCE(internal_execution, false))
         )
       ORDER BY created_at, id
       LIMIT 1
       FOR UPDATE;
    END IF;

    -- Preço do destino: OS do destino já aberta usa o contrato dela; senão a tarifa
    -- informada no movimento (tarifa do prestador de destino ou digitada); só sem
    -- ela cai no R$/par da origem (comportamento antigo).
    IF v_target IS NOT NULL THEN
      SELECT COALESCE(NULLIF(unit_price, 0), NULLIF(v_move ->> 'unit_price', '')::numeric, v_so.unit_price, 0)
        INTO v_price FROM public.service_orders WHERE id = v_target;
    ELSE
      v_price := COALESCE(NULLIF(v_move ->> 'unit_price', '')::numeric, v_so.unit_price, 0);
    END IF;
    IF v_target IS NULL THEN
      IF NOT v_internal AND v_price <= 0 THEN
        RAISE EXCEPTION 'Informe o R$/par deste prestador na OS de origem' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.service_orders (
        contractor_id, internal_execution, status, service_date, description, notes,
        dispatch_tracked, quantity, unit_price, total_value, accepting_shipments,
        service_order_domain, is_avulsa, sale_order_id, source_sale_order_id, linked_sale_order_ids
      ) VALUES (
        v_contractor, v_internal, 'Em Andamento', CURRENT_DATE,
        COALESCE(NULLIF(v_so.description, ''), 'Redistribuição'),
        'Redistribuição da OS ' || COALESCE(v_so.order_number, v_so.id::text) || '. ' || v_reason,
        true, v_dest_pairs, v_price, round(v_dest_pairs * v_price, 2), true,
        COALESCE(v_so.service_order_domain, 'generic'), COALESCE(v_so.is_avulsa, false),
        v_so.sale_order_id, COALESCE(v_so.source_sale_order_id, v_so.sale_order_id),
        v_so.linked_sale_order_ids
      ) RETURNING id, order_number INTO v_target, v_target_number;
    ELSE
      SELECT order_number INTO v_target_number FROM public.service_orders WHERE id = v_target;
      UPDATE public.service_orders
         SET quantity = quantity + v_dest_pairs,
             total_value = round((quantity + v_dest_pairs) * COALESCE(unit_price, 0), 2),
             updated_at = now()
       WHERE id = v_target;
    END IF;

    v_alloc := public.os_pool_pull(v_pool, v_dest_grade);
    v_pool := v_alloc -> 'pool';
    v_part_sent := 0;
    FOR v_piece IN SELECT value FROM jsonb_array_elements(COALESCE(v_alloc -> 'parts', '[]'::jsonb)) LOOP
      v_job := NULLIF(v_piece ->> 'job_id', '')::uuid;
      v_new_pairs := public.os_grade_total(v_piece -> 'grade');
      IF v_job IS NULL OR v_new_pairs <= 0 THEN
        CONTINUE;
      END IF;
      SELECT j.technical_sheet_id, j.sector INTO v_sheet, v_sector
        FROM public.cabedal_prep_jobs j WHERE j.id = v_job;
      v_cap := NULL;
      IF v_contractor IS NOT NULL THEN
        SELECT c.capacity_pairs_per_day INTO v_cap
          FROM public.contractor_model_capacities c
         WHERE c.contractor_id = v_contractor
           AND c.technical_sheet_id = v_sheet
           AND (v_sector IS NULL OR c.sector = v_sector)
         LIMIT 1;
        IF v_cap IS NULL THEN
          SELECT s.capacity_pairs_per_day INTO v_cap
            FROM public.atelier_contractor_sectors s
           WHERE s.contractor_id = v_contractor
             AND s.active
           ORDER BY s.capacity_pairs_per_day DESC NULLS LAST
           LIMIT 1;
        END IF;
      END IF;
      v_offset := 5;
      SELECT COALESCE(costura_offset_days, 5) INTO v_offset
        FROM public.atelier_settings WHERE id = 1;
      v_offset := GREATEST(0, COALESCE(v_offset, 5));
      v_due := public.add_business_days(
        CURRENT_DATE,
        CASE WHEN v_cap IS NOT NULL AND v_cap > 0 THEN ceil(v_new_pairs / v_cap)::int ELSE v_offset END
      );
      INSERT INTO public.atelier_job_parts (
        job_id, execution_mode, contractor_id, pairs, grade, service_order_id,
        unit_price, price_source, return_on, pipeline_status, sent_at, created_by
      ) VALUES (
        v_job,
        CASE WHEN v_internal THEN 'internal' ELSE 'contractor' END,
        v_contractor,
        v_new_pairs,
        v_piece -> 'grade',
        v_target,
        CASE WHEN v_move ? 'unit_price' THEN v_price ELSE COALESCE((v_piece ->> 'unit_price')::numeric, v_price) END,
        COALESCE(NULLIF(v_move ->> 'price_source', ''), 'redistribuicao'),
        v_due,
        CASE WHEN COALESCE((v_piece ->> 'sent')::boolean, false) THEN 'sent_to_contractor' ELSE 'cut' END,
        CASE WHEN COALESCE((v_piece ->> 'sent')::boolean, false) THEN now() ELSE NULL END,
        auth.uid()
      ) RETURNING id INTO v_part_id;
      INSERT INTO public.service_order_items (
        service_order_id, atelier_job_id, atelier_part_id, source_item_key,
        material_name, description, sale_order_id, quantity, unit, unit_price, total_value, line_status, sent_at
      )
      SELECT
        v_target, v_job, v_part_id, 'atelier-part:' || v_part_id::text,
        COALESCE(NULLIF(btrim(j.reference_code), ''), 'Ateliê'),
        trim(both ' · ' FROM concat_ws(' · ', NULLIF(btrim(j.reference_code), ''), NULLIF(btrim(j.color), ''))),
        j.sale_order_id, v_new_pairs, 'par',
        CASE WHEN v_move ? 'unit_price' THEN v_price ELSE COALESCE((v_piece ->> 'unit_price')::numeric, v_price) END,
        round(v_new_pairs * CASE WHEN v_move ? 'unit_price' THEN v_price ELSE COALESCE((v_piece ->> 'unit_price')::numeric, v_price) END, 2),
        'Pendente',
        CASE WHEN COALESCE((v_piece ->> 'sent')::boolean, false) THEN now() ELSE NULL END
      FROM public.cabedal_prep_jobs j WHERE j.id = v_job;
      IF COALESCE((v_piece ->> 'sent')::boolean, false) THEN
        INSERT INTO public.service_order_dispatches (
          service_order_id, contractor_id, qty_dispatched, dispatched_at, notes, grade, created_by
        ) VALUES (
          v_target, v_contractor, v_new_pairs, now(),
          'redistribuicao:' || v_part_id::text, v_piece -> 'grade', auth.uid()
        );
        v_part_sent := v_part_sent + v_new_pairs;
      END IF;
      UPDATE public.service_orders
         SET quoted_deadline = CASE
               WHEN quoted_deadline IS NULL OR v_due < quoted_deadline THEN v_due
               ELSE quoted_deadline
             END
       WHERE id = v_target;
    END LOOP;

    v_header_dispatch := v_dest_street - v_part_sent;
    IF v_header_dispatch < 0 THEN
      RAISE EXCEPTION 'A parte enviada passou dos pares que estavam na rua' USING ERRCODE = '22023';
    END IF;
    IF v_header_dispatch > 0 THEN
      v_dest_split := public.os_split_grade_front(v_alloc -> 'leftover', v_header_dispatch);
      INSERT INTO public.service_order_dispatches (
        service_order_id, contractor_id, qty_dispatched, dispatched_at, notes, grade, created_by
      ) VALUES (
        v_target, v_contractor, v_header_dispatch, now(),
        'redistribuicao', COALESCE(v_dest_split -> 'front', '{}'::jsonb), auth.uid()
      );
    END IF;

    IF v_contractor IS NOT NULL THEN
      SELECT COALESCE(sum(quantity), 0) INTO v_open
        FROM public.service_orders
       WHERE contractor_id = v_contractor
         AND public.normalize_service_order_status(status) NOT IN ('Concluído', 'Cancelado');
      SELECT max(s.capacity_pairs_per_day) INTO v_cap
        FROM public.atelier_contractor_sectors s
       WHERE s.contractor_id = v_contractor AND s.active;
      IF v_cap IS NOT NULL AND v_cap > 0 THEN
        v_week := (v_cap * 5)::int;
        IF v_open > v_week THEN
          v_alerts := v_alerts || jsonb_build_array(
            format(
              'A OS da semana soma %s pares e a capacidade é %s/dia (%s na semana). O envio não é bloqueado.',
              v_open, v_cap::int, v_week
            )
          );
        END IF;
      END IF;
    END IF;

    v_moves_out := v_moves_out || jsonb_build_array(jsonb_build_object(
      'contractorId', v_contractor,
      'contractorName', v_name,
      'internal', v_internal,
      'grade', v_dest_grade,
      'serviceOrderId', v_target,
      'orderNumber', v_target_number,
      'unitPrice', v_price,
      'streetPairs', v_dest_street,
      'unsentPairs', v_dest_pairs - v_dest_street
    ));
  END LOOP;

  IF jsonb_array_length(COALESCE(v_pool, '[]'::jsonb)) > 0 THEN
    RAISE EXCEPTION 'A soma dos destinos não fecha o total que sai da OS' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.service_order_redistributions (
    created_by, source_service_order_id, reason, pairs, unsent_pairs, returned_pairs,
    grade, moves, return_id, payable_adjusted
  ) VALUES (
    auth.uid(), v_so.id, v_reason, v_take_pairs, v_from_unsent, v_from_street,
    v_take, v_moves_out, v_return_id, COALESCE(v_payable, 0)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'unsentPairs', v_from_unsent,
    'returnedPairs', v_from_street,
    'requiresUnproducedReturn', v_from_street > 0,
    'payableAdjusted', COALESCE(v_payable, 0),
    'returnId', v_return_id,
    'alerts', v_alerts,
    'moves', v_moves_out
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- Escrita: um ponto só para os 5 ajustes, sempre com motivo e histórico.
--   receber_parcial    → register_atelier_job_receipt (recibo, OS, título de pares bons)
--   transferir         → redistribute_service_order com a TARIFA DO DESTINO
--   reduzir_envio      → devolução sem produção + OS/item/parte menores; pares voltam a "a enviar"
--   cancelar_saldo     → mesmo movimento do reduzir (pares voltam a "a enviar") + débito de
--                        perda no próximo fechamento do prestador (atelier_perda_debito)
--   estornar_devolucao → reverse_atelier_job_receipt; pago/fechado vira débito no próximo fechamento
-- reduzir_envio, cancelar_saldo e estornar_devolucao: só admin ou gerente.
-- OS concluída ou cancelada: travada para qualquer ajuste.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.atelier_ajustar_parte(
  p_part_id uuid,
  p_action text,
  p_reason text,
  p_grade jsonb DEFAULT '{}'::jsonb,
  p_target_contractor uuid DEFAULT NULL,
  p_defect integer DEFAULT 0,
  p_receipt_id uuid DEFAULT NULL,
  p_target_price numeric DEFAULT NULL,
  p_debit_per_pair numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_part public.atelier_job_parts%ROWTYPE;
  v_so public.service_orders%ROWTYPE;
  v_grade jsonb;
  v_n integer;
  v_defect integer := GREATEST(COALESCE(p_defect, 0), 0);
  v_key text;
  v_qty integer;
  v_open numeric;
  v_new jsonb;
  v_new_pairs integer;
  v_before jsonb;
  v_after jsonb;
  v_res jsonb;
  v_receipt uuid;
  v_return uuid;
  v_payable numeric := 0;
  v_adj uuid;
  v_street boolean;
  v_need integer;
  v_rcpt public.atelier_job_receipts%ROWTYPE;
  v_fin_rcpt jsonb;
  v_fin_before jsonb;
  v_fin_after jsonb;
  v_rev integer;
  v_credit numeric := 0;
  v_dest jsonb;
  v_loss jsonb;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Usuário não aprovado' USING ERRCODE = '42501';
  END IF;
  IF p_action NOT IN ('reduzir_envio', 'receber_parcial', 'transferir', 'cancelar_saldo', 'estornar_devolucao') THEN
    RAISE EXCEPTION 'Ajuste desconhecido' USING ERRCODE = '22023';
  END IF;
  IF p_action IN ('reduzir_envio', 'cancelar_saldo', 'estornar_devolucao')
     AND NOT public.user_has_any_role(ARRAY['admin', 'gerente']) THEN
    RAISE EXCEPTION 'Só admin ou gerência corrige envio, cancela saldo ou estorna devolução' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_reason) < 3 THEN
    RAISE EXCEPTION 'Diga o motivo do ajuste' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(COALESCE(p_grade, '{}'::jsonb)) IS DISTINCT FROM 'object'
     OR EXISTS (
       SELECT 1 FROM jsonb_each_text(COALESCE(p_grade, '{}'::jsonb)) g
        WHERE (g.key <> 'pares' AND g.key !~ '^[0-9]+(/[0-9]+)?$') OR g.value !~ '^[0-9]+$'
     ) THEN
    RAISE EXCEPTION 'A grade só aceita pares inteiros, sem fração e sem negativo' USING ERRCODE = '22023';
  END IF;
  v_grade := public.os_grade_clean(p_grade);
  v_n := public.os_grade_total(v_grade);
  IF v_n <= 0 AND p_action <> 'estornar_devolucao' THEN
    RAISE EXCEPTION 'Informe ao menos 1 par' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_part FROM public.atelier_job_parts WHERE id = p_part_id FOR UPDATE;
  IF NOT FOUND OR v_part.service_order_id IS NULL OR v_part.execution_mode <> 'contractor' THEN
    RAISE EXCEPTION 'Envio não encontrado' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_so FROM public.service_orders WHERE id = v_part.service_order_id FOR UPDATE;
  IF public.normalize_service_order_status(v_so.status) IN ('Concluído', 'Cancelado') THEN
    RAISE EXCEPTION 'OS % está %: ajustes travados. Para mexer, reabra a OS no fluxo dela.',
      COALESCE(v_so.order_number, v_so.id::text), CASE public.normalize_service_order_status(v_so.status) WHEN 'Concluído' THEN 'concluída' ELSE 'cancelada' END USING ERRCODE = '22023';
  END IF;

  IF p_action = 'estornar_devolucao' THEN
    SELECT * INTO v_rcpt FROM public.atelier_job_receipts
     WHERE id = p_receipt_id AND part_id = v_part.id AND reversed_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Devolução não encontrada neste envio, ou já estornada' USING ERRCODE = 'P0002';
    END IF;
    v_n := (v_rcpt.pairs + COALESCE(v_rcpt.qty_defect, 0) + COALESCE(v_rcpt.qty_loss, 0))::int;
    v_fin_rcpt := public.atelier_recibo_financeiro(v_rcpt.id);
  END IF;
  v_fin_before := public.atelier_os_financeiro(v_so.id);
  v_open := v_part.pairs - COALESCE(v_part.received_pairs, 0);
  v_need := v_n + (CASE WHEN p_action = 'receber_parcial' THEN v_defect ELSE 0 END);
  IF p_action <> 'estornar_devolucao' AND v_need > v_open + 1e-9 THEN
    RAISE EXCEPTION 'Só há % pares em aberto neste envio', trim(to_char(v_open, 'FM999999990')) USING ERRCODE = '22023';
  END IF;
  FOR v_key, v_qty IN SELECT g.key, g.value::int FROM jsonb_each_text(CASE WHEN p_action = 'estornar_devolucao' THEN '{}'::jsonb ELSE v_grade END) g LOOP
    IF v_qty > COALESCE((v_part.grade ->> v_key)::int, 0) THEN
      RAISE EXCEPTION 'O tamanho % passa do enviado: % de %',
        v_key, v_qty, COALESCE((v_part.grade ->> v_key)::int, 0) USING ERRCODE = '22023';
    END IF;
  END LOOP;

  v_before := jsonb_build_object(
    'pairs', v_part.pairs, 'received_pairs', v_part.received_pairs, 'grade', v_part.grade,
    'os_quantity', v_so.quantity, 'os_status', v_so.status);

  IF p_action = 'receber_parcial' THEN
    v_res := public.register_atelier_job_receipt(
      v_part.job_id, v_n, v_reason, v_defect, 0, v_part.id, 0);
    v_receipt := NULLIF(v_res ->> 'receipt_id', '')::uuid;

  ELSIF p_action = 'transferir' THEN
    IF p_target_contractor IS NULL THEN
      RAISE EXCEPTION 'Escolha o prestador de destino' USING ERRCODE = '22023';
    END IF;
    IF p_target_contractor = v_part.contractor_id THEN
      RAISE EXCEPTION 'O destino é o mesmo prestador' USING ERRCODE = '22023';
    END IF;
    v_dest := public.atelier_destino_preco(v_part.id, p_target_contractor, p_target_price);
    IF COALESCE((v_dest ->> 'precisa_preco')::boolean, true) THEN
      RAISE EXCEPTION '% não tem tarifa cadastrada para % da %. Informe o R$/par da OS de destino.',
        COALESCE(v_dest ->> 'contractor_name', 'O destino'),
        CASE v_dest ->> 'sector' WHEN 'aviamento' THEN 'aviamento' ELSE 'costura' END,
        COALESCE(v_dest ->> 'reference_code', 'referência') USING ERRCODE = '22023';
    END IF;
    PERFORM set_config('app.atelier_ajuste_parte', 'x:' || pg_current_xact_id()::text, true);
    v_res := public.redistribute_service_order(
      v_so.id, v_reason, v_grade,
      jsonb_build_array(jsonb_build_object(
        'contractor_id', p_target_contractor, 'grade', v_grade,
        'unit_price', (v_dest ->> 'unit_price')::numeric,
        'price_source', CASE WHEN v_dest ->> 'price_source' = 'manual' THEN 'manual' ELSE 'tarifa_destino' END)));
    v_return := NULLIF(v_res ->> 'returnId', '')::uuid;

  ELSIF p_action = 'estornar_devolucao' THEN
    IF v_fin_rcpt ->> 'mode' = 'bloqueia_fechamento' THEN
      RAISE EXCEPTION 'Esta devolução está no fechamento % ainda não pago. Cancele o fechamento antes de estornar.',
        v_fin_rcpt ->> 'settlement' USING ERRCODE = '22023';
    END IF;
    v_res := public.reverse_atelier_job_receipt(v_rcpt.id, v_reason);
    v_receipt := v_rcpt.id;
    -- título pago ou já fechado: não se mexe no pago; o próximo fechamento traz o estorno como débito
    IF v_fin_rcpt ->> 'mode' = 'debito_proximo_fechamento' THEN
      v_credit := -COALESCE((v_fin_rcpt ->> 'amount')::numeric, 0);
    END IF;

  ELSE -- reduzir_envio | cancelar_saldo (os pares voltam a "a enviar")
    IF p_action = 'cancelar_saldo' THEN
      v_loss := public.atelier_perda_debito(v_part.id, v_n, p_debit_per_pair);
      IF COALESCE((v_loss ->> 'precisa_valor')::boolean, false) THEN
        RAISE EXCEPTION 'Custo do kit por par não cadastrado para este prestador. Informe o valor do débito por par (ou cadastre nas regras do Fechamento).'
          USING ERRCODE = '22023';
      END IF;
      v_credit := -COALESCE((v_loss ->> 'amount')::numeric, 0);
    END IF;
    IF v_part.pairs - v_n < COALESCE(v_part.received_pairs, 0) - 1e-9 THEN
      RAISE EXCEPTION 'Não dá para tirar pares que já voltaram. Estorne o recebimento antes.' USING ERRCODE = '22023';
    END IF;
    PERFORM set_config('app.atelier_ajuste_parte', 'x:' || pg_current_xact_id()::text, true);
    v_street := v_part.sent_at IS NOT NULL;
    IF v_street THEN
      INSERT INTO public.service_order_returns (
        service_order_id, contractor_id, returned_at, qty_good, qty_defect, qty_loss,
        defect_notes, created_by, adjustment_kind
      ) VALUES (
        v_so.id, v_part.contractor_id, now(), v_n, 0, 0,
        CASE WHEN p_action = 'cancelar_saldo' THEN 'Perda/refugo (volta a enviar): ' ELSE 'Correção de envio: ' END || v_reason,
        auth.uid(), 'unproduced_return'
      ) RETURNING id INTO v_return;
      v_payable := public.adjust_undue_service_order_payable(v_so.id, v_n);
    END IF;
    v_new := v_part.grade;
    FOR v_key, v_qty IN SELECT g.key, g.value::int FROM jsonb_each_text(v_grade) g LOOP
      v_new := jsonb_set(v_new, ARRAY[v_key], to_jsonb(GREATEST(COALESCE((v_new ->> v_key)::int, 0) - v_qty, 0)), true);
    END LOOP;
    v_new := public.os_grade_clean(v_new);
    v_new_pairs := public.os_grade_total(v_new);
    IF v_new_pairs = 0 AND COALESCE(v_part.received_pairs, 0) = 0 THEN
      UPDATE public.service_order_items
         SET line_status = 'Cancelado', quantity = 0, total_value = 0, updated_at = now()
       WHERE atelier_part_id = v_part.id;
      DELETE FROM public.atelier_job_parts WHERE id = v_part.id;
    ELSE
      UPDATE public.atelier_job_parts
         SET grade = v_new, pairs = v_new_pairs, updated_at = now()
       WHERE id = v_part.id;
      UPDATE public.service_order_items
         SET quantity = v_new_pairs,
             total_value = round(v_new_pairs * COALESCE(unit_price, 0), 2),
             updated_at = now()
       WHERE atelier_part_id = v_part.id;
    END IF;
    UPDATE public.service_orders
       SET quantity = GREATEST(quantity - v_n, 0),
           total_value = round(GREATEST(quantity - v_n, 0) * COALESCE(unit_price, 0), 2),
           updated_at = now()
     WHERE id = v_so.id;
    PERFORM public.atelier_apply_received_total(v_part.job_id);
  END IF;

  SELECT jsonb_build_object(
           'pairs', p.pairs, 'received_pairs', p.received_pairs, 'grade', p.grade,
           'os_quantity', so.quantity, 'os_status', so.status)
    INTO v_after
    FROM public.service_orders so
    LEFT JOIN public.atelier_job_parts p ON p.id = v_part.id
   WHERE so.id = v_so.id;

  v_fin_after := public.atelier_os_financeiro(v_so.id);
  SELECT COUNT(*) + 1 INTO v_rev FROM public.service_order_events
   WHERE service_order_id = v_so.id AND event_type = 'quantity_adjusted';
  INSERT INTO public.atelier_part_adjustments (
    kind, part_id, job_id, service_order_id, order_number, contractor_id, target_contractor_id,
    pairs, defect_pairs, grade, reason, before_state, after_state, receipt_id, return_id, os_revision, financial
  ) VALUES (
    p_action, v_part.id, v_part.job_id, v_so.id, v_so.order_number, v_part.contractor_id,
    CASE WHEN p_action = 'transferir' THEN p_target_contractor END,
    v_n, CASE WHEN p_action = 'receber_parcial' THEN v_defect ELSE 0 END, v_grade, v_reason,
    v_before, COALESCE(v_after, '{}'::jsonb), v_receipt, v_return, v_rev,
    jsonb_build_object('before', v_fin_before, 'after', v_fin_after, 'credit_next_closing', v_credit,
                       'loss_debit', v_loss, 'destino', v_dest)
  ) RETURNING id INTO v_adj;

  INSERT INTO public.service_order_events (service_order_id, event_type, source_table, source_id, contractor_id, quantity, amount, metadata, actor_id)
  VALUES (v_so.id, 'quantity_adjusted', 'atelier_part_adjustments', v_adj, v_part.contractor_id, v_n,
          COALESCE((v_fin_after ->> 'value')::numeric, 0) - COALESCE((v_fin_before ->> 'value')::numeric, 0),
          jsonb_build_object('kind', p_action, 'reason', v_reason, 'revision', v_rev,
                             'before', v_fin_before, 'after', v_fin_after,
                             'target_contractor_id', p_target_contractor, 'credit_next_closing', v_credit,
                             'loss_debit', v_loss, 'destino', v_dest),
          auth.uid());


  INSERT INTO public.audit_logs (user_id, action, resource, resource_id, new_data, success, created_at)
  VALUES (auth.uid(), 'ajuste_saldo_prestador', 'atelier_job_parts', v_part.id::text,
          jsonb_build_object('kind', p_action, 'pairs', v_n, 'grade', v_grade, 'reason', v_reason,
                             'order_number', v_so.order_number, 'adjustment_id', v_adj),
          true, now());

  RETURN jsonb_build_object('ok', true, 'adjustment_id', v_adj, 'kind', p_action, 'pairs', v_n,
                            'receipt_id', v_receipt, 'return_id', v_return,
                            'payable_adjusted', v_payable, 'os_revision', v_rev, 'credit_next_closing', v_credit,
                            'loss_debit', v_loss, 'destino', v_dest,
                            'financial_before', v_fin_before, 'financial_after', v_fin_after,
                            'before', v_before, 'after', v_after);
END;
$function$;
REVOKE ALL ON FUNCTION public.atelier_ajustar_parte(uuid, text, text, jsonb, uuid, integer, uuid, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atelier_ajustar_parte(uuid, text, text, jsonb, uuid, integer, uuid, numeric, numeric) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Prévia do ajuste (só leitura): o que vai mudar antes de confirmar.
-- Mesma conta do atelier_ajustar_parte, sem gravar nada e sem gastar número de OS.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.atelier_ajuste_previa(
  p_part_id uuid,
  p_action text,
  p_grade jsonb DEFAULT '{}'::jsonb,
  p_target_contractor uuid DEFAULT NULL,
  p_defect integer DEFAULT 0,
  p_receipt_id uuid DEFAULT NULL,
  p_target_price numeric DEFAULT NULL,
  p_debit_per_pair numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_part public.atelier_job_parts%ROWTYPE;
  v_so public.service_orders%ROWTYPE;
  v_rcpt public.atelier_job_receipts%ROWTYPE;
  v_fin jsonb;
  v_rec jsonb;
  v_n integer;
  v_defect integer := GREATEST(COALESCE(p_defect, 0), 0);
  v_price numeric;
  v_qty_after numeric;
  v_value_after numeric;
  v_pending_after numeric;
  v_titled_after numeric;
  v_credit numeric := 0;
  v_open integer;
  v_open_after integer;
  v_good_after numeric;
  v_remaining integer;
  v_remaining_after integer;
  v_rev integer;
  v_dest jsonb := NULL;
  v_dp jsonb;
  v_loss jsonb := NULL;
  v_note text := NULL;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Usuário não aprovado' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_part FROM public.atelier_job_parts WHERE id = p_part_id;
  IF NOT FOUND OR v_part.service_order_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Envio não encontrado');
  END IF;
  SELECT * INTO v_so FROM public.service_orders WHERE id = v_part.service_order_id;
  IF public.normalize_service_order_status(v_so.status) IN ('Concluído', 'Cancelado') THEN
    RETURN jsonb_build_object('ok', false, 'travada', true, 'erro',
      'OS ' || COALESCE(v_so.order_number, '') || ' está ' || CASE public.normalize_service_order_status(v_so.status) WHEN 'Concluído' THEN 'concluída' ELSE 'cancelada' END
      || ': ajustes travados. Para mexer, reabra a OS no fluxo dela.');
  END IF;
  v_fin := public.atelier_os_financeiro(v_so.id);
  v_price := COALESCE(v_so.unit_price, 0);
  v_n := public.os_grade_total(public.os_grade_clean(p_grade));
  v_open := GREATEST(0, round(v_part.pairs - COALESCE(v_part.received_pairs, 0))::int);
  v_qty_after := v_so.quantity;
  v_value_after := COALESCE(v_so.total_value, 0);
  v_pending_after := (v_fin ->> 'pending')::numeric;
  v_titled_after := (v_fin ->> 'titled')::numeric;
  v_open_after := v_open;
  v_good_after := COALESCE(v_part.received_pairs, 0);
  v_remaining := public.os_grade_total(public.atelier_job_remaining_grade(v_part.job_id));
  v_remaining_after := v_remaining;

  IF p_action = 'receber_parcial' THEN
    v_open_after := v_open - v_n - v_defect;
    v_good_after := v_good_after + v_n + v_defect;
    v_pending_after := v_pending_after + round(v_n * v_price, 2);
    v_titled_after := v_titled_after + round(v_n * v_price, 2);
    v_note := 'Título dos pares bons × tarifa travada no envio. Defeito não gera título.';
  ELSIF p_action IN ('reduzir_envio', 'transferir', 'cancelar_saldo') THEN
    v_qty_after := GREATEST(v_so.quantity - v_n, 0);
    v_value_after := round(v_qty_after * v_price, 2);
    v_open_after := v_open - v_n;
    v_pending_after := v_pending_after - LEAST((v_fin ->> 'pending_os_level')::numeric, round(v_n * v_price, 2));
    IF p_action IN ('reduzir_envio', 'cancelar_saldo') THEN
      v_remaining_after := v_remaining + v_n;
    END IF;
    IF p_action = 'reduzir_envio' THEN
      v_note := 'Só pares que ainda não voltaram: nenhum título já gerado, pago ou fechado é alterado.';
    ELSIF p_action = 'cancelar_saldo' THEN
      v_loss := public.atelier_perda_debito(v_part.id, v_n, p_debit_per_pair);
      v_credit := -COALESCE((v_loss ->> 'amount')::numeric, 0);
      v_note := 'Os pares voltam para "a enviar" e o prestador é descontado no próximo fechamento. Título pago não muda.';
    ELSE
      v_dp := public.atelier_destino_preco(v_part.id, p_target_contractor, p_target_price);
      v_dest := jsonb_build_object(
        'contractor_name', v_dp ->> 'contractor_name',
        'order_number', v_dp ->> 'order_number',
        'nova_os', (v_dp ->> 'nova_os')::boolean,
        'qty_before', (v_dp ->> 'qty_before')::numeric,
        'qty_after', (v_dp ->> 'qty_before')::numeric + v_n,
        'unit_price', (v_dp ->> 'unit_price')::numeric,
        'price_source', v_dp ->> 'price_source',
        'precisa_preco', (v_dp ->> 'precisa_preco')::boolean,
        'value_before', (v_dp ->> 'value_before')::numeric,
        'value_after', CASE WHEN (v_dp ->> 'precisa_preco')::boolean THEN NULL
                            ELSE round(((v_dp ->> 'qty_before')::numeric + v_n) * (v_dp ->> 'unit_price')::numeric, 2) END);
      v_note := 'A OS de destino usa a tarifa do prestador de destino. Título só nasce quando os pares voltarem.';
    END IF;
  ELSIF p_action = 'estornar_devolucao' THEN
    SELECT * INTO v_rcpt FROM public.atelier_job_receipts WHERE id = p_receipt_id AND part_id = v_part.id AND reversed_at IS NULL;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Devolução não encontrada ou já estornada');
    END IF;
    v_rec := public.atelier_recibo_financeiro(v_rcpt.id);
    v_n := (v_rcpt.pairs + COALESCE(v_rcpt.qty_defect, 0) + COALESCE(v_rcpt.qty_loss, 0))::int;
    v_open_after := v_open + v_n;
    v_good_after := v_good_after - v_n;
    IF v_rec ->> 'mode' = 'cancela_titulo' THEN
      v_pending_after := v_pending_after - (v_rec ->> 'amount')::numeric;
      v_titled_after := v_titled_after - (v_rec ->> 'amount')::numeric;
      v_note := 'O título em aberto desta devolução é cancelado.';
    ELSIF v_rec ->> 'mode' = 'debito_proximo_fechamento' THEN
      v_credit := -(v_rec ->> 'amount')::numeric;
      v_note := 'O título já foi pago ou fechado e não é alterado: o estorno entra como débito no próximo fechamento.';
    ELSIF v_rec ->> 'mode' = 'bloqueia_fechamento' THEN
      RETURN jsonb_build_object('ok', false, 'erro',
        'Esta devolução está no fechamento ' || (v_rec ->> 'settlement') || ' ainda não pago. Cancele o fechamento antes de estornar.');
    END IF;
  END IF;

  SELECT COUNT(*) + 1 INTO v_rev FROM public.service_order_events
   WHERE service_order_id = v_so.id AND event_type = 'quantity_adjusted';

  RETURN jsonb_build_object(
    'ok', true,
    'pairs', v_n,
    'os', jsonb_build_object(
      'order_number', v_so.order_number, 'status', v_so.status,
      'qty_before', v_so.quantity, 'qty_after', v_qty_after,
      'value_before', COALESCE(v_so.total_value, 0), 'value_after', v_value_after,
      'unit_price', v_price, 'revision_after', v_rev,
      'closes', false,
      'reprint', p_action IN ('reduzir_envio', 'transferir', 'cancelar_saldo')),
    'financeiro', jsonb_build_object(
      'a_pagar_before', COALESCE(v_so.total_value, 0) - (v_fin ->> 'titled')::numeric,
      'a_pagar_after', v_value_after - v_titled_after,
      'titulos_abertos_before', (v_fin ->> 'pending')::numeric,
      'titulos_abertos_after', v_pending_after,
      'pago_ou_fechado', (v_fin ->> 'paid')::numeric,
      'fechamentos', (v_fin ->> 'closed_titles')::int,
      'credito_proximo_fechamento', v_credit,
      'nota', v_note),
    'destino', v_dest,
    'perda', v_loss,
    'saldo', jsonb_build_object(
      'em_aberto_before', v_open, 'em_aberto_after', v_open_after,
      'a_enviar_before', v_remaining, 'a_enviar_after', v_remaining_after,
      'voltou_before', COALESCE(v_part.received_pairs, 0), 'voltou_after', v_good_after,
      'producao_liberada_before', (SELECT COALESCE(SUM(r.pairs), 0) FROM public.atelier_job_receipts r WHERE r.part_id = v_part.id AND r.reversed_at IS NULL),
      'producao_liberada_after', (SELECT COALESCE(SUM(r.pairs), 0) FROM public.atelier_job_receipts r WHERE r.part_id = v_part.id AND r.reversed_at IS NULL)
        + CASE WHEN p_action = 'receber_parcial' THEN v_n WHEN p_action = 'estornar_devolucao' THEN -v_rcpt.pairs ELSE 0 END));
END;
$function$;
REVOKE ALL ON FUNCTION public.atelier_ajuste_previa(uuid, text, jsonb, uuid, integer, uuid, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atelier_ajuste_previa(uuid, text, jsonb, uuid, integer, uuid, numeric, numeric) TO authenticated, service_role;
