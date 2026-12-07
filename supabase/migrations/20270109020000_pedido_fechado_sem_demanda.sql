-- =============================================================================
-- Pedido fechado não tem mais demanda (tiras, OC automática, cabedal, PCP)
-- =============================================================================
-- Carimbo 20270109020000. 20270109010000 já é a migration do PR #882
-- (OS de tira em que o prestador fornece o material). Não reutiliza
-- 20270108010000 (PR #875, já em main) nem 20270108040000 (já aplicada).
-- Não mexe no cron do worker de tiras.
--
-- Entregue NÃO é status de sale_orders. A máquina de estados
-- (src/lib/saleOrderStateMachine.ts) não tem Entregue, e a base medida em
-- 07/12/2026 também não (Faturado, Rascunho, Aprovado, Cancelado, Finalizado
-- s/ NF, Em Produção, Concluído). Entregue é rótulo de OS de prestador, de
-- linha de OS consolidada e de adiantamento de RH. is_closed_sale_order_status
-- continua com Faturado, Expedido, Concluído, Finalizado s/ NF, Cancelado
-- e Cancelada. Soft-delete (deleted_at) fecha a demanda mesmo com status
-- Aprovado/Em Produção — isso mora em sale_order_is_closed_for_demand.
--
-- Quando o PV passa a fechado ou é excluído (gatilho), ou quando um job
-- atrasado do worker encontra o PV já fechado, on_sale_order_closed:
--   * tiras: encerra demanda corrente planned/suspended/pending/allocated
--     e fulfilled com fulfilled_m = 0 (fantasma: cancelled_m = bruto e o
--     status mentia fulfilled). Motivo "pedido fechado". Reserva não
--     consumida é liberada. OC/OS já enviada, exportada, recebida ou
--     parcial não é alterada. Rascunho/aprovada não enviada vira pendência,
--     sem apagar o documento nem a contribuição que ancora a OC aberta.
--   * OC automática de material (per_pv, auto_pv agrupada, cabedal_prep) e
--     OC de tira (strap_demand): mesma regra de documento. Contribuição de
--     tira ainda sem OC é cancelada.
--   * preparação de cabedal (open/planned/stale), dublagem (open/reserved)
--     e sugestão de PCP/MRP (open/accepted) encerram com motivo. Job de
--     cabedal já enviado ou com OS não é cancelado.
--   * enqueue de tira, reconcile, reprocess (reativar suspensa),
--     materialize de cabedal/dublagem, preview/compute de OC automática,
--     commit de comprometimento e onda automática ignoram PV fechado.
--
-- Backfill de DADO: só as 10 demandas fantasma do PV-00168. Não chama
-- on_sale_order_closed.
-- =============================================================================

COMMENT ON FUNCTION public.is_closed_sale_order_status(text) IS
  'PV fora da demanda: Faturado, Expedido, Concluido, Finalizado s/ NF, Cancelado, Cancelada. Entregue NAO e status de sale_orders (maquina de estados e a base nao tem esse valor; Entregue e rotulo de OS de prestador, linha consolidada ou adiantamento de RH). Soft-delete fecha a demanda por sale_order_is_closed_for_demand, nao por este predicado.';

CREATE OR REPLACE FUNCTION public.sale_order_is_closed_for_demand(p_sale_order_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.sale_orders so
     WHERE so.id = p_sale_order_id
       AND (
         so.deleted_at IS NOT NULL
         OR public.is_closed_sale_order_status(so.status)
       )
  );
$$;

COMMENT ON FUNCTION public.sale_order_is_closed_for_demand(uuid) IS
  'pedido_fechado_20270109020000: true quando o PV foi excluido (deleted_at) ou o status esta em is_closed_sale_order_status. Entregue nao entra.';

REVOKE ALL ON FUNCTION public.sale_order_is_closed_for_demand(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sale_order_is_closed_for_demand(uuid)
  TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.purchase_order_document_is_frozen(p_purchase_order_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.purchase_orders po
     WHERE po.id = p_purchase_order_id
       AND (
         po.exported_at IS NOT NULL
         OR po.received_at IS NOT NULL
         OR po.received_date IS NOT NULL
         OR lower(btrim(coalesce(po.status, ''))) IN (
           'parcial', 'partial', 'received', 'receiving',
           'sent', 'enviada', 'enviado', 'exported', 'exportada'
         )
       )
  );
$$;

COMMENT ON FUNCTION public.purchase_order_document_is_frozen(uuid) IS
  'pedido_fechado_20270109020000: OC parcial, recebida, enviada ou exportada nao e alterada nem vira pendencia.';

REVOKE ALL ON FUNCTION public.purchase_order_document_is_frozen(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.purchase_order_document_is_frozen(uuid)
  TO authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.closed_order_document_pendencies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_order_id uuid NOT NULL REFERENCES public.sale_orders(id) ON DELETE CASCADE,
  document_kind text NOT NULL,
  purchase_order_id uuid REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  service_order_id uuid REFERENCES public.service_orders(id) ON DELETE CASCADE,
  reason text NOT NULL DEFAULT 'pedido fechado',
  detail text,
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  CONSTRAINT closed_order_document_pendencies_kind_ck
    CHECK (document_kind IN ('purchase_order', 'service_order')),
  CONSTRAINT closed_order_document_pendencies_status_ck
    CHECK (status IN ('open', 'resolved')),
  CONSTRAINT closed_order_document_pendencies_doc_ck CHECK (
    (document_kind = 'purchase_order'
      AND purchase_order_id IS NOT NULL
      AND service_order_id IS NULL)
    OR (document_kind = 'service_order'
      AND service_order_id IS NOT NULL
      AND purchase_order_id IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS closed_order_document_pendencies_po_open_uq
  ON public.closed_order_document_pendencies (sale_order_id, purchase_order_id)
  WHERE status = 'open' AND purchase_order_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS closed_order_document_pendencies_os_open_uq
  ON public.closed_order_document_pendencies (sale_order_id, service_order_id)
  WHERE status = 'open' AND service_order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS closed_order_document_pendencies_open_idx
  ON public.closed_order_document_pendencies (sale_order_id)
  WHERE status = 'open';

ALTER TABLE public.closed_order_document_pendencies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS closed_order_document_pendencies_select
  ON public.closed_order_document_pendencies;
CREATE POLICY closed_order_document_pendencies_select
  ON public.closed_order_document_pendencies
  FOR SELECT TO authenticated
  USING (public.is_approved_user());

REVOKE ALL ON public.closed_order_document_pendencies FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.closed_order_document_pendencies FROM authenticated;
GRANT SELECT ON public.closed_order_document_pendencies TO authenticated;
GRANT ALL ON public.closed_order_document_pendencies TO service_role;

COMMENT ON TABLE public.closed_order_document_pendencies IS
  'pedido_fechado_20270109020000: OC/OS de rascunho ou aprovada ainda nao enviada, de um PV que fechou. O documento nao e cancelado nem apagado; alguem decide.';

SELECT public.aplicar_bloqueio_operador_corte();

CREATE OR REPLACE FUNCTION public.on_sale_order_closed(
  p_sale_order_id uuid,
  p_reason text DEFAULT 'pedido fechado'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reason text := coalesce(nullif(btrim(p_reason), ''), 'pedido fechado');
  v_demands integer := 0;
  v_reservations integer := 0;
  v_contrib integer := 0;
  v_batch integer := 0;
  v_cabedal integer := 0;
  v_jobs integer := 0;
  v_dublagem integer := 0;
  v_mrp integer := 0;
  v_pend_po integer := 0;
  v_pend_os integer := 0;
  v_enqueued integer := 0;
  v_closed_ids uuid[] := ARRAY[]::uuid[];
  v_variants uuid[] := ARRAY[]::uuid[];
  v_variant uuid;
  v_key text;
BEGIN
  IF NOT public.sale_order_is_closed_for_demand(p_sale_order_id) THEN
    RETURN jsonb_build_object(
      'skipped', true,
      'reason', 'pv_aberto',
      'sale_order_id', p_sale_order_id
    );
  END IF;

  WITH closed AS (
    UPDATE public.sale_order_strap_demands d
       SET status = 'cancelled',
           cancelled_m = greatest(
             coalesce(d.cancelled_m, 0),
             d.gross_required_m - coalesce(d.fulfilled_m, 0)
           ),
           finished_stock_reserved_m = 0,
           base_reserved_m = 0,
           suspension_reason = 'pedido fechado',
           calculation_explanation = coalesce(d.calculation_explanation, '{}'::jsonb)
             || jsonb_build_object(
               'closed_reason', 'pedido fechado',
               'closed_detail', v_reason,
               'closed_by', 'on_sale_order_closed'
             ),
           updated_at = now()
     WHERE d.sale_order_id = p_sale_order_id
       AND d.is_current
       AND d.status NOT IN ('cancelled', 'superseded')
       AND (
         d.status IN ('pending', 'planned', 'suspended', 'allocated')
         OR (d.status = 'fulfilled' AND coalesce(d.fulfilled_m, 0) = 0)
       )
    RETURNING d.id, d.strap_variant_id
  )
  SELECT coalesce(count(*)::integer, 0),
         coalesce(array_agg(id), ARRAY[]::uuid[]),
         coalesce(array_agg(DISTINCT strap_variant_id), ARRAY[]::uuid[])
    INTO v_demands, v_closed_ids, v_variants
    FROM closed;

  IF v_closed_ids IS NULL THEN
    v_closed_ids := ARRAY[]::uuid[];
  END IF;
  IF v_variants IS NULL THEN
    v_variants := ARRAY[]::uuid[];
  END IF;

  UPDATE public.material_reservations r
     SET status = 'cancelled',
         quantity_reserved = coalesce(r.quantity_consumed, 0),
         updated_at = now(),
         notes = concat_ws(' · ', nullif(r.notes, ''), 'pedido fechado')
   WHERE r.status IN ('reserved', 'partially_consumed')
     AND coalesce(r.quantity_consumed, 0) = 0
     AND (
       r.sale_order_id = p_sale_order_id
       OR r.sale_order_strap_demand_id = ANY (v_closed_ids)
     )
     AND (
       coalesce(r.metadata ->> 'kind', '') IN ('pv_commitment', 'component', 'atelier_prep')
       OR r.sale_order_strap_demand_id IS NOT NULL
       OR coalesce(r.source, '') IN (
         'strap_engine_finished', 'strap_engine_base', 'strap_demand'
       )
     )
     -- OS/job já enviado continua com a reserva: o documento não se desfaz.
     AND NOT (
       coalesce(r.metadata ->> 'kind', '') = 'atelier_prep'
       AND EXISTS (
         SELECT 1
           FROM public.cabedal_prep_jobs j
          WHERE j.sale_order_id = p_sale_order_id
            AND j.id::text = r.metadata ->> 'job_id'
            AND (j.sent_at IS NOT NULL OR j.received_at IS NOT NULL)
       )
     )
     AND NOT EXISTS (
       SELECT 1
         FROM public.strap_production_batch_contributions c
         JOIN public.service_order_items i ON i.id = c.service_order_item_id
        WHERE c.sale_order_strap_demand_id = r.sale_order_strap_demand_id
          AND i.sent_at IS NOT NULL
     );
  GET DIAGNOSTICS v_reservations = ROW_COUNT;

  -- Sem OC ainda: não há documento para decidir. Libera a contribuição.
  UPDATE public.purchase_demand_contributions c
     SET status = 'cancelled',
         suspension_reason = 'pedido fechado',
         updated_at = now()
   WHERE c.sale_order_id = p_sale_order_id
     AND c.purchase_order_id IS NULL
     AND c.status IN ('proposed', 'awaiting_approval', 'suspended');
  GET DIAGNOSTICS v_contrib = ROW_COUNT;

  -- Plano de lote ainda sem OS. Com OS, a pendência fica no documento.
  UPDATE public.strap_production_batch_contributions c
     SET status = 'superseded',
         updated_at = now()
   WHERE c.sale_order_strap_demand_id = ANY (v_closed_ids)
     AND c.status = 'planned'
     AND c.service_order_item_id IS NULL;
  GET DIAGNOSTICS v_batch = ROW_COUNT;

  UPDATE public.cabedal_prep_demands d
     SET status = 'cancelled',
         stale_reason = 'pedido fechado',
         updated_at = now()
   WHERE d.sale_order_id = p_sale_order_id
     AND d.status IN ('open', 'planned', 'stale');
  GET DIAGNOSTICS v_cabedal = ROW_COUNT;

  UPDATE public.cabedal_prep_jobs j
     SET pipeline_status = 'cancelled',
         updated_at = now()
   WHERE j.sale_order_id = p_sale_order_id
     AND j.pipeline_status IS DISTINCT FROM 'cancelled'
     AND j.sent_at IS NULL
     AND j.received_at IS NULL
     AND j.service_order_id IS NULL;
  GET DIAGNOSTICS v_jobs = ROW_COUNT;

  UPDATE public.dublagem_demands d
     SET status = 'cancelled',
         notes = concat_ws(E'\n', nullif(d.notes, ''), 'pedido fechado'),
         updated_at = now()
   WHERE d.sale_order_id = p_sale_order_id
     AND d.status IN ('open', 'reserved');
  GET DIAGNOSTICS v_dublagem = ROW_COUNT;

  UPDATE public.mrp_suggestions s
     SET status = 'cancelled',
         resolved_at = now(),
         resolved_by = 'system:pedido_fechado',
         notes = concat_ws(E'\n', nullif(s.notes, ''), 'pedido fechado'),
         updated_at = now()
   WHERE s.status IN ('open', 'accepted')
     AND (
       s.sale_order_id = p_sale_order_id
       OR s.order_id IN (
         SELECT o.id FROM public.orders o WHERE o.sale_order_id = p_sale_order_id
       )
     );
  GET DIAGNOSTICS v_mrp = ROW_COUNT;

  INSERT INTO public.closed_order_document_pendencies (
    sale_order_id, document_kind, purchase_order_id, reason, detail
  )
  SELECT p_sale_order_id, 'purchase_order', po.id, 'pedido fechado', v_reason
    FROM public.purchase_orders po
   WHERE po.source_type IN ('per_pv', 'auto_pv', 'cabedal_prep', 'strap_demand')
     AND po.cancelled_at IS NULL
     AND lower(btrim(coalesce(po.status, ''))) IN (
       'draft', 'suggested', 'pending', 'pendente', 'approved', 'aprovada'
     )
     AND NOT public.purchase_order_document_is_frozen(po.id)
     AND (
       p_sale_order_id = ANY (coalesce(po.source_pv_ids, '{}'::uuid[]))
       OR p_sale_order_id = ANY (coalesce(po.linked_sale_order_ids, '{}'::uuid[]))
       OR EXISTS (
         SELECT 1
           FROM public.purchase_demand_contributions c
          WHERE c.purchase_order_id = po.id
            AND c.sale_order_id = p_sale_order_id
            AND c.status NOT IN ('cancelled', 'superseded')
       )
     )
     AND NOT EXISTS (
       SELECT 1
         FROM public.closed_order_document_pendencies p
        WHERE p.sale_order_id = p_sale_order_id
          AND p.purchase_order_id = po.id
          AND p.status = 'open'
     );
  GET DIAGNOSTICS v_pend_po = ROW_COUNT;

  INSERT INTO public.closed_order_document_pendencies (
    sale_order_id, document_kind, service_order_id, reason, detail
  )
  SELECT DISTINCT p_sale_order_id, 'service_order', so.id, 'pedido fechado', v_reason
    FROM public.service_orders so
   WHERE lower(btrim(coalesce(so.status, ''))) IN ('pendente', 'pending', 'draft', 'rascunho')
     AND (
       so.sale_order_id = p_sale_order_id
       OR EXISTS (
         SELECT 1
           FROM public.cabedal_prep_jobs j
          WHERE j.service_order_id = so.id
            AND j.sale_order_id = p_sale_order_id
       )
       OR EXISTS (
         SELECT 1
           FROM public.service_order_items i
           JOIN public.strap_production_batch_contributions c
             ON c.service_order_item_id = i.id
          WHERE i.service_order_id = so.id
            AND (
              c.sale_order_strap_demand_id = ANY (v_closed_ids)
              OR EXISTS (
                SELECT 1
                  FROM public.sale_order_strap_demands d
                 WHERE d.id = c.sale_order_strap_demand_id
                   AND d.sale_order_id = p_sale_order_id
              )
            )
       )
     )
     AND NOT EXISTS (
       SELECT 1
         FROM public.service_order_items i
        WHERE i.service_order_id = so.id
          AND i.sent_at IS NOT NULL
     )
     AND NOT EXISTS (
       SELECT 1
         FROM public.closed_order_document_pendencies p
        WHERE p.sale_order_id = p_sale_order_id
          AND p.service_order_id = so.id
          AND p.status = 'open'
     );
  GET DIAGNOSTICS v_pend_os = ROW_COUNT;

  FOREACH v_variant IN ARRAY v_variants LOOP
    v_key := format('pedido-fechado:%s:%s', p_sale_order_id, v_variant);
    IF NOT EXISTS (
      SELECT 1
        FROM public.strap_demand_jobs j
       WHERE j.idempotency_key = v_key
         AND j.status IN ('queued', 'retry', 'processing', 'completed')
    ) THEN
      PERFORM public.enqueue_strap_demand_job(
        'strap_variant',
        v_variant,
        0,
        0,
        'sale_order_cancelled',
        jsonb_build_object(
          'strap_variant_id', v_variant,
          'reason', 'pedido_fechado',
          'sale_order_id', p_sale_order_id
        ),
        v_key,
        gen_random_uuid()
      );
      v_enqueued := v_enqueued + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'closed', true,
    'reason', 'pedido fechado',
    'detail', v_reason,
    'sale_order_id', p_sale_order_id,
    'strap_demands', v_demands,
    'reservations_released', v_reservations,
    'strap_contributions_without_po', v_contrib,
    'batch_contributions_released', v_batch,
    'cabedal_demands', v_cabedal,
    'cabedal_jobs_without_os', v_jobs,
    'dublagem_demands', v_dublagem,
    'mrp_suggestions', v_mrp,
    'purchase_order_pendencies', v_pend_po,
    'service_order_pendencies', v_pend_os,
    'variant_jobs', v_enqueued
  );
END;
$$;

COMMENT ON FUNCTION public.on_sale_order_closed(uuid, text) IS
  'pedido_fechado_20270109020000: encerra demanda de tira, cabedal, dublagem e PCP de um PV fechado ou excluido. OC/OS enviada, exportada, recebida ou parcial nao muda. Rascunho/aprovada nao enviada vira pendencia.';

REVOKE ALL ON FUNCTION public.on_sale_order_closed(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.on_sale_order_closed(uuid, text) TO service_role;

-- -----------------------------------------------------------------------------
-- Gatilho único: fechar ou excluir o PV chama on_sale_order_closed.
-- Aprovar / produzir / mudar agenda continua enfileirando tira.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_enqueue_strap_demands_on_sale_order_confirm()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event text;
BEGIN
  IF (
       NEW.deleted_at IS NOT NULL
       AND OLD.deleted_at IS NULL
     )
     OR (
       public.is_closed_sale_order_status(NEW.status)
       AND OLD.status IS DISTINCT FROM NEW.status
     ) THEN
    PERFORM public.on_sale_order_closed(
      NEW.id,
      CASE
        WHEN NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN 'soft_delete'
        ELSE 'status_fechado'
      END
    );
  END IF;

  -- Save documental (writer atomic) nao re-enfileira demanda.
  IF EXISTS (
    SELECT 1
      FROM public.sale_order_atomic_writer_contexts context
     WHERE context.backend_pid = pg_backend_pid()
       AND context.transaction_id = txid_current()
       AND context.operation = 'update'
       AND context.sale_order_id = NEW.id
  ) THEN
    RETURN NEW;
  END IF;

  -- Restore: volta a puxar demanda se o status ainda é operacional.
  IF NEW.deleted_at IS NULL
     AND OLD.deleted_at IS NOT NULL
     AND NEW.status IN ('Aprovado', 'Em Produção')
     AND NOT public.is_closed_sale_order_status(NEW.status) THEN
    v_event := CASE WHEN NEW.status = 'Em Produção'
      THEN 'direct_production' ELSE 'approved' END;
    PERFORM public.enqueue_sale_order_strap_demands(
      NEW.id, v_event, gen_random_uuid());
    RETURN NEW;
  END IF;

  IF NEW.deleted_at IS NOT NULL
     OR public.is_closed_sale_order_status(NEW.status) THEN
    RETURN NEW;
  END IF;

  IF NEW.status IN ('Aprovado', 'Em Produção')
     AND OLD.status IS DISTINCT FROM NEW.status THEN
    v_event := CASE WHEN NEW.status = 'Em Produção'
      THEN 'direct_production' ELSE 'approved' END;
    PERFORM public.enqueue_sale_order_strap_demands(
      NEW.id, v_event, gen_random_uuid());
  ELSIF NEW.status IN ('Aprovado', 'Em Produção')
     AND (
       NEW.billing_week IS DISTINCT FROM OLD.billing_week
       OR NEW.delivery_month IS DISTINCT FROM OLD.delivery_month
       OR NEW.delivery_week IS DISTINCT FROM OLD.delivery_week
       OR NEW.delivery_deadline IS DISTINCT FROM OLD.delivery_deadline
     ) THEN
    PERFORM public.enqueue_sale_order_strap_demands(
      NEW.id, 'schedule_changed', gen_random_uuid());
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.tg_enqueue_strap_demands_on_sale_order_confirm()
  FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION public.tg_enqueue_strap_demands_on_sale_order_confirm() IS
  'pedido_fechado_20270109020000: status fechado ou soft-delete chama on_sale_order_closed. Aprovacao, producao e agenda seguem enfileirando tira so de PV aberto.';

-- -----------------------------------------------------------------------------
-- enqueue: PV fechado ou excluído não cria job (nem cancelled).
-- -----------------------------------------------------------------------------
DO $patch_enqueue$
DECLARE
  v_def text;
  v_fn regprocedure := 'public.enqueue_sale_order_strap_demands(uuid,text,uuid)'::regprocedure;
  -- A cauda NÃO inclui o END IF anterior. O marcador da 65100 é montado em
  -- partes para este arquivo não virar a migration canônica daquele sync.
  v_sync_tail text;
  v_before_sync text;
  v_guard text;
  v_before_sync_to text;
  v_after_lock text := $n$  IF NOT FOUND THEN RAISE EXCEPTION 'PV nao encontrado'; END IF;$n$;
  v_after_lock_to text := $n$  IF NOT FOUND THEN RAISE EXCEPTION 'PV nao encontrado'; END IF;
  IF v_so.deleted_at IS NOT NULL
     OR public.is_closed_sale_order_status(v_so.status) THEN
    RETURN NULL;
  END IF;$n$;
  v_pairs_before integer;
  v_pairs_after integer;
BEGIN
  v_sync_tail := E'  -- strass_buy_ready_sku_reserva_'
    || '20270101065100'
    || E'\n  PERFORM public.sync_buy_ready_strap_sku_reservations_for_sale_order(';
  v_before_sync := E'  END IF;\n' || v_sync_tail;
  v_guard := $n$  -- pedido_fechado_20270109020000: PV fechado/excluido nao gera demanda.
  IF EXISTS (
    SELECT 1
      FROM public.sale_orders so
     WHERE so.id = p_sale_order_id
       AND (
         so.deleted_at IS NOT NULL
         OR public.is_closed_sale_order_status(so.status)
       )
  ) THEN
    RETURN NULL;
  END IF;
$n$;
  -- Um END IF só: o que fecha o IF anterior. O IF novo tem o seu, e a cauda
  -- do sync começa no comentário, não num segundo END IF.
  v_before_sync_to := E'  END IF;\n' || v_guard || v_sync_tail;

  v_def := pg_get_functiondef(v_fn);
  IF position('pedido_fechado_20270109020000: PV fechado/excluido nao gera demanda' IN v_def) > 0 THEN
    RAISE NOTICE 'enqueue_sale_order_strap_demands ja ignora PV fechado';
    RETURN;
  END IF;
  IF position(v_before_sync IN v_def) = 0 THEN
    RAISE EXCEPTION 'enqueue_sale_order_strap_demands: ancora antes do sync nao encontrada';
  END IF;
  IF (length(v_def) - length(replace(v_def, v_before_sync, ''))) / length(v_before_sync) <> 1 THEN
    RAISE EXCEPTION 'enqueue_sale_order_strap_demands: ancora antes do sync nao e unica';
  END IF;
  IF position(v_after_lock IN v_def) = 0 THEN
    RAISE EXCEPTION 'enqueue_sale_order_strap_demands: ancora do PV nao encontrado nao encontrada';
  END IF;
  IF (length(v_def) - length(replace(v_def, v_after_lock, ''))) / length(v_after_lock) <> 1 THEN
    RAISE EXCEPTION 'enqueue_sale_order_strap_demands: ancora do PV nao encontrado nao e unica';
  END IF;

  v_pairs_before := regexp_count(v_def, 'END IF;[[:space:]]*END IF;');
  v_def := replace(v_def, v_before_sync, v_before_sync_to);
  v_def := replace(v_def, v_after_lock, v_after_lock_to);
  v_pairs_after := regexp_count(v_def, 'END IF;[[:space:]]*END IF;');
  IF v_pairs_after > v_pairs_before
     OR position(E'END IF;\n  END IF;\n  -- strass_buy_ready_sku_reserva_' IN v_def) > 0 THEN
    RAISE EXCEPTION 'enqueue_sale_order_strap_demands: END IF duplicado consecutivo apos o patch';
  END IF;

  BEGIN
    EXECUTE v_def;
  EXCEPTION
    WHEN syntax_error THEN
      RAISE EXCEPTION 'enqueue_sale_order_strap_demands: funcao resultante nao compila: %', SQLERRM;
  END;
END;
$patch_enqueue$;

-- -----------------------------------------------------------------------------
-- Worker: job de PV fechado/excluído encerra o restante. Cancelled de PV
-- fechado também. O no_op pv_fechado / pv_excluido deixa de ser o fim.
-- -----------------------------------------------------------------------------
DO $patch_process$
DECLARE
  v_def text;
  v_fn regprocedure := 'public.process_strap_demand_job(uuid,text)'::regprocedure;
  v_cancelled_from text := $n$    ELSIF v_job.event_type='cancelled' THEN
      SELECT coalesce(array_agg(DISTINCT d.strap_variant_id),ARRAY[]::uuid[])$n$;
  v_cancelled_to text := $n$    ELSIF v_job.event_type='cancelled' THEN
      IF public.sale_order_is_closed_for_demand(v_job.source_id) THEN
        v_result := public.on_sale_order_closed(v_job.source_id, 'job_cancelled');
      ELSE
      SELECT coalesce(array_agg(DISTINCT d.strap_variant_id),ARRAY[]::uuid[])$n$;
  v_result_from text := $n$      v_result:=jsonb_build_object('cancelled',true,'variants',to_jsonb(v_affected));
    ELSIF EXISTS ($n$;
  v_result_to text := $n$      v_result:=jsonb_build_object('cancelled',true,'variants',to_jsonb(v_affected));
      END IF;
    ELSIF EXISTS ($n$;
  v_excluido_from text := $n$      v_result := jsonb_build_object(
        'no_op', true,
        'reason', 'pv_excluido',
        'sale_order_id', v_job.source_id,
        'event_type', v_job.event_type
      );$n$;
  v_excluido_to text := $n$      v_result := public.on_sale_order_closed(v_job.source_id, 'job_pv_excluido');$n$;
  v_fechado_from text := $n$      v_result := jsonb_build_object(
        'no_op', true,
        'reason', 'pv_fechado',
        'sale_order_id', v_job.source_id,
        'event_type', v_job.event_type
      );$n$;
  v_fechado_to text := $n$      v_result := public.on_sale_order_closed(v_job.source_id, 'job_pv_fechado');$n$;
BEGIN
  v_def := pg_get_functiondef(v_fn);
  IF position('job_pv_fechado' IN v_def) > 0 THEN
    RAISE NOTICE 'process_strap_demand_job ja encerra PV fechado';
    RETURN;
  END IF;
  IF position(v_cancelled_from IN v_def) = 0
     OR position(v_result_from IN v_def) = 0
     OR position(v_excluido_from IN v_def) = 0
     OR position(v_fechado_from IN v_def) = 0 THEN
    RAISE EXCEPTION 'process_strap_demand_job: ancora de cancelled/pv_fechado nao encontrada';
  END IF;
  v_def := replace(v_def, v_cancelled_from, v_cancelled_to);
  v_def := replace(v_def, v_result_from, v_result_to);
  v_def := replace(v_def, v_excluido_from, v_excluido_to);
  v_def := replace(v_def, v_fechado_from, v_fechado_to);
  EXECUTE v_def;
END;
$patch_process$;

-- -----------------------------------------------------------------------------
-- reconcile ignora demanda de PV fechado (leitura e zeragem de reserva).
-- -----------------------------------------------------------------------------
DO $patch_reconcile$
DECLARE
  v_def text;
  v_fn regprocedure := 'public.reconcile_strap_variant(uuid,uuid,text)'::regprocedure;
  v_needle text := 'AND d.is_current';
  v_insert text := 'AND d.is_current AND NOT public.sale_order_is_closed_for_demand(d.sale_order_id)';
  v_hits integer;
BEGIN
  v_def := pg_get_functiondef(v_fn);
  IF position('sale_order_is_closed_for_demand(d.sale_order_id)' IN v_def) > 0 THEN
    RAISE NOTICE 'reconcile_strap_variant ja ignora PV fechado';
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_needle, ''))) / length(v_needle);
  IF v_hits <> 3 THEN
    RAISE EXCEPTION 'reconcile_strap_variant: AND d.is_current achado % vez(es), esperado 3', v_hits;
  END IF;
  EXECUTE replace(v_def, v_needle, v_insert);
END;
$patch_reconcile$;

-- -----------------------------------------------------------------------------
-- reprocess não reabre demanda suspensa de PV fechado antes de reconciliar.
-- -----------------------------------------------------------------------------
DO $patch_reprocess$
DECLARE
  v_def text;
  v_fn regprocedure := 'public.reprocess_strap_planning_after_config(text,uuid)'::regprocedure;
  -- A cláusula WHERE sozinha existe duas vezes: demandas do PV (tem
  -- sale_order_id) e piso de estoque (não tem). A âncora inclui a tabela.
  v_needle text := $n$  UPDATE public.sale_order_strap_demands SET
    status=coalesce(suspended_from_status,'pending'),suspended_from_status=NULL,
    suspension_reason=NULL,suspended_at=NULL,suspended_by=NULL,correlation_id=p_correlation_id
   WHERE is_current AND status='suspended'
     AND suspension_reason='Capacidade diaria do executor nao cadastrada';$n$;
  v_insert text := $n$  UPDATE public.sale_order_strap_demands SET
    status=coalesce(suspended_from_status,'pending'),suspended_from_status=NULL,
    suspension_reason=NULL,suspended_at=NULL,suspended_by=NULL,correlation_id=p_correlation_id
   WHERE is_current AND status='suspended'
     AND suspension_reason='Capacidade diaria do executor nao cadastrada'
     AND NOT public.sale_order_is_closed_for_demand(sale_order_id);$n$;
  v_hits integer;
  v_floor text;
BEGIN
  v_def := pg_get_functiondef(v_fn);
  IF position(E'Capacidade diaria do executor nao cadastrada''\n     AND NOT public.sale_order_is_closed_for_demand(sale_order_id)' IN v_def) > 0 THEN
    RAISE NOTICE 'reprocess_strap_planning_after_config ja ignora PV fechado nas demandas';
    RETURN;
  END IF;
  IF position(v_needle IN v_def) = 0 THEN
    RAISE EXCEPTION 'reprocess_strap_planning_after_config: ancora do UPDATE de sale_order_strap_demands nao encontrada';
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_needle, ''))) / length(v_needle);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'reprocess_strap_planning_after_config: ancora do UPDATE de sale_order_strap_demands nao e unica (% vezes)', v_hits;
  END IF;
  v_def := replace(v_def, v_needle, v_insert);
  v_floor := substring(
    v_def
    FROM position('UPDATE public.strap_stock_floor_contributions SET' IN v_def)
    FOR 420
  );
  IF position('UPDATE public.strap_stock_floor_contributions SET' IN v_def) = 0 THEN
    RAISE EXCEPTION 'reprocess_strap_planning_after_config: perdeu o UPDATE de strap_stock_floor_contributions';
  END IF;
  IF position('sale_order_id' IN v_floor) > 0 THEN
    RAISE EXCEPTION 'reprocess_strap_planning_after_config: piso de estoque nao tem sale_order_id';
  END IF;
  BEGIN
    EXECUTE v_def;
  EXCEPTION
    WHEN syntax_error THEN
      RAISE EXCEPTION 'reprocess_strap_planning_after_config: funcao resultante nao compila: %', SQLERRM;
  END;
END;
$patch_reprocess$;

-- -----------------------------------------------------------------------------
-- Motores de geração: cabedal, dublagem, OC automática, compromisso, onda.
-- -----------------------------------------------------------------------------
DO $patch_materialize$
DECLARE
  v_name text;
  v_def text;
  v_fn regprocedure;
  v_needle text := $n$  IF v_status NOT IN ('Aprovado', 'Em Produção') THEN
    RETURN jsonb_build_object('skipped', true, 'reason', 'status_not_aprovado', 'status', v_status);
  END IF;$n$;
  v_insert text := $n$  IF v_status NOT IN ('Aprovado', 'Em Produção')
     OR public.is_closed_sale_order_status(v_status) THEN
    RETURN jsonb_build_object('skipped', true, 'reason', 'status_not_aprovado', 'status', v_status);
  END IF;$n$;
BEGIN
  FOREACH v_name IN ARRAY ARRAY[
    'public.materialize_cabedal_prep_demands(uuid)',
    'public.materialize_dublagem_demands(uuid)'
  ]
  LOOP
    v_fn := v_name::regprocedure;
    v_def := pg_get_functiondef(v_fn);
    IF position('OR public.is_closed_sale_order_status(v_status)' IN v_def) > 0 THEN
      RAISE NOTICE '% ja ignora PV fechado', v_name;
      CONTINUE;
    END IF;
    IF (length(v_def) - length(replace(v_def, v_needle, ''))) / length(v_needle) <> 1 THEN
      RAISE EXCEPTION '%: ancora de status nao e unica', v_name;
    END IF;
    EXECUTE replace(v_def, v_needle, v_insert);
  END LOOP;
END;
$patch_materialize$;

DO $patch_preview$
DECLARE
  v_def text;
  v_fn regprocedure := 'public.preview_auto_purchase_orders_base(uuid[])'::regprocedure;
  v_needle text := $n$    AND so.status IN ('Aprovado', 'Em Produção')
       AND so.order_number <> ALL (v_exclude)$n$;
  v_insert text := $n$    AND so.status IN ('Aprovado', 'Em Produção')
       AND NOT public.is_closed_sale_order_status(so.status)
       AND so.order_number <> ALL (v_exclude)$n$;
BEGIN
  v_def := pg_get_functiondef(v_fn);
  IF position('NOT public.is_closed_sale_order_status(so.status)' IN v_def) > 0 THEN
    RAISE NOTICE 'preview_auto_purchase_orders_base ja ignora PV fechado';
    RETURN;
  END IF;
  IF (length(v_def) - length(replace(v_def, v_needle, ''))) / length(v_needle) <> 1 THEN
    RAISE EXCEPTION 'preview_auto_purchase_orders_base: ancora de status nao e unica';
  END IF;
  EXECUTE replace(v_def, v_needle, v_insert);
END;
$patch_preview$;

DO $patch_compute$
DECLARE
  v_def text;
  v_fn regprocedure := 'public.compute_per_pv_purchase_needs(uuid[])'::regprocedure;
  v_needle text := $n$        SELECT unnest(COALESCE(p_pv_ids, ARRAY[]::uuid[]))$n$;
  v_insert text := $n$        SELECT so.id
          FROM public.sale_orders so
         WHERE so.id = ANY (COALESCE(p_pv_ids, ARRAY[]::uuid[]))
           AND so.deleted_at IS NULL
           AND NOT public.is_closed_sale_order_status(so.status)$n$;
BEGIN
  v_def := pg_get_functiondef(v_fn);
  IF position('NOT public.is_closed_sale_order_status(so.status)' IN v_def) > 0 THEN
    RAISE NOTICE 'compute_per_pv_purchase_needs ja ignora PV fechado';
    RETURN;
  END IF;
  IF (length(v_def) - length(replace(v_def, v_needle, ''))) / length(v_needle) <> 1 THEN
    RAISE EXCEPTION 'compute_per_pv_purchase_needs: unnest de p_pv_ids nao e unico';
  END IF;
  EXECUTE replace(v_def, v_needle, v_insert);
END;
$patch_compute$;

DO $patch_commit$
DECLARE
  v_def text;
  v_fn regprocedure := 'public.commit_sale_order_material_demand(uuid)'::regprocedure;
  v_needle text := $n$BEGIN
  IF NOT public.is_approved_user()$n$;
  v_insert text := $n$BEGIN
  IF public.sale_order_is_closed_for_demand(p_sale_order_id) THEN
    RETURN jsonb_build_object('skipped', true, 'reason', 'pv_fechado', 'sale_order_id', p_sale_order_id);
  END IF;
  IF NOT public.is_approved_user()$n$;
BEGIN
  v_def := pg_get_functiondef(v_fn);
  IF position('reason'', ''pv_fechado''' IN v_def) > 0
     OR position('''pv_fechado''' IN v_def) > 0 THEN
    RAISE NOTICE 'commit_sale_order_material_demand ja ignora PV fechado';
    RETURN;
  END IF;
  IF (length(v_def) - length(replace(v_def, v_needle, ''))) / length(v_needle) <> 1 THEN
    RAISE EXCEPTION 'commit_sale_order_material_demand: ancora do BEGIN nao e unica';
  END IF;
  EXECUTE replace(v_def, v_needle, v_insert);
END;
$patch_commit$;

DO $patch_wave$
DECLARE
  v_def text;
  v_fn regprocedure := 'public.auto_create_wave_from_sale_order(uuid)'::regprocedure;
  v_needle text := $n$BEGIN
  -- Buscar threshold configurável (fallback 5)$n$;
  v_insert text := $n$BEGIN
  IF public.sale_order_is_closed_for_demand(p_sale_order_id) THEN
    RETURN NULL;
  END IF;
  -- Buscar threshold configurável (fallback 5)$n$;
BEGIN
  v_def := pg_get_functiondef(v_fn);
  IF position('sale_order_is_closed_for_demand(p_sale_order_id)' IN v_def) > 0 THEN
    RAISE NOTICE 'auto_create_wave_from_sale_order ja ignora PV fechado';
    RETURN;
  END IF;
  IF position(v_needle IN v_def) = 0 THEN
    RAISE EXCEPTION 'auto_create_wave_from_sale_order: ancora do threshold nao encontrada';
  END IF;
  EXECUTE replace(v_def, v_needle, v_insert);
END;
$patch_wave$;

-- -----------------------------------------------------------------------------
-- Backfill: só os fantasmas do PV-00168 (fulfilled, fulfilled_m = 0,
-- cancelled_m já cobre o bruto). Não chama on_sale_order_closed.
-- -----------------------------------------------------------------------------
DO $backfill_pv_00168$
DECLARE
  v_n integer := 0;
BEGIN
  UPDATE public.sale_order_strap_demands d
     SET status = 'cancelled',
         suspension_reason = 'pedido fechado',
         calculation_explanation = coalesce(d.calculation_explanation, '{}'::jsonb)
           || jsonb_build_object(
             'closed_reason', 'pedido fechado',
             'closed_detail', 'backfill_fantasma_fulfilled_m_0',
             'closed_by', '20270109020000'
           ),
         updated_at = now()
    FROM public.sale_orders so
   WHERE so.id = d.sale_order_id
     AND so.order_number = 'PV-00168'
     AND d.is_current
     AND d.status = 'fulfilled'
     AND coalesce(d.fulfilled_m, 0) = 0
     AND coalesce(d.cancelled_m, 0) = d.gross_required_m;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RAISE NOTICE 'pedido_fechado_20270109020000: PV-00168 fantasmas encerrados = %', v_n;
END;
$backfill_pv_00168$;
