-- Ateliê › Lançar: "Lançar e enviar" numa transação só.
--
-- Pedido do Leonardo (01/12/2026): na hora do lançamento já dar baixa e já
-- enviar ao prestador. Antes eram passos separados (Lançar/Reservar → Corte →
-- Gerir envios → ressalva → Enviar).
--
-- Ordem, tudo ou nada:
--   1. Kit do lote fechado? Se não fechou e p_ressalva = false, para com a
--      mensagem de sempre (atelier_kit_send_block_message). Nada é gravado.
--   2. Com p_ressalva = true: atelier_confirm_open_kit_send — a falta entra no
--      estoque e é baixada na hora para o lote (o estoque nunca fica negativo).
--   3. atelier_confirm_lot_release — baixa dos componentes/tiras do kit ainda
--      sem débito de liberação. Idempotente: o que já foi baixado é ignorado.
--   4. atelier_send_split — uma OS por prestador e o envio de hoje. O R$/par
--      vira o padrão do prestador para a ficha e o setor quando a tela pede
--      (save_reference_rate; só admin/gerência — regra da própria função).
--   5. Kit em poder do prestador (E5): os materiais do setor da ficha
--      (costura ou aviamento) e os componentes diretos desse setor (ex.: rebite
--      no Aviamento), na grade de cada parte enviada, viram movimento
--      'enviado' em atelier_kit_movements, ligado à OS da parte. É controle de
--      posse: NÃO movimenta estoque (a baixa já foi feita nos passos 2 e 3).
--
-- Não cria tabela. Ajusta um CHECK de atelier_kit_movements (o 'enviado' pode
-- vir de uma OS de talões OU de uma OS do Ateliê) e o kit_prestador_linhas
-- passa a calcular o consumo também pelas partes do Ateliê.
--
-- ⚠ A #821 (20270101073700, ainda não aplicada) também redefine
-- kit_prestador_linhas. Antes de aplicá-la, ela precisa trazer o ramo
-- "service_order" daqui, senão o consumo das OS do Ateliê volta a zero.

-- ---------------------------------------------------------------------------
-- 0. 'enviado' também pela OS do Ateliê (sem OS de talões).
-- ---------------------------------------------------------------------------
ALTER TABLE public.atelier_kit_movements DROP CONSTRAINT IF EXISTS atelier_kit_movements_check1;
ALTER TABLE public.atelier_kit_movements DROP CONSTRAINT IF EXISTS atelier_kit_movements_enviado_origem_check;
ALTER TABLE public.atelier_kit_movements
  ADD CONSTRAINT atelier_kit_movements_enviado_origem_check
  CHECK (kind <> 'enviado' OR talao_os_id IS NOT NULL OR service_order_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS atelier_kit_movements_service_order_idx
  ON public.atelier_kit_movements (service_order_id) WHERE talao_os_id IS NULL;

-- ---------------------------------------------------------------------------
-- 1. Kit de uma parte do Ateliê: materiais do setor na ficha, na grade enviada.
--    Mesmo motor do E5 (calculate_order_consumption_by_grade; fallback na média
--    da ficha × pares + perda técnica).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.atelier_job_kit_itens(p_job_id uuid, p_grade jsonb)
RETURNS TABLE (product_id uuid, product_name text, unit text, quantity numeric, source text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_job public.cabedal_prep_jobs%ROWTYPE;
  v_variant uuid;
  v_pairs numeric;
  v_grade jsonb;
  v_cons jsonb;
  v_line jsonb;
  v_sector text;
  v_done uuid[] := '{}'::uuid[];
  m record;
BEGIN
  SELECT * INTO v_job FROM public.cabedal_prep_jobs WHERE id = p_job_id;
  IF NOT FOUND OR v_job.technical_sheet_id IS NULL THEN
    RETURN;
  END IF;
  v_sector := CASE v_job.sector WHEN 'aviamento' THEN 'aviamento' ELSE 'costura' END;
  SELECT soi.material_variant_id INTO v_variant
    FROM public.sale_order_items soi WHERE soi.id = v_job.sale_order_item_id;
  SELECT COALESCE(sum(GREATEST(trunc(COALESCE(NULLIF(g.value, '')::numeric, 0)), 0)), 0)
    INTO v_pairs FROM jsonb_each_text(COALESCE(p_grade, '{}'::jsonb)) g;
  IF v_pairs <= 0 THEN
    RETURN;
  END IF;
  v_grade := public.resolve_effective_op_grade(p_grade, v_pairs);
  IF v_grade IS NOT NULL THEN
    BEGIN
      v_cons := public.calculate_order_consumption_by_grade(
        v_job.technical_sheet_id, v_grade, COALESCE(v_job.color, ''), v_variant);
    EXCEPTION WHEN OTHERS THEN
      v_cons := NULL;
    END;
  END IF;

  FOR m IN
    SELECT sm.product_id AS base_id, p.name AS base_name, p.unit AS base_unit,
           sm.quantity_per_unit, COALESCE(sm.wastage_percentage, 0) AS wastage
      FROM public.sheet_materials sm
      JOIN public.products p ON p.id = sm.product_id
     WHERE sm.sheet_id = v_job.technical_sheet_id
       AND COALESCE(sm.is_active, true)
       AND COALESCE(sm.include_in_consumption, true)
       AND COALESCE(sm.line_kind, 'material') = 'material'
       AND lower(COALESCE(NULLIF(sm.consumption_sector, ''), sm.sector, '')) = v_sector
  LOOP
    v_line := NULL;
    SELECT x INTO v_line
      FROM jsonb_array_elements(COALESCE(v_cons, '[]'::jsonb)) x
     WHERE x->>'source' = 'sheet_materials'
       AND (x->>'product_id' = m.base_id::text
            OR split_part(COALESCE(x->>'product_name', ''), ':', 1) = split_part(m.base_name, ':', 1))
       AND NOT ((x->>'product_id')::uuid = ANY(v_done))
     LIMIT 1;
    IF v_line IS NOT NULL AND (v_line->>'product_id') IS NOT NULL THEN
      v_done := v_done || (v_line->>'product_id')::uuid;
      product_id := (v_line->>'product_id')::uuid;
      product_name := COALESCE(NULLIF(v_line->>'product_name', ''), m.base_name);
      unit := COALESCE(NULLIF(v_line->>'unit', ''), m.base_unit);
      quantity := round(COALESCE(NULLIF(v_line->>'required', '')::numeric, 0), 6);
      source := 'ficha';
    ELSE
      IF m.base_id = ANY(v_done) THEN
        CONTINUE;
      END IF;
      v_done := v_done || m.base_id;
      product_id := m.base_id;
      product_name := m.base_name;
      unit := m.base_unit;
      quantity := round(COALESCE(m.quantity_per_unit, 0) * v_pairs * (1 + m.wastage / 100.0), 6);
      source := 'ficha_media';
    END IF;
    IF quantity > 0 THEN
      RETURN NEXT;
    END IF;
  END LOOP;

  -- Componentes diretos do setor (ex.: REBITE do Aviamento na SP143), já na grade.
  FOR v_line IN
    SELECT x
      FROM jsonb_array_elements(COALESCE(v_cons, '[]'::jsonb)) x
     WHERE x->>'source' = 'direct_components'
       AND lower(COALESCE(NULLIF(x->>'consumption_sector', ''), x->>'sector', '')) = v_sector
       AND NULLIF(x->>'product_id', '') IS NOT NULL
  LOOP
    CONTINUE WHEN (v_line->>'product_id')::uuid = ANY(v_done);
    v_done := v_done || (v_line->>'product_id')::uuid;
    product_id := (v_line->>'product_id')::uuid;
    product_name := NULLIF(v_line->>'product_name', '');
    unit := NULLIF(v_line->>'unit', '');
    quantity := round(COALESCE(NULLIF(v_line->>'required', '')::numeric, 0), 6);
    source := 'componente_direto';
    IF quantity > 0 THEN
      RETURN NEXT;
    END IF;
  END LOOP;
END;
$function$;
REVOKE ALL ON FUNCTION public.atelier_job_kit_itens(uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Saldo em poder: consumo também pelas partes do Ateliê
--    (recebido / enviado da OS). Ramo dos talões igual ao E5.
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
AS $function$
  WITH os_prog AS (
    SELECT o.id,
           COALESCE((SELECT sum(l.quantity) FROM public.atelier_talao_os_items i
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
-- 3. Lançar e enviar.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.atelier_lancar_e_enviar(
  p_job_id uuid,
  p_parts jsonb,
  p_ressalva boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_job public.cabedal_prep_jobs%ROWTYPE;
  v_closed boolean := true;
  v_ressalva jsonb := NULL;
  v_release jsonb := NULL;
  v_send jsonb;
  v_part record;
  v_item record;
  v_kit_itens int := 0;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Usuário não aprovado' USING ERRCODE = '42501';
  END IF;
  IF p_job_id IS NULL THEN
    RAISE EXCEPTION 'Informe a cor do pedido' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_job FROM public.cabedal_prep_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Job Ateliê não encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_job.pipeline_status NOT IN ('cut', 'partially_sent') THEN
    RAISE EXCEPTION 'Esta cor não está em saldo de envio (status %).', v_job.pipeline_status
      USING ERRCODE = '22023';
  END IF;

  IF v_job.lot_id IS NOT NULL THEN
    v_closed := public.atelier_lot_kit_is_closed(v_job.lot_id);
    IF NOT v_closed THEN
      IF NOT COALESCE(p_ressalva, false) THEN
        RAISE EXCEPTION '%', public.atelier_kit_send_block_message(v_job.lot_id)
          USING ERRCODE = '22023';
      END IF;
      v_ressalva := public.atelier_confirm_open_kit_send(v_job.lot_id);
    END IF;
    v_release := public.atelier_confirm_lot_release(v_job.lot_id);
  END IF;

  v_send := public.atelier_send_split(p_job_id, p_parts);

  -- Kit em poder do prestador (E5), por parte enviada agora (OS nova).
  FOR v_part IN
    SELECT p.id, p.contractor_id, p.service_order_id, p.grade
      FROM public.atelier_job_parts p
     WHERE p.job_id = p_job_id
       AND p.contractor_id IS NOT NULL
       AND p.service_order_id IS NOT NULL
       AND p.service_order_id IN (
         SELECT (x #>> '{}')::uuid FROM jsonb_array_elements(COALESCE(v_send -> 'service_order_ids', '[]'::jsonb)) x
       )
  LOOP
    FOR v_item IN
      SELECT k.product_id, sum(k.quantity) AS quantity
        FROM public.atelier_job_kit_itens(p_job_id, v_part.grade) k
       GROUP BY k.product_id
    LOOP
      CONTINUE WHEN COALESCE(v_item.quantity, 0) <= 0;
      INSERT INTO public.atelier_kit_movements
        (contractor_id, talao_os_id, service_order_id, product_id, kind, quantity, unit, unit_cost, reason, created_by)
      SELECT v_part.contractor_id, NULL, v_part.service_order_id, pr.id, 'enviado', round(v_item.quantity, 6), pr.unit,
             NULLIF(COALESCE(NULLIF(pr.purchase_price, 0), pr.unit_price), 0),
             'Kit do Lançar e enviar (Ateliê)', auth.uid()
        FROM public.products pr
       WHERE pr.id = v_item.product_id;
      v_kit_itens := v_kit_itens + 1;
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'kit_was_closed', v_closed,
    'ressalva', v_ressalva,
    'release', v_release,
    'service_order_ids', COALESCE(v_send -> 'service_order_ids', '[]'::jsonb),
    'remaining_pairs', v_send -> 'remaining_pairs',
    'kit_itens', v_kit_itens
  );
END;
$function$;

COMMENT ON FUNCTION public.atelier_lancar_e_enviar(uuid, jsonb, boolean) IS
  'Ateliê › Lançar: ressalva do kit (se pedida), baixa da liberação do lote, envio dividido (OS por prestador, R$/par padrão) e kit em poder do prestador, numa transação.';

REVOKE ALL ON FUNCTION public.atelier_lancar_e_enviar(uuid, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atelier_lancar_e_enviar(uuid, jsonb, boolean) TO authenticated, service_role;
