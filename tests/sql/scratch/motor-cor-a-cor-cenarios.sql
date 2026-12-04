-- =============================================================================
-- Cenários da ordem "cor a cor" do motor (migration 20270103080000).
--
-- ⚠ NUNCA rodar no banco de produção. Cria tabelas de mentira (stubs) com os
-- mesmos nomes das reais. Rode num Postgres vazio ou no PGlite:
--
--   psql -v ON_ERROR_STOP=1 -f tests/sql/scratch/motor-cor-a-cor-cenarios.sql
--
-- Este arquivo carrega a migration real e roda 20 cenários com dados sintéticos.
-- Qualquer cenário que falhar levanta EXCEPTION. Fica fora de tests/sql/integration
-- de propósito (aquele diretório roda contra o banco vivo).
-- =============================================================================
\set ON_ERROR_STOP on

DO $$ BEGIN
  IF to_regclass('public.orders') IS NOT NULL THEN
    RAISE EXCEPTION 'Banco já tem public.orders: este arquivo é só para banco vazio (stubs).';
  END IF;
END $$;

DO $$ BEGIN
  CREATE ROLE anon NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE ROLE authenticated NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE ROLE service_role NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ─── stubs mínimos do que o motor lê ────────────────────────────────────────
CREATE TABLE public.sale_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_number text, billing_week text,
  delivery_deadline date, order_type text DEFAULT 'programado', status text DEFAULT 'Aprovado',
  deleted_at timestamptz
);
CREATE TABLE public.technical_sheets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text, name text, retired_at timestamptz
);
CREATE TABLE public.sale_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sale_order_id uuid, reference_id uuid, color text,
  quantity int, production_excluded_at timestamptz, created_at timestamptz DEFAULT clock_timestamp()
);
CREATE TABLE public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_number text, sale_order_id uuid,
  sale_order_item_id uuid, reference_id uuid, color text, quantity int,
  status text DEFAULT 'Em Produção', deleted_at timestamptz,
  created_at timestamptz DEFAULT clock_timestamp(), sequence_frozen_at timestamptz
);
CREATE TABLE public.production_queue (
  order_id uuid PRIMARY KEY, due_date date, pinned_position int, sequence_frozen_position int
);
CREATE TABLE public.production_pointings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid, stage_name text, quantity int,
  created_at timestamptz DEFAULT clock_timestamp()
);
CREATE TABLE public.production_motor_state (order_key uuid PRIMARY KEY, earliest_start date, wait_reason text);
CREATE TABLE public.cabedal_prep_jobs (sale_order_item_id uuid, pipeline_status text);
CREATE TABLE public.sector_settings (sector text PRIMARY KEY, daily_capacity_pairs int);
CREATE TABLE public.atelier_settings (id int PRIMARY KEY, motor_cabedal_gate_sector text);
CREATE TABLE public.stub_progress (sale_order_id uuid PRIMARY KEY, progress numeric);

CREATE FUNCTION public.br_today() RETURNS date LANGUAGE sql STABLE AS $$ SELECT current_date $$;
CREATE FUNCTION public.cabedal_prep_billing_start(p text) RETURNS date LANGUAGE sql STABLE AS $$ SELECT NULL::date $$;
-- referência cujo código começa com C = cabedal complexo (rua); S = simples
CREATE FUNCTION public.atelier_reference_street_sectors(p uuid) RETURNS text[] LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN (SELECT code FROM public.technical_sheets WHERE id = p) LIKE 'C%'
              THEN ARRAY['costura_cabedal'] ELSE ARRAY[]::text[] END $$;
CREATE FUNCTION public.production_sequence_close_score(p uuid) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT progress FROM public.stub_progress WHERE sale_order_id = p), 0) $$;
CREATE FUNCTION public.production_motor_item_class(p_reference_id uuid)
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN cardinality(public.atelier_reference_street_sectors(p_reference_id)) > 0
              THEN 'complexo' ELSE 'simples' END $$;

-- ─── a migration de verdade ─────────────────────────────────────────────────
\ir ../../../supabase/migrations/20270103080000_motor_ordem_cor_a_cor.sql

-- ─── ajudantes de cenário ───────────────────────────────────────────────────
CREATE FUNCTION public.t_reset() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  TRUNCATE public.sale_orders, public.technical_sheets, public.sale_order_items, public.orders,
           public.production_queue, public.production_pointings, public.production_motor_state,
           public.cabedal_prep_jobs, public.sector_settings, public.atelier_settings, public.stub_progress;
  INSERT INTO public.sector_settings VALUES ('Montagem', 600);
  INSERT INTO public.atelier_settings VALUES (1, 'Montagem');
END $$;

-- cria (se preciso) o PV e a ref, e uma OP na fila. Rótulo = número da OP.
CREATE FUNCTION public.t_op(
  p_op text, p_pv text, p_week date, p_color text, p_ref text, p_pairs int,
  p_urgent boolean DEFAULT false, p_frozen_pos int DEFAULT NULL, p_pinned int DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_so uuid; v_ts uuid; v_item uuid; v_op uuid := gen_random_uuid();
BEGIN
  SELECT id INTO v_so FROM public.sale_orders WHERE order_number = p_pv;
  IF v_so IS NULL THEN
    INSERT INTO public.sale_orders (order_number, delivery_deadline, order_type)
    VALUES (p_pv, p_week, CASE WHEN p_urgent THEN 'urgente' ELSE 'programado' END) RETURNING id INTO v_so;
  END IF;
  SELECT id INTO v_ts FROM public.technical_sheets WHERE code = p_ref;
  IF v_ts IS NULL THEN
    INSERT INTO public.technical_sheets (code, name) VALUES (p_ref, p_ref) RETURNING id INTO v_ts;
  END IF;
  INSERT INTO public.sale_order_items (sale_order_id, reference_id, color, quantity)
  VALUES (v_so, v_ts, p_color, p_pairs) RETURNING id INTO v_item;
  INSERT INTO public.orders (id, order_number, sale_order_id, sale_order_item_id, reference_id, color, quantity,
                             sequence_frozen_at)
  VALUES (v_op, p_op, v_so, v_item, v_ts, p_color, p_pairs,
          CASE WHEN p_frozen_pos IS NOT NULL THEN now() END);
  INSERT INTO public.production_queue (order_id, due_date, pinned_position, sequence_frozen_position)
  VALUES (v_op, p_week, p_pinned, p_frozen_pos);
  RETURN v_op;
END $$;

CREATE FUNCTION public.t_block(p_op text, p_reason text DEFAULT 'aguardando_material') RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.production_motor_state (order_key, earliest_start, wait_reason)
  SELECT id, CASE WHEN p_reason = 'aguardando_solado' THEN NULL ELSE current_date + 7 END, p_reason
    FROM public.orders WHERE order_number = p_op $$;

CREATE FUNCTION public.t_point(p_op text, p_stage text DEFAULT 'Palmilha · Fibra') RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.production_pointings (order_id, stage_name, quantity)
  SELECT id, p_stage, 10 FROM public.orders WHERE order_number = p_op $$;

CREATE FUNCTION public.t_order() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT string_agg(o.order_number, '>' ORDER BY m.motor_position)
    FROM public.production_motor_order() m JOIN public.orders o ON o.id = m.order_id $$;

CREATE FUNCTION public.t_expect(p_name text, p_exp text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_got text := public.t_order();
BEGIN
  IF v_got IS DISTINCT FROM p_exp THEN
    RAISE EXCEPTION 'FALHOU [%]: esperado % mas veio %', p_name, p_exp, v_got;
  END IF;
  RAISE NOTICE 'ok  %  →  %', p_name, v_got;
END $$;

-- limite alto = sem "Montagem não para" (isola a regra de cor)
CREATE FUNCTION public.t_cap(p int) RETURNS void LANGUAGE sql AS $$
  UPDATE public.sector_settings SET daily_capacity_pairs = p WHERE sector = 'Montagem' $$;

-- ═══ 1. cor agrupada (e nome da cor canônico: maiúscula/minúscula/espaço) ═══
SELECT public.t_reset(); SELECT public.t_cap(100000);
SELECT public.t_op('p1azul', 'PV-1', '2026-11-23', 'AZUL',   'S1', 600);
SELECT public.t_op('p1verde','PV-1', '2026-11-23', 'VERDE',  'S1', 600);
SELECT public.t_op('p2azul', 'PV-2', '2026-11-23', 'azul ',  'S1', 600);
SELECT public.t_op('p2verde','PV-2', '2026-11-23', 'Verde',  'S1', 600);
SELECT public.t_op('p3azul', 'PV-3', '2026-11-23', 'AZUL',   'S1', 600);
SELECT public.t_expect('1 cor agrupada', 'p1azul>p2azul>p3azul>p1verde>p2verde');

-- ═══ 2. complexo e simples se alternam dentro da MESMA cor ═══
SELECT public.t_reset(); SELECT public.t_cap(100000);
SELECT public.t_op('c1', 'PV-1', '2026-11-23', 'AZUL', 'C1', 600);
SELECT public.t_op('c2', 'PV-2', '2026-11-23', 'AZUL', 'C1', 600);
SELECT public.t_op('s1', 'PV-3', '2026-11-23', 'AZUL', 'S1', 600);
SELECT public.t_op('s2', 'PV-4', '2026-11-23', 'AZUL', 'S1', 600);
SELECT public.t_expect('2 mescla na cor', 'c1>s1>c2>s2');

-- ═══ 3. semana de faturamento manda sobre a cor ═══
SELECT public.t_reset(); SELECT public.t_cap(100000);
SELECT public.t_op('verde_w1', 'PV-1', '2026-11-23', 'VERDE', 'S1', 600);
SELECT public.t_op('azul_w2',  'PV-2', '2026-12-01', 'AZUL',  'S1', 600);
SELECT public.t_op('verde_w2', 'PV-3', '2026-12-01', 'VERDE', 'S1', 600);
SELECT public.t_expect('3 semana manda', 'verde_w1>azul_w2>verde_w2');

-- ═══ 4. cor 100% bloqueada não segura a vez; sem bloqueio, ordem alfabética ═══
SELECT public.t_reset(); SELECT public.t_cap(100000);
SELECT public.t_op('azul1',  'PV-1', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('azul2',  'PV-2', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('verde1', 'PV-3', '2026-11-23', 'VERDE', 'S1', 600);
SELECT public.t_expect('4a sem bloqueio', 'azul1>azul2>verde1');
SELECT public.t_block('azul1'); SELECT public.t_block('azul2', 'aguardando_solado');
SELECT public.t_expect('4b azul bloqueada (material e solado) desce', 'verde1>azul1>azul2');

-- ═══ 5. item bloqueado fica por último dentro da cor (não segura a cor) ═══
SELECT public.t_reset(); SELECT public.t_cap(100000);
SELECT public.t_op('a1', 'PV-1', '2026-11-23', 'AZUL', 'S1', 600);
SELECT public.t_op('a2', 'PV-2', '2026-11-23', 'AZUL', 'S1', 600);
SELECT public.t_op('a3', 'PV-3', '2026-11-23', 'AZUL', 'S1', 600);
SELECT public.t_op('v1', 'PV-4', '2026-11-23', 'VERDE', 'S1', 600);
SELECT public.t_block('a1');
SELECT public.t_expect('5 bloqueado por último na cor', 'a2>a3>a1>v1');

-- ═══ 6. bloqueio vencido (earliest_start de ontem) não bloqueia mais ═══
SELECT public.t_reset(); SELECT public.t_cap(100000);
SELECT public.t_op('azul1',  'PV-1', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('verde1', 'PV-2', '2026-11-23', 'VERDE', 'S1', 600);
INSERT INTO public.production_motor_state
  SELECT id, current_date - 1, 'aguardando_material' FROM public.orders WHERE order_number = 'azul1';
SELECT public.t_expect('6 bloqueio vencido', 'azul1>verde1');

-- ═══ 7. Montagem não para: cor só de simples traz o complexo da próxima cor ═══
SELECT public.t_reset();   -- limite = 2 × 600 = 1200 pares do mesmo tipo
SELECT public.t_op('a1', 'PV-1', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('a2', 'PV-2', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('a3', 'PV-3', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('v1', 'PV-4', '2026-11-23', 'VERDE', 'C1', 600);
SELECT public.t_op('v2', 'PV-5', '2026-11-23', 'VERDE', 'S1', 600);
SELECT public.t_expect('7 Montagem não para', 'a1>a2>v1>a3>v2');

-- ═══ 8. sem o outro tipo na semana, nada muda ═══
SELECT public.t_reset();
SELECT public.t_op('a1', 'PV-1', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('a2', 'PV-2', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('a3', 'PV-3', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('v1', 'PV-4', '2026-11-23', 'VERDE', 'S1', 600);
SELECT public.t_expect('8 só um tipo: sem troca', 'a1>a2>a3>v1');

-- ═══ 9. outro tipo só bloqueado: não traz ═══
SELECT public.t_reset();
SELECT public.t_op('a1', 'PV-1', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('a2', 'PV-2', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('a3', 'PV-3', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('v1', 'PV-4', '2026-11-23', 'VERDE', 'C1', 600);
SELECT public.t_block('v1');
SELECT public.t_expect('9 complexo bloqueado não é trazido', 'a1>a2>a3>v1');

-- ═══ 10. Montagem não para NÃO atravessa a semana de faturamento ═══
SELECT public.t_reset();
SELECT public.t_op('a1', 'PV-1', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('a2', 'PV-2', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('a3', 'PV-3', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('v1', 'PV-4', '2026-12-01', 'VERDE', 'C1', 600);
SELECT public.t_expect('10 não cruza semana', 'a1>a2>a3>v1');

-- ═══ 11. mesmo tipo na mesma cor: o outro tipo da MESMA cor vem antes da próxima cor ═══
SELECT public.t_reset();   -- limite 1200
SELECT public.t_op('a1', 'PV-1', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('a2', 'PV-2', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('a3', 'PV-3', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('ac', 'PV-4', '2026-11-23', 'AZUL',  'C1', 600);
SELECT public.t_op('v1', 'PV-5', '2026-11-23', 'VERDE', 'C1', 600);
-- mescla na cor: s(.1667,.5,.8333) c(.5)  →  a1 > a2/ac (empate 0,5: ref C1 antes de S1) ...
SELECT public.t_expect('11 outro tipo da mesma cor primeiro', 'a1>ac>a2>a3>v1');

-- ═══ 12. fixados e congelados não se mexem; resto segue a regra ═══
SELECT public.t_reset(); SELECT public.t_cap(100000);
SELECT public.t_op('fz2', 'PV-9', '2026-12-01', 'VERDE', 'S1', 600, false, 2);
SELECT public.t_op('fz1', 'PV-8', '2026-12-01', 'AZUL',  'S1', 600, false, 1);
SELECT public.t_op('pin', 'PV-7', '2026-12-01', 'ROXO',  'S1', 600, false, NULL, 1);
SELECT public.t_op('x1',  'PV-1', '2026-11-23', 'VERDE', 'S1', 600);
SELECT public.t_op('x2',  'PV-2', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_expect('12 pin > congelados > resto', 'pin>fz1>fz2>x2>x1');

-- ═══ 13. congelados na mesma posição: desempate idêntico ao da regra antiga ═══
SELECT public.t_reset(); SELECT public.t_cap(100000);
SELECT public.t_op('f_rosa',  'PV-1', '2026-11-23', 'ROSADO',    'S1', 900, false, 5);
SELECT public.t_op('f_off',   'PV-2', '2026-11-23', 'OFF WHITE', 'S1', 600, false, 5);
SELECT public.t_op('livre',   'PV-3', '2026-11-23', 'AZUL',      'S1', 600);
-- chave antiga: mescla por pares na semana (ROSADO acumula antes de OFF WHITE)
SELECT public.t_expect('13 empate de congelados = ordem antiga', 'f_rosa>f_off>livre');

-- ═══ 14. urgente entra depois da cor em andamento ═══
SELECT public.t_reset(); SELECT public.t_cap(100000);
SELECT public.t_op('fz',  'PV-9', '2026-11-23', 'VERDE', 'S1', 600, false, 1);
SELECT public.t_op('v1',  'PV-1', '2026-11-23', 'VERDE', 'S1', 600);
SELECT public.t_op('a1',  'PV-2', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('urg', 'PV-3', '2026-12-07', 'AZUL',  'S1', 600, true);
SELECT public.t_point('fz');
SELECT public.t_expect('14a urgente depois da cor em andamento', 'fz>v1>urg>a1');

-- ═══ 15. sem cor em andamento (ninguém apontou), urgente vai na frente ═══
SELECT public.t_reset(); SELECT public.t_cap(100000);
SELECT public.t_op('v1',  'PV-1', '2026-11-23', 'VERDE', 'S1', 600);
SELECT public.t_op('a1',  'PV-2', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('urg', 'PV-3', '2026-12-07', 'ROXO',  'S1', 600, true);
SELECT public.t_expect('15 urgente sem cor em andamento', 'urg>a1>v1');

-- ═══ 16. cor em andamento bloqueada não segura o urgente ═══
SELECT public.t_reset(); SELECT public.t_cap(100000);
SELECT public.t_op('fz',  'PV-9', '2026-11-23', 'VERDE', 'S1', 600, false, 1);
SELECT public.t_op('v1',  'PV-1', '2026-11-23', 'VERDE', 'S1', 600);
SELECT public.t_op('a1',  'PV-2', '2026-11-23', 'AZUL',  'S1', 600);
SELECT public.t_op('urg', 'PV-3', '2026-12-07', 'ROXO',  'S1', 600, true);
SELECT public.t_point('fz'); SELECT public.t_block('v1');
SELECT public.t_expect('16 cor em andamento bloqueada', 'fz>urg>a1>v1');

-- ═══ 17. "cor em andamento" vale só na 1ª semana aberta ═══
SELECT public.t_reset(); SELECT public.t_cap(100000);
SELECT public.t_op('fz',   'PV-9', '2026-11-23', 'VERDE', 'S1', 600, false, 1);
SELECT public.t_op('v_w1', 'PV-1', '2026-11-23', 'VERDE', 'S1', 600);
SELECT public.t_op('v_w2', 'PV-2', '2026-12-01', 'VERDE', 'S1', 600);
SELECT public.t_op('urg',  'PV-3', '2026-12-07', 'AZUL',  'S1', 600, true);
SELECT public.t_point('fz');
SELECT public.t_expect('17 só a 1ª semana aberta', 'fz>v_w1>urg>v_w2');

-- ═══ 18. desempate: avanço do PV (maior primeiro) e depois número do PV ═══
SELECT public.t_reset(); SELECT public.t_cap(100000);
SELECT public.t_op('pv1', 'PV-1', '2026-11-23', 'AZUL', 'S1', 600);
SELECT public.t_op('pv2', 'PV-2', '2026-11-23', 'AZUL', 'S1', 600);
SELECT public.t_op('pv3', 'PV-3', '2026-11-23', 'AZUL', 'S1', 600);
INSERT INTO public.stub_progress SELECT id, 0.5 FROM public.sale_orders WHERE order_number = 'PV-3';
SELECT public.t_expect('18 avanço do PV, depois número', 'pv3>pv1>pv2');

-- ═══ 19. referência desempata antes do avanço (cor > ref > avanço) ═══
SELECT public.t_reset(); SELECT public.t_cap(100000);
SELECT public.t_op('r_b', 'PV-1', '2026-11-23', 'AZUL', 'S2', 600);
SELECT public.t_op('r_a', 'PV-2', '2026-11-23', 'AZUL', 'S1', 600);
INSERT INTO public.stub_progress SELECT id, 0.9 FROM public.sale_orders WHERE order_number = 'PV-1';
SELECT public.t_expect('19 ref antes do avanço', 'r_a>r_b');

-- ═══ 19b. cadastro sem código de referência: desempata pelo nome ═══
SELECT public.t_reset(); SELECT public.t_cap(100000);
SELECT public.t_op('r_b', 'PV-1', '2026-11-23', 'AZUL', 'S2', 600);
SELECT public.t_op('r_a', 'PV-2', '2026-11-23', 'AZUL', 'S1', 600);
UPDATE public.technical_sheets SET code = '';
SELECT public.t_expect('19b ref sem código usa o nome', 'r_a>r_b');

-- ═══ 20. a Fila de Corte lê a mesma ordem (a função usa production_motor_order) ═══
DO $$
DECLARE v_def text := pg_get_functiondef('public.list_corte_wip_for_sector(text)'::regprocedure);
BEGIN
  IF position('production_motor_order()' IN v_def) = 0 OR position('mo.motor_position' IN v_def) = 0 THEN
    RAISE EXCEPTION 'FALHOU [20]: a Fila de Corte não usa a ordem do motor';
  END IF;
  IF position('technical_sheet_id' IN v_def) > 0 THEN
    RAISE EXCEPTION 'FALHOU [20]: ainda referencia sale_order_items.technical_sheet_id (coluna inexistente)';
  END IF;
  RAISE NOTICE 'ok  20 fila de corte segue a ordem do motor';
END $$;

\echo 'TODOS OS CENÁRIOS PASSARAM'
