/**
 * Leitura da tela de tiras para operar no celular.
 * Não recalcula consumo: só agrupa as linhas que o motor já devolveu.
 */
import {
  roundMeters,
  type ArtisanalStrapNeedLine,
} from '@/lib/artisanalStrapNeeds';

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
        href: '/terceirizados?tab=tiras',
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
