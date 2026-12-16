import { isDeletedSaleOrder, isTerminalSaleOrderStatus } from '@/lib/operationalScope';

/** PV ainda comercial. Rascunho e Pendente não entram. Aprovado entra se
 *  programado ou na fase Aguardando Cabedal. */
const PRE_PRODUCTION_SALE_ORDER_STATUSES = new Set(['rascunho', 'pendente', 'aprovado']);

/**
 * Quem entra na Central de Etiquetagem.
 *
 * Entra PV `Em Produção` (com ou sem linha na fila), PV na fase derivada
 * "Aguardando Cabedal" (`Aprovado` com cabedal complexo ainda no Ateliê —
 * mesma fonte da tela de PV) e PV `Aprovado` já programado (`scheduled`:
 * linha em production_queue ou em v_wave_orders), com ou sem cabedal no
 * Ateliê. O PV-00272 estava Aprovado, com OP Reservado na fila e
 * `awaitingCabedal === false`, e a regra antiga exigia cabedal indefinido
 * para deixar o programado passar.
 *
 * Rascunho e Pendente ficam fora mesmo programados. Aprovado que não está
 * programado e não aguarda cabedal fica fora. A fila e as ondas legadas
 * seguem como porta para os demais status não terminais. PV terminal
 * (Faturado, Concluído, Finalizado s/ NF, Cancelado, Expedido) e PV com
 * deleted_at não entram nem pela onda.
 *
 * `awaitingCabedal` indefinido (bloqueios ainda não consultados) não esconde
 * PV Aprovado já programado — nunca some etiqueta por falta de informação.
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
  if (status === 'Aprovado' && (input.awaitingCabedal === true || input.scheduled)) return true;
  if (PRE_PRODUCTION_SALE_ORDER_STATUSES.has(status.toLowerCase())) return false;
  return input.scheduled;
}

/**
 * PV que a Central deveria listar e não tem nenhuma OP na lista visível.
 *
 * Espelha quem `saleOrderEligibleForLabels` deixa entrar sem depender de uma
 * OP já filtrada: Em Produção, Aguardando Cabedal e Aprovado programado
 * (`scheduledIds`). Aprovado comum, sem fila e sem cabedal no Ateliê, não
 * gera aviso.
 */
export function productionOrdersMissingFromLabels(
  saleOrders: Array<{
    id: string;
    order_number?: string | null;
    status?: string | null;
    deleted_at?: unknown;
  }>,
  visibleSaleOrderIds: ReadonlySet<string>,
  awaitingCabedalIds: ReadonlySet<string> = new Set(),
  scheduledIds: ReadonlySet<string> = new Set(),
): string[] {
  return saleOrders
    .filter((order) => {
      const status = String(order.status ?? '').trim();
      const shouldAppear = status === 'Em Produção'
        || (status === 'Aprovado'
          && (awaitingCabedalIds.has(order.id) || scheduledIds.has(order.id)));
      return shouldAppear
        && !isDeletedSaleOrder(order.deleted_at)
        && !visibleSaleOrderIds.has(order.id);
    })
    .map((order) => order.order_number || order.id);
}
