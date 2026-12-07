-- 20270108040000_tira_oc_aprovada_linha_sem_contribuicao_nao_derruba_commit.sql (idempotente: CREATE OR REPLACE; sem tabela nova)
-- 3o defeito achado ao aplicar o PV-00268 (06/12/2026, 20:47 BRT): o lote do worker de tiras falhou no COMMIT com
-- "Item de OC de tira sem contribuicao canonica estrutural".
--
-- Causa: as OCs de tira com fornecedor nascem 'approved' (aprovacao dispensada) e o motor continua emendando enquanto
-- snapshot_locked_at IS NULL (mesma regra do fix A, 20270108020000). Num mesmo lote o motor cria/ajusta a linha da OC
-- (napa agrupada, strap_variant_id NULL) e, em outro job do mesmo lote, a demanda e suspensa/replanejada: as
-- contribuicoes da linha ficam TODAS canceladas ou desligadas por um instante (o proximo replanejamento as religa --
-- foi o que aconteceu com a OC-01509 as 20:52 e o que a simulacao mostra para OC-01528/01534 do PV-00250).
-- O gatilho DIFERIDO trg_assert_strap_purchase_order_item_origin exige contribuicao viva no COMMIT e derrubava o lote
-- inteiro (todos os PVs da fila), mesmo sem nada estrutural errado.
--
-- Correcao (minima, mesmo espirito do fix A): o gatilho tolera SOMENTE a linha que, no COMMIT,
--   * pertence a OC 'strap_demand' em status 'approved', snapshot_locked_at IS NULL, exported_at IS NULL,
--     fora das congeladas OC-01313/OC-01314;
--   * nao tem NENHUMA contribuicao viva (status fora de cancelled/superseded) -- ou seja, esta momentaneamente orfa;
--   * nao tem recebimento.
-- Linha com contribuicao viva invalida (produto/variante/OC divergentes) continua sendo rejeitada como antes.
-- OC draft/pending, travada, exportada ou recebida: regra antiga, sem mudanca.
-- Linhas orfas persistentes ficam visiveis (strap_purchase_item_has_canonical_origin continua false para elas) e
-- sao tratadas pela decisao do Leonardo -- este fix nao remove nem cancela OC.
-- Nao mexe em auto_motor_enabled nem em urgent_release_without_material.
CREATE OR REPLACE FUNCTION public.tg_assert_strap_purchase_order_item_origin()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- A linha atual é a âncora da prova. Um evento diferido cujo item já não
  -- existe é apenas um tombstone intermediário; itens sobreviventes de OC de
  -- tira continuam obrigados a provar produto, variante e contribuição.
  IF EXISTS (
    SELECT 1
      FROM public.purchase_order_items current_item
      JOIN public.purchase_orders current_order
        ON current_order.id = current_item.purchase_order_id
     WHERE current_item.id = NEW.id
       AND current_order.source_type = 'strap_demand'
       AND NOT public.strap_purchase_item_has_canonical_origin(current_item.id)
       -- tira_oc_aprovada_linha_sem_contribuicao_20270108040000: linha momentaneamente
       -- orfa de OC aprovada destravada (o motor religa no proximo replanejamento).
       AND NOT (
         current_order.status = 'approved'
         AND current_order.snapshot_locked_at IS NULL
         AND current_order.exported_at IS NULL
         AND current_order.order_number NOT IN ('OC-01313', 'OC-01314')
         AND coalesce(current_item.received_quantity, 0) = 0
         AND current_item.received_at IS NULL
         AND NOT EXISTS (
           SELECT 1
             FROM public.purchase_demand_contributions c
            WHERE c.purchase_order_item_id = current_item.id
              AND c.status NOT IN ('cancelled', 'superseded')
         )
       )
  ) THEN
    RAISE EXCEPTION 'Item de OC de tira sem contribuicao canonica estrutural';
  END IF;
  RETURN NEW;
END;
$function$;
