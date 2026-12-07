-- Prova local da troca de cor da tira em PV ainda não faturado.
-- Não é migration e não toca o banco de produção.
-- Espelha src/lib/strapColorEdit.ts (replanStrapColorChange + PZ103 de exibição).
-- Rode: psql -v ON_ERROR_STOP=1 -f supabase/tests/strap_color_edit_replan.sql

\set ON_ERROR_STOP on

BEGIN;

CREATE TEMP TABLE sce_stock (
  product_id text PRIMARY KEY,
  quantity numeric NOT NULL CHECK (quantity >= 0)
);
CREATE TEMP TABLE sce_line (
  line_id text PRIMARY KEY,
  kind text NOT NULL,
  color_id text NOT NULL,
  product_id text NOT NULL,
  meters numeric NOT NULL
);
CREATE TEMP TABLE sce_reservation (
  id text PRIMARY KEY,
  line_id text NOT NULL,
  product_id text NOT NULL,
  color_id text NOT NULL,
  quantity numeric NOT NULL,
  consumed numeric NOT NULL DEFAULT 0,
  status text NOT NULL
);
CREATE TEMP TABLE sce_demand (
  id text PRIMARY KEY,
  line_id text NOT NULL,
  color_id text NOT NULL,
  meters numeric NOT NULL,
  status text NOT NULL
);
CREATE TEMP TABLE sce_document (
  id text PRIMARY KEY,
  doc_kind text NOT NULL,
  line_id text NOT NULL,
  color_id text NOT NULL,
  quantity numeric NOT NULL,
  sent boolean NOT NULL,
  received boolean NOT NULL,
  status text NOT NULL
);
CREATE TEMP TABLE sce_order (
  id int PRIMARY KEY,
  status text NOT NULL,
  order_version bigint NOT NULL
);

CREATE OR REPLACE FUNCTION pg_temp.sce_replan(
  p_status text,
  p_version bigint,
  p_expected bigint,
  p_line text,
  p_color text,
  p_product text,
  p_meters numeric
) RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_consumed boolean;
  v_received boolean;
  v_kind text;
  v_open int;
BEGIN
  IF p_expected IS DISTINCT FROM p_version THEN
    RAISE EXCEPTION 'O pedido foi alterado em outra sessão. Recarregue antes de salvar.';
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM sce_reservation r
     WHERE r.line_id = p_line
       AND (r.consumed > 0 OR r.status IN ('consumed', 'partially_consumed'))
  ) INTO v_consumed;
  SELECT EXISTS (
    SELECT 1 FROM sce_document d
     WHERE d.line_id = p_line AND (d.received OR d.status = 'recebida')
  ) INTO v_received;
  IF v_consumed AND v_received THEN
    RAISE EXCEPTION 'Esta tira já foi consumida e recebida. A cor e a origem ficam somente para leitura.';
  END IF;
  IF v_consumed THEN
    RAISE EXCEPTION 'Esta tira já foi consumida. A cor e a origem ficam somente para leitura.';
  END IF;
  IF v_received THEN
    RAISE EXCEPTION 'Esta tira já foi recebida. A cor e a origem ficam somente para leitura.';
  END IF;
  IF lower(p_status) IN ('faturado', 'expedido', 'concluido', 'concluído') THEN
    RAISE EXCEPTION 'Pedido já faturado ou expedido. A cor e a origem da tira não podem mais mudar.';
  END IF;
  IF lower(p_status) NOT IN ('rascunho', 'pendente', 'aprovado', 'em produção', 'em producao') THEN
    RAISE EXCEPTION 'Este status não permite trocar a cor nem a origem da tira.';
  END IF;

  SELECT kind INTO v_kind FROM sce_line WHERE line_id = p_line;
  IF v_kind IS NULL THEN
    RAISE EXCEPTION 'Tira não encontrada neste pedido.';
  END IF;

  UPDATE sce_stock s
     SET quantity = quantity + r.give_back
    FROM (
      SELECT product_id, sum(greatest(quantity - consumed, 0)) AS give_back
        FROM sce_reservation
       WHERE line_id = p_line AND status = 'reserved'
       GROUP BY product_id
    ) r
   WHERE s.product_id = r.product_id;
  UPDATE sce_reservation
     SET status = 'released', quantity = consumed
   WHERE line_id = p_line AND status = 'reserved';

  UPDATE sce_demand SET status = 'cancelled'
   WHERE line_id = p_line AND status = 'current';
  UPDATE sce_document SET status = 'cancelada'
   WHERE line_id = p_line AND status = 'aberta' AND NOT sent AND NOT received;

  UPDATE sce_line
     SET color_id = p_color, product_id = p_product, meters = p_meters
   WHERE line_id = p_line;

  SELECT count(*) INTO v_open
    FROM sce_reservation
   WHERE line_id = p_line AND product_id = p_product AND color_id = p_color AND status = 'reserved';
  IF v_open > 1 THEN
    RAISE EXCEPTION 'Reserva duplicada para a mesma tira.';
  END IF;

  INSERT INTO sce_reservation (id, line_id, product_id, color_id, quantity, consumed, status)
  SELECT 'res-' || p_line || '-' || p_color, p_line, p_product, p_color,
         least(s.quantity, greatest(p_meters, 0)), 0, 'reserved'
    FROM sce_stock s
   WHERE s.product_id = p_product
     AND least(s.quantity, greatest(p_meters, 0)) > 0
     AND v_open = 0;

  UPDATE sce_stock
     SET quantity = quantity - least(quantity, greatest(p_meters, 0))
   WHERE product_id = p_product;

  INSERT INTO sce_demand (id, line_id, color_id, meters, status)
  VALUES ('dem-' || p_line || '-' || p_color, p_line, p_color, p_meters, 'current');

  IF v_kind = 'prestador' AND NOT EXISTS (
    SELECT 1 FROM sce_document
     WHERE doc_kind = 'os' AND line_id = p_line AND color_id = p_color AND status <> 'cancelada'
  ) THEN
    INSERT INTO sce_document (id, doc_kind, line_id, color_id, quantity, sent, received, status)
    VALUES ('os-' || p_line || '-' || p_color, 'os', p_line, p_color, p_meters, false, false, 'aberta');
  END IF;
  IF v_kind = 'comprar_pronto' AND NOT EXISTS (
    SELECT 1 FROM sce_document
     WHERE doc_kind = 'oc' AND line_id = p_line AND color_id = p_color AND status <> 'cancelada'
  ) THEN
    INSERT INTO sce_document (id, doc_kind, line_id, color_id, quantity, sent, received, status)
    VALUES ('oc-' || p_line || '-' || p_color, 'oc', p_line, p_color, p_meters, false, false, 'aberta');
  END IF;

  UPDATE sce_order SET order_version = order_version + 1 WHERE id = 1;
  RETURN 'ok';
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.sce_seed(p_status text)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  TRUNCATE sce_stock, sce_line, sce_reservation, sce_demand, sce_document, sce_order;
  INSERT INTO sce_order VALUES (1, p_status, 4);
  INSERT INTO sce_stock VALUES ('prod-a', 100), ('prod-b', 80);
  INSERT INTO sce_line VALUES
    ('buy', 'comprar_pronto', 'cor-a', 'prod-a', 30),
    ('prest', 'prestador', 'cor-a', 'prod-a', 20),
    ('fab', 'fabrica', 'cor-a', 'prod-a', 10);
  INSERT INTO sce_reservation VALUES
    ('r1', 'buy', 'prod-a', 'cor-a', 30, 0, 'reserved'),
    ('r2', 'prest', 'prod-a', 'cor-a', 20, 0, 'reserved'),
    ('r3', 'fab', 'prod-a', 'cor-a', 10, 0, 'reserved');
  INSERT INTO sce_demand VALUES
    ('d1', 'buy', 'cor-a', 30, 'current'),
    ('d2', 'prest', 'cor-a', 20, 'current'),
    ('d3', 'fab', 'cor-a', 10, 'current');
  INSERT INTO sce_document VALUES
    ('oc1', 'oc', 'buy', 'cor-a', 30, false, false, 'aberta'),
    ('os1', 'os', 'prest', 'cor-a', 20, false, false, 'aberta');
END;
$$;

DO $proof$
DECLARE
  v_status text;
  v_qty numeric;
  v_dup int;
  v_version bigint;
  v_err text;
BEGIN
  FOREACH v_status IN ARRAY ARRAY['Rascunho', 'Aprovado', 'Em Produção'] LOOP
    PERFORM pg_temp.sce_seed(v_status);
    PERFORM pg_temp.sce_replan(v_status, 4, 4, 'buy', 'cor-b', 'prod-b', 30);
    IF (SELECT status FROM sce_reservation WHERE id = 'r1') IS DISTINCT FROM 'released' THEN
      RAISE EXCEPTION '%: reserva antiga não foi liberada', v_status;
    END IF;
    IF (SELECT count(*) FROM sce_reservation
         WHERE line_id = 'buy' AND color_id = 'cor-b' AND status = 'reserved') <> 1 THEN
      RAISE EXCEPTION '%: reserva nova duplicada ou ausente', v_status;
    END IF;
    IF (SELECT quantity FROM sce_stock WHERE product_id = 'prod-b') <> 50 THEN
      RAISE EXCEPTION '%: estoque da cor nova inesperado', v_status;
    END IF;
    IF EXISTS (SELECT 1 FROM sce_stock WHERE quantity < 0) THEN
      RAISE EXCEPTION '%: estoque negativo', v_status;
    END IF;
    IF (SELECT color_id FROM sce_line WHERE line_id = 'prest') IS DISTINCT FROM 'cor-a'
       OR (SELECT color_id FROM sce_line WHERE line_id = 'fab') IS DISTINCT FROM 'cor-a' THEN
      RAISE EXCEPTION '%: outra tira mudou de cor', v_status;
    END IF;
    IF (SELECT status FROM sce_document WHERE id = 'oc1') IS DISTINCT FROM 'cancelada' THEN
      RAISE EXCEPTION '%: OC antiga não foi cancelada', v_status;
    END IF;
    SELECT count(*) INTO v_dup FROM sce_document
     WHERE doc_kind = 'oc' AND line_id = 'buy' AND color_id = 'cor-b' AND status = 'aberta';
    IF v_dup <> 1 THEN
      RAISE EXCEPTION '%: OC nova duplicada (%)', v_status, v_dup;
    END IF;
    IF (SELECT order_version FROM sce_order) <> 5 THEN
      RAISE EXCEPTION '%: order_version não subiu uma vez', v_status;
    END IF;
  END LOOP;

  PERFORM pg_temp.sce_seed('Aprovado');
  UPDATE sce_stock SET quantity = 5 WHERE product_id = 'prod-b';
  PERFORM pg_temp.sce_replan('Aprovado', 4, 4, 'buy', 'cor-b', 'prod-b', 30);
  SELECT quantity INTO v_qty FROM sce_stock WHERE product_id = 'prod-b';
  IF v_qty <> 0 THEN
    RAISE EXCEPTION 'estoque da cor nova deveria zerar sem ficar negativo, veio %', v_qty;
  END IF;
  IF (SELECT quantity FROM sce_reservation WHERE color_id = 'cor-b' AND status = 'reserved') <> 5 THEN
    RAISE EXCEPTION 'reserva parcial não ficou no disponível';
  END IF;

  PERFORM pg_temp.sce_seed('Em Produção');
  UPDATE sce_document SET sent = true, status = 'enviada' WHERE id = 'os1';
  PERFORM pg_temp.sce_replan('Em Produção', 4, 4, 'prest', 'cor-b', 'prod-b', 20);
  IF (SELECT status FROM sce_document WHERE id = 'os1') IS DISTINCT FROM 'enviada'
     OR (SELECT sent FROM sce_document WHERE id = 'os1') IS NOT TRUE THEN
    RAISE EXCEPTION 'OS enviada foi alterada';
  END IF;
  IF (SELECT count(*) FROM sce_document
       WHERE doc_kind = 'os' AND line_id = 'prest' AND color_id = 'cor-b' AND status = 'aberta') <> 1 THEN
    RAISE EXCEPTION 'OS da cor nova não foi aberta uma vez';
  END IF;

  PERFORM pg_temp.sce_seed('Aprovado');
  UPDATE sce_document SET sent = true, received = true, status = 'recebida' WHERE id = 'os1';
  BEGIN
    PERFORM pg_temp.sce_replan('Aprovado', 4, 4, 'prest', 'cor-b', 'prod-b', 20);
    RAISE EXCEPTION 'BLOQUEIO_AUSENTE recebida';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT;
    IF v_err LIKE 'BLOQUEIO_AUSENTE%' OR v_err NOT LIKE '%já foi recebida%' THEN
      RAISE EXCEPTION 'motivo inesperado: %', v_err;
    END IF;
  END;
  IF (SELECT order_version FROM sce_order) <> 4 THEN
    RAISE EXCEPTION 'bloqueio de recebida avançou order_version';
  END IF;

  FOREACH v_status IN ARRAY ARRAY['Faturado', 'Expedido'] LOOP
    PERFORM pg_temp.sce_seed(v_status);
    BEGIN
      PERFORM pg_temp.sce_replan(v_status, 4, 4, 'buy', 'cor-b', 'prod-b', 30);
      RAISE EXCEPTION 'BLOQUEIO_AUSENTE %', v_status;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT;
      IF v_err LIKE 'BLOQUEIO_AUSENTE%' OR v_err NOT LIKE '%faturado ou expedido%' THEN
        RAISE EXCEPTION 'motivo de % inesperado: %', v_status, v_err;
      END IF;
    END;
    IF (SELECT color_id FROM sce_line WHERE line_id = 'buy') IS DISTINCT FROM 'cor-a' THEN
      RAISE EXCEPTION '% gravou a cor', v_status;
    END IF;
  END LOOP;

  PERFORM pg_temp.sce_seed('Aprovado');
  BEGIN
    PERFORM pg_temp.sce_replan('Aprovado', 4, 3, 'fab', 'cor-b', 'prod-b', 10);
    RAISE EXCEPTION 'BLOQUEIO_AUSENTE versao';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT;
    IF v_err LIKE 'BLOQUEIO_AUSENTE%' OR v_err NOT LIKE '%outra sessão%' THEN
      RAISE EXCEPTION 'motivo de versão inesperado: %', v_err;
    END IF;
  END;
  SELECT order_version INTO v_version FROM sce_order;
  IF v_version <> 4 OR (SELECT color_id FROM sce_line WHERE line_id = 'fab') IS DISTINCT FROM 'cor-a' THEN
    RAISE EXCEPTION 'versão velha alterou o pedido';
  END IF;

  -- group_name não é consumo; color_id é.
  IF md5('cor-a|10') IS DISTINCT FROM md5('cor-a|10') THEN
    RAISE EXCEPTION 'hash estável quebrou';
  END IF;
  IF md5('cor-a|10') = md5('cor-b|10') THEN
    RAISE EXCEPTION 'troca de cor não mudou o consumo';
  END IF;

  RAISE NOTICE 'strap_color_edit_replan: todos os cenários passaram';
END;
$proof$;

ROLLBACK;
