/**
 * Estoque › Saldos — lista por família (grupo) → cor, com 5 colunas fixas:
 * Físico, Reservado, Disponível, Em OC e Valor. Aprovado por Leonardo em
 * 29/11/2026 (card t218s1662, prévia em previa-estoque-setor/fase2).
 *
 * Funções puras: a tela só busca produtos + `product_supply_summary` e entrega
 * aqui. "Em OC" = compra em aberto (OC pendente/aprovada/parcial) na unidade
 * de estoque do material.
 */

export interface BalanceInput {
  id: string;
  name: string;
  sku?: string | null;
  color?: string | null;
  unit?: string | null;
  category?: string | null;
  quantity?: number | string | null;
  reserved_stock?: number | string | null;
  unit_price?: number | string | null;
  location?: string | null;
  active?: boolean | null;
  product_groups?: { name?: string | null } | null;
}

export interface BalanceRow {
  id: string;
  label: string;
  sku: string;
  unit: string;
  fisico: number;
  reservado: number;
  disponivel: number;
  emOc: number;
  valor: number;
  location: string;
  semPreco: boolean;
}

export interface FamilyBalance {
  key: string;
  name: string;
  /** null quando a família mistura unidades (soma não faz sentido). */
  unit: string | null;
  fisico: number;
  reservado: number;
  disponivel: number;
  emOc: number;
  valor: number;
  total: number;
  comSaldo: number;
  semLocal: number;
  /** Linhas com algo a mostrar (saldo, reserva ou OC), maiores primeiro. */
  rows: BalanceRow[];
  /** Cores/itens zerados e sem OC — ficam recolhidos. */
  zeradas: BalanceRow[];
}

export interface BalanceKpis {
  valor: number;
  ativos: number;
  zerados: number;
  comOc: number;
  semPreco: number;
  semLocal: number;
  tudoReservado: number;
}

const EPS = 1e-6;
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export const SEM_FAMILIA = 'SEM FAMÍLIA';

/** Solado tem tela própria (/solados); inativo não entra no saldo. */
export function isBalanceCandidate(p: BalanceInput): boolean {
  if (p.active === false) return false;
  return !(p.category ?? '').toLowerCase().includes('solado');
}

export function toBalanceRow(p: BalanceInput, emOc = 0): BalanceRow {
  const fisico = num(p.quantity);
  const reservado = Math.max(0, num(p.reserved_stock));
  const price = num(p.unit_price);
  const familia = p.product_groups?.name?.trim();
  const color = (p.color ?? '').trim();
  // Com família, a linha é a COR; sem família, o nome do material.
  const label = familia
    ? (color ? (p.name.trim().toUpperCase() === familia.toUpperCase() ? color : `${p.name.trim()} · ${color}`) : p.name.trim())
    : [p.name.trim(), color].filter(Boolean).join(' · ');
  return {
    id: p.id,
    label,
    sku: p.sku ?? '',
    unit: p.unit ?? '',
    fisico,
    reservado,
    disponivel: fisico - reservado,
    emOc: Math.max(0, num(emOc)),
    valor: Math.max(0, fisico) * price,
    location: (p.location ?? '').trim(),
    semPreco: price <= 0,
  };
}

export function buildFamilyBalances(
  products: ReadonlyArray<BalanceInput>,
  emOcById: ReadonlyMap<string, number> = new Map(),
): FamilyBalance[] {
  const byFamily = new Map<string, { name: string; rows: BalanceRow[] }>();
  for (const p of products) {
    if (!isBalanceCandidate(p)) continue;
    const name = p.product_groups?.name?.trim() || SEM_FAMILIA;
    const key = name.toUpperCase();
    const bucket = byFamily.get(key) ?? { name, rows: [] };
    bucket.rows.push(toBalanceRow(p, emOcById.get(p.id) ?? 0));
    byFamily.set(key, bucket);
  }

  const families: FamilyBalance[] = [];
  for (const [key, { name, rows }] of byFamily) {
    const units = new Set(rows.map((r) => r.unit || '—'));
    const sum = (f: (r: BalanceRow) => number) => rows.reduce((s, r) => s + f(r), 0);
    const ativos = rows.filter((r) => Math.abs(r.fisico) > EPS || r.emOc > EPS || r.reservado > EPS);
    const zeradas = rows.filter((r) => !ativos.includes(r));
    ativos.sort((a, b) => b.valor - a.valor || b.fisico - a.fisico || b.emOc - a.emOc || a.label.localeCompare(b.label));
    zeradas.sort((a, b) => a.label.localeCompare(b.label));
    families.push({
      key,
      name,
      unit: units.size === 1 ? [...units][0] : null,
      fisico: sum((r) => r.fisico),
      reservado: sum((r) => r.reservado),
      disponivel: sum((r) => r.disponivel),
      emOc: sum((r) => r.emOc),
      valor: sum((r) => r.valor),
      total: rows.length,
      comSaldo: rows.filter((r) => r.fisico > EPS).length,
      semLocal: rows.filter((r) => r.fisico > EPS && !r.location).length,
      rows: ativos,
      zeradas,
    });
  }
  // Família com valor primeiro; empate (tudo zerado) → com OC → nome.
  families.sort((a, b) => b.valor - a.valor || b.emOc - a.emOc || a.name.localeCompare(b.name));
  return families;
}

export function computeBalanceKpis(families: ReadonlyArray<FamilyBalance>): BalanceKpis {
  const all = families.flatMap((f) => [...f.rows, ...f.zeradas]);
  return {
    valor: all.reduce((s, r) => s + r.valor, 0),
    ativos: all.length,
    zerados: all.filter((r) => r.fisico <= EPS).length,
    comOc: all.filter((r) => r.emOc > EPS).length,
    semPreco: all.filter((r) => r.semPreco).length,
    semLocal: all.filter((r) => r.fisico > EPS && !r.location).length,
    tudoReservado: all.filter((r) => r.fisico > EPS && r.reservado >= r.fisico - EPS).length,
  };
}

export type BalanceFilter = 'all' | 'com_saldo' | 'com_oc' | 'reservado' | 'sem_local';

/** Filtro + busca mantendo o agrupamento. Família some quando nada sobra. */
export function filterFamilyBalances(
  families: ReadonlyArray<FamilyBalance>,
  opts: { search?: string; filter?: BalanceFilter },
): FamilyBalance[] {
  const term = normalize(opts.search ?? '');
  const filter = opts.filter ?? 'all';
  const keep = (f: FamilyBalance, r: BalanceRow) => {
    if (filter === 'com_saldo' && r.fisico <= EPS) return false;
    if (filter === 'com_oc' && r.emOc <= EPS) return false;
    if (filter === 'reservado' && r.reservado <= EPS) return false;
    if (filter === 'sem_local' && (r.fisico <= EPS || r.location)) return false;
    if (!term) return true;
    return normalize(`${f.name} ${r.label} ${r.sku}`).includes(term);
  };
  const out: FamilyBalance[] = [];
  for (const f of families) {
    if (filter === 'all' && !term) { out.push(f); continue; }
    const rows = f.rows.filter((r) => keep(f, r));
    const zeradas = f.zeradas.filter((r) => keep(f, r));
    if (rows.length + zeradas.length > 0) out.push({ ...f, rows, zeradas });
  }
  return out;
}

function normalize(s: string) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}
