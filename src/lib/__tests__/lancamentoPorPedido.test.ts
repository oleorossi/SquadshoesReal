import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TalaoOp } from '@/lib/taloes';
import {
  chaveDoUltimoLancamento,
  chaveLancamento,
  distribuirFichas,
  fichasFaltando,
  saldoPorRefCor,
} from '@/lib/gestaoLancamento';
import { gradeRefCor, progressoRefCor } from '@/lib/gestaoProgresso';
import { planejarLote } from '@/lib/modoCorte';
import { opsPrevia } from '@/lib/taloesPrevia';

function clonar(op: TalaoOp, patch: Partial<TalaoOp> & { order_id: string; op: string; pv: string }): TalaoOp {
  return {
    ...op,
    ...patch,
    grade: op.grade ? { ...op.grade } : null,
    stages: op.stages.map((s) => ({ ...s })),
    lots: op.lots.map((l) => ({ ...l, id: `${patch.order_id}-T${l.n}`, grade: { ...l.grade }, done: {} })),
  };
}

function par(op: string): TalaoOp {
  const base = opsPrevia().find((o) => o.op === op);
  if (!base) throw new Error(op);
  return base;
}

describe('lançamento da Gestão por pedido de venda', () => {
  const lng = () => par('OP-2026-06199');
  const dakotoon = () => clonar(lng(), {
    order_id: 'op-06292',
    op: 'OP-2026-06292',
    pv: 'PV-00269',
    client: 'DAKOTOON CD',
    pedido_cliente: '1',
  });

  it('mesma ref/cor e clientes diferentes viram cartões distintos', () => {
    const a = lng();
    const b = dakotoon();
    const linhas = saldoPorRefCor([a, b], 'Palmilha · Fibra').filter((l) => l.ref === 'INL01');
    expect(linhas.map((l) => l.key).sort()).toEqual([
      'INL01|ROSADO|PV-00252',
      'INL01|ROSADO|PV-00269',
    ]);
    const cliente = Object.fromEntries(linhas.map((l) => [l.key, l.ops[0].client]));
    expect(cliente['INL01|ROSADO|PV-00252']).toBe('LNG 10 CONFECCOES LTDA');
    expect(cliente['INL01|ROSADO|PV-00269']).toBe('DAKOTOON CD');
    for (const linha of linhas) {
      expect(fichasFaltando(linha)).toBe(75);
      expect(linha.total).toBe(900);
      expect(new Set(linha.ops.map((o) => o.pv)).size).toBe(1);
    }
    const progA = progressoRefCor([a, b], 'Palmilha · Fibra', chaveLancamento(a));
    const progB = progressoRefCor([a, b], 'Palmilha · Fibra', chaveLancamento(b));
    expect(progA.fichas.total).toBe(75);
    expect(progB.fichas.total).toBe(75);
    expect(gradeRefCor([a, b], 'Palmilha · Fibra', chaveLancamento(a)).reduce((s, c) => s + c.total, 0)).toBe(900);
  });

  it('OPs do mesmo pedido e da mesma ref/cor continuam no mesmo cartão', () => {
    const a = lng();
    const irma = clonar(a, { order_id: 'irma', op: 'OP-2026-07000', pv: a.pv, client: a.client });
    const b = dakotoon();
    const linhas = saldoPorRefCor([a, irma, b], 'Palmilha · Fibra').filter((l) => l.ref === 'INL01');
    expect(linhas).toHaveLength(2);
    const junto = linhas.find((l) => l.key === chaveLancamento(a))!;
    expect(junto.ops.map((o) => o.op).sort()).toEqual(['OP-2026-06199', 'OP-2026-07000']);
    expect(fichasFaltando(junto)).toBe(150);
    const partes = distribuirFichas(junto.itens, 150);
    expect(new Set(partes.map((p) => p.op.op))).toEqual(new Set(['OP-2026-06199', 'OP-2026-07000']));
  });

  it('sem PV cada OP fica sozinha, para não juntar clientes sem pedido', () => {
    const a = clonar(lng(), { order_id: 'sem-a', op: 'OP-A', pv: '', client: 'LOJA A' });
    const b = clonar(lng(), { order_id: 'sem-b', op: 'OP-B', pv: '   ', client: 'LOJA B' });
    const linhas = saldoPorRefCor([a, b], 'Palmilha · Fibra');
    expect(linhas).toHaveLength(2);
    expect(linhas.map((l) => l.ops[0].client).sort()).toEqual(['LOJA A', 'LOJA B']);
  });

  it('o lançamento em vários setores só mexe nas OPs daquele cartão', () => {
    const a = lng();
    const b = dakotoon();
    const idsB = new Set(b.lots.map((l) => l.id));
    const plano = planejarLote({
      ops: [a, b],
      refKey: chaveLancamento(a),
      setores: ['Palmilha · Fibra', 'Palmilha · Forração', 'Aviamento'],
      modo: 'fichas',
      fichas: 10,
      porNumero: {},
    });
    expect(plano.every((p) => !p.erro && !p.pulado && p.pares === 120)).toBe(true);
    for (const p of plano) {
      expect(p.partes.length).toBeGreaterThan(0);
      for (const parte of p.partes) {
        expect(parte.op.op).toBe('OP-2026-06199');
        expect(parte.op.pv).toBe('PV-00252');
        expect(parte.op.client).toBe('LNG 10 CONFECCOES LTDA');
        expect(idsB.has(parte.talao.id)).toBe(false);
      }
    }
  });

  it('pedir mais fichas que o cartão não derrama no outro cliente', () => {
    const a = lng();
    const b = dakotoon();
    const plano = planejarLote({
      ops: [a, b],
      refKey: chaveLancamento(a),
      setores: ['Palmilha · Fibra'],
      modo: 'fichas',
      fichas: 150,
      porNumero: {},
    });
    expect(plano[0].erro).toMatch(/passa o que falta \(75 fichas\)/);
    expect(plano[0].partes).toEqual([]);
  });

  it('saldo estourado num setor lança só o restante, avisa e não trava os outros setores nem o outro cliente', () => {
    const a = lng();
    const curto: TalaoOp = {
      ...a,
      stages: a.stages.map((st) => (st.name === 'Palmilha · Fibra' ? { ...st, processed: st.total - 24 } : { ...st })),
    };
    const b = dakotoon();
    const idsB = new Set(b.lots.map((l) => l.id));
    const [fibra, forracao] = planejarLote({
      ops: [curto, b],
      refKey: chaveLancamento(curto),
      setores: ['Palmilha · Fibra', 'Palmilha · Forração'],
      modo: 'fichas',
      fichas: 10,
      porNumero: {},
      paresPorFicha: 12,
    });
    expect(fibra.erro).toBeNull();
    expect(fibra.pulado).toBeFalsy();
    expect(fibra.limitado).toMatchObject({ pedido: 120, lanca: 24, fecha: 96 });
    expect(fibra.aviso).toMatch(/Palmilha · Fibra: lança 24 pares/);
    expect(forracao.erro).toBeNull();
    expect(forracao.pulado).toBeFalsy();
    expect(forracao.limitado).toBeUndefined();
    expect(forracao.pares).toBe(120);
    for (const p of [fibra, forracao]) {
      for (const parte of p.partes) {
        expect(parte.op.pv).toBe('PV-00252');
        expect(idsB.has(parte.talao.id)).toBe(false);
      }
    }
  });

  it('o progresso depois de lançar não soma o outro cliente', () => {
    const a = lng();
    const b = dakotoon();
    expect(chaveDoUltimoLancamento([a, b], {
      refLabel: 'INL01 · ROSADO',
      itens: [{ lotId: a.lots[0].id }],
    })).toBe(chaveLancamento(a));
    expect(chaveDoUltimoLancamento([a, b], {
      refLabel: 'INL01 · ROSADO · PV-00269 · DAKOTOON CD',
      itens: [{ lotId: 'talao-que-saiu-da-lista' }],
    })).toBe(chaveLancamento(b));
    expect(chaveDoUltimoLancamento([a, b], {
      refLabel: 'INL01 · ROSADO',
      itens: [{ lotId: 'talao-que-saiu-da-lista' }],
    })).toBeNull();
  });

  it('Talões e o painel de setores não agrupam o lançamento por ref+cor', () => {
    const ler = (p: string) => readFileSync(resolve(__dirname, '../../..', p), 'utf8');
    const talao = ler('src/components/taloes/LancamentoTalao.tsx');
    const panorama = ler('src/components/production/kanban/SectorPanorama.tsx');
    const massa = ler('src/components/production/kanban/BulkMoveDialog.tsx');
    expect(talao).toContain('Lançamento do talão');
    expect(talao).not.toContain('saldoPorRefCor');
    expect(panorama).toContain('key={op.order_id}');
    expect(panorama).not.toContain('saldoPorRefCor');
    expect(massa).not.toContain('saldoPorRefCor');
  });
});
