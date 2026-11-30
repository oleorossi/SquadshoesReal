-- atelie_lista_lotes_somente_leitura_20270101071300
--
-- Hotfix de produção, 30/11/2026 06:16 horário de Brasília: a tela Ateliê
-- (abas Planejar/Corte/Lançar/Na rua/Receber) falhava com
-- "cannot execute SELECT FOR UPDATE in a read-only transaction" e todos
-- os contadores ficavam zerados.
--
-- A carga chama list_atelier_lots_with_gate_refresh e, se essa falha,
-- list_atelier_lots (hook useAtelierLots). As duas são STABLE, então o
-- PostgREST as executa em transação só de leitura (GET). A lista ainda
-- pedia atelier_lot_kit_is_closed, que chama atelier_refresh_lot_kit_gate
-- (SELECT … FOR UPDATE + UPDATE do kit_gate). A DES-30 (20270101070200)
-- tirou o refresh do wrapper, mas o kit_closed da lista continuou no
-- caminho que grava. A fila de corte já tinha sido corrigida em
-- 20270101054300 com atelier_lot_kit_closed_readonly; a lista de lotes
-- não. A 20270101066000 chegou a ter o texto da função só de leitura,
-- mas manteve is_closed quando ele ainda estava na definição.
--
-- Esta migration: (1) na transação só de leitura, is_closed não trava
-- nem grava; (2) list_atelier_lots passa a usar a função só de leitura.
-- Assim também fica seguro list_atelier_order_launch (aba Lançar), que
-- é STABLE e chega no mesmo FOR UPDATE via atelier_kit_allows_send.
-- Não altera pedido, estoque nem financeiro. Não toca PV-00249,
-- PV-00251, LOTE-00004 nem o pedido de teste PV-00264.

CREATE OR REPLACE FUNCTION public.atelier_lot_kit_is_closed(p_lot_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_gate text;
  v_napa numeric;
BEGIN
  IF p_lot_id IS NULL THEN
    RETURN false;
  END IF;
  -- PostgREST chama funções STABLE em transação só de leitura.
  -- Nesse caminho o critério é o mesmo, sem travar linha nem gravar.
  IF current_setting('transaction_read_only', true) = 'on' THEN
    RETURN public.atelier_lot_kit_closed_readonly(p_lot_id);
  END IF;
  v_gate := public.atelier_refresh_lot_kit_gate(p_lot_id);
  SELECT COALESCE(sum(GREATEST(d.pending_qty, 0)), 0)
    INTO v_napa
    FROM public.cabedal_prep_stock_debits d
   WHERE d.lot_id = p_lot_id
     AND d.sector = 'corte_atelier';
  RETURN v_gate = 'ready_to_send' AND COALESCE(v_napa, 0) <= 0.0000001;
END;
$function$;

REVOKE ALL ON FUNCTION public.atelier_lot_kit_is_closed(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atelier_lot_kit_is_closed(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.atelier_lot_kit_is_closed(uuid) IS
  'Kit fechou quando não há pending_qty de napa do corte e kit_gate é ready_to_send. Em transação só de leitura, calcula sem travar nem gravar.';

DO $patch_lots$
DECLARE
  v_def text;
  v_new text;
  v_old text := 'public.atelier_lot_kit_is_closed(l.id)';
  v_ro  text := 'public.atelier_lot_kit_closed_readonly(l.id)';
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_def
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname = 'list_atelier_lots'
     AND pg_get_function_identity_arguments(p.oid) = '';
  IF v_def IS NULL THEN
    RAISE EXCEPTION 'list_atelier_lots não encontrada';
  END IF;
  IF strpos(v_def, v_ro) > 0 AND strpos(v_def, v_old) = 0 THEN
    RETURN;
  END IF;
  IF strpos(v_def, v_old) = 0 THEN
    RAISE EXCEPTION 'list_atelier_lots sem atelier_lot_kit_is_closed(l.id) para trocar pela função só de leitura';
  END IF;
  v_new := replace(v_def, v_old, v_ro);
  EXECUTE v_new;
END;
$patch_lots$;

NOTIFY pgrst, 'reload schema';
