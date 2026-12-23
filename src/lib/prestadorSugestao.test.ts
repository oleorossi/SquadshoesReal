import { describe, expect, it } from 'vitest';
import {
  avisoEscolha, defectTone, formatDays, formatPct, normalizeDesempenho, normalizeSugestao, punctualityTone,
  resumoSugerido, scoreTone,
} from '@/lib/prestadorSugestao';

const sug = normalizeSugestao({
  pares: '480',
  regra: 'Nota 0–100',
  items: [
    { contractorId: 'c-mar', name: 'MARCO', score: 68, rank: 2, overdueOpen: 0, reasons: [], warnings: ['sem histórico em 90 dias'] },
    { contractorId: 'c-pat', name: 'PATRÍCIA', score: '77', rank: 1, streetPairs: 240, returnedPairs: 120, defectPct: '0.0',
      hasRate: false, reasons: ['0% defeito/perda em 120 pares', ''], warnings: ['sem capacidade cadastrada'] },
    { contractorId: 'c-x', name: 'Atrasado', score: 40, rank: 3, overdueOpen: 2, reasons: ['50% no prazo (4 OS)'] },
    { name: 'sem id' },
  ],
});

describe('E6 · sugestão de prestador', () => {
  it('normaliza, ordena pelo rank e descarta linha sem id', () => {
    expect(sug.pares).toBe(480);
    expect(sug.items.map((i) => i.name)).toEqual(['PATRÍCIA', 'MARCO', 'Atrasado']);
    expect(sug.items[0].score).toBe(77);
    expect(sug.items[0].defectPct).toBe(0);
    expect(sug.items[0].punctualityPct).toBeNull();
    expect(sug.items[0].reasons).toEqual(['0% defeito/perda em 120 pares']);
    expect(sug.items[0].hasRate).toBe(false);
  });

  it('o porquê vira texto; sem histórico fica explícito', () => {
    expect(resumoSugerido(sug.items[0])).toBe('0% defeito/perda em 120 pares');
    expect(resumoSugerido(sug.items[1])).toBe('sem histórico ainda');
  });

  it('avisa quando o escolhido tem OS atrasada ou nota bem pior que o 1º', () => {
    expect(avisoEscolha('c-x', sug)).toBe('Atrasado tem 2 OS atrasadas agora.');
    expect(avisoEscolha('c-mar', sug)).toBeNull(); // 77 × 68: diferença < 15
    expect(avisoEscolha('c-pat', sug)).toBeNull();
    expect(avisoEscolha(null, sug)).toBeNull();
    const big = normalizeSugestao({ items: [
      { contractorId: 'a', name: 'A', score: 90, rank: 1 }, { contractorId: 'b', name: 'B', score: 60, rank: 2 },
    ] });
    expect(avisoEscolha('b', big)).toBe('A tem nota melhor agora (90 × 60).');
  });

  it('tons: nota, pontualidade e defeito', () => {
    expect(scoreTone(80)).toBe('success');
    expect(scoreTone(60)).toBe('warning');
    expect(scoreTone(40)).toBe('destructive');
    expect(punctualityTone({ punctualityPct: 92, overdueOpen: 0 })).toBe('success');
    expect(punctualityTone({ punctualityPct: 95, overdueOpen: 1 })).toBe('destructive');
    expect(punctualityTone({ punctualityPct: 80, overdueOpen: 0 })).toBe('warning');
    expect(punctualityTone({ punctualityPct: null, overdueOpen: 0 })).toBe('muted');
    expect(defectTone(0.8)).toBe('success');
    expect(defectTone(1.5)).toBe('warning');
    expect(defectTone(2.5)).toBe('destructive');
    expect(defectTone(null)).toBe('muted');
  });

  it('formata % e dias no padrão brasileiro', () => {
    expect(formatPct(0.8)).toBe('0,8%');
    expect(formatPct(92, 0)).toBe('92%');
    expect(formatPct(null)).toBe('—');
    expect(formatDays(3.1)).toBe('3,1 d');
    expect(formatDays(null)).toBe('—');
  });
});

describe('E6 · desempenho', () => {
  it('sem permissão de R$, o preço some mesmo que o payload traga', () => {
    const d = normalizeDesempenho({ days: 90, canSeeMoney: false, items: [{ contractorId: 'c', name: 'P', avgPrice: 1.2 }] });
    expect(d.items[0].avgPrice).toBeNull();
    const g = normalizeDesempenho({ canSeeMoney: true, items: [{ contractorId: 'c', name: 'P', avgPrice: '1.20', streetPairs: '240' }] });
    expect(g.items[0].avgPrice).toBe(1.2);
    expect(g.items[0].streetPairs).toBe(240);
    expect(g.days).toBe(90);
  });
});
