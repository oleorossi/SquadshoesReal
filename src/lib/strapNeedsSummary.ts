/**
 * Resumo da necessidade de tiras, agrupado por tipo e por cor/material base.
 *
 * Não recalcula consumo. Soma os metros que cada card já mostra
 * (`neededM`, `stockOrProducedM`, `sentM`, `onTheStreetM`, `returnedM`,
 * `missingM`, `baseNeededM`) e reusa `coverageStatus` nos totais.
 * Pedido faturado não chega aqui: `buildArtisanalStrapNeeds` já o tira.
 */
import {
  coverageStatus,
  normalizeFilterToken,
  roundMeters,
  type ArtisanalStrapNeedLine,
  type StrapNeedCoverageStatus,
  type StrapNeedOsLink,
  type StrapProductionOrigin,
} from '@/lib/artisanalStrapNeeds';
import {
  strapDisplayColor,
  strapNapaName,
  strapTypeMeasureKey,
  strapTypeMeasureLabel,
} from '@/lib/strapOperateView';

export type StrapSummaryStatusFilter = 'all' | 'falta' | 'na_rua';

export interface StrapNeedSummaryOrder {
  saleOrderId: string;
  orderNumber: string;
  clientName: string;
  deliveryDeadline: string | null;
  /** Metros de tira deste pedido neste tipo+cor. Soma das linhas, sem outra fórmula. */
  neededM: number;
  missingM: number;
  pairs: number;
  serviceOrders: StrapNeedOsLink[];
}

export interface StrapNeedSummaryMeters {
  neededM: number;
  stockOrProducedM: number;
  sentM: number;
  onTheStreetM: number;
  returnedM: number;
  missingM: number;
  baseNeededM: number;
  missingConsumptionCount: number;
  orderCount: number;
  coverageStatus: StrapNeedCoverageStatus;
}

export interface StrapNeedSummaryRow extends StrapNeedSummaryMeters {
  key: string;
  typeKey: string;
  color: string;
  baseMaterialName: string | null;
  baseUnit: string;
  origins: StrapProductionOrigin[];
  orders: StrapNeedSummaryOrder[];
}

export interface StrapNeedSummaryGroup extends StrapNeedSummaryMeters {
  key: string;
  label: string;
  rows: StrapNeedSummaryRow[];
}

/** Cor e material base que a linha já exibe. A chave ignora acento e caixa. */
export function strapSummaryRowKey(line: ArtisanalStrapNeedLine): string {
  const color = normalizeFilterToken(strapDisplayColor(line)) || '—';
  const material = normalizeFilterToken(strapNapaName(line));
  return `${strapTypeMeasureKey(line)}::${color}::${material}`;
}

export function strapOriginSummaryLabel(origins: readonly StrapProductionOrigin[]): string {
  const factory = origins.includes('fabrica');
  const contractor = origins.includes('prestador');
  if (factory && contractor) return 'Fábrica · Prestador';
  if (factory) return 'Fábrica';
  if (contractor) return 'Prestador';
  return '—';
}

/** Vocabulário do resumo: FALTA, NA RUA e OK. O card continua com o rótulo dele. */
export function strapSummaryStatusLabel(status: StrapNeedCoverageStatus): string {
  if (status === 'completo') return 'OK';
  if (status === 'na_rua') return 'NA RUA';
  return 'FALTA';
}

/**
 * Recorte do resumo. "Só com falta" e "Na rua" usam o status que o card já tem.
 * A busca casa a cor exibida (base, ou a do item quando a base não veio).
 */
export function filterLinesForStrapSummary(
  lines: readonly ArtisanalStrapNeedLine[],
  opts: { status?: StrapSummaryStatusFilter; colorQuery?: string },
): ArtisanalStrapNeedLine[] {
  const status = opts.status && opts.status !== 'all' ? opts.status : null;
  const colorQuery = normalizeFilterToken(opts.colorQuery);
  return lines.filter((line) => {
    if (status && line.coverageStatus !== status) return false;
    if (!colorQuery) return true;
    return normalizeFilterToken(strapDisplayColor(line)).includes(colorQuery);
  });
}

function addMeters(target: StrapNeedSummaryMeters, line: ArtisanalStrapNeedLine) {
  target.neededM = roundMeters(target.neededM + line.neededM);
  target.stockOrProducedM = roundMeters(target.stockOrProducedM + line.stockOrProducedM);
  target.sentM = roundMeters(target.sentM + line.sentM);
  target.onTheStreetM = roundMeters(target.onTheStreetM + line.onTheStreetM);
  target.returnedM = roundMeters(target.returnedM + line.returnedM);
  target.missingM = roundMeters(target.missingM + line.missingM);
  if (line.baseNeededM != null) target.baseNeededM = roundMeters(target.baseNeededM + line.baseNeededM);
  if (line.baseConsumptionSource === 'missing') target.missingConsumptionCount += 1;
}

function withStatus(meters: StrapNeedSummaryMeters): StrapNeedSummaryMeters {
  return {
    ...meters,
    coverageStatus: coverageStatus(meters.neededM, meters.stockOrProducedM, meters.returnedM, meters.onTheStreetM),
  };
}

function emptyMeters(): StrapNeedSummaryMeters {
  return {
    neededM: 0,
    stockOrProducedM: 0,
    sentM: 0,
    onTheStreetM: 0,
    returnedM: 0,
    missingM: 0,
    baseNeededM: 0,
    missingConsumptionCount: 0,
    orderCount: 0,
    coverageStatus: 'completo',
  };
}

interface OrderAcc {
  saleOrderId: string;
  orderNumber: string;
  clientName: string;
  deliveryDeadline: string | null;
  neededM: number;
  missingM: number;
  pairs: number;
  itemIds: Set<string>;
  serviceOrders: Map<string, StrapNeedOsLink>;
}

function compareOrders(a: StrapNeedSummaryOrder, b: StrapNeedSummaryOrder): number {
  const deadline = String(a.deliveryDeadline ?? '9999').localeCompare(String(b.deliveryDeadline ?? '9999'));
  if (deadline !== 0) return deadline;
  return a.orderNumber.localeCompare(b.orderNumber, 'pt-BR');
}

/**
 * Agrupa as linhas dos cards: um bloco por tipo+medida, uma linha por cor e
 * material base. Os totais do tipo somam as linhas do bloco, e o mesmo pedido
 * conta uma vez.
 */
export function aggregateStrapNeedsByType(lines: readonly ArtisanalStrapNeedLine[]): StrapNeedSummaryGroup[] {
  const groups = new Map<string, {
    label: string;
    rows: Map<string, {
      color: string;
      baseMaterialName: string | null;
      baseUnit: string;
      meters: StrapNeedSummaryMeters;
      origins: Set<StrapProductionOrigin>;
      orders: Map<string, OrderAcc>;
    }>;
  }>();

  for (const line of lines) {
    const typeKey = strapTypeMeasureKey(line);
    let group = groups.get(typeKey);
    if (!group) {
      group = { label: strapTypeMeasureLabel(typeKey), rows: new Map() };
      groups.set(typeKey, group);
    }
    const rowKey = strapSummaryRowKey(line);
    let row = group.rows.get(rowKey);
    if (!row) {
      const material = strapNapaName(line);
      row = {
        color: strapDisplayColor(line) || '—',
        baseMaterialName: material || null,
        baseUnit: (line.baseUnit || 'm').trim() || 'm',
        meters: emptyMeters(),
        origins: new Set(),
        orders: new Map(),
      };
      group.rows.set(rowKey, row);
    }
    addMeters(row.meters, line);
    if (line.strapOrigin) row.origins.add(line.strapOrigin);

    let order = row.orders.get(line.saleOrderId);
    if (!order) {
      order = {
        saleOrderId: line.saleOrderId,
        orderNumber: line.orderNumber,
        clientName: line.clientName,
        deliveryDeadline: line.deliveryDeadline,
        neededM: 0,
        missingM: 0,
        pairs: 0,
        itemIds: new Set(),
        serviceOrders: new Map(),
      };
      row.orders.set(line.saleOrderId, order);
    }
    order.neededM = roundMeters(order.neededM + line.neededM);
    order.missingM = roundMeters(order.missingM + line.missingM);
    if (!order.itemIds.has(line.saleOrderItemId)) {
      order.itemIds.add(line.saleOrderItemId);
      order.pairs += line.pairs;
    }
    for (const os of line.serviceOrders) {
      if (!order.serviceOrders.has(os.osId)) order.serviceOrders.set(os.osId, os);
    }
  }

  const result: StrapNeedSummaryGroup[] = [];
  for (const [typeKey, group] of groups) {
    const rows: StrapNeedSummaryRow[] = [];
    for (const [rowKey, row] of group.rows) {
      const orders = [...row.orders.values()].map((order) => ({
        saleOrderId: order.saleOrderId,
        orderNumber: order.orderNumber,
        clientName: order.clientName,
        deliveryDeadline: order.deliveryDeadline,
        neededM: order.neededM,
        missingM: order.missingM,
        pairs: order.pairs,
        serviceOrders: [...order.serviceOrders.values()],
      })).sort(compareOrders);
      rows.push({
        key: rowKey,
        typeKey,
        color: row.color,
        baseMaterialName: row.baseMaterialName,
        baseUnit: row.baseUnit,
        ...withStatus({ ...row.meters, orderCount: orders.length }),
        origins: [...row.origins].sort(),
        orders,
      });
    }
    rows.sort((a, b) => b.missingM - a.missingM || a.color.localeCompare(b.color, 'pt-BR') || (a.baseMaterialName || '').localeCompare(b.baseMaterialName || '', 'pt-BR'));

    const totals = emptyMeters();
    const orderIds = new Set<string>();
    for (const row of rows) {
      totals.neededM = roundMeters(totals.neededM + row.neededM);
      totals.stockOrProducedM = roundMeters(totals.stockOrProducedM + row.stockOrProducedM);
      totals.sentM = roundMeters(totals.sentM + row.sentM);
      totals.onTheStreetM = roundMeters(totals.onTheStreetM + row.onTheStreetM);
      totals.returnedM = roundMeters(totals.returnedM + row.returnedM);
      totals.missingM = roundMeters(totals.missingM + row.missingM);
      totals.baseNeededM = roundMeters(totals.baseNeededM + row.baseNeededM);
      totals.missingConsumptionCount += row.missingConsumptionCount;
      for (const order of row.orders) orderIds.add(order.saleOrderId);
    }
    totals.orderCount = orderIds.size;
    result.push({
      key: typeKey,
      label: group.label,
      rows,
      ...withStatus(totals),
    });
  }

  return result.sort((a, b) => b.missingM - a.missingM || a.label.localeCompare(b.label, 'pt-BR'));
}
