import { describe, expect, it } from 'vitest';
import {
  addToEnvio, conferenciaResumo, envioPayload, envioQty, envioTotals, normalizePainel, normalizeTalaoCard,
  pareceTalaoDigitado, rebalanceParcial, remessaParaConferir, sampleTalaoCard, stateLabel, validateEnvioParcial,
} from './talaoPrestador';
import { buildTalaoRomaneioHtml } from './printTalaoRomaneio';
import { orderNumberMatchesOpNumber, talaoCodeOpNumber, matchesOrderSearch } from './orderCodeSearch';
import { opTemSufixo, parseCodigoTalao } from './taloes';

const remessa = (over: Record<string, unknown> = {}) => ({
  itemId: 'i1', id: 'os1', osNumber: 'OS-00401', contractorName: 'Ateliê A', legacy: false, open: true,
  qtySent: 20, grade: { 36: 10, 37: 10 }, partial: true, returned: { good: 0, defect: 0, loss: 0 }, pending: 20, rework: 0, ...over,
});

describe('Envio parcial do talão', () => {
  it('cartão do banco com saldo na fábrica e remessas', () => {
    const c = normalizeTalaoCard({
      lotId: 'l1', codigo: '06277-T01', op: 'OP-2026-06277', n: 1, quantity: 120, grade: { 36: 60, 37: 60 },
      state: 'parcial', sent: 20, saldo: 100, saldoGrade: { 36: 50, 37: 50 }, naRua: 20, voltou: 0,
      remessas: [remessa()],
    });
    expect(c.state).toBe('parcial');
    expect(c.saldo).toBe(100);
    expect(c.remessas[0]).toMatchObject({ osNumber: 'OS-00401', qtySent: 20, pending: 20, open: true });
    expect(stateLabel(c)).toBe('Parcial · 20 na rua · 100 na fábrica');
    // Parcial pode receber mais um envio (o resto).
    expect(addToEnvio([], c).error).toBeNull();
  });

  it('banco antigo (sem os campos novos): talão livre = saldo inteiro; na rua = nada na fábrica', () => {
    const livre = normalizeTalaoCard({ lotId: 'a', quantity: 60, grade: { 36: 60 }, state: 'livre' });
    expect(livre).toMatchObject({ saldo: 60, sent: 0, saldoGrade: { 36: 60 } });
    const rua = normalizeTalaoCard({ lotId: 'b', quantity: 60, grade: { 36: 60 }, state: 'na_rua', pending: 60 });
    expect(rua).toMatchObject({ saldo: 0, sent: 60, naRua: 60 });
    expect(addToEnvio([], rua).error).not.toBeNull();
  });

  it('grade escolhida: total, payload só dos parciais e validação contra o saldo', () => {
    const a = sampleTalaoCard();
    const b = sampleTalaoCard({ lotId: 'l2', codigo: '0412-T02' });
    const grades = { [a.lotId]: { 34: 6, 35: 4 } };
    expect(envioQty(a, grades)).toBe(10);
    expect(envioQty(b, grades)).toBe(60);
    expect(envioTotals([a, b], 1.5, grades)).toEqual({ taloes: 2, pares: 70, total: 105 });
    expect(envioPayload([a, b], grades)).toEqual([{ lotId: a.lotId, grade: { 34: 6, 35: 4 } }]);
    expect(envioPayload([a, b], {})).toBeNull();
    expect(validateEnvioParcial([a], grades)).toEqual([]);
    expect(validateEnvioParcial([a], { [a.lotId]: { 34: 7 } })).toEqual(['0412-T01: na 34 só há 6 na fábrica.']);
    expect(validateEnvioParcial([a], { [a.lotId]: { 34: 0 } })).toEqual(['0412-T01: escolha ao menos 1 par (ou tire o talão da lista).']);
  });

  it('romaneio da remessa parcial: pares desta remessa e o que fica na fábrica', () => {
    const t = { ...sampleTalaoCard(), envioQty: 10, envioGrade: { 34: 6, 35: 4 } };
    const html = buildTalaoRomaneioHtml({ osNumber: 'OS-00401', contractorName: 'Ateliê A', sentAt: '2026-12-01', dueBackOn: '2026-12-04', taloes: [t] });
    expect(html).toContain('Romaneio de remessa ao prestador · parcial');
    expect(html).toContain('PARCIAL');
    expect(html).toContain('Fica na fábrica');
    expect(html).toContain('34·6  35·4');
    expect(html).toContain('10 pares vão agora; 50 ficam na fábrica');
    // Talão inteiro: sem coluna de saldo.
    const inteiro = buildTalaoRomaneioHtml({ osNumber: 'OS-1', contractorName: 'X', sentAt: '2026-12-01', dueBackOn: '2026-12-04', taloes: [sampleTalaoCard()] });
    expect(inteiro).not.toContain('Fica na fábrica');
  });
});

describe('Recebimento parcial do talão', () => {
  it('resumo: parcial, fecha, defeito continua com o prestador', () => {
    expect(conferenciaResumo(20, 8, 0, 0)).toEqual({ agora: 8, ficam: 12, fecha: false, parcial: true });
    expect(conferenciaResumo(20, 18, 1, 1)).toEqual({ agora: 20, ficam: 1, fecha: false, parcial: false });
    expect(conferenciaResumo(20, 19, 0, 1)).toEqual({ agora: 20, ficam: 0, fecha: true, parcial: false });
  });

  it('bons acompanham só quando estava "voltou tudo"', () => {
    expect(rebalanceParcial(20, 20, { defect: 0, loss: 0 }, { defect: 2, loss: 0 })).toBe(18);
    expect(rebalanceParcial(20, 8, { defect: 0, loss: 0 }, { defect: 2, loss: 0 })).toBe(8);
    expect(rebalanceParcial(20, 15, { defect: 0, loss: 0 }, { defect: 10, loss: 0 })).toBe(10);
  });

  it('escolhe a remessa: a pedida, a do painel ou a mais antiga aberta', () => {
    const c = normalizeTalaoCard({
      lotId: 'l1', quantity: 120, state: 'na_rua', saldo: 0, sent: 120, naRua: 120,
      remessas: [remessa(), remessa({ itemId: 'i2', id: 'os2', osNumber: 'OS-00402', qtySent: 100, pending: 100 }),
        remessa({ itemId: 'i0', id: 'os0', osNumber: 'OS-00399', open: false, pending: 0 })],
    });
    expect(remessaParaConferir(c)?.osNumber).toBe('OS-00401');
    expect(remessaParaConferir(c, 'os2')?.osNumber).toBe('OS-00402');
    expect(remessaParaConferir(c, 'os0')).toBeNull();
    const painel = normalizePainel([{ id: 'os2', osNumber: 'OS-00402', taloes: [{ ...c, remessas: [], remessa: remessa({ id: 'os2', osNumber: 'OS-00402', pending: 40 }) }] }]);
    expect(remessaParaConferir(painel[0].taloes[0])?.pending).toBe(40);
  });
});

describe('Busca digitada (iPhone sem câmera)', () => {
  it('talão: formas curtas e QR', () => {
    for (const v of ['06277-T01', '6277-T1', '6277 t1', 'OP-2026-06277-T01', 'SQ:TALAO:OP-2026-06277:T01']) {
      expect(pareceTalaoDigitado(v)).toBe(true);
      expect(talaoCodeOpNumber(v)).toBe(6277);
    }
    for (const v of ['6277', 'PV 257', 'OP-2026-06277', 'PRETO']) {
      expect(pareceTalaoDigitado(v)).toBe(false);
      expect(talaoCodeOpNumber(v)).toBeNull();
    }
    // Ref/cor com T no meio não vira talão.
    expect(talaoCodeOpNumber('I90 T1 PRETO')).toBeNull();
  });

  it('número da OP comparado como número', () => {
    expect(orderNumberMatchesOpNumber('OP-2026-06277', 6277)).toBe(true);
    expect(orderNumberMatchesOpNumber('OP-2026-16277', 6277)).toBe(false);
    expect(opTemSufixo('OP-2026-06277', '6277')).toBe(true);
    expect(opTemSufixo('OP-2026-06277', '277')).toBe(false);
    expect(parseCodigoTalao('6277 t1')).toEqual({ opSuffix: '6277', n: 1 });
  });

  it('apontamento/expedição: talão digitado acha a OP', () => {
    expect(matchesOrderSearch('6277-T1', { orderNumber: 'OP-2026-06277', saleOrderNumber: 'PV-00257' })).toBe(true);
    expect(matchesOrderSearch('6277-T1', { orderNumber: 'OP-2026-06278', saleOrderNumber: 'PV-00257' })).toBe(false);
    expect(matchesOrderSearch('6277', { orderNumber: 'OP-2026-06277' })).toBe(true);
  });
});
