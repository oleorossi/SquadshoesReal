/**
 * Consultas da Central de Etiquetagem.
 *
 * A abertura baixa só PVs ainda no chão, com as colunas que a lista e a
 * geração realmente leem. Histórico (aba Finalizados e `?sale_order=` de
 * pedido encerrado) entra sob demanda. Foto da etiqueta continua sendo
 * resolvida na hora de gerar — `resolveProductImageWithSource`.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- types.ts gerado ainda não lista cabedal_preproduction_at; o banco vivo tem a coluna */
import { supabase } from '@/integrations/supabase/client';
import { labelStrapSequence } from '@/lib/labelStrapSequence';
import {
  isCancelledOrDraftOrder,
} from '@/lib/orderStatus';
import {
  isDeletedProductionOrder,
  isDeletedSaleOrder,
  isTerminalSaleOrderStatus,
  TERMINAL_SALE_ORDER_STATUSES,
} from '@/lib/operationalScope';
import { saleOrderEligibleForLabels } from '@/lib/labelProductionScope';
import type { OperatorStrapLineLike } from '@/lib/operatorStrapSequence';

export const LABEL_QUERY_PAGE_SIZE = 1000;
export const LABEL_QUERY_STALE_MS = 30_000;
export const LABEL_ID_CHUNK = 80;

/** Status que a aba Finalizados já usava — Cancelado/Entregue ficam de fora. */
export const LABEL_FINISHED_SALE_ORDER_STATUSES = [
  'Faturado',
  'Finalizado s/ NF',
  'Expedido',
  'Concluído',
] as const;

export const LABEL_ORDER_SELECT =
  'id, order_number, status, color, quantity, grade, reference_id, sale_order_id, sale_order_item_id, deleted_at, created_at, cabedal_preproduction_at, technical_sheets(name, code)';

export const LABEL_SALE_ORDER_SELECT = `
  id, order_number, status, deleted_at, client_id, client_name, client_cnpj, client_order_number,
  packaging_mode, box_grouping, billing_week, delivery_deadline, company_id,
  nfe, external_nfe_number, remessa, transporter_id,
  clients(id, razao_social, cnpj, endereco, bairro, cidade, estado, cep, branch_code, branch_name, economic_group_id, economic_groups(name)),
  transporters:transporter_id(name),
  nfe_emitidas(numero, serie, status, created_at)
`;

export const LABEL_ITEM_SELECT =
  'id, sale_order_id, reference_id, color, quantity, grade, fichas, strap_colors, material_variant_id, material_variant_commercial_snapshot';

const TERMINAL_STATUS_IN = `(${TERMINAL_SALE_ORDER_STATUSES.map((status) => `"${status}"`).join(',')})`;

export async function fetchAllLabelPages<T>(
  load: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += LABEL_QUERY_PAGE_SIZE) {
    const { data, error } = await load(from, from + LABEL_QUERY_PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const page = data || [];
    rows.push(...page);
    if (page.length < LABEL_QUERY_PAGE_SIZE) return rows;
  }
}

export function chunkIds(ids: readonly string[], size = LABEL_ID_CHUNK): string[][] {
  const unique = [...new Set(ids.filter(Boolean))];
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += size) chunks.push(unique.slice(i, i + size));
  return chunks;
}

export function resolveSaleOrderNfe(so: {
  nfe?: string | null;
  external_nfe_number?: string | null;
  nfe_emitidas?: Array<{ numero?: string | null; status?: string | null; created_at?: string | null }> | null;
}): string {
  const authorized = (so.nfe_emitidas || [])
    .filter((n) => n.status === 'autorizada' && n.numero)
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  return authorized[0]?.numero || so.nfe || so.external_nfe_number || '';
}

export function withResolvedSaleOrderNfe<T extends {
  nfe?: string | null;
  external_nfe_number?: string | null;
  nfe_emitidas?: Array<{ numero?: string | null; status?: string | null; created_at?: string | null }> | null;
}>(rows: T[]): Array<T & { nfe: string }> {
  return rows.map((so) => ({ ...so, nfe: resolveSaleOrderNfe(so) }));
}

/** Campos da tira que `labelStrapSequence` lê para agrupar e imprimir. */
export function slimStrapColors(straps: unknown): OperatorStrapLineLike[] | null {
  if (!Array.isArray(straps) || straps.length === 0) return null;
  return straps.map((raw) => {
    const line = (raw && typeof raw === 'object' ? raw : {}) as OperatorStrapLineLike;
    return {
      id: line.id ?? null,
      technical_strap_line_id: line.technical_strap_line_id ?? null,
      label: line.label ?? null,
      color: line.color ?? null,
      color_mode: line.color_mode ?? null,
      identity_basis: line.identity_basis ?? null,
    };
  });
}

export type LabelSaleOrderItem = {
  color: string;
  variantId: string | null;
  variantCommercialSnapshot: unknown;
  grade: Record<string, number> | null;
  fichas: number | null;
};

export function buildStrapLookup(items: Array<{
  id: string;
  sale_order_id?: string | null;
  reference_id?: string | null;
  color?: string | null;
  quantity?: number | null;
  grade?: unknown;
  strap_colors?: unknown;
}>): Map<string, string> {
  const map = new Map<string, string>();
  for (const item of items) {
    const straps = slimStrapColors(item.strap_colors);
    if (!straps || straps.length === 0) continue;
    const sig = labelStrapSequence(straps, item.color);
    if (!sig) continue;
    map.set(item.id, sig);
    if (item.sale_order_id && item.reference_id) {
      const color = item.color || '';
      const qty = Number(item.quantity) || 0;
      if (qty > 0) {
        map.set(`fbq|${item.sale_order_id}|${item.reference_id}|${color}|${qty}`, sig);
      }
      const gradeObj = (item.grade && typeof item.grade === 'object' && !Array.isArray(item.grade))
        ? item.grade as Record<string, number> : {};
      const gradeHash = Object.entries(gradeObj)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([s, q]) => `${s}=${q}`)
        .join(',');
      map.set(`fb|${item.sale_order_id}|${item.reference_id}|${color}|${gradeHash}`, sig);
    }
  }
  return map;
}

export function buildItemColorLookup(items: Array<{
  id: string;
  color?: string | null;
  material_variant_id?: string | null;
  material_variant_commercial_snapshot?: unknown;
  grade?: unknown;
  fichas?: number | null;
}>): Map<string, LabelSaleOrderItem> {
  const map = new Map<string, LabelSaleOrderItem>();
  for (const it of items) {
    map.set(it.id, {
      color: (it.color || '').trim(),
      variantId: it.material_variant_id || null,
      variantCommercialSnapshot: it.material_variant_commercial_snapshot || null,
      grade: it.grade && typeof it.grade === 'object' && !Array.isArray(it.grade)
        ? it.grade as Record<string, number> : null,
      fichas: Number(it.fichas) > 0 ? Number(it.fichas) : null,
    });
  }
  return map;
}

export function mergeById<T extends { id: string }>(...lists: Array<readonly T[] | undefined>): T[] {
  const map = new Map<string, T>();
  for (const list of lists) {
    for (const row of list || []) map.set(row.id, row);
  }
  return Array.from(map.values());
}

function stripEmbeddedSaleOrder<T extends { sale_orders?: unknown }>(row: T): Omit<T, 'sale_orders'> {
  const { sale_orders: _ignored, ...rest } = row;
  return rest;
}

export async function fetchOpenLabelSaleOrders() {
  const data = await fetchAllLabelPages<any>((from, to) => supabase
    .from('sale_orders')
    .select(LABEL_SALE_ORDER_SELECT)
    .is('deleted_at', null)
    .not('status', 'in', TERMINAL_STATUS_IN)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(from, to));
  return withResolvedSaleOrderNfe(data);
}

export async function fetchFinishedLabelSaleOrders() {
  const data = await fetchAllLabelPages<any>((from, to) => supabase
    .from('sale_orders')
    .select(LABEL_SALE_ORDER_SELECT)
    .is('deleted_at', null)
    .in('status', [...LABEL_FINISHED_SALE_ORDER_STATUSES])
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(from, to));
  return withResolvedSaleOrderNfe(data);
}

export async function fetchLabelSaleOrdersByIds(ids: readonly string[]) {
  const rows: any[] = [];
  for (const chunk of chunkIds(ids)) {
    const page = await fetchAllLabelPages<any>((from, to) => supabase
      .from('sale_orders')
      .select(LABEL_SALE_ORDER_SELECT)
      .in('id', chunk)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to));
    rows.push(...page);
  }
  return withResolvedSaleOrderNfe(rows);
}

export async function fetchOpenLabelOrders() {
  const data = await fetchAllLabelPages<any>((from, to) => supabase
    .from('orders')
    .select(`${LABEL_ORDER_SELECT}, sale_orders!orders_sale_order_id_fkey!inner(deleted_at, status)`)
    .is('deleted_at', null)
    .is('sale_orders.deleted_at', null)
    .not('sale_orders.status', 'in', TERMINAL_STATUS_IN)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(from, to));
  return data.map(stripEmbeddedSaleOrder);
}

export async function fetchFinishedLabelOrders() {
  const data = await fetchAllLabelPages<any>((from, to) => supabase
    .from('orders')
    .select(`${LABEL_ORDER_SELECT}, sale_orders!orders_sale_order_id_fkey!inner(deleted_at, status)`)
    .is('deleted_at', null)
    .is('sale_orders.deleted_at', null)
    .in('sale_orders.status', [...LABEL_FINISHED_SALE_ORDER_STATUSES])
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(from, to));
  return data.map(stripEmbeddedSaleOrder);
}

export async function fetchLabelOrdersBySaleOrderIds(ids: readonly string[]) {
  const rows: any[] = [];
  for (const chunk of chunkIds(ids)) {
    const page = await fetchAllLabelPages<any>((from, to) => supabase
      .from('orders')
      .select(LABEL_ORDER_SELECT)
      .is('deleted_at', null)
      .in('sale_order_id', chunk)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to));
    rows.push(...page);
  }
  return rows;
}

export async function fetchOpenLabelItems() {
  const data = await fetchAllLabelPages<any>((from, to) => supabase
    .from('sale_order_items')
    .select(`${LABEL_ITEM_SELECT}, sale_orders!inner(deleted_at, status)`)
    .is('sale_orders.deleted_at', null)
    .not('sale_orders.status', 'in', TERMINAL_STATUS_IN)
    .order('id')
    .range(from, to));
  return data.map(stripEmbeddedSaleOrder);
}

export async function fetchFinishedLabelItems() {
  const data = await fetchAllLabelPages<any>((from, to) => supabase
    .from('sale_order_items')
    .select(`${LABEL_ITEM_SELECT}, sale_orders!inner(deleted_at, status)`)
    .is('sale_orders.deleted_at', null)
    .in('sale_orders.status', [...LABEL_FINISHED_SALE_ORDER_STATUSES])
    .order('id')
    .range(from, to));
  return data.map(stripEmbeddedSaleOrder);
}

export async function fetchLabelItemsBySaleOrderIds(ids: readonly string[]) {
  const rows: any[] = [];
  for (const chunk of chunkIds(ids)) {
    const page = await fetchAllLabelPages<any>((from, to) => supabase
      .from('sale_order_items')
      .select(LABEL_ITEM_SELECT)
      .in('sale_order_id', chunk)
      .order('id')
      .range(from, to));
    rows.push(...page);
  }
  return rows;
}

export async function fetchApprovedSaleOrderIdsForLabels(): Promise<string[]> {
  const data = await fetchAllLabelPages<{ id: string }>((from, to) => supabase
    .from('sale_orders')
    .select('id')
    .eq('status', 'Aprovado')
    .is('deleted_at', null)
    .order('id')
    .range(from, to));
  return data.map((row) => row.id);
}

/**
 * Visibilidade da OP na Central.
 *
 * Lista padrão: mesma regra operacional de hoje (PV terminal some).
 * Aba Finalizados e deep-link `?sale_order=`: o histórico pedido aparece,
 * inclusive PV faturado/expedido/concluído, para reimpressão.
 */
export function labelOrderVisibleOnScreen(input: {
  orderStatus: unknown;
  deletedAt?: unknown;
  saleOrderStatus?: unknown;
  saleOrderDeletedAt?: unknown;
  allowFinishedHistory?: boolean;
}): boolean {
  if (isDeletedProductionOrder(input.deletedAt)) return false;
  if (isDeletedSaleOrder(input.saleOrderDeletedAt)) return false;
  if (isCancelledOrDraftOrder(input.orderStatus)) return false;
  if (!isTerminalSaleOrderStatus(input.saleOrderStatus)) return true;
  if (!input.allowFinishedHistory) return false;
  const status = String(input.saleOrderStatus ?? '').trim();
  return (LABEL_FINISHED_SALE_ORDER_STATUSES as readonly string[]).includes(status)
    || status === 'Concluido';
}

/**
 * Quem entra na lista da Central depois do recorte de abertura.
 *
 * A lista padrão exige o portão de chão (`saleOrderEligibleForLabels`).
 * A aba Finalizados baixa o histórico sob demanda, mas aquele portão recusa
 * PV terminal — sem este atalho a partição nunca vê Faturado/Expedido e a
 * aba fica vazia. Deep-link (`?sale_order=`) continua ignorando o portão.
 */
export function labelOrderIncludedInCentral(input: {
  saleOrderId: string | null | undefined;
  scheduled: boolean;
  saleOrderStatus: unknown;
  saleOrderDeletedAt?: unknown;
  awaitingCabedal?: boolean;
  orderStatus: unknown;
  deletedAt?: unknown;
  allowFinishedHistory?: boolean;
  deepLinked?: boolean;
}): boolean {
  const visible = labelOrderVisibleOnScreen({
    orderStatus: input.orderStatus,
    deletedAt: input.deletedAt,
    saleOrderStatus: input.saleOrderStatus,
    saleOrderDeletedAt: input.saleOrderDeletedAt,
    allowFinishedHistory: input.allowFinishedHistory,
  });
  if (!visible) return false;
  if (input.deepLinked) return true;
  if (input.allowFinishedHistory && isTerminalSaleOrderStatus(input.saleOrderStatus)) {
    return true;
  }
  return saleOrderEligibleForLabels({
    saleOrderId: input.saleOrderId,
    scheduled: input.scheduled,
    saleOrderStatus: input.saleOrderStatus,
    saleOrderDeletedAt: input.saleOrderDeletedAt,
    awaitingCabedal: input.awaitingCabedal,
  });
}
