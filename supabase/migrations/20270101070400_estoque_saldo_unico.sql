-- Estoque · saldo único. Aprovado por Leonardo (card t218s1662, item 1):
-- "vale o saldo das telas (quantity)"; current_stock passa a ser espelho.
--
-- 1) Alinha os produtos com current_stock ≠ quantity (11 com diferença real +
--    2 só de arredondamento em 29/11/2026). Só current_stock muda: nenhum
--    movimento de estoque é gerado e o gatilho de OC automática
--    (trg_auto_purchase_order = AFTER UPDATE OF quantity) não dispara.
-- 2) Daqui pra frente current_stock é sempre = quantity (gatilho BEFORE).
--    A coluna e as views continuam existindo por compatibilidade; escrita só
--    em current_stock é ignorada (o saldo de verdade muda pelo comando de
--    estoque, que grava quantity).
-- Snapshot antes/depois: /workspace/ajuste-estoque/unificacao_saldos.csv

CREATE OR REPLACE FUNCTION public.tg_products_mirror_current_stock()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.current_stock := NEW.quantity;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.tg_products_mirror_current_stock() IS
  'Saldo único: products.current_stock é espelho de products.quantity (decisão 29/11/2026).';

DROP TRIGGER IF EXISTS trg_zz_products_mirror_current_stock ON public.products;
CREATE TRIGGER trg_zz_products_mirror_current_stock
  BEFORE INSERT OR UPDATE OF quantity, current_stock ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.tg_products_mirror_current_stock();

-- Alinhamento único (UPDATE OF current_stock: não dispara OC automática nem
-- movimento; o gatilho acima arredonda para a escala de current_stock).
UPDATE public.products
   SET current_stock = quantity
 WHERE current_stock IS DISTINCT FROM quantity;

COMMENT ON COLUMN public.products.current_stock IS
  'LEGADO — espelho de quantity (gatilho trg_zz_products_mirror_current_stock). Use quantity.';
