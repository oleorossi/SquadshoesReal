import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import {
  indexStrapPhysicalFacts,
  isOpenStrapColorOrderStatus,
  type StrapLineFactFlag,
} from '@/lib/strapColorEdit';

/**
 * Fato físico por linha de tira do PV. A query é a mesma para todos os itens
 * (a key não inclui o item), então o painel não dispara N leituras.
 * Falha de leitura não trava a cor: o save continua recusando Faturado e
 * o worker não mexe em OS já enviada.
 */
export function useStrapLinePhysicalFacts(
  saleOrderId: string | null | undefined,
  status: string | null | undefined,
) {
  const open = isOpenStrapColorOrderStatus(status);
  return useQuery({
    queryKey: ['strap-line-physical-facts', saleOrderId],
    enabled: open && !!saleOrderId,
    staleTime: 15_000,
    queryFn: async (): Promise<Record<string, StrapLineFactFlag>> => {
      const [demandsResult, serviceItems, purchases] = await Promise.all([
        supabase
          .from('sale_order_strap_demands')
          .select('id, technical_strap_line_id, fulfilled_m, status')
          .eq('sale_order_id', saleOrderId!)
          .eq('is_current', true),
        supabase
          .from('service_order_items')
          .select('sale_order_strap_demand_id, delivered_at, delivered_qty, line_status, sent_at')
          .eq('sale_order_id', saleOrderId!),
        supabase
          .from('purchase_demand_contributions')
          .select('sale_order_strap_demand_id, accepted_quantity_stock_unit')
          .eq('sale_order_id', saleOrderId!),
      ]);
      if (demandsResult.error) throw demandsResult.error;
      if (serviceItems.error) throw serviceItems.error;
      if (purchases.error) throw purchases.error;
      const demandRows = demandsResult.data || [];
      const demandIds = demandRows.map((row) => row.id);
      const reservations = demandIds.length === 0
        ? { data: [], error: null }
        : await supabase
          .from('material_reservations')
          .select('sale_order_strap_demand_id, status, quantity_consumed')
          .in('sale_order_strap_demand_id', demandIds);
      if (reservations.error) throw reservations.error;
      return indexStrapPhysicalFacts({
        demands: demandRows.map((row) => ({
          id: row.id,
          technicalStrapLineId: row.technical_strap_line_id,
          fulfilledM: Number(row.fulfilled_m) || 0,
          status: row.status,
        })),
        reservations: (reservations.data || []).map((row) => ({
          demandId: row.sale_order_strap_demand_id,
          status: row.status,
          quantityConsumed: Number(row.quantity_consumed) || 0,
        })),
        serviceItems: (serviceItems.data || []).map((row) => ({
          demandId: row.sale_order_strap_demand_id,
          deliveredAt: row.delivered_at,
          deliveredQty: row.delivered_qty,
          lineStatus: row.line_status,
          sentAt: row.sent_at,
        })),
        purchases: (purchases.data || []).map((row) => ({
          demandId: row.sale_order_strap_demand_id,
          acceptedQty: Number(row.accepted_quantity_stock_unit) || 0,
        })),
      });
    },
  });
}
