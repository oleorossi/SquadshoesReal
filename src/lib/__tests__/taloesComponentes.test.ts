import { describe, expect, it } from 'vitest';
import { simularTaloes, type TalaoOp } from '@/lib/taloes';
import {
  completarComponentes, opTemCabedalPrestador, podeVerGerenciamentoTaloes, roteiroDaOp, roteiroDasOps,
} from '@/lib/taloesComponentes';
import { casamentoTalao } from '@/lib/taloesOs';
import { opsPrevia, previaCompleta } from '@/lib/taloesPrevia';

const SP143_OW = { '34': 100, '35': 100, '36': 200, '37': 300, '38': 200, '39': 200, '40': 100 };

describe('roteiro real da OP', () => {
  it('não inventa Corte Cabedal e só marca prestador quando há Costura Cabedal', () => {
    const todas = opsPrevia();
    const sp143 = todas.filter((o) => o.ref === 'SP143');
    const outras = todas.filter((o) => o.ref !== 'SP143');
    expect(todas.every((o) => !roteiroDaOp(o).includes('Corte Cabedal'))).toBe(true);
    expect(sp143.every(opTemCabedalPrestador)).toBe(true);
    expect(outras.every((o) => !opTemCabedalPrestador(o))).toBe(true);
    expect(roteiroDasOps(todas)).toContain('Costura Cabedal');
    expect(roteiroDasOps(todas)).not.toContain('Corte Cabedal');
  });
});

describe('componentes a partir dos lançamentos e da OS', () => {
  it('liga a lista a enviar (cabedal prestador aguardando) nas OPs SP143', () => {
    const ops = completarComponentes(opsPrevia(), []);
    const aEnviar = ops.flatMap((o) => o.lots.filter((t) => t.cabedal?.modo === 'prestador' && t.cabedal.status === 'aguardando'));
    expect(aEnviar.length).toBeGreaterThan(0);
    expect(aEnviar.every((t) => ops.find((o) => o.lots.some((l) => l.id === t.id))!.ref === 'SP143')).toBe(true);
  });

  it('casamento usa palmilha/solado calculados quando as flags não vêm do servidor', () => {
    const base = simularTaloes({
      order_id: 'o', op: 'OP-2026-06203', pv: 'PV-00255', pedido_cliente: '306187',
      client: null, ref: 'SP143', color: 'OFF WHITE', quantity: 120, grade: { '34': 10, '35': 10, '36': 20, '37': 30, '38': 20, '39': 20, '40': 10 },
      status: 'Em Produção', billing_week: null, deadline: null, motor_position: 1, wait_reason: null,
      stages: [
        { name: 'Acabamento Palmilha', order: 1, status: 'pendente', processed: 0, total: 120 },
        { name: 'Costura Cabedal', order: 2, status: 'pendente', processed: 0, total: 120 },
        { name: 'Montagem', order: 3, status: 'pendente', processed: 0, total: 120 },
        { name: 'Solagem', order: 4, status: 'pendente', processed: 0, total: 120 },
      ],
    });
    const t = { ...base.lots[0], done: {
      'Acabamento Palmilha': base.lots[0].grade,
      Solagem: base.lots[0].grade,
    } };
    const op: TalaoOp = { ...base, lots: [t] };
    const [completo] = completarComponentes([op], []).flatMap((o) => o.lots);
    expect(completo.palmilhaPronto).toBe(true);
    expect(completo.soladoPronto).toBe(true);
    const c = casamentoTalao(op, completo, []);
    expect(c.palmilha).toBe('pronto');
    expect(c.solado).toBe('pronto');
    expect(c.cabedal).toBe('aguardando');
  });

  it('prévia completa continua casando 06203-T01', () => {
    const { ops, osList } = previaCompleta();
    const op = ops.find((o) => o.op === 'OP-2026-06203')!;
    const t = op.lots.find((l) => l.n === 1)!;
    expect(casamentoTalao(op, t, osList).completo).toBe(true);
  });
});

describe('acesso ao gerenciamento', () => {
  it('libera para dono (admin) e encarregado (gerente)', () => {
    expect(podeVerGerenciamentoTaloes([], true)).toBe(true);
    expect(podeVerGerenciamentoTaloes(['gerente'])).toBe(true);
    expect(podeVerGerenciamentoTaloes(['producao'])).toBe(false);
    expect(podeVerGerenciamentoTaloes([])).toBe(false);
  });
});
