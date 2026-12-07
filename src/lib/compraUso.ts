/**
 * Uso do material na ficha. O nome do componente vem de
 * calculate_order_consumption_by_grade. O mapa é só o vocabulário dessa
 * função. Nome desconhecido fica em "Sem classificação" — não se deduz pelo
 * texto (Forração Palmilha não é Forração).
 */

export const COMPRA_USOS = ['Cabedal', 'Forração', 'Tiras', 'Outros', 'Sem classificação'] as const;
export type CompraUso = (typeof COMPRA_USOS)[number];
export type CompraUsoFiltro = CompraUso | 'Todos';

/** Componentes emitidos pelo motor de consumo por grade. */
const USO_POR_COMPONENTE: Record<string, CompraUso> = {
  Cabedal: 'Cabedal',
  Forração: 'Forração',
  'Forração (alternativa)': 'Forração',
  Forro: 'Forração',
  'Forro (alternativa)': 'Forração',
  'Forração Palmilha': 'Outros',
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

/** Reparte uma cobertura na proporção dos pesos. A soma fecha com a cobertura. */
export function ratearCobertura(pesos: readonly number[], cobertura: number): number[] {
  if (pesos.length === 0) return [];
  const positivos = pesos.map((peso) => Math.max(0, peso));
  const total = positivos.reduce((sum, peso) => sum + peso, 0);
  const cap = Math.min(Math.max(0, cobertura), total);
  if (cap <= EPS || total <= EPS) return pesos.map(() => 0);
  let assigned = 0;
  return positivos.map((peso, index) => {
    if (index === positivos.length - 1) return Math.max(0, cap - assigned);
    const share = (peso / total) * cap;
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

/** OC de tira é Tiras. As outras herdam o uso quando o produto é de um uso só. */
export function usoDaOc(
  sourceType: string | null | undefined,
  usosDoProduto: readonly CompraUso[],
): CompraUso {
  if ((sourceType || '').trim() === 'strap_demand') return 'Tiras';
  const distintos = [...new Set(usosDoProduto)];
  if (distintos.length === 1) return distintos[0];
  return 'Sem classificação';
}
