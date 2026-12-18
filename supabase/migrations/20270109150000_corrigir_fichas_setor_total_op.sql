-- Corrigir para N fichas: p_fichas é o total do setor na OP (não o da linha).
-- p_confirmar_cascata não desfaz setores seguintes — a tela pede Desfazer neles
-- antes. Depois da correção, o talão volta ao setor que ainda tem saldo.
-- Não grava dado de produção nesta migration.

CREATE OR REPLACE FUNCTION public.corrigir_fichas_setor(
  p_order_id uuid,
  p_setor text,
  p_fichas integer,
  p_client_request_id uuid,
  p_motivo text,
  p_confirmar_cascata boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_admin boolean;
  v_setor text;
  v_bloqueio text;
  v_atual integer := 0;
  v_delta integer;
  v_lot record;
  v_ficha jsonb;
  v_gcd integer;
  v_k text;
  v_v integer;
  v_take integer;
  v_sizes jsonb;
  v_batch uuid;
  v_new_batch uuid;
  v_res jsonb;
  v_itens integer := 0;
  v_pares integer := 0;
  v_motivo text := NULLIF(btrim(COALESCE(p_motivo, '')), '');
  v_owner uuid;
  v_quando timestamptz;
  v_seguintes text[];
  v_netk integer;
  v_lots uuid[] := '{}';
BEGIN
  v_admin := v_uid IS NOT NULL AND public.has_role(v_uid, 'admin'::public.app_role);
  IF v_uid IS NULL OR NOT (v_admin OR public.has_role(v_uid, 'gerente'::public.app_role)) THEN
    RAISE EXCEPTION 'Só administrador ou encarregado corrige lançamento.' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL OR p_client_request_id IS NULL OR NULLIF(btrim(COALESCE(p_setor, '')), '') IS NULL THEN
    RAISE EXCEPTION 'OP, setor e client_request_id são obrigatórios.' USING ERRCODE = '22004';
  END IF;
  IF v_motivo IS NULL THEN
    RAISE EXCEPTION 'Informe o motivo da correção.' USING ERRCODE = '22023';
  END IF;
  IF p_fichas IS NULL OR p_fichas < 0 THEN
    RAISE EXCEPTION 'Informe quantas fichas o setor deve ficar.' USING ERRCODE = '22023';
  END IF;
  v_setor := public.canonical_stage_name(p_setor);
  v_bloqueio := public.op_bloqueia_estorno(p_order_id);
  IF v_bloqueio IS NOT NULL THEN
    RAISE EXCEPTION '% — lançamento encerrado, não dá para corrigir.', v_bloqueio USING ERRCODE = '22023';
  END IF;

  v_new_batch := md5('corrigir-fichas:' || p_client_request_id::text)::uuid;
  IF EXISTS (SELECT 1 FROM public.production_pointings WHERE launch_batch_id = v_new_batch) THEN
    RETURN pg_catalog.jsonb_build_object('success', true, 'idempotent', true, 'batch_id', v_new_batch);
  END IF;

  v_atual := 0;
  FOR v_lot IN
    SELECT l.id, l.grade, l.lot_number
      FROM public.order_lots l
     WHERE l.order_id = p_order_id AND l.status <> 'cancelled' AND l.grade IS NOT NULL
     ORDER BY l.lot_number, l.id
  LOOP
    v_gcd := 0;
    FOR v_k, v_v IN
      SELECT g.key, trunc(g.value::numeric)::integer
        FROM jsonb_each_text(v_lot.grade) g
       WHERE left(g.key, 1) <> '_' AND g.value ~ '^[0-9]+$' AND g.value::numeric > 0
    LOOP
      IF v_gcd = 0 THEN v_gcd := v_v; ELSE v_gcd := public.gcd_pair(v_gcd, v_v); END IF;
    END LOOP;
    IF v_gcd <= 0 THEN CONTINUE; END IF;
    v_take := NULL;
    FOR v_k, v_v IN
      SELECT g.key, trunc(g.value::numeric)::integer / v_gcd
        FROM jsonb_each_text(v_lot.grade) g
       WHERE left(g.key, 1) <> '_' AND g.value ~ '^[0-9]+$' AND g.value::numeric > 0
    LOOP
      SELECT COALESCE(sum((e.value)::integer), 0) INTO v_netk
        FROM public.production_pointings pp
        CROSS JOIN LATERAL jsonb_each_text(COALESCE(pp.lot_size_breakdown, '{}'::jsonb)) e
       WHERE pp.order_lot_id = v_lot.id
         AND public.canonical_stage_name(pp.stage_name) = v_setor
         AND e.key = v_k;
      IF v_v <= 0 THEN CONTINUE; END IF;
      v_take := LEAST(COALESCE(v_take, 1000000), floor(v_netk::numeric / v_v)::integer);
    END LOOP;
    v_atual := v_atual + COALESCE(v_take, 0);
  END LOOP;

  IF p_fichas > v_atual THEN
    RAISE EXCEPTION 'O setor tem % fichas. Para aumentar, lance na Gestão. A correção só estorna a diferença.', v_atual
      USING ERRCODE = '22023';
  END IF;
  IF p_fichas = v_atual THEN
    RETURN pg_catalog.jsonb_build_object('success', true, 'antes', v_atual, 'depois', p_fichas, 'pares', 0, 'itens', 0);
  END IF;
  v_delta := v_atual - p_fichas;

  -- Setor seguinte com mais pares do que o saldo novo (p_fichas × pares da ficha, aproximado pelo que sobra).
  SELECT COALESCE(array_agg(DISTINCT later.setor), '{}') INTO v_seguintes
    FROM (
      SELECT public.canonical_stage_name(pp.stage_name) AS setor, sum(pp.quantity) AS q
        FROM public.production_pointings pp
       WHERE pp.order_id = p_order_id AND pp.quantity <> 0
       GROUP BY 1
      HAVING sum(pp.quantity) > 0
    ) later
   WHERE public.canonical_stage_order(later.setor) > public.canonical_stage_order(v_setor)
     AND later.q > (
       SELECT COALESCE(sum(pp.quantity), 0) * p_fichas / NULLIF(v_atual, 0)
         FROM public.production_pointings pp
        WHERE pp.order_id = p_order_id
          AND public.canonical_stage_name(pp.stage_name) = v_setor
     );
  -- p_confirmar_cascata NÃO desfaz os seguintes (não há loop de cascata aqui).
  -- Seguir com o setor reduzido deixava Montagem/Solagem com mais pares que o saldo novo.
  IF COALESCE(cardinality(v_seguintes), 0) > 0 THEN
    IF NOT v_admin THEN
      RAISE EXCEPTION 'Encarregado só corrige se nenhum setor seguinte tiver lançado mais do que o saldo novo: %.',
        array_to_string(v_seguintes, ', ') USING ERRCODE = '42501';
    END IF;
    RAISE EXCEPTION 'SETORES_SEGUINTES: %', array_to_string(v_seguintes, ', ')
      USING ERRCODE = 'P0001', HINT = 'Desfaça esses setores também.';
  END IF;

  IF NOT v_admin THEN
    SELECT pp.created_by, max(pp.created_at) INTO v_owner, v_quando
      FROM public.production_pointings pp
     WHERE pp.order_id = p_order_id
       AND public.canonical_stage_name(pp.stage_name) = v_setor
       AND pp.quantity > 0
     GROUP BY pp.created_by
     ORDER BY max(pp.created_at) DESC
     LIMIT 1;
    IF v_owner IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Encarregado só corrige lançamento que ele mesmo fez.' USING ERRCODE = '42501';
    END IF;
    IF v_quando < pg_catalog.now() - interval '24 hours' THEN
      RAISE EXCEPTION 'Encarregado só corrige lançamento das últimas 24 horas.' USING ERRCODE = '42501';
    END IF;
  END IF;

  PERFORM pg_catalog.set_config('app.estorno_autorizado', '1', true);
  v_pares := 0;
  v_itens := 0;

  FOR v_lot IN
    SELECT l.id, l.grade
      FROM public.order_lots l
     WHERE l.order_id = p_order_id AND l.status <> 'cancelled' AND l.grade IS NOT NULL
     ORDER BY (
       SELECT max(pp.created_at) FROM public.production_pointings pp
        WHERE pp.order_lot_id = l.id AND public.canonical_stage_name(pp.stage_name) = v_setor
     ) DESC NULLS LAST, l.lot_number DESC
  LOOP
    EXIT WHEN v_delta <= 0;
    v_gcd := 0;
    FOR v_k, v_v IN
      SELECT g.key, trunc(g.value::numeric)::integer
        FROM jsonb_each_text(v_lot.grade) g
       WHERE left(g.key, 1) <> '_' AND g.value ~ '^[0-9]+$' AND g.value::numeric > 0
    LOOP
      IF v_gcd = 0 THEN v_gcd := v_v; ELSE v_gcd := public.gcd_pair(v_gcd, v_v); END IF;
    END LOOP;
    IF v_gcd <= 0 THEN CONTINUE; END IF;
    v_take := NULL;
    v_ficha := '{}'::jsonb;
    FOR v_k, v_v IN
      SELECT g.key, trunc(g.value::numeric)::integer / v_gcd
        FROM jsonb_each_text(v_lot.grade) g
       WHERE left(g.key, 1) <> '_' AND g.value ~ '^[0-9]+$' AND g.value::numeric > 0
    LOOP
      v_ficha := pg_catalog.jsonb_set(v_ficha, ARRAY[v_k], to_jsonb(v_v));
      SELECT COALESCE(sum((e.value)::integer), 0) INTO v_netk
        FROM public.production_pointings pp
        CROSS JOIN LATERAL jsonb_each_text(COALESCE(pp.lot_size_breakdown, '{}'::jsonb)) e
       WHERE pp.order_lot_id = v_lot.id
         AND public.canonical_stage_name(pp.stage_name) = v_setor
         AND e.key = v_k;
      IF v_v > 0 THEN
        v_take := LEAST(COALESCE(v_take, 1000000), floor(GREATEST(v_netk, 0)::numeric / v_v)::integer);
      END IF;
    END LOOP;
    v_take := LEAST(COALESCE(v_take, 0), v_delta);
    IF v_take <= 0 THEN CONTINUE; END IF;
    v_sizes := '{}'::jsonb;
    FOR v_k, v_v IN SELECT g.key, (g.value)::integer FROM jsonb_each_text(v_ficha) g LOOP
      v_sizes := pg_catalog.jsonb_set(v_sizes, ARRAY[v_k], to_jsonb(-(v_v * v_take)));
    END LOOP;
    SELECT COALESCE(pp.launch_batch_id, pp.id) INTO v_batch
      FROM public.production_pointings pp
     WHERE pp.order_lot_id = v_lot.id
       AND public.canonical_stage_name(pp.stage_name) = v_setor
       AND pp.quantity > 0
     ORDER BY pp.created_at DESC
     LIMIT 1;
    v_res := public.apontar_talao_registrado(
      v_lot.id, v_setor, v_sizes,
      md5(p_client_request_id::text || ':' || v_lot.id::text || ':' || v_setor)::uuid,
      v_new_batch, 'estorno_admin', v_batch, NULL);
    IF COALESCE((v_res ->> 'needs_confirmation')::boolean, false) THEN
      RAISE EXCEPTION 'A correção pediu confirmação: %', v_res -> 'warnings' USING ERRCODE = '22023';
    END IF;
    v_itens := v_itens + 1;
    v_lots := v_lots || v_lot.id;
    v_delta := v_delta - v_take;
    SELECT COALESCE(sum(abs((g.value)::integer)), 0) INTO v_netk FROM jsonb_each_text(v_sizes) g;
    v_pares := v_pares + COALESCE(v_netk, 0);
  END LOOP;

  IF v_itens = 0 THEN
    RAISE EXCEPTION 'Não foi possível montar o estorno da diferença.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.production_pointings
     SET note = left('Correção para ' || p_fichas::text || ' fichas: ' || v_motivo, 500),
         created_by = COALESCE(created_by, v_uid)
   WHERE launch_batch_id = v_new_batch;

  -- Talão volta para o setor mais à frente que ainda tem saldo (igual ao estorno).
  UPDATE public.order_lots ol
     SET current_sector = r.stage_name
    FROM (
      SELECT DISTINCT ON (n.order_lot_id) n.order_lot_id, os.stage_name
        FROM (
          SELECT pp.order_lot_id, public.canonical_stage_name(pp.stage_name) AS setor, sum(pp.quantity) AS q
            FROM public.production_pointings pp
           WHERE pp.order_lot_id = ANY (COALESCE(v_lots, ARRAY[]::uuid[]))
           GROUP BY 1, 2
          HAVING sum(pp.quantity) > 0
        ) n
        JOIN public.order_lots l ON l.id = n.order_lot_id
        JOIN public.order_stages os
          ON os.order_id = l.order_id
         AND public.canonical_stage_name(os.stage_name) = n.setor
       ORDER BY n.order_lot_id, public.canonical_stage_order(n.setor) DESC, os.stage_order DESC
    ) r
   WHERE ol.id = r.order_lot_id;

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'batch_id', v_new_batch,
    'antes', v_atual,
    'depois', p_fichas,
    'fichas', v_atual - p_fichas,
    'itens', v_itens,
    'motivo', v_motivo
  );
END;
$$;

COMMENT ON FUNCTION public.corrigir_fichas_setor(uuid, text, integer, uuid, text, boolean) IS
  'Leva o setor da OP a N fichas (total vivo, todos os lançamentos) gerando estorno da diferença. SETORES_SEGUINTES bloqueia mesmo com p_confirmar_cascata: desfaça os seguintes antes. Atualiza order_lots.current_sector.';

REVOKE ALL ON FUNCTION public.corrigir_fichas_setor(uuid, text, integer, uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.corrigir_fichas_setor(uuid, text, integer, uuid, text, boolean) TO authenticated, service_role;
