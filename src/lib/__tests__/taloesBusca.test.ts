import { describe, expect, it } from 'vitest';
import { opsPrevia } from '@/lib/taloesPrevia';
import type { TalaoOp } from '@/lib/taloes';
import {
  aplicarFiltros, aplicarSugestaoNoTermo, buscarOps, casaTermo, contarFiltrosAtivos,
  distanciaEdicao, escreverFiltrosNaUrl, filtrosVazios, lerFiltrosDaUrl, mesclarFiltrosNaUrl,
  normalizarBusca, opcoesFiltros, paresDoFiltroTamanho, sugerirBusca,
} from '@/lib/taloesBusca';

const op = (o: Partial<TalaoOp>): TalaoOp => ({
  order_id: o.op ?? 'x', op: o.op ?? 'OP-2026-06199', pv: o.pv ?? 'PV-00252',
  pedido_cliente: o.pedido_cliente ?? '306866', client: o.client ?? 'LNG 10 CONFECCOES LTDA',
  ref: o.ref ?? 'INL01', color: o.color ?? 'ROSADO', quantity: 240, grade: { '35': 120, '37': 120 },
  status: 'Em Produção', billing_week: '2026-11-S5', deadline: '2026-12-12',
  motor_position: 1, wait_reason: null, stages: [],
  lots: o.lots ?? [1, 2].map((n) => ({
    id: `${o.op ?? 'OP-2026-06199'}-${n}`, n,
    grade: n === 1 ? { '35': 120 } : { '37': 120 },
    quantity: 120, status: 'pending', sector: null, done: {},
    cabedal: o.color === 'OFF WHITE'
      ? { modo: 'interno' as const, status: 'aguardando' as const }
      : { modo: 'prestador' as const, status: n === 2 ? 'na_rua' as const : 'aguardando' as const, prestador: 'PATRÍCIA', os: 'OS-00394' },
  })),
  ...o,
} as TalaoOp);

const OPS: TalaoOp[] = [
  op({ op: 'OP-2026-06199', pv: 'PV-00252', pedido_cliente: '306866', ref: 'INL01', color: 'ROSADO' }),
  op({ op: 'OP-2026-06227', pv: 'PV-00250', pedido_cliente: '36053722', ref: 'I701', color: 'CHAMPAGNE', client: 'DAKOTOON CD' }),
  op({ op: 'OP-2026-06228', pv: 'PV-00250', pedido_cliente: '36053722', ref: 'I90', color: 'ROSADO', client: 'DAKOTOON CD' }),
  op({ op: 'OP-2026-06203', pv: 'PV-00250', pedido_cliente: '36053722', ref: 'SP143', color: 'OFF WHITE', client: 'DAKOTOON CD' }),
];

describe('normalização e typo', () => {
  it('ignora acento e caixa', () => {
    expect(normalizarBusca('Rosadó')).toBe('ROSADO');
    expect(casaTermo('rosado', 'ROSADO')).toBe('exato');
    expect(casaTermo('rosa', 'ROSADO')).toBe('parcial');
  });
  it('"Rossdo" fica a 1 edição de ROSADO', () => {
    expect(distanciaEdicao('ROSSDO', 'ROSADO')).toBe(1);
    expect(casaTermo('Rossdo', 'ROSADO')).toBe('fuzzy');
  });
  it('não faz fuzzy em número curto (250 não vira 25)', () => {
    expect(casaTermo('250', '25')).toBe(null);
    expect(casaTermo('250', 'PV-00250')).toBe('parcial');
  });
});

describe('buscarOps', () => {
  it('"250" casa só o PV-00250 (não o PV-00252)', () => {
    const r = buscarOps(OPS, '250');
    expect(r.modo).toBe('exato');
    expect(r.ops.map((o) => o.op)).toEqual(['OP-2026-06227', 'OP-2026-06228', 'OP-2026-06203']);
  });
  it('"champagne;lng" exige a cor e o cliente', () => {
    expect(buscarOps(OPS, 'champagne;lng').ops).toEqual([]);
    const com = op({ op: 'OP-2026-06999', color: 'CHAMPAGNE', client: 'LNG 10 CONFECCOES LTDA' });
    expect(buscarOps([...OPS, com], 'champagne;lng').ops.map((o) => o.op)).toEqual(['OP-2026-06999']);
    expect(buscarOps([...OPS, com], 'CHAMPAGNÉ;lng').ops.map((o) => o.op)).toEqual(['OP-2026-06999']);
  });
  it('combina termos e o pedido do cliente', () => {
    expect(buscarOps(OPS, '306866').ops.map((o) => o.op)).toEqual(['OP-2026-06199']);
    expect(buscarOps(OPS, '250 i90').ops.map((o) => o.op)).toEqual(['OP-2026-06228']);
  });
  it('"Rossdo" não tem match exato e sugere ROSADO, mostrando as OPs da cor', () => {
    const r = buscarOps(OPS, 'Rossdo');
    expect(r.modo).toBe('fuzzy');
    expect(r.sugestoes[0]?.texto.toUpperCase()).toBe('ROSADO');
    expect(r.sugestoes[0]?.campo).toBe('cor');
    expect(r.ops.map((o) => o.op).sort()).toEqual(['OP-2026-06199', 'OP-2026-06228']);
  });
  it('clicar na sugestão troca o typo no termo', () => {
    expect(aplicarSugestaoNoTermo('Rossdo', 'ROSADO')).toBe('ROSADO');
    expect(aplicarSugestaoNoTermo('250 rossdo', 'ROSADO')).toBe('250 ROSADO');
    const depois = buscarOps(OPS, aplicarSugestaoNoTermo('Rossdo', 'ROSADO'));
    expect(depois.modo).toBe('exato');
    expect(depois.ops).toHaveLength(2);
  });
  it('termo inexistente devolve vazio e, se houver, sugestão', () => {
    const r = buscarOps(OPS, 'xyzxyzxyz');
    expect(r.modo).toBe('vazio');
    expect(r.ops).toHaveLength(0);
  });
});

describe('filtros combináveis', () => {
  it('filtra por cor ROSADO', () => {
    const r = aplicarFiltros(OPS, { ...filtrosVazios(), cores: ['ROSADO'] });
    expect(r.map((x) => x.op.op).sort()).toEqual(['OP-2026-06199', 'OP-2026-06228']);
  });
  it('filtra talões que têm o tamanho 37 e soma os pares daquele número', () => {
    const r = aplicarFiltros(OPS, { ...filtrosVazios(), tamanhos: ['37'] });
    expect(r.length).toBeGreaterThan(0);
    for (const { lots } of r) {
      for (const l of lots) {
        expect(paresDoFiltroTamanho(l, ['37'])).toBeGreaterThan(0);
        expect(l.grade['37'] ?? 0).toBeGreaterThan(0);
      }
    }
    const total = r.reduce((s, x) => s + x.lots.reduce((a, l) => a + paresDoFiltroTamanho(l, ['37']), 0), 0);
    expect(total).toBe(120 * r.reduce((s, x) => s + x.lots.length, 0));
  });
  it('combina cor + tamanho + referência', () => {
    const r = aplicarFiltros(OPS, { ...filtrosVazios(), cores: ['ROSADO'], tamanhos: ['37'], refs: ['INL01'] });
    expect(r).toHaveLength(1);
    expect(r[0].op.op).toBe('OP-2026-06199');
    expect(r[0].lots.map((l) => l.n)).toEqual([2]);
  });
  it('filtra no prestador e por OS', () => {
    const r = aplicarFiltros(OPS, { ...filtrosVazios(), status: ['no_prestador'] });
    expect(r.every((x) => x.lots.every((l) => l.cabedal?.status === 'na_rua'))).toBe(true);
    const os = aplicarFiltros(OPS, { ...filtrosVazios(), oss: ['OS-00394'] });
    expect(os.length).toBeGreaterThan(0);
  });
  it('filtra complexidade a partir do modo do cabedal', () => {
    const simples = aplicarFiltros(OPS, { ...filtrosVazios(), complexidade: ['simples'] });
    expect(simples.map((x) => x.op.ref)).toEqual(['SP143']);
    const complexo = aplicarFiltros(OPS, { ...filtrosVazios(), complexidade: ['complexo'] });
    expect(complexo.map((x) => x.op.ref).sort()).toEqual(['I701', 'I90', 'INL01']);
  });
  it('opções vêm dos dados e a contagem da cor ROSADO fecha', () => {
    const opt = opcoesFiltros(OPS, filtrosVazios());
    const rosa = opt.cores.find((c) => c.valor === 'ROSADO');
    expect(rosa?.ops).toBe(2);
    expect(opt.tamanhos.find((t) => t.valor === '37')?.pares).toBeGreaterThan(0);
    expect(opt.pvs.map((p) => p.valor).sort()).toEqual(['PV-00250', 'PV-00252']);
  });
  it('Limpar filtros zera tudo', () => {
    const cheio = { ...filtrosVazios(), cores: ['ROSADO'], tamanhos: ['37'] };
    expect(contarFiltrosAtivos(cheio)).toBe(2);
    expect(contarFiltrosAtivos(filtrosVazios())).toBe(0);
  });
});

describe('filtros na URL', () => {
  it('ida e volta (compartilhar / voltar)', () => {
    const f = { ...filtrosVazios(), cores: ['ROSADO'], tamanhos: ['37'], refs: ['INL01'] };
    const p = new URLSearchParams('aba=chao&pv=PV-00252');
    escreverFiltrosNaUrl(p, 'Rossdo', f);
    expect(p.get('aba')).toBe('chao');
    expect(p.get('pv')).toBe('PV-00252');
    expect(p.get('q')).toBe('Rossdo');
    expect(p.get('f_cor')).toBe('ROSADO');
    expect(p.get('f_tam')).toBe('37');
    const lido = lerFiltrosDaUrl(p);
    expect(lido.busca).toBe('Rossdo');
    expect(lido.filtros.cores).toEqual(['ROSADO']);
    expect(lido.filtros.tamanhos).toEqual(['37']);
    expect(lido.filtros.refs).toEqual(['INL01']);
  });
  it('mescla sem apagar previa/aba', () => {
    const n = mesclarFiltrosNaUrl(new URLSearchParams('previa=1&aba=chao'), 'rosa', {
      ...filtrosVazios(), cores: ['ROSADO'],
    });
    expect(n.get('previa')).toBe('1');
    expect(n.get('aba')).toBe('chao');
    expect(n.get('f_cor')).toBe('ROSADO');
  });
});

describe('dados da prévia (INL01 ROSADO, tamanho 37)', () => {
  it('"Rossdo" sugere ROSADO na prévia realista', () => {
    const ops = opsPrevia();
    const r = buscarOps(ops, 'Rossdo');
    expect(r.sugestoes.some((s) => s.texto.toUpperCase() === 'ROSADO')).toBe(true);
    expect(r.ops.some((o) => o.color === 'ROSADO' && o.ref === 'INL01')).toBe(true);
  });
  it('filtro de tamanho 37 devolve talões com pares daquele número', () => {
    const ops = opsPrevia();
    const r = aplicarFiltros(ops, { ...filtrosVazios(), tamanhos: ['37'] });
    expect(r.length).toBeGreaterThan(0);
    const pares = r.reduce((s, x) => s + x.lots.reduce((a, l) => a + paresDoFiltroTamanho(l, ['37']), 0), 0);
    expect(pares).toBeGreaterThan(0);
    const opt = opcoesFiltros(ops, filtrosVazios());
    expect(opt.tamanhos.find((t) => t.valor === '37')?.pares).toBe(pares);
  });
});

describe('sugerirBusca', () => {
  it('não sugere quando o termo já casa em exato', () => {
    // A função isolada ainda pode listar vizinhos; a busca só pede sugestão no vazio/fuzzy.
    const r = buscarOps(OPS, 'ROSADO');
    expect(r.modo).toBe('exato');
    expect(r.sugestoes).toEqual([]);
  });
});
