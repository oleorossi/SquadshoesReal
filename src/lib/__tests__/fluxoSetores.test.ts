import { describe, expect, it } from 'vitest';
import type { TalaoOp } from '@/lib/taloes';
import type { OrderPointing } from '@/hooks/useOrderPointings';
import { montarFluxo, opsParaFluxo, setorAtualDaOp } from '@/lib/fluxoSetores';

function op(): TalaoOp {
  const mk = (n: number, doneFibra: number, doneMont: number) => ({
    id: `l${n}`, n, quantity: 20, status: 'pending', sector: null, grade: { '34': 10, '35': 10 },
    done: {
      ...(doneFibra ? { 'Palmilha · Fibra': { '34': doneFibra, '35': doneFibra } } : {}),
      ...(doneMont ? { Montagem: { '34': doneMont, '35': doneMont } } : {}),
    },
  });
  return {
    order_id: 'o1', op: 'OP-2026-00001', pv: 'PV-1', pedido_cliente: null, client: 'X', ref: 'R1', color: 'Rosado',
    quantity: 40, grade: { '34': 20, '35': 20 }, status: 'in_progress', billing_week: null, deadline: '2026-12-10',
    motor_position: 1, wait_reason: null,
    stages: [
      { name: 'Palmilha · Fibra', order: 1, status: null, processed: 0, total: 40 },
      { name: 'Montagem', order: 2, status: null, processed: 0, total: 40 },
      { name: 'Solagem', order: 3, status: null, processed: 0, total: 40 },
    ],
    lots: [mk(1, 10, 4), mk(2, 6, 0)],
  } as unknown as TalaoOp;
}

const pt = (id: string, stage: string, lot: string | null, qty: number, at: string): OrderPointing => ({
  id, order_id: 'o1', order_stage_id: null, stage_name: stage, quantity: qty, note: null, created_at: at,
  created_by: 'u1', confirmed_warnings: null, author_name: 'Ana', size_breakdown: null,
  order_lot_id: lot, lot_size_breakdown: { '34': qty / 2, '35': qty / 2 },
});

describe('fluxo entre setores', () => {
  it('passo a passo: feito/falta por setor e o que cada um liberou ao seguinte', () => {
    const passos = montarFluxo(op(), [], null);
    expect(passos.map((p) => p.setor)).toEqual(['Palmilha · Fibra', 'Montagem', 'Solagem']);
    const [fibra, mont, sol] = passos;
    expect(fibra.pares).toEqual({ total: 40, feito: 32, falta: 8 });
    expect(fibra.recebido).toBeNull();
    expect(mont.recebido).toBe(32);
    expect(mont.pares.feito).toBe(8);
    expect(mont.saldo).toBe(24);
    expect(sol.recebido).toBe(8);
    expect(sol.saldo).toBe(8);
    expect(passos.map((p) => p.estado)).toEqual(['andamento', 'andamento', 'aguardando']);
    expect(setorAtualDaOp(op())).toBe('Palmilha · Fibra');
  });

  it('recorte por talão usa só o talão escolhido', () => {
    const passos = montarFluxo(op(), [], 'l2');
    expect(passos[0].pares).toEqual({ total: 20, feito: 12, falta: 8 });
    expect(passos[1].pares.feito).toBe(0);
  });

  it('lançamentos do ledger entram no setor certo, do mais novo para o mais antigo, com talão e número', () => {
    const pts = [
      pt('a', 'Palmilha · Fibra', 'l1', 20, '2026-12-01T10:00:00Z'),
      pt('b', 'Corte Fibra', 'l2', 12, '2026-12-02T10:00:00Z'),
      pt('c', 'Montagem', 'l1', 8, '2026-12-02T11:00:00Z'),
    ];
    const todos = montarFluxo(op(), pts, null);
    expect(todos[0].lancamentos.map((l) => l.id)).toEqual(['b', 'a']);
    expect(todos[0].lancamentos[0]).toMatchObject({ quem: 'Ana', pares: 12, talaoN: 2, porNumero: { '34': 6, '35': 6 } });
    expect(todos[1].lancamentos.map((l) => l.id)).toEqual(['c']);
    expect(montarFluxo(op(), pts, 'l1')[0].lancamentos.map((l) => l.id)).toEqual(['a']);
  });

  it('busca por OP, PV, ref, cor e cliente', () => {
    expect(opsParaFluxo([op()], 'rosado')).toHaveLength(1);
    expect(opsParaFluxo([op()], 'pv-1')).toHaveLength(1);
    expect(opsParaFluxo([op()], 'zzz')).toHaveLength(0);
  });
});
