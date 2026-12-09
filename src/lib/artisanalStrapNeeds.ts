/**
 * Necessidade de tiras artesanais dos pedidos ativos.
 *
 * Cálculo no front a partir de PV, ficha/sourcing, demandas e OS já
 * existentes. Pedidos faturados, expedidos, concluídos, finalizados s/ NF,
 * cancelados ou na lixeira ficam de fora.
 */
import { strapBillingWeek } from '@/lib/billingWeek';
import { isClosedSaleOrder } from '@/lib/saleOrderStateMachine';
import { searchMatchesAllTerms } from '@/lib/searchUtils';

export const CANCELLED_SALE_ORDER_ALIASES = ['Cancelado', 'Cancelada'] as const;

export type StrapNeedCoverageStatus = 'completo' | 'na_rua' | 'falta';

/** Origem da tira no pedido. Não entra na conta dos metros. */
export type StrapProductionOrigin = 'fabrica' | 'prestador';

export interface StrapNeedSaleOrder {
  id: string;
  order_number: string;
  client_name: string | null;
  delivery_deadline: string | null;
  billing_week?: string | null;
  status: string | null;
  deleted_at?: string | null;
}

export interface StrapNeedSaleOrderItem {
  id: string;
  sale_order_id: string;
  reference_id: string | null;
  color: string | null;
  quantity: number | null;
  fichas: number | null;
  strap_sourcing: unknown;
  production_excluded_at?: string | null;
}

export interface StrapNeedSheet {
  id: string;
  name: string | null;
  code: string | null;
}

export interface StrapNeedDemand {
  id: string;
  sale_order_id: string | null;
  sale_order_item_id: string | null;
  technical_strap_line_id: string | null;
  strap_variant_id: string | null;
  finished_product_id: string | null;
  source_mode: string | null;
  status: string | null;
  gross_required_m?: number | null;
  required_m?: number | null;
  fulfilled_m?: number | null;
  finished_stock_reserved_m?: number | null;
  committed_finished_inbound_m?: number | null;
  identity_snapshot?: unknown;
  base_required_m?: number | null;
  confirmed_yield_snapshot?: number | null;
  base_product_id?: string | null;
  recipe_id?: string | null;
}

export interface StrapNeedServiceOrder {
  id: string;
  order_number: string;
  status: string | null;
  service_order_domain?: string | null;
  canonical_strap_recipe_id?: string | null;
  material_name?: string | null;
  artisanal_output_name?: string | null;
  description?: string | null;
  notes?: string | null;
  sector?: string | null;
  target_sector?: string | null;
  quantity?: number | null;
  material_meters?: number | null;
  artisanal_output_meters?: number | null;
  delivered_at?: string | null;
  archived_at?: string | null;
  sale_order_id?: string | null;
  source_sale_order_id?: string | null;
  contractor_id?: string | null;
  contractor_name?: string | null;
  items?: StrapNeedServiceOrderItem[];
}

export interface StrapNeedServiceOrderItem {
  id?: string;
  service_order_id?: string;
  sale_order_id?: string | null;
  sale_order_strap_demand_id?: string | null;
  strap_variant_id?: string | null;
  finished_product_id?: string | null;
  material_name?: string | null;
  description?: string | null;
  color?: string | null;
  quantity?: number | null;
  unit?: string | null;
  meters?: number | null;
  delivered_qty?: number | null;
  line_status?: string | null;
  delivered_at?: string | null;
}

export interface StrapNeedProductStock {
  id: string;
  name: string | null;
  sku: string | null;
  current_stock: number | null;
  color?: string | null;
  unit?: string | null;
}

export interface StrapNeedType {
  id: string;
  name: string;
  name_norm?: string | null;
  active?: boolean | null;
}

export interface StrapNeedInputs {
  orders: StrapNeedSaleOrder[];
  items: StrapNeedSaleOrderItem[];
  sheets: StrapNeedSheet[];
  demands: StrapNeedDemand[];
  serviceOrders: StrapNeedServiceOrder[];
  stocks: StrapNeedProductStock[];
  strapTypes?: StrapNeedType[];
}

export interface StrapNeedOsLink {
  osNumber: string;
  osId: string;
  contractorName: string | null;
  sentM: number;
  returnedM: number;
  onTheStreetM: number;
}

export interface ArtisanalStrapNeedLine {
  key: string;
  saleOrderId: string;
  saleOrderItemId: string;
  orderNumber: string;
  clientName: string;
  deliveryDeadline: string | null;
  /** Semana de faturamento do PV (`YYYY-MM-S#`), ou a da data de entrega. */
  billingWeek?: string | null;
  orderStatus: string;
  referenceName: string;
  referenceCode: string | null;
  itemColor: string;
  pairs: number;
  fichas: number | null;
  technicalStrapLineId: string | null;
  strapVariantId: string | null;
  finishedProductId: string | null;
  demandId: string | null;
  demandStatus: string | null;
  strapName: string;
  strapCode: string | null;
  measureName: string | null;
  neededM: number;
  stockOrProducedM: number;
  sentM: number;
  onTheStreetM: number;
  returnedM: number;
  missingM: number;
  coverageStatus: StrapNeedCoverageStatus;
  contractors: string[];
  serviceOrders: StrapNeedOsLink[];
  productStockM: number | null;
  strapTypeId: string | null;
  strapTypeName: string | null;
  strapTypeDerived: boolean;
  baseColor: string | null;
  baseMaterialName: string | null;
  baseProductId: string | null;
  baseUnit: string;
  yieldPerM: number | null;
  baseNeededM: number | null;
  baseConsumptionSource: 'yield' | 'demand' | 'missing';
  /** Fábrica ou prestador, lido do sourcing do item. Ausente quando o pedido não gravou. */
  strapOrigin?: StrapProductionOrigin | null;
}

export interface ArtisanalStrapNeedTotal {
  key: string;
  strapName: string;
  strapCode: string | null;
  measureName: string | null;
  orderCount: number;
  pairs: number;
  neededM: number;
  stockOrProducedM: number;
  sentM: number;
  onTheStreetM: number;
  returnedM: number;
  missingM: number;
  productStockM: number | null;
  coverageStatus: StrapNeedCoverageStatus;
}

export interface BaseMaterialNeedTotal {
  key: string;
  materialName: string;
  color: string;
  unit: string;
  neededM: number;
  lineCount: number;
  yieldPerM: number[];
  missingConsumptionCount: number;
}

export interface ArtisanalStrapNeedsBoard {
  lines: ArtisanalStrapNeedLine[];
  totals: ArtisanalStrapNeedTotal[];
  baseTotals: BaseMaterialNeedTotal[];
}

type SourcingEntry = Record<string, unknown>;

const CANCELLED_OS_STATUSES = new Set(['Cancelado', 'Cancelada']);

export function isExcludedSaleOrder(order: Pick<StrapNeedSaleOrder, 'status' | 'deleted_at'>): boolean {
  if (order.deleted_at) return true;
  const status = String(order.status ?? '').trim();
  if (isClosedSaleOrder(status)) return true;
  return (CANCELLED_SALE_ORDER_ALIASES as readonly string[]).includes(status);
}

export function isArtisanalSourcingEntry(entry: SourcingEntry | null | undefined): boolean {
  if (!entry) return false;
  const mode = String(entry.source_mode ?? '').trim();
  const origin = String(entry.origin ?? '').trim();
  if (mode === 'buy_ready' || origin === 'sku_acabado') return false;
  return mode === 'internal' || origin === 'prestador' || origin === 'fabrica';
}

export function isArtisanalStrapServiceOrder(os: Pick<
  StrapNeedServiceOrder,
  | 'service_order_domain'
  | 'canonical_strap_recipe_id'
  | 'material_name'
  | 'artisanal_output_name'
  | 'description'
  | 'notes'
  | 'archived_at'
  | 'status'
>): boolean {
  if (os.archived_at) return false;
  const status = String(os.status ?? '').trim();
  if (CANCELLED_OS_STATUSES.has(status)) return false;
  const blob = `${os.description ?? ''} ${os.notes ?? ''}`.toLowerCase();
  if (blob.includes('remessa do ateliê') || blob.includes('remessa do atelie')) return false;
  if (os.service_order_domain === 'strap') return true;
  if (os.canonical_strap_recipe_id) return true;
  if (/tira artesanal/i.test(blob)) return true;
  if (/tira/i.test(os.material_name ?? '')) return true;
  if (/tira/i.test(os.artisanal_output_name ?? '')) return true;
  return false;
}

export function coverageStatus(neededM: number, stockOrProducedM: number, returnedM: number, onTheStreetM: number): StrapNeedCoverageStatus {
  const coveredHere = stockOrProducedM + returnedM;
  if (neededM <= 0 || coveredHere >= neededM - 0.0005) return 'completo';
  if (coveredHere + onTheStreetM >= neededM - 0.0005) return 'na_rua';
  return 'falta';
}

export function missingMeters(neededM: number, stockOrProducedM: number, returnedM: number): number {
  return Math.max(0, roundMeters(neededM - stockOrProducedM - returnedM));
}

export function roundMeters(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 1000) / 1000;
}

function asNumber(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function asRecord(value: unknown): SourcingEntry | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as SourcingEntry : null;
}

function asSourcingMap(value: unknown): Record<string, SourcingEntry> {
  const root = asRecord(value);
  if (!root) return {};
  const out: Record<string, SourcingEntry> = {};
  for (const [key, entry] of Object.entries(root)) {
    const rec = asRecord(entry);
    if (rec) out[key] = rec;
  }
  return out;
}

function text(value: unknown, fallback = ''): string {
  const s = String(value ?? '').trim();
  return s || fallback;
}

/** Lê `origin` / `pv_origem` do sourcing ou do snapshot. Não inventa fábrica nem prestador. */
export function readStrapProductionOrigin(...values: unknown[]): StrapProductionOrigin | null {
  for (const value of values) {
    const raw = text(value).toLocaleLowerCase('pt-BR');
    if (raw === 'fabrica' || raw === 'fábrica') return 'fabrica';
    if (raw === 'prestador') return 'prestador';
  }
  return null;
}

function nested(record: SourcingEntry | null | undefined, path: string[]): unknown {
  let cur: unknown = record;
  for (const key of path) {
    const rec = asRecord(cur);
    if (!rec) return undefined;
    cur = rec[key];
  }
  return cur;
}


function identityFromDemand(demand: Partial<StrapNeedDemand> | undefined): SourcingEntry {
  const snap = asRecord(demand?.identity_snapshot);
  const resolved = asRecord(snap?.resolved) ?? snap ?? {};
  return resolved;
}

export function normalizeFilterToken(value: string | null | undefined): string {
  return (value || '')
    .toString()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const STRAP_TYPE_PATTERNS: Array<{ re: RegExp; norm: string }> = [
  { re: /overlo[ckq]e?\s*redonda/i, norm: 'overlock redonda' },
  { re: /overlo[ckq]e?/i, norm: 'tira overlock' },
  { re: /chata\s+costurada/i, norm: 'tira chata costurada' },
  { re: /chata/i, norm: 'tira chata' },
  { re: /tran[cç]a/i, norm: 'tranca' },
  { re: /strass/i, norm: 'tira strass' },
  { re: /meia\s*cana/i, norm: 'meia cana' },
  { re: /el[aá]stico\s+forrado/i, norm: 'elastico forrado' },
  { re: /el[aá]stico/i, norm: 'elastico especial g' },
];

export function resolveStrapType(
  types: readonly StrapNeedType[] | undefined,
  opts: { typeId?: string | null; strapName?: string | null; measureName?: string | null },
): { id: string | null; name: string | null; derived: boolean } {
  const list = types ?? [];
  const byId = opts.typeId ? list.find((row) => row.id === opts.typeId) : undefined;
  if (byId) return { id: byId.id, name: byId.name, derived: false };

  const blob = `${opts.strapName ?? ''} ${opts.measureName ?? ''}`;
  const wanted = STRAP_TYPE_PATTERNS.find((pattern) => pattern.re.test(blob));
  if (!wanted) return { id: null, name: null, derived: false };
  const byNorm = list.find((row) => normalizeFilterToken(row.name_norm || row.name) === wanted.norm);
  if (byNorm) return { id: byNorm.id, name: byNorm.name, derived: true };
  return { id: null, name: wanted.norm, derived: true };
}

export function baseColorFrom(entry: SourcingEntry, demand: StrapNeedDemand | undefined, itemColor: string): string | null {
  const resolved = identityFromDemand(demand);
  return text(resolved.strap_color_name ?? entry.strap_color_name ?? itemColor) || null;
}

export function baseMaterialFrom(entry: SourcingEntry, demand?: StrapNeedDemand): string | null {
  const resolved = identityFromDemand(demand);
  return text(
    resolved.base_product_name
      ?? resolved.base_group_name
      ?? entry.base_product_name
      ?? entry.base_group_name,
  ) || null;
}

/** Metros de material base = metros de tira ÷ rendimento confirmado (m de tira por m de base). Sem rendimento, não inventa. */
export function baseMaterialNeeded(
  neededStrapM: number,
  demand?: Partial<StrapNeedDemand>,
): { meters: number | null; yieldPerM: number | null; source: 'yield' | 'demand' | 'missing' } {
  const resolved = identityFromDemand(demand);
  const yieldPerM = asNumber(demand?.confirmed_yield_snapshot ?? resolved.confirmed_yield_m_per_m);
  if (yieldPerM > 0 && neededStrapM > 0) {
    return { meters: roundMeters(neededStrapM / yieldPerM), yieldPerM, source: 'yield' };
  }
  const stored = asNumber(demand?.base_required_m);
  if (stored > 0) {
    return { meters: roundMeters(stored), yieldPerM: yieldPerM > 0 ? yieldPerM : null, source: 'demand' };
  }
  return { meters: null, yieldPerM: yieldPerM > 0 ? yieldPerM : null, source: 'missing' };
}

export function sumBaseMaterialTotals(lines: ArtisanalStrapNeedLine[]): BaseMaterialNeedTotal[] {
  const map = new Map<string, BaseMaterialNeedTotal>();
  for (const line of lines) {
    const materialName = line.baseMaterialName || 'Material base';
    const color = line.baseColor || line.itemColor || '—';
    const key = [normalizeFilterToken(materialName), normalizeFilterToken(color), line.baseUnit].join('|');
    const prev = map.get(key);
    if (!prev) {
      map.set(key, {
        key,
        materialName,
        color,
        unit: line.baseUnit || 'm',
        neededM: line.baseNeededM ?? 0,
        lineCount: 1,
        yieldPerM: line.yieldPerM ? [line.yieldPerM] : [],
        missingConsumptionCount: line.baseConsumptionSource === 'missing' ? 1 : 0,
      });
      continue;
    }
    prev.lineCount += 1;
    if (line.baseNeededM != null) prev.neededM = roundMeters(prev.neededM + line.baseNeededM);
    if (line.yieldPerM && !prev.yieldPerM.includes(line.yieldPerM)) prev.yieldPerM.push(line.yieldPerM);
    if (line.baseConsumptionSource === 'missing') prev.missingConsumptionCount += 1;
  }
  return [...map.values()].sort((a, b) => a.materialName.localeCompare(b.materialName, 'pt-BR') || a.color.localeCompare(b.color, 'pt-BR'));
}

function asFilterList(value?: string | string[] | null): string[] {
  if (value == null) return [];
  const list = Array.isArray(value) ? value : [value];
  return list.map((item) => text(item)).filter((item) => item && item !== 'all');
}

function matchesFilterList(selected: string[], value: string | null | undefined, extra: Array<string | null | undefined> = []): boolean {
  if (selected.length === 0) return true;
  const haystack = [value, ...extra].map((item) => normalizeFilterToken(item)).filter(Boolean);
  return selected.some((item) => haystack.includes(normalizeFilterToken(item)));
}


function strapNameFrom(entry: SourcingEntry, demand?: StrapNeedDemand): string {
  const resolved = identityFromDemand(demand);
  return text(
    resolved.strap_product_name
      ?? entry.product_name
      ?? entry.strap_product_name
      ?? nested(resolved, ['catalog', 'finished_product_name']),
    'Tira artesanal',
  );
}

function measureFrom(entry: SourcingEntry, demand?: StrapNeedDemand): string | null {
  const resolved = identityFromDemand(demand);
  const value = resolved.measure_name ?? entry.measure_name;
  return text(value) || null;
}

function strapCodeFrom(entry: SourcingEntry, demand?: StrapNeedDemand, stock?: StrapNeedProductStock): string | null {
  const resolved = identityFromDemand(demand);
  return text(stock?.sku ?? entry.sku ?? resolved.sku ?? entry.finished_sku) || null;
}

function neededFrom(entry: SourcingEntry, demand?: StrapNeedDemand): number {
  const fromDemand = demand?.gross_required_m ?? demand?.required_m;
  if (fromDemand != null && Number.isFinite(Number(fromDemand))) return asNumber(fromDemand);
  return asNumber(entry.gross_required_m ?? entry.required_m);
}

function stockOrProducedFrom(demand?: StrapNeedDemand): number {
  if (!demand) return 0;
  return asNumber(demand.fulfilled_m) + asNumber(demand.finished_stock_reserved_m);
}

function linkedOrderId(os: StrapNeedServiceOrder): string | null {
  return os.source_sale_order_id || os.sale_order_id || os.items?.find((item) => item.sale_order_id)?.sale_order_id || null;
}

function metersFromOsUnit(args: {
  meters: number;
  quantity: number;
  unit?: string | null;
  neededM: number;
  pairs: number;
}): number {
  if (args.meters > 0) return args.meters;
  if (args.quantity <= 0) return 0;
  const unit = String(args.unit ?? '').toLowerCase();
  const looksLikePairs = !unit || /par|un|pc|pç|peca|peça/.test(unit);
  if (looksLikePairs && args.pairs > 0 && args.neededM > 0) {
    return roundMeters(args.quantity * (args.neededM / args.pairs));
  }
  return args.quantity;
}

function osContribution(os: StrapNeedServiceOrder, line: {
  saleOrderId: string;
  demandId: string | null;
  strapVariantId: string | null;
  finishedProductId: string | null;
  itemColor: string;
  strapName: string;
  neededM: number;
  pairs: number;
}, claimed?: Set<string>): { sentM: number; returnedM: number; onTheStreetM: number } | null {
  if (linkedOrderId(os) !== line.saleOrderId) return null;
  const items = os.items?.length ? os.items : [null];
  let sent = 0;
  let returned = 0;
  let matched = false;

  for (const item of items) {
    // Se o item da OS já aponta para uma demanda, só essa linha entra.
    // Sem isso, duas linhas da mesma tira no mesmo PV herdavam a OS pelo variant_id.
    const itemMatches = item
      ? (
        item.sale_order_strap_demand_id
          ? line.demandId === item.sale_order_strap_demand_id
          : (
            (line.strapVariantId && item.strap_variant_id === line.strapVariantId)
            || (line.finishedProductId && item.finished_product_id === line.finishedProductId)
            || (
              /tira/i.test(`${item.material_name ?? ''} ${item.description ?? ''}`)
              && (!item.color || text(item.color).toUpperCase() === line.itemColor.toUpperCase())
            )
          )
      )
      : (
        /tira/i.test(`${os.material_name ?? ''} ${os.artisanal_output_name ?? ''} ${os.description ?? ''}`)
        && (!line.itemColor || `${os.material_name ?? ''} ${os.description ?? ''} ${os.artisanal_output_name ?? ''}`
          .toUpperCase()
          .includes(line.itemColor.toUpperCase())
          || `${os.material_name ?? ''} ${os.description ?? ''}`.toUpperCase().includes(line.strapName.toUpperCase()))
      );

    if (!itemMatches && items.length > 1) continue;
    if (!itemMatches && items.length === 1 && item) {
      // OS de tira do mesmo PV, sem vínculo fino: só associa se a cor ou o nome bater.
      const blob = `${item.material_name ?? ''} ${item.description ?? ''} ${os.material_name ?? ''} ${os.description ?? ''}`.toUpperCase();
      if (line.itemColor && blob.includes(line.itemColor.toUpperCase())) {
        // ok
      } else if (line.strapName && blob.includes(line.strapName.toUpperCase())) {
        // ok
      } else {
        continue;
      }
    } else if (!itemMatches && !item) {
      const blob = `${os.material_name ?? ''} ${os.artisanal_output_name ?? ''} ${os.description ?? ''}`.toUpperCase();
      if (!(line.itemColor && blob.includes(line.itemColor.toUpperCase()))
        && !(line.strapName && blob.includes(line.strapName.toUpperCase()))) {
        continue;
      }
    }

    const claimKey = item?.id ? `item:${item.id}` : `os:${os.id}`;
    if (claimed?.has(claimKey)) continue;
    matched = true;
    claimed?.add(claimKey);
    const qty = asNumber(item?.quantity ?? os.quantity);
    const meters = asNumber(item?.meters ?? os.artisanal_output_meters ?? os.material_meters);
    const total = metersFromOsUnit({
      meters,
      quantity: qty,
      unit: item?.unit,
      neededM: line.neededM,
      pairs: line.pairs,
    });
    const delivered = item
      ? (item.delivered_at || asNumber(item.delivered_qty) > 0
        ? (asNumber(item.delivered_qty) > 0
          ? metersFromOsUnit({
              meters: 0,
              quantity: asNumber(item.delivered_qty),
              unit: item.unit,
              neededM: line.neededM,
              pairs: line.pairs,
            })
          : total)
        : 0)
      : (os.delivered_at ? total : 0);
    const boundedDelivered = Math.min(total, delivered);
    sent += total;
    returned += boundedDelivered;
  }

  if (!matched) return null;
  const onTheStreet = Math.max(0, roundMeters(sent - returned));
  return { sentM: roundMeters(sent), returnedM: roundMeters(returned), onTheStreetM: onTheStreet };
}

interface DraftLine {
  key: string;
  saleOrderId: string;
  saleOrderItemId: string;
  orderNumber: string;
  clientName: string;
  deliveryDeadline: string | null;
  billingWeek: string;
  orderStatus: string;
  referenceName: string;
  referenceCode: string | null;
  itemColor: string;
  pairs: number;
  fichas: number | null;
  technicalStrapLineId: string | null;
  strapVariantId: string | null;
  finishedProductId: string | null;
  demandId: string | null;
  demandStatus: string | null;
  strapName: string;
  strapCode: string | null;
  measureName: string | null;
  neededM: number;
  stockOrProducedM: number;
  productStockM: number | null;
  strapTypeId: string | null;
  strapTypeName: string | null;
  strapTypeDerived: boolean;
  baseColor: string | null;
  baseMaterialName: string | null;
  baseProductId: string | null;
  baseUnit: string;
  yieldPerM: number | null;
  baseNeededM: number | null;
  baseConsumptionSource: 'yield' | 'demand' | 'missing';
  strapOrigin?: StrapProductionOrigin | null;
}

function lineKey(itemId: string, lineId: string | null, variantId: string | null, finishedId: string | null, fallback: string): string {
  return [itemId, lineId || variantId || finishedId || fallback].join(':');
}

export function buildArtisanalStrapNeeds(input: StrapNeedInputs): ArtisanalStrapNeedsBoard {
  const orders = input.orders.filter((order) => !isExcludedSaleOrder(order));
  const orderById = new Map(orders.map((order) => [order.id, order]));
  const sheetById = new Map(input.sheets.map((sheet) => [sheet.id, sheet]));
  const stockById = new Map(input.stocks.map((stock) => [stock.id, stock]));
  const strapTypes = input.strapTypes ?? [];
  const items = input.items.filter((item) => !item.production_excluded_at && orderById.has(item.sale_order_id));
  const itemById = new Map(items.map((item) => [item.id, item]));
  const demands = input.demands.filter((demand) => {
    if (!demand.sale_order_id || !orderById.has(demand.sale_order_id)) return false;
    const status = String(demand.status ?? '');
    return !['cancelled', 'superseded'].includes(status);
  });

  const drafts = new Map<string, DraftLine>();

  const putDraft = (draft: DraftLine) => {
    const prev = drafts.get(draft.key);
    if (!prev) {
      drafts.set(draft.key, draft);
      return;
    }
    prev.neededM = Math.max(prev.neededM, draft.neededM);
    prev.stockOrProducedM = Math.max(prev.stockOrProducedM, draft.stockOrProducedM);
    prev.demandId = prev.demandId || draft.demandId;
    prev.demandStatus = prev.demandStatus || draft.demandStatus;
    prev.strapName = prev.strapName === 'Tira artesanal' ? draft.strapName : prev.strapName;
    prev.strapCode = prev.strapCode || draft.strapCode;
    prev.measureName = prev.measureName || draft.measureName;
    prev.strapVariantId = prev.strapVariantId || draft.strapVariantId;
    prev.finishedProductId = prev.finishedProductId || draft.finishedProductId;
    prev.productStockM = prev.productStockM ?? draft.productStockM;
    prev.strapTypeId = prev.strapTypeId || draft.strapTypeId;
    prev.strapTypeName = prev.strapTypeName || draft.strapTypeName;
    prev.strapTypeDerived = prev.strapTypeDerived && draft.strapTypeDerived;
    prev.baseColor = prev.baseColor || draft.baseColor;
    prev.baseMaterialName = prev.baseMaterialName || draft.baseMaterialName;
    prev.baseProductId = prev.baseProductId || draft.baseProductId;
    prev.baseUnit = prev.baseUnit || draft.baseUnit;
    prev.yieldPerM = prev.yieldPerM ?? draft.yieldPerM;
    if (prev.baseNeededM != null && draft.baseNeededM != null) {
      prev.baseNeededM = roundMeters(Math.max(prev.baseNeededM, draft.baseNeededM));
    } else {
      prev.baseNeededM = prev.baseNeededM ?? draft.baseNeededM;
    }
    if (draft.baseConsumptionSource !== 'missing') prev.baseConsumptionSource = draft.baseConsumptionSource;
    if (!prev.strapOrigin) prev.strapOrigin = draft.strapOrigin;
  };

  for (const item of items) {
    const order = orderById.get(item.sale_order_id);
    if (!order) continue;
    const sheet = item.reference_id ? sheetById.get(item.reference_id) : undefined;
    const sourcing = asSourcingMap(item.strap_sourcing);
    for (const [lineId, entry] of Object.entries(sourcing)) {
      if (!isArtisanalSourcingEntry(entry)) continue;
      const demand = demands.find((row) => (
        row.sale_order_item_id === item.id
        && (
          (row.technical_strap_line_id && row.technical_strap_line_id === lineId)
          || (row.strap_variant_id && row.strap_variant_id === text(entry.strap_variant_id))
        )
      ));
      const finishedId = text(demand?.finished_product_id ?? entry.finished_product_id) || null;
      const stock = finishedId ? stockById.get(finishedId) : undefined;
      const variantId = text(demand?.strap_variant_id ?? entry.strap_variant_id) || null;
      const itemColor = text(item.color, '—');
      const strapName = strapNameFrom(entry, demand);
      const measureName = measureFrom(entry, demand);
      const resolved = identityFromDemand(demand);
      const typeId = text(resolved.strap_type_id ?? nested(resolved, ['catalog', 'strap_type_id'])) || null;
      const strapType = resolveStrapType(strapTypes, { typeId, strapName, measureName });
      const neededM = roundMeters(neededFrom(entry, demand));
      const base = baseMaterialNeeded(neededM, demand);
      putDraft({
        key: lineKey(item.id, lineId, variantId, finishedId, lineId),
        saleOrderId: order.id,
        saleOrderItemId: item.id,
        orderNumber: order.order_number,
        clientName: text(order.client_name, '—'),
        deliveryDeadline: order.delivery_deadline,
        billingWeek: strapBillingWeek({ billingWeek: order.billing_week, deliveryDeadline: order.delivery_deadline }),
        orderStatus: text(order.status, '—'),
        referenceName: text(sheet?.name || sheet?.code, '—'),
        referenceCode: text(sheet?.code) || null,
        itemColor,
        pairs: asNumber(item.quantity),
        fichas: item.fichas,
        technicalStrapLineId: lineId || demand?.technical_strap_line_id || null,
        strapVariantId: variantId,
        finishedProductId: finishedId,
        demandId: demand?.id ?? null,
        demandStatus: demand?.status ?? null,
        strapName,
        strapCode: strapCodeFrom(entry, demand, stock),
        measureName,
        neededM,
        stockOrProducedM: roundMeters(stockOrProducedFrom(demand)),
        productStockM: stock ? asNumber(stock.current_stock) : null,
        strapTypeId: strapType.id,
        strapTypeName: strapType.name,
        strapTypeDerived: strapType.derived,
        baseColor: baseColorFrom(entry, demand, itemColor),
        baseMaterialName: baseMaterialFrom(entry, demand),
        baseProductId: text(demand?.base_product_id ?? resolved.base_product_id) || null,
        baseUnit: text(stock?.unit, 'm') || 'm',
        yieldPerM: base.yieldPerM,
        baseNeededM: base.meters,
        baseConsumptionSource: base.source,
        strapOrigin: readStrapProductionOrigin(entry.origin, entry.pv_origem, resolved.origin, resolved.pv_origem),
      });
    }
  }

  for (const demand of demands) {
    if (demand.source_mode === 'buy_ready') continue;
    const item = demand.sale_order_item_id ? itemById.get(demand.sale_order_item_id) : undefined;
    const order = demand.sale_order_id ? orderById.get(demand.sale_order_id) : undefined;
    if (!item || !order) continue;
    const key = lineKey(
      item.id,
      demand.technical_strap_line_id,
      demand.strap_variant_id,
      demand.finished_product_id,
      demand.id,
    );
    if (drafts.has(key)) continue;
    const already = [...drafts.values()].some((row) => row.demandId === demand.id
      || (row.saleOrderItemId === item.id && row.technicalStrapLineId && row.technicalStrapLineId === demand.technical_strap_line_id));
    if (already) continue;
    const sheet = item.reference_id ? sheetById.get(item.reference_id) : undefined;
    const finishedId = demand.finished_product_id;
    const stock = finishedId ? stockById.get(finishedId) : undefined;
    const itemColor = text(item.color, '—');
    const strapName = strapNameFrom({}, demand);
    const measureName = measureFrom({}, demand);
    const resolved = identityFromDemand(demand);
    const typeId = text(resolved.strap_type_id ?? nested(resolved, ['catalog', 'strap_type_id'])) || null;
    const strapType = resolveStrapType(strapTypes, { typeId, strapName, measureName });
    const neededM = roundMeters(neededFrom({}, demand));
    const base = baseMaterialNeeded(neededM, demand);
    putDraft({
      key,
      saleOrderId: order.id,
      saleOrderItemId: item.id,
      orderNumber: order.order_number,
      clientName: text(order.client_name, '—'),
      deliveryDeadline: order.delivery_deadline,
      billingWeek: strapBillingWeek({ billingWeek: order.billing_week, deliveryDeadline: order.delivery_deadline }),
      orderStatus: text(order.status, '—'),
      referenceName: text(sheet?.name || sheet?.code, '—'),
      referenceCode: text(sheet?.code) || null,
      itemColor,
      pairs: asNumber(item.quantity),
      fichas: item.fichas,
      technicalStrapLineId: demand.technical_strap_line_id,
      strapVariantId: demand.strap_variant_id,
      finishedProductId: finishedId,
      demandId: demand.id,
      demandStatus: demand.status,
      strapName,
      strapCode: strapCodeFrom({}, demand, stock),
      measureName,
      neededM,
      stockOrProducedM: roundMeters(stockOrProducedFrom(demand)),
      productStockM: stock ? asNumber(stock.current_stock) : null,
      strapTypeId: strapType.id,
      strapTypeName: strapType.name,
      strapTypeDerived: strapType.derived,
      baseColor: baseColorFrom({}, demand, itemColor),
      baseMaterialName: baseMaterialFrom({}, demand),
      baseProductId: text(demand.base_product_id ?? resolved.base_product_id) || null,
      baseUnit: text(stock?.unit, 'm') || 'm',
      yieldPerM: base.yieldPerM,
      baseNeededM: base.meters,
      baseConsumptionSource: base.source,
      strapOrigin: readStrapProductionOrigin(resolved.origin, resolved.pv_origem),
    });
  }

  const serviceOrders = input.serviceOrders.filter(isArtisanalStrapServiceOrder);

  const claimedOs = new Set<string>();

  const lines: ArtisanalStrapNeedLine[] = [...drafts.values()].map((draft) => {
    const links: StrapNeedOsLink[] = [];
    let sentM = 0;
    let returnedM = 0;
    let onTheStreetM = 0;
    const contractors = new Set<string>();
    for (const os of serviceOrders) {
      const part = osContribution(os, draft, claimedOs);
      if (!part) continue;
      sentM += part.sentM;
      returnedM += part.returnedM;
      onTheStreetM += part.onTheStreetM;
      if (os.contractor_name) contractors.add(os.contractor_name);
      links.push({
        osNumber: os.order_number,
        osId: os.id,
        contractorName: os.contractor_name ?? null,
        sentM: part.sentM,
        returnedM: part.returnedM,
        onTheStreetM: part.onTheStreetM,
      });
    }
    const coverage = coverageStatus(draft.neededM, draft.stockOrProducedM, returnedM, onTheStreetM);
    return {
      ...draft,
      sentM: roundMeters(sentM),
      onTheStreetM: roundMeters(onTheStreetM),
      returnedM: roundMeters(returnedM),
      missingM: missingMeters(draft.neededM, draft.stockOrProducedM, returnedM),
      coverageStatus: coverage,
      contractors: [...contractors],
      serviceOrders: links,
    };
  }).sort((a, b) => {
    const deadline = String(a.deliveryDeadline ?? '9999').localeCompare(String(b.deliveryDeadline ?? '9999'));
    if (deadline !== 0) return deadline;
    const order = a.orderNumber.localeCompare(b.orderNumber);
    if (order !== 0) return order;
    const ref = a.referenceName.localeCompare(b.referenceName);
    if (ref !== 0) return ref;
    const color = a.itemColor.localeCompare(b.itemColor);
    if (color !== 0) return color;
    return a.strapName.localeCompare(b.strapName);
  });

  const totalsMap = new Map<string, ArtisanalStrapNeedTotal>();
  const orderIdsByTotal = new Map<string, Set<string>>();
  const itemIdsByTotal = new Map<string, Set<string>>();
  for (const line of lines) {
    const key = [line.strapName, line.measureName ?? '', line.strapCode ?? ''].join('|');
    const prev = totalsMap.get(key);
    const orderIds = orderIdsByTotal.get(key) ?? new Set<string>();
    const itemIds = itemIdsByTotal.get(key) ?? new Set<string>();
    orderIds.add(line.saleOrderId);
    orderIdsByTotal.set(key, orderIds);
    if (prev) {
      if (!itemIds.has(line.saleOrderItemId)) {
        itemIds.add(line.saleOrderItemId);
        prev.pairs += line.pairs;
      }
      itemIdsByTotal.set(key, itemIds);
      prev.orderCount = orderIds.size;
      prev.neededM = roundMeters(prev.neededM + line.neededM);
      prev.stockOrProducedM = roundMeters(prev.stockOrProducedM + line.stockOrProducedM);
      prev.sentM = roundMeters(prev.sentM + line.sentM);
      prev.onTheStreetM = roundMeters(prev.onTheStreetM + line.onTheStreetM);
      prev.returnedM = roundMeters(prev.returnedM + line.returnedM);
      prev.missingM = roundMeters(prev.missingM + line.missingM);
      continue;
    }
    itemIds.add(line.saleOrderItemId);
    itemIdsByTotal.set(key, itemIds);
    totalsMap.set(key, {
      key,
      strapName: line.strapName,
      strapCode: line.strapCode,
      measureName: line.measureName,
      orderCount: orderIds.size,
      pairs: line.pairs,
      neededM: line.neededM,
      stockOrProducedM: line.stockOrProducedM,
      sentM: line.sentM,
      onTheStreetM: line.onTheStreetM,
      returnedM: line.returnedM,
      missingM: line.missingM,
      productStockM: line.productStockM,
      coverageStatus: line.coverageStatus,
    });
  }

  const totals = [...totalsMap.values()].map((total) => ({
    ...total,
    coverageStatus: coverageStatus(total.neededM, total.stockOrProducedM, total.returnedM, total.onTheStreetM),
  })).sort((a, b) => b.missingM - a.missingM || a.strapName.localeCompare(b.strapName));

  return { lines, totals, baseTotals: sumBaseMaterialTotals(lines) };
}

export function filterArtisanalStrapNeeds(
  board: ArtisanalStrapNeedsBoard,
  filters: {
    search?: string;
    strap?: string | string[];
    order?: string | string[];
    contractor?: string | string[];
    status?: 'all' | StrapNeedCoverageStatus | Array<'all' | StrapNeedCoverageStatus>;
    color?: string | string[];
    type?: string | string[];
  },
): ArtisanalStrapNeedsBoard {
  const straps = asFilterList(filters.strap);
  const orders = asFilterList(filters.order);
  const contractors = asFilterList(filters.contractor);
  const statuses = asFilterList(filters.status as string | string[] | undefined) as StrapNeedCoverageStatus[];
  const colors = asFilterList(filters.color);
  const types = asFilterList(filters.type);
  const lines = board.lines.filter((line) => {
    if (!matchesFilterList(straps, line.strapName, [line.strapCode])) return false;
    if (!matchesFilterList(orders, line.orderNumber, [line.saleOrderId])) return false;
    if (contractors.length && !contractors.some((name) => line.contractors.includes(name))) return false;
    if (statuses.length && !statuses.includes(line.coverageStatus)) return false;
    if (!matchesFilterList(colors, line.baseColor, [line.itemColor])) return false;
    if (!matchesFilterList(types, line.strapTypeName, [line.strapTypeId])) return false;
    return searchMatchesAllTerms(
      filters.search,
      line.orderNumber,
      line.clientName,
      line.referenceName,
      line.referenceCode,
      line.itemColor,
      line.strapName,
      line.strapCode,
      line.measureName,
      line.strapTypeName,
      line.baseColor,
      line.baseMaterialName,
      ...line.contractors,
      ...line.serviceOrders.map((os) => os.osNumber),
    );
  });
  const lineKeys = new Set(lines.map((line) => [line.strapName, line.measureName ?? '', line.strapCode ?? ''].join('|')));
  const totals = board.totals.filter((total) => lineKeys.has(total.key)).map((total) => {
    const group = lines.filter((line) => [line.strapName, line.measureName ?? '', line.strapCode ?? ''].join('|') === total.key);
    const next = {
      ...total,
      orderCount: new Set(group.map((line) => line.saleOrderId)).size,
      pairs: [...new Map(group.map((line) => [line.saleOrderItemId, line.pairs])).values()]
        .reduce((sum, value) => sum + value, 0),
      neededM: roundMeters(group.reduce((sum, line) => sum + line.neededM, 0)),
      stockOrProducedM: roundMeters(group.reduce((sum, line) => sum + line.stockOrProducedM, 0)),
      sentM: roundMeters(group.reduce((sum, line) => sum + line.sentM, 0)),
      onTheStreetM: roundMeters(group.reduce((sum, line) => sum + line.onTheStreetM, 0)),
      returnedM: roundMeters(group.reduce((sum, line) => sum + line.returnedM, 0)),
      missingM: roundMeters(group.reduce((sum, line) => sum + line.missingM, 0)),
    };
    return { ...next, coverageStatus: coverageStatus(next.neededM, next.stockOrProducedM, next.returnedM, next.onTheStreetM) };
  });
  return { lines, totals, baseTotals: sumBaseMaterialTotals(lines) };
}

export function formatMeters(value: number): string {
  return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2, minimumFractionDigits: 0 }).format(value);
}

export function formatPairs(value: number): string {
  const n = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 }).format(value);
  return `${n} ${value === 1 ? 'par' : 'pares'}`;
}

export function formatDeadline(value: string | null): string {
  if (!value) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  return value;
}

function looseStrapToken(value: string | null | undefined): string {
  return normalizeFilterToken(value).replace(/\s+/g, '');
}

/** Medida sem prestador ativo e preço, quando a linha ainda não tem OS. */
export function lineLacksDefaultContractor(
  line: {
    strapTypeName?: string | null;
    measureName?: string | null;
    strapName?: string | null;
    serviceOrders: readonly unknown[];
  },
  pendencias: readonly {
    kind?: string | null;
    sheet_label?: string | null;
    line_label?: string | null;
  }[],
): boolean {
  if (line.serviceOrders.length > 0) return false;
  const type = looseStrapToken(line.strapTypeName);
  const measure = looseStrapToken(line.measureName);
  const name = looseStrapToken(line.strapName);
  return pendencias.some((row) => {
    if (row.kind !== 'sem_prestador_padrao') return false;
    const pendenciaType = looseStrapToken(row.sheet_label);
    const pendenciaMeasure = looseStrapToken(row.line_label);
    if (!pendenciaType) return false;
    const typeHit = type === pendenciaType || (name.includes(pendenciaType) && pendenciaType.length > 3);
    if (!typeHit) return false;
    if (!measure || !pendenciaMeasure) return true;
    return measure === pendenciaMeasure
      || measure.includes(pendenciaMeasure)
      || pendenciaMeasure.includes(measure);
  });
}

export function coverageStatusLabel(status: StrapNeedCoverageStatus): string {
  if (status === 'completo') return 'Completo';
  if (status === 'na_rua') return 'Na rua';
  return 'Falta';
}

const DEMAND_STATUS_LABELS: Record<string, string> = {
  pending: 'Pendente',
  fulfilled: 'Atendida',
  partial: 'Parcial',
  cancelled: 'Cancelada',
  canceled: 'Cancelada',
  superseded: 'Substituída',
  error: 'Erro',
};

/** Rótulo em pt-BR do status interno da demanda; null se não houver. */
export function demandStatusLabel(status: string | null | undefined): string | null {
  if (!status) return null;
  const key = status.trim().toLowerCase();
  if (!key) return null;
  return DEMAND_STATUS_LABELS[key] ?? status.trim();
}
