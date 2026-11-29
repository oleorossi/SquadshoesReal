import { describe, expect, it } from 'vitest';
import {
  codigoTalao, faltaTalao, parseCodigoTalao, pedidoCliente, resumoPorSetor, rotuloOpPvPedido,
  simularTaloes, splitGradeIntoTaloes, validarLancamento, type Talao, type TalaoOp,
} from '@/lib/taloes';

const SP143_OW = { '34': 100, '35': 100, '36': 200, '37': 300, '38': 200, '39': 200, '40': 100 };

describe('splitGradeIntoTaloes', () => {
  it('quebra a OP-06203 (1.200 p) em 10 talões de 120 com grade musical', () => {
    const t = splitGradeIntoTaloes(SP143_OW, 120);
    expect(t).toHaveLength(10);
    expect(t[0]).toEqual({ '34': 10, '35': 10, '36': 20, '37': 30, '38': 20, '39': 20, '40': 10 });
  });
  it('equilibra o último talão (588 p → 4×120 + 108)', () => {
    const g = { '25': 49, '26': 49, '27': 49, '28': 49, '29': 98, '30': 98, '31': 49, '32': 49, '33': 49, '34': 49 };
    const totals = splitGradeIntoTaloes(g, 120).map((x) => Object.values(x).reduce((a, b) => a + b, 0));
    expect(totals).toEqual([120, 120, 120, 120, 108]);
  });
  it('grade irregular fecha a quantidade', () => {
    const t = splitGradeIntoTaloes({ '34': 7, '35': 13, '36': 25 }, 12);
    expect(t.reduce((s, x) => s + Object.values(x).reduce((a, b) => a + b, 0), 0)).toBe(45);
  });
  it('OP pequena vira 1 talão', () => {
    expect(splitGradeIntoTaloes({ '34': 1, '35': 1 }, 120)).toHaveLength(1);
  });
});

describe('lançamento e contador do que falta', () => {
  const talao: Talao = {
    id: 'x', n: 1, quantity: 120, status: 'pending', sector: null,
    grade: { '34': 10, '35': 10, '36': 20, '37': 30, '38': 20, '39': 20, '40': 10 },
    done: { 'Palmilha · Fibra': { '34': 10, '37': 5 } },
  };
  it('falta por numeração desconta o feito', () => {
    expect(faltaTalao(talao, 'palmilha fibra')['37']).toBe(25);
    expect(faltaTalao(talao, 'Palmilha · Fibra')['34']).toBe(0);
  });
  it('trava acima do que falta', () => {
    const v = validarLancamento(talao, 'Palmilha · Fibra', { '34': 1 });
    expect(v.ok).toBe(false);
    expect(v.erros[0]).toContain('passa o que falta');
  });
  it('aceita dentro do saldo', () => {
    expect(validarLancamento(talao, 'Palmilha · Fibra', { '37': 25, '40': 10 })).toMatchObject({ ok: true, total: 35 });
  });
});

describe('códigos e quadro', () => {
  it('código e leitura do QR', () => {
    expect(codigoTalao('OP-2026-06203', 1)).toBe('06203-T01');
    expect(parseCodigoTalao('SQ:TALAO:OP-2026-06203:T01')).toEqual({ opSuffix: '06203', n: 1 });
    expect(parseCodigoTalao('06203-t10')).toEqual({ opSuffix: '06203', n: 10 });
  });
  it('mostra o nº de pedido do cliente junto de PV e OP', () => {
    expect(rotuloOpPvPedido({ op: 'OP-2026-06203', pv: 'PV-00255', pedido_cliente: '306187' }))
      .toBe('OP-2026-06203 · PV-00255 · Ped. cliente 306187');
    expect(pedidoCliente({ pedido_cliente: '  ' })).toBeNull();
    expect(rotuloOpPvPedido({ op: 'OP-2026-06203', pv: 'PV-00255', pedido_cliente: '' }))
      .toBe('OP-2026-06203 · PV-00255');
  });
  it('quadro conta talões no primeiro setor com falta', () => {
    const op: TalaoOp = simularTaloes({
      order_id: 'o', op: 'OP-2026-06203', pv: 'PV-00255', pedido_cliente: '306187', client: null, ref: 'SP143', color: 'OFF WHITE',
      quantity: 1200, grade: SP143_OW, status: 'Em Produção', billing_week: null, deadline: null,
      motor_position: 1, wait_reason: null,
      stages: [{ name: 'Palmilha · Fibra', order: 1, status: 'pendente', processed: 0, total: 1200 }],
    });
    const r = resumoPorSetor([op]).find((x) => x.setor === 'Palmilha · Fibra');
    expect(r).toMatchObject({ taloes: 10, pares: 1200 });
  });
});
