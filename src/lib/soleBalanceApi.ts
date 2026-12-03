/**
 * Leitura do saldo de solado (físico − empenho dos PVs aprovados).
 * Separado do hook para o `soleAvailability` (lib) usar sem depender de React.
 */
import { supabase } from '@/integrations/supabase/client';
import { mapBalanceRow, type SoleBalanceRow } from '@/lib/soleBalance';

export const num = (v: unknown) => Number(v) || 0;

export function isMissingRpc(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  const msg = `${error.code ?? ''} ${error.message ?? ''}`.toLowerCase();
  return /could not find|does not exist|42883|pgrst202/.test(msg);
}

let balanceRpcSupported: boolean | null = null;

export async function fetchSoleBalanceRows(
  productIds: string[],
  excludeSaleOrderId?: string | null,
): Promise<SoleBalanceRow[]> {
  const ids = [...new Set(productIds.filter(Boolean))];
  if (ids.length === 0) return [];

  if (balanceRpcSupported !== false) {
    const { data, error } = await supabase.rpc(
      'sole_balance_for_products' as never,
      { p_product_ids: ids, p_exclude_sale_order_id: excludeSaleOrderId ?? null } as never,
    );
    if (!error) {
      balanceRpcSupported = true;
      return ((data ?? []) as SoleBalanceRow[]).map(mapBalanceRow);
    }
    if (!isMissingRpc(error)) throw error;
    balanceRpcSupported = false;
  }

  // Fallback (migration ainda não aplicada): matriz antiga.
  const rows = await Promise.all(ids.map(async (id) => {
    const { data, error } = await supabase.rpc('sole_stock_matrix' as never, { p_product_id: id } as never);
    if (error) throw error;
    return ((data ?? []) as Array<Record<string, unknown>>).map(r => mapBalanceRow({
      product_id: id,
      size_key: String(r.size_key),
      size_ord: (r.size_ord as number | null) ?? null,
      fisico: num(r.estoque),
      empenhado: num(r.empenhado) + num(r.falta),
      em_compra: num(r.em_compra),
    }));
  }));
  return rows.flat();
}

