import { formatCurrency } from '@/lib/utils';
import { formatDateBR } from '@/lib/dateOnly';
import { gradeLabel, type TalaoEnviado } from '@/lib/talaoPrestador';
import { formatQty } from '@/lib/talaoKit';

/**
 * E4 · Romaneio de remessa ao prestador (envio pelo QR do talão). Uma folha A4
 * com os talões, a grade e a data de volta, para o prestador assinar no
 * recebimento. Controle interno: não substitui nota fiscal (a NF de remessa
 * fica para a etapa fiscal, E7). Desde a E5 lista também o kit de material.
 * Envio parcial: cada talão mostra os pares desta remessa, a grade que foi e
 * o saldo que fica na fábrica (sai depois com o mesmo QR).
 */

const NOME_EMPRESA = 'SQUAD SHOES';

const esc = (s: unknown) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export interface TalaoRomaneioData {
  osNumber: string;
  contractorName: string;
  sentAt: string;
  dueBackOn: string;
  taloes: TalaoEnviado[];
  /** Só aparece quando informado (a gestão imprime com preço). */
  unitPrice?: number | null;
  notes?: string | null;
  city?: string;
  /** E5: kit de material que vai junto (fica em poder do prestador). */
  kit?: { name: string; unit: string | null; quantity: number }[];
}

/** Pares e grade desta remessa (sem envio parcial = o talão inteiro). */
const vaiQty = (t: TalaoEnviado) => t.envioQty ?? t.quantity;
const vaiGrade = (t: TalaoEnviado) => t.envioGrade ?? t.grade;
/** O que fica na fábrica depois desta remessa. */
const ficaQty = (t: TalaoEnviado) => (t.envioQty == null ? 0 : Math.max(0, (t.saldo ?? t.quantity) - t.envioQty));

export function buildTalaoRomaneioHtml(d: TalaoRomaneioData): string {
  const pares = d.taloes.reduce((s, t) => s + vaiQty(t), 0);
  const preco = d.unitPrice != null && d.unitPrice > 0 ? d.unitPrice : null;
  const parcial = d.taloes.some((t) => vaiQty(t) < t.quantity);
  const fica = d.taloes.reduce((s, t) => s + ficaQty(t), 0);
  const linhas = d.taloes.map((t) => {
    const p = vaiQty(t) < t.quantity;
    return `<tr>
      <td><b>${esc(t.codigo)}</b>${p ? '<br><span class="tag">PARCIAL</span>' : ''}</td>
      <td>${esc(t.op)}</td>
      <td>${esc(t.pv ?? '')}</td>
      <td>${esc([t.ref, t.color].filter(Boolean).join(' · '))}</td>
      <td class="g">${esc(gradeLabel(vaiGrade(t)))}</td>
      <td class="n">${esc(vaiQty(t).toLocaleString('pt-BR'))}${p ? `<br><span class="de">de ${esc(t.quantity.toLocaleString('pt-BR'))}</span>` : ''}</td>
      ${parcial ? `<td class="n">${ficaQty(t) ? esc(ficaQty(t).toLocaleString('pt-BR')) : '—'}</td>` : ''}
      <td class="chk"></td>
    </tr>`;
  }).join('');
  const kit = (d.kit ?? []).filter((k) => k.quantity > 0);
  const kitHtml = kit.length ? `<div class="kit"><b>Kit de material que vai junto</b> (fica em poder do prestador; a sobra volta)
    <table><thead><tr><th>Material</th><th class="n">Quantidade</th><th>Conf.</th></tr></thead>
    <tbody>${kit.map((k) => `<tr><td>${esc(k.name)}</td><td class="n">${esc(formatQty(k.quantity, k.unit))}</td><td class="chk"></td></tr>`).join('')}</tbody></table></div>` : '';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<title>Romaneio ${esc(d.osNumber)} — ${esc(d.contractorName)}</title>
<style>
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; padding: 0; background: #fff; color: #111; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 10pt; }
  .sheet { width: 190mm; margin: 0 auto; padding: 12mm 10mm; }
  .head { display: flex; justify-content: space-between; border-bottom: 1.5px solid #111; padding-bottom: 6px; }
  .empresa { font-weight: 800; font-size: 15pt; letter-spacing: 1px; }
  .meta { text-align: right; font-size: 9pt; line-height: 1.5; }
  .title { font-weight: 800; font-size: 13pt; text-transform: uppercase; letter-spacing: 2px; text-align: center; margin: 12px 0 6px; }
  .info { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 16px; font-size: 10pt; margin: 8px 0; }
  .info b { font-size: 11pt; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border-bottom: 1px solid #bbb; padding: 5px 3px; text-align: left; font-size: 9pt; vertical-align: top; }
  th { font-size: 8pt; text-transform: uppercase; color: #444; border-bottom: 1.5px solid #111; }
  td.n, th.n { text-align: right; white-space: nowrap; }
  td.g { font-family: 'Courier New', monospace; font-size: 8.5pt; }
  td.chk { width: 12mm; border-left: 1px solid #bbb; }
  .tag { display: inline-block; font-size: 7pt; font-weight: 800; letter-spacing: 1px; border: 1px solid #111; padding: 0 3px; margin-top: 2px; }
  .de { font-size: 7.5pt; color: #555; }
  .saldo { margin-top: 6px; font-size: 9.5pt; border: 1px dashed #555; padding: 5px 7px; }
  .tot { margin-top: 8px; text-align: right; font-size: 11pt; font-weight: 800; }
  .obs { margin-top: 10px; font-size: 9.5pt; }
  .kit { margin-top: 12px; font-size: 9.5pt; }
  .assin { display: grid; grid-template-columns: 1fr 1fr; gap: 16mm; margin-top: 30mm; text-align: center; font-size: 9pt; }
  .linha { border-top: 1px solid #111; margin-bottom: 4px; }
  .rodape { font-size: 7.5pt; color: #777; text-align: center; margin-top: 14px; border-top: 1px solid #ccc; padding-top: 6px; }
  @media print { .sheet { padding: 0; } @page { size: A4; margin: 10mm; } }
</style></head>
<body><div class="sheet">
  <div class="head">
    <div class="empresa">${esc(NOME_EMPRESA)}</div>
    <div class="meta">ROMANEIO ${esc(d.osNumber)}<br>ENVIO: ${esc(formatDateBR(d.sentAt))}</div>
  </div>
  <div class="title">Romaneio de remessa ao prestador${parcial ? ' · parcial' : ''}</div>
  <div class="info">
    <div>Prestador<br><b>${esc(d.contractorName)}</b></div>
    <div>Volta até<br><b>${esc(formatDateBR(d.dueBackOn))}</b></div>
    <div>Serviço<br><b>Costura de cabedal</b></div>
    <div>Total<br><b>${esc(d.taloes.length)} talões · ${esc(pares.toLocaleString('pt-BR'))} pares</b></div>
  </div>
  <table>
    <thead><tr><th>Talão</th><th>OP</th><th>PV</th><th>Ref · cor</th><th>Grade (tam·pares)</th><th class="n">Pares</th>${parcial ? '<th class="n">Fica na fábrica</th>' : ''}<th>Conf.</th></tr></thead>
    <tbody>${linhas}</tbody>
  </table>
  <div class="tot">${esc(pares.toLocaleString('pt-BR'))} pares${preco ? ` · ${esc(formatCurrency(preco))}/par · ${esc(formatCurrency(Math.round(pares * preco * 100) / 100))}` : ''}</div>
  ${parcial ? `<div class="saldo"><b>Remessa parcial.</b> ${esc(pares.toLocaleString('pt-BR'))} pares vão agora${fica ? `; ${esc(fica.toLocaleString('pt-BR'))} ficam na fábrica e saem em outra remessa` : ''}. O mesmo QR do talão serve para todas as parciais.</div>` : ''}
  ${kitHtml}
  ${d.notes ? `<div class="obs"><b>Obs.:</b> ${esc(d.notes)}</div>` : ''}
  <div class="obs">Cada talão volta com o mesmo código/QR. Defeito volta para corrigir; perda é conferida na volta.</div>
  <div class="assin">
    <div><div class="linha"></div>Entregue por (${esc(NOME_EMPRESA)})</div>
    <div><div class="linha"></div>Recebido por · ${esc(d.contractorName)}<br>Data: ____/____/______</div>
  </div>
  <div class="rodape">Documento de controle interno da remessa. Não substitui nota fiscal.</div>
</div></body></html>`;
}

export function printTalaoRomaneio(d: TalaoRomaneioData) {
  const html = buildTalaoRomaneioHtml(d);
  void import('@/lib/htmlPrintDelivery').then(({ deliverHtmlDocument }) => {
    void deliverHtmlDocument(html, {
      filename: `romaneio-${d.osNumber}-${d.contractorName || 'prestador'}`,
      title: 'Romaneio de remessa',
    });
  });
}
