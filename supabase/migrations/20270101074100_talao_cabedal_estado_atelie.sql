-- Painel de Talões: o cabedal passa a enxergar o fluxo do Ateliê.
--
-- Bug: talao_cabedal_estado só lia atelier_talao_os_items (OS por talão/QR).
-- O fluxo atual do Ateliê (Lançar e enviar · cabedal_prep_jobs + service_orders)
-- grava em outro lugar, então uma OP com cabedal enviado/recebido pelo Ateliê
-- aparecia no painel como "aguardando", sem prestador e sem OS — e, quando o
-- roteiro da OP não tem "Costura Cabedal" (ex.: só Aviamento no prestador),
-- aparecia até como "interno".
--
-- Correção: depois da OS por talão (que continua tendo prioridade), consulta os
-- jobs do Ateliê do item do pedido da OP (costura_cabedal / aviamento):
--   * algum job na rua (partially_sent, sent_to_contractor, realized,
--     partially_received)           -> prestador · na_rua · OS do envio
--   * todos recebidos/concluídos (received_at_factory, done) -> pronto
--   * senão                           -> aguardando, com "detalhe" por setor
-- Os jobs valem para todos os talões da OP (o Ateliê trabalha por item/cor).
-- Somente leitura (STABLE, SQL puro); não cria tabela.

CREATE OR REPLACE FUNCTION public.talao_cabedal_estado_atelie(p_order_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH op AS (
    SELECT o.sale_order_item_id AS item, o.sale_order_id AS so, upper(btrim(o.color)) AS cor
      FROM public.orders o
     WHERE o.id = p_order_id
  ),
  jobs AS (
    SELECT j.sector,
           CASE
             WHEN j.pipeline_status IN ('received_at_factory', 'done') THEN 'pronto'
             WHEN j.pipeline_status IN ('partially_sent', 'sent_to_contractor', 'realized', 'partially_received') THEN 'na_rua'
             WHEN j.pipeline_status IN ('in_progress', 'partially_done') THEN 'andamento'
             ELSE 'aguardando'
           END AS fase,
           (j.execution_mode = 'internal') AS interno,
           COALESCE(NULLIF(btrim(c.trade_name), ''), c.name) AS prestador,
           COALESCE(so.order_number, j.atelier_service_number) AS os,
           COALESCE(j.received_at, j.sent_at, j.updated_at) AS quando
      FROM op
      JOIN public.cabedal_prep_jobs j
        ON (op.item IS NOT NULL AND j.sale_order_item_id = op.item)
        OR (op.item IS NULL AND j.sale_order_id = op.so AND upper(btrim(j.color)) = op.cor)
      LEFT JOIN public.contractors c ON c.id = j.contractor_id
      LEFT JOIN public.service_orders so ON so.id = j.service_order_id
     WHERE j.sector IN ('costura_cabedal', 'aviamento')
       AND j.pipeline_status <> 'cancelled'
  ),
  resumo AS (
    SELECT count(*) AS n,
           count(*) FILTER (WHERE fase = 'na_rua') AS rua,
           count(*) FILTER (WHERE fase = 'pronto') AS pronto,
           bool_and(COALESCE(interno, false)) AS todos_internos,
           string_agg(
             CASE sector WHEN 'aviamento' THEN 'Aviamento' ELSE 'Costura Cabedal' END || ': ' ||
             CASE fase WHEN 'pronto' THEN 'recebido' WHEN 'na_rua' THEN 'na rua'
                       WHEN 'andamento' THEN 'em andamento' ELSE 'aguardando envio' END ||
             CASE WHEN prestador IS NOT NULL OR os IS NOT NULL
                  THEN ' (' || concat_ws(' · ', prestador, os) || ')' ELSE '' END,
             ' · ' ORDER BY CASE sector WHEN 'costura_cabedal' THEN 0 ELSE 1 END) AS detalhe
      FROM jobs
  ),
  status AS (
    SELECT r.*,
           CASE WHEN r.rua > 0 THEN 'na_rua' WHEN r.pronto = r.n THEN 'pronto' ELSE 'aguardando' END AS st
      FROM resumo r
     WHERE r.n > 0
  ),
  ref AS (
    -- Quem aparece no painel: o envio na rua; senão, o setor pendente já
    -- atribuído; senão (tudo pronto) o último recebimento.
    SELECT j.prestador, j.os
      FROM jobs j, status s
     WHERE (s.st = 'na_rua' AND j.fase = 'na_rua')
        OR (s.st = 'pronto')
        OR (s.st = 'aguardando' AND j.fase <> 'pronto')
     ORDER BY (j.prestador IS NOT NULL) DESC, j.quando DESC NULLS LAST
     LIMIT 1
  )
  SELECT jsonb_build_object(
           'modo', CASE WHEN s.todos_internos AND s.st <> 'na_rua' THEN 'interno' ELSE 'prestador' END,
           'status', s.st,
           'prestador', (SELECT prestador FROM ref),
           'os', (SELECT os FROM ref),
           'detalhe', s.detalhe,
           'origem', 'atelie')
    FROM status s;
$$;
REVOKE ALL ON FUNCTION public.talao_cabedal_estado_atelie(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_cabedal_estado_atelie(uuid) TO authenticated, service_role;

-- Mesmo corpo de 20270101070900, com o Ateliê antes do fallback por roteiro.
CREATE OR REPLACE FUNCTION public.talao_cabedal_estado(p_lot_id uuid, p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_os text;
  v_status text;
  v_prestador text;
  v_tem_costura boolean;
  v_atelie jsonb;
BEGIN
  SELECT os.os_number, i.status, os.contractor_name
    INTO v_os, v_status, v_prestador
    FROM public.atelier_talao_os_items i
    JOIN public.atelier_talao_os os ON os.id = i.os_id
   WHERE i.order_lot_id = p_lot_id
     AND i.status IN ('a_enviar', 'enviado', 'retornado')
   ORDER BY i.sent_at DESC NULLS LAST
   LIMIT 1;

  IF v_os IS NOT NULL THEN
    RETURN jsonb_build_object(
      'modo', 'prestador',
      'status', CASE
                  WHEN v_status = 'retornado' THEN 'pronto'
                  WHEN v_status = 'enviado' THEN 'na_rua'
                  ELSE 'aguardando'
                END,
      'prestador', v_prestador,
      'os', v_os
    );
  END IF;

  v_atelie := public.talao_cabedal_estado_atelie(p_order_id);
  IF v_atelie IS NOT NULL THEN
    RETURN v_atelie;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.order_stages s
     WHERE s.order_id = p_order_id
       AND public.canonical_stage_name(s.stage_name) = 'Costura Cabedal'
  ) INTO v_tem_costura;

  IF v_tem_costura THEN
    RETURN jsonb_build_object(
      'modo', 'prestador',
      'status', CASE WHEN public.talao_setor_completo(p_lot_id, 'Costura Cabedal') THEN 'pronto' ELSE 'aguardando' END,
      'prestador', NULL,
      'os', NULL
    );
  END IF;

  RETURN jsonb_build_object(
    'modo', 'interno',
    'status', CASE WHEN public.talao_setor_completo(p_lot_id, 'Colagem') THEN 'pronto' ELSE 'aguardando' END,
    'prestador', NULL,
    'os', NULL
  );
END;
$$;
REVOKE ALL ON FUNCTION public.talao_cabedal_estado(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_cabedal_estado(uuid, uuid) TO authenticated, service_role;
