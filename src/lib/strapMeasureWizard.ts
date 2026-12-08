/**
 * Assistente "Cadastrar medida e rendimento".
 * O tipo é a família (TIRA CHATA). A medida (15 mm) não entra no nome do tipo.
 * O grupo de estoque nasce como "TIPO NMM", filho de TIRAS.
 * Só overlock 5 mm nasce na fábrica; o restante vai para prestador.
 */
import { normalizeForSearch } from '@/lib/searchUtils';

export const STRAP_TYPE_MEASURE_SUFFIX = /\d+\s*mm$/i;
export const STRAP_MEASURE_INCOMPLETE_LABEL = 'Incompleta: falta receita/prestador';
export const STRAP_MEASURE_LABOR_INCOMPLETE_LABEL = 'Incompleta: falta mão de obra';
export const STRAP_HUB_PATH = '/tiras-artesanais';
export const STRAP_PARENT_GROUP_NAME = 'TIRAS';

export interface StrapTypeNameLike {
  id: string;
  name: string;
  active?: boolean | null;
}

export interface StrapMeasureIdentityLike {
  id: string;
  strap_type_id: string;
  finished_width_mm?: number | null;
  active?: boolean | null;
  display_name?: string | null;
}

export function strapWidthToken(finishedWidthMm: number): string {
  const width = Number(finishedWidthMm);
  const label = Number.isInteger(width)
    ? String(width)
    : String(Math.round(width * 10) / 10).replace(/\.0$/, '');
  return `${label}MM`;
}

export function strapTypeNameHasMeasureSuffix(name: string): boolean {
  return STRAP_TYPE_MEASURE_SUFFIX.test(String(name || '').trim());
}

/** `TIRA CHATA` + `15` → `TIRA CHATA 15MM`. Se o tipo já termina com essa medida, não duplica. */
export function strapStockGroupName(typeName: string, finishedWidthMm: number): string {
  const type = String(typeName || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
  const width = Number(finishedWidthMm);
  if (!type) throw new Error('Informe o nome do tipo de tira.');
  if (!(width > 0)) throw new Error('Informe a medida final (mm).');
  const token = strapWidthToken(width);
  const widthNumber = token.slice(0, -2);
  const tail = type.match(/(\d+(?:\.\d+)?)\s*MM$/i);
  if (tail && tail[1] === widthNumber) {
    const base = type.replace(/\s*\d+(?:\.\d+)?\s*MM$/i, '').trim();
    return base ? `${base} ${token}` : token;
  }
  return `${type} ${token}`;
}

function activeTypes(types: readonly StrapTypeNameLike[]): StrapTypeNameLike[] {
  return types.filter((type) => type.active !== false && String(type.name || '').trim());
}

function levenshtein(left: string, right: string): number {
  if (left === right) return 0;
  if (!left) return right.length;
  if (!right) return left.length;
  const row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const current = row[j];
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + cost);
      previous = current;
    }
  }
  return row[right.length];
}

export function findStrapTypeByName(
  name: string,
  types: readonly StrapTypeNameLike[],
): StrapTypeNameLike | null {
  const norm = normalizeForSearch(name);
  if (!norm) return null;
  return activeTypes(types).find((type) => normalizeForSearch(type.name) === norm) || null;
}

function closestStrapType(
  name: string,
  types: readonly StrapTypeNameLike[],
): StrapTypeNameLike | null {
  const norm = normalizeForSearch(name);
  if (norm.length < 4) return null;
  let best: StrapTypeNameLike | null = null;
  let bestDistance = 99;
  for (const type of activeTypes(types)) {
    const other = normalizeForSearch(type.name);
    if (!other || other === norm) continue;
    const distance = levenshtein(norm, other);
    const contained = other.length >= 6
      && (norm.includes(other) || other.includes(norm))
      && Math.abs(norm.length - other.length) <= 4;
    const near = distance <= 2 && Math.abs(norm.length - other.length) <= 2;
    if ((near || contained) && distance < bestDistance) {
      best = type;
      bestDistance = distance;
    }
  }
  return best;
}

export interface NewStrapTypeAssessment {
  ok: boolean;
  name: string;
  message: string | null;
  suggestion: StrapTypeNameLike | null;
}

/** Nome de tipo novo. Bloqueia sufixo de medida e nome quase igual a um tipo existente. */
export function assessNewStrapTypeName(
  rawName: string,
  types: readonly StrapTypeNameLike[],
): NewStrapTypeAssessment {
  const name = String(rawName || '').trim().replace(/\s+/g, ' ');
  if (!name) {
    return { ok: false, name: '', message: 'Informe o nome do tipo, sem a medida.', suggestion: null };
  }
  if (strapTypeNameHasMeasureSuffix(name)) {
    const stripped = name.replace(/\s*\d+(?:\.\d+)?\s*mm$/i, '').trim();
    const suggestion = findStrapTypeByName(stripped, types) || closestStrapType(stripped, types);
    const hint = suggestion
      ? ` Use o tipo ${suggestion.name} e informe a medida no campo ao lado.`
      : ' O tipo é a família (ex.: TIRA CHATA). A medida fica no campo de milímetros.';
    return {
      ok: false,
      name,
      message: `O nome do tipo não pode terminar com a medida.${hint}`,
      suggestion,
    };
  }
  const exact = findStrapTypeByName(name, types);
  if (exact) {
    return {
      ok: false,
      name,
      message: `${exact.name} já existe. Selecione esse tipo em vez de criar outro.`,
      suggestion: exact,
    };
  }
  const close = closestStrapType(name, types);
  if (close) {
    return {
      ok: false,
      name,
      message: `Muito parecido com ${close.name}. Selecione o tipo existente.`,
      suggestion: close,
    };
  }
  return { ok: true, name: name.toUpperCase(), message: null, suggestion: null };
}

export function findStrapMeasureForTypeWidth<T extends StrapMeasureIdentityLike>(
  measures: readonly T[],
  typeId: string,
  widthMm: number,
  exceptId?: string | null,
): T | null {
  if (!typeId || !(Number(widthMm) > 0)) return null;
  return measures.find((measure) => (
    measure.active !== false
    && measure.id !== exceptId
    && measure.strap_type_id === typeId
    && Number(measure.finished_width_mm) === Number(widthMm)
  )) || null;
}

/** Só a overlock de 5 mm é feita na fábrica. As demais nascem no prestador. */
export function defaultStrapOrigin(
  typeName: string,
  widthMm: number,
): 'fabrica' | 'prestador' {
  const norm = normalizeForSearch(typeName);
  if (norm.includes('overlock') && Number(widthMm) === 5) return 'fabrica';
  return 'prestador';
}

export function strapMeasureWizardCanFinish(input: {
  typeName: string;
  widthMm: number;
  creatingType: boolean;
  typeAccepted: boolean;
  skipOrigin: boolean;
  origin: 'fabrica' | 'prestador';
  contractorId?: string | null;
  napaGroupId?: string | null;
  yieldMPerM: number;
  bandMm: number;
  laborCostPerM?: number | null;
  /** Quem não vê valor financeiro não informa mão de obra; a medida fica incompleta. */
  canPriceLabor?: boolean;
}): boolean {
  if (!String(input.typeName || '').trim() || !(Number(input.widthMm) > 0)) return false;
  if (input.creatingType && !input.typeAccepted) return false;
  if (input.skipOrigin) return true;
  if (!input.napaGroupId) return false;
  if (!(Number(input.yieldMPerM) > 0) || !(Number(input.bandMm) > 0)) return false;
  if (input.origin === 'prestador' && !input.contractorId) return false;
  if (
    input.origin === 'prestador'
    && input.contractorId
    && input.canPriceLabor !== false
    && !(Number(input.laborCostPerM) > 0)
  ) return false;
  if (input.origin === 'fabrica' && defaultStrapOrigin(input.typeName, input.widthMm) !== 'fabrica') {
    return false;
  }
  return true;
}

interface OriginRecipeLike {
  measure_id: string;
  status: string;
  valid_from?: string | null;
  valid_to?: string | null;
}

interface OriginVariantLike {
  measure_id: string;
  status: string;
  identity_basis?: string | null;
  internal_production_enabled?: boolean | null;
}

function recipeIsCurrent(recipe: OriginRecipeLike, now: number): boolean {
  if (recipe.status !== 'approved' || recipe.valid_from == null) return false;
  const from = Date.parse(recipe.valid_from);
  if (!Number.isFinite(from) || from > now) return false;
  if (recipe.valid_to == null) return true;
  const to = Date.parse(recipe.valid_to);
  return Number.isFinite(to) && to > now;
}

/**
 * Medida de napa sem receita aprovada e sem variante reference_base ativa.
 * Tira pronta (sempre_sku_acabado) e tira sem napa não entram neste selo.
 */
export function strapMeasureOriginIncomplete(input: {
  measureId: string;
  origemPadrao?: string | null;
  usesNapa?: boolean;
  recipes: readonly OriginRecipeLike[];
  variants: readonly OriginVariantLike[];
  now?: number;
}): boolean {
  if (input.usesNapa === false) return false;
  if (input.origemPadrao === 'sempre_sku_acabado') return false;
  const now = input.now ?? Date.now();
  const hasRecipe = input.recipes.some((recipe) => (
    recipe.measure_id === input.measureId && recipeIsCurrent(recipe, now)
  ));
  if (hasRecipe) return false;
  const hasVariant = input.variants.some((variant) => (
    variant.measure_id === input.measureId
    && variant.status === 'active'
    && variant.identity_basis !== 'finished_product_group'
    && variant.internal_production_enabled === true
  ));
  return !hasVariant;
}

/** Prestador escolhido, sem mão de obra e sem receita: quem não vê preço deixa a medida incompleta. */
export function strapMeasureLaborIncomplete(input: {
  measureId: string;
  origemPadrao?: string | null;
  usesNapa?: boolean;
  strapOrigin?: string | null;
  hasContractor?: boolean;
  laborCostPerM?: number | null;
  recipes: readonly OriginRecipeLike[];
  variants: readonly OriginVariantLike[];
  now?: number;
}): boolean {
  if (!input.hasContractor || input.strapOrigin !== 'prestador') return false;
  if (Number(input.laborCostPerM) > 0) return false;
  return strapMeasureOriginIncomplete(input);
}
