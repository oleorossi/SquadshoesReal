/**
 * PV: o que mudou por item no salvar + "Mover item para outro pedido".
 *
 * Incidente 02/12/2026 (PV-00250): tirar a I701 CHAMPAGNE do pedido abriu
 * "Cancelar 3 OPs e editar" (todas as OPs do PV, inclusive as cores que
 * ficavam) e a checagem de estoque rodou de novo para as cores já em produção.
 * Estas funções decidem, por item, o que realmente mudou.
 */
import type { SaleOrderItemFormData } from '@/hooks/useSaleOrders';

function strapLineKey(line: unknown): { color: string; color_id: string } {
  const l = (line || {}) as { color?: string | null; color_id?: string | null };
  return { color: l.color || '', color_id: l.color_id || '' };
}

/** Chave fabril de UM item (mesmos campos da assinatura de produção do PV). */
export function buildItemProductionKey(item: Partial<SaleOrderItemFormData>): string {
  return JSON.stringify({
    r: item.reference_id || null,
    q: Number(item.quantity) || 0,
    c: (item.color || '').trim().toUpperCase(),
    g: item.grade || {},
    f: item.fichas || 1,
    mv: item.material_variant_id || null,
    s: Array.isArray(item.strap_colors)
      ? item.strap_colors.map((line: unknown) => strapLineKey(line))
      : [],
    so: item.strap_sourcing || {},
    t: [...(item.selected_terceirizacao_ids || [])].sort(),
    tq: item.terceirizacao_quantities || {},
    os: item.outsourced_sectors || {},
  });
}

/** Chave de estoque de UM item (o que a checagem de material usa). */
export function buildItemStockKey(item: Partial<SaleOrderItemFormData>): string {
  return JSON.stringify({
    r: item.reference_id || null,
    q: Number(item.quantity) || 0,
    c: (item.color || '').trim().toUpperCase(),
    g: item.grade || {},
    mv: item.material_variant_id || null,
    s: Array.isArray(item.strap_colors)
      ? item.strap_colors.map((line: unknown) => strapLineKey(line))
      : [],
  });
}

export interface SaleOrderItemDiff {
  removedIds: string[];
  changedIds: string[];
  newCount: number;
}

export function diffSaleOrderItems(
  originalKeys: ReadonlyMap<string, string>,
  current: Array<Partial<SaleOrderItemFormData>>,
  keyOf: (item: Partial<SaleOrderItemFormData>) => string = buildItemProductionKey,
): SaleOrderItemDiff {
  const seen = new Set<string>();
  const changedIds: string[] = [];
  let newCount = 0;
  for (const item of current) {
    if (!item.id || !originalKeys.has(item.id)) {
      newCount += 1;
      continue;
    }
    seen.add(item.id);
    if (originalKeys.get(item.id) !== keyOf(item)) changedIds.push(item.id);
  }
  const removedIds = [...originalKeys.keys()].filter((itemId) => !seen.has(itemId));
  return { removedIds, changedIds, newCount };
}

/**
 * Em edição, só checa estoque de item novo ou alterado. Item igual ao que
 * estava gravado já tem reserva/consumo; checar de novo a quantidade cheia
 * aponta falta que não existe (8–9 "insuficiente" por cor no PV-00250).
 * Mudou a embalagem: a caixa muda para todos, então checa tudo.
 */
export function itemsNeedingStockCheck<T extends Partial<SaleOrderItemFormData>>(
  items: T[],
  originalStockKeys: ReadonlyMap<string, string> | null,
  packagingChanged: boolean,
): T[] {
  if (!originalStockKeys || packagingChanged) return items;
  return items.filter((item) => !item.id
    || !originalStockKeys.has(item.id)
    || originalStockKeys.get(item.id) !== buildItemStockKey(item));
}

export interface OpForConsent {
  id: string;
  order_number: string | null;
  status: string;
  sale_order_item_id?: string | null;
}

/**
 * OP em produção só precisa de consentimento (cancelar e recriar) se a
 * demanda dela muda. Mesma regra de sale_order_op_requires_cancel_consent.
 */
/** Cores que saíram do pedido ou tiveram a quantidade reduzida. Só essas
 *  disparam o bloqueio de produção / prestador. Cor mantida (mesma qtd),
 *  mudança de embalagem, prazo, preço ou de outra cor não entra. */
export function idsRemovedOrReduced(
  originalQuantities: ReadonlyMap<string, number>,
  current: Array<Partial<SaleOrderItemFormData>>,
): { removedIds: string[]; reducedIds: string[] } {
  const seen = new Set<string>();
  const reducedIds: string[] = [];
  for (const item of current) {
    if (!item.id || !originalQuantities.has(item.id)) continue;
    seen.add(item.id);
    if (Number(item.quantity) < (originalQuantities.get(item.id) ?? 0)) {
      reducedIds.push(item.id);
    }
  }
  const removedIds = [...originalQuantities.keys()].filter((itemId) => !seen.has(itemId));
  return { removedIds, reducedIds };
}

export function opsRequiringCancelConsent<T extends OpForConsent>(
  ops: T[],
  diff: SaleOrderItemDiff,
  _headerProductionChanged = false,
): T[] {
  // Mudar embalagem/prazo/cabeçalho não cancela a OP das cores que ficaram
  // iguais. Só a OP da cor removida ou com demanda alterada pede consentimento.
  void _headerProductionChanged;
  const touched = new Set([...diff.removedIds, ...diff.changedIds]);
  return ops.filter((op) => !op.sale_order_item_id || touched.has(op.sale_order_item_id));
}

/* ------------------------------------------------------------------------- */
/* Respostas do servidor                                                      */
/* ------------------------------------------------------------------------- */

export interface MoveMessage { code: string; message: string; detail?: string }

export interface ItemProductionFacts {
  label: string;
  summary: string;
  blocking: boolean;
  ops: Array<{ id: string; order_number: string; status: string; quantity: number; stages_done?: string | null; has_facts: boolean }>;
  jobs: Array<{ id: string; sector: string; pairs: number; pipeline_status: string; os_number?: string | null; lot_number?: string | null; contractor?: string | null; at_contractor: boolean }>;
  service_orders: Array<{ id: string; order_number: string; status: string; contractor?: string | null; quantity: number; total_value: number; open: boolean; shared_with_other_items: boolean }>;
  taloes: { count: number; pairs: number; started: number };
  reservations: { active: number; consumed: number; total: number };
  purchase: { active: number; purchase_orders: string[] };
}

export interface MovePreview {
  ok: boolean;
  blockers: MoveMessage[];
  warnings: MoveMessage[];
  required_confirmations: string[];
  label: string;
  value: number;
  facts?: ItemProductionFacts;
  source: {
    id: string; order_number: string; client_name: string; status: string; order_version: number;
    total_before: number; total_after: number; pairs_before: number; pairs_after: number; items_after: number;
  };
  target: {
    id: string | null; order_number: string; client_name: string; client_id: string | null;
    status_before: string; status_after: string; order_version: number | null; is_new: boolean;
    total_before: number; total_after: number; pairs_before: number; pairs_after: number;
    absorb_item?: { id: string; quantity: number; unit_price: number; same_quantity: boolean; same_grade: boolean; same_price: boolean } | null;
  };
}

export interface MoveResult {
  ok: boolean;
  move_id: string;
  label: string;
  source: { id: string; order_number: string; total_before: number; total_after: number };
  target: { id: string; order_number: string; created: boolean; status_before: string; status_after: string; total_before: number; total_after: number };
  moved_rows: Record<string, number | string>;
  mixed_service_orders: string[];
  replay?: boolean;
}

export interface UpdateProductionBlocker {
  kind: 'removed' | 'changed_with_contractor' | 'header_changed_with_contractor';
  item_id: string;
  summary: string;
  facts?: ItemProductionFacts;
}

export const MOVE_CONFIRMATION_LABELS: Record<string, string> = {
  outro_cliente: 'Confirmo que o item vai para o pedido de outro cliente.',
  aprovar_destino: 'Confirmo que o pedido de destino sai de Rascunho e fica aprovado com a OP atual.',
  absorver_rascunho: 'Confirmo que a linha igual sem OP do destino recebe a produção (sem duplicar).',
  preco_diferente: 'Confirmo que o item segue com o preço atual, mesmo diferente da tabela do destino.',
};

export function formatBRL(value: number | null | undefined): string {
  return (Number(value) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/** Erros dos RPCs novos → texto para a pessoa (nunca o erro cru de FK). */
export function friendlySaleOrderSaveError(error: { code?: string; message?: string } | null | undefined): string | null {
  if (!error) return null;
  const code = String(error.code || '');
  const message = String(error.message || '');
  if (code === 'PZ124' || code === 'PZ130' || code === 'PZ131') return message;
  if (code === '23503' && /cabedal_prep_jobs|service_order_items_atelier_job_id/i.test(message)) {
    return 'Não dá para tirar do pedido uma cor que já está com o prestador (OS do ateliê). Nada foi alterado. '
      + 'Use “Mover para outro pedido” para levar a cor junto com a OP e a OS, ou ajuste em Ateliê → Com prestadores.';
  }
  if (code === '40001') return message || 'O pedido mudou enquanto você editava. Recarregue e tente de novo.';
  return null;
}

export function isMissingRpc(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === 'PGRST202' || error.code === '42883'
    || /Could not find the function|does not exist/i.test(String(error.message || ''));
}
