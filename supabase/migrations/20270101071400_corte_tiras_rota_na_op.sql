-- Corte de Tiras na rota da OP.
--
-- A tela Engenharia → Corte de Tiras grava só requires_corte_tiras
-- (set_corte_tiras_config). O gatilho tg_normalize_production_sectors só
-- disparava em UPDATE OF production_sectors, então a flag nunca entrava na
-- rota da ficha. promote_sale_order_item / resync / o rewrite de rota vazia
-- leem production_sectors: OP nova da referência marcada nascia SEM a etapa.
-- add_corte_tiras_stage_to_open_ops só cobre OPs já abertas na hora da marca.
--
-- Concreto: dono marca a ficha na tela nova → aprova um PV depois → a OP
-- não passa na máquina de tiras e pode finalizar sem aquele setor.
--
-- Esta migration: (1) o gatilho também dispara na flag; (2) rota vazia com
-- a flag ligada persiste o fallback do motor + Corte de Tiras (não inventa
-- uma rota só com esse setor); (3) promote honra a flag mesmo se a lista
-- ainda não tiver o nome; (4) backfill das fichas já marcadas hoje.

CREATE OR REPLACE FUNCTION public.with_corte_tiras_if_required(
  p_sectors text[],
  p_sheet_id uuid
)
RETURNS text[]
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $$
  SELECT CASE
    WHEN p_sheet_id IS NULL THEN p_sectors
    WHEN NOT COALESCE(
           (SELECT ts.requires_corte_tiras
              FROM public.technical_sheets ts
             WHERE ts.id = p_sheet_id),
           false
         ) THEN p_sectors
    WHEN EXISTS (
      SELECT 1
        FROM unnest(COALESCE(p_sectors, ARRAY[]::text[])) s
       WHERE public.canonical_stage_name(s) = 'Corte de Tiras'
    ) THEN p_sectors
    ELSE COALESCE(p_sectors, ARRAY[]::text[]) || ARRAY['Corte de Tiras']
  END;
$$;

COMMENT ON FUNCTION public.with_corte_tiras_if_required(text[], uuid) IS
  'Se a ficha exige Corte de Tiras e a rota ainda não tem o setor, acrescenta. Usado no promote e no gatilho da ficha.';

REVOKE ALL ON FUNCTION public.with_corte_tiras_if_required(text[], uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.with_corte_tiras_if_required(text[], uuid)
  TO authenticated, service_role;

-- Fallback do motor (promote / rewrite de rota vazia), em grafia canônica,
-- mais Corte de Tiras. Não inclui Corte Cabedal: o fallback vivo também não.
CREATE OR REPLACE FUNCTION public.default_route_with_corte_tiras()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT ARRAY[
    'Palmilha · Fibra', 'Palmilha · Forração', 'Corte de Tiras',
    'Acabamento Palmilha', 'Costura Cabedal', 'Aviamento', 'Silk', 'Colagem',
    'Montagem', 'Solagem', 'Acabamento', 'Expedição'
  ];
$$;

REVOKE ALL ON FUNCTION public.default_route_with_corte_tiras() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.default_route_with_corte_tiras()
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tg_normalize_production_sectors()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_canonical text[] := ARRAY[
    'Palmilha · Fibra', 'Palmilha · Forração', 'Corte Cabedal', 'Corte de Tiras',
    'Acabamento Palmilha', 'Costura Cabedal', 'Aviamento', 'Silk', 'Colagem',
    'Montagem', 'Solagem', 'Acabamento', 'Expedição'
  ];
  v_input text[];
  v_normalized text[];
  v_clean jsonb;
BEGIN
  SELECT array_agg(value) INTO v_input
    FROM jsonb_array_elements_text(
      CASE
        WHEN NEW.production_sectors IS NOT NULL
         AND jsonb_typeof(NEW.production_sectors) = 'array'
        THEN NEW.production_sectors
        ELSE '[]'::jsonb
      END
    );

  -- Lista vazia = roteiro padrão. Com a flag, persiste o padrão + o setor
  -- para o promote/resync não nascerem sem Corte de Tiras.
  IF v_input IS NULL THEN
    IF COALESCE(NEW.requires_corte_tiras, false) THEN
      v_normalized := public.default_route_with_corte_tiras();
      SELECT COALESCE(jsonb_agg(to_jsonb(s)), '[]'::jsonb)
        INTO v_clean FROM unnest(v_normalized) AS s;
      NEW.production_sectors := v_clean;
    END IF;
    RETURN NEW;
  END IF;

  SELECT array_agg(c ORDER BY array_position(v_canonical, c))
    INTO v_normalized
    FROM (
      SELECT DISTINCT CASE
        WHEN x IN ('Corte', 'Corte Palmilha', 'Corte Fibra', 'Palmilha · Fibra') THEN 'Palmilha · Fibra'
        WHEN x IN ('Forração', 'Corte Forracao', 'Corte Forração', 'Palmilha · Forração') THEN 'Palmilha · Forração'
        WHEN x = 'Mesa' THEN 'Aviamento'
        WHEN x IN ('Costura', 'Costura Palmilha') THEN 'Acabamento Palmilha'
        ELSE public.canonical_stage_name(x)
      END AS c
      FROM unnest(v_input) AS x
    ) sub
   WHERE c = ANY (v_canonical);

  IF v_normalized IS NOT NULL AND array_length(v_normalized, 1) > 0 THEN
    IF COALESCE(NEW.requires_corte_tiras, false) THEN
      IF NOT ('Corte de Tiras' = ANY (v_normalized)) THEN
        v_normalized := v_normalized || ARRAY['Corte de Tiras'];
        SELECT array_agg(c ORDER BY array_position(v_canonical, c))
          INTO v_normalized
          FROM unnest(v_normalized) AS c;
      END IF;
    ELSE
      v_normalized := array_remove(v_normalized, 'Corte de Tiras');
    END IF;
  END IF;

  IF v_normalized IS NOT NULL AND array_length(v_normalized, 1) > 0
     AND NOT ('Expedição' = ANY (v_normalized)) THEN
    v_normalized := v_normalized || ARRAY['Expedição'];
  END IF;
  SELECT COALESCE(jsonb_agg(to_jsonb(s)), '[]'::jsonb)
    INTO v_clean FROM unnest(COALESCE(v_normalized, ARRAY[]::text[])) AS s;
  NEW.production_sectors := v_clean;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_normalize_production_sectors ON public.technical_sheets;
CREATE TRIGGER trg_normalize_production_sectors
  BEFORE INSERT OR UPDATE OF production_sectors, requires_corte_tiras
  ON public.technical_sheets
  FOR EACH ROW EXECUTE FUNCTION public.tg_normalize_production_sectors();

-- Promote: mesmo se a lista da ficha ainda não tiver o nome, a OP nasce com a etapa.
DO $patch_promote$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    'public.promote_sale_order_item(uuid, text, text, date, boolean, text)'::regprocedure
  ) INTO v_def;
  IF v_def IS NULL THEN
    RAISE EXCEPTION 'promote_sale_order_item não encontrada';
  END IF;
  IF strpos(v_def, 'with_corte_tiras_if_required') > 0 THEN
    RETURN;
  END IF;

  v_old := $old$  SELECT ARRAY_AGG(public.canonical_stage_name(s.name) ORDER BY s.idx)
    INTO v_sectors
    FROM unnest(v_sectors) WITH ORDINALITY AS s(name, idx);

  -- Espelha opStageOrder(name, idx) do TS: 99 (desconhecido) cai pro índice.
  INSERT INTO public.order_stages$old$;

  v_new := $new$  SELECT ARRAY_AGG(public.canonical_stage_name(s.name) ORDER BY s.idx)
    INTO v_sectors
    FROM unnest(v_sectors) WITH ORDINALITY AS s(name, idx);

  v_sectors := public.with_corte_tiras_if_required(v_sectors, v_item.reference_id);

  -- Espelha opStageOrder(name, idx) do TS: 99 (desconhecido) cai pro índice.
  INSERT INTO public.order_stages$new$;

  IF strpos(v_def, v_old) = 0 THEN
    RAISE EXCEPTION 'Âncora promote_sale_order_item (canonical_stage_name → order_stages) não encontrada';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_promote$;

-- Rewrite de rota vazia no promote atômico: o fallback hardcoded não tinha
-- Corte de Tiras e APAGAVA as etapas que o promote acabara de criar.
DO $patch_atomic$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    'public.promote_sale_order_atomic_internal(uuid,text)'::regprocedure
  ) INTO v_def;
  IF v_def IS NULL THEN
    RAISE EXCEPTION 'promote_sale_order_atomic_internal não encontrada';
  END IF;
  IF strpos(v_def, 'with_corte_tiras_if_required') > 0 THEN
    RETURN;
  END IF;

  v_old := $old$          FROM unnest(ARRAY[
            'Corte Fibra', 'Corte Forração', 'Costura Palmilha',
            'Costura Cabedal', 'Aviamento', 'Silk', 'Colagem', 'Montagem',
            'Solagem', 'Acabamento', 'Expedição'
          ]) AS route(stage_name);$old$;

  v_new := $new$          FROM unnest(public.with_corte_tiras_if_required(
            ARRAY[
              'Corte Fibra', 'Corte Forração', 'Costura Palmilha',
              'Costura Cabedal', 'Aviamento', 'Silk', 'Colagem', 'Montagem',
              'Solagem', 'Acabamento', 'Expedição'
            ],
            v_item.reference_id
          )) AS route(stage_name);$new$;

  IF strpos(v_def, v_old) = 0 THEN
    RAISE EXCEPTION 'Âncora promote_sale_order_atomic_internal (fallback de rota vazia) não encontrada';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_atomic$;

DO $patch_resync$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    'public.resync_op_atomic(uuid)'::regprocedure
  ) INTO v_def;
  IF v_def IS NULL THEN
    RAISE EXCEPTION 'resync_op_atomic não encontrada';
  END IF;
  IF strpos(v_def, 'with_corte_tiras_if_required') > 0 THEN
    RETURN;
  END IF;

  v_old := $old$            ARRAY[
              'Corte Fibra', 'Corte Forração', 'Costura Palmilha',
              'Costura Cabedal', 'Aviamento', 'Silk', 'Colagem',
              'Montagem', 'Solagem', 'Acabamento', 'Expedição'
            ]$old$;

  v_new := $new$            public.with_corte_tiras_if_required(
              ARRAY[
                'Corte Fibra', 'Corte Forração', 'Costura Palmilha',
                'Costura Cabedal', 'Aviamento', 'Silk', 'Colagem',
                'Montagem', 'Solagem', 'Acabamento', 'Expedição'
              ],
              v_op.reference_id
            )$new$;

  IF strpos(v_def, v_old) = 0 THEN
    RAISE EXCEPTION 'Âncora resync_op_atomic (fallback de rota) não encontrada';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_resync$;

DO $patch_ensure$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    'public.ensure_production_order_stages_internal(uuid, boolean)'::regprocedure
  ) INTO v_def;
  IF v_def IS NULL THEN
    -- Assinatura sem default às vezes aparece sem o boolean no identity.
    SELECT pg_catalog.pg_get_functiondef(p.oid) INTO v_def
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = 'ensure_production_order_stages_internal'
     ORDER BY p.pronargs
     LIMIT 1;
  END IF;
  IF v_def IS NULL THEN
    RAISE EXCEPTION 'ensure_production_order_stages_internal não encontrada';
  END IF;
  IF strpos(v_def, 'with_corte_tiras_if_required') > 0 THEN
    RETURN;
  END IF;

  v_old := $old$    v_route := ARRAY[
      'Corte Fibra', 'Corte Forração', 'Costura Palmilha',
      'Costura Cabedal', 'Aviamento', 'Silk', 'Colagem', 'Montagem',
      'Solagem', 'Acabamento', 'Expedição'
    ];
  ELSIF NOT ('Expedição' = ANY(v_route)) THEN
    v_route := array_append(v_route, 'Expedição');
  END IF;$old$;

  v_new := $new$    v_route := ARRAY[
      'Corte Fibra', 'Corte Forração', 'Costura Palmilha',
      'Costura Cabedal', 'Aviamento', 'Silk', 'Colagem', 'Montagem',
      'Solagem', 'Acabamento', 'Expedição'
    ];
  ELSIF NOT ('Expedição' = ANY(v_route)) THEN
    v_route := array_append(v_route, 'Expedição');
  END IF;
  v_route := public.with_corte_tiras_if_required(v_route, v_order.reference_id);$new$;

  IF strpos(v_def, v_old) = 0 THEN
    RAISE EXCEPTION 'Âncora ensure_production_order_stages_internal (fallback de rota) não encontrada';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_ensure$;

-- Fichas já marcadas (tela de hoje): regrava a flag para o gatilho persistir a rota.
-- Não toca insumos de consumo, então não dispara auto_resync de tiras.
UPDATE public.technical_sheets
   SET requires_corte_tiras = requires_corte_tiras
 WHERE COALESCE(requires_corte_tiras, false);

NOTIFY pgrst, 'reload schema';
