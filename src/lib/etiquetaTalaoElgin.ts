/**
 * Etiqueta da Palmilha por corrugado — modelo só-talão, em PDF.
 *
 * Mesmo padrão físico que já imprime bem na L42 Pro pelo driver (Etiquetas
 * padronizadas, `standardTextLabels`): página 106 × 30 mm com 2 etiquetas
 * 50 × 30 mm e vão de 6 mm, arte segura de 48 × 28 mm, PDF vetorial
 * (Helvetica). Abre no Pré-visualização do Mac e no iPhone/iPad e imprime no
 * diálogo normal com escala 100%.
 *
 * O código impresso é o do TALÃO (06199-T03). O nº do corrugado ("03/10") é só
 * texto: sem código próprio, sem código de barras, sem registro no banco.
 */
import {
  STANDARD_TEXT_LABEL_ART_HEIGHT_MM as ART_H,
  STANDARD_TEXT_LABEL_ART_WIDTH_MM as ART_W,
  STANDARD_TEXT_LABEL_COLUMN_GAP_MM as GAP,
  STANDARD_TEXT_LABEL_PAGE_HEIGHT_MM as PAGE_H,
  STANDARD_TEXT_LABEL_PAGE_WIDTH_MM as PAGE_W,
  STANDARD_TEXT_LABEL_SAFE_INSET_MM as INSET,
  STANDARD_TEXT_LABEL_WIDTH_MM as LABEL_W,
  fitStandardText,
} from '@/lib/standardTextLabels';
import { codigoTalao, sortSizes, type Grade, type Talao, type TalaoOp } from '@/lib/taloes';
import { corrugadosDoTalaoDaOp, rotuloCorrugado } from '@/lib/talaoCorrugados';

/** Tamanho da página do PDF (o mesmo a escolher no diálogo de impressão). */
export const ETIQUETA_TALAO_PAGINA_MM = { largura: PAGE_W, altura: PAGE_H } as const;

export interface EtiquetaTalaoCorrugado {
  /** Código do talão (06199-T03) — o único código da etiqueta. */
  talao: string;
  /** Corrugado n de total dentro do talão (texto). */
  n: number;
  total: number;
  pares: number;
  sobra: boolean;
  grade: Grade;
  op: string;
  pv: string;
  ref: string;
  cor: string;
}

export function etiquetasDoTalao(op: TalaoOp, talao: Talao): EtiquetaTalaoCorrugado[] {
  const codigo = codigoTalao(op.op, talao.n);
  return corrugadosDoTalaoDaOp(op, talao).map((c) => ({
    talao: codigo,
    n: c.n,
    total: c.total,
    pares: c.pares,
    sobra: c.sobra,
    grade: c.grade,
    op: op.op,
    pv: op.pv,
    ref: op.ref ?? '',
    cor: op.color ?? '',
  }));
}

/** Pares de etiquetas por avanço (esquerda/direita). Ímpar → a última direita fica em branco. */
export function paresDeEtiquetas<T>(labels: readonly T[]): Array<[T, T | null]> {
  const out: Array<[T, T | null]> = [];
  for (let i = 0; i < labels.length; i += 2) out.push([labels[i], labels[i + 1] ?? null]);
  return out;
}

type PdfDoc = import('jspdf').jsPDF;

export function texto(
  doc: PdfDoc, valor: string, x: number, y: number, largura: number,
  ideal: number, minimo: number, estilo: 'bold' | 'normal', align: 'left' | 'center' | 'right' = 'center',
): void {
  const fit = fitStandardText(doc, valor, { maxWidthMm: largura, idealFontPt: ideal, minFontPt: minimo, fontStyle: estilo });
  if (!fit.text) return;
  const ax = align === 'center' ? x + largura / 2 : align === 'right' ? x + largura : x;
  doc.text(fit.text, ax, y, { align, baseline: 'top' });
}

/** Desenha UMA etiqueta 50×30 com a arte segura começando em (x0, y0). */
export function desenharEtiqueta(doc: PdfDoc, l: EtiquetaTalaoCorrugado, x0: number, y0: number): void {
  const w = ART_W;
  doc.setDrawColor(0, 0, 0);
  doc.setFillColor(0, 0, 0);
  // Faixa preta: setor + corrugado (texto).
  doc.rect(x0, y0, w, 4.4, 'F');
  doc.setTextColor(255, 255, 255);
  texto(doc, 'PALMILHA', x0 + 0.8, y0 + 0.75, 16, 7.5, 6, 'bold', 'left');
  texto(doc, `CORRUGADO ${rotuloCorrugado(l.n, l.total)}${l.sobra ? ' SOBRA' : ''}`, x0 + 16, y0 + 0.75, w - 16.8, 7.5, 5.5, 'bold', 'right');
  doc.setTextColor(0, 0, 0);
  // Código do talão (o único código da etiqueta).
  texto(doc, l.talao, x0, y0 + 5.0, w, 24, 14, 'bold');
  texto(doc, [l.ref, l.cor].filter(Boolean).join(' · '), x0, y0 + 13.4, w, 8.5, 6, 'bold');
  texto(doc, [l.pv, l.op].filter(Boolean).join(' · '), x0, y0 + 16.6, w, 7.5, 6, 'normal');
  // Grade do corrugado + total.
  const sizes = sortSizes(Object.keys(l.grade));
  const cols = [...sizes, 'T'];
  const vals = [...sizes.map((s) => String(l.grade[s] ?? 0)), String(l.pares)];
  const cw = w / Math.max(1, cols.length);
  const gy = y0 + 20.0;
  const h1 = 3.0;
  const h2 = 4.6;
  doc.setLineWidth(0.2);
  cols.forEach((c, i) => {
    const x = x0 + i * cw;
    const tot = c === 'T';
    if (tot) doc.rect(x, gy, cw, h1 + h2, 'F');
    else { doc.rect(x, gy, cw, h1, 'S'); doc.rect(x, gy + h1, cw, h2, 'S'); }
    doc.setTextColor(tot ? 255 : 0, tot ? 255 : 0, tot ? 255 : 0);
    texto(doc, c, x, gy + 0.55, cw, 6.5, 4.5, tot ? 'bold' : 'normal');
    texto(doc, vals[i], x, gy + h1 + 0.6, cw, 10, 6, 'bold');
  });
  doc.setTextColor(0, 0, 0);
}

/** PDF vetorial 106 × 30 mm: corrugado k à esquerda, k+1 à direita; 1 página por avanço. */
export async function gerarPdfEtiquetasTalao(
  labels: readonly EtiquetaTalaoCorrugado[],
  opts: { compress?: boolean } = {},
): Promise<PdfDoc> {
  if (!labels.length) throw new Error('Nenhum corrugado para gerar.');
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: [PAGE_W, PAGE_H], orientation: 'landscape', compress: opts.compress ?? true });
  doc.setProperties({
    title: `Etiquetas da Palmilha · ${labels[0].talao}${labels.length > 1 ? ' …' : ''} · 106 × 30 mm`,
    subject: 'Etiqueta por corrugado com o código do talão (2 × 50 × 30 mm)',
    creator: 'Squad Shoes',
  });
  paresDeEtiquetas(labels).forEach(([esq, dir], i) => {
    if (i > 0) doc.addPage([PAGE_W, PAGE_H], 'landscape');
    desenharEtiqueta(doc, esq, INSET, INSET);
    if (dir) desenharEtiqueta(doc, dir, LABEL_W + GAP + INSET, INSET);
  });
  return doc;
}

export function nomeArquivoPdfTalao(alvo: string): string {
  const slug = String(alvo || 'talao').trim().replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'talao';
  return `etiquetas-${slug}.pdf`;
}

/** Altura útil da arte (mm) — a arte não passa daqui. */
export const ETIQUETA_TALAO_ARTE_MM = { largura: ART_W, altura: ART_H } as const;
