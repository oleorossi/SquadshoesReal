-- Setor "Corte de Tiras": corte na máquina de tiras, separado do
-- Corte Cabedal (balancinho). Leonardo marca as referências (e, se quiser,
-- as partes/tiras da ficha). Nenhuma referência é marcada automaticamente.
-- OPs existentes NÃO são alteradas: o roteiro novo vale só para OPs criadas
-- depois que a ficha for marcada.

-- 1) Flag e partes por ficha (vazio = dono ainda não definiu)
ALTER TABLE public.technical_sheets
  ADD COLUMN IF NOT EXISTS requires_corte_tiras boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS corte_tiras_parts jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.technical_sheets.requires_corte_tiras IS
  'A referência passa pelo setor Corte de Tiras (máquina de cortar tiras). O dono marca; não é inferido de has_straps.';
COMMENT ON COLUMN public.technical_sheets.corte_tiras_parts IS
  'Partes desta ficha que entram no Corte de Tiras (tiras/componentes). Array JSON [{id, kind, label, enabled, group_name, consumption, consumption_per_size}].';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'technical_sheets_corte_tiras_parts_ck'
       AND conrelid = 'public.technical_sheets'::regclass
  ) THEN
    ALTER TABLE public.technical_sheets
      ADD CONSTRAINT technical_sheets_corte_tiras_parts_ck
      CHECK (jsonb_typeof(corte_tiras_parts) = 'array');
  END IF;
END $$;

-- 2) Cadastro do setor. parallel_group 'corte' é a fase de PREPARAÇÃO,
--    o mesmo grupo e a mesma posição do Corte Cabedal (balancinho).
--    Apontamento por numeração.
INSERT INTO public.sector_settings (
  sector, flow_order, enabled, parallel_group,
  daily_capacity_pairs, point_by_size, point_by_size_mode, start_offset_days
) VALUES (
  'Corte de Tiras', 16, true, 'corte',
  600, true, 'size', 0
)
ON CONFLICT (sector) DO UPDATE
   SET flow_order = EXCLUDED.flow_order,
       enabled = EXCLUDED.enabled,
       parallel_group = EXCLUDED.parallel_group,
       point_by_size = EXCLUDED.point_by_size,
       point_by_size_mode = EXCLUDED.point_by_size_mode;

-- 3) Nomes canônicos, ordem e enum de exibição
CREATE OR REPLACE FUNCTION public.canonical_stage_name(p_stage_name text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE lower(trim(COALESCE(p_stage_name, '')))
    WHEN 'corte palmilha' THEN 'Palmilha · Fibra'
    WHEN 'corte fibra' THEN 'Palmilha · Fibra'
    WHEN 'palmilha · fibra' THEN 'Palmilha · Fibra'
    WHEN 'palmilha fibra' THEN 'Palmilha · Fibra'
    WHEN 'corte forracao' THEN 'Palmilha · Forração'
    WHEN 'corte forração' THEN 'Palmilha · Forração'
    WHEN 'palmilha · forracao' THEN 'Palmilha · Forração'
    WHEN 'palmilha · forração' THEN 'Palmilha · Forração'
    WHEN 'palmilha forracao' THEN 'Palmilha · Forração'
    WHEN 'palmilha forração' THEN 'Palmilha · Forração'
    WHEN 'forração' THEN 'Palmilha · Forração'
    WHEN 'forracao' THEN 'Palmilha · Forração'
    WHEN 'corte cabedal' THEN 'Corte Cabedal'
    WHEN 'corte de tiras' THEN 'Corte de Tiras'
    WHEN 'corte tiras' THEN 'Corte de Tiras'
    WHEN 'corte_tiras' THEN 'Corte de Tiras'
    WHEN 'corte-tiras' THEN 'Corte de Tiras'
    WHEN 'costura' THEN 'Acabamento Palmilha'
    WHEN 'costura palmilha' THEN 'Acabamento Palmilha'
    WHEN 'acabamento palmilha' THEN 'Acabamento Palmilha'
    WHEN 'costura cabedal' THEN 'Costura Cabedal'
    WHEN 'mesa' THEN 'Aviamento'
    WHEN 'aviamento' THEN 'Aviamento'
    WHEN 'silk' THEN 'Silk'
    WHEN 'colagem' THEN 'Colagem'
    WHEN 'montagem' THEN 'Montagem'
    WHEN 'solagem' THEN 'Solagem'
    WHEN 'acabamento' THEN 'Acabamento'
    WHEN 'expedição' THEN 'Expedição'
    WHEN 'expedicao' THEN 'Expedição'
    ELSE trim(COALESCE(p_stage_name, ''))
  END;
$function$;

CREATE OR REPLACE FUNCTION public.canonical_stage_order(p_stage_name text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE public.canonical_stage_name(p_stage_name)
    WHEN 'Palmilha · Fibra' THEN 1
    WHEN 'Palmilha · Forração' THEN 2
    WHEN 'Corte Cabedal' THEN 2
    WHEN 'Corte de Tiras' THEN 2
    WHEN 'Acabamento Palmilha' THEN 3
    WHEN 'Costura Cabedal' THEN 4
    WHEN 'Aviamento' THEN 5
    WHEN 'Silk' THEN 6
    WHEN 'Colagem' THEN 7
    WHEN 'Montagem' THEN 8
    WHEN 'Solagem' THEN 9
    WHEN 'Acabamento' THEN 10
    WHEN 'Expedição' THEN 11
    ELSE 99
  END;
$function$;

CREATE OR REPLACE FUNCTION public.sector_display_to_enum(p_name text)
 RETURNS production_stage_enum
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE public.canonical_stage_name(p_name)
    WHEN 'Palmilha · Fibra' THEN 'corte_palmilha'::public.production_stage_enum
    WHEN 'Palmilha · Forração' THEN 'corte_forracao'::public.production_stage_enum
    WHEN 'Corte Cabedal' THEN 'corte_cabedal'::public.production_stage_enum
    WHEN 'Corte de Tiras' THEN 'corte_tiras'::public.production_stage_enum
    WHEN 'Acabamento Palmilha' THEN 'costura'::public.production_stage_enum
    WHEN 'Costura Cabedal' THEN 'costura'::public.production_stage_enum
    WHEN 'Aviamento' THEN 'mesa'::public.production_stage_enum
    WHEN 'Silk' THEN 'silk'::public.production_stage_enum
    WHEN 'Colagem' THEN 'colagem'::public.production_stage_enum
    WHEN 'Montagem' THEN 'montagem'::public.production_stage_enum
    WHEN 'Solagem' THEN 'solagem'::public.production_stage_enum
    WHEN 'Acabamento' THEN 'acabamento'::public.production_stage_enum
    WHEN 'Expedição' THEN 'expedicao'::public.production_stage_enum
    ELSE NULL
  END;
$function$;

-- 3b) Classifica Corte de Tiras como setor de PREPARAÇÃO/corte,
--     junto com o Corte Cabedal (fila unificada e travas pós-corte).
CREATE OR REPLACE FUNCTION public.corte_cut_kind_from_stage(p_stage text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT CASE public.canonical_stage_name(trim(coalesce(p_stage, '')))
    WHEN 'Corte Cabedal' THEN 'cabedal'
    WHEN 'Palmilha · Fibra' THEN 'fibra'
    WHEN 'Corte Fibra' THEN 'fibra'
    WHEN 'Corte Palmilha' THEN 'fibra'
    WHEN 'Palmilha · Forração' THEN 'forracao'
    WHEN 'Corte Forração' THEN 'forracao'
    WHEN 'Corte de Tiras' THEN 'tiras'
    ELSE NULL
  END;
$$;

-- 4) Normalização da rota da ficha: inclui o setor na whitelist e
--    sincroniza com requires_corte_tiras (não reescreve rota vazia =
--    "todos os setores padrão"; não mexe em order_stages).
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
  IF NEW.production_sectors IS NULL OR jsonb_typeof(NEW.production_sectors) <> 'array' THEN
    RETURN NEW;
  END IF;
  SELECT array_agg(value) INTO v_input FROM jsonb_array_elements_text(NEW.production_sectors);
  IF v_input IS NULL THEN RETURN NEW; END IF;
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

  -- Sincroniza o setor com a flag. Só atua em rota explícita (array com itens):
  -- lista vazia continua significando "usar o roteiro padrão", sem inventar
  -- uma rota só com Corte de Tiras + Expedição.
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

-- 5) RPC para o dono marcar/desmarcar (invoker + RLS).
--    Ao marcar, inclui a etapa nas OPs abertas da referência que ainda
--    não passaram da Preparação/corte. Não recalcula cronograma, não
--    muda status do pedido nem da OP. Exclui só o pedido de teste PV-00264.
CREATE OR REPLACE FUNCTION public.add_corte_tiras_stage_to_open_ops(p_sheet_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_count integer := 0;
  v_prev text;
BEGIN
  IF p_sheet_id IS NULL THEN
    RAISE EXCEPTION 'ficha obrigatória';
  END IF;

  v_prev := pg_catalog.current_setting('app.order_stage_command_internal', true);
  PERFORM pg_catalog.set_config('app.order_stage_command_internal', '1', true);

  INSERT INTO public.order_stages (
    order_id, stage_name, stage_order, status, quantity_total, quantity_processed
  )
  SELECT o.id,
         'Corte de Tiras',
         public.canonical_stage_order('Corte de Tiras'),
         'pendente',
         COALESCE(o.quantity, 0),
         0
    FROM public.orders o
    JOIN public.sale_orders so ON so.id = o.sale_order_id
   WHERE o.reference_id = p_sheet_id
     AND o.deleted_at IS NULL
     AND so.order_number IS DISTINCT FROM 'PV-00264'
     AND lower(o.status) NOT LIKE 'cancel%'
     AND lower(o.status) NOT LIKE 'conclu%'
     AND lower(o.status) NOT LIKE 'finaliz%'
     AND NOT EXISTS (
       SELECT 1
         FROM public.order_stages os
        WHERE os.order_id = o.id
          AND public.canonical_stage_name(os.stage_name) = 'Corte de Tiras'
     )
     AND NOT EXISTS (
       SELECT 1
         FROM public.order_stages os
        WHERE os.order_id = o.id
          AND public.canonical_stage_order(os.stage_name) > 2
          AND (
            os.status IS DISTINCT FROM 'pendente'
            OR COALESCE(os.quantity_processed, 0) > 0
            OR os.started_at IS NOT NULL
            OR os.completed_at IS NOT NULL
          )
     )
  ON CONFLICT (order_id, stage_name) DO NOTHING;

  GET DIAGNOSTICS v_count = ROW_COUNT;

  PERFORM pg_catalog.set_config(
    'app.order_stage_command_internal',
    COALESCE(v_prev, ''),
    true
  );
  RETURN v_count;
END;
$function$;

COMMENT ON FUNCTION public.add_corte_tiras_stage_to_open_ops(uuid) IS
  'Inclui a etapa Corte de Tiras (pendente) nas OPs abertas da ficha que ainda não passaram da Preparação/corte. Não recalcula cronograma, não altera status do PV/OP. Exclui apenas PV-00264.';

REVOKE ALL ON FUNCTION public.add_corte_tiras_stage_to_open_ops(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.add_corte_tiras_stage_to_open_ops(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_corte_tiras_config(
  p_sheet_id uuid,
  p_enabled boolean,
  p_parts jsonb DEFAULT NULL
)
RETURNS public.technical_sheets
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $function$
DECLARE
  v_row public.technical_sheets;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Autenticação obrigatória para configurar Corte de Tiras';
  END IF;
  IF p_parts IS NOT NULL AND jsonb_typeof(p_parts) <> 'array' THEN
    RAISE EXCEPTION 'corte_tiras_parts precisa ser um array JSON';
  END IF;

  UPDATE public.technical_sheets
     SET requires_corte_tiras = p_enabled,
         corte_tiras_parts = COALESCE(p_parts, corte_tiras_parts),
         updated_at = now()
   WHERE id = p_sheet_id
  RETURNING * INTO v_row;

  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'Ficha não encontrada ou sem permissão para alterar';
  END IF;

  IF p_enabled THEN
    PERFORM public.add_corte_tiras_stage_to_open_ops(p_sheet_id);
  END IF;

  RETURN v_row;
END;
$function$;

COMMENT ON FUNCTION public.set_corte_tiras_config(uuid, boolean, jsonb) IS
  'Marca se a referência (e quais partes) passam por Corte de Tiras. Ao marcar, inclui a etapa nas OPs abertas que ainda não passaram da Preparação/corte, exceto PV-00264. Não muda status do pedido.';

REVOKE ALL ON FUNCTION public.set_corte_tiras_config(uuid, boolean, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_corte_tiras_config(uuid, boolean, jsonb) TO authenticated;
