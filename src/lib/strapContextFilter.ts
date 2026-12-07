/**
 * Filtro de tiras por pedido, cliente e semana de faturamento.
 * A semana é a do PV (`billing_week`, YYYY-MM-S#) ou, se faltar, a semana
 * do mês da data prevista de entrega. Pedido faturado/expedido não entra
 * nas opções.
 */
import { strapBillingWeek } from '@/lib/billingWeek';
import { isClosedSaleOrder } from '@/lib/saleOrderStateMachine';

export interface StrapSliceBreakdown {
  totalM: number;
  rows: Array<{ key: string; label: string; meters: number }>;
}

export interface StrapContextFilter {
  order: string | null;
  client: string | null;
  billingWeek: string | null;
}

export const EMPTY_STRAP_CONTEXT_FILTER: StrapContextFilter = {
  order: null,
  client: null,
  billingWeek: null,
};

export interface StrapContextSource {
  orderNumber: string;
  clientName: string;
  billingWeek: string;
  orderStatus?: string | null;
}

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

export { strapBillingWeek } from '@/lib/billingWeek';

function roundMeters(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 1000) / 1000;
}

/** "2026-09-S3" → "set/2026 · semana 3". */
export function formatStrapBillingWeek(key: string): string {
  const token = key.match(/^(\d{4})-(\d{2})-S(\d{1,2})$/i);
  if (!token) return key;
  const month = MONTHS[Number(token[2]) - 1];
  if (!month) return key;
  return `${month}/${token[1]} · semana ${Number(token[3])}`;
}

export function strapContextIsOpen(source: Pick<StrapContextSource, 'orderStatus'>): boolean {
  if (source.orderStatus == null || source.orderStatus === '') return true;
  return !isClosedSaleOrder(source.orderStatus);
}

function unique(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
}

export interface StrapContextView<T> {
  orders: string[];
  clients: string[];
  weeks: string[];
  active: StrapContextFilter;
  rows: T[];
}

/**
 * Opções só de pedido com demanda aberta. Cliente restringe o pedido, que
 * restringe a semana. Valor que saiu do recorte volta para "Todos".
 * Sem filtro ativo, as linhas originais permanecem (inclusive as sem semana).
 */
export function strapContextView<T>(
  rows: T[],
  selected: StrapContextFilter,
  pick: (row: T) => StrapContextSource,
): StrapContextView<T> {
  const open = rows.filter((row) => strapContextIsOpen(pick(row)));
  const clients = unique(open.map((row) => pick(row).clientName));
  const client = selected.client && clients.includes(selected.client) ? selected.client : null;
  const afterClient = open.filter((row) => !client || pick(row).clientName === client);
  const orders = unique(afterClient.map((row) => pick(row).orderNumber));
  const order = selected.order && orders.includes(selected.order) ? selected.order : null;
  const afterOrder = afterClient.filter((row) => !order || pick(row).orderNumber === order);
  const weeks = unique(afterOrder.map((row) => pick(row).billingWeek));
  const billingWeek = selected.billingWeek && weeks.includes(selected.billingWeek) ? selected.billingWeek : null;
  const active = { order, client, billingWeek };
  const narrowed = Boolean(order || client || billingWeek);
  const kept = narrowed
    ? afterOrder.filter((row) => !billingWeek || pick(row).billingWeek === billingWeek)
    : rows;
  return { orders, clients, weeks, active, rows: kept };
}

export function strapMeterSlices(
  slices: Array<{ label: string; meters: number }>,
): StrapSliceBreakdown {
  const map = new Map<string, number>();
  for (const slice of slices) {
    const meters = Number(slice.meters);
    if (!Number.isFinite(meters) || meters <= 0) continue;
    const label = slice.label.trim() || 'Tira';
    map.set(label, (map.get(label) ?? 0) + meters);
  }
  const rows = [...map.entries()]
    .map(([label, meters]) => ({ key: label, label, meters: roundMeters(meters) }))
    .sort((a, b) => b.meters - a.meters || a.label.localeCompare(b.label, 'pt-BR'));
  return {
    totalM: roundMeters(rows.reduce((sum, row) => sum + row.meters, 0)),
    rows,
  };
}

export const STRAP_FILTER_PARAMS = {
  color: 'cor',
  typeMeasure: 'tipo',
  napa: 'napa',
  order: 'pv',
  client: 'cliente',
  billingWeek: 'semana',
} as const;

export interface StrapOperateParams {
  color: string | null;
  typeMeasure: string | null;
  napa: string | null;
  order: string | null;
  client: string | null;
  billingWeek: string | null;
}

export function readStrapOperateParams(params: URLSearchParams): StrapOperateParams {
  const read = (key: string) => {
    const value = params.get(key)?.trim() || '';
    return value || null;
  };
  return {
    color: read(STRAP_FILTER_PARAMS.color),
    typeMeasure: read(STRAP_FILTER_PARAMS.typeMeasure),
    napa: read(STRAP_FILTER_PARAMS.napa),
    order: read(STRAP_FILTER_PARAMS.order),
    client: read(STRAP_FILTER_PARAMS.client),
    billingWeek: read(STRAP_FILTER_PARAMS.billingWeek),
  };
}

export function writeStrapOperateParams(current: URLSearchParams, next: StrapOperateParams): URLSearchParams {
  const params = new URLSearchParams(current);
  const set = (key: string, value: string | null) => {
    if (value) params.set(key, value);
    else params.delete(key);
  };
  set(STRAP_FILTER_PARAMS.color, next.color);
  set(STRAP_FILTER_PARAMS.typeMeasure, next.typeMeasure);
  set(STRAP_FILTER_PARAMS.napa, next.napa);
  set(STRAP_FILTER_PARAMS.order, next.order);
  set(STRAP_FILTER_PARAMS.client, next.client);
  set(STRAP_FILTER_PARAMS.billingWeek, next.billingWeek);
  return params;
}

export interface ShortageDetailLike {
  order_number: string;
  client_name: string | null;
  shortage_m: number;
  needed_m: number;
}

export interface ShortageRowLike {
  order_number: string;
  client_name: string | null;
  shortage_m: number;
  needed_m: number;
  to_produce_m: number;
  napa_required_m?: number | null;
  details?: ShortageDetailLike[];
}

export interface StrapOrderMeta {
  clientName: string;
  billingWeek: string;
  status: string | null;
}

/** Recorta a falta do Ateliê aos pedidos do filtro e reescala metros e napa. */
export function scopeShortageRows<T extends ShortageRowLike>(
  rows: T[],
  filter: StrapContextFilter,
  metaByOrder: ReadonlyMap<string, StrapOrderMeta>,
): T[] {
  if (!filter.order && !filter.client && !filter.billingWeek) return rows;
  const scoped: T[] = [];
  for (const row of rows) {
    const parts = row.details?.length
      ? row.details
      : [{
        order_number: row.order_number,
        client_name: row.client_name,
        shortage_m: row.shortage_m,
        needed_m: row.needed_m,
      }];
    const described = parts.map((part) => {
      const meta = metaByOrder.get(part.order_number);
      return {
        part,
        source: {
          orderNumber: part.order_number,
          clientName: (meta?.clientName || part.client_name || '').trim(),
          billingWeek: meta?.billingWeek || '',
          orderStatus: meta?.status ?? null,
        },
      };
    });
    const kept = strapContextView(described, filter, (item) => item.source).rows;
    if (kept.length === 0) continue;
    const shortage = kept.reduce((sum, item) => sum + (Number(item.part.shortage_m) || 0), 0);
    const needed = kept.reduce((sum, item) => sum + (Number(item.part.needed_m) || 0), 0);
    const base = described.reduce((sum, item) => sum + (Number(item.part.shortage_m) || 0), 0);
    const ratio = base > 0 ? shortage / base : kept.length / described.length;
    scoped.push({
      ...row,
      shortage_m: roundMeters(shortage),
      needed_m: roundMeters(needed),
      to_produce_m: roundMeters((Number(row.to_produce_m) || 0) * ratio),
      napa_required_m: row.napa_required_m == null
        ? row.napa_required_m
        : roundMeters((Number(row.napa_required_m) || 0) * ratio),
      details: kept.map((item) => item.part),
    });
  }
  return scoped;
}
