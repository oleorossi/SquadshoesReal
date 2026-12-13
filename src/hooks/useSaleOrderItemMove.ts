import { supabase } from '@/integrations/supabase/client';
import { andIlikeFilters } from '@/lib/searchUtils';
import {
  isMissingRpc,
  type MovePreview,
  type MoveResult,
  type UpdateProductionBlocker,
} from '@/lib/saleOrderItemMove';
import { withAbortSignal } from '@/lib/withAbortSignal';

const rpc = supabase.rpc.bind(supabase) as unknown as (
  fn: string,
  args?: Record<string, unknown>,
) => any; // eslint-disable-line @typescript-eslint/no-explicit-any -- RPCs novas ainda não estão nos tipos gerados

/** Item com OP em produção / OS no prestador que o salvar tiraria ou recriaria. */
export async function fetchUpdateProductionBlockers(
  saleOrderId: string,
  header: Record<string, unknown>,
  items: Array<Record<string, unknown>>,
): Promise<UpdateProductionBlocker[] | null> {
  const { data, error } = await rpc('sale_order_update_production_blockers', {
    p_sale_order_id: saleOrderId,
    p_header: header,
    p_items: items,
  });
  // Migration ainda não aplicada: o servidor continua sendo a autoridade.
  if (error) {
    if (isMissingRpc(error)) return null;
    throw error;
  }
  return Array.isArray(data) ? (data as UpdateProductionBlocker[]) : [];
}

export async function previewMoveSaleOrderItem(
  itemId: string,
  targetSaleOrderId: string | null,
): Promise<MovePreview> {
  const { data, error } = await rpc('preview_move_sale_order_item', {
    p_item_id: itemId,
    p_target_sale_order_id: targetSaleOrderId,
    p_options: {},
  });
  if (error) throw error;
  return data as MovePreview;
}

export async function moveSaleOrderItem(input: {
  itemId: string;
  targetSaleOrderId: string | null;
  expectedSourceVersion: number | null;
  expectedTargetVersion: number | null;
  reason: string;
  idempotencyKey: string;
  confirmations: Record<string, boolean>;
}): Promise<MoveResult> {
  const { data, error } = await rpc('move_sale_order_item', {
    p_item_id: input.itemId,
    p_target_sale_order_id: input.targetSaleOrderId,
    p_expected_source_version: input.expectedSourceVersion,
    p_expected_target_version: input.expectedTargetVersion,
    p_reason: input.reason,
    p_idempotency_key: input.idempotencyKey,
    p_options: { ...input.confirmations, novo_pv: input.targetSaleOrderId === null },
  });
  if (error) throw error;
  return data as MoveResult;
}

export interface MoveTargetOption {
  id: string;
  order_number: string;
  client_name: string;
  client_id: string | null;
  status: string;
  total: number;
  created_at: string;
}

/** PVs que podem receber o item: mesmo cliente primeiro; outro cliente sob pedido. */
export async function listMoveTargets(input: {
  currentSaleOrderId: string;
  clientId: string | null;
  otherClients: boolean;
  search?: string;
}): Promise<MoveTargetOption[]> {
  let query = supabase
    .from('sale_orders')
    .select('id, order_number, client_name, client_id, status, total, created_at')
    .is('deleted_at', null)
    .is('shipped_at', null)
    .in('status', ['Rascunho', 'Aprovado', 'Em Produção'])
    .neq('id', input.currentSaleOrderId)
    .order('created_at', { ascending: false })
    .limit(30);
  if (!input.otherClients && input.clientId) query = query.eq('client_id', input.clientId);
  for (const filter of andIlikeFilters(input.search, ['order_number', 'client_name'], 'search_norm')) {
    query = query.or(filter);
  }
  const { data, error } = await query;
  if (error) throw error;
  return (data || []) as MoveTargetOption[];
}

export type StockRow = {
  product_id: string;
  product_name: string;
  required: number;
  available: number;
  sufficient: boolean;
};

export interface StockBatchItem {
  key: string;
  reference_id: string;
  quantity: number;
  color: string;
  grade: Record<string, number> | null;
  strap_colors: unknown[] | null;
  material_variant_id: string | null;
}

/**
 * Checagem de estoque do PV numa chamada (check_stock_availability_batch),
 * com limite de tempo. Sem a RPC (migration não aplicada) volta `null` e o
 * chamador usa o caminho antigo, item por item.
 */
export async function checkStockBatch(
  items: StockBatchItem[],
  packagingMode: string | null,
  timeoutMs = 20000,
): Promise<Map<string, { ok: boolean; rows?: StockRow[]; error?: string }> | null> {
  if (items.length === 0) return new Map();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const { data, error } = await withAbortSignal(rpc('check_stock_availability_batch', {
      p_items: items,
      p_packaging_mode: packagingMode,
    }), controller.signal);
    if (error) {
      if (isMissingRpc(error)) return null;
      if (controller.signal.aborted || /abort/i.test(String(error.message || ''))) {
        throw new Error(`A checagem de estoque passou de ${Math.round(timeoutMs / 1000)} s. O banco está lento agora.`);
      }
      throw error;
    }
    const out = new Map<string, { ok: boolean; rows?: StockRow[]; error?: string }>();
    for (const [key, value] of Object.entries((data || {}) as Record<string, { ok?: boolean; rows?: StockRow[]; error?: string } | null>)) {
      out.set(key, { ok: Boolean(value?.ok), rows: value?.rows, error: value?.error });
    }
    return out;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fatos de produção dos itens que a edição tira ou altera. Volta só os que
 * travariam o salvar; `null` quando a RPC ainda não existe (servidor decide).
 */
export async function fetchItemProductionBlockers(input: {
  removedIds: string[];
  reducedIds: string[];
}): Promise<UpdateProductionBlocker[] | null> {
  // Só cores tiradas ou com quantidade reduzida. Embalagem, prazo, preço ou
  // cor mantida (mesmo com OP/OS) não pedem ajuste no prestador.
  const ask = [
    ...input.removedIds.map((itemId) => ({ itemId, kind: 'removed' as const })),
    ...input.reducedIds.filter((itemId) => !input.removedIds.includes(itemId)).map((itemId) => ({
      itemId,
      kind: 'changed_with_contractor' as const,
    })),
  ];
  if (ask.length === 0) return [];
  const results = await Promise.all(ask.map(async ({ itemId, kind }): Promise<UpdateProductionBlocker | 'missing' | null> => {
    const { data, error } = await rpc('sale_order_item_production_facts', { p_item_id: itemId });
    if (error) {
      if (isMissingRpc(error)) return 'missing' as const;
      throw error;
    }
    const facts = (data ?? null) as NonNullable<UpdateProductionBlocker['facts']> | null;
    if (!facts) return null;
    const blocks = kind === 'removed'
      ? facts.blocking
      : (facts.service_orders || []).some((os) => os.open) || (facts.jobs || []).some((job) => job.at_contractor);
    return blocks ? { kind, item_id: itemId, summary: facts.summary, facts } : null;
  }));
  if (results.includes('missing')) return null;
  return results.filter((entry): entry is UpdateProductionBlocker => entry !== null && entry !== 'missing');
}

/** Linha da prévia de troca de embalagem: o que estorna/baixa por caixa. */
export type PackagingChangeLine = {
  box_type_id: string;
  box_name: string;
  restored_qty: number;
  debited_qty: number;
  shortfall_qty: number;
  stock_after: number | null;
};

export type PackagingChangePreview = {
  packaging_mode: string;
  previous_packaging_mode: string | null;
  unchanged: boolean;
  lines: PackagingChangeLine[];
};

/**
 * pv_embalagem_sem_cancelar_op_20270102011000: prévia SEM efeito do que a troca
 * de embalagem vai estornar e baixar no estoque. OPs não são tocadas.
 */
export async function fetchPackagingChangePreview(
  saleOrderId: string,
  packagingMode: string,
): Promise<PackagingChangePreview | null> {
  const { data, error } = await rpc('preview_sale_order_packaging_change', {
    p_sale_order_id: saleOrderId,
    p_packaging_mode: packagingMode,
  });
  if (error) {
    if (isMissingRpc(error)) return null;
    throw new Error(error.message || 'Prévia de embalagem indisponível');
  }
  return (data as PackagingChangePreview) || null;
}
