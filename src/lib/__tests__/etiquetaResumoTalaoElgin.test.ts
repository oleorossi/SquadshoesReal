import { describe, expect, it } from 'vitest';
import type { TalaoOp } from '@/lib/taloes';
import { resolverSelecao } from '@/lib/taloesImpressao';
import { FORMATOS, folhasPorFormato, formatoA4, lerFormato } from '@/lib/taloesResumo';
import { fitStandardText } from '@/lib/standardTextLabels';
import {
  ETIQUETA_RESUMO_PAGINA_MM, FONTE_GRADE_MIN_PT, LAYOUT_RESUMO_ELGIN, QR_PONTOS_MIN, QR_QUIET_MODULOS,
  colunasGrade, etiquetasResumoDosItens, gerarPdfResumoElgin, matrizQr, medidasQr, moduloQrMm,
  nomeArquivoResumoElgin, planejarEtiquetasElgin,
} from '@/lib/etiquetaResumoTalaoElgin';

const STAGES = ['Corte Cabedal', 'Montagem'].map((name, i) => ({ name, order: i + 1, total: 0, processed: 0 }));

/** Grade de 1 ficha: 34:1 35:2 36:2 37:3 38:2 39:2 = 12 pares. */
const CURVA_12 = { '34': 1, '35': 2, '36': 2, '37': 3, '38': 2, '39': 2 };

function vezes(grade: Record<string, number>, n: number): Record<string, number> {
  return Object.fromEntries(Object.entries(grade).map(([k, v]) => [k, v * n]));
}

/** OP com a curva de 1 ficha e talões de 10 fichas (120 pares). */
function opFicha(num: string, fichas: number, extra: Partial<TalaoOp> = {}): TalaoOp {
  const porTalao = 10;
  const nLots = Math.ceil(fichas / porTalao);
  const lots = Array.from({ length: nLots }, (_, i) => {
    const n = Math.min(porTalao, fichas - i * porTalao);
    return {
      id: `${num}-${i + 1}`, n: i + 1, quantity: n * 12, grade: vezes(CURVA_12, n),
      status: 'open', sector: null, done: {},
    };
  });
  return {
    order_id: num, op: `OP-2026-${num}`, pv: 'PV-00269', pedido_cliente: null, client: 'LOJA',
    ref: 'NL02', color: 'PRATA', quantity: fichas * 12, grade: { ...CURVA_12 },
    status: 'em_producao', billing_week: null, deadline: null, motor_position: null, wait_reason: null,
    stages: STAGES as never, lots, ...extra,
  };
}

describe('resumo na Elgin: 1 etiqueta por ficha (grade de 12)', () => {
  const op06293 = opFicha('06293', 30);

  it('OP 06293: 30 grades 34:1 35:2 36:2 37:3 38:2 39:2, QR do talão da ficha', () => {
    const itens = resolverSelecao([op06293], { ops: ['OP-2026-06293'] });
    const e = etiquetasResumoDosItens(itens);
    expect(e).toHaveLength(30);
    expect(e[0]).toMatchObject({
      op: '06293', ficha: 1, fichas: 30, ref: 'NL02', cor: 'PRATA', pv: 'PV-00269', pares: 12,
      qr: 'SQ:TALAO:OP-2026-06293:T01',
    });
    expect(e[0].grade).toEqual(CURVA_12);
    expect(e[9].ficha).toBe(10);
    expect(e[9].qr).toBe('SQ:TALAO:OP-2026-06293:T01');
    expect(e[10]).toMatchObject({ ficha: 11, qr: 'SQ:TALAO:OP-2026-06293:T02' });
    expect(e[29]).toMatchObject({ ficha: 30, qr: 'SQ:TALAO:OP-2026-06293:T03' });
    const soT02 = resolverSelecao([op06293], { taloes: ['06293-T02'] });
    const meio = etiquetasResumoDosItens(soT02);
    expect(meio.map((l) => l.ficha)).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
    expect(new Set(meio.map((l) => l.qr))).toEqual(new Set(['SQ:TALAO:OP-2026-06293:T02']));
  });

  it('OP sem grade de ficha fica de fora, com aviso, e não mistura com a que tem', () => {
    const sem: TalaoOp = {
      ...opFicha('09999', 10, { pv: 'PV-00001', ref: 'XX', color: 'PRETO', quantity: 120, grade: {} }),
      lots: [{ id: '09999-1', n: 1, quantity: 120, grade: {}, status: 'open', sector: null, done: {} }],
    };
    const plano = planejarEtiquetasElgin(resolverSelecao([op06293, sem], { ops: ['OP-2026-06293', 'OP-2026-09999'] }));
    expect(plano.etiquetas.every((l) => l.op === '06293')).toBe(true);
    expect(plano.etiquetas).toHaveLength(30);
    expect(plano.avisos).toHaveLength(1);
    expect(plano.avisos[0].texto).toContain('OP 09999');
    expect(plano.avisos[0].texto).toContain('não tem grade de ficha');
  });

  it('o QR vira quadrados com módulo de no mínimo 0,5 mm (4 pontos) e zona quieta de 2 módulos', async () => {
    const qr = await matrizQr('SQ:TALAO:OP-2026-06293:T01');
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
    const qtd = fitStandardText(doc, '3', { maxWidthMm: cada - LAYOUT_RESUMO_ELGIN.folgaCelula, idealFontPt: 10, minFontPt: FONTE_GRADE_MIN_PT, fontStyle: 'bold' });
    const tot = fitStandardText(doc, '12', { maxWidthMm: total - LAYOUT_RESUMO_ELGIN.folgaCelula, idealFontPt: 11, minFontPt: 7, fontStyle: 'bold' });
    expect(num.truncated).toBe(false);
    expect(qtd.truncated).toBe(false);
    expect(tot.truncated).toBe(false);
    expect(num.fontSizePt).toBeGreaterThanOrEqual(FONTE_GRADE_MIN_PT);
  });

  it('PDF 106 × 30 mm com 2 etiquetas por linha (30 fichas → 15 páginas)', async () => {
    const etiquetas = etiquetasResumoDosItens(resolverSelecao([op06293], { ops: ['OP-2026-06293'] }));
    const doc = await gerarPdfResumoElgin(etiquetas);
    expect(doc.getNumberOfPages()).toBe(15);
    const { width, height } = doc.internal.pageSize;
    expect(Math.round(width)).toBe(ETIQUETA_RESUMO_PAGINA_MM.largura);
    expect(Math.round(height)).toBe(ETIQUETA_RESUMO_PAGINA_MM.altura);
    const duas = etiquetasResumoDosItens(resolverSelecao(
      [opFicha('06293', 30), opFicha('06294', 2, { pv: 'PV-00270', ref: 'BT02', color: 'PRETO' })],
      { ops: ['OP-2026-06293', 'OP-2026-06294'] },
    ));
    expect(duas[0].op).toBe('06293');
    expect(duas[30].op).toBe('06294');
    expect(duas[30].ficha).toBe(1);
    expect((await gerarPdfResumoElgin(duas)).getNumberOfPages()).toBe(16);
    await expect(gerarPdfResumoElgin([])).rejects.toThrow();
  });

  it('o contador é o número de fichas e o subtítulo nomeia a grade de 12 pares', () => {
    const itens = resolverSelecao([op06293], { ops: ['OP-2026-06293'] });
    expect(lerFormato('elgin')).toBe('folhas');
    expect(formatoA4('elgin')).toBe('folhas');
    expect(folhasPorFormato(itens).elgin).toBe(30);
    expect(folhasPorFormato(itens).ambos).toBe(folhasPorFormato(itens).folhas + folhasPorFormato(itens).resumo);
    expect(FORMATOS.find((x) => x.id === 'elgin')?.detalhe).toBe('1 etiqueta 50 × 30 mm por ficha (grade de 12 pares), com QR');
    expect(FORMATOS.filter((x) => x.id !== 'elgin').map((x) => x.label)).toEqual([
      'Folha de cada talão', 'Resumo do lote', 'Resumo + folhas',
    ]);
    expect(nomeArquivoResumoElgin(itens)).toBe('resumo-elgin-OP-06293.pdf');
  });
});
