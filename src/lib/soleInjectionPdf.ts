// soleInjectionPdf — PDF da solicitação de injeção, por PV (t435u).
//
// Mesma stack de PDF do app (jsPDF + jspdf-autotable, ver printPerPvOcPdf.ts),
// carregada por import() dentro da função para não pesar o bundle de /solados.
// Uma página por PV: cabeçalho Squad Shoes, PV, cliente, prazo de faturamento,
// OC vinculada, injetor e, por solado (código/cor), a grade por numeração.
// A reposição do ESTOQUE DE SEGURANÇA sai numa página própria — nunca misturada
// com o pedido. Entrega via deliverJsPdf (no iPhone abre o compartilhar).
import type { jsPDF as JsPdfDoc } from 'jspdf';
import { billingLabel, toInjector, type OrderInjection, type OrderInjectionSole } from '@/lib/soleInjectionPlan';

const REMETENTE = 'Squad Shoes Indústria e Comércio · CNPJ 62.406.033/0001-93 · Belford Roxo/RJ';
const INK: [number, number, number] = [20, 20, 20];
const RED: [number, number, number] = [200, 30, 45];

const fmt = (v: number) => Math.round(v).toLocaleString('pt-BR');

function slug(s: string): string {
  return (s || 'PV')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'PV';
}

type AutoTable = (doc: JsPdfDoc, options: Record<string, unknown>) => void;

export interface SoleInjectionPdfOptions {
  /** Só os solados deste injetor (PDF por injetor). */
  injetor?: string | null;
  emitidoEm?: Date;
}

function soleRows(s: OrderInjectionSole): Array<{ label: string; values: number[]; total: number; strong?: boolean; muted?: boolean }> {
  const pick = (f: (c: OrderInjectionSole['sizes'][number]) => number) => s.sizes.map(f);
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const nec = pick((c) => c.necessario);
  const est = pick((c) => c.coberto_estoque);
  const oc = pick((c) => c.em_oc);
  const novo = pick((c) => c.a_injetar);
  const inj = pick((c) => c.em_oc + c.a_injetar);
  const rows = [
    { label: 'Necessário', values: nec, total: sum(nec) },
    { label: 'Sai do estoque (não injetar)', values: est, total: sum(est), muted: true },
    { label: 'Já pedido em OC', values: oc, total: sum(oc), muted: true },
    { label: 'Novo pedido', values: novo, total: sum(novo), muted: true },
    { label: 'INJETAR', values: inj, total: sum(inj), strong: true },
  ];
  return rows;
}

function filterOrders(orders: OrderInjection[], injetor?: string | null): OrderInjection[] {
  if (injetor === undefined) return orders;
  return orders
    .map((o) => ({ ...o, soles: o.soles.filter((s) => (s.injetor ?? 'Sem injetor') === (injetor ?? 'Sem injetor')) }))
    .filter((o) => o.soles.length > 0);
}

/** Monta o documento (puro: recebe jsPDF/autoTable para rodar também fora do navegador). */
export function buildSoleInjectionPdf(
  JsPDF: new (opts: Record<string, unknown>) => JsPdfDoc,
  autoTable: AutoTable,
  ordersIn: OrderInjection[],
  opts: SoleInjectionPdfOptions = {},
): JsPdfDoc {
  const orders = filterOrders(ordersIn, opts.injetor);
  const doc = new JsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 36;
  const dateStr = (opts.emitidoEm ?? new Date()).toLocaleDateString('pt-BR');

  orders.forEach((o, idx) => {
    if (idx > 0) doc.addPage();
    const safety = !o.sale_order_id;

    // ── Cabeçalho ──────────────────────────────────────────────────────
    doc.setFillColor(...INK);
    doc.rect(0, 0, W, 6, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.setTextColor(...INK);
    doc.text('SQUAD SHOES', M, 40);
    doc.setFontSize(11); doc.setTextColor(...RED);
    doc.text(safety ? 'REPOSIÇÃO DE ESTOQUE DE SEGURANÇA' : 'SOLICITAÇÃO DE INJEÇÃO DE SOLADO', W - M, 40, { align: 'right' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(120);
    doc.text(REMETENTE, M, 54);
    doc.text(`Emitido em ${dateStr}`, W - M, 54, { align: 'right' });
    doc.setDrawColor(...INK); doc.setLineWidth(1.2); doc.line(M, 62, W - M, 62);

    // ── Dados do pedido ────────────────────────────────────────────────
    const ocs = [...new Set(o.soles.flatMap((s) => s.oc_numeros))];
    const injetores = [...new Set(o.soles.map((s) => s.injetor ?? 'Sem injetor'))];
    const fields: Array<[string, string]> = safety
      ? [
          ['Tipo', 'Estoque de segurança (não é de PV)'],
          ['Regra', 'Repõe até a meta só nas numerações de maior giro'],
          ['OC vinculada', ocs.join(', ') || '—'],
          ['Injetor', injetores.join(', ')],
        ]
      : [
          ['Pedido (PV)', o.order_number],
          ['Cliente', o.client_name?.trim() || '—'],
          ['Prazo de faturamento', billingLabel(o.billing_week)],
          ['OC vinculada', ocs.join(', ') || '— (sem OC: novo pedido)'],
          ['Injetor', injetores.join(', ')],
        ];
    const colW = (W - 2 * M) / fields.length;
    fields.forEach(([k, v], i) => {
      const x = M + i * colW;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(120);
      doc.text(k.toUpperCase(), x, 80);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(i === 0 ? 14 : 10); doc.setTextColor(...INK);
      doc.text(doc.splitTextToSize(v, colW - 8).slice(0, 2), x, i === 0 ? 96 : 94);
    });

    // ── Grade por solado ───────────────────────────────────────────────
    let y = 122;
    o.soles.forEach((s) => {
      if (y > H - 150) { doc.addPage(); y = 50; }
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...INK);
      const titulo = `Solado ${s.sole_name}${s.sku ? `  ·  código ${s.sku}` : ''}${s.color ? `  ·  cor ${s.color}` : ''}`;
      doc.text(titulo, M, y);
      if (s.origem === 'furo') {
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...RED);
        doc.text('Furo da Solagem: a entrada baixa primeiro aqui.', W - M, y, { align: 'right' });
      }
      const rows = soleRows(s);
      autoTable(doc, {
        startY: y + 6,
        margin: { left: M, right: M },
        theme: 'grid',
        head: [['Numeração', ...s.sizes.map((c) => c.size_key), 'Total']],
        body: rows.map((r) => [r.label, ...r.values.map((v) => (v === 0 ? '–' : fmt(v))), fmt(r.total)]),
        styles: { font: 'helvetica', fontSize: 9, cellPadding: 4, halign: 'right', textColor: INK, lineColor: [210, 210, 210], lineWidth: 0.5 },
        headStyles: { fillColor: INK, textColor: 255, fontStyle: 'bold', halign: 'right' },
        columnStyles: { 0: { halign: 'left', cellWidth: 150 } },
        didParseCell: (data: { section: string; row: { index: number }; column: { index: number }; cell: { styles: Record<string, unknown> } }) => {
          if (data.section === 'head' && data.column.index === 0) data.cell.styles.halign = 'left';
          if (data.section !== 'body') return;
          const r = rows[data.row.index];
          if (r?.strong) {
            data.cell.styles.fontStyle = 'bold';
            data.cell.styles.fontSize = 11;
            data.cell.styles.fillColor = [245, 238, 228];
          } else if (r?.muted) {
            data.cell.styles.textColor = [110, 110, 110];
          }
        },
      });
      const last = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
      y = (last?.finalY ?? y + 80) + 26;
    });

    // ── Total da página ────────────────────────────────────────────────
    const total = o.soles.reduce((a, s) => a + toInjector(s.totals), 0);
    if (y > H - 60) { doc.addPage(); y = 50; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(...INK);
    doc.text(`Total a injetar: ${fmt(total)} pares`, W - M, y, { align: 'right' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(120);
    doc.text(
      safety
        ? 'Reposição calculada pelo giro real (90 dias). O excedente do injetor entra no Ajuste como estoque livre.'
        : 'Injetar = já pedido em OC + novo pedido. O que sai do estoque não é injetado. Excedente do injetor entra no Ajuste como estoque livre.',
      M, y,
    );
  });

  // Rodapé com paginação
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(140);
    doc.text(`Squad Shoes · solicitação de injeção · página ${i} de ${pages}`, W / 2, H - 18, { align: 'center' });
  }
  return doc;
}

async function loadPdf(): Promise<[new (opts: Record<string, unknown>) => JsPdfDoc, AutoTable]> {
  const [{ default: JsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  return [JsPDF as unknown as new (opts: Record<string, unknown>) => JsPdfDoc, autoTable as unknown as AutoTable];
}

export function soleInjectionPdfName(orders: OrderInjection[], injetor?: string | null): string {
  const date = new Date().toISOString().slice(0, 10);
  if (injetor !== undefined) return `Injecao_${slug(injetor ?? 'Sem_injetor')}_${date}.pdf`;
  if (orders.length === 1) return `Injecao_${slug(orders[0].order_number)}_${date}.pdf`;
  return `Injecao_${orders.length}_pedidos_${date}.pdf`;
}

/** Um PDF com os PVs escolhidos (1 página por PV). */
export async function downloadSoleInjectionPdf(orders: OrderInjection[]): Promise<void> {
  if (orders.length === 0) return;
  const { deliverJsPdf } = await import('@/lib/pdfDelivery');
  const [JsPDF, autoTable] = await loadPdf();
  const doc = buildSoleInjectionPdf(JsPDF, autoTable, orders);
  deliverJsPdf(doc, soleInjectionPdfName(orders), 'Solicitação de injeção');
}

export function injectorsOf(orders: OrderInjection[]): string[] {
  return [...new Set(orders.flatMap((o) => o.soles.map((s) => s.injetor ?? 'Sem injetor')))].sort();
}

/** Um PDF por injetor, com os PVs (e a segurança) daquele injetor. Retorna quantos. */
export async function downloadSoleInjectionPdfByInjector(orders: OrderInjection[]): Promise<number> {
  const injetores = injectorsOf(orders);
  if (injetores.length === 0) return 0;
  const { deliverJsPdf } = await import('@/lib/pdfDelivery');
  const [JsPDF, autoTable] = await loadPdf();
  injetores.forEach((inj, i) => {
    // Escalona os downloads — o Chrome bloqueia vários saves no mesmo tick.
    setTimeout(() => {
      const doc = buildSoleInjectionPdf(JsPDF, autoTable, orders, { injetor: inj });
      deliverJsPdf(doc, soleInjectionPdfName(orders, inj), `Injeção · ${inj}`);
    }, i * 400);
  });
  return injetores.length;
}
