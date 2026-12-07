/**
 * Uso do material na ficha. O nome do componente vem de
 * calculate_order_consumption_by_grade. O mapa é só o vocabulário dessa
 * função. Nome desconhecido fica em "Sem classificação" — não se deduz pelo
 * texto. Forração Palmilha é a forração da palmilha e conta como Forração.
 */

export const COMPRA_USOS = ['Cabedal', 'Forração', 'Tiras', 'Outros', 'Sobra', 'Sem classificação'] as const;
export type CompraUso = (typeof COMPRA_USOS)[number];
export type CompraUsoFiltro = CompraUso | 'Todos';

/** Componentes emitidos pelo motor de consumo por grade. */
const USO_POR_COMPONENTE: Record<string, CompraUso> = {
  Cabedal: 'Cabedal',
  Forração: 'Forração',
  'Forração (alternativa)': 'Forração',
  Forro: 'Forração',
  'Forro (alternativa)': 'Forração',
  'Forração Palmilha': 'Forração',
  Palmilha: 'Outros',
  Solado: 'Outros',
  Fachete: 'Outros',
  BOM: 'Outros',
  'Item padrão (solado)': 'Outros',
  'Componente Direto': 'Outros',
};

export interface CompraUsoClasse {
  uso: CompraUso;
  detalhe: string;
}

export function classificarComponente(component: string | null | undefined): CompraUsoClasse {
  const raw = (component ?? '').trim();
  if (!raw) return { uso: 'Sem classificação', detalhe: '' };
  const uso = USO_POR_COMPONENTE[raw];
  if (!uso) return { uso: 'Sem classificação', detalhe: raw };
  return { uso, detalhe: raw };
}

export interface CompraUsoFatia {
  uso: CompraUso;
  detalhe: string;
  neededQty: number;
  emOcQty: number;
  aComprarQty: number;
}

const EPS = 0.0000001;

/**
 * Reparte a cobertura inteira, inclusive o que passa da necessidade.
 * A soma das fatias é a cobertura. O que excede o peso fica no uso e o
 * saldo a comprar daquele uso zera.
 */
export function ratearCobertura(pesos: readonly number[], cobertura: number): number[] {
  if (pesos.length === 0) return [];
  const positivos = pesos.map((peso) => Math.max(0, peso));
  const total = positivos.reduce((sum, peso) => sum + peso, 0);
  const valor = Math.max(0, cobertura);
  if (valor <= EPS) return pesos.map(() => 0);
  if (total <= EPS) return pesos.map(() => 0);
  let assigned = 0;
  return positivos.map((peso, index) => {
    if (index === positivos.length - 1) return Math.max(0, valor - assigned);
    const share = (peso / total) * valor;
    assigned += share;
    return share;
  });
}

export function juntarFatias(fatias: readonly CompraUsoFatia[]): CompraUsoFatia[] {
  const map = new Map<string, CompraUsoFatia>();
  for (const fatia of fatias) {
    const key = `${fatia.uso}|${fatia.detalhe}`;
    const prev = map.get(key);
    if (!prev) map.set(key, { ...fatia });
    else {
      prev.neededQty += fatia.neededQty;
      prev.emOcQty += fatia.emOcQty;
      prev.aComprarQty += fatia.aComprarQty;
    }
  }
  return [...map.values()].sort((a, b) =>
    COMPRA_USOS.indexOf(a.uso) - COMPRA_USOS.indexOf(b.uso)
    || a.detalhe.localeCompare(b.detalhe, 'pt-BR'));
}

export function somarFatias(fatias: readonly CompraUsoFatia[]): {
  neededQty: number;
  emOcQty: number;
  aComprarQty: number;
} {
  return fatias.reduce((acc, fatia) => ({
    neededQty: acc.neededQty + fatia.neededQty,
    emOcQty: acc.emOcQty + fatia.emOcQty,
    aComprarQty: acc.aComprarQty + fatia.aComprarQty,
  }), { neededQty: 0, emOcQty: 0, aComprarQty: 0 });
}

export function fatiasDoProduto(
  partes: readonly { uso: CompraUso; detalhe: string; neededQty: number; shortageQty: number }[],
  cobertura: number,
): CompraUsoFatia[] {
  const grouped = new Map<string, { uso: CompraUso; detalhe: string; neededQty: number; shortageQty: number }>();
  for (const parte of partes) {
    const key = `${parte.uso}|${parte.detalhe}`;
    const prev = grouped.get(key);
    if (!prev) grouped.set(key, { ...parte });
    else {
      prev.neededQty += parte.neededQty;
      prev.shortageQty += parte.shortageQty;
    }
  }
  const rows = [...grouped.values()];
  const covers = ratearCobertura(rows.map((row) => row.shortageQty), cobertura);
  return rows.map((row, index) => ({
    uso: row.uso,
    detalhe: row.detalhe,
    neededQty: row.neededQty,
    emOcQty: covers[index] ?? 0,
    aComprarQty: Math.max(0, row.shortageQty - (covers[index] ?? 0)),
  }));
}

export interface LinhaUsoOc {
  uso: CompraUso;
  detalhe: string;
  saleOrderId: string;
  shortageQty: number;
}

/**
 * OC de tira vai para Tiras. OC per_pv segue o uso do PV ligado.
 * Se esse PV não tem linha atual do material, a OC cobre o uso não-tira
 * do produto: um uso só recebe tudo; vários recebem na proporção da falta.
 * Sem linha não-tira nenhuma, fica Sem classificação.
 */
export function partesDaOc(
  sourceType: string | null | undefined,
  openQty: number,
  pvIds: readonly string[],
  linhas: readonly LinhaUsoOc[],
): { uso: CompraUso; detalhe: string; qty: number }[] {
  if (openQty <= EPS) return [];
  if ((sourceType || '').trim() === 'strap_demand') {
    return [{ uso: 'Tiras', detalhe: 'Tira interna', qty: openQty }];
  }
  const base = linhas.filter((linha) => linha.uso !== 'Tiras');
  const ligados = pvIds.length
    ? base.filter((linha) => pvIds.includes(linha.saleOrderId))
    : [];
  const alvo = ligados.length ? ligados : base;
  if (alvo.length === 0) {
    return [{ uso: 'Sem classificação', detalhe: '', qty: openQty }];
  }
  const shares = ratearCobertura(alvo.map((linha) => linha.shortageQty), openQty);
  const grouped = new Map<string, { uso: CompraUso; detalhe: string; qty: number }>();
  alvo.forEach((linha, index) => {
    const key = `${linha.uso}|${linha.detalhe}`;
    const prev = grouped.get(key);
    const qty = shares[index] ?? 0;
    if (!prev) grouped.set(key, { uso: linha.uso, detalhe: linha.detalhe, qty });
    else prev.qty += qty;
  });
  return [...grouped.values()];
}
