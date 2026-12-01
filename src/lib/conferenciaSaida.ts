/**
 * Partição visual da Conferência de Saída. Não altera status nem expede.
 *
 * "No chão / atuais": OP ainda em produção, ou prazo de entrega daqui a
 * qualquer data futura, ou vencido há no máximo ATUAL_DIAS dias.
 * "Faturados antigos": prazo vencido há mais de ATUAL_DIAS e sem OP ativa.
 */
export const CONFERENCIA_ATUAL_DIAS = 14;

const ACTIVE_OP = new Set(['Em Produção', 'Reservado']);
const DEAD_OP = new Set(['Cancelado', 'Cancelada']);

export type ConferenciaFaixa = 'atual' | 'antiga';

export interface ConferenciaOpRef {
  status?: string | null;
}

export interface ConferenciaPedidoRef {
  delivery_deadline?: string | null;
  production_orders?: ConferenciaOpRef[] | null;
}

export function daysUntilDeadline(iso: string | null | undefined, today: string): number | null {
  if (!iso) return null;
  const a = Date.parse(`${today}T00:00:00`);
  const b = Date.parse(`${iso}T00:00:00`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

export function hasActiveProduction(orders: ConferenciaOpRef[] | null | undefined): boolean {
  const list = (orders ?? []).filter((o) => !DEAD_OP.has(String(o.status || '')));
  if (list.length === 0) return false;
  return list.some((o) => ACTIVE_OP.has(String(o.status || '')));
}

export function faixaConferencia(
  order: ConferenciaPedidoRef,
  today: string,
  atualDias = CONFERENCIA_ATUAL_DIAS,
): ConferenciaFaixa {
  if (hasActiveProduction(order.production_orders)) return 'atual';
  const days = daysUntilDeadline(order.delivery_deadline, today);
  if (days === null) return 'atual';
  if (days >= -atualDias) return 'atual';
  return 'antiga';
}

export function partitionConferencia<T extends ConferenciaPedidoRef>(
  orders: T[],
  today: string,
  atualDias = CONFERENCIA_ATUAL_DIAS,
): { atuais: T[]; antigas: T[] } {
  const atuais: T[] = [];
  const antigas: T[] = [];
  for (const o of orders) {
    if (faixaConferencia(o, today, atualDias) === 'antiga') antigas.push(o);
    else atuais.push(o);
  }
  return { atuais, antigas };
}
