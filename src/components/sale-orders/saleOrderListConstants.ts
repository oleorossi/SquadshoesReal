import {
  CLOSED_SALE_ORDER_STATUSES,
  SALE_ORDER_STATUS,
  getValidNextStatuses,
} from '@/lib/saleOrderStateMachine';
import { parseDateOnly } from '@/lib/dateOnly';
import { AGUARDANDO_CABEDAL } from '@/lib/saleOrderCabedalHold';
import { TONE_BAND, TONE_CLASS, TONE_DOT, TOM_STATUS_PV, type StatusTone } from '@/lib/statusTone';

export const STATUS_OPTIONS = [
  'Rascunho',
  'Pendente',
  'Aprovado',
  'Em Produção',
  'Faturado',
  'Expedido',
  'Concluído',
  'Finalizado s/ NF',
  'Cancelado',
] as const;

/**
 * Opções do FILTRO da lista. "Aguardando Cabedal" é uma fase derivada de
 * Aprovado (ver `saleOrderCabedalHold`), então só existe aqui e nas cores:
 * nunca na lista de transições, porque ninguém grava esse texto no banco.
 */
export const FILTER_STATUS_OPTIONS = [
  'Rascunho',
  'Pendente',
  'Aprovado',
  AGUARDANDO_CABEDAL,
  'Em Produção',
  'Faturado',
  'Expedido',
  'Concluído',
  'Finalizado s/ NF',
  'Cancelado',
] as const;

export type SortKey =
  | 'order_number'
  | 'client_name'
  | 'total'
  | 'status'
  | 'pairs'
  | 'delivery_deadline'
  | 'production_order';

export const SORT_ACCESSORS: Record<
  SortKey,
  (o: any, pairs: Record<string, number>) => string | number | null
> = {
  order_number: (o) => o.order_number ?? null,
  client_name: (o) => o.client_name ?? null,
  total: (o) => Number(o.total) || 0,
  status: (o) => o.status ?? null,
  pairs: (o, pairs) => pairs[o.id] ?? 0,
  delivery_deadline: (o) => o.delivery_deadline ?? null,
  production_order: (o) => (o.motor_position == null ? null : Number(o.motor_position)),
};

export const STATUS_TRANSITION_OPTIONS: Record<string, readonly string[]> = Object.fromEntries(
  STATUS_OPTIONS.map((s) => {
    const allowed = new Set<string>([s, ...getValidNextStatuses(s)]);
    return [s, STATUS_OPTIONS.filter((o) => allowed.has(o))];
  }),
);

// Cor só para status (ver lib/statusTone.ts): 6 tons em vez de 9 matizes.
const fromTone = (m: Record<StatusTone, string>) =>
  Object.fromEntries(Object.entries(TOM_STATUS_PV).map(([k, t]) => [k, m[t]])) as Record<string, string>;

export const STATUS_COLORS: Record<string, string> = fromTone(TONE_CLASS);

export const STATUS_DOT: Record<string, string> = fromTone(TONE_DOT);

export const STATUS_BAND: Record<string, string> = fromTone(TONE_BAND);

/**
 * Aba "Faturados / Sem NF" (+ overdue/inviável/contagens de ativos).
 * Formal: Faturado → Expedido → Concluído. Informal: Finalizado s/ NF.
 * Cancelado tem aba própria — fica fora desta lista.
 * Fonte: CLOSED_SALE_ORDER_STATUSES (state machine), sem Cancelado.
 */
export const TERMINAL_BILLED_STATUSES: readonly string[] = CLOSED_SALE_ORDER_STATUSES.filter(
  (s) => s !== SALE_ORDER_STATUS.CANCELADO,
);

/** Fundo rosa-claro do número do PV infantil — mesmo tom das fichas impressas
 *  (`InfantilTag` #FCE7F3). `dark:` na mesma linha pra passar o check:tokens. */
export const INFANTIL_ORDER_NUMBER_CLASS = 'rounded-sm bg-pink-100 px-1.5 py-0.5 dark:bg-pink-900/30';

const BRL_FMT = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const DATE_FMT = new Intl.DateTimeFormat('pt-BR');
const DATE_SHORT_FMT = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });

export const formatSaleOrderCurrency = (v: number) => BRL_FMT.format(v);
export const formatSaleOrderDate = (d: string | null) =>
  d ? DATE_FMT.format(parseDateOnly(d)) : '—';
export const formatSaleOrderDateShort = (d: string) =>
  DATE_SHORT_FMT.format(parseDateOnly(d));
