import { describe, expect, it } from 'vitest';
import {
  AJUSTE_RECENTES_MAX,
  debitoGrandeResumo,
  defaultMoveKind,
  isDebitoGrande,
  productionOrderIdFromRows,
  readRecentes,
  rememberRecente,
} from '@/lib/ajusteRapido';

describe('defaultMoveKind', () => {
  it('prefere acertar o saldo quando a tela oferece ajuste e saída', () => {
    expect(defaultMoveKind(['saida', 'ajuste'])).toBe('ajuste');
  });
  it('respeita a única opção da tela', () => {
    expect(defaultMoveKind(['entrada'])).toBe('entrada');
    expect(defaultMoveKind(['ajuste'])).toBe('ajuste');
  });
});

describe('isDebitoGrande', () => {
  it('avisa ao zerar um saldo positivo ou baixar metade ou mais', () => {
    expect(isDebitoGrande(100, 0)).toBe(true);
    expect(isDebitoGrande(100, 50)).toBe(true);
    expect(isDebitoGrande(100, 49)).toBe(true);
  });
  it('não avisa em baixa menor, entrada ou saldo já zerado', () => {
    expect(isDebitoGrande(100, 51)).toBe(false);
    expect(isDebitoGrande(100, 100)).toBe(false);
    expect(isDebitoGrande(100, 120)).toBe(false);
    expect(isDebitoGrande(0, 0)).toBe(false);
    expect(isDebitoGrande(0, 10)).toBe(false);
  });
});

describe('debitoGrandeResumo', () => {
  it('fala em português o que vai acontecer', () => {
    expect(debitoGrandeResumo(10, 0, 'm')).toContain('zera o saldo');
    expect(debitoGrandeResumo(10, 0, 'm')).toContain('10 m');
    expect(debitoGrandeResumo(100, 40, 'un')).toContain('60 un');
    expect(debitoGrandeResumo(100, 40, 'un')).toContain('60%');
  });
});

describe('productionOrderIdFromRows', () => {
  it('só devolve id quando a busca achou exatamente uma OP', () => {
    expect(productionOrderIdFromRows([{ id: 'op-1' }])).toBe('op-1');
  });
  it('não usa UUID de PV / lista vazia / mais de uma OP', () => {
    expect(productionOrderIdFromRows(null)).toBeNull();
    expect(productionOrderIdFromRows([])).toBeNull();
    expect(productionOrderIdFromRows([{ id: 'op-1' }, { id: 'op-2' }])).toBeNull();
    expect(productionOrderIdFromRows([{ id: '' }])).toBeNull();
  });
});

describe('rememberRecente', () => {
  it('coloca o mais novo na frente, sem repetir, e respeita o limite', () => {
    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
    };
    rememberRecente('a', storage);
    rememberRecente('b', storage);
    rememberRecente('a', storage);
    expect(readRecentes(storage)).toEqual(['a', 'b']);
    for (let i = 0; i < 20; i++) rememberRecente(`x${i}`, storage);
    const ids = readRecentes(storage);
    expect(ids).toHaveLength(AJUSTE_RECENTES_MAX);
    expect(ids[0]).toBe('x19');
    expect(ids).not.toContain('a');
  });
});
