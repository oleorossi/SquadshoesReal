-- =============================================================================
-- E4 · Envio e retorno no celular pelo QR do talão
--
-- Até aqui o talão ia ao prestador numa OS só de controle (atelier_talao_os):
-- sem preço, sem conta a pagar, fora do quadro (E3) e do fechamento (E2), e o
-- retorno era "voltou / não voltou", sem bons, defeito e perda.
--
-- Agora o envio pelo QR cria, na mesma transação:
--   • a OS oficial em service_orders (mesmo número OS-xxxxx), com R$/par e
--     prazo, uma linha por talão (service_order_items) e um despacho por
--     talão (service_order_dispatches, com a grade) → entra no Quadro (E3);
--   • a OS de talões (atelier_talao_os + itens) com o mesmo número, ligada à
--     OS oficial → a tela de Talões e o casamento na Montagem continuam iguais.
--
-- A conferência por talão (bons / defeito / perda, motivo e foto) chama o
-- caminho canônico register_service_order_return → conta a pagar por par bom
-- e fechamento do prestador (E2) sem nada novo. O defeito volta ao prestador
-- para corrigir (despacho de retrabalho) e o talão só fecha quando todos os
-- pares voltaram bons ou perdidos.
--
-- Preço: o sugerido (referência → setor → ficha). Só admin/gerente altera o
-- R$/par. PV fechado (Faturado, Expedido, Concluído, Finalizado s/ NF,
-- Cancelado) ou apagado, OP de antes dos talões novos e talão já enviado não
-- vão. Nenhum dado existente é alterado (OS-00394 e as demais seguem como
-- estão; a OS antiga sem preço continua com o retorno pela tela de Talões).
-- =============================================================================

ALTER TABLE public.atelier_talao_os
  ADD COLUMN IF NOT EXISTS service_order_id uuid REFERENCES public.service_orders(id),
  ADD COLUMN IF NOT EXISTS unit_price numeric(12, 4),
  ADD COLUMN IF NOT EXISTS client_request_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS atelier_talao_os_client_request_uidx
  ON public.atelier_talao_os (client_request_id) WHERE client_request_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS atelier_talao_os_service_order_uidx
  ON public.atelier_talao_os (service_order_id) WHERE service_order_id IS NOT NULL;

COMMENT ON COLUMN public.atelier_talao_os.service_order_id IS
  'E4: OS oficial (service_orders) criada no envio pelo QR. NULL = OS antiga só de controle, sem preço.';

CREATE TABLE IF NOT EXISTS public.atelier_talao_os_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES public.atelier_talao_os_items(id) ON DELETE RESTRICT,
  os_id uuid NOT NULL REFERENCES public.atelier_talao_os(id) ON DELETE RESTRICT,
  order_lot_id uuid NOT NULL REFERENCES public.order_lots(id) ON DELETE RESTRICT,
  service_order_return_id uuid NOT NULL REFERENCES public.service_order_returns(id) ON DELETE RESTRICT,
  qty_good integer NOT NULL DEFAULT 0 CHECK (qty_good >= 0),
  qty_defect integer NOT NULL DEFAULT 0 CHECK (qty_defect >= 0),
  qty_loss integer NOT NULL DEFAULT 0 CHECK (qty_loss >= 0),
  defect_notes text,
  photo_url text,
  client_request_id uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (qty_good + qty_defect + qty_loss > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS atelier_talao_os_returns_client_request_uidx
  ON public.atelier_talao_os_returns (client_request_id) WHERE client_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS atelier_talao_os_returns_item_idx
  ON public.atelier_talao_os_returns (item_id);

ALTER TABLE public.atelier_talao_os_returns ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS atelier_talao_os_returns_select ON public.atelier_talao_os_returns;
CREATE POLICY atelier_talao_os_returns_select ON public.atelier_talao_os_returns
  FOR SELECT TO authenticated USING (public.is_approved_user());
REVOKE INSERT, UPDATE, DELETE ON public.atelier_talao_os_returns FROM anon, authenticated;

COMMENT ON TABLE public.atelier_talao_os_returns IS
  'E4: conferência por talão (bons/defeito/perda). Cada linha aponta para o service_order_returns canônico.';

-- ---------------------------------------------------------------------------
-- Cartão do talão: situação para enviar ou conferir. Interno (sem grant).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.talao_prestador_card(p_lot_id uuid, p_money boolean)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  r record;
  v_open record;
  v_last record;
  v_cutover timestamptz;
  v_codigo text;
  v_state text;
  v_message text;
  v_done int := 0;
  v_good int := 0;
  v_defect int := 0;
  v_loss int := 0;
BEGIN
  SELECT l.id, l.lot_number, l.quantity, l.grade, o.id AS order_id, o.order_number, o.created_at AS op_created,
         o.color, o.reference_id, o.sale_order_item_id, o.deleted_at AS op_deleted,
         so.id AS pv_id, so.order_number AS pv_number, btrim(COALESCE(so.status, '')) AS pv_status,
         so.deleted_at AS pv_deleted, so.client_name, NULLIF(btrim(so.client_order_number), '') AS client_order,
         COALESCE(NULLIF(ts.name, ''), NULLIF(ts.code, '')) AS ref
    INTO r
    FROM public.order_lots l
    JOIN public.orders o ON o.id = l.order_id
    LEFT JOIN public.sale_orders so ON so.id = o.sale_order_id
    LEFT JOIN public.technical_sheets ts ON ts.id = o.reference_id
   WHERE l.id = p_lot_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_codigo := regexp_replace(COALESCE(r.order_number, ''), '^OP-\d{4}-', '') || '-T' || lpad(r.lot_number::text, 2, '0');
  SELECT cutover_at INTO v_cutover FROM public.production_lot_settings LIMIT 1;

  SELECT i.id AS item_id, i.status AS item_status, i.sent_at AS item_sent, os.id, os.os_number, os.contractor_id,
         COALESCE(NULLIF(c.trade_name, ''), c.name, os.contractor_name) AS contractor_name,
         os.sent_at, os.due_back_on, os.service_order_id, os.unit_price
    INTO v_open
    FROM public.atelier_talao_os_items i
    JOIN public.atelier_talao_os os ON os.id = i.os_id
    LEFT JOIN public.contractors c ON c.id = os.contractor_id
   WHERE i.order_lot_id = p_lot_id
     AND i.status IN ('a_enviar', 'enviado')
     AND os.status IS DISTINCT FROM 'cancelada'
   LIMIT 1;

  IF v_open.item_id IS NOT NULL THEN
    SELECT COALESCE(sum(t.qty_good), 0), COALESCE(sum(t.qty_defect), 0), COALESCE(sum(t.qty_loss), 0)
      INTO v_good, v_defect, v_loss
      FROM public.atelier_talao_os_returns t WHERE t.item_id = v_open.item_id;
    v_done := v_good + v_loss;
    v_state := 'na_rua';
    v_message := CASE WHEN v_open.service_order_id IS NULL
      THEN 'Na ' || v_open.os_number || ' (aberta antes do envio pelo QR, sem preço). O retorno dessa OS é pela tela de Talões.'
      ELSE 'Na rua com ' || COALESCE(v_open.contractor_name, 'o prestador') || ' · ' || v_open.os_number || '.' END;
  ELSE
    SELECT os.os_number, i.returned_at INTO v_last
      FROM public.atelier_talao_os_items i
      JOIN public.atelier_talao_os os ON os.id = i.os_id
     WHERE i.order_lot_id = p_lot_id AND i.status = 'retornado'
     ORDER BY i.returned_at DESC NULLS LAST
     LIMIT 1;
    IF r.op_deleted IS NOT NULL THEN
      v_state := 'bloqueado'; v_message := 'A ' || r.order_number || ' foi apagada.';
    ELSIF v_cutover IS NULL OR r.op_created < v_cutover THEN
      v_state := 'bloqueado'; v_message := 'A ' || r.order_number || ' é anterior aos talões novos; este talão não vai pelo QR.';
    ELSIF r.grade IS NULL THEN
      v_state := 'bloqueado'; v_message := 'Talão sem grade.';
    ELSIF r.pv_id IS NOT NULL AND (r.pv_deleted IS NOT NULL
          OR r.pv_status IN ('Faturado', 'Expedido', 'Concluído', 'Finalizado s/ NF', 'Cancelado', 'Cancelada')) THEN
      v_state := 'bloqueado';
      v_message := 'O ' || r.pv_number || ' está ' || CASE WHEN r.pv_deleted IS NOT NULL THEN 'apagado' ELSE r.pv_status END || '; o talão não vai ao prestador.';
    ELSIF v_last.os_number IS NOT NULL THEN
      v_state := 'retornado'; v_message := 'Este talão já voltou da ' || v_last.os_number || '.';
    ELSE
      v_state := 'livre'; v_message := NULL;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'lotId', r.id,
    'codigo', v_codigo,
    'op', r.order_number,
    'n', r.lot_number,
    'quantity', COALESCE(r.quantity, 0),
    'grade', COALESCE(r.grade, '{}'::jsonb),
    'pv', r.pv_number,
    'pvStatus', NULLIF(r.pv_status, ''),
    'client', r.client_name,
    'pedidoCliente', r.client_order,
    'ref', r.ref,
    'sheetId', r.reference_id,
    'color', r.color,
    'state', v_state,
    'message', v_message,
    'os', CASE WHEN v_open.item_id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', v_open.id,
      'osNumber', v_open.os_number,
      'contractorId', v_open.contractor_id,
      'contractorName', v_open.contractor_name,
      'sentAt', v_open.sent_at,
      'dueBackOn', v_open.due_back_on,
      'legacy', v_open.service_order_id IS NULL,
      'unitPrice', CASE WHEN p_money THEN v_open.unit_price END
    ) END,
    'returned', jsonb_build_object('good', v_good, 'defect', v_defect, 'loss', v_loss),
    'pending', CASE WHEN v_open.item_id IS NULL THEN 0 ELSE GREATEST(0, COALESCE(r.quantity, 0) - v_done) END,
    'rework', CASE WHEN v_open.item_id IS NULL THEN 0 ELSE LEAST(v_defect, GREATEST(0, COALESCE(r.quantity, 0) - v_done)) END
  );
END;
$$;
REVOKE ALL ON FUNCTION public.talao_prestador_card(uuid, boolean) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Bipar: QR (SQ:TALAO:OP-2026-0123:T01) ou código digitado (0123-T01).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.talao_prestador_buscar(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_raw text := upper(btrim(COALESCE(p_code, '')));
  v_op text;
  v_n int;
  v_m text[];
  v_ids uuid[];
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Sem permissão para bipar talões' USING ERRCODE = '42501';
  END IF;
  IF v_raw LIKE 'SQ:TALAO:%' THEN
    v_op := split_part(v_raw, ':', 3);
    v_n := NULLIF(regexp_replace(split_part(v_raw, ':', 4), '\D', '', 'g'), '')::int;
    SELECT array_agg(l.id) INTO v_ids
      FROM public.order_lots l JOIN public.orders o ON o.id = l.order_id
     WHERE upper(o.order_number) = v_op AND l.lot_number = v_n;
  ELSE
    v_m := regexp_match(v_raw, '(\d{3,6})\s*[-:]?\s*T(\d{1,3})\s*$');
    IF v_m IS NULL THEN
      RAISE EXCEPTION 'Código não reconhecido. Bipe o QR do talão ou digite como 0123-T01.' USING ERRCODE = '22023';
    END IF;
    v_n := v_m[2]::int;
    SELECT array_agg(l.id) INTO v_ids
      FROM public.order_lots l JOIN public.orders o ON o.id = l.order_id
     WHERE o.order_number LIKE 'OP-____-' || v_m[1] AND l.lot_number = v_n AND o.deleted_at IS NULL;
  END IF;
  IF v_ids IS NULL OR cardinality(v_ids) = 0 THEN
    RAISE EXCEPTION 'Talão não encontrado.' USING ERRCODE = 'P0002';
  END IF;
  IF cardinality(v_ids) > 1 THEN
    RAISE EXCEPTION 'Há mais de um talão com esse código. Bipe o QR.' USING ERRCODE = '22023';
  END IF;
  RETURN public.talao_prestador_card(v_ids[1], public.user_has_any_role(ARRAY['admin', 'gerente']));
END;
$$;
REVOKE ALL ON FUNCTION public.talao_prestador_buscar(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_prestador_buscar(text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Sugestão do envio: R$/par (referência → setor → ficha) e data de volta.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.talao_prestador_sugestao(p_contractor_id uuid, p_lot_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_sheets uuid[];
  v_prices numeric[];
  v_sources text[];
  v_rows int;
  v_lead int;
  v_offset int;
  v_c public.contractors%ROWTYPE;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Sem permissão' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_c FROM public.contractors WHERE id = p_contractor_id;
  SELECT s.costura_offset_days INTO v_offset FROM public.atelier_settings s WHERE s.id = 1;
  v_lead := COALESCE(v_c.default_lead_days, NULLIF(v_offset, 0), 5);

  SELECT array_agg(DISTINCT o.reference_id) INTO v_sheets
    FROM public.order_lots l JOIN public.orders o ON o.id = l.order_id
   WHERE l.id = ANY(COALESCE(p_lot_ids, '{}'::uuid[]));

  SELECT count(*)::int, array_agg(DISTINCT round(s.price, 2)), array_agg(DISTINCT s.source)
    INTO v_rows, v_prices, v_sources
    FROM unnest(COALESCE(v_sheets, '{}'::uuid[])) sh
    CROSS JOIN LATERAL (
      SELECT x.price, x.source FROM public.atelier_suggested_pair_price(p_contractor_id, 'costura', sh, CURRENT_DATE) x LIMIT 1
    ) s;
  IF COALESCE(cardinality(v_sheets), 0) = 0 THEN
    SELECT array_agg(round(public.get_contractor_rate(p_contractor_id, 'costura', CURRENT_DATE), 2)), ARRAY['setor'], 1
      INTO v_prices, v_sources, v_rows
     WHERE public.get_contractor_rate(p_contractor_id, 'costura', CURRENT_DATE) > 0;
  END IF;

  RETURN jsonb_build_object(
    'unitPrice', CASE WHEN COALESCE(cardinality(v_prices), 0) = 1
                       AND v_rows >= GREATEST(1, COALESCE(cardinality(v_sheets), 0)) THEN v_prices[1] END,
    'source', CASE WHEN COALESCE(cardinality(v_sources), 0) = 1 THEN v_sources[1] END,
    'mixed', COALESCE(cardinality(v_prices), 0) > 1,
    'prices', COALESCE(to_jsonb(v_prices), '[]'::jsonb),
    'leadDays', v_lead,
    'dueBackOn', public.add_business_days(CURRENT_DATE, v_lead),
    'canEditPrice', public.user_has_any_role(ARRAY['admin', 'gerente']),
    'contractorOk', COALESCE(v_c.active, false) AND COALESCE(v_c.payment_days, 0) < 999
  );
END;
$$;
REVOKE ALL ON FUNCTION public.talao_prestador_sugestao(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_prestador_sugestao(uuid, uuid[]) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Enviar: talões bipados → OS oficial + OS de talões, um despacho por talão.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enviar_taloes_prestador(
  p_contractor_id uuid,
  p_lot_ids uuid[],
  p_unit_price numeric DEFAULT NULL,
  p_due_back_on date DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_client_request_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_money boolean;
  v_c public.contractors%ROWTYPE;
  v_prev public.atelier_talao_os%ROWTYPE;
  v_lots uuid[];
  v_lot uuid;
  v_card jsonb;
  v_sug jsonb;
  v_suggested numeric;
  v_price numeric;
  v_due date;
  v_pairs int;
  v_orders uuid[];
  v_items uuid[];
  v_so uuid;
  v_so_number text;
  v_os_id uuid;
  v_name text;
  r record;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Sem permissão para enviar talões' USING ERRCODE = '42501';
  END IF;
  v_money := public.user_has_any_role(ARRAY['admin', 'gerente']);

  IF p_client_request_id IS NOT NULL THEN
    SELECT * INTO v_prev FROM public.atelier_talao_os WHERE client_request_id = p_client_request_id;
    IF FOUND THEN
      RETURN jsonb_build_object('success', true, 'replay', true, 'os_id', v_prev.id, 'os', v_prev.os_number,
        'service_order_id', v_prev.service_order_id, 'dueBackOn', v_prev.due_back_on,
        'taloes', (SELECT count(*) FROM public.atelier_talao_os_items WHERE os_id = v_prev.id));
    END IF;
  END IF;

  SELECT array_agg(DISTINCT x ORDER BY x) INTO v_lots FROM unnest(COALESCE(p_lot_ids, '{}'::uuid[])) x WHERE x IS NOT NULL;
  IF v_lots IS NULL THEN
    RAISE EXCEPTION 'Bipe ao menos 1 talão.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_c FROM public.contractors WHERE id = p_contractor_id;
  IF NOT FOUND OR NOT COALESCE(v_c.active, false) THEN
    RAISE EXCEPTION 'Prestador inexistente ou inativo.' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(v_c.payment_days, 0) >= 999 THEN
    RAISE EXCEPTION 'Escolha um prestador de fora; a FÁBRICA é produção interna.' USING ERRCODE = '22023';
  END IF;
  v_name := COALESCE(NULLIF(v_c.trade_name, ''), v_c.name);

  PERFORM 1 FROM public.order_lots WHERE id = ANY(v_lots) ORDER BY id FOR UPDATE;
  FOREACH v_lot IN ARRAY v_lots LOOP
    v_card := public.talao_prestador_card(v_lot, true);
    IF v_card IS NULL THEN
      RAISE EXCEPTION 'Talão não encontrado.' USING ERRCODE = 'P0002';
    END IF;
    IF v_card->>'state' <> 'livre' THEN
      RAISE EXCEPTION 'Talão %: %', v_card->>'codigo', v_card->>'message' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  v_sug := public.talao_prestador_sugestao(p_contractor_id, v_lots);
  IF COALESCE((v_sug->>'mixed')::boolean, false) THEN
    RAISE EXCEPTION 'As referências bipadas têm R$/par diferentes para este prestador (%). Envie em OS separadas.',
      (SELECT string_agg('R$ ' || replace(to_char(p::numeric, 'FM9990.00'), '.', ','), ' e ') FROM jsonb_array_elements_text(v_sug->'prices') p)
      USING ERRCODE = '22023';
  END IF;
  v_suggested := NULLIF(v_sug->>'unitPrice', '')::numeric;
  v_price := round(COALESCE(p_unit_price, v_suggested), 2);
  IF v_price IS NULL OR v_price <= 0 THEN
    RAISE EXCEPTION '%', CASE WHEN v_money
      THEN 'Informe o R$/par deste envio (o prestador não tem tarifa de costura cadastrada).'
      ELSE 'O prestador não tem tarifa de costura. Peça à gestão para cadastrar o R$/par.' END
      USING ERRCODE = '22023';
  END IF;
  IF (v_suggested IS NULL OR round(v_suggested, 2) <> v_price) AND NOT v_money THEN
    RAISE EXCEPTION 'Só admin ou gerência altera o R$/par.' USING ERRCODE = '42501';
  END IF;

  v_due := COALESCE(p_due_back_on, (v_sug->>'dueBackOn')::date);
  IF v_due < CURRENT_DATE THEN
    RAISE EXCEPTION 'A data de volta não pode ser antes de hoje.' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(sum(l.quantity), 0)::int,
         COALESCE(array_agg(DISTINCT o.sale_order_id) FILTER (WHERE o.sale_order_id IS NOT NULL), '{}'::uuid[]),
         COALESCE(array_agg(DISTINCT o.sale_order_item_id) FILTER (WHERE o.sale_order_item_id IS NOT NULL), '{}'::uuid[])
    INTO v_pairs, v_orders, v_items
    FROM public.order_lots l JOIN public.orders o ON o.id = l.order_id
   WHERE l.id = ANY(v_lots);
  IF v_pairs <= 0 THEN
    RAISE EXCEPTION 'Os talões bipados não têm pares.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.service_orders (
    contractor_id, status, service_date, quoted_deadline, description, notes,
    dispatch_tracked, quantity, unit_price, total_value,
    service_order_domain, material_requirements, is_avulsa,
    sale_order_id, source_sale_order_id, linked_sale_order_ids, selected_sale_order_item_ids,
    accepting_shipments, internal_execution
  ) VALUES (
    p_contractor_id, 'Em Andamento', CURRENT_DATE, v_due, 'Remessa por talão · cabedal',
    concat_ws(' · ', 'Enviada pelo QR do talão', NULLIF(btrim(COALESCE(p_notes, '')), '')),
    true, v_pairs, v_price, round(v_pairs * v_price, 2),
    'generic', '{}'::jsonb, cardinality(v_orders) = 0,
    CASE WHEN cardinality(v_orders) = 1 THEN v_orders[1] END,
    CASE WHEN cardinality(v_orders) = 1 THEN v_orders[1] END,
    v_orders,
    CASE WHEN cardinality(v_items) = 0 THEN NULL ELSE v_items END,
    false, false
  ) RETURNING id, order_number INTO v_so, v_so_number;

  INSERT INTO public.atelier_talao_os (
    os_number, contractor_id, contractor_name, status, sent_at, due_back_on, notes, created_by,
    service_order_id, unit_price, client_request_id
  ) VALUES (
    v_so_number, p_contractor_id, v_name, 'enviada', CURRENT_DATE, v_due, NULLIF(btrim(COALESCE(p_notes, '')), ''), auth.uid(),
    v_so, v_price, p_client_request_id
  ) RETURNING id INTO v_os_id;

  FOR r IN
    SELECT l.id, l.quantity, l.grade, l.lot_number, o.order_number, o.sale_order_id, o.color,
           COALESCE(NULLIF(ts.code, ''), NULLIF(ts.name, ''), 'Cabedal') AS ref_code,
           sale.order_number AS pv_number
      FROM public.order_lots l
      JOIN public.orders o ON o.id = l.order_id
      LEFT JOIN public.technical_sheets ts ON ts.id = o.reference_id
      LEFT JOIN public.sale_orders sale ON sale.id = o.sale_order_id
     WHERE l.id = ANY(v_lots)
     ORDER BY o.order_number, l.lot_number
  LOOP
    INSERT INTO public.service_order_items (
      service_order_id, source_item_key, material_name, description, sale_order_id, color,
      target_sector, sector, quantity, unit, unit_price, total_value, line_status, sent_at
    ) VALUES (
      v_so, 'talao:' || r.id::text, r.ref_code,
      concat_ws(' · ', 'Talão ' || regexp_replace(r.order_number, '^OP-\d{4}-', '') || '-T' || lpad(r.lot_number::text, 2, '0'),
                r.order_number, r.pv_number, NULLIF(btrim(COALESCE(r.color, '')), '')),
      r.sale_order_id, NULLIF(btrim(COALESCE(r.color, '')), ''),
      'costura', 'costura', r.quantity, 'par', v_price, round(r.quantity * v_price, 2), 'Pendente', now()
    );
  END LOOP;

  -- Os despachos vêm depois de todas as linhas: com remessa, o contrato da OS
  -- (quantidade e valores) fica congelado.
  FOR r IN
    SELECT l.id, l.quantity, l.grade
      FROM public.order_lots l
      JOIN public.orders o ON o.id = l.order_id
     WHERE l.id = ANY(v_lots)
     ORDER BY o.order_number, l.lot_number
  LOOP
    INSERT INTO public.service_order_dispatches (
      service_order_id, contractor_id, qty_dispatched, dispatched_at, notes, grade, created_by
    ) VALUES (
      v_so, p_contractor_id, r.quantity, now(), 'talao:' || r.id::text, r.grade, auth.uid()
    );
    INSERT INTO public.atelier_talao_os_items (os_id, order_lot_id, status, sent_at)
    VALUES (v_os_id, r.id, 'enviado', CURRENT_DATE);
  END LOOP;

  IF v_suggested IS NULL OR round(v_suggested, 2) <> v_price THEN
    INSERT INTO public.audit_logs (user_id, action, resource, resource_id, new_data, success, created_at)
    VALUES (auth.uid(), 'preco_envio_talao', 'service_orders', v_so::text,
      jsonb_build_object('order_number', v_so_number, 'suggested_unit_price', v_suggested, 'unit_price', v_price,
                         'contractor_id', p_contractor_id), true, now());
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'os_id', v_os_id,
    'os', v_so_number,
    'service_order_id', v_so,
    'contractorName', v_name,
    'taloes', cardinality(v_lots),
    'pares', v_pairs,
    'unitPrice', v_price,
    'dueBackOn', v_due
  );
END;
$$;
REVOKE ALL ON FUNCTION public.enviar_taloes_prestador(uuid, uuid[], numeric, date, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enviar_taloes_prestador(uuid, uuid[], numeric, date, text, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Conferir: bons / defeito / perda de um talão → retorno canônico da OS.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.conferir_talao_prestador(
  p_lot_id uuid,
  p_good integer,
  p_defect integer DEFAULT 0,
  p_loss integer DEFAULT 0,
  p_defect_notes text DEFAULT NULL,
  p_photo_url text DEFAULT NULL,
  p_client_request_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_money boolean;
  v_item public.atelier_talao_os_items%ROWTYPE;
  v_os public.atelier_talao_os%ROWTYPE;
  v_prev public.atelier_talao_os_returns%ROWTYPE;
  v_lot record;
  v_good int := COALESCE(p_good, 0);
  v_defect int := COALESCE(p_defect, 0);
  v_loss int := COALESCE(p_loss, 0);
  v_done int;
  v_pending int;
  v_after int;
  v_items jsonb := '[]'::jsonb;
  v_res jsonb;
  v_return uuid;
  v_open int;
  v_price numeric;
  v_codigo text;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Sem permissão para conferir talões' USING ERRCODE = '42501';
  END IF;
  v_money := public.user_has_any_role(ARRAY['admin', 'gerente']);

  IF p_client_request_id IS NOT NULL THEN
    SELECT * INTO v_prev FROM public.atelier_talao_os_returns WHERE client_request_id = p_client_request_id;
    IF FOUND THEN
      RETURN jsonb_build_object('success', true, 'replay', true, 'return_id', v_prev.service_order_return_id,
        'good', v_prev.qty_good, 'defect', v_prev.qty_defect, 'loss', v_prev.qty_loss);
    END IF;
  END IF;

  IF v_good < 0 OR v_defect < 0 OR v_loss < 0 THEN
    RAISE EXCEPTION 'As quantidades não podem ser negativas.' USING ERRCODE = '22023';
  END IF;

  SELECT i.* INTO v_item
    FROM public.atelier_talao_os_items i
    JOIN public.atelier_talao_os os ON os.id = i.os_id
   WHERE i.order_lot_id = p_lot_id
     AND i.status = 'enviado'
     AND os.status IS DISTINCT FROM 'cancelada'
   FOR UPDATE OF i;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Este talão não está na rua para conferir.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_os FROM public.atelier_talao_os WHERE id = v_item.os_id FOR UPDATE;
  IF v_os.service_order_id IS NULL THEN
    RAISE EXCEPTION 'O talão está na %, aberta antes do envio pelo QR (sem preço). Dê o retorno pela tela de Talões.', v_os.os_number
      USING ERRCODE = '22023';
  END IF;

  SELECT l.quantity, l.lot_number, o.order_number, o.sale_order_item_id, so.selected_sale_order_item_ids, so.unit_price
    INTO v_lot
    FROM public.order_lots l
    JOIN public.orders o ON o.id = l.order_id
    JOIN public.service_orders so ON so.id = v_os.service_order_id
   WHERE l.id = p_lot_id;
  v_codigo := regexp_replace(v_lot.order_number, '^OP-\d{4}-', '') || '-T' || lpad(v_lot.lot_number::text, 2, '0');

  SELECT COALESCE(sum(t.qty_good + t.qty_loss), 0) INTO v_done
    FROM public.atelier_talao_os_returns t WHERE t.item_id = v_item.id;
  v_pending := GREATEST(0, COALESCE(v_lot.quantity, 0) - v_done);
  IF v_good + v_defect + v_loss <> v_pending THEN
    RAISE EXCEPTION 'Confira os % pares do talão % que estão com o prestador: bons + defeito + perda = %.', v_pending, v_codigo, v_pending
      USING ERRCODE = '22023';
  END IF;
  IF v_defect > 0 AND NULLIF(btrim(COALESCE(p_defect_notes, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Diga qual é o defeito (ex.: costura torta).' USING ERRCODE = '22023';
  END IF;

  IF v_lot.sale_order_item_id IS NOT NULL
     AND v_lot.sale_order_item_id = ANY(COALESCE(v_lot.selected_sale_order_item_ids, '{}'::uuid[])) THEN
    v_items := jsonb_build_array(jsonb_build_object(
      'sale_order_item_id', v_lot.sale_order_item_id,
      'qty_good', v_good, 'qty_defect', v_defect, 'qty_defect_scrapped', 0, 'qty_loss', v_loss));
  END IF;

  v_res := public.register_service_order_return(
    v_os.service_order_id, now(), v_good, v_defect, 0, v_loss,
    concat_ws(' · ', 'Talão ' || v_codigo, NULLIF(btrim(COALESCE(p_defect_notes, '')), '')),
    v_os.contractor_id, NULLIF(btrim(COALESCE(p_photo_url, '')), ''), v_items
  );
  v_return := (v_res->>'return_id')::uuid;

  -- O defeito volta ao prestador para corrigir: despacho de retrabalho.
  IF v_defect > 0 THEN
    INSERT INTO public.service_order_dispatches (
      service_order_id, contractor_id, qty_dispatched, dispatched_at, notes, created_by
    ) VALUES (
      v_os.service_order_id, v_os.contractor_id, v_defect, now(), 'retrabalho talao:' || p_lot_id::text, auth.uid()
    );
  END IF;

  INSERT INTO public.atelier_talao_os_returns (
    item_id, os_id, order_lot_id, service_order_return_id, qty_good, qty_defect, qty_loss,
    defect_notes, photo_url, client_request_id, created_by
  ) VALUES (
    v_item.id, v_os.id, p_lot_id, v_return, v_good, v_defect, v_loss,
    NULLIF(btrim(COALESCE(p_defect_notes, '')), ''), NULLIF(btrim(COALESCE(p_photo_url, '')), ''),
    p_client_request_id, auth.uid()
  );

  v_after := v_pending - v_good - v_loss;
  IF v_after = 0 THEN
    UPDATE public.atelier_talao_os_items SET status = 'retornado', returned_at = CURRENT_DATE WHERE id = v_item.id;
    UPDATE public.service_order_items
       SET line_status = 'Concluído', updated_at = now()
     WHERE service_order_id = v_os.service_order_id
       AND source_item_key = 'talao:' || p_lot_id::text
       AND line_status = 'Pendente';
  END IF;

  SELECT count(*) FILTER (WHERE status = 'enviado') INTO v_open
    FROM public.atelier_talao_os_items WHERE os_id = v_os.id;
  UPDATE public.atelier_talao_os
     SET status = CASE WHEN v_open = 0 THEN 'retornada' ELSE 'parcial' END
   WHERE id = v_os.id;

  v_price := COALESCE(v_lot.unit_price, v_os.unit_price, 0);
  RETURN jsonb_build_object(
    'success', true,
    'return_id', v_return,
    'os', v_os.os_number,
    'codigo', v_codigo,
    'good', v_good,
    'defect', v_defect,
    'loss', v_loss,
    'pendingTalao', v_after,
    'faltaTaloes', v_open,
    'amount', CASE WHEN v_money THEN round(v_good * v_price, 2) END
  );
END;
$$;
REVOKE ALL ON FUNCTION public.conferir_talao_prestador(uuid, integer, integer, integer, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conferir_talao_prestador(uuid, integer, integer, integer, text, text, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Na rua por talão: OS de talões abertas, com o saldo de cada talão.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.talao_prestador_painel()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_money boolean;
  v_out jsonb;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Sem permissão' USING ERRCODE = '42501';
  END IF;
  v_money := public.user_has_any_role(ARRAY['admin', 'gerente']);
  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'dueBackOn') NULLS LAST, x->>'osNumber'), '[]'::jsonb)
    INTO v_out
    FROM (
      SELECT jsonb_build_object(
               'id', os.id,
               'osNumber', os.os_number,
               'contractorId', os.contractor_id,
               'contractorName', COALESCE(NULLIF(c.trade_name, ''), c.name, os.contractor_name),
               'sentAt', os.sent_at,
               'dueBackOn', os.due_back_on,
               'legacy', os.service_order_id IS NULL,
               'unitPrice', CASE WHEN v_money THEN os.unit_price END,
               'taloes', (
                 SELECT COALESCE(jsonb_agg(public.talao_prestador_card(i.order_lot_id, v_money)
                          ORDER BY (i.status <> 'enviado'), i.order_lot_id), '[]'::jsonb)
                   FROM public.atelier_talao_os_items i WHERE i.os_id = os.id)
             ) AS x
        FROM public.atelier_talao_os os
        LEFT JOIN public.contractors c ON c.id = os.contractor_id
       WHERE os.status IN ('enviada', 'parcial')
    ) t;
  RETURN v_out;
END;
$$;
REVOKE ALL ON FUNCTION public.talao_prestador_painel() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_prestador_painel() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Tela de Talões: o "voltou" simples continua só para a OS antiga sem preço.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.receber_talao_os(p_lot_id uuid, p_client_request_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_os_id uuid;
  v_os text;
  v_open int;
  v_back int;
BEGIN
  IF EXISTS (
    SELECT 1
      FROM public.atelier_talao_os_items i
      JOIN public.atelier_talao_os os ON os.id = i.os_id
     WHERE i.order_lot_id = p_lot_id AND i.status = 'enviado' AND os.service_order_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Este talão foi enviado pelo QR: confira bons, defeito e perda em Ateliê > Bipar talão.'
      USING ERRCODE = '22023';
  END IF;
  UPDATE public.atelier_talao_os_items i
     SET status = 'retornado', returned_at = CURRENT_DATE
   WHERE i.order_lot_id = p_lot_id
     AND i.status = 'enviado'
  RETURNING i.os_id INTO v_os_id;
  IF v_os_id IS NULL THEN
    RAISE EXCEPTION 'Este talão não está na rua para conferir.' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) FILTER (WHERE status = 'enviado'),
         count(*) FILTER (WHERE status = 'retornado')
    INTO v_open, v_back
    FROM public.atelier_talao_os_items WHERE os_id = v_os_id;
  UPDATE public.atelier_talao_os
     SET status = CASE WHEN v_open = 0 THEN 'retornada' ELSE 'parcial' END
   WHERE id = v_os_id
  RETURNING os_number INTO v_os;
  RETURN jsonb_build_object('success', true, 'os', v_os, 'lot_id', p_lot_id, 'falta', v_open, 'voltaram', v_back);
END;
$$;
REVOKE ALL ON FUNCTION public.receber_talao_os(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receber_talao_os(uuid, uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.enviar_taloes_prestador(uuid, uuid[], numeric, date, text, uuid) IS
  'E4 · Envio pelo QR do talão: cria a OS oficial (R$/par, prazo, despacho por talão) e a OS de talões com o mesmo número.';
COMMENT ON FUNCTION public.conferir_talao_prestador(uuid, integer, integer, integer, text, text, uuid) IS
  'E4 · Conferência por talão: bons/defeito/perda → register_service_order_return; defeito volta ao prestador (retrabalho).';
