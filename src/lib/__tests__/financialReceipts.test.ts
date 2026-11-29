import { describe, expect, it } from 'vitest';
import {
  buildRecebimentoEntry,
  isRecebimentoEntry,
  isReceitaRecognitionEntry,
  receivedAmountFor,
  sumRecebido,
  sumReceita,
} from '../financialReceipts';

const faturamento = {
  type: 'receita',
  status: 'confirmed',
  amount: 1000,
  entry_date: '2026-09-12',
  reference_type: 'sale_order',
  reference_id: 'pv-1',
};

const cancelNf = {
  type: 'receita',
  status: 'confirmed',
  amount: -200,
  entry_date: '2026-08-31',
  reference_type: 'sale_order_cancel_nfe',
  reference_id: 'pv-2',
};

const estornado = {
  type: 'receita',
  status: 'estornado',
  amount: 5000,
  entry_date: '2026-07-03',
  reference_type: 'sale_order',
  reference_id: 'pv-3',
};

const recebimento = {
  type: 'receita',
  status: 'confirmed',
  amount: 400,
  entry_date: '2026-11-29',
  reference_type: 'recebimento',
  reference_id: 'pv-1',
  category: 'recebimento',
};

describe('financialReceipts — canônico em financial_entries', () => {
  it('separa receita de faturamento e recebido de caixa, sem somar os dois na receita', () => {
    const entries = [faturamento, cancelNf, estornado, recebimento];
    expect(isReceitaRecognitionEntry(faturamento)).toBe(true);
    expect(isReceitaRecognitionEntry(recebimento)).toBe(false);
    expect(isRecebimentoEntry(recebimento)).toBe(true);
    expect(sumReceita(entries)).toBe(800);
    expect(sumRecebido(entries)).toBe(400);
    expect(sumReceita(entries, '2026-09-01', '2026-09-30')).toBe(1000);
    expect(sumRecebido(entries, '2026-09-01', '2026-09-30')).toBe(0);
  });

  it('ignora estorno e pendente', () => {
    expect(sumReceita([estornado, { ...faturamento, status: 'pendente' }])).toBe(0);
    expect(sumRecebido([{ ...recebimento, status: 'estornado' }])).toBe(0);
  });

  it('soma recebido só das referências do título/PV', () => {
    expect(receivedAmountFor([recebimento, { ...recebimento, reference_id: 'pv-x', amount: 99 }], ['pv-1'])).toBe(400);
    expect(receivedAmountFor([recebimento], ['ar-1'])).toBe(0);
  });

  it('monta o lançamento oficial de recebimento', () => {
    const row = buildRecebimentoEntry({
      amount: 150,
      entryDate: '2026-11-29',
      description: 'Recebimento PV-00100',
      referenceId: 'pv-1',
    });
    expect(row).toMatchObject({
      type: 'receita',
      status: 'confirmed',
      amount: 150,
      entry_date: '2026-11-29',
      reference_type: 'recebimento',
      reference_id: 'pv-1',
      category: 'recebimento',
    });
  });
});
