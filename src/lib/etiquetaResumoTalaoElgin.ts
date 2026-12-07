/**
 * Resumo do lote em ETIQUETA para a térmica Elgin L42 Pro: 1 etiqueta 50 × 30 mm por talão,
 * com OP, talão, referência/cor, grade e pares e o QR para lançar na Gestão.
 *
 * Usa a mesma mídia que já imprime bem na L42 Pro (padrão das etiquetas do talão e do fardo):
 * página 106 × 30 mm com 2 etiquetas 50 × 30 mm e vão de 6 mm, arte segura de 48 × 28 mm,
 * PDF vetorial. O QR é desenhado em vetor (quadrados), com módulo múltiplo de 1/8 mm (1 ponto
 * da cabeça de 203 dpi) para a térmica não borrar. Só lê; nada é gravado.
 */
import {
  STANDARD_TEXT_LABEL_ART_WIDTH_MM as ART_W,
  STANDARD_TEXT_LABEL_COLUMN_GAP_MM as GAP,
  STANDARD_TEXT_LABEL_PAGE_HEIGHT_MM as PAGE_H,
  STANDARD_TEXT_LABEL_PAGE_WIDTH_MM as PAGE_W,
  STANDARD_TEXT_LABEL_SAFE_INSET_MM as INSET,
  STANDARD_TEXT_LABEL_WIDTH_MM as LABEL_W,
} from '@/lib/standardTextLabels';
import { codigoTalao, qrTalao, sortSizes, type Grade } from '@/lib/taloes';
import type { TalaoParaImprimir } from '@/lib/taloesImpressao';
import { paresDeEtiquetas, texto } from '@/lib/etiquetaTalaoElgin';

export const ETIQUETA_RESUMO_PAGINA_MM = { largura: PAGE_W, altura: PAGE_H } as const;

export interface EtiquetaResumoElgin {
  /** Código do talão (06288-T01). */
  talao: string;
  /** Final da OP (06288). */
  op: string;
  pv: string;
  n: number;
  total: number;
  pares: number;
  grade: Grade;
  ref: string;
  cor: string;
  /** Texto do QR (o mesmo do talão e do resumo A4). */
  qr: string;
}

export function etiquetasResumoDosItens(itens: readonly TalaoParaImprimir[]): EtiquetaResumoElgin[] {
  return itens.map(({ op, talao }) => ({
    talao: codigoTalao(op.op, talao.n),
    op: op.op.replace(/^OP-\d{4}-/, ''),
    pv: op.pv,
    n: talao.n,
    total: op.lots.length,
    pares: talao.quantity,
    grade: Object.fromEntries(Object.entries(talao.grade ?? {}).filter(([k]) => !k.startsWith('_'))),
    ref: op.ref ?? '',
    cor: op.color ?? '',
    qr: qrTalao(op.op, talao.n),
  }));
}

/** Medidas da arte (mm, a partir do canto da arte segura 48 × 28). */
export const LAYOUT_RESUMO_ELGIN = {
  faixa: 4.2,
  qrX: 0.2,
  qrY: 5.2,
  qrMax: 19.2,
  colX: 20.6,
  colW: ART_W - 20.6,
  codigoY: 4.9,
  refCorY: 10.9,
  tabelaY: 15.2,
  tabelaH1: 3.0,
  tabelaH2: 4.6,
  colunaTotal: 6.4,
  /** Com mais de 8 numerações a coluna do total estreita para dar espaço às numerações. */
  colunaTotalApertada: 5.2,
  rodapeY: 23.6,
} as const;

/** Largura da coluna do total e das numerações (mm) para `n` numerações. */
export function colunasGrade(n: number): { total: number; cada: number } {
  const total = n > 8 ? LAYOUT_RESUMO_ELGIN.colunaTotalApertada : LAYOUT_RESUMO_ELGIN.colunaTotal;
  return { total, cada: n ? (LAYOUT_RESUMO_ELGIN.colW - total) / n : 0 };
}

/** Módulos do QR e posição dos quadrados pretos, lidos do SVG do qrcode.react (nível M, sem margem). */
export async function matrizQr(valor: string): Promise<{ n: number; runs: Array<[number, number, number]> }> {
  const [{ renderToStaticMarkup }, { createElement }, { QRCodeSVG }] = await Promise.all([
    import('react-dom/server'), import('react'), import('qrcode.react'),
  ]);
  const svg = renderToStaticMarkup(createElement(QRCodeSVG, { value: valor, level: 'M', marginSize: 0, size: 100 }));
  const n = Number(/viewBox="0 0 (\d+) \d+"/.exec(svg)?.[1] ?? 0);
  // O 2º <path> é o preto: segmentos "M x y h w v1 H x z" (às vezes "M x,y h w v1 H x z").
  const preto = /d="([^"]+)"/.exec(svg.split('<path')[2] ?? '')?.[1] ?? '';
  const runs: Array<[number, number, number]> = [];
  for (const m of preto.matchAll(/M(\d+)[ ,](\d+)\s*h(\d+)v1/g)) runs.push([Number(m[1]), Number(m[2]), Number(m[3])]);
  if (!n || !runs.length) throw new Error('Não foi possível montar o QR do talão.');
  return { n, runs };
}

/** Lado do módulo em mm: múltiplo de 1/8 mm (1 ponto de 203 dpi) que cabe em `max`. */
export function moduloQrMm(modulos: number, max: number = LAYOUT_RESUMO_ELGIN.qrMax): number {
  const pontos = Math.max(3, Math.floor((max * 8) / Math.max(1, modulos)));
  return pontos / 8;
}

type PdfDoc = import('jspdf').jsPDF;

function desenharEtiquetaResumo(doc: PdfDoc, l: EtiquetaResumoElgin, qr: { n: number; runs: Array<[number, number, number]> }, x0: number, y0: number): void {
  const L = LAYOUT_RESUMO_ELGIN;
  doc.setDrawColor(0, 0, 0);
  doc.setFillColor(0, 0, 0);
  // Faixa preta: OP à esquerda, talão n/total à direita.
  doc.rect(x0, y0, ART_W, L.faixa, 'F');
  doc.setTextColor(255, 255, 255);
  texto(doc, `OP ${l.op}`, x0 + 0.8, y0 + 0.65, 22, 8, 6, 'bold', 'left');
  texto(doc, `TALÃO ${l.n}/${l.total}`, x0 + 22, y0 + 0.65, ART_W - 22.8, 8, 5.5, 'bold', 'right');
  doc.setTextColor(0, 0, 0);
  // QR para lançar (vetor; módulo em pontos inteiros).
  // O jsPDF reaproveita a cor do último texto (branco da faixa) nas formas: refaz o preto.
  doc.setFillColor(0, 0, 0);
  const m = moduloQrMm(qr.n);
  for (const [cx, cy, w] of qr.runs) doc.rect(x0 + L.qrX + cx * m, y0 + L.qrY + cy * m, w * m, m, 'F');
  // Coluna da direita: código, referência/cor, grade, pares.
  texto(doc, l.talao, x0 + L.colX, y0 + L.codigoY, L.colW - 0.6, 15, 10, 'bold', 'left');
  texto(doc, [l.ref, l.cor].filter(Boolean).join(' · '), x0 + L.colX, y0 + L.refCorY, L.colW, 9, 6, 'bold', 'left');
  const sizes = sortSizes(Object.keys(l.grade));
  const { total: colTotal, cada: cw } = colunasGrade(sizes.length);
  const larguraSizes = L.colW - colTotal;
  doc.setLineWidth(0.2);
  const gy = y0 + L.tabelaY;
  sizes.forEach((s, i) => {
    const x = x0 + L.colX + i * cw;
    doc.rect(x, gy, cw, L.tabelaH1, 'S');
    doc.rect(x, gy + L.tabelaH1, cw, L.tabelaH2, 'S');
    texto(doc, s, x, gy + 0.6, cw, 6, 4, 'normal');
    texto(doc, String(l.grade[s] ?? 0), x, gy + L.tabelaH1 + 1.0, cw, 9, 4.5, 'bold');
  });
  const tx = x0 + L.colX + larguraSizes;
  doc.setFillColor(0, 0, 0);
  doc.rect(tx, gy, colTotal, L.tabelaH1 + L.tabelaH2, 'F');
  doc.setTextColor(255, 255, 255);
  texto(doc, 'T', tx, gy + 0.6, colTotal, 6, 4, 'bold');
  texto(doc, String(l.pares), tx, gy + L.tabelaH1 + 0.9, colTotal, 9, 5, 'bold');
  doc.setTextColor(0, 0, 0);
  texto(doc, `${l.pares} pares · ${l.pv}`, x0 + L.colX, y0 + L.rodapeY, L.colW, 7, 5, 'normal', 'left');
}

/** PDF vetorial 106 × 30 mm: talão k à esquerda, k+1 à direita; 1 página por avanço da bobina. */
export async function gerarPdfResumoElgin(labels: readonly EtiquetaResumoElgin[], opts: { compress?: boolean } = {}): Promise<PdfDoc> {
  if (!labels.length) throw new Error('Nenhum talão para gerar.');
  const [{ jsPDF }, ...qrs] = await Promise.all([import('jspdf'), ...labels.map((l) => matrizQr(l.qr))]);
  const doc = new jsPDF({ unit: 'mm', format: [PAGE_W, PAGE_H], orientation: 'landscape', compress: opts.compress ?? true });
  doc.setProperties({
    title: `Resumo do lote (Elgin) · ${labels[0].talao}${labels.length > 1 ? ' …' : ''} · 106 × 30 mm`,
    subject: 'Etiqueta por talão com QR para lançar (2 × 50 × 30 mm)',
    creator: 'Squad Shoes',
  });
  const idx = new Map(labels.map((l, i) => [l, i]));
  paresDeEtiquetas(labels).forEach(([esq, dir], i) => {
    if (i > 0) doc.addPage([PAGE_W, PAGE_H], 'landscape');
    desenharEtiquetaResumo(doc, esq, qrs[idx.get(esq)!], INSET, INSET);
    if (dir) desenharEtiquetaResumo(doc, dir, qrs[idx.get(dir)!], LABEL_W + GAP + INSET, INSET);
  });
  return doc;
}

export function nomeArquivoResumoElgin(itens: readonly TalaoParaImprimir[]): string {
  const ops = [...new Set(itens.map((i) => i.op.op.replace(/^OP-\d{4}-/, '')))];
  const alvo = itens.length === 1 ? itens[0].codigo : `OP-${ops.join('_')}`;
  return `resumo-elgin-${alvo.replace(/[^\w.-]+/g, '_')}.pdf`.slice(0, 120);
}
