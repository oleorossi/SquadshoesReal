import { describe, expect, it } from 'vitest';
import {
  boxShort,
  groupByBoxType,
  groupByOrder,
  groupBySoleType,
  groupIssues,
  mapIssue,
  mapLine,
  sectorTotals,
  shortFromGrades,
  soleTypeKey,
  sortedSizes,
} from '@/lib/solesPackagingByOrder';

// Recorte real (06/12/2026, leitura): PV-00250 com 2 OPs e PV-00252 com 1 OP
// aberta + 1 encerrada, todos em CAIXA COLMEIA 11 com físico 0.
const box = (remaining: number, available = 0, onOrder = 0) => ({
  packaging_type: 'colmeia', box_type_id: 'cx-colmeia-11', box_name: 'CAIXA COLMEIA 11', unit: 'caixas',
  pairs_per_package: 12, required: remaining, debited: 0, remaining, available, on_order: onOrder, status: 'sem_estoque',
});
const raw = [
  { sale_order_id: 'pv250', sale_order_number: 'PV-00250', sale_order_status: 'Em Produção', order_id: 'op1', order_number: 'OP-2026-06226', order_status: 'Em Produção', reference_code: 'I90', color: 'OFF WHITE', pairs: 588, sole_product_id: 'inf-car', sole_sku: '121321312', sole_color: 'CARAMELO', sole_pending_grade: { '25': 49, '29': 98, '30': 441, _size_from: 23 }, sole_pending_pairs: 588, sole_stock_grade: {}, sole_short_pairs: 588, sole_on_order_pv: 948, packaging: [box(49)], issues: ['falta_solado', 'falta_caixa'] },
  { sale_order_id: 'pv250', sale_order_number: 'PV-00250', sale_order_status: 'Em Produção', order_id: 'op2', order_number: 'OP-2026-06228', order_status: 'Em Produção', reference_code: 'I90', color: 'ROSADO', pairs: 360, sole_product_id: 'inf-car', sole_sku: '121321312', sole_color: 'CARAMELO', sole_pending_pairs: 360, sole_short_pairs: 360, sole_on_order_pv: 948, packaging: [box(30)], issues: ['falta_solado', 'falta_caixa'] },
  { sale_order_id: 'pv252', sale_order_number: 'PV-00252', sale_order_status: 'Em Produção', order_id: 'op3', order_number: 'OP-2026-06199', order_status: 'Em Produção', pairs: 900, sole_product_id: 'inf-car', sole_sku: '121321312', sole_color: 'CARAMELO', sole_pending_pairs: 900, sole_short_pairs: 900, sole_on_order_pv: 1500, packaging: [box(75)], issues: ['falta_solado', 'falta_caixa'] },
  { sale_order_id: 'pv252', sale_order_number: 'PV-00252', sale_order_status: 'Em Produção', order_id: 'op4', order_number: 'OP-2026-06200', order_status: 'Finalizado', pairs: 600, sole_product_id: 'inf-car', sole_sku: '121321312', sole_color: 'CARAMELO', sole_pending_pairs: 600, sole_short_pairs: 600, sole_on_order_pv: 1500, solagem_processed: 600, packaging: [box(50)], issues: ['solagem_sem_baixa'] },
];

describe('solados e embalagem por pedido', () => {
  const lines = raw.map((r) => mapLine(r as Record<string, unknown>));

  it('ignora chaves técnicas da grade e ordena numerações (inclusive conjugadas)', () => {
    expect(lines[0].sole_pending_grade).toEqual({ '25': 49, '29': 98, '30': 441 });
    expect(sortedSizes({ '31/32': 1, '27': 1, '25/26': 1, '30': 1 })).toEqual(['25/26', '27', '30', '31/32']);
  });

  it('agrupa por PV e conta a OC do PV uma vez por solado', () => {
    const groups = groupByOrder(lines);
    expect(groups.map((g) => g.sale_order_number)).toEqual(['PV-00250', 'PV-00252']);
    expect(groups[0].pairs).toBe(948);
    expect(groups[0].soleOnOrder).toBe(948); // não 1.896
    expect(groups[0].boxesRemaining).toBe(79);
    expect(groups[0].boxesShort).toBe(79);
  });

  it('falta de caixa usa o físico uma vez por caixa, não por OP', () => {
    const withStock = [
      mapLine({ ...raw[0], packaging: [box(49, 60)] } as Record<string, unknown>),
      mapLine({ ...raw[1], packaging: [box(30, 60)] } as Record<string, unknown>),
    ];
    const [g] = groupByOrder(withStock);
    expect(g.boxesShort).toBe(19); // 79 necessárias − 60 no físico
    expect(boxShort(withStock[0].packaging[0])).toBe(0);
  });

  it('totais do setor só contam OPs abertas', () => {
    const t = sectorTotals(lines);
    expect(t.ops).toBe(3);
    expect(t.orders).toBe(2);
    expect(t.pairs).toBe(1848);
    expect(t.soleShort).toBe(1848);
    expect(t.soleOnOrder).toBe(948 + 1500);
    expect(t.boxesRemaining).toBe(154);
    expect(t.boxesShort).toBe(154);
  });

  it('agrupa pendências por código, urgentes primeiro', () => {
    const issues = [
      { code: 'caixa_sem_fornecedor', severity: 'baixa', title: 'Caixa sem fornecedor', subject: 'Fitilho' },
      { code: 'op_finalizada_sem_baixa_embalagem', severity: 'media', title: 'OP encerrada sem baixa de caixa', subject: 'PV-00148 · OP-2026-01221', quantity: 3 },
      { code: 'op_finalizada_sem_baixa_embalagem', severity: 'media', title: 'OP encerrada sem baixa de caixa', subject: 'PV-00148 · OP-2026-01222', quantity: 3 },
      { code: 'embalagem_sem_compra', severity: 'alta', title: 'Caixa faltando e fora da OC automática', subject: 'CAIXA COLMEIA 11', quantity: 959 },
    ].map((i) => mapIssue(i as Record<string, unknown>));
    const g = groupIssues(issues);
    expect(g.map((x) => x.code)).toEqual(['embalagem_sem_compra', 'op_finalizada_sem_baixa_embalagem', 'caixa_sem_fornecedor']);
    expect(g[1].items).toHaveLength(2);
    expect(g[1].quantity).toBe(6);
  });

  it('agrupa por tipo de solado + cor e soma a grade, sem repetir o físico', () => {
    const stock = { '25': 100, '29': 50 };
    const a = mapLine({ ...raw[0], sole_pending_grade: { '25': 49, '29': 98 }, sole_pending_pairs: 147, sole_stock_grade: stock, sole_stock_pairs: 150, sole_short_pairs: 97 } as Record<string, unknown>);
    const b = mapLine({ ...raw[1], sole_sku: '121321312', sole_color: 'CARAMELO', sole_pending_grade: { '25': 30, '29': 40 }, sole_pending_pairs: 70, sole_stock_grade: stock, sole_stock_pairs: 150, sole_short_pairs: 0 } as Record<string, unknown>);
    const c = mapLine({ ...raw[2], sale_order_id: 'pv255', sale_order_number: 'PV-00255', sole_sku: 'SL01-02', sole_color: 'CARAMELO', sole_product_id: 'sl01', sole_pending_grade: { '37': 300 }, sole_pending_pairs: 300, sole_stock_grade: { '37': 10 }, sole_stock_pairs: 10, sole_short_pairs: 290, packaging: [] } as Record<string, unknown>);
    // raw[4] may not exist — only 4 items. c uses raw[2] spread above with overrides. Fine.
    const groups = groupBySoleType([a, b, c]);
    const inf = groups.find((g) => g.sole_sku === '121321312');
    const sl = groups.find((g) => g.sole_sku === 'SL01-02');
    expect(inf).toBeTruthy();
    expect(inf!.ops).toBe(2);
    expect(inf!.orders).toBe(1);
    expect(inf!.pendingGrade).toEqual({ '25': 79, '29': 138 });
    expect(inf!.soleStock).toBe(150);
    expect(inf!.soleShort).toBe(shortFromGrades({ '25': 79, '29': 138 }, stock)); // 0+88=88, não 97+0
    expect(sl!.ops).toBe(1);
    expect(soleTypeKey(a)).toBe('121321312::CARAMELO');
  });

  it('agrupa caixa por tipo e usa o físico uma vez no setor', () => {
    const boxes = groupByBoxType(lines.filter((l) => !['Finalizado','Concluído','Cancelado'].includes(l.order_status)));
    expect(boxes).toHaveLength(1);
    expect(boxes[0].box_name).toBe('CAIXA COLMEIA 11');
    expect(boxes[0].remaining).toBe(154);
    expect(boxes[0].available).toBe(0);
    expect(boxes[0].short).toBe(154);
    expect(boxes[0].ops).toBe(3);
  });
});
