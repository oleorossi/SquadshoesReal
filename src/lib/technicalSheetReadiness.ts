import { requiresUpperCut } from '@/lib/upperCutEligibility';

export type TechnicalSheetReadinessStageKey =
  | 'identity'
  | 'engineering'
  | 'stock'
  | 'production'
  | 'release';

export type TechnicalSheetReadinessTab =
  | 'id'
  | 'engineering'
  | 'production'
  | 'costs'
  | 'range-aviamento';

export interface TechnicalSheetReadinessStage {
  key: TechnicalSheetReadinessStageKey;
  label: string;
  tab: TechnicalSheetReadinessTab;
  ready: boolean;
  issues: string[];
}

export interface TechnicalSheetAuditSignals {
  unit_configuration_issue?: boolean;
  area_material_width_missing?: boolean;
  sole_driven_but_specs_missing?: boolean;
  upper_per_size_partial_no_fallback?: boolean;
}

export interface TechnicalSheetReadinessInput {
  [key: string]: unknown;
  id?: string;
  name?: unknown;
  shoe_category?: unknown;
  status_ficha?: unknown;
  ncm?: unknown;
  primary_sole_id?: unknown;
  sole_consumption?: unknown;
  has_straps?: unknown;
  strap_colors?: unknown;
  upper_material?: unknown;
  upper_material_group_id?: unknown;
  upper_material_product_id?: unknown;
  upper_consumption?: unknown;
  upper_consumption_per_size?: unknown;
  components_accessories?: unknown;
  requires_cutting_cabedal?: unknown;
  insole_ready_made?: unknown;
  insole_material?: unknown;
  sole_drives_consumption?: unknown;
  insole_consumption?: unknown;
  insole_consumption_per_size?: unknown;
  production_sectors?: unknown;
  /** Nomes das linhas-rascunho ativas ainda sem product_id (aba Precificação). */
  unlinked_draft_materials?: unknown;
}

const hasPositiveScalar = (value: unknown): boolean => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0;
};

const hasPositiveMap = (value: unknown): boolean => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.values(value as Record<string, unknown>).some(hasPositiveScalar);
};

const hasConsumption = (scalar: unknown, perSize: unknown): boolean =>
  hasPositiveScalar(scalar) || hasPositiveMap(perSize);

const hasValidNcm = (value: unknown): boolean => /^\d{8}$/.test(String(value || '').trim());

const hasConfiguredStrap = (line: unknown): boolean => {
  if (!line || typeof line !== 'object' || Array.isArray(line)) return false;
  const strap = line as Record<string, unknown>;
  const hasIdentity = Boolean(strap.measure_id || strap.group_id);
  const hasMeasure = hasPositiveScalar(strap.consumption)
    || hasPositiveMap(strap.consumption_per_size);
  return hasIdentity && hasMeasure;
};

const RELEASE_STATUSES = new Set(['validada', 'publicada']);
const UPPER_PRODUCTION_SECTORS = new Set(['corte cabedal', 'costura cabedal']);

function unlinkedDraftMaterialNames(sheet: TechnicalSheetReadinessInput): string[] {
  if (!Array.isArray(sheet.unlinked_draft_materials)) return [];
  return sheet.unlinked_draft_materials
    .map((name) => String(name || '').trim())
    .filter(Boolean);
}

export function evaluateTechnicalSheetReadiness(
  sheet: TechnicalSheetReadinessInput,
  audit?: TechnicalSheetAuditSignals | null,
): TechnicalSheetReadinessStage[] {
  const identityIssues: string[] = [];
  if (!String(sheet.name || '').trim()) identityIssues.push('referência');
  if (!String(sheet.shoe_category || '').trim()) identityIssues.push('categoria');
  // NCM é exigido na TRANSIÇÃO para validada/publicada — não depois que já
  // publicou. Senão a rail só reclama quando o dano comercial já está feito.
  if (RELEASE_STATUSES.has(String(sheet.status_ficha || '')) && !hasValidNcm(sheet.ncm)) {
    identityIssues.push('NCM válido');
  }

  const engineeringIssues: string[] = [];
  if (!sheet.primary_sole_id) engineeringIssues.push('solado principal');
  if (!hasPositiveScalar(sheet.sole_consumption)) engineeringIssues.push('consumo do solado');

  let strapIssues = false;
  const straps = Array.isArray(sheet.strap_colors) ? sheet.strap_colors : [];
  const requiresStraps = sheet.has_straps === true || straps.length > 0;
  if (requiresStraps) {
    if (straps.length === 0 || straps.some((line: unknown) => !hasConfiguredStrap(line))) {
      engineeringIssues.push('tiras com identidade e consumo');
      strapIssues = true;
    }
  }

  // Cabedal e tiras são requisitos independentes. Modelo somente de tiras não
  // precisa inventar cabedal; porém, assim que a rota viva ou qualquer sinal
  // estrutural exige cabedal, validamos identidade E consumo. O flag legado
  // `requires_cutting_cabedal` pode estar stale e não participa desta decisão.
  const hasUpperIdentity = String(sheet.upper_material || '').trim().length > 0
    || Boolean(sheet.upper_material_group_id)
    || Boolean(sheet.upper_material_product_id);
  const hasUpperConsumption = hasConsumption(sheet.upper_consumption, sheet.upper_consumption_per_size);
  const hasUpperProductionRoute = Array.isArray(sheet.production_sectors)
    && sheet.production_sectors.some((sector) => (
      UPPER_PRODUCTION_SECTORS.has(String(sector || '').trim().toLowerCase())
    ));
  const requiresUpper = !requiresStraps
    || hasUpperProductionRoute
    || requiresUpperCut(sheet);
  if (requiresUpper) {
    if (!hasUpperIdentity) engineeringIssues.push('material do cabedal');
    if (!hasUpperConsumption) {
      engineeringIssues.push('consumo do cabedal');
    }
  }

  if (!sheet.insole_ready_made) {
    if (!String(sheet.insole_material || '').trim()) engineeringIssues.push('material da palmilha');
    if (!sheet.sole_drives_consumption
      && !hasConsumption(sheet.insole_consumption, sheet.insole_consumption_per_size)) {
      engineeringIssues.push('consumo da palmilha');
    }
  }
  if (audit?.sole_driven_but_specs_missing) engineeringIssues.push('consumos por numeração do solado');
  if (audit?.upper_per_size_partial_no_fallback) engineeringIssues.push('grade completa do cabedal');

  const unlinkedMaterials = unlinkedDraftMaterialNames(sheet);
  const stockIssues: string[] = [];
  // Auditoria ausente ≠ estoque pronto. Sem o sinal, a etapa fica pendente
  // em vez de pintar verde por omissão.
  if (audit == null) {
    stockIssues.push('auditoria de estoque');
  } else {
    if (audit.unit_configuration_issue) stockIssues.push('unidade ou conversão de estoque');
    if (audit.area_material_width_missing) stockIssues.push('largura de material de área');
  }
  if (unlinkedMaterials.length > 0) {
    stockIssues.push(`vínculo na Precificação (${unlinkedMaterials.join(', ')})`);
  }

  const productionIssues: string[] = [];
  if (!Array.isArray(sheet.production_sectors) || sheet.production_sectors.length === 0) {
    productionIssues.push('rota de setores');
  }

  const releaseIssues: string[] = [];
  if (!RELEASE_STATUSES.has(String(sheet.status_ficha || ''))) {
    releaseIssues.push('validação da engenharia');
  } else if (unlinkedMaterials.length > 0) {
    releaseIssues.push('vínculo de materiais na Precificação');
  }

  return [
    { key: 'identity', label: 'Identificação', tab: 'id', ready: identityIssues.length === 0, issues: identityIssues },
    {
      key: 'engineering',
      label: 'Engenharia',
      tab: strapIssues ? 'range-aviamento' : 'engineering',
      ready: engineeringIssues.length === 0,
      issues: engineeringIssues,
    },
    {
      key: 'stock',
      label: 'Estoque',
      tab: unlinkedMaterials.length > 0 ? 'costs' : 'engineering',
      ready: stockIssues.length === 0,
      issues: stockIssues,
    },
    { key: 'production', label: 'Produção', tab: 'production', ready: productionIssues.length === 0, issues: productionIssues },
    { key: 'release', label: 'Liberação', tab: 'id', ready: releaseIssues.length === 0, issues: releaseIssues },
  ];
}

export function firstBlockingReadinessStage(
  sheet: TechnicalSheetReadinessInput,
  audit?: TechnicalSheetAuditSignals | null,
): TechnicalSheetReadinessStage | undefined {
  return evaluateTechnicalSheetReadiness(sheet, audit).find((stage) => !stage.ready);
}

export function buildBulkSolePatch(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
  soleName: string,
  overwrite: boolean,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  const mayReplaceSole = overwrite || !target.sole_material;

  if (mayReplaceSole && target.sole_material !== soleName) patch.sole_material = soleName;
  if (source.primary_sole_id && mayReplaceSole && target.primary_sole_id !== source.primary_sole_id) {
    patch.primary_sole_id = source.primary_sole_id;
  }
  if (source.sole_group_id && mayReplaceSole && target.sole_group_id !== source.sole_group_id) {
    patch.sole_group_id = source.sole_group_id;
  }
  if (hasPositiveScalar(source.sole_consumption) && (overwrite || !hasPositiveScalar(target.sole_consumption))) {
    if (Number(target.sole_consumption) !== Number(source.sole_consumption)) {
      patch.sole_consumption = Number(source.sole_consumption);
    }
  }
  if (source.sole_process && (overwrite || !target.sole_process) && target.sole_process !== source.sole_process) {
    patch.sole_process = source.sole_process;
  }
  return patch;
}
