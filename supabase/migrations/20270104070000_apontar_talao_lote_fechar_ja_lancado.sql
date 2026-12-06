-- apontar_talao_lote: fecha talões cujos pares já foram lançados ANTES dos talões.
--
-- Caso real (OP-2026-06199, 06/12): Palmilha · Fibra está 900/900 na etapa (240 pares lançados em
-- 29/11 sem talão + 660 por talões), mas os talões 6, 7 e 8 seguem com 60/120/60 pares pendentes
-- (= 20 fichas). Com o saldo da etapa em 0 o "Confirmar e lançar" ficava cinza e as fichas nunca
-- fechavam ("falta 20 fichas" para sempre). Mesmo descompasso em Aviamento / Costura Cabedal de OPs
-- abertas lançadas em bloco (06202, 06203, 06226, 06228).
--
-- Regra nova (parâmetro p_fechar_ja_lancado, padrão false):
--   * o que cabe no saldo da etapa é lançado como sempre (limitado ao saldo, igual p_limitar_ao_saldo);
--   * o EXCEDENTE vira "fechamento": um apontamento com quantity = 0 no talão (lot_size_breakdown),
--     origem 'legado', nota explicando. Não soma pares na etapa (quantity_processed não muda), não
--     movimenta estoque (o débito de sola só age com quantity > 0), não aparece em "Desfazer" nem no
--     estorno (ambos só olham quantity > 0 / launch_batch_id), então estornar um lançamento real
--     continua igual e nunca desfaz um fechamento por engano.
--   * só fecha o que o banco consegue explicar como "já lançado antes dos talões":
--       folga = (pendente somado dos talões) - (saldo da etapa), por numeração nos setores 'size'.
--     Nunca fecha mais que o pendente do próprio talão. Setor por faixa (knife_range) não fecha.
--   * atômico (mesma transação do lote, trava o talão) e idempotente (id determinístico por
--     batch_id + item; ON CONFLICT DO NOTHING; repetir o lote não fecha de novo).
--   * exige a mesma permissão do apontamento (can_execute_production_pointing).
-- Não altera nenhum dado existente.

ALTER TABLE public.production_pointings DROP CONSTRAINT IF EXISTS production_pointings_launch_origin_chk;
ALTER TABLE public.production_pointings ADD CONSTRAINT production_pointings_launch_origin_chk
  CHECK (launch_origin IS NULL OR launch_origin IN (
    'fichas', 'numero', 'navalha', 'setor', 'desfazer', 'estorno_admin', 'legado'
  ));

CREATE OR REPLACE FUNCTION public.pointing_legacy_gap(p_order_id uuid, p_stage_name text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_caps jsonb;
  v_pending jsonb;
  v_remaining integer;
  v_lot jsonb;
  v_lot_sum integer;
  v_gap jsonb := '{}'::jsonb;
  v_k text;
  v_v integer;
BEGIN
  v_caps := public.pointing_size_caps(p_order_id, p_stage_name);
  v_remaining := COALESCE((v_caps ->> 'pair_remaining')::integer, 0);
  v_pending := COALESCE(v_caps -> 'pending', '{}'::jsonb);

  SELECT COALESCE(jsonb_object_agg(x.k, x.s), '{}'::jsonb) INTO v_lot
    FROM (
      SELECT g.key AS k,
             SUM(GREATEST((g.value)::integer
                 - COALESCE((public.talao_stage_done(l.id, p_stage_name) ->> g.key)::integer, 0), 0)) AS s
        FROM public.order_lots l
        CROSS JOIN LATERAL jsonb_each_text(l.grade) g
       WHERE l.order_id = p_order_id
         AND l.status <> 'cancelled'
         AND l.grade IS NOT NULL
         AND left(g.key, 1) <> '_'
         AND g.value ~ '^[0-9]+$'
       GROUP BY g.key
    ) x;
  SELECT COALESCE(SUM((e.value)::integer), 0) INTO v_lot_sum FROM jsonb_each_text(v_lot) e;

  FOR v_k, v_v IN SELECT e.key, (e.value)::integer FROM jsonb_each_text(v_lot) e LOOP
    IF v_v - COALESCE((v_pending ->> v_k)::integer, 0) > 0 THEN
      v_gap := jsonb_set(v_gap, ARRAY[v_k], to_jsonb(v_v - COALESCE((v_pending ->> v_k)::integer, 0)));
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'total', GREATEST(v_lot_sum - v_remaining, 0),
    'per_size', v_gap,
    'lot_pending', v_lot_sum,
    'pair_remaining', v_remaining);
END;
$function$;

REVOKE ALL ON FUNCTION public.pointing_legacy_gap(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pointing_legacy_gap(uuid, text) TO service_role;

COMMENT ON FUNCTION public.pointing_legacy_gap(uuid, text) IS
  'Quantos pares dos talões já foram lançados na etapa fora dos talões (pendente dos talões - saldo da etapa). Interno de apontar_talao_lote.';

DROP FUNCTION IF EXISTS public.apontar_talao_lote(uuid, text, jsonb, text[], boolean);

CREATE OR REPLACE FUNCTION public.apontar_talao_lote(
  p_batch_id uuid,
  p_origin text,
  p_items jsonb,
  p_confirmed_warnings text[] DEFAULT NULL,
  p_limitar_ao_saldo boolean DEFAULT false,
  p_fechar_ja_lancado boolean DEFAULT false
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_item jsonb;
  v_idx integer := 0;
  v_req uuid;
  v_res jsonb;
  v_results jsonb := '[]'::jsonb;
  v_warnings jsonb := '[]'::jsonb;
  v_needs boolean := false;
  v_n integer;
  v_sizes jsonb;
  v_pedido integer;
  v_lancado integer;
  v_tot_pedido integer := 0;
  v_tot_lancado integer := 0;
  v_order uuid;
  v_stage text;
  v_mode text;
  v_caps jsonb;
  v_pending jsonb;
  v_remaining integer;
  v_k text;
  v_v integer;
  v_take integer;
  v_has_neg boolean;
  v_clamped jsonb;
  v_clamp boolean;
  v_elegivel boolean;
  v_req_sizes jsonb;
  v_fecha jsonb;
  v_fechado integer;
  v_tot_fechado integer := 0;
  v_gap jsonb;
  v_gap_total integer;
  v_os_id uuid;
  v_os_name text;
  v_lot uuid;
  v_rem integer;
BEGIN
  v_clamp := COALESCE(p_limitar_ao_saldo, false) OR COALESCE(p_fechar_ja_lancado, false);
  IF auth.uid() IS NULL AND current_user NOT IN ('postgres', 'service_role') THEN
    RAISE EXCEPTION 'Sem sessão' USING ERRCODE = '42501';
  END IF;
  IF p_batch_id IS NULL THEN
    RAISE EXCEPTION 'batch_id é obrigatório' USING ERRCODE = '22004';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Nada para lançar' USING ERRCODE = '22023';
  END IF;
  v_n := jsonb_array_length(p_items);
  IF v_n > 200 THEN
    RAISE EXCEPTION 'Lote grande demais (% itens; máximo 200)', v_n USING ERRCODE = '22023';
  END IF;

  -- Duas chamadas do mesmo lote (toque duplo) esperam uma pela outra.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('apontar-talao-lote:' || p_batch_id::text, 0));

  BEGIN
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
      v_idx := v_idx + 1;
      v_req := pg_catalog.md5(p_batch_id::text || ':' || v_idx::text)::uuid;
      v_sizes := COALESCE(v_item -> 'sizes', '{}'::jsonb);
      SELECT COALESCE(SUM(trunc((e.value)::numeric)), 0)::integer INTO v_pedido
        FROM jsonb_each_text(v_sizes) e
       WHERE left(e.key, 1) <> '_' AND e.value ~ '^-?[0-9]+(\.[0-9]+)?$';

      v_req_sizes := v_sizes;
      v_elegivel := false;
      v_fecha := '{}'::jsonb;
      v_fechado := 0;
      v_lot := (v_item ->> 'lot_id')::uuid;

      IF v_clamp AND v_pedido > 0 THEN
        v_stage := v_item ->> 'stage_name';
        SELECT l.order_id INTO v_order FROM public.order_lots l WHERE l.id = v_lot;
        SELECT CASE
                 WHEN COALESCE(bool_or(s.point_by_size_mode = 'knife_range'), false) THEN 'knife_range'
                 WHEN COALESCE(bool_or(s.point_by_size), false)
                   OR COALESCE(bool_or(s.point_by_size_mode = 'size'), false) THEN 'size'
                 ELSE 'total'
               END
          INTO v_mode
          FROM public.sector_settings s
         WHERE public.canonical_stage_name(s.sector) = public.canonical_stage_name(v_stage);
        SELECT bool_or(trunc((e.value)::numeric) < 0) INTO v_has_neg
          FROM jsonb_each_text(v_sizes) e
         WHERE left(e.key, 1) <> '_' AND e.value ~ '^-?[0-9]+(\.[0-9]+)?$';

        IF v_order IS NOT NULL AND COALESCE(v_mode, 'total') IN ('size', 'total') AND NOT COALESCE(v_has_neg, false) THEN
          v_caps := public.pointing_size_caps(v_order, v_stage);
          v_remaining := COALESCE((v_caps ->> 'pair_remaining')::integer, 0);
          v_pending := COALESCE(v_caps -> 'pending', '{}'::jsonb);
          v_clamped := '{}'::jsonb;
          v_lancado := 0;
          FOR v_k, v_v IN
            SELECT e.key, trunc((e.value)::numeric)::integer
              FROM jsonb_each_text(v_sizes) e
             WHERE left(e.key, 1) <> '_' AND e.value ~ '^-?[0-9]+(\.[0-9]+)?$'
          LOOP
            IF v_v <= 0 THEN CONTINUE; END IF;
            v_take := v_v;
            IF v_mode = 'size' THEN
              v_take := LEAST(v_v, COALESCE((v_pending ->> v_k)::integer, 0));
            END IF;
            IF v_take > 0 THEN
              v_clamped := jsonb_set(v_clamped, ARRAY[v_k], to_jsonb(v_take));
              v_lancado := v_lancado + v_take;
            END IF;
          END LOOP;
          IF v_lancado > v_remaining THEN
            IF v_remaining <= 0 THEN
              v_clamped := '{}'::jsonb;
            ELSE
              v_clamped := public.scale_grade_to_total(v_clamped, v_remaining);
            END IF;
          END IF;
          SELECT COALESCE(SUM(trunc((e.value)::numeric)), 0)::integer INTO v_lancado
            FROM jsonb_each_text(v_clamped) e WHERE left(e.key, 1) <> '_';
          v_sizes := v_clamped;
          v_elegivel := true;
        ELSE
          v_lancado := v_pedido;
        END IF;
      ELSE
        v_lancado := v_pedido;
      END IF;

      v_tot_pedido := v_tot_pedido + GREATEST(v_pedido, 0);
      v_tot_lancado := v_tot_lancado + GREATEST(v_lancado, 0);

      v_res := NULL;
      IF NOT (v_clamp AND v_pedido > 0 AND v_lancado <= 0) THEN
        v_res := public.apontar_talao_registrado(
          v_lot,
          v_item ->> 'stage_name',
          v_sizes,
          v_req,
          p_batch_id,
          p_origin,
          NULL,
          p_confirmed_warnings);
        IF COALESCE((v_res ->> 'needs_confirmation')::boolean, false) THEN
          v_needs := true;
          v_warnings := v_warnings || COALESCE(v_res -> 'warnings', '[]'::jsonb);
          -- Nada fica gravado: desfaz o que já entrou neste lote.
          RAISE EXCEPTION 'lote precisa de confirmação' USING ERRCODE = 'P0900';
        END IF;
      END IF;

      -- Excedente além do saldo: fecha como "já lançado antes dos talões" (quantity = 0).
      IF COALESCE(p_fechar_ja_lancado, false) AND v_elegivel AND v_pedido > v_lancado THEN
        IF NOT public.can_execute_production_pointing() THEN
          RAISE EXCEPTION USING ERRCODE = '42501',
            MESSAGE = 'Permission denied: usuário sem permissão de edição para apontar produção';
        END IF;
        SELECT os.id, os.stage_name INTO v_os_id, v_os_name
          FROM public.order_stages os
         WHERE os.order_id = v_order
           AND public.canonical_stage_name(os.stage_name) = public.canonical_stage_name(v_stage)
         ORDER BY os.created_at
         LIMIT 1;
        IF v_os_id IS NOT NULL THEN
          -- Serializa com outros lançamentos do mesmo talão.
          PERFORM 1 FROM public.order_lots l WHERE l.id = v_lot FOR UPDATE;
          v_gap := public.pointing_legacy_gap(v_order, v_stage);
          v_gap_total := COALESCE((v_gap ->> 'total')::integer, 0);
          FOR v_k, v_v IN
            SELECT e.key, trunc((e.value)::numeric)::integer
              FROM jsonb_each_text(v_req_sizes) e
             WHERE left(e.key, 1) <> '_' AND e.value ~ '^-?[0-9]+(\.[0-9]+)?$'
          LOOP
            v_take := v_v - COALESCE((v_sizes ->> v_k)::integer, 0);
            IF v_take <= 0 THEN CONTINUE; END IF;
            SELECT GREATEST(COALESCE((l.grade ->> v_k)::integer, 0)
                   - COALESCE((public.talao_stage_done(l.id, v_stage) ->> v_k)::integer, 0), 0)
              INTO v_rem
              FROM public.order_lots l WHERE l.id = v_lot;
            v_take := LEAST(v_take, COALESCE(v_rem, 0));
            IF v_mode = 'size' THEN
              v_take := LEAST(v_take, COALESCE((v_gap -> 'per_size' ->> v_k)::integer, 0));
            END IF;
            IF v_take > 0 THEN
              v_fecha := jsonb_set(v_fecha, ARRAY[v_k], to_jsonb(v_take));
              v_fechado := v_fechado + v_take;
            END IF;
          END LOOP;
          IF v_fechado > v_gap_total THEN
            IF v_gap_total <= 0 THEN
              v_fecha := '{}'::jsonb;
            ELSE
              v_fecha := public.scale_grade_to_total(v_fecha, v_gap_total);
            END IF;
            SELECT COALESCE(SUM(trunc((e.value)::numeric)), 0)::integer INTO v_fechado
              FROM jsonb_each_text(v_fecha) e WHERE left(e.key, 1) <> '_';
          END IF;
          IF v_fechado > 0 THEN
            INSERT INTO public.production_pointings (
              id, order_id, order_stage_id, stage_name, quantity, note,
              order_lot_id, lot_size_breakdown, launch_origin
            ) VALUES (
              pg_catalog.md5(p_batch_id::text || ':' || v_idx::text || ':fecha')::uuid,
              v_order, v_os_id, v_os_name, 0,
              'Fechado sem somar pares: ' || v_fechado::text || ' pares já lançados antes dos talões (lote ' || p_batch_id::text || ')',
              v_lot, v_fecha, 'legado'
            ) ON CONFLICT (id) DO NOTHING;
          END IF;
        END IF;
      END IF;

      v_tot_fechado := v_tot_fechado + v_fechado;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'lot_id', v_item ->> 'lot_id',
        'stage_name', v_item ->> 'stage_name',
        'lot_done', CASE WHEN v_res IS NULL THEN NULL ELSE v_res -> 'lot_done' END,
        'sizes', v_sizes,
        'pedido', v_pedido,
        'lancado', v_lancado,
        'fechado', v_fechado,
        'sizes_fechado', v_fecha));
    END LOOP;
  EXCEPTION WHEN SQLSTATE 'P0900' THEN
    RETURN jsonb_build_object(
      'success', false,
      'needs_confirmation', true,
      'warnings', (SELECT COALESCE(jsonb_agg(DISTINCT w), '[]'::jsonb) FROM jsonb_array_elements(v_warnings) w),
      'batch_id', p_batch_id);
  END;

  RETURN jsonb_build_object(
    'success', true,
    'batch_id', p_batch_id,
    'itens', v_n,
    'limitado', v_clamp AND v_tot_lancado < v_tot_pedido,
    'pares_pedidos', v_tot_pedido,
    'pares_lancados', v_tot_lancado,
    'pares_fechados', v_tot_fechado,
    'results', v_results);
END;
$function$;

REVOKE ALL ON FUNCTION public.apontar_talao_lote(uuid, text, jsonb, text[], boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apontar_talao_lote(uuid, text, jsonb, text[], boolean, boolean) TO authenticated, service_role;

COMMENT ON FUNCTION public.apontar_talao_lote(uuid, text, jsonb, text[], boolean, boolean) IS
  'Lança vários talões × setores numa transação só (atômico e idempotente por batch_id). Com p_limitar_ao_saldo lança só o saldo restante de cada setor (talões inteiros que couberem, o último parcial); com p_fechar_ja_lancado fecha o excedente como já lançado antes dos talões (apontamento quantity 0, sem somar pares nem mexer em estoque).';
