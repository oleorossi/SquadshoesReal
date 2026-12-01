import { describe, expect, it } from 'vitest';
import {
  anticipatedLines,
  kitModeFor,
  listSheetComplexItems,
  markKey,
  sameMarks,
  suggestedSectorsForMarks,
  toggleAllStraps,
  toggleMark,
  validMarks,
  type ComplexItemMark,
} from '../atelierComplexItems';

// Formato real de uma ficha (I90): 4 tiras, 2 componentes diretos, 1 linha de BOM.
const SHEET = {
  upper_material: '',
  upper_material_product_id: null,
  upper_material_group_id: null,
  strap_colors: [
    { id: 't1', technical_strap_line_id: 't1', label: 'TIRA 1', group_name: 'TIRA CHATA 8MM', consumption: 36 },
    { id: 't2', technical_strap_line_id: 't2', label: 'TIRA 2', group_name: 'TIRA CHATA 8MM', consumption: 36 },
    { id: 't3', technical_strap_line_id: 't3', label: 'TIRA 3', group_name: 'TIRA CHATA 8MM', consumption: 36 },
    { id: 'tr', technical_strap_line_id: 'tr', label: 'TRASEIRA', group_name: 'TIRA OVERLOCK 5MM', consumption: 110 },
  ],
  direct_components: [
    { product_id: 'bin', product_name: 'BINÓCULO 6MM: DOURADO', group_name: 'COMPONENTES DIVERSOS', consumption_sector: 'Aviamento' },
    { product_id: 'cor', product_name: 'Coração', group_name: 'COMPONENTES DIVERSOS', consumption_sector: 'Aviamento' },
  ],
  components_accessories: [],
};
const BOM = [{ id: 'b1', product_id: 'cola', part_name: 'Cola', sector: 'Colagem', products: { name: 'COLA FORTE' } }];

describe('itens da ficha que podem ser marcados', () => {
  it('lista tiras, componentes e BOM (sem cabedal quando a ficha não tem material)', () => {
    const items = listSheetComplexItems(SHEET, BOM);
    expect(items.map((i) => `${i.kind}:${i.label}`)).toEqual([
      'strap:TIRA 1',
      'strap:TIRA 2',
      'strap:TIRA 3',
      'strap:TRASEIRA',
      'direct:BINÓCULO 6MM: DOURADO',
      'direct:Coração',
      'bom:COLA FORTE',
    ]);
    expect(items[3].detail).toBe('TIRA OVERLOCK 5MM · 110 cm/par');
  });

  it('inclui o material do cabedal quando existe, e ignora BOM inativa', () => {
    const items = listSheetComplexItems(
      { ...SHEET, upper_material: 'NAPA SOFT', upper_material_group_id: 'g' },
      [...BOM, { id: 'b2', product_id: 'x', is_active: false }],
    );
    expect(items.find((i) => i.kind === 'upper')?.label).toBe('NAPA SOFT');
    expect(items.some((i) => i.key === 'b2')).toBe(false);
  });

  it('nada vem pré-marcado e marcar/desmarcar uma linha funciona', () => {
    const items = listSheetComplexItems(SHEET, BOM);
    let marks: ComplexItemMark[] = [];
    marks = toggleMark(marks, items[3]);
    expect(marks.map(markKey)).toEqual(['strap:tr']);
    marks = toggleMark(marks, items[3]);
    expect(marks).toEqual([]);
  });

  it('"marcar todas as tiras" liga as 4 e, de novo, desliga só as tiras', () => {
    const items = listSheetComplexItems(SHEET, BOM);
    let marks: ComplexItemMark[] = [{ kind: 'direct', key: 'bin' }];
    marks = toggleAllStraps(marks, items);
    expect(marks.filter((m) => m.kind === 'strap')).toHaveLength(4);
    marks = toggleAllStraps(marks, items);
    expect(marks.map(markKey)).toEqual(['direct:bin']);
  });

  it('marcação de linha apagada da ficha é descartada', () => {
    const items = listSheetComplexItems(SHEET, BOM);
    expect(validMarks([{ kind: 'strap', key: 'sumiu' }, { kind: 'strap', key: 'tr' }], items).map(markKey)).toEqual(['strap:tr']);
    expect(sameMarks([{ kind: 'strap', key: 'tr' }], [{ kind: 'strap', key: 'tr', label: 'x' }])).toBe(true);
  });
});

describe('modo do kit e o que é antecipado', () => {
  const lines = [
    { productId: 'napa', productName: 'NAPA da TRASEIRA', required: 31.73, atelierKit: true },
    { productId: 'cola', productName: 'COLA FORTE', required: 10.26, atelierKit: false },
    { productId: 'bin', productName: 'BINÓCULO', required: 1896, atelierKit: false },
  ];

  it('referência com 1 tira complexa antecipa só ela', () => {
    expect(kitModeFor(1, true)).toBe('items');
    expect(anticipatedLines('items', lines).map((l) => l.productId)).toEqual(['napa']);
  });

  it('complexa sem marcação (legacy) segue antecipando tudo', () => {
    expect(kitModeFor(0, true)).toBe('legacy');
    expect(anticipatedLines('legacy', lines)).toHaveLength(3);
  });

  it('marcar item já torna a referência complexa; sem nada, é simples', () => {
    expect(kitModeFor(2, false)).toBe('items');
    expect(kitModeFor(0, false)).toBeNull();
    expect(anticipatedLines(null, lines)).toEqual([]);
  });

  it('sugere ligar Aviamento para tira/componente e Costura para cabedal/BOM', () => {
    expect(suggestedSectorsForMarks([{ kind: 'strap', key: 'a' }])).toEqual(['aviamento']);
    expect(suggestedSectorsForMarks([{ kind: 'upper', key: 'upper' }, { kind: 'bom', key: 'b' }])).toEqual(['costura_cabedal']);
  });
});
