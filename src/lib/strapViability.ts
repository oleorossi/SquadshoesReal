/**
 * Viabilidade de tira / componente direto: a linha só pode ser salva se gera
 * consumo e uma ordem — OC (Comprar pronto) ou OS (Prestador).
 *
 * A regra mora no banco (`public.strap_line_viability`, a mesma fonte do motor
 * de tiras). Aqui só tipamos, agrupamos e escolhemos a correção sugerida.
 */
import { supabase } from '@/integrations/supabase/client';
import { avisoFichaHref, withReturnTo } from '@/lib/avisoHref';
import { searchMatchesAllTerms } from '@/lib/searchUtils';

export type StrapViabilityOrigin = 'prestador' | 'comprar_pronto';

export interface StrapViabilityReason {
  code: string | null;
  origin?: StrapViabilityOrigin | null;
  message: string | null;
}

export interface StrapViabilityOption {
  ok: boolean;
  code: string | null;
  message: string | null;
}

export interface StrapLineViability {
  line_id: string | null;
  measure_id?: string | null;
  base_group_id?: string | null;
  color_id?: string | null;
  label: string;
  group_name: string;
  color: string | null;
  scope: 'ficha' | 'pv';
  identity_basis: 'reference_base' | 'finished_product_group';
  origin: StrapViabilityOrigin;
  default_origin: StrapViabilityOrigin;
  viable: boolean;
  options: { prestador: StrapViabilityOption; comprar_pronto: StrapViabilityOption };
  reasons: StrapViabilityReason[];
  warnings: StrapViabilityReason[];
}

export interface DirectComponentViability {
  product_id: string | null;
  label: string;
  viable: boolean;
  reasons: StrapViabilityReason[];
}

export interface TechnicalSheetViability {
  viable: boolean;
  straps: StrapLineViability[];
  components: DirectComponentViability[];
}

export type StrapViabilityIssueKind = 'ficha' | 'pv' | 'componente';

export interface StrapViabilityIssue {
  kind: StrapViabilityIssueKind;
  sheet_id: string | null;
  ref: string | null;
  version: number | null;
  sale_order_id: string | null;
  sale_order_item_id?: string | null;
  order_number: string | null;
  item_color: string | null;
  line_id?: string | null;
  label: string | null;
  group_name: string | null;
  color: string | null;
  origin: StrapViabilityOrigin | null;
  measure_id: string | null;
  base_group_id: string | null;
  base_group_name: string | null;
  color_id: string | null;
  reasons: StrapViabilityReason[] | null;
  options: StrapLineViability['options'] | null;
  fix_key: string;
}

/** Códigos que se resolvem ligando "Comprar pronto" numa variante que já existe. */
const BUY_READY_ENABLE_CODES = new Set([
  'buy_ready_not_enabled',
  'commercial_data_inactive_or_invalid',
]);

/** Códigos de produção pelo prestador (receita / material / variante). */
const PRESTADOR_CODES = new Set([
  'sem_variante_producao',
  'approved_current_recipe_missing',
  'official_base_color_discontinued',
  'official_base_width_invalid',
  'internal_production_disabled',
]);

/**
 * Tiras que a casa SEMPRE faz no prestador (napa enviada, prestador externo
 * devolve a tira). Meia cana nunca é comprada pronta: a correção de uma linha
 * em "Comprar pronto" é trocar a origem para Prestador, não cadastrar item pronto.
 */
const ALWAYS_PRESTADOR_PATTERNS = [/meia[\s-]*cana/i];

export function isAlwaysPrestadorStrap(text: string | null | undefined): boolean {
  const value = String(text ?? '');
  return ALWAYS_PRESTADOR_PATTERNS.some((re) => re.test(value));
}

export type StrapFixAction =
  | { type: 'trocar_prestador'; title: string; detail: string }
  | { type: 'liberar_comprar_pronto'; title: string; detail: string }
  | { type: 'cadastrar_variante'; title: string; detail: string }
  | { type: 'cadastrar_producao'; title: string; detail: string }
  | { type: 'abrir_ficha'; title: string; detail: string }
  | { type: 'abrir_pedido'; title: string; detail: string };

function primaryCode(issue: Pick<StrapViabilityIssue, 'reasons'>): string | null {
  return issue.reasons?.find((r) => r.code && r.code !== 'motor_descarta')?.code
    ?? issue.reasons?.[0]?.code
    ?? null;
}

/** Escolhe a correção sugerida para uma linha inviável. */
export function suggestStrapFix(issue: Pick<StrapViabilityIssue,
  'kind' | 'origin' | 'reasons' | 'options' | 'group_name' | 'label' | 'base_group_name'>): StrapFixAction {
  if (issue.kind === 'componente') {
    return {
      type: 'abrir_ficha',
      title: 'Escolher o item do componente',
      detail: 'Abra a ficha e escolha um SKU ativo para o componente.',
    };
  }
  const code = primaryCode(issue);
  const alwaysPrestador = isAlwaysPrestadorStrap(issue.group_name) || isAlwaysPrestadorStrap(issue.label);
  const prestadorOk = issue.options?.prestador?.ok === true;

  if (issue.origin === 'comprar_pronto' && (alwaysPrestador || prestadorOk)) {
    return {
      type: 'trocar_prestador',
      title: 'Trocar para Prestador',
      detail: alwaysPrestador
        ? 'Esta tira é feita no prestador (a napa vai e a tira volta). Troque a origem do pedido para Prestador.'
        : 'O Prestador já gera OS para esta tira. Troque a origem para Prestador ou libere o item pronto.',
    };
  }
  if (alwaysPrestador || issue.origin === 'prestador' || (code && PRESTADOR_CODES.has(code))) {
    return {
      type: 'cadastrar_producao',
      title: 'Cadastrar produção no prestador',
      detail: 'Falta receita aprovada (material-base → tira), o SKU do material na cor ou a variante de produção.',
    };
  }
  if (code && BUY_READY_ENABLE_CODES.has(code)) {
    return {
      type: 'liberar_comprar_pronto',
      title: 'Liberar Comprar pronto',
      detail: 'Informe fornecedor e preço por metro do item pronto desta cor.',
    };
  }
  if (code === 'sem_item_pronto' || code === 'motor_descarta') {
    return {
      type: 'cadastrar_variante',
      title: 'Cadastrar o item pronto',
      detail: 'Crie a variante (medida + material + cor) com o produto acabado em metros, fornecedor e preço.',
    };
  }
  return {
    type: issue.kind === 'pv' ? 'abrir_pedido' : 'abrir_ficha',
    title: issue.kind === 'pv' ? 'Revisar no pedido' : 'Revisar na ficha',
    detail: issue.reasons?.[0]?.message ?? 'Cadastro incompleto.',
  };
}

export interface StrapViabilityIssueGroup {
  key: string;
  title: string;
  fix: StrapFixAction;
  reason: string;
  colors: string[];
  affected: string[];
  issues: StrapViabilityIssue[];
}

function issueTitle(issue: StrapViabilityIssue): string {
  if (issue.kind === 'componente') return issue.label || 'Componente';
  const name = issue.group_name || issue.label || 'Tira';
  return issue.base_group_name ? `${name} · ${issue.base_group_name}` : name;
}

export function issueAffectedLabel(issue: StrapViabilityIssue): string {
  if (issue.kind === 'pv') return issue.order_number || 'este pedido';
  const ref = issue.ref || 'Ficha';
  return issue.version ? `${ref} v${issue.version}` : ref;
}

/** Agrupa pela correção: um cadastro (ou uma troca de origem) resolve vários. */
export function groupStrapViabilityIssues(issues: readonly StrapViabilityIssue[]): StrapViabilityIssueGroup[] {
  const groups = new Map<string, StrapViabilityIssueGroup>();
  for (const issue of issues) {
    const fix = suggestStrapFix(issue);
    const reason = issue.reasons?.[0]?.message || 'cadastro incompleto';
    // Cor fica DENTRO do grupo quando a correção é por variante (uma cor por
    // cadastro, mas a mesma tela resolve todas); fora disso, agrupa por tira.
    const key = [fix.type, issue.kind === 'componente' ? issue.label : issueTitle(issue), primaryCode(issue) ?? ''].join('|');
    let group = groups.get(key);
    if (!group) {
      group = { key, title: issueTitle(issue), fix, reason, colors: [], affected: [], issues: [] };
      groups.set(key, group);
    }
    group.issues.push(issue);
    const color = issue.color?.trim();
    if (color && !group.colors.includes(color)) group.colors.push(color);
    const affected = issueAffectedLabel(issue);
    if (!group.affected.includes(affected)) group.affected.push(affected);
  }
  return [...groups.values()].sort((a, b) => b.issues.length - a.issues.length || a.title.localeCompare(b.title, 'pt-BR'));
}

/** Filtro vindo do aviso do "A fazer" (`?pv=<id>`) ou da ficha (`?ficha=<id>`). */
export function filterStrapViabilityIssues(
  issues: readonly StrapViabilityIssue[],
  filter: { pv?: string | null; ficha?: string | null; search?: string | null },
): StrapViabilityIssue[] {
  return issues.filter((issue) => {
    if (filter.pv && issue.sale_order_id !== filter.pv) return false;
    if (filter.ficha && issue.sheet_id !== filter.ficha) return false;
    return searchMatchesAllTerms(
      filter.search,
      [issue.ref, issue.order_number, issue.label, issue.group_name, issue.color, issue.base_group_name]
        .filter(Boolean).join(' '),
    );
  });
}

/** Link para a tela que aplica a correção, voltando para a Correção. */
export function strapFixHref(issue: StrapViabilityIssue, returnTo?: string | null): string | null {
  if (issue.kind === 'pv' && issue.sale_order_id) {
    return withReturnTo(`/sales/edit/${issue.sale_order_id}`, returnTo);
  }
  if (issue.sheet_id) return withReturnTo(avisoFichaHref({ sheetId: issue.sheet_id, tab: 'range-aviamento' }), returnTo);
  return null;
}

/** Editor do Hub de Tiras já preenchido com medida + material + cor da linha. */
export function hubEditorHref(issue: Pick<StrapViabilityIssue, 'kind' | 'measure_id' | 'base_group_id' | 'color_id'>, purpose: 'stock_variant' | 'conversion', returnTo?: string | null) {
  const params = new URLSearchParams({ editor: '1', mode: 'create', origin: issue.kind === 'pv' ? 'pv' : 'hub', purpose });
  params.set('tab', purpose === 'conversion' ? 'cadastro' : 'variantes');
  if (issue.measure_id) params.set('measureId', issue.measure_id);
  if (issue.base_group_id) params.set('baseGroupId', issue.base_group_id);
  if (issue.color_id) params.set('colorId', issue.color_id);
  return withReturnTo(`/tiras-artesanais?${params.toString()}`, returnTo);
}

export function correctionQueueHref(filter: { pv?: string | null; ficha?: string | null } = {}): string {
  const params = new URLSearchParams({ tab: 'correcao' });
  if (filter.pv) params.set('pv', filter.pv);
  if (filter.ficha) params.set('ficha', filter.ficha);
  return `/tiras-artesanais?${params.toString()}`;
}

/**
 * Linhas novas/alteradas desde o último save — só elas travam (mesma regra do
 * gatilho do banco). Linhas legadas intactas viram aviso, não bloqueio.
 */
export function changedStrapLineIds(
  before: ReadonlyArray<Record<string, unknown>> | null | undefined,
  after: ReadonlyArray<Record<string, unknown>> | null | undefined,
): Set<string> {
  const keyOf = (line: Record<string, unknown>) => String(line.technical_strap_line_id || line.id || '');
  const fingerprint = (line: Record<string, unknown>) => JSON.stringify([
    line.measure_id ?? null, line.identity_basis ?? null, line.identity_group_id ?? null, line.group_id ?? null,
    line.base_group_id ?? null, line.material_mode ?? null, line.material_group_id ?? null,
    line.color_id ?? null, line.pv_origem ?? null, line.finished_product_id ?? null,
  ]);
  const prev = new Map((before ?? []).map((line) => [keyOf(line), fingerprint(line)]));
  const changed = new Set<string>();
  for (const line of after ?? []) {
    const key = keyOf(line);
    if (!key) continue;
    if (prev.get(key) !== fingerprint(line)) changed.add(key);
  }
  return changed;
}

type RpcClient = {
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>;
};
const db = supabase as unknown as RpcClient;

/** Migration ainda não aplicada: não trava (o banco é quem manda). */
export function isMissingRpcError(error: { message?: string; code?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === 'PGRST202' || error.code === '42883'
    || /could not find the function|function .* does not exist/i.test(error.message ?? '');
}

export async function checkTechnicalSheetViability(args: {
  strapColors: unknown[];
  directComponents: unknown[];
  strapBaseGroupId?: string | null;
}): Promise<TechnicalSheetViability | null> {
  const { data, error } = await db.rpc('check_technical_sheet_viability', {
    p_strap_colors: args.strapColors ?? [],
    p_direct_components: args.directComponents ?? [],
    p_strap_base_group_id: args.strapBaseGroupId || null,
  });
  if (isMissingRpcError(error)) return null;
  if (error) throw new Error(error.message);
  return data as TechnicalSheetViability;
}

export async function checkStrapLinesViability(args: {
  lines: unknown[];
  scope: 'ficha' | 'pv';
  sourcing?: Record<string, unknown> | null;
  sheetBaseGroupId?: string | null;
}): Promise<StrapLineViability[] | null> {
  const { data, error } = await db.rpc('check_strap_lines_viability', {
    p_lines: args.lines ?? [],
    p_scope: args.scope,
    p_sourcing: args.sourcing ?? null,
    p_sheet_base_group_id: args.sheetBaseGroupId || null,
  });
  if (isMissingRpcError(error)) return null;
  if (error) throw new Error(error.message);
  return (data ?? []) as StrapLineViability[];
}

export async function fetchStrapViabilityIssues(): Promise<StrapViabilityIssue[] | null> {
  const { data, error } = await db.rpc('list_strap_viability_issues');
  if (isMissingRpcError(error)) return null;
  if (error) throw new Error(error.message);
  return (data ?? []) as StrapViabilityIssue[];
}

export interface EnableBuyReadyInput {
  measureId: string;
  baseGroupId: string;
  colorId: string;
  supplierId: string;
  purchasePrice: number;
  minOrderQuantity?: number;
  purchaseMultiple?: number;
  preparationDays?: number;
  reason?: string;
}

export async function enableStrapVariantBuyReady(input: EnableBuyReadyInput): Promise<void> {
  const { error } = await db.rpc('enable_strap_variant_buy_ready', {
    p_measure_id: input.measureId,
    p_base_group_id: input.baseGroupId,
    p_color_id: input.colorId,
    p_supplier_id: input.supplierId,
    p_purchase_price: input.purchasePrice,
    p_min_order_quantity: input.minOrderQuantity ?? 1,
    p_purchase_multiple: input.purchaseMultiple ?? 1,
    p_preparation_days: input.preparationDays ?? 0,
    p_reason: input.reason ?? null,
  });
  if (error) throw new Error(error.message);
}

/** Converte uma linha de viabilidade (ficha/PV aberta) num item da fila. */
export function issueFromLine(
  line: StrapLineViability,
  context: Partial<StrapViabilityIssue> & { kind: StrapViabilityIssueKind },
): StrapViabilityIssue {
  return {
    sheet_id: null, ref: null, version: null, sale_order_id: null, order_number: null, item_color: null,
    base_group_name: null,
    ...context,
    line_id: line.line_id,
    label: line.label,
    group_name: line.group_name,
    color: line.color,
    origin: line.origin,
    measure_id: line.measure_id ?? null,
    base_group_id: line.base_group_id ?? null,
    color_id: line.color_id ?? null,
    reasons: line.reasons,
    options: line.options,
    fix_key: [line.origin, line.measure_id, line.base_group_id, line.color_id].join('|'),
  };
}

export interface ViabilityVerdict {
  blocking: StrapViabilityIssue[];
  warnings: StrapViabilityIssue[];
}

/**
 * Separa o resultado da ficha em bloqueio (linha nova/alterada) e aviso
 * (linha legada intacta) — o mesmo critério do gatilho do banco.
 */
export function technicalSheetVerdict(args: {
  result: TechnicalSheetViability | null;
  sheet: { id: string; ref?: string | null; version?: number | null };
  beforeStraps: ReadonlyArray<Record<string, unknown>> | null | undefined;
  afterStraps: ReadonlyArray<Record<string, unknown>> | null | undefined;
  beforeComponents: ReadonlyArray<Record<string, unknown>> | null | undefined;
  afterComponents: ReadonlyArray<Record<string, unknown>> | null | undefined;
}): ViabilityVerdict {
  const verdict: ViabilityVerdict = { blocking: [], warnings: [] };
  if (!args.result) return verdict;
  const changed = changedStrapLineIds(args.beforeStraps, args.afterStraps);
  const context = { kind: 'ficha' as const, sheet_id: args.sheet.id, ref: args.sheet.ref ?? null, version: args.sheet.version ?? null };
  for (const line of args.result.straps ?? []) {
    if (line.viable) {
      const soft = (line.warnings ?? []).filter((warning) => warning.code === 'sem_receita_sem_os');
      if (soft.length > 0) {
        verdict.warnings.push(issueFromLine({ ...line, reasons: soft }, context));
      }
      continue;
    }
    const issue = issueFromLine(line, context);
    (line.line_id && !changed.has(line.line_id) ? verdict.warnings : verdict.blocking).push(issue);
  }
  const previousProducts = new Set((args.beforeComponents ?? []).map((c) => String(c.product_id ?? '')));
  (args.result.components ?? []).forEach((component, idx) => {
    if (component.viable) return;
    const raw = (args.afterComponents ?? [])[idx] ?? {};
    const isNew = !previousProducts.has(String(raw.product_id ?? component.product_id ?? ''));
    const issue: StrapViabilityIssue = {
      ...context,
      kind: 'componente',
      sale_order_id: null, order_number: null, item_color: null,
      line_id: component.product_id, label: component.label, group_name: String(raw.group_name ?? '') || null,
      color: null, origin: null, measure_id: null, base_group_id: null, base_group_name: null, color_id: null,
      reasons: component.reasons, options: null, fix_key: `componente|${component.product_id ?? component.label}`,
    };
    (isNew ? verdict.blocking : verdict.warnings).push(issue);
  });
  return verdict;
}

// ---------------------------------------------------------------------------
// Troca administrativa Comprar pronto → Prestador (PV já aprovado)
// ---------------------------------------------------------------------------

export interface StrapSwitchPreview {
  sale_order_item_id: string;
  sale_order_id: string;
  order_number: string | null;
  order_status: string | null;
  /** editar_pedido = Rascunho (troca no próprio pedido); override_admin = pedido aprovado. */
  mode: 'editar_pedido' | 'override_admin';
  is_admin: boolean;
  line_id: string;
  label: string | null;
  group_name: string | null;
  color: string | null;
  current_origin: StrapViabilityOrigin | null;
  target_origin: 'prestador';
  revision: number;
  can_apply: boolean;
  block_code: string | null;
  block_message: string | null;
  target: {
    strap_variant_id: string;
    recipe_id: string | null;
    recipe_version: number | null;
    confirmed_yield_m_per_m: number | null;
    executor_type: string | null;
    default_contractor_id: string | null;
    transformation_cost_per_m: number | null;
    base_product_id: string | null;
  } | null;
  current_demands: Array<{ id: string; status: string; source_mode: string; gross_required_m: number | null }>;
  purchase_orders: Array<{ oc: string | null; oc_status: string | null; contribution_status: string | null; committed_m: number | null }>;
  service_orders: Array<{ os: string | null; line_status: string | null; sent_at: string | null; meters: number | null }>;
  blockers: unknown[];
  suggested_reason: string;
}

export interface StrapSwitchResult {
  code: string;
  new_demands: Array<{
    id: string;
    status: string;
    recipe_version: number | null;
    yield: number | null;
    gross_required_m: number | null;
    suspension_reason: string | null;
  }>;
  open_pendencies_of_order: number | null;
}

export async function fetchStrapSwitchPreview(
  saleOrderItemId: string,
  lineId: string,
): Promise<StrapSwitchPreview | null> {
  const { data, error } = await db.rpc('preview_strap_line_origin_switch', {
    p_sale_order_item_id: saleOrderItemId,
    p_line_id: lineId,
  });
  if (isMissingRpcError(error)) return null;
  if (error) throw new Error(error.message);
  return (data ?? null) as StrapSwitchPreview | null;
}

export async function switchStrapLineToPrestador(input: {
  saleOrderItemId: string;
  lineId: string;
  reason: string;
  expectedRevision?: number | null;
}): Promise<StrapSwitchResult> {
  const { data, error } = await db.rpc('switch_strap_line_to_prestador', {
    p_sale_order_item_id: input.saleOrderItemId,
    p_line_id: input.lineId,
    p_reason: input.reason,
    p_expected_revision: input.expectedRevision ?? null,
  });
  if (error) throw new Error(error.message);
  return data as StrapSwitchResult;
}

/** Texto do que a troca faz, para mostrar ANTES de confirmar. */
export function describeStrapSwitchEffects(preview: StrapSwitchPreview): string[] {
  const lines: string[] = [];
  const { target } = preview;
  lines.push(
    `A origem da tira passa de ${preview.current_origin === 'comprar_pronto' ? 'Comprar pronto' : 'a atual'} para Prestador.`,
  );
  if (target) {
    const yieldTxt = target.confirmed_yield_m_per_m != null
      ? `${String(target.confirmed_yield_m_per_m).replace('.', ',')} m de tira por m de napa` : null;
    lines.push(
      `Entra a receita aprovada vigente${target.recipe_version ? ` (v${target.recipe_version})` : ''}`
      + `${yieldTxt ? ` com rendimento de ${yieldTxt}` : ''}; o motor recalcula o consumo e gera a OS.`,
    );
  }
  const ocs = Array.from(new Set(preview.purchase_orders.map((p) => p.oc).filter(Boolean)));
  lines.push(ocs.length
    ? `OC afetada${ocs.length > 1 ? 's' : ''}: ${ocs.join(', ')} (compromisso desta tira é cancelado; só se ainda não aprovada/enviada).`
    : 'Nenhuma OC existente é afetada: Comprar pronto sem item liberado não chegou a gerar compra.');
  const oss = Array.from(new Set(preview.service_orders.map((o) => o.os).filter(Boolean)));
  lines.push(oss.length
    ? `OS afetada${oss.length > 1 ? 's' : ''}: ${oss.join(', ')}.`
    : 'Nenhuma OS existente é afetada; a OS nova nasce quando o motor liberar a demanda.');
  lines.push('Tira de prestador não exige capacidade diária: a OS sai com o prestador padrão da receita. Capacidade diária só trava a produção interna da fábrica (Overlock 5 mm).');
  lines.push('A pendência desta tira fecha e o aviso some do "A fazer".');
  return lines;
}
