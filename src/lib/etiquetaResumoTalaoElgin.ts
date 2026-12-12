/**
 * Etiqueta da ficha para a Elgin L42 Pro: 1 etiqueta 50 × 30 mm por grade
 * (12 pares, ou 15/18 quando a ficha do pedido é essa). Cabeçalho
 * "OP 06293 · Ficha 1/30", referência/cor, PV, a composição da grade e o QR
 * do talão a que ela pertence. A curva vem de `resolveFicha`; sem curva exata,
 * a OP fica de fora.
 *
 * Usa a mesma mídia que já imprime bem na L42 Pro (padrão das etiquetas do talão e do fardo):
 * página 106 × 30 mm com 2 etiquetas 50 × 30 mm e vão de 6 mm, arte segura de 48 × 28 mm,
 * PDF vetorial. O QR fica à esquerda, menor, com módulo mínimo de 0,5 mm (4 pontos a 203 dpi)
 * e zona quieta de 2 módulos; a grade usa a largura inteira embaixo, para 9–10 numerações
 * (infantil) caberem com no mínimo 6,5 pt, sem cortar. Só lê; nada é gravado.
 */
import {
  STANDARD_TEXT_LABEL_ART_WIDTH_MM as ART_W,
  STANDARD_TEXT_LABEL_COLUMN_GAP_MM as GAP,
  STANDARD_TEXT_LABEL_PAGE_HEIGHT_MM as PAGE_H,
  STANDARD_TEXT_LABEL_PAGE_WIDTH_MM as PAGE_W,
  STANDARD_TEXT_LABEL_SAFE_INSET_MM as INSET,
  STANDARD_TEXT_LABEL_WIDTH_MM as LABEL_W,
} from '@/lib/standardTextLabels';
import { resolveFicha } from '@/components/production/worksheet/fichaSize';
import { qrTalao, sortSizes, type Grade, type Talao, type TalaoOp } from '@/lib/taloes';
import type { TalaoParaImprimir } from '@/lib/taloesImpressao';
import { paresDeEtiquetas, texto } from '@/lib/etiquetaTalaoElgin';

export const ETIQUETA_RESUMO_PAGINA_MM = { largura: PAGE_W, altura: PAGE_H } as const;

/** Piso do módulo do QR: 4 pontos da cabeça de 203 dpi = 0,5 mm. */
export const QR_PONTOS_MIN = 4;
/** Zona quieta em módulos (mínimo recomendado para leitura no celular). */
export const QR_QUIET_MODULOS = 2;
/** Piso da fonte da grade (pt): o pedido é conseguir ler todas as numerações. */
export const FONTE_GRADE_MIN_PT = 6.5;

export interface EtiquetaResumoElgin {
  /** Final da OP (06293). */
  op: string;
  /** Número desta grade na OP. */
  ficha: number;
  /** Total de grades da OP (pares ÷ pares da grade). */
  fichas: number;
  pv: string;
  /** Pares desta grade (12, 15 ou 18). */
  pares: number;
  grade: Grade;
  ref: string;
  cor: string;
  /** QR do talão desta grade. */
  qr: string;
}

export interface AvisoElgin {
  op: string;
  texto: string;
}

export interface PlanoElgin {
  etiquetas: EtiquetaResumoElgin[];
  avisos: AvisoElgin[];
}

function gradeLimpa(grade: Grade | null | undefined): Grade {
  const out: Grade = {};
  for (const [k, raw] of Object.entries(grade ?? {})) {
    if (k.startsWith('_')) continue;
    const n = Math.trunc(Number(raw) || 0);
    if (n > 0) out[k] = n;
  }
  return out;
}

/** Talão de cada ficha, em ordem. Sem conta exata, todas ficam no primeiro talão. */
function donosDasFichas(op: TalaoOp, corrugado: number, fichas: number): { lots: Array<Talao | null>; mapeou: boolean } {
  const lots = op.lots.slice().sort((a, b) => a.n - b.n);
  const primeiro = lots[0] ?? null;
  const fallback = () => ({ lots: Array.from({ length: fichas }, () => primeiro), mapeou: false });
  const caps: number[] = [];
  for (const lot of lots) {
    const q = Math.trunc(Number(lot.quantity) || 0);
    if (q <= 0 || q % corrugado !== 0) return fallback();
    caps.push(q / corrugado);
  }
  if (caps.reduce((s, n) => s + n, 0) !== fichas) return fallback();
  const out: Talao[] = [];
  lots.forEach((lot, i) => { for (let k = 0; k < caps[i]; k++) out.push(lot); });
  return { lots: out, mapeou: true };
}

/**
 * Uma etiqueta por grade, na ordem OP → talão → ficha.
 * OP sem curva exata de ficha vai para `avisos` e não gera etiqueta.
 */
export function planejarEtiquetasElgin(itens: readonly TalaoParaImprimir[]): PlanoElgin {
  const escolhidos = new Map<string, Set<string>>();
  const ordem: TalaoOp[] = [];
  for (const { op, talao } of itens) {
    let ids = escolhidos.get(op.order_id);
    if (!ids) {
      ids = new Set();
      escolhidos.set(op.order_id, ids);
      ordem.push(op);
    }
    ids.add(talao.id);
  }
  const etiquetas: EtiquetaResumoElgin[] = [];
  const avisos: AvisoElgin[] = [];
  for (const op of ordem) {
    const curva = resolveFicha(Math.trunc(Number(op.quantity) || 0), gradeLimpa(op.grade));
    const opCurta = op.op.replace(/^OP-\d{4}-/, '');
    const nome = [op.ref, op.color].filter(Boolean).join(' ');
    if (!curva.exact || !curva.baseCurve || curva.fichas < 1) {
      avisos.push({
        op: opCurta,
        texto: `OP ${opCurta}${nome ? ` (${nome})` : ''} não tem grade de ficha definida. Nenhuma etiqueta desta OP foi gerada.`,
      });
      continue;
    }
    const pares = Object.values(curva.baseCurve).reduce((s, n) => s + n, 0);
    const donos = donosDasFichas(op, curva.corrugado, curva.fichas);
    const ids = escolhidos.get(op.order_id) ?? new Set<string>();
    for (let i = 0; i < curva.fichas; i++) {
      const lot = donos.lots[i];
      if (donos.mapeou && lot && !ids.has(lot.id)) continue;
      etiquetas.push({
        op: opCurta,
        ficha: i + 1,
        fichas: curva.fichas,
        pv: op.pv,
        pares,
        grade: { ...curva.baseCurve },
        ref: op.ref ?? '',
        cor: op.color ?? '',
        qr: qrTalao(op.op, lot?.n ?? 1),
      });
    }
  }
  return { etiquetas, avisos };
}

export function etiquetasResumoDosItens(itens: readonly TalaoParaImprimir[]): EtiquetaResumoElgin[] {
  return planejarEtiquetasElgin(itens).etiquetas;
}

/**
 * Medidas da arte (mm, a partir do canto da arte segura 48 × 28).
 * O QR fica num bloco à esquerda; a grade vai de ponta a ponta embaixo
 * (é o que libera as 10 numerações infantis).
 */
export const LAYOUT_RESUMO_ELGIN = {
  faixa: 4.2,
  qrX: 0,
  qrY: 5.0,
  /** Máximo do corpo do QR (sem a zona quieta). */
  qrMax: 12.5,
  tabelaH1: 3.4,
  tabelaH2: 5.0,
  colunaTotal: 7.0,
  colunaTotalApertada: 6.8,
  /** Folga interna da célula, para o texto não encostar na linha. */
  folgaCelula: 0.35,
} as const;

/** Largura da coluna do total e de cada numeração (mm). A grade usa a arte inteira (48 mm). */
export function colunasGrade(n: number): { total: number; cada: number } {
  const total = n > 8 ? LAYOUT_RESUMO_ELGIN.colunaTotalApertada : LAYOUT_RESUMO_ELGIN.colunaTotal;
  return { total, cada: n ? (ART_W - total) / n : 0 };
}

/** Módulos do QR e posição dos quadrados pretos, lidos do SVG do qrcode.react (nível L, sem margem). */
export async function matrizQr(valor: string): Promise<{ n: number; runs: Array<[number, number, number]>; level: 'L' }> {
  const [{ renderToStaticMarkup }, { createElement }, { QRCodeSVG }] = await Promise.all([
    import('react-dom/server'), import('react'), import('qrcode.react'),
  ]);
  // Nível L: o QR version 2 (25 módulos) permanece o mesmo do M, com mais folga de dados;
  // o módulo pode ser o piso de 0,5 mm e ainda ler no celular.
  const svg = renderToStaticMarkup(createElement(QRCodeSVG, { value: valor, level: 'L', marginSize: 0, size: 100 }));
  const n = Number(/viewBox="0 0 (\d+) \d+"/.exec(svg)?.[1] ?? 0);
  // O 2º <path> é o preto: segmentos "M x y h w v1 H x z" (às vezes "M x,y h w v1 H x z").
  const preto = /d="([^"]+)"/.exec(svg.split('<path')[2] ?? '')?.[1] ?? '';
  const runs: Array<[number, number, number]> = [];
  for (const m of preto.matchAll(/M(\d+)[ ,](\d+)\s*h(\d+)v1/g)) runs.push([Number(m[1]), Number(m[2]), Number(m[3])]);
  if (!n || !runs.length) throw new Error('Não foi possível montar o QR da etiqueta.');
  return { n, runs, level: 'L' };
}

/** Lado do módulo em mm: múltiplo de 1/8 mm (1 ponto de 203 dpi), no mínimo 0,5 mm (4 pontos). */
export function moduloQrMm(modulos: number, max: number = LAYOUT_RESUMO_ELGIN.qrMax): number {
  const pontos = Math.max(QR_PONTOS_MIN, Math.floor((max * 8) / Math.max(1, modulos)));
  return pontos / 8;
}

export interface MedidasQr {
  modulo: number;
  quiet: number;
  corpo: number;
  bloco: number;
}

/** Corpo, zona quieta e bloco total do QR (mm). */
export function medidasQr(modulos: number, max: number = LAYOUT_RESUMO_ELGIN.qrMax): MedidasQr {
  const modulo = moduloQrMm(modulos, max);
  const quiet = QR_QUIET_MODULOS * modulo;
  const corpo = modulo * Math.max(1, modulos);
  return { modulo, quiet, corpo, bloco: corpo + 2 * quiet };
}

type PdfDoc = import('jspdf').jsPDF;

function desenharEtiquetaResumo(doc: PdfDoc, l: EtiquetaResumoElgin, qr: { n: number; runs: Array<[number, number, number]> }, x0: number, y0: number): void {
  const L = LAYOUT_RESUMO_ELGIN;
  const q = medidasQr(qr.n);
  const colX = L.qrX + q.bloco + 1.0;
  const colW = ART_W - colX;
  const tabelaY = L.qrY + q.bloco + 0.5;

  doc.setDrawColor(0, 0, 0);
  doc.setFillColor(0, 0, 0);
  // Faixa preta: só a OP. A etiqueta identifica a ficha, não um talão.
  doc.rect(x0, y0, ART_W, L.faixa, 'F');
  doc.setTextColor(255, 255, 255);
  texto(doc, `OP ${l.op} · Ficha ${l.ficha}/${l.fichas}`, x0 + 0.6, y0 + 0.55, ART_W - 1.2, 8, 6.5, 'bold', 'left');
  doc.setTextColor(0, 0, 0);
  // QR para lançar (vetor; módulo em pontos inteiros; zona quieta em branco ao redor).
  // O jsPDF reaproveita a cor do último texto (branco da faixa) nas formas: refaz o preto.
  doc.setFillColor(0, 0, 0);
  const ox = x0 + L.qrX + q.quiet;
  const oy = y0 + L.qrY + q.quiet;
  for (const [cx, cy, w] of qr.runs) doc.rect(ox + cx * q.modulo, oy + cy * q.modulo, w * q.modulo, q.modulo, 'F');
  // Ao lado do QR: referência/cor e o pedido com o total de pares da OP.
  texto(doc, [l.ref, l.cor].filter(Boolean).join(' · '), x0 + colX, y0 + L.qrY + 1.6, colW - 0.4, 11, 7, 'bold', 'left');
  texto(doc, l.pv, x0 + colX, y0 + L.qrY + 7.2, colW, 9, 6.5, 'bold', 'left');
  // Grade na largura inteira da arte, embaixo do QR.
  const sizes = sortSizes(Object.keys(l.grade));
  const { total: colTotal, cada: cw } = colunasGrade(sizes.length);
  const larguraSizes = ART_W - colTotal;
  doc.setLineWidth(0.2);
  const gy = y0 + tabelaY;
  sizes.forEach((s, i) => {
    const x = x0 + i * cw;
    doc.rect(x, gy, cw, L.tabelaH1, 'S');
    doc.rect(x, gy + L.tabelaH1, cw, L.tabelaH2, 'S');
    texto(doc, s, x, gy + 0.7, cw, 8, FONTE_GRADE_MIN_PT, 'normal');
    texto(doc, String(l.grade[s] ?? 0), x, gy + L.tabelaH1 + 1.05, cw, 10, FONTE_GRADE_MIN_PT, 'bold');
  });
  const tx = x0 + larguraSizes;
  doc.setFillColor(0, 0, 0);
  doc.rect(tx, gy, colTotal, L.tabelaH1 + L.tabelaH2, 'F');
  doc.setTextColor(255, 255, 255);
  texto(doc, 'T', tx, gy + 0.7, colTotal, 8, FONTE_GRADE_MIN_PT, 'bold');
  texto(doc, String(l.pares), tx, gy + L.tabelaH1 + 0.95, colTotal, 11, 7, 'bold');
  doc.setTextColor(0, 0, 0);
}

/** PDF vetorial 106 × 30 mm: OP k à esquerda, k+1 à direita; 1 página por avanço da bobina. */
export async function gerarPdfResumoElgin(labels: readonly EtiquetaResumoElgin[], opts: { compress?: boolean } = {}): Promise<PdfDoc> {
  if (!labels.length) throw new Error('Nenhuma ficha para gerar.');
  const unicos = [...new Set(labels.map((l) => l.qr))];
  const [{ jsPDF }, ...matrizes] = await Promise.all([import('jspdf'), ...unicos.map((q) => matrizQr(q))]);
  const porQr = new Map(unicos.map((q, i) => [q, matrizes[i]]));
  const doc = new jsPDF({ unit: 'mm', format: [PAGE_W, PAGE_H], orientation: 'landscape', compress: opts.compress ?? true });
  doc.setProperties({
    title: `Etiquetas de ficha (Elgin) · OP ${labels[0].op}${labels.length > 1 ? ' …' : ''} · 106 × 30 mm`,
    subject: '1 etiqueta por ficha (grade de 12 pares), com QR (2 × 50 × 30 mm)',
    creator: 'Squad Shoes',
  });
  const idx = new Map(labels.map((l) => [l, porQr.get(l.qr)!]));
  paresDeEtiquetas(labels).forEach(([esq, dir], i) => {
    if (i > 0) doc.addPage([PAGE_W, PAGE_H], 'landscape');
    desenharEtiquetaResumo(doc, esq, idx.get(esq)!, INSET, INSET);
    if (dir) desenharEtiquetaResumo(doc, dir, idx.get(dir)!, LABEL_W + GAP + INSET, INSET);
  });
  return doc;
}

export function nomeArquivoResumoElgin(itens: readonly TalaoParaImprimir[]): string {
  const ops: string[] = [];
  const vistas = new Set<string>();
  for (const i of itens) {
    if (vistas.has(i.op.order_id)) continue;
    vistas.add(i.op.order_id);
    ops.push(i.op.op.replace(/^OP-\d{4}-/, ''));
  }
  const alvo = ops.length ? `OP-${ops.join('_')}` : 'vazio';
  return `resumo-elgin-${alvo.replace(/[^\w.-]+/g, '_')}.pdf`.slice(0, 120);
}
