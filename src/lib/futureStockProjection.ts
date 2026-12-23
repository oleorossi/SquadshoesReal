/**
 * Estoque futuro: saldo físico − reservado + OC com data confirmada.
 * Compra sugerida sobe até o mínimo, o múltiplo e a caixa.
 * OC vencida não conta como chegada (regra da Fase 1).
 */

export interface FutureStockInput {
  physicalQty: number;
  reservedQty: number;
  incomingConfirmedQty: number;
  purchaseMultiple: number | null;
  minOrderQuantity: number | null;
  boxMultiple: number | null;
}

export function projectedStock(input: FutureStockInput): number {
  return (Number(input.physicalQty) || 0)
    - (Number(input.reservedQty) || 0)
    + (Number(input.incomingConfirmedQty) || 0);
}

export function suggestedPurchaseQty(input: FutureStockInput): number {
  const projected = projectedStock(input);
  if (projected >= 0) return 0;
  const need = Math.abs(projected);
  const multiple = Math.max(Number(input.purchaseMultiple) || 1, 1);
  const box = Math.max(Number(input.boxMultiple) || 0, 0);
  const step = box > 1 ? Math.max(multiple, box) : multiple;
  const rounded = Math.ceil(need / step) * step;
  const min = Math.max(Number(input.minOrderQuantity) || 0, 0);
  return Math.max(rounded, min);
}

export function incomingCounts(promisedDate: string | null, today: string): boolean {
  if (!promisedDate) return false;
  return promisedDate >= today;
}
