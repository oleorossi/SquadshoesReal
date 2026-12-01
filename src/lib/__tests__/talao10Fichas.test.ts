import { describe, expect, it } from 'vitest';
import { fichaParesDaGrade, gradeTotal, simularTaloes, splitGradeEmFichas, splitGradeIntoTaloes, type TalaoOp } from '@/lib/taloes';
import { resumoFichasDoTalao, rotuloFichas, textoGradeFicha } from '@/lib/talaoCorrugados';

const OP06227 = { '25': 35, '26': 35, '27': 35, '28': 35, '29': 70, '30': 70, '31': 35, '32': 35, '33': 35, '34': 35 };
const OP06199 = { '27': 75, '28': 150, '29': 150, '30': 150, '31': 75, '32': 75, '33': 75, '34': 75, '35': 75 };
const totals = (g: Array<Record<string, number>>) => g.map(gradeTotal);

describe('talão = 10 fichas, último com o resto', () => {
  it('OP-06227 (420 p, fichas de 12): 120/120/120/60, não 108/108/108/96', () => {
    const t = splitGradeIntoTaloes(OP06227, 120, 420);
    expect(totals(t)).toEqual([120, 120, 120, 60]);
    expect(t[0]).toEqual({ '25': 10, '26': 10, '27': 10, '28': 10, '29': 20, '30': 20, '31': 10, '32': 10, '33': 10, '34': 10 });
    expect(t[3]).toEqual({ '25': 5, '26': 5, '27': 5, '28': 5, '29': 10, '30': 10, '31': 5, '32': 5, '33': 5, '34': 5 });
  });
  it('OP-06199 (900 p): 7 talões de 120 e 1 de 60', () => {
    expect(totals(splitGradeIntoTaloes(OP06199, 120, 900))).toEqual([120, 120, 120, 120, 120, 120, 120, 60]);
  });
  it('588 p (49 fichas) → 4×120 + 108', () => {
    const g = { '25': 49, '26': 49, '27': 49, '28': 49, '29': 98, '30': 98, '31': 49, '32': 49, '33': 49, '34': 49 };
    expect(totals(splitGradeIntoTaloes(g, 120))).toEqual([120, 120, 120, 120, 108]);
  });
  it('curva-base × quantidade (12 p × 25 fichas = 300)', () => {
    const t = splitGradeIntoTaloes({ '34': 1, '35': 2, '36': 3, '37': 3, '38': 2, '39': 1 }, 120, 300);
    expect(totals(t)).toEqual([120, 120, 60]);
    expect(t[0]).toEqual({ '34': 10, '35': 20, '36': 30, '37': 30, '38': 20, '39': 10 });
  });
  it('fichas de 15 → talões de 150 (10 fichas)', () => {
    expect(fichaParesDaGrade({ '34': 1, '35': 2, '36': 3, '37': 4, '38': 3, '39': 2 }, 360)).toBe(15);
    expect(totals(splitGradeIntoTaloes({ '34': 1, '35': 2, '36': 3, '37': 4, '38': 3, '39': 2 }, 120, 360))).toEqual([150, 150, 60]);
  });
  it('grade irregular: cada talão fecha 10 fichas e a soma por número bate', () => {
    const g = { '34': 37, '35': 61, '36': 83, '37': 59 }; // 240 = 20 fichas
    const t = splitGradeEmFichas(g, 12, 10)!;
    expect(totals(t)).toEqual([120, 120]);
    for (const k of Object.keys(g)) expect(t.reduce((s, x) => s + (x[k] ?? 0), 0)).toBe(g[k as keyof typeof g]);
  });
  it('quantidade que não fecha ficha cai na regra antiga sem sumir par', () => {
    const t = splitGradeIntoTaloes({ '34': 7, '35': 6 }, 120);
    expect(totals(t)).toEqual([13]);
    expect(splitGradeEmFichas({ '34': 7, '35': 6 }, 12)).toBeNull();
  });
});

describe('grade individual da ficha no talão', () => {
  const op = simularTaloes({
    order_id: 'o', op: 'OP-2026-06227', pv: 'PV-00250', pedido_cliente: null, client: null, ref: 'SP132', color: 'X',
    quantity: 420, grade: OP06227, status: 'Em Produção', billing_week: null, deadline: null, motor_position: null,
    wait_reason: null, stages: [],
  } as Omit<TalaoOp, 'lots'>);
  const sizes = Object.keys(OP06227);
  it('talão cheio: 10 fichas de 12, grade 1-1-1-1-2-2-1-1-1-1', () => {
    const r = resumoFichasDoTalao(op, op.lots[0]);
    expect(rotuloFichas(r.fichas, r.corrugado)).toBe('10 fichas de 12');
    expect(r.grupos).toHaveLength(1);
    expect(textoGradeFicha(r.grupos[0].grade, sizes)).toBe('1-1-1-1-2-2-1-1-1-1');
    expect(r.grupos[0].pares).toBe(12);
  });
  it('talão do resto: 5 fichas', () => {
    expect(resumoFichasDoTalao(op, op.lots[3]).fichas).toBe(5);
  });
  it('talão antigo de 108 mostra 9 fichas com a mesma grade', () => {
    const r = resumoFichasDoTalao(op, { grade: { '25': 9, '26': 9, '27': 9, '28': 9, '29': 18, '30': 18, '31': 9, '32': 9, '33': 9, '34': 9 } });
    expect(r.fichas).toBe(9);
    expect(textoGradeFicha(r.grupos[0].grade, sizes)).toBe('1-1-1-1-2-2-1-1-1-1');
  });
});
