-- Tira artesanal (ex.: Meia Cana): a base sem purchase_price derrubava a fila
-- inteira de tiras do PV.
--
-- Sintoma (PV-00268, cliente LNG 10, NL03 Meia Cana 10mm Champagne): o job de
-- demanda de tiras do PV foi para dead_letter e nenhuma demanda nasceu
-- (nem Meia Cana, nem Strass), então o Ateliê › Tiras nunca listou a linha e
-- nenhuma OC/OS de tira foi gerada.
--
-- Causa: upsert_strap_purchase_contribution lia só products.purchase_price. A base
-- (GLOW METALIC CHAMPAGNE) tem unit_price = 19,90 e purchase_price NULL, então a
-- contribuição saía com preço 0. materialize_strap_purchase_orders cria a OC de
-- tira já aprovada (fornecedor existe) e o trigger tg_validate_purchase_order_item
-- recusa linha de OC não aberta com preço <= 0: "Quantidade e preco da linha de
-- OC devem ser positivos". A exceção derrubava o process_strap_demand_job inteiro
-- (todas as linhas do PV), 8 tentativas e dead_letter.
--
-- Correção (corpo vivo, por substituição de texto; falha alto se divergiu):
--   1) preço = purchase_price, senão unit_price (mesma regra do Ateliê e da OC
--      automática de materiais);
--   2) sem preço em nenhum dos dois, a contribuição vira PROVISÓRIA: cai na OC
--      draft "Pedido de tiras" para preencher o preço, em vez de estourar a fila.
--
-- Não aplica dado: não reenfileira job, não cria OC/OS. Não liga flags.
-- Marcador: tira_base_preco_unit_price_20270107010000

DO $patch$
DECLARE
  v_fn regprocedure :=
    'public.upsert_strap_purchase_contribution(uuid,uuid,uuid,numeric,date,date,integer,integer,smallint,uuid)'::regprocedure;
  v_def text;
  v_old_price text := 'v_price := coalesce(v_product.purchase_price, 0);';
  v_new_price text :=
    '-- tira_base_preco_unit_price_20270107010000: preço de compra, senão preço cadastrado.' || E'\n  '
    || 'v_price := coalesce(nullif(v_product.purchase_price, 0), nullif(v_product.unit_price, 0), 0);';
  v_old_prov text := 'v_provisional := v_supplier.id IS NULL;';
  v_new_prov text :=
    '-- Sem preço algum: OC provisória (draft) em vez de linha de OC aprovada com preço 0.' || E'\n  '
    || 'v_provisional := v_supplier.id IS NULL OR v_price <= 0;';
  v_hits integer;
BEGIN
  v_def := pg_get_functiondef(v_fn);
  IF position('tira_base_preco_unit_price_20270107010000' IN v_def) > 0 THEN
    RAISE NOTICE 'upsert_strap_purchase_contribution já corrigida (tira_base_preco_unit_price_20270107010000)';
    RETURN;
  END IF;

  v_hits := (length(v_def) - length(replace(v_def, v_old_price, ''))) / length(v_old_price);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'upsert_strap_purchase_contribution divergiu: trecho do preço achado % vez(es), esperado 1', v_hits;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_old_prov, ''))) / length(v_old_prov);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'upsert_strap_purchase_contribution divergiu: trecho provisório achado % vez(es), esperado 1', v_hits;
  END IF;

  v_def := replace(v_def, v_old_price, v_new_price);
  v_def := replace(v_def, v_old_prov, v_new_prov);
  EXECUTE v_def;
END
$patch$;
