import { describe, expect, it } from 'vitest';
import type { TalaoOp } from '@/lib/taloes';
import { feitoSemNumero, gradeDaFichaRefCor, gradeRefCor, progressoOp, progressoRefCor, progressoSetor, textoFeitoFalta } from '@/lib/gestaoProgresso';
import { chaveLancamento, fichasFaltando, saldoPorRefCor } from '@/lib/gestaoLancamento';

/** OP de 80 fichas (1 ficha = 1×34 + 1×35 = 2 pares → 160 pares) em 8 talões de 10 fichas. */
function opDe80Fichas(feitoFichasNoPrimeiro: number): TalaoOp {
  const lots = Array.from({ length: 8 }, (_, i) => ({
    id: `l${i + 1}`, n: i + 1, quantity: 20, status: 'pending', sector: null,
    grade: { '34': 10, '35': 10 },
    done: i === 0 && feitoFichasNoPrimeiro > 0
      ? { Montagem: { '34': feitoFichasNoPrimeiro, '35': feitoFichasNoPrimeiro } }
      : {},
  }));
  return {
    order_id: 'o1', op: 'OP-2026-00001', pv: 'PV-1', pedido_cliente: null, client: 'X', ref: 'R1', color: 'Rosado',
    quantity: 160, grade: { '34': 80, '35': 80 }, status: 'in_progress', billing_week: null, deadline: null,
    motor_position: 1, wait_reason: null,
    stages: [{ name: 'Montagem', order: 1, status: null, processed: 0, total: 160 }],
    lots,
  } as unknown as TalaoOp;
}

describe('feito/falta por fichas (Gestão)', () => {
  it('OP de 80 fichas com 10 feitas mostra 10/70 de 80', () => {
    const op = opDe80Fichas(10);
    const p = progressoOp(op, 'Montagem');
    expect(p.fichas).toEqual({ total: 80, feito: 10, falta: 70 });
    expect(textoFeitoFalta(p.fichas)).toBe('feito 10 fichas · falta 70 fichas');
    expect(p.pares).toEqual({ total: 160, feito: 20, falta: 140 });
  });

  it('o "falta" é o mesmo do lançamento (nunca diverge do botão Conferir fichas)', () => {
    const op = opDe80Fichas(4);
    const linha = saldoPorRefCor([op], 'Montagem')[0];
    const p = progressoRefCor([op], 'Montagem', chaveLancamento(op));
    expect(p.fichas.falta).toBe(fichasFaltando(linha));
    expect(p.fichas.feito + p.fichas.falta).toBe(p.fichas.total);
  });

  it('talões concluídos continuam contando no total e no feito', () => {
    const op = opDe80Fichas(10);
    const total = progressoSetor([op], 'Montagem');
    expect(total.fichas.total).toBe(80);
    const zerada = { ...op, lots: op.lots.map((l, i) => (i === 0 ? { ...l, done: { Montagem: { '34': 10, '35': 10 } } } : l)) } as TalaoOp;
    expect(progressoOp(zerada, 'Montagem').fichas).toEqual({ total: 80, feito: 10, falta: 70 });
  });

  it('setor que a OP não percorre não conta', () => {
    expect(progressoOp(opDe80Fichas(0), 'Solagem').fichas.total).toBe(0);
  });

  it('grade do pedido: total, feito e falta por número', () => {
    const op = opDe80Fichas(10);
    const g = gradeRefCor([op], 'Montagem', chaveLancamento(op));
    expect(g).toEqual([
      { numero: '34', total: 80, feito: 10, falta: 70 },
      { numero: '35', total: 80, feito: 10, falta: 70 },
    ]);
  });

  it('grade individual da ficha: pares de cada número em 1 ficha e o total por ficha', () => {
    const op = opDe80Fichas(0);
    const g = gradeDaFichaRefCor([op], chaveLancamento(op));
    expect(g).toEqual({ grade: { '34': 1, '35': 1 }, pares: 2, uniforme: true });
    const outra = { ...op, order_id: 'o2', grade: { '34': 80, '35': 160 }, lots: op.lots.map((l) => ({ ...l, grade: { '34': 10, '35': 20 } })) } as TalaoOp;
    expect(gradeDaFichaRefCor([op, outra], chaveLancamento(op))!.uniforme).toBe(false);
  });

  it('feito apontado só no total do setor (sem número) é avisado, não inventado na grade', () => {
    const op = opDe80Fichas(0);
    const comEtapa = { ...op, stages: [{ name: 'Montagem', order: 1, status: null, processed: 100, total: 160 }] } as TalaoOp;
    expect(feitoSemNumero([comEtapa], 'Montagem', chaveLancamento(op))).toBe(100);
    expect(gradeRefCor([comEtapa], 'Montagem', chaveLancamento(op)).every((c) => c.feito === 0)).toBe(true);
    expect(feitoSemNumero([op], 'Montagem', chaveLancamento(op))).toBe(0);
  });
});

describe('qtd / textoFeitoFalta (unidade por extenso)', () => {
  it('escreve ficha/fichas e par/pares', async () => {
    const { comUnidade, textoFeitoFalta } = await import('@/lib/gestaoProgresso');
    expect(comUnidade(1)).toBe('1 ficha');
    expect(comUnidade(20)).toBe('20 fichas');
    expect(comUnidade(1, 'pares')).toBe('1 par');
    expect(comUnidade(1200, 'pares')).toBe('1.200 pares');
    expect(textoFeitoFalta({ total: 49, feito: 20, falta: 29 })).toBe('feito 20 fichas · falta 29 fichas');
    expect(textoFeitoFalta({ total: 98, feito: 60, falta: 38 }, 'pares')).toBe('feito 60 pares · falta 38 pares');
  });
});
