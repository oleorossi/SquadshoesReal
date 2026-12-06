/**
 * Solicitação de injeção de solado (migration 20270105010000).
 *
 * Regra do dono (06/12/2026): conta o físico, lança a sobra uma vez no Ajuste
 * de /estoque, e a solicitação de injeção olha o estoque livre por
 * código/cor/numeração, cobrindo os PVs pelo PRAZO DE FATURAMENTO (mais cedo
 * primeiro). O que o estoque cobre não é pedido; o resto, descontado o que já
 * está em OC, é a injetar. Sobra num número não cobre falta em outro.
 *
 * Todo o cálculo é do banco (`sole_injection_plan`); aqui só agregamos para as
 * duas visões (por solado e pedido a pedido). Nada é gravado.
 */
import { supabase } from '@/integrations/supabase/client';
import { isMissingRpc, num } from '@/lib/soleBalanceApi';

export type InjectionOrigin = 'reserva' | 'pedido' | 'furo' | 'seguranca';

export interface InjectionPlanRow {
  sale_order_id: string | null;
  order_number: string;
  client_name: string | null;
  pv_status: string | null;
  billing_week: string | null;
  fila: number;
  origem: InjectionOrigin;
  product_id: string;
  sku: string | null;
  sole_name: string;
  color: string | null;
  size_key: string;
  size_ord: number | null;
  necessario: number;
  coberto_estoque: number;
  em_oc: number;
  oc_numeros: string | null;
  quebra: number;
  a_injetar: number;
  fisico: number;
}

export interface InjectionTotals {
  necessario: number;
  coberto_estoque: number;
  em_oc: number;
  quebra: number;
  a_injetar: number;
}

export interface SizeCell extends InjectionTotals {
  size_key: string;
  size_ord: number | null;
  fisico: number;
}

export interface SoleInjection {
  product_id: string;
  sku: string | null;
  sole_name: string;
  color: string | null;
  sizes: SizeCell[];
  totals: InjectionTotals;
  pedidos: number;
}

export interface OrderInjectionSole {
  product_id: string;
  sku: string | null;
  sole_name: string;
  color: string | null;
  origem: InjectionOrigin;
  sizes: SizeCell[];
  totals: InjectionTotals;
  oc_numeros: string[];
}

export interface OrderInjection {
  key: string;
  sale_order_id: string | null;
  order_number: string;
  client_name: string | null;
  pv_status: string | null;
  billing_week: string | null;
  /** Melhor posição na fila (1 = primeiro a ser coberto). */
  fila: number;
  furo: boolean;
  soles: OrderInjectionSole[];
  totals: InjectionTotals;
}

export interface InjectionPlanOptions {
  productIds?: string[] | null;
  /** Simulação de quebra %; null = política salva (padrão 0). */
  breakagePct?: number | null;
  /** Simulação da segurança no giro alto; null = política salva (padrão desligada). */
  applySafety?: boolean | null;
}

const ZERO: InjectionTotals = { necessario: 0, coberto_estoque: 0, em_oc: 0, quebra: 0, a_injetar: 0 };

export function mapInjectionRow(r: Record<string, unknown>): InjectionPlanRow {
  return {
    sale_order_id: (r.sale_order_id as string | null) ?? null,
    order_number: String(r.order_number ?? ''),
    client_name: (r.client_name as string | null) ?? null,
    pv_status: (r.pv_status as string | null) ?? null,
    billing_week: (r.billing_week as string | null) ?? null,
    fila: num(r.fila),
    origem: (String(r.origem ?? 'reserva') as InjectionOrigin),
    product_id: String(r.product_id),
    sku: (r.sku as string | null) ?? null,
    sole_name: String(r.sole_name ?? ''),
    color: (r.color as string | null) ?? null,
    size_key: String(r.size_key),
    size_ord: r.size_ord == null ? null : num(r.size_ord),
    necessario: num(r.necessario),
    coberto_estoque: num(r.coberto_estoque),
    em_oc: num(r.em_oc),
    oc_numeros: (r.oc_numeros as string | null) ?? null,
    quebra: num(r.quebra),
    a_injetar: num(r.a_injetar),
    fisico: num(r.fisico),
  };
}

function add(t: InjectionTotals, r: InjectionTotals): InjectionTotals {
  return {
    necessario: t.necessario + r.necessario,
    coberto_estoque: t.coberto_estoque + r.coberto_estoque,
    em_oc: t.em_oc + r.em_oc,
    quebra: t.quebra + r.quebra,
    a_injetar: t.a_injetar + r.a_injetar,
  };
}

export function sumTotals(rows: InjectionTotals[]): InjectionTotals {
  return rows.reduce(add, { ...ZERO });
}

export function compareSizes(a: { size_ord: number | null; size_key: string }, b: { size_ord: number | null; size_key: string }) {
  const x = a.size_ord ?? Number.MAX_SAFE_INTEGER;
  const y = b.size_ord ?? Number.MAX_SAFE_INTEGER;
  return x - y || a.size_key.localeCompare(b.size_key);
}

function mergeSize(cells: Map<string, SizeCell>, r: InjectionPlanRow) {
  const cur = cells.get(r.size_key) ?? { ...ZERO, size_key: r.size_key, size_ord: r.size_ord, fisico: r.fisico };
  cells.set(r.size_key, { ...add(cur, r), size_key: r.size_key, size_ord: r.size_ord, fisico: r.fisico });
}

/** Visão por solado: uma linha por código/cor, colunas por numeração. */
export function groupBySole(rows: InjectionPlanRow[]): SoleInjection[] {
  const map = new Map<string, { base: InjectionPlanRow; cells: Map<string, SizeCell>; pvs: Set<string> }>();
  for (const r of rows) {
    const g = map.get(r.product_id) ?? { base: r, cells: new Map(), pvs: new Set<string>() };
    mergeSize(g.cells, r);
    if (r.sale_order_id) g.pvs.add(r.sale_order_id);
    map.set(r.product_id, g);
  }
  return [...map.values()]
    .map(({ base, cells, pvs }) => {
      const sizes = [...cells.values()].sort(compareSizes);
      return {
        product_id: base.product_id,
        sku: base.sku,
        sole_name: base.sole_name,
        color: base.color,
        sizes,
        totals: sumTotals(sizes),
        pedidos: pvs.size,
      };
    })
    .sort((a, b) => b.totals.a_injetar - a.totals.a_injetar
      || a.sole_name.localeCompare(b.sole_name) || (a.color ?? '').localeCompare(b.color ?? ''));
}

/**
 * Visão pedido a pedido, na ordem da fila (furo, depois faturamento mais cedo).
 * A linha "Segurança" (sem PV) vai por último.
 */
export function groupByOrder(rows: InjectionPlanRow[]): OrderInjection[] {
  const orders = new Map<string, {
    head: InjectionPlanRow; fila: number; furo: boolean;
    soles: Map<string, { base: InjectionPlanRow; cells: Map<string, SizeCell>; ocs: Set<string> }>;
  }>();
  for (const r of rows) {
    const key = r.sale_order_id ?? `__${r.origem}`;
    const o = orders.get(key) ?? { head: r, fila: r.fila, furo: false, soles: new Map() };
    o.fila = Math.min(o.fila, r.fila);
    if (r.origem === 'furo') o.furo = true;
    const sk = `${r.product_id}|${r.origem === 'furo' ? 'furo' : 'pv'}`;
    const s = o.soles.get(sk) ?? { base: r, cells: new Map(), ocs: new Set<string>() };
    mergeSize(s.cells, r);
    for (const n of (r.oc_numeros ?? '').split(',').map((x) => x.trim()).filter(Boolean)) s.ocs.add(n);
    o.soles.set(sk, s);
    orders.set(key, o);
  }
  const out: OrderInjection[] = [...orders.entries()].map(([key, o]) => {
    const soles: OrderInjectionSole[] = [...o.soles.values()].map(({ base, cells, ocs }) => {
      const sizes = [...cells.values()].sort(compareSizes);
      return {
        product_id: base.product_id,
        sku: base.sku,
        sole_name: base.sole_name,
        color: base.color,
        origem: base.origem,
        sizes,
        totals: sumTotals(sizes),
        oc_numeros: [...ocs].sort(),
      };
    }).sort((a, b) => (a.origem === 'furo' ? -1 : 0) - (b.origem === 'furo' ? -1 : 0)
      || a.sole_name.localeCompare(b.sole_name));
    return {
      key,
      sale_order_id: o.head.sale_order_id,
      order_number: o.head.order_number,
      client_name: o.head.client_name,
      pv_status: o.head.pv_status,
      billing_week: o.head.billing_week,
      fila: o.fila,
      furo: o.furo,
      soles,
      totals: sumTotals(soles.map((s) => s.totals)),
    };
  });
  return out.sort((a, b) => {
    const sa = a.sale_order_id ? 0 : 1;
    const sb = b.sale_order_id ? 0 : 1;
    if (sa !== sb) return sa - sb;
    if (a.furo !== b.furo) return a.furo ? -1 : 1;
    return (a.billing_week ?? '9999').localeCompare(b.billing_week ?? '9999')
      || a.fila - b.fila
      || a.order_number.localeCompare(b.order_number);
  });
}

/** "2026-12-S2" → "S2 dez/26"; data ISO → "07/12". */
export function billingLabel(week: string | null): string {
  if (!week) return 'sem prazo';
  const m = week.match(/^(\d{4})-(\d{2})-S(\d)$/);
  if (m) {
    const meses = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
    return `S${m[3]} ${meses[Number(m[2]) - 1] ?? m[2]}/${m[1].slice(2)}`;
  }
  const d = week.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (d) return `sem. ${d[3]}/${d[2]}`;
  return week;
}

export type InjectionPlanResult = { rows: InjectionPlanRow[]; missing: boolean };

export async function fetchInjectionPlan(opts: InjectionPlanOptions = {}): Promise<InjectionPlanResult> {
  const { data, error } = await supabase.rpc('sole_injection_plan' as never, {
    p_product_ids: opts.productIds && opts.productIds.length > 0 ? opts.productIds : null,
    p_breakage_pct: opts.breakagePct ?? null,
    p_apply_safety: opts.applySafety ?? null,
  } as never);
  if (error) {
    if (isMissingRpc(error)) return { rows: [], missing: true };
    throw error;
  }
  return { rows: ((data ?? []) as Record<string, unknown>[]).map(mapInjectionRow), missing: false };
}

// ── Alerta de falta por numeração (sole_shortage_for_orders) ──────────────

export interface SoleShortageRow {
  order_id: string;
  order_number: string;
  product_id: string;
  sku: string | null;
  sole_name: string;
  color: string | null;
  size_key: string;
  size_ord: number | null;
  precisa: number;
  fisico: number;
  outras_ops: number;
  falta: number;
  furo: number;
}

export function mapShortageRow(r: Record<string, unknown>): SoleShortageRow {
  return {
    order_id: String(r.order_id),
    order_number: String(r.order_number ?? ''),
    product_id: String(r.product_id),
    sku: (r.sku as string | null) ?? null,
    sole_name: String(r.sole_name ?? ''),
    color: (r.color as string | null) ?? null,
    size_key: String(r.size_key),
    size_ord: r.size_ord == null ? null : num(r.size_ord),
    precisa: num(r.precisa),
    fisico: num(r.fisico),
    outras_ops: num(r.outras_ops),
    falta: num(r.falta),
    furo: num(r.furo),
  };
}

export interface ShortageBySole {
  product_id: string;
  label: string;
  sizes: Array<{ size_key: string; size_ord: number | null; falta: number; fisico: number; precisa: number }>;
  falta: number;
  ops: string[];
  furo: number;
}

/** Junta as faltas das OPs por solado e numeração (o aviso mostra só o que falta). */
export function summarizeShortage(rows: SoleShortageRow[]): ShortageBySole[] {
  const map = new Map<string, ShortageBySole & { cells: Map<string, { size_key: string; size_ord: number | null; falta: number; fisico: number; precisa: number }>; opSet: Set<string> }>();
  for (const r of rows) {
    if (r.falta <= 0 && r.furo <= 0) continue;
    const label = [r.sole_name, r.color].filter(Boolean).join(' · ');
    const g = map.get(r.product_id) ?? { product_id: r.product_id, label, sizes: [], falta: 0, ops: [], furo: 0, cells: new Map(), opSet: new Set<string>() };
    if (r.falta > 0) {
      const c = g.cells.get(r.size_key) ?? { size_key: r.size_key, size_ord: r.size_ord, falta: 0, fisico: r.fisico, precisa: 0 };
      c.falta += r.falta;
      c.precisa += r.precisa;
      g.cells.set(r.size_key, c);
      g.falta += r.falta;
      g.opSet.add(r.order_number);
    }
    g.furo += r.furo;
    map.set(r.product_id, g);
  }
  return [...map.values()].map(({ cells, opSet, ...g }) => ({
    ...g,
    sizes: [...cells.values()].sort(compareSizes),
    ops: [...opSet].sort(),
  })).sort((a, b) => b.falta - a.falta);
}

export async function fetchSoleShortage(orderIds: string[]): Promise<{ rows: SoleShortageRow[]; missing: boolean }> {
  const ids = [...new Set(orderIds.filter(Boolean))];
  if (ids.length === 0) return { rows: [], missing: false };
  const { data, error } = await supabase.rpc('sole_shortage_for_orders' as never, { p_order_ids: ids } as never);
  if (error) {
    if (isMissingRpc(error)) return { rows: [], missing: true };
    throw error;
  }
  return { rows: ((data ?? []) as Record<string, unknown>[]).map(mapShortageRow), missing: false };
}
