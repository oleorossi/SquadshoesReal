import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowClockwise as RefreshCw,
  ArrowLeft,
  CircleNotch as Loader2,
  Stack,
  Warning as AlertTriangle,
} from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Panel } from '@/components/ui/panel';
import { SearchInput } from '@/components/ui/search-input';
import { gruposCompraPorTipo, useCompraPorTipo } from '@/hooks/useCompraPorTipo';
import type { CompraGrupo, CompraOcVista, CompraPvLinha } from '@/lib/compraPorTipo';
import { formatShortageQuantity } from '@/hooks/useSaleOrderMaterialShortages';
import { statusLabelOf } from '@/lib/purchaseItemLines';
import { cn } from '@/lib/utils';

function todayIso(): string {
  const d = new Date();
  const z = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return 'sem data';
  const [y, m, day] = iso.slice(0, 10).split('-');
  if (!y || !m || !day) return iso;
  return `${day}/${m}/${y}`;
}

function qty(value: number, unit: string | null): string {
  return formatShortageQuantity(value, unit);
}

function DateText({ iso, alert = true }: { iso: string | null; alert?: boolean }) {
  const late = alert && !!iso && iso < todayIso();
  return (
    <span className={cn('tabular-nums', late ? 'text-destructive' : 'text-muted-foreground')}>
      {formatDate(iso)}
    </span>
  );
}

function BuyFigure({ group, prominent = false }: { group: CompraGrupo; prominent?: boolean }) {
  const unit = group.buyUnit || group.unit;
  const covered = group.aComprarQty <= 0.0001;
  return (
    <span className={cn(
      'tabular-nums',
      covered
        ? 'font-sans text-xl font-medium text-muted-foreground'
        : prominent
          ? 'font-display text-3xl leading-none text-foreground md:text-4xl'
          : 'font-display text-2xl leading-none text-foreground',
    )}>
      {qty(group.aComprarQty, unit)}
    </span>
  );
}

function PvList({ pvs, showColor }: { pvs: Array<CompraPvLinha & { color?: string | null }>; showColor?: boolean }) {
  if (pvs.length === 0) return null;
  return (
    <ul>
      {pvs.map((pv) => (
        <li key={pv.saleOrderId} className="border-b border-border py-3 last:border-b-0 lg:flex lg:items-baseline lg:justify-between lg:gap-4">
          <div className="min-w-0">
            <Link
              to={`/sales?pv=${pv.saleOrderId}`}
              className="font-medium text-foreground underline-offset-2 hover:underline"
            >
              {pv.pvNumber || 'Pedido'}
            </Link>
            <p className="break-words text-sm text-muted-foreground">
              {pv.clientName || 'Sem cliente'}
              {' '}
              <span className="text-foreground/80">{pv.pvStatus}</span>
              {showColor && pv.color ? ` ${pv.color}` : ''}
            </p>
            <p className="text-sm">
              <DateText iso={pv.neededAt || pv.deliveryDate} />
              {pv.deliveryDate && pv.neededAt && pv.deliveryDate !== pv.neededAt && (
                <span className="text-muted-foreground"> entrega {formatDate(pv.deliveryDate)}</span>
              )}
            </p>
          </div>
          <p className="mt-1 whitespace-nowrap text-base tabular-nums text-foreground lg:mt-0 lg:shrink-0 lg:text-right">
            {qty(pv.neededQty, pv.unit)}
          </p>
        </li>
      ))}
    </ul>
  );
}

function OcList({ ocs }: { ocs: CompraOcVista[] }) {
  if (ocs.length === 0) {
    return <p className="py-2 text-sm text-muted-foreground">Nenhuma OC aberta deste item.</p>;
  }
  return (
    <ul>
      {ocs.map((oc) => (
        <li key={`${oc.purchaseOrderId}:${oc.productId}`} className="border-b border-border py-3 last:border-b-0 lg:flex lg:items-baseline lg:justify-between lg:gap-4">
          <div className="min-w-0">
            <Link
              to={`/purchase-orders/per-pv?aba=todas&open=${oc.purchaseOrderId}`}
              className="font-medium text-foreground underline-offset-2 hover:underline"
            >
              {oc.poNumber || 'OC'}
            </Link>
            <p className="break-words text-sm text-muted-foreground">
              {statusLabelOf(oc.status)}
              {oc.supplierName ? ` ${oc.supplierName}` : ''}
              {oc.color ? ` ${oc.color}` : ''}
            </p>
            <p className="text-sm">
              <DateText iso={oc.needDate} alert={false} />
              {!oc.countsAsCover && (
                <span className="text-muted-foreground"> não entra no saldo</span>
              )}
            </p>
          </div>
          <p className="mt-1 whitespace-nowrap text-base tabular-nums text-foreground lg:mt-0 lg:shrink-0 lg:text-right">
            {qty(oc.openQty, oc.unit)}
          </p>
        </li>
      ))}
    </ul>
  );
}

function GroupDetail({ group, onBack }: { group: CompraGrupo; onBack: () => void }) {
  const interna = group.modo === 'tira_interna';
  const pvs = group.colors.flatMap((c) => c.pvs.map((pv) => ({ ...pv, color: c.color })))
    .sort((a, b) => (a.urgency < b.urgency ? -1 : a.urgency > b.urgency ? 1 : 0));
  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Button type="button" variant="ghost" size="sm" className="mb-2 -ml-2 lg:hidden" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" /> Tipos
          </Button>
          <h2 className="break-words font-display text-3xl leading-none text-foreground lg:text-4xl">
            {group.groupName}
          </h2>
          {interna && group.baseLabel && (
            <p className="mt-2 max-w-prose text-sm text-muted-foreground">
              {`A compra desta tira é ${group.baseLabel}, na ordem de tira. Essa ordem não cobre o cabedal, que continua no grupo do material.`}
            </p>
          )}
        </div>
      </div>

      <div className="border-y border-border py-4 lg:hidden">
        <p className="text-sm text-muted-foreground">A comprar</p>
        <div className="mt-1"><BuyFigure group={group} prominent /></div>
        <p className="mt-3 break-words text-sm text-muted-foreground">
          {`Necessária ${qty(group.neededQty, group.unit)}. Estoque ${qty(group.stockOnHand, group.unit)}. Em OC ${qty(group.emOcQty, interna ? group.buyUnit : group.unit)}.`}
        </p>
      </div>
      <dl className="hidden grid-cols-4 gap-x-6 border-y border-border py-4 lg:grid">
        <div>
          <dt className="text-sm text-muted-foreground">A comprar</dt>
          <dd className="mt-1"><BuyFigure group={group} prominent /></dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Necessária</dt>
          <dd className="mt-1 tabular-nums text-xl text-foreground">{qty(group.neededQty, group.unit)}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Estoque</dt>
          <dd className="mt-1 tabular-nums text-xl text-foreground">{qty(group.stockOnHand, group.unit)}</dd>
          {group.stockCoverQty > 0.0001 && (
            <p className="text-sm text-muted-foreground">cobre {qty(group.stockCoverQty, group.unit)}</p>
          )}
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Em OC</dt>
          <dd className="mt-1 whitespace-nowrap tabular-nums text-xl text-foreground">{qty(group.emOcQty, interna ? group.buyUnit : group.unit)}</dd>
          {group.emOcRascunhoQty > 0.0001 && (
            <p className="text-sm text-muted-foreground">rascunho {qty(group.emOcRascunhoQty, group.unit)}</p>
          )}
        </div>
      </dl>

      <section>
        <h3 className="mb-2 text-sm text-muted-foreground">Cores</h3>
        <ul className="border-y border-border lg:hidden">
          {group.colors.map((color) => (
            <li key={color.productId} className="border-b border-border py-3 last:border-b-0">
              <p className="break-words font-medium text-foreground">{color.color || color.productName}</p>
              <p className="mt-1 whitespace-nowrap tabular-nums text-foreground">
                {qty(color.aComprarQty, interna ? group.buyUnit : color.unit)}
              </p>
              <p className="mt-1 break-words text-sm text-muted-foreground">
                {`Necessária ${qty(color.neededQty, color.unit)}. Estoque ${qty(color.stockOnHand, color.unit)}. Em OC ${qty(color.emOcQty, interna ? group.buyUnit : color.unit)}.`}
              </p>
            </li>
          ))}
        </ul>
        <div className="hidden lg:block">
        <table className="mt-3 w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th className="py-2 pr-3 font-normal">Cor</th>
              <th className="py-2 pr-3 text-right font-normal">Necessária</th>
              <th className="py-2 pr-3 text-right font-normal">Estoque</th>
              <th className="py-2 pr-3 text-right font-normal">Em OC</th>
              <th className="py-2 text-right font-normal">A comprar</th>
            </tr>
          </thead>
          <tbody>
            {group.colors.map((color) => (
              <tr key={color.productId} className="border-b border-border">
                <td className="py-2 pr-3 text-foreground">{color.color || color.productName}</td>
                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{qty(color.neededQty, color.unit)}</td>
                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{qty(color.stockOnHand, color.unit)}</td>
                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{qty(color.emOcQty, color.unit)}</td>
                <td className="whitespace-nowrap py-2 text-right tabular-nums font-medium">
                  {qty(color.aComprarQty, interna ? group.buyUnit : color.unit)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section>
          <h3 className="mb-1 text-sm text-muted-foreground">Pedidos</h3>
          <PvList pvs={pvs} showColor={group.colors.length > 1} />
        </section>
        <section>
          <h3 className="mb-1 text-sm text-muted-foreground">Ordens de compra</h3>
          <OcList ocs={group.ocs} />
        </section>
      </div>
    </div>
  );
}

export default function CompraPorTipoPanel() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const tipo = params.get('grupo') ?? '';
  const query = useCompraPorTipo();

  const allGroups = useMemo(() => gruposCompraPorTipo(query.data, ''), [query.data]);
  const groups = useMemo(() => gruposCompraPorTipo(query.data, q), [query.data, q]);
  const selected = groups.find((g) => g.groupKey === tipo) ?? null;

  const patch = (mutate: (next: URLSearchParams) => void) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      mutate(next);
      return next;
    }, { replace: true });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <SearchInput
          className="w-full sm:flex-1"
          value={q}
          onChange={(value) => patch((next) => {
            if (value) next.set('q', value);
            else next.delete('q');
          })}
          placeholder="Buscar tipo ou cor — strass, off white, solado"
          resultCount={groups.length}
          totalCount={allGroups.length}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-1.5"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          <RefreshCw className={cn('h-3.5 w-3.5', query.isFetching && 'animate-spin')} />
          Atualizar
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Só pedidos aprovados e em produção. Faturado, expedido, cancelado, rascunho e pendente ficam de fora.
      </p>

      {query.isLoading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" /> Carregando tipos…
        </div>
      ) : query.isError ? (
        <EmptyState
          icon={AlertTriangle}
          title="Não foi possível carregar a compra por tipo"
          description="Tente atualizar. Se persistir, confira a conexão com o banco."
          action={(
            <Button type="button" size="sm" variant="outline" onClick={() => void query.refetch()}>
              Tentar de novo
            </Button>
          )}
        />
      ) : allGroups.length === 0 ? (
        <EmptyState
          icon={Stack}
          title="Nada a comprar nesses pedidos"
          description="Pedidos aprovados e em produção não têm demanda aberta de material, tira, solado ou palmilha."
        />
      ) : groups.length === 0 ? (
        <EmptyState
          icon={Stack}
          title="Nenhum tipo com esse nome ou cor"
          description="Tente o nome do grupo, como tira strass, ou a cor, como off white."
        />
      ) : (
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)]">
          <Panel flush className={cn('min-w-0', selected && 'max-lg:hidden')}>
            <ul aria-label="Tipos de item">
              {groups.map((group) => {
                const active = group.groupKey === tipo;
                const cores = group.colors.length;
                return (
                  <li key={group.groupKey} className="border-b border-border last:border-b-0">
                    <button
                      type="button"
                      aria-current={active ? 'true' : undefined}
                      onClick={() => patch((next) => next.set('grupo', group.groupKey))}
                      className={cn(
                        'flex w-full flex-col items-start gap-1 px-3 py-3 text-left lg:flex-row lg:items-start lg:justify-between lg:gap-3',
                        'hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        active && 'bg-muted/50',
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block font-display text-xl leading-none text-foreground">
                          {group.groupName}
                        </span>
                        <span className="mt-1 block text-sm text-muted-foreground">
                          {cores === 1 ? '1 cor' : `${cores} cores`}
                          {', '}
                          <DateText iso={group.urgency === '9999-99-99' ? null : group.urgency} />
                        </span>
                      </span>
                      <span className="whitespace-nowrap text-left lg:shrink-0 lg:text-right">
                        <BuyFigure group={group} />
                        <span className="mt-1 block text-sm text-muted-foreground">
                          {group.aComprarQty <= 0.0001 ? 'coberto' : (internaLabel(group))}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Panel>

          <Panel className={cn('min-w-0 p-4 lg:p-5', !selected && 'max-lg:hidden')}>
            {selected ? (
              <GroupDetail group={selected} onBack={() => patch((next) => next.delete('grupo'))} />
            ) : (
              <p className="py-10 text-center text-sm text-muted-foreground">
                Escolha um tipo para ver cores, estoque, ordens e os pedidos que puxam a compra.
              </p>
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}

function internaLabel(group: CompraGrupo): string {
  return group.modo === 'tira_interna' ? 'da tira' : 'a comprar';
}
