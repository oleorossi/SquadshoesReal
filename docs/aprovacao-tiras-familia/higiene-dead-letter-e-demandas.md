# Higiene da fila e das demandas (sem efeito em saldo/OC)

## Jobs `dead_letter` (20)

Podem ser anotados e passados para `cancelled` com uma nota de higiene. Não mexe em estoque nem em OC. SQL proposto (só após conferir os 20 ids):

```sql
-- NÃO EXECUTAR SEM APROVAÇÃO. Só jobs já em dead_letter.
-- BEGIN;
-- UPDATE public.strap_demand_jobs
--    SET status = 'cancelled',
--        last_error = left(coalesce(last_error, '') ||
--          ' | higiene 20270101067600: era dead_letter, sem efeito em saldo/OC', 2000),
--        updated_at = now()
--  WHERE status = 'dead_letter'
-- RETURNING id, source_type, source_id, last_error;
-- -- ROLLBACK;
```

A migration automática **não** aplica esse UPDATE: triggers da fila podem recusar a transição. Por isso a higiene fica neste pacote.

## Demandas `superseded`

Há milhares de demandas superseded (referenciadas por `purchase_demand_contributions`, `material_reservations` e `supersedes_demand_id`). **Não apagar.** Não há arquivo automático. Se no futuro houver tabela de arquivo, só mover linhas sem referência e sem trigger de saldo.

Contagens de referência (fase 1): demandas current ≈ 499; superseded ≈ 15.441. Jobs: completed 1304, cancelled 1206, dead_letter 20.
