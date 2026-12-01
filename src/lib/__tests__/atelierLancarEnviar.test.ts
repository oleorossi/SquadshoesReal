import { describe, expect, it } from 'vitest';
import { buildLaunchSendPlan, kitShortageHeadline, launchSendState } from '@/lib/atelierLancamento';

describe('launchSendState', () => {
  const remaining = { '34': 100, '35': 100 };
  it('kit fechado e cortado: envia direto', () => {
    expect(launchSendState({ pipelineStatus: 'cut', remaining, canSend: true })).toBe('ready');
  });
  it('cortado, com saldo e kit aberto: envio com ressalva (caso PV-00255 OFF WHITE)', () => {
    expect(launchSendState({ pipelineStatus: 'cut', remaining, canSend: false })).toBe('kit_pending');
    expect(launchSendState({ pipelineStatus: 'partially_sent', remaining, canSend: false })).toBe('kit_pending');
  });
  it('ainda no corte: só reserva', () => {
    expect(launchSendState({ pipelineStatus: 'awaiting_cut', remaining, canSend: false })).toBe('not_cut');
  });
  it('tudo enviado/recebido: sem saldo (caso PV-00255 NATURAL aviamento)', () => {
    expect(launchSendState({ pipelineStatus: 'received_at_factory', remaining: {}, canSend: false })).toBe('no_balance');
    expect(launchSendState({ pipelineStatus: 'partially_sent', remaining: {}, canSend: false })).toBe('no_balance');
  });
});

describe('buildLaunchSendPlan', () => {
  it('uma parte por prestador, ignora linha vazia, soma pares e valor', () => {
    const result = buildLaunchSendPlan([
      { contractorId: 'c1', contractorName: 'Claudio', grade: { '34': 80, '35': 0 }, price: 1.2 },
      { contractorId: '', grade: {}, price: null },
      { contractorId: 'c2', contractorName: 'Marco', grade: { '36': 20 }, price: 1.5 },
    ]);
    expect(result.ok).toBe(true);
    if ('error' in result) return;
    expect(result.plan.parts).toEqual([
      { mode: 'contractor', contractor_id: 'c1', grade: { '34': 80 }, unit_price: 1.2, save_reference_rate: false },
      { mode: 'contractor', contractor_id: 'c2', grade: { '36': 20 }, unit_price: 1.5, save_reference_rate: false },
    ]);
    expect(result.plan.pairs).toBe(100);
    expect(result.plan.value).toBe(126);
  });
  it('exige prestador e preço', () => {
    expect(buildLaunchSendPlan([{ contractorId: '', grade: { '34': 1 }, price: 1 }]).ok).toBe(false);
    expect(buildLaunchSendPlan([{ contractorId: 'c1', grade: { '34': 1 }, price: 0 }]).ok).toBe(false);
    expect(buildLaunchSendPlan([{ contractorId: 'c1', grade: {}, price: 1 }]).ok).toBe(false);
  });
});

describe('kitShortageHeadline', () => {
  it('fica só com a falta', () => {
    expect(kitShortageHeadline('O kit ainda não fechou: NAPA SOFT OFF WHITE (Cabedal) faltam 60. m (estoque 0. m). Confirme o envio com ressalva na tela: o sistema dá entrada automática.'))
      .toBe('O kit ainda não fechou: NAPA SOFT OFF WHITE (Cabedal) faltam 60. m (estoque 0. m).');
    expect(kitShortageHeadline(null)).toBe('O kit deste lote ainda não fechou.');
  });
});

describe('buildLaunchSendPlan · preço padrão', () => {
  it('admin/gerência grava o R$/par como padrão do prestador', () => {
    const r = buildLaunchSendPlan([{ contractorId: 'c1', grade: { '34': 2 }, price: 1.2 }], { saveAsDefault: true });
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    expect(r.plan.parts[0].save_reference_rate).toBe(true);
  });
});
