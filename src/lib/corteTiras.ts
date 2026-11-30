/**
 * Corte de Tiras — setor da máquina de cortar tiras habilitadas,
 * separado do Corte Cabedal (balancinho). A mesma referência pode ter
 * partes nos dois. O dono marca as refs; nada é inferido automaticamente.
 */
export const CORTE_DE_TIRAS = 'Corte de Tiras';

export type CorteTirasPartKind = 'tira' | 'componente';

export interface CorteTirasPart {
  id: string;
  kind: CorteTirasPartKind;
  label: string;
  enabled: boolean;
  group_name?: string | null;
  consumption?: number | null;
  consumption_per_size?: Record<string, number> | null;
}

export interface StrapColorLike {
  id?: string | null;
  technical_strap_line_id?: string | null;
  label?: string | null;
  group_name?: string | null;
  consumption?: number | null;
  consumption_per_size?: Record<string, number> | null;
}

function normSector(name: string | null | undefined): string {
  return (name ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[·.\-_/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function isCorteDeTiras(name: string | null | undefined): boolean {
  const n = normSector(name);
  return n === 'corte de tiras' || n === 'corte tiras';
}

export function sheetHasCorteDeTiras(sheet: {
  requires_corte_tiras?: boolean | null;
  production_sectors?: unknown;
} | null | undefined): boolean {
  if (sheet?.requires_corte_tiras) return true;
  const sectors = Array.isArray(sheet?.production_sectors) ? sheet!.production_sectors as string[] : [];
  return sectors.some((s) => isCorteDeTiras(s));
}

/** Partes sugeridas a partir das tiras da ficha (ainda não marcadas). */
export function partsFromStrapColors(
  strapColors: unknown,
  existing?: CorteTirasPart[] | null,
): CorteTirasPart[] {
  const byId = new Map((existing ?? []).map((p) => [p.id, p]));
  const list = Array.isArray(strapColors) ? strapColors : [];
  const out: CorteTirasPart[] = [];
  const seen = new Set<string>();
  list.forEach((raw, i) => {
    if (!raw || typeof raw !== 'object') return;
    const row = raw as StrapColorLike;
    const id = String(row.technical_strap_line_id || row.id || `tira-${i}`);
    if (seen.has(id)) return;
    seen.add(id);
    const prev = byId.get(id);
    out.push({
      id,
      kind: 'tira',
      label: (row.label || prev?.label || `TIRA ${out.length + 1}`).trim(),
      enabled: prev ? prev.enabled : true,
      group_name: row.group_name ?? prev?.group_name ?? null,
      consumption: row.consumption ?? prev?.consumption ?? null,
      consumption_per_size: row.consumption_per_size ?? prev?.consumption_per_size ?? null,
    });
  });
  for (const prev of existing ?? []) {
    if (prev.kind !== 'tira' && !seen.has(prev.id)) out.push(prev);
  }
  return out;
}

export function enabledParts(parts: CorteTirasPart[] | null | undefined): CorteTirasPart[] {
  return (parts ?? []).filter((p) => p.enabled);
}

export function applyCorteTirasToSectors(sectors: string[], enabled: boolean): string[] {
  const without = sectors.filter((s) => !isCorteDeTiras(s));
  if (!enabled) return without;
  if (sectors.some((s) => isCorteDeTiras(s))) {
    return sectors.map((s) => (isCorteDeTiras(s) ? CORTE_DE_TIRAS : s));
  }
  const afterCabedal = without.findIndex((s) => normSector(s) === 'corte cabedal');
  if (afterCabedal >= 0) {
    return [...without.slice(0, afterCabedal + 1), CORTE_DE_TIRAS, ...without.slice(afterCabedal + 1)];
  }
  const beforeAcabPal = without.findIndex((s) => normSector(s) === 'acabamento palmilha');
  if (beforeAcabPal >= 0) {
    return [...without.slice(0, beforeAcabPal), CORTE_DE_TIRAS, ...without.slice(beforeAcabPal)];
  }
  return [...without, CORTE_DE_TIRAS];
}

export function formatPartConsumption(part: Pick<CorteTirasPart, 'consumption' | 'consumption_per_size'>, size?: string): string {
  if (size && part.consumption_per_size && part.consumption_per_size[size] != null) {
    return `${part.consumption_per_size[size]} cm/par no ${size}`;
  }
  if (part.consumption != null && Number.isFinite(Number(part.consumption))) {
    return `${part.consumption} cm/par`;
  }
  return 'consumo na ficha';
}

export function summarizeParts(parts: CorteTirasPart[] | null | undefined): string {
  const on = enabledParts(parts);
  if (!on.length) return 'Nenhuma parte marcada — o talão mostra o setor, sem detalhe da tira.';
  return on.map((p) => {
    const group = p.group_name ? ` (${p.group_name})` : '';
    const cons = p.consumption != null ? ` · ${p.consumption} cm/par` : '';
    return `${p.label}${group}${cons}`;
  }).join('; ');
}
