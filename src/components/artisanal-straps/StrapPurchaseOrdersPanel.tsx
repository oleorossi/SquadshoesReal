import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { EmptyState } from '@/components/ui/empty-state';
import { Panel } from '@/components/ui/panel';
import { Badge } from '@/components/ui/badge';
import { ShoppingBag } from '@phosphor-icons/react';

interface StrapPurchaseOrderRow {
  id: string;
  order_number: string;
  status: string | null;
  notes: string | null;
  supplier_name: string | null;
  created_at: string;
}

export function StrapPurchaseOrdersPanel() {
  const query = useQuery({
    queryKey: ['purchase_orders', 'pedido-de-tiras'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('purchase_orders')
        .select('id, order_number, status, notes, supplier_name, created_at')
        .ilike('notes', '%Pedido de tiras%')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as StrapPurchaseOrderRow[];
    },
  });

  if (query.isLoading) {
    return <p className="text-sm text-muted-foreground">Lendo as OCs de tiras…</p>;
  }
  if (query.isError) {
    return <p className="text-sm text-destructive">Não foi possível ler as OCs de tiras.</p>;
  }

  const rows = query.data ?? [];
  return (
    <Panel
      eyebrow="COMPRAS"
      title="OCs de Tiras"
      subtitle="Ordens com a observação Pedido de tiras. A compra da napa fica aqui; a OS de mão de obra fica na aba de prestadores."
    >
      {rows.length === 0 ? (
        <EmptyState
          icon={ShoppingBag}
          title="Nenhuma OC de tiras"
          description="Quando o motor gerar uma compra com Pedido de tiras, ela aparece nesta lista."
          size="sm"
        />
      ) : (
        <ul className="divide-y divide-border/60">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <Link
                  className="font-medium text-foreground underline-offset-2 hover:underline"
                  to={`/purchase-orders/per-pv?aba=todas&q=${encodeURIComponent(row.order_number)}`}
                >
                  {row.order_number}
                </Link>
                <p className="truncate text-sm text-muted-foreground">
                  {row.supplier_name || 'Fornecedor não informado'}
                  {row.notes ? ` · ${row.notes}` : ''}
                </p>
              </div>
              <Badge variant="outline">{row.status || 'Sem status'}</Badge>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
