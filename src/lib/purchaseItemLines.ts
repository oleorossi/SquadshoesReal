/**
 * Itens de compra — visão por LINHA de OC (só leitura).
 *
 * Lógica pura: normaliza as linhas de `purchase_order_items` de OCs não
 * canceladas, classifica (tipo, cor, fornecedor), filtra de forma combinável,
 * agrupa (pedido / fornecedor / cor / tipo) e soma. Nada aqui grava no banco.
 *
 * Unidades: a linha da OC já guarda a quantidade na unidade de COMPRA
 * (ex.: Elástico 6MM = 216 m, enquanto o estoque é em cm). Só convertemos
 * quando a própria linha vem em cm/mm/g/ml, mantendo o total (qtd × preço).
 */

export type RawPurchaseItemRow = {
  id: string;
  purchase_order_id: string;
  quantity: number | string | null;
  unit: string | null;
  unit_price: number | string | null;
  color: string | null;
  grade?: Record<string, number> | null;
  strap_variant_id?: string | null;
  box_type_id?: string | null;
  products?: {
    name?: string | null;
    sku?: string | null;
    category?: string | null;
    color?: string | null;
    color_hex?: string | null;
    supplier_color_code?: string | null;
  } | null;
  box_types?: { nome?: string | null } | null;
  purchase_orders: {
    id: string;
    order_number: string;
    status: string;
    approval_status?: string | null;
    supplier_id?: string | null;
    supplier_name?: string | null;
    source_type?: string | null;
    source_pv_ids?: string[] | null;
    notes?: string | null;
    created_at: string;
    promised_date?: string | null;
  };
};

export type PvLookup = { id: string; order_number?: string | null; status?: string | null; deleted_at?: string | null };

export const NO_SUPPLIER_LABEL = 'A definir';
export const NO_COLOR_LABEL = 'Sem cor';
export const NO_PV_LABEL = 'Sem pedido';

export type PurchaseItemLine = {
  id: string;
  ocId: string;
  ocNumber: string;
  ocStatus: string;
  statusLabel: string;
  supplierId: string | null;
  supplier: string;
  pvIds: string[];
  pvLabels: string[];
  shared: boolean;
  material: string;
  sku: string;
  color: string;
  colorHex: string | null;
  tipo: string;
  isTira: boolean;
  isStrapDemand: boolean;
  qty: number;
  unit: string;
  unitPrice: number;
  total: number;
  grade: Record<string, number> | null;
  createdAt: string;
};

const STATUS_LABELS: Record<string, string> = {
  approved: 'Aprovada',
  draft: 'Rascunho',
  suggested: 'Sugerida',
  pending: 'Pendente',
  sent: 'Enviada',
  parcial: 'Parcial',
  received: 'Recebida',
  cancelled: 'Cancelada',
  canceled: 'Cancelada',
};

export function statusLabelOf(status: string): string {
  return STATUS_LABELS[(status || '').toLowerCase()] ?? status ?? '—';
}

const TIPO_BY_CATEGORY: Record<string, string> = {
  solado: 'Solado',
  palmilha: 'Palmilha',
  'forração da palmilha': 'Forração',
  'forracao da palmilha': 'Forração',
  cabedal: 'Cabedal',
  componente: 'Componente',
  embalagem: 'Embalagem',
};

export const TIPO_ORDER = ['Tira', 'Cabedal', 'Forração', 'Palmilha', 'Solado', 'Componente', 'Embalagem'];

function toNum(v: unknown): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '0'));
  return Number.isFinite(n) ? n : 0;
}

export function money2(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

/** Converte para a unidade comercial (cm/mm→m, g→kg, ml→l). Total preservado. */
export function normalizeUnit(qty: number, unit: string | null | undefined, unitPrice: number) {
  const u = (unit || '').trim().toLowerCase();
  switch (u) {
    case 'cm': return { qty: qty / 100, unit: 'm', unitPrice: unitPrice * 100 };
    case 'mm': return { qty: qty / 1000, unit: 'm', unitPrice: unitPrice * 1000 };
    case 'g': return { qty: qty / 1000, unit: 'kg', unitPrice: unitPrice * 1000 };
    case 'ml': return { qty: qty / 1000, unit: 'l', unitPrice: unitPrice * 1000 };
    case 'par': case 'pares': case 'pr': return { qty, unit: 'par', unitPrice };
    case '': return { qty, unit: 'un', unitPrice };
    default: return { qty, unit: u, unitPrice };
  }
}

export function unitDisplay(unit: string, qty: number): string {
  if (unit === 'par') return qty === 1 ? 'par' : 'pares';
  return unit;
}

export function formatQty(qty: number, unit: string): string {
  const whole = Math.abs(qty - Math.round(qty)) < 0.005;
  const digits = (unit === 'un' || unit === 'par') && whole ? 0 : 2;
  return qty.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

const STRAP_NOTE = /pedido de tiras/i;

export function classifyTipo(row: RawPurchaseItemRow): { tipo: string; isTira: boolean } {
  const po = row.purchase_orders;
  const isTira =
    po.source_type === 'strap_demand' || !!row.strap_variant_id || STRAP_NOTE.test(po.notes || '');
  if (isTira) return { tipo: 'Tira', isTira: true };
  if (row.box_type_id && !row.products) return { tipo: 'Embalagem', isTira: false };
  const cat = (row.products?.category || '').trim();
  return { tipo: TIPO_BY_CATEGORY[cat.toLowerCase()] ?? (cat || 'Outros'), isTira: false };
}

export function buildPurchaseItemLines(
  rows: RawPurchaseItemRow[],
  pvs: PvLookup[],
  opcoes?: { incluirCanceladas?: boolean },
): PurchaseItemLine[] {
  const pvById = new Map(pvs.map((p) => [p.id, p]));
  const out: PurchaseItemLine[] = [];
  for (const r of rows) {
    const po = r.purchase_orders;
    if (!po) continue;
    const status = (po.status || '').toLowerCase();
    if (!opcoes?.incluirCanceladas && (status === 'cancelled' || status === 'canceled')) continue;
    const n = normalizeUnit(toNum(r.quantity), r.unit, toNum(r.unit_price));
    const { tipo, isTira } = classifyTipo(r);
    const pvIds = po.source_pv_ids ?? [];
    const colorRaw = (r.color || r.products?.color || '').trim();
    out.push({
      id: r.id,
      ocId: po.id,
      ocNumber: po.order_number,
      ocStatus: status,
      statusLabel: statusLabelOf(status),
      supplierId: po.supplier_id ?? null,
      supplier: po.supplier_id ? (po.supplier_name || NO_SUPPLIER_LABEL) : NO_SUPPLIER_LABEL,
      pvIds,
      pvLabels: pvIds.map((id) => pvById.get(id)?.order_number || id),
      shared: pvIds.length > 1,
      material: (r.products?.name || r.box_types?.nome || '—').trim(),
      sku: (r.products?.sku || '').trim(),
      color: colorRaw ? colorRaw.toUpperCase() : NO_COLOR_LABEL,
      colorHex: r.products?.color_hex ?? null,
      tipo,
      isTira,
      isStrapDemand: po.source_type === 'strap_demand',
      qty: n.qty,
      unit: n.unit,
      unitPrice: n.unitPrice,
      total: toNum(r.quantity) * toNum(r.unit_price),
      grade: r.grade && Object.keys(r.grade).length > 0 ? r.grade : null,
      createdAt: po.created_at,
    });
  }
  return out;
}

// ── Filtros ────────────────────────────────────────────────────────────────

export type GroupBy = 'pedido' | 'fornecedor' | 'cor' | 'tipo' | 'lista';

export type ItemFilters = {
  pvs: string[];
  fornecedores: string[];
  cores: string[];
  tipos: string[];
  status: string[];
  q: string;
};

export const EMPTY_FILTERS: ItemFilters = { pvs: [], fornecedores: [], cores: [], tipos: [], status: [], q: '' };

function norm(s: string): string {
  return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

export function lineMatchesQuery(l: PurchaseItemLine, q: string): boolean {
  const terms = norm(q).split(/[\s/]+/).filter(Boolean);
  if (terms.length === 0) return true;
  const hay = norm([l.material, l.sku, l.color, l.supplier, l.ocNumber, l.tipo, l.pvLabels.join(' ')].join(' '));
  return terms.every((t) => hay.includes(t));
}

/** Tira de demanda automática só entra com o filtro Tipo = Tira; recebidas só se pedidas. */
export function filterLines(lines: PurchaseItemLine[], f: ItemFilters): PurchaseItemLine[] {
  const includeStrapDemand = f.tipos.includes('Tira');
  return lines.filter((l) => {
    if (l.isStrapDemand && !includeStrapDemand) return false;
    if (f.status.length === 0 ? l.ocStatus === 'received' : !f.status.includes(l.ocStatus)) return false;
    if (f.pvs.length && !(l.pvLabels.length ? l.pvLabels : [NO_PV_LABEL]).some((p) => f.pvs.includes(p))) return false;
    if (f.fornecedores.length && !f.fornecedores.includes(l.supplier)) return false;
    if (f.cores.length && !f.cores.includes(l.color)) return false;
    if (f.tipos.length && !f.tipos.includes(l.tipo)) return false;
    return lineMatchesQuery(l, f.q);
  });
}

export function hasActiveFilters(f: ItemFilters): boolean {
  return !!(f.pvs.length || f.fornecedores.length || f.cores.length || f.tipos.length || f.status.length || f.q.trim());
}

// ── Opções dos filtros (contagem sobre o universo visível por padrão) ──────

export type FilterOption = { value: string; label: string; count: number; hex?: string | null };

function countBy(lines: PurchaseItemLine[], key: (l: PurchaseItemLine) => string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of lines) for (const k of new Set(key(l))) m.set(k, (m.get(k) ?? 0) + 1);
  return m;
}

export function buildFilterOptions(all: PurchaseItemLine[]) {
  const base = all.filter((l) => !l.isStrapDemand);
  const strapDemand = all.filter((l) => l.isStrapDemand);
  const pickLines = [...base, ...strapDemand];
  const collator = new Intl.Collator('pt-BR');
  const mk = (m: Map<string, number>, sort: (a: string, b: string) => number): FilterOption[] =>
    [...m.entries()].map(([value, count]) => ({ value, label: value, count })).sort((a, b) => sort(a.value, b.value));

  const pvCounts = countBy(pickLines, (l) => (l.pvLabels.length ? l.pvLabels : [NO_PV_LABEL]));
  const pvs = mk(pvCounts, (a, b) =>
    a === NO_PV_LABEL ? 1 : b === NO_PV_LABEL ? -1 : collator.compare(b, a));
  const fornecedores = mk(countBy(pickLines, (l) => [l.supplier]), (a, b) =>
    a === NO_SUPPLIER_LABEL ? 1 : b === NO_SUPPLIER_LABEL ? -1 : collator.compare(a, b));
  const hexByColor = new Map<string, string | null>();
  for (const l of pickLines) if (!hexByColor.get(l.color) && l.colorHex) hexByColor.set(l.color, l.colorHex);
  const cores = mk(countBy(pickLines, (l) => [l.color]), (a, b) =>
    a === NO_COLOR_LABEL ? 1 : b === NO_COLOR_LABEL ? -1 : collator.compare(a, b))
    .map((o) => ({ ...o, hex: hexByColor.get(o.value) ?? null }));
  const tipos = mk(countBy(pickLines, (l) => [l.tipo]), (a, b) => {
    const ia = TIPO_ORDER.indexOf(a); const ib = TIPO_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || collator.compare(a, b);
  });
  const statusCounts = countBy(pickLines, (l) => [l.ocStatus]);
  const statusOrder = ['approved', 'draft', 'suggested', 'pending', 'sent', 'parcial', 'received'];
  const status = [...statusCounts.entries()]
    .map(([value, count]) => ({ value, label: statusLabelOf(value), count }))
    .sort((a, b) => (statusOrder.indexOf(a.value) + 100) % 100 - (statusOrder.indexOf(b.value) + 100) % 100);
  return { pvs, fornecedores, cores, tipos, status };
}

// ── Agrupamento e totais ───────────────────────────────────────────────────

export type QtyByUnit = { unit: string; qty: number }[];

export type ItemGroup = {
  key: string;
  label: string;
  lines: PurchaseItemLine[];
  total: number;
  qtyByUnit: QtyByUnit;
};

function sumQty(lines: PurchaseItemLine[]): QtyByUnit {
  const m = new Map<string, number>();
  for (const l of lines) m.set(l.unit, (m.get(l.unit) ?? 0) + l.qty);
  const order = ['m', 'par', 'un', 'kg', 'l'];
  return [...m.entries()]
    .map(([unit, qty]) => ({ unit, qty }))
    .sort((a, b) => (order.indexOf(a.unit) < 0 ? 99 : order.indexOf(a.unit)) - (order.indexOf(b.unit) < 0 ? 99 : order.indexOf(b.unit)));
}

function sortLines(lines: PurchaseItemLine[]): PurchaseItemLine[] {
  const collator = new Intl.Collator('pt-BR');
  return lines.slice().sort((a, b) => {
    const ta = TIPO_ORDER.indexOf(a.tipo); const tb = TIPO_ORDER.indexOf(b.tipo);
    return (ta < 0 ? 99 : ta) - (tb < 0 ? 99 : tb)
      || collator.compare(a.material, b.material)
      || collator.compare(a.color, b.color)
      || collator.compare(a.ocNumber, b.ocNumber);
  });
}

function groupKeyOf(l: PurchaseItemLine, by: GroupBy): string {
  switch (by) {
    case 'pedido': return l.pvLabels.length ? l.pvLabels.join(' + ') : NO_PV_LABEL;
    case 'fornecedor': return l.supplier;
    case 'cor': return l.color;
    case 'tipo': return l.tipo;
    default: return 'Todos os itens';
  }
}

export function groupLines(lines: PurchaseItemLine[], by: GroupBy): ItemGroup[] {
  const collator = new Intl.Collator('pt-BR');
  const bucket = new Map<string, PurchaseItemLine[]>();
  for (const l of lines) {
    const k = groupKeyOf(l, by);
    if (!bucket.has(k)) bucket.set(k, []);
    bucket.get(k)!.push(l);
  }
  const groups: ItemGroup[] = [...bucket.entries()].map(([key, ls]) => ({
    key,
    label: key,
    lines: sortLines(ls),
    total: ls.reduce((s, l) => s + l.total, 0),
    qtyByUnit: sumQty(ls),
  }));
  groups.sort((a, b) => {
    if (by === 'pedido') return collator.compare(b.key, a.key);
    if (by === 'tipo') {
      const ia = TIPO_ORDER.indexOf(a.key); const ib = TIPO_ORDER.indexOf(b.key);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || collator.compare(a.key, b.key);
    }
    if (a.key === NO_SUPPLIER_LABEL || a.key === NO_COLOR_LABEL) return 1;
    if (b.key === NO_SUPPLIER_LABEL || b.key === NO_COLOR_LABEL) return -1;
    return collator.compare(a.key, b.key);
  });
  return groups;
}

export type ItemsSummary = {
  lineCount: number;
  ocCount: number;
  total: number;
  qtyByUnit: QtyByUnit;
  pvCount: number;
  sharedCount: number;
};

export function summarizeLines(lines: PurchaseItemLine[]): ItemsSummary {
  return {
    lineCount: lines.length,
    ocCount: new Set(lines.map((l) => l.ocId)).size,
    total: lines.reduce((s, l) => s + l.total, 0),
    qtyByUnit: sumQty(lines),
    pvCount: new Set(lines.flatMap((l) => l.pvLabels)).size,
    sharedCount: lines.filter((l) => l.shared).length,
  };
}

// ── URL ↔ filtros ──────────────────────────────────────────────────────────

const PARAM = { pvs: 'pv', fornecedores: 'fornecedor', cores: 'cor', tipos: 'tipo', status: 'status', q: 'q' } as const;
const GROUP_VALUES: GroupBy[] = ['pedido', 'fornecedor', 'cor', 'tipo', 'lista'];

export function filtersFromParams(p: URLSearchParams): { filters: ItemFilters; groupBy: GroupBy } {
  const list = (k: string) => (p.get(k) || '').split('|').map((s) => s.trim()).filter(Boolean);
  const g = p.get('agrupar') as GroupBy | null;
  return {
    filters: {
      pvs: list(PARAM.pvs), fornecedores: list(PARAM.fornecedores), cores: list(PARAM.cores),
      tipos: list(PARAM.tipos), status: list(PARAM.status), q: p.get(PARAM.q) || '',
    },
    groupBy: g && GROUP_VALUES.includes(g) ? g : (list(PARAM.pvs).length === 1 ? 'fornecedor' : 'pedido'),
  };
}

export function paramsFromFilters(f: ItemFilters, groupBy: GroupBy): URLSearchParams {
  const p = new URLSearchParams();
  (Object.keys(PARAM) as (keyof typeof PARAM)[]).forEach((k) => {
    if (k === 'q') { if (f.q.trim()) p.set('q', f.q.trim()); return; }
    if (f[k].length) p.set(PARAM[k], f[k].join('|'));
  });
  p.set('agrupar', groupBy);
  return p;
}

export function describeFilters(f: ItemFilters): string {
  const parts: string[] = [];
  if (f.pvs.length) parts.push(`Pedido: ${f.pvs.join(', ')}`);
  if (f.fornecedores.length) parts.push(`Fornecedor: ${f.fornecedores.join(', ')}`);
  if (f.cores.length) parts.push(`Cor: ${f.cores.join(', ')}`);
  if (f.tipos.length) parts.push(`Tipo: ${f.tipos.join(', ')}`);
  if (f.status.length) parts.push(`Status: ${f.status.map(statusLabelOf).join(', ')}`);
  if (f.q.trim()) parts.push(`Busca: “${f.q.trim()}”`);
  return parts.length ? parts.join(' · ') : 'Todos os itens de OCs em aberto';
}
