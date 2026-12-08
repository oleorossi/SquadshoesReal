import { describe, expect, it } from 'vitest';
import {
  agruparLancamentos,
  baixaDoPuloSolagem,
  baixasDoLancamentoSolagem,
  cicloBaixaEstornoSolado,
  jaConvertidoAposEstornoFisico,
  cenarioEstornoOitoDeDez,
  ordenarLancamentos,
  ordemDoSetor,
  paresABaixarNaSolagem,
  planejarEstornoSetores,
  podeEstornarLinha,
  previaCorrecaoFichas,
  setoresDaMensagemCascata,
  SETORES_LOTE_DEZ,
  type LinhaHistorico,
  type MovimentoSetor,
} from '@/lib/lancamentosHistorico';

function linha(parcial: Partial<LinhaHistorico> & Pick<LinhaHistorico, 'id' | 'batch_key' | 'stage' | 'quantity'>): LinhaHistorico {
  return {
    launch_batch_id: parcial.batch_key,
    origin: 'fichas',
    reverses_batch_id: null,
    created_at: '2026-12-08T12:00:00.000Z',
    user_id: 'u1',
    user_name: 'Ana',
    user_roles: ['admin'],
    operator_sectors: null,
    sizes: { '34': parcial.quantity },
    note: null,
    order_id: 'op',
    op: 'OP-2026-07000',
    pv: 'PV-1',
    ref: 'I701',
    color: 'Preto',
    lot_id: 'lot-1',
    lot_n: 1,
    reversed: false,
    ...parcial,
  };
}

describe('estorno por setor no agrupamento', () => {
  it('um setor estornado não marca o lote inteiro', () => {
    const grupos = agruparLancamentos([
      linha({ id: 'a', batch_key: 'b', stage: 'Palmilha · Fibra', quantity: 120, reversed: false }),
      linha({ id: 'b', batch_key: 'b', stage: 'Palmilha · Forração', quantity: 120, reversed: true, reversed_by_name: 'Leo', reversed_at: '2026-12-08T13:00:00.000Z' }),
    ]);
    const g = grupos[0];
    expect(g.reversed).toBe(false);
    expect(g.estornavel).toBe(true);
    expect(g.setoresEstornados).toEqual(['Palmilha · Forração']);
    expect(g.setoresAbertos).toEqual(['Palmilha · Fibra']);
  });

  it('o lote só fica estornado quando todos os setores positivos foram', () => {
    const grupos = agruparLancamentos([
      linha({ id: 'a', batch_key: 'b', stage: 'Solagem', quantity: 240, reversed: true }),
    ]);
    expect(grupos[0].reversed).toBe(true);
    expect(grupos[0].estornavel).toBe(false);
  });
});

describe('baixa da Solagem — 240 pares não viram 720', () => {
  it('o teto é a quantidade do apontamento, mesmo com alvo acumulado de 720', () => {
    expect(paresABaixarNaSolagem({
      apontado: 240,
      jaConvertido: 0,
      jaPendente: 0,
      jaReservadoForaDaGrade: 0,
      alvoAcumulado: 720,
    })).toBe(240);
  });

  it('a segunda chamada na mesma transação não repete, porque o pendente e o já baixado entram na conta', () => {
    expect(paresABaixarNaSolagem({
      apontado: 240,
      jaConvertido: 0,
      jaPendente: 240,
      jaReservadoForaDaGrade: 0,
      alvoAcumulado: 720,
      jaNestaTransacao: 240,
    })).toBe(0);
  });

  it('pulo da Solagem baixa a quantidade do apontamento uma vez só', () => {
    expect(baixaDoPuloSolagem(24, 0, 720)).toBe(24);
    expect(baixaDoPuloSolagem(24, 24, 720)).toBe(0);
    expect(baixaDoPuloSolagem(24, 0, 720) + baixaDoPuloSolagem(24, 24, 720)).toBe(24);
  });

  it('com estoque, a baixa sai e o estorno devolve o saldo daquele apontamento', () => {
    const ciclo = cicloBaixaEstornoSolado(100, 24, 'apontamento-1');
    expect(ciclo.saldoAposBaixa).toBe(76);
    expect(ciclo.saldoAposEstorno).toBe(100);
    expect(ciclo.pointingId).toBe('apontamento-1');
    const outro = cicloBaixaEstornoSolado(100, 24, 'apontamento-2');
    expect(outro.pointingId).not.toBe(ciclo.pointingId);
  });

  it('desfazer Solagem zera o convertido, senão o relançamento não debita de novo', () => {
    const convertido = jaConvertidoAposEstornoFisico(24, 24);
    expect(convertido).toBe(0);
    expect(paresABaixarNaSolagem({
      apontado: 24,
      jaConvertido: convertido,
      jaPendente: 0,
      jaReservadoForaDaGrade: 0,
      alvoAcumulado: 24,
    })).toBe(24);
  });

  it('corrigir 20→12 fichas só devolve 96 pares, não os 240 do apontamento', () => {
    const convertido = jaConvertidoAposEstornoFisico(240, 96);
    expect(convertido).toBe(144);
    expect(paresABaixarNaSolagem({
      apontado: 96,
      jaConvertido: convertido,
      jaPendente: 0,
      jaReservadoForaDaGrade: 0,
      alvoAcumulado: 240,
    })).toBe(96);
  });

  it('lançar X pares gera exatamente X, no primeiro lançamento e no relançamento depois do estorno', () => {
    const primeiro = baixasDoLancamentoSolagem(24);
    expect(primeiro.stage).toBe(0);
    expect(primeiro.pointing).toBe(24);
    expect(primeiro.total).toBe(24);
    // O estorno cancela a fatia. O relançamento é outro apontamento de 24, não 48.
    const deNovo = baixasDoLancamentoSolagem(24);
    expect(deNovo.total).toBe(24);
    expect(deNovo.pointing).toBe(24);
    expect(deNovo.total).not.toBe(48);
  });

  it('o que já estava pendente ou reservado fora da grade não é baixado de novo', () => {
    expect(paresABaixarNaSolagem({
      apontado: 240,
      jaConvertido: 0,
      jaPendente: 480,
      jaReservadoForaDaGrade: 0,
      alvoAcumulado: 720,
    })).toBe(240);
  });
});

describe('cenário real: lote em 10 setores, estorno de 8', () => {
  it('Fibra e Forração ficam, o talão volta para Forração e a fatia de solado é cancelada', () => {
    expect(SETORES_LOTE_DEZ).toHaveLength(10);
    const plano = cenarioEstornoOitoDeDez();
    expect(plano.estornados).toHaveLength(8);
    expect(plano.intactos).toEqual(['Palmilha · Fibra', 'Palmilha · Forração']);
    expect(plano.setorDoTalao).toBe('Palmilha · Forração');
    expect(plano.seguintes).toEqual([]);
    expect(plano.pares).toBe(8 * 240);
    expect(plano.fichas).toBe(8 * 20);
    expect(plano.soladoPendenteCancelado).toBe(720);
    expect(ordemDoSetor('Palmilha · Forração')).toBeLessThan(ordemDoSetor('Solagem'));
  });

  it('estornar só a Fibra lista os setores seguintes que ficariam acima do saldo novo', () => {
    const linhas: MovimentoSetor[] = SETORES_LOTE_DEZ.map((setor, i) => ({
      id: `p${i}`, batch: 'lote-real', setor, lotId: 't1', pares: 240, fichas: 20,
    }));
    const plano = planejarEstornoSetores(linhas, ['p0']);
    expect(plano.setorDoTalao).toBe('Acabamento');
    expect(plano.seguintes).toContain('Palmilha · Forração');
    expect(plano.seguintes).toContain('Solagem');
    expect(setoresDaMensagemCascata('SETORES_SEGUINTES: Palmilha · Forração, Solagem')).toEqual([
      'Palmilha · Forração', 'Solagem',
    ]);
  });
});

describe('ordem no mesmo horário', () => {
  it('desempata pelo fluxo (Fibra, Forração, Acabamento Palmilha) e depois pelo talão', () => {
    const hora = '2026-12-08T15:00:00.000Z';
    const ord = ordenarLancamentos([
      { id: 's', created_at: hora, stage: 'Solagem', taloes: [{ n: 1 }] },
      { id: 'f2', created_at: hora, stage: 'Palmilha · Fibra', taloes: [{ n: 2 }] },
      { id: 'acab', created_at: hora, stage: 'Acabamento Palmilha', taloes: [{ n: 1 }] },
      { id: 'f1', created_at: hora, stage: 'Palmilha · Fibra', taloes: [{ n: 1 }] },
      { id: 'forr', created_at: hora, stage: 'Palmilha · Forração', taloes: [{ n: 1 }] },
      { id: 'novo', created_at: '2026-12-08T16:00:00.000Z', stage: 'Expedição', taloes: [{ n: 9 }] },
    ]);
    expect(ord.map((l) => l.id)).toEqual(['novo', 'f1', 'f2', 'forr', 'acab', 's']);
  });
});

describe('quem pode estornar e a correção de fichas', () => {
  const agora = new Date('2026-12-08T15:00:00.000Z');
  const base = { user_id: 'enc', created_at: '2026-12-08T14:00:00.000Z', reversed: false, quantity: 120 };

  it('admin estorna qualquer um; encarregado só o próprio, em até 24 horas', () => {
    expect(podeEstornarLinha(base, { admin: true, userId: 'outro' }, agora)).toBe(true);
    expect(podeEstornarLinha(base, { admin: false, userId: 'enc' }, agora)).toBe(true);
    expect(podeEstornarLinha(base, { admin: false, userId: 'outro' }, agora)).toBe(false);
    expect(podeEstornarLinha(
      { ...base, created_at: '2026-12-07T10:00:00.000Z' },
      { admin: false, userId: 'enc' },
      agora,
    )).toBe(false);
    expect(podeEstornarLinha({ ...base, reversed: true }, { admin: true, userId: 'enc' }, agora)).toBe(false);
  });

  it('corrigir para N fichas mostra antes e depois e só reduz', () => {
    expect(previaCorrecaoFichas(20, 12, 12)).toEqual({ antes: 20, depois: 12, fichas: 8, pares: 96, erro: null });
    expect(previaCorrecaoFichas(20, 30, 12).erro).toMatch(/Para aumentar/);
  });
});
