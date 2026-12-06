import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleNotch as Loader2, Package, Warning as AlertTriangle, Factory } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { SearchInput } from '@/components/ui/search-input';
import { searchMatchesAllTerms } from '@/lib/searchUtils';
import { SoleReceiptDialog } from '@/components/soles-hub/SoleReceiptDialog';
import {
  billingLabel,
  fetchInjectionPlan,
  groupByOrder,
  type OrderInjection,
  type OrderInjectionSole,
} from '@/lib/soleInjectionPlan';

const fmt = (v: number) => Math.round(v).toLocaleString('pt-BR');

/**
 * Entrada de solado pedido a pedido — operacional, inclusive no iPhone (t435u).
 * Lista os PVs na fila de faturamento com o que ainda falta chegar por
 * numeração; "Dar entrada" abre o lançamento do que chegou.
 */
export default function SoleReceiptView() {
  const [search, setSearch] = useState('');
  const [receipt, setReceipt] = useState<{ order: OrderInjection; sole: OrderInjectionSole } | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ['sole_injection_plan', 'entrada'],
    queryFn: () => fetchInjectionPlan({}),
    staleTime: 30_000,
  });
  const orders = useMemo(() => {
    const rows = (data?.rows ?? []).filter((r) => r.origem !== 'seguranca' && r.sale_order_id);
    const filtered = search.trim()
      ? rows.filter((r) => searchMatchesAllTerms(search, r.order_number, r.client_name, r.sole_name, r.color, r.sku))
      : rows;
    return groupByOrder(filtered);
  }, [data, search]);

  if (isLoading) {
    return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  }
  if (error) return <EmptyState icon={AlertTriangle} title="Não foi possível carregar" description={(error as Error).message} />;
  if (data?.missing) {
    return <EmptyState icon={Factory} title="Entrada pedido a pedido aguardando atualização do banco" description="A migration 20270105010000 ainda não foi aplicada." />;
  }

  return (
    <div className="space-y-3" data-view="entrada">
      <div className="space-y-1">
        <h2 className="text-base font-semibold">Entrada de solado pedido a pedido</h2>
        <p className="text-sm text-muted-foreground">
          Escolha o PV e lance o que chegou por numeração. Vai para o pedido o que ele precisa; o resto vira estoque livre e cobre a fila.
        </p>
      </div>
      <SearchInput value={search} onChange={setSearch} placeholder="PV, cliente, solado…" className="w-full sm:w-72" inputClassName="h-10 text-sm" />
      {orders.length === 0 ? (
        <EmptyState size="sm" icon={Package} title="Nenhum PV esperando solado" />
      ) : orders.map((o, i) => (
        <div key={o.key} className="rounded-lg border border-border bg-card p-3 space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <div className="min-w-0">
              <p className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
                {i + 1}º na fila · fatura {billingLabel(o.billing_week)}
              </p>
              <p className="font-mono text-base font-bold">{o.order_number}
                <span className="ml-2 font-sans text-sm font-normal text-muted-foreground">{o.client_name?.trim()}</span>
              </p>
            </div>
          </div>
          {o.soles.map((s) => {
            const falta = s.sizes.map((c) => ({ k: c.size_key, v: Math.max(c.necessario - c.do_pedido, 0) })).filter((c) => c.v > 0);
            const totalFalta = falta.reduce((a, c) => a + c.v, 0);
            return (
              <div key={`${s.product_id}-${s.origem}`} className="space-y-1.5 border-t border-border/60 pt-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">{s.sole_name}{s.color ? ` · ${s.color}` : ''}</span>
                  {s.sku && <span className="font-mono text-xs text-muted-foreground">{s.sku}</span>}
                  {s.origem === 'furo' && <Badge variant="warning-soft">furo</Badge>}
                  {s.oc_numeros.length > 0 && <span className="font-mono text-xs text-muted-foreground">{s.oc_numeros.join(', ')}</span>}
                </div>
                <div className="flex flex-wrap gap-1">
                  {falta.map((c) => (
                    <span key={c.k} className="inline-flex items-baseline gap-1 rounded-md border border-border bg-muted/30 px-1.5 py-0.5 font-mono text-xs tabular-nums">
                      <span className="text-muted-foreground">{c.k}</span><span className="font-semibold">{fmt(c.v)}</span>
                    </span>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">falta chegar <span className="font-mono text-foreground">{fmt(totalFalta)}</span> pares</span>
                  <Button size="sm" onClick={() => setReceipt({ order: o, sole: s })} className="h-9">
                    <Package className="mr-1 h-4 w-4" aria-hidden="true" />Dar entrada
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      ))}
      {receipt && (
        <SoleReceiptDialog open onOpenChange={(v) => { if (!v) setReceipt(null); }} order={receipt.order} sole={receipt.sole} />
      )}
    </div>
  );
}
