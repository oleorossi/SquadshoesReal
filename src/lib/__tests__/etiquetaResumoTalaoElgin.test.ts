import { describe, expect, it } from 'vitest';
import type { TalaoOp } from '@/lib/taloes';
import { resolverSelecao } from '@/lib/taloesImpressao';
import { folhasPorFormato, formatoA4, lerFormato } from '@/lib/taloesResumo';
import {
  ETIQUETA_RESUMO_PAGINA_MM, LAYOUT_RESUMO_ELGIN, etiquetasResumoDosItens, gerarPdfResumoElgin, matrizQr, moduloQrMm, nomeArquivoResumoElgin,
} from '@/lib/etiquetaResumoTalaoElgin';

const STAGES = ['Corte Cabedal', 'Montagem'].map((name, i) => ({ name, order: i + 1, total: 0, processed: 0 }));
const op = (num: string, nLots: number): TalaoOp => ({
  order_id: num, op: `OP-2026-${num}`, pv: 'PV-00268', pedido_cliente: '308275', client: 'LNG 10', ref: 'NL01', color: 'CHAMPAGNE',
  quantity: nLots * 120, grade: { '34': 10, '35': 20 }, status: 'em_producao', billing_week: null, deadline: '2026-12-07',
  motor_position: null, wait_reason: null, stages: STAGES as never,
  lots: Array.from({ length: nLots }, (_, i) => ({
    id: `${num}-${i + 1}`, n: i + 1, quantity: 120, grade: { '34': 40, '35': 40, '36': 40 }, status: 'open', sector: null, done: {},
  })),
});

describe('resumo do lote na Elgin (etiqueta 50 × 30 mm)', () => {
  const itens = resolverSelecao([op('06288', 3)], { ops: ['OP-2026-06288'] });

  it('uma etiqueta por talão com OP, talão, ref/cor, grade, pares e o QR do talão', () => {
    const e = etiquetasResumoDosItens(itens);
    expect(e).toHaveLength(3);
    expect(e[0]).toMatchObject({ talao: '06288-T01', op: '06288', n: 1, total: 3, pares: 120, ref: 'NL01', cor: 'CHAMPAGNE', qr: 'SQ:TALAO:OP-2026-06288:T01' });
    expect(e[2].grade).toEqual({ '34': 40, '35': 40, '36': 40 });
  });

  it('o QR vira quadrados com módulo em pontos inteiros (1/8 mm) e cabe no espaço', async () => {
    const qr = await matrizQr('SQ:TALAO:OP-2026-06288:T01');
    expect(qr.n).toBeGreaterThanOrEqual(21);
    expect(qr.runs.length).toBeGreaterThan(40);
    const m = moduloQrMm(qr.n);
    expect((m * 8) % 1).toBe(0);
    expect(m * qr.n).toBeLessThanOrEqual(LAYOUT_RESUMO_ELGIN.qrMax);
    expect(m).toBeGreaterThanOrEqual(0.6); // lê no celular e no bipador
  });

  it('PDF 106 × 30 mm: 2 etiquetas por avanço (3 talões → 2 páginas)', async () => {
    const doc = await gerarPdfResumoElgin(etiquetasResumoDosItens(itens));
    expect(doc.getNumberOfPages()).toBe(2);
    const { width, height } = doc.internal.pageSize;
    expect(Math.round(width)).toBe(ETIQUETA_RESUMO_PAGINA_MM.largura);
    expect(Math.round(height)).toBe(ETIQUETA_RESUMO_PAGINA_MM.altura);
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
