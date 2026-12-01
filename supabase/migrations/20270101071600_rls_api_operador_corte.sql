-- Fecha leitura e edição direta pela API (PostgREST) para o perfil
-- "Operador de corte" e encerra a escrita direta em order_lots.
--
-- Regras:
--  * Operador de corte = escopo ativo em production_operator_scopes e SEM
--    papel admin (mesma regra de operator_scope_sectors).
--  * Para ele, toda tabela do schema public ganha uma política RESTRITIVA
--    que nega SELECT/INSERT/UPDATE/DELETE. Exceções: as tabelas de sessão
--    que já filtram pela própria linha (profiles, user_roles,
--    user_permissions, production_operator_scopes, user_menu_favorites).
--  * is_approved_user() passa a ser falso para o operador: as ~280 RPCs e
--    ~460 políticas que exigem "usuário aprovado" deixam de responder a ele.
--    Exceção: durante apontar_talao_registrado (marca app.modo_corte_operador,
--    local da transação e só gravada por essa função), para o lançamento
--    percorrer a cadeia apontar_talao → apontar_producao_setor.
--    As RPCs do Modo corte (get_taloes_painel, get_os_taloes_painel,
--    apontar_talao[_registrado], meu_ultimo_lancamento, list_a_fazer_items)
--    não dependem dessa checagem e continuam funcionando.
--  * Fichas (facas/tiras) chegam ao Modo corte por get_modo_corte_fichas(),
--    que devolve só colunas de produção — nunca preço/custo.
--  * order_lots: escrita direta só para admin. Quem grava lotes de verdade
--    (split_order_into_lots, reset_order_lots, apontar_talao, gatilho de
--    talões) é SECURITY DEFINER e não passa por RLS.
--  * Demais papéis (admin, consulta, produção, RH, anônimo) não mudam:
--    a política restritiva é verdadeira para quem não é operador.

-- Cria política em ~420 tabelas: não espera lock indefinidamente.
SET LOCAL lock_timeout = '10s';

-- 1) Quem é operador restrito -------------------------------------------
CREATE OR REPLACE FUNCTION public.is_cutting_operator_restricted()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL
     AND COALESCE(cardinality(public.operator_scope_sectors(auth.uid())), 0) > 0;
$$;
REVOKE ALL ON FUNCTION public.is_cutting_operator_restricted() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_cutting_operator_restricted() TO authenticated, service_role;

-- 2) "Usuário aprovado" deixa de valer para o operador --------------------
CREATE OR REPLACE FUNCTION public.is_approved_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = 'public'
AS $$
  SELECT public.is_service_role_request_128()
      OR (
        EXISTS (
          SELECT 1
            FROM public.profiles p
           WHERE p.id = auth.uid()
             AND p.approved = true
        )
        AND (
          NOT public.is_cutting_operator_restricted()
          -- Dentro de apontar_talao_registrado (marca local da transação).
          OR COALESCE(pg_catalog.current_setting('app.modo_corte_operador', true), '') = auth.uid()::text
        )
      );
$$;

-- 3a) Três snapshots de auditoria estavam sem RLS (legíveis até por anon).
-- Ninguém do app lê essas tabelas; service_role segue lendo.
ALTER TABLE IF EXISTS public.audit_t194s1448_products_stock_snapshot ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.audit_t194s1448_service_orders_pending_snapshot ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.audit_t196s1478_os_cancel_log ENABLE ROW LEVEL SECURITY;

-- 3) Bloqueio restritivo em todas as tabelas ------------------------------
-- Função reaproveitável: migrations que criarem tabela nova devem chamar
-- SELECT public.aplicar_bloqueio_operador_corte(); (idempotente).
CREATE OR REPLACE FUNCTION public.aplicar_bloqueio_operador_corte()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  r record;
  n integer := 0;
BEGIN
  FOR r IN
    SELECT c.relname
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace ns ON ns.oid = c.relnamespace
     WHERE ns.nspname = 'public'
       AND c.relkind IN ('r','p')
       AND c.relrowsecurity
       AND c.relname NOT IN ('profiles','user_roles','user_permissions',
                             'production_operator_scopes','user_menu_favorites')
       AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy p
                        WHERE p.polrelid = c.oid
                          AND p.polname = 'zz_bloqueio_operador_corte')
  LOOP
    EXECUTE format(
      'CREATE POLICY zz_bloqueio_operador_corte ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING (NOT (SELECT public.is_cutting_operator_restricted())) '
      'WITH CHECK (NOT (SELECT public.is_cutting_operator_restricted()))',
      r.relname);
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.aplicar_bloqueio_operador_corte() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aplicar_bloqueio_operador_corte() TO service_role;

SELECT public.aplicar_bloqueio_operador_corte();

-- 4) order_lots: escrita direta só admin ----------------------------------
DROP POLICY IF EXISTS order_lots_modify ON public.order_lots;
DROP POLICY IF EXISTS order_lots_admin_write ON public.order_lots;
CREATE POLICY order_lots_admin_write ON public.order_lots
  FOR ALL TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));

-- 5) Fichas para o Modo corte, sem preço ----------------------------------
CREATE OR REPLACE FUNCTION public.get_modo_corte_fichas(p_refs text[] DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT (public.is_approved_user() OR public.is_cutting_operator_restricted()) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'facas_padrao', (SELECT s.value FROM public.system_settings s WHERE s.key = 'knife_facas_default'),
    'fichas', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', t.id, 'name', t.name, 'code', t.code,
               'status_ficha', t.status_ficha, 'has_straps', t.has_straps,
               'strap_colors', t.strap_colors, 'production_sectors', t.production_sectors,
               'updated_at', t.updated_at, 'requires_corte_tiras', t.requires_corte_tiras,
               'corte_tiras_parts', t.corte_tiras_parts,
               'knife_size_ranges', t.knife_size_ranges,
               'corte_tiras_knife_ranges', t.corte_tiras_knife_ranges,
               'publicada', (t.retired_at IS NULL AND t.status_ficha = 'publicada'))
             ORDER BY t.name)
        FROM public.technical_sheets t
       WHERE (p_refs IS NULL AND t.retired_at IS NULL AND t.status_ficha = 'publicada')
          OR (p_refs IS NOT NULL AND t.name = ANY (p_refs))
    ), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_modo_corte_fichas(text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_modo_corte_fichas(text[]) TO authenticated, service_role;

-- 6) Lançamento do operador: liberado só dentro do Modo corte -------------
-- can_execute_production_pointing() exige is_approved_user(), que agora é
-- falso para o operador. Ele volta a poder apontar apenas quando a chamada
-- vem de apontar_talao_registrado (marca local da transação). O setor
-- continua travado por tg_pointing_launch_meta_scope.
CREATE OR REPLACE FUNCTION public.can_execute_production_pointing()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_has_granular boolean := false;
BEGIN
  IF v_user_id IS NOT NULL
     AND COALESCE(pg_catalog.current_setting('app.modo_corte_operador', true), '') = v_user_id::text
     AND public.is_cutting_operator_restricted() THEN
    RETURN true;
  END IF;

  IF v_user_id IS NULL OR NOT public.is_approved_user() THEN
    RETURN false;
  END IF;

  -- Admin ignora allow-list granular, igual ao `isActionAllowed` do frontend.
  IF EXISTS (
    SELECT 1
      FROM public.user_roles ur
     WHERE ur.user_id = v_user_id
       AND ur.role::text = 'admin'
  ) THEN
    RETURN true;
  END IF;

  -- Só rows que CONCEDEM visualização ativam o modo granular. Rows negativas
  -- isoladas não desligam o RBAC legado no frontend e não desligam aqui.
  SELECT EXISTS (
    SELECT 1
      FROM public.user_permissions up
     WHERE up.user_id = v_user_id
       AND up.can_view
  ) INTO v_has_granular;

  IF v_has_granular THEN
    RETURN EXISTS (
      SELECT 1
        FROM public.user_permissions up
       WHERE up.user_id = v_user_id
         AND up.can_view
         AND (
           -- Grant legado por módulo: a UI mantém ações liberadas por
           -- retrocompatibilidade, mesmo sem flags CRUD por path.
           up.module IN ('producao', 'ordens')
           OR (
             up.module IN (
               '/producao/kanban',
               '/producao/apontamento',
               '/producao/analises',
               '/orders'
             )
             AND up.can_edit
           )
         )
    );
  END IF;

  -- Sem allow-list: espelha ROLE_MODULES + a regra histórica "ver ⇒ agir".
  RETURN EXISTS (
    SELECT 1
      FROM public.user_roles ur
     WHERE ur.user_id = v_user_id
       AND ur.role::text IN ('gerente', 'producao', 'consulta')
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.apontar_talao_registrado(
  p_lot_id uuid,
  p_stage_name text,
  p_sizes jsonb,
  p_client_request_id uuid,
  p_batch_id uuid,
  p_origin text,
  p_reverses_batch_id uuid DEFAULT NULL,
  p_confirmed_warnings text[] DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_result jsonb;
  v_oper boolean := public.is_cutting_operator_restricted();
BEGIN
  IF p_batch_id IS NULL THEN
    RAISE EXCEPTION 'batch_id é obrigatório' USING ERRCODE = '22004';
  END IF;
  IF p_origin IS NULL OR p_origin NOT IN ('fichas', 'numero', 'navalha', 'setor', 'desfazer', 'estorno_admin') THEN
    RAISE EXCEPTION 'Origem inválida: %', p_origin USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.set_config('app.pointing_meta', jsonb_build_object(
    'lot_id', p_lot_id, 'batch_id', p_batch_id, 'origin', p_origin,
    'reverses_batch_id', p_reverses_batch_id)::text, true);
  IF v_oper THEN
    PERFORM pg_catalog.set_config('app.modo_corte_operador', auth.uid()::text, true);
  END IF;
  BEGIN
    v_result := public.apontar_talao(p_lot_id, p_stage_name, p_sizes, p_client_request_id,
                                     NULL, NULL, p_confirmed_warnings);
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_catalog.set_config('app.pointing_meta', '', true);
    PERFORM pg_catalog.set_config('app.modo_corte_operador', '', true);
    RAISE;
  END;
  PERFORM pg_catalog.set_config('app.pointing_meta', '', true);
  PERFORM pg_catalog.set_config('app.modo_corte_operador', '', true);
  RETURN v_result || jsonb_build_object('batch_id', p_batch_id);
END;
$$;
REVOKE ALL ON FUNCTION public.apontar_talao_registrado(uuid, text, jsonb, uuid, uuid, text, uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apontar_talao_registrado(uuid, text, jsonb, uuid, uuid, text, uuid, text[]) TO authenticated, service_role;

-- 7) "A fazer" traz itens de Financeiro/Comercial: vazio para o operador ---
CREATE OR REPLACE FUNCTION public.list_a_fazer_items()
 RETURNS TABLE(snapshot_id uuid, generated_at timestamp with time zone, generated_for_date date, item_key text, prioridade text, categoria text, descricao text, ref_label text, link text, porque text, sort_w integer, payload jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$
DECLARE
  v_snap public.a_fazer_snapshots%ROWTYPE;
BEGIN
  IF public.is_cutting_operator_restricted() THEN
    RETURN;
  END IF;

  SELECT * INTO v_snap
  FROM public.a_fazer_snapshots
  ORDER BY generated_at DESC
  LIMIT 1;

  IF v_snap.id IS NULL THEN
    PERFORM public.refresh_a_fazer_snapshot();
    SELECT * INTO v_snap
    FROM public.a_fazer_snapshots
    ORDER BY generated_at DESC
    LIMIT 1;
  END IF;

  RETURN QUERY
  SELECT
    v_snap.id,
    v_snap.generated_at,
    v_snap.generated_for_date,
    i.item_key,
    i.prioridade,
    i.categoria,
    i.descricao,
    i.ref_label,
    i.link,
    i.porque,
    i.sort_w,
    i.payload
  FROM public.a_fazer_items i
  WHERE i.snapshot_id = v_snap.id
    AND NOT EXISTS (
      SELECT 1 FROM public.a_fazer_actions a
      WHERE a.snapshot_id = v_snap.id AND a.item_key = i.item_key
    )
  ORDER BY CASE i.prioridade WHEN 'Urgente' THEN 0 WHEN 'Hoje' THEN 1 ELSE 2 END, i.sort_w, i.item_key;
END;
$function$;
