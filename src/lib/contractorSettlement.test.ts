import { describe, expect, it } from 'vitest';
import {
  applyMaterialOverrides,
  defaultSettlementDueDate,
  previewSampleSettlement,
  settlementDisplayStatus,
  settlementPeriodFor,
  shiftSettlementPeriod,
  summarizeSettlement,
  validateSettlement,
  type SettlementLine,
} from './contractorSettlement';

const servico = (q: number, p: number, prev = false): SettlementLine => ({
  line_kind: 'servico', source_type: 'service_order_return', source_id: `s${q}`, service_order_id: null,
  os_number: 'OS-1', line_date: '2026-11-24', description: '', quantity: q, unit_price: p,
  material_per_pair: 0, service_amount: q * p, material_amount: 0, amount: Math.round(q * p * 100) / 100,
  previous_period: prev,
});
const perda = (q: number, p: number, mat: number, id = 'p1'): SettlementLine => ({
  line_kind: 'perda', source_type: 'service_order_return', source_id: id, service_order_id: null,
  os_number: 'OS-1', line_date: '2026-11-26', description: '', quantity: q, unit_price: p,
  material_per_pair: mat, service_amount: q * p, material_amount: q * mat, amount: -(q * p + q * mat),
  previous_period: false,
});

describe('período do fechamento (igual ao SQL)', () => {
  it('semanal vai de segunda a domingo', () => {
    expect(settlementPeriodFor('semanal', '2026-11-26')).toEqual({ start: '2026-11-23', end: '2026-11-29' });
    expect(settlementPeriodFor('semanal', '2026-11-29')).toEqual({ start: '2026-11-23', end: '2026-11-29' });
    expect(settlementPeriodFor('semanal', '2026-11-30')).toEqual({ start: '2026-11-30', end: '2026-12-06' });
    expect(settlementPeriodFor('semanal', '2026-12-31')).toEqual({ start: '2026-12-28', end: '2027-01-03' });
  });
  it('quinzenal corta no dia 15', () => {
    expect(settlementPeriodFor('quinzenal', '2026-11-15')).toEqual({ start: '2026-11-01', end: '2026-11-15' });
    expect(settlementPeriodFor('quinzenal', '2026-11-16')).toEqual({ start: '2026-11-16', end: '2026-11-30' });
    expect(settlementPeriodFor('quinzenal', '2027-02-20')).toEqual({ start: '2027-02-16', end: '2027-02-28' });
  });
  it('mensal respeita ano bissexto', () => {
    expect(settlementPeriodFor('mensal', '2028-02-10')).toEqual({ start: '2028-02-01', end: '2028-02-29' });
    expect(settlementPeriodFor('mensal', '2026-11-30')).toEqual({ start: '2026-11-01', end: '2026-11-30' });
  });
  it('anda para o período anterior e o seguinte', () => {
    expect(shiftSettlementPeriod('semanal', '2026-11-26', -1)).toEqual({ start: '2026-11-16', end: '2026-11-22' });
    expect(shiftSettlementPeriod('quinzenal', '2026-11-05', -1)).toEqual({ start: '2026-10-16', end: '2026-10-31' });
    expect(shiftSettlementPeriod('mensal', '2026-12-10', 1)).toEqual({ start: '2027-01-01', end: '2027-01-31' });
  });
});

describe('cálculo do fechamento', () => {
  it('soma serviço, desconta perda (serviço + material) e ajustes', () => {
    const lines = [servico(118, 1.2), servico(100, 1.2), servico(50, 1.2, true), perda(2, 1.2, 3)];
    const t = summarizeSettlement(lines, [{ description: 'Adiantamento', amount: -50 }]);
    expect(t.gross).toBe(321.6);
    expect(t.lossDiscount).toBe(8.4);
    expect(t.adjustments).toBe(-50);
    expect(t.net).toBe(263.2);
    expect(t.goodPairs).toBe(268);
    expect(t.lostPairs).toBe(2);
    expect(t.previousCount).toBe(1);
  });
  it('material por par informado na tela muda só a linha de perda', () => {
    const lines = applyMaterialOverrides([servico(118, 1.2), perda(2, 1.2, 3)], { p1: 2 });
    expect(lines[1].amount).toBe(-6.4);
    expect(lines[1].material_amount).toBe(4);
    expect(lines[0].amount).toBe(141.6);
    expect(summarizeSettlement(lines).net).toBe(135.2);
  });
  it('material negativo vira zero (só o serviço é descontado)', () => {
    const [l] = applyMaterialOverrides([perda(3, 1.5, 2)], { p1: -5 });
    expect(l.amount).toBe(-4.5);
  });
  it('estorno de retorno já fechado entra negativo', () => {
    const est: SettlementLine = { ...servico(0, 0), line_kind: 'estorno', amount: -141.6, quantity: 0 };
    const t = summarizeSettlement([servico(20, 1.2), est]);
    expect(t.reversal).toBe(-141.6);
    expect(t.net).toBe(-117.6);
    expect(validateSettlement([servico(20, 1.2), est], []).ok).toBe(false);
  });
  it('bloqueia ajuste sem descrição, líquido negativo e fechamento vazio', () => {
    expect(validateSettlement([servico(10, 1)], [{ description: '', amount: -5 }]).errors)
      .toContain('Todo ajuste precisa de descrição.');
    expect(validateSettlement([servico(10, 1)], [{ description: 'vale', amount: -50 }]).ok).toBe(false);
    expect(validateSettlement([], []).errors).toContain('Nada a fechar neste período.');
    expect(validateSettlement([servico(10, 1)], []).ok).toBe(true);
  });
  it('ajuste sem valor ou sem descrição não entra no líquido', () => {
    const t = summarizeSettlement([servico(10, 1)], [{ description: 'x', amount: 0 }, { description: '', amount: 9 }]);
    expect(t.net).toBe(10);
  });
});

describe('status e vencimento', () => {
  it('mostra pago, pago em parte, cancelado e sem título', () => {
    expect(settlementDisplayStatus({ status: 'fechado', net_amount: 10, payable_status: 'paid', amount_paid: 10 })).toBe('pago');
    expect(settlementDisplayStatus({ status: 'fechado', net_amount: 10, payable_status: 'pending', amount_paid: 4 })).toBe('pago_parcial');
    expect(settlementDisplayStatus({ status: 'fechado', net_amount: 10, payable_status: 'pending', amount_paid: 0 })).toBe('fechado');
    expect(settlementDisplayStatus({ status: 'cancelado', net_amount: 10 })).toBe('cancelado');
    expect(settlementDisplayStatus({ status: 'fechado', net_amount: 0 })).toBe('sem_titulo');
  });
  it('vence no fim do período + prazo do prestador', () => {
    expect(defaultSettlementDueDate('2026-11-29', 7)).toBe('2026-12-06');
    expect(defaultSettlementDueDate('2026-11-29', null)).toBe('2026-11-29');
    expect(defaultSettlementDueDate('2026-11-29', 999)).toBe('2027-03-29');
  });
  it('a prévia de exemplo bate com a conta', () => {
    const p = previewSampleSettlement();
    expect(summarizeSettlement(p.lines).net).toBe(781.2);
  });
});
