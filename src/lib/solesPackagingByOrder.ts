/**
 * Solados e embalagem por pedido (PV × OP) — tipos e cálculos puros.
 *
 * RPCs (migration 20270104050000_solados_embalagem_por_pedido):
 *   - pv_sole_packaging_lines(p_sale_order_ids)  → uma linha por OP
 *   - sole_packaging_integrity_report()          → pendências do setor
 *
 * Tudo aqui é leitura: a tela não grava nada. A baixa de solado continua na
 * Solagem e o débito de caixa continua no plano de embalagem da OP.
 */

export interface PackagingPlanItem {
  packaging_type: string | null;
  box_type_id: string | null;
  box_name: string | null;
  unit: string | null;
  pairs_per_package: number | null;
  required: number | null;
  debited: number;
  remaining: number | null;
  available: number | null;
  on_order: number;
  status: string | null;
}

export interface SolePackagingLine {
  sale_order_id: string;
  sale_order_number: string;
  sale_order_status: string;
  client_name: string | null;
  billing_week: string | null;
  packaging_mode: string | null;
  order_id: string;
  order_number: string;
  order_status: string;
  reference_id: string | null;
  reference_code: string | null;
  color: string | null;
  pairs: number;
  sole_group_id: string | null;
  sole_group_name: string | null;
  sole_product_id: string | null;
  sole_sku: string | null;
  sole_color: string | null;
  sole_pending_grade: Record<string, number>;
  sole_pending_pairs: number;
  sole_debited_pairs: number;
  sole_stock_grade: Record<string, number>;
  sole_stock_pairs: number;
  sole_short_pairs: number;
  sole_on_order_pv: number;
  solagem_processed: number;
  packaging: PackagingPlanItem[];
  issues: string[];
}

export interface IntegrityIssue {
  code: string;
  severity: 'alta' | 'media' | 'baixa' | string;
  title: string;
  subject: string | null;
  detail: string | null;
  quantity: number | null;
  action: string | null;
}

const n = (v: unknown): number => {
  const x = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
};
const nOrNull = (v: unknown): number | null => (v == null || v === '' ? null : n(v));

function gradeOf(v: unknown): Record<string, number> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, number> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (k.startsWith('_')) continue;
    out[k] = n(val);
  }
  return out;
}

export function mapPackagingItem(raw: Record<string, unknown>): PackagingPlanItem {
  return {
    packaging_type: (raw.packaging_type as string) ?? null,
    box_type_id: (raw.box_type_id as string) ?? null,
    box_name: (raw.box_name as string) ?? null,
    unit: (raw.unit as string) ?? null,
    pairs_per_package: nOrNull(raw.pairs_per_package),
    required: nOrNull(raw.required),
    debited: n(raw.debited),
    remaining: nOrNull(raw.remaining),
    available: nOrNull(raw.available),
    on_order: n(raw.on_order),
    status: (raw.status as string) ?? null,
  };
}

export function mapLine(raw: Record<string, unknown>): SolePackagingLine {
  return {
    sale_order_id: String(raw.sale_order_id ?? ''),
    sale_order_number: String(raw.sale_order_number ?? ''),
    sale_order_status: String(raw.sale_order_status ?? ''),
    client_name: (raw.client_name as string) ?? null,
    billing_week: (raw.billing_week as string) ?? null,
    packaging_mode: (raw.packaging_mode as string) ?? null,
    order_id: String(raw.order_id ?? ''),
    order_number: String(raw.order_number ?? ''),
    order_status: String(raw.order_status ?? ''),
    reference_id: (raw.reference_id as string) ?? null,
    reference_code: (raw.reference_code as string) ?? null,
    color: (raw.color as string) ?? null,
    pairs: n(raw.pairs),
    sole_group_id: (raw.sole_group_id as string) ?? null,
    sole_group_name: (raw.sole_group_name as string) ?? null,
    sole_product_id: (raw.sole_product_id as string) ?? null,
    sole_sku: (raw.sole_sku as string) ?? null,
    sole_color: (raw.sole_color as string) ?? null,
    sole_pending_grade: gradeOf(raw.sole_pending_grade),
    sole_pending_pairs: n(raw.sole_pending_pairs),
    sole_debited_pairs: n(raw.sole_debited_pairs),
    sole_stock_grade: gradeOf(raw.sole_stock_grade),
    sole_stock_pairs: n(raw.sole_stock_pairs),
    sole_short_pairs: n(raw.sole_short_pairs),
    sole_on_order_pv: n(raw.sole_on_order_pv),
    solagem_processed: n(raw.solagem_processed),
    packaging: Array.isArray(raw.packaging)
      ? (raw.packaging as Record<string, unknown>[]).map(mapPackagingItem)
      : [],
    issues: Array.isArray(raw.issues) ? (raw.issues as string[]) : [],
  };
}

export function mapIssue(raw: Record<string, unknown>): IntegrityIssue {
  return {
    code: String(raw.code ?? ''),
    severity: String(raw.severity ?? 'baixa'),
    title: String(raw.title ?? ''),
    subject: (raw.subject as string) ?? null,
    detail: (raw.detail as string) ?? null,
    quantity: nOrNull(raw.quantity),
    action: (raw.action as string) ?? null,
  };
}

/** OP já passou de todos os setores (não entra na separação do dia). */
export function isClosedOrder(status: string): boolean {
  return ['Finalizado', 'Concluído', 'Cancelado'].includes(status);
}

/** Caixas que faltam no físico para esta OP (soma de todos os tipos do modo). */
export function boxShort(item: PackagingPlanItem): number {
  const remaining = item.remaining ?? 0;
  return Math.max(remaining - Math.max(item.available ?? 0, 0), 0);
}

export const ISSUE_LABEL: Record<string, string> = {
  falta_solado: 'Falta solado',
  falta_caixa: 'Falta caixa',
  solado_sem_grade: 'Solado sem grade',
  sem_empenho_solado: 'Sem empenho de solado',
  ficha_sem_solado: 'Ficha sem solado',
  solagem_sem_baixa: 'Solagem sem baixa',
  embalagem_nao_configurada: 'Caixa não configurada',
};

export const PACKAGING_MODE_LABEL: Record<string, string> = {
  colmeia: 'Colmeia',
  individual: 'Individual',
  individual_master: 'Individual + master',
  individual_fitilho: 'Individual + fitilho',
  individual_amarrado: 'Individual amarrado',
};

export const PACKAGING_STATUS_LABEL: Record<string, string> = {
  ok: 'Baixada',
  parcial: 'Baixa parcial',
  sem_estoque: 'Sem estoque',
  estoque_parcial: 'Estoque parcial',
  sem_debito: 'Sem baixa',
  nao_aplicavel: 'Não se aplica',
  sem_caixa: 'Sem caixa na linha',
  caixa_inativa: 'Caixa inativa',
  tipo_caixa_incompativel: 'Tipo de caixa errado',
  sem_solado: 'Ficha sem solado',
  modo_embalagem_invalido: 'Modo inválido',
};

export interface OrderGroup {
  sale_order_id: string;
  sale_order_number: string;
  sale_order_status: string;
  client_name: string | null;
  billing_week: string | null;
  packaging_mode: string | null;
  lines: SolePackagingLine[];
  pairs: number;
  solePending: number;
  soleShort: number;
  soleOnOrder: number;
  boxesRemaining: number;
  boxesShort: number;
  boxesOnOrder: number;
  issues: string[];
}

/** Agrupa as linhas por PV preservando a ordem do banco (semana de faturamento). */
export function groupByOrder(lines: SolePackagingLine[]): OrderGroup[] {
  const map = new Map<string, OrderGroup>();
  const soleOnOrderSeen = new Map<string, Set<string>>();
  const boxOnOrderSeen = new Map<string, Set<string>>();
  for (const l of lines) {
    let g = map.get(l.sale_order_id);
    if (!g) {
      g = {
        sale_order_id: l.sale_order_id,
        sale_order_number: l.sale_order_number,
        sale_order_status: l.sale_order_status,
        client_name: l.client_name,
        billing_week: l.billing_week,
        packaging_mode: l.packaging_mode,
        lines: [],
        pairs: 0,
        solePending: 0,
        soleShort: 0,
        soleOnOrder: 0,
        boxesRemaining: 0,
        boxesShort: 0,
        boxesOnOrder: 0,
        issues: [],
      };
      map.set(l.sale_order_id, g);
      soleOnOrderSeen.set(l.sale_order_id, new Set());
      boxOnOrderSeen.set(l.sale_order_id, new Set());
    }
    g.lines.push(l);
    g.pairs += l.pairs;
    g.solePending += l.sole_pending_pairs;
    g.soleShort += l.sole_short_pairs;
    // A OC do PV é por solado, não por OP: conta uma vez por SKU.
    const seenSole = soleOnOrderSeen.get(l.sale_order_id)!;
    if (l.sole_product_id && !seenSole.has(l.sole_product_id)) {
      seenSole.add(l.sole_product_id);
      g.soleOnOrder += l.sole_on_order_pv;
    }
    const seenBox = boxOnOrderSeen.get(l.sale_order_id)!;
    for (const p of l.packaging) {
      g.boxesRemaining += p.remaining ?? 0;
      if (p.box_type_id && !seenBox.has(p.box_type_id)) {
        seenBox.add(p.box_type_id);
        g.boxesOnOrder += p.on_order;
      }
    }
    for (const i of l.issues) if (!g.issues.includes(i)) g.issues.push(i);
  }
  // Falta de caixa do PV = o que o PV precisa menos o físico (o físico é um só
  // por caixa; somar a falta de cada OP contaria o mesmo estoque várias vezes).
  for (const g of map.values()) {
    const byBox = new Map<string, { remaining: number; available: number }>();
    for (const l of g.lines) {
      for (const p of l.packaging) {
        if (!p.box_type_id) continue;
        const cur = byBox.get(p.box_type_id) ?? { remaining: 0, available: Math.max(p.available ?? 0, 0) };
        cur.remaining += p.remaining ?? 0;
        byBox.set(p.box_type_id, cur);
      }
    }
    g.boxesShort = [...byBox.values()].reduce((s, b) => s + Math.max(b.remaining - b.available, 0), 0);
  }
  return [...map.values()];
}

export interface SectorTotals {
  orders: number;
  ops: number;
  pairs: number;
  solePending: number;
  soleShort: number;
  soleOnOrder: number;
  boxesRemaining: number;
  boxesAvailable: number;
  boxesShort: number;
  boxesOnOrder: number;
}

/** Totais do setor (só OPs abertas). Físico e falta de solado/caixa não repetem o estoque por OP. */
export function sectorTotals(lines: SolePackagingLine[]): SectorTotals {
  const open = lines.filter((l) => !isClosedOrder(l.order_status));
  const orders = new Set(open.map((l) => l.sale_order_id));
  const soles = groupBySoleType(open);
  const boxes = groupByBoxType(open);
  return {
    orders: orders.size,
    ops: open.length,
    pairs: open.reduce((s, l) => s + l.pairs, 0),
    solePending: soles.reduce((s, g) => s + g.solePending, 0),
    soleShort: soles.reduce((s, g) => s + g.soleShort, 0),
    soleOnOrder: soles.reduce((s, g) => s + g.soleOnOrder, 0),
    boxesRemaining: boxes.reduce((s, b) => s + b.remaining, 0),
    boxesAvailable: boxes.reduce((s, b) => s + b.available, 0),
    boxesShort: boxes.reduce((s, b) => s + b.short, 0),
    boxesOnOrder: boxes.reduce((s, b) => s + b.onOrder, 0),
  };
}

/** Numerações em ordem (aceita conjugadas "25/26"). */
export function sortedSizes(grade: Record<string, number>): string[] {
  return Object.keys(grade).sort((a, b) => parseFloat(a) - parseFloat(b) || a.localeCompare(b));
}

export const SEVERITY_ORDER: Record<string, number> = { alta: 0, media: 1, baixa: 2 };

export function sortIssues(list: IntegrityIssue[]): IntegrityIssue[] {
  return [...list].sort((a, b) =>
    (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9)
    || a.code.localeCompare(b.code)
    || String(a.subject).localeCompare(String(b.subject), 'pt-BR'));
}

/** Agrupa pendências repetidas (ex.: 12 OPs do mesmo PV sem baixa de caixa). */
export function groupIssues(list: IntegrityIssue[]): Array<{ code: string; severity: string; title: string; action: string | null; items: IntegrityIssue[]; quantity: number }> {
  const map = new Map<string, { code: string; severity: string; title: string; action: string | null; items: IntegrityIssue[]; quantity: number }>();
  for (const i of sortIssues(list)) {
    const g = map.get(i.code) ?? { code: i.code, severity: i.severity, title: i.title, action: i.action, items: [], quantity: 0 };
    g.items.push(i);
    g.quantity += i.quantity ?? 0;
    map.set(i.code, g);
  }
  return [...map.values()];
}

/** Soma grades por numeração (chaves técnicas já foram filtradas no map). */
export function addGrades(...grades: Array<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const g of grades) {
    for (const [k, v] of Object.entries(g)) out[k] = (out[k] ?? 0) + v;
  }
  return out;
}

/** Falta = o que a grade precisa menos o físico, numeração a numeração. */
export function shortFromGrades(need: Record<string, number>, have: Record<string, number>): number {
  let short = 0;
  for (const k of new Set([...Object.keys(need), ...Object.keys(have)])) {
    short += Math.max((need[k] ?? 0) - (have[k] ?? 0), 0);
  }
  return short;
}

/** Tipo de solado (código) + cor, independente da referência/OP/PV (t443u). */
export function normalizeSoleColor(color: string | null | undefined): string {
  return (color ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
}

export function soleTypeKey(line: Pick<SolePackagingLine, 'sole_sku' | 'sole_group_name' | 'sole_color'>): string {
  const sku = (line.sole_sku ?? line.sole_group_name ?? '').trim().toUpperCase() || 'SEM-SOLADO';
  return `${sku}::${normalizeSoleColor(line.sole_color)}`;
}

export function boxTypeKey(item: Pick<PackagingPlanItem, 'box_type_id' | 'box_name'>): string {
  return item.box_type_id ?? `name:${(item.box_name ?? '').trim().toUpperCase() || 'SEM-CAIXA'}`;
}

export interface GroupBoxNeed {
  key: string;
  box_type_id: string | null;
  box_name: string | null;
  unit: string | null;
  remaining: number;
  available: number;
  short: number;
  onOrder: number;
}

export interface SoleTypeGroup {
  key: string;
  sole_sku: string | null;
  sole_color: string | null;
  sole_group_name: string | null;
  sole_product_ids: string[];
  lines: SolePackagingLine[];
  ops: number;
  orders: number;
  pairs: number;
  solePending: number;
  soleStock: number;
  soleShort: number;
  soleOnOrder: number;
  pendingGrade: Record<string, number>;
  stockGrade: Record<string, number>;
  boxes: GroupBoxNeed[];
  issues: string[];
}

/**
 * Agrupa OPs pelo tipo de solado (código) + cor, somando a grade.
 * O físico e a OC não são somados por OP: o estoque é um só por produto
 * e a OC é uma por PV/solado. A falta é recalculada na grade somada.
 */
export function groupBySoleType(lines: SolePackagingLine[]): SoleTypeGroup[] {
  const map = new Map<string, SolePackagingLine[]>();
  for (const l of lines) {
    const k = soleTypeKey(l);
    const arr = map.get(k);
    if (arr) arr.push(l);
    else map.set(k, [l]);
  }
  const groups: SoleTypeGroup[] = [];
  for (const [key, gl] of map) {
    const pendingParts: Record<string, number>[] = [];
    const stockByProduct = new Map<string, { grade: Record<string, number>; pairs: number }>();
    const soleOnOrder = new Map<string, number>();
    const issues: string[] = [];
    const productIds: string[] = [];
    let pairs = 0, solePending = 0, ungradedNeed = 0;
    const orders = new Set<string>();
    for (const l of gl) {
      pairs += l.pairs;
      solePending += l.sole_pending_pairs;
      orders.add(l.sale_order_id);
      const pid = l.sole_product_id ?? key;
      if (!stockByProduct.has(pid)) {
        stockByProduct.set(pid, { grade: l.sole_stock_grade, pairs: l.sole_stock_pairs });
        if (l.sole_product_id) productIds.push(l.sole_product_id);
      }
      if (l.sole_product_id) soleOnOrder.set(`${l.sale_order_id}:${l.sole_product_id}`, l.sole_on_order_pv);
      for (const i of l.issues) if (!issues.includes(i)) issues.push(i);
      // Grade presente: soma por numeração. Sem grade, usa o total de pares da linha.
      if (Object.keys(l.sole_pending_grade).length > 0) pendingParts.push(l.sole_pending_grade);
      else ungradedNeed += l.sole_pending_pairs;
    }
    const pendingGrade = addGrades(...pendingParts);
    const stockGrade = addGrades(...[...stockByProduct.values()].map((s) => s.grade));
    const soleStock = [...stockByProduct.values()].reduce((s, p) => s + p.pairs, 0);
    const ungradedHave = pendingParts.length === 0 ? soleStock : 0;
    const soleShort = shortFromGrades(pendingGrade, stockGrade) + Math.max(ungradedNeed - ungradedHave, 0);
    const boxes = groupBoxNeeds(gl);
    const first = gl[0];
    groups.push({
      key,
      sole_sku: first.sole_sku,
      sole_color: first.sole_color,
      sole_group_name: first.sole_group_name,
      sole_product_ids: productIds,
      lines: gl,
      ops: gl.length,
      orders: orders.size,
      pairs,
      solePending,
      soleStock,
      soleShort,
      soleOnOrder: [...soleOnOrder.values()].reduce((s, v) => s + v, 0),
      pendingGrade,
      stockGrade,
      boxes,
      issues,
    });
  }
  return groups.sort((a, b) => b.soleShort - a.soleShort || b.pairs - a.pairs || a.key.localeCompare(b.key, 'pt-BR'));
}

export interface BoxTypeGroup {
  key: string;
  box_type_id: string | null;
  box_name: string | null;
  unit: string | null;
  remaining: number;
  available: number;
  short: number;
  onOrder: number;
  ops: number;
  orders: number;
  lines: SolePackagingLine[];
  issues: string[];
}

/** Necessidade de caixa das linhas, com o físico e a OC uma vez por tipo. */
export function groupBoxNeeds(lines: SolePackagingLine[]): GroupBoxNeed[] {
  const map = new Map<string, GroupBoxNeed & { seenOrder: boolean }>();
  for (const l of lines) {
    for (const p of l.packaging) {
      const key = boxTypeKey(p);
      let g = map.get(key);
      if (!g) {
        g = {
          key,
          box_type_id: p.box_type_id,
          box_name: p.box_name,
          unit: p.unit,
          remaining: 0,
          available: Math.max(p.available ?? 0, 0),
          short: 0,
          onOrder: p.on_order,
          seenOrder: true,
        };
        map.set(key, g);
      }
      g.remaining += p.remaining ?? 0;
      if (!g.seenOrder) {
        g.onOrder += p.on_order;
        g.seenOrder = true;
      }
    }
  }
  for (const g of map.values()) g.short = Math.max(g.remaining - g.available, 0);
  return [...map.values()].sort((a, b) => b.short - a.short || b.remaining - a.remaining || String(a.box_name).localeCompare(String(b.box_name), 'pt-BR'));
}

/**
 * Agrupa caixas por tipo (ex. CAIXA COLMEIA 11) em todo o setor.
 * O físico é um só por tipo — somar a falta de cada OP/solado repetiria o estoque.
 */
export function groupByBoxType(lines: SolePackagingLine[]): BoxTypeGroup[] {
  const map = new Map<string, SolePackagingLine[]>();
  for (const l of lines) {
    const keys = new Set(l.packaging.map(boxTypeKey));
    if (keys.size === 0) keys.add('name:SEM-CAIXA');
    for (const k of keys) {
      const arr = map.get(k);
      if (arr) arr.push(l);
      else map.set(k, [l]);
    }
  }
  const groups: BoxTypeGroup[] = [];
  for (const [key, gl] of map) {
    const needs = groupBoxNeeds(gl);
    const b = needs.find((n) => n.key === key) ?? needs[0];
    if (!b) continue;
    const issues: string[] = [];
    const orders = new Set<string>();
    for (const l of gl) {
      orders.add(l.sale_order_id);
      for (const i of l.issues) if (i === 'falta_caixa' || i === 'embalagem_nao_configurada') {
        if (!issues.includes(i)) issues.push(i);
      }
    }
    groups.push({
      key,
      box_type_id: b.box_type_id,
      box_name: b.box_name,
      unit: b.unit,
      remaining: b.remaining,
      available: b.available,
      short: b.short,
      onOrder: b.onOrder,
      ops: gl.length,
      orders: orders.size,
      lines: gl,
      issues,
    });
  }
  return groups.sort((a, b) => b.short - a.short || b.remaining - a.remaining || String(a.box_name).localeCompare(String(b.box_name), 'pt-BR'));
}
