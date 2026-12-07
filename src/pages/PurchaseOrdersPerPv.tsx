import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useBuscaAvancadaOc } from '@/hooks/useBuscaAvancadaOc';
import { usePurchaseOrders, useSaleOrderNumbersByIds, type PurchaseOrder } from '@/hooks/usePurchaseOrders';
import { isPerPvPurchaseOrder } from '@/lib/perPvPurchasing';
import {
  buildPerPvGroups,
  ordersShownInGroup,
  pvStatusLabel,
} from '@/lib/perPvPurchaseOrderList';
import { PageHeaderOrToolbar } from '@/components/layout/PageHeaderOrToolbar';
import { Panel } from '@/components/ui/panel';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { EmptyState } from '@/components/ui/empty-state';
import { CircleNotch as Loader2, ShoppingCart, CaretRight, ListChecks } from '@phosphor-icons/react';
import { formatMoney } from '@/lib/utils';

const STATUS_LABEL: Record<string, string> = {
  pending: 'Pendente', approved: 'Aprovada', sent: 'Enviada',
  parcial: 'Parcial', received: 'Recebida', cancelled: 'Cancelada', canceled: 'Cancelada',
  draft: 'Rascunho', suggested: 'Sugerida',
};
const fmtDate = (iso: string) => { try { return new Date(iso).toLocaleDateString('pt-BR'); } catch { return '—'; } };

/**
 * Canal dedicado "Compras por Pedido" — lista OCs source_type='per_pv'
 * agrupadas por PV. Pedidos ativos e OCs abertas vêm primeiro; grupos só com
 * OC cancelada, ou cujo PV não existe mais / está cancelado, ficam atrás do
 * toggle "mostrar canceladas/antigas". A aba Todas também lista essas OCs
 * abertas; esta aba é o recorte por pedido.
 */
export interface PurchaseOrdersPerPvProps {
  /** Dentro de Ordens de compra › Por pedido (sem cabeçalho próprio). */
  embedded?: boolean;
}

export default function PurchaseOrdersPerPv({ embedded = false }: PurchaseOrdersPerPvProps = {}) {
  // Só as OCs do canal por pedido, filtradas no servidor (antes: todas as OCs).
  const { data: orders = [], isLoading } = usePurchaseOrders({ scope: 'per_pv' });
  const perPv = useMemo(() => orders.filter(isPerPvPurchaseOrder), [orders]);
  const [showCancelled, setShowCancelled] = useState(false);
  const busca = useBuscaAvancadaOc();
  useEffect(() => {
    if (!busca.filtros.incluirAntigas) setShowCancelled(false);
  }, [busca.filtros.incluirAntigas]);
  const mostrarAntigas = showCancelled || busca.filtros.incluirAntigas;
  const perPvFiltrado = useMemo(() => {
    if (!busca.recorte) return perPv;
    return perPv.filter((order) => busca.passaOc(order.id, mostrarAntigas));
  }, [perPv, busca, mostrarAntigas]);

  const allPvIds = useMemo(
    () => Array.from(new Set(perPvFiltrado.flatMap((o) => o.source_pv_ids || []))),
    [perPvFiltrado],
  );
  const { data: pvNums = [] } = useSaleOrderNumbersByIds(allPvIds);

  const built = useMemo(
    () => buildPerPvGroups(perPvFiltrado as PurchaseOrder[], pvNums),
    [perPvFiltrado, pvNums],
  );

  const visibleGroups = useMemo(
    () => (mostrarAntigas ? built.groups : built.groups.filter((g) => !g.hiddenByDefault)),
    [built.groups, mostrarAntigas],
  );

  return (
    <div className={embedded ? 'w-full space-y-4' : 'w-full space-y-4 page-enter editorial-stagger'}>
      <PageHeaderOrToolbar
        embedded={embedded}
        sectionLabel="COMPRAS · POR PEDIDO"
        title="Compras por Pedido"
        description="Ordens de Compra geradas a partir de pedidos (PV), separadas do MRP/ondas"
        actions={
          <Link to="/purchase-orders/per-pv?aba=itens" className="text-sm text-primary hover:underline flex items-center gap-1">
            <ListChecks className="h-3.5 w-3.5" /> Todos os itens
          </Link>
        }
      />

      {built.hiddenGroupCount > 0 && (
        <div className="flex items-center gap-2 text-sm">
          <Checkbox
            id="show-cancelled-per-pv"
            checked={mostrarAntigas}
            onCheckedChange={(v) => {
              const ligado = !!v;
              setShowCancelled(ligado);
              busca.definir({ ...busca.filtros, incluirAntigas: ligado });
            }}
          />
          <Label htmlFor="show-cancelled-per-pv" className="font-normal cursor-pointer text-muted-foreground">
            Mostrar canceladas/antigas ({built.hiddenOcCount} OC{built.hiddenOcCount === 1 ? '' : 's'} · {built.hiddenGroupCount} pedido{built.hiddenGroupCount === 1 ? '' : 's'})
          </Label>
        </div>
      )}

      {isLoading || (busca.recorte && !busca.pronta) ? (
        <div className="flex items-center justify-center gap-2 py-16 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" /> Carregando...
        </div>
      ) : visibleGroups.length === 0 ? (
        <EmptyState
          icon={ShoppingCart}
          title={busca.recorte ? 'Nenhuma OC neste filtro' : 'Nenhuma OC por pedido ativa'}
          description={
            built.hiddenGroupCount > 0
              ? 'As OCs canceladas e as de pedidos que não existem mais estão atrás de "Mostrar canceladas/antigas".'
              : 'Abra um PV e use "Gerar ordem de compra", ou selecione vários pedidos na lista para gerar em lote.'
          }
        />
      ) : (
        visibleGroups.map((g) => {
          const shown = ordersShownInGroup(g, mostrarAntigas);
          const groupTotal = mostrarAntigas
            ? shown.reduce((s, o) => s + Number(o.total_value || 0), 0)
            : g.openTotal;
          return (
            <Panel key={g.pvId} flush>
              {g.pvId === '—' ? (
                <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-muted/30 border-b">
                  <div className="flex items-center gap-2 text-sm font-semibold min-w-0 flex-wrap">
                    <ShoppingCart className="h-4 w-4 text-muted-foreground shrink-0" />
                    <span className="truncate">{g.pvNumber}</span>
                    <Badge variant="outline" className="text-xs">{shown.length} OC(s)</Badge>
                  </div>
                  <span className="text-sm tabular-nums text-muted-foreground shrink-0">{formatMoney(groupTotal)}</span>
                </div>
              ) : (
                <Link
                  to={`/purchase-orders/per-pv?aba=itens&pv=${encodeURIComponent(g.pvNumber)}&agrupar=fornecedor`}
                  aria-label={`Ver todos os itens de ${g.pvNumber}`}
                  className="flex min-h-[48px] items-center justify-between gap-2 px-4 py-2.5 bg-muted/30 border-b hover:bg-muted/60 transition-colors"
                >
                  <div className="flex items-center gap-2 text-sm font-semibold min-w-0 flex-wrap">
                    <ShoppingCart className="h-4 w-4 text-muted-foreground shrink-0" />
                    <span className="truncate">{g.pvNumber}</span>
                    <Badge variant="outline" className="text-xs font-normal">{pvStatusLabel(g)}</Badge>
                    <Badge variant="outline" className="text-xs">{shown.length} OC(s)</Badge>
                  </div>
                  <span className="flex items-center gap-1.5 shrink-0">
                    <span className="text-sm tabular-nums text-muted-foreground">{formatMoney(groupTotal)}</span>
                    <span className="hidden text-xs text-primary sm:inline">ver itens</span>
                    <CaretRight className="h-4 w-4 text-primary" aria-hidden="true" />
                  </span>
                </Link>
              )}
              <div className="sm:hidden divide-y">
                {shown.map((o) => (
                  <div key={o.id} className="px-4 py-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-mono text-xs font-semibold">{o.order_number}</div>
                        <div className={`text-sm truncate ${o.supplier_id ? '' : 'text-amber-600 dark:text-amber-400 font-medium'}`}>{o.supplier_name}</div>
                        <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                          <Badge variant="outline" className="text-xs">{STATUS_LABEL[o.status] || o.status}</Badge>
                          <span>{fmtDate(o.created_at)}</span>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-sm tabular-nums font-medium">{formatMoney(o.total_value)}</div>
                        <Link to={`/purchase-orders/per-pv?aba=todas&open=${o.id}`} className="text-xs text-primary hover:underline">abrir OC</Link>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden sm:block">
              <Table className="[&_td]:py-2 [&_th]:py-2">
                <TableHeader>
                  <TableRow className="[&_th]:text-xs [&_th]:text-muted-foreground">
                    <TableHead>Nº OC</TableHead>
                    <TableHead>Fornecedor</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead>Criada em</TableHead>
                    <TableHead className="text-right">Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((o) => (
                    <TableRow key={o.id}>
                      <TableCell className="font-mono text-xs">{o.order_number}</TableCell>
                      <TableCell className={o.supplier_id ? '' : 'text-amber-600 dark:text-amber-400 font-medium'}>{o.supplier_name}</TableCell>
                      <TableCell><Badge variant="outline" className="text-xs">{STATUS_LABEL[o.status] || o.status}</Badge></TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(o.total_value)}</TableCell>
                      <TableCell className="text-muted-foreground text-xs">{fmtDate(o.created_at)}</TableCell>
                      <TableCell className="text-right">
                        <Link to={`/purchase-orders/per-pv?aba=todas&open=${o.id}`} className="text-xs text-primary hover:underline">abrir OC</Link>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              </div>
            </Panel>
          );
        })
      )}
    </div>
  );
}
