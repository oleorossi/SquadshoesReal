/**
 * Canônico de receita e recebimento (decisão Leonardo, card t197s1494):
 * `financial_entries`. `accounts_receivable` permanece o livro de títulos
 * (vencimento, parcela, cliente, PV), mas amount_received/status=received
 * NÃO é mais a fonte de "receita" nem de "recebido".
 *
 *  • Receita  = lançamentos type=receita ativos que NÃO são baixa de caixa
 *               (faturamento do PV, cancelamento de NF, avulso de receita).
 *  • Recebido = lançamentos type=receita ativos com reference_type/category
 *               de recebimento (baixa de caixa). Não se soma junto da receita
 *               de faturamento, para não duplicar o DRE quando os dois existem.
 *
 * O `reference_id` do recebimento é o id do TÍTULO (`accounts_receivable.id`),
 * não o do PV. Parcelas do mesmo PV não compartilham o lançamento. Recibos
 * antigos gravados com `sale_order_id` só entram no título quando aquele PV
 * tem uma única parcela na lista (legado 1:1).
 */

export const ACTIVE_REVENUE_STATUSES = new Set([
  'confirmed',
  'posted',
  'paid',
  'reconciled',
]);

export const INACTIVE_REVENUE_STATUSES = new Set([
  'estornado',
  'cancelado',
  'cancelled',
  'pendente',
  'pending',
]);

export const RECEIPT_REFERENCE_TYPES = new Set([
  'recebimento',
  'receipt',
  'manual',
  'avulso',
]);

export type FinancialEntryLike = {
  type?: string | null;
  status?: string | null;
  amount?: number | null;
  entry_date?: string | null;
  recognized_date?: string | null;
  reference_type?: string | null;
  reference_id?: string | null;
  category?: string | null;
  reconciled?: boolean | null;
  description?: string | null;
  notes?: string | null;
};

export type ReceivableLike = {
  id: string;
  amount: number;
  sale_order_id?: string | null;
  description?: string | null;
  client_name?: string | null;
};

function norm(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

function finiteAmount(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function isActiveReceitaEntry(entry: FinancialEntryLike): boolean {
  if (norm(entry.type) !== 'receita') return false;
  const status = norm(entry.status);
  if (INACTIVE_REVENUE_STATUSES.has(status)) return false;
  return ACTIVE_REVENUE_STATUSES.has(status);
}

export function isRecebimentoEntry(entry: FinancialEntryLike): boolean {
  if (!isActiveReceitaEntry(entry)) return false;
  const referenceType = norm(entry.reference_type);
  const category = norm(entry.category);
  return RECEIPT_REFERENCE_TYPES.has(referenceType)
    || category === 'recebimento'
    || category === 'recebido';
}

/** Receita de faturamento/avulso/cancelamento de NF — não é baixa de caixa. */
export function isReceitaRecognitionEntry(entry: FinancialEntryLike): boolean {
  return isActiveReceitaEntry(entry) && !isRecebimentoEntry(entry);
}

export function entryDateOf(entry: FinancialEntryLike): string | null {
  const raw = entry.entry_date || entry.recognized_date || null;
  if (!raw) return null;
  return String(raw).slice(0, 10);
}

export function entryAmountOf(entry: FinancialEntryLike): number {
  return finiteAmount(entry.amount);
}

export function sumEntriesInPeriod(
  entries: FinancialEntryLike[],
  predicate: (entry: FinancialEntryLike) => boolean,
  startDate?: string,
  endDate?: string,
): number {
  return entries.reduce((sum, entry) => {
    if (!predicate(entry)) return sum;
    const date = entryDateOf(entry);
    if (startDate && (!date || date < startDate)) return sum;
    if (endDate && (!date || date > endDate)) return sum;
    return sum + entryAmountOf(entry);
  }, 0);
}

export function sumReceita(entries: FinancialEntryLike[], startDate?: string, endDate?: string): number {
  return sumEntriesInPeriod(entries, isReceitaRecognitionEntry, startDate, endDate);
}

export function sumRecebido(entries: FinancialEntryLike[], startDate?: string, endDate?: string): number {
  return sumEntriesInPeriod(entries, isRecebimentoEntry, startDate, endDate);
}

export function receiptsForReference(
  entries: FinancialEntryLike[],
  referenceIds: Array<string | null | undefined>,
): FinancialEntryLike[] {
  const ids = new Set(referenceIds.filter((id): id is string => !!id).map((id) => String(id)));
  if (ids.size === 0) return [];
  return entries.filter((entry) => isRecebimentoEntry(entry) && entry.reference_id && ids.has(String(entry.reference_id)));
}

export type ReceivableTitleRef = {
  id: string;
  sale_order_id?: string | null;
  payment_date?: string | null;
};

/** PVs com exatamente um título nesta lista — recibo legado keyed pelo PV pode ir pra esse título. */
export function singletonSaleOrderIds(titles: ReceivableTitleRef[]): Set<string> {
  const counts = new Map<string, number>();
  for (const title of titles) {
    const saleOrderId = title.sale_order_id;
    if (!saleOrderId) continue;
    counts.set(saleOrderId, (counts.get(saleOrderId) ?? 0) + 1);
  }
  const unique = new Set<string>();
  for (const [saleOrderId, count] of counts) {
    if (count === 1) unique.add(saleOrderId);
  }
  return unique;
}

export function receiptRefsForTitle(
  title: ReceivableTitleRef,
  singletonPvs: Set<string>,
): string[] {
  const refs = [title.id];
  if (title.sale_order_id && singletonPvs.has(title.sale_order_id)) {
    refs.push(title.sale_order_id);
  }
  return refs;
}

/** Espelha amount_received/payment_date a partir dos lançamentos, por título — não por PV. */
export function overlayReceivableReceipts<T extends ReceivableTitleRef>(
  titles: T[],
  entries: FinancialEntryLike[],
): Array<T & { amount_received: number; payment_date: string | null }> {
  const singletonPvs = singletonSaleOrderIds(titles);
  return titles.map((title) => {
    const refs = receiptRefsForTitle(title, singletonPvs);
    return {
      ...title,
      amount_received: receivedAmountFor(entries, refs),
      payment_date: lastReceiptDateFor(entries, refs) ?? title.payment_date ?? null,
    };
  });
}

export function receivedAmountFor(
  entries: FinancialEntryLike[],
  referenceIds: Array<string | null | undefined>,
): number {
  return receiptsForReference(entries, referenceIds).reduce((sum, entry) => sum + entryAmountOf(entry), 0);
}

export function lastReceiptDateFor(
  entries: FinancialEntryLike[],
  referenceIds: Array<string | null | undefined>,
): string | null {
  const dates = receiptsForReference(entries, referenceIds)
    .map(entryDateOf)
    .filter((date): date is string => !!date)
    .sort();
  return dates.at(-1) ?? null;
}

export function buildRecebimentoEntry(input: {
  amount: number;
  entryDate: string;
  description: string;
  referenceId?: string | null;
  notes?: string | null;
}): Record<string, unknown> {
  return {
    type: 'receita',
    status: 'confirmed',
    amount: input.amount,
    entry_date: input.entryDate,
    description: input.description,
    reference_type: 'recebimento',
    reference_id: input.referenceId ?? null,
    category: 'recebimento',
    notes: input.notes ?? 't197s1494: recebimento canônico em financial_entries',
  };
}

export const FINANCIAL_ENTRIES_SELECT =
  'id, entry_date, type, amount, status, reference_type, reference_id, category, reconciled, description, notes';
