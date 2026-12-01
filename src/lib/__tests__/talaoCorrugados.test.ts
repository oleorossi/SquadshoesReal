import { describe, expect, it } from 'vitest';
import {
  cartoesA4, corrugadoDaOp, corrugadosDoTalao, folhasDeCartoes, opTemPalmilha, rotuloCorrugado, setoresCartaoA4,
} from '../talaoCorrugados';
import { etiquetasDoTalao, gerarPdfEtiquetasTalao, nomeArquivoPdfTalao, paresDeEtiquetas } from '../etiquetaTalaoElgin';
import type { Talao, TalaoOp } from '../taloes';

const stages = (names: string[]) => names.map((name, order) => ({ name, order, status: null, processed: 0, total: 0 }));
const talao = (n: number, grade: Record<string, number>): Talao => ({
  id: `lot-${n}`, n, quantity: Object.values(grade).reduce((s, v) => s + v, 0), grade, status: 'pending', sector: null, done: {},
});
const op = (over: Partial<TalaoOp> = {}): TalaoOp => ({
  order_id: 'o1', op: 'OP-2026-06199', pv: 'PV-00252', pedido_cliente: null, client: 'Cliente', ref: 'I90', color: 'ROSADO',
  quantity: 240, grade: { 34: 20, 35: 20, 36: 40, 37: 60, 38: 40, 39: 40, 40: 20 }, status: 'Em Produção', billing_week: null,
  deadline: null, motor_position: null, wait_reason: null,
  stages: stages(['Palmilha · Fibra', 'Palmilha · Forração', 'Acabamento Palmilha', 'Costura Cabedal', 'Aviamento', 'Montagem']),
  lots: [], ...over,
});

describe('corrugados do talão (1 corrugado = 12/15/18, último menor)', () => {
  it('talão musical de 120 pares → 10 corrugados iguais de 12', () => {
    const c = corrugadosDoTalao({ 34: 10, 35: 10, 36: 20, 37: 30, 38: 20, 39: 20, 40: 10 }, 12);
    expect(c).toHaveLength(10);
    expect(c.every((x) => x.pares === 12 && !x.sobra && x.total === 10)).toBe(true);
    expect(c[0].grade).toEqual({ 34: 1, 35: 1, 36: 2, 37: 3, 38: 2, 39: 2, 40: 1 });
  });

  it('grade irregular preenche em ordem de numeração e o último sai menor (sobra)', () => {
    const c = corrugadosDoTalao({ 34: 7, 35: 9, 36: 11 }, 12);
    expect(c.map((x) => [x.pares, x.sobra])).toEqual([[12, false], [12, false], [3, true]]);
    expect(c[0].grade).toEqual({ 34: 7, 35: 5 });
    expect(c[1].grade).toEqual({ 35: 4, 36: 8 });
    expect(c[2].grade).toEqual({ 36: 3 });
    expect(c.every((x) => x.total === 3)).toBe(true);
  });

  it('soma dos corrugados fecha a grade do talão', () => {
    const g = { 33: 5, 34: 13, 35: 22, 36: 31, 37: 19, 38: 10 };
    const c = corrugadosDoTalao(g, 15);
    const soma: Record<string, number> = {};
    for (const x of c) for (const [k, v] of Object.entries(x.grade)) soma[k] = (soma[k] ?? 0) + v;
    expect(soma).toEqual(Object.fromEntries(Object.entries(g).map(([k, v]) => [k, v])));
  });

  it('talão vazio ou sem corrugado → nada', () => {
    expect(corrugadosDoTalao(null, 12)).toEqual([]);
    expect(corrugadosDoTalao({ 36: 5 }, 0)).toEqual([]);
    expect(corrugadosDoTalao({ 36: 5 }, 12)).toEqual([{ n: 1, total: 1, pares: 5, grade: { 36: 5 }, sobra: true }]);
  });

  it('corrugado vem da OP pela regra da Palmilha (resolveFicha)', () => {
    expect(corrugadoDaOp({ quantity: 240, grade: { 34: 20, 35: 20, 36: 40, 37: 60, 38: 40, 39: 40, 40: 20 } })).toBe(12);
    expect(corrugadoDaOp({ quantity: 90, grade: { 34: 6, 35: 6, 36: 3 } })).toBe(15);
    expect(rotuloCorrugado(3, 10)).toBe('03/10');
  });
});

describe('etiqueta Elgin do talão', () => {
  const o = op();
  const t = talao(3, { 34: 10, 35: 10, 36: 20, 37: 30, 38: 20, 39: 20, 40: 10 });

  it('1 etiqueta por corrugado, todas com o CÓDIGO DO TALÃO', () => {
    const e = etiquetasDoTalao(o, t);
    expect(e).toHaveLength(10);
    expect(new Set(e.map((x) => x.talao))).toEqual(new Set(['06199-T03']));
    expect(e[6]).toMatchObject({ n: 7, total: 10, pares: 12, op: 'OP-2026-06199', pv: 'PV-00252', ref: 'I90', cor: 'ROSADO' });
  });

  it('PDF: páginas 106 × 30 mm, 2 corrugados por página, texto vetorial com o código do talão e sem código de barras', async () => {
    const e = etiquetasDoTalao(o, t);
    expect(paresDeEtiquetas(e)).toHaveLength(5);
    const doc = await gerarPdfEtiquetasTalao(e, { compress: false });
    expect(doc.getNumberOfPages()).toBe(5);
    for (let n = 1; n <= doc.getNumberOfPages(); n++) {
      const box = doc.getPageInfo(n).pageContext.mediaBox;
      expect((box.topRightX - box.bottomLeftX) * 25.4 / 72).toBeCloseTo(106, 1);
      expect((box.topRightY - box.bottomLeftY) * 25.4 / 72).toBeCloseTo(30, 1);
    }
    const bruto = doc.output();
    expect(bruto).toContain('06199-T03');
    expect(bruto).toContain('CORRUGADO 07/10');
    expect(bruto).not.toMatch(/PM-\d/);
    expect(bruto).not.toMatch(/\/Subtype\s*\/Image/);
    expect(nomeArquivoPdfTalao('06199-T03')).toBe('etiquetas-06199-T03.pdf');
  });

  it('ímpar: a última página sai só com a etiqueta da esquerda e marca SOBRA', async () => {
    const e = etiquetasDoTalao(o, talao(1, { 34: 7, 35: 9, 36: 11 }));
    const pares = paresDeEtiquetas(e);
    expect(pares).toHaveLength(2);
    expect(pares[1][1]).toBeNull();
    const doc = await gerarPdfEtiquetasTalao(e, { compress: false });
    expect(doc.getNumberOfPages()).toBe(2);
    expect(doc.output()).toContain('CORRUGADO 03/03 SOBRA');
  });

  it('sem corrugado não gera PDF', async () => {
    await expect(gerarPdfEtiquetasTalao([])).rejects.toThrow('Nenhum corrugado');
  });
});

describe('cartão A4 do talão (Costura Cabedal e Aviamento)', () => {
  it('1 cartão por talão × setor da rota, 6 por folha', () => {
    const o = op();
    const lots = [1, 2, 3, 4].map((n) => talao(n, { 36: 60, 37: 60 }));
    expect(setoresCartaoA4(o)).toEqual(['Costura Cabedal', 'Aviamento']);
    const c = cartoesA4(lots.map((l) => ({ op: o, talao: l })));
    expect(c).toHaveLength(8);
    expect(c[0]).toMatchObject({ codigo: '06199-T01', setor: 'Costura Cabedal', destino: 'Aviamento' });
    expect(c[1]).toMatchObject({ codigo: '06199-T01', setor: 'Aviamento', destino: 'Colagem' });
    expect(folhasDeCartoes(c).map((f) => f.length)).toEqual([6, 2]);
  });

  it('OP sem Costura Cabedal leva só o cartão do Aviamento; sem nenhum, nenhum cartão', () => {
    expect(setoresCartaoA4(op({ stages: stages(['Palmilha · Fibra', 'Aviamento']) }))).toEqual(['Aviamento']);
    expect(setoresCartaoA4(op({ stages: stages(['Palmilha · Fibra', 'Montagem']) }))).toEqual([]);
    expect(opTemPalmilha(op({ stages: stages(['Corte Cabedal', 'Montagem']) }))).toBe(false);
    expect(opTemPalmilha(op())).toBe(true);
  });
});
