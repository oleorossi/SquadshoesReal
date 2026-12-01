/**
 * Resumo de embalagem da ficha de conferência: caixas coletivas vs.
 * volumes de fitilho/amarrado (1 par = 1 volume). Sem inventar agrupamento
 * por loja — a ficha já vem agrupada por cliente/CNPJ.
 */
import { isPairAsVolumeMode } from '@/lib/packagingPairsPerBox';

export interface ExpedicaoEmbalagemOrder {
  packaging_mode?: string | null;
  sole_name?: string | null;
  total_pairs?: number | null;
  pairs_per_box?: number | null;
}

export interface ExpedicaoSoleLine {
  soleName: string;
  pairs: number;
  pairsPerBox: number;
  boxes: number;
}

export interface ExpedicaoEmbalagemResumo {
  volumeOrders: ExpedicaoEmbalagemOrder[];
  caixaOrders: ExpedicaoEmbalagemOrder[];
  soVolumes: boolean;
  soCaixas: boolean;
  misto: boolean;
  boxesBySole: ExpedicaoSoleLine[];
  totalBoxes: number;
  totalCaixaPairs: number;
  volumesBySole: Array<{ soleName: string; pairs: number; volumes: number }>;
  totalVolumes: number;
  totalVolumePairs: number;
}

function aggregateBoxes(orders: ExpedicaoEmbalagemOrder[]): ExpedicaoSoleLine[] {
  const map = new Map<string, ExpedicaoSoleLine>();
  for (const order of orders) {
    const soleName = order.sole_name || 'Sem Solado';
    const ppb = order.pairs_per_box && order.pairs_per_box > 0 ? order.pairs_per_box : 12;
    const key = `${soleName}::${ppb}`;
    const existing = map.get(key);
    if (existing) existing.pairs += order.total_pairs || 0;
    else map.set(key, { soleName, pairs: order.total_pairs || 0, pairsPerBox: ppb, boxes: 0 });
  }
  for (const v of map.values()) {
    v.boxes = Math.ceil(v.pairs / Math.max(v.pairsPerBox, 1));
  }
  return Array.from(map.values());
}

function aggregateVolumes(orders: ExpedicaoEmbalagemOrder[]) {
  const map = new Map<string, { soleName: string; pairs: number; volumes: number }>();
  for (const order of orders) {
    const soleName = order.sole_name || 'Sem Solado';
    const pairs = order.total_pairs || 0;
    const existing = map.get(soleName);
    if (existing) existing.pairs += pairs;
    else map.set(soleName, { soleName, pairs, volumes: 0 });
  }
  for (const v of map.values()) v.volumes = v.pairs; // 1 par = 1 volume
  return Array.from(map.values());
}

export function summarizeExpedicaoEmbalagem(
  orders: ExpedicaoEmbalagemOrder[],
): ExpedicaoEmbalagemResumo {
  const volumeOrders = orders.filter((o) => isPairAsVolumeMode(o.packaging_mode));
  const caixaOrders = orders.filter((o) => !isPairAsVolumeMode(o.packaging_mode));
  const boxesBySole = aggregateBoxes(caixaOrders);
  const volumesBySole = aggregateVolumes(volumeOrders);
  const totalBoxes = boxesBySole.reduce((s, v) => s + v.boxes, 0);
  const totalCaixaPairs = caixaOrders.reduce((s, o) => s + (o.total_pairs || 0), 0);
  const totalVolumePairs = volumeOrders.reduce((s, o) => s + (o.total_pairs || 0), 0);
  return {
    volumeOrders,
    caixaOrders,
    soVolumes: volumeOrders.length === orders.length && orders.length > 0,
    soCaixas: caixaOrders.length === orders.length && orders.length > 0,
    misto: volumeOrders.length > 0 && caixaOrders.length > 0,
    boxesBySole,
    totalBoxes,
    totalCaixaPairs,
    volumesBySole,
    totalVolumes: totalVolumePairs,
    totalVolumePairs,
  };
}
