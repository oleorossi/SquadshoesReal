import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { alturaInfoBloco, gradeDerivadaDaOp, gradesDoBloco, type ItemGradePedido, type VinculoOp } from '@/lib/fichaAcompanhamento';
import type { TalaoOp } from '@/lib/taloes';

const op = (over: Partial<TalaoOp> = {}): TalaoOp => ({
  order_id: 'op1', op: 'OP-2026-06202', pv: 'PV-00255', pedido_cliente: null, client: null, ref: 'REF', color: 'NATURAL',
  quantity: 960, grade: { 34: 80, 35: 80, 36: 160, 37: 240, 38: 160, 39: 160, 40: 80 }, status: 'Em produção',
  billing_week: null, deadline: null, motor_position: null, wait_reason: null, stages: [], lots: [], ...over,
});
const G = { 34: 1, 35: 1, 36: 2, 37: 3, 38: 2, 39: 2, 40: 1 };
const item = (id: string, grade: Record<string, number>, quantity: number, extra: Partial<ItemGradePedido> = {}): ItemGradePedido => ({
  item_id: id, reference_id: 'r1', color: 'NATURAL', grade, quantity, fichas: null, created_at: `2026-11-0${id.length}`, ...extra,
});

describe('grade individual do pedido (azul) + total (vermelho)', () => {
  it('uma grade: 1-1-2-3-2-2-1 = 12 × 80', () => {
    const v: VinculoOp[] = [{ order_id: 'op1', op: 'OP-2026-06202', sale_order_item_id: 'i1', reference_id: 'r1' }];
    const r = gradesDoBloco(op(), [item('i1', G, 960)], v);
    expect(r.rotuloTotal).toBe('TOTAL');
    expect(r.linhas).toHaveLength(1);
    expect(r.linhas[0]).toMatchObject({ rotulo: 'GRADE', grade: G, pares: 12, qtd: 80, quantidade: 960, outraOp: null });
  });

  it('várias grades da mesma ref + cor numa OP: uma linha por grade, iguais somam', () => {
    const G2 = { 34: 1, 35: 2, 36: 2, 37: 3, 38: 2, 39: 1, 40: 1 };
    const itens = [item('i1', G, 600), item('i22', G2, 240), item('i333', G, 120), item('x', G, 999, { color: 'OFF WHITE' })];
    const r = gradesDoBloco(op(), itens, [{ order_id: 'op1', op: 'OP-2026-06202', sale_order_item_id: null, reference_id: 'r1' }]);
    expect(r.linhas.map((l) => [l.rotulo, l.qtd, l.quantidade])).toEqual([['GRADE A', 60, 720], ['GRADE B', 20, 240]]);
    expect(r.rotuloTotal).toBe('TOTAL');
  });

  it('grade de outro item que virou outra OP vem marcada e o total é o desta OP', () => {
    const G2 = { 34: 2, 35: 2, 36: 2, 37: 2, 38: 2, 39: 1, 40: 1 };
    const v: VinculoOp[] = [
      { order_id: 'op1', op: 'OP-2026-06202', sale_order_item_id: 'i1', reference_id: 'r1' },
      { order_id: 'op2', op: 'OP-2026-06300', sale_order_item_id: 'i22', reference_id: 'r1' },
    ];
    const r = gradesDoBloco(op(), [item('i22', G2, 240), item('i1', G, 960)], v);
    expect(r.linhas.map((l) => [l.rotulo, l.outraOp])).toEqual([['GRADE A', null], ['GRADE B', '06300']]);
    expect(r.rotuloTotal).toBe('TOTAL OP');
  });

  it('OP antiga sem item: grade tirada da própria OP quando divide exato; senão nenhuma', () => {
    expect(gradesDoBloco(op(), [], [])).toEqual({ linhas: [expect.objectContaining({ grade: G, pares: 12, qtd: 80 })], rotuloTotal: 'TOTAL' });
    expect(gradeDerivadaDaOp({ grade: { 34: 5, 35: 7 }, quantity: 12 })).toEqual([expect.objectContaining({ qtd: 1, pares: 12 })]);
    expect(gradeDerivadaDaOp({ grade: { 34: 5, 35: 6 }, quantity: 11 })).toEqual([]);
  });

  it('cabeçalho da OP cresce uma linha por grade (paginação conta a altura)', () => {
    const base = { atelie: [], alertas: [] };
    expect(alturaInfoBloco({ ...base, gradesPedido: [1] })).toBe(34);
    expect(alturaInfoBloco({ ...base, atelie: ['a', 'b'], gradesPedido: [1, 2, 3] })).toBeCloseTo(12 + 5 * 4.6 + 2 * 4);
  });

  it('impressão: azul #0B4F9C nas grades e vermelho #C00000 no total, com cor exata', () => {
    const src = readFileSync('src/components/taloes/FichaAcompanhamentoPrintWork.tsx', 'utf8');
    expect(src).toContain("background: '#0B4F9C'");
    expect(src).toContain("background: '#C00000'");
    expect(src.indexOf('data-linha="grade"')).toBeLessThan(src.indexOf('data-linha="total"'));
  });
});
