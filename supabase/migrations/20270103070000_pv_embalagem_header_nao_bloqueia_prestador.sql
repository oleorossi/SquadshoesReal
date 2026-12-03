-- pv_embalagem_header_nao_bloqueia_prestador_20270103070000
-- #844 (20270102011000) tornou packaging_mode / box_grouping neutros para OP:
-- o save vai pelo caminho production-neutral e o trigger reconcilia a caixa.
--
-- O bloqueio de prestador (assert_sale_order_update_keeps_production / PZ124)
-- corre ANTES desse caminho e ainda lia sale_order_header_production_changed,
-- que ficou com a lista antiga. Trocar só a embalagem num PV com OS aberta
-- (caso comum: cabedal no Ateliê) recusava o save com
-- header_changed_with_contractor — nada gravado, embalagem antiga no débito.
--
-- Mesmos campos de sale_order_update_is_production_neutral depois de #844:
-- produto/qtd de embalagem e terceirização do cabeçalho continuam fabris;
-- modo e agrupamento de caixa não.

CREATE OR REPLACE FUNCTION public.sale_order_header_production_changed(
  p_sale_order_id uuid,
  p_header jsonb
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_so public.sale_orders%ROWTYPE;
  v_header jsonb := COALESCE(p_header, '{}'::jsonb);
BEGIN
  -- pv_embalagem_header_nao_bloqueia_prestador_20270103070000
  -- (espelha sale_order_update_is_production_neutral após 20270102011000)
  SELECT * INTO v_so FROM public.sale_orders WHERE id = p_sale_order_id;
  IF NOT FOUND THEN
    RETURN true;
  END IF;
  RETURN (v_header ? 'packaging_product_id'
           AND NULLIF(btrim(v_header ->> 'packaging_product_id'), '')::uuid
               IS DISTINCT FROM v_so.packaging_product_id)
      OR (v_header ? 'packaging_quantity'
           AND COALESCE(NULLIF(v_header ->> 'packaging_quantity', '')::numeric, 0)
               IS DISTINCT FROM COALESCE(v_so.packaging_quantity, 0))
      OR (v_header ? 'outsource_to_contractor_id'
           AND NULLIF(btrim(v_header ->> 'outsource_to_contractor_id'), '')::uuid
               IS DISTINCT FROM v_so.outsource_to_contractor_id)
      OR (v_header ? 'outsource_to_sector'
           AND NULLIF(btrim(v_header ->> 'outsource_to_sector'), '')
               IS DISTINCT FROM v_so.outsource_to_sector);
END;
$fn$;

COMMENT ON FUNCTION public.sale_order_header_production_changed(uuid, jsonb) IS
  'Cabeçalho fabril para PZ124 / consentimento de OP. packaging_mode e box_grouping NÃO entram: a troca só reconcilia caixa no caminho neutro (20270102011000).';
