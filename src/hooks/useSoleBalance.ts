/**
 * Saldo de solado (físico − empenho de todos os PVs aprovados), por numeração.
 *
 * Spec: specs/solado-empenho-pedidos-aprovados.md.
 * RPCs (migration 20270103060000): sole_balance_for_products,
 * sole_commitment_orders, sole_balance_summary.
 *
 * Enquanto a migration não estiver aplicada, cai nas RPCs antigas
 * (sole_stock_matrix / sole_stock_orders) para a tela não quebrar — mas aí só
 * conta PV Em Produção, como antes.
 */
import { useMemo } from 'react';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { fetchSoleBalanceRows, isMissingRpc, num } from '@/lib/soleBalanceApi';
import {
  mapCommitmentOrderRow,
  mapSummaryRow,
  type SoleBalanceSummaryRow,
  type SoleCommitmentOrderRow,
} from '@/lib/soleBalance';

export const soleBalanceKey = (ids: string[]) => ['sole-balance', ...ids] as const;
export const soleCommitmentOrdersKey = (productId: string | null) => ['sole-commitment-orders', productId] as const;
export const soleBalanceSummaryKey = ['sole-balance-summary'] as const;

/** Chamar depois de qualquer entrada/ajuste de solado. */
export function invalidateSoleBalanceQueries(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: ['sole-balance'] });
  queryClient.invalidateQueries({ queryKey: ['sole-commitment-orders'] });
  queryClient.invalidateQueries({ queryKey: soleBalanceSummaryKey });
}

export { fetchSoleBalanceRows };

export function useSoleBalance(productId: string | null) {
  const ids = useMemo(() => (productId ? [productId] : []), [productId]);
  return useQuery({
    queryKey: soleBalanceKey(ids),
    enabled: ids.length > 0,
    queryFn: () => fetchSoleBalanceRows(ids),
    staleTime: 30_000,
    gcTime: 5 * 60_000,
  });
}

export function useSoleCommitmentOrders(productId: string | null) {
  return useQuery({
    queryKey: soleCommitmentOrdersKey(productId),
    enabled: !!productId,
    queryFn: async (): Promise<SoleCommitmentOrderRow[]> => {
      const { data, error } = await supabase.rpc(
        'sole_commitment_orders' as never,
        { p_product_id: productId } as never,
      );
      if (!error) return ((data ?? []) as SoleCommitmentOrderRow[]).map(mapCommitmentOrderRow);
      if (!isMissingRpc(error)) throw error;
      const old = await supabase.rpc('sole_stock_orders' as never, { p_product_id: productId } as never);
      if (old.error) throw old.error;
      return ((old.data ?? []) as Array<Record<string, unknown>>).map(r => mapCommitmentOrderRow({
        sale_order_id: String(r.sale_order_id),
        order_number: (r.order_number as string) ?? null,
        client_name: (r.client_name as string) ?? null,
        pv_status: (r.pv_status as string) ?? null,
        billing_monday: (r.billing_monday as string) ?? null,
        priority: (r.priority as number) ?? null,
        origem: 'reserva',
        size_key: String(r.size_key),
        size_ord: (r.size_ord as number) ?? null,
        empenhado: num(r.consumo),
        com_estoque: num(r.consumo) - num(r.falta),
        sem_estoque: num(r.falta),
      }));
    },
    staleTime: 30_000,
    gcTime: 5 * 60_000,
  });
}

/** Um total por solado para a lista lateral. Vazio se a migration não existe. */
export function useSoleBalanceSummary() {
  return useQuery({
    queryKey: soleBalanceSummaryKey,
    queryFn: async (): Promise<Map<string, SoleBalanceSummaryRow>> => {
      const { data, error } = await supabase.rpc('sole_balance_summary' as never, { p_product_ids: null } as never);
      if (error) {
        if (isMissingRpc(error)) return new Map();
        throw error;
      }
      return new Map(((data ?? []) as SoleBalanceSummaryRow[]).map(r => [r.product_id, mapSummaryRow(r)]));
    },
    staleTime: 60_000,
    gcTime: 5 * 60_000,
  });
}
