/** Posições congeladas: únicas, contíguas e estáveis. */

export interface FrozenPositionRow {
  id: string;
  frozenPosition: number | null;
  frozenAt: string | null;
}

export function normalizeFrozenPositions(rows: FrozenPositionRow[]): Array<FrozenPositionRow & { frozenPosition: number }> {
  const sorted = [...rows].sort((a, b) => {
    const pa = a.frozenPosition ?? Number.POSITIVE_INFINITY;
    const pb = b.frozenPosition ?? Number.POSITIVE_INFINITY;
    if (pa !== pb) return pa - pb;
    const ta = a.frozenAt || '';
    const tb = b.frozenAt || '';
    if (ta !== tb) return ta < tb ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
  return sorted.map((row, index) => ({ ...row, frozenPosition: index + 1 }));
}

/** Pin trava só a OP escolhida. As demais posições de pin não mudam de dono. */
export function pinOnlySelected(
  pinned: Array<{ id: string; pinnedPosition: number }>,
  orderId: string,
  targetPosition: number,
): Array<{ id: string; pinnedPosition: number }> {
  const others = pinned
    .filter((p) => p.id !== orderId)
    .sort((a, b) => a.pinnedPosition - b.pinnedPosition);
  const k = Math.min(Math.max(targetPosition || 1, 1), others.length + 1);
  const shifted = others.map((p) => ({
    id: p.id,
    pinnedPosition: p.pinnedPosition >= k ? p.pinnedPosition + 1 : p.pinnedPosition,
  }));
  return [...shifted, { id: orderId, pinnedPosition: k }].sort((a, b) => a.pinnedPosition - b.pinnedPosition);
}
