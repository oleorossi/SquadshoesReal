import { supabase } from '@/integrations/supabase/client';
import { describePostgrestError } from '@/lib/postgrestErrors';

export type SaleOrderCommandAction =
  | 'update'
  | 'confirm'
  | 'promote'
  | 'resync'
  | 'cancel'
  | 'transition'
  | 'billing'
  | 'factoring';
export type SaleOrderCommandName = 'create' | SaleOrderCommandAction;

export interface SaleOrderCommandIssue {
  code: string;
  message: string;
  scope?: string | null;
  category?: string | null;
  item_id?: string | null;
  reference_id?: string | null;
  overrideable?: boolean;
  details?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface SaleOrderMaterialPlanSummary {
  revision_id?: string | null;
  source_hash?: string | null;
  items?: unknown[];
  issues?: SaleOrderCommandIssue[];
  warnings?: SaleOrderCommandIssue[];
  [key: string]: unknown;
}

export interface SaleOrderCommandReadiness {
  ready: boolean;
  blockers: SaleOrderCommandIssue[];
  warnings: SaleOrderCommandIssue[];
  order_version: number;
  material_plan_revision_id: string | null;
  source_hash?: string | null;
  gate_enabled?: boolean;
  expected_order_version?: number | null;
  override?: Record<string, unknown> | null;
  material_plan?: SaleOrderMaterialPlanSummary | null;
  [key: string]: unknown;
}

export interface SaleOrderCommandPreflight extends SaleOrderCommandReadiness {
  sale_order_id: string;
  command: SaleOrderCommandAction;
  override_id?: string | null;
}

export interface SaleOrderCommandReceipt<TResult = Record<string, unknown>> {
  ok: boolean;
  replayed: boolean;
  receipt_id: string;
  sale_order_id: string;
  command: SaleOrderCommandAction;
  previous_order_version: number;
  order_version: number;
  material_plan_revision_id: string | null;
  result: TResult;
  readiness: SaleOrderCommandReadiness;
  error?: {
    code?: string | null;
    message?: string | null;
    detail?: string | null;
  } | null;
}

export interface CreateSaleOrderCommandReceipt<TResult = Record<string, unknown>> {
  ok: boolean;
  replayed: boolean;
  receipt_id: string;
  sale_order_id: string;
  command: 'create';
  order_version: number;
  result: TResult;
  error?: SaleOrderCommandReceipt['error'];
}

interface ExecuteSaleOrderCommandInput {
  saleOrderId: string;
  command: SaleOrderCommandAction;
  expectedOrderVersion: number;
  idempotencyKey: string;
  payload?: Record<string, unknown>;
  overrideId?: string | null;
}

interface PreflightSaleOrderCommandInput {
  saleOrderId: string;
  command: SaleOrderCommandAction;
  expectedOrderVersion?: number | null;
  overrideId?: string | null;
  payload?: Record<string, unknown>;
}

interface CreateSaleOrderCommandInput {
  header: Record<string, unknown>;
  items: unknown[];
  idempotencyKey: string;
  clientRequestId: string;
}

export class SaleOrderReadinessBlockedError extends Error {
  readonly preflight: SaleOrderCommandPreflight;

  constructor(preflight: SaleOrderCommandPreflight) {
    const summary = preflight.blockers
      .slice(0, 4)
      .map((issue) => issue.message)
      .join('; ');
    const remaining = Math.max(0, preflight.blockers.length - 4);
    super(
      `Pedido ainda não está pronto: ${summary || 'há pendências obrigatórias'}` +
      (remaining > 0 ? `; e mais ${remaining}.` : '.'),
    );
    this.name = 'SaleOrderReadinessBlockedError';
    this.preflight = preflight;
  }
}

export class SaleOrderCommandExecutionError extends Error {
  readonly receipt: SaleOrderCommandReceipt<unknown> | CreateSaleOrderCommandReceipt<unknown>;

  constructor(receipt: SaleOrderCommandReceipt<unknown> | CreateSaleOrderCommandReceipt<unknown>) {
    super(formatSaleOrderCommandFailureMessage(receipt));
    this.name = 'SaleOrderCommandExecutionError';
    this.receipt = receipt;
  }
}

/** Resumo do que o writer fez com itens removidos do payload. */
export interface SaleOrderFinalizeRemovedSummary {
  removed_items: number;
  preserved_items: number;
  cancelled_strap_demands: number;
  cancelled_purchase_contributions: number;
}

export function readFinalizeRemovedSummary(
  result: Record<string, unknown> | null | undefined,
): SaleOrderFinalizeRemovedSummary | null {
  if (!result) return null;
  const raw = result.finalize_removed;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const finalize = raw as Record<string, unknown>;
  return {
    removed_items: Number(finalize.removed_items) || 0,
    preserved_items: Number(finalize.preserved_items) || 0,
    cancelled_strap_demands: Number(finalize.cancelled_strap_demands) || 0,
    cancelled_purchase_contributions: Number(finalize.cancelled_purchase_contributions) || 0,
  };
}

/**
 * Quantos itens carregados sumiram do payload enviado.
 * Usado pra detectar regressão em que o cliente reanexa itens apagados
 * (PV-00169 / retainLoadedSaleOrderItemsForUpdate).
 */
export function countExpectedRemovedSaleOrderItems(
  loadedItemIds: readonly string[],
  payloadItemIds: readonly (string | null | undefined)[],
): number {
  const sent = new Set(
    payloadItemIds.filter((id): id is string => typeof id === 'string' && id.length > 0),
  );
  let missing = 0;
  for (const id of loadedItemIds) {
    if (typeof id === 'string' && id.length > 0 && !sent.has(id)) missing += 1;
  }
  return missing;
}

/**
 * Se o editor tirou N itens do payload mas o writer reportou 0 remoções/
 * preservações, o save mentiu — típico de reanexo silencioso no cliente.
 */
export function assertFinalizeAppliedExpectedRemovals(
  expectedRemoved: number,
  finalize: SaleOrderFinalizeRemovedSummary | null | undefined,
): void {
  const expected = Math.max(0, Number(expectedRemoved) || 0);
  if (expected <= 0) return;
  const applied = (finalize?.removed_items || 0) + (finalize?.preserved_items || 0);
  if (applied > 0) return;
  throw new Error(
    `Remoção de ${expected} modelo(s) não persistiu no servidor (finalize_removed=0/0). ` +
    'Recarregue o PV e tente novamente — o pedido NÃO refletiu a exclusão.',
  );
}

/** Toast de sucesso honesto: distingue hard-delete de retirada produtiva. */
export function formatSaleOrderUpdateSuccessMessage(
  finalize: SaleOrderFinalizeRemovedSummary | null | undefined,
): { title: string; description?: string } {
  if (!finalize || (finalize.removed_items === 0 && finalize.preserved_items === 0)) {
    return { title: 'Pedido atualizado e OPs sincronizadas!' };
  }
  const parts: string[] = [];
  if (finalize.removed_items > 0) {
    parts.push(
      `${finalize.removed_items} item${finalize.removed_items === 1 ? '' : 's'} removido${finalize.removed_items === 1 ? '' : 's'}`,
    );
  }
  if (finalize.preserved_items > 0) {
    parts.push(
      `${finalize.preserved_items} retirado${finalize.preserved_items === 1 ? '' : 's'} da produção (histórico de tira preservado)`,
    );
  }
  const extras: string[] = [];
  if (finalize.cancelled_strap_demands > 0) {
    extras.push(`${finalize.cancelled_strap_demands} demanda(s) de tira cancelada(s)`);
  }
  if (finalize.cancelled_purchase_contributions > 0) {
    extras.push(`${finalize.cancelled_purchase_contributions} contribuição(ões) de compra cancelada(s)`);
  }
  return {
    title: `Pedido atualizado — ${parts.join(' · ')}`,
    description: extras.length > 0 ? extras.join(' · ') : undefined,
  };
}

/**
 * Mensagem acionável a partir do receipt/erro cru (FK Postgres → pt-BR).
 * Inclui `detail` quando o MESSAGE_TEXT sozinho é opaco.
 */
export function formatSaleOrderCommandFailureMessage(
  receipt: SaleOrderCommandReceipt<unknown> | CreateSaleOrderCommandReceipt<unknown> | null | undefined,
  fallback?: string,
): string {
  const err = receipt?.error;
  const message = err?.message?.trim() || '';
  const detail = err?.detail?.trim() || '';
  const code = err?.code?.trim() || '';
  const haystack = `${message}\n${detail}\n${fallback || ''}`.toLowerCase();

  // pv_mover_item_20270101075100: item em produção / com prestador. O PZ124 já
  // vem em português (qual OP/OS e o caminho); o 23503 do job do ateliê é o
  // erro antigo (antes da migration) e não pode chegar cru à tela.
  if (code === 'PZ124' && message) return message;
  if (
    code === '23503'
    && (haystack.includes('service_order_items_atelier_job_id') || haystack.includes('cabedal_prep_jobs'))
  ) {
    return (
      'O pedido NÃO foi salvo: a cor que você tirou já está em produção e com o prestador (OS do ateliê). '
      + 'Para levar a cor a outro pedido, use “Mover para outro pedido”. '
      + 'Para mudar o que está com o prestador, use Ateliê → Com prestadores.'
    );
  }

  if (
    haystack.includes('sale_order_strap_demands')
    || haystack.includes('demanda de tira')
    || (code === '23503' && haystack.includes('strap_demand'))
  ) {
    return (
      'Não foi possível remover o(s) modelo(s): ainda há demanda de tira vinculada. ' +
      'O pedido NÃO foi salvo. Libere o compromisso de tira ou tente novamente após o processamento.'
    );
  }
  // Antes do match genérico de purchase_demand_contributions: o 23503 do DELETE
  // de purchase_order_items cita a tabela de contribuições no texto do FK.
  if (
    (code === '23503' && (
      haystack.includes('purchase_order_items')
      || haystack.includes('purchase_demand_contributions_purchase_order_item_id_fkey')
    ))
    || haystack.includes('purchase_order_item_id_fkey')
  ) {
    return (
      'Não foi possível remover o(s) modelo(s): a OC de tira ainda referencia a contribuição. ' +
      'O pedido NÃO foi salvo. Tente novamente após o processamento; se persistir, avise o suporte.'
    );
  }
  if (haystack.includes('itens e snapshots de oc aprovada sao imutaveis')) {
    return (
      'Não foi possível ajustar a OC de tira vinculada ao item removido (OC já travada). ' +
      'O pedido NÃO foi salvo.'
    );
  }
  if (
    haystack.includes('purchase_demand_contributions')
    || haystack.includes('contribuicao de compra')
    || haystack.includes('contribuição de compra')
  ) {
    return (
      'Não foi possível remover o(s) modelo(s): há contribuição de compra de tira ativa. ' +
      'O pedido NÃO foi salvo. Cancele a contribuição ou use a retirada produtiva.'
    );
  }
  if (message) {
    const withDetail = detail && !message.includes(detail) ? `${message} (${detail})` : message;
    return withDetail.startsWith('O pedido NÃO')
      ? withDetail
      : `O pedido NÃO foi salvo. ${withDetail}`;
  }
  return fallback || 'O servidor recusou a edição do pedido. Nenhuma alteração foi gravada.';
}

/** Mensagem legível de Error / PostgREST plain object / string. */
function postgresErrorHaystack(error: unknown): string {
  // PostgREST devolve { message, details, hint, code } — não sempre `Error`.
  // String(object) vira "[object Object]" e escondia timeout/deadlock no toast.
  return describePostgrestError(error, error instanceof Error ? error.message : '');
}

export function isPostgresTimeoutError(error: unknown): boolean {
  return /statement timeout|canceling statement due to statement timeout|canceling statement due to lock timeout/i
    .test(postgresErrorHaystack(error));
}

/** Postgres 40P01 — corrida de locks (ex.: faturar PV × drain de tiras). */
export function isPostgresDeadlockError(error: unknown): boolean {
  const message = postgresErrorHaystack(error);
  const code = (
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : ''
  );
  if (code === '40P01') return true;
  if (
    error instanceof SaleOrderCommandExecutionError
    && error.receipt?.error?.code === '40P01'
  ) {
    return true;
  }
  return /deadlock detected/i.test(message);
}

/** Timeout de statement/lock ou deadlock — retry seguro (comando atômico). */
export function isPostgresBusyError(error: unknown): boolean {
  return isPostgresTimeoutError(error) || isPostgresDeadlockError(error);
}

// O worker de tira (`drain_strap_demand_jobs`, cron de minuto) segura as napas do
// componente em `products FOR UPDATE` durante a passada inteira — medido em
// `cron.job_run_details` job 66: 5s, 5,8s, 6,4s, 9,3s, 11,4s, 12s, 17,7s, 23,1s.
// O retry anterior era 1 tentativa depois de 1500ms fixos, ou seja, caía DENTRO
// da mesma passada e falhava de novo. A espera acumulada precisa atravessar a
// passada mais longa, não a média.
const SALE_ORDER_BUSY_RETRY_DELAYS_MS = [2_000, 7_000, 16_000] as const;

/**
 * Falha que o servidor GRAVOU em `sale_order_command_receipts` (status `failed`).
 *
 * É a distinção que decide se a repetição pode reusar a chave idempotente. O
 * recibo terminal prova que a subtransação do comando rolou atrás inteira — nada
 * foi aplicado —, e `execute_sale_order_command` devolve esse recibo VERBATIM em
 * qualquer replay da mesma chave. Ou seja: repetir com a mesma chave depois de um
 * recibo `failed` não tenta de novo, só reapresenta a falha.
 */
function isRecordedSaleOrderCommandFailure(error: unknown): boolean {
  return error instanceof SaleOrderCommandExecutionError
    && typeof error.receipt?.error?.code === 'string';
}

/**
 * Executa um comando de PV tolerando contenção transitória de estoque/compras.
 *
 * Repete só em banco ocupado (timeout de lock/statement ou deadlock). A chave
 * idempotente é renovada apenas quando existe recibo `failed` — sem recibo o
 * comando pode ter commitado com a resposta perdida no caminho, e aí reusar a
 * mesma chave é justamente o que evita aplicar o pedido duas vezes.
 */
export async function runSaleOrderCommandWithBusyRetry<T>(
  baseIdempotencyKey: string,
  run: (idempotencyKey: string) => Promise<T>,
): Promise<T> {
  let idempotencyKey = baseIdempotencyKey;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await run(idempotencyKey);
    } catch (error) {
      const delay = SALE_ORDER_BUSY_RETRY_DELAYS_MS[attempt];
      if (delay === undefined || !isPostgresBusyError(error)) throw error;
      if (isRecordedSaleOrderCommandFailure(error)) {
        idempotencyKey = `${baseIdempotencyKey}:retry${attempt + 1}`;
      }
      // Jitter para duas abas não voltarem em lockstep na mesma passada do worker.
      await new Promise((resolve) => {
        setTimeout(resolve, delay + Math.floor(Math.random() * 750));
      });
    }
  }
}

export const SALE_ORDER_BUSY_RETRY_MESSAGE =
  'O banco estava ocupado com estoque ou compras de outro pedido. Tente de novo em alguns segundos.';

export function formatSaleOrderStatusError(error: unknown): string {
  if (isPostgresBusyError(error)) {
    return SALE_ORDER_BUSY_RETRY_MESSAGE;
  }
  // PostgREST devolve plain object { message, code } — não é Error. Sem isto
  // o RAISE de Em Produção (cabedal ainda no Ateliê) virava a frase genérica.
  const described = describePostgrestError(error, '').trim();
  if (described) return described;
  return 'Não foi possível atualizar o status do pedido.';
}

/**
 * Soft-delete usa ERRCODE 40001 com MESSAGE "PV mudou simultaneamente".
 * Busy-retry não deve repetir: a versão esperada já caducou.
 */
export function isSaleOrderSoftDeleteVersionConflict(error: unknown): boolean {
  if (isStaleSaleOrderVersionError(error)) return true;
  return /PV mudou simultaneamente/i.test(postgresErrorHaystack(error));
}

export interface SoftDeleteErrorContext {
  saleOrderId: string;
  orderNumber?: string | null;
}

/** Toast de exclusão: nunca joga "canceling statement due to lock timeout" cru. */
export function formatSaleOrderSoftDeleteError(
  error: unknown,
  ctx: SoftDeleteErrorContext,
): string {
  const label = (ctx.orderNumber || '').trim() || ctx.saleOrderId;
  if (isSaleOrderSoftDeleteVersionConflict(error)) {
    return `O pedido ${label} mudou enquanto a exclusão rodava. Recarregue a lista e tente de novo.`;
  }
  if (isPostgresBusyError(error)) {
    return `Não foi possível excluir ${label}: ${SALE_ORDER_BUSY_RETRY_MESSAGE}`;
  }
  const described = describePostgrestError(
    error,
    error instanceof Error ? error.message : '',
  ).trim();
  if (described) {
    return `Não foi possível excluir ${label}: ${described}`;
  }
  return `Não foi possível excluir ${label}.`;
}

export function formatUnknownSaleOrderUpdateError(error: unknown): string {
  if (isPostgresBusyError(error)) {
    return `O pedido NÃO foi salvo. ${SALE_ORDER_BUSY_RETRY_MESSAGE}`;
  }
  if (error instanceof SaleOrderCommandExecutionError) {
    return error.message;
  }
  if (error instanceof SaleOrderReadinessBlockedError) {
    return `O pedido NÃO foi salvo. ${error.message}`;
  }
  if (error instanceof Error && error.message.trim()) {
    return formatSaleOrderCommandFailureMessage(
      null,
      `O pedido NÃO foi salvo. ${error.message.trim()}`,
    );
  }
  // PostgREST devolve plain object { message, details, code } — não é Error.
  // Sem isto o modal de cancelar OPs mostra só "O servidor recusou a edição".
  const described = describePostgrestError(error, '').trim();
  if (described) {
    return formatSaleOrderCommandFailureMessage(
      null,
      `O pedido NÃO foi salvo. ${described}`,
    );
  }
  return 'O pedido NÃO foi salvo. O servidor recusou a edição.';
}

const PHYSICAL_FACT_BLOCKER_CODES = new Set([
  'physical_fact',
  'physical_finalized_op',
  // legado / envelope raro — NF-e viva usa `active_nfe_blocks_cancel` (ver isActiveNfeBlocker)
  'physical_nfe_active',
]);

/** Blockers de fato físico / OP finalizada no preflight de cancel. */
export function isPhysicalFactBlocker(issue: SaleOrderCommandIssue): boolean {
  if (PHYSICAL_FACT_BLOCKER_CODES.has(issue.code)) return true;
  const kinds = issue.details?.fact_kinds;
  if (Array.isArray(kinds) && kinds.length > 0) {
    return kinds.some((kind) => (
      kind === 'stage'
      || kind === 'lot'
      || kind === 'reservation'
      || kind === 'consumption'
      || kind === 'finalized'
    ));
  }
  const message = issue.message.toLowerCase();
  return message.includes('fato físico') || message.includes('finalizada/concluída');
}

/** NF-e ativa (PZ112) — nunca passa por cancel compensatório. */
export function isActiveNfeBlocker(
  issue: Pick<SaleOrderCommandIssue, 'code' | 'scope'>,
): boolean {
  return issue.code === 'active_nfe_blocks_cancel'
    || issue.code === 'physical_nfe_active'
    || (issue.scope === 'fiscal' && String(issue.code).includes('nfe'));
}

export function listPhysicalFactBlockers(
  preflight: Pick<SaleOrderCommandPreflight, 'blockers'> | null | undefined,
): SaleOrderCommandIssue[] {
  return (preflight?.blockers || []).filter(isPhysicalFactBlocker);
}

export function hasPhysicalFactBlockers(
  preflight: Pick<SaleOrderCommandPreflight, 'blockers'> | null | undefined,
): boolean {
  return listPhysicalFactBlockers(preflight).length > 0;
}

/**
 * AdminCompensatoryCancelDialog só quando o cancel automático falhou
 * exclusivamente por fato físico / OP finalizada (PZ105).
 * NF-e (PZ112) ou qualquer outro blocker → readiness UI, não compensatório.
 */
export function shouldOfferAdminCompensatoryCancel(
  preflight: Pick<SaleOrderCommandPreflight, 'blockers'> | null | undefined,
  isAdmin: boolean,
): boolean {
  if (!isAdmin) return false;
  const blockers = preflight?.blockers || [];
  if (blockers.length === 0) return false;
  if (blockers.some(isActiveNfeBlocker)) return false;
  if (!hasPhysicalFactBlockers(preflight)) return false;
  return blockers.every((blocker) => (
    isPhysicalFactBlocker(blocker) && !isActiveNfeBlocker(blocker)
  ));
}

export function formatPhysicalFactKinds(issue: SaleOrderCommandIssue): string {
  const kinds = issue.details?.fact_kinds;
  if (!Array.isArray(kinds) || kinds.length === 0) return '';
  return kinds.map(String).join(', ');
}

/**
 * Toast/erro legível para cancel recusado por fato físico.
 * Prefere nº da OP em `details.op_number` — nunca UUID cru.
 */
export function formatSaleOrderCancelError(
  error: unknown,
  fallback = 'Não foi possível cancelar o pedido.',
): string {
  if (error instanceof SaleOrderReadinessBlockedError) {
    const physical = listPhysicalFactBlockers(error.preflight);
    if (physical.length > 0) {
      const summary = physical.slice(0, 4).map((issue) => {
        const opNumber = typeof issue.details?.op_number === 'string'
          ? issue.details.op_number
          : null;
        const kinds = formatPhysicalFactKinds(issue);
        if (opNumber && kinds) return `${opNumber} (${kinds})`;
        if (opNumber) return opNumber;
        return issue.message;
      }).join('; ');
      const remaining = Math.max(0, physical.length - 4);
      return (
        `Cancelamento automático recusado por fato físico: ${summary}` +
        (remaining > 0 ? `; e mais ${remaining}.` : '.')
      );
    }
    return error.message;
  }
  if (error instanceof SaleOrderCommandExecutionError) {
    const message = error.message;
    // Writer ainda pode devolver UUID em corridas antigas; preferir texto do servidor
    // quando já trouxe order_number (padrão novo).
    if (/fato físico/i.test(message)) return message.replace(/^O pedido NÃO foi salvo\.\s*/i, '');
    return message;
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  return fallback;
}

export interface SaleOrderCancelCommandPayload {
  compensatory?: boolean;
  reason?: string;
  target_status?: string;
}

/**
 * O conflito pode ser detectado no preflight do navegador ou novamente pelo
 * writer, se outra transação vencer a corrida entre as duas chamadas.
 */
export function isStaleSaleOrderVersionError(error: unknown): boolean {
  if (error instanceof SaleOrderReadinessBlockedError) {
    return error.preflight.blockers.some(
      (blocker) => blocker.code === 'stale_order_version',
    );
  }
  if (
    error instanceof SaleOrderCommandExecutionError
    && 'readiness' in error.receipt
  ) {
    return error.receipt.readiness.blockers.some(
      (blocker) => blocker.code === 'stale_order_version',
    );
  }
  return false;
}

const asRecord = (value: unknown): Record<string, unknown> => (
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
);

const asIssues = (value: unknown): SaleOrderCommandIssue[] => {
  if (!Array.isArray(value)) return [];
  return value.map((raw, index) => {
    const issue = asRecord(raw);
    return {
      ...issue,
      code: String(issue.code || `unknown_${index + 1}`),
      message: String(issue.message || issue.detail || issue.code || 'Pendência sem descrição'),
      scope: issue.scope == null ? null : String(issue.scope),
      category: issue.category == null ? null : String(issue.category),
      item_id: issue.item_id == null ? null : String(issue.item_id),
      reference_id: issue.reference_id == null ? null : String(issue.reference_id),
      overrideable: Boolean(issue.overrideable ?? issue.overridable),
      details: asRecord(issue.details),
    };
  });
};

export function normalizeSaleOrderReadiness(value: unknown): SaleOrderCommandReadiness {
  const raw = asRecord(value);
  const blockers = asIssues(raw.blockers);
  const warnings = asIssues(raw.warnings);
  const materialPlan = raw.material_plan == null ? null : asRecord(raw.material_plan);
  return {
    ...raw,
    // Readiness é autorização positiva do servidor. Envelope truncado/legado
    // sem `ready: true` nunca pode virar liberação só porque também perdeu a
    // lista de blockers.
    ready: raw.ready === true,
    blockers,
    warnings,
    order_version: Number(raw.order_version) || 0,
    material_plan_revision_id: raw.material_plan_revision_id || materialPlan?.revision_id
      ? String(raw.material_plan_revision_id || materialPlan?.revision_id)
      : null,
    source_hash: raw.source_hash || materialPlan?.source_hash
      ? String(raw.source_hash || materialPlan?.source_hash)
      : null,
    gate_enabled: raw.gate_enabled !== false,
    expected_order_version: raw.expected_order_version == null
      ? null
      : Number(raw.expected_order_version),
    override: raw.override == null ? null : asRecord(raw.override),
    material_plan: materialPlan == null
      ? null
      : {
        ...materialPlan,
        issues: asIssues(materialPlan.issues),
        warnings: asIssues(materialPlan.warnings),
      },
  };
}

export function normalizeSaleOrderCommandPreflight(
  value: unknown,
  fallback: Pick<PreflightSaleOrderCommandInput, 'saleOrderId' | 'command'>,
): SaleOrderCommandPreflight {
  const raw = asRecord(value);
  return {
    ...normalizeSaleOrderReadiness(raw.readiness ?? raw),
    sale_order_id: String(raw.sale_order_id || fallback.saleOrderId),
    command: (raw.command || fallback.command) as SaleOrderCommandAction,
    override_id: raw.override_id ? String(raw.override_id) : null,
  };
}

export function normalizeSaleOrderCommandReceipt<TResult = Record<string, unknown>>(
  value: unknown,
): SaleOrderCommandReceipt<TResult> {
  const raw = asRecord(value);
  const required = ['receipt_id', 'sale_order_id', 'command'];
  const missing = required.filter((field) => !raw[field]);
  if (missing.length > 0) {
    throw new Error(`Resposta inválida do comando de PV: faltando ${missing.join(', ')}.`);
  }
  const receiptError = raw.error == null ? null : asRecord(raw.error);

  return {
    // Recibo só é sucesso com confirmação positiva explícita. `undefined`
    // pode ser resposta truncada/proxy incompatível e deve falhar fechado.
    ok: raw.ok === true,
    replayed: Boolean(raw.replayed ?? raw.idempotent_replay),
    receipt_id: String(raw.receipt_id),
    sale_order_id: String(raw.sale_order_id),
    command: raw.command as SaleOrderCommandAction,
    previous_order_version: Number(raw.previous_order_version ?? raw.order_version_before) || 0,
    order_version: Number(raw.order_version ?? raw.order_version_after) || 0,
    material_plan_revision_id: raw.material_plan_revision_id
      ? String(raw.material_plan_revision_id)
      : null,
    result: asRecord(raw.result) as TResult,
    readiness: normalizeSaleOrderReadiness(raw.readiness ?? raw.preflight),
    error: receiptError == null ? null : {
      code: receiptError.code == null ? null : String(receiptError.code),
      message: receiptError.message == null ? null : String(receiptError.message),
      detail: receiptError.detail == null ? null : String(receiptError.detail),
    },
  };
}

export function normalizeCreateSaleOrderCommandReceipt<TResult = Record<string, unknown>>(
  value: unknown,
): CreateSaleOrderCommandReceipt<TResult> {
  const raw = asRecord(value);
  const required = ['receipt_id', 'command'];
  const missing = required.filter((field) => !raw[field]);
  if (missing.length > 0) {
    throw new Error(`Resposta inválida do comando create: faltando ${missing.join(', ')}.`);
  }
  const receiptError = raw.error == null ? null : asRecord(raw.error);
  const receipt: CreateSaleOrderCommandReceipt<TResult> = {
    ok: raw.ok === true,
    replayed: Boolean(raw.replayed ?? raw.idempotent_replay),
    receipt_id: String(raw.receipt_id),
    sale_order_id: raw.sale_order_id ? String(raw.sale_order_id) : '',
    command: 'create',
    order_version: Number(raw.order_version ?? raw.order_version_after) || 0,
    result: asRecord(raw.result) as TResult,
    error: receiptError == null ? null : {
      code: receiptError.code == null ? null : String(receiptError.code),
      message: receiptError.message == null ? null : String(receiptError.message),
      detail: receiptError.detail == null ? null : String(receiptError.detail),
    },
  };
  if (receipt.ok && !receipt.sale_order_id) {
    throw new Error('Resposta inválida do comando create: faltando sale_order_id.');
  }
  return receipt;
}

export async function preflightSaleOrderCommand(
  input: PreflightSaleOrderCommandInput,
): Promise<SaleOrderCommandPreflight> {
  const { data, error } = await supabase.rpc('preflight_sale_order_command' as never, {
    p_sale_order_id: input.saleOrderId,
    p_command: input.command,
    p_expected_order_version: input.expectedOrderVersion ?? null,
    p_override_id: input.overrideId ?? null,
    p_payload: input.payload ?? {},
  } as never);
  if (error) throw error;
  return normalizeSaleOrderCommandPreflight(data, input);
}

export async function executeSaleOrderCommand<TResult = Record<string, unknown>>(
  input: ExecuteSaleOrderCommandInput,
): Promise<SaleOrderCommandReceipt<TResult>> {
  const { data, error } = await supabase.rpc('execute_sale_order_command' as never, {
    p_sale_order_id: input.saleOrderId,
    p_command: input.command,
    p_expected_order_version: input.expectedOrderVersion,
    p_idempotency_key: input.idempotencyKey,
    p_payload: input.payload ?? {},
    p_override_id: input.overrideId ?? null,
  } as never);
  if (error) throw error;
  const receipt = normalizeSaleOrderCommandReceipt<TResult>(data);
  if (!receipt.ok) throw new SaleOrderCommandExecutionError(receipt);
  return receipt;
}

/** Comandos pesados que materializam OP/estoque — vão pra fila async. */
export const SALE_ORDER_MATERIALIZATION_COMMANDS = [
  'confirm',
  'promote',
  'cancel',
] as const;

export type SaleOrderMaterializationCommand =
  | (typeof SALE_ORDER_MATERIALIZATION_COMMANDS)[number]
  | 'transition';

/**
 * Confirm/promote/cancel e a compensação Aprovado→Rascunho usam a fila.
 * Demais transitions (Rascunho↔Pendente, Faturado, etc.) continuam sync.
 */
export function isSaleOrderMaterializationCommand(
  command: SaleOrderCommandAction,
  targetStatus?: string | null,
  currentStatus?: string | null,
): boolean {
  if ((SALE_ORDER_MATERIALIZATION_COMMANDS as readonly string[]).includes(command)) {
    return true;
  }
  return command === 'transition'
    && targetStatus === 'Rascunho'
    && currentStatus === 'Aprovado';
}

export type SaleOrderCommandPhase = 'idle' | 'processing' | 'failed';

export interface SaleOrderMaterializationEnqueueResult {
  ok: boolean;
  enqueued?: boolean;
  already_current?: boolean;
  replayed?: boolean;
  sale_order_id: string;
  job_id?: string;
  command_phase: SaleOrderCommandPhase;
  command_target_status?: string | null;
  status?: string;
  wake_request_id?: number | null;
}

export async function enqueueSaleOrderMaterialization(input: {
  saleOrderId: string;
  command: SaleOrderMaterializationCommand;
  targetStatus: string;
  expectedOrderVersion: number;
  idempotencyKey: string;
  payload?: Record<string, unknown>;
  overrideId?: string | null;
}): Promise<SaleOrderMaterializationEnqueueResult> {
  const { data, error } = await supabase.rpc('enqueue_sale_order_materialization' as never, {
    p_sale_order_id: input.saleOrderId,
    p_command: input.command,
    p_target_status: input.targetStatus,
    p_expected_order_version: input.expectedOrderVersion,
    p_idempotency_key: input.idempotencyKey,
    p_payload: input.payload ?? {},
    p_override_id: input.overrideId ?? null,
  } as never);
  if (error) throw error;
  const raw = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  return {
    ok: raw.ok === true,
    enqueued: Boolean(raw.enqueued),
    already_current: Boolean(raw.already_current),
    replayed: Boolean(raw.replayed),
    sale_order_id: String(raw.sale_order_id || input.saleOrderId),
    job_id: raw.job_id ? String(raw.job_id) : undefined,
    command_phase: (raw.command_phase as SaleOrderCommandPhase) || 'processing',
    command_target_status: raw.command_target_status == null
      ? null
      : String(raw.command_target_status),
    status: raw.status == null ? undefined : String(raw.status),
    wake_request_id: raw.wake_request_id == null ? null : Number(raw.wake_request_id),
  };
}

/**
 * PZ103 é determinístico: o plano material já está comprometido e o consumo
 * mudou. Repetir a promoção só enfileira outro job dead_letter e sobe a
 * versão do PV. A lista não oferece "Tentar de novo" nesse caso.
 */
export function saleOrderMaterializationRetryBlocked(
  error: string | null | undefined,
): boolean {
  const text = (error || '').toLowerCase();
  return text.includes('pz103')
    || text.includes('plano material já comprometido')
    || text.includes('plano material ja comprometido')
    || text.includes('mudança exige compensação')
    || text.includes('mudanca exige compensacao');
}

export const SALE_ORDER_PZ103_LIST_MESSAGE =
  'O plano de material já está comprometido na produção e o consumo mudou. Tentar de novo só repete o erro. Compense o fato físico (estorno ou ressincronização) antes de promover outra vez.';

export async function retrySaleOrderMaterialization(
  saleOrderId: string,
): Promise<SaleOrderMaterializationEnqueueResult> {
  const { data, error } = await supabase.rpc('retry_sale_order_materialization' as never, {
    p_sale_order_id: saleOrderId,
  } as never);
  if (error) throw error;
  const raw = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  return {
    ok: raw.ok === true,
    enqueued: Boolean(raw.enqueued),
    sale_order_id: String(raw.sale_order_id || saleOrderId),
    job_id: raw.job_id ? String(raw.job_id) : undefined,
    command_phase: (raw.command_phase as SaleOrderCommandPhase) || 'processing',
    command_target_status: raw.command_target_status == null
      ? null
      : String(raw.command_target_status),
    status: raw.status == null ? undefined : String(raw.status),
  };
}

export async function discardSaleOrderMaterialization(
  saleOrderId: string,
): Promise<{ ok: boolean; discarded?: boolean; status?: string }> {
  const { data, error } = await supabase.rpc('discard_sale_order_materialization' as never, {
    p_sale_order_id: saleOrderId,
  } as never);
  if (error) throw error;
  const raw = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  return {
    ok: raw.ok === true,
    discarded: Boolean(raw.discarded),
    status: raw.status == null ? undefined : String(raw.status),
  };
}

export async function createSaleOrderCommand<TResult = Record<string, unknown>>(
  input: CreateSaleOrderCommandInput,
): Promise<CreateSaleOrderCommandReceipt<TResult>> {
  const { data, error } = await supabase.rpc('create_sale_order_command' as never, {
    p_header: input.header,
    p_items: input.items,
    p_idempotency_key: input.idempotencyKey,
    p_client_request_id: input.clientRequestId,
  } as never);
  if (error) throw error;
  const receipt = normalizeCreateSaleOrderCommandReceipt<TResult>(data);
  if (!receipt.ok) throw new SaleOrderCommandExecutionError(receipt);
  return receipt;
}

export async function createSaleOrderReadinessOverride(input: {
  saleOrderId: string;
  command: SaleOrderCommandAction;
  justification: string;
}): Promise<string> {
  const justification = input.justification.trim();
  if (!justification) {
    throw new Error('A justificativa do override é obrigatória.');
  }

  const { data, error } = await supabase.rpc('create_sale_order_readiness_override' as never, {
    p_sale_order_id: input.saleOrderId,
    p_command: input.command,
    p_justification: justification,
  } as never);
  if (error) throw error;
  if (!data) throw new Error('O servidor não retornou o identificador do override.');
  return String(data);
}
