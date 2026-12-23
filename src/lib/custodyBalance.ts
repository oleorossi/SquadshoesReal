/** Saldo em poder do prestador a partir de contractor_material_custody_movements. */

export type CustodyMovementType = 'sent' | 'consumed' | 'returned' | 'lost' | 'adjusted';

export interface CustodyMovement {
  movementType: CustodyMovementType | string;
  quantity: number;
}

export function custodySignedQty(movement: CustodyMovement): number {
  const qty = Number(movement.quantity) || 0;
  switch (movement.movementType) {
    case 'sent':
    case 'adjusted':
      return qty;
    case 'consumed':
    case 'returned':
    case 'lost':
      return -qty;
    default:
      return 0;
  }
}

export function custodyBalance(movements: CustodyMovement[]): number {
  return movements.reduce((sum, m) => sum + custodySignedQty(m), 0);
}

export function kitKindToCustody(kind: string): CustodyMovementType | null {
  if (kind === 'enviado') return 'sent';
  if (kind === 'devolvido') return 'returned';
  if (kind === 'ajuste') return 'adjusted';
  return null;
}
