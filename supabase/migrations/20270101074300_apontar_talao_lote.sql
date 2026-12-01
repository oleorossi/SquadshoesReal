-- Lançamento por fichas/talões em UMA transação.
--
-- Antes: o app chamava apontar_talao_registrado uma vez por talão × setor
-- (OP-06278: 14 chamadas em série). Cada chamada é uma transação própria e, no
-- COMMIT, o gatilho diferido tg_pointings_recompute roda
-- recompute_production_schedule() (agenda global; pg_stat_statements: média
-- 3,4 s, máx. 84 s). Resultado: 1 s na 1ª chamada, 5–27 s nas últimas, minutos
-- no total, e se o iPhone perde a conexão no meio o lançamento fica pela metade.
--
-- Agora: apontar_talao_lote grava todos os itens na mesma transação. O gatilho
-- de recálculo roda UMA vez (guarda app.recompute_txid) e o lote é atômico:
-- entra tudo ou nada.
--
-- Idempotência (toque duplo / retry de rede):
--   * lock de advisory por p_batch_id serializa duas chamadas do mesmo lote;
--   * cada item usa um client_request_id derivado de (p_batch_id, posição);
--     apontar_talao devolve o recibo sem somar de novo.
--
-- Avisos que exigem confirmação: nada é gravado; devolve needs_confirmation
-- com todos os avisos e o app chama de novo com p_confirmed_warnings.

CREATE OR REPLACE FUNCTION public.apontar_talao_lote(
  p_batch_id uuid,
  p_origin text,
  p_items jsonb,
  p_confirmed_warnings text[] DEFAULT NULL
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
      v_res := public.apontar_talao_registrado(
        (v_item ->> 'lot_id')::uuid,
        v_item ->> 'stage_name',
        COALESCE(v_item -> 'sizes', '{}'::jsonb),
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
        'lot_done', v_res -> 'lot_done'));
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
    'results', v_results);
END;
$function$;

REVOKE ALL ON FUNCTION public.apontar_talao_lote(uuid, text, jsonb, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apontar_talao_lote(uuid, text, jsonb, text[]) TO authenticated, service_role;

COMMENT ON FUNCTION public.apontar_talao_lote(uuid, text, jsonb, text[]) IS
  'Lança vários talões × setores numa transação só (atômico e idempotente por batch_id). Recálculo da agenda roda uma vez no COMMIT.';
