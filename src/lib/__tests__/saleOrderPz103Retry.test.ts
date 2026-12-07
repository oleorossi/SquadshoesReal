import { describe, expect, it } from 'vitest';
import {
  SALE_ORDER_PZ103_LIST_MESSAGE,
  saleOrderMaterializationRetryBlocked,
} from '@/lib/saleOrderCommand';

describe('retry de materialização no PZ103', () => {
  it('bloqueia o loop quando o erro é o plano comprometido', () => {
    expect(saleOrderMaterializationRetryBlocked(
      'Plano material já comprometido no fato físico; mudança exige compensação',
    )).toBe(true);
    expect(saleOrderMaterializationRetryBlocked(
      'ERROR: PZ103: Plano material já comprometido no fato físico; mudança exige compensação',
    )).toBe(true);
    expect(saleOrderMaterializationRetryBlocked(
      'mudanca exige compensacao',
    )).toBe(true);
  });

  it('deixa retentar erro que não é PZ103', () => {
    expect(saleOrderMaterializationRetryBlocked(null)).toBe(false);
    expect(saleOrderMaterializationRetryBlocked('')).toBe(false);
    expect(saleOrderMaterializationRetryBlocked(
      'canceling statement due to lock timeout',
    )).toBe(false);
    expect(saleOrderMaterializationRetryBlocked(
      'Papel sem permissão para executar o comando promote',
    )).toBe(false);
  });

  it('a mensagem da lista explica que repetir não resolve', () => {
    expect(SALE_ORDER_PZ103_LIST_MESSAGE).toMatch(/Tentar de novo só repete o erro/);
    expect(SALE_ORDER_PZ103_LIST_MESSAGE).toMatch(/comprometido/);
    expect(SALE_ORDER_PZ103_LIST_MESSAGE).not.toMatch(/PZ103/);
  });
});
