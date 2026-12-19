/**
 * Leitura da tela de tiras para operar no celular.
 * Não recalcula consumo: só agrupa as linhas que o motor já devolveu.
 */
import {
  roundMeters,
  type ArtisanalStrapNeedLine,
} from '@/lib/artisanalStrapNeeds';
import { strapBillingWeek } from '@/lib/billingWeek';
import { formatStrapBillingWeek, strapContextView } from '@/lib/strapContextFilter';

export type StrapOperateKind = 'produzir' | 'pedir' | 'ok';

export interface StrapOperateSummary {
  kind: StrapOperateKind;
  missingM: number;
  orderCount: number;
}

/** Metros em falta e a ação principal: produzir, ou pedir quando nenhuma linha tem consumo. */
export function summarizeStrapOperate(lines: ArtisanalStrapNeedLine[]): StrapOperateSummary {
  const short = lines.filter((line) => line.missingM > 0);
  const missingM = roundMeters(short.reduce((sum, line) => sum + line.missingM, 0));
  const orderCount = new Set(short.map((line) => line.saleOrderId)).size;
  if (missingM <= 0) return { kind: 'ok', missingM: 0, orderCount: 0 };
  const blocked = short.every((line) => line.baseConsumptionSource === 'missing');
  return { kind: blocked ? 'pedir' : 'produzir', missingM, orderCount };
}

export type StrapShortageAction = 'produzir' | 'pedir' | 'abrir-os';

export interface StrapShortageGroup {
  key: string;
  family: string;
  measure: string;
  napa: string;
  color: string;
  missingM: number;
  orderCount: number;
  href: string;
  action: StrapShortageAction;
}

function identityOf(line: ArtisanalStrapNeedLine) {
  return {
    family: (line.strapTypeName || line.strapName || 'Tira').trim() || 'Tira',
    measure: (line.measureName || '—').trim() || '—',
    napa: (line.baseMaterialName || '—').trim() || '—',
    color: (line.baseColor || line.itemColor || '—').trim() || '—',
  };
}

/** Uma linha por família, medida, napa e cor — só o que ainda falta. */
export function groupOpenStrapShortages(lines: ArtisanalStrapNeedLine[]): StrapShortageGroup[] {
  const buckets = new Map<string, ArtisanalStrapNeedLine[]>();
  const identity = new Map<string, ReturnType<typeof identityOf>>();
  for (const line of lines) {
    if (line.missingM <= 0) continue;
    const parts = identityOf(line);
    const key = [parts.family, parts.measure, parts.napa, parts.color].join('|');
    const list = buckets.get(key);
    if (list) list.push(line);
    else buckets.set(key, [line]);
    identity.set(key, parts);
  }

  return [...buckets.entries()].map(([key, group]) => {
    const parts = identity.get(key)!;
    const missingM = roundMeters(group.reduce((sum, line) => sum + line.missingM, 0));
    const orderCount = new Set(group.map((line) => line.saleOrderId)).size;
    const os = group.flatMap((line) => line.serviceOrders).find((item) => item.osNumber);
    const blocked = group.every((line) => line.baseConsumptionSource === 'missing');
    if (os) {
      return {
        key,
        ...parts,
        missingM,
        orderCount,
        href: `/terceirizados?tab=orders&q=${encodeURIComponent(os.osNumber)}`,
        action: 'abrir-os' as const,
      };
    }
    if (blocked) {
      return {
        key,
        ...parts,
        missingM,
        orderCount,
        href: '/tiras-artesanais?tab=ocs',
        action: 'pedir' as const,
      };
    }
    return {
      key,
      ...parts,
      missingM,
      orderCount,
      href: '/tiras-artesanais?tab=producao',
      action: 'produzir' as const,
    };
  }).sort((a, b) => b.missingM - a.missingM || a.family.localeCompare(b.family, 'pt-BR'));
}

export function strapShortageActionLabel(action: StrapShortageAction): string {
  if (action === 'abrir-os') return 'Abrir OS';
  if (action === 'pedir') return 'Pedir';
  return 'Produzir';
}

export interface StrapQuickFilter {
  color: string | null;
  typeMeasure: string | null;
  napa: string | null;
  order: string | null;
  client: string | null;
  billingWeek: string | null;
}

export const EMPTY_STRAP_QUICK_FILTER: StrapQuickFilter = {
  color: null,
  typeMeasure: null,
  napa: null,
  order: null,
  client: null,
  billingWeek: null,
};

export function lineBillingWeek(line: Pick<ArtisanalStrapNeedLine, 'billingWeek' | 'deliveryDeadline'>): string {
  return strapBillingWeek({ billingWeek: line.billingWeek, deliveryDeadline: line.deliveryDeadline });
}

/** Cada filtro ativo é um segmento. A semana inteira fica num segmento só. */
export function strapScopeParts(active: Partial<StrapQuickFilter>): string[] {
  return [
    active.order,
    active.client,
    active.billingWeek ? formatStrapBillingWeek(active.billingWeek) : null,
    active.color,
    active.typeMeasure ? strapTypeMeasureLabel(active.typeMeasure) : null,
    active.napa,
  ].map((part) => (part || '').trim()).filter(Boolean);
}

/** Rótulo do total: pedido, cliente, semana, cor, tipo e napa que estão ativos. */
export function strapScopeLabel(active: Partial<StrapQuickFilter>): string {
  const parts = strapScopeParts(active);
  return parts.length ? parts.join(' · ') : 'Todas';
}

/** Cor que o operador vê na linha: a napa da tira, ou a cor do item. */
export function strapDisplayColor(line: ArtisanalStrapNeedLine): string {
  return (line.baseColor || line.itemColor || '').trim();
}

export function strapTypeMeasureKey(line: ArtisanalStrapNeedLine): string {
  const family = (line.strapTypeName || line.strapName || 'Tira').trim() || 'Tira';
  const measure = (line.measureName || '').trim();
  return `${family}|${measure}`;
}

/** "TIRA CHATA" + "20 mm" → "Tira chata 20 mm". */
export function strapTypeMeasureLabel(key: string): string {
  const [family = 'Tira', measure = ''] = key.split('|');
  const lower = family.toLocaleLowerCase('pt-BR');
  const name = lower ? lower.charAt(0).toLocaleUpperCase('pt-BR') + lower.slice(1) : 'Tira';
  return measure ? `${name} ${measure}` : name;
}

export function strapNapaName(line: ArtisanalStrapNeedLine): string {
  return (line.baseMaterialName || '').trim();
}

function uniqueValues(lines: ArtisanalStrapNeedLine[], pick: (line: ArtisanalStrapNeedLine) => string): string[] {
  return [...new Set(lines.map(pick).map((value) => value.trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

export function applyStrapQuickFilters(
  lines: ArtisanalStrapNeedLine[],
  filter: StrapQuickFilter,
): ArtisanalStrapNeedLine[] {
  return lines.filter((line) => {
    if (filter.color && strapDisplayColor(line) !== filter.color) return false;
    if (filter.typeMeasure && strapTypeMeasureKey(line) !== filter.typeMeasure) return false;
    if (filter.napa && strapNapaName(line) !== filter.napa) return false;
    if (filter.order && line.orderNumber !== filter.order) return false;
    if (filter.client && line.clientName !== filter.client) return false;
    if (filter.billingWeek && lineBillingWeek(line) !== filter.billingWeek) return false;
    return true;
  });
}

export interface StrapQuickFilterOptions {
  colors: string[];
  typeMeasures: string[];
  napas: string[];
  orders: string[];
  clients: string[];
  weeks: string[];
  active: StrapQuickFilter;
  lines: ArtisanalStrapNeedLine[];
}

/**
 * Opções em cascata: cor → tipo/medida → napa → cliente → pedido → semana
 * de faturamento. Seleção que sumiu do recorte volta para "Todas".
 * Pedido faturado não entra nas opções (a lista já vem só de demanda aberta).
 */
export function strapQuickFilterOptions(
  lines: ArtisanalStrapNeedLine[],
  selected: StrapQuickFilter,
): StrapQuickFilterOptions {
  const colors = uniqueValues(lines, strapDisplayColor);
  const color = selected.color && colors.includes(selected.color) ? selected.color : null;
  const afterColor = applyStrapQuickFilters(lines, { ...EMPTY_STRAP_QUICK_FILTER, color });
  const typeMeasures = uniqueValues(afterColor, strapTypeMeasureKey);
  const typeMeasure = selected.typeMeasure && typeMeasures.includes(selected.typeMeasure) ? selected.typeMeasure : null;
  const afterType = applyStrapQuickFilters(afterColor, { ...EMPTY_STRAP_QUICK_FILTER, color, typeMeasure });
  const napas = uniqueValues(afterType, strapNapaName);
  const napa = selected.napa && napas.includes(selected.napa) ? selected.napa : null;
  const afterNapa = applyStrapQuickFilters(afterType, { ...EMPTY_STRAP_QUICK_FILTER, color, typeMeasure, napa });
  const context = strapContextView(afterNapa, {
    order: selected.order,
    client: selected.client,
    billingWeek: selected.billingWeek,
  }, (line) => ({
    orderNumber: line.orderNumber,
    clientName: line.clientName,
    billingWeek: lineBillingWeek(line),
    orderStatus: line.orderStatus,
  }));
  return {
    colors,
    typeMeasures,
    napas,
    orders: context.orders,
    clients: context.clients,
    weeks: context.weeks,
    active: { color, typeMeasure, napa, ...context.active },
    lines: context.rows,
  };
}

export interface StrapMeterSubtotal {
  key: string;
  label: string;
  meters: number;
}

export interface StrapMeterBreakdown {
  totalM: number;
  rows: StrapMeterSubtotal[];
}

/** Metros de tira (necessária) por tipo e medida. Não recalcula consumo. */
export function strapMeterBreakdown(lines: ArtisanalStrapNeedLine[]): StrapMeterBreakdown {
  const map = new Map<string, number>();
  for (const line of lines) {
    const meters = Number(line.neededM);
    if (!Number.isFinite(meters) || meters <= 0) continue;
    const key = strapTypeMeasureKey(line);
    map.set(key, (map.get(key) ?? 0) + meters);
  }
  const rows = [...map.entries()]
    .map(([key, meters]) => ({ key, label: strapTypeMeasureLabel(key), meters: roundMeters(meters) }))
    .sort((a, b) => b.meters - a.meters || a.label.localeCompare(b.label, 'pt-BR'));
  return {
    totalM: roundMeters(rows.reduce((sum, row) => sum + row.meters, 0)),
    rows,
  };
}
