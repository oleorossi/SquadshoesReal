-- Histórico de lançamentos (só administrador) + perfil "Operador de corte".
--
-- 1) Cada apontamento passa a carregar o LOTE do lançamento (um toque em
--    "Confirmar e lançar" = um lote, mesmo que vire vários talões/setores),
--    a ORIGEM (fichas / numero / navalha / setor / desfazer / estorno_admin)
--    e, nos estornos, QUAL lote foi estornado. Apontamentos antigos ficam
--    como estão (sem lote = cada linha é o próprio lançamento).
-- 2) Operador de corte = usuário com linha ativa em production_operator_scopes.
--    O banco só deixa ele lançar por talão, nos setores liberados, e desfazer
--    apenas o PRÓPRIO último lançamento. Administrador nunca é restringido.
-- 3) Histórico e estorno pelo histórico: RPCs SECURITY DEFINER que exigem admin.
--
-- Não altera apontar_talao nem os commands canônicos. Não grava dado nenhum.

-- 1) Colunas do lançamento -------------------------------------------------
ALTER TABLE public.production_pointings
  ADD COLUMN IF NOT EXISTS launch_batch_id uuid,
  ADD COLUMN IF NOT EXISTS launch_origin text,
  ADD COLUMN IF NOT EXISTS reverses_batch_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'production_pointings_launch_origin_chk') THEN
    ALTER TABLE public.production_pointings
      ADD CONSTRAINT production_pointings_launch_origin_chk
      CHECK (launch_origin IS NULL OR launch_origin IN
        ('fichas', 'numero', 'navalha', 'setor', 'desfazer', 'estorno_admin'));
  END IF;
END $$;

COMMENT ON COLUMN public.production_pointings.launch_batch_id IS
  'Lote do lançamento (um "Confirmar e lançar"). NULL = apontamento antigo.';
COMMENT ON COLUMN public.production_pointings.launch_origin IS
  'Como foi lançado: fichas, numero, navalha, setor, desfazer, estorno_admin.';
COMMENT ON COLUMN public.production_pointings.reverses_batch_id IS
  'Estorno: lote estornado (ou o id do apontamento, para os antigos sem lote).';

CREATE INDEX IF NOT EXISTS production_pointings_launch_batch_idx
  ON public.production_pointings (launch_batch_id) WHERE launch_batch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS production_pointings_reverses_batch_idx
  ON public.production_pointings (reverses_batch_id) WHERE reverses_batch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS production_pointings_created_by_at_idx
  ON public.production_pointings (created_by, created_at DESC);

-- 2) Perfil Operador de corte ---------------------------------------------
CREATE TABLE IF NOT EXISTS public.production_operator_scopes (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  sectors text[] NOT NULL CHECK (cardinality(sectors) > 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
COMMENT ON TABLE public.production_operator_scopes IS
  'Operador de corte: usuário que só vê/lança o Modo corte nos setores listados. Admin é ignorado.';

ALTER TABLE public.production_operator_scopes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS operator_scopes_select ON public.production_operator_scopes;
CREATE POLICY operator_scopes_select ON public.production_operator_scopes
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.has_role((SELECT auth.uid()), 'admin'::public.app_role));
REVOKE ALL ON public.production_operator_scopes FROM anon, authenticated;
GRANT SELECT ON public.production_operator_scopes TO authenticated;
GRANT ALL ON public.production_operator_scopes TO service_role;

-- Setores liberados do operador (NULL = não é operador, ou é admin).
CREATE OR REPLACE FUNCTION public.operator_scope_sectors(p_user_id uuid)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.sectors
    FROM public.production_operator_scopes s
   WHERE s.user_id = p_user_id
     AND s.active
     AND NOT public.has_role(p_user_id, 'admin'::public.app_role);
$$;
REVOKE ALL ON FUNCTION public.operator_scope_sectors(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.operator_scope_sectors(uuid) TO service_role;

-- 3) Trigger: grava o lote/origem e trava o operador -----------------------
-- Roda depois de trg_ab_capture_pointing_lot (ordem alfabética), quando
-- order_lot_id já foi preenchido.
CREATE OR REPLACE FUNCTION public.tg_pointing_launch_meta_scope()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_raw text;
  v_meta jsonb;
  v_uid uuid := auth.uid();
  v_scope text[];
  v_last uuid;
  v_owner uuid;
  v_net integer;
BEGIN
  v_raw := current_setting('app.pointing_meta', true);
  IF v_raw IS NOT NULL AND btrim(v_raw) <> '' THEN
    v_meta := v_raw::jsonb;
    IF NEW.order_lot_id IS NOT NULL AND (v_meta ->> 'lot_id')::uuid = NEW.order_lot_id THEN
      NEW.launch_batch_id := (v_meta ->> 'batch_id')::uuid;
      NEW.launch_origin := NULLIF(v_meta ->> 'origin', '');
      NEW.reverses_batch_id := (v_meta ->> 'reverses_batch_id')::uuid;
      PERFORM pg_catalog.set_config('app.pointing_meta', '', true);
    END IF;
  END IF;

  -- Sem sessão (migrations, jobs) não há operador a travar.
  IF v_uid IS NULL THEN RETURN NEW; END IF;

  IF NEW.launch_origin = 'estorno_admin'
     AND NOT public.has_role(v_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Só administrador estorna pelo histórico.' USING ERRCODE = '42501';
  END IF;

  -- Estorno de lote de outra pessoa: só admin.
  IF NEW.reverses_batch_id IS NOT NULL AND NOT public.has_role(v_uid, 'admin'::public.app_role) THEN
    SELECT pp.created_by INTO v_owner FROM public.production_pointings pp
     WHERE COALESCE(pp.launch_batch_id, pp.id) = NEW.reverses_batch_id AND pp.quantity > 0
     ORDER BY pp.created_at LIMIT 1;
    IF v_owner IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Você só pode desfazer um lançamento seu.' USING ERRCODE = '42501';
    END IF;
  END IF;

  v_scope := public.operator_scope_sectors(v_uid);
  IF v_scope IS NULL THEN RETURN NEW; END IF;

  -- Daqui pra baixo: Operador de corte.
  IF NEW.order_lot_id IS NULL THEN
    RAISE EXCEPTION 'Operador de corte lança só pelo Modo corte (por talão).' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM unnest(v_scope) s
                  WHERE public.canonical_stage_name(s) = public.canonical_stage_name(NEW.stage_name)) THEN
    RAISE EXCEPTION 'O setor % não está liberado para você.', NEW.stage_name USING ERRCODE = '42501';
  END IF;

  IF COALESCE(NEW.quantity, 0) < 0 THEN
    IF NEW.launch_origin IS DISTINCT FROM 'desfazer' OR NEW.reverses_batch_id IS NULL THEN
      RAISE EXCEPTION 'Operador de corte só pode desfazer o próprio último lançamento.' USING ERRCODE = '42501';
    END IF;
    SELECT pp.launch_batch_id INTO v_last FROM public.production_pointings pp
     WHERE pp.created_by = v_uid AND pp.quantity > 0 AND pp.launch_batch_id IS NOT NULL
     ORDER BY pp.created_at DESC LIMIT 1;
    IF v_last IS DISTINCT FROM NEW.reverses_batch_id THEN
      RAISE EXCEPTION 'Só dá para desfazer o seu último lançamento. Peça ao administrador para estornar este.'
        USING ERRCODE = '42501';
    END IF;
    -- Não desfaz mais do que o lote lançou neste talão/setor.
    SELECT COALESCE(SUM(pp.quantity), 0) INTO v_net FROM public.production_pointings pp
     WHERE pp.order_lot_id = NEW.order_lot_id
       AND public.canonical_stage_name(pp.stage_name) = public.canonical_stage_name(NEW.stage_name)
       AND (pp.launch_batch_id = NEW.reverses_batch_id OR pp.reverses_batch_id = NEW.reverses_batch_id);
    IF v_net + NEW.quantity < 0 THEN
      RAISE EXCEPTION 'Este lançamento já foi desfeito.' USING ERRCODE = '22023';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.tg_pointing_launch_meta_scope() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_ac_pointing_launch_meta_scope ON public.production_pointings;
CREATE TRIGGER trg_ac_pointing_launch_meta_scope
  BEFORE INSERT ON public.production_pointings
  FOR EACH ROW EXECUTE FUNCTION public.tg_pointing_launch_meta_scope();

-- 4) Lançamento por talão com lote/origem (embrulha apontar_talao) ---------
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
  BEGIN
    v_result := public.apontar_talao(p_lot_id, p_stage_name, p_sizes, p_client_request_id,
                                     NULL, NULL, p_confirmed_warnings);
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_catalog.set_config('app.pointing_meta', '', true);
    RAISE;
  END;
  PERFORM pg_catalog.set_config('app.pointing_meta', '', true);
  RETURN v_result || jsonb_build_object('batch_id', p_batch_id);
END;
$$;
REVOKE ALL ON FUNCTION public.apontar_talao_registrado(uuid, text, jsonb, uuid, uuid, text, uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apontar_talao_registrado(uuid, text, jsonb, uuid, uuid, text, uuid, text[]) TO authenticated, service_role;

-- 5) Meu último lançamento (para o Desfazer sobreviver a recarregar a tela) -
CREATE OR REPLACE FUNCTION public.meu_ultimo_lancamento()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH ult AS (
    SELECT pp.launch_batch_id AS b, pp.created_at, pp.launch_origin
      FROM public.production_pointings pp
     WHERE pp.created_by = auth.uid() AND pp.quantity > 0 AND pp.launch_batch_id IS NOT NULL
       AND pp.launch_origin IS DISTINCT FROM 'estorno_admin'
     ORDER BY pp.created_at DESC LIMIT 1
  ), linhas AS (
    SELECT pp.order_lot_id, public.canonical_stage_name(pp.stage_name) AS setor, e.key AS k,
           SUM((e.value)::integer) AS q
      FROM ult
      JOIN public.production_pointings pp
        ON pp.launch_batch_id = ult.b OR pp.reverses_batch_id = ult.b
      CROSS JOIN LATERAL jsonb_each_text(COALESCE(pp.lot_size_breakdown, '{}'::jsonb)) e
     WHERE pp.order_lot_id IS NOT NULL
     GROUP BY 1, 2, 3
  ), itens AS (
    SELECT l.order_lot_id, l.setor, jsonb_object_agg(l.k, l.q) FILTER (WHERE l.q > 0) AS sizes
      FROM linhas l GROUP BY 1, 2
  )
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM itens WHERE sizes IS NOT NULL) THEN NULL ELSE
    jsonb_build_object(
      'batch_id', (SELECT b FROM ult),
      'created_at', (SELECT created_at FROM ult),
      'origin', (SELECT launch_origin FROM ult),
      'itens', (SELECT jsonb_agg(jsonb_build_object(
                  'lot_id', i.order_lot_id, 'setor', i.setor, 'sizes', i.sizes,
                  'op', o.order_number, 'n', ol.lot_number, 'ref', ts.name, 'color', o.color))
                  FROM itens i
                  JOIN public.order_lots ol ON ol.id = i.order_lot_id
                  JOIN public.orders o ON o.id = ol.order_id
                  LEFT JOIN public.technical_sheets ts ON ts.id = o.reference_id
                 WHERE i.sizes IS NOT NULL))
  END
  WHERE auth.uid() IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.meu_ultimo_lancamento() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.meu_ultimo_lancamento() TO authenticated, service_role;

-- 6) Histórico (só admin) ---------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_historico_lancamentos(
  p_desde timestamptz,
  p_ate timestamptz,
  p_user_id uuid DEFAULT NULL,
  p_setor text DEFAULT NULL,
  p_busca text DEFAULT NULL,
  p_limite integer DEFAULT 500
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_busca text := NULLIF(btrim(COALESCE(p_busca, '')), '');
  v_lim integer := LEAST(GREATEST(COALESCE(p_limite, 500), 1), 2000);
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Histórico de lançamentos: só administrador.' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'rows', COALESCE((
      SELECT jsonb_agg(r ORDER BY (r ->> 'created_at') DESC)
        FROM (
          SELECT jsonb_build_object(
                   'id', pp.id,
                   'batch_key', COALESCE(pp.launch_batch_id, pp.id),
                   'launch_batch_id', pp.launch_batch_id,
                   'origin', pp.launch_origin,
                   'reverses_batch_id', pp.reverses_batch_id,
                   'created_at', pp.created_at,
                   'user_id', pp.created_by,
                   'user_name', COALESCE(NULLIF(btrim(pr.full_name), ''), pr.email),
                   'user_roles', (SELECT COALESCE(jsonb_agg(ur.role::text ORDER BY ur.role::text), '[]'::jsonb)
                                    FROM public.user_roles ur WHERE ur.user_id = pp.created_by),
                   'operator_sectors', to_jsonb(public.operator_scope_sectors(pp.created_by)),
                   'stage', pp.stage_name,
                   'quantity', pp.quantity,
                   'sizes', COALESCE(pp.lot_size_breakdown, pp.size_breakdown),
                   'note', pp.note,
                   'order_id', pp.order_id,
                   'op', o.order_number,
                   'pv', so.order_number,
                   'ref', ts.name,
                   'color', o.color,
                   'lot_id', pp.order_lot_id,
                   'lot_n', ol.lot_number,
                   'reversed', EXISTS (SELECT 1 FROM public.production_pointings x
                                        WHERE x.reverses_batch_id = COALESCE(pp.launch_batch_id, pp.id))
                 ) AS r
            FROM public.production_pointings pp
            LEFT JOIN public.profiles pr ON pr.id = pp.created_by
            LEFT JOIN public.orders o ON o.id = pp.order_id
            LEFT JOIN public.sale_orders so ON so.id = o.sale_order_id
            LEFT JOIN public.technical_sheets ts ON ts.id = o.reference_id
            LEFT JOIN public.order_lots ol ON ol.id = pp.order_lot_id
           WHERE pp.created_at >= COALESCE(p_desde, now() - interval '7 days')
             AND pp.created_at < COALESCE(p_ate, now() + interval '1 day')
             AND (p_user_id IS NULL OR pp.created_by = p_user_id)
             AND (p_setor IS NULL OR public.canonical_stage_name(pp.stage_name) = public.canonical_stage_name(p_setor))
             AND (v_busca IS NULL OR concat_ws(' ', o.order_number, so.order_number, ts.name, o.color,
                                               so.client_name, pp.note) ILIKE '%' || v_busca || '%')
           ORDER BY pp.created_at DESC
           LIMIT v_lim
        ) q), '[]'::jsonb),
    'users', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', COALESCE(NULLIF(btrim(p.full_name), ''), p.email))
                       ORDER BY COALESCE(NULLIF(btrim(p.full_name), ''), p.email))
        FROM public.profiles p
       WHERE EXISTS (SELECT 1 FROM public.production_pointings x WHERE x.created_by = p.id)), '[]'::jsonb),
    'limit', v_lim
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_historico_lancamentos(timestamptz, timestamptz, uuid, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_historico_lancamentos(timestamptz, timestamptz, uuid, text, text, integer) TO authenticated, service_role;

-- 7) Estorno de um lançamento pelo histórico (só admin) --------------------
CREATE OR REPLACE FUNCTION public.estornar_lancamento_admin(
  p_batch_key uuid,
  p_client_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_new_batch uuid;
  r record;
  v_res jsonb;
  v_itens integer := 0;
  v_pares integer := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Só administrador estorna pelo histórico.' USING ERRCODE = '42501';
  END IF;
  IF p_batch_key IS NULL OR p_client_request_id IS NULL THEN
    RAISE EXCEPTION 'Lançamento e client_request_id são obrigatórios' USING ERRCODE = '22004';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.production_pointings pp
                  WHERE COALESCE(pp.launch_batch_id, pp.id) = p_batch_key AND pp.quantity > 0) THEN
    RAISE EXCEPTION 'Lançamento não encontrado (ou já é um estorno).' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.production_pointings pp
              WHERE COALESCE(pp.launch_batch_id, pp.id) = p_batch_key AND pp.quantity > 0
                AND pp.order_lot_id IS NULL) THEN
    RAISE EXCEPTION 'Este lançamento foi feito direto na OP (sem talão). Estorne pela tela da OP.'
      USING ERRCODE = '22023';
  END IF;

  v_new_batch := md5('estorno:' || p_client_request_id::text)::uuid;

  FOR r IN
    WITH linhas AS (
      SELECT pp.order_lot_id, public.canonical_stage_name(pp.stage_name) AS setor, e.key AS k,
             SUM((e.value)::integer) AS q
        FROM public.production_pointings pp
        CROSS JOIN LATERAL jsonb_each_text(COALESCE(pp.lot_size_breakdown, '{}'::jsonb)) e
       WHERE pp.order_lot_id IS NOT NULL
         AND (COALESCE(pp.launch_batch_id, pp.id) = p_batch_key AND pp.quantity > 0
              OR pp.reverses_batch_id = p_batch_key)
       GROUP BY 1, 2, 3
    )
    SELECT l.order_lot_id, l.setor,
           jsonb_object_agg(l.k, -l.q) FILTER (WHERE l.q > 0) AS neg,
           SUM(l.q) FILTER (WHERE l.q > 0) AS pares
      FROM linhas l
     GROUP BY 1, 2
    HAVING SUM(l.q) FILTER (WHERE l.q > 0) > 0
     ORDER BY 1, 2
  LOOP
    v_res := public.apontar_talao_registrado(
      r.order_lot_id, r.setor, r.neg,
      md5(p_client_request_id::text || ':' || r.order_lot_id::text || ':' || r.setor)::uuid,
      v_new_batch, 'estorno_admin', p_batch_key, NULL);
    IF COALESCE((v_res ->> 'needs_confirmation')::boolean, false) THEN
      RAISE EXCEPTION 'O estorno pediu confirmação: %', v_res -> 'warnings' USING ERRCODE = '22023';
    END IF;
    v_itens := v_itens + 1;
    v_pares := v_pares + r.pares;
  END LOOP;

  IF v_itens = 0 THEN
    RAISE EXCEPTION 'Este lançamento já foi estornado.' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('success', true, 'batch_id', v_new_batch, 'itens', v_itens, 'pares', v_pares);
END;
$$;
REVOKE ALL ON FUNCTION public.estornar_lancamento_admin(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.estornar_lancamento_admin(uuid, uuid) TO authenticated, service_role;

-- 8) Administração dos operadores de corte (só admin) ----------------------
CREATE OR REPLACE FUNCTION public.get_operadores_corte()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Só administrador.' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
             'user_id', p.id,
             'name', COALESCE(NULLIF(btrim(p.full_name), ''), p.email),
             'email', p.email,
             'approved', p.approved,
             'roles', (SELECT COALESCE(jsonb_agg(ur.role::text ORDER BY ur.role::text), '[]'::jsonb)
                         FROM public.user_roles ur WHERE ur.user_id = p.id),
             'is_admin', public.has_role(p.id, 'admin'::public.app_role),
             'sectors', to_jsonb(s.sectors),
             'active', COALESCE(s.active, false),
             'updated_at', s.updated_at)
           ORDER BY COALESCE(NULLIF(btrim(p.full_name), ''), p.email))
      FROM public.profiles p
      LEFT JOIN public.production_operator_scopes s ON s.user_id = p.id), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.get_operadores_corte() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_operadores_corte() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.definir_operador_corte(
  p_user_id uuid,
  p_setores text[],
  p_ativo boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_setores text[];
  v_bad text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Só administrador.' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
    RAISE EXCEPTION 'Usuário não encontrado.' USING ERRCODE = 'P0002';
  END IF;
  IF COALESCE(p_ativo, false) AND public.has_role(p_user_id, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Administrador não vira operador de corte (vê tudo).' USING ERRCODE = '22023';
  END IF;

  SELECT array_agg(DISTINCT public.canonical_stage_name(btrim(s)) ORDER BY public.canonical_stage_name(btrim(s)))
    INTO v_setores
    FROM unnest(COALESCE(p_setores, ARRAY[]::text[])) s
   WHERE btrim(s) <> '';

  IF COALESCE(p_ativo, false) THEN
    IF COALESCE(cardinality(v_setores), 0) = 0 THEN
      RAISE EXCEPTION 'Marque ao menos um setor.' USING ERRCODE = '22023';
    END IF;
    SELECT x INTO v_bad FROM unnest(v_setores) x
     WHERE NOT EXISTS (SELECT 1 FROM public.sector_settings ss
                        WHERE public.canonical_stage_name(ss.sector) = x)
     LIMIT 1;
    IF v_bad IS NOT NULL THEN
      RAISE EXCEPTION 'Setor desconhecido: %', v_bad USING ERRCODE = '22023';
    END IF;
  END IF;

  IF NOT COALESCE(p_ativo, false) AND COALESCE(cardinality(v_setores), 0) = 0 THEN
    UPDATE public.production_operator_scopes
       SET active = false, updated_at = now(), updated_by = auth.uid()
     WHERE user_id = p_user_id;
  ELSE
    INSERT INTO public.production_operator_scopes AS t (user_id, sectors, active, updated_by)
    VALUES (p_user_id, v_setores, COALESCE(p_ativo, false), auth.uid())
    ON CONFLICT (user_id) DO UPDATE
      SET sectors = EXCLUDED.sectors, active = EXCLUDED.active,
          updated_at = now(), updated_by = auth.uid();
  END IF;

  RETURN jsonb_build_object('user_id', p_user_id, 'sectors', to_jsonb(v_setores), 'active', COALESCE(p_ativo, false));
END;
$$;
REVOKE ALL ON FUNCTION public.definir_operador_corte(uuid, text[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.definir_operador_corte(uuid, text[], boolean) TO authenticated, service_role;

COMMENT ON FUNCTION public.apontar_talao_registrado(uuid, text, jsonb, uuid, uuid, text, uuid, text[]) IS
  'apontar_talao + lote/origem do lançamento (histórico) e trava do Operador de corte.';
COMMENT ON FUNCTION public.get_historico_lancamentos(timestamptz, timestamptz, uuid, text, text, integer) IS
  'Histórico de lançamentos (apontamentos e estornos) com usuário e papel. Só administrador.';
