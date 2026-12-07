import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { strapBillingWeek } from '@/lib/billingWeek';
import { isClosedSaleOrder } from '@/lib/saleOrderStateMachine';
import type { StrapOrderMeta } from '@/lib/strapContextFilter';

interface OrderRow {
  id: string;
  order_number: string;
  client_name: string | null;
  status: string | null;
  billing_week: string | null;
  delivery_deadline: string | null;
  deleted_at: string | null;
}

const db = supabase as unknown as {
  from: (name: string) => {
    select: (columns: string) => {
      in: (column: string, values: string[]) => Promise<{ data: unknown; error: unknown }>;
    };
  };
};

function chunk<T>(items: T[], size = 200): T[][] {
  if (items.length <= size) return items.length ? [items] : [];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Pedidos citados por uma demanda de tira, com semana de faturamento. */
export function useStrapOrderMeta(ids: string[]) {
  const unique = [...new Set(ids.filter(Boolean))].sort();
  return useQuery({
    queryKey: ['strap-order-meta', unique.join(',')],
    enabled: unique.length > 0,
    staleTime: 30_000,
    queryFn: async () => {
      const rows: OrderRow[] = [];
      for (const part of chunk(unique)) {
        const { data, error } = await db.from('sale_orders')
          .select('id, order_number, client_name, status, billing_week, delivery_deadline, deleted_at')
          .in('id', part);
        if (error) throw error;
        rows.push(...(Array.isArray(data) ? data as OrderRow[] : []));
      }
      const byId = new Map<string, StrapOrderMeta & { id: string; orderNumber: string; open: boolean }>();
      const byNumber = new Map<string, StrapOrderMeta>();
      for (const row of rows) {
        if (row.deleted_at) continue;
        const meta: StrapOrderMeta = {
          clientName: (row.client_name || '').trim(),
          billingWeek: strapBillingWeek({
            billingWeek: row.billing_week,
            deliveryDeadline: row.delivery_deadline,
          }),
          status: row.status,
        };
        const open = !isClosedSaleOrder(row.status);
        byId.set(row.id, { ...meta, id: row.id, orderNumber: row.order_number, open });
        if (open) byNumber.set(row.order_number, meta);
      }
      return { byId, byNumber };
    },
  });
}
