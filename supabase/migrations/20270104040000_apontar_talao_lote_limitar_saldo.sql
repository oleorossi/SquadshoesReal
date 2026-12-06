-- apontar_talao_lote: opção p_limitar_ao_saldo (lança só o que o setor ainda tem).
--
-- Caso real (OP-2026-06199, 05/12): a etapa Palmilha · Fibra tem 396 pares a lançar, mas os talões
-- somam 636 (240 pares foram lançados em 29/11, antes dos talões, sem número). O lote pedia os 636,
-- o banco recusou tudo ("passa o saldo do setor") e a tela não dizia nada.
--
-- Regra nova (decisão do Leonardo, 05/12): quando o app pede, lança só o saldo restante do setor,
-- na ordem dos itens (talões inteiros que couberem; o último parcial; o que sobrar vira 0 e é pulado).
--   * Atômico: tudo na mesma transação do lote; cada item é limitado ao saldo NO MOMENTO em que roda
--     (pointing_size_caps enxerga os itens anteriores do mesmo lote), então uma corrida com outro
--     lançamento não faz o lote estourar nem passar do saldo.
--   * Setor por numeração ('size'): limita cada numeração ao pendente da etapa.
--     Setor por total ('total'): limita o total ao saldo (escala a grade do item).
--     Setor por faixa ('knife_range'): NÃO limita (segue a regra própria de faixas do banco).
--   * Estornos (quantidade negativa) nunca são limitados.
--   * Item que sobra zerado não grava nada e volta em results com lancado = 0.
--   * Padrão false: quem chama sem o parâmetro tem exatamente o comportamento antigo.
-- Não altera nenhum dado existente.

DROP FUNCTION IF EXISTS public.apontar_talao_lote(uuid, text, jsonb, text[]);

CREATE OR REPLACE FUNCTION public.apontar_talao_lote(
  p_batch_id uuid,
  p_origin text,
  p_items jsonb,
  p_confirmed_warnings text[] DEFAULT NULL,
  p_limitar_ao_saldo boolean DEFAULT false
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
BEGIN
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

      IF COALESCE(p_limitar_ao_saldo, false) AND v_pedido > 0 THEN
        v_stage := v_item ->> 'stage_name';
        SELECT l.order_id INTO v_order FROM public.order_lots l WHERE l.id = (v_item ->> 'lot_id')::uuid;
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
        ELSE
          v_lancado := v_pedido;
        END IF;
      ELSE
        v_lancado := v_pedido;
      END IF;

      v_tot_pedido := v_tot_pedido + GREATEST(v_pedido, 0);
      v_tot_lancado := v_tot_lancado + GREATEST(v_lancado, 0);

      IF COALESCE(p_limitar_ao_saldo, false) AND v_pedido > 0 AND v_lancado <= 0 THEN
        -- Setor sem saldo para este talão: nada a gravar, o lote segue.
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'lot_id', v_item ->> 'lot_id',
          'stage_name', v_item ->> 'stage_name',
          'lot_done', NULL,
          'sizes', '{}'::jsonb,
          'pedido', v_pedido,
          'lancado', 0));
        CONTINUE;
      END IF;

      v_res := public.apontar_talao_registrado(
        (v_item ->> 'lot_id')::uuid,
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
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'lot_id', v_item ->> 'lot_id',
        'stage_name', v_item ->> 'stage_name',
        'lot_done', v_res -> 'lot_done',
        'sizes', v_sizes,
        'pedido', v_pedido,
        'lancado', v_lancado));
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
    'limitado', COALESCE(p_limitar_ao_saldo, false) AND v_tot_lancado < v_tot_pedido,
    'pares_pedidos', v_tot_pedido,
    'pares_lancados', v_tot_lancado,
    'results', v_results);
END;
$function$;

REVOKE ALL ON FUNCTION public.apontar_talao_lote(uuid, text, jsonb, text[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apontar_talao_lote(uuid, text, jsonb, text[], boolean) TO authenticated, service_role;

COMMENT ON FUNCTION public.apontar_talao_lote(uuid, text, jsonb, text[], boolean) IS
  'Lança vários talões × setores numa transação só (atômico e idempotente por batch_id). Com p_limitar_ao_saldo lança só o saldo restante de cada setor (talões inteiros que couberem, o último parcial).';
