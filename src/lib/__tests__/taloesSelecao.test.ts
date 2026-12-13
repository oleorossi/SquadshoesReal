import { describe, expect, it } from 'vitest';
import { alvoDeImpressao, fichasDaSelecao, indiceTaloes, resumoSelecao, termoEfetivoBusca } from '@/lib/taloesSelecao';
import { buscarOps, lotesDaBusca, parseTermoTalao } from '@/lib/taloesBusca';
import type { TalaoOp } from '@/lib/taloes';

const stages = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    name: `S${i}`,
    order: i + 1,
    status: 'pendente',
    processed: 0,
    total: 0,
  }));
const lot = (n: number, q = 120) => ({
  id: `l${n}`,
  n,
  quantity: q,
  grade: { '34': q },
  status: 'pending',
  sector: null,
  done: {},
});
const mk = (over: Partial<TalaoOp>): TalaoOp =>
  ({
    order_id: 'o',
    op: 'OP-2026-06199',
    pv: 'PV-00252',
    pedido_cliente: '306866',
    client: 'LNG 10 CONFECÇÕES LTDA',
    ref: 'INL01',
    color: 'ROSADO',
    quantity: 360,
    grade: { '34': 360 },
    status: 'Em Produção',
    billing_week: null,
    deadline: null,
    motor_position: null,
    wait_reason: null,
    stages: stages(11),
    lots: [lot(1), lot(2), lot(3)],
    ...over,
  }) as TalaoOp;

const A = mk({ order_id: 'a' });
const B = mk({
  order_id: 'b',
  op: 'OP-2026-06200',
  color: 'OFF WHITE',
  pedido_cliente: '999',
  client: 'Ação Calçados',
  pv: 'PV-00255',
  ref: 'SP143',
  lots: [lot(1, 60), lot(2, 60)],
});
const OPS = [A, B];

describe('busca guiada de talões', () => {
  it.each([
    ['06199', ['a']],
    ['6199', ['a']],
    ['op-2026-06200', ['b']],
    ['pv-00255', ['b']],
    ['306866', ['a']],
    ['acao', ['b']],
    ['confeccoes', ['a']],
    ['sp143', ['b']],
    ['off white', ['b']],
    ['OFF', ['b']],
    ['rosado', ['a']],
  ])('"%s" acha a OP certa, sem acento nem caixa', (q, ids) => {
    expect(buscarOps(OPS, q).ops.map((o) => o.order_id)).toEqual(ids);
  });

  it('código de talão (06199-T01 ou 6199-T1) fica só com aquele talão', () => {
    for (const q of ['06199-T01', '6199-t1']) {
      const r = buscarOps(OPS, q);
      expect(r.ops.map((o) => o.order_id)).toEqual(['a']);
      expect(lotesDaBusca(r.ops[0], r.ops[0].lots, q).map((l) => l.n)).toEqual([1]);
    }
    expect(buscarOps(OPS, '06199-T09').ops).toEqual([]);
  });

  it('código parcial (06199-T) traz a OP com todos os talões', () => {
    const r = buscarOps(OPS, '06199-T');
    expect(r.ops.map((o) => o.order_id)).toEqual(['a']);
    expect(lotesDaBusca(r.ops[0], r.ops[0].lots, '06199-T')).toHaveLength(3);
  });

  it('parseTermoTalao só aceita o formato de código', () => {
    expect(parseTermoTalao('06199-T01')).toEqual({ suffix: '06199', n: 1 });
    expect(parseTermoTalao('6199-T')).toEqual({ suffix: '06199', n: null });
    expect(parseTermoTalao('6199')).toBeNull();
    expect(parseTermoTalao('INL01')).toBeNull();
  });

  it('QR bipado vira o código do talão', () => {
    expect(termoEfetivoBusca('SQ:TALAO:OP-2026-06199:T01')).toBe('06199-T01');
    expect(termoEfetivoBusca('  rosado ')).toBe('rosado');
  });

  it('termos combinam (E): "6199 t" não mistura OPs', () => {
    expect(buscarOps(OPS, 'rosado 6199').ops.map((o) => o.order_id)).toEqual(['a']);
    expect(buscarOps(OPS, 'rosado 6200').ops).toEqual([]);
  });
});

describe('resumo da seleção', () => {
  const idx = indiceTaloes(OPS);
  it('conta talões, folhas A4 e pares', () => {
    expect(resumoSelecao(['06199-T01', '06199-T02', '06200-T01'], idx)).toEqual({ taloes: 3, folhas: 3, pares: 300 });
    expect(resumoSelecao(['nao-existe'], idx)).toEqual({
      taloes: 0,
      folhas: 0,
      pares: 0,
    });
  });
  it('roteiro acima de 15 setores usa mais de uma folha', () => {
    const grande = mk({
      order_id: 'g',
      op: 'OP-2026-07000',
      stages: stages(20),
      lots: [lot(1)],
    });
    expect(resumoSelecao(['07000-T01'], indiceTaloes([grande])).folhas).toBe(2);
  });
  it('conta as fichas com a mesma divisão da folha', () => {
    expect(fichasDaSelecao(['06199-T01', '06199-T02', '06199-T03'], idx)).toBe(30);
    expect(fichasDaSelecao(['nao-existe'], idx)).toBe(0);
  });
});

describe('alvo do Enter / Gerar', () => {
  it('marcados têm prioridade; sem marcação usa os resultados, mas só se houver busca ou filtro', () => {
    expect(alvoDeImpressao(new Set(['a']), ['x', 'y'], true)).toEqual(['a']);
    expect(alvoDeImpressao(new Set(), ['x', 'y'], true)).toEqual(['x', 'y']);
    expect(alvoDeImpressao(new Set(), ['x', 'y'], false)).toEqual([]);
  });
});
