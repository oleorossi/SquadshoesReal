/**
 * Compra por tipo de item.
 *
 * A tela agrupa o que os pedidos Aprovado e Em Produção pedem para comprar,
 * pelo grupo do cadastro (Tira strass 6 mm, Solado 01, Meia cana…).
 * A RPC `list_compra_por_tipo` é só leitura; o saldo e a ordenação moram aqui
 * para o teste travar o agrupamento e o filtro de status sem o banco.
 */

import { billingWeekSortKey } from '@/lib/materialPendenciaReport';
import { searchMatchesAllTerms } from '@/lib/searchUtils';

/** Únicos status de PV que geram demanda de compra nesta tela. */
export const COMPRA_DEMANDA_STATUSES = ['Aprovado', 'Em Produção'] as const;

export type CompraDemandaStatus = (typeof COMPRA_DEMANDA_STATUSES)[number];

const EPS = 0.0001;
const SEM_DATA = '9999-99-99';

export function demandaEntraNaCompra(status: string | null | undefined): boolean {
  const s = (status ?? '').trim();
  return (COMPRA_DEMANDA_STATUSES as readonly string[]).includes(s);
}

export interface CompraPorTipoRow {
  linha: string | null;
  origem: string | null;
  group_key: string | null;
  group_name: string | null;
  product_id: string | null;
  product_name: string | null;
  color: string | null;
  unit: string | null;
  stock_qty: number | string | null;
  sale_order_id: string | null;
  pv_number: string | null;
  client_name: string | null;
  pv_status: string | null;
  delivery_date: string | null;
  billing_week: string | null;
  needed_at: string | null;
  needed_qty: number | string | null;
  shortage_qty: number | string | null;
  base_product_id: string | null;
  base_product_name: string | null;
  base_group_name: string | null;
  base_unit: string | null;
  base_shortage_qty: number | string | null;
  purchase_order_id: string | null;
  po_number: string | null;
  po_status: string | null;
  po_open_qty: number | string | null;
  po_need_date: string | null;
  po_counts_as_cover: boolean | null;
  po_pv_ids: string[] | string | null;
  supplier_name: string | null;
}

export interface CompraPvLinha {
  saleOrderId: string;
  pvNumber: string | null;
  clientName: string | null;
  pvStatus: string;
  neededAt: string | null;
  deliveryDate: string | null;
  urgency: string;
  neededQty: number;
  shortageQty: number;
  unit: string | null;
  origem: 'material' | 'tira_pronta' | 'tira_interna';
  baseProductName: string | null;
  baseGroupName: string | null;
  baseUnit: string | null;
  baseShortageQty: number;
}

export interface CompraCor {
  productId: string;
  productName: string;
  color: string | null;
  unit: string | null;
  neededQty: number;
  stockCoverQty: number;
  stockOnHand: number;
  emOcQty: number;
  aComprarQty: number;
  pvs: CompraPvLinha[];
}

export interface CompraOcVista {
  purchaseOrderId: string;
  poNumber: string | null;
  status: string;
  openQty: number;
  unit: string | null;
  needDate: string | null;
  countsAsCover: boolean;
  supplierName: string | null;
  productId: string;
  productName: string;
  color: string | null;
}

export interface CompraGrupo {
  groupKey: string;
  groupName: string;
  /** Compra do próprio item, ou tira feita em casa cuja napa já está noutro grupo. */
  modo: 'compra' | 'tira_interna';
  unit: string | null;
  buyUnit: string | null;
  neededQty: number;
  stockCoverQty: number;
  stockOnHand: number;
  emOcQty: number;
  /** Rascunho e sugerida: visíveis, fora do saldo. */
  emOcRascunhoQty: number;
  aComprarQty: number;
  /** A napa desta tira já entra no grupo do material. O número não é uma OC a mais. */
  compraInclusa: boolean;
  baseLabel: string | null;
  urgency: string;
  colors: CompraCor[];
  ocs: CompraOcVista[];
}

interface Need {
  origem: 'material' | 'tira_pronta' | 'tira_interna';
  groupKey: string;
  groupName: string;
  productId: string;
  productName: string;
  color: string | null;
  unit: string | null;
  stockOnHand: number;
  saleOrderId: string;
  pvNumber: string | null;
  clientName: string | null;
  pvStatus: string;
  deliveryDate: string | null;
  urgency: string;
  neededAt: string | null;
  neededQty: number;
  shortageQty: number;
  baseProductId: string | null;
  baseProductName: string | null;
  baseGroupName: string | null;
  baseUnit: string | null;
  baseShortageQty: number;
}

interface Oc {
  purchaseOrderId: string;
  poNumber: string | null;
  status: string;
  openQty: number;
  needDate: string | null;
  countsAsCover: boolean;
  supplierName: string | null;
  productId: string;
  productName: string;
  color: string | null;
  unit: string | null;
  groupKey: string;
  groupName: string;
  pvIds: string[];
}

function num(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const n = Number(String(v ?? '').trim());
  return Number.isFinite(n) ? n : 0;
}

function isoDate(v: string | null | undefined): string | null {
  if (!v) return null;
  const m = String(v).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function uuidList(v: string[] | string | null | undefined): string[] {
  if (Array.isArray(v)) return v.map(String).filter(Boolean);
  if (typeof v !== 'string') return [];
  const inner = v.trim().replace(/^\{/, '').replace(/\}$/, '');
  if (!inner) return [];
  return inner.split(',').map((s) => s.replace(/"/g, '').trim()).filter(Boolean);
}

export function compraUrgencyKey(
  neededAt: string | null | undefined,
  deliveryDate: string | null | undefined,
  billingWeek: string | null | undefined,
): string {
  const needed = isoDate(neededAt);
  if (needed) return needed;
  const delivery = isoDate(deliveryDate);
  if (delivery) return delivery;
  const week = (billingWeek || '').trim();
  if (!week) return SEM_DATA;
  return billingWeekSortKey(week);
}

function origemOf(raw: string | null): Need['origem'] {
  if (raw === 'tira_pronta' || raw === 'tira_interna') return raw;
  return 'material';
}

function parseNeeds(rows: readonly CompraPorTipoRow[]): Need[] {
  const out: Need[] = [];
  for (const row of rows) {
    if (row.linha !== 'necessidade') continue;
    if (!demandaEntraNaCompra(row.pv_status)) continue;
    if (!row.product_id || !row.group_key || !row.sale_order_id) continue;
    const neededQty = num(row.needed_qty);
    const shortageQty = num(row.shortage_qty);
    const baseShortageQty = num(row.base_shortage_qty);
    if (neededQty <= EPS && shortageQty <= EPS && baseShortageQty <= EPS) continue;
    out.push({
      origem: origemOf(row.origem),
      groupKey: row.group_key,
      groupName: (row.group_name || row.product_name || 'Material').trim(),
      productId: row.product_id,
      productName: (row.product_name || 'Material').trim(),
      color: row.color?.trim() || null,
      unit: row.unit?.trim() || null,
      stockOnHand: Math.max(0, num(row.stock_qty)),
      saleOrderId: row.sale_order_id,
      pvNumber: row.pv_number,
      clientName: row.client_name,
      pvStatus: (row.pv_status || '').trim(),
      deliveryDate: isoDate(row.delivery_date),
      neededAt: isoDate(row.needed_at),
      urgency: compraUrgencyKey(row.needed_at, row.delivery_date, row.billing_week),
      neededQty,
      shortageQty,
      baseProductId: row.base_product_id,
      baseProductName: row.base_product_name,
      baseGroupName: row.base_group_name,
      baseUnit: row.base_unit?.trim() || null,
      baseShortageQty,
    });
  }
  return out;
}

function parseOcs(rows: readonly CompraPorTipoRow[]): Oc[] {
  const out: Oc[] = [];
  for (const row of rows) {
    if (row.linha !== 'oc') continue;
    if (!row.purchase_order_id || !row.product_id) continue;
    const openQty = num(row.po_open_qty);
    if (openQty <= EPS) continue;
    out.push({
      purchaseOrderId: row.purchase_order_id,
      poNumber: row.po_number,
      status: (row.po_status || '').trim(),
      openQty,
      needDate: isoDate(row.po_need_date),
      countsAsCover: row.po_counts_as_cover === true,
      supplierName: row.supplier_name,
      productId: row.product_id,
      productName: (row.product_name || 'Material').trim(),
      color: row.color?.trim() || null,
      unit: row.unit?.trim() || null,
      groupKey: row.group_key || `produto:${row.product_id}`,
      groupName: (row.group_name || row.product_name || 'Material').trim(),
      pvIds: uuidList(row.po_pv_ids),
    });
  }
  return out;
}

function needMatches(query: string, need: Need): boolean {
  return searchMatchesAllTerms(
    query,
    need.groupName,
    need.productName,
    need.color,
    need.pvNumber,
    need.clientName,
    need.baseProductName,
    need.baseGroupName,
    need.pvStatus,
  );
}

function ocMatches(query: string, oc: Oc): boolean {
  return searchMatchesAllTerms(
    query,
    oc.poNumber,
    oc.supplierName,
    oc.groupName,
    oc.productName,
    oc.color,
    oc.status,
  );
}

function sameUnit(values: Array<string | null>): string | null {
  const units = [...new Set(values.map((u) => (u || '').trim()).filter(Boolean))];
  return units.length === 1 ? units[0] : null;
}

function comparePv(a: CompraPvLinha, b: CompraPvLinha): number {
  if (a.urgency !== b.urgency) return a.urgency < b.urgency ? -1 : 1;
  return (a.pvNumber || '').localeCompare(b.pvNumber || '', 'pt-BR', { numeric: true });
}

function compareOc(a: CompraOcVista, b: CompraOcVista): number {
  const ad = a.needDate || SEM_DATA;
  const bd = b.needDate || SEM_DATA;
  if (ad !== bd) return ad < bd ? -1 : 1;
  return (a.poNumber || '').localeCompare(b.poNumber || '', 'pt-BR', { numeric: true });
}

function coverFor(ocs: readonly Oc[], productId: string): { cover: number; draft: number } {
  let cover = 0;
  let draft = 0;
  for (const oc of ocs) {
    if (oc.productId !== productId) continue;
    if (oc.countsAsCover) cover += oc.openQty;
    else draft += oc.openQty;
  }
  return { cover, draft };
}

function buildGroup(
  needs: Need[],
  ocs: Oc[],
  materialProductIds: ReadonlySet<string>,
): CompraGrupo {
  const first = needs[0];
  const interna = needs.every((n) => n.origem === 'tira_interna');
  const byProduct = new Map<string, Need[]>();
  for (const need of needs) {
    const bucket = byProduct.get(need.productId) ?? [];
    bucket.push(need);
    byProduct.set(need.productId, bucket);
  }

  const colors: CompraCor[] = [];
  const listedOcs: CompraOcVista[] = [];
  const seenOc = new Set<string>();
  const pushOc = (oc: Oc) => {
    const key = `${oc.purchaseOrderId}:${oc.productId}`;
    if (seenOc.has(key)) return;
    seenOc.add(key);
    listedOcs.push({
      purchaseOrderId: oc.purchaseOrderId,
      poNumber: oc.poNumber,
      status: oc.status,
      openQty: oc.openQty,
      unit: oc.unit,
      needDate: oc.needDate,
      countsAsCover: oc.countsAsCover,
      supplierName: oc.supplierName,
      productId: oc.productId,
      productName: oc.productName,
      color: oc.color,
    });
  };

  let neededQty = 0;
  let stockCoverQty = 0;
  let stockOnHand = 0;
  let emOcQty = 0;
  let emOcRascunhoQty = 0;
  let aComprarQty = 0;
  const baseNames = new Set<string>();
  let compraInclusa = false;

  for (const [productId, lines] of byProduct) {
    const head = lines[0];
    const needed = lines.reduce((s, l) => s + l.neededQty, 0);
    const shortage = lines.reduce((s, l) => s + Math.max(0, l.shortageQty), 0);
    const stockCover = lines.reduce((s, l) => s + Math.max(0, l.neededQty - l.shortageQty), 0);
    const byPv = new Map<string, CompraPvLinha>();
    for (const line of lines) {
      const prev = byPv.get(line.saleOrderId);
      if (!prev) {
        byPv.set(line.saleOrderId, {
          saleOrderId: line.saleOrderId,
          pvNumber: line.pvNumber,
          clientName: line.clientName,
          pvStatus: line.pvStatus,
          neededAt: line.neededAt,
          deliveryDate: line.deliveryDate,
          urgency: line.urgency,
          neededQty: line.neededQty,
          shortageQty: line.shortageQty,
          unit: line.unit,
          origem: line.origem,
          baseProductName: line.baseProductName,
          baseGroupName: line.baseGroupName,
          baseUnit: line.baseUnit,
          baseShortageQty: line.baseShortageQty,
        });
      } else {
        prev.neededQty += line.neededQty;
        prev.shortageQty += line.shortageQty;
        prev.baseShortageQty += line.baseShortageQty;
        if (line.urgency < prev.urgency) {
          prev.urgency = line.urgency;
          prev.neededAt = line.neededAt;
        }
      }
      if (line.baseGroupName || line.baseProductName) {
        baseNames.add(line.baseGroupName || line.baseProductName || '');
      }
    }
    const pvs = [...byPv.values()].sort(comparePv);
    const pvIds = new Set(pvs.map((p) => p.saleOrderId));

    if (interna) {
      const baseIds = [...new Set(lines.map((l) => l.baseProductId).filter((id): id is string => !!id))];
      let buy = lines.reduce((s, l) => s + Math.max(0, l.baseShortageQty), 0);
      let cover = 0;
      let draft = 0;
      for (const baseId of baseIds) {
        const baseOcs = ocs.filter((oc) => oc.productId === baseId);
        const linked = baseOcs.filter((oc) => oc.pvIds.length === 0 || oc.pvIds.some((id) => pvIds.has(id)));
        for (const oc of linked) pushOc(oc);
        if (materialProductIds.has(baseId)) {
          compraInclusa = true;
        } else {
          const part = coverFor(baseOcs, baseId);
          cover += part.cover;
          draft += part.draft;
        }
      }
      for (const oc of ocs) {
        if (oc.productId === productId) pushOc(oc);
      }
      const finished = coverFor(ocs, productId);
      if (!compraInclusa) buy = Math.max(0, buy - cover);
      neededQty += needed;
      stockCoverQty += stockCover;
      stockOnHand += head.stockOnHand;
      emOcQty += finished.cover;
      emOcRascunhoQty += finished.draft + draft;
      aComprarQty += buy;
      colors.push({
        productId,
        productName: head.productName,
        color: head.color,
        unit: head.unit,
        neededQty: needed,
        stockCoverQty: stockCover,
        stockOnHand: head.stockOnHand,
        emOcQty: finished.cover,
        aComprarQty: buy,
        pvs,
      });
    } else {
      const part = coverFor(ocs, productId);
      for (const oc of ocs) {
        if (oc.productId === productId) pushOc(oc);
      }
      const aComprar = Math.max(0, shortage - part.cover);
      neededQty += needed;
      stockCoverQty += stockCover;
      stockOnHand += head.stockOnHand;
      emOcQty += part.cover;
      emOcRascunhoQty += part.draft;
      aComprarQty += aComprar;
      colors.push({
        productId,
        productName: head.productName,
        color: head.color,
        unit: head.unit,
        neededQty: needed,
        stockCoverQty: stockCover,
        stockOnHand: head.stockOnHand,
        emOcQty: part.cover,
        aComprarQty: aComprar,
        pvs,
      });
    }
  }

  colors.sort((a, b) => b.aComprarQty - a.aComprarQty
    || (a.color || a.productName).localeCompare(b.color || b.productName, 'pt-BR'));
  listedOcs.sort(compareOc);

  const urgencyCandidates = [
    ...needs.map((n) => n.urgency),
    ...listedOcs.map((oc) => oc.needDate || SEM_DATA),
  ];
  const urgency = urgencyCandidates.reduce((min, key) => (key < min ? key : min), SEM_DATA);

  const baseLabel = [...baseNames].filter(Boolean).sort((a, b) => a.localeCompare(b, 'pt-BR')).join(', ') || null;

  return {
    groupKey: first.groupKey,
    groupName: first.groupName,
    modo: interna ? 'tira_interna' : 'compra',
    unit: sameUnit(colors.map((c) => c.unit)),
    buyUnit: interna
      ? sameUnit(needs.map((n) => n.baseUnit)) || sameUnit(colors.map((c) => c.unit))
      : sameUnit(colors.map((c) => c.unit)),
    neededQty,
    stockCoverQty,
    stockOnHand,
    emOcQty,
    emOcRascunhoQty,
    aComprarQty,
    compraInclusa,
    baseLabel,
    urgency,
    colors,
    ocs: listedOcs,
  };
}

/**
 * Agrupa as linhas da RPC. Pedido fora de Aprovado / Em Produção é ignorado
 * mesmo se a leitura devolver a linha. A busca casa tipo, cor, PV, cliente e OC.
 */
export function buildCompraPorTipo(
  rows: readonly CompraPorTipoRow[],
  query?: string,
): CompraGrupo[] {
  const needs = parseNeeds(rows);
  const ocs = parseOcs(rows);
  const materialProductIds = new Set(
    needs.filter((n) => n.origem !== 'tira_interna').map((n) => n.productId),
  );

  const q = (query || '').trim();
  let visible = needs;
  if (q) {
    const ocProductIds = new Set(ocs.filter((oc) => ocMatches(q, oc)).map((oc) => oc.productId));
    visible = needs.filter((need) =>
      needMatches(q, need)
      || ocProductIds.has(need.productId)
      || (need.baseProductId ? ocProductIds.has(need.baseProductId) : false),
    );
  }

  const byGroup = new Map<string, Need[]>();
  for (const need of visible) {
    const bucket = byGroup.get(need.groupKey) ?? [];
    bucket.push(need);
    byGroup.set(need.groupKey, bucket);
  }

  const groups = [...byGroup.values()].map((lines) => buildGroup(lines, ocs, materialProductIds));
  groups.sort((a, b) => {
    if (a.urgency !== b.urgency) return a.urgency < b.urgency ? -1 : 1;
    if (a.aComprarQty !== b.aComprarQty) return b.aComprarQty - a.aComprarQty;
    return a.groupName.localeCompare(b.groupName, 'pt-BR');
  });
  return groups;
}
