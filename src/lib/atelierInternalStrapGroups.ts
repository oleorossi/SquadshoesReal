/**
 * Agrupa faltas internas de tira por cor (e grupo de napa).
 * O material base é o mesmo independentemente da espessura/tipo.
 */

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

/** Metros de napa para produzir `strapM` com rendimento m de tira / m de napa. */
export function napaNeededForStrap(strapM: number, yieldMPerM: number | null | undefined): number | null {
  if (!(yieldMPerM && yieldMPerM > 0) || !(strapM > 0)) return null;
  return Math.ceil((strapM / yieldMPerM) * 100) / 100;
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
    const napaM = row.napa_required_m ?? napaNeededForStrap(row.to_produce_m, row.yield_m_per_m);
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
