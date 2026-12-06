import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { fetchAllPages } from '@/lib/supabasePaginate';
import { productsKeys } from '@/lib/queryKeys';
import type { BalanceInput } from '@/lib/stockBalances';

/**
 * Colunas que a aba Saldo usa (≈12), em vez das ~40 do PRODUCT_LIST_SELECT.
 * O filtro vai pro servidor: só ativos e sem solado (solado tem tela própria).
 * Antes a aba baixava TODOS os produtos (inclusive inativos e solados) e
 * filtrava no navegador.
 */
export const STOCK_BALANCE_SELECT =
  'id, name, sku, color, unit, category, quantity, reserved_stock, unit_price, location, active, group_id, product_groups(name)';

export interface StockBalanceProduct extends BalanceInput {
  group_id?: string | null;
}

/** Filtro PostgREST: categoria vazia ou que não contém "solado". */
export const NOT_SOLADO_OR = 'category.is.null,category.not.ilike.%solado%';

export function useStockBalanceProducts() {
  return useQuery({
    // Prefixo productsKeys.all: invalidateProducts() (entrada, ajuste, contagem) recarrega.
    queryKey: [...productsKeys.all, 'saldo-enxuto'],
    queryFn: () =>
      fetchAllPages<StockBalanceProduct>((from, to) =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase as any)
          .from('products')
          .select(STOCK_BALANCE_SELECT)
          .eq('active', true)
          .or(NOT_SOLADO_OR)
          .order('name', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to),
      ),
    staleTime: 60_000,
  });
}
