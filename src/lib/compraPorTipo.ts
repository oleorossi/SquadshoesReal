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
import {
  classificarComponente,
  fatiasDoProduto,
  juntarFatias,
  somarFatias,
  partesDaOc,
  ratearCobertura,
  type CompraUso,
  type CompraUsoFatia,
} from '@/lib/compraUso';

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
  /** `strap_demand` compra a napa da tira. Não cobre o cabedal. */
  po_source_type: string | null;
}

export interface CompraComponentePeso {
  saleOrderId: string;
  productId: string;
  component: string | null;
  peso: number;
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
  origem: 'material' | 'tira_pronta' | 'tira_interna' | 'tira_base';
  uso: CompraUso;
  usoDetalhe: string;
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
  usos: CompraUsoFatia[];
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
  uso: CompraUso;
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
  /** Metro de napa das tiras internas incluído neste material. */
  tirasQty: number;
  urgency: string;
  usos: CompraUsoFatia[];
  colors: CompraCor[];
  ocs: CompraOcVista[];
}

interface Need {
  origem: 'material' | 'tira_pronta' | 'tira_interna' | 'tira_base';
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
  /** Metro de napa desta linha já coberto por OC de tira. */
  strapCoverQty: number;
  uso: CompraUso;
  usoDetalhe: string;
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
  sourceType: string | null;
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

function expandirPorUso(needs: readonly Need[], pesos: readonly CompraComponentePeso[]): Need[] {
  const porChave = new Map<string, CompraComponentePeso[]>();
  for (const peso of pesos) {
    if (peso.peso <= EPS || !peso.saleOrderId || !peso.productId) continue;
    const chave = `${peso.saleOrderId}|${peso.productId}`;
    const lista = porChave.get(chave) ?? [];
    lista.push(peso);
    porChave.set(chave, lista);
  }
  const out: Need[] = [];
  for (const need of needs) {
    if (need.origem !== 'material') {
      out.push(need);
      continue;
    }
    const partes = porChave.get(`${need.saleOrderId}|${need.productId}`) ?? [];
    const total = partes.reduce((sum, parte) => sum + Math.max(0, parte.peso), 0);
    if (partes.length === 0 || total <= EPS) {
      out.push(need);
      continue;
    }
    let needLeft = need.neededQty;
    let shortLeft = need.shortageQty;
    let strapLeft = need.strapCoverQty;
    partes.forEach((parte, index) => {
      const last = index === partes.length - 1;
      const ratio = Math.max(0, parte.peso) / total;
      const neededQty = last ? needLeft : need.neededQty * ratio;
      const shortageQty = last ? shortLeft : need.shortageQty * ratio;
      const strapCoverQty = last ? strapLeft : need.strapCoverQty * ratio;
      needLeft -= neededQty;
      shortLeft -= shortageQty;
      strapLeft -= strapCoverQty;
      const classe = classificarComponente(parte.component);
      out.push({
        ...need,
        neededQty,
        shortageQty,
        strapCoverQty,
        uso: classe.uso,
        usoDetalhe: classe.detalhe,
      });
    });
  }
  return out;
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
    const origem = origemOf(row.origem);
    out.push({
      origem,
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
      strapCoverQty: 0,
      uso: origem === 'material' ? 'Sem classificação' : 'Tiras',
      usoDetalhe: origem === 'tira_interna' ? 'Tira interna' : origem === 'tira_pronta' ? 'Tira comprada' : '',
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
      sourceType: (row.po_source_type || '').trim() || null,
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

function isStrapDemand(oc: Oc): boolean {
  return oc.sourceType === 'strap_demand';
}

/**
 * Cobertura do produto. OC de tira só entra quando o próprio item é a tira
 * comprada pronta. No cabedal ela não conta: o motor não inclui esse metro.
 */
function coverFor(
  ocs: readonly Oc[],
  productId: string,
  includeStrapDemand: boolean,
): { cover: number; draft: number } {
  let cover = 0;
  let draft = 0;
  for (const oc of ocs) {
    if (oc.productId !== productId) continue;
    if (!includeStrapDemand && isStrapDemand(oc)) continue;
    if (oc.countsAsCover) cover += oc.openQty;
    else draft += oc.openQty;
  }
  return { cover, draft };
}

/**
 * A OC de tira cobre o metro de napa das tiras feitas em casa, na ordem da
 * data de necessidade. O mesmo saldo não cobre o cabedal.
 */
function withStrapCover(needs: readonly Need[], ocs: readonly Oc[]): Need[] {
  const pool = new Map<string, number>();
  for (const oc of ocs) {
    if (!isStrapDemand(oc) || !oc.countsAsCover) continue;
    pool.set(oc.productId, (pool.get(oc.productId) ?? 0) + oc.openQty);
  }
  const order = needs
    .map((need, index) => ({ need, index }))
    .filter(({ need }) => need.origem === 'tira_interna' && need.baseProductId)
    .sort((a, b) => {
      if (a.need.urgency !== b.need.urgency) return a.need.urgency < b.need.urgency ? -1 : 1;
      if (a.need.saleOrderId !== b.need.saleOrderId) return a.need.saleOrderId < b.need.saleOrderId ? -1 : 1;
      return a.need.productId < b.need.productId ? -1 : 1;
    });
  const assigned = new Map<number, number>();
  for (const { need, index } of order) {
    const baseId = need.baseProductId as string;
    const left = pool.get(baseId) ?? 0;
    const take = Math.min(Math.max(0, need.baseShortageQty), left);
    assigned.set(index, take);
    pool.set(baseId, left - take);
  }
  return needs.map((need, index) => ({ ...need, strapCoverQty: assigned.get(index) ?? 0 }));
}

/** A napa da tira interna também aparece no material base, como uso Tiras. */
function espelharTiraNoMaterial(needs: readonly Need[], ocs: readonly Oc[]): Need[] {
  const ancora = new Map<string, Need | Oc>();
  for (const need of needs) {
    if (need.origem !== 'tira_interna' && !ancora.has(need.productId)) ancora.set(need.productId, need);
  }
  for (const oc of ocs) {
    if (!ancora.has(oc.productId)) ancora.set(oc.productId, oc);
  }
  const extras: Need[] = [];
  for (const need of needs) {
    if (need.origem !== 'tira_interna' || !need.baseProductId || need.baseShortageQty <= EPS) continue;
    const base = ancora.get(need.baseProductId);
    const deOc = base && 'purchaseOrderId' in base ? base : null;
    const deNeed = base && 'saleOrderId' in base ? base : null;
    extras.push({
      ...need,
      origem: 'tira_base',
      groupKey: deNeed?.groupKey ?? deOc?.groupKey ?? `produto:${need.baseProductId}`,
      groupName: need.baseGroupName || deNeed?.groupName || deOc?.groupName || 'Material',
      productId: need.baseProductId,
      productName: need.baseProductName || deNeed?.productName || deOc?.productName || 'Material',
      color: deNeed?.color ?? deOc?.color ?? null,
      unit: need.baseUnit || deNeed?.unit || deOc?.unit || need.unit,
      stockOnHand: 0,
      neededQty: need.baseShortageQty,
      shortageQty: need.baseShortageQty,
      uso: 'Tiras',
      usoDetalhe: 'Tira interna',
      strapCoverQty: need.strapCoverQty,
    });
  }
  return [...needs, ...extras];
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
  let linhasAtuais: Need[] = [];
  const pushOc = (oc: Oc) => {
    const partes = partesDaOc(
      oc.sourceType,
      oc.openQty,
      oc.pvIds,
      linhasAtuais
        .filter((line) => line.origem !== 'tira_base')
        .map((line) => ({
          uso: line.uso,
          detalhe: line.usoDetalhe,
          saleOrderId: line.saleOrderId,
          shortageQty: Math.max(0, line.shortageQty),
        })),
    );
    const fatias = oc.sourceType === 'strap_demand'
      ? [{ uso: 'Tiras' as const, detalhe: 'Tira interna', qty: oc.openQty }]
      : partes;
    for (const parte of fatias) {
      const key = `${oc.purchaseOrderId}:${oc.productId}:${parte.uso}:${parte.detalhe}`;
      if (seenOc.has(key)) continue;
      seenOc.add(key);
      listedOcs.push({
        purchaseOrderId: oc.purchaseOrderId,
        poNumber: oc.poNumber,
        status: oc.status,
        openQty: parte.qty,
        unit: oc.unit,
        needDate: oc.needDate,
        countsAsCover: oc.countsAsCover,
        supplierName: oc.supplierName,
        productId: oc.productId,
        productName: oc.productName,
        color: oc.color,
        uso: parte.uso,
      });
    }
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
    linhasAtuais = lines;
    const head = lines[0];
    const needed = lines.reduce((s, l) => s + l.neededQty, 0);
    const shortage = lines.reduce((s, l) => s + Math.max(0, l.shortageQty), 0);
    const stockCover = lines.reduce((s, l) => s + Math.max(0, l.neededQty - l.shortageQty), 0);
    const byPv = new Map<string, CompraPvLinha>();
    for (const line of lines) {
      const pvKey = `${line.saleOrderId}|${line.uso}|${line.usoDetalhe}`;
      const prev = byPv.get(pvKey);
      if (!prev) {
        byPv.set(pvKey, {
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
          uso: line.uso,
          usoDetalhe: line.usoDetalhe,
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

    if (interna) {
      const baseIds = [...new Set(lines.map((l) => l.baseProductId).filter((id): id is string => !!id))];
      for (const baseId of baseIds) {
        if (materialProductIds.has(baseId)) compraInclusa = true;
        for (const oc of ocs) {
          if (oc.productId === baseId && isStrapDemand(oc)) pushOc(oc);
        }
      }
      const buy = lines.reduce((s, l) => s + Math.max(0, l.baseShortageQty - l.strapCoverQty), 0);
      const strapCover = lines.reduce((s, l) => s + l.strapCoverQty, 0);
      neededQty += needed;
      stockCoverQty += stockCover;
      stockOnHand += Math.max(0, ...lines.map((line) => line.stockOnHand));
      emOcQty += strapCover;
      aComprarQty += buy;
      colors.push({
        productId,
        productName: head.productName,
        color: head.color,
        unit: head.unit,
        neededQty: needed,
        stockCoverQty: stockCover,
        stockOnHand: head.stockOnHand,
        emOcQty: strapCover,
        aComprarQty: buy,
        usos: [{
          uso: 'Tiras',
          detalhe: head.usoDetalhe || 'Tira interna',
          neededQty: needed,
          emOcQty: strapCover,
          aComprarQty: buy,
        }],
        pvs,
      });
    } else {
      const tiraBase = lines.filter((line) => line.origem === 'tira_base');
      const includeStrap = lines.every((line) => line.origem === 'tira_pronta');
      const antes = listedOcs.length;
      for (const oc of ocs) {
        if (oc.productId !== productId) continue;
        if (isStrapDemand(oc) && !includeStrap && tiraBase.length === 0) continue;
        pushOc(oc);
      }
      const vistas = listedOcs.slice(antes);
      const emOcPorUso = new Map<string, number>();
      for (const vista of vistas) {
        if (!vista.countsAsCover) continue;
        const key = `${vista.uso}|`;
        emOcPorUso.set(key, (emOcPorUso.get(key) ?? 0) + vista.openQty);
      }
      const usosBase = fatiasDoProduto(lines.map((line) => ({
        uso: line.uso,
        detalhe: line.usoDetalhe,
        neededQty: line.neededQty,
        shortageQty: Math.max(0, line.shortageQty),
      })), 0);
      const porUso = new Map<CompraUso, CompraUsoFatia[]>();
      for (const fatia of usosBase) {
        const lista = porUso.get(fatia.uso) ?? [];
        lista.push(fatia);
        porUso.set(fatia.uso, lista);
      }
      const usos: CompraUsoFatia[] = [];
      for (const [usoFatia, fatias] of porUso) {
        const covers = ratearCobertura(
          fatias.map((fatia) => fatia.aComprarQty),
          emOcPorUso.get(`${usoFatia}|`) ?? 0,
        );
        fatias.forEach((fatia, index) => {
          const emOc = covers[index] ?? 0;
          usos.push({
            ...fatia,
            emOcQty: emOc,
            aComprarQty: Math.max(0, fatia.aComprarQty - emOc),
          });
        });
        emOcPorUso.delete(`${usoFatia}|`);
      }
      for (const [key, emOc] of emOcPorUso) {
        const usoFatia = key.slice(0, -1) as CompraUso;
        usos.push({ uso: usoFatia, detalhe: '', neededQty: 0, emOcQty: emOc, aComprarQty: 0 });
      }
      const soma = somarFatias(usos);
      const estoque = Math.max(0, ...lines.map((line) => line.stockOnHand));
      neededQty += needed;
      stockCoverQty += stockCover;
      stockOnHand += estoque;
      emOcQty += soma.emOcQty;
      emOcRascunhoQty += vistas.filter((vista) => !vista.countsAsCover).reduce((sum, vista) => sum + vista.openQty, 0);
      aComprarQty += soma.aComprarQty;
      colors.push({
        productId,
        productName: head.productName,
        color: head.color,
        unit: head.unit,
        neededQty: needed,
        stockCoverQty: stockCover,
        stockOnHand: estoque,
        emOcQty: soma.emOcQty,
        aComprarQty: soma.aComprarQty,
        usos,
        pvs,
      });
    }
  }

  colors.sort((a, b) => b.aComprarQty - a.aComprarQty
    || (a.color || a.productName).localeCompare(b.color || b.productName, 'pt-BR'));
  listedOcs.sort(compareOc);

  const urgency = needs.reduce((min, need) => (need.urgency < min ? need.urgency : min), SEM_DATA);
  const draftListed = listedOcs
    .filter((oc) => !oc.countsAsCover)
    .reduce((sum, oc) => sum + oc.openQty, 0);
  if (interna) emOcRascunhoQty = draftListed;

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
    tirasQty: needs.filter((need) => need.origem === 'tira_base').reduce((sum, need) => sum + need.neededQty, 0),
    urgency,
    usos: juntarFatias(colors.flatMap((color) => color.usos)),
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
  pesos: readonly CompraComponentePeso[] = [],
): CompraGrupo[] {
  const ocs = parseOcs(rows);
  const needs = espelharTiraNoMaterial(expandirPorUso(withStrapCover(parseNeeds(rows), ocs), pesos), ocs);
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

/** Recalcula o cabeçalho, as cores, os pedidos e as OCs de um uso. Todos devolve o grupo inteiro. */
export function filtrarGrupoPorUso(group: CompraGrupo, filtro: CompraUso | 'Todos'): CompraGrupo {
  if (filtro === 'Todos') return group;
  const usos = group.usos.filter((fatia) => fatia.uso === filtro);
  const totais = somarFatias(usos);
  const colors = group.colors.flatMap((color) => {
    const fatias = color.usos.filter((fatia) => fatia.uso === filtro);
    const soma = somarFatias(fatias);
    const pvs = color.pvs.filter((pv) => pv.uso === filtro);
    if (soma.neededQty <= EPS && soma.aComprarQty <= EPS && pvs.length === 0) return [];
    return [{
      ...color,
      neededQty: soma.neededQty,
      emOcQty: soma.emOcQty,
      aComprarQty: soma.aComprarQty,
      usos: fatias,
      pvs,
    }];
  });
  return {
    ...group,
    neededQty: totais.neededQty,
    emOcQty: totais.emOcQty,
    aComprarQty: totais.aComprarQty,
    usos,
    colors,
    ocs: group.ocs.filter((oc) => oc.uso === filtro),
  };
}
