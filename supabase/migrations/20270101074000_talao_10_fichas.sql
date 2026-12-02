-- Talão = 10 fichas (corrugados de 12, 15 ou 18 pares). O último talão leva o resto.
-- Regra combinada em 29/11/2026: 420 pares em fichas de 12 → T01..T03 com 10
-- fichas (120) e T04 com 5 fichas (60). Antes, o backfill das OPs existentes
-- usava talao_split_grade (quebra "equilibrada": 9/9/9/8 fichas → 108/108/108/96).
--
-- Esta migration só troca o GERADOR (OPs novas, reset_order_lots e o backfill).
-- NÃO altera nenhum talão existente, apontamento, OS, estoque, OC nem financeiro.
-- Não toca PV-00249, PV-00251, LOTE-00004 nem as flags do motor.
-- A correção dos talões já gerados é um script separado, que só roda com
-- aprovação do Leonardo (scripts/regerar-taloes-10-fichas.sql).

-- ---------------------------------------------------------------------------
-- 1) Pares da ficha (corrugado) da OP: 12, 15 ou 18
-- ---------------------------------------------------------------------------
-- Ordem: a grade da ficha do item do PV (sale_order_items.grade, Σ = pares por
-- ficha) quando é 12/15/18 e fecha a quantidade; senão o primeiro de 12/15/18
-- que divide a quantidade da OP; senão NULL (o chamador usa a regra antiga).
CREATE OR REPLACE FUNCTION public.talao_ficha_pares_for_order(p_order_id uuid)
RETURNS integer
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v_qty integer;
  v_item_grade jsonb;
  v_sum integer := 0;
  v_c integer;
BEGIN
  SELECT o.quantity::integer, soi.grade
    INTO v_qty, v_item_grade
    FROM public.orders o
    LEFT JOIN public.sale_order_items soi ON soi.id = o.sale_order_item_id
   WHERE o.id = p_order_id;
  IF COALESCE(v_qty, 0) <= 0 THEN
    RETURN NULL;
  END IF;

  IF v_item_grade IS NOT NULL AND jsonb_typeof(v_item_grade) = 'object' THEN
    SELECT COALESCE(SUM(trunc((value)::numeric)::integer), 0) INTO v_sum
      FROM jsonb_each_text(v_item_grade)
     WHERE left(key, 1) <> '_' AND value ~ '^[0-9]+(\.0+)?$';
    IF v_sum IN (12, 15, 18) AND v_qty % v_sum = 0 THEN
      RETURN v_sum;
    END IF;
  END IF;

  FOREACH v_c IN ARRAY ARRAY[12, 15, 18] LOOP
    IF v_qty % v_c = 0 THEN
      RETURN v_c;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.talao_ficha_pares_for_order(uuid) IS
  'Pares por ficha (corrugado 12/15/18) da OP: grade da ficha do item do PV ou o primeiro corrugado que divide a quantidade. NULL quando nenhum fecha.';

REVOKE ALL ON FUNCTION public.talao_ficha_pares_for_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_ficha_pares_for_order(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2) Fichas por talão: 10; technical_sheets.talao_size (pares) sobrescreve
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.talao_fichas_por_talao_for_order(p_order_id uuid, p_ficha integer)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT CASE
           WHEN ts.talao_size IS NOT NULL AND COALESCE(p_ficha, 0) > 0
             THEN GREATEST(1, ts.talao_size / p_ficha)
           ELSE 10
         END
    FROM public.orders o
    LEFT JOIN public.technical_sheets ts ON ts.id = o.reference_id
   WHERE o.id = p_order_id;
$$;

COMMENT ON FUNCTION public.talao_fichas_por_talao_for_order(uuid, integer) IS
  'Fichas por talão da OP: 10 (regra de 29/11/2026). Se a ficha técnica tiver talao_size (pares), usa talao_size / pares da ficha.';

REVOKE ALL ON FUNCTION public.talao_fichas_por_talao_for_order(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_fichas_por_talao_for_order(uuid, integer) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3) Quebra pura: grade → talões de N fichas (último com o resto)
-- ---------------------------------------------------------------------------
-- Cada talão (menos o último) recebe exatamente p_fichas_por_talao × p_ficha
-- pares. A numeração é repartida em proporção ao que sobra (maior resto, empate
-- na menor numeração). Grade musical (curva × fichas) sai exata: cada talão é
-- a curva da ficha × nº de fichas do talão. O último talão leva o saldo.
-- Devolve NULL quando a ficha não fecha a quantidade (chamador usa regra antiga).
CREATE OR REPLACE FUNCTION public.talao_lots_por_fichas(
  p_grade jsonb,
  p_ficha integer,
  p_fichas_por_talao integer DEFAULT 10,
  p_quantity integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_keys text[];
  v_pool integer[];
  v_total integer := 0;
  v_sum integer := 0;
  v_factor integer := 1;
  v_bloco integer;
  v_n integer;
  v_i integer;
  v_k integer;
  v_t integer;
  v_r integer;
  v_base integer[];
  v_frac bigint[];
  v_left integer;
  v_best integer;
  v_lot jsonb;
  v_out jsonb := '[]'::jsonb;
  r record;
BEGIN
  IF p_grade IS NULL OR jsonb_typeof(p_grade) <> 'object'
     OR COALESCE(p_ficha, 0) <= 0 OR COALESCE(p_fichas_por_talao, 0) <= 0 THEN
    RETURN NULL;
  END IF;

  v_keys := ARRAY[]::text[];
  v_pool := ARRAY[]::integer[];
  FOR r IN
    SELECT key, trunc((value)::numeric)::integer AS v
      FROM jsonb_each_text(p_grade)
     WHERE left(key, 1) <> '_' AND value ~ '^[0-9]+(\.0+)?$' AND trunc((value)::numeric) > 0
     ORDER BY CASE WHEN key ~ '^[0-9]+(\.[0-9]+)?$' THEN key::numeric END NULLS LAST, key
  LOOP
    v_keys := v_keys || r.key;
    v_pool := v_pool || r.v;
    v_sum := v_sum + r.v;
  END LOOP;
  IF v_sum <= 0 THEN
    RETURN NULL;
  END IF;

  -- Curva-base × quantidade do pedido (mesma regra de talao_lots_for_grade).
  IF p_quantity IS NOT NULL AND p_quantity > 0 AND p_quantity <> v_sum AND p_quantity % v_sum = 0 THEN
    v_factor := p_quantity / v_sum;
    FOR v_k IN 1..array_length(v_pool, 1) LOOP
      v_pool[v_k] := v_pool[v_k] * v_factor;
    END LOOP;
    v_sum := p_quantity;
  END IF;
  v_total := v_sum;

  IF v_total % p_ficha <> 0 THEN
    RETURN NULL;
  END IF;

  v_bloco := p_ficha * p_fichas_por_talao;
  v_n := ceil(v_total::numeric / v_bloco)::integer;
  v_r := v_total;

  FOR v_i IN 1..v_n LOOP
    IF v_i = v_n THEN
      -- Último talão: o saldo inteiro.
      SELECT jsonb_object_agg(v_keys[k], v_pool[k]) INTO v_lot
        FROM generate_subscripts(v_keys, 1) k WHERE v_pool[k] > 0;
      v_out := v_out || jsonb_build_array(v_lot);
      EXIT;
    END IF;

    v_t := v_bloco;
    v_base := ARRAY[]::integer[];
    v_frac := ARRAY[]::bigint[];
    v_left := v_t;
    FOR v_k IN 1..array_length(v_keys, 1) LOOP
      v_base := v_base || ((v_pool[v_k]::bigint * v_t) / v_r)::integer;
      v_frac := v_frac || ((v_pool[v_k]::bigint * v_t) % v_r);
      v_left := v_left - v_base[v_k];
    END LOOP;
    -- Maior resto primeiro; empate fica com a menor numeração.
    WHILE v_left > 0 LOOP
      v_best := NULL;
      FOR v_k IN 1..array_length(v_keys, 1) LOOP
        IF v_frac[v_k] > 0 AND (v_best IS NULL OR v_frac[v_k] > v_frac[v_best]) THEN
          v_best := v_k;
        END IF;
      END LOOP;
      EXIT WHEN v_best IS NULL;
      v_base[v_best] := v_base[v_best] + 1;
      v_frac[v_best] := 0;
      v_left := v_left - 1;
    END LOOP;

    SELECT jsonb_object_agg(v_keys[k], v_base[k]) INTO v_lot
      FROM generate_subscripts(v_keys, 1) k WHERE v_base[k] > 0;
    v_out := v_out || jsonb_build_array(v_lot);
    FOR v_k IN 1..array_length(v_keys, 1) LOOP
      v_pool[v_k] := v_pool[v_k] - v_base[v_k];
    END LOOP;
    v_r := v_r - v_t;
  END LOOP;

  RETURN v_out;
END;
$$;

COMMENT ON FUNCTION public.talao_lots_por_fichas(jsonb, integer, integer, integer) IS
  'Quebra a grade da OP em talões de p_fichas_por_talao fichas (padrão 10) de p_ficha pares; o último talão leva o resto. NULL se a ficha não fecha a quantidade.';

REVOKE ALL ON FUNCTION public.talao_lots_por_fichas(jsonb, integer, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_lots_por_fichas(jsonb, integer, integer, integer)
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4) Talões de UMA OP (fonte única do gerador)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.talao_lots_for_order(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v_grade jsonb;
  v_qty integer;
  v_ficha integer;
  v_fpt integer;
  v_lots jsonb;
BEGIN
  SELECT o.grade, o.quantity::integer INTO v_grade, v_qty
    FROM public.orders o WHERE o.id = p_order_id;
  IF NOT FOUND THEN
    RETURN '[]'::jsonb;
  END IF;

  v_ficha := public.talao_ficha_pares_for_order(p_order_id);
  IF v_ficha IS NOT NULL THEN
    v_fpt := public.talao_fichas_por_talao_for_order(p_order_id, v_ficha);
    v_lots := public.talao_lots_por_fichas(v_grade, v_ficha, v_fpt, v_qty);
  END IF;

  IF v_lots IS NULL OR jsonb_typeof(v_lots) IS DISTINCT FROM 'array' OR jsonb_array_length(v_lots) = 0 THEN
    -- Quantidade que não fecha em 12/15/18: regra anterior (nunca some par).
    v_lots := public.talao_lots_for_grade(v_grade, public.talao_size_for_order(p_order_id), v_qty);
  END IF;
  RETURN COALESCE(v_lots, '[]'::jsonb);
END;
$$;

COMMENT ON FUNCTION public.talao_lots_for_order(uuid) IS
  'Talões da OP: 10 fichas por talão (corrugado 12/15/18 da OP), último com o resto. Cai em talao_lots_for_grade quando a quantidade não fecha em ficha.';

REVOKE ALL ON FUNCTION public.talao_lots_for_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_lots_for_order(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5) split_order_into_lots usa o gerador novo
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.split_order_into_lots(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order record;
  v_lots jsonb;
  v_existing integer;
  v_i integer;
  v_g jsonb;
  v_q integer;
  v_n integer;
  v_ficha integer;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'OP nao encontrada' USING ERRCODE = 'P0002';
  END IF;
  SELECT COUNT(*) INTO v_existing FROM public.order_lots WHERE order_id = p_order_id;
  IF v_existing > 0 THEN
    RAISE EXCEPTION 'OP ja tem % talões. Use reset_order_lots para refazer.', v_existing
      USING ERRCODE = 'P0001';
  END IF;

  v_ficha := public.talao_ficha_pares_for_order(p_order_id);
  v_lots := public.talao_lots_for_order(p_order_id);
  v_n := COALESCE(jsonb_array_length(v_lots), 0);
  IF v_n = 0 THEN
    RAISE EXCEPTION 'Não foi possível gerar talões para a OP (grade vazia).'
      USING ERRCODE = 'P0001';
  END IF;

  FOR v_i IN 0..v_n-1 LOOP
    v_g := v_lots -> v_i;
    SELECT COALESCE(SUM((value)::integer), 0) INTO v_q FROM jsonb_each_text(v_g);
    INSERT INTO public.order_lots (order_id, lot_number, quantity, status, grade)
    VALUES (p_order_id, v_i + 1, v_q, 'pending', v_g);
  END LOOP;

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'lot_size', CASE WHEN v_ficha IS NULL THEN public.talao_size_for_order(p_order_id)
                     ELSE v_ficha * public.talao_fichas_por_talao_for_order(p_order_id, v_ficha) END,
    'ficha_pares', v_ficha,
    'fichas_por_talao', CASE WHEN v_ficha IS NULL THEN NULL
                             ELSE public.talao_fichas_por_talao_for_order(p_order_id, v_ficha) END,
    'n_lots', v_n,
    'total_quantity', v_order.quantity
  );
END;
$$;

REVOKE ALL ON FUNCTION public.split_order_into_lots(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.split_order_into_lots(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 6) Backfill (OPs abertas sem talão) usa o mesmo gerador
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.backfill_taloes_ops_existentes()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rec record;
  v_lots jsonb;
  v_i integer;
  v_g jsonb;
  v_q integer;
  v_created jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
  v_sum integer;
  v_progress boolean;
  v_atelie integer;
BEGIN
  SELECT count(*) INTO v_atelie FROM public.atelier_lots;

  FOR v_rec IN
    SELECT o.id, o.order_number AS op, o.quantity, o.grade,
           so.order_number AS pv, NULLIF(btrim(so.client_order_number), '') AS pedido_cliente
      FROM public.orders o
      JOIN public.sale_orders so ON so.id = o.sale_order_id
     WHERE o.deleted_at IS NULL
       AND COALESCE(o.status, '') NOT IN ('Cancelada', 'Finalizado')
       AND o.grade IS NOT NULL
       AND COALESCE(o.quantity, 0) > 0
     ORDER BY so.order_number, o.order_number
  LOOP
    IF v_rec.pv IN ('PV-00249', 'PV-00251') THEN
      v_skipped := v_skipped || jsonb_build_object('op', v_rec.op, 'pv', v_rec.pv, 'motivo', 'excluido');
      CONTINUE;
    END IF;

    IF EXISTS (SELECT 1 FROM public.order_lots WHERE order_id = v_rec.id) THEN
      v_skipped := v_skipped || jsonb_build_object('op', v_rec.op, 'pv', v_rec.pv, 'motivo', 'ja_tem_taloes');
      CONTINUE;
    END IF;

    SELECT EXISTS (SELECT 1 FROM public.production_pointings pp WHERE pp.order_id = v_rec.id)
        OR EXISTS (SELECT 1 FROM public.order_stages os
                    WHERE os.order_id = v_rec.id AND COALESCE(os.quantity_processed, 0) > 0)
      INTO v_progress;
    IF v_progress THEN
      v_skipped := v_skipped || jsonb_build_object('op', v_rec.op, 'pv', v_rec.pv, 'motivo', 'tem_apontamento');
      CONTINUE;
    END IF;

    v_lots := public.talao_lots_for_order(v_rec.id);
    IF v_lots IS NULL OR jsonb_array_length(v_lots) < 1 THEN
      v_skipped := v_skipped || jsonb_build_object('op', v_rec.op, 'pv', v_rec.pv, 'motivo', 'grade_invalida');
      CONTINUE;
    END IF;

    SELECT SUM((e.value)::integer) INTO v_sum
      FROM jsonb_array_elements(v_lots) l, jsonb_each_text(l.value) e;
    IF v_sum IS DISTINCT FROM v_rec.quantity THEN
      v_skipped := v_skipped || jsonb_build_object(
        'op', v_rec.op, 'pv', v_rec.pv, 'motivo', 'grade_nao_fecha',
        'soma', v_sum, 'quantidade', v_rec.quantity);
      CONTINUE;
    END IF;

    FOR v_i IN 0..jsonb_array_length(v_lots)-1 LOOP
      v_g := v_lots -> v_i;
      SELECT SUM((value)::integer) INTO v_q FROM jsonb_each_text(v_g);
      INSERT INTO public.order_lots (order_id, lot_number, quantity, status, grade)
      VALUES (v_rec.id, v_i + 1, v_q, 'pending', v_g);
    END LOOP;

    v_created := v_created || jsonb_build_object(
      'op', v_rec.op, 'pv', v_rec.pv, 'pedido_cliente', v_rec.pedido_cliente,
      'pares', v_rec.quantity, 'taloes', jsonb_array_length(v_lots),
      'ficha_pares', public.talao_ficha_pares_for_order(v_rec.id));
  END LOOP;

  IF (SELECT count(*) FROM public.atelier_lots) IS DISTINCT FROM v_atelie THEN
    RAISE EXCEPTION 'backfill não pode alterar atelier_lots' USING ERRCODE = 'P0001';
  END IF;

  RETURN jsonb_build_object('created', v_created, 'skipped', v_skipped, 'atelier_lots', v_atelie);
END;
$$;

REVOKE ALL ON FUNCTION public.backfill_taloes_ops_existentes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.backfill_taloes_ops_existentes() TO service_role;

COMMENT ON FUNCTION public.backfill_taloes_ops_existentes() IS
  'Gera order_lots (10 fichas por talão, último com o resto) nas OPs abertas sem talão. Idempotente. Exclui PV-00249 e PV-00251. Não altera Ateliê, estoque, OC, financeiro nem apontamentos. Pula OP com produção já lançada. Esta migration NÃO executa o backfill.';
