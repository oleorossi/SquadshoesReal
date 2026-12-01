import { describe, expect, it } from 'vitest';
import {
  formatAddressLine, formatCep, formatCnpj, formatIe, formatPhone,
  qrValueForPvs, uniquePvNumbers,
} from '@/lib/brDocuments';

describe('brDocuments', () => {
  it('máscara CNPJ, CEP, telefone e IE com os dados reais da LNG', () => {
    expect(formatCnpj('08381155001875')).toBe('08.381.155/0018-75');
    expect(formatCep('25581325')).toBe('25581-325');
    expect(formatPhone('2136602190')).toBe('(21) 3660-2190');
    expect(formatPhone('21987654321')).toBe('(21) 98765-4321');
    expect(formatIe('11305539')).toBe('11.305.539');
  });

  it('não inventa máscara quando o valor não fecha', () => {
    expect(formatCnpj('123')).toBe('123');
    expect(formatCep('123')).toBe('123');
    expect(formatPhone('123')).toBe('123');
    expect(formatIe('123')).toBe('123');
    expect(formatIe('11.305.539')).toBe('11.305.539');
  });

  it('monta o endereço com número e complemento', () => {
    const a = formatAddressLine({
      endereco: 'Rua Maria Soares Sendas',
      numero: '705',
      complemento: 'PARTE GALPAO',
      bairro: 'Venda Velha',
      cidade: 'São João de Meriti',
      estado: 'RJ',
      cep: '25581325',
    });
    expect(a.linha1).toBe('Rua Maria Soares Sendas, 705 — PARTE GALPAO');
    expect(a.linha2).toBe('Venda Velha · São João de Meriti/RJ · CEP 25581-325');
  });

  it('lista PVs únicos na ordem e gera o QR com uma linha por PV', () => {
    expect(uniquePvNumbers('PV-00252', ['PV-00257', 'PV-00252'], 'PV-00255'))
      .toEqual(['PV-00252', 'PV-00257', 'PV-00255']);
    expect(qrValueForPvs(['PV-00252', 'PV-00257'])).toBe('PV-00252\nPV-00257');
  });
});
