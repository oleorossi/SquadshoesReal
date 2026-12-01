import { describe, expect, it } from 'vitest';
import {
  cartoesPrintPath,
  destinoImprimirFichas,
  etiquetasTalaoPath,
  fichaConferenciaPath,
  parsePrintFormatParam,
} from '../printWorkSheetsDeepLink';

describe('parsePrintFormatParam', () => {
  it('reconhece os formatos antigos (só para redirecionar links velhos)', () => {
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

describe('etiquetasTalaoPath (modelo só-talão)', () => {
  it('abre a aba Etiquetas e cartões dos Talões com as OPs, sem formato de fardo/caixa/montador', () => {
    const path = etiquetasTalaoPath(['aaa', 'bbb']);
    expect(path).toBe('/producao/taloes?aba=cartoes&orderIds=aaa,bbb');
    expect(etiquetasTalaoPath()).toBe('/producao/taloes?aba=cartoes');
    expect(cartoesPrintPath(['aaa'], 'montador')).toBe('/producao/taloes?aba=cartoes&orderIds=aaa');
  });
});

describe('destinoImprimirFichas', () => {
  it('manda sectors=Expedição para a ficha de conferência', () => {
    expect(destinoImprimirFichas('orderIds=aaa&sectors=Expedição'))
      .toBe('/expedicao/ficha-conferencia?orderIds=aaa');
  });

  it('links antigos de fardo/caixa/montador caem nas etiquetas e cartões do talão', () => {
    for (const f of ['fardo', 'caixa', 'montador']) {
      const path = destinoImprimirFichas(`orderIds=aaa,bbb&format=${f}&sectors=Palmilha`);
      expect(path).toBe('/producao/taloes?aba=cartoes&orderIds=aaa,bbb');
      expect(path).not.toContain('format=');
    }
  });

  it('manda ficha A4 de operador (sem format) para os Talões', () => {
    expect(destinoImprimirFichas('orderIds=aaa&sectors=Silk')).toBe('/producao/taloes?orderIds=aaa');
    expect(destinoImprimirFichas('')).toBe('/producao/taloes');
  });

  it('não confunde Expedição com format de cartão', () => {
    const path = destinoImprimirFichas('orderIds=aaa&sectors=Expedição&format=fardo');
    expect(path).toBe('/producao/taloes?aba=cartoes&orderIds=aaa');
    expect(path).not.toContain('ficha-conferencia');
  });
});

describe('fichaConferenciaPath', () => {
  it('aceita lista vazia ou com OPs', () => {
    expect(fichaConferenciaPath()).toBe('/expedicao/ficha-conferencia');
    expect(fichaConferenciaPath(['x'])).toBe('/expedicao/ficha-conferencia?orderIds=x');
  });
});
