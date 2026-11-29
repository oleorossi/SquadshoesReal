import { describe, expect, it } from 'vitest';
import { categoryOrFilter, classifyStockMovement } from '../stockMovementCategory';

describe('stockMovementCategory', () => {
  it('usa a categoria gravada quando existe', () => {
    expect(classifyStockMovement({ movement_category: 'amostra', movement_reason: 'ajuste' })).toBe('amostra');
  });
  it('classifica movimentos antigos como o SQL', () => {
    expect(classifyStockMovement({ movement_reason: 'consumo_op' })).toBe('consumo_op');
    expect(classifyStockMovement({ movement_reason: 'ajuste', description: 'Saída — Perda: rasgou' })).toBe('perda');
    expect(classifyStockMovement({ movement_reason: 'ajuste', description: 'Ajuste / Inventário — contagem 29/11' })).toBe('inventario');
    expect(classifyStockMovement({ movement_reason: 'ajuste', description: 'Ajuste manual — outro' })).toBe('ajuste_manual');
    expect(classifyStockMovement({ movement_reason: 'ajuste', description: 'xyz' })).toBe('outro');
  });
  it('filtro inclui legado sem categoria', () => {
    expect(categoryOrFilter('compra')).toContain('and(movement_category.is.null,movement_reason.eq.compra)');
    expect(categoryOrFilter('perda')).toContain('description.ilike.Saída — Perda*');
  });
});
