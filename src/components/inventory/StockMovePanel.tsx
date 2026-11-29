import { useMemo, useState } from 'react';
import { ArrowUp, ArrowDown, Scales } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { useProducts } from '@/hooks/useProducts';
import { ManualStockOutDialog } from '@/components/inventory/ManualStockOutDialog';
import type { Product } from '@/types/inventory';
import { isBalanceCandidate, type BalanceInput } from '@/lib/stockBalances';

type Kind = 'entrada' | 'saida' | 'ajuste';

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Estoque › Movimentar — acha o material e abre a mesma tela "Movimentar
 * estoque" (Entrada · Saída · Ajuste) sem precisar caçar o ícone na lista.
 */
export function StockMovePanel() {
  const { data: products = [] } = useProducts();
  const [search, setSearch] = useState('');
  const [target, setTarget] = useState<{ product: Product; kind: Kind } | null>(null);

  const matches = useMemo(() => {
    const words = norm(search).split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    return (products as (Product & BalanceInput)[])
      .filter(isBalanceCandidate)
      .filter((p) => {
        const hay = norm(`${p.product_groups?.name ?? ''} ${p.name} ${p.color ?? ''} ${p.sku ?? ''}`);
        return words.every((w) => hay.includes(w));
      })
      .slice(0, 15);
  }, [products, search]);

  return (
    <div className="space-y-4">
      <div className="border border-border bg-background p-4 space-y-3">
        <div>
          <div className="text-sm font-semibold">Qual material?</div>
          <div className="text-xs text-muted-foreground">Digite família, cor ou SKU e escolha o tipo: entrada, saída ou ajuste (contado).</div>
        </div>
        <SearchInput
          className="max-w-xl"
          inputClassName="h-10"
          placeholder="Ex.: napa soft cappuccino"
          value={search}
          onChange={setSearch}
          debounceMs={120}
          autoFocus
        />
      </div>

      {search.trim() && matches.length === 0 && (
        <p className="text-sm text-muted-foreground">Nenhum material encontrado.</p>
      )}

      <div className="divide-y divide-border border border-border bg-background">
        {matches.map((p) => {
          const qty = Number(p.quantity) || 0;
          const res = Number(p.reserved_stock) || 0;
          return (
            <div key={p.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
              <div className="min-w-[240px] flex-1">
                <div className="text-sm font-medium">
                  {p.product_groups?.name ?? p.name}{p.color ? ` · ${p.color}` : ''}
                </div>
                <div className="font-mono text-[11px] text-muted-foreground">
                  {p.sku || '—'} · saldo {qty.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} {p.unit}
                  {res > 0 && ` · reservado ${res.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}`}
                </div>
              </div>
              <div className="flex gap-1.5">
                <Button size="sm" variant="outline" className="h-8 gap-1 text-success" onClick={() => setTarget({ product: p, kind: 'entrada' })}>
                  <ArrowUp className="h-3.5 w-3.5" /> Entrada
                </Button>
                <Button size="sm" variant="outline" className="h-8 gap-1 text-destructive" onClick={() => setTarget({ product: p, kind: 'saida' })}>
                  <ArrowDown className="h-3.5 w-3.5" /> Saída
                </Button>
                <Button size="sm" variant="outline" className="h-8 gap-1" onClick={() => setTarget({ product: p, kind: 'ajuste' })}>
                  <Scales className="h-3.5 w-3.5" /> Ajuste
                </Button>
              </div>
            </div>
          );
        })}
      </div>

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
