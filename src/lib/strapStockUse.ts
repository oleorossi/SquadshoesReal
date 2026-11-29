/** Texto operacional do PV: quanto a tira usa do estoque e o quanto falta. */
export function formatStrapStockUse(
  usesStockM: number | null | undefined,
  shortageM: number | null | undefined,
): string {
  const uses = Number.isFinite(Number(usesStockM)) ? Number(usesStockM) : 0;
  const shortage = Number.isFinite(Number(shortageM)) ? Number(shortageM) : 0;
  const fmt = (value: number) =>
    value.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
  return `usa ${fmt(uses)} m do estoque, falta ${fmt(shortage)} m`;
}
