-- =============================================================================
-- E3 · Quadro único de OS (só leitura)
--
-- list_os_board() junta, numa leitura só, o que hoje fica espalhado:
--   • os[]      OS ativas (não concluídas/canceladas/arquivadas) de costura,
--               aviamento, palmilha e TIRAS ARTESANAIS, com saldo enviado / na
--               rua / a enviar e o semáforo do prazo (atrasado, vence hoje ou
--               amanhã, no prazo, sem prazo).
--               PV fechado (Faturado, Expedido, Concluído, Finalizado s/ NF,
--               Cancelado) ou apagado NÃO aparece — mesma regra do
--               saleOrderStateMachine.isClosedSaleOrder / DES-43.
--   • fechar[]  por prestador: o que já foi conferido e ainda não entrou num
--               fechamento (mesmo cálculo do E2). Valores só para admin/gerente.
-- Nada é gravado. Sem política nova (o acesso segue is_approved_user, que já
-- fecha para o Operador de corte — DES-42).
-- =============================================================================

CREATE OR REPLACE FUNCTION public.list_os_board()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_money boolean;
  v_os jsonb;
  v_fechar jsonb;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Sem permissão para ver o quadro de OS' USING ERRCODE = '42501';
  END IF;
  v_money := public.user_has_any_role(ARRAY['admin', 'gerente']);

  WITH base AS (
    SELECT so.id, so.order_number, so.contractor_id, COALESCE(so.internal_execution, false) AS internal,
           so.quantity, so.unit_price, so.quoted_deadline, so.service_date, so.status,
           COALESCE(NULLIF(btrim(so.description), ''), so.material_name, so.artisanal_output_name, 'OS') AS description,
           COALESCE(so.target_sector, so.sector) AS sector,
           (so.canonical_strap_recipe_id IS NOT NULL OR so.artisanal_recipe_id IS NOT NULL
             OR EXISTS (SELECT 1 FROM public.v_strap_service_orders v WHERE v.id = so.id)) AS is_tira,
           pv.order_number AS pv_number, pv.status AS pv_status, pv.delivery_deadline AS pv_deadline,
           COALESCE(b.qty_dispatched, 0)::int AS sent,
           COALESCE(b.qty_returned_good, 0)::int AS good,
           COALESCE(b.qty_returned_defect, 0)::int AS defect,
           COALESCE(b.qty_loss, 0)::int AS loss,
           COALESCE(b.qty_in_field, 0)::int AS street,
           COALESCE(b.qty_to_dispatch, 0)::int AS to_send,
           b.last_return_at,
           (SELECT min(p.return_on) FROM public.atelier_job_parts p WHERE p.service_order_id = so.id) AS return_on
      FROM public.service_orders so
      LEFT JOIN public.sale_orders pv ON pv.id = COALESCE(so.sale_order_id, so.source_sale_order_id)
      LEFT JOIN public.v_service_order_balance b ON b.service_order_id = so.id
     WHERE public.normalize_service_order_status(so.status) NOT IN ('Concluído', 'Cancelado')
       AND so.archived_at IS NULL
       AND (pv.id IS NULL OR (
             pv.deleted_at IS NULL
             AND btrim(COALESCE(pv.status, '')) NOT IN
                 ('Faturado', 'Expedido', 'Concluído', 'Finalizado s/ NF', 'Cancelado', 'Cancelada')))
  ),
  shaped AS (
    SELECT base.*,
           COALESCE(base.quoted_deadline, base.return_on) AS deadline,
           CASE
             WHEN base.street > 0 THEN 'na_rua'
             WHEN base.to_send > 0 OR base.sent = 0 THEN 'a_enviar'
             ELSE 'na_rua'
           END AS stage
      FROM base
     WHERE base.quantity > 0 OR base.street > 0 OR base.to_send > 0
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', s.id,
           'osNumber', COALESCE(s.order_number, ''),
           'contractorId', s.contractor_id,
           'contractorName', CASE WHEN s.internal THEN 'Produção interna'
                                  ELSE COALESCE(NULLIF(c.trade_name, ''), NULLIF(c.name, ''), 'Sem prestador') END,
           'internal', s.internal,
           'kind', CASE WHEN s.is_tira THEN 'tira' ELSE 'servico' END,
           'sector', s.sector,
           'description', s.description,
           'saleOrderNumber', s.pv_number,
           'saleOrderStatus', s.pv_status,
           'saleOrderDeadline', s.pv_deadline,
           'planned', COALESCE(s.quantity, 0),
           'sent', s.sent,
           'street', s.street,
           'toSend', s.to_send,
           'received', s.good + s.defect + s.loss,
           'defect', s.defect,
           'loss', s.loss,
           'deadline', s.deadline,
           'serviceDate', s.service_date,
           'lastReturnAt', s.last_return_at,
           'stage', s.stage,
           'deadlineState', CASE
             WHEN s.stage <> 'na_rua' THEN NULL
             WHEN s.deadline IS NULL THEN 'sem_prazo'
             WHEN s.deadline < v_today THEN 'atrasado'
             WHEN s.deadline <= v_today + 1 THEN 'vence'
             ELSE 'no_prazo' END,
           'daysLate', CASE WHEN s.stage = 'na_rua' AND s.deadline < v_today THEN v_today - s.deadline ELSE 0 END,
           'valueOnStreet', CASE WHEN v_money THEN round(s.street * COALESCE(s.unit_price, 0), 2) END
         ) ORDER BY s.stage, s.deadline NULLS LAST, s.order_number), '[]'::jsonb)
    INTO v_os
    FROM shaped s
    LEFT JOIN public.contractors c ON c.id = s.contractor_id;

  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'contractorName')), '[]'::jsonb)
    INTO v_fechar
    FROM (
      SELECT jsonb_build_object(
               'contractorId', c.id,
               'contractorName', COALESCE(NULLIF(c.trade_name, ''), c.name),
               'paymentPeriod', c.payment_period,
               'period', jsonb_build_object('start', per.period_start, 'end', per.period_end),
               'lines', count(*),
               'goodPairs', COALESCE(sum(k.quantity) FILTER (WHERE k.line_kind = 'servico'), 0),
               'lostPairs', COALESCE(sum(k.quantity) FILTER (WHERE k.line_kind = 'perda'), 0),
               'previousPeriod', bool_or(k.previous_period),
               'netAmount', CASE WHEN v_money THEN COALESCE(sum(k.amount), 0) END
             ) AS x
        FROM public.contractors c
        CROSS JOIN LATERAL public.contractor_settlement_period(c.payment_period, v_today) per
        CROSS JOIN LATERAL public.contractor_settlement_candidates(c.id, per.period_start, per.period_end) k
       WHERE c.active AND COALESCE(c.payment_days, 0) < 999
       GROUP BY c.id, c.trade_name, c.name, c.payment_period, per.period_start, per.period_end
    ) t;

  RETURN jsonb_build_object(
    'generatedAt', now(),
    'today', v_today,
    'canSeeMoney', v_money,
    'os', v_os,
    'fechar', v_fechar
  );
END;
$$;

REVOKE ALL ON FUNCTION public.list_os_board() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_os_board() TO authenticated, service_role;

COMMENT ON FUNCTION public.list_os_board() IS
  'E3 · Quadro único de OS (só leitura): OS ativas com saldo e semáforo de prazo, sem PV fechado, e o que falta fechar por prestador.';
