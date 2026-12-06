import { supabase } from '@/integrations/supabase/client';

/**
 * Numerações da grade do item do PV — fonte única para o editor do item
 * (SaleOrderItemForm) e para o "Adicionar referência" (QuickAddItemsSheet).
 *
 * Decisão (2026-05): o SOLADO define quais tamanhos podem ser produzidos.
 *   1. faixa do solado (products.stock_grade._size_from/_to)
 *   2. fallback: conjugações do solado
 *   3. último fallback: ficha.sizes / categoria
 * Extraído sem mudança de comportamento; as query keys são as mesmas que o
 * item já usava, então as duas telas dividem o cache.
 */

export const SHEET_SPECS_FOR_COLORS_COLUMNS =
  'upper_material, upper_material_group_id, upper_material_product_id, upper_consumption, upper_consumption_per_size, dublagem_glue_id, lining_material, insole_material, lining_accessories, components_accessories, sole_group_id, sole_material, has_straps, variant_drives_upper, variant_drives_lining';

export const sheetSpecsForColorsKey = (referenceId: string | null | undefined) =>
  ['sheet_specs_for_colors', referenceId] as const;

export interface SheetSpecsForColors {
  upper_material: string | null;
  upper_material_group_id: string | null;
  upper_material_product_id: string | null;
  upper_consumption: number | null;
  upper_consumption_per_size: Record<string, number> | null;
  dublagem_glue_id: string | null;
  lining_material: string | null;
  insole_material: string | null;
  lining_accessories: unknown;
  components_accessories: unknown;
  sole_group_id: string | null;
  sole_material: string | null;
  has_straps: boolean | null;
  variant_drives_upper: boolean | null;
  variant_drives_lining: boolean | null;
}

export async function fetchSheetSpecsForColors(referenceId: string): Promise<SheetSpecsForColors> {
  const { data, error } = await supabase
    .from('technical_sheets')
    .select(SHEET_SPECS_FOR_COLORS_COLUMNS)
    .eq('id', referenceId)
    .single();
  if (error) throw error;
  // Os tipos gerados estão atrás do banco (dublagem_glue_id etc.).
  return data as unknown as SheetSpecsForColors;
}

export interface SoleSizeRange {
  sizeFrom: number;
  sizeTo: number;
  classification?: string;
}

export interface SoleSizeConjugation {
  size_key: string;
  sizes: number[];
  display_order: number;
}

type SoleRangeRow = { name: string | null; stock_grade: unknown; sole_classification: string | null };

export const soleSizeRangeKey = (soleGroupId: string | null | undefined, soleMaterial: string | null | undefined) =>
  ['sole_size_range_specific', soleGroupId, soleMaterial] as const;

export async function fetchSoleSizeRange(
  soleGroupId: string,
  soleMaterialRaw: string | null | undefined,
): Promise<SoleSizeRange | null> {
  // Prioriza a VARIANTE específica configurada na ficha (sole_material).
  // Também retorna a classificação (tipo) do solado matched pro form
  // poder mostrar o badge contextual.
  const { data } = await supabase
    .from('products')
    .select('name, stock_grade, sole_classification')
    .eq('group_id', soleGroupId)
    .eq('category', 'Solado')
    .eq('active', true)
    .not('stock_grade', 'is', null);
  if (!data || data.length === 0) return null;

  const aggregate = (rows: typeof data): SoleSizeRange | null => {
    let minFrom: number | null = null;
    let maxTo: number | null = null;
    for (const row of rows) {
      const g = (row as { stock_grade?: unknown }).stock_grade as Record<string, unknown> | null;
      if (!g) continue;
      const sf = g._size_from != null ? Number(g._size_from) : null;
      const st = g._size_to != null ? Number(g._size_to) : null;
      if (sf != null) minFrom = minFrom == null ? sf : Math.min(minFrom, sf);
      if (st != null) maxTo = maxTo == null ? st : Math.max(maxTo, st);
    }
    if (minFrom == null || maxTo == null || minFrom > maxTo) return null;
    return { sizeFrom: minFrom, sizeTo: maxTo };
  };

  const soleMat = (soleMaterialRaw || '').trim().toLowerCase();
  if (soleMat) {
    const matched = (data as SoleRangeRow[]).filter(p => {
      const n = (p.name || '').toLowerCase().trim();
      if (!n) return false;
      if (n === soleMat) return true;
      for (const sep of [' ', '-', '/', '_']) {
        if (n.startsWith(soleMat + sep)) return true;
        if (soleMat.startsWith(n + sep)) return true;
      }
      return false;
    });
    const specificRange = aggregate(matched as typeof data);
    if (specificRange) {
      // Pega a classificação da primeira variante matched
      specificRange.classification = matched[0]?.sole_classification || 'tradicional';
      return specificRange;
    }
  }

  const fallback = aggregate(data);
  if (fallback) {
    fallback.classification = (data[0] as SoleRangeRow | undefined)?.sole_classification || 'tradicional';
  }
  return fallback;
}

export const soleSizeConjugationsKey = (soleGroupId: string | null | undefined) =>
  ['sole_size_conjugations', soleGroupId] as const;

export async function fetchSoleSizeConjugations(soleGroupId: string): Promise<SoleSizeConjugation[]> {
  const { data } = await supabase
    .from('sole_size_conjugations')
    .select('size_key, sizes, display_order')
    .eq('sole_group_id', soleGroupId)
    .order('display_order');
  return (data || []) as unknown as SoleSizeConjugation[];
}

export function parseSaleOrderSizeRange(sizes?: string | null, shoeCategory?: string | null): number[] {
  if (shoeCategory === 'Infantil' && (!sizes || sizes === '33-41' || sizes === '34-40')) {
    return Array.from({ length: 13 }, (_, i) => 21 + i);
  }
  if (sizes && sizes.includes('-')) {
    const [start, end] = sizes.split('-').map(Number);
    if (!isNaN(start) && !isNaN(end) && start <= end) {
      return Array.from({ length: end - start + 1 }, (_, i) => start + i);
    }
  }
  return [34, 35, 36, 37, 38, 39, 40];
}

const sizeKeyStart = (key: string) => Number(key.split('/')[0]) || 0;

/**
 * Lista de numerações exibida na grade. Tamanhos da grade salva que ficaram
 * FORA da faixa atual do solado são preservados (audit visual #15): sem isso o
 * usuário salvaria a matriz "vazia" e perderia a distribuição original.
 */
export function computeSaleOrderGradeSizes({
  soleSizeRange,
  soleConjugations,
  sheetSizes,
  shoeCategory,
  grade,
}: {
  soleSizeRange: SoleSizeRange | null | undefined;
  soleConjugations: readonly SoleSizeConjugation[];
  sheetSizes: string | null | undefined;
  shoeCategory: string | null | undefined;
  grade: Record<string, number> | null | undefined;
}): string[] {
  let sf: number | null = soleSizeRange?.sizeFrom ?? null;
  let st: number | null = soleSizeRange?.sizeTo ?? null;

  if ((sf == null || st == null) && soleConjugations.length > 0) {
    const allSizes = soleConjugations.flatMap(c => c.sizes);
    if (allSizes.length > 0) {
      sf = sf ?? Math.min(...allSizes);
      st = st ?? Math.max(...allSizes);
    }
  }

  let baseSizes: string[];
  if (sf != null && st != null && sf <= st) {
    if (soleConjugations.length > 0) {
      const result: string[] = [];
      const added = new Set<string>();
      for (let s = sf; s <= st; s++) {
        const conj = soleConjugations.find(c => c.sizes.includes(s));
        if (conj) {
          if (!added.has(conj.size_key)) { result.push(conj.size_key); added.add(conj.size_key); }
        } else {
          result.push(String(s));
        }
      }
      baseSizes = result;
    } else {
      baseSizes = Array.from({ length: st - sf + 1 }, (_, i) => String(sf! + i));
    }
  } else {
    baseSizes = parseSaleOrderSizeRange(sheetSizes, shoeCategory).map(String);
  }

  const currentGrade = grade || {};
  const gradeKeys = Object.keys(currentGrade).filter(
    k => Number(currentGrade[k]) > 0 && !baseSizes.includes(k),
  );
  if (gradeKeys.length === 0) return baseSizes;

  const orphanSorted = gradeKeys.sort((a, b) => sizeKeyStart(a) - sizeKeyStart(b));
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const k of [...baseSizes, ...orphanSorted].sort((a, b) => sizeKeyStart(a) - sizeKeyStart(b))) {
    if (!seen.has(k)) { merged.push(k); seen.add(k); }
  }
  return merged;
}
