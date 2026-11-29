-- APROVAÇÃO (c) — Elástico Especial G 20/25/30 mm e Tira chata 16 mm
-- são COMPRADOS PRONTOS.
-- NÃO EXECUTAR SEM APROVAÇÃO EXPLÍCITA.
-- A migration 20270101067600 já mapeia Hub↔grupo e cria a medida 16 mm
-- com origem_padrao='sempre_sku_acabado'. Este script só altera o GRUPO.

BEGIN;

UPDATE public.product_groups
   SET strap_origin = 'comprar_pronto',
       strap_uses_napa = false
 WHERE id IN (
         'a20b0000-7c52-4776-958f-fb49e7835920', -- ELÁSTICO ESPECIAL G 20MM
         'a25b0000-7c52-4776-958f-fb49e7835925', -- ELÁSTICO ESPECIAL G 25MM
         'a30b0000-7c52-4776-958f-fb49e7835930', -- ELÁSTICO ESPECIAL G 30MM
         'ade47386-6e24-4cbf-87a8-d86eaf1a0fc6'  -- TIRA CHATA 16MM
       )
 RETURNING id, name, strap_origin, strap_uses_napa;

-- ROLLBACK;
-- COMMIT;
