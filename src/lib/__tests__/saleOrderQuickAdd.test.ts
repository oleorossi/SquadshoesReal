import { describe, expect, it } from 'vitest';
import {
  buildGradePresets,
  gradeFitsSizes,
  gradeSequence,
  isBlankSaleOrderDraftItem,
  itemColorKey,
  normalizeGrade,
} from '@/lib/saleOrderQuickAdd';
import { computeSaleOrderGradeSizes, parseSaleOrderSizeRange } from '@/lib/saleOrderGradeSizes';

const ADULTO = ['34', '35', '36', '37', '38', '39', '40'];
const MAIS_USADA = { 34: 1, 35: 1, 36: 2, 37: 3, 38: 2, 39: 2, 40: 1 };

describe('grades sugeridas do "Adicionar referência"', () => {
  it('sugere primeiro a grade do último item e depois as mais usadas que cabem na faixa', () => {
    const presets = buildGradePresets({
      sizes: ADULTO,
      lastItemGrade: { 35: 1, 36: 3, 37: 4, 38: 2, 39: 2 },
      history: [MAIS_USADA, MAIS_USADA, MAIS_USADA, { 34: 1, 35: 2, 36: 2, 37: 3, 38: 2, 39: 1, 40: 1 }, { 25: 1, 26: 1 }],
    });
    expect(presets.map((p) => p.label)).toEqual(['Igual ao último item', 'Mais usada', '2ª mais usada']);
    expect(presets[1].grade).toEqual(normalizeGrade(MAIS_USADA));
    expect(presets[1].total).toBe(12);
    // grade infantil não aparece para referência adulta
    expect(presets.some((p) => '25' in p.grade)).toBe(false);
  });

  it('não repete a grade do último item quando ela também é a mais usada', () => {
    const presets = buildGradePresets({ sizes: ADULTO, lastItemGrade: MAIS_USADA, history: [MAIS_USADA, MAIS_USADA] });
    expect(presets).toHaveLength(1);
    expect(presets[0].source).toBe('last_item');
  });

  it('descarta numerações zeradas e grade fora da faixa', () => {
    expect(normalizeGrade({ 36: 2, 35: 0, 34: 1 })).toEqual({ 34: 1, 36: 2 });
    expect(gradeFitsSizes({ 41: 1 }, ADULTO)).toBe(false);
    expect(gradeFitsSizes({}, ADULTO)).toBe(false);
    expect(gradeSequence(normalizeGrade(MAIS_USADA), ADULTO)).toBe('1-1-2-3-2-2-1');
  });

  it('identifica só a linha vazia do formulário como substituível', () => {
    expect(isBlankSaleOrderDraftItem({ reference_id: '', color: '' })).toBe(true);
    expect(isBlankSaleOrderDraftItem({ id: 'x', reference_id: '', color: '' })).toBe(false);
    expect(isBlankSaleOrderDraftItem({ reference_id: 'ref', color: '' })).toBe(false);
    expect(itemColorKey('r', null, ' preto ')).toBe(itemColorKey('r', undefined, 'PRETO'));
  });
});

describe('numerações da grade (extraído do item, sem mudança)', () => {
  it('usa a faixa do solado e as conjugações', () => {
    expect(computeSaleOrderGradeSizes({
      soleSizeRange: { sizeFrom: 33, sizeTo: 36 },
      soleConjugations: [{ size_key: '33/34', sizes: [33, 34], display_order: 1 }],
      sheetSizes: '34-40',
      shoeCategory: 'Rasteirinha',
      grade: {},
    })).toEqual(['33/34', '35', '36']);
  });

  it('cai na ficha sem solado e preserva numeração órfã com pares', () => {
    expect(computeSaleOrderGradeSizes({
      soleSizeRange: null, soleConjugations: [], sheetSizes: '35-37', shoeCategory: null, grade: { 41: 2, 36: 1 },
    })).toEqual(['35', '36', '37', '41']);
    expect(parseSaleOrderSizeRange('34-40', 'Infantil')[0]).toBe(21);
  });
});
