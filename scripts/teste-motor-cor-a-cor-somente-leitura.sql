-- Validação da ordem "cor a cor" com dados reais — SOMENTE LEITURA.
-- Uso (psql, banco de produção): psql "$DATABASE_URL" -f scripts/teste-motor-cor-a-cor-somente-leitura.sql
-- Tudo roda dentro de BEGIN … ROLLBACK: a migration é aplicada só nesta transação e
-- desfeita no fim. Nada é gravado. NÃO use no SQL Editor sem o ROLLBACK final.
BEGIN;

CREATE TEMP TABLE _antes ON COMMIT DROP AS
  SELECT m.motor_position AS pos, m.order_key, m.color, m.is_frozen, m.order_id, m.sale_order_id, m.item_class
    FROM public.production_motor_order() m;

\ir ../supabase/migrations/20270103080000_motor_ordem_cor_a_cor.sql

-- Fila antes × depois (congelados não podem mudar de posição)
SELECT n.motor_position AS pos_depois, a.pos AS pos_antes, so.order_number AS pv, o.order_number AS op,
       n.color, n.item_class, n.pairs, n.billing_anchor, n.is_frozen
  FROM public.production_motor_order() n
  LEFT JOIN _antes a ON a.order_key = n.order_key
  LEFT JOIN public.orders o ON o.id = n.order_id
  LEFT JOIN public.sale_orders so ON so.id = n.sale_order_id
 ORDER BY n.motor_position;

SELECT (SELECT count(*) FROM _antes a JOIN public.production_motor_order() n USING (order_key)
         WHERE a.is_frozen AND a.pos <> n.motor_position) AS congelados_que_mudaram_de_posicao;

-- Trocas de cor na fila (antes × depois)
SELECT (SELECT count(*) FROM (SELECT color, lag(color) OVER (ORDER BY pos) p FROM _antes) t
         WHERE p IS NOT NULL AND color IS DISTINCT FROM p) AS trocas_de_cor_antes,
       (SELECT count(*) FROM (SELECT color, lag(color) OVER (ORDER BY motor_position) p
                                FROM public.production_motor_order()) t
         WHERE p IS NOT NULL AND color IS DISTINCT FROM p) AS trocas_de_cor_depois;

ROLLBACK;
