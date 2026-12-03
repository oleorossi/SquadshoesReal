import { describe, expect, it } from 'vitest';
import {
  buildItemProductionKey,
  buildItemStockKey,
  diffSaleOrderItems,
  friendlySaleOrderSaveError,
  itemsNeedingStockCheck,
  opsRequiringCancelConsent,
} from './saleOrderItemMove';
import { formatSaleOrderCommandFailureMessage } from './saleOrderCommand';

// Caso real PV-00250 (02/12/2026): três cores, I701 CHAMPAGNE sai.
const grade = { 25: 1, 26: 1, 27: 1, 28: 1, 29: 2, 30: 2, 31: 1, 32: 1, 33: 1, 34: 1 };
const champ = { id: 'a096043c', reference_id: 'i701', color: 'CHAMPAGNE', quantity: 420, grade, fichas: 35, unit_price: 19.7 };
const offWhite = { id: '055866d0', reference_id: 'i90', color: 'OFF WHITE', quantity: 588, grade, fichas: 49, unit_price: 19.7 };
const rosado = { id: 'f5a98505', reference_id: 'i90', color: 'ROSADO', quantity: 360, grade, fichas: 30, unit_price: 19.7 };
const original = [champ, offWhite, rosado];
const prodKeys = new Map(original.map((item) => [item.id, buildItemProductionKey(item as never)]));
const stockKeys = new Map(original.map((item) => [item.id, buildItemStockKey(item as never)]));
const ops = [
  { id: 'op-06226', order_number: 'OP-2026-06226', status: 'Em Produção', sale_order_item_id: offWhite.id },
  { id: 'op-06227', order_number: 'OP-2026-06227', status: 'Em Produção', sale_order_item_id: champ.id },
  { id: 'op-06228', order_number: 'OP-2026-06228', status: 'Em Produção', sale_order_item_id: rosado.id },
];

describe('PV: o que mudou por item', () => {
  it('tirar a CHAMPAGNE marca só ela como removida', () => {
    const diff = diffSaleOrderItems(prodKeys, [offWhite, rosado] as never);
    expect(diff).toEqual({ removedIds: [champ.id], changedIds: [], newCount: 0 });
  });

  it('só a OP da cor tirada pede cancelamento (antes: as 3)', () => {
    const diff = diffSaleOrderItems(prodKeys, [offWhite, rosado] as never);
    expect(opsRequiringCancelConsent(ops, diff, false).map((op) => op.order_number)).toEqual(['OP-2026-06227']);
  });

  it('mudar a embalagem do PV não pede cancelar OP (só reconcilia embalagem)', () => {
    // Espelha sale_order_header_production_changed após 20270103070000: modo de
    // caixa não é demanda de OP. Sem isso o PZ124 recusa o save com OS aberta.
    const diff = diffSaleOrderItems(prodKeys, original as never);
    expect(opsRequiringCancelConsent(ops, diff, true)).toEqual([]);
  });

  it('nada mudou: nenhuma OP pede cancelamento', () => {
    const diff = diffSaleOrderItems(prodKeys, original as never);
    expect(opsRequiringCancelConsent(ops, diff, false)).toEqual([]);
  });

  it('mudar a quantidade de uma cor marca só ela', () => {
    const diff = diffSaleOrderItems(prodKeys, [champ, { ...offWhite, quantity: 600 }, rosado] as never);
    expect(diff.changedIds).toEqual([offWhite.id]);
    expect(opsRequiringCancelConsent(ops, diff, false).map((op) => op.id)).toEqual(['op-06226']);
  });

  it('preço não é fabril: não pede cancelamento nem estoque', () => {
    const items = [champ, { ...offWhite, unit_price: 21 }, rosado];
    expect(diffSaleOrderItems(prodKeys, items as never).changedIds).toEqual([]);
    expect(itemsNeedingStockCheck(items as never, stockKeys, false)).toEqual([]);
  });
});

describe('Checagem de estoque só do que mudou', () => {
  it('tirar uma cor não re-checa as que ficaram (eram 8–9 faltas falsas por cor)', () => {
    expect(itemsNeedingStockCheck([offWhite, rosado] as never, stockKeys, false)).toEqual([]);
  });

  it('item novo e item alterado são checados', () => {
    const novo = { reference_id: 'i90', color: 'PRETO', quantity: 120, grade };
    const alterado = { ...rosado, quantity: 400 };
    const result = itemsNeedingStockCheck([offWhite, alterado, novo] as never, stockKeys, false);
    expect(result).toEqual([alterado, novo]);
  });

  it('embalagem mudou: checa tudo', () => {
    expect(itemsNeedingStockCheck(original as never, stockKeys, true)).toHaveLength(3);
  });

  it('PV novo (sem chaves gravadas): checa tudo', () => {
    expect(itemsNeedingStockCheck(original as never, null, false)).toHaveLength(3);
  });
});

describe('Mensagens no salvar', () => {
  it('troca o erro cru de FK do ateliê por texto com os caminhos', () => {
    const raw = 'update or delete on table "cabedal_prep_jobs" violates foreign key constraint "service_order_items_atelier_job_id_fkey" on table "service_order_items"';
    const text = friendlySaleOrderSaveError({ code: '23503', message: raw });
    expect(text).toMatch(/Mover para outro pedido/);
    expect(text).toMatch(/Ateliê → Com prestadores/);
    const receiptText = formatSaleOrderCommandFailureMessage({ error: { code: '23503', message: raw } } as never);
    expect(receiptText).toMatch(/NÃO foi salvo/);
    expect(receiptText).not.toMatch(/foreign key/);
  });

  it('PZ124 chega como o servidor escreveu', () => {
    const message = 'Não dá para tirar do pedido o que já está em produção: I701 CHAMPAGNE (420 pares): OP-2026-06227 em produção; OS-00393 com Silvio.';
    expect(formatSaleOrderCommandFailureMessage({ error: { code: 'PZ124', message } } as never)).toBe(message);
  });
});
