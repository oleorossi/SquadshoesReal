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
--  7. atelier_ajuste_previa (somente leitura): o "antes → depois" mostrado antes de
--     confirmar, com a mesma conta da gravação.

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

-- 2) recibo só de perda/defeito (cancelar saldo)
CREATE OR REPLACE FUNCTION public.atelier_post_receipt_return(p_receipt_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_receipt public.atelier_job_receipts%ROWTYPE;
  v_job public.cabedal_prep_jobs%ROWTYPE;
  v_part public.atelier_job_parts%ROWTYPE;
  v_line public.service_order_items%ROWTYPE;
  v_os uuid;
  v_contractor uuid;
  v_price numeric;
  v_return uuid;
  v_good integer;
  v_defect integer;
  v_loss integer;
  v_amount numeric;
  v_physical integer;
  v_add integer;
BEGIN
  SELECT * INTO v_receipt FROM public.atelier_job_receipts WHERE id = p_receipt_id;
  IF NOT FOUND OR v_receipt.reversed_at IS NOT NULL THEN
    RETURN;
  END IF;
  v_good := public.atelier_whole_pairs(v_receipt.pairs, 'Pares bons');
  v_defect := public.atelier_whole_pairs(COALESCE(v_receipt.qty_defect, 0), 'Pares com defeito');
  v_loss := public.atelier_whole_pairs(COALESCE(v_receipt.qty_loss, 0), 'Pares perdidos');
  -- saldo_prestador: perda/refugo sem nenhum par bom (cancelar saldo) também lança;
  -- o recebimento comum continua exigindo ao menos 1 par bom em register_atelier_job_receipt.
  IF v_good <= 0 AND v_defect + v_loss <= 0 THEN
    RAISE EXCEPTION 'A conferência precisa de ao menos 1 par' USING ERRCODE = '22023';
  END IF;
  v_physical := v_good + v_defect + v_loss;
  SELECT * INTO v_job FROM public.cabedal_prep_jobs WHERE id = v_receipt.job_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF v_receipt.part_id IS NOT NULL THEN
    SELECT * INTO v_part FROM public.atelier_job_parts WHERE id = v_receipt.part_id;
    IF NOT FOUND OR v_part.service_order_id IS NULL THEN
      RETURN;
    END IF;
    v_os := v_part.service_order_id;
    v_contractor := v_part.contractor_id;
    v_price := COALESCE(v_part.unit_price, 0);
    SELECT * INTO v_line FROM public.service_order_items WHERE atelier_part_id = v_part.id LIMIT 1;
  ELSE
    IF v_job.execution_mode = 'internal' OR v_job.service_order_id IS NULL THEN
      RETURN;
    END IF;
    v_os := v_job.service_order_id;
    v_contractor := v_job.contractor_id;
    SELECT * INTO v_line
      FROM public.service_order_items
     WHERE atelier_job_id = v_job.id
     ORDER BY created_at
     LIMIT 1;
    IF NOT FOUND THEN
      RETURN;
    END IF;
    v_price := COALESCE(v_line.unit_price, 0);
  END IF;
  IF v_receipt.rework_resolution_id IS NOT NULL THEN
    v_amount := 0;
  ELSE
    v_amount := ROUND(v_good * COALESCE(v_price, 0), 2);
  END IF;
  INSERT INTO public.service_order_returns (
    service_order_id, contractor_id, returned_at,
    qty_good, qty_defect, qty_defect_scrapped, qty_loss,
    defect_notes, created_by, atelier_job_receipt_id, adjustment_kind
  ) VALUES (
    v_os, v_contractor, COALESCE(v_receipt.created_at, now()),
    v_good, v_defect, 0, v_loss,
    NULLIF(btrim(COALESCE(v_receipt.note, '')), ''),
    v_receipt.created_by, v_receipt.id, CASE WHEN v_receipt.rework_resolution_id IS NOT NULL THEN 'rework_return' ELSE NULL END
  )
  ON CONFLICT (atelier_job_receipt_id) DO NOTHING
  RETURNING id INTO v_return;
  IF v_return IS NULL THEN
    SELECT id INTO v_return FROM public.service_order_returns WHERE atelier_job_receipt_id = v_receipt.id;
  END IF;
  IF v_job.sale_order_item_id IS NOT NULL AND v_return IS NOT NULL THEN
    INSERT INTO public.service_order_return_items (
      service_order_return_id, service_order_id, sale_order_item_id,
      qty_good, qty_defect, qty_defect_scrapped, qty_loss
    )
    SELECT v_return, v_os, v_job.sale_order_item_id, v_good, v_defect, 0, v_loss
     WHERE NOT EXISTS (
       SELECT 1 FROM public.service_order_return_items i
        WHERE i.service_order_return_id = v_return
          AND i.sale_order_item_id = v_job.sale_order_item_id
     );
  END IF;
  IF v_line.id IS NOT NULL THEN
    -- os_contas_atelie: a volta do retrabalho não soma de novo (o par já entrou
    -- como defeito na 1ª conferência) e o defeito pendente é só desta parte.
    v_add := CASE WHEN v_receipt.rework_resolution_id IS NOT NULL THEN 0 ELSE v_physical END;
    UPDATE public.service_order_items
       SET delivered_qty = COALESCE(delivered_qty, 0) + v_add,
           line_status = CASE
             WHEN COALESCE(delivered_qty, 0) + v_add >= quantity
                  AND public.atelier_pending_defect_part(v_job.id, v_receipt.part_id) = 0 THEN 'Entregue'
             ELSE line_status
           END,
           updated_at = now()
     WHERE id = v_line.id;
  END IF;
  UPDATE public.accounts_payable
     SET amount = v_amount,
         contractor_id = COALESCE(contractor_id, v_contractor),
         notes = COALESCE(notes, '') || ' Valor dos pares bons, na tarifa travada no envio.'
   WHERE reference_type = 'service_order_return'
     AND reference_id = v_return
     AND status = 'pending';
  IF NOT FOUND AND v_amount > 0 THEN
    INSERT INTO public.accounts_payable (
      description, category, due_date, amount, status, reference_id, reference_type, notes,
      contractor_id, supplier_id
    )
    SELECT
      'OS ' || COALESCE(so.order_number, so.id::text) || ' — conferência Ateliê (' || v_good || ' pares bons)',
      'service', public.contractor_payable_due_date(COALESCE(v_contractor, so.contractor_id), CURRENT_DATE),
      v_amount, 'pending', v_return,
      'service_order_return',
      'Pares bons × tarifa travada no envio. Defeito e perda não geram título.',
      COALESCE(v_contractor, so.contractor_id), c.financial_supplier_id
    FROM public.service_orders so
    LEFT JOIN public.contractors c ON c.id = COALESCE(v_contractor, so.contractor_id)
    WHERE so.id = v_os AND NOT COALESCE(so.internal_execution, false) AND COALESCE(c.payment_days, 30) < 999
    ON CONFLICT (reference_id) WHERE reference_type = 'service_order_return' DO NOTHING;
  END IF;
END;
$function$;

-- 2b) recibo só de perda/defeito: pairs pode ser 0 se houver defeito ou perda
ALTER TABLE public.atelier_job_receipts DROP CONSTRAINT IF EXISTS atelier_job_receipts_pairs_check;
ALTER TABLE public.atelier_job_receipts
  ADD CONSTRAINT atelier_job_receipts_pairs_check
  CHECK (pairs >= 0 AND pairs + COALESCE(qty_defect, 0) + COALESCE(qty_loss, 0) > 0);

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
                 WHERE a.part_id = p.id AND a.kind IN ('receber_parcial', 'cancelar_saldo')
                 GROUP BY e.key) g), '{}'::jsonb),
          'adjusted_closed_pairs', COALESCE((
            SELECT SUM(a.pairs) FROM public.atelier_part_adjustments a
             WHERE a.part_id = p.id AND a.kind IN ('receber_parcial', 'cancelar_saldo')), 0),
          'history', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                     'id', a.id, 'created_at', a.created_at, 'kind', a.kind, 'pairs', a.pairs,
                     'grade', a.grade, 'reason', a.reason, 'created_by', a.created_by,
                     'target_contractor_id', a.target_contractor_id) ORDER BY a.created_at DESC)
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
-- Escrita: um ponto só para os 4 ajustes, sempre com motivo e histórico.
--   receber_parcial  → register_atelier_job_receipt (recibo, OS, título de pares bons)
--   transferir       → redistribute_service_order (mesma regra de Redistribuir)
--   reduzir_envio    → devolução sem produção + OS/item/parte menores; pares voltam ao saldo a enviar
--   cancelar_saldo   → recibo só de perda (sem título); fecha o saldo da parte
-- reduzir_envio e cancelar_saldo: só admin ou gerente.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.atelier_ajustar_parte(
  p_part_id uuid,
  p_action text,
  p_reason text,
  p_grade jsonb DEFAULT '{}'::jsonb,
  p_target_contractor uuid DEFAULT NULL,
  p_defect integer DEFAULT 0,
  p_receipt_id uuid DEFAULT NULL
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
    RAISE EXCEPTION 'OS % já está encerrada. Não se ajusta saldo de OS concluída.',
      COALESCE(v_so.order_number, v_so.id::text) USING ERRCODE = '22023';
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

  ELSIF p_action = 'cancelar_saldo' THEN
    INSERT INTO public.atelier_job_receipts (job_id, part_id, pairs, qty_defect, qty_loss, note, created_by)
    VALUES (v_part.job_id, v_part.id, 0, 0, v_n, 'Saldo cancelado (perda/refugo): ' || v_reason, auth.uid())
    RETURNING id INTO v_receipt;
    PERFORM public.atelier_apply_received_total(v_part.job_id);

  ELSIF p_action = 'transferir' THEN
    IF p_target_contractor IS NULL THEN
      RAISE EXCEPTION 'Escolha o prestador de destino' USING ERRCODE = '22023';
    END IF;
    IF p_target_contractor = v_part.contractor_id THEN
      RAISE EXCEPTION 'O destino é o mesmo prestador' USING ERRCODE = '22023';
    END IF;
    PERFORM set_config('app.atelier_ajuste_parte', 'x:' || pg_current_xact_id()::text, true);
    v_res := public.redistribute_service_order(
      v_so.id, v_reason, v_grade,
      jsonb_build_array(jsonb_build_object('contractor_id', p_target_contractor, 'grade', v_grade)));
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

  ELSE -- reduzir_envio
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
        'Correção de envio: ' || v_reason, auth.uid(), 'unproduced_return'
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
    jsonb_build_object('before', v_fin_before, 'after', v_fin_after, 'credit_next_closing', v_credit)
  ) RETURNING id INTO v_adj;

  INSERT INTO public.service_order_events (service_order_id, event_type, source_table, source_id, contractor_id, quantity, amount, metadata, actor_id)
  VALUES (v_so.id, 'quantity_adjusted', 'atelier_part_adjustments', v_adj, v_part.contractor_id, v_n,
          COALESCE((v_fin_after ->> 'value')::numeric, 0) - COALESCE((v_fin_before ->> 'value')::numeric, 0),
          jsonb_build_object('kind', p_action, 'reason', v_reason, 'revision', v_rev,
                             'before', v_fin_before, 'after', v_fin_after,
                             'target_contractor_id', p_target_contractor, 'credit_next_closing', v_credit),
          auth.uid());


  INSERT INTO public.audit_logs (user_id, action, resource, resource_id, new_data, success, created_at)
  VALUES (auth.uid(), 'ajuste_saldo_prestador', 'atelier_job_parts', v_part.id::text,
          jsonb_build_object('kind', p_action, 'pairs', v_n, 'grade', v_grade, 'reason', v_reason,
                             'order_number', v_so.order_number, 'adjustment_id', v_adj),
          true, now());

  RETURN jsonb_build_object('ok', true, 'adjustment_id', v_adj, 'kind', p_action, 'pairs', v_n,
                            'receipt_id', v_receipt, 'return_id', v_return,
                            'payable_adjusted', v_payable, 'os_revision', v_rev, 'credit_next_closing', v_credit,
                            'financial_before', v_fin_before, 'financial_after', v_fin_after,
                            'before', v_before, 'after', v_after);
END;
$function$;
REVOKE ALL ON FUNCTION public.atelier_ajustar_parte(uuid, text, text, jsonb, uuid, integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atelier_ajustar_parte(uuid, text, text, jsonb, uuid, integer, uuid) TO authenticated, service_role;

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
  p_receipt_id uuid DEFAULT NULL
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
  v_tgt public.service_orders%ROWTYPE;
  v_tgt_name text;
  v_note text := NULL;
  v_closes boolean := false;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Usuário não aprovado' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_part FROM public.atelier_job_parts WHERE id = p_part_id;
  IF NOT FOUND OR v_part.service_order_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Envio não encontrado');
  END IF;
  SELECT * INTO v_so FROM public.service_orders WHERE id = v_part.service_order_id;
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
  ELSIF p_action IN ('reduzir_envio', 'transferir') THEN
    v_qty_after := GREATEST(v_so.quantity - v_n, 0);
    v_value_after := round(v_qty_after * v_price, 2);
    v_open_after := v_open - v_n;
    v_pending_after := v_pending_after - LEAST((v_fin ->> 'pending_os_level')::numeric, round(v_n * v_price, 2));
    IF p_action = 'reduzir_envio' THEN
      v_remaining_after := v_remaining + v_n;
      v_note := 'Só pares que ainda não voltaram: nenhum título já gerado, pago ou fechado é alterado.';
    ELSE
      SELECT * INTO v_tgt FROM public.service_orders
       WHERE id <> v_so.id AND dispatch_tracked AND accepting_shipments
         AND public.normalize_service_order_status(status) NOT IN ('Concluído', 'Cancelado')
         AND sale_order_id IS NOT DISTINCT FROM v_so.sale_order_id
         AND contractor_id = p_target_contractor AND NOT COALESCE(internal_execution, false)
       ORDER BY created_at, id LIMIT 1;
      SELECT COALESCE(NULLIF(trade_name, ''), name) INTO v_tgt_name FROM public.contractors WHERE id = p_target_contractor;
      v_dest := jsonb_build_object(
        'contractor_name', v_tgt_name,
        'order_number', CASE WHEN v_tgt.id IS NULL THEN NULL ELSE v_tgt.order_number END,
        'nova_os', v_tgt.id IS NULL,
        'qty_before', COALESCE(v_tgt.quantity, 0),
        'qty_after', COALESCE(v_tgt.quantity, 0) + v_n,
        'unit_price', v_price,
        'value_before', COALESCE(v_tgt.total_value, 0),
        'value_after', round((COALESCE(v_tgt.quantity, 0) + v_n) * v_price, 2));
      v_note := 'O destino recebe a OS com o mesmo R$/par da OS de origem. Título só nasce quando os pares voltarem.';
    END IF;
  ELSIF p_action = 'cancelar_saldo' THEN
    v_open_after := v_open - v_n;
    v_good_after := v_good_after + v_n;
    v_closes := v_open_after <= 0;
    v_note := 'Perda não gera título e não é descontada do prestador por aqui.';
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
      'closes', v_closes,
      'reprint', p_action IN ('reduzir_envio', 'transferir')),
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
    'saldo', jsonb_build_object(
      'em_aberto_before', v_open, 'em_aberto_after', v_open_after,
      'a_enviar_before', v_remaining, 'a_enviar_after', v_remaining_after,
      'voltou_before', COALESCE(v_part.received_pairs, 0), 'voltou_after', v_good_after,
      'producao_liberada_before', (SELECT COALESCE(SUM(r.pairs), 0) FROM public.atelier_job_receipts r WHERE r.part_id = v_part.id AND r.reversed_at IS NULL),
      'producao_liberada_after', (SELECT COALESCE(SUM(r.pairs), 0) FROM public.atelier_job_receipts r WHERE r.part_id = v_part.id AND r.reversed_at IS NULL)
        + CASE WHEN p_action = 'receber_parcial' THEN v_n WHEN p_action = 'estornar_devolucao' THEN -v_rcpt.pairs ELSE 0 END));
END;
$function$;
REVOKE ALL ON FUNCTION public.atelier_ajuste_previa(uuid, text, jsonb, uuid, integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atelier_ajuste_previa(uuid, text, jsonb, uuid, integer, uuid) TO authenticated, service_role;
