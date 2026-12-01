import { formatCurrency } from '@/lib/utils';
import { formatDateBR } from '@/lib/dateOnly';
import { valorPorExtenso } from '@/lib/printPayrollReceipt';
import { documentLabel, formatDocument, PERSON_TYPE_LABEL, receiptFooterFor, type ContractorPersonType } from '@/lib/contractorProfile';
import { SETTLEMENT_LINE_LABEL, formatPeriodLabel, type SettlementLine } from '@/lib/contractorSettlement';

/**
 * Recibo de pagamento do fechamento do prestador (E2/E1). Pessoa física sem nota
 * (ou MEI/CNPJ, conforme o cadastro): o recibo assinado é o comprovante. A4 em janela própria (iOS vira
 * PDF pelo deliverHtmlDocument), cores fixas de impressão.
 */

const NOME_EMPRESA = 'SQUAD SHOES';

const esc = (s: unknown) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export interface SettlementReceiptData {
  settlementNumber: string;
  contractorName: string;
  document?: string | null;
  /** Tipo do cadastro (E1). Vazio = tratado como pessoa física. */
  personType?: ContractorPersonType | null;
  pixKey?: string | null;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  paymentDate?: string | null;
  goodPairs: number;
  lostPairs: number;
  gross: number;
  lossDiscount: number;
  reversal: number;
  adjustments: number;
  net: number;
  lines: SettlementLine[];
  city?: string;
}

export function buildSettlementReceiptHtml(d: SettlementReceiptData): string {
  const periodo = formatPeriodLabel(d.periodStart, d.periodEnd);
  const data = formatDateBR(d.paymentDate || d.dueDate);
  const cidade = d.city || 'Nova Serrana';
  const docLabel = d.personType ? documentLabel(d.personType) : 'CPF';
  const doc = d.document ? formatDocument(d.document) : '';
  const tipo = d.personType ? PERSON_TYPE_LABEL[d.personType] : '';
  const pix = String(d.pixKey ?? '').trim();
  const linhas = d.lines.map((l) => `<tr>
      <td>${esc(l.line_date ? formatDateBR(l.line_date) : '')}</td>
      <td>${esc(SETTLEMENT_LINE_LABEL[l.line_kind] ?? l.line_kind)}</td>
      <td>${esc(l.os_number ?? '')}</td>
      <td>${esc(l.description ?? '')}</td>
      <td class="n">${l.quantity ? esc(Number(l.quantity).toLocaleString('pt-BR')) : ''}</td>
      <td class="n">${esc(formatCurrency(l.amount))}</td>
    </tr>`).join('');
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<title>Recibo ${esc(d.settlementNumber)} — ${esc(d.contractorName)}</title>
<style>
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; padding: 0; background: #fff; color: #111; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 10pt; }
  .sheet { width: 190mm; margin: 0 auto; padding: 12mm 10mm; }
  .head { display: flex; justify-content: space-between; border-bottom: 1.5px solid #111; padding-bottom: 6px; }
  .empresa { font-weight: 800; font-size: 15pt; letter-spacing: 1px; }
  .meta { text-align: right; font-size: 9pt; line-height: 1.5; }
  .title { font-weight: 800; font-size: 13pt; text-transform: uppercase; letter-spacing: 2px; text-align: center; margin: 12px 0; }
  .valor { text-align: center; } .valor span { display: inline-block; border: 1.5px solid #111; padding: 6px 16px; font-weight: 800; font-size: 15pt; }
  .corpo { font-family: Georgia, 'Times New Roman', serif; font-size: 11.5pt; line-height: 1.8; text-align: justify; margin: 12px 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border-bottom: 1px solid #bbb; padding: 4px 3px; text-align: left; font-size: 9pt; vertical-align: top; }
  th { font-size: 8pt; text-transform: uppercase; color: #444; border-bottom: 1.5px solid #111; }
  td.n, th.n { text-align: right; white-space: nowrap; }
  .tot { margin-top: 8px; margin-left: auto; width: 80mm; }
  .tot div { display: flex; justify-content: space-between; padding: 2px 0; font-size: 10pt; }
  .tot .liq { border-top: 1.5px solid #111; font-weight: 800; font-size: 12pt; margin-top: 4px; padding-top: 4px; }
  .local { text-align: right; margin-top: 18px; font-size: 10.5pt; }
  .assinatura { margin-top: 40px; text-align: center; }
  .linha { border-top: 1px solid #111; width: 74%; margin: 0 auto 6px; }
  .rodape { font-size: 7.5pt; color: #777; text-align: center; margin-top: 14px; border-top: 1px solid #ccc; padding-top: 6px; }
  @media print { .sheet { padding: 0; } @page { size: A4; margin: 10mm; } }
</style></head>
<body><div class="sheet">
  <div class="head">
    <div class="empresa">${esc(NOME_EMPRESA)}</div>
    <div class="meta">RECIBO ${esc(d.settlementNumber)}<br>PERÍODO: ${esc(periodo)}</div>
  </div>
  <div class="title">Recibo de pagamento de serviço</div>
  <div class="valor"><span>${esc(formatCurrency(d.net))}</span></div>
  <p class="corpo">
    Recebi de <b>${esc(NOME_EMPRESA)}</b> a importância de <b>${esc(valorPorExtenso(d.net))}</b>
    (<b>${esc(formatCurrency(d.net))}</b>), referente aos serviços prestados no período de
    <b>${esc(periodo)}</b> (${esc(d.goodPairs.toLocaleString('pt-BR'))} pares bons${d.lostPairs ? `, ${esc(d.lostPairs.toLocaleString('pt-BR'))} pares perdidos descontados` : ''}),
    conforme o extrato abaixo, dando plena quitação pelo valor recebido.
  </p>
  <table>
    <thead><tr><th>Data</th><th>Tipo</th><th>OS</th><th>Descrição</th><th class="n">Pares</th><th class="n">Valor</th></tr></thead>
    <tbody>${linhas}</tbody>
  </table>
  <div class="tot">
    <div><span>Serviço</span><span>${esc(formatCurrency(d.gross))}</span></div>
    <div><span>Perdas (serviço + material)</span><span>− ${esc(formatCurrency(d.lossDiscount))}</span></div>
    ${d.reversal ? `<div><span>Estornos</span><span>${esc(formatCurrency(d.reversal))}</span></div>` : ''}
    ${d.adjustments ? `<div><span>Ajustes / adiantamentos</span><span>${esc(formatCurrency(d.adjustments))}</span></div>` : ''}
    <div class="liq"><span>Líquido</span><span>${esc(formatCurrency(d.net))}</span></div>
  </div>
  <div class="local">${esc(cidade)}, ${esc(data)}.</div>
  <div class="assinatura">
    <div class="linha"></div>
    <div><b>${esc(d.contractorName)}</b></div>
    <div style="font-size:8.5pt;color:#555">${esc(docLabel)}: ${esc(doc || '____________________')}${tipo ? ` · ${esc(tipo)}` : ''}</div>
    ${pix ? `<div style="font-size:8.5pt;color:#555">PIX: ${esc(pix)}</div>` : ''}
  </div>
  <div class="rodape">${esc(receiptFooterFor(d.personType))}</div>
</div></body></html>`;
}

export function printContractorSettlementReceipt(d: SettlementReceiptData) {
  const html = buildSettlementReceiptHtml(d);
  void import('@/lib/htmlPrintDelivery').then(({ deliverHtmlDocument }) => {
    void deliverHtmlDocument(html, {
      filename: `recibo-${d.settlementNumber}-${d.contractorName || 'prestador'}`,
      title: 'Recibo do prestador',
    });
  });
}
