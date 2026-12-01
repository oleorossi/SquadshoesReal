import { describe, expect, it } from 'vitest';
import {
  documentLabel, formatDocument, isValidCnpj, isValidCpf, receiptFooterFor, validateContractorProfile,
} from './contractorProfile';

// Documentos de exemplo gerados só para teste (dígitos válidos, não são de ninguém do sistema).
const CPF_OK = '529.982.247-25';
const CNPJ_OK = '11.222.333/0001-81';

describe('contractorProfile', () => {
  it('valida CPF', () => {
    expect(isValidCpf(CPF_OK)).toBe(true);
    expect(isValidCpf('52998224726')).toBe(false);
    expect(isValidCpf('111.111.111-11')).toBe(false);
    expect(isValidCpf('123')).toBe(false);
  });

  it('valida CNPJ', () => {
    expect(isValidCnpj(CNPJ_OK)).toBe(true);
    expect(isValidCnpj('11222333000182')).toBe(false);
    expect(isValidCnpj('00000000000000')).toBe(false);
  });

  it('formata documento', () => {
    expect(formatDocument('52998224725')).toBe(CPF_OK);
    expect(formatDocument('11222333000181')).toBe(CNPJ_OK);
    expect(formatDocument('abc')).toBe('abc');
  });

  it('rótulo do documento segue o tipo', () => {
    expect(documentLabel('pf')).toBe('CPF');
    expect(documentLabel('mei')).toBe('CNPJ');
    expect(documentLabel('pj')).toBe('CNPJ');
    expect(documentLabel(null)).toBe('CPF/CNPJ');
  });

  it('documento precisa bater com o tipo', () => {
    expect(validateContractorProfile({ name: 'A', person_type: 'pf', cnpj_cpf: CNPJ_OK }).cnpj_cpf).toBe('CPF inválido.');
    expect(validateContractorProfile({ name: 'A', person_type: 'mei', cnpj_cpf: CPF_OK }).cnpj_cpf).toBe('CNPJ inválido.');
    expect(validateContractorProfile({ name: 'A', person_type: 'pf', cnpj_cpf: CPF_OK })).toEqual({});
    expect(validateContractorProfile({ name: 'A', person_type: 'pj', cnpj_cpf: CNPJ_OK })).toEqual({});
  });

  it('cadastro antigo sem tipo e sem documento continua válido', () => {
    expect(validateContractorProfile({ name: 'Antigo', person_type: null, cnpj_cpf: '' })).toEqual({});
    expect(validateContractorProfile({ name: 'Antigo', person_type: null, cnpj_cpf: CNPJ_OK })).toEqual({});
    expect(validateContractorProfile({ name: 'Antigo', person_type: null, cnpj_cpf: '123' }).cnpj_cpf).toBeDefined();
  });

  it('prazo padrão de 1 a 120 dias, vazio permitido', () => {
    expect(validateContractorProfile({ name: 'A', default_lead_days: null })).toEqual({});
    expect(validateContractorProfile({ name: 'A', default_lead_days: 10 })).toEqual({});
    expect(validateContractorProfile({ name: 'A', default_lead_days: 0 }).default_lead_days).toBeDefined();
    expect(validateContractorProfile({ name: 'A', default_lead_days: 121 }).default_lead_days).toBeDefined();
    expect(validateContractorProfile({ name: 'A', default_lead_days: 2.5 }).default_lead_days).toBeDefined();
  });

  it('nome obrigatório, material e prazo de pagamento não negativos', () => {
    const e = validateContractorProfile({ name: ' ', payment_days: -1, loss_material_cost_per_pair: -2 });
    expect(e.name).toBeDefined();
    expect(e.payment_days).toBeDefined();
    expect(e.loss_material_cost_per_pair).toBeDefined();
  });

  it('PIX muito longo é recusado', () => {
    expect(validateContractorProfile({ name: 'A', pix_key: 'x'.repeat(141) }).pix_key).toBeDefined();
    expect(validateContractorProfile({ name: 'A', pix_key: 'pix@exemplo.com' })).toEqual({});
  });

  it('rodapé do recibo conforme o tipo', () => {
    expect(receiptFooterFor('pf')).toMatch(/pessoa física · sem nota fiscal/);
    expect(receiptFooterFor(null)).toMatch(/pessoa física/);
    expect(receiptFooterFor('mei')).toMatch(/CNPJ/);
  });
});
