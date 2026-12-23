import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { EmptyState } from '@/components/ui/empty-state';
import { Panel } from '@/components/ui/panel';
import { SearchInput } from '@/components/ui/search-input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useMinWidth } from '@/hooks/useMinWidth';
import { useProducts } from '@/hooks/useProducts';
import { supabase } from '@/integrations/supabase/client';
import { MagnifyingGlass as Search } from '@phosphor-icons/react';

interface UsageRow {
  source: string;
  sheet_id: string;
  sheet_code: string | null;
  sheet_name: string | null;
  detail: string | null;
}

export default function OndeEUsado() {
  const wide = useMinWidth(768);
  const { data: products = [] } = useProducts();
  const [q, setQ] = useState('');
  const [productId, setProductId] = useState<string | null>(null);

  const matches = useMemo(() => {
    const term = q.trim().toLocaleLowerCase('pt-BR');
    if (!term) return [];
    return products
      .filter((p) => `${p.name} ${p.sku ?? ''}`.toLocaleLowerCase('pt-BR').includes(term))
      .slice(0, 12);
  }, [products, q]);

  const usage = useQuery({
    queryKey: ['material-usage', productId],
    enabled: !!productId && wide,
    queryFn: async (): Promise<UsageRow[]> => {
      const product = products.find((p) => p.id === productId);
      const { data, error } = await supabase.rpc('list_material_usage' as never, {
        p_product_id: productId,
        p_group_id: product?.group_id ?? null,
      } as never);
      if (error) throw error;
      return (data ?? []) as UsageRow[];
    },
  });

  if (!wide) {
    return (
      <div className="space-y-3">
        <EditorialPageHeader
          sectionLabel="Estoque"
          title="Onde é usado"
          description="Esta consulta fica no iPad e no computador."
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <EditorialPageHeader
        sectionLabel="Estoque"
        title="Onde é usado"
        description="Fichas que usam o material: solado, tiras, componentes diretos, BOM, grupos e variantes."
      />
      <SearchInput value={q} onChange={setQ} placeholder="Buscar material, solado ou tira" />
      {matches.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {matches.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setProductId(p.id)}
              className="rounded-md border border-border bg-card px-3 py-1.5 text-sm hover:bg-muted/40"
            >
              {p.name}
            </button>
          ))}
        </div>
      )}
      <Panel flush>
        {!productId ? (
          <EmptyState icon={Search} title="Escolha um material" description="A lista mostra todas as fichas que o usam." />
        ) : usage.isError ? (
          <p className="p-4 text-sm text-destructive">Não foi possível consultar o uso.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Ficha</TableHead>
                <TableHead>Origem</TableHead>
                <TableHead>Detalhe</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(usage.data ?? []).map((row, i) => (
                <TableRow key={`${row.sheet_id}-${row.source}-${i}`}>
                  <TableCell>{row.sheet_code || row.sheet_name || '—'}</TableCell>
                  <TableCell className="font-mono text-xs">{row.source}</TableCell>
                  <TableCell>{row.detail || '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
    </div>
  );
}
