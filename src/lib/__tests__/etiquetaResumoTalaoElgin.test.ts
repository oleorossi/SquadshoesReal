import { describe, expect, it } from 'vitest';
import type { TalaoOp } from '@/lib/taloes';
import { resolverSelecao } from '@/lib/taloesImpressao';
import { FORMATOS, folhasPorFormato, formatoA4, lerFormato } from '@/lib/taloesResumo';
import { fitStandardText } from '@/lib/standardTextLabels';
import {
  ETIQUETA_RESUMO_PAGINA_MM, FONTE_GRADE_MIN_PT, LAYOUT_RESUMO_ELGIN, QR_PONTOS_MIN, QR_QUIET_MODULOS,
  colunasGrade, etiquetasResumoDosItens, gerarPdfResumoElgin, matrizQr, medidasQr, moduloQrMm, nomeArquivoResumoElgin,
} from '@/lib/etiquetaResumoTalaoElgin';

const STAGES = ['Corte Cabedal', 'Montagem'].map((name, i) => ({ name, order: i + 1, total: 0, processed: 0 }));
const op = (
  num: string,
  nLots: number,
  grade: Record<string, number> = { '34': 40, '35': 40, '36': 40 },
  extra: Partial<TalaoOp> = {},
): TalaoOp => {
  const pares = Object.values(grade).reduce((a, b) => a + b, 0);
  return {
    order_id: num, op: `OP-2026-${num}`, pv: 'PV-00268', pedido_cliente: '308275', client: 'LNG 10', ref: 'NL01', color: 'CHAMPAGNE',
    quantity: nLots * pares, grade, status: 'em_producao', billing_week: null, deadline: '2026-12-07',
    motor_position: null, wait_reason: null, stages: STAGES as never,
    lots: Array.from({ length: nLots }, (_, i) => ({
      id: `${num}-${i + 1}`, n: i + 1, quantity: pares, grade: { ...grade }, status: 'open', sector: null, done: {},
    })),
    ...extra,
  };
};

/** OP 06293: 3 talões de 120 pares. A soma é 35:30, 36:90, 37:120, 38:60, 39:60. */
const GRADE_TALAO_06293 = { '35': 10, '36': 30, '37': 40, '38': 20, '39': 20 };
const op06293 = () => op('06293', 3, GRADE_TALAO_06293, { pv: 'PV-00269', ref: 'NL02', color: 'PRATA' });

const GRADE_10: Record<string, number> = { '25': 10, '26': 10, '27': 10, '28': 10, '29': 20, '30': 20, '31': 10, '32': 10, '33': 10, '34': 10 };

describe('resumo do lote na Elgin (etiqueta 50 × 30 mm por OP)', () => {
  const itens = resolverSelecao([op('06288', 3)], { ops: ['OP-2026-06288'] });

  it('uma etiqueta por OP, com a grade somada e o QR do primeiro talão', () => {
    const e = etiquetasResumoDosItens(itens);
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({
      op: '06288', pares: 360, ref: 'NL01', cor: 'CHAMPAGNE', pv: 'PV-00268', qr: 'SQ:TALAO:OP-2026-06288:T01',
    });
    expect(e[0].grade).toEqual({ '34': 120, '35': 120, '36': 120 });
  });

  it('OP 06293: cabeçalho, NL02 · PRATA, PV-00269, 360 pares e a grade dos 3 talões', () => {
    const selecionados = resolverSelecao([op06293()], { ops: ['OP-2026-06293'] });
    const e = etiquetasResumoDosItens(selecionados);
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({
      op: '06293', ref: 'NL02', cor: 'PRATA', pv: 'PV-00269', pares: 360, qr: 'SQ:TALAO:OP-2026-06293:T01',
    });
    expect(e[0].grade).toEqual({ '35': 30, '36': 90, '37': 120, '38': 60, '39': 60 });
    const soUmTalao = resolverSelecao([op06293()], { taloes: ['06293-T03'] });
    expect(etiquetasResumoDosItens(soUmTalao)).toEqual(e);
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

  it('PDF 106 × 30 mm: 2 etiquetas por avanço (2 OPs → 1 página, 3 OPs → 2), inclusive com grade infantil de 10', async () => {
    const duas = [
      op06293(),
      op('06294', 2, { '34': 20, '35': 30, '36': 40, '37': 20, '38': 10 }, { pv: 'PV-00270', ref: 'BT02', color: 'PRETO' }),
    ];
    const etiquetas = etiquetasResumoDosItens(resolverSelecao(duas, { ops: ['OP-2026-06293', 'OP-2026-06294'] }));
    expect(etiquetas.map((l) => l.op)).toEqual(['06293', '06294']);
    expect(etiquetas[1]).toMatchObject({ ref: 'BT02', cor: 'PRETO', pv: 'PV-00270', pares: 240, qr: 'SQ:TALAO:OP-2026-06294:T01' });
    expect(etiquetas[1].grade).toEqual({ '34': 40, '35': 60, '36': 80, '37': 40, '38': 20 });
    const doc = await gerarPdfResumoElgin(etiquetas);
    expect(doc.getNumberOfPages()).toBe(1);
    const { width, height } = doc.internal.pageSize;
    expect(Math.round(width)).toBe(ETIQUETA_RESUMO_PAGINA_MM.largura);
    expect(Math.round(height)).toBe(ETIQUETA_RESUMO_PAGINA_MM.altura);
    const tres = etiquetasResumoDosItens(resolverSelecao(
      [...duas, op('06295', 1, { '36': 120 }, { pv: 'PV-00271', ref: 'NL01', color: 'OFF WHITE' })],
      { ops: ['OP-2026-06293', 'OP-2026-06294', 'OP-2026-06295'] },
    ));
    expect(tres).toHaveLength(3);
    expect((await gerarPdfResumoElgin(tres)).getNumberOfPages()).toBe(2);
    const infantil = etiquetasResumoDosItens(resolverSelecao([op('06226', 2, GRADE_10)], { ops: ['OP-2026-06226'] }));
    expect(infantil).toHaveLength(1);
    expect(Object.keys(infantil[0].grade)).toHaveLength(10);
    const docI = await gerarPdfResumoElgin(infantil);
    expect(docI.getNumberOfPages()).toBe(1);
    await expect(gerarPdfResumoElgin([])).rejects.toThrow();
  });

  it('formato Elgin: não existe na janela A4, conta OPs e o arquivo tem nome claro', () => {
    expect(lerFormato('elgin')).toBe('folhas');
    expect(formatoA4('elgin')).toBe('folhas');
    expect(formatoA4('resumo')).toBe('resumo');
    const f = folhasPorFormato(itens);
    expect(f.elgin).toBe(1);
    expect(f.elgin).toBe(etiquetasResumoDosItens(itens).length);
    expect(f.ambos).toBe(f.folhas + f.resumo);
    expect(folhasPorFormato(resolverSelecao([op06293(), op('06294', 2)], { ops: ['OP-2026-06293', 'OP-2026-06294'] })).elgin).toBe(2);
    expect(FORMATOS.find((x) => x.id === 'elgin')?.detalhe).toBe('1 etiqueta 50 × 30 mm por ficha (OP), com QR');
    expect(FORMATOS.filter((x) => x.id !== 'elgin').map((x) => x.label)).toEqual([
      'Folha de cada talão', 'Resumo do lote', 'Resumo + folhas',
    ]);
    expect(nomeArquivoResumoElgin(itens)).toBe('resumo-elgin-OP-06288.pdf');
    expect(nomeArquivoResumoElgin(itens.slice(0, 1))).toBe('resumo-elgin-OP-06288.pdf');
    expect(nomeArquivoResumoElgin(resolverSelecao([op06293(), op('06294', 1)], { ops: ['OP-2026-06293', 'OP-2026-06294'] })))
      .toBe('resumo-elgin-OP-06293_06294.pdf');
  });
});
