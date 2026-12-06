import { useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { ArrowUp, ArrowDown, Scales, CircleNotch } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { supabase } from '@/integrations/supabase/client';
import { ManualStockOutDialog } from '@/components/inventory/ManualStockOutDialog';
import type { Product } from '@/types/inventory';
import { searchNormOrFilter } from '@/lib/searchUtils';
import { productsKeys } from '@/lib/queryKeys';
import { NOT_SOLADO_OR, STOCK_BALANCE_SELECT, type StockBalanceProduct } from '@/hooks/useStockBalanceProducts';

export type MoveKind = 'entrada' | 'saida' | 'ajuste';

const KIND_BUTTON: Record<MoveKind, { label: string; icon: typeof ArrowUp }> = {
  entrada: { label: 'Entrada', icon: ArrowUp },
  saida: { label: 'Saída', icon: ArrowDown },
  ajuste: { label: 'Contado', icon: Scales },
};

const MAX_RESULTS = 15;

/**
 * Acha o material e abre a tela "Movimentar estoque" já no tipo certo.
 * Usado em Estoque › Entrada (avulsa), Contagem (contar um material) e
 * Ajuste (saída/ajuste).
 *
 * Antes (até 05/12/2026) carregava TODOS os produtos com useProducts() e
 * filtrava no navegador; agora a busca vai pro servidor (search_norm, só
 * ativos e sem solado, no máximo 15 resultados).
 */
export function StockMovePanel({
  kinds = ['entrada', 'saida', 'ajuste'],
  title = 'Qual material?',
  hint = 'Digite família, cor ou SKU e escolha o tipo.',
}: {
  kinds?: MoveKind[];
  title?: string;
  hint?: string;
}) {
  const [search, setSearch] = useState('');
  const [target, setTarget] = useState<{ product: Product; kind: MoveKind } | null>(null);
  const filter = searchNormOrFilter(search);

  const { data: matches = [], isFetching } = useQuery({
    queryKey: [...productsKeys.all, 'busca-movimentar', filter],
    enabled: !!filter,
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any)
        .from('products')
        .select(STOCK_BALANCE_SELECT)
        .eq('active', true)
        .or(NOT_SOLADO_OR)
        .or(filter)
        .order('name', { ascending: true })
        .limit(MAX_RESULTS);
      if (error) throw error;
      return (data ?? []) as StockBalanceProduct[];
    },
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

  const fmt = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-md border border-border bg-card p-4">
        <div>
          <div className="font-semibold">{title}</div>
          <div className="text-sm text-muted-foreground">{hint}</div>
        </div>
        <SearchInput
          className="max-w-xl"
          inputClassName="h-11 text-base sm:h-10 sm:text-sm"
          placeholder="Ex.: napa soft cappuccino"
          value={search}
          onChange={setSearch}
          debounceMs={250}
        />
      </div>

      {filter && isFetching && matches.length === 0 && (
        <div className="flex justify-center py-6"><CircleNotch className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      )}
      {filter && !isFetching && matches.length === 0 && (
        <p className="text-sm text-muted-foreground">Nenhum material encontrado.</p>
      )}

      {filter && matches.length > 0 && (
        <ul className="divide-y divide-border rounded-md border border-border bg-card">
          {matches.map((p) => {
            const qty = Number(p.quantity) || 0;
            const res = Number(p.reserved_stock) || 0;
            return (
              <li key={p.id} className="flex flex-wrap items-center gap-3 px-3 py-3">
                <div className="min-w-0 flex-1 basis-56">
                  <div className="font-medium">
                    {p.product_groups?.name ?? p.name}{p.color ? `, ${p.color}` : ''}
                  </div>
                  <div className="text-xs text-muted-foreground tabular-nums">
                    Saldo {fmt(qty)} {p.unit}
                    {res > 0 && `, reservado ${fmt(res)}`}
                    {p.sku ? `. SKU ${p.sku}` : ''}
                  </div>
                </div>
                <div className="flex gap-2">
                  {kinds.map((k) => {
                    const { label, icon: Icon } = KIND_BUTTON[k];
                    return (
                      <Button
                        key={k}
                        size="sm"
                        variant={kinds.length === 1 ? 'default' : 'outline'}
                        className="h-10 gap-1 sm:h-8"
                        onClick={() => setTarget({ product: p as unknown as Product, kind: k })}
                      >
                        <Icon className="h-4 w-4" /> {label}
                      </Button>
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {matches.length === MAX_RESULTS && (
        <p className="text-xs text-muted-foreground">Mostrando os {MAX_RESULTS} primeiros. Digite mais para afinar.</p>
      )}

      <ManualStockOutDialog
        open={!!target}
        onOpenChange={(o) => { if (!o) setTarget(null); }}
        product={target?.product ?? null}
        initialKind={target?.kind}
      />
    </div>
  );
}

export default StockMovePanel;
