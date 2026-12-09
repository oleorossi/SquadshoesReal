import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowClockwise as RefreshCw,
  CaretDown,
  MagnifyingGlass,
  SlidersHorizontal,
  Warning,
  X,
} from '@phosphor-icons/react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { EmptyState } from '@/components/ui/empty-state';
import { SearchInput } from '@/components/ui/search-input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Panel } from '@/components/ui/panel';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { StrapChipRow, StrapMeterBreakdownView } from '@/components/artisanal-straps/StrapOperateChrome';
import { StrapNeedsSummary } from '@/components/artisanal-straps/StrapNeedsSummary';
import { StrapContextFilters } from '@/components/artisanal-straps/StrapContextFilters';
import { useArtisanalStrapNeeds, useStrapSetupPendencias } from '@/hooks/useArtisanalStrapNeeds';
import { useStrapOperateFilter } from '@/hooks/useStrapOperateFilter';
import {
  coverageStatusLabel,
  demandStatusLabel,
  filterArtisanalStrapNeeds,
  formatDeadline,
  formatMeters,
  formatPairs,
  lineLacksDefaultContractor,
  type ArtisanalStrapNeedsBoard as ArtisanalStrapNeedsData,
  type StrapNeedCoverageStatus,
} from '@/lib/artisanalStrapNeeds';
import {
  EMPTY_STRAP_QUICK_FILTER,
  strapMeterBreakdown,
  strapQuickFilterOptions,
  strapScopeLabel,
  strapScopeParts,
  strapTypeMeasureLabel,
  type StrapQuickFilter,
} from '@/lib/strapOperateView';
import {
  filterLinesForStrapSummary,
  type StrapSummaryStatusFilter,
} from '@/lib/strapNeedsSummary';
import { cn } from '@/lib/utils';

const STATUS_OPTIONS: Array<{ value: StrapNeedCoverageStatus; label: string }> = [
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

function uniqueSorted(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.map((value) => (value || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

function MultiFilter({
  label,
  emptyLabel,
  values,
  options,
  onChange,
  optionLabels,
}: {
  label: string;
  emptyLabel: string;
  values: string[];
  options: string[];
  onChange: (values: string[]) => void;
  optionLabels?: Record<string, string>;
}) {
  const labelOf = (value: string) => optionLabels?.[value] ?? value;
  const summary = values.length === 0
    ? emptyLabel
    : values.length === 1
      ? labelOf(values[0])
      : `${values.length} selecionados`;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="min-h-11 w-full justify-between gap-2 font-normal"
          aria-label={label}
        >
          <span className="truncate text-left">{summary}</span>
          <CaretDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(100vw-2rem,22rem)] p-2" align="start">
        <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
        <div className="max-h-64 space-y-0.5 overflow-y-auto">
          {options.length === 0 ? (
            <p className="px-2 py-3 text-sm text-muted-foreground">Nenhuma opção neste recorte.</p>
          ) : options.map((option) => {
            const checked = values.includes(option);
            return (
              <label key={option} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-muted/60">
                <Checkbox
                  checked={checked}
                  onCheckedChange={(next) => {
                    if (next === true) onChange([...values, option]);
                    else onChange(values.filter((value) => value !== option));
                  }}
                />
                <span className="truncate">{labelOf(option)}</span>
              </label>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function ArtisanalStrapNeedsBoard({
  embedded = false,
  fixture = null,
  initialQuickFilter = null,
}: {
  embedded?: boolean;
  /** Dados locais para prévia. Quando presente, a tela não consulta o banco. */
  fixture?: ArtisanalStrapNeedsData | null;
  /** Pré-seleção do filtro rápido (prévia). Não dispara consulta. */
  initialQuickFilter?: Partial<StrapQuickFilter> | null;
}) {
  const query = useArtisanalStrapNeeds(fixture == null);
  const pendenciasQ = useStrapSetupPendencias(fixture == null);
  const pendencias = pendenciasQ.data ?? [];
  const urlFilter = useStrapOperateFilter();
  const [localQuick, setLocalQuick] = useState<StrapQuickFilter>({
    ...EMPTY_STRAP_QUICK_FILTER,
    ...initialQuickFilter,
  });
  const quick = useMemo(
    () => (fixture ? localQuick : { ...EMPTY_STRAP_QUICK_FILTER, ...urlFilter.filter }),
    [fixture, localQuick, urlFilter.filter],
  );
  const [search, setSearch] = useState('');
  const [straps, setStraps] = useState<string[]>([]);
  const [orders, setOrders] = useState<string[]>([]);
  const [contractors, setContractors] = useState<string[]>([]);
  const [statuses, setStatuses] = useState<StrapNeedCoverageStatus[]>([]);
  const [colors, setColors] = useState<string[]>([]);
  const [types, setTypes] = useState<string[]>([]);
  const [summaryStatus, setSummaryStatus] = useState<StrapSummaryStatusFilter>('all');
  const [colorQuery, setColorQuery] = useState('');
  const [showByOrder, setShowByOrder] = useState(false);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [phoneFiltersOpen, setPhoneFiltersOpen] = useState(false);

  const board = fixture ?? query.data;
  const filtered = useMemo(() => {
    if (!board) return { lines: [], totals: [], baseTotals: [] };
    return filterArtisanalStrapNeeds(board, {
      search,
      strap: straps,
      order: orders,
      contractor: contractors,
      status: statuses,
      color: colors,
      type: types,
    });
  }, [board, search, straps, orders, contractors, statuses, colors, types]);

  const quickView = useMemo(
    () => strapQuickFilterOptions(filtered.lines, quick),
    [filtered.lines, quick],
  );
  const view = useMemo(() => {
    if (!board) return { lines: quickView.lines, totals: [], baseTotals: [] };
    return filterArtisanalStrapNeeds({ ...board, lines: quickView.lines }, {});
  }, [board, quickView.lines]);
  const summaryLines = useMemo(
    () => filterLinesForStrapSummary(view.lines, { status: summaryStatus, colorQuery }),
    [view.lines, summaryStatus, colorQuery],
  );
  const breakdown = useMemo(() => strapMeterBreakdown(summaryLines), [summaryLines]);
  const summaryBoard = useMemo(() => {
    if (!board) return { lines: summaryLines, totals: [], baseTotals: [] };
    return filterArtisanalStrapNeeds({ ...board, lines: summaryLines }, {});
  }, [board, summaryLines]);

  const colorOptions = useMemo(
    () => uniqueSorted((board?.lines ?? []).flatMap((line) => [line.baseColor, line.itemColor])),
    [board],
  );
  const typeOptions = useMemo(
    () => uniqueSorted((board?.lines ?? []).map((line) => line.strapTypeName)),
    [board],
  );
  const strapOptions = useMemo(
    () => uniqueSorted((board?.lines ?? []).map((line) => line.strapName)),
    [board],
  );
  const orderOptions = useMemo(
    () => uniqueSorted((board?.lines ?? []).map((line) => line.orderNumber)),
    [board],
  );
  const contractorOptions = useMemo(
    () => uniqueSorted((board?.lines ?? []).flatMap((line) => line.contractors)),
    [board],
  );

  const missingTotal = summaryLines.reduce((sum, line) => sum + line.missingM, 0);
  const neededTotal = summaryLines.reduce((sum, line) => sum + line.neededM, 0);
  const streetTotal = summaryLines.reduce((sum, line) => sum + line.onTheStreetM, 0);
  const baseKnown = summaryBoard.baseTotals.reduce((sum, row) => sum + row.neededM, 0);
  const missingConsumption = summaryLines.filter((line) => line.baseConsumptionSource === 'missing').length;
  const orderCount = new Set(summaryLines.map((line) => line.saleOrderId)).size;
  const hasQuick = Boolean(
    quickView.active.color
    || quickView.active.typeMeasure
    || quickView.active.napa
    || quickView.active.order
    || quickView.active.client
    || quickView.active.billingWeek,
  );
  const hasFilters = Boolean(
    search.trim()
    || colorQuery.trim()
    || summaryStatus !== 'all'
    || straps.length
    || orders.length
    || contractors.length
    || statuses.length
    || colors.length
    || types.length
    || hasQuick,
  );

  const summaryScopeExtras = [
    summaryStatus === 'falta' ? 'Só com falta' : summaryStatus === 'na_rua' ? 'Na rua' : '',
    colorQuery.trim(),
  ].filter(Boolean);
  const phoneFilterCount = [
    quickView.active.color,
    quickView.active.typeMeasure,
    quickView.active.napa,
    quickView.active.order,
    quickView.active.client,
    quickView.active.billingWeek,
  ].filter(Boolean).length;

  const setQuickField = (field: keyof StrapQuickFilter, value: string | null) => {
    if (fixture) setLocalQuick((current) => ({ ...current, [field]: value }));
    else urlFilter.setField(field, value);
  };

  const clearFilters = () => {
    setSearch('');
    setStraps([]);
    setOrders([]);
    setContractors([]);
    setStatuses([]);
    setColors([]);
    setTypes([]);
    setSummaryStatus('all');
    setColorQuery('');
    setExpandedKey(null);
    if (fixture) setLocalQuick(EMPTY_STRAP_QUICK_FILTER);
    else urlFilter.clear();
  };

  const refresh = () => {
    if (fixture == null) query.refetch();
  };

  if (fixture == null && query.isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (fixture == null && query.isError) {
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

  const kpiStrip = (
    <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
      <div className="rounded-lg border border-border bg-card px-3 py-2">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Pedidos</p>
        <p className="font-mono text-lg font-bold tabular-nums">{orderCount}</p>
      </div>
      <div className="rounded-lg border border-border bg-card px-3 py-2">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Tira necessária</p>
        <p className="font-mono text-lg font-bold tabular-nums">{formatMeters(neededTotal)} m</p>
      </div>
      <div className="rounded-lg border border-border bg-card px-3 py-2">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Na rua</p>
        <p className="font-mono text-lg font-bold tabular-nums">{formatMeters(streetTotal)} m</p>
      </div>
      <div className="rounded-lg border border-border bg-card px-3 py-2">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Falta</p>
        <p className="font-mono text-lg font-bold tabular-nums">{formatMeters(missingTotal)} m</p>
      </div>
    </div>
  );

  return (
    <div className="min-w-0 space-y-3 pb-28 lg:space-y-3 lg:pb-10">
      {!embedded && (
        <p className="hidden text-sm text-muted-foreground md:block">
          Só entram pedidos ativos (não faturados, entregues ou cancelados). A quantidade vem da grade e da ficha técnica.
        </p>
      )}

      <div className="hidden md:block">{kpiStrip}</div>

      <div className="hidden min-w-0 gap-2 md:grid lg:grid-cols-2 lg:gap-x-4">
        <StrapChipRow
          label="Cor"
          value={quickView.active.color}
          options={quickView.colors}
          onChange={(value) => setQuickField('color', value)}
        />
        <StrapChipRow
          label="Tipo"
          value={quickView.active.typeMeasure}
          options={quickView.typeMeasures}
          onChange={(value) => setQuickField('typeMeasure', value)}
          formatOption={strapTypeMeasureLabel}
        />
        <StrapChipRow
          label="Napa"
          value={quickView.active.napa}
          options={quickView.napas}
          onChange={(value) => setQuickField('napa', value)}
        />
        <StrapContextFilters
          orders={quickView.orders}
          clients={quickView.clients}
          weeks={quickView.weeks}
          value={{
            order: quickView.active.order,
            client: quickView.active.client,
            billingWeek: quickView.active.billingWeek,
          }}
          onChange={(next) => {
            if (fixture) {
              setLocalQuick((current) => ({ ...current, ...next }));
              return;
            }
            urlFilter.setFilter({ ...quick, ...next });
          }}
        />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div role="radiogroup" aria-label="Filtrar pelo status da tira" className="flex flex-wrap gap-1">
          {([
            ['all', 'Todos'],
            ['falta', 'Só com falta'],
            ['na_rua', 'Na rua'],
          ] as const).map(([value, label]) => {
            const selected = summaryStatus === value;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => {
                  setSummaryStatus(value);
                  setExpandedKey(null);
                }}
                className={cn(
                  'min-h-11 rounded-md px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  selected ? 'bg-foreground text-background' : 'border border-border bg-card text-foreground',
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
        <SearchInput
          value={colorQuery}
          onChange={(value) => {
            setColorQuery(value);
            setExpandedKey(null);
          }}
          placeholder="Buscar cor"
          aria-label="Buscar por cor"
          className="min-w-0 sm:max-w-xs sm:flex-1"
          resultCount={summaryLines.length}
          totalCount={view.lines.length}
        />
        <Button
          type="button"
          variant="outline"
          className="min-h-11 gap-2 md:hidden"
          onClick={() => setPhoneFiltersOpen(true)}
        >
          <SlidersHorizontal className="h-4 w-4" />
          Filtros
          {phoneFilterCount > 0 ? ` ${phoneFilterCount}` : ''}
        </Button>
        <Button
          type="button"
          variant={showByOrder ? 'default' : 'outline'}
          aria-pressed={showByOrder}
          className="min-h-11"
          onClick={() => setShowByOrder((current) => !current)}
        >
          Ver por pedido
        </Button>
      </div>

      <StrapNeedsSummary
        lines={summaryLines}
        pendencias={pendencias}
        expandedKey={expandedKey}
        onToggleRow={(key) => setExpandedKey((current) => (current === key ? null : key))}
      />
      <StrapMeterBreakdownView
        scopeLabel={strapScopeLabel(quickView.active)}
        scopeParts={strapScopeParts(quickView.active).concat(summaryScopeExtras)}
        breakdown={breakdown}
      />
      <Sheet open={phoneFiltersOpen} onOpenChange={setPhoneFiltersOpen}>
        <SheetContent side="bottom" className="gap-4 md:hidden">
          <SheetHeader>
            <SheetTitle>Filtros</SheetTitle>
            <SheetDescription>Cor, tipo, napa, pedido, cliente e semana. Combinam com o status e a busca.</SheetDescription>
          </SheetHeader>
          <StrapChipRow
            label="Cor"
            value={quickView.active.color}
            options={quickView.colors}
            onChange={(value) => setQuickField('color', value)}
          />
          <StrapChipRow
            label="Tipo"
            value={quickView.active.typeMeasure}
            options={quickView.typeMeasures}
            onChange={(value) => setQuickField('typeMeasure', value)}
            formatOption={strapTypeMeasureLabel}
          />
          <StrapChipRow
            label="Napa"
            value={quickView.active.napa}
            options={quickView.napas}
            onChange={(value) => setQuickField('napa', value)}
          />
          <StrapContextFilters
            rowsOnly
            orders={quickView.orders}
            clients={quickView.clients}
            weeks={quickView.weeks}
            value={{
              order: quickView.active.order,
              client: quickView.active.client,
              billingWeek: quickView.active.billingWeek,
            }}
            onChange={(next) => {
              if (fixture) {
                setLocalQuick((current) => ({ ...current, ...next }));
                return;
              }
              urlFilter.setFilter({ ...quick, ...next });
            }}
          />
        </SheetContent>
      </Sheet>

      {showByOrder && (
      <div className="space-y-4">
      {!embedded && (
      <div className="flex flex-wrap gap-2 text-sm">
            <Button asChild size="sm" variant="outline" className="min-h-11">
              <Link to="/tiras-artesanais?tab=cadastro">Cadastro</Link>
            </Button>
            <Button asChild size="sm" variant="outline" className="min-h-11">
              <Link to="/tiras-artesanais?tab=variantes">Estoque</Link>
            </Button>
            <Button asChild size="sm" variant="outline" className="min-h-11">
              <Link to="/tiras-artesanais?tab=producao">Produção</Link>
            </Button>
            <Button asChild size="sm" variant="outline" className="min-h-11">
              <Link to="/tiras-artesanais?tab=demandas">Reposição</Link>
            </Button>
        <Button asChild size="sm" variant="outline" className="min-h-11">
          <Link to="/terceirizados?tab=tiras">Reserva de napa e OC</Link>
        </Button>
      </div>
      )}

      <div className="sticky top-0 z-20 -mx-1 space-y-2 rounded-lg border border-border bg-background/95 p-3 shadow-sm backdrop-blur">
        <div className="rounded-lg border border-border bg-card px-3 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Material base necessário (seleção)</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Cálculo da ficha: metros de tira ÷ rendimento confirmado da receita (m de tira por m de base). Sem rendimento cadastrado, a linha entra como “sem consumo cadastrado”.
          </p>
          {summaryBoard.baseTotals.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">Nenhum material base neste filtro.</p>
          ) : (
            <ul className="mt-2 space-y-1.5">
              {summaryBoard.baseTotals.map((row) => (
                <li key={row.key} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <span>
                    <strong>{row.materialName}</strong>
                    {' · '}{row.color}
                    {row.yieldPerM.length > 0 && (
                      <span className="text-muted-foreground">
                        {' '}· rendimento {row.yieldPerM.map((value) => `${formatMeters(value)} m/m`).join(', ')}
                      </span>
                    )}
                    {row.missingConsumptionCount > 0 && (
                      <Badge variant="outline" className="ml-2 align-middle text-[10px]">sem consumo cadastrado ({row.missingConsumptionCount})</Badge>
                    )}
                  </span>
                  <span className="font-mono font-semibold tabular-nums">{formatMeters(row.neededM)} {row.unit}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 font-mono text-sm font-semibold tabular-nums">
            Total com consumo: {formatMeters(baseKnown)} m
            {missingConsumption > 0 && (
              <span className="ml-2 font-sans text-xs font-normal text-warning">· {missingConsumption} tira(s) sem consumo cadastrado</span>
            )}
          </p>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        <div className="sm:col-span-2">
          <SearchInput
            className="min-h-11 w-full"
            value={search}
            onChange={setSearch}
            placeholder="Buscar pedido, cliente, tira, cor ou OS"
            resultCount={summaryBoard.lines.length}
            totalCount={board?.lines.length || 0}
          />
        </div>
        <MultiFilter label="Filtrar por cor / material base" emptyLabel="Todas as cores" values={colors} options={colorOptions} onChange={setColors} />
        <MultiFilter label="Filtrar por tipo de tira" emptyLabel="Todos os tipos" values={types} options={typeOptions} onChange={setTypes} />
        <MultiFilter label="Filtrar por tira" emptyLabel="Todas as tiras" values={straps} options={strapOptions} onChange={setStraps} />
        <MultiFilter label="Filtrar por pedido" emptyLabel="Todos os pedidos" values={orders} options={orderOptions} onChange={setOrders} />
        {contractorOptions.length > 0 && (
          <MultiFilter label="Filtrar por prestador" emptyLabel="Todos os prestadores" values={contractors} options={contractorOptions} onChange={setContractors} />
        )}
        <MultiFilter
          label="Filtrar por status"
          emptyLabel="Todos os status"
          values={statuses}
          options={STATUS_OPTIONS.map((option) => option.value)}
          optionLabels={Object.fromEntries(STATUS_OPTIONS.map((option) => [option.value, option.label]))}
          onChange={(values) => setStatuses(values as StrapNeedCoverageStatus[])}
        />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" className="min-h-11 gap-2" onClick={refresh}>
            <RefreshCw className="h-4 w-4" /> Atualizar
          </Button>
          {hasFilters && (
            <Button size="sm" variant="ghost" className="min-h-11 gap-2" onClick={clearFilters}>
              <X className="h-4 w-4" /> Limpar filtros
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(280px,360px)_minmax(0,1fr)]">
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Totais por tira</h2>
          {summaryBoard.totals.length === 0 ? (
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
              {summaryBoard.totals.map((total) => {
                const selected = straps.length === 1 && straps[0] === total.strapName;
                return (
                <button
                  type="button"
                  key={total.key}
                  onClick={() => setStraps(selected ? [] : [total.strapName])}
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
          {summaryBoard.lines.length === 0 ? (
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
              {summaryBoard.lines.map((line) => (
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
                        {line.strapTypeName ? `${line.strapTypeName}${line.strapTypeDerived ? ' (pelo nome)' : ''} · ` : ''}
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
                  <p className="mt-1 text-sm">
                    {line.baseConsumptionSource === 'missing' ? (
                      <Badge variant="outline">sem consumo cadastrado</Badge>
                    ) : (
                      <>
                        Material base{line.baseMaterialName ? ` · ${line.baseMaterialName}` : ''}
                        {line.baseColor ? ` · ${line.baseColor}` : ''}:{' '}
                        <strong className="font-mono">{formatMeters(line.baseNeededM ?? 0)} {line.baseUnit}</strong>
                        {line.yieldPerM ? (
                          <span className="text-muted-foreground">
                            {' '}({formatMeters(line.neededM)} m de tira ÷ {formatMeters(line.yieldPerM)} m/m)
                          </span>
                        ) : null}
                      </>
                    )}
                  </p>

                  <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                    {line.serviceOrders.length > 0 ? (
                      line.serviceOrders.map((os) => (
                        <Button key={os.osId} asChild variant="outline" size="sm" className="min-h-11 justify-center">
                          <Link
                            to={`/terceirizados?tab=orders&q=${encodeURIComponent(os.osNumber)}`}
                            aria-label={`Abrir OS ${os.osNumber}`}
                          >
                            Abrir OS
                            {line.serviceOrders.length > 1 ? ` · ${os.osNumber}` : ''}
                          </Link>
                        </Button>
                      ))
                    ) : lineLacksDefaultContractor(line, pendencias) ? (
                      <p className="text-sm font-medium text-amber-800 dark:text-amber-300">Falta prestador padrão</p>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
      </div>
      )}
    </div>
  );
}
