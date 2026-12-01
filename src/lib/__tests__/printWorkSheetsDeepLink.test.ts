import { describe, expect, it } from 'vitest';
import {
  caixaPrintPath,
  destinoImprimirFichas,
  fardoPrintPath,
  fichaConferenciaPath,
  parsePrintFormatParam,
} from '../printWorkSheetsDeepLink';

describe('parsePrintFormatParam', () => {
  it('reconhece fardo e aliases', () => {
    expect(parsePrintFormatParam('fardo')).toBe('fardo');
    expect(parsePrintFormatParam('Fardo')).toBe('fardo');
    expect(parsePrintFormatParam('cartao-fisico')).toBe('fardo');
    expect(parsePrintFormatParam('montador')).toBe('montador');
    expect(parsePrintFormatParam('caixa')).toBe('caixa');
    expect(parsePrintFormatParam('a4')).toBeNull();
    expect(parsePrintFormatParam(null)).toBeNull();
    expect(parsePrintFormatParam('')).toBeNull();
  });
});

describe('fardoPrintPath', () => {
  it('abre a prévia já no formato Fardo, na aba de cartões dos Talões', () => {
    const path = fardoPrintPath(['aaa', 'bbb']);
    expect(path).toContain('/producao/taloes?');
    expect(path).toContain('aba=cartoes');
    expect(path).toContain('orderIds=aaa,bbb');
    expect(path).toContain('format=fardo');
    expect(path).toContain(`sectors=${encodeURIComponent('Palmilha')}`);
  });
});

describe('caixaPrintPath', () => {
  it('abre a prévia já no formato Caixa, na aba de cartões dos Talões', () => {
    const path = caixaPrintPath(['aaa', 'bbb']);
    expect(path).toContain('/producao/taloes?');
    expect(path).toContain('aba=cartoes');
    expect(path).toContain('orderIds=aaa,bbb');
    expect(path).toContain('format=caixa');
    expect(path).toContain(`sectors=${encodeURIComponent('Palmilha')}`);
  });
});

describe('destinoImprimirFichas', () => {
  it('manda sectors=Expedição para a ficha de conferência', () => {
    expect(destinoImprimirFichas('orderIds=aaa&sectors=Expedição'))
      .toBe('/expedicao/ficha-conferencia?orderIds=aaa');
  });

  it('manda format=fardo/caixa/montador para a aba de cartões, sem redesenhar o formato', () => {
    expect(destinoImprimirFichas('orderIds=aaa,bbb&format=fardo&sectors=Palmilha'))
      .toBe(fardoPrintPath(['aaa', 'bbb']));
    expect(destinoImprimirFichas('orderIds=aaa&format=caixa'))
      .toBe(caixaPrintPath(['aaa']));
    expect(destinoImprimirFichas('orderIds=aaa&format=montador')).toContain('format=montador');
    expect(destinoImprimirFichas('orderIds=aaa&format=montador')).toContain('aba=cartoes');
  });

  it('manda ficha A4 de operador (sem format) para os Talões', () => {
    expect(destinoImprimirFichas('orderIds=aaa&sectors=Silk')).toBe('/producao/taloes?orderIds=aaa');
    expect(destinoImprimirFichas('')).toBe('/producao/taloes');
  });

  it('não confunde Expedição com format de cartão', () => {
    const path = destinoImprimirFichas('orderIds=aaa&sectors=Expedição&format=fardo');
    expect(path).toContain('/producao/taloes?');
    expect(path).toContain('format=fardo');
    expect(path).not.toContain('ficha-conferencia');
  });
});

describe('fichaConferenciaPath', () => {
  it('aceita lista vazia ou com OPs', () => {
    expect(fichaConferenciaPath()).toBe('/expedicao/ficha-conferencia');
    expect(fichaConferenciaPath(['x'])).toBe('/expedicao/ficha-conferencia?orderIds=x');
  });
});
