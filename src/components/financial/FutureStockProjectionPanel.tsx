import { useQuery } from '@tanstack/react-query';
import { EmptyState } from '@/components/ui/empty-state';
import { Panel } from '@/components/ui/panel';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useMinWidth } from '@/hooks/useMinWidth';
import { supabase } from '@/integrations/supabase/client';
import { CalendarBlank } from '@phosphor-icons/react';

interface Row {
  product_id: string;
  product_name: string;
  day: string;
  physical_qty: number;
  reserved_qty: number;
  incoming_qty: number;
  projected_qty: number;
  suggested_purchase_qty: number;
}

export function FutureStockProjectionPanel() {
  const wide = useMinWidth(768);
  const query = useQuery({
    queryKey: ['future-stock-projection'],
    enabled: wide,
    queryFn: async (): Promise<Row[]> => {
      const { data, error } = await supabase.rpc('list_future_stock_projection' as never, { p_days: 28 } as never);
      if (error) throw error;
      return (data ?? []) as Row[];
    },
  });

  if (!wide) {
    return <p className="text-sm text-muted-foreground">O estoque futuro fica no iPad e no computador.</p>;
  }
  if (query.isError) {
    return <p className="text-sm text-destructive">Não foi possível carregar o estoque futuro.</p>;
  }
  const rows = query.data ?? [];
  if (!query.isLoading && rows.length === 0) {
    return <EmptyState icon={CalendarBlank} title="Sem projeção" description="Não há material reservado nem OC confirmada no horizonte." />;
  }

  return (
    <Panel flush>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Material</TableHead>
            <TableHead>Dia</TableHead>
            <TableHead className="text-right">Físico</TableHead>
            <TableHead className="text-right">Reservado</TableHead>
            <TableHead className="text-right">OC confirmada</TableHead>
            <TableHead className="text-right">Projetado</TableHead>
            <TableHead className="text-right">Comprar</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.slice(0, 200).map((r) => (
            <TableRow key={`${r.product_id}-${r.day}`}>
              <TableCell>{r.product_name}</TableCell>
              <TableCell>{r.day}</TableCell>
              <TableCell className="text-right tabular-nums">{Number(r.physical_qty)}</TableCell>
              <TableCell className="text-right tabular-nums">{Number(r.reserved_qty)}</TableCell>
              <TableCell className="text-right tabular-nums">{Number(r.incoming_qty)}</TableCell>
              <TableCell className="text-right tabular-nums">{Number(r.projected_qty)}</TableCell>
              <TableCell className="text-right tabular-nums">{Number(r.suggested_purchase_qty)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Panel>
  );
}
