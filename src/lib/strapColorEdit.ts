/**
 * Cor e origem da tira no PV ainda aberto.
 *
 * Até 07/12/2026, `isCommittedSaleOrderStrapSnapshotStatus` tratava Aprovado e
 * Em Produção como snapshot histórico: a tela trocava o seletor por
 * "Snapshot histórico preservado" e desabilitava a origem. O save atômico já
 * enfileira `item_updated` quando `strap_colors` muda nesses status
 * (`update_sale_order_with_teardown`, mig 20270101005500) e o preflight recusa
 * update em Faturado/Expedido (`terminal_sale_order`). A trava era da tela.
 *
 * O snapshot estrutural continua preservado (a ficha nova não reescreve a
 * linha). O que volta a ser editável é cor e origem, até faturar/expedir ou
 * até a tira ter sido consumida ou recebida.
 *
 * Fábrica (`pv_origem = 'fabrica'`) só existe na overlock 5 mm (Revisão 3,
 * mig 20270101035000). Prestador grava `prestador`. Comprar pronto grava
 * `sku_acabado`.
 */

import {
  getStrapSourcingSelection,
  setStrapSourcing,
  type StrapSourceMode,
  type StrapSourcingMap,
} from '@/lib/strapSourcing';

export type StrapEditOrigem = 'fabrica' | 'prestador' | 'sku_acabado';

function normalizeStatus(status: unknown): string {
  return String(status ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

const OPEN_STRAP_COLOR_STATUSES = new Set([
  '',
  'rascunho',
  'pendente',
  'draft',
  'pending',
  'aprovado',
  'em producao',
]);

const INVOICED_OR_SHIPPED = new Set([
  'faturado',
  'expedido',
  'concluido',
  'finalizado',
  'finalizado s/ nf',
  'finalizado sem nf',
]);

/** Pedido em que a cor da tira ainda pode mudar, antes de olhar o fato físico. */
export function isOpenStrapColorOrderStatus(status: unknown): boolean {
  return OPEN_STRAP_COLOR_STATUSES.has(normalizeStatus(status));
}

/**
 * Motivo curto da somente-leitura. `null` = cor e origem editáveis.
 * Consumo e recebimento vencem o status: a tira já saiu do papel.
 */
export function strapColorOriginLockReason(input: {
  status: unknown;
  consumed?: boolean;
  received?: boolean;
}): string | null {
  if (input.consumed && input.received) {
    return 'Esta tira já foi consumida e recebida. A cor e a origem ficam somente para leitura.';
  }
  if (input.consumed) {
    return 'Esta tira já foi consumida. A cor e a origem ficam somente para leitura.';
  }
  if (input.received) {
    return 'Esta tira já foi recebida. A cor e a origem ficam somente para leitura.';
  }
  const status = normalizeStatus(input.status);
  if (OPEN_STRAP_COLOR_STATUSES.has(status)) return null;
  if (INVOICED_OR_SHIPPED.has(status)) {
    return 'Pedido já faturado ou expedido. A cor e a origem da tira não podem mais mudar.';
  }
  if (status === 'cancelado' || status === 'cancelada') {
    return 'Pedido cancelado. A cor e a origem da tira ficam somente para leitura.';
  }
  return 'Este status não permite trocar a cor nem a origem da tira.';
}

export function isOverlock5mmStrap(input: {
  typeName?: string | null;
  widthMm?: number | null;
  groupName?: string | null;
  measureName?: string | null;
}): boolean {
  const fold = (value: string | null | undefined) => String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const type = fold(input.typeName);
  const width = Number(input.widthMm);
  if ((type === 'tira overlock' || type === 'overlock') && width === 5) return true;
  const blob = fold(`${input.groupName || ''} ${input.measureName || ''} ${input.typeName || ''}`);
  if (!blob.includes('overlock') || blob.includes('redonda')) return false;
  return width === 5 || /(?:^|\D)5\s*mm/.test(blob);
}

/** Recusa fábrica fora da overlock 5 mm e origem interna em produto acabado. */
export function strapOriginChangeRejection(
  line: {
    identity_basis?: string | null;
    typeName?: string | null;
    widthMm?: number | null;
    groupName?: string | null;
    measureName?: string | null;
  },
  next: StrapEditOrigem,
): string | null {
  if (line.identity_basis === 'finished_product_group' && next !== 'sku_acabado') {
    return 'Tira de produto acabado fica em Comprar pronto.';
  }
  if (next === 'fabrica' && !isOverlock5mmStrap(line)) {
    return 'Só a overlock 5 mm pode ser de fábrica.';
  }
  return null;
}

export interface StrapColorLine {
  id?: string | null;
  technical_strap_line_id?: string | null;
  color?: string | null;
  color_id?: string | null;
  color_mode?: 'follow_main' | 'select_on_order' | string | null;
  identity_basis?: string | null;
  [key: string]: unknown;
}

export function strapColorLineKey(line: StrapColorLine | null | undefined): string {
  const technical = line?.technical_strap_line_id;
  if (typeof technical === 'string' && technical) return technical;
  const id = line?.id;
  return typeof id === 'string' ? id : '';
}

/**
 * Mantém a origem da linha e troca só a cor. Variante e SKU saem: o prepare
 * do servidor resolve a identidade nova. Apagar o sourcing inteiro deixava o
 * motor na demanda antiga.
 */
export function rehydrateStrapSourcingAfterColor(
  map: StrapSourcingMap | null | undefined,
  lineId: string | null | undefined,
  colorId: string,
  pvOrigem: string | null | undefined,
): StrapSourcingMap {
  const current = getStrapSourcingSelection(map, lineId);
  const sourceMode: StrapSourceMode = current?.source_mode
    || (pvOrigem === 'sku_acabado' ? 'buy_ready' : 'internal');
  return setStrapSourcing(map, lineId, {
    source_mode: sourceMode,
    color_id: colorId,
    strap_variant_id: null,
    finished_product_id: null,
    recipe_id: null,
    base_product_id: null,
    base_group_id: current?.base_group_id ?? null,
    base_group_name: current?.base_group_name ?? null,
    gross_required_m: current?.gross_required_m ?? null,
  });
}

/**
 * Troca a cor de UMA linha. Nas tiras de napa, a escolha vira
 * `select_on_order`: o writer trata `follow_main` como a cor do cabedal e
 * descartaria a cor nova no save.
 */
export function applyStrapLineColor<T extends StrapColorLine>(
  lines: readonly T[],
  lineId: string,
  color: { id: string; name: string },
): T[] {
  return lines.map((line) => {
    if (strapColorLineKey(line) !== lineId) return line;
    const finished = line.identity_basis === 'finished_product_group';
    return {
      ...line,
      color_id: color.id,
      color: color.name,
      ...(finished ? {} : { color_mode: 'select_on_order' as const }),
    };
  });
}

export interface StrapDemandFact {
  id: string;
  technicalStrapLineId: string;
  fulfilledM: number;
  status: string | null;
}

export interface StrapReservationFact {
  demandId: string | null;
  status: string | null;
  quantityConsumed: number;
}

export interface StrapServiceFact {
  demandId: string | null;
  deliveredAt?: string | null;
  deliveredQty?: number | null;
  lineStatus?: string | null;
  /** Enviada e ainda não recebida NÃO trava a cor. */
  sentAt?: string | null;
}

export interface StrapPurchaseFact {
  demandId: string | null;
  acceptedQty: number;
}

export interface StrapLineFactFlag {
  consumed: boolean;
  received: boolean;
}

const RECEIVED_LINE = /recebid|entregue|received/i;

/**
 * Agrega o fato físico por linha técnica. Reserva só reservada, OS só
 * enviada e OC ainda não aceita não travam a cor.
 */
export function indexStrapPhysicalFacts(input: {
  demands: readonly StrapDemandFact[];
  reservations?: readonly StrapReservationFact[];
  serviceItems?: readonly StrapServiceFact[];
  purchases?: readonly StrapPurchaseFact[];
}): Record<string, StrapLineFactFlag> {
  const byDemand = new Map<string, string>();
  const flags: Record<string, StrapLineFactFlag> = {};
  const touch = (lineId: string): StrapLineFactFlag => {
    const current = flags[lineId] || { consumed: false, received: false };
    flags[lineId] = current;
    return current;
  };
  for (const demand of input.demands) {
    if (!demand.technicalStrapLineId) continue;
    byDemand.set(demand.id, demand.technicalStrapLineId);
    const flag = touch(demand.technicalStrapLineId);
    if (demand.fulfilledM > 0 || demand.status === 'fulfilled') flag.consumed = true;
  }
  for (const reservation of input.reservations || []) {
    const lineId = reservation.demandId ? byDemand.get(reservation.demandId) : undefined;
    if (!lineId) continue;
    const status = String(reservation.status || '');
    if (reservation.quantityConsumed > 0 || status === 'consumed' || status === 'partially_consumed') {
      touch(lineId).consumed = true;
    }
  }
  for (const item of input.serviceItems || []) {
    const lineId = item.demandId ? byDemand.get(item.demandId) : undefined;
    if (!lineId) continue;
    const qty = Number(item.deliveredQty) || 0;
    if (item.deliveredAt || qty > 0 || RECEIVED_LINE.test(String(item.lineStatus || ''))) {
      touch(lineId).received = true;
    }
  }
  for (const purchase of input.purchases || []) {
    const lineId = purchase.demandId ? byDemand.get(purchase.demandId) : undefined;
    if (!lineId) continue;
    if (purchase.acceptedQty > 0) touch(lineId).received = true;
  }
  return flags;
}

export interface StrapReplanLine {
  lineId: string;
  kind: 'comprar_pronto' | 'prestador' | 'fabrica';
  colorId: string;
  productId: string;
  meters: number;
}

export interface StrapReplanReservation {
  id: string;
  lineId: string;
  productId: string;
  colorId: string;
  quantity: number;
  consumed: number;
  status: 'reserved' | 'released' | 'consumed' | 'partially_consumed';
}

export interface StrapReplanDocument {
  id: string;
  lineId: string;
  colorId: string;
  quantity: number;
  sent: boolean;
  received: boolean;
  status: 'aberta' | 'cancelada' | 'enviada' | 'recebida';
}

export interface StrapReplanWorld {
  status: string;
  orderVersion: number;
  stock: Record<string, number>;
  lines: StrapReplanLine[];
  reservations: StrapReplanReservation[];
  demands: Array<{ id: string; lineId: string; colorId: string; meters: number; status: 'current' | 'cancelled' }>;
  serviceOrders: StrapReplanDocument[];
  purchaseOrders: StrapReplanDocument[];
}

export interface StrapColorReplanResult {
  ok: boolean;
  reason: string | null;
  orderVersion: number;
  world: StrapReplanWorld;
}

function cloneWorld(world: StrapReplanWorld): StrapReplanWorld {
  return {
    status: world.status,
    orderVersion: world.orderVersion,
    stock: { ...world.stock },
    lines: world.lines.map((line) => ({ ...line })),
    reservations: world.reservations.map((row) => ({ ...row })),
    demands: world.demands.map((row) => ({ ...row })),
    serviceOrders: world.serviceOrders.map((row) => ({ ...row })),
    purchaseOrders: world.purchaseOrders.map((row) => ({ ...row })),
  };
}

/**
 * Espelho do que o save faz ao trocar a cor de uma tira em PV aberto:
 * libera reserva ainda não consumida, cria a nova sem estoque negativo nem
 * reserva duplicada, cancela demanda/OC/OS ainda não enviadas e não mexe
 * em OS ou OC já enviada ou recebida. Outras linhas ficam iguais.
 * Versão esperada diferente não grava nada.
 */
export function replanStrapColorChange(
  world: StrapReplanWorld,
  input: {
    lineId: string;
    colorId: string;
    productId: string;
    meters: number;
    expectedOrderVersion: number;
  },
): StrapColorReplanResult {
  const line = world.lines.find((entry) => entry.lineId === input.lineId);
  if (!line) {
    return { ok: false, reason: 'Tira não encontrada neste pedido.', orderVersion: world.orderVersion, world };
  }
  const consumed = world.reservations.some((row) =>
    row.lineId === input.lineId && (row.consumed > 0 || row.status === 'consumed' || row.status === 'partially_consumed'));
  const received = [...world.serviceOrders, ...world.purchaseOrders].some((row) =>
    row.lineId === input.lineId && (row.received || row.status === 'recebida'));
  const reason = strapColorOriginLockReason({ status: world.status, consumed, received });
  if (reason) {
    return { ok: false, reason, orderVersion: world.orderVersion, world };
  }
  if (input.expectedOrderVersion !== world.orderVersion) {
    return {
      ok: false,
      reason: 'O pedido foi alterado em outra sessão. Recarregue antes de salvar.',
      orderVersion: world.orderVersion,
      world,
    };
  }
  if (line.colorId === input.colorId && line.productId === input.productId) {
    return { ok: true, reason: null, orderVersion: world.orderVersion, world };
  }

  const next = cloneWorld(world);
  const stock = next.stock;
  for (const reservation of next.reservations) {
    if (reservation.lineId !== input.lineId || reservation.status !== 'reserved') continue;
    const giveBack = Math.max(0, reservation.quantity - reservation.consumed);
    stock[reservation.productId] = (stock[reservation.productId] || 0) + giveBack;
    reservation.status = 'released';
    reservation.quantity = reservation.consumed;
  }
  for (const demand of next.demands) {
    if (demand.lineId === input.lineId && demand.status === 'current') demand.status = 'cancelled';
  }
  const retireOpen = (rows: StrapReplanDocument[]) => {
    for (const row of rows) {
      if (row.lineId !== input.lineId) continue;
      if (row.sent || row.received || row.status === 'enviada' || row.status === 'recebida') continue;
      if (row.status === 'aberta') row.status = 'cancelada';
    }
  };
  retireOpen(next.serviceOrders);
  retireOpen(next.purchaseOrders);

  const target = next.lines.find((entry) => entry.lineId === input.lineId)!;
  target.colorId = input.colorId;
  target.productId = input.productId;
  target.meters = input.meters;

  const openSame = next.reservations.filter((row) =>
    row.lineId === input.lineId
    && row.productId === input.productId
    && row.colorId === input.colorId
    && row.status === 'reserved');
  if (openSame.length > 1) {
    return { ok: false, reason: 'Reserva duplicada para a mesma tira.', orderVersion: world.orderVersion, world };
  }
  const available = stock[input.productId] || 0;
  const take = Math.min(Math.max(0, available), Math.max(0, input.meters));
  stock[input.productId] = available - take;
  if ((stock[input.productId] || 0) < -0.0001) {
    return { ok: false, reason: 'Estoque ficaria negativo.', orderVersion: world.orderVersion, world };
  }
  if (take > 0 && openSame.length === 0) {
    next.reservations.push({
      id: `res-${input.lineId}-${input.colorId}`,
      lineId: input.lineId,
      productId: input.productId,
      colorId: input.colorId,
      quantity: take,
      consumed: 0,
      status: 'reserved',
    });
  } else if (take > 0 && openSame.length === 1) {
    openSame[0].quantity += take;
  }
  next.demands.push({
    id: `dem-${input.lineId}-${input.colorId}`,
    lineId: input.lineId,
    colorId: input.colorId,
    meters: input.meters,
    status: 'current',
  });
  const needsDocument = (rows: StrapReplanDocument[]) => !rows.some((row) =>
    row.lineId === input.lineId
    && row.colorId === input.colorId
    && row.status !== 'cancelada');
  if (target.kind === 'prestador' && needsDocument(next.serviceOrders)) {
    next.serviceOrders.push({
      id: `os-${input.lineId}-${input.colorId}`,
      lineId: input.lineId,
      colorId: input.colorId,
      quantity: input.meters,
      sent: false,
      received: false,
      status: 'aberta',
    });
  }
  if (target.kind === 'comprar_pronto' && needsDocument(next.purchaseOrders)) {
    next.purchaseOrders.push({
      id: `oc-${input.lineId}-${input.colorId}`,
      lineId: input.lineId,
      colorId: input.colorId,
      quantity: input.meters,
      sent: false,
      received: false,
      status: 'aberta',
    });
  }
  next.orderVersion += 1;
  return { ok: true, reason: null, orderVersion: next.orderVersion, world: next };
}

export interface MaterialPlanStrapLine {
  color_id?: string | null;
  group_name?: string | null;
  group_id?: string | null;
  identity_basis?: string | null;
  identity_group_id?: string | null;
  technical_strap_line_id?: string | null;
  measure_id?: string | null;
  base_group_id?: string | null;
  required?: number | null;
}

/** O que o hash do PZ103 compara: cor e quantidade, sem rótulo de exibição. */
export function materialPlanStrapConsumptionKey(line: MaterialPlanStrapLine): string {
  const derived = !!(
    line.measure_id
    || line.technical_strap_line_id
    || line.identity_basis
    || line.identity_group_id
    || line.base_group_id
  );
  return JSON.stringify({
    color_id: line.color_id || null,
    required: line.required ?? null,
    measure_id: line.measure_id || null,
    technical_strap_line_id: line.technical_strap_line_id || null,
    identity_basis: line.identity_basis || null,
    identity_group_id: line.identity_group_id || null,
    base_group_id: line.base_group_id || null,
    ...(derived ? {} : { group_id: line.group_id || null }),
  });
}

/** Mudança real de consumo (cor, medida, quantidade) exige compensação. Rótulo não. */
export function materialPlanRequiresCompensation(
  before: readonly MaterialPlanStrapLine[],
  after: readonly MaterialPlanStrapLine[],
): boolean {
  const key = (lines: readonly MaterialPlanStrapLine[]) =>
    lines.map(materialPlanStrapConsumptionKey).join('\n');
  return key(before) !== key(after);
}
