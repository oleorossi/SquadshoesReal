-- =============================================================================
-- Talão · envio parcial e recebimento parcial (modelo só-talão)
--
-- Pedido do Leonardo: "eu envio parcial para o prestador, posso ir enviando de
-- pouco em pouco, e na hora do recebimento posso ir recebendo de pouco em pouco".
--
-- Antes (E4): o talão ia INTEIRO numa OS só, e a conferência tinha de fechar
-- tudo o que estava na rua de uma vez (bons + defeito + perda = pendente).
--
-- Agora:
--   • ENVIO PARCIAL — no envio escolho os pares por numeração (padrão = o saldo
--     que está na fábrica). Cada remessa é uma OS nova (número próprio, R$/par
--     e prazo próprios), para o mesmo prestador ou outro. O saldo fica na
--     fábrica e sai depois em outra remessa. Nunca sai mais do que o talão tem:
--     a soma enviada por numeração é travada no order_lots (FOR UPDATE).
--   • RECEBIMENTO PARCIAL — confiro quantos pares quiser de cada vez (bons /
--     defeito / perda), até fechar o que foi enviado naquela remessa. Cada
--     conferência é um retorno canônico (register_service_order_return): o
--     fechamento (FP) paga cada par bom uma vez só, porque as remessas repartem
--     o talão e cada retorno entra uma vez.
--   • O mesmo QR / código do talão serve para todas as parciais.
--   • Kit (E5) proporcional ao que foi enviado; consumo do kit sobre os pares
--     da remessa.
--   • Montagem: o cabedal do talão só fica "pronto" quando todos os pares
--     voltaram; enquanto houver par na rua ou na fábrica, não.
--   • Busca digitada mais tolerante: 06277-T01, 6277-T1, OP-2026-06277-T01;
--     OP ou PV sozinho lista os talões para escolher (talao_prestador_opcoes).
--
-- OS antigas (sem preço, antes do QR) continuam iguais: um talão inteiro, uma
-- remessa aberta. Nenhum dado existente é alterado (as OS do QR em produção
-- recebem qty_sent = pares do talão, o que já valia).
-- =============================================================================

ALTER TABLE public.atelier_talao_os_items
  ADD COLUMN IF NOT EXISTS qty_sent integer CHECK (qty_sent IS NULL OR qty_sent > 0),
  ADD COLUMN IF NOT EXISTS grade_sent jsonb;

COMMENT ON COLUMN public.atelier_talao_os_items.qty_sent IS
  'Pares deste talão que foram nesta remessa (envio parcial). NULL = OS antiga, talão inteiro.';
COMMENT ON COLUMN public.atelier_talao_os_items.grade_sent IS
  'Grade (numeração → pares) desta remessa. NULL = OS antiga, grade do talão.';

-- OS do QR já existentes: a remessa era o talão inteiro.
UPDATE public.atelier_talao_os_items i
   SET qty_sent = l.quantity, grade_sent = l.grade
  FROM public.atelier_talao_os os, public.order_lots l
 WHERE os.id = i.os_id AND l.id = i.order_lot_id
   AND os.service_order_id IS NOT NULL AND i.qty_sent IS NULL AND COALESCE(l.quantity, 0) > 0;

-- Uma remessa aberta por talão continua valendo para a OS antiga; no QR o
-- talão pode estar em várias remessas (cada uma com sua parte).
DROP INDEX IF EXISTS public.atelier_talao_os_items_open_lot_uidx;
CREATE UNIQUE INDEX IF NOT EXISTS atelier_talao_os_items_open_lot_uidx
  ON public.atelier_talao_os_items (order_lot_id)
  WHERE status IN ('a_enviar', 'enviado') AND qty_sent IS NULL;
CREATE INDEX IF NOT EXISTS atelier_talao_os_items_lot_idx
  ON public.atelier_talao_os_items (order_lot_id);

-- ---------------------------------------------------------------------------
-- Saldo do talão na fábrica (interno): grade do talão − o que já foi nas
-- remessas do QR (OS não cancelada).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.talao_saldo(p_lot_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_qty int;
  v_grade jsonb;
  v_sent int;
  v_sent_grade jsonb;
  v_saldo_grade jsonb;
BEGIN
  SELECT COALESCE(l.quantity, 0), COALESCE(public.resolve_effective_op_grade(l.grade, l.quantity), '{}'::jsonb)
    INTO v_qty, v_grade
    FROM public.order_lots l WHERE l.id = p_lot_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- OS antiga (qty_sent NULL) levou o talão inteiro.
  SELECT COALESCE(sum(COALESCE(i.qty_sent, v_qty)), 0)::int INTO v_sent
    FROM public.atelier_talao_os_items i
    JOIN public.atelier_talao_os os ON os.id = i.os_id
   WHERE i.order_lot_id = p_lot_id
     AND os.status IS DISTINCT FROM 'cancelada';

  SELECT COALESCE(jsonb_object_agg(k, q), '{}'::jsonb) INTO v_sent_grade
    FROM (SELECT g.key AS k, sum(round(g.value::numeric))::int AS q
            FROM public.atelier_talao_os_items i
            JOIN public.atelier_talao_os os ON os.id = i.os_id
            CROSS JOIN LATERAL jsonb_each_text(COALESCE(i.grade_sent, v_grade)) g
           WHERE i.order_lot_id = p_lot_id
             AND os.status IS DISTINCT FROM 'cancelada'
             AND g.value ~ '^[0-9]+(\.[0-9]+)?$'
           GROUP BY g.key) s;

  SELECT COALESCE(jsonb_object_agg(g.key, GREATEST(0, round(g.value::numeric)::int - COALESCE((v_sent_grade->>g.key)::int, 0)))
                    FILTER (WHERE round(g.value::numeric)::int - COALESCE((v_sent_grade->>g.key)::int, 0) > 0), '{}'::jsonb)
    INTO v_saldo_grade
    FROM jsonb_each_text(v_grade) g
   WHERE g.value ~ '^[0-9]+(\.[0-9]+)?$';

  RETURN jsonb_build_object(
    'quantity', v_qty,
    'sent', v_sent,
    'saldo', GREATEST(0, v_qty - v_sent),
    'grade', v_grade,
    'sentGrade', v_sent_grade,
    'saldoGrade', v_saldo_grade
  );
END;
$$;
REVOKE ALL ON FUNCTION public.talao_saldo(uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Uma remessa do talão (interno): o que foi, o que voltou e o que falta.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.talao_remessa_json(p_item_id uuid, p_money boolean)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  r record;
  v_good int := 0;
  v_defect int := 0;
  v_loss int := 0;
  v_sent int;
  v_pending int;
BEGIN
  SELECT i.id AS item_id, i.status, i.qty_sent, i.grade_sent, i.sent_at AS item_sent, i.returned_at,
         l.quantity AS lot_qty, l.grade AS lot_grade,
         os.id, os.os_number, os.contractor_id, os.sent_at, os.due_back_on, os.service_order_id, os.unit_price,
         COALESCE(NULLIF(c.trade_name, ''), c.name, os.contractor_name) AS contractor_name
    INTO r
    FROM public.atelier_talao_os_items i
    JOIN public.atelier_talao_os os ON os.id = i.os_id
    JOIN public.order_lots l ON l.id = i.order_lot_id
    LEFT JOIN public.contractors c ON c.id = os.contractor_id
   WHERE i.id = p_item_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(sum(t.qty_good), 0), COALESCE(sum(t.qty_defect), 0), COALESCE(sum(t.qty_loss), 0)
    INTO v_good, v_defect, v_loss
    FROM public.atelier_talao_os_returns t WHERE t.item_id = p_item_id;
  v_sent := COALESCE(r.qty_sent, r.lot_qty, 0);
  v_pending := CASE WHEN r.status = 'enviado' THEN GREATEST(0, v_sent - v_good - v_loss) ELSE 0 END;
  RETURN jsonb_build_object(
    'itemId', r.item_id,
    'id', r.id,
    'osNumber', r.os_number,
    'contractorId', r.contractor_id,
    'contractorName', r.contractor_name,
    'sentAt', r.sent_at,
    'dueBackOn', r.due_back_on,
    'legacy', r.service_order_id IS NULL,
    'unitPrice', CASE WHEN p_money THEN r.unit_price END,
    'open', r.status = 'enviado',
    'returnedAt', r.returned_at,
    'qtySent', v_sent,
    'grade', COALESCE(r.grade_sent, r.lot_grade, '{}'::jsonb),
    'partial', r.qty_sent IS NOT NULL AND r.qty_sent < COALESCE(r.lot_qty, 0),
    'returned', jsonb_build_object('good', v_good, 'defect', v_defect, 'loss', v_loss),
    'pending', v_pending,
    'rework', LEAST(v_defect, v_pending)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.talao_remessa_json(uuid, boolean) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Cartão do talão: agora com saldo na fábrica e as remessas.
--   state: livre (tudo ou parte na fábrica, nada na rua) · parcial (parte na
--   rua E parte na fábrica) · na_rua (tudo o que falta está na rua) ·
--   retornado · bloqueado.
--   os / returned / pending / rework = a remessa aberta mais antiga (compatível).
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
  v_legacy record;
  v_last record;
  v_cutover timestamptz;
  v_codigo text;
  v_state text;
  v_message text;
  v_block text;
  v_saldo jsonb;
  v_remessas jsonb;
  v_open jsonb;
  v_na_rua int;
  v_n_open int;
  v_back int;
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
  v_saldo := public.talao_saldo(p_lot_id);

  -- OS antiga (sem preço) aberta: o talão inteiro está nela.
  SELECT i.id AS item_id, os.os_number
    INTO v_legacy
    FROM public.atelier_talao_os_items i
    JOIN public.atelier_talao_os os ON os.id = i.os_id
   WHERE i.order_lot_id = p_lot_id AND i.qty_sent IS NULL
     AND i.status IN ('a_enviar', 'enviado')
     AND os.status IS DISTINCT FROM 'cancelada'
   LIMIT 1;

  SELECT COALESCE(jsonb_agg(public.talao_remessa_json(i.id, p_money) ORDER BY os.sent_at, os.os_number), '[]'::jsonb)
    INTO v_remessas
    FROM public.atelier_talao_os_items i
    JOIN public.atelier_talao_os os ON os.id = i.os_id
   WHERE i.order_lot_id = p_lot_id
     AND os.status IS DISTINCT FROM 'cancelada';

  SELECT x, n.cnt, n.street
    INTO v_open, v_n_open, v_na_rua
    FROM (SELECT count(*)::int AS cnt, COALESCE(sum((y->>'pending')::int), 0)::int AS street
            FROM jsonb_array_elements(v_remessas) y WHERE (y->>'open')::boolean) n
    LEFT JOIN LATERAL (
      SELECT y AS x FROM jsonb_array_elements(v_remessas) y WHERE (y->>'open')::boolean LIMIT 1
    ) f ON true;

  SELECT COALESCE(sum((y->'returned'->>'good')::int + (y->'returned'->>'loss')::int), 0)::int INTO v_back
    FROM jsonb_array_elements(v_remessas) y;

  IF r.op_deleted IS NOT NULL THEN
    v_block := 'A ' || r.order_number || ' foi apagada.';
  ELSIF v_cutover IS NULL OR r.op_created < v_cutover THEN
    v_block := 'A ' || r.order_number || ' é anterior aos talões novos; este talão não vai pelo QR.';
  ELSIF r.grade IS NULL THEN
    v_block := 'Talão sem grade.';
  ELSIF r.pv_id IS NOT NULL AND (r.pv_deleted IS NOT NULL
        OR r.pv_status IN ('Faturado', 'Expedido', 'Concluído', 'Finalizado s/ NF', 'Cancelado', 'Cancelada')) THEN
    v_block := 'O ' || r.pv_number || ' está ' || CASE WHEN r.pv_deleted IS NOT NULL THEN 'apagado' ELSE r.pv_status END || '; o talão não vai ao prestador.';
  END IF;

  IF v_legacy.item_id IS NOT NULL THEN
    v_state := 'na_rua';
    v_message := 'Na ' || v_legacy.os_number || ' (aberta antes do envio pelo QR, sem preço). O retorno dessa OS é pela tela de Talões.';
  ELSIF COALESCE(v_n_open, 0) > 0 THEN
    IF (v_saldo->>'saldo')::int > 0 AND v_block IS NULL THEN
      v_state := 'parcial';
      v_message := v_na_rua || ' par(es) na rua · ' || (v_saldo->>'saldo') || ' na fábrica para enviar.';
    ELSE
      v_state := 'na_rua';
      v_message := 'Na rua com ' || COALESCE(v_open->>'contractorName', 'o prestador') || ' · ' || (v_open->>'osNumber')
                   || CASE WHEN v_n_open > 1 THEN ' (+' || (v_n_open - 1) || ' remessa(s))' ELSE '' END || '.';
    END IF;
  ELSIF v_block IS NOT NULL THEN
    v_state := 'bloqueado'; v_message := v_block;
  ELSIF (v_saldo->>'saldo')::int > 0 THEN
    v_state := 'livre';
    v_message := CASE WHEN (v_saldo->>'sent')::int > 0
      THEN (v_saldo->>'sent') || ' par(es) já foram; ' || (v_saldo->>'saldo') || ' na fábrica para enviar.' END;
  ELSE
    SELECT os.os_number INTO v_last
      FROM public.atelier_talao_os_items i
      JOIN public.atelier_talao_os os ON os.id = i.os_id
     WHERE i.order_lot_id = p_lot_id AND i.status = 'retornado'
     ORDER BY i.returned_at DESC NULLS LAST
     LIMIT 1;
    v_state := 'retornado';
    v_message := 'Este talão já voltou' || CASE WHEN v_last.os_number IS NOT NULL THEN ' da ' || v_last.os_number ELSE '' END || '.';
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
    'os', CASE WHEN v_legacy.item_id IS NOT NULL
               THEN (SELECT public.talao_remessa_json(v_legacy.item_id, p_money) - 'returned' - 'pending' - 'rework')
               WHEN v_open IS NULL THEN NULL
               ELSE v_open - 'returned' - 'pending' - 'rework' - 'grade' END,
    'returned', COALESCE(v_open->'returned', '{"good":0,"defect":0,"loss":0}'::jsonb),
    'pending', CASE WHEN v_legacy.item_id IS NOT NULL THEN 0 ELSE COALESCE((v_open->>'pending')::int, 0) END,
    'rework', COALESCE((v_open->>'rework')::int, 0),
    -- Envio / recebimento parcial
    'sent', COALESCE((v_saldo->>'sent')::int, 0),
    'saldo', CASE WHEN v_legacy.item_id IS NOT NULL THEN 0 ELSE COALESCE((v_saldo->>'saldo')::int, 0) END,
    'saldoGrade', CASE WHEN v_legacy.item_id IS NOT NULL THEN '{}'::jsonb ELSE COALESCE(v_saldo->'saldoGrade', '{}'::jsonb) END,
    'naRua', COALESCE(v_na_rua, 0),
    'voltou', COALESCE(v_back, 0),
    'remessas', v_remessas
  );
END;
$$;
REVOKE ALL ON FUNCTION public.talao_prestador_card(uuid, boolean) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Bipar / digitar: QR (SQ:TALAO:OP-2026-06277:T01) ou código digitado
-- (06277-T01, 6277-T1, 6277 T1, OP-2026-06277-T01). O número da OP é comparado
-- como número (6277 = 06277). Dois talões com o mesmo código → pede o QR.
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
    v_m := regexp_match(v_raw, '(\d{1,6})\s*[-:./ ]?\s*T\s*(\d{1,3})\s*$');
    IF v_m IS NULL THEN
      RAISE EXCEPTION 'Código não reconhecido. Digite o talão como 6277-T1 (OP + T + nº) ou bipe o QR.' USING ERRCODE = '22023';
    END IF;
    v_n := v_m[2]::int;
    SELECT array_agg(l.id) INTO v_ids
      FROM public.order_lots l JOIN public.orders o ON o.id = l.order_id
     WHERE o.order_number ~ '^OP-\d{4}-\d+$'
       AND substring(o.order_number FROM '^OP-\d{4}-(\d+)$')::bigint = v_m[1]::bigint
       AND l.lot_number = v_n AND o.deleted_at IS NULL;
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
-- Digitou só a OP ou o PV: lista os talões para escolher (só leitura).
--   "6277", "OP 6277", "OP-2026-06277" → talões da OP
--   "PV 257", "PV-00257"               → talões das OPs do PV
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.talao_prestador_opcoes(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_raw text := upper(btrim(COALESCE(p_code, '')));
  v_num bigint;
  v_money boolean;
  v_ids uuid[];
  v_kind text;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Sem permissão para bipar talões' USING ERRCODE = '42501';
  END IF;
  v_money := public.user_has_any_role(ARRAY['admin', 'gerente']);
  v_num := NULLIF(substring(v_raw FROM '(\d{1,6})\s*$'), '')::bigint;
  IF v_num IS NULL THEN
    RAISE EXCEPTION 'Digite o número da OP (ex.: 6277) ou do PV (ex.: PV 257).' USING ERRCODE = '22023';
  END IF;
  IF v_raw ~ '^PV' THEN
    v_kind := 'pv';
    SELECT array_agg(l.id ORDER BY o.order_number, l.lot_number) INTO v_ids
      FROM public.sale_orders so
      JOIN public.orders o ON o.sale_order_id = so.id AND o.deleted_at IS NULL
      JOIN public.order_lots l ON l.order_id = o.id
     WHERE so.order_number ~ '^PV-\d+$'
       AND substring(so.order_number FROM '^PV-(\d+)$')::bigint = v_num
       AND so.deleted_at IS NULL;
  ELSE
    v_kind := 'op';
    SELECT array_agg(l.id ORDER BY o.order_number, l.lot_number) INTO v_ids
      FROM public.orders o
      JOIN public.order_lots l ON l.order_id = o.id
     WHERE o.order_number ~ '^OP-\d{4}-\d+$'
       AND substring(o.order_number FROM '^OP-\d{4}-(\d+)$')::bigint = v_num
       AND o.deleted_at IS NULL;
  END IF;
  RETURN jsonb_build_object(
    'kind', v_kind,
    'total', COALESCE(cardinality(v_ids), 0),
    'taloes', COALESCE((SELECT jsonb_agg(public.talao_prestador_card(x, v_money) ORDER BY ord)
                          FROM unnest(v_ids[1:60]) WITH ORDINALITY AS u(x, ord)), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.talao_prestador_opcoes(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_prestador_opcoes(text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Grade a enviar de um talão (interno). p_envio: [{ "lotId": uuid,
-- "grade": { "37": 10, ... } }]. Talão sem linha em p_envio = saldo inteiro.
-- Valida: só numerações do talão, cada uma ≤ saldo, total > 0.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.talao_envio_grade(p_lot_id uuid, p_envio jsonb, p_strict boolean DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_saldo jsonb;
  v_line jsonb;
  v_out jsonb := '{}'::jsonb;
  g record;
  v_q int;
  v_have int;
BEGIN
  v_saldo := public.talao_saldo(p_lot_id);
  IF v_saldo IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_envio IS NOT NULL AND jsonb_typeof(p_envio) = 'array' THEN
    SELECT x INTO v_line FROM jsonb_array_elements(p_envio) x WHERE x->>'lotId' = p_lot_id::text LIMIT 1;
  END IF;
  IF v_line IS NULL OR jsonb_typeof(v_line->'grade') IS DISTINCT FROM 'object' THEN
    RETURN v_saldo->'saldoGrade';
  END IF;
  FOR g IN SELECT key, value FROM jsonb_each_text(v_line->'grade') LOOP
    IF g.value !~ '^\s*\d+\s*$' THEN
      IF p_strict THEN
        RAISE EXCEPTION 'Quantidade inválida na numeração %.', g.key USING ERRCODE = '22023';
      END IF;
      CONTINUE;
    END IF;
    v_q := btrim(g.value)::int;
    CONTINUE WHEN v_q = 0;
    v_have := COALESCE((v_saldo->'saldoGrade'->>g.key)::int, 0);
    IF v_q > v_have THEN
      IF p_strict THEN
        RAISE EXCEPTION 'Numeração %: só há % par(es) na fábrica para enviar.', g.key, v_have USING ERRCODE = '22023';
      END IF;
      v_q := v_have;
    END IF;
    IF v_q > 0 THEN
      v_out := v_out || jsonb_build_object(g.key, v_q);
    END IF;
  END LOOP;
  RETURN v_out;
END;
$$;
REVOKE ALL ON FUNCTION public.talao_envio_grade(uuid, jsonb, boolean) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.talao_grade_total(p_grade jsonb)
RETURNS int
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT COALESCE(sum(round(value::numeric)), 0)::int
    FROM jsonb_each_text(COALESCE(p_grade, '{}'::jsonb))
   WHERE value ~ '^\s*[0-9]+(\.[0-9]+)?\s*$';
$$;
REVOKE ALL ON FUNCTION public.talao_grade_total(jsonb) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Enviar: agora com p_envio (grade por talão). Sem p_envio = o saldo inteiro
-- de cada talão (igual ao de antes para talão que nunca saiu).
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.enviar_taloes_prestador_com_kit(uuid, uuid[], numeric, date, text, uuid, jsonb);
DROP FUNCTION IF EXISTS public.enviar_taloes_prestador(uuid, uuid[], numeric, date, text, uuid);

CREATE OR REPLACE FUNCTION public.enviar_taloes_prestador(
  p_contractor_id uuid,
  p_lot_ids uuid[],
  p_unit_price numeric DEFAULT NULL,
  p_due_back_on date DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_client_request_id uuid DEFAULT NULL,
  p_envio jsonb DEFAULT NULL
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
  v_pairs int := 0;
  v_orders uuid[];
  v_items uuid[];
  v_so uuid;
  v_so_number text;
  v_os_id uuid;
  v_name text;
  v_send jsonb := '{}'::jsonb;
  v_g jsonb;
  v_q int;
  v_partial int := 0;
  v_saldo_depois int := 0;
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
        'taloes', (SELECT count(*) FROM public.atelier_talao_os_items WHERE os_id = v_prev.id),
        'pares', (SELECT COALESCE(sum(qty_sent), 0) FROM public.atelier_talao_os_items WHERE os_id = v_prev.id));
    END IF;
  END IF;
  IF p_envio IS NOT NULL AND jsonb_typeof(p_envio) <> 'array' THEN
    RAISE EXCEPTION 'Envio parcial inválido.' USING ERRCODE = '22023';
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

  -- Trava os talões: duas remessas ao mesmo tempo não passam do saldo.
  PERFORM 1 FROM public.order_lots WHERE id = ANY(v_lots) ORDER BY id FOR UPDATE;
  FOREACH v_lot IN ARRAY v_lots LOOP
    v_card := public.talao_prestador_card(v_lot, true);
    IF v_card IS NULL THEN
      RAISE EXCEPTION 'Talão não encontrado.' USING ERRCODE = 'P0002';
    END IF;
    IF v_card->>'state' NOT IN ('livre', 'parcial') THEN
      RAISE EXCEPTION 'Talão %: %', v_card->>'codigo', v_card->>'message' USING ERRCODE = '22023';
    END IF;
    v_g := public.talao_envio_grade(v_lot, p_envio, true);
    v_q := public.talao_grade_total(v_g);
    IF v_q <= 0 THEN
      RAISE EXCEPTION 'Talão %: escolha ao menos 1 par para enviar.', v_card->>'codigo' USING ERRCODE = '22023';
    END IF;
    IF v_q > COALESCE((v_card->>'saldo')::int, 0) THEN
      RAISE EXCEPTION 'Talão %: só há % par(es) na fábrica para enviar.', v_card->>'codigo', v_card->>'saldo' USING ERRCODE = '22023';
    END IF;
    IF v_q < COALESCE((v_card->>'quantity')::int, 0) THEN
      v_partial := v_partial + 1;
    END IF;
    v_saldo_depois := v_saldo_depois + COALESCE((v_card->>'saldo')::int, 0) - v_q;
    v_send := v_send || jsonb_build_object(v_lot::text, jsonb_build_object('grade', v_g, 'qty', v_q));
    v_pairs := v_pairs + v_q;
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

  SELECT COALESCE(array_agg(DISTINCT o.sale_order_id) FILTER (WHERE o.sale_order_id IS NOT NULL), '{}'::uuid[]),
         COALESCE(array_agg(DISTINCT o.sale_order_item_id) FILTER (WHERE o.sale_order_item_id IS NOT NULL), '{}'::uuid[])
    INTO v_orders, v_items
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
    p_contractor_id, 'Em Andamento', CURRENT_DATE, v_due,
    CASE WHEN v_partial > 0 THEN 'Remessa parcial por talão · cabedal' ELSE 'Remessa por talão · cabedal' END,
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
    SELECT l.id, l.quantity, l.lot_number, o.order_number, o.sale_order_id, o.color,
           COALESCE(NULLIF(ts.code, ''), NULLIF(ts.name, ''), 'Cabedal') AS ref_code,
           sale.order_number AS pv_number,
           (v_send->l.id::text->>'qty')::int AS qty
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
                CASE WHEN r.qty < COALESCE(r.quantity, 0) THEN 'parcial ' || r.qty || ' de ' || r.quantity END,
                r.order_number, r.pv_number, NULLIF(btrim(COALESCE(r.color, '')), '')),
      r.sale_order_id, NULLIF(btrim(COALESCE(r.color, '')), ''),
      'costura', 'costura', r.qty, 'par', v_price, round(r.qty * v_price, 2), 'Pendente', now()
    );
  END LOOP;

  -- Os despachos vêm depois de todas as linhas: com remessa, o contrato da OS
  -- (quantidade e valores) fica congelado.
  FOR r IN
    SELECT l.id, (v_send->l.id::text->>'qty')::int AS qty, v_send->l.id::text->'grade' AS grade
      FROM public.order_lots l
      JOIN public.orders o ON o.id = l.order_id
     WHERE l.id = ANY(v_lots)
     ORDER BY o.order_number, l.lot_number
  LOOP
    INSERT INTO public.service_order_dispatches (
      service_order_id, contractor_id, qty_dispatched, dispatched_at, notes, grade, created_by
    ) VALUES (
      v_so, p_contractor_id, r.qty, now(), 'talao:' || r.id::text, r.grade, auth.uid()
    );
    INSERT INTO public.atelier_talao_os_items (os_id, order_lot_id, status, sent_at, qty_sent, grade_sent)
    VALUES (v_os_id, r.id, 'enviado', CURRENT_DATE, r.qty, r.grade);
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
    'parciais', v_partial,
    'saldoFabrica', v_saldo_depois,
    'unitPrice', v_price,
    'dueBackOn', v_due
  );
END;
$$;
REVOKE ALL ON FUNCTION public.enviar_taloes_prestador(uuid, uuid[], numeric, date, text, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enviar_taloes_prestador(uuid, uuid[], numeric, date, text, uuid, jsonb) TO authenticated, service_role;
COMMENT ON FUNCTION public.enviar_taloes_prestador(uuid, uuid[], numeric, date, text, uuid, jsonb) IS
  'Envio pelo QR do talão (E4) com envio parcial: p_envio = [{lotId, grade}] (sem linha = saldo inteiro). Cada remessa = uma OS.';

CREATE OR REPLACE FUNCTION public.enviar_taloes_prestador_com_kit(
  p_contractor_id uuid,
  p_lot_ids uuid[],
  p_unit_price numeric,
  p_due_back_on date,
  p_notes text,
  p_client_request_id uuid,
  p_kit jsonb,
  p_envio jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_res jsonb;
  v_kit jsonb;
BEGIN
  v_res := public.enviar_taloes_prestador(p_contractor_id, p_lot_ids, p_unit_price, p_due_back_on, p_notes, p_client_request_id, p_envio);
  IF jsonb_array_length(COALESCE(p_kit, '[]'::jsonb)) > 0 THEN
    v_kit := public.registrar_kit_envio((v_res->>'os_id')::uuid, p_kit, p_client_request_id);
    v_res := v_res || jsonb_build_object('kitItens', COALESCE((v_kit->>'itens')::int, 0));
  ELSE
    v_res := v_res || jsonb_build_object('kitItens', 0);
  END IF;
  RETURN v_res;
END;
$$;
REVOKE ALL ON FUNCTION public.enviar_taloes_prestador_com_kit(uuid, uuid[], numeric, date, text, uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enviar_taloes_prestador_com_kit(uuid, uuid[], numeric, date, text, uuid, jsonb, jsonb) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Conferir: recebimento parcial. Confiro quantos pares voltaram agora
-- (0 < bons + defeito + perda ≤ o que falta da remessa). A remessa fecha
-- quando bons + perda = o que foi nela. p_os_id escolhe a remessa quando o
-- talão está em mais de uma (padrão: a mais antiga aberta).
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.conferir_talao_prestador(uuid, integer, integer, integer, text, text, uuid);

CREATE OR REPLACE FUNCTION public.conferir_talao_prestador(
  p_lot_id uuid,
  p_good integer,
  p_defect integer DEFAULT 0,
  p_loss integer DEFAULT 0,
  p_defect_notes text DEFAULT NULL,
  p_photo_url text DEFAULT NULL,
  p_client_request_id uuid DEFAULT NULL,
  p_os_id uuid DEFAULT NULL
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
  v_sent int;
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
  IF v_good + v_defect + v_loss = 0 THEN
    RAISE EXCEPTION 'Informe quantos pares voltaram agora.' USING ERRCODE = '22023';
  END IF;

  SELECT i.* INTO v_item
    FROM public.atelier_talao_os_items i
    JOIN public.atelier_talao_os os ON os.id = i.os_id
   WHERE i.order_lot_id = p_lot_id
     AND i.status = 'enviado'
     AND os.status IS DISTINCT FROM 'cancelada'
     AND (p_os_id IS NULL OR os.id = p_os_id)
   ORDER BY os.sent_at, os.os_number
   LIMIT 1
   FOR UPDATE OF i;
  IF NOT FOUND THEN
    RAISE EXCEPTION '%', CASE WHEN p_os_id IS NULL THEN 'Este talão não está na rua para conferir.'
                              ELSE 'Este talão não está na rua nessa OS.' END USING ERRCODE = '22023';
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
  v_sent := COALESCE(v_item.qty_sent, v_lot.quantity, 0);

  SELECT COALESCE(sum(t.qty_good + t.qty_loss), 0) INTO v_done
    FROM public.atelier_talao_os_returns t WHERE t.item_id = v_item.id;
  v_pending := GREATEST(0, v_sent - v_done);
  IF v_good + v_defect + v_loss > v_pending THEN
    RAISE EXCEPTION 'O talão % tem % par(es) com o prestador na %: bons + defeito + perda não pode passar disso.',
      v_codigo, v_pending, v_os.os_number USING ERRCODE = '22023';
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
  -- 'parcial' = já voltou alguma coisa e ainda falta.
  UPDATE public.atelier_talao_os
     SET status = CASE WHEN v_open = 0 THEN 'retornada' ELSE 'parcial' END
   WHERE id = v_os.id;

  v_price := COALESCE(v_lot.unit_price, v_os.unit_price, 0);
  RETURN jsonb_build_object(
    'success', true,
    'return_id', v_return,
    'os', v_os.os_number,
    'os_id', v_os.id,
    'codigo', v_codigo,
    'good', v_good,
    'defect', v_defect,
    'loss', v_loss,
    'pendingTalao', v_after,
    'faltaTaloes', v_open,
    'saldoFabrica', COALESCE((public.talao_saldo(p_lot_id)->>'saldo')::int, 0),
    'amount', CASE WHEN v_money THEN round(v_good * v_price, 2) END
  );
END;
$$;
REVOKE ALL ON FUNCTION public.conferir_talao_prestador(uuid, integer, integer, integer, text, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conferir_talao_prestador(uuid, integer, integer, integer, text, text, uuid, uuid) TO authenticated, service_role;
COMMENT ON FUNCTION public.conferir_talao_prestador(uuid, integer, integer, integer, text, text, uuid, uuid) IS
  'Conferência por talão com recebimento parcial: bons/defeito/perda (≤ o que falta) → register_service_order_return; defeito volta ao prestador.';

-- ---------------------------------------------------------------------------
-- Na rua por talão: cada OS com os talões dela; o cartão mostra a remessa
-- DAQUELA OS (o que foi, o que voltou, o que falta) e o saldo na fábrica.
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
                 SELECT COALESCE(jsonb_agg(
                          public.talao_prestador_card(i.order_lot_id, v_money)
                          || jsonb_build_object(
                               'os', rm - 'returned' - 'pending' - 'rework' - 'grade',
                               'returned', rm->'returned',
                               'pending', (rm->>'pending')::int,
                               'rework', (rm->>'rework')::int,
                               'remessa', rm)
                          ORDER BY (i.status <> 'enviado'), i.order_lot_id), '[]'::jsonb)
                   FROM public.atelier_talao_os_items i
                   CROSS JOIN LATERAL (SELECT public.talao_remessa_json(i.id, v_money) AS rm) q
                  WHERE i.os_id = os.id)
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
-- Saldo na fábrica: talões que já foram em parte e ainda têm pares para
-- enviar (Quadro de OS e Bipar talão).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.talao_saldo_fabrica()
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
  SELECT COALESCE(jsonb_agg(c ORDER BY c->>'op', (c->>'n')::int), '[]'::jsonb)
    INTO v_out
    FROM (
      SELECT public.talao_prestador_card(l.lot_id, v_money) AS c
        FROM (SELECT DISTINCT i.order_lot_id AS lot_id
                FROM public.atelier_talao_os_items i
                JOIN public.atelier_talao_os os ON os.id = i.os_id
               WHERE i.qty_sent IS NOT NULL AND os.status IS DISTINCT FROM 'cancelada') l
    ) t
   WHERE (c->>'saldo')::int > 0 AND c->>'state' IN ('livre', 'parcial');
  RETURN v_out;
END;
$$;
REVOKE ALL ON FUNCTION public.talao_saldo_fabrica() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_saldo_fabrica() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Kit (E5) proporcional ao que vai: p_envio como no envio (sem = saldo).
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.talao_kit_sugestao(uuid[]);
DROP FUNCTION IF EXISTS public.talao_kit_itens(uuid[]);

CREATE OR REPLACE FUNCTION public.talao_kit_itens(p_lot_ids uuid[], p_envio jsonb DEFAULT NULL)
RETURNS TABLE (lot_id uuid, product_id uuid, product_name text, unit text, color text, quantity numeric, source text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  r record;
  v_grade jsonb;
  v_cons jsonb;
  v_line jsonb;
  m record;
  v_qty numeric;
  v_pairs int;
  v_done uuid[];
BEGIN
  FOR r IN
    SELECT l.id, o.reference_id, o.color, soi.material_variant_id
      FROM public.order_lots l
      JOIN public.orders o ON o.id = l.order_id
      LEFT JOIN public.sale_order_items soi ON soi.id = o.sale_order_item_id
     WHERE l.id = ANY(COALESCE(p_lot_ids, '{}'::uuid[]))
  LOOP
    -- Grade desta remessa (parcial ou o saldo na fábrica).
    v_grade := public.talao_envio_grade(r.id, p_envio, false);
    v_pairs := public.talao_grade_total(v_grade);
    CONTINUE WHEN COALESCE(v_pairs, 0) <= 0;
    v_cons := NULL;
    IF r.reference_id IS NOT NULL THEN
      BEGIN
        v_cons := public.calculate_order_consumption_by_grade(r.reference_id, v_grade, COALESCE(r.color, ''), r.material_variant_id);
      EXCEPTION WHEN OTHERS THEN
        v_cons := NULL;
      END;
    END IF;
    v_done := '{}'::uuid[];
    -- Materiais do setor Costura da ficha.
    FOR m IN
      SELECT sm.product_id AS base_id, p.name AS base_name, p.unit AS base_unit,
             sm.quantity_per_unit, COALESCE(sm.wastage_percentage, 0) AS wastage
        FROM public.sheet_materials sm
        JOIN public.products p ON p.id = sm.product_id
       WHERE sm.sheet_id = r.reference_id
         AND COALESCE(sm.is_active, true)
         AND COALESCE(sm.include_in_consumption, true)
         AND COALESCE(sm.line_kind, 'material') = 'material'
         AND lower(COALESCE(NULLIF(sm.consumption_sector, ''), sm.sector, '')) = 'costura'
    LOOP
      -- 1º: a linha do motor de consumo (cor e grade resolvidas).
      SELECT x INTO v_line
        FROM jsonb_array_elements(COALESCE(v_cons, '[]'::jsonb)) x
       WHERE x->>'source' = 'sheet_materials'
         AND (x->>'product_id' = m.base_id::text
              OR split_part(COALESCE(x->>'product_name', ''), ':', 1) = split_part(m.base_name, ':', 1))
         AND NOT ((x->>'product_id')::uuid = ANY(v_done))
       LIMIT 1;
      IF v_line IS NOT NULL AND (v_line->>'product_id') IS NOT NULL THEN
        v_done := v_done || (v_line->>'product_id')::uuid;
        lot_id := r.id;
        product_id := (v_line->>'product_id')::uuid;
        product_name := COALESCE(NULLIF(v_line->>'product_name', ''), m.base_name);
        unit := COALESCE(NULLIF(v_line->>'unit', ''), m.base_unit);
        color := NULLIF(v_line->>'color', '');
        quantity := round(COALESCE(NULLIF(v_line->>'required', '')::numeric, 0), 6);
        source := 'ficha';
      ELSE
        -- 2º: consumo da ficha × pares da remessa (+ perda técnica).
        v_qty := COALESCE(m.quantity_per_unit, 0) * v_pairs * (1 + m.wastage / 100.0);
        lot_id := r.id;
        product_id := m.base_id;
        product_name := m.base_name;
        unit := m.base_unit;
        color := NULL;
        quantity := round(v_qty, 6);
        source := 'ficha_media';
      END IF;
      IF quantity > 0 THEN
        RETURN NEXT;
      END IF;
      v_line := NULL;
    END LOOP;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.talao_kit_itens(uuid[], jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.talao_kit_sugestao(p_lot_ids uuid[], p_envio jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_items jsonb;
  v_pairs int;
  v_sem_kit jsonb;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Sem permissão' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(sum(public.talao_grade_total(public.talao_envio_grade(x, p_envio, false))), 0)::int INTO v_pairs
    FROM unnest(COALESCE(p_lot_ids, '{}'::uuid[])) x;

  WITH k AS (SELECT * FROM public.talao_kit_itens(p_lot_ids, p_envio))
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'productId', g.product_id, 'name', g.product_name, 'unit', g.unit, 'color', g.color,
           'quantity', g.qty, 'source', g.src, 'taloes', g.n) ORDER BY g.product_name), '[]'::jsonb)
    INTO v_items
    FROM (SELECT product_id, min(product_name) product_name, min(unit) unit, min(color) color,
                 round(sum(quantity), 6) qty, min(source) src, count(DISTINCT lot_id) n
            FROM k GROUP BY product_id) g;

  -- Talões cuja ficha não tem material de Costura (o kit é só o cabedal cortado).
  SELECT COALESCE(jsonb_agg(DISTINCT regexp_replace(o.order_number, '^OP-\d{4}-', '') || '-T' || lpad(l.lot_number::text, 2, '0')), '[]'::jsonb)
    INTO v_sem_kit
    FROM public.order_lots l JOIN public.orders o ON o.id = l.order_id
   WHERE l.id = ANY(COALESCE(p_lot_ids, '{}'::uuid[]))
     AND NOT EXISTS (SELECT 1 FROM public.talao_kit_itens(ARRAY[l.id], p_envio));

  RETURN jsonb_build_object('pares', v_pairs, 'items', v_items, 'semKit', v_sem_kit);
END;
$$;
REVOKE ALL ON FUNCTION public.talao_kit_sugestao(uuid[], jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_kit_sugestao(uuid[], jsonb) TO authenticated, service_role;

-- Consumo do kit sobre os pares DA REMESSA (não do talão inteiro).
-- Base: a versão da 20270101073800 (#822, Lançar e enviar), mantendo o ramo
-- atelier_prog (OS do Ateliê / atelier_job_parts) e o os_key. A única troca é
-- o total de pares da OS de talões: COALESCE(i.qty_sent, l.quantity).
CREATE OR REPLACE FUNCTION public.kit_prestador_linhas(p_contractor_id uuid)
RETURNS TABLE (
  contractor_id uuid, product_id uuid, enviado numeric, consumo numeric, devolvido numeric,
  ajuste numeric, em_poder numeric, unit_cost numeric, desde timestamptz, os_abertas int
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH os_prog AS (
    SELECT o.id,
           COALESCE((SELECT sum(COALESCE(i.qty_sent, l.quantity)) FROM public.atelier_talao_os_items i
                      JOIN public.order_lots l ON l.id = i.order_lot_id WHERE i.os_id = o.id), 0)::numeric AS pares,
           COALESCE((SELECT sum(r.qty_good + r.qty_loss) FROM public.atelier_talao_os_returns r WHERE r.os_id = o.id), 0)::numeric AS voltou,
           o.status
      FROM public.atelier_talao_os o
     WHERE o.service_order_id IS NOT NULL
  ),
  atelier_prog AS (
    SELECT p.service_order_id AS id,
           sum(p.pairs)::numeric AS pares,
           sum(LEAST(COALESCE(p.received_pairs, 0), p.pairs))::numeric AS voltou,
           bool_or(COALESCE(p.received_pairs, 0) < p.pairs) AS aberta
      FROM public.atelier_job_parts p
     WHERE p.service_order_id IS NOT NULL
     GROUP BY p.service_order_id
  ),
  mv AS (
    SELECT m.contractor_id, m.product_id, m.kind, m.quantity, m.unit_cost, m.created_at,
           COALESCE(m.talao_os_id, m.service_order_id) AS os_key,
           CASE
             WHEN m.kind <> 'enviado' THEN 0
             WHEN m.talao_os_id IS NOT NULL THEN
               CASE WHEN p.pares > 0 THEN m.quantity * LEAST(1, p.voltou / p.pares) ELSE 0 END
             ELSE
               CASE WHEN a.pares > 0 THEN m.quantity * LEAST(1, a.voltou / a.pares) ELSE 0 END
           END AS consumo,
           (m.kind = 'enviado' AND (
              (m.talao_os_id IS NOT NULL AND p.status IN ('enviada', 'parcial'))
              OR (m.talao_os_id IS NULL AND COALESCE(a.aberta, false))
           )) AS aberta
      FROM public.atelier_kit_movements m
      LEFT JOIN os_prog p ON p.id = m.talao_os_id
      LEFT JOIN atelier_prog a ON m.talao_os_id IS NULL AND a.id = m.service_order_id
     WHERE p_contractor_id IS NULL OR m.contractor_id = p_contractor_id
  )
  SELECT mv.contractor_id, mv.product_id,
         round(sum(CASE WHEN kind = 'enviado' THEN quantity ELSE 0 END), 6),
         round(sum(consumo), 6),
         round(sum(CASE WHEN kind = 'devolvido' THEN quantity ELSE 0 END), 6),
         round(sum(CASE WHEN kind = 'ajuste' THEN quantity ELSE 0 END), 6),
         -- Consumiu menos que o previsto e devolveu a sobra: o saldo não fica negativo.
         GREATEST(0, round(sum(CASE WHEN kind = 'enviado' THEN quantity - consumo
                                    WHEN kind = 'devolvido' THEN -quantity
                                    ELSE quantity END), 6)),
         (array_agg(unit_cost ORDER BY created_at DESC) FILTER (WHERE unit_cost IS NOT NULL))[1],
         min(created_at) FILTER (WHERE aberta),
         count(DISTINCT os_key) FILTER (WHERE aberta)::int
    FROM mv
   GROUP BY mv.contractor_id, mv.product_id;
$function$;
REVOKE ALL ON FUNCTION public.kit_prestador_linhas(uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Montagem: com remessas parciais, o cabedal só fica pronto quando todos os
-- pares do talão voltaram (nada na rua, nada na fábrica).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.talao_cabedal_estado(p_lot_id uuid, p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_os text;
  v_status text;
  v_prestador text;
  v_tem_costura boolean;
  v_qr boolean;
  v_open int;
  v_saldo int;
  v_total int;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.atelier_talao_os_items i
      JOIN public.atelier_talao_os os ON os.id = i.os_id
     WHERE i.order_lot_id = p_lot_id AND i.qty_sent IS NOT NULL AND os.status IS DISTINCT FROM 'cancelada'
  ) INTO v_qr;

  IF v_qr THEN
    SELECT count(*) FILTER (WHERE i.status = 'enviado')::int INTO v_open
      FROM public.atelier_talao_os_items i
      JOIN public.atelier_talao_os os ON os.id = i.os_id
     WHERE i.order_lot_id = p_lot_id AND os.status IS DISTINCT FROM 'cancelada';
    v_saldo := COALESCE((public.talao_saldo(p_lot_id)->>'saldo')::int, 0);
    SELECT COALESCE(l.quantity, 0) INTO v_total FROM public.order_lots l WHERE l.id = p_lot_id;
    SELECT os.os_number, COALESCE(NULLIF(c.trade_name, ''), c.name, os.contractor_name)
      INTO v_os, v_prestador
      FROM public.atelier_talao_os_items i
      JOIN public.atelier_talao_os os ON os.id = i.os_id
      LEFT JOIN public.contractors c ON c.id = os.contractor_id
     WHERE i.order_lot_id = p_lot_id AND os.status IS DISTINCT FROM 'cancelada'
     ORDER BY (i.status = 'enviado') DESC, i.sent_at DESC NULLS LAST, os.os_number DESC
     LIMIT 1;
    RETURN jsonb_build_object(
      'modo', 'prestador',
      'status', CASE WHEN v_open = 0 AND v_saldo = 0 THEN 'pronto'
                     WHEN v_open > 0 THEN 'na_rua'
                     ELSE 'aguardando' END,
      'prestador', v_prestador,
      'os', v_os,
      'parcial', v_saldo > 0 OR v_open > 1,
      'saldoFabrica', v_saldo,
      'remessasAbertas', v_open,
      'pares', v_total
    );
  END IF;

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

-- ---------------------------------------------------------------------------
-- Tela de Talões (OS de talões): a quantidade da linha é a da remessa.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_os_taloes_painel()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', os.id,
    'os', os.os_number,
    'prestador', os.contractor_name,
    'prestadorId', os.contractor_id,
    'status', os.status,
    'enviadaEm', os.sent_at,
    'prazoVolta', os.due_back_on,
    'itens', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'lotId', i.order_lot_id,
                'n', l.lot_number,
                'quantity', COALESCE(i.qty_sent, l.quantity),
                'grade', COALESCE(i.grade_sent, l.grade),
                'talaoQuantity', l.quantity,
                'parcial', i.qty_sent IS NOT NULL AND i.qty_sent < COALESCE(l.quantity, 0),
                'status', i.status,
                'enviadoEm', i.sent_at,
                'retornadoEm', i.returned_at,
                'op', o.order_number,
                'pv', so.order_number,
                'pedido_cliente', NULLIF(btrim(so.client_order_number), ''),
                'client', so.client_name,
                'ref', ts.name,
                'color', o.color
              ) ORDER BY l.lot_number), '[]'::jsonb)
              FROM public.atelier_talao_os_items i
              JOIN public.order_lots l ON l.id = i.order_lot_id
              JOIN public.orders o ON o.id = l.order_id
              LEFT JOIN public.sale_orders so ON so.id = o.sale_order_id
              LEFT JOIN public.technical_sheets ts ON ts.id = o.reference_id
              WHERE i.os_id = os.id)
  ) ORDER BY os.sent_at DESC, os.os_number), '[]'::jsonb)
  FROM public.atelier_talao_os os
  WHERE os.status IS DISTINCT FROM 'cancelada'
    AND (auth.uid() IS NOT NULL OR current_user IN ('postgres', 'service_role'));
$$;
