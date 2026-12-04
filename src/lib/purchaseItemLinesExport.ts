/**
 * "Gerar arquivo" dos Itens de compra: exporta EXATAMENTE o que está filtrado e
 * agrupado na tela (PDF para imprimir/WhatsApp, Excel e CSV).
 * Só leitura. jsPDF/xlsx entram por import() sob demanda (peso fora do bundle).
 *
 * Excel Mac-safe: moeda SEMPRE `"R$"#,##0.00` (o `R$ #,##0.00` sem aspas faz o
 * Excel do Mac abrir o diálogo de reparo). Nome de aba ASCII.
 */
import type { RowInput } from 'jspdf-autotable';
import {
  describeFilters, formatQty, groupLines, money2, summarizeLines, unitDisplay,
  type GroupBy, type ItemFilters, type ItemGroup, type PurchaseItemLine,
} from '@/lib/purchaseItemLines';

export const XLSX_MONEY_FORMAT = '"R$"#,##0.00';
export const XLSX_UNIT_PRICE_FORMAT = '"R$"#,##0.00##';
export const XLSX_SHEET_NAME = 'Itens de compra';

export const EXPORT_HEADERS = [
  'Pedido', 'OC', 'Status', 'Fornecedor', 'Tipo', 'Material', 'Código', 'Cor', 'Quantidade', 'Un', 'Preço unit. (R$)', 'Total (R$)',
] as const;

export type ExportModel = {
  title: string;
  subtitle: string;
  generatedAt: string;
  groupBy: GroupBy;
  groups: ItemGroup[];
  total: number;
  lineCount: number;
  ocCount: number;
  qtySummary: string;
  filenameBase: string;
};

const GROUP_LABEL: Record<GroupBy, string> = {
  pedido: 'por pedido', fornecedor: 'por fornecedor', cor: 'por cor', tipo: 'por tipo', lista: 'em lista',
};

function slug(s: string): string {
  return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
}

export function nowLabel(d = new Date()): string {
  return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
}

export function buildExportModel(lines: PurchaseItemLine[], filters: ItemFilters, groupBy: GroupBy, now = new Date()): ExportModel {
  const sum = summarizeLines(lines);
  const day = now.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  const scope = [...filters.pvs, ...filters.fornecedores, ...filters.cores, ...filters.tipos].map(slug).filter(Boolean).slice(0, 3).join('_');
  return {
    title: 'Itens de compra',
    subtitle: describeFilters(filters),
    generatedAt: nowLabel(now),
    groupBy,
    groups: groupLines(lines, groupBy),
    total: sum.total,
    lineCount: sum.lineCount,
    ocCount: sum.ocCount,
    qtySummary: sum.qtyByUnit.map((q) => `${formatQty(q.qty, q.unit)} ${unitDisplay(q.unit, q.qty)}`).join(' · '),
    filenameBase: `itens_compra${scope ? '_' + scope : ''}_${day}`,
  };
}

export function lineToRow(l: PurchaseItemLine): (string | number)[] {
  return [
    l.pvLabels.length ? l.pvLabels.join(' + ') + (l.shared ? ' (compartilhada)' : '') : 'Sem pedido',
    l.ocNumber,
    l.statusLabel,
    l.supplier,
    l.tipo,
    l.material,
    l.sku,
    l.color,
    Math.round(l.qty * 1000) / 1000,
    l.unit,
    Math.round(l.unitPrice * 10000) / 10000,
    money2(l.total),
  ];
}

export function flatRows(model: ExportModel): (string | number)[][] {
  return model.groups.flatMap((g) => g.lines.map(lineToRow));
}

// ── CSV ────────────────────────────────────────────────────────────────────

export function buildCsvRows(model: ExportModel): { headers: string[]; rows: string[][] } {
  const fmt = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtPrice = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const rows = model.groups.flatMap((g) => g.lines.map((l) => {
    const r = lineToRow(l);
    return [
      String(r[0]), String(r[1]), String(r[2]), String(r[3]), String(r[4]), String(r[5]), String(r[6]), String(r[7]),
      formatQty(l.qty, l.unit), String(r[9]), fmtPrice(l.unitPrice), fmt(money2(l.total)),
    ];
  }));
  rows.push(['TOTAL', '', '', '', '', '', '', '', '', '', '', fmt(money2(model.total))]);
  return { headers: [...EXPORT_HEADERS], rows };
}

// ── XLSX (Mac-safe) ────────────────────────────────────────────────────────

export async function buildXlsxBytes(model: ExportModel): Promise<Uint8Array> {
  const XLSX = await import('xlsx');
  const aoa: (string | number)[][] = [
    [model.title.toUpperCase()],
    [model.subtitle],
    [`Gerado em ${model.generatedAt} · Agrupado ${GROUP_LABEL[model.groupBy]} · ${model.lineCount} itens · ${model.ocCount} OCs`],
    [],
    [...EXPORT_HEADERS],
  ];
  const headerRow = aoa.length - 1;
  const rows = flatRows(model);
  aoa.push(...rows);
  const totalRow = aoa.length;
  aoa.push(['TOTAL', '', '', '', '', '', '', '', '', '', '', money2(model.total)]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const first = headerRow + 1;
  for (let r = first; r < totalRow; r++) {
    const qty = ws[XLSX.utils.encode_cell({ r, c: 8 })];
    const price = ws[XLSX.utils.encode_cell({ r, c: 10 })];
    const tot = ws[XLSX.utils.encode_cell({ r, c: 11 })];
    if (qty) { qty.t = 'n'; qty.z = '#,##0.00'; }
    if (price) { price.t = 'n'; price.z = XLSX_UNIT_PRICE_FORMAT; }
    if (tot) { tot.t = 'n'; tot.z = XLSX_MONEY_FORMAT; }
  }
  const totCell = ws[XLSX.utils.encode_cell({ r: totalRow, c: 11 })];
  if (totCell) { totCell.t = 'n'; totCell.z = XLSX_MONEY_FORMAT; }
  ws['!cols'] = [
    { wch: 16 }, { wch: 10 }, { wch: 11 }, { wch: 34 }, { wch: 12 }, { wch: 26 }, { wch: 22 }, { wch: 16 },
    { wch: 12 }, { wch: 6 }, { wch: 16 }, { wch: 14 },
  ];
  ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: headerRow, c: 0 }, e: { r: totalRow - 1, c: 11 } }) };

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, XLSX_SHEET_NAME);
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Uint8Array(out);
}

// ── PDF ────────────────────────────────────────────────────────────────────

export async function buildPdfDoc(model: ExportModel) {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape' });
  const fmtMoney = (n: number) => `R$ ${money2(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const fmtPrice = (n: number) => `R$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
  const W = doc.internal.pageSize.getWidth();

  doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(20);
  doc.text('ITENS DE COMPRA', 36, 40);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(70);
  doc.text(doc.splitTextToSize(model.subtitle, W - 72), 36, 56);
  doc.setFontSize(8); doc.setTextColor(120);
  doc.text(`Gerado em ${model.generatedAt} (Brasília) · Agrupado ${GROUP_LABEL[model.groupBy]} · ${model.lineCount} itens · ${model.ocCount} OCs`, 36, 72);

  const R = (content: string) => ({ content, styles: { halign: 'right' as const } });
  const head = [['Pedido', 'Material', 'Cor', R('Qtd'), 'Un', R('Preço unit.'), R('Total'), 'Fornecedor', 'OC', 'Status']];
  const gradeText = (l: PurchaseItemLine) => {
    if (!l.grade) return '';
    const sizes = Object.keys(l.grade).filter((k) => (l.grade as Record<string, number>)[k] > 0).sort((a, b) => parseFloat(a) - parseFloat(b));
    return `\nGrade: ${sizes.map((k) => `${k}=${(l.grade as Record<string, number>)[k].toLocaleString('pt-BR')}`).join(' ')}`;
  };
  const body: RowInput[] = [];
  for (const g of model.groups) {
    if (model.groupBy !== 'lista') {
      const qty = g.qtyByUnit.map((q) => `${formatQty(q.qty, q.unit)} ${unitDisplay(q.unit, q.qty)}`).join(' · ');
      body.push([{ content: `${g.label}   ·   ${g.lines.length} ${g.lines.length === 1 ? 'item' : 'itens'}   ·   ${qty}`, colSpan: 6, styles: { fillColor: [236, 233, 228], fontStyle: 'bold', textColor: 20 } },
        { content: fmtMoney(g.total), styles: { fillColor: [236, 233, 228], fontStyle: 'bold', halign: 'right', textColor: 20 } },
        { content: '', colSpan: 3, styles: { fillColor: [236, 233, 228] } }]);
    }
    for (const l of g.lines) {
      body.push([
        l.pvLabels.length ? l.pvLabels.join(' + ') + (l.shared ? '\n(compartilhada)' : '') : 'Sem pedido',
        l.material + (l.sku ? `\n${l.sku}` : '') + gradeText(l),
        l.color,
        formatQty(l.qty, l.unit),
        unitDisplay(l.unit, l.qty),
        fmtPrice(l.unitPrice),
        fmtMoney(l.total),
        l.supplier,
        l.ocNumber,
        l.statusLabel,
      ]);
    }
  }
  body.push([{ content: `TOTAL GERAL   ·   ${model.qtySummary}`, colSpan: 6, styles: { fontStyle: 'bold' } },
    { content: fmtMoney(model.total), styles: { fontStyle: 'bold', halign: 'right' } },
    { content: '', colSpan: 3 }]);

  autoTable(doc, {
    startY: 84,
    head,
    body,
    styles: { fontSize: 7.5, cellPadding: 3, valign: 'middle' },
    headStyles: { fillColor: [33, 28, 25], textColor: 255, fontSize: 8, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [250, 249, 246] },
    columnStyles: {
      0: { cellWidth: 62 }, 2: { cellWidth: 58, fontStyle: 'bold' }, 3: { halign: 'right', cellWidth: 52 },
      4: { cellWidth: 30 }, 5: { halign: 'right', cellWidth: 56 }, 6: { halign: 'right', cellWidth: 66, fontStyle: 'bold' },
      8: { cellWidth: 50, font: 'courier' }, 9: { cellWidth: 48 },
    },
    margin: { left: 36, right: 36, bottom: 30 },
    didDrawPage: () => {
      const n = doc.getNumberOfPages();
      doc.setFontSize(7); doc.setTextColor(140);
      doc.text(`Página ${n}`, W - 36, doc.internal.pageSize.getHeight() - 14, { align: 'right' });
    },
  });
  return doc;
}

export async function buildPdfBytes(model: ExportModel): Promise<Uint8Array> {
  const doc = await buildPdfDoc(model);
  return new Uint8Array(doc.output('arraybuffer'));
}

// ── Entrega (navegador) ────────────────────────────────────────────────────

function downloadBytes(bytes: Uint8Array, filename: string, mime: string) {
  const blob = new Blob([bytes as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export type ExportKind = 'pdf' | 'xlsx' | 'csv';

export async function exportPurchaseItems(kind: ExportKind, model: ExportModel): Promise<void> {
  if (kind === 'pdf') {
    const doc = await buildPdfDoc(model);
    const { deliverJsPdf } = await import('@/lib/pdfDelivery');
    deliverJsPdf(doc, `${model.filenameBase}.pdf`, 'Itens de compra');
    return;
  }
  if (kind === 'xlsx') {
    downloadBytes(await buildXlsxBytes(model), `${model.filenameBase}.xlsx`,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return;
  }
  const { exportCSV } = await import('@/lib/exportUtils');
  const { headers, rows } = buildCsvRows(model);
  exportCSV(headers, rows, `${model.filenameBase}.csv`);
}
