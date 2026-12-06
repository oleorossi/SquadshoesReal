-- ════════════════════════════════════════════════════════════════════════════
-- PERMISSÕES v2 — PESSOAS E ACESSO  (PRÉVIA — NÃO APLICAR sem o "pode
-- publicar" do Leonardo). Substitui a prévia 20270101075000 (02/12), que
-- nunca foi aplicada.
--
-- Modelo: cada usuário recebe UM PERFIL pronto + SETORES (+ exceções). O perfil
-- diz, tela a tela: v ver · l lançar · e editar · x excluir · $ ver valores.
--
-- O que muda (tudo ADITIVO; nenhuma linha de user_roles / user_permissions /
-- employees / pedidos é alterada, nenhuma policy existente é trocada):
--   1) Catálogo + matriz: permission_profiles, permission_screens,
--      permission_fields, permission_profile_grants.
--   2) Acesso por usuário: user_access (perfil + setores), permission_user_overrides,
--      permission_audit_log. Escrita SÓ por RPC (admin), sempre com motivo.
--   3) employees.user_id (opcional, único): liga funcionário ↔ usuário do
--      sistema. Hoje não existe vínculo nenhum (só pelo nome).
--   4) Funções perm_* (perfil efetivo, ações, campo sensível) e RPCs
--      minhas_permissoes(), pessoas_diretorio(), salvar_matriz_perfil(),
--      salvar_acesso_usuario(), salvar_excecao_usuario(), vincular_funcionario_usuario().
--   5) Views MASCARADAS (security_invoker) que devolvem NULL nas colunas de
--      valor para quem não tem "$" na tela — inclusive v_employees_mascarado
--      (salário, diária, R$/par, PIX, CPF).
--
-- Enquanto o usuário não tem linha em user_access, o perfil sai dos papéis de
-- hoje (user_roles) — ninguém perde acesso no dia em que isto entra.
--
-- FASES: 1) esta migration; 2) telas leem views/minhas_permissoes();
--        3) REVOKE das colunas de valor nas tabelas-base (employees, sale_orders,
--           technical_sheets…) + policies de escrita por perm_can — NÃO está aqui.
-- Restrições: auto_motor_enabled / urgent_release_without_material, contador FP,
-- PV-00249, PV-00251, LOTE-00004 intocados.
-- ════════════════════════════════════════════════════════════════════════════

SET LOCAL lock_timeout = '10s';

-- ─── 1) Catálogo e matriz ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.permission_profiles (
  key           text PRIMARY KEY CHECK (key ~ '^[a-z_]+$'),
  label         text NOT NULL,
  short_label   text NOT NULL,
  description   text,
  legacy_roles  text[] NOT NULL DEFAULT '{}',   -- app_role que hoje caem aqui
  phone_mode    text NOT NULL DEFAULT 'completo' CHECK (phone_mode IN ('completo', 'operacional')),
  needs_sectors boolean NOT NULL DEFAULT false,
  sort          integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.permission_screens (
  screen_key      text PRIMARY KEY CHECK (screen_key ~ '^[a-z_]+$'),
  label           text NOT NULL,
  area            text NOT NULL,
  hint            text,
  allowed_actions text NOT NULL CHECK (allowed_actions ~ '^v[lex$]*$'),
  values_hint     text,
  by_sector       boolean NOT NULL DEFAULT false,
  phone           boolean NOT NULL DEFAULT false,
  admin_only      boolean NOT NULL DEFAULT false,
  sort            integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.permission_fields (
  field_key  text PRIMARY KEY CHECK (field_key ~ '^[a-z_]+\.[a-z_]+$'),
  screen_key text NOT NULL REFERENCES public.permission_screens(screen_key) ON DELETE CASCADE,
  label      text NOT NULL,
  sort       integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.permission_profile_grants (
  profile_key text NOT NULL REFERENCES public.permission_profiles(key) ON DELETE CASCADE,
  screen_key  text NOT NULL REFERENCES public.permission_screens(screen_key) ON DELETE CASCADE,
  actions     text NOT NULL CHECK (actions ~ '^v[lex$]*$'),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid,
  PRIMARY KEY (profile_key, screen_key)
);

-- ─── 2) Acesso por usuário ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.user_access (
  user_id     uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  profile_key text NOT NULL REFERENCES public.permission_profiles(key),
  sectors     text[] NOT NULL DEFAULT '{}',
  active      boolean NOT NULL DEFAULT true,     -- false = suspenso (sem apagar)
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid
);

CREATE TABLE IF NOT EXISTS public.permission_user_overrides (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  screen_key text NOT NULL REFERENCES public.permission_screens(screen_key) ON DELETE CASCADE,
  allow      text NOT NULL DEFAULT '' CHECK (allow ~ '^[vlex$]*$'),
  deny       text NOT NULL DEFAULT '' CHECK (deny ~ '^[vlex$]*$'),
  reason     text NOT NULL CHECK (length(btrim(reason)) >= 5),
  expires_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, screen_key)
);

CREATE TABLE IF NOT EXISTS public.permission_audit_log (
  id      bigserial PRIMARY KEY,
  at      timestamptz NOT NULL DEFAULT now(),
  actor   uuid,
  kind    text NOT NULL CHECK (kind IN ('matriz', 'acesso', 'excecao', 'vinculo')),
  target  text NOT NULL,
  before  jsonb,
  after   jsonb,
  reason  text NOT NULL
);
CREATE INDEX IF NOT EXISTS permission_audit_log_at_idx ON public.permission_audit_log (at DESC);

-- ─── 3) Vínculo funcionário ↔ usuário ───────────────────────────────────────
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS employees_user_id_uniq ON public.employees (user_id) WHERE user_id IS NOT NULL;
COMMENT ON COLUMN public.employees.user_id IS 'Usuário do sistema desta pessoa (opcional). Gravado só por vincular_funcionario_usuario().';

-- RLS: leitura por policy; escrita SÓ pelas RPCs SECURITY DEFINER abaixo.
ALTER TABLE public.permission_profiles       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permission_screens        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permission_fields         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permission_profile_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_access               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permission_user_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permission_audit_log      ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.permission_profiles, public.permission_screens, public.permission_fields,
              public.permission_profile_grants, public.user_access, public.permission_user_overrides,
              public.permission_audit_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.permission_profiles, public.permission_screens, public.permission_fields,
               public.permission_profile_grants, public.user_access, public.permission_user_overrides,
               public.permission_audit_log TO authenticated;
GRANT ALL ON public.permission_profiles, public.permission_screens, public.permission_fields,
             public.permission_profile_grants, public.user_access, public.permission_user_overrides,
             public.permission_audit_log TO service_role;
GRANT USAGE ON SEQUENCE public.permission_audit_log_id_seq TO service_role;

DROP POLICY IF EXISTS permission_catalogo_select ON public.permission_profiles;
CREATE POLICY permission_catalogo_select ON public.permission_profiles FOR SELECT TO authenticated USING ((SELECT public.is_approved_user()));
DROP POLICY IF EXISTS permission_catalogo_select ON public.permission_screens;
CREATE POLICY permission_catalogo_select ON public.permission_screens FOR SELECT TO authenticated USING ((SELECT public.is_approved_user()));
DROP POLICY IF EXISTS permission_catalogo_select ON public.permission_fields;
CREATE POLICY permission_catalogo_select ON public.permission_fields FOR SELECT TO authenticated USING ((SELECT public.is_approved_user()));
DROP POLICY IF EXISTS permission_catalogo_select ON public.permission_profile_grants;
CREATE POLICY permission_catalogo_select ON public.permission_profile_grants FOR SELECT TO authenticated USING ((SELECT public.is_approved_user()));
DROP POLICY IF EXISTS user_access_select ON public.user_access;
CREATE POLICY user_access_select ON public.user_access FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));
DROP POLICY IF EXISTS permission_user_overrides_select ON public.permission_user_overrides;
CREATE POLICY permission_user_overrides_select ON public.permission_user_overrides FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));
DROP POLICY IF EXISTS permission_audit_log_select ON public.permission_audit_log;
CREATE POLICY permission_audit_log_select ON public.permission_audit_log FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));

-- ─── 4) Resolução de permissões ─────────────────────────────────────────────
-- Perfil efetivo: admin (user_roles) > user_access ativo > Corte (escopo de
-- operador) > papel legado de maior alcance. Não aprovado / suspenso = NULL.
CREATE OR REPLACE FUNCTION public.perm_profile(p_user uuid DEFAULT auth.uid())
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_access public.user_access%ROWTYPE;
  v_key    text;
BEGIN
  IF p_user IS NULL OR NOT public.is_approved(p_user) THEN
    RETURN NULL;
  END IF;
  IF public.has_role(p_user, 'admin'::public.app_role) THEN
    RETURN 'admin';
  END IF;
  SELECT * INTO v_access FROM public.user_access WHERE user_id = p_user;
  IF FOUND THEN
    RETURN CASE WHEN v_access.active THEN v_access.profile_key ELSE NULL END;
  END IF;
  IF COALESCE(cardinality(public.operator_scope_sectors(p_user)), 0) > 0 THEN
    RETURN 'corte';
  END IF;
  SELECT pp.key INTO v_key
    FROM public.user_roles ur
    JOIN public.permission_profiles pp ON ur.role::text = ANY (pp.legacy_roles)
   WHERE ur.user_id = p_user
   ORDER BY array_position(ARRAY['gerente','nfe_operator','comercial','rh','producao','almoxarifado','consulta'], ur.role::text)
   LIMIT 1;
  RETURN v_key;
END;
$function$;

CREATE OR REPLACE FUNCTION public.perm_user_sectors(p_user uuid DEFAULT auth.uid())
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
    (SELECT ua.sectors FROM public.user_access ua WHERE ua.user_id = p_user AND ua.active),
    public.operator_scope_sectors(p_user),
    ARRAY[]::text[]);
$function$;

-- Letras efetivas numa tela: perfil + "permitir" − "negar" (negar vence); sem v = ''.
CREATE OR REPLACE FUNCTION public.perm_actions(p_user uuid, p_screen text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_profile text := public.perm_profile(p_user);
  v_screen  public.permission_screens%ROWTYPE;
  v_letters text;
  v_allow   text := '';
  v_deny    text := '';
  v_out     text := '';
  c         text;
BEGIN
  SELECT * INTO v_screen FROM public.permission_screens WHERE screen_key = p_screen;
  IF NOT FOUND OR v_profile IS NULL THEN
    RETURN '';
  END IF;
  IF v_profile = 'admin' THEN
    RETURN v_screen.allowed_actions;
  END IF;
  IF v_screen.admin_only THEN
    RETURN '';
  END IF;
  SELECT g.actions INTO v_letters FROM public.permission_profile_grants g
   WHERE g.profile_key = v_profile AND g.screen_key = p_screen;
  SELECT COALESCE(o.allow, ''), COALESCE(o.deny, '') INTO v_allow, v_deny
    FROM public.permission_user_overrides o
   WHERE o.user_id = p_user AND o.screen_key = p_screen AND (o.expires_at IS NULL OR o.expires_at > now());
  v_letters := COALESCE(v_letters, '') || COALESCE(v_allow, '');
  FOREACH c IN ARRAY regexp_split_to_array(v_screen.allowed_actions, '') LOOP
    IF strpos(v_letters, c) > 0 AND strpos(COALESCE(v_deny, ''), c) = 0 THEN
      v_out := v_out || c;
    END IF;
  END LOOP;
  RETURN CASE WHEN strpos(v_out, 'v') > 0 THEN v_out ELSE '' END;
END;
$function$;

CREATE OR REPLACE FUNCTION public.perm_can(p_screen text, p_action text DEFAULT 'v')
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT public.is_service_role_request_128()
      OR (auth.uid() IS NOT NULL AND length(p_action) = 1
          AND strpos(public.perm_actions(auth.uid(), p_screen), p_action) > 0);
$function$;

-- Campo sensível: precisa de "$" na tela dona do campo. Campo desconhecido = oculto.
CREATE OR REPLACE FUNCTION public.perm_can_see_field(p_field text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT public.is_service_role_request_128()
      OR public.perm_profile(auth.uid()) = 'admin'
      OR EXISTS (SELECT 1 FROM public.permission_fields f
                  WHERE f.field_key = p_field
                    AND strpos(public.perm_actions(auth.uid(), f.screen_key), '$') > 0);
$function$;

-- Tudo que o front precisa num round-trip.
CREATE OR REPLACE FUNCTION public.minhas_permissoes()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'perfil', public.perm_profile(auth.uid()),
    'setores', to_jsonb(public.perm_user_sectors(auth.uid())),
    'iphone', (SELECT pp.phone_mode FROM public.permission_profiles pp WHERE pp.key = public.perm_profile(auth.uid())),
    'telas', COALESCE((SELECT jsonb_object_agg(s.screen_key, a) FROM (
                SELECT s.screen_key, public.perm_actions(auth.uid(), s.screen_key) AS a FROM public.permission_screens s) s
              WHERE a <> ''), '{}'::jsonb),
    'campos', COALESCE((SELECT jsonb_object_agg(f.field_key, public.perm_can_see_field(f.field_key)) FROM public.permission_fields f), '{}'::jsonb));
$function$;

-- ─── 5) RPCs de gestão (admin; motivo obrigatório; tudo auditado) ───────────
CREATE OR REPLACE FUNCTION public.perm_exigir_admin(p_reason text)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Só o Administrador altera permissões' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(COALESCE(p_reason, ''))) < 5 THEN
    RAISE EXCEPTION 'Informe o motivo (mínimo 5 caracteres)' USING ERRCODE = '22023';
  END IF;
  RETURN auth.uid();
END;
$function$;

-- p_grants = {"pedidos": "vle", "estoque": ""}  ('' remove o acesso à tela)
CREATE OR REPLACE FUNCTION public.salvar_matriz_perfil(p_profile text, p_grants jsonb, p_reason text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor  uuid := public.perm_exigir_admin(p_reason);
  v_screen public.permission_screens%ROWTYPE;
  v_key    text;
  v_new    text;
  v_old    text;
  v_n      integer := 0;
BEGIN
  IF p_profile = 'admin' THEN
    RAISE EXCEPTION 'O perfil Administrador não é editável' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.permission_profiles WHERE key = p_profile) THEN
    RAISE EXCEPTION 'Perfil % não existe', p_profile USING ERRCODE = '22023';
  END IF;
  FOR v_key, v_new IN SELECT key, value FROM jsonb_each_text(COALESCE(p_grants, '{}'::jsonb)) LOOP
    SELECT * INTO v_screen FROM public.permission_screens WHERE screen_key = v_key;
    IF NOT FOUND THEN RAISE EXCEPTION 'Tela % não existe', v_key USING ERRCODE = '22023'; END IF;
    IF v_screen.admin_only AND v_new <> '' THEN RAISE EXCEPTION 'Tela % é só do Administrador', v_key USING ERRCODE = '22023'; END IF;
    IF v_new <> '' AND (v_new !~ '^v[lex$]*$' OR translate(v_new, v_screen.allowed_actions, '') <> '') THEN
      RAISE EXCEPTION 'Ações "%" inválidas para %', v_new, v_key USING ERRCODE = '22023';
    END IF;
    SELECT actions INTO v_old FROM public.permission_profile_grants WHERE profile_key = p_profile AND screen_key = v_key;
    IF COALESCE(v_old, '') = v_new THEN CONTINUE; END IF;
    IF v_new = '' THEN
      DELETE FROM public.permission_profile_grants WHERE profile_key = p_profile AND screen_key = v_key;
    ELSE
      INSERT INTO public.permission_profile_grants (profile_key, screen_key, actions, updated_at, updated_by)
      VALUES (p_profile, v_key, v_new, now(), v_actor)
      ON CONFLICT (profile_key, screen_key) DO UPDATE SET actions = EXCLUDED.actions, updated_at = now(), updated_by = v_actor;
    END IF;
    INSERT INTO public.permission_audit_log (actor, kind, target, before, after, reason)
    VALUES (v_actor, 'matriz', p_profile || '/' || v_key, to_jsonb(COALESCE(v_old, '')), to_jsonb(v_new), btrim(p_reason));
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END;
$function$;

-- Perfil + setores do usuário. Administrador continua vindo de user_roles
-- (fase 1): aqui só perfis não-admin. p_active=false suspende sem apagar.
CREATE OR REPLACE FUNCTION public.salvar_acesso_usuario(p_user uuid, p_profile text, p_sectors text[], p_active boolean, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor uuid := public.perm_exigir_admin(p_reason);
  v_prof  public.permission_profiles%ROWTYPE;
  v_bad   text[];
  v_old   jsonb;
BEGIN
  IF p_user = v_actor THEN
    RAISE EXCEPTION 'Você não pode alterar o próprio acesso' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_prof FROM public.permission_profiles WHERE key = p_profile;
  IF NOT FOUND OR p_profile = 'admin' THEN
    RAISE EXCEPTION 'Perfil inválido: %', p_profile USING ERRCODE = '22023';
  END IF;
  SELECT array_agg(s) INTO v_bad FROM unnest(COALESCE(p_sectors, '{}')) s
   WHERE s NOT IN (SELECT sector FROM public.sector_settings);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Setores inexistentes: %', array_to_string(v_bad, ', ') USING ERRCODE = '22023';
  END IF;
  IF v_prof.needs_sectors AND COALESCE(cardinality(p_sectors), 0) = 0 THEN
    RAISE EXCEPTION 'O perfil % exige ao menos um setor', v_prof.label USING ERRCODE = '22023';
  END IF;
  SELECT to_jsonb(ua) - 'updated_at' - 'updated_by' INTO v_old FROM public.user_access ua WHERE ua.user_id = p_user;
  INSERT INTO public.user_access (user_id, profile_key, sectors, active, updated_at, updated_by)
  VALUES (p_user, p_profile, COALESCE(p_sectors, '{}'), COALESCE(p_active, true), now(), v_actor)
  ON CONFLICT (user_id) DO UPDATE SET profile_key = EXCLUDED.profile_key, sectors = EXCLUDED.sectors,
    active = EXCLUDED.active, updated_at = now(), updated_by = v_actor;
  INSERT INTO public.permission_audit_log (actor, kind, target, before, after, reason)
  VALUES (v_actor, 'acesso', p_user::text, v_old,
          jsonb_build_object('profile_key', p_profile, 'sectors', COALESCE(p_sectors, '{}'), 'active', COALESCE(p_active, true)),
          btrim(p_reason));
END;
$function$;

CREATE OR REPLACE FUNCTION public.salvar_excecao_usuario(p_user uuid, p_screen text, p_allow text, p_deny text, p_reason text, p_expires_at timestamptz DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor uuid := public.perm_exigir_admin(p_reason);
  v_old   jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.permission_screens WHERE screen_key = p_screen AND NOT admin_only) THEN
    RAISE EXCEPTION 'Tela inválida: %', p_screen USING ERRCODE = '22023';
  END IF;
  SELECT jsonb_build_object('allow', allow, 'deny', deny, 'expires_at', expires_at) INTO v_old
    FROM public.permission_user_overrides WHERE user_id = p_user AND screen_key = p_screen;
  IF COALESCE(p_allow, '') = '' AND COALESCE(p_deny, '') = '' THEN
    DELETE FROM public.permission_user_overrides WHERE user_id = p_user AND screen_key = p_screen;
  ELSE
    INSERT INTO public.permission_user_overrides (user_id, screen_key, allow, deny, reason, expires_at, created_by)
    VALUES (p_user, p_screen, COALESCE(p_allow, ''), COALESCE(p_deny, ''), btrim(p_reason), p_expires_at, v_actor)
    ON CONFLICT (user_id, screen_key) DO UPDATE SET allow = EXCLUDED.allow, deny = EXCLUDED.deny,
      reason = EXCLUDED.reason, expires_at = EXCLUDED.expires_at, created_by = v_actor, created_at = now();
  END IF;
  INSERT INTO public.permission_audit_log (actor, kind, target, before, after, reason)
  VALUES (v_actor, 'excecao', p_user::text || '/' || p_screen, v_old,
          jsonb_build_object('allow', COALESCE(p_allow, ''), 'deny', COALESCE(p_deny, ''), 'expires_at', p_expires_at), btrim(p_reason));
END;
$function$;

-- Liga (ou desliga, p_user NULL) funcionário ↔ usuário. Quem edita Funcionários pode.
CREATE OR REPLACE FUNCTION public.vincular_funcionario_usuario(p_employee uuid, p_user uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_old uuid;
BEGIN
  IF NOT public.perm_can('funcionarios', 'e') THEN
    RAISE EXCEPTION 'Sem permissão para editar funcionários' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(COALESCE(p_reason, ''))) < 5 THEN
    RAISE EXCEPTION 'Informe o motivo (mínimo 5 caracteres)' USING ERRCODE = '22023';
  END IF;
  SELECT user_id INTO v_old FROM public.employees WHERE id = p_employee FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Funcionário não encontrado' USING ERRCODE = '22023'; END IF;
  UPDATE public.employees SET user_id = p_user, updated_at = now() WHERE id = p_employee;
  INSERT INTO public.permission_audit_log (actor, kind, target, before, after, reason)
  VALUES (auth.uid(), 'vinculo', p_employee::text, to_jsonb(v_old), to_jsonb(p_user), btrim(p_reason));
END;
$function$;

-- Diretório "Pessoas": funcionários + usuários casados, SÓ com indicadores
-- (tem CPF? tem PIX?) — nunca o valor. Quem não vê Funcionários recebe vazio.
CREATE OR REPLACE FUNCTION public.pessoas_diretorio()
RETURNS SETOF jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.perm_can('funcionarios', 'v') THEN
    RETURN;
  END IF;
  RETURN QUERY
  WITH u AS (
    SELECT p.id, p.full_name, p.email, au.last_sign_in_at,
           COALESCE((SELECT array_agg(r.role::text ORDER BY r.role::text) FROM public.user_roles r WHERE r.user_id = p.id), '{}') AS papeis
      FROM public.profiles p LEFT JOIN auth.users au ON au.id = p.id
  ), e AS (
    SELECT e.*,
           COALESCE(e.user_id,
             (SELECT u.id FROM u WHERE lower(split_part(u.full_name, ' ', 1)) = lower(split_part(e.name, ' ', 1))
                AND NOT EXISTS (SELECT 1 FROM public.employees e2 WHERE e2.user_id = u.id)
                AND (SELECT count(*) FROM public.employees e3 WHERE lower(split_part(e3.name, ' ', 1)) = lower(split_part(e.name, ' ', 1))) = 1
              LIMIT 1)) AS uid,
           CASE WHEN e.user_id IS NOT NULL THEN 'confirmado' END AS vinc
      FROM public.employees e
  )
  SELECT jsonb_build_object(
    'employee_id', e.id, 'user_id', u.id, 'nome', e.name, 'ativo', e.active,
    'setor', NULLIF(e.department, ''), 'setor_valido', EXISTS (SELECT 1 FROM public.sector_settings s WHERE s.sector = e.department) OR e.department IN ('Administrativo', 'Comercial', 'Estoque'),
    'cargo', NULLIF(e.role, ''), 'tipo_pagto', e.payment_type, 'admissao', e.admission_date, 'demissao', e.termination_date,
    'tem_cpf', COALESCE(e.cpf, '') <> '', 'tem_fone', COALESCE(NULLIF(e.phone, ''), NULLIF(e.whatsapp, '')) IS NOT NULL, 'tem_pix', COALESCE(e.pix_key, '') <> '',
    'tem_jornada', e.work_schedule_id IS NOT NULL, 'tem_id_relogio', COALESCE(e.external_id, '') <> '',
    'ponto_60d', (SELECT count(*) FROM public.time_records t WHERE t.employee_id = e.id AND t.record_date > current_date - 60),
    'email_mascarado', CASE WHEN u.email IS NOT NULL THEN left(u.email, 2) || '•••@' || split_part(u.email, '@', 2) END,
    'ultimo_acesso', u.last_sign_in_at, 'papeis', to_jsonb(COALESCE(u.papeis, '{}')),
    'perfil', CASE WHEN u.id IS NOT NULL THEN public.perm_profile(u.id) END,
    'setores', to_jsonb(CASE WHEN u.id IS NOT NULL THEN public.perm_user_sectors(u.id) ELSE '{}' END),
    'vinculo', CASE WHEN u.id IS NULL THEN NULL ELSE COALESCE(e.vinc, 'sugerido') END)
  FROM e LEFT JOIN u ON u.id = e.uid
  UNION ALL
  SELECT jsonb_build_object(
    'employee_id', NULL, 'user_id', u.id, 'nome', u.full_name, 'ativo', true, 'setor', NULL, 'setor_valido', true,
    'cargo', NULL, 'tipo_pagto', NULL, 'admissao', NULL, 'demissao', NULL,
    'tem_cpf', false, 'tem_fone', false, 'tem_pix', false, 'tem_jornada', false, 'tem_id_relogio', false, 'ponto_60d', 0,
    'email_mascarado', left(u.email, 2) || '•••@' || split_part(u.email, '@', 2),
    'ultimo_acesso', u.last_sign_in_at, 'papeis', to_jsonb(u.papeis), 'perfil', public.perm_profile(u.id),
    'setores', to_jsonb(public.perm_user_sectors(u.id)), 'vinculo', NULL)
  FROM u WHERE NOT EXISTS (SELECT 1 FROM e WHERE e.uid = u.id);
END;
$function$;

REVOKE ALL ON FUNCTION public.perm_profile(uuid), public.perm_user_sectors(uuid), public.perm_actions(uuid, text),
  public.perm_can(text, text), public.perm_can_see_field(text), public.minhas_permissoes(), public.perm_exigir_admin(text),
  public.salvar_matriz_perfil(text, jsonb, text), public.salvar_acesso_usuario(uuid, text, text[], boolean, text),
  public.salvar_excecao_usuario(uuid, text, text, text, text, timestamptz),
  public.vincular_funcionario_usuario(uuid, uuid, text), public.pessoas_diretorio() FROM PUBLIC, anon, authenticated;
-- perm_profile/perm_actions/perm_user_sectors recebem QUALQUER usuário: só o
-- dono das funções (via perm_can, minhas_permissoes, pessoas_diretorio) chama.
GRANT EXECUTE ON FUNCTION public.perm_profile(uuid), public.perm_user_sectors(uuid), public.perm_actions(uuid, text),
  public.perm_exigir_admin(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.perm_can(text, text), public.perm_can_see_field(text), public.minhas_permissoes(),
  public.salvar_matriz_perfil(text, jsonb, text), public.salvar_acesso_usuario(uuid, text, text[], boolean, text),
  public.salvar_excecao_usuario(uuid, text, text, text, text, timestamptz),
  public.vincular_funcionario_usuario(uuid, uuid, text), public.pessoas_diretorio() TO authenticated, service_role;
-- ─── 6) Proposta padrão (espelho de src/lib/permissionModel.ts) ──────────
INSERT INTO public.permission_profiles (key, label, short_label, description, legacy_roles, phone_mode, needs_sectors, sort) VALUES
  ('admin', 'Administrador', 'Admin', 'Tudo, inclusive valores, usuários e permissões.', ARRAY['admin']::text[], 'completo', false, 1),
  ('gerencia', 'Gerência', 'Gerência', 'Toca a fábrica: produção, estoque, compras e pedidos. Sem R$ por padrão.', ARRAY['gerente']::text[], 'completo', false, 2),
  ('comercial', 'Comercial', 'Comercial', 'Pedidos e clientes, com valor do pedido e preço de venda.', ARRAY['comercial']::text[], 'completo', false, 3),
  ('financeiro', 'Financeiro', 'Financ.', 'Contas, NF-e, compras e folha — vê os valores.', ARRAY['nfe_operator']::text[], 'completo', false, 4),
  ('administrativo', 'Administrativo / RH', 'Adm/RH', 'Cadastro de funcionários e ponto. Sem salários nem folha.', ARRAY['rh']::text[], 'completo', false, 5),
  ('encarregado', 'Encarregado de setor', 'Encarr.', 'Lança e corrige a produção dos seus setores; vê o ponto da equipe.', ARRAY['producao', 'almoxarifado']::text[], 'operacional', true, 6),
  ('operador', 'Operador de setor', 'Operador', 'Só lança a produção do próprio setor, pelo iPhone.', ARRAY[]::text[], 'operacional', true, 7),
  ('corte', 'Corte', 'Corte', 'Modo corte da Gestão nos setores de corte. Nada além disso.', ARRAY[]::text[], 'operacional', true, 8),
  ('consulta', 'Consulta', 'Consulta', 'Só olha: pedidos, fichas, produção e estoque. Sem R$.', ARRAY['consulta']::text[], 'completo', false, 9)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.permission_screens (screen_key, label, area, hint, allowed_actions, values_hint, by_sector, phone, admin_only, sort) VALUES
  ('painel', 'Painel e A fazer', 'Sistema', 'Tela inicial, avisos, busca', 'v', NULL, false, true, false, 1),
  ('pedidos', 'Pedidos de venda', 'Vendas', 'PV, itens, grade, faturamento, catálogo', 'vlex$', 'Valor do pedido e dos itens, comissão, frete', false, false, false, 2),
  ('cadastros', 'Clientes e fornecedores', 'Vendas', 'Clientes, grupos, fornecedores', 'vlex', NULL, false, false, false, 3),
  ('fichas', 'Fichas técnicas', 'Engenharia', 'Referências, BOM, cores, tiras, ateliê-cabedal', 'vlex$', 'Preço de venda da sandália, custo, margem', false, false, false, 4),
  ('gestao', 'Gestão da produção', 'Produção', 'Lançar, Fluxo, Quadro, Por setor', 'vlex', NULL, true, true, false, 5),
  ('taloes', 'Talões e OP', 'Produção', 'Gerar/imprimir talões, ordens de produção', 'vlex', NULL, true, true, false, 6),
  ('motor', 'Planejamento (Motor)', 'Produção', 'Plano, agenda, análises', 've', NULL, false, false, false, 7),
  ('atelie', 'Ateliê e prestadores', 'Produção', 'Na rua, OS, envio/retorno, saldo por prestador', 'vlex$', 'Tarifa e valor pago ao prestador', false, false, false, 8),
  ('estoque', 'Estoque', 'Suprimentos', 'Saldo, Entrada, Contagem, Ajuste, Histórico, Análises', 'vlex$', 'Custo de material', false, true, false, 9),
  ('solados', 'Solados e Injeção', 'Suprimentos', 'Saldo, solicitação de injeção, recebimento', 'vlex', NULL, false, true, false, 10),
  ('compras', 'Compras e OC', 'Suprimentos', 'Ordens de compra, itens, entrada de NF', 'vlex$', 'Valor da OC e preço de compra', false, false, false, 11),
  ('expedicao', 'Expedição e etiquetas', 'Saída e fiscal', 'Separação, etiquetas, conferência, saída', 'vlex', NULL, false, true, false, 12),
  ('fiscal', 'NF-e', 'Saída e fiscal', 'Emitir, cancelar, devolução', 'vlex$', 'Valores da nota', false, false, false, 13),
  ('financeiro', 'Financeiro', 'Financeiro', 'Contas a pagar/receber, fechamentos', 'vlex$', 'Títulos, fechamentos e saldos', false, false, false, 14),
  ('funcionarios', 'Funcionários', 'Pessoas', 'Cadastro, setor, jornada, acesso ao sistema', 'vlex$', 'Salário, diária, valor/par, PIX e CPF', false, false, false, 15),
  ('ponto', 'Ponto e horas', 'Pessoas', 'Relógio, correções, banco de horas, espelho', 'vlex', NULL, true, false, false, 16),
  ('folha', 'Folha e pagamentos', 'Pessoas', 'Folha, vales, pagamentos', 'vlex$', 'Tudo da folha', false, false, false, 17),
  ('usuarios', 'Usuários e permissões', 'Sistema', 'Perfis, acessos, histórico, configurações', 'vlex', NULL, false, false, true, 18)
ON CONFLICT (screen_key) DO NOTHING;

INSERT INTO public.permission_fields (field_key, screen_key, label, sort) VALUES
  ('pedido.valor', 'pedidos', 'Valor do pedido e dos itens', 1),
  ('pedido.comissao', 'pedidos', 'Comissão e frete', 2),
  ('ref.preco_venda', 'fichas', 'Preço de venda da sandália', 3),
  ('ref.custo', 'fichas', 'Custo, margem e cálculo', 4),
  ('atelie.tarifa', 'atelie', 'Tarifa e valor do prestador', 5),
  ('estoque.custo', 'estoque', 'Custo de material', 6),
  ('compras.valor_oc', 'compras', 'Valor da OC e preço de compra', 7),
  ('fiscal.valor', 'fiscal', 'Valores da NF-e', 8),
  ('fin.titulos', 'financeiro', 'Títulos, fechamentos e saldos', 9),
  ('rh.salario', 'funcionarios', 'Salário, diária, valor/par, PIX e CPF', 10),
  ('rh.folha', 'folha', 'Folha e pagamentos', 11)
ON CONFLICT (field_key) DO NOTHING;

-- Administrador não tem linhas: perm_actions devolve tudo para ele.
INSERT INTO public.permission_profile_grants (profile_key, screen_key, actions) VALUES
  ('gerencia', 'painel', 'v'),
  ('gerencia', 'pedidos', 'vle'),
  ('gerencia', 'cadastros', 'vle'),
  ('gerencia', 'fichas', 'vle'),
  ('gerencia', 'gestao', 'vlex'),
  ('gerencia', 'taloes', 'vlex'),
  ('gerencia', 'motor', 've'),
  ('gerencia', 'atelie', 'vle'),
  ('gerencia', 'estoque', 'vlex'),
  ('gerencia', 'solados', 'vlex'),
  ('gerencia', 'compras', 'vle'),
  ('gerencia', 'expedicao', 'vle'),
  ('gerencia', 'ponto', 'v'),
  ('gerencia', 'funcionarios', 'v'),
  ('comercial', 'painel', 'v'),
  ('comercial', 'pedidos', 'vle$'),
  ('comercial', 'cadastros', 'vle'),
  ('comercial', 'fichas', 'v$'),
  ('comercial', 'estoque', 'v'),
  ('comercial', 'expedicao', 'v'),
  ('comercial', 'taloes', 'v'),
  ('financeiro', 'painel', 'v'),
  ('financeiro', 'pedidos', 'v$'),
  ('financeiro', 'cadastros', 'vle'),
  ('financeiro', 'fichas', 'v'),
  ('financeiro', 'atelie', 'v$'),
  ('financeiro', 'estoque', 'v$'),
  ('financeiro', 'compras', 'vle$'),
  ('financeiro', 'fiscal', 'vlex$'),
  ('financeiro', 'financeiro', 'vlex$'),
  ('financeiro', 'funcionarios', 'v$'),
  ('financeiro', 'folha', 'vle$'),
  ('administrativo', 'painel', 'v'),
  ('administrativo', 'funcionarios', 'vle'),
  ('administrativo', 'ponto', 'vlex'),
  ('administrativo', 'cadastros', 'v'),
  ('administrativo', 'expedicao', 'v'),
  ('encarregado', 'painel', 'v'),
  ('encarregado', 'gestao', 'vle'),
  ('encarregado', 'taloes', 'vl'),
  ('encarregado', 'estoque', 'vl'),
  ('encarregado', 'solados', 'vl'),
  ('encarregado', 'expedicao', 'v'),
  ('encarregado', 'fichas', 'v'),
  ('encarregado', 'ponto', 'v'),
  ('operador', 'painel', 'v'),
  ('operador', 'gestao', 'vl'),
  ('operador', 'taloes', 'v'),
  ('corte', 'gestao', 'vl'),
  ('consulta', 'painel', 'v'),
  ('consulta', 'pedidos', 'v'),
  ('consulta', 'fichas', 'v'),
  ('consulta', 'gestao', 'v'),
  ('consulta', 'taloes', 'v'),
  ('consulta', 'motor', 'v'),
  ('consulta', 'estoque', 'v'),
  ('consulta', 'solados', 'v'),
  ('consulta', 'compras', 'v'),
  ('consulta', 'expedicao', 'v')
ON CONFLICT (profile_key, screen_key) DO NOTHING;


-- ─── 7) Views mascaradas ────────────────────────────────────────────────────
-- CREATE VIEW … WITH (security_invoker = true): a RLS da tabela-base continua
-- valendo para quem consulta. Colunas de valor viram
--   CASE WHEN (SELECT perm_can_see_field('<campo>')) THEN col END
-- (o SELECT escalar avalia uma vez por consulta, não por linha).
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
                THEN format('CASE WHEN (SELECT public.perm_can_see_field(%L)) THEN t.%I ELSE NULL END AS %I',
                            p_masks ->> c.column_name, c.column_name, c.column_name)
                ELSE format('t.%I', c.column_name) END,
           ', ' ORDER BY c.ordinal_position)
    INTO v_cols
    FROM information_schema.columns c
   WHERE c.table_schema = 'public' AND c.table_name = p_table;
  EXECUTE format('DROP VIEW IF EXISTS public.%I', p_view);
  EXECUTE format('CREATE VIEW public.%I WITH (security_invoker = true) AS SELECT %s FROM public.%I t', p_view, v_cols, p_table);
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
SELECT public.perm_criar_view_mascarada('employees', 'v_employees_mascarado',
  '{"salary":"rh.salario","pix_key":"rh.salario","pix_type":"rh.salario","cpf":"rh.salario","hourly_rate":"rh.salario","daily_rate":"rh.salario","overtime_hourly_rate":"rh.salario","overtime_holiday_hourly_rate":"rh.salario","he_normal_rate":"rh.salario","he_sunday_holiday_rate":"rh.salario","health_plan_value":"rh.salario","valor_par_medio":"rh.salario","valor_par_dificil":"rh.salario"}'::jsonb);

-- ─── 8) Bloqueio do Operador de corte nas tabelas novas ────────────────────
SELECT public.aplicar_bloqueio_operador_corte();
