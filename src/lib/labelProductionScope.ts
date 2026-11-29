import { isDeletedSaleOrder, isTerminalSaleOrderStatus } from '@/lib/operationalScope';

/** PV ainda comercial: só entra na etiquetagem na fase Aguardando Cabedal. */
const PRE_PRODUCTION_SALE_ORDER_STATUSES = new Set(['rascunho', 'pendente', 'aprovado']);

/**
 * Quem entra na Central de Etiquetagem.
 *
 * Entra PV `Em Produção` (com ou sem linha na fila) e PV na fase derivada
 * "Aguardando Cabedal" (`Aprovado` com cabedal complexo ainda no Ateliê —
 * mesma fonte da tela de PV). Rascunho, Pendente e Aprovado comum ficam fora,
 * mesmo que tenham OP na fila. A fila e as ondas legadas seguem como porta para
 * os demais status não terminais. PV terminal (Faturado, Concluído,
 * Finalizado s/ NF, Cancelado, Expedido) e PV com deleted_at não entram
 * nem pela onda.
 *
 * `awaitingCabedal` indefinido (bloqueios ainda não consultados) mantém a
 * regra antiga para PV Aprovado na fila — nunca some etiqueta por falta de
 * informação.
 */
export function saleOrderEligibleForLabels(input: {
  saleOrderId: string | null | undefined;
  scheduled: boolean;
  saleOrderStatus: unknown;
  saleOrderDeletedAt?: unknown;
  awaitingCabedal?: boolean;
}): boolean {
  if (!input.saleOrderId) return false;
  if (isDeletedSaleOrder(input.saleOrderDeletedAt)) return false;
  if (isTerminalSaleOrderStatus(input.saleOrderStatus)) return false;
  const status = String(input.saleOrderStatus ?? '').trim();
  if (status === 'Em Produção') return true;
  if (status === 'Aprovado' && input.awaitingCabedal === true) return true;
  if (PRE_PRODUCTION_SALE_ORDER_STATUSES.has(status.toLowerCase())) {
    return status === 'Aprovado' && input.awaitingCabedal === undefined && input.scheduled;
  }
  return input.scheduled;
}

/** PV em produção (ou Aguardando Cabedal) sem nenhuma OP na lista visível. */
export function productionOrdersMissingFromLabels(
  saleOrders: Array<{
    id: string;
    order_number?: string | null;
    status?: string | null;
    deleted_at?: unknown;
  }>,
  visibleSaleOrderIds: ReadonlySet<string>,
  awaitingCabedalIds: ReadonlySet<string> = new Set(),
): string[] {
  return saleOrders
    .filter((order) => (String(order.status ?? '').trim() === 'Em Produção'
      || (String(order.status ?? '').trim() === 'Aprovado' && awaitingCabedalIds.has(order.id)))
      && !isDeletedSaleOrder(order.deleted_at)
      && !visibleSaleOrderIds.has(order.id))
    .map((order) => order.order_number || order.id);
}
