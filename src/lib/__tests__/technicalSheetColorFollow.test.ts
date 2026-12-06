import { describe, expect, it } from 'vitest';
import {
  buildColorFollowRows,
  componentToStrapConsumptionPerSize,
  directComponentLooksLikeStrap,
  findDuplicateDirectComponents,
  removeDuplicateDirectComponents,
  usedDirectComponentIds,
} from '@/lib/technicalSheetColorFollow';

const EL = '11111111-1111-4111-8111-111111111111';
const FIV = '22222222-2222-4222-8222-222222222222';
const line = (product_id: string | null, product_name: string, quantity = 1) => ({ product_id, product_name, quantity, group_name: null });

describe('technicalSheetColorFollow', () => {
  it('acha o caso NL04: Elástico 6MM 3x', () => {
    const lines = [line(EL, 'ELÁSTICO 6MM', 2), line(FIV, 'FIVELA'), line(EL, 'ELÁSTICO 6MM', 2), line(EL.toUpperCase(), 'ELÁSTICO 6MM', 2)];
    const dups = findDuplicateDirectComponents(lines);
    expect(dups).toHaveLength(1);
    expect(dups[0].indexes).toEqual([0, 2, 3]);
    const cleaned = removeDuplicateDirectComponents(lines);
    expect(cleaned.map((l) => l.product_name)).toEqual(['ELÁSTICO 6MM', 'FIVELA']);
    expect(cleaned[0].quantity).toBe(2);
  });

  it('sem repetidos devolve a mesma referência e ignora linhas sem SKU', () => {
    const lines = [line(EL, 'A'), line(null, ''), line(null, '')];
    expect(findDuplicateDirectComponents(lines)).toEqual([]);
    expect(removeDuplicateDirectComponents(lines)).toBe(lines);
  });

  it('lista SKUs das outras linhas', () => {
    expect(usedDirectComponentIds([line(EL, 'A'), line(FIV, 'B'), line(null, '')], 0)).toEqual([FIV]);
  });

  it('marca componente com cara de tira', () => {
    expect(directComponentLooksLikeStrap(line(EL, 'Elastico 6mm'))).toBe(true);
    expect(directComponentLooksLikeStrap(line(FIV, 'FIVELA DOURADA'))).toBe(false);
  });

  it('monta as linhas de cor: tira segue principal, tira pronta no pedido, componente fixo', () => {
    const rows = buildColorFollowRows({
      hasStraps: true,
      strapLines: [
        { label: 'FRENTE', group_name: 'TIRA STRASS 6MM', identity_basis: 'finished_product_group', identity_group_id: FIV },
        { label: 'TRASEIRA', group_name: 'ELÁSTICO FORRADO 7MM', identity_basis: 'reference_base', color_mode: 'follow_main', material_mode: 'fixed_group', material_group_id: EL },
      ],
      directComponents: [line(EL, 'ELÁSTICO 6MM'), line(EL, 'ELÁSTICO 6MM')],
      groupNameById: new Map([[EL, 'NAPA MADRID']]),
    });
    expect(rows.map((r) => [r.label, r.color])).toEqual([
      ['FRENTE', 'chosen_on_order'],
      ['TRASEIRA', 'follows_main'],
      ['ELÁSTICO 6MM', 'fixed'],
      ['ELÁSTICO 6MM', 'fixed'],
    ]);
    expect(rows[0].material).toBe('Tira pronta (grupo próprio)');
    expect(rows[1].material).toBe('Material fixo: NAPA MADRID');
    expect(rows[2].warning).toMatch(/tira/);
    expect(rows[3].warning).toMatch(/Repetido/);
  });

  it('sem tiras habilitadas não lista tiras órfãs', () => {
    const rows = buildColorFollowRows({ hasStraps: false, strapLines: [{ label: 'X' }], directComponents: [] });
    expect(rows).toEqual([]);
  });

  it('converte qtd por par (m/cm) em cm por pé; outras unidades não', () => {
    expect(componentToStrapConsumptionPerSize({ quantity: 2, unit: 'm' }, [34, 35])).toEqual({ '34': 100, '35': 100 });
    expect(componentToStrapConsumptionPerSize({ quantity: 50, unit: 'cm' }, [34])).toEqual({ '34': 25 });
    expect(componentToStrapConsumptionPerSize({ quantity: 2, unit: 'un' }, [34])).toEqual({});
    expect(componentToStrapConsumptionPerSize({ quantity: 0, unit: 'm' }, [34])).toEqual({});
  });
});
