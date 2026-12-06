/**
 * Regras puras do lançamento rápido de estoque (aba Ajuste, e as vistas
 * "Entrada avulsa" e "Contar um material"). Sem I/O — fácil de testar.
 *
 * O menu antigo /ajuste-estoque (planilha) continua em Contagem › Planilha;
 * esta tela é o caminho curto: buscar, informar quantidade, gravar um ou
 * vários materiais no mesmo comando.
 */

import type { MovementKind } from '@/lib/stockCountImport';

export const AJUSTE_RECENTES_KEY = 'estoque-ajuste-recentes-v1';
export const AJUSTE_RECENTES_MAX = 8;

/** Aviso + confirmação quando a baixa é metade ou mais do saldo, ou zera. */
export const DEBITO_GRANDE_FRACAO = 0.5;

/** Prefere "acertar o saldo" quando a tela oferece ajuste e saída. */
export function defaultMoveKind(kinds: readonly MovementKind[]): MovementKind {
  if (kinds.includes('ajuste')) return 'ajuste';
  return kinds[0] ?? 'ajuste';
}

export function isDebitoGrande(current: number, newQty: number): boolean {
  if (!Number.isFinite(current) || !Number.isFinite(newQty)) return false;
  if (current <= 0) return false;
  const delta = newQty - current;
  if (delta >= 0) return false;
  if (newQty === 0) return true;
  return Math.abs(delta) / current >= DEBITO_GRANDE_FRACAO;
}

export function debitoGrandeResumo(current: number, newQty: number, unit: string): string {
  const baixa = Math.abs(newQty - current);
  const pct = Math.round((baixa / current) * 100);
  const u = unit ? ` ${unit}` : '';
  if (newQty === 0) {
    return `zera o saldo (${fmtQty(current)}${u} → 0)`;
  }
  return `baixa ${fmtQty(baixa)}${u} (${pct}% de ${fmtQty(current)}${u})`;
}

export function fmtQty(n: number): string {
  return n.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
}

/**
 * `stock_movements.order_id` aponta para `orders` (OP), não para `sale_orders` (PV).
 * Um UUID de PV nessa coluna viola a FK e o lançamento inteiro não grava.
 * Só aceita id quando a busca devolveu exatamente uma OP.
 */
export function productionOrderIdFromRows(
  rows: Array<{ id: string }> | null | undefined,
): string | null {
  if (!rows || rows.length !== 1) return null;
  const id = rows[0]?.id;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

export function readRecentes(storage: Pick<Storage, 'getItem'> | null | undefined = defaultStorage()): string[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(AJUSTE_RECENTES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string' && id.length > 0).slice(0, AJUSTE_RECENTES_MAX);
  } catch {
    return [];
  }
}

export function rememberRecente(
  productId: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null | undefined = defaultStorage(),
): string[] {
  if (!storage || !productId) return readRecentes(storage);
  const next = [productId, ...readRecentes(storage).filter((id) => id !== productId)].slice(0, AJUSTE_RECENTES_MAX);
  try {
    storage.setItem(AJUSTE_RECENTES_KEY, JSON.stringify(next));
  } catch {
    /* quota / modo privado: segue sem recents */
  }
  return next;
}

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}
