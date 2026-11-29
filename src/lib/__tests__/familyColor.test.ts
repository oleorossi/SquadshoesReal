import { describe, expect, it } from 'vitest';
import {
  buildFamilySku,
  defaultSkuPrefix,
  normalizeColorHex,
  normalizeSku,
  toggleOverride,
} from '@/lib/familyColor';

describe('familyColor', () => {
  it('gera prefixo da família sem espaços e acentos', () => {
    expect(defaultSkuPrefix('NAPA SOFT')).toBe('NAPASOFT');
    expect(defaultSkuPrefix('Glow Metálic + Massabox')).toBe('GLOWMETALICMASSA');
  });

  it('monta SKU família + código da cor', () => {
    expect(buildFamilySku('NAPASOFT', '001')).toBe('NAPASOFT-001');
    expect(buildFamilySku('', 'X1')).toBe('X1');
  });

  it('normaliza SKU digitado (código do fornecedor)', () => {
    expect(normalizeSku(' sr 7415 ')).toBe('SR-7415');
  });

  it('valida amostra hex', () => {
    expect(normalizeColorHex('abc')).toBe('#AABBCC');
    expect(normalizeColorHex('#d4b483')).toBe('#D4B483');
    expect(normalizeColorHex('zz')).toBeNull();
  });

  it('liga e desliga personalização mantendo a ordem dos campos', () => {
    expect(toggleOverride(['preco'], 'largura', true)).toEqual(['largura', 'preco']);
    expect(toggleOverride(['largura', 'preco'], 'largura', false)).toEqual(['preco']);
  });
});
