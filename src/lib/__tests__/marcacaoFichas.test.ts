import { describe, expect, it } from 'vitest';
import {
  UNIDADES_FOLHA_COM_VISTO,
  documentoMarcacao,
  paginarBlocos,
  setorPreferido,
  setoresDaSelecao,
} from '@/lib/marcacaoFichas';
import type { Talao, TalaoOp } from '@/lib/taloes';

const GRADE_12 = { '34': 1, '35': 1, '36': 2, '37': 3, '38': 2, '39': 2, '40': 1 };
const GRADE_TALAO = { '34': 10, '35': 10, '36': 20, '37': 30, '38': 20, '39': 20, '40': 10 };

function lot(n: number, grade: Record<string, number> = GRADE_TALAO, status = 'pending'): Talao {
  return {
    id: `lot-${n}`,
    n,
    quantity: Object.values(grade).reduce((s, v) => s + v, 0),
    grade,
    status,
    sector: null,
    done: {},
  };
}

function opDe(parcial: Partial<TalaoOp> & Pick<TalaoOp, 'order_id' | 'op' | 'ref' | 'color'>): TalaoOp {
  const lots = parcial.lots ?? [lot(1), lot(2)];
  return {
    pv: 'PV-00250',
    pedido_cliente: null,
    client: 'DAKOTOON CD',
    quantity: lots.reduce((s, l) => s + l.quantity, 0),
    grade: null,
    status: 'Em Produção',
    billing_week: null,
    deadline: null,
    motor_position: null,
    wait_reason: null,
    stages: [{ name: 'Corte de Tiras', order: 4, status: null, processed: 0, total: 1 }],
    lots,
    ...parcial,
  };
}

describe('marcação — um documento, blocos por talão', () => {
  const sp = opDe({
    order_id: 'sp', op: 'OP-2026-06203', ref: 'SP143', color: 'OFF WHITE', pv: 'PV-00255',
    lots: [1, 2].map((n) => ({ ...lot(n), id: `sp-${n}` })),
  });
  const off = opDe({
    order_id: 'off', op: 'OP-2026-06226', ref: 'I90', color: 'OFF WHITE',
    lots: [1, 2].map((n) => ({ ...lot(n), id: `off-${n}` })),
  });
  const ros = opDe({
    order_id: 'ros', op: 'OP-2026-06228', ref: 'I90', color: 'ROSADO',
    lots: [{ ...lot(1), id: 'ros-1' }],
  });
  const itens = [sp, ros, off].flatMap((op) => op.lots.map((talao) => ({ op, talao })));
  const doc = documentoMarcacao(itens, 'Corte de Tiras')!;

  it('junta as OPs no mesmo documento, na ordem da ficha antiga (referência, cor)', () => {
    expect(doc.ops).toBe(3);
    expect(doc.refs).toEqual(['I90', 'SP143']);
    expect(doc.blocos.map((b) => `${b.op.ref} ${b.op.color} T${b.talaoN}`)).toEqual([
      'I90 OFF WHITE T1',
      'I90 OFF WHITE T2',
      'I90 ROSADO T1',
      'SP143 OFF WHITE T1',
      'SP143 OFF WHITE T2',
    ]);
  });

  it('cada bloco é um talão, com a grade da ficha e o total do documento', () => {
    expect(doc.blocos).toHaveLength(5);
    expect(doc.blocos[0].linhas).toHaveLength(10);
    expect(doc.blocos[0].linhas[0].grade).toEqual(GRADE_12);
    expect(doc.blocos[0].linhas[0].noTalao).toBe(1);
    expect(doc.blocos[0].linhas[9].noTalao).toBe(10);
    expect(doc.fichas).toBe(50);
    expect(doc.totais['34']).toBe(50);
    expect(doc.pares).toBe(600);
  });

  it('setor de fora não entra; talão cancelado não vira bloco', () => {
    expect(documentoMarcacao(itens, 'Montagem')).toBeNull();
    const comCancelado = opDe({
      order_id: 'x', op: 'OP-2026-00001', ref: 'I90', color: 'PRETO',
      lots: [lot(1), { ...lot(2), status: 'cancelled' }],
    });
    const so = documentoMarcacao(comCancelado.lots.map((talao) => ({ op: comCancelado, talao })), 'Corte de Tiras')!;
    expect(so.blocos.map((b) => b.talaoN)).toEqual([1]);
  });

  it('o visto fica só na última folha', () => {
    const paginas = paginarBlocos(doc.blocos);
    expect(paginas.filter((p) => p.visto)).toHaveLength(1);
    expect(paginas.at(-1)?.visto).toBe(true);
    const custo = (p: { blocos: { linhas: unknown[] }[] }) => p.blocos.reduce((s, b) => s + 3 + b.linhas.length, 0);
    expect(custo(paginas.at(-1)!)).toBeLessThanOrEqual(UNIDADES_FOLHA_COM_VISTO);
    expect(paginas.flatMap((p) => p.blocos).reduce((s, b) => s + b.linhas.length, 0)).toBe(50);
  });
});

describe('setor preferido', () => {
  it('prefere Corte de Tiras', () => {
    const op = opDe({
      order_id: 'x', op: 'OP-2026-00001', ref: 'I90', color: 'PRETO',
      stages: [
        { name: 'Corte de Tiras', order: 4, status: null, processed: 0, total: 1 },
        { name: 'Costura Cabedal', order: 6, status: null, processed: 0, total: 1 },
      ],
    });
    expect(setoresDaSelecao([op])).toEqual(['Corte de Tiras', 'Costura Cabedal']);
    expect(setorPreferido(setoresDaSelecao([op]), null)).toBe('Corte de Tiras');
  });
});
