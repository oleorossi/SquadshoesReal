import { describe, expect, it } from 'vitest';
import { compareColorBillingClose, sortColorsByBillingClose } from '@/lib/colorBillingClose';
import { custodyBalance, kitKindToCustody } from '@/lib/custodyBalance';
import { incomingCounts, projectedStock, suggestedPurchaseQty } from '@/lib/futureStockProjection';
import { normalizeFrozenPositions, pinOnlySelected } from '@/lib/frozenSequencePositions';

describe('desempate de cor — fecha faturamento antes', () => {
  it('na mesma semana, a cor com entrega mais cedo vem antes, mesmo se o nome for depois no alfabeto', () => {
    const rows = sortColorsByBillingClose([
      { color: 'PRETO', deliveryDeadline: '2026-12-14', billingAnchor: '2026-12-14', pvProgress: 10, pvNumber: 'PV-1' },
      { color: 'OFF WHITE', deliveryDeadline: '2026-12-10', billingAnchor: '2026-12-14', pvProgress: 0, pvNumber: 'PV-2' },
    ]);
    expect(rows.map((r) => r.color)).toEqual(['OFF WHITE', 'PRETO']);
  });

  it('empate de data usa o PV mais perto de fechar, sem prioridade de cliente', () => {
    const cmp = compareColorBillingClose(
      { color: 'A', deliveryDeadline: '2026-12-10', billingAnchor: '2026-12-07', pvProgress: 30, pvNumber: 'PV-00269' },
      { color: 'B', deliveryDeadline: '2026-12-10', billingAnchor: '2026-12-07', pvProgress: 0, pvNumber: 'PV-00268' },
    );
    expect(cmp).toBeLessThan(0);
  });
});

describe('congelamento e pin', () => {
  it('posições 5, 5, 6, 10 viram 1, 2, 3, 4 preservando a ordem relativa', () => {
    const next = normalizeFrozenPositions([
      { id: 'b', frozenPosition: 5, frozenAt: '2026-12-02' },
      { id: 'a', frozenPosition: 5, frozenAt: '2026-12-01' },
      { id: 'c', frozenPosition: 6, frozenAt: '2026-12-03' },
      { id: 'd', frozenPosition: 10, frozenAt: '2026-12-04' },
    ]);
    expect(next.map((r) => [r.id, r.frozenPosition])).toEqual([
      ['a', 1], ['b', 2], ['c', 3], ['d', 4],
    ]);
  });

  it('pin trava só a OP escolhida', () => {
    const next = pinOnlySelected(
      [{ id: 'a', pinnedPosition: 1 }, { id: 'b', pinnedPosition: 2 }],
      'c',
      2,
    );
    expect(next.map((r) => r.id)).toEqual(['a', 'c', 'b']);
    expect(next).toHaveLength(3);
  });
});

describe('custódia e estoque futuro', () => {
  it('envio soma, retorno e ressalva de ajuste entram no saldo', () => {
    expect(kitKindToCustody('enviado')).toBe('sent');
    expect(kitKindToCustody('devolvido')).toBe('returned');
    expect(custodyBalance([
      { movementType: 'sent', quantity: 10 },
      { movementType: 'returned', quantity: 3 },
      { movementType: 'adjusted', quantity: -1 },
    ])).toBe(6);
  });

  it('OC vencida não entra e a compra sobe para múltiplo, mínimo e caixa', () => {
    expect(incomingCounts('2026-12-01', '2026-12-23')).toBe(false);
    expect(incomingCounts('2026-12-30', '2026-12-23')).toBe(true);
    expect(projectedStock({
      physicalQty: 10, reservedQty: 16, incomingConfirmedQty: 0,
      purchaseMultiple: 6, minOrderQuantity: 12, boxMultiple: 12,
    })).toBe(-6);
    expect(suggestedPurchaseQty({
      physicalQty: 10, reservedQty: 16, incomingConfirmedQty: 0,
      purchaseMultiple: 6, minOrderQuantity: 12, boxMultiple: 12,
    })).toBe(12);
  });

  it('depois de debitar 50 de 100, o projetado usa o saldo 50 — não zera a reserva', () => {
    expect(projectedStock({
      physicalQty: 150, reservedQty: 50, incomingConfirmedQty: 0,
      purchaseMultiple: 1, minOrderQuantity: 0, boxMultiple: 0,
    })).toBe(100);
    expect(suggestedPurchaseQty({
      physicalQty: 150, reservedQty: 0, incomingConfirmedQty: 200,
      purchaseMultiple: 1, minOrderQuantity: 0, boxMultiple: 0,
    })).toBe(0);
    expect(suggestedPurchaseQty({
      physicalQty: 150, reservedQty: 50, incomingConfirmedQty: 160,
      purchaseMultiple: 1, minOrderQuantity: 0, boxMultiple: 0,
    })).toBe(0);
  });
});
