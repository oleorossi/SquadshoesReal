import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { CircleNotch, CheckCircle } from '@phosphor-icons/react';
import { supabase } from '@/integrations/supabase/client';
import { productsKeys } from '@/lib/queryKeys';
import { CompactPagination } from '@/components/inventory/CompactPagination';

const PAGE_SIZE = 50;

/**
 * Estoque › Saldo › Zerados (ex-aba "Alertas" / "Central de notificações").
 *
 * Mesma regra do card "Estoque zerado" do Painel (`@/lib/stockAlerts`):
 * ativo, não solado, quantidade = 0. A consulta é feita no servidor, paginada.
 *
 * Antes (até 05/12/2026) a aba chamava `getDashboardNotifications()` — contas
 * a pagar, vendas e pedidos do financeiro — e somava esses números no título
 * "Central de notificações", mas a lista mostrava só os zerados: o número do
 * topo não batia com a lista e a tela carregava dados que não são de estoque.
 */
export function ZeradosPanel({ compact = false }: { compact?: boolean }) {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const { data, isLoading, error } = useQuery({
    queryKey: [...productsKeys.all, 'zerados', page],
    queryFn: async () => {
      const from = (page - 1) * PAGE_SIZE;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error, count } = await (supabase as any)
        .from('products')
        .select('id, name, sku, color, unit, category, location, product_groups(name)', { count: 'exact' })
        .eq('active', true)
        .eq('quantity', 0)
        // Mesmo critério de isSoleProduct(): categoria exatamente "solado" (sem caixa).
        .or('category.is.null,category.not.ilike.solado')
        .order('name', { ascending: true })
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw error;
      return { rows: data ?? [], total: count ?? 0 };
    },
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });

  if (isLoading) {
    return <div className="flex justify-center py-12"><CircleNotch className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  }
  if (error) {
    return <p className="py-6 text-center text-sm text-destructive">Não foi possível carregar. Tente de novo.</p>;
  }
  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  if (total === 0) {
    return (
      <div className="flex flex-col items-center gap-2 py-12 text-center">
        <CheckCircle className="h-8 w-8 text-success" />
        <p className="font-medium">Nenhum material zerado.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Materiais ativos com saldo zero (solado fica em Solados). A compra continua sendo por pedido de venda: zerado não quer dizer que precisa comprar.
      </p>
      <ul className="divide-y divide-border rounded-md border border-border bg-card">
        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
        {rows.map((p: any) => (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => navigate(`/estoque/${p.id}`)}
              className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-muted/40"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">
                  {p.product_groups?.name ?? p.name}{p.color ? `, ${p.color}` : ''}
                </div>
                <div className="text-xs text-muted-foreground">
                  {[p.category, p.sku ? `SKU ${p.sku}` : null, !compact && p.location ? p.location : null].filter(Boolean).join('. ')}
                </div>
              </div>
              <span className="shrink-0 tabular-nums text-sm text-destructive">0 {p.unit ?? ''}</span>
            </button>
          </li>
        ))}
      </ul>
      <CompactPagination page={page} totalPages={Math.max(1, Math.ceil(total / PAGE_SIZE))} totalItems={total} itemLabel="zerados" onChange={setPage} />
    </div>
  );
}

export default ZeradosPanel;
