/**
 * Papel da remessa do Ateliê: o recibo da OS mais a ficha do operador
 * de cabedal, com a quantidade desta parte por tamanho (P/M/G da ficha técnica).
 */
import { supabase } from '@/integrations/supabase/client';
import { thumbUrl } from '@/lib/imageThumb';
import type { FacaBoundary, KnifeBucket } from '@/lib/knifeFacas';
import { gradeToTamanho, tamanhoBuckets, tamanhoFaixa } from '@/lib/atelierTamanho';
import { printServiceOrderReceipt, type ReceiptItem } from '@/lib/printServiceOrderReceipt';
import { gradeSizeKeys, gradeTotal, type SizeGrade } from '@/lib/atelierSplit';
import { formatDateBR } from '@/lib/dateOnly';
import { formatCurrency } from '@/lib/utils';

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function asGrade(value: unknown): SizeGrade {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: SizeGrade = {};
  for (const [key, qty] of Object.entries(value as Record<string, unknown>)) {
    const n = Math.trunc(Number(qty) || 0);
    if (n > 0) out[key] = n;
  }
  return out;
}

function firstImage(images: unknown, imageUrl: string | null): string | null {
  if (Array.isArray(images)) {
    const hit = images.find((item) => typeof item === 'string' && item);
    if (typeof hit === 'string') return hit;
  }
  return imageUrl || null;
}

function appendixHtml(input: {
  reference: string;
  color: string | null;
  variant: string | null;
  sector: string;
  notes: string | null;
  grade: SizeGrade;
  facas: { label: string; pairs: number; faixa?: string }[];
  price: number | null;
  returnOn: string | null;
  pv: string | null;
}): string {
  // Cabedal vai por TAMANHO (P/M/G da ficha técnica), como o talão do setor.
  // Ficha com um tamanho só (ou sem faixa): só o total.
  const total = gradeTotal(input.grade);
  const gradeRow = total <= 0 ? '' : input.facas.length > 1 ? `
    <table class="grade">
      <thead><tr><th class="rowlbl">Tam.</th>${input.facas.map((faca) => `<th>${esc(faca.label)}${faca.faixa ? `<br><small>${esc(faca.faixa)}</small>` : ''}</th>`).join('')}<th class="tot">TOT</th></tr></thead>
      <tbody><tr><td class="rowlbl">Qtd</td>${input.facas.map((faca) => `<td>${faca.pairs}</td>`).join('')}<td class="tot">${total}</td></tr></tbody>
    </table>` : `
    <table class="grade">
      <thead><tr><th class="rowlbl">Pares</th><th class="tot">TOT</th></tr></thead>
      <tbody><tr><td class="rowlbl">Qtd</td><td class="tot">${total}</td></tr></tbody>
    </table>`;
  const facaRow = '';
  return `
    <section class="ficha">
      <div class="sectitle"><span>Ficha do operador de cabedal</span></div>
      <p>${esc(input.reference)}${input.color ? ` · ${esc(input.color)}` : ''}${input.variant ? ` · ${esc(input.variant)}` : ''}</p>
      <p>${esc(input.sector)}${input.pv ? ` · ${esc(input.pv)}` : ''}${input.returnOn ? ` · volta ${esc(formatDateBR(input.returnOn))}` : ''}${input.price != null ? ` · ${esc(formatCurrency(input.price))}/par` : ''}</p>
      ${input.notes ? `<p>Obs.: ${esc(input.notes)}</p>` : ''}
      ${facaRow}
      ${gradeRow || '<p>Quantidade não informada.</p>'}
    </section>`;
}

export async function printAtelierShipment(
  serviceOrderId: string,
  options?: { partId?: string; revision?: { number: number; text: string } },
) {
  const { data: order, error } = await supabase
    .from('service_orders')
    .select('id, order_number, description, service_date, quantity, notes, target_sector, contractor_id, quoted_deadline, sale_order_id')
    .eq('id', serviceOrderId)
    .single();
  if (error) throw error;

  const { data: lines, error: lineError } = await supabase
    .from('service_order_items' as never)
    .select('id, material_name, description, color, quantity, unit_price, atelier_job_id, atelier_part_id, sale_order_id')
    .eq('service_order_id', serviceOrderId);
  if (lineError) throw lineError;
  let lineRows = (lines ?? []) as Array<{
    material_name: string | null;
    description: string | null;
    color: string | null;
    quantity: number | null;
    unit_price: number | null;
    atelier_job_id: string | null;
    atelier_part_id: string | null;
    sale_order_id: string | null;
  }>;
  if (options?.partId) {
    lineRows = lineRows.filter((line) => line.atelier_part_id === options.partId);
  }
  const printedPairs = options?.partId
    ? lineRows.reduce((sum, line) => sum + (Number(line.quantity) || 0), 0)
    : Number(order.quantity) || 0;

  const partIds = lineRows.map((line) => line.atelier_part_id).filter(Boolean);
  const { data: parts } = partIds.length
    ? await supabase.from('atelier_job_parts' as never).select('id, grade, unit_price, return_on, job_id').in('id', partIds)
    : { data: [] as Array<Record<string, unknown>> };
  const partById = new Map((parts ?? []).map((part: {
    id: string;
    grade?: unknown;
    unit_price?: number | null;
    return_on?: string | null;
    job_id?: string;
  }) => [part.id, part]));

  const jobIds = lineRows.map((line) => line.atelier_job_id).filter(Boolean);
  const { data: jobs } = jobIds.length
    ? await supabase.from('cabedal_prep_jobs' as never).select('id, technical_sheet_id, sector, reference_code, color').in('id', jobIds)
    : { data: [] as Array<Record<string, unknown>> };
  const jobById = new Map((jobs ?? []).map((job: {
    id: string;
    technical_sheet_id?: string | null;
    sector?: string;
    reference_code?: string | null;
    color?: string | null;
  }) => [job.id, job]));
  const sheetIds = [...new Set((jobs ?? []).map((job: { technical_sheet_id?: string | null }) => job.technical_sheet_id).filter(Boolean))];
  const { data: sheets } = sheetIds.length
    ? await supabase.from('technical_sheets' as never).select('id, code, name, model, image_url, images, knife_size_ranges, description').in('id', sheetIds)
    : { data: [] as Array<Record<string, unknown>> };
  const sheetById = new Map((sheets ?? []).map((sheet: {
    id: string;
    code?: string | null;
    model?: string | null;
    image_url?: string | null;
    images?: unknown;
    knife_size_ranges?: unknown;
    description?: string | null;
  }) => [sheet.id, sheet]));

  const { data: knifeRow } = await supabase
    .from('system_settings' as never)
    .select('value')
    .eq('key', 'knife_facas_default')
    .maybeSingle();
  let boundaries: FacaBoundary[] | null = null;
  try {
    const knife = knifeRow as { value?: unknown } | null;
    const raw = typeof knife?.value === 'string' ? JSON.parse(knife.value) : knife?.value;
    if (Array.isArray(raw)) boundaries = raw as FacaBoundary[];
  } catch {
    boundaries = null;
  }

  const saleIds = [...new Set(lineRows.map((line) => line.sale_order_id).filter(Boolean))];
  const { data: sales } = saleIds.length
    ? await supabase.from('sale_orders').select('id, order_number').in('id', saleIds as string[])
    : { data: [] };
  const pvById = new Map((sales ?? []).map((sale) => [sale.id, sale.order_number]));

  const { data: contractor } = await supabase
    .from('contractors')
    .select('name, trade_name, cnpj_cpf, phone')
    .eq('id', order.contractor_id)
    .maybeSingle();

  const items: ReceiptItem[] = [];
  const sections: string[] = [];
  for (const line of lineRows) {
    const part = (line.atelier_part_id ? partById.get(line.atelier_part_id) : null) as {
      grade?: unknown;
      unit_price?: number | null;
      return_on?: string | null;
    } | null;
    const job = (line.atelier_job_id ? jobById.get(line.atelier_job_id) : null) as {
      technical_sheet_id?: string | null;
    } | null;
    const sheet = (job?.technical_sheet_id ? sheetById.get(job.technical_sheet_id) : null) as {
      code?: string | null;
      model?: string | null;
      image_url?: string | null;
      images?: unknown;
      knife_size_ranges?: unknown;
      description?: string | null;
    } | null;
    const grade = asGrade(part?.grade);
    const photo = sheet ? thumbUrl(firstImage(sheet.images, sheet.image_url), 240) : null;
    const override = Array.isArray(sheet?.knife_size_ranges) ? sheet.knife_size_ranges as KnifeBucket[] : null;
    // Cabedal por tamanho (P/M/G da ficha), como o talão do setor; um tamanho só = total.
    const buckets = tamanhoBuckets(gradeSizeKeys(grade), override, boundaries);
    const porTamanho = gradeToTamanho(grade, buckets);
    items.push({
      ref_code: line.material_name,
      ref_name: line.description,
      color: line.color,
      pairs: Number(line.quantity) || gradeTotal(grade),
      size_breakdown: gradeSizeKeys(grade).length ? porTamanho : null,
      photo_url: photo ?? null,
    });
    sections.push(appendixHtml({
      reference: sheet?.code || sheet?.model || line.material_name || 'Referência',
      color: line.color,
      variant: null,
      sector: order.target_sector === 'mesa' ? 'Aviamento' : 'Costura de cabedal',
      notes: sheet?.description ?? null,
      grade,
      facas: buckets.length > 1
        ? buckets.map((bucket) => ({ label: bucket.label, faixa: tamanhoFaixa(bucket), pairs: porTamanho[bucket.label] || 0 })).filter((row) => row.pairs > 0)
        : [],
      price: part?.unit_price != null ? Number(part.unit_price) : (line.unit_price != null ? Number(line.unit_price) : null),
      returnOn: part?.return_on ?? order.quoted_deadline,
      pv: line.sale_order_id ? pvById.get(line.sale_order_id) ?? null : null,
    }));
  }

  printServiceOrderReceipt(
    {
      id: order.id,
      order_number: order.order_number,
      description: order.description,
      service_date: order.service_date,
      quantity: printedPairs,
      notes: [
        options?.revision ? `REVISÃO ${options.revision.number} — ${options.revision.text}. Vale esta via; descarte a anterior.` : null,
        options?.partId
          ? [order.notes, `Acumulado da OS: ${Number(order.quantity) || 0} pares`].filter(Boolean).join(' · ')
          : order.notes,
      ].filter(Boolean).join(' · '),
      target_sector: order.target_sector,
      quoted_deadline: order.quoted_deadline,
    },
    contractor ?? undefined,
    { items, appendixHtml: sections.join('') },
  );
}

export async function printAtelierShipments(serviceOrderIds: readonly string[]) {
  for (const id of serviceOrderIds) {
    await printAtelierShipment(id);
  }
}
