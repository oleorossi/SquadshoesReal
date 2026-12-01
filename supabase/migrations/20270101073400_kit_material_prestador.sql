-- =============================================================================
-- E5 · Kit e material em poder do prestador
--
-- No envio pelo QR (E4) a tela agora monta a LISTA DE SEPARAÇÃO a partir da
-- ficha técnica: os materiais do setor Costura da ficha (linha etc.), na grade
-- exata de cada talão, pelo mesmo motor de consumo da OP
-- (calculate_order_consumption_by_grade). O cabedal cortado é o próprio talão.
--
-- O que foi separado e entregue vira movimento de CONTROLE de posse
-- (atelier_kit_movements). O saldo "em poder do prestador" por material é:
--   enviado − consumo previsto − devolvido ± ajuste
-- onde o consumo previsto é proporcional aos pares que já voltaram (bons +
-- perda) de cada OS. Defeito em retrabalho continua com o prestador.
--
-- NÃO movimenta estoque: o consumo da OP já é tratado pelo motor de consumo e
-- pelo livro de estoque; baixar aqui de novo duplicaria. A tabela de custódia
-- das tiras (contractor_material_custody_movements) é do motor de tiras e não
-- é tocada. Valores (R$) só para admin/gerente.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.atelier_kit_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contractor_id uuid NOT NULL REFERENCES public.contractors(id) ON DELETE RESTRICT,
  talao_os_id uuid REFERENCES public.atelier_talao_os(id) ON DELETE RESTRICT,
  service_order_id uuid REFERENCES public.service_orders(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('enviado', 'devolvido', 'ajuste')),
  quantity numeric(18, 6) NOT NULL,
  unit text,
  unit_cost numeric(18, 6),
  reason text,
  client_request_id uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'ajuste' AND quantity <> 0) OR (kind <> 'ajuste' AND quantity > 0)),
  CHECK (kind <> 'enviado' OR talao_os_id IS NOT NULL),
  CHECK (kind <> 'ajuste' OR NULLIF(btrim(reason), '') IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS atelier_kit_movements_request_uidx
  ON public.atelier_kit_movements (client_request_id, product_id) WHERE client_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS atelier_kit_movements_contractor_idx
  ON public.atelier_kit_movements (contractor_id, product_id);
CREATE INDEX IF NOT EXISTS atelier_kit_movements_os_idx
  ON public.atelier_kit_movements (talao_os_id);

ALTER TABLE public.atelier_kit_movements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS atelier_kit_movements_select ON public.atelier_kit_movements;
-- Tem custo unitário: leitura direta só para a gestão. O saldo vai pelo RPC.
CREATE POLICY atelier_kit_movements_select ON public.atelier_kit_movements
  FOR SELECT TO authenticated USING (public.user_has_any_role(ARRAY['admin', 'gerente']));
REVOKE INSERT, UPDATE, DELETE ON public.atelier_kit_movements FROM anon, authenticated;

COMMENT ON TABLE public.atelier_kit_movements IS
  'E5: controle do material em poder do prestador (kit do envio, devolução de sobra, ajuste). Não movimenta estoque.';

-- ---------------------------------------------------------------------------
-- Lista de separação de um conjunto de talões (interna, por lote).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.talao_kit_itens(p_lot_ids uuid[])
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
  v_done uuid[];
BEGIN
  FOR r IN
    SELECT l.id, l.quantity, l.grade, o.reference_id, o.color, soi.material_variant_id
      FROM public.order_lots l
      JOIN public.orders o ON o.id = l.order_id
      LEFT JOIN public.sale_order_items soi ON soi.id = o.sale_order_item_id
     WHERE l.id = ANY(COALESCE(p_lot_ids, '{}'::uuid[]))
  LOOP
    v_cons := NULL;
    v_grade := public.resolve_effective_op_grade(r.grade, r.quantity);
    IF v_grade IS NOT NULL AND r.reference_id IS NOT NULL THEN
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
        -- 2º: consumo da ficha × pares do talão (+ perda técnica).
        v_qty := COALESCE(m.quantity_per_unit, 0) * r.quantity * (1 + m.wastage / 100.0);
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
REVOKE ALL ON FUNCTION public.talao_kit_itens(uuid[]) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Sugestão do kit para a tela de envio (aprovados).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.talao_kit_sugestao(p_lot_ids uuid[])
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
  SELECT COALESCE(sum(l.quantity), 0)::int INTO v_pairs
    FROM public.order_lots l WHERE l.id = ANY(COALESCE(p_lot_ids, '{}'::uuid[]));

  WITH k AS (SELECT * FROM public.talao_kit_itens(p_lot_ids))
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
     AND NOT EXISTS (SELECT 1 FROM public.talao_kit_itens(ARRAY[l.id]));

  RETURN jsonb_build_object('pares', v_pairs, 'items', v_items, 'semKit', v_sem_kit);
END;
$$;
REVOKE ALL ON FUNCTION public.talao_kit_sugestao(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_kit_sugestao(uuid[]) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Registrar o kit entregue numa OS do QR (interna + pública).
-- p_items: [{ "productId": uuid, "quantity": numeric }]
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.registrar_kit_envio(p_talao_os_id uuid, p_items jsonb, p_client_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_os public.atelier_talao_os%ROWTYPE;
  v_it jsonb;
  v_pid uuid;
  v_qty numeric;
  v_prod public.products%ROWTYPE;
  v_n int := 0;
  v_seen uuid[] := '{}';
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Sem permissão' USING ERRCODE = '42501';
  END IF;
  IF p_client_request_id IS NULL THEN
    RAISE EXCEPTION 'Envio sem identificador.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.atelier_kit_movements WHERE client_request_id = p_client_request_id) THEN
    RETURN jsonb_build_object('success', true, 'replay', true,
      'itens', (SELECT count(*) FROM public.atelier_kit_movements WHERE client_request_id = p_client_request_id));
  END IF;
  SELECT * INTO v_os FROM public.atelier_talao_os WHERE id = p_talao_os_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'OS de talões não encontrada.' USING ERRCODE = 'P0002';
  END IF;
  IF v_os.service_order_id IS NULL THEN
    RAISE EXCEPTION 'A % foi aberta antes do envio pelo QR: o kit é registrado só nas OS novas.', v_os.os_number USING ERRCODE = '22023';
  END IF;
  IF v_os.status NOT IN ('enviada', 'parcial') THEN
    RAISE EXCEPTION 'A % já voltou: não dá para mandar kit.', v_os.os_number USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(COALESCE(p_items, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'Lista do kit inválida.' USING ERRCODE = '22023';
  END IF;

  FOR v_it IN SELECT x FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) x LOOP
    v_pid := NULLIF(v_it->>'productId', '')::uuid;
    v_qty := round(COALESCE(NULLIF(v_it->>'quantity', '')::numeric, 0), 6);
    IF v_pid IS NULL THEN
      RAISE EXCEPTION 'Material sem cadastro no kit.' USING ERRCODE = '22023';
    END IF;
    IF v_qty < 0 THEN
      RAISE EXCEPTION 'Quantidade do kit não pode ser negativa.' USING ERRCODE = '22023';
    END IF;
    IF v_pid = ANY(v_seen) THEN
      RAISE EXCEPTION 'Material repetido no kit.' USING ERRCODE = '22023';
    END IF;
    v_seen := v_seen || v_pid;
    CONTINUE WHEN v_qty = 0;
    SELECT * INTO v_prod FROM public.products WHERE id = v_pid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Material não encontrado.' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO public.atelier_kit_movements
      (contractor_id, talao_os_id, service_order_id, product_id, kind, quantity, unit, unit_cost, client_request_id, created_by)
    VALUES
      (v_os.contractor_id, v_os.id, v_os.service_order_id, v_pid, 'enviado', v_qty, v_prod.unit,
       NULLIF(COALESCE(NULLIF(v_prod.purchase_price, 0), v_prod.unit_price), 0), p_client_request_id, auth.uid());
    v_n := v_n + 1;
  END LOOP;

  RETURN jsonb_build_object('success', true, 'os', v_os.os_number, 'itens', v_n);
END;
$$;
REVOKE ALL ON FUNCTION public.registrar_kit_envio(uuid, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_kit_envio(uuid, jsonb, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Envio com kit numa transação só: E4 (enviar_taloes_prestador) + kit.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enviar_taloes_prestador_com_kit(
  p_contractor_id uuid,
  p_lot_ids uuid[],
  p_unit_price numeric,
  p_due_back_on date,
  p_notes text,
  p_client_request_id uuid,
  p_kit jsonb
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
  v_res := public.enviar_taloes_prestador(p_contractor_id, p_lot_ids, p_unit_price, p_due_back_on, p_notes, p_client_request_id);
  IF jsonb_array_length(COALESCE(p_kit, '[]'::jsonb)) > 0 THEN
    v_kit := public.registrar_kit_envio((v_res->>'os_id')::uuid, p_kit, p_client_request_id);
    v_res := v_res || jsonb_build_object('kitItens', COALESCE((v_kit->>'itens')::int, 0));
  ELSE
    v_res := v_res || jsonb_build_object('kitItens', 0);
  END IF;
  RETURN v_res;
END;
$$;
REVOKE ALL ON FUNCTION public.enviar_taloes_prestador_com_kit(uuid, uuid[], numeric, date, text, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enviar_taloes_prestador_com_kit(uuid, uuid[], numeric, date, text, uuid, jsonb) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Saldo em poder por prestador × material (interno: linhas cruas).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kit_prestador_linhas(p_contractor_id uuid)
RETURNS TABLE (
  contractor_id uuid, product_id uuid, enviado numeric, consumo numeric, devolvido numeric,
  ajuste numeric, em_poder numeric, unit_cost numeric, desde timestamptz, os_abertas int
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH os_prog AS (
    SELECT o.id,
           COALESCE((SELECT sum(l.quantity) FROM public.atelier_talao_os_items i
                      JOIN public.order_lots l ON l.id = i.order_lot_id WHERE i.os_id = o.id), 0)::numeric AS pares,
           COALESCE((SELECT sum(r.qty_good + r.qty_loss) FROM public.atelier_talao_os_returns r WHERE r.os_id = o.id), 0)::numeric AS voltou,
           o.status
      FROM public.atelier_talao_os o
     WHERE o.service_order_id IS NOT NULL
  ),
  mv AS (
    SELECT m.contractor_id, m.product_id, m.kind, m.quantity, m.unit_cost, m.created_at, m.talao_os_id,
           CASE WHEN m.kind = 'enviado' AND p.pares > 0
                THEN m.quantity * LEAST(1, p.voltou / p.pares) ELSE 0 END AS consumo,
           (m.kind = 'enviado' AND p.status IN ('enviada', 'parcial')) AS aberta
      FROM public.atelier_kit_movements m
      LEFT JOIN os_prog p ON p.id = m.talao_os_id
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
         count(DISTINCT talao_os_id) FILTER (WHERE aberta)::int
    FROM mv
   GROUP BY mv.contractor_id, mv.product_id;
$$;
REVOKE ALL ON FUNCTION public.kit_prestador_linhas(uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Painel "Material em poder do prestador" (aprovados; R$ só para a gestão).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kit_prestador_saldo()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_money boolean;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Sem permissão' USING ERRCODE = '42501';
  END IF;
  v_money := public.user_has_any_role(ARRAY['admin', 'gerente']);
  RETURN COALESCE((
    SELECT jsonb_agg(c ORDER BY c->>'contractorName')
      FROM (
        SELECT jsonb_build_object(
                 'contractorId', k.contractor_id,
                 'contractorName', COALESCE(ct.trade_name, ct.name),
                 'value', CASE WHEN v_money THEN round(sum(GREATEST(k.em_poder, 0) * COALESCE(k.unit_cost, 0)), 2) END,
                 'materials', jsonb_agg(jsonb_build_object(
                    'productId', k.product_id, 'name', p.name, 'unit', p.unit,
                    'enviado', k.enviado, 'consumo', k.consumo, 'devolvido', k.devolvido, 'ajuste', k.ajuste,
                    'emPoder', k.em_poder, 'desde', k.desde,
                    'dias', CASE WHEN k.desde IS NOT NULL THEN ((now() AT TIME ZONE 'America/Sao_Paulo')::date - (k.desde AT TIME ZONE 'America/Sao_Paulo')::date) END,
                    'osAbertas', k.os_abertas,
                    'unitCost', CASE WHEN v_money THEN k.unit_cost END,
                    'value', CASE WHEN v_money THEN round(GREATEST(k.em_poder, 0) * COALESCE(k.unit_cost, 0), 2) END
                  ) ORDER BY p.name)
               ) AS c
          FROM public.kit_prestador_linhas(NULL) k
          JOIN public.contractors ct ON ct.id = k.contractor_id
          JOIN public.products p ON p.id = k.product_id
         WHERE abs(k.em_poder) > 0.0000005 OR k.os_abertas > 0
         GROUP BY k.contractor_id, ct.trade_name, ct.name
      ) s
  ), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.kit_prestador_saldo() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kit_prestador_saldo() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Devolução de sobra (aprovados): não pode passar do que está em poder.
-- p_items: [{ "productId": uuid, "quantity": numeric }]
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.registrar_kit_devolucao(p_contractor_id uuid, p_items jsonb, p_notes text, p_client_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_it jsonb;
  v_pid uuid;
  v_qty numeric;
  v_saldo numeric;
  v_name text;
  v_unit text;
  v_n int := 0;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Sem permissão' USING ERRCODE = '42501';
  END IF;
  IF p_client_request_id IS NULL THEN
    RAISE EXCEPTION 'Devolução sem identificador.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.atelier_kit_movements WHERE client_request_id = p_client_request_id) THEN
    RETURN jsonb_build_object('success', true, 'replay', true);
  END IF;
  PERFORM 1 FROM public.contractors WHERE id = p_contractor_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Prestador não encontrado.' USING ERRCODE = 'P0002';
  END IF;
  FOR v_it IN SELECT x FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) x LOOP
    v_pid := NULLIF(v_it->>'productId', '')::uuid;
    v_qty := round(COALESCE(NULLIF(v_it->>'quantity', '')::numeric, 0), 6);
    CONTINUE WHEN v_pid IS NULL OR v_qty = 0;
    IF v_qty < 0 THEN
      RAISE EXCEPTION 'Quantidade devolvida não pode ser negativa.' USING ERRCODE = '22023';
    END IF;
    SELECT k.em_poder INTO v_saldo FROM public.kit_prestador_linhas(p_contractor_id) k WHERE k.product_id = v_pid;
    SELECT name, unit INTO v_name, v_unit FROM public.products WHERE id = v_pid;
    IF COALESCE(v_saldo, 0) + 0.0000005 < v_qty THEN
      RAISE EXCEPTION '%: o prestador tem % % em poder; não dá para devolver %.',
        COALESCE(v_name, 'Material'), round(GREATEST(COALESCE(v_saldo, 0), 0), 3), COALESCE(v_unit, ''), v_qty
        USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.atelier_kit_movements (contractor_id, product_id, kind, quantity, unit, reason, client_request_id, created_by)
    VALUES (p_contractor_id, v_pid, 'devolvido', v_qty, v_unit, NULLIF(btrim(COALESCE(p_notes, '')), ''), p_client_request_id, auth.uid());
    v_n := v_n + 1;
  END LOOP;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'Informe quanto voltou de algum material.' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('success', true, 'itens', v_n);
END;
$$;
REVOKE ALL ON FUNCTION public.registrar_kit_devolucao(uuid, jsonb, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_kit_devolucao(uuid, jsonb, text, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Ajuste (só admin/gerente, com motivo): perda de material, acerto de saldo.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ajustar_kit_prestador(p_contractor_id uuid, p_product_id uuid, p_quantity numeric, p_reason text, p_client_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_saldo numeric;
  v_unit text;
BEGIN
  IF NOT public.user_has_any_role(ARRAY['admin', 'gerente']) THEN
    RAISE EXCEPTION 'Só admin ou gerência ajusta o material em poder do prestador.' USING ERRCODE = '42501';
  END IF;
  IF p_client_request_id IS NULL THEN
    RAISE EXCEPTION 'Ajuste sem identificador.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.atelier_kit_movements WHERE client_request_id = p_client_request_id) THEN
    RETURN jsonb_build_object('success', true, 'replay', true);
  END IF;
  IF COALESCE(p_quantity, 0) = 0 THEN
    RAISE EXCEPTION 'Informe a quantidade do ajuste.' USING ERRCODE = '22023';
  END IF;
  IF NULLIF(btrim(COALESCE(p_reason, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Informe o motivo do ajuste.' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.contractors WHERE id = p_contractor_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Prestador não encontrado.' USING ERRCODE = 'P0002';
  END IF;
  SELECT unit INTO v_unit FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Material não encontrado.' USING ERRCODE = 'P0002';
  END IF;
  SELECT k.em_poder INTO v_saldo FROM public.kit_prestador_linhas(p_contractor_id) k WHERE k.product_id = p_product_id;
  IF COALESCE(v_saldo, 0) + p_quantity < -0.0000005 THEN
    RAISE EXCEPTION 'O ajuste deixaria o saldo negativo (em poder: %).', round(COALESCE(v_saldo, 0), 3) USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.atelier_kit_movements (contractor_id, product_id, kind, quantity, unit, reason, client_request_id, created_by)
  VALUES (p_contractor_id, p_product_id, 'ajuste', round(p_quantity, 6), v_unit, btrim(p_reason), p_client_request_id, auth.uid());
  INSERT INTO public.audit_logs (user_id, action, resource, resource_id, new_data, success, created_at)
  VALUES (auth.uid(), 'ajuste_kit_prestador', 'contractors', p_contractor_id::text,
    jsonb_build_object('product_id', p_product_id, 'quantity', p_quantity, 'reason', btrim(p_reason)), true, now());
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION public.ajustar_kit_prestador(uuid, uuid, numeric, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ajustar_kit_prestador(uuid, uuid, numeric, text, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Kit de uma OS (para o romaneio e o cartão da OS).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.talao_kit_da_os(p_talao_os_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Sem permissão' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('productId', m.product_id, 'name', p.name, 'unit', COALESCE(m.unit, p.unit),
                                        'quantity', m.quantity) ORDER BY p.name)
      FROM public.atelier_kit_movements m JOIN public.products p ON p.id = m.product_id
     WHERE m.talao_os_id = p_talao_os_id AND m.kind = 'enviado'
  ), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.talao_kit_da_os(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_kit_da_os(uuid) TO authenticated, service_role;
