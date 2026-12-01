import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowClockwise as RefreshCw,
  MagnifyingGlass,
  Plus,
  Warning,
} from '@phosphor-icons/react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { SearchInput } from '@/components/ui/search-input';
import { Panel } from '@/components/ui/panel';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useArtisanalStrapNeeds } from '@/hooks/useArtisanalStrapNeeds';
import {
  coverageStatusLabel,
  demandStatusLabel,
  filterArtisanalStrapNeeds,
  formatDeadline,
  formatMeters,
  formatPairs,
  type StrapNeedCoverageStatus,
} from '@/lib/artisanalStrapNeeds';

const STATUS_OPTIONS: Array<{ value: 'all' | StrapNeedCoverageStatus; label: string }> = [
  { value: 'all', label: 'Todos os status' },
  { value: 'falta', label: 'Falta' },
  { value: 'na_rua', label: 'Na rua' },
  { value: 'completo', label: 'Completo' },
];

function statusClass(status: StrapNeedCoverageStatus): string {
  if (status === 'completo') return 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300';
  if (status === 'na_rua') return 'bg-amber-500/15 text-amber-800 dark:text-amber-300';
  return 'bg-red-500/15 text-red-800 dark:text-red-300';
}

function Qty({ label, value, unit = 'm', emphasize = false }: { label: string; value: number; unit?: string; emphasize?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`font-mono text-sm tabular-nums ${emphasize ? 'font-bold text-foreground' : 'text-foreground'}`}>
        {formatMeters(value)} {unit}
      </p>
    </div>
  );
}

export function ArtisanalStrapNeedsBoard({ embedded = false }: { embedded?: boolean }) {
  const query = useArtisanalStrapNeeds(true);
  const [search, setSearch] = useState('');
  const [strap, setStrap] = useState('all');
  const [order, setOrder] = useState('all');
  const [contractor, setContractor] = useState('all');
  const [status, setStatus] = useState<'all' | StrapNeedCoverageStatus>('all');

  const board = query.data;
  const filtered = useMemo(() => {
    if (!board) return { lines: [], totals: [] };
    return filterArtisanalStrapNeeds(board, {
      search,
      strap: strap === 'all' ? undefined : strap,
      order: order === 'all' ? undefined : order,
      contractor: contractor === 'all' ? undefined : contractor,
      status,
    });
  }, [board, search, strap, order, contractor, status]);

  const strapOptions = useMemo(
    () => [...new Set((board?.lines ?? []).map((line) => line.strapName))].sort((a, b) => a.localeCompare(b)),
    [board],
  );
  const orderOptions = useMemo(
    () => [...new Set((board?.lines ?? []).map((line) => line.orderNumber))].sort((a, b) => a.localeCompare(b)),
    [board],
  );
  const contractorOptions = useMemo(
    () => [...new Set((board?.lines ?? []).flatMap((line) => line.contractors))].sort((a, b) => a.localeCompare(b)),
    [board],
  );

  const missingTotal = filtered.lines.reduce((sum, line) => sum + line.missingM, 0);
  const neededTotal = filtered.lines.reduce((sum, line) => sum + line.neededM, 0);

  if (query.isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (query.isError) {
    return (
      <Alert variant="destructive">
        <Warning className="h-4 w-4" />
        <AlertTitle>Não foi possível carregar a necessidade de tiras</AlertTitle>
        <AlertDescription className="space-y-3">
          <p>Os pedidos ativos não responderam. Nada foi alterado no banco.</p>
          <Button size="sm" variant="outline" className="min-h-11 gap-2" onClick={() => query.refetch()}>
            <RefreshCw className="h-4 w-4" /> Tentar de novo
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-4 pb-28 lg:pb-10">
      {!embedded && (
        <p className="text-sm text-muted-foreground">
          Só entram pedidos ativos (não faturados, entregues ou cancelados). A quantidade vem da grade e da ficha técnica.
        </p>
      )}

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <div className="rounded-lg border border-border bg-card px-3 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Pedidos</p>
          <p className="font-mono text-xl font-bold tabular-nums">{orderOptions.length}</p>
        </div>
        <div className="rounded-lg border border-border bg-card px-3 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Linhas</p>
          <p className="font-mono text-xl font-bold tabular-nums">{filtered.lines.length}</p>
        </div>
        <div className="rounded-lg border border-border bg-card px-3 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Necessário</p>
          <p className="font-mono text-xl font-bold tabular-nums">{formatMeters(neededTotal)} m</p>
        </div>
        <div className="rounded-lg border border-border bg-card px-3 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Falta</p>
          <p className="font-mono text-xl font-bold tabular-nums">{formatMeters(missingTotal)} m</p>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <div className="lg:col-span-2">
          <SearchInput
            className="min-h-11 w-full"
            value={search}
            onChange={setSearch}
            placeholder="Buscar pedido, cliente, tira, cor ou OS"
            resultCount={filtered.lines.length}
            totalCount={board?.lines.length || 0}
          />
        </div>
        <Select value={strap} onValueChange={setStrap}>
          <SelectTrigger className="min-h-11" aria-label="Filtrar por tira">
            <SelectValue placeholder="Tira" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas as tiras</SelectItem>
            {strapOptions.map((name) => (
              <SelectItem key={name} value={name}>{name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={order} onValueChange={setOrder}>
          <SelectTrigger className="min-h-11" aria-label="Filtrar por pedido">
            <SelectValue placeholder="Pedido" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos os pedidos</SelectItem>
            {orderOptions.map((name) => (
              <SelectItem key={name} value={name}>{name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="grid grid-cols-2 gap-2 sm:col-span-2 lg:col-span-1 lg:grid-cols-1">
          <Select value={contractor} onValueChange={setContractor}>
            <SelectTrigger className="min-h-11" aria-label="Filtrar por prestador">
              <SelectValue placeholder="Prestador" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos os prestadores</SelectItem>
              {contractorOptions.map((name) => (
                <SelectItem key={name} value={name}>{name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={status} onValueChange={(value) => setStatus(value as 'all' | StrapNeedCoverageStatus)}>
            <SelectTrigger className="min-h-11" aria-label="Filtrar por status">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              {STATUS_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="flex justify-start sm:justify-end">
        <Button size="sm" variant="outline" className="min-h-11 gap-2" onClick={() => query.refetch()}>
          <RefreshCw className="h-4 w-4" /> Atualizar
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(280px,360px)_minmax(0,1fr)]">
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Totais por tira</h2>
          {filtered.totals.length === 0 ? (
            <Panel>
              <EmptyState
                icon={MagnifyingGlass}
                title="Nenhuma tira neste filtro"
                description="Ajuste a busca ou os filtros para ver as necessidades dos pedidos ativos."
                size="sm"
              />
            </Panel>
          ) : (
            <div className="space-y-2">
              {filtered.totals.map((total) => {
                const selected = strap === total.strapName;
                return (
                <button
                  type="button"
                  key={total.key}
                  onClick={() => setStrap(selected ? 'all' : total.strapName)}
                  aria-pressed={selected}
                  className={`w-full rounded-lg border p-3 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 ${
                    selected ? 'border-foreground/30 bg-muted/40' : 'border-border bg-card'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{total.strapName}</p>
                      <p className="text-xs text-muted-foreground">
                        {total.measureName ? `${total.measureName} · ` : ''}
                        {total.orderCount} {total.orderCount === 1 ? 'pedido' : 'pedidos'}
                        {total.strapCode ? ` · ${total.strapCode}` : ''}
                      </p>
                    </div>
                    <Badge className={`shrink-0 whitespace-nowrap ${statusClass(total.coverageStatus)}`}>{coverageStatusLabel(total.coverageStatus)}</Badge>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    <Qty label="Necessário" value={total.neededM} />
                    <Qty label="Na rua" value={total.onTheStreetM} />
                    <Qty label="Falta" value={total.missingM} emphasize />
                  </div>
                </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Por pedido</h2>
          {filtered.lines.length === 0 ? (
            <Panel>
              <EmptyState
                icon={MagnifyingGlass}
                title="Nenhuma necessidade encontrada"
                description="Não há tira artesanal nos pedidos ativos com este filtro. Tiras compradas prontas não entram nesta tela."
                size="sm"
              />
            </Panel>
          ) : (
            <div className="space-y-3">
              {filtered.lines.map((line) => (
                <article key={line.key} className="rounded-lg border border-border bg-card p-3 sm:p-4">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">
                        {line.orderNumber}
                        <span className="ml-1.5 font-normal text-muted-foreground">· {line.clientName}</span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Prazo {formatDeadline(line.deliveryDeadline)} · {line.orderStatus} · {line.referenceName}
                        {line.referenceCode && line.referenceCode !== line.referenceName ? ` (${line.referenceCode})` : ''}
                        {' · '}{line.itemColor} · {formatPairs(line.pairs)}
                        {line.fichas ? ` · ${line.fichas} fichas` : ''}
                      </p>
                      <p className="mt-1 text-sm font-medium">{line.strapName}</p>
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                        {line.measureName ? `${line.measureName} · ` : ''}
                        {line.strapCode || 'sem código'}
                        {demandStatusLabel(line.demandStatus) ? ` · demanda ${demandStatusLabel(line.demandStatus)}` : ''}
                      </p>
                    </div>
                    <Badge className={`w-fit shrink-0 whitespace-nowrap ${statusClass(line.coverageStatus)}`}>{coverageStatusLabel(line.coverageStatus)}</Badge>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                    <Qty label="Necessário" value={line.neededM} emphasize />
                    <Qty label="Estoque / feita" value={line.stockOrProducedM} />
                    <Qty label="Enviada" value={line.sentM} />
                    <Qty label="Na rua" value={line.onTheStreetM} />
                    <Qty label="Retornada" value={line.returnedM} />
                  </div>
                  <p className="mt-2 text-sm">
                    Falta <strong className="font-mono">{formatMeters(line.missingM)} m</strong>
                    {line.productStockM != null && (
                      <span className="text-muted-foreground"> · estoque do SKU {formatMeters(line.productStockM)} m</span>
                    )}
                  </p>

                  <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                    {line.serviceOrders.map((os) => (
                      <Button key={os.osId} asChild variant="outline" size="sm" className="min-h-11 justify-center">
                        <Link to={`/terceirizados?tab=orders&q=${encodeURIComponent(os.osNumber)}`}>
                          Abrir {os.osNumber}
                          {os.contractorName ? ` · ${os.contractorName}` : ''}
                        </Link>
                      </Button>
                    ))}
                    {line.coverageStatus !== 'completo' && (
                      <Button asChild size="sm" className="min-h-11 justify-center gap-1">
                        <Link to={`/terceirizados?tab=tiras`}>
                          <Plus className="h-4 w-4" /> Gerar OS
                        </Link>
                      </Button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
