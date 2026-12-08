import {
  applyCanonicalTechnicalStrapMeasure,
  applyTechnicalStrapIdentity,
  hasCanonicalTechnicalStrapIdentity,
  isUuid,
  type TechnicalStrapLineLike,
  type TechnicalStrapMeasureLike,
  type TechnicalStrapTypeLike,
} from '@/lib/technicalStrapLines';
import { strapIdentityBasis, type StrapIdentityBasis } from '@/lib/strapIdentity';
import { hasStrapFamilyGroup, hasTechnicalStrapLineIdentity } from '@/lib/strapInventorySelection';
import { normalizeForSearch } from '@/lib/searchUtils';

export interface TechnicalStrapSourceCatalog {
  types: readonly { id: string; name?: string | null; active?: boolean | null }[];
  measures: readonly TechnicalStrapMeasureLike[];
  variants: readonly {
    measure_id: string;
    base_group_id: string;
    identity_basis?: StrapIdentityBasis | null;
    internal_production_enabled?: boolean | null;
    finished_product_id?: string | null;
    status: string;
  }[];
  recipes: readonly { measure_id: string; status: string; valid_from?: string | null; valid_to?: string | null }[];
  products: readonly {
    id: string;
    name?: string | null;
    group_id?: string | null;
    active?: boolean | null;
    unit?: string | null;
  }[];
  groups: readonly { id: string; name: string }[];
}

export interface TechnicalStrapSourcePolicy {
  loaded: boolean;
  allowsReferenceBase: boolean;
  finishedGroups: Array<{ id: string; name: string }>;
}

function widthLeafToken(widthMm: number): string {
  return `${Math.round(widthMm)}mm`;
}

/**
 * SKU acabado sem variante Hub (ELÁSTICO ESPECIAL G, Strass pós-45600):
 * o grupo-folha do estoque já carrega os metros. Casa família do tipo +
 * bitola da medida com SKUs lineares ativos cujo nome ainda cita a família.
 */
function buyReadyGroupsFromInventory(
  catalog: TechnicalStrapSourceCatalog,
  type: { id: string; name?: string | null },
  measure: TechnicalStrapMeasureLike,
): Array<{ id: string; name: string }> {
  if (measure.origem_padrao !== 'sempre_sku_acabado') return [];
  const typeName = (type.name || '').trim();
  if (!typeName) return [];
  const typeNorm = normalizeForSearch(typeName);
  const width = Number(measure.finished_width_mm);
  const widthNorm = width > 0 ? widthLeafToken(width) : '';

  const groupIds = new Set<string>();
  const groupNameById = new Map(catalog.groups.map((group) => [group.id, group.name]));
  for (const product of catalog.products) {
    if (product.active === false || product.unit !== 'm' || !product.group_id) continue;
    const productNorm = normalizeForSearch(product.name);
    const groupNorm = normalizeForSearch(groupNameById.get(product.group_id) || '');
    // SKUs de Strass 15MM se chamam só pela cor ("Cristal com fundo branco");
    // a família está no nome do grupo.
    if (!productNorm.includes(typeNorm) && !groupNorm.includes(typeNorm)) continue;
    groupIds.add(product.group_id);
  }
  if (groupIds.size === 0) return [];

  const candidates = catalog.groups.filter((group) => groupIds.has(group.id));
  // Com bitola explícita, só a folha daquela largura (ex.: "25MM" ou
  // "ELÁSTICO ESPECIAL G 25MM"). Sem bitola, qualquer folha da família —
  // nunca o container homônimo da família.
  // Folhas do piloto ELÁSTICO ESPECIAL G se chamam só "25MM". Também aceita
  // "TIRA STRASS 15MM" quando os SKUs já filtraram a família pelo typeName.
  const picked = widthNorm
    ? candidates.filter((group) => {
      const nameNorm = normalizeForSearch(group.name);
      return nameNorm === widthNorm
        || nameNorm.endsWith(` ${widthNorm}`)
        || nameNorm.endsWith(widthNorm);
    })
    : candidates.filter((group) => normalizeForSearch(group.name) !== typeNorm);

  return picked
    .map((group) => {
      const nameNorm = normalizeForSearch(group.name);
      const looksLikeBareWidth = /^\d+mm$/.test(nameNorm);
      return {
        id: group.id,
        name: looksLikeBareWidth ? `${typeName} · ${group.name}` : group.name,
      };
    })
    .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'));
}

/** A medida, seus cadastros produtivos e os UUIDs definem as origens possíveis. */
export function technicalStrapSourcePolicy(
  catalog: TechnicalStrapSourceCatalog | null | undefined,
  measureId: string | null | undefined,
  now: number = Date.now(),
): TechnicalStrapSourcePolicy {
  const unavailable = { loaded: !!catalog, allowsReferenceBase: false, finishedGroups: [] as Array<{ id: string; name: string }> };
  if (!catalog) return unavailable;
  if (!measureId) return { loaded: false, allowsReferenceBase: false, finishedGroups: [] };
  const measure = catalog.measures.find(entry => entry.id === measureId && entry.active !== false);
  const type = catalog.types.find(entry => entry.id === measure?.strap_type_id && entry.active !== false);
  if (!measure || !type) return unavailable;
  const activeVariants = catalog.variants.filter(variant => variant.measure_id === measure.id && variant.status === 'active');
  // Tira pronta (sempre_sku_acabado) nunca vira artesanal por receita/variante
  // residual no Hub — é o caso do Strass 15 mm, que tinha receitas de napa.
  const allowsReferenceBase = measure.origem_padrao === 'sempre_sku_acabado'
    ? false
    : activeVariants.some(variant => (
      strapIdentityBasis(variant) === 'reference_base' && variant.internal_production_enabled === true
    )) || catalog.recipes.some(recipe => recipe.measure_id === measure.id && recipe.status === 'approved'
      && recipe.valid_from != null && Date.parse(recipe.valid_from) <= now
      && (recipe.valid_to == null || Date.parse(recipe.valid_to) > now));
  const finishedGroupIds = new Set(activeVariants
    .filter(variant => variant.identity_basis === 'finished_product_group'
      && catalog.products.some(product => product.id === variant.finished_product_id
        && product.group_id === variant.base_group_id && product.active !== false && product.unit === 'm'))
    .map(variant => variant.base_group_id));
  const fromVariants = catalog.groups.filter(group => finishedGroupIds.has(group.id))
    .map(group => ({ id: group.id, name: group.name }));
  // Inventário só preenche quando a medida buy-ready ainda NÃO tem linha de
  // variante Hub (ELÁSTICO ESPECIAL G). Se a variante existe e está inválida,
  // a origem some — não inventar grupo por nome (Strass / testes de exclusão).
  const hasFinishedVariantRows = catalog.variants.some((variant) => (
    variant.measure_id === measure.id
    && variant.identity_basis === 'finished_product_group'
  ));
  const fromInventory = fromVariants.length > 0 || hasFinishedVariantRows
    ? []
    : buyReadyGroupsFromInventory(catalog, type, measure);
  const finishedById = new Map<string, { id: string; name: string }>();
  for (const group of [...fromVariants, ...fromInventory]) {
    if (!finishedById.has(group.id)) finishedById.set(group.id, group);
  }
  return {
    loaded: true,
    allowsReferenceBase,
    finishedGroups: Array.from(finishedById.values())
      .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR')),
  };
}

export interface TechnicalStrapStockGroupHint {
  id?: string | null;
  is_artisanal_strap?: boolean | null;
  strap_origin?: string | null;
}

export interface TechnicalStrapSourceContext {
  group?: TechnicalStrapStockGroupHint | null;
  measure?: Pick<TechnicalStrapMeasureLike, 'origem_padrao' | 'finished_width_mm' | 'display_name'> | null;
}

export interface TechnicalStrapSourceDecision {
  allowed: boolean;
  blockMessage: string | null;
  warning: string | null;
}

export function isArtisanalStrapStockGroup(
  group: TechnicalStrapStockGroupHint | null | undefined,
): boolean {
  if (!group) return false;
  if (group.is_artisanal_strap === true) return true;
  const origin = String(group.strap_origin || '').trim().toLowerCase();
  return origin === 'prestador' || origin === 'fabrica';
}

function lineStockGroupId(line: TechnicalStrapLineLike): string | null {
  const extended = line as TechnicalStrapLineLike & { group_id?: string | null };
  // Mesma ordem do banco: identity_group_id e, só se faltar, group_id.
  if (isUuid(line.identity_group_id)) return line.identity_group_id;
  if (isUuid(extended.group_id)) return extended.group_id;
  return null;
}

function measureWidthLabel(
  measure: TechnicalStrapSourceContext['measure'],
): string {
  const width = Number(measure?.finished_width_mm);
  if (width > 0) {
    const label = Number.isInteger(width) ? String(width) : String(width).replace('.', ',');
    return `${label} mm`;
  }
  const name = measure?.display_name?.trim();
  return name || 'desta medida';
}

export function technicalStrapMissingOriginWarning(
  measure: TechnicalStrapSourceContext['measure'],
): string {
  return `Medida ${measureWidthLabel(measure)} sem receita de napa no Hub — custo de material da tira não será calculado até cadastrar`;
}

/**
 * reference_base sem receita/variante no Hub continua válido quando o grupo
 * de estoque já é tira artesanal (R4: o grupo é a identidade; o Hub é ponte).
 * O aviso não bloqueia o save. Tira pronta e linha sem grupo continuam bloqueadas.
 */
export function technicalStrapSourceDecision(
  line: TechnicalStrapLineLike,
  policy: TechnicalStrapSourcePolicy,
  context?: TechnicalStrapSourceContext | null,
): TechnicalStrapSourceDecision {
  const label = line.label?.trim() || 'Tira';
  const basis = strapIdentityBasis(line);
  const stockGroupId = lineStockGroupId(line);

  // Buy-ready já pinado no grupo de estoque (R4): válido mesmo sem medida Hub.
  if (strapIdentityBasis(line) === 'finished_product_group' && line.identity_group_id) {
    if (!policy.loaded || policy.finishedGroups.length === 0) {
      return { allowed: true, blockMessage: null, warning: null };
    }
    const listed = policy.finishedGroups.some((group) => group.id === line.identity_group_id);
    return listed
      ? { allowed: true, blockMessage: null, warning: null }
      : {
        allowed: false,
        blockMessage: `${label}: o grupo escolhido não é uma origem válida desta medida. Selecione o grupo acabado.`,
        warning: null,
      };
  }

  if (!policy.loaded) {
    return {
      allowed: false,
      blockMessage: `${label}: o catálogo de tiras ainda não carregou. Atualize o catálogo e tente de novo.`,
      warning: null,
    };
  }

  if (basis === 'reference_base') {
    if (policy.allowsReferenceBase) {
      return { allowed: true, blockMessage: null, warning: null };
    }
    const buyReady = context?.measure?.origem_padrao === 'sempre_sku_acabado'
      || policy.finishedGroups.length > 0;
    if (buyReady) {
      return {
        allowed: false,
        blockMessage: `${label}: esta medida é tira pronta. Escolha o grupo do produto acabado — ela não usa napa.`,
        warning: null,
      };
    }
    const group = context?.group;
    const groupMatches = !!group?.id && !!stockGroupId && group.id === stockGroupId;
    const artisanalGap = !!context?.measure
      && groupMatches
      && isArtisanalStrapStockGroup(group)
      && hasStrapFamilyGroup(line);
    if (artisanalGap) {
      return {
        allowed: true,
        blockMessage: null,
        warning: technicalStrapMissingOriginWarning(context?.measure),
      };
    }
    if (!stockGroupId) {
      return {
        allowed: false,
        blockMessage: `${label}: escolha o tipo/família da tira.`,
        warning: null,
      };
    }
    return {
      allowed: false,
      blockMessage: `${label}: o grupo escolhido não é tira de prestador nem de fábrica, e a medida não tem receita no Hub.`,
      warning: null,
    };
  }

  const listed = policy.finishedGroups.some((group) => group.id === line.identity_group_id);
  if (listed) return { allowed: true, blockMessage: null, warning: null };
  if (!line.identity_group_id) {
    return {
      allowed: false,
      blockMessage: `${label}: selecione o grupo do produto acabado.`,
      warning: null,
    };
  }
  return {
    allowed: false,
    blockMessage: `${label}: o grupo escolhido não é uma origem válida desta medida. Selecione o grupo acabado.`,
    warning: null,
  };
}

export function isTechnicalStrapSourceAllowed(
  line: TechnicalStrapLineLike,
  policy: TechnicalStrapSourcePolicy,
  context?: TechnicalStrapSourceContext | null,
): boolean {
  return technicalStrapSourceDecision(line, policy, context).allowed;
}

/** Motivo real quando a família já está escolhida mas a identidade da linha não fecha. */
export function technicalStrapIdentityGapMessage(
  line: TechnicalStrapLineLike,
  measures: TechnicalStrapMeasureLike[],
  types: TechnicalStrapTypeLike[],
): string | null {
  if (hasTechnicalStrapLineIdentity(line, measures, types)) return null;
  const label = line.label?.trim() || 'Tira';
  if (!isUuid(line.measure_id)) {
    return `${label}: o grupo está na ficha, mas não há medida correspondente no Hub. Cadastre a medida em Tiras artesanais ou atualize o catálogo.`;
  }
  if (strapIdentityBasis(line) === 'finished_product_group' && !isUuid(line.identity_group_id)) {
    return `${label}: selecione o grupo do produto acabado.`;
  }
  if (!hasCanonicalTechnicalStrapIdentity(line, measures, types)) {
    return `${label}: a medida do Hub não confere com o tipo escolhido. Atualize o catálogo e selecione o grupo de novo.`;
  }
  return `${label}: a identidade da tira está incompleta. Selecione o grupo de novo.`;
}

/** Só a troca explícita de medida normaliza a origem; abrir ficha não a reescreve. */
export function applyTechnicalStrapMeasureWithSource<T extends TechnicalStrapLineLike>(
  line: T,
  measure: TechnicalStrapMeasureLike,
  catalog: TechnicalStrapSourceCatalog,
): T {
  const measured = applyCanonicalTechnicalStrapMeasure(line, measure);
  const policy = technicalStrapSourcePolicy(catalog, measure.id);
  const basis = strapIdentityBasis(line);
  const readyMade = measure.origem_padrao === 'sempre_sku_acabado' || !policy.allowsReferenceBase;
  const nextBasis = readyMade
    ? 'finished_product_group'
    : basis === 'reference_base' && policy.allowsReferenceBase
      ? 'reference_base'
      : basis === 'finished_product_group' && policy.finishedGroups.length > 0
        ? 'finished_product_group'
        : policy.allowsReferenceBase
          ? 'reference_base'
          : policy.finishedGroups.length > 0
            ? 'finished_product_group'
            : null;
  if (!nextBasis) return measured;
  const selectedGroup = policy.finishedGroups.find(group => group.id === line.identity_group_id);
  const groupId = nextBasis === 'finished_product_group'
    ? selectedGroup?.id || (policy.finishedGroups.length === 1 ? policy.finishedGroups[0].id : null)
    : null;
  return {
    ...applyTechnicalStrapIdentity(measured, nextBasis, groupId),
    internal_production_enabled: nextBasis === 'reference_base',
  };
}
