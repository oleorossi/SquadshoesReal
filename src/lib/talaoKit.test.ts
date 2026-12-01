import { describe, expect, it } from 'vitest';
import {
  ageTone, devolucaoPayload, formatQty, kitLinhas, kitPayload, kitResumo, normalizeKitSaldo, normalizeKitSugestao,
  parseQty, roundForUnit, validateDevolucao, validateKit, type KitSaldoMaterial,
} from '@/lib/talaoKit';

const sug = normalizeKitSugestao({
  pares: 120,
  items: [
    { productId: 'p-linha', name: 'LINHANYL', unit: 'kg', color: 'PRETO', quantity: 0.1084, source: 'ficha', taloes: 2 },
    { productId: 'p-elast', name: 'Elástico 1 cm', unit: 'm', quantity: '18.004', source: 'ficha_media', taloes: 2 },
    { productId: '', name: 'sem id' },
  ],
  semKit: ['0415-T01'],
});

const mat = (over: Partial<KitSaldoMaterial> = {}): KitSaldoMaterial => ({
  productId: 'p-linha', name: 'LINHANYL', unit: 'kg', enviado: 0.108, consumo: 0.054, devolvido: 0, ajuste: 0,
  emPoder: 0.054, desde: '2026-11-28T10:00:00-03:00', dias: 3, osAbertas: 1, unitCost: 80, value: 4.32, ...over,
});

describe('E5 · kit pela ficha', () => {
  it('normaliza a sugestão e descarta material sem id', () => {
    expect(sug.pares).toBe(120);
    expect(sug.items).toHaveLength(2);
    expect(sug.items[1].quantity).toBe(18.004);
    expect(sug.items[1].source).toBe('ficha_media');
    expect(sug.semKit).toEqual(['0415-T01']);
  });

  it('arredonda por unidade: kg 3 casas, m 2, unidade inteira para cima', () => {
    expect(roundForUnit(0.1084, 'kg')).toBe(0.108);
    expect(roundForUnit(18.004, 'm')).toBe(18);
    expect(roundForUnit(2.1, 'cone')).toBe(3);
    expect(formatQty(0.108, 'kg')).toBe('0,108 kg');
    expect(formatQty(1234.5, 'm')).toBe('1.234,5 m');
  });

  it('lê quantidade no formato brasileiro', () => {
    expect(parseQty('0,108')).toBe(0.108);
    expect(parseQty('1.234,5')).toBe(1234.5);
    expect(parseQty('2.5')).toBe(2.5);
    expect(parseQty(' ')).toBeNull();
    expect(parseQty('abc')).toBeNull();
  });

  it('só o que foi marcado como separado vai para o banco, e a marcação sobrevive ao recálculo', () => {
    let l = kitLinhas(sug.items);
    expect(kitResumo(l)).toEqual({ separados: 0, total: 2 });
    expect(kitPayload(l)).toEqual([]);
    l = l.map((x) => (x.productId === 'p-linha' ? { ...x, separado: true } : x));
    expect(kitPayload(l)).toEqual([{ productId: 'p-linha', quantity: 0.108 }]);
    const again = kitLinhas(sug.items, l);
    expect(again.find((x) => x.productId === 'p-linha')?.separado).toBe(true);
    l = l.map((x) => (x.productId === 'p-elast' ? { ...x, separado: true, qtyText: '20' } : x));
    expect(kitPayload(l)).toEqual([{ productId: 'p-linha', quantity: 0.108 }, { productId: 'p-elast', quantity: 20 }]);
  });

  it('valida quantidade do kit: inválida, zero marcada e mais que o triplo da ficha', () => {
    const base = kitLinhas(sug.items).map((x) => ({ ...x, separado: true }));
    expect(validateKit(base)).toEqual([]);
    expect(validateKit([{ ...base[0], qtyText: 'x' }])[0]).toMatch(/inválida/);
    expect(validateKit([{ ...base[0], qtyText: '0' }])[0]).toMatch(/zero/);
    expect(validateKit([{ ...base[1], qtyText: '60' }])[0]).toMatch(/triplo/);
    expect(validateKit([{ ...base[1], separado: false, qtyText: 'x' }])).toEqual([]);
  });
});

describe('E5 · material em poder', () => {
  it('normaliza o saldo; valores nulos para quem não é gestão', () => {
    const s = normalizeKitSaldo([{ contractorId: 'c1', contractorName: 'Ateliê', value: null,
      materials: [{ productId: 'p', name: 'Linha', unit: 'kg', enviado: '0.108', emPoder: 0.054, dias: 2, unitCost: null, value: null }] }]);
    expect(s[0].materials[0].enviado).toBe(0.108);
    expect(s[0].materials[0].value).toBeNull();
    expect(s[0].value).toBeNull();
    expect(normalizeKitSaldo(null)).toEqual([]);
  });

  it('devolução não passa do saldo em poder e exige ao menos um material', () => {
    const ms = [mat(), mat({ productId: 'p-elast', name: 'Elástico', unit: 'm', emPoder: 10 })];
    expect(validateDevolucao(ms, {})).toEqual(['Informe quanto voltou de algum material.']);
    expect(validateDevolucao(ms, { 'p-linha': '0,1' })[0]).toMatch(/0,054 kg em poder/);
    expect(validateDevolucao(ms, { 'p-linha': '0,05', 'p-elast': '' })).toEqual([]);
    expect(validateDevolucao(ms, { 'p-elast': '-1' })[0]).toMatch(/inválida/);
    expect(devolucaoPayload(ms, { 'p-linha': '0,05', 'p-elast': '0' })).toEqual([{ productId: 'p-linha', quantity: 0.05 }]);
  });

  it('material na rua há mais de 30 dias pede revisão', () => {
    expect(ageTone(null)).toBe('ok');
    expect(ageTone(10)).toBe('ok');
    expect(ageTone(20)).toBe('atencao');
    expect(ageTone(31)).toBe('alerta');
  });
});
