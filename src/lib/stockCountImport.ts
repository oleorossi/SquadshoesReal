/**
 * Importação da planilha de contagem física (aba "Contagem") → prévia das
 * diferenças → rascunhos da tela de Ajuste. Lógica pura (sem Supabase/React)
 * para ser testável. O saldo de verdade continua sendo gravado pelo comando de
 * estoque canônico (adjust_products), que valida concorrência e unidade.
 */

export interface CountSheetEntry {
  /** Linha da planilha (1-based, como o Excel mostra). */
  line: number;
  id: string | null;
  sku: string | null;
  counted: number | null;
  /** Texto cru do "Contado" — para explicar quando não deu pra ler. */
  rawCounted: string;
  /** "Saldo no sistema" que estava na planilha quando ela foi gerada. */
  sheetSystemQty: number | null;
}

export interface CountCatalogItem {
  id: string;
  sku: string | null;
  name: string;
  color: string | null;
  unit: string | null;
  quantity: number;
  reserved_stock: number;
  unit_price: number;
  /** Solado/produto com grade por numeração: não entra por total. */
  graded: boolean;
}

export type CountSkipReason =
  | 'nao_encontrado'
  | 'grade'
  | 'quantidade_invalida'
  | 'negativo'
  | 'fracionado'
  | 'duplicado';

export const COUNT_SKIP_LABEL: Record<CountSkipReason, string> = {
  nao_encontrado: 'material não encontrado (ID/SKU)',
  grade: 'solado por numeração — ajuste pela grade',
  quantidade_invalida: '"Contado" não é um número',
  negativo: 'quantidade negativa',
  fracionado: 'unidade aceita só número inteiro',
  duplicado: 'material repetido na planilha (vale a 1ª linha)',
};

export interface CountPreviewRow {
  line: number;
  product: CountCatalogItem;
  current: number;
  counted: number;
  delta: number;
  value: number;
  /** O saldo mudou entre a geração da planilha e agora. */
  changedSinceSheet: boolean;
  /** O contado fica abaixo do que já está reservado para produção. */
  belowReserved: boolean;
}

export interface CountPreview {
  rows: CountPreviewRow[];
  unchanged: number;
  blank: number;
  skipped: Array<{ line: number; sku: string | null; reason: CountSkipReason }>;
  totals: {
    entradas: number;
    baixas: number;
    valorEntradas: number;
    valorBaixas: number;
  };
}

const DISCRETE_UNITS = new Set(['un', 'par', 'pc', 'pç', 'peça', 'cx']);

const norm = (s: unknown) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();

/** Lê "1.234,5", "1234.5", 12 (número) → number. Vazio → null. Lixo → NaN. */
export function parseCountNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : Number.NaN;
  let s = String(raw).trim();
  if (s === '') return null;
  s = s.replace(/\s/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return Number.NaN;
  return Number(s);
}

/**
 * Converte as linhas cruas da aba (array de arrays, como `sheet_to_json` com
 * `header: 1` devolve) em entradas. Acha o cabeçalho pelo nome das colunas,
 * então a ordem das colunas pode mudar.
 */
export function parseCountSheet(rows: unknown[][]): CountSheetEntry[] {
  const headerIdx = rows.findIndex((r) => Array.isArray(r) && r.some((c) => norm(c) === 'contado'));
  if (headerIdx < 0) {
    throw new Error('Não achei a coluna "Contado". Use a planilha de contagem gerada pelo sistema.');
  }
  const header = rows[headerIdx].map(norm);
  const col = (pred: (h: string) => boolean) => header.findIndex(pred);
  const cId = col((h) => h.startsWith('id'));
  const cSku = col((h) => h === 'sku');
  const cCount = col((h) => h === 'contado');
  const cSys = col((h) => h.startsWith('saldo no sistema') || h === 'saldo');
  if (cId < 0 && cSku < 0) {
    throw new Error('A planilha precisa da coluna "SKU" ou "ID (não alterar)".');
  }
  const out: CountSheetEntry[] = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const id = cId >= 0 ? String(r[cId] ?? '').trim() || null : null;
    const sku = cSku >= 0 ? String(r[cSku] ?? '').trim() || null : null;
    if (!id && !sku) continue;
    const rawC = r[cCount];
    const counted = parseCountNumber(rawC);
    const sys = cSys >= 0 ? parseCountNumber(r[cSys]) : null;
    out.push({
      line: i + 1,
      id,
      sku,
      counted,
      rawCounted: rawC === null || rawC === undefined ? '' : String(rawC),
      sheetSystemQty: sys !== null && Number.isFinite(sys) ? sys : null,
    });
  }
  return out;
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;

export function buildCountPreview(entries: CountSheetEntry[], catalog: CountCatalogItem[]): CountPreview {
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const bySku = new Map<string, CountCatalogItem>();
  for (const p of catalog) if (p.sku) bySku.set(norm(p.sku), p);

  const preview: CountPreview = {
    rows: [],
    unchanged: 0,
    blank: 0,
    skipped: [],
    totals: { entradas: 0, baixas: 0, valorEntradas: 0, valorBaixas: 0 },
  };
  const seen = new Set<string>();

  for (const e of entries) {
    if (e.counted === null) {
      preview.blank++;
      continue;
    }
    const product = (e.id && byId.get(e.id)) || (e.sku ? bySku.get(norm(e.sku)) : undefined);
    const skip = (reason: CountSkipReason) => preview.skipped.push({ line: e.line, sku: e.sku, reason });
    if (!product) { skip('nao_encontrado'); continue; }
    if (Number.isNaN(e.counted)) { skip('quantidade_invalida'); continue; }
    if (e.counted < 0) { skip('negativo'); continue; }
    if (product.graded) { skip('grade'); continue; }
    if (DISCRETE_UNITS.has(norm(product.unit)) && !Number.isInteger(e.counted)) { skip('fracionado'); continue; }
    if (seen.has(product.id)) { skip('duplicado'); continue; }
    seen.add(product.id);

    const current = Number(product.quantity) || 0;
    const counted = round4(e.counted);
    const delta = round4(counted - current);
    if (delta === 0) { preview.unchanged++; continue; }
    const value = Math.round(delta * (Number(product.unit_price) || 0) * 100) / 100;
    preview.rows.push({
      line: e.line,
      product,
      current,
      counted,
      delta,
      value,
      changedSinceSheet: e.sheetSystemQty !== null && round4(e.sheetSystemQty) !== round4(current),
      belowReserved: counted < (Number(product.reserved_stock) || 0),
    });
    if (delta > 0) {
      preview.totals.entradas++;
      preview.totals.valorEntradas += value;
    } else {
      preview.totals.baixas++;
      preview.totals.valorBaixas += value;
    }
  }
  preview.totals.valorEntradas = Math.round(preview.totals.valorEntradas * 100) / 100;
  preview.totals.valorBaixas = Math.round(preview.totals.valorBaixas * 100) / 100;
  preview.rows.sort((a, b) => Math.abs(b.value) - Math.abs(a.value) || Math.abs(b.delta) - Math.abs(a.delta));
  return preview;
}

/** Rascunhos no formato da tela de Ajuste (productId → texto do novo saldo). */
export function previewToDrafts(preview: CountPreview): Record<string, string> {
  const drafts: Record<string, string> = {};
  for (const r of preview.rows) drafts[r.product.id] = String(r.counted);
  return drafts;
}

// ── Movimentar (Entrada / Saída / Ajuste) ──────────────────────────────────

export type MovementKind = 'entrada' | 'saida' | 'ajuste';

export interface MovementReason {
  key: string;
  label: string;
  needsDetail?: boolean;
}

export const MOVEMENT_REASONS: Record<MovementKind, MovementReason[]> = {
  entrada: [
    { key: 'sobra_producao', label: 'Sobra / devolução da produção' },
    { key: 'devolucao_cliente', label: 'Devolução de cliente', needsDetail: true },
    { key: 'compra_sem_oc', label: 'Compra sem OC', needsDetail: true },
    { key: 'transferencia', label: 'Transferência recebida', needsDetail: true },
    { key: 'outro', label: 'Outro motivo', needsDetail: true },
  ],
  saida: [
    { key: 'perda', label: 'Perda / avaria', needsDetail: true },
    { key: 'consumo_manual', label: 'Consumo manual (OP / PV)' },
    { key: 'amostra', label: 'Amostra / mostruário', needsDetail: true },
    { key: 'transferencia', label: 'Transferência enviada', needsDetail: true },
    { key: 'outro', label: 'Outro motivo', needsDetail: true },
  ],
  ajuste: [
    { key: 'inventario', label: 'Inventário (contagem física)' },
    { key: 'erro_lcto', label: 'Correção de lançamento', needsDetail: true },
  ],
};

export const MOVEMENT_KIND_LABEL: Record<MovementKind, string> = {
  entrada: 'Entrada',
  saida: 'Saída',
  ajuste: 'Ajuste / Inventário',
};

export interface MovementPlan {
  ok: boolean;
  error?: string;
  newQty: number;
  delta: number;
  description: string;
  enforceReserved: boolean;
}

/**
 * Calcula o saldo novo e o texto de auditoria. Entrada/Saída recebem a
 * QUANTIDADE movimentada; Ajuste recebe o SALDO CONTADO.
 */
export function planMovement(input: {
  kind: MovementKind;
  current: number;
  reserved: number;
  unit: string | null;
  qty: number | null;
  reasonKey: string;
  detail?: string;
  orderNumber?: string;
}): MovementPlan {
  const { kind, current, reserved } = input;
  const base = { ok: false, newQty: current, delta: 0, description: '', enforceReserved: kind === 'saida' };
  const reason = MOVEMENT_REASONS[kind].find((r) => r.key === input.reasonKey);
  if (!reason) return { ...base, error: 'Escolha o motivo.' };
  const detail = (input.detail ?? '').trim();
  if (reason.needsDetail && !detail) return { ...base, error: `Descreva o motivo "${reason.label}".` };
  const qty = input.qty;
  if (qty === null || !Number.isFinite(qty)) return { ...base, error: 'Informe a quantidade.' };
  if (qty < 0) return { ...base, error: 'Use número positivo — o botão já diz se entra ou sai.' };
  if (kind !== 'ajuste' && qty === 0) return { ...base, error: 'Quantidade precisa ser maior que zero.' };
  if (DISCRETE_UNITS.has(norm(input.unit)) && !Number.isInteger(qty)) {
    return { ...base, error: `"${input.unit}" aceita só número inteiro.` };
  }
  const u = input.unit ? ` ${input.unit}` : '';
  const newQty = round4(kind === 'entrada' ? current + qty : kind === 'saida' ? current - qty : qty);
  const delta = round4(newQty - current);
  if (newQty < 0) return { ...base, error: `Saída maior que o saldo (${current}${u}).` };
  if (kind === 'saida' && newQty < reserved) {
    const livre = Math.max(0, round4(current - reserved));
    return { ...base, error: `Só ${livre}${u} estão livres; o resto está reservado para OP.` };
  }
  if (kind === 'ajuste' && delta === 0) return { ...base, error: 'O contado é igual ao saldo — nada a ajustar.' };
  const order = (input.orderNumber ?? '').trim();
  const description = [
    `${MOVEMENT_KIND_LABEL[kind]} — ${reason.label}`,
    detail || null,
    order ? `Pedido: ${order}` : null,
  ].filter(Boolean).join(' | ');
  return { ok: true, newQty, delta, description, enforceReserved: kind === 'saida' };
}
