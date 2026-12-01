import { describe, expect, it } from 'vitest';
import {
  addToEnvio, conferenciaAmount, envioTotals, gradeLabel, normalizePainel, normalizeSugestao,
  normalizeTalaoCard, rebalanceGood, sampleTalaoCard, stateLabel, validateConferencia, validateEnvio,
} from './talaoPrestador';
import { buildTalaoRomaneioHtml } from './printTalaoRomaneio';

describe('E4 · talão pelo QR', () => {
  it('normaliza o cartão do banco (preço ausente para quem não é gestão)', () => {
    const c = normalizeTalaoCard({
      lotId: 'l1', codigo: '0412-T01', op: 'OP-2026-0412', n: 1, quantity: '60', grade: { 36: '30', 37: 30 },
      state: 'na_rua', os: { id: 'o1', osNumber: 'OS-00400', legacy: false, unitPrice: null },
      returned: { good: 58, defect: 2, loss: 0 }, pending: 2, rework: 2,
    });
    expect(c.quantity).toBe(60);
    expect(c.grade).toEqual({ 36: 30, 37: 30 });
    expect(c.os?.unitPrice).toBeNull();
    expect(c.pending).toBe(2);
    expect(stateLabel(c)).toBe('Na rua · 2 em retrabalho');
    expect(normalizeTalaoCard({ op: 'OP-2026-0007', n: 3, state: 'xpto' })).toMatchObject({ codigo: '0007-T03', state: 'bloqueado' });
  });

  it('lista de envio: talão repetido ou que não pode ir não entra', () => {
    const a = sampleTalaoCard();
    const b = sampleTalaoCard({ lotId: 'l2', codigo: '0412-T02', quantity: 40 });
    let r = addToEnvio([], a);
    expect(r.error).toBeNull();
    r = addToEnvio(r.list, a);
    expect(r.error).toMatch(/já está na lista/);
    r = addToEnvio(r.list, sampleTalaoCard({ lotId: 'l3', state: 'na_rua', message: 'Na rua com Patricia · OS-00400.' }));
    expect(r.error).toBe('Na rua com Patricia · OS-00400.');
    r = addToEnvio(r.list, b);
    expect(envioTotals(r.list, 1.2)).toEqual({ taloes: 2, pares: 100, total: 120 });
    expect(envioTotals(r.list, null).total).toBeNull();
  });

  it('validação do envio: prestador, talão, preço da gestão e data', () => {
    const base = {
      contractorId: 'c1', list: [sampleTalaoCard()], unitPrice: 1.2, suggestedPrice: 1.2,
      canEditPrice: false, mixed: false, dueBackOn: '2026-12-04', today: '2026-12-01',
    };
    expect(validateEnvio(base)).toEqual([]);
    expect(validateEnvio({ ...base, contractorId: null, list: [] })).toEqual(['Escolha o prestador.', 'Bipe ao menos 1 talão.']);
    expect(validateEnvio({ ...base, unitPrice: 1.5 })).toContain('Só admin ou gerência altera o R$/par.');
    expect(validateEnvio({ ...base, unitPrice: 1.5, canEditPrice: true })).toEqual([]);
    expect(validateEnvio({ ...base, unitPrice: null, suggestedPrice: null })).toContain('Sem tarifa de costura para este prestador: peça à gestão.');
    expect(validateEnvio({ ...base, unitPrice: null, canEditPrice: true })).toContain('Informe o R$/par.');
    expect(validateEnvio({ ...base, mixed: true })[0]).toMatch(/OS separadas/);
    expect(validateEnvio({ ...base, dueBackOn: '2026-11-30' })).toContain('A volta não pode ser antes de hoje.');
  });

  it('conferência: bons + defeito + perda até o que está na rua (recebimento parcial)', () => {
    const ok = { pending: 60, good: 58, defect: 2, loss: 0, notes: 'costura torta' };
    expect(validateConferencia(ok)).toEqual([]);
    // Parcial: 52 de 60 agora é válido; o resto confere depois.
    expect(validateConferencia({ ...ok, good: 50 })).toEqual([]);
    expect(validateConferencia({ ...ok, good: 59 })).toEqual(['Bons + defeito + perda não pode passar de 60 (está 61).']);
    expect(validateConferencia({ ...ok, good: 0, defect: 0, notes: '' })).toEqual(['Informe quantos pares voltaram agora.']);
    expect(validateConferencia({ ...ok, notes: ' ' })).toEqual(['Diga qual é o defeito.']);
    expect(validateConferencia({ ...ok, good: 58.5, defect: 1.5 })[0]).toMatch(/inteiros/);
    expect(rebalanceGood(60, 2, 1)).toBe(57);
    expect(rebalanceGood(2, 5, 0)).toBe(0);
    expect(conferenciaAmount(118, 1.2)).toBe(141.6);
    expect(conferenciaAmount(118, null)).toBeNull();
  });

  it('sugestão e painel do banco', () => {
    const s = normalizeSugestao({ unitPrice: '1.20', source: 'setor', leadDays: 4, dueBackOn: '2026-12-07', canEditPrice: false });
    expect(s).toMatchObject({ unitPrice: 1.2, source: 'setor', leadDays: 4, canEditPrice: false, mixed: false, contractorOk: true });
    expect(normalizeSugestao({ unitPrice: null, source: 'xx' })).toMatchObject({ unitPrice: null, source: null, leadDays: 5 });
    const p = normalizePainel([{ id: 'o', osNumber: 'OS-1', legacy: true, taloes: [{ lotId: 'l', state: 'na_rua', pending: 60 }] }]);
    expect(p[0].legacy).toBe(true);
    expect(p[0].taloes[0].pending).toBe(60);
    expect(normalizePainel(null)).toEqual([]);
  });

  it('romaneio: talões, grade, volta e assinatura; preço só quando informado', () => {
    const t = sampleTalaoCard();
    expect(gradeLabel(t.grade)).toBe('34·6  35·10  36·14  37·14  38·10  39·6');
    const sem = buildTalaoRomaneioHtml({ osNumber: 'OS-00400', contractorName: 'Ateliê <Exemplo>', sentAt: '2026-12-01', dueBackOn: '2026-12-04', taloes: [t] });
    expect(sem).toContain('ROMANEIO OS-00400');
    expect(sem).toContain('0412-T01');
    expect(sem).toContain('04/12/2026');
    expect(sem).toContain('Ateliê &lt;Exemplo&gt;');
    expect(sem).toContain('Não substitui nota fiscal');
    expect(sem).not.toContain('/par');
    const com = buildTalaoRomaneioHtml({ osNumber: 'OS-00400', contractorName: 'X', sentAt: '2026-12-01', dueBackOn: '2026-12-04', taloes: [t], unitPrice: 1.2 });
    expect(com).toMatch(/1,20.*\/par/);
    expect(com).toMatch(/72,00/);
  });
});
