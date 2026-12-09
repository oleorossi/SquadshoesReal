import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { MagnifyingGlass } from '@phosphor-icons/react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Panel } from '@/components/ui/panel';
import {
  formatDeadline,
  formatMeters,
  formatPairs,
  lineLacksDefaultContractor,
  type ArtisanalStrapNeedLine,
  type StrapNeedCoverageStatus,
} from '@/lib/artisanalStrapNeeds';
import {
  aggregateStrapNeedsByType,
  strapOriginSummaryLabel,
  strapSummaryRowKey,
  strapSummaryStatusLabel,
  type StrapNeedSummaryOrder,
  type StrapNeedSummaryRow,
} from '@/lib/strapNeedsSummary';
import { cn } from '@/lib/utils';

type Pendencia = {
  kind?: string | null;
  sheet_label?: string | null;
  line_label?: string | null;
};

function statusClass(status: StrapNeedCoverageStatus): string {
  if (status === 'completo') return 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300';
  if (status === 'na_rua') return 'bg-amber-500/15 text-amber-800 dark:text-amber-300';
  return 'bg-red-500/15 text-red-800 dark:text-red-300';
}

function panelId(prefix: string, key: string): string {
  return `${prefix}-${key.replace(/[^a-z0-9]+/gi, '-')}`;
}

function meters(value: number, unit = 'm'): string {
  return `${formatMeters(value)} ${unit}`;
}

function FieldGrid({ row }: { row: StrapNeedSummaryMetersLike }) {
  return (
    <dl className="grid grid-cols-5 gap-x-2 gap-y-2 px-3 pb-2">
      {summaryFields(row).map((field) => (
        <div key={field.label} className="min-w-0">
          <dt className="font-mono text-[9px] font-bold uppercase leading-tight tracking-normal text-muted-foreground">{field.label}</dt>
          <dd className={cn('font-mono text-xs tabular-nums leading-tight', field.emphasize ? 'font-semibold text-primary' : 'text-foreground')}>
            {field.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function StatusBadge({ status }: { status: StrapNeedCoverageStatus }) {
  return <Badge className={cn('whitespace-nowrap', statusClass(status))}>{strapSummaryStatusLabel(status)}</Badge>;
}

function OrderList({
  row,
  lines,
  pendencias,
}: {
  row: StrapNeedSummaryRow;
  lines: readonly ArtisanalStrapNeedLine[];
  pendencias: readonly Pendencia[];
}) {
  return (
    <ul className="space-y-2">
      {row.orders.map((order) => (
        <OrderItem key={order.saleOrderId} order={order} row={row} lines={lines} pendencias={pendencias} />
      ))}
    </ul>
  );
}

function OrderItem({
  order,
  row,
  lines,
  pendencias,
}: {
  order: StrapNeedSummaryOrder;
  row: StrapNeedSummaryRow;
  lines: readonly ArtisanalStrapNeedLine[];
  pendencias: readonly Pendencia[];
}) {
  const lacksContractor = order.serviceOrders.length === 0 && lines.some((line) => (
    strapSummaryRowKey(line) === row.key
    && line.saleOrderId === order.saleOrderId
    && lineLacksDefaultContractor(line, pendencias)
  ));
  return (
    <li className="flex flex-col gap-2 border-b border-border/70 pb-2 last:border-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-foreground">
          {order.orderNumber}
          <span className="font-normal text-muted-foreground"> · {order.clientName}</span>
        </p>
        <p className="text-xs text-muted-foreground">
          Prazo {formatDeadline(order.deliveryDeadline)}
          {' · '}
          <span className="font-mono tabular-nums">{meters(order.neededM)}</span>
          {' · '}
          {formatPairs(order.pairs)}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {order.serviceOrders.length > 0 ? order.serviceOrders.map((os) => (
          <Button key={os.osId} asChild variant="outline" size="sm" className="min-h-11">
            <Link
              to={`/terceirizados?tab=orders&q=${encodeURIComponent(os.osNumber)}`}
              aria-label={`Abrir OS ${os.osNumber}`}
            >
              Abrir OS
              {order.serviceOrders.length > 1 ? ` · ${os.osNumber}` : ''}
            </Link>
          </Button>
        )) : lacksContractor ? (
          <p className="text-sm font-medium text-amber-800 dark:text-amber-300">Falta prestador padrão</p>
        ) : null}
      </div>
    </li>
  );
}

function BaseReadout({ row }: { row: StrapNeedSummaryRow }) {
  if (row.baseNeededM <= 0 && row.missingConsumptionCount > 0) {
    return <span className="text-warning">sem consumo</span>;
  }
  return (
    <span>
      <span className="font-mono tabular-nums">{meters(row.baseNeededM, row.baseUnit)}</span>
      {row.missingConsumptionCount > 0 && (
        <span className="mt-0.5 block text-[10px] text-warning">sem consumo ({row.missingConsumptionCount})</span>
      )}
    </span>
  );
}

function ColorButton({
  row,
  groupLabel,
  open,
  controls,
  onToggle,
}: {
  row: StrapNeedSummaryRow;
  groupLabel: string;
  open: boolean;
  controls: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      className="flex min-h-11 w-full min-w-0 items-center rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold text-foreground">{row.color}</span>
        {row.baseMaterialName && (
          <span className="block truncate text-xs font-normal text-muted-foreground">{row.baseMaterialName}</span>
        )}
        <span className="sr-only">
          {groupLabel}. Necessário {meters(row.neededM)}. Falta {meters(row.missingM)}. {strapSummaryStatusLabel(row.coverageStatus)}.
          {open ? ' Recolher pedidos.' : ' Ver pedidos.'}
        </span>
      </span>
    </button>
  );
}

const HEADERS: Array<{ key: string; short: string; full: string; numeric: boolean }> = [
  { key: 'cor', short: 'Cor', full: 'Cor', numeric: false },
  { key: 'nec', short: 'Necess.', full: 'Necessário', numeric: true },
  { key: 'est', short: 'Estoque', full: 'Estoque / feita', numeric: true },
  { key: 'env', short: 'Enviada', full: 'Enviada', numeric: true },
  { key: 'rua', short: 'Rua', full: 'Na rua', numeric: true },
  { key: 'ret', short: 'Ret.', full: 'Retornada', numeric: true },
  { key: 'falta', short: 'Falta', full: 'Falta', numeric: true },
  { key: 'base', short: 'Base', full: 'Base', numeric: true },
  { key: 'ped', short: 'Ped.', full: 'Pedidos', numeric: true },
  { key: 'origem', short: 'Origem', full: 'Origem', numeric: false },
  { key: 'status', short: 'Status', full: 'Status', numeric: false },
];

function summaryFields(row: StrapNeedSummaryMetersLike): Array<{ label: string; value: string; emphasize?: boolean }> {
  return [
    { label: 'Necessário', value: meters(row.neededM) },
    { label: 'Estoque / feita', value: meters(row.stockOrProducedM) },
    { label: 'Enviada', value: meters(row.sentM) },
    { label: 'Na rua', value: meters(row.onTheStreetM) },
    { label: 'Retornada', value: meters(row.returnedM) },
    { label: 'Falta', value: meters(row.missingM), emphasize: row.missingM > 0 },
    {
      label: 'Base',
      value: row.baseNeededM <= 0 && row.missingConsumptionCount > 0
        ? 'sem consumo'
        : meters(row.baseNeededM, row.baseUnit),
    },
    { label: 'Pedidos', value: String(row.orderCount) },
    { label: 'Origem', value: strapOriginSummaryLabel(row.origins) },
    { label: 'Status', value: strapSummaryStatusLabel(row.coverageStatus) },
  ];
}

interface StrapNeedSummaryMetersLike {
  neededM: number;
  stockOrProducedM: number;
  sentM: number;
  onTheStreetM: number;
  returnedM: number;
  missingM: number;
  baseNeededM: number;
  missingConsumptionCount: number;
  orderCount: number;
  baseUnit: string;
  origins: StrapNeedSummaryRow['origins'];
  coverageStatus: StrapNeedCoverageStatus;
}

export function StrapNeedsSummary({
  lines,
  pendencias,
  expandedKey,
  onToggleRow,
}: {
  lines: readonly ArtisanalStrapNeedLine[];
  pendencias: readonly Pendencia[];
  expandedKey: string | null;
  onToggleRow: (key: string) => void;
}) {
  const groups = aggregateStrapNeedsByType(lines);
  if (groups.length === 0) {
    return (
      <Panel>
        <EmptyState
          icon={MagnifyingGlass}
          title="Nenhuma tira neste filtro"
          description="Pedidos faturados não entram. Ajuste a cor ou o status para ver o que ainda falta."
          size="sm"
        />
      </Panel>
    );
  }

  return (
    <section className="min-w-0 space-y-2" aria-label="Resumo por tipo e cor">
      <div className="space-y-3 md:hidden" data-testid="strap-summary-phone">
        {groups.map((group) => (
          <section key={group.key} className="overflow-hidden rounded-lg border border-border bg-card">
            <header className="flex items-start justify-between gap-3 border-b border-border px-3 py-2">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-semibold text-foreground">{group.label}</h3>
                <p className="text-xs text-muted-foreground">
                  {group.orderCount} {group.orderCount === 1 ? 'pedido' : 'pedidos'}
                </p>
                {group.missingConsumptionCount > 0 && group.baseNeededM <= 0 && (
                  <Badge variant="outline" className="mt-1">sem consumo cadastrado</Badge>
                )}
              </div>
              <div className="shrink-0 text-right">
                <p className="font-mono text-sm tabular-nums text-foreground">{meters(group.neededM)}</p>
                <p className={cn('font-mono text-xs font-semibold tabular-nums', group.missingM > 0 ? 'text-primary' : 'text-muted-foreground')}>
                  Falta {meters(group.missingM)}
                </p>
              </div>
            </header>
            <ul className="divide-y divide-border">
              {group.rows.map((row) => {
                const open = expandedKey === row.key;
                const controls = panelId('phone', row.key);
                return (
                  <li key={row.key}>
                    <div className="flex min-w-0 items-center gap-2 pr-3">
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-controls={controls}
                      onClick={() => onToggleRow(row.key)}
                      className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-foreground">{row.color}</span>
                        {row.baseMaterialName && (
                          <span className="block truncate text-xs text-muted-foreground">{row.baseMaterialName}</span>
                        )}
                        {row.onTheStreetM > 0 && (
                          <span className="block truncate font-mono text-xs text-foreground">Na rua {meters(row.onTheStreetM)}</span>
                        )}
                        {row.missingConsumptionCount > 0 && (
                          <span className="mt-0.5 block w-fit max-w-full whitespace-normal rounded-sm border border-foreground/20 px-1.5 py-px text-[10px] font-bold leading-tight text-foreground">
                            sem consumo cadastrado
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Necessário</span>
                        <span className="font-mono text-sm tabular-nums text-foreground">{meters(row.neededM)}</span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Falta</span>
                        <span className={cn('font-mono text-sm font-semibold tabular-nums', row.missingM > 0 ? 'text-primary' : 'text-muted-foreground')}>
                          {meters(row.missingM)}
                        </span>
                      </span>
                    </button>
                    <StatusBadge status={row.coverageStatus} />
                    </div>
                    {open && (
                      <div id={controls} className="border-t border-border bg-muted/30 px-3 py-2">
                        <OrderList row={row} lines={lines} pendencias={pendencias} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>

      <div className="hidden min-w-0 space-y-3 md:block lg:hidden" data-testid="strap-summary-tablet">
        {groups.map((group) => (
          <section key={group.key} className="overflow-hidden rounded-lg border border-border bg-card">
            <header className="flex items-center justify-between gap-3 border-b border-border bg-muted/40 px-3 py-2">
              <h3 className="text-sm font-semibold text-foreground">
                {group.label}
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  {group.orderCount} {group.orderCount === 1 ? 'pedido' : 'pedidos'}
                </span>
              </h3>
              <StatusBadge status={group.coverageStatus} />
            </header>
            <ul className="divide-y divide-border">
              {group.rows.map((row) => {
                const open = expandedKey === row.key;
                const controls = panelId('tablet', row.key);
                return (
                  <li key={row.key}>
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-controls={controls}
                      onClick={() => onToggleRow(row.key)}
                      className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-foreground">{row.color}</span>
                        {row.baseMaterialName && (
                          <span className="block truncate text-xs text-muted-foreground">{row.baseMaterialName}</span>
                        )}
                      </span>
                    </button>
                    <FieldGrid row={row} />
                    {open && (
                      <div id={controls} className="border-t border-border bg-muted/30 px-3 py-2">
                        <OrderList row={row} lines={lines} pendencias={pendencias} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="border-t-[1.5px] border-foreground/40 bg-muted/20 px-3 py-2">
              <p className="mb-1 text-xs font-semibold text-foreground">Total</p>
              <FieldGrid
                row={{
                  ...group,
                  baseUnit: group.rows[0]?.baseUnit || 'm',
                  origins: [...new Set(group.rows.flatMap((item) => item.origins))],
                }}
              />
            </div>
          </section>
        ))}
      </div>

      <div className="hidden min-w-0 lg:block" data-testid="strap-summary-table">
        <div className="min-w-0 overflow-hidden rounded-lg border border-border bg-card">
          <table className="w-full table-fixed border-collapse text-left text-[11px] xl:text-xs">
            <caption className="sr-only">Necessidade de tiras por tipo e cor</caption>
            <colgroup>
              <col className="w-[14%]" />
              <col span={6} />
              <col className="w-[10%]" />
              <col className="w-[8%]" />
              <col className="w-[12%]" />
              <col className="w-[9%]" />
            </colgroup>
            <thead>
              <tr className="border-b-[1.5px] border-foreground">
                {HEADERS.map((header) => (
                  <th
                    key={header.key}
                    scope="col"
                    title={header.full}
                    className={cn(
                      'h-8 overflow-hidden px-1 align-middle font-mono text-[10px] font-bold uppercase leading-tight tracking-normal text-foreground xl:px-2',
                      header.numeric && 'text-right',
                    )}
                  >
                    <span className="xl:hidden">{header.short}</span>
                    <span className="hidden xl:inline">{header.full}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <GroupRows
                  key={group.key}
                  group={group}
                  lines={lines}
                  pendencias={pendencias}
                  expandedKey={expandedKey}
                  onToggleRow={onToggleRow}
                />
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

function Num({ value, emphasize = false }: { value: number; emphasize?: boolean }) {
  return (
    <td className={cn('overflow-hidden px-1 py-1.5 text-right font-mono tabular-nums xl:px-2', emphasize && value > 0 ? 'font-semibold text-primary' : 'text-foreground')}>
      {formatMeters(value)}
    </td>
  );
}

function GroupRows({
  group,
  lines,
  pendencias,
  expandedKey,
  onToggleRow,
}: {
  group: ReturnType<typeof aggregateStrapNeedsByType>[number];
  lines: readonly ArtisanalStrapNeedLine[];
  pendencias: readonly Pendencia[];
  expandedKey: string | null;
  onToggleRow: (key: string) => void;
}) {
  return (
    <>
      <tr className="border-b border-border bg-muted/40">
        <td colSpan={11} className="px-2 py-2">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-foreground">
              {group.label}
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                {group.orderCount} {group.orderCount === 1 ? 'pedido' : 'pedidos'}
              </span>
            </h3>
            <StatusBadge status={group.coverageStatus} />
          </div>
        </td>
      </tr>
      {group.rows.map((row) => {
        const open = expandedKey === row.key;
        const controls = panelId('desk', row.key);
        return (
          <Fragment key={row.key}>
            <tr
              className="cursor-pointer border-b border-border hover:bg-muted/40"
              onClick={() => onToggleRow(row.key)}
            >
              <th scope="row" className="px-2 py-1 text-left font-normal">
                <ColorButton
                  row={row}
                  groupLabel={group.label}
                  open={open}
                  controls={controls}
                  onToggle={() => onToggleRow(row.key)}
                />
              </th>
              <Num value={row.neededM} />
              <Num value={row.stockOrProducedM} />
              <Num value={row.sentM} />
              <Num value={row.onTheStreetM} />
              <Num value={row.returnedM} />
              <Num value={row.missingM} emphasize />
              <td className="px-1 py-1.5 text-right xl:px-2"><BaseReadout row={row} /></td>
              <td className="px-1 py-1.5 text-right font-mono tabular-nums xl:px-2">{row.orderCount}</td>
              <td className="px-1 py-1.5 text-foreground xl:px-2">{strapOriginSummaryLabel(row.origins)}</td>
              <td className="px-1 py-1.5 xl:px-2"><StatusBadge status={row.coverageStatus} /></td>
            </tr>
            {open && (
              <tr className="border-b border-border bg-muted/20">
                <td colSpan={11} id={controls} className="px-3 py-2">
                  <OrderList row={row} lines={lines} pendencias={pendencias} />
                </td>
              </tr>
            )}
          </Fragment>
        );
      })}
      <tr className="border-b-[1.5px] border-foreground/40 bg-muted/20 font-semibold">
        <td className="px-2 py-1.5 text-foreground">Total</td>
        <Num value={group.neededM} />
        <Num value={group.stockOrProducedM} />
        <Num value={group.sentM} />
        <Num value={group.onTheStreetM} />
        <Num value={group.returnedM} />
        <Num value={group.missingM} emphasize />
        <td className="px-1 py-1.5 text-right font-mono tabular-nums xl:px-2">{meters(group.baseNeededM)}</td>
        <td className="px-1 py-1.5 text-right font-mono tabular-nums xl:px-2">{group.orderCount}</td>
        <td />
        <td className="px-2 py-1.5"><StatusBadge status={group.coverageStatus} /></td>
      </tr>
    </>
  );
}

