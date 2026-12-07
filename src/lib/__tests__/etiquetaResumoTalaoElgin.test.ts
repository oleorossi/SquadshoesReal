import { describe, expect, it } from 'vitest';
import type { TalaoOp } from '@/lib/taloes';
import { resolverSelecao } from '@/lib/taloesImpressao';
import { folhasPorFormato, formatoA4, lerFormato } from '@/lib/taloesResumo';
import { fitStandardText } from '@/lib/standardTextLabels';
import {
  ETIQUETA_RESUMO_PAGINA_MM, FONTE_GRADE_MIN_PT, LAYOUT_RESUMO_ELGIN, QR_PONTOS_MIN, QR_QUIET_MODULOS,
  colunasGrade, etiquetasResumoDosItens, gerarPdfResumoElgin, matrizQr, medidasQr, moduloQrMm, nomeArquivoResumoElgin,
} from '@/lib/etiquetaResumoTalaoElgin';

const STAGES = ['Corte Cabedal', 'Montagem'].map((name, i) => ({ name, order: i + 1, total: 0, processed: 0 }));
const op = (num: string, nLots: number, grade: Record<string, number> = { '34': 40, '35': 40, '36': 40 }): TalaoOp => {
  const pares = Object.values(grade).reduce((a, b) => a + b, 0);
  return {
    order_id: num, op: `OP-2026-${num}`, pv: 'PV-00268', pedido_cliente: '308275', client: 'LNG 10', ref: 'NL01', color: 'CHAMPAGNE',
    quantity: nLots * pares, grade, status: 'em_producao', billing_week: null, deadline: '2026-12-07',
    motor_position: null, wait_reason: null, stages: STAGES as never,
    lots: Array.from({ length: nLots }, (_, i) => ({
      id: `${num}-${i + 1}`, n: i + 1, quantity: pares, grade, status: 'open', sector: null, done: {},
    })),
  };
};

const GRADE_10: Record<string, number> = { '25': 10, '26': 10, '27': 10, '28': 10, '29': 20, '30': 20, '31': 10, '32': 10, '33': 10, '34': 10 };

describe('resumo do lote na Elgin (etiqueta 50 × 30 mm)', () => {
  const itens = resolverSelecao([op('06288', 3)], { ops: ['OP-2026-06288'] });

  it('uma etiqueta por talão com OP, talão, ref/cor, grade, pares e o QR do talão', () => {
    const e = etiquetasResumoDosItens(itens);
    expect(e).toHaveLength(3);
    expect(e[0]).toMatchObject({ talao: '06288-T01', op: '06288', n: 1, total: 3, pares: 120, ref: 'NL01', cor: 'CHAMPAGNE', qr: 'SQ:TALAO:OP-2026-06288:T01' });
    expect(e[2].grade).toEqual({ '34': 40, '35': 40, '36': 40 });
  });

  it('o QR vira quadrados com módulo de no mínimo 0,5 mm (4 pontos) e zona quieta de 2 módulos', async () => {
    const qr = await matrizQr('SQ:TALAO:OP-2026-06288:T01');
    expect(qr.level).toBe('L');
    expect(qr.n).toBeGreaterThanOrEqual(21);
    expect(qr.runs.length).toBeGreaterThan(40);
    const q = medidasQr(qr.n);
    expect((q.modulo * 8) % 1).toBe(0);
    expect(q.modulo).toBeGreaterThanOrEqual(QR_PONTOS_MIN / 8);
    expect(q.modulo).toBe(0.5);
    expect(q.corpo).toBe(qr.n * 0.5);
    expect(q.quiet).toBe(QR_QUIET_MODULOS * q.modulo);
    expect(q.bloco).toBe(q.corpo + 2 * q.quiet);
    expect(q.corpo).toBeLessThanOrEqual(LAYOUT_RESUMO_ELGIN.qrMax);
    expect(moduloQrMm(qr.n)).toBe(q.modulo);
  });

  it('a grade de 10 numerações (infantil) cabe inteira com no mínimo 6,5 pt, sem cortar', async () => {
    const { cada, total } = colunasGrade(10);
    expect(cada).toBeGreaterThanOrEqual(4);
    expect(total).toBe(LAYOUT_RESUMO_ELGIN.colunaTotalApertada);
    const { jsPDF } = await import('jspdf');
    const doc = new jsPDF({ unit: 'mm', format: [106, 30], orientation: 'landscape' });
    const num = fitStandardText(doc, '34', { maxWidthMm: cada - LAYOUT_RESUMO_ELGIN.folgaCelula, idealFontPt: 8, minFontPt: FONTE_GRADE_MIN_PT, fontStyle: 'normal' });
    const qtd = fitStandardText(doc, '20', { maxWidthMm: cada - LAYOUT_RESUMO_ELGIN.folgaCelula, idealFontPt: 10, minFontPt: FONTE_GRADE_MIN_PT, fontStyle: 'bold' });
    const tot = fitStandardText(doc, '120', { maxWidthMm: total - LAYOUT_RESUMO_ELGIN.folgaCelula, idealFontPt: 11, minFontPt: 7, fontStyle: 'bold' });
    expect(num.truncated).toBe(false);
    expect(qtd.truncated).toBe(false);
    expect(tot.truncated).toBe(false);
    expect(num.fontSizePt).toBeGreaterThanOrEqual(FONTE_GRADE_MIN_PT);
    expect(qtd.fontSizePt).toBeGreaterThanOrEqual(FONTE_GRADE_MIN_PT);
    expect(tot.fontSizePt).toBeGreaterThanOrEqual(7);
  });

  it('PDF 106 × 30 mm: 2 etiquetas por avanço (3 talões → 2 páginas), inclusive com grade infantil de 10', async () => {
    const doc = await gerarPdfResumoElgin(etiquetasResumoDosItens(itens));
    expect(doc.getNumberOfPages()).toBe(2);
    const { width, height } = doc.internal.pageSize;
    expect(Math.round(width)).toBe(ETIQUETA_RESUMO_PAGINA_MM.largura);
    expect(Math.round(height)).toBe(ETIQUETA_RESUMO_PAGINA_MM.altura);
    const infantil = etiquetasResumoDosItens(resolverSelecao([op('06226', 2, GRADE_10)], { ops: ['OP-2026-06226'] }));
    expect(Object.keys(infantil[0].grade)).toHaveLength(10);
    const docI = await gerarPdfResumoElgin(infantil);
    expect(docI.getNumberOfPages()).toBe(1);
    await expect(gerarPdfResumoElgin([])).rejects.toThrow();
  });

  it('formato Elgin: não existe na janela A4, conta etiquetas e o arquivo tem nome claro', () => {
    expect(lerFormato('elgin')).toBe('folhas');
    expect(formatoA4('elgin')).toBe('folhas');
    expect(formatoA4('resumo')).toBe('resumo');
    expect(folhasPorFormato(itens).elgin).toBe(3);
    expect(nomeArquivoResumoElgin(itens)).toBe('resumo-elgin-OP-06288.pdf');
    expect(nomeArquivoResumoElgin(itens.slice(0, 1))).toBe('resumo-elgin-06288-T01.pdf');
  });
});
