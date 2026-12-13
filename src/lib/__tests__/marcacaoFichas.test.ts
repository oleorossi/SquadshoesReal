import { describe, expect, it } from 'vitest';
import {
  LINHAS_FOLHA_COM_VISTO,
  documentosMarcacao,
  linhasDosTaloes,
  paginarMarcacao,
  setorPreferido,
  setoresDaSelecao,
} from '@/lib/marcacaoFichas';
import type { Talao, TalaoOp } from '@/lib/taloes';

/** OP-2026-06203 SP143 OFF WHITE, lida no banco em 13/12/2026: 10 talões × 120 pares. */
const GRADE_TALAO = { '34': 10, '35': 10, '36': 20, '37': 30, '38': 20, '39': 20, '40': 10 };
const GRADE_OP = { '34': 100, '35': 100, '36': 200, '37': 300, '38': 200, '39': 200, '40': 100 };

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

function opSp143(extra: Partial<TalaoOp> = {}): TalaoOp {
  return {
    order_id: 'op-06203',
    op: 'OP-2026-06203',
    pv: 'PV-00255',
    pedido_cliente: null,
    client: 'LNG 10 CONFECCOES LTDA',
    ref: 'SP143',
    color: 'OFF WHITE',
    quantity: 1200,
    grade: GRADE_OP,
    status: 'Finalizado',
    billing_week: null,
    deadline: null,
    motor_position: null,
    wait_reason: null,
    stages: [
      { name: 'Corte de Tiras', order: 4, status: null, processed: 0, total: 1200 },
      { name: 'Costura Cabedal', order: 6, status: null, processed: 0, total: 1200 },
    ],
    lots: Array.from({ length: 10 }, (_, i) => lot(i + 1)),
    ...extra,
  };
}

describe('marcação por ficha — SP143, 100 fichas', () => {
  const op = opSp143();
  const doc = documentosMarcacao(op.lots.map((talao) => ({ op, talao })), 'Corte de Tiras')[0];

  it('abre uma linha por ficha, com a grade daquela ficha', () => {
    expect(doc.linhas).toHaveLength(100);
    expect(doc.parcial).toBe(false);
    expect(doc.corrugado).toBe(12);
    expect(doc.linhas[0]).toMatchObject({
      n: 1, talaoN: 1, noTalao: 1, noTalaoTotal: 10, pares: 12, sobra: false,
      grade: { '34': 1, '35': 1, '36': 2, '37': 3, '38': 2, '39': 2, '40': 1 },
    });
    expect(doc.linhas[10]).toMatchObject({ n: 11, talaoN: 2, noTalao: 1 });
    expect(doc.linhas[99]).toMatchObject({ n: 100, talaoN: 10, noTalao: 10, noTalaoTotal: 10 });
  });

  it('soma os totais por tamanho no papel inteiro', () => {
    expect(doc.totais).toEqual(GRADE_OP);
    expect(doc.pares).toBe(1200);
    expect(doc.sizes).toEqual(['34', '35', '36', '37', '38', '39', '40']);
  });

  it('o mesmo papel serve a outro setor da OP; setor de fora fica de fora', () => {
    const costura = documentosMarcacao(op.lots.map((talao) => ({ op, talao })), 'Costura Cabedal');
    expect(costura).toHaveLength(1);
    expect(costura[0].linhas).toHaveLength(100);
    expect(costura[0].setor).toBe('Costura Cabedal');
    expect(documentosMarcacao(op.lots.map((talao) => ({ op, talao })), 'Montagem')).toEqual([]);
  });

  it('recorte de um talão não finge que é a OP inteira', () => {
    const docTalao = documentosMarcacao([{ op, talao: op.lots[2] }], 'Corte de Tiras')[0];
    expect(docTalao.linhas).toHaveLength(10);
    expect(docTalao.parcial).toBe(true);
    expect(docTalao.linhas[0].talaoN).toBe(3);
    expect(docTalao.totais['37']).toBe(30);
  });

  it('a última folha é a única com o visto e cabe o bloco', () => {
    const paginas = paginarMarcacao(doc.linhas);
    expect(paginas.reduce((s, p) => s + p.linhas.length, 0)).toBe(100);
    expect(paginas.filter((p) => p.visto)).toHaveLength(1);
    expect(paginas.at(-1)?.visto).toBe(true);
    expect(paginas.at(-1)!.linhas.length).toBeLessThanOrEqual(LINHAS_FOLHA_COM_VISTO);
    expect(paginas.slice(0, -1).every((p) => !p.visto)).toBe(true);
  });
});

describe('marcação por ficha — sobra e setor', () => {
  it('a última ficha leva a sobra quando o talão não fecha', () => {
    const op = opSp143({
      quantity: 25,
      grade: { '34': 25 },
      lots: [lot(1, { '34': 25 })],
    });
    const linhas = linhasDosTaloes(op, op.lots);
    expect(linhas.map((l) => l.pares)).toEqual([12, 12, 1]);
    expect(linhas[2].sobra).toBe(true);
    expect(linhas[2].grade).toEqual({ '34': 1 });
  });

  it('prefere Corte de Tiras e ignora talão cancelado', () => {
    const op = opSp143({ lots: [lot(1), lot(2, GRADE_TALAO, 'cancelled')] });
    expect(setoresDaSelecao([op])).toEqual(['Corte de Tiras', 'Costura Cabedal']);
    expect(setorPreferido(setoresDaSelecao([op]), null)).toBe('Corte de Tiras');
    expect(setorPreferido(setoresDaSelecao([op]), 'Costura Cabedal')).toBe('Costura Cabedal');
    const doc = documentosMarcacao(op.lots.map((talao) => ({ op, talao })), 'Corte de Tiras')[0];
    expect(doc.linhas).toHaveLength(10);
    expect(doc.linhas.every((l) => l.talaoN === 1)).toBe(true);
  });
});
