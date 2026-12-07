import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { RawPurchaseItemRow } from '@/lib/purchaseItemLines';

const PAGE = 1000;

/**
 * Linhas de `purchase_order_items` (só leitura), com o cabeçalho da OC
 * embutido. Por padrão tira as OCs canceladas. Pagina de 1000 em 1000
 * (limite do PostgREST).
 */
export function usePurchaseItemLinesRaw(incluirCanceladas = false) {
  return useQuery({
    queryKey: ['purchase_item_lines_open', incluirCanceladas ? 'com-canceladas' : 'abertas'],
    staleTime: 30_000,
    queryFn: async () => {
      const all: RawPurchaseItemRow[] = [];
      for (let from = 0; ; from += PAGE) {
        let query = supabase
          .from('purchase_order_items')
          .select(
            'id, purchase_order_id, quantity, unit, unit_price, color, grade, strap_variant_id, box_type_id, ' +
            'products(name, sku, category, color, color_hex, supplier_color_code), box_types(nome), ' +
            'purchase_orders!inner(id, order_number, status, approval_status, supplier_id, supplier_name, source_type, source_pv_ids, notes, created_at, promised_date)',
          );
        if (!incluirCanceladas) query = query.not('purchase_orders.status', 'in', '(cancelled,canceled)');
        const { data, error } = await query
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) throw error;
        const rows = (data || []) as unknown as RawPurchaseItemRow[];
        all.push(...rows);
        if (rows.length < PAGE) break;
      }
      return all;
    },
  });
}
