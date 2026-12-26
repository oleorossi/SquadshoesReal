/**
 * Agrupa faltas internas de tira por cor (e grupo de napa).
 * O material base é o mesmo independentemente da espessura/tipo.
 */
import { strapNapaFallbackMeters } from '@/lib/strapNapaFallback';

export interface AtelierStrapShortageLike {
  group_id: string;
  group_name: string;
  origin: string;
  color: string | null;
  color_id?: string | null;
  napa_group_id: string | null;
  napa_group_name: string | null;
  napa_product_name: string | null;
  napa_stock_m: number | null;
  napa_in_purchase_m?: number | null;
  to_produce_m: number;
  napa_required_m?: number | null;
  yield_m_per_m: number | null;
  product_name: string;
}

export interface ColorNapaSubtotal<T extends AtelierStrapShortageLike> {
  key: string;
  colorId: string | null;
  colorName: string;
  napaGroupId: string | null;
  napaGroupName: string | null;
  napaProductName: string | null;
  napaStockM: number | null;
  napaInPurchaseM: number | null;
  napaRequiredM: number;
  types: T[];
}

/** Estoque pronto do SKU canônico cobre a falta primeiro; só o restante vai a produzir/comprar. */
export function netFinishedStrapStock(args: {
  shortageM: number;
  availableM: number;
  inProgressM?: number;
}): { inStockM: number; toProduceM: number } {
  const shortage = Math.max(Number(args.shortageM) || 0, 0);
  const available = Math.max(Number(args.availableM) || 0, 0);
  const inProgress = Math.max(Number(args.inProgressM) || 0, 0);
  const inStockM = Math.min(available, shortage);
  const toProduceM = Math.max(shortage - inStockM - inProgress, 0);
  return { inStockM, toProduceM };
}

function fmtMetersPt(n: number): string {
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(n);
}

/** Texto exibido no card: "em estoque X m / a produzir Y m". */
export function emEstoqueAProduzirLabel(inStockM: number, toProduceM: number): string {
  return `em estoque ${fmtMetersPt(inStockM)} m / a produzir ${fmtMetersPt(toProduceM)} m`;
}

/** Metros de napa para produzir `strapM`. Fallback histórico com ceil em 2 casas. */
export function napaNeededForStrap(strapM: number, yieldMPerM: number | null | undefined): number | null {
  if (!(strapM > 0)) return null;
  return strapNapaFallbackMeters(strapM, yieldMPerM, null, true);
}

export function colorNapaGroupKey(row: Pick<AtelierStrapShortageLike, 'color_id' | 'color' | 'napa_group_id'>): string {
  const color = row.color_id || row.color || 'sem-cor';
  return `${color}::${row.napa_group_id || 'sem-napa'}`;
}

export function groupInternalShortagesByColor<T extends AtelierStrapShortageLike>(
  rows: T[],
): ColorNapaSubtotal<T>[] {
  const map = new Map<string, ColorNapaSubtotal<T>>();
  for (const row of rows) {
    const key = colorNapaGroupKey(row);
    let bucket = map.get(key);
    if (!bucket) {
      bucket = {
        key,
        colorId: row.color_id ?? null,
        colorName: row.color || 'Sem cor',
        napaGroupId: row.napa_group_id,
        napaGroupName: row.napa_group_name,
        napaProductName: row.napa_product_name,
        napaStockM: row.napa_stock_m,
        napaInPurchaseM: row.napa_in_purchase_m ?? null,
        napaRequiredM: 0,
        types: [],
      };
      map.set(key, bucket);
    }
    bucket.types.push(row);
    const napaM = row.napa_required_m != null
      ? row.napa_required_m
      : napaNeededForStrap(row.to_produce_m, row.yield_m_per_m);
    if (napaM != null) bucket.napaRequiredM += napaM;
  }
  // Subtotal arredondado a 2 casas, como a tela.
  for (const bucket of map.values()) {
    bucket.napaRequiredM = Math.round(bucket.napaRequiredM * 100) / 100;
  }
  return [...map.values()].sort((a, b) => {
    const byColor = a.colorName.localeCompare(b.colorName, 'pt-BR');
    if (byColor !== 0) return byColor;
    return (a.napaGroupName || '').localeCompare(b.napaGroupName || '', 'pt-BR');
  });
}
