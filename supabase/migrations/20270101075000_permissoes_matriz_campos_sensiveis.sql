-- ════════════════════════════════════════════════════════════════════════════
-- PERMISSÕES POR SETOR × MÓDULO × AÇÃO + CAMPOS SENSÍVEIS  (PRÉVIA — NÃO APLICAR
-- sem o "pode publicar" do Leonardo).
--
-- O que muda (tudo aditivo; nenhuma linha de user_roles / user_permissions /
-- pedidos / fichas é alterada, nenhuma policy existente é trocada):
--   1) Tabelas permission_* (perfis, módulos, campos, matriz, exceções por
--      usuário, auditoria). Escrita SÓ por RPC de admin; leitura por RLS.
--   2) Funções perm_* que resolvem "este usuário pode X no módulo Y?" e
--      "este usuário vê o campo sensível Z?" — admin sempre; padrão fechado.
--      O usuário herda perfis dos papéis legados (user_roles) + os explícitos.
--   3) RPCs: minhas_permissoes(), salvar_matriz_perfil(), salvar_excecao_usuario().
--      Toda mudança grava permission_audit_log (quem, quando, antes→depois, motivo).
--   4) Views MASCARADAS (security_invoker → a RLS da tabela base continua valendo)
--      que devolvem NULL nas colunas de valor quando o usuário não tem o campo:
--        v_sale_orders_mascarado, v_sale_order_items_mascarado,
--        v_technical_sheets_mascarada, v_service_orders_mascarada,
--        v_purchase_orders_mascarada, v_purchase_order_items_mascarada.
--
-- FASES (ver previa-permissoes/MATRIZ.md):
--   Fase 1 (esta migration): modelo + views. NÃO bloqueia nada ainda.
--   Fase 2: telas passam a ler as views mascaradas (front).
--   Fase 3: REVOKE SELECT das colunas de valor das tabelas base para
--           `authenticated` (só depois que nenhuma tela lê direto) — é aí que a
--           proteção vira de verdade no banco. NÃO está nesta migration.
--
-- Restrições respeitadas: auto_motor_enabled / urgent_release_without_material
-- intocados; contador FP intocado; PV-00249, PV-00251, LOTE-00004 intocados.
-- ════════════════════════════════════════════════════════════════════════════

SET LOCAL lock_timeout = '10s';

-- ─── 1) Tabelas ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.permission_profiles (
  key          text PRIMARY KEY CHECK (key ~ '^[a-z_]+$'),
  label        text NOT NULL,
  short_label  text NOT NULL,
  description  text,
  legacy_role  text,            -- app_role que já cai neste perfil (NULL = perfil novo)
  sort         integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.permission_modules (
  module_key      text PRIMARY KEY CHECK (module_key ~ '^[a-z_]+$'),
  label           text NOT NULL,
  hint            text,
  allowed_actions text[] NOT NULL,
  sort            integer NOT NULL DEFAULT 0,
  CONSTRAINT permission_modules_actions_ok
    CHECK (allowed_actions <@ ARRAY['ver','criar','editar','excluir','aprovar']::text[])
);

CREATE TABLE IF NOT EXISTS public.permission_fields (
  field_key   text PRIMARY KEY CHECK (field_key ~ '^[a-z_]+\.[a-z_]+$'),
  label       text NOT NULL,
  group_label text NOT NULL,
  shown_in    text,
  db_columns  text,
  sort        integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.permission_profile_grants (
  profile_key text NOT NULL REFERENCES public.permission_profiles(key) ON DELETE CASCADE,
  module_key  text NOT NULL REFERENCES public.permission_modules(module_key) ON DELETE CASCADE,
  actions     text[] NOT NULL DEFAULT '{}',
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid,
  PRIMARY KEY (profile_key, module_key),
  CONSTRAINT permission_profile_grants_actions_ok
    CHECK (actions <@ ARRAY['ver','criar','editar','excluir','aprovar']::text[])
);

CREATE TABLE IF NOT EXISTS public.permission_field_grants (
  profile_key text NOT NULL REFERENCES public.permission_profiles(key) ON DELETE CASCADE,
  field_key   text NOT NULL REFERENCES public.permission_fields(field_key) ON DELETE CASCADE,
  can_see     boolean NOT NULL DEFAULT false,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid,
  PRIMARY KEY (profile_key, field_key)
);

-- Perfis EXPLÍCITOS do usuário (além dos que vêm dos papéis legados).
CREATE TABLE IF NOT EXISTS public.user_permission_profiles (
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  profile_key text NOT NULL REFERENCES public.permission_profiles(key) ON DELETE CASCADE,
  granted_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, profile_key)
);

-- Exceção individual: permitir/negar uma ação de módulo ou um campo sensível.
CREATE TABLE IF NOT EXISTS public.permission_user_overrides (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('modulo','campo')),
  key        text NOT NULL,
  effect     text NOT NULL CHECK (effect IN ('permitir','negar')),
  actions    text[] NOT NULL DEFAULT '{}',
  reason     text NOT NULL CHECK (char_length(btrim(reason)) >= 5),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  CONSTRAINT permission_user_overrides_actions_ok
    CHECK (actions <@ ARRAY['ver','criar','editar','excluir','aprovar']::text[]),
  UNIQUE (user_id, kind, key, effect)
);

CREATE TABLE IF NOT EXISTS public.permission_audit_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  actor       uuid,
  target_user uuid,
  profile_key text,
  kind        text NOT NULL,    -- 'modulo' | 'campo' | 'excecao' | 'perfil_usuario'
  key         text NOT NULL,
  before      jsonb,
  after       jsonb,
  reason      text
);
CREATE INDEX IF NOT EXISTS permission_audit_log_at_idx ON public.permission_audit_log (at DESC);

-- ─── 2) RLS ─────────────────────────────────────────────────────────────────
ALTER TABLE public.permission_profiles       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permission_modules        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permission_fields         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permission_profile_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permission_field_grants   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_permission_profiles  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permission_user_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permission_audit_log      ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.permission_profiles, public.permission_modules, public.permission_fields,
              public.permission_profile_grants, public.permission_field_grants,
              public.user_permission_profiles, public.permission_user_overrides,
              public.permission_audit_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.permission_profiles, public.permission_modules, public.permission_fields,
                public.permission_profile_grants, public.permission_field_grants,
                public.user_permission_profiles, public.permission_user_overrides,
                public.permission_audit_log TO authenticated;
GRANT ALL ON public.permission_profiles, public.permission_modules, public.permission_fields,
             public.permission_profile_grants, public.permission_field_grants,
             public.user_permission_profiles, public.permission_user_overrides,
             public.permission_audit_log TO service_role;

-- Catálogo e matriz: qualquer usuário aprovado lê (a tela precisa). Sem policy
-- de escrita: só as RPCs abaixo (SECURITY DEFINER, admin) gravam.
DROP POLICY IF EXISTS permission_catalogo_select ON public.permission_profiles;
CREATE POLICY permission_catalogo_select ON public.permission_profiles
  FOR SELECT TO authenticated USING ((SELECT public.is_approved_user()));
DROP POLICY IF EXISTS permission_catalogo_select ON public.permission_modules;
CREATE POLICY permission_catalogo_select ON public.permission_modules
  FOR SELECT TO authenticated USING ((SELECT public.is_approved_user()));
DROP POLICY IF EXISTS permission_catalogo_select ON public.permission_fields;
CREATE POLICY permission_catalogo_select ON public.permission_fields
  FOR SELECT TO authenticated USING ((SELECT public.is_approved_user()));
DROP POLICY IF EXISTS permission_catalogo_select ON public.permission_profile_grants;
CREATE POLICY permission_catalogo_select ON public.permission_profile_grants
  FOR SELECT TO authenticated USING ((SELECT public.is_approved_user()));
DROP POLICY IF EXISTS permission_catalogo_select ON public.permission_field_grants;
CREATE POLICY permission_catalogo_select ON public.permission_field_grants
  FOR SELECT TO authenticated USING ((SELECT public.is_approved_user()));

-- Perfis explícitos e exceções: o próprio usuário vê as suas; admin vê todas.
DROP POLICY IF EXISTS user_permission_profiles_select ON public.user_permission_profiles;
CREATE POLICY user_permission_profiles_select ON public.user_permission_profiles
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.has_role((SELECT auth.uid()), 'admin'::public.app_role));
DROP POLICY IF EXISTS permission_user_overrides_select ON public.permission_user_overrides;
CREATE POLICY permission_user_overrides_select ON public.permission_user_overrides
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.has_role((SELECT auth.uid()), 'admin'::public.app_role));

-- Auditoria: só admin lê.
DROP POLICY IF EXISTS permission_audit_log_select ON public.permission_audit_log;
CREATE POLICY permission_audit_log_select ON public.permission_audit_log
  FOR SELECT TO authenticated
  USING (public.has_role((SELECT auth.uid()), 'admin'::public.app_role));

-- ─── 3) Funções de decisão ──────────────────────────────────────────────────
-- Perfis efetivos do usuário: admin | papéis legados → perfil | explícitos | corte.
CREATE OR REPLACE FUNCTION public.perm_user_profiles(p_user uuid DEFAULT auth.uid())
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT COALESCE(array_agg(DISTINCT k), ARRAY[]::text[])
  FROM (
    SELECT 'admin'::text AS k
      FROM public.user_roles ur WHERE ur.user_id = p_user AND ur.role::text = 'admin'
    UNION
    SELECT pp.key
      FROM public.user_roles ur
      JOIN public.permission_profiles pp ON pp.legacy_role = ur.role::text
     WHERE ur.user_id = p_user
    UNION
    SELECT upp.profile_key FROM public.user_permission_profiles upp WHERE upp.user_id = p_user
    UNION
    SELECT 'corte'::text
     WHERE COALESCE(cardinality(public.operator_scope_sectors(p_user)), 0) > 0
  ) s
  WHERE p_user IS NOT NULL
    AND public.is_approved(p_user);
$function$;

-- Ações efetivas do usuário num módulo (união dos perfis ± exceções; sem 'ver' = nada).
CREATE OR REPLACE FUNCTION public.perm_effective_actions(p_user uuid, p_module text)
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_profiles text[] := public.perm_user_profiles(p_user);
  v_actions  text[];
BEGIN
  IF 'admin' = ANY (v_profiles) THEN
    SELECT allowed_actions INTO v_actions FROM public.permission_modules WHERE module_key = p_module;
    RETURN COALESCE(v_actions, ARRAY[]::text[]);
  END IF;

  SELECT COALESCE(array_agg(DISTINCT a), ARRAY[]::text[]) INTO v_actions
    FROM (
      SELECT unnest(g.actions) AS a
        FROM public.permission_profile_grants g
       WHERE g.module_key = p_module AND g.profile_key = ANY (v_profiles)
      UNION
      SELECT unnest(o.actions)
        FROM public.permission_user_overrides o
       WHERE o.user_id = p_user AND o.kind = 'modulo' AND o.key = p_module
         AND o.effect = 'permitir' AND (o.expires_at IS NULL OR o.expires_at > now())
    ) x;

  SELECT COALESCE(array_agg(a), ARRAY[]::text[]) INTO v_actions
    FROM unnest(v_actions) a
   WHERE a NOT IN (
     SELECT unnest(o.actions)
       FROM public.permission_user_overrides o
      WHERE o.user_id = p_user AND o.kind = 'modulo' AND o.key = p_module
        AND o.effect = 'negar' AND (o.expires_at IS NULL OR o.expires_at > now())
   );

  IF NOT ('ver' = ANY (v_actions)) THEN
    RETURN ARRAY[]::text[];
  END IF;
  RETURN v_actions;
END;
$function$;

CREATE OR REPLACE FUNCTION public.perm_can(p_module text, p_action text DEFAULT 'ver')
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT public.is_service_role_request_128()
      OR (auth.uid() IS NOT NULL
          AND p_action = ANY (public.perm_effective_actions(auth.uid(), p_module)));
$function$;

-- Campo sensível: admin sempre; senão precisa de grant no perfil ou exceção
-- 'permitir'; 'negar' vence. PADRÃO FECHADO (campo desconhecido = oculto).
CREATE OR REPLACE FUNCTION public.perm_can_see_field(p_field text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user     uuid := auth.uid();
  v_profiles text[];
BEGIN
  IF public.is_service_role_request_128() THEN
    RETURN true;
  END IF;
  IF v_user IS NULL THEN
    RETURN false;
  END IF;
  v_profiles := public.perm_user_profiles(v_user);
  IF 'admin' = ANY (v_profiles) THEN
    RETURN true;
  END IF;
  IF EXISTS (SELECT 1 FROM public.permission_user_overrides o
              WHERE o.user_id = v_user AND o.kind = 'campo' AND o.key = p_field
                AND o.effect = 'negar' AND (o.expires_at IS NULL OR o.expires_at > now())) THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public.permission_user_overrides o
              WHERE o.user_id = v_user AND o.kind = 'campo' AND o.key = p_field
                AND o.effect = 'permitir' AND (o.expires_at IS NULL OR o.expires_at > now())) THEN
    RETURN true;
  END IF;
  RETURN EXISTS (SELECT 1 FROM public.permission_field_grants g
                  WHERE g.field_key = p_field AND g.can_see AND g.profile_key = ANY (v_profiles));
END;
$function$;

-- Um round-trip para o front: perfis, ações por módulo e campos liberados.
CREATE OR REPLACE FUNCTION public.minhas_permissoes()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN
    RETURN jsonb_build_object('profiles', '[]'::jsonb, 'modules', '{}'::jsonb, 'fields', '[]'::jsonb);
  END IF;
  RETURN jsonb_build_object(
    'profiles', to_jsonb(public.perm_user_profiles(v_user)),
    'modules', COALESCE((
      SELECT jsonb_object_agg(m.module_key, to_jsonb(public.perm_effective_actions(v_user, m.module_key)))
        FROM public.permission_modules m), '{}'::jsonb),
    'fields', COALESCE((
      SELECT jsonb_agg(f.field_key ORDER BY f.sort)
        FROM public.permission_fields f
       WHERE public.perm_can_see_field(f.field_key)), '[]'::jsonb)
  );
END;
$function$;

-- ─── 4) RPCs de escrita (admin) + auditoria ────────────────────────────────
-- p_modules: {"pedidos": ["ver","editar"], ...}   p_fields: {"pedido.valor": true, ...}
-- Só as chaves enviadas são alteradas. Motivo obrigatório. Admin é irrestrito e
-- não é editável (não tem linha na matriz).
CREATE OR REPLACE FUNCTION public.salvar_matriz_perfil(
  p_profile text, p_modules jsonb, p_fields jsonb, p_reason text
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor   uuid := auth.uid();
  v_changes integer := 0;
  r         record;
  v_before  text[];
  v_new     text[];
  v_before_b boolean;
BEGIN
  IF NOT public.is_service_role_request_128()
     AND (v_actor IS NULL OR NOT public.has_role(v_actor, 'admin'::public.app_role)) THEN
    RAISE EXCEPTION 'Apenas administradores podem alterar permissões' USING ERRCODE = '42501';
  END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 5 THEN
    RAISE EXCEPTION 'Informe o motivo da mudança (mínimo 5 caracteres)' USING ERRCODE = '22023';
  END IF;
  IF p_profile = 'admin' THEN
    RAISE EXCEPTION 'O perfil Administrador não é editável' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.permission_profiles WHERE key = p_profile) THEN
    RAISE EXCEPTION 'Perfil % não existe', p_profile USING ERRCODE = '22023';
  END IF;

  FOR r IN SELECT key AS module_key, value AS acts FROM jsonb_each(COALESCE(p_modules, '{}'::jsonb)) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.permission_modules WHERE module_key = r.module_key) THEN
      RAISE EXCEPTION 'Módulo % não existe', r.module_key USING ERRCODE = '22023';
    END IF;
    SELECT COALESCE(array_agg(a), ARRAY[]::text[]) INTO v_new
      FROM (SELECT jsonb_array_elements_text(r.acts) AS a) s;
    -- regra: agir exige ver; sem ver zera tudo
    IF NOT ('ver' = ANY (v_new)) THEN v_new := ARRAY[]::text[]; END IF;
    IF EXISTS (SELECT 1 FROM unnest(v_new) a
                WHERE a NOT IN (SELECT unnest(allowed_actions) FROM public.permission_modules WHERE module_key = r.module_key)) THEN
      RAISE EXCEPTION 'Ação inválida para o módulo %', r.module_key USING ERRCODE = '22023';
    END IF;
    SELECT actions INTO v_before FROM public.permission_profile_grants
     WHERE profile_key = p_profile AND module_key = r.module_key;
    IF v_before IS DISTINCT FROM v_new AND NOT (v_before IS NULL AND cardinality(v_new) = 0) THEN
      INSERT INTO public.permission_profile_grants (profile_key, module_key, actions, updated_by)
      VALUES (p_profile, r.module_key, v_new, v_actor)
      ON CONFLICT (profile_key, module_key)
      DO UPDATE SET actions = EXCLUDED.actions, updated_at = now(), updated_by = v_actor;
      INSERT INTO public.permission_audit_log (actor, profile_key, kind, key, before, after, reason)
      VALUES (v_actor, p_profile, 'modulo', r.module_key, to_jsonb(COALESCE(v_before, ARRAY[]::text[])), to_jsonb(v_new), btrim(p_reason));
      v_changes := v_changes + 1;
    END IF;
  END LOOP;

  FOR r IN SELECT key AS field_key, value AS can_see FROM jsonb_each(COALESCE(p_fields, '{}'::jsonb)) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.permission_fields WHERE field_key = r.field_key) THEN
      RAISE EXCEPTION 'Campo % não existe', r.field_key USING ERRCODE = '22023';
    END IF;
    SELECT can_see INTO v_before_b FROM public.permission_field_grants
     WHERE profile_key = p_profile AND field_key = r.field_key;
    IF COALESCE(v_before_b, false) IS DISTINCT FROM (r.can_see = 'true'::jsonb) THEN
      INSERT INTO public.permission_field_grants (profile_key, field_key, can_see, updated_by)
      VALUES (p_profile, r.field_key, r.can_see = 'true'::jsonb, v_actor)
      ON CONFLICT (profile_key, field_key)
      DO UPDATE SET can_see = EXCLUDED.can_see, updated_at = now(), updated_by = v_actor;
      INSERT INTO public.permission_audit_log (actor, profile_key, kind, key, before, after, reason)
      VALUES (v_actor, p_profile, 'campo', r.field_key, to_jsonb(COALESCE(v_before_b, false)), to_jsonb(r.can_see = 'true'::jsonb), btrim(p_reason));
      v_changes := v_changes + 1;
    END IF;
  END LOOP;

  RETURN v_changes;
END;
$function$;

-- Exceção individual (permitir/negar). p_remove = true apaga a exceção.
CREATE OR REPLACE FUNCTION public.salvar_excecao_usuario(
  p_user uuid, p_kind text, p_key text, p_effect text,
  p_actions text[], p_reason text, p_expires timestamptz DEFAULT NULL, p_remove boolean DEFAULT false
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor  uuid := auth.uid();
  v_before jsonb;
BEGIN
  IF NOT public.is_service_role_request_128()
     AND (v_actor IS NULL OR NOT public.has_role(v_actor, 'admin'::public.app_role)) THEN
    RAISE EXCEPTION 'Apenas administradores podem alterar permissões' USING ERRCODE = '42501';
  END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 5 THEN
    RAISE EXCEPTION 'Informe o motivo da exceção (mínimo 5 caracteres)' USING ERRCODE = '22023';
  END IF;
  IF p_kind NOT IN ('modulo','campo') OR p_effect NOT IN ('permitir','negar') THEN
    RAISE EXCEPTION 'Tipo ou efeito inválido' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'modulo' AND NOT EXISTS (SELECT 1 FROM public.permission_modules WHERE module_key = p_key) THEN
    RAISE EXCEPTION 'Módulo % não existe', p_key USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'campo' AND NOT EXISTS (SELECT 1 FROM public.permission_fields WHERE field_key = p_key) THEN
    RAISE EXCEPTION 'Campo % não existe', p_key USING ERRCODE = '22023';
  END IF;

  SELECT to_jsonb(o) - 'id' INTO v_before FROM public.permission_user_overrides o
   WHERE o.user_id = p_user AND o.kind = p_kind AND o.key = p_key AND o.effect = p_effect;

  IF p_remove THEN
    DELETE FROM public.permission_user_overrides
     WHERE user_id = p_user AND kind = p_kind AND key = p_key AND effect = p_effect;
    INSERT INTO public.permission_audit_log (actor, target_user, kind, key, before, after, reason)
    VALUES (v_actor, p_user, 'excecao', p_kind || ':' || p_key, v_before, NULL, btrim(p_reason));
    RETURN;
  END IF;

  INSERT INTO public.permission_user_overrides (user_id, kind, key, effect, actions, reason, created_by, expires_at)
  VALUES (p_user, p_kind, p_key, p_effect, COALESCE(p_actions, '{}'), btrim(p_reason), v_actor, p_expires)
  ON CONFLICT (user_id, kind, key, effect)
  DO UPDATE SET actions = EXCLUDED.actions, reason = EXCLUDED.reason,
                created_by = v_actor, created_at = now(), expires_at = EXCLUDED.expires_at;
  INSERT INTO public.permission_audit_log (actor, target_user, kind, key, before, after, reason)
  VALUES (v_actor, p_user, 'excecao', p_kind || ':' || p_key, v_before,
          jsonb_build_object('effect', p_effect, 'actions', COALESCE(p_actions, '{}'), 'expires_at', p_expires), btrim(p_reason));
END;
$function$;

-- ACL: só usuários logados executam; nada para anon/PUBLIC.
REVOKE ALL ON FUNCTION public.perm_user_profiles(uuid)                  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.perm_effective_actions(uuid, text)        FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.perm_can(text, text)                      FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.perm_can_see_field(text)                  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.minhas_permissoes()                       FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.salvar_matriz_perfil(text, jsonb, jsonb, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.salvar_excecao_usuario(uuid, text, text, text, text[], text, timestamptz, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.perm_user_profiles(uuid)               TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.perm_effective_actions(uuid, text)     TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.perm_can(text, text)                   TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.perm_can_see_field(text)               TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.minhas_permissoes()                    TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.salvar_matriz_perfil(text, jsonb, jsonb, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.salvar_excecao_usuario(uuid, text, text, text, text[], text, timestamptz, boolean) TO authenticated, service_role;

-- ─── 5) Dados iniciais (proposta padrão — espelha src/lib/permissionModel.ts) ──
INSERT INTO public.permission_profiles (key, label, short_label, description, legacy_role, sort) VALUES
  ('admin', 'Administrador', 'Admin', 'Acesso total, inclusive valores. Único que gerencia permissões.', 'admin', 10),
  ('gerencia', 'Gerência / PCP', 'Gerência', 'Planeja e acompanha toda a produção. Não vê valores por padrão.', 'gerente', 20),
  ('comercial', 'Comercial', 'Comercial', 'Pedidos e clientes. Vê valor do pedido e preço de venda.', 'comercial', 30),
  ('compras', 'Compras', 'Compras', 'Necessidade, OC e fornecedores. Vê valor de OC e custo de material.', NULL, 40),
  ('estoque', 'Estoque / Almoxarifado', 'Estoque', 'Saldo, entrada de nota, contagem. Sem valores.', 'almoxarifado', 50),
  ('corte', 'Corte', 'Corte', 'Lança corte e talões do setor. Vê pedido e referência sem valores.', NULL, 60),
  ('atelie', 'Ateliê / Terceirizados', 'Ateliê', 'Envia e recebe de prestadores. Vê quantidades, não tarifas.', NULL, 70),
  ('producao', 'Costura / Montagem / Acabamento', 'Produção', 'Lança talão dos setores internos. Sem valores.', 'producao', 80),
  ('expedicao', 'Expedição', 'Expedição', 'Conferência e envio. Vê pedido sem valores.', NULL, 90),
  ('financeiro', 'Financeiro', 'Financeiro', 'Títulos, fechamentos e pagamentos. Vê todos os valores financeiros.', NULL, 100),
  ('fiscal', 'Fiscal / NF-e', 'Fiscal', 'Emite NF-e. Vê valor do pedido para emitir.', 'nfe_operator', 110),
  ('rh', 'RH', 'RH', 'Funcionários, ponto e banco de horas. Folha só admin.', 'rh', 120),
  ('consulta', 'Consulta', 'Consulta', 'Somente leitura, sem valores.', 'consulta', 130)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.permission_modules (module_key, label, hint, allowed_actions, sort) VALUES
  ('pedidos', 'Pedidos de venda', 'PV, itens, grade, faturamento', ARRAY['ver', 'criar', 'editar', 'excluir', 'aprovar']::text[], 10),
  ('fichas', 'Fichas técnicas e Referências', 'Ficha, BOM, cores, cabedal', ARRAY['ver', 'criar', 'editar', 'excluir', 'aprovar']::text[], 20),
  ('op_taloes', 'OP e Talões', 'Ordens de produção, setores, talões', ARRAY['ver', 'criar', 'editar', 'excluir', 'aprovar']::text[], 30),
  ('lancar', 'Lançar produção', 'Apontar talão, parcial, retrabalho', ARRAY['ver', 'criar', 'editar', 'excluir']::text[], 40),
  ('atelie', 'Ateliê, OS e prestadores', 'Envio/retorno, OS, saldo por prestador', ARRAY['ver', 'criar', 'editar', 'excluir', 'aprovar']::text[], 50),
  ('estoque', 'Estoque', 'Saldo, movimentos, contagem, ajuste', ARRAY['ver', 'criar', 'editar', 'excluir', 'aprovar']::text[], 60),
  ('compras', 'Compras e OC', 'Necessidade, OC, entrada de nota', ARRAY['ver', 'criar', 'editar', 'excluir', 'aprovar']::text[], 70),
  ('financeiro', 'Financeiro', 'Títulos, fechamentos, contas a pagar/receber', ARRAY['ver', 'criar', 'editar', 'excluir', 'aprovar']::text[], 80),
  ('expedicao', 'Expedição', 'Conferência, romaneio, envio', ARRAY['ver', 'criar', 'editar', 'excluir', 'aprovar']::text[], 90),
  ('fiscal', 'Fiscal / NF-e', 'Emitir, cancelar, devolução', ARRAY['ver', 'criar', 'editar', 'excluir', 'aprovar']::text[], 100),
  ('cadastros', 'Cadastros', 'Clientes, fornecedores, prestadores, materiais', ARRAY['ver', 'criar', 'editar', 'excluir']::text[], 110),
  ('rh', 'RH e Ponto', 'Funcionários, ponto, folha', ARRAY['ver', 'criar', 'editar', 'excluir', 'aprovar']::text[], 120),
  ('config', 'Configurações e Usuários', 'Usuários, permissões, parâmetros', ARRAY['ver', 'criar', 'editar', 'excluir']::text[], 130)
ON CONFLICT (module_key) DO NOTHING;

INSERT INTO public.permission_fields (field_key, label, group_label, shown_in, db_columns, sort) VALUES
  ('pedido.valor', 'Valor do pedido e dos itens', 'Vendas', 'Pedidos, Painel, Expedição, PDF', 'sale_orders.total, commission_value · sale_order_items.unit_price', 10),
  ('pedido.comissao', 'Comissão e frete', 'Vendas', 'Pedidos', 'sale_orders.commission_value, valor_frete', 20),
  ('ref.preco_venda', 'Preço de venda da sandália', 'Produto', 'Fichas, Catálogo, Tabelas de preço', 'technical_sheets.sale_price · price_list_items.unit_price · products.price_*', 30),
  ('ref.custo', 'Custo industrial, margem e cálculo', 'Produto', 'Ficha › Custos / Precificação', 'technical_sheets.cost_price, custom_overhead, safety_margin_pct', 40),
  ('atelie.tarifa', 'Tarifa e valor pago ao prestador', 'Produção', 'Ateliê, OS, recibo, saldo por prestador', 'service_orders.unit_price, total_value · contractors.*_amount', 50),
  ('compras.valor_oc', 'Valor de OC e preço de compra', 'Compras', 'Compras, Entrada de nota', 'purchase_orders.total_value · purchase_order_items.unit_price', 60),
  ('estoque.custo', 'Custo de material em estoque', 'Compras', 'Estoque, Materiais, Custos de insumos', 'materials.last_price · movimentos com custo', 70),
  ('fin.titulos', 'Títulos, fechamentos e saldos', 'Financeiro', 'Financeiro, Fechamento do prestador', 'financial_entries · accounts_payable/receivable', 80),
  ('rh.folha', 'Salários e folha', 'RH', 'RH › Folha', 'payroll_* · employees.salary', 90)
ON CONFLICT (field_key) DO NOTHING;

INSERT INTO public.permission_profile_grants (profile_key, module_key, actions) VALUES
  ('gerencia', 'pedidos', ARRAY['ver', 'criar', 'editar']::text[]),
  ('gerencia', 'fichas', ARRAY['ver', 'criar', 'editar', 'aprovar']::text[]),
  ('gerencia', 'op_taloes', ARRAY['ver', 'criar', 'editar', 'aprovar']::text[]),
  ('gerencia', 'lancar', ARRAY['ver', 'criar', 'editar']::text[]),
  ('gerencia', 'atelie', ARRAY['ver', 'criar', 'editar', 'aprovar']::text[]),
  ('gerencia', 'estoque', ARRAY['ver', 'criar', 'editar']::text[]),
  ('gerencia', 'compras', ARRAY['ver', 'criar']::text[]),
  ('gerencia', 'expedicao', ARRAY['ver', 'criar', 'editar']::text[]),
  ('gerencia', 'cadastros', ARRAY['ver', 'criar', 'editar']::text[]),
  ('comercial', 'pedidos', ARRAY['ver', 'criar', 'editar']::text[]),
  ('comercial', 'fichas', ARRAY['ver']::text[]),
  ('comercial', 'expedicao', ARRAY['ver']::text[]),
  ('comercial', 'cadastros', ARRAY['ver', 'criar', 'editar']::text[]),
  ('compras', 'pedidos', ARRAY['ver']::text[]),
  ('compras', 'fichas', ARRAY['ver']::text[]),
  ('compras', 'estoque', ARRAY['ver']::text[]),
  ('compras', 'compras', ARRAY['ver', 'criar', 'editar', 'aprovar']::text[]),
  ('compras', 'cadastros', ARRAY['ver', 'criar', 'editar']::text[]),
  ('estoque', 'fichas', ARRAY['ver']::text[]),
  ('estoque', 'op_taloes', ARRAY['ver']::text[]),
  ('estoque', 'estoque', ARRAY['ver', 'criar', 'editar']::text[]),
  ('estoque', 'compras', ARRAY['ver']::text[]),
  ('estoque', 'expedicao', ARRAY['ver']::text[]),
  ('estoque', 'cadastros', ARRAY['ver']::text[]),
  ('corte', 'pedidos', ARRAY['ver']::text[]),
  ('corte', 'fichas', ARRAY['ver']::text[]),
  ('corte', 'op_taloes', ARRAY['ver']::text[]),
  ('corte', 'lancar', ARRAY['ver', 'criar']::text[]),
  ('atelie', 'pedidos', ARRAY['ver']::text[]),
  ('atelie', 'fichas', ARRAY['ver']::text[]),
  ('atelie', 'op_taloes', ARRAY['ver']::text[]),
  ('atelie', 'lancar', ARRAY['ver', 'criar']::text[]),
  ('atelie', 'atelie', ARRAY['ver', 'criar', 'editar']::text[]),
  ('atelie', 'estoque', ARRAY['ver']::text[]),
  ('atelie', 'cadastros', ARRAY['ver']::text[]),
  ('producao', 'pedidos', ARRAY['ver']::text[]),
  ('producao', 'fichas', ARRAY['ver']::text[]),
  ('producao', 'op_taloes', ARRAY['ver']::text[]),
  ('producao', 'lancar', ARRAY['ver', 'criar', 'editar']::text[]),
  ('producao', 'estoque', ARRAY['ver']::text[]),
  ('expedicao', 'pedidos', ARRAY['ver']::text[]),
  ('expedicao', 'op_taloes', ARRAY['ver']::text[]),
  ('expedicao', 'estoque', ARRAY['ver']::text[]),
  ('expedicao', 'expedicao', ARRAY['ver', 'criar', 'editar']::text[]),
  ('expedicao', 'cadastros', ARRAY['ver']::text[]),
  ('financeiro', 'pedidos', ARRAY['ver']::text[]),
  ('financeiro', 'atelie', ARRAY['ver']::text[]),
  ('financeiro', 'compras', ARRAY['ver']::text[]),
  ('financeiro', 'financeiro', ARRAY['ver', 'criar', 'editar', 'aprovar']::text[]),
  ('financeiro', 'fiscal', ARRAY['ver']::text[]),
  ('financeiro', 'cadastros', ARRAY['ver']::text[]),
  ('fiscal', 'pedidos', ARRAY['ver']::text[]),
  ('fiscal', 'expedicao', ARRAY['ver']::text[]),
  ('fiscal', 'fiscal', ARRAY['ver', 'criar', 'editar', 'aprovar']::text[]),
  ('fiscal', 'cadastros', ARRAY['ver']::text[]),
  ('rh', 'rh', ARRAY['ver', 'criar', 'editar']::text[]),
  ('rh', 'cadastros', ARRAY['ver']::text[]),
  ('consulta', 'pedidos', ARRAY['ver']::text[]),
  ('consulta', 'fichas', ARRAY['ver']::text[]),
  ('consulta', 'op_taloes', ARRAY['ver']::text[]),
  ('consulta', 'estoque', ARRAY['ver']::text[]),
  ('consulta', 'expedicao', ARRAY['ver']::text[])
ON CONFLICT (profile_key, module_key) DO NOTHING;

INSERT INTO public.permission_field_grants (profile_key, field_key, can_see) VALUES
  ('gerencia', 'pedido.valor', false),
  ('comercial', 'pedido.valor', true),
  ('compras', 'pedido.valor', false),
  ('estoque', 'pedido.valor', false),
  ('corte', 'pedido.valor', false),
  ('atelie', 'pedido.valor', false),
  ('producao', 'pedido.valor', false),
  ('expedicao', 'pedido.valor', false),
  ('financeiro', 'pedido.valor', true),
  ('fiscal', 'pedido.valor', true),
  ('rh', 'pedido.valor', false),
  ('consulta', 'pedido.valor', false),
  ('gerencia', 'pedido.comissao', false),
  ('comercial', 'pedido.comissao', true),
  ('compras', 'pedido.comissao', false),
  ('estoque', 'pedido.comissao', false),
  ('corte', 'pedido.comissao', false),
  ('atelie', 'pedido.comissao', false),
  ('producao', 'pedido.comissao', false),
  ('expedicao', 'pedido.comissao', false),
  ('financeiro', 'pedido.comissao', false),
  ('fiscal', 'pedido.comissao', false),
  ('rh', 'pedido.comissao', false),
  ('consulta', 'pedido.comissao', false),
  ('gerencia', 'ref.preco_venda', false),
  ('comercial', 'ref.preco_venda', true),
  ('compras', 'ref.preco_venda', false),
  ('estoque', 'ref.preco_venda', false),
  ('corte', 'ref.preco_venda', false),
  ('atelie', 'ref.preco_venda', false),
  ('producao', 'ref.preco_venda', false),
  ('expedicao', 'ref.preco_venda', false),
  ('financeiro', 'ref.preco_venda', false),
  ('fiscal', 'ref.preco_venda', false),
  ('rh', 'ref.preco_venda', false),
  ('consulta', 'ref.preco_venda', false),
  ('gerencia', 'ref.custo', false),
  ('comercial', 'ref.custo', false),
  ('compras', 'ref.custo', false),
  ('estoque', 'ref.custo', false),
  ('corte', 'ref.custo', false),
  ('atelie', 'ref.custo', false),
  ('producao', 'ref.custo', false),
  ('expedicao', 'ref.custo', false),
  ('financeiro', 'ref.custo', false),
  ('fiscal', 'ref.custo', false),
  ('rh', 'ref.custo', false),
  ('consulta', 'ref.custo', false),
  ('gerencia', 'atelie.tarifa', false),
  ('comercial', 'atelie.tarifa', false),
  ('compras', 'atelie.tarifa', false),
  ('estoque', 'atelie.tarifa', false),
  ('corte', 'atelie.tarifa', false),
  ('atelie', 'atelie.tarifa', false),
  ('producao', 'atelie.tarifa', false),
  ('expedicao', 'atelie.tarifa', false),
  ('financeiro', 'atelie.tarifa', true),
  ('fiscal', 'atelie.tarifa', false),
  ('rh', 'atelie.tarifa', false),
  ('consulta', 'atelie.tarifa', false),
  ('gerencia', 'compras.valor_oc', false),
  ('comercial', 'compras.valor_oc', false),
  ('compras', 'compras.valor_oc', true),
  ('estoque', 'compras.valor_oc', false),
  ('corte', 'compras.valor_oc', false),
  ('atelie', 'compras.valor_oc', false),
  ('producao', 'compras.valor_oc', false),
  ('expedicao', 'compras.valor_oc', false),
  ('financeiro', 'compras.valor_oc', true),
  ('fiscal', 'compras.valor_oc', false),
  ('rh', 'compras.valor_oc', false),
  ('consulta', 'compras.valor_oc', false),
  ('gerencia', 'estoque.custo', false),
  ('comercial', 'estoque.custo', false),
  ('compras', 'estoque.custo', true),
  ('estoque', 'estoque.custo', false),
  ('corte', 'estoque.custo', false),
  ('atelie', 'estoque.custo', false),
  ('producao', 'estoque.custo', false),
  ('expedicao', 'estoque.custo', false),
  ('financeiro', 'estoque.custo', false),
  ('fiscal', 'estoque.custo', false),
  ('rh', 'estoque.custo', false),
  ('consulta', 'estoque.custo', false),
  ('gerencia', 'fin.titulos', false),
  ('comercial', 'fin.titulos', false),
  ('compras', 'fin.titulos', false),
  ('estoque', 'fin.titulos', false),
  ('corte', 'fin.titulos', false),
  ('atelie', 'fin.titulos', false),
  ('producao', 'fin.titulos', false),
  ('expedicao', 'fin.titulos', false),
  ('financeiro', 'fin.titulos', true),
  ('fiscal', 'fin.titulos', false),
  ('rh', 'fin.titulos', false),
  ('consulta', 'fin.titulos', false),
  ('gerencia', 'rh.folha', false),
  ('comercial', 'rh.folha', false),
  ('compras', 'rh.folha', false),
  ('estoque', 'rh.folha', false),
  ('corte', 'rh.folha', false),
  ('atelie', 'rh.folha', false),
  ('producao', 'rh.folha', false),
  ('expedicao', 'rh.folha', false),
  ('financeiro', 'rh.folha', false),
  ('fiscal', 'rh.folha', false),
  ('rh', 'rh.folha', false),
  ('consulta', 'rh.folha', false)
ON CONFLICT (profile_key, field_key) DO NOTHING;


-- ─── 6) Views mascaradas ────────────────────────────────────────────────────
-- Gera `CREATE VIEW … WITH (security_invoker = true)` com TODAS as colunas da
-- tabela base, trocando as colunas de valor por
--   CASE WHEN perm_can_see_field('<campo>') THEN col ELSE NULL END AS col
-- security_invoker: a RLS da tabela base continua sendo avaliada com o usuário
-- que consulta (view comum rodaria como dono e IGNORARIA a RLS).
CREATE OR REPLACE FUNCTION public.perm_criar_view_mascarada(p_table text, p_view text, p_masks jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_cols text;
  v_mask text;
BEGIN
  FOR v_mask IN SELECT jsonb_object_keys(p_masks) LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = p_table AND column_name = v_mask) THEN
      RAISE EXCEPTION 'Coluna %.% não existe', p_table, v_mask;
    END IF;
  END LOOP;

  SELECT string_agg(
           CASE WHEN p_masks ? c.column_name
                THEN format('CASE WHEN public.perm_can_see_field(%L) THEN t.%I ELSE NULL END AS %I',
                            p_masks ->> c.column_name, c.column_name, c.column_name)
                ELSE format('t.%I', c.column_name) END,
           ', ' ORDER BY c.ordinal_position)
    INTO v_cols
    FROM information_schema.columns c
   WHERE c.table_schema = 'public' AND c.table_name = p_table;

  EXECUTE format('DROP VIEW IF EXISTS public.%I', p_view);
  EXECUTE format('CREATE VIEW public.%I WITH (security_invoker = true) AS SELECT %s FROM public.%I t',
                 p_view, v_cols, p_table);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon', p_view);
  EXECUTE format('GRANT SELECT ON public.%I TO authenticated, service_role', p_view);
END;
$function$;
REVOKE ALL ON FUNCTION public.perm_criar_view_mascarada(text, text, jsonb) FROM PUBLIC, anon, authenticated;

SELECT public.perm_criar_view_mascarada('sale_orders', 'v_sale_orders_mascarado',
  '{"total":"pedido.valor","commission_value":"pedido.comissao","valor_frete":"pedido.comissao","shipping_rate_per_pair":"pedido.comissao"}'::jsonb);
SELECT public.perm_criar_view_mascarada('sale_order_items', 'v_sale_order_items_mascarado',
  '{"unit_price":"pedido.valor"}'::jsonb);
SELECT public.perm_criar_view_mascarada('technical_sheets', 'v_technical_sheets_mascarada',
  '{"sale_price":"ref.preco_venda","cost_price":"ref.custo","custom_overhead":"ref.custo","safety_margin_pct":"ref.custo"}'::jsonb);
SELECT public.perm_criar_view_mascarada('service_orders', 'v_service_orders_mascarada',
  '{"unit_price":"atelie.tarifa","total_value":"atelie.tarifa"}'::jsonb);
SELECT public.perm_criar_view_mascarada('purchase_orders', 'v_purchase_orders_mascarada',
  '{"total_value":"compras.valor_oc","freight_value":"compras.valor_oc"}'::jsonb);
SELECT public.perm_criar_view_mascarada('purchase_order_items', 'v_purchase_order_items_mascarada',
  '{"unit_price":"compras.valor_oc"}'::jsonb);

-- ─── 7) Bloqueio do Operador de corte nas tabelas novas ────────────────────
SELECT public.aplicar_bloqueio_operador_corte();
