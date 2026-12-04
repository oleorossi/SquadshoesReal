-- apontar_talao_lote_todos_os_avisos_20270103100000
-- A RPC prometia devolver TODOS os avisos confirmáveis e não gravar. O loop
-- abortava no primeiro item (RAISE P0900), então um lote de fichas com duas
-- OPs da mesma ref+cor (ex.: OP-A material_nao_reservado, OP-B porta_sequencia)
-- só mostrava o 1º código. A Gestão confirmava esse, chamava de novo, o 2º
-- item pedia outro código, e o cliente tratava o JSON truthy como "Lançado"
-- sem gravar production_pointings.
--
-- Agora o loop coleta os avisos de todos os itens (needs_confirmation não
-- grava) e só então desfaz a transação. O app ainda confirma em loop e só
-- celebra success=true.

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
        -- apontar_talao não grava quando pede confirmação. Segue o lote para
        -- juntar os outros códigos; o RAISE no fim desfaz o que já entrou.
      ELSE
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'lot_id', v_item ->> 'lot_id',
          'stage_name', v_item ->> 'stage_name',
          'lot_done', v_res -> 'lot_done'));
      END IF;
    END LOOP;
    IF v_needs THEN
      RAISE EXCEPTION 'lote precisa de confirmação' USING ERRCODE = 'P0900';
    END IF;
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
  'Lança vários talões × setores numa transação só (atômico e idempotente por batch_id). Recálculo da agenda roda uma vez no COMMIT. Avisos confirmáveis vêm todos juntos; nada é gravado até o app reenviar os códigos.';
