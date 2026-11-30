-- Recebimento canônico (financial_entries) keyed pelo título, não pelo PV.
--
-- #777 gravava reference_id = sale_order_id. PV com 2+ parcelas então
-- compartilhava o mesmo lançamento: pagar a 1ª quitava a 2ª na tela,
-- e estornar uma parcela estornava as outras.
--
-- Novos lançamentos usam accounts_receivable.id. Recibos 1:1 (um título
-- por PV) são reescritos aqui. PV com várias parcelas e recibo ainda no
-- UUID do pedido fica sem dono até conciliação — não espalha o valor.

UPDATE public.financial_entries e
   SET reference_id = ar.id
  FROM public.accounts_receivable ar
 WHERE e.type = 'receita'
   AND e.reference_type IN ('recebimento', 'receipt')
   AND e.reference_id IS NOT NULL
   AND e.reference_id = ar.sale_order_id
   AND ar.sale_order_id IS NOT NULL
   AND NOT EXISTS (
     SELECT 1
       FROM public.accounts_receivable other
      WHERE other.sale_order_id = ar.sale_order_id
        AND other.id IS DISTINCT FROM ar.id
   );
