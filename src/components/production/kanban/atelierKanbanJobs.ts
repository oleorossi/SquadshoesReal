import { norm } from './kanbanDerive';

/** Linha de `cabedal_prep_jobs` lida pelo quadro de Gestão. */
export interface AtelierKanbanJobRow {
  sale_order_id: string | null;
  sale_order_item_id?: string | null;
  sector: string | null;
  pipeline_status: string;
  pairs: number | null;
  received_pairs: number | null;
}

export interface AtelierKanbanIndex {
  /** `item:<id>|<setor>` (ou `pv:<id>|<setor>` quando o job não tem item) → `status|recebido/total`. */
  status: Map<string, string>;
  /** `item:<id>` (ou `pv:<id>`) → menor saldo conferido de costura/aviamento. */
  caps: Map<string, number>;
  /** Itens que têm job do Ateliê (para não cair no fallback por PV). */
  itemsWithJobs: Set<string>;
}

const SECTOR_COLUMN: Record<string, string> = {
  corte_cabedal: 'Corte Cabedal',
  costura_cabedal: 'Costura Cabedal',
  aviamento: 'Aviamento',
};

function ownerKey(row: Pick<AtelierKanbanJobRow, 'sale_order_id' | 'sale_order_item_id'>): string | null {
  if (row.sale_order_item_id) return `item:${row.sale_order_item_id}`;
  if (row.sale_order_id) return `pv:${row.sale_order_id}`;
  return null;
}

/**
 * Índice dos jobs do Ateliê POR ITEM do PV.
 *
 * Antes o quadro indexava só pelo PV: num PV com várias cores/modelos (ou
 * com item simples junto de item de cabedal complexo) a OP de um item herdava
 * o status e o saldo do job de OUTRO item — o setor ficava travado "no
 * prestador" ou limitado a 0 pares sem ter nada na rua. O servidor
 * (`atelier_received_cap_for_order`) sempre foi por item.
 */
export function buildAtelierKanbanIndex(rows: AtelierKanbanJobRow[]): AtelierKanbanIndex {
  const status = new Map<string, string>();
  const caps = new Map<string, number>();
  const itemsWithJobs = new Set<string>();
  for (const row of rows) {
    if (row.pipeline_status === 'cancelled') continue;
    const sectorKey = row.sector ? SECTOR_COLUMN[row.sector] : undefined;
    const owner = ownerKey(row);
    if (!sectorKey || !owner) continue;
    if (row.sale_order_item_id) itemsWithJobs.add(row.sale_order_item_id);
    const received = Number(row.received_pairs) || 0;
    const total = Number(row.pairs) || 0;
    const label = total > 0 ? `${row.pipeline_status}|${received}/${total}` : row.pipeline_status;
    status.set(`${owner}|${norm(sectorKey)}`, label);
    if (row.sector === 'costura_cabedal' || row.sector === 'aviamento') {
      const prev = caps.get(owner);
      caps.set(owner, prev == null ? received : Math.min(prev, received));
    }
  }
  return { status, caps, itemsWithJobs };
}

interface CardOwner {
  sale_order_id: string | null;
  sale_order_item_id?: string | null;
}

/**
 * Chaves a consultar para a OP: o item primeiro. Só cai no PV quando a OP
 * não tem item conhecido ou quando o job legado não tem item.
 */
function lookupKeys(index: AtelierKanbanIndex, owner: CardOwner): string[] {
  const keys: string[] = [];
  if (owner.sale_order_item_id) {
    keys.push(`item:${owner.sale_order_item_id}`);
    if (index.itemsWithJobs.has(owner.sale_order_item_id)) return keys;
  }
  if (owner.sale_order_id) keys.push(`pv:${owner.sale_order_id}`);
  return keys;
}

/** Linha crua `status|recebido/total` do job do setor desta OP, ou null. */
export function atelierRawForCard(
  index: AtelierKanbanIndex | undefined,
  owner: CardOwner,
  column: string,
): string | null {
  if (!index) return null;
  for (const key of lookupKeys(index, owner)) {
    const raw = index.status.get(`${key}|${norm(column)}`);
    if (raw) return raw;
  }
  return null;
}

/** Saldo conferido do Ateliê para esta OP. null = OP sem cabedal na rua. */
export function atelierCapForOwner(
  index: AtelierKanbanIndex | undefined,
  owner: CardOwner,
): number | null {
  if (!index) return null;
  for (const key of lookupKeys(index, owner)) {
    const cap = index.caps.get(key);
    if (cap != null) return cap;
  }
  return null;
}
