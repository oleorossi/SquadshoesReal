import { describe, expect, it } from 'vitest';
import { opsPrevia } from '@/lib/taloesPrevia';
import {
  compactarSelecao, ehCodigoTalao, filtrarOpsPorBusca, lerSelecaoDaUrl, resolverSelecao, urlImpressao,
} from '@/lib/taloesImpressao';
import type { TalaoOp } from '@/lib/taloes';

const op = (o: Partial<TalaoOp>): TalaoOp => ({
  order_id: o.op!, op: o.op!, pv: o.pv!, ref: 'I90', color: 'ROSADO', quantity: 240, grade: {}, stages: [],
  lots: [1, 2].map((n) => ({ id: `${o.op}-${n}`, n, grade: { '35': 120 }, quantity: 120, done: {} })),
  ...o,
} as unknown as TalaoOp);

const OPS = [
  op({ op: 'OP-2026-06199', pv: 'PV-00252', pedido_cliente: '306866', ref: 'INL01' }),
  op({ op: 'OP-2026-06227', pv: 'PV-00250', pedido_cliente: '36053722', ref: 'I701' }),
  op({ op: 'OP-2026-06228', pv: 'PV-00250', pedido_cliente: '36053722', ref: 'I90' }),
];

describe('busca de pedido para impressão', () => {
  it('"250" casa só o PV-00250 (não o PV-00252)', () => {
    expect(filtrarOpsPorBusca(OPS, '250').map((o) => o.pv)).toEqual(['PV-00250', 'PV-00250']);
  });
  it('casa o pedido do cliente e combina termos', () => {
    expect(filtrarOpsPorBusca(OPS, '306866').map((o) => o.op)).toEqual(['OP-2026-06199']);
    expect(filtrarOpsPorBusca(OPS, '250 i90').map((o) => o.op)).toEqual(['OP-2026-06228']);
  });
  it('código de talão não é busca', () => {
    expect(ehCodigoTalao('06203-T01')).toBe(true);
    expect(ehCodigoTalao('250')).toBe(false);
  });
});

describe('seleção → folhas', () => {
  it('pedido inteiro = todos os talões das OPs do PV, na ordem', () => {
    const r = resolverSelecao(OPS, { pvs: ['PV-00250'] });
    expect(r.map((i) => i.codigo)).toEqual(['06227-T01', '06227-T02', '06228-T01', '06228-T02']);
  });
  it('talões avulsos + URL de ida e volta', () => {
    const url = urlImpressao({ taloes: ['06199-T02', '06228-T01'] }, { auto: '1' });
    expect(url.startsWith('/producao/taloes/imprimir?')).toBe(true);
    const sel = lerSelecaoDaUrl(new URLSearchParams(url.split('?')[1]));
    expect(resolverSelecao(OPS, sel).map((i) => i.codigo)).toEqual(['06199-T02', '06228-T01']);
  });
  it('OP com todos os talões marcados vira OP inteira', () => {
    const s = compactarSelecao(OPS, new Set(['06227-T01', '06227-T02', '06199-T01']));
    expect(s).toEqual({ ops: ['OP-2026-06227'], taloes: ['06199-T01'] });
  });
  it('funciona com os dados da prévia', () => {
    const ops = opsPrevia();
    expect(resolverSelecao(ops, { ops: ['OP-2026-06203'] }).length).toBe(ops.find((o) => o.op === 'OP-2026-06203')!.lots.length);
  });
});
