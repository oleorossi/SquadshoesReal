import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

export function useMotorPositions() {
  return useQuery({
    queryKey: ['production-motor-order'],
    staleTime: 15_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('production_motor_order' as never);
      if (error) throw error;
      const byOrder = new Map<string, number>();
      const byItem = new Map<string, number>();
      const bySaleOrder = new Map<string, number>();
      for (const row of (data ?? []) as Array<Record<string, unknown>>) {
        const pos = Number(row.motor_position) || 0;
        if (row.order_id) byOrder.set(String(row.order_id), pos);
        if (row.sale_order_item_id) byItem.set(String(row.sale_order_item_id), pos);
        if (row.sale_order_id) {
          const id = String(row.sale_order_id);
          const prev = bySaleOrder.get(id);
          if (prev == null || pos < prev) bySaleOrder.set(id, pos);
        }
      }
      return { byOrder, byItem, bySaleOrder };
    },
  });
}
