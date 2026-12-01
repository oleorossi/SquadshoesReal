-- Talões e fardos, etapa 1 (só banco). Cada talão (public.order_lots) ganha os
-- seus fardos filhos em public.ficha_cartoes, setor 'talao', com o código
-- <talão>-Fnn (ex.: 06199-T03-F07). Regra da Palmilha: 1 fardo = 1 corrugado
-- (12/15/18) da OP; talão de 120 pares = 10 fardos de 12. Talão que não fecha
-- no corrugado (sobra ou grade irregular) termina num fardo menor (is_sobra).
--
-- Não muda tela, não lança apontamento, não mexe em pedido, estoque, OC,
-- financeiro nem no contador FP. Os 125 cartões PM do PV-00252 (nunca usados)
-- passam a 'cancelado', como decidido no modelo final.

-- 1) Colunas do vínculo talão → fardo ---------------------------------------
ALTER TABLE public.ficha_cartoes
  ADD COLUMN IF NOT EXISTS order_lot_id uuid REFERENCES public.order_lots(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS fardo_n integer;

ALTER TABLE public.ficha_cartoes DROP CONSTRAINT IF EXISTS ficha_cartoes_fardo_talao_chk;
ALTER TABLE public.ficha_cartoes ADD CONSTRAINT ficha_cartoes_fardo_talao_chk CHECK (
  (setor = 'talao' AND order_lot_id IS NOT NULL AND fardo_n >= 1)
  OR (setor <> 'talao' AND order_lot_id IS NULL AND fardo_n IS NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS ficha_cartoes_lot_fardo_key
  ON public.ficha_cartoes (order_lot_id, fardo_n);

COMMENT ON COLUMN public.ficha_cartoes.order_lot_id IS
  'Talão (order_lots) do fardo. Só no setor talao; cartões PM antigos ficam NULL.';
COMMENT ON COLUMN public.ficha_cartoes.fardo_n IS
  'Número do fardo dentro do talão (F01…). ficha_index continua sendo a posição na OP.';

-- 2) Plano puro: grade do talão → fardos -------------------------------------
CREATE OR REPLACE FUNCTION public.talao_fardos_plan(p_grade jsonb, p_corrugado integer)
RETURNS TABLE(
  fardo_n integer,
  total_fardos integer,
  pares integer,
  is_sobra boolean,
  grade_json jsonb
)
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'public'
AS $fn$
DECLARE
  v_grade jsonb := public.clean_ficha_grade(p_grade);
  v_c integer := COALESCE(p_corrugado, 0);
  v_total integer := 0;
  v_full integer;
  v_rem integer;
  v_n integer;
  v_even boolean := false;
  v_i integer;
  v_cur integer := 1;
  v_left integer;
  v_room integer;
  v_take integer;
  v_out jsonb[];
  v_sum integer;
  r record;
BEGIN
  IF v_c <= 0 THEN
    RETURN;
  END IF;
  SELECT COALESCE(sum((e.value)::numeric), 0)::integer INTO v_total
    FROM jsonb_each(v_grade) e;
  IF v_total <= 0 THEN
    RETURN;
  END IF;

  v_full := v_total / v_c;
  v_rem := v_total % v_c;
  v_n := v_full + CASE WHEN v_rem > 0 THEN 1 ELSE 0 END;

  -- Grade musical: todo número divide pelo nº de fardos e não sobra par.
  IF v_rem = 0 THEN
    SELECT bool_and(((e.value)::numeric)::integer % v_full = 0) INTO v_even
      FROM jsonb_each(v_grade) e;
  END IF;

  IF v_even THEN
    FOR v_i IN 1..v_n LOOP
      fardo_n := v_i;
      total_fardos := v_n;
      pares := v_c;
      is_sobra := false;
      SELECT jsonb_object_agg(e.key, ((e.value)::numeric)::integer / v_full) INTO grade_json
        FROM jsonb_each(v_grade) e;
      RETURN NEXT;
    END LOOP;
    RETURN;
  END IF;

  -- Grade irregular: enche os fardos na ordem da numeração; o último fica
  -- com a sobra quando o talão não fecha no corrugado.
  v_out := array_fill('{}'::jsonb, ARRAY[v_n]);
  FOR r IN
    SELECT e.key, ((e.value)::numeric)::integer AS q
      FROM jsonb_each(v_grade) e
     ORDER BY CASE WHEN e.key ~ '^[0-9]+([.,][0-9]+)?$'
                   THEN replace(e.key, ',', '.')::numeric END NULLS LAST,
              e.key
  LOOP
    v_left := r.q;
    WHILE v_left > 0 AND v_cur <= v_n LOOP
      SELECT COALESCE(sum((t.value)::integer), 0) INTO v_sum
        FROM jsonb_each_text(v_out[v_cur]) t;
      v_room := v_c - v_sum;
      IF v_room <= 0 THEN
        v_cur := v_cur + 1;
        CONTINUE;
      END IF;
      v_take := LEAST(v_room, v_left);
      v_out[v_cur] := v_out[v_cur]
        || jsonb_build_object(r.key, COALESCE((v_out[v_cur] ->> r.key)::integer, 0) + v_take);
      v_left := v_left - v_take;
    END LOOP;
  END LOOP;

  FOR v_i IN 1..v_n LOOP
    SELECT COALESCE(sum((t.value)::integer), 0) INTO v_sum
      FROM jsonb_each_text(v_out[v_i]) t;
    CONTINUE WHEN v_sum <= 0;
    fardo_n := v_i;
    total_fardos := v_n;
    pares := v_sum;
    is_sobra := v_sum < v_c;
    grade_json := v_out[v_i];
    RETURN NEXT;
  END LOOP;
END;
$fn$;

REVOKE ALL ON FUNCTION public.talao_fardos_plan(jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_fardos_plan(jsonb, integer) TO authenticated, service_role;

COMMENT ON FUNCTION public.talao_fardos_plan(jsonb, integer) IS
  'Quebra a grade de um talão em fardos do corrugado. Musical: fatia igual; irregular: enche por numeração, último fardo com a sobra.';

-- 3) Gera (ou refaz) os fardos de todos os talões de uma OP ------------------
-- Idempotente: o código é derivado do talão, então refazer não troca código.
-- Montador, baixa e data de criação são preservados pelo código.
CREATE OR REPLACE FUNCTION public.sync_fardos_talao(p_order_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_order record;
  v_pv text;
  v_c integer;
  v_prefix text;
  v_keep jsonb;
  v_total integer := 0;
  v_idx integer := 0;
  v_code text;
  v_lot record;
  v_plan record;
BEGIN
  IF p_order_id IS NULL THEN
    RETURN 0;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_order_id::text), hashtext('talao'));

  SELECT o.id, o.order_number, o.quantity, o.grade, o.sale_order_id, o.deleted_at
    INTO v_order
    FROM public.orders o
   WHERE o.id = p_order_id;
  IF NOT FOUND OR v_order.deleted_at IS NOT NULL THEN
    RETURN 0;
  END IF;

  SELECT COALESCE(jsonb_object_agg(f.codigo, jsonb_build_object(
           'montador_id', f.montador_id,
           'status', f.status,
           'baixado_em', f.baixado_em,
           'created_at', f.created_at,
           'created_by', f.created_by)), '{}'::jsonb)
    INTO v_keep
    FROM public.ficha_cartoes f
   WHERE f.order_id = p_order_id AND f.setor = 'talao';

  DELETE FROM public.ficha_cartoes WHERE order_id = p_order_id AND setor = 'talao';

  IF NOT EXISTS (SELECT 1 FROM public.order_lots l WHERE l.order_id = p_order_id) THEN
    RETURN 0;
  END IF;

  IF v_order.sale_order_id IS NOT NULL THEN
    SELECT so.order_number INTO v_pv FROM public.sale_orders so WHERE so.id = v_order.sale_order_id;
  END IF;

  SELECT rf.corrugado INTO v_c
    FROM public.resolve_ficha(COALESCE(v_order.quantity, 0)::integer, v_order.grade) rf;
  v_c := COALESCE(v_c, 12);

  -- Mesmo prefixo do talão na tela (06199-T03). Se o número curto já for de
  -- outra OP (outro ano), usa o número completo para não colidir.
  v_prefix := regexp_replace(COALESCE(v_order.order_number, ''), '^OP-[0-9]{4}-', '');
  IF v_prefix = '' THEN
    v_prefix := COALESCE(NULLIF(v_order.order_number, ''), left(p_order_id::text, 8));
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.ficha_cartoes f
     WHERE f.setor = 'talao' AND f.order_id <> p_order_id
       AND f.codigo LIKE v_prefix || '-T%'
  ) THEN
    v_prefix := v_order.order_number;
  END IF;

  SELECT COALESCE(sum(t.n), 0)::integer INTO v_total
    FROM public.order_lots l
    CROSS JOIN LATERAL (
      SELECT count(*) AS n FROM public.talao_fardos_plan(l.grade, v_c)
    ) t
   WHERE l.order_id = p_order_id;
  IF v_total <= 0 THEN
    RETURN 0;
  END IF;

  FOR v_lot IN
    SELECT l.id, l.lot_number, l.grade
      FROM public.order_lots l
     WHERE l.order_id = p_order_id
     ORDER BY l.lot_number, l.id
  LOOP
    FOR v_plan IN SELECT * FROM public.talao_fardos_plan(v_lot.grade, v_c) LOOP
      v_idx := v_idx + 1;
      v_code := v_prefix || '-T' || lpad(v_lot.lot_number::text, 2, '0')
                || '-F' || lpad(v_plan.fardo_n::text, 2, '0');
      INSERT INTO public.ficha_cartoes (
        codigo, order_id, op_number, sales_order_number,
        ficha_index, total_fichas, ficha_size, pares, is_sobra, grade_json,
        setor, status, montador_id, baixado_em, order_lot_id, fardo_n,
        created_at, created_by
      ) VALUES (
        v_code, p_order_id, v_order.order_number, v_pv,
        v_idx, v_total, v_c, v_plan.pares, v_plan.is_sobra, v_plan.grade_json,
        'talao',
        COALESCE(v_keep -> v_code ->> 'status', 'emitido'),
        (v_keep -> v_code ->> 'montador_id')::uuid,
        (v_keep -> v_code ->> 'baixado_em')::timestamptz,
        v_lot.id, v_plan.fardo_n,
        COALESCE((v_keep -> v_code ->> 'created_at')::timestamptz, now()),
        COALESCE((v_keep -> v_code ->> 'created_by')::uuid, auth.uid())
      );
    END LOOP;
  END LOOP;

  RETURN v_idx;
END;
$fn$;

REVOKE ALL ON FUNCTION public.sync_fardos_talao(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_fardos_talao(uuid) TO service_role;

COMMENT ON FUNCTION public.sync_fardos_talao(uuid) IS
  'Gera ou refaz os fardos (ficha_cartoes setor talao) de todos os talões da OP. Código <talão>-Fnn estável; preserva montador e baixa.';

-- 4) Talão novo ou alterado gera os fardos sozinho ---------------------------
CREATE OR REPLACE FUNCTION public.tg_order_lots_sync_fardos()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_order_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.order_id ELSE NEW.order_id END;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.grade IS NOT DISTINCT FROM OLD.grade
     AND NEW.quantity IS NOT DISTINCT FROM OLD.quantity
     AND NEW.lot_number IS NOT DISTINCT FROM OLD.lot_number THEN
    RETURN NULL;
  END IF;
  BEGIN
    PERFORM public.sync_fardos_talao(v_order_id);
  EXCEPTION WHEN others THEN
    -- Fardo nunca bloqueia talão: avisa e segue.
    RAISE WARNING 'Fardos dos talões da OP % não foram gerados: % (%)', v_order_id, SQLERRM, SQLSTATE;
  END;
  RETURN NULL;
END;
$fn$;
REVOKE ALL ON FUNCTION public.tg_order_lots_sync_fardos() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_order_lots_sync_fardos ON public.order_lots;
CREATE TRIGGER trg_order_lots_sync_fardos
  AFTER INSERT OR DELETE OR UPDATE OF grade, quantity, lot_number ON public.order_lots
  FOR EACH ROW EXECUTE FUNCTION public.tg_order_lots_sync_fardos();

-- ficha_cartoes.order_id é RESTRICT: apagar a OP apaga antes os fardos do
-- talão, para o desmonte de PV não travar por causa deles.
CREATE OR REPLACE FUNCTION public.tg_orders_delete_fardos_talao()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
BEGIN
  DELETE FROM public.ficha_cartoes WHERE order_id = OLD.id AND setor = 'talao';
  RETURN OLD;
END;
$fn$;
REVOKE ALL ON FUNCTION public.tg_orders_delete_fardos_talao() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_orders_delete_fardos_talao ON public.orders;
CREATE TRIGGER trg_orders_delete_fardos_talao
  BEFORE DELETE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.tg_orders_delete_fardos_talao();

-- 5) Backfill: OPs em produção que já têm talão ------------------------------
DO $bf$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT o.id
      FROM public.orders o
      LEFT JOIN public.sale_orders so ON so.id = o.sale_order_id
     WHERE o.deleted_at IS NULL
       AND o.status = 'Em Produção'
       AND COALESCE(so.order_number, '') NOT IN ('PV-00249', 'PV-00251')
       AND EXISTS (SELECT 1 FROM public.order_lots l WHERE l.order_id = o.id)
     ORDER BY o.order_number
  LOOP
    PERFORM public.sync_fardos_talao(r.id);
  END LOOP;
END;
$bf$;

-- 6) Cartões PM do PV-00252: nunca usados, ficam cancelados -----------------
UPDATE public.ficha_cartoes
   SET status = 'cancelado'
 WHERE sales_order_number = 'PV-00252'
   AND setor = 'palmilha'
   AND codigo LIKE 'PM-%'
   AND status = 'emitido'
   AND montador_id IS NULL
   AND baixado_em IS NULL;

-- Nenhuma tabela nova; reaplica o bloqueio do operador de corte (idempotente).
SELECT public.aplicar_bloqueio_operador_corte();
