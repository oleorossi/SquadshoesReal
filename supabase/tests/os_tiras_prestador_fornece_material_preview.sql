-- Prévia somente leitura (não grava). Use depois de aplicar a migration
-- 20270109010000 em um ambiente de teste, ou rode o SELECT equivalente
-- documentado no PR. Nunca aplicar este arquivo contra produção como DML.
--
-- SELECT public.preview_contractor_supplied_strap_os(id, true)
--   FROM sale_orders WHERE order_number IN ('PV-00268','PV-00250');
SELECT 1;
