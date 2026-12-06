/**
 * Regras puras do "Adicionar referência" do PV (QuickAddItemsSheet).
 * Nada aqui grava: só monta as linhas que entram no editor do pedido,
 * no MESMO formato de um item criado à mão (mesmo payload de salvamento).
 */

export type GradeMap = Record<string, number>;

export interface GradePreset {
  key: string;
  label: string;
  grade: GradeMap;
  total: number;
  uses: number;
  source: 'last_item' | 'history';
}

export function gradeTotal(grade: GradeMap | null | undefined): number {
  return Object.values(grade || {}).reduce((sum, value) => sum + (Number(value) || 0), 0);
}

/** Só numerações com par > 0, em ordem de numeração. */
export function normalizeGrade(grade: GradeMap | null | undefined): GradeMap {
  const out: GradeMap = {};
  Object.keys(grade || {})
    .filter((key) => Number(grade?.[key]) > 0)
    .sort((a, b) => (Number(a.split('/')[0]) || 0) - (Number(b.split('/')[0]) || 0))
    .forEach((key) => { out[key] = Math.round(Number(grade?.[key])); });
  return out;
}

export function gradeSignature(grade: GradeMap | null | undefined): string {
  return Object.entries(normalizeGrade(grade)).map(([k, v]) => `${k}:${v}`).join('|');
}

/** A grade cabe na faixa da referência (nenhum par fora das numerações dela). */
export function gradeFitsSizes(grade: GradeMap | null | undefined, sizes: readonly string[]): boolean {
  const keys = Object.keys(normalizeGrade(grade));
  return keys.length > 0 && keys.every((key) => sizes.includes(key));
}

/** "1-1-2-3-2-2-1" na ordem das numerações da referência. */
export function gradeSequence(grade: GradeMap, sizes: readonly string[]): string {
  return sizes.map((size) => Number(grade[size]) || 0).join('-');
}

/**
 * Grades sugeridas: a do último item do pedido (quando cabe na faixa) e as mais
 * usadas nos pedidos recentes que cabem na faixa da referência.
 */
export function buildGradePresets({
  sizes,
  lastItemGrade,
  history,
  max = 3,
}: {
  sizes: readonly string[];
  lastItemGrade?: GradeMap | null;
  history: ReadonlyArray<GradeMap | null | undefined>;
  max?: number;
}): GradePreset[] {
  const presets: GradePreset[] = [];
  const seen = new Set<string>();

  if (lastItemGrade && gradeFitsSizes(lastItemGrade, sizes)) {
    const grade = normalizeGrade(lastItemGrade);
    const signature = gradeSignature(grade);
    seen.add(signature);
    presets.push({
      key: `last:${signature}`,
      label: 'Igual ao último item',
      grade,
      total: gradeTotal(grade),
      uses: 0,
      source: 'last_item',
    });
  }

  const counts = new Map<string, { grade: GradeMap; uses: number }>();
  for (const raw of history) {
    if (!raw || !gradeFitsSizes(raw, sizes)) continue;
    const grade = normalizeGrade(raw);
    const signature = gradeSignature(grade);
    const entry = counts.get(signature);
    if (entry) entry.uses += 1;
    else counts.set(signature, { grade, uses: 1 });
  }

  const ranked = [...counts.entries()]
    .sort((a, b) => b[1].uses - a[1].uses || gradeTotal(b[1].grade) - gradeTotal(a[1].grade));
  let rank = 0;
  for (const [signature, entry] of ranked) {
    if (presets.length >= max + (presets[0]?.source === 'last_item' ? 1 : 0)) break;
    if (seen.has(signature)) continue;
    seen.add(signature);
    rank += 1;
    presets.push({
      key: `hist:${signature}`,
      label: rank === 1 ? 'Mais usada' : `${rank}ª mais usada`,
      grade: entry.grade,
      total: gradeTotal(entry.grade),
      uses: entry.uses,
      source: 'history',
    });
  }
  return presets;
}

export function itemColorKey(referenceId: string, materialVariantId: string | null | undefined, color: string): string {
  return `${referenceId}::${materialVariantId || ''}::${color.trim().toUpperCase()}`;
}

/** Linha vazia criada pelo formulário (PV novo ou "Novo item" sem nada escolhido). */
export function isBlankSaleOrderDraftItem(item: {
  id?: string | null;
  reference_id?: string | null;
  color?: string | null;
}): boolean {
  return !item.id && !item.reference_id && !(item.color || '').trim();
}
