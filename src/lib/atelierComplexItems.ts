/**
 * Cabedal complexo por ITEM da ficha técnica.
 *
 * Cada item da ficha (material do cabedal, linha da BOM, componente direto,
 * acessório, linha de tira) pode ser marcado "Cabedal complexo (Ateliê)".
 *  - Com ao menos um item marcado, a compra e a reserva ANTECIPADAS levam só
 *    o material desses itens; o resto segue o fluxo normal da OP.
 *  - Referência que já era complexa (setor do Ateliê ligado) e não tem item
 *    marcado continua como antes: tudo antecipado, com aviso "marque os itens".
 * Gravado em `atelier_complex_items` pela RPC `atelier_set_complex_items`.
 */

export type ComplexItemKind = 'upper' | 'bom' | 'direct' | 'accessory' | 'strap';

export interface ComplexItemMark {
  kind: ComplexItemKind;
  key: string;
  label?: string | null;
}

export interface ComplexItemOption extends ComplexItemMark {
  label: string;
  /** Linha secundária (grupo, setor, consumo). */
  detail: string | null;
  section: ComplexItemSection;
}

export type ComplexItemSection = 'Cabedal' | 'Tiras' | 'Componentes' | 'Materiais (BOM)';

export const COMPLEX_ITEM_SECTIONS: ComplexItemSection[] = [
  'Tiras',
  'Cabedal',
  'Componentes',
  'Materiais (BOM)',
];

export type AtelierKitMode = 'items' | 'legacy' | null;

interface JsonLine {
  [k: string]: unknown;
}

export interface ComplexItemsSheetLike {
  upper_material?: string | null;
  upper_material_product_id?: string | null;
  upper_material_group_id?: string | null;
  strap_colors?: unknown;
  direct_components?: unknown;
  components_accessories?: unknown;
}

export interface ComplexItemsBomRow {
  id: string;
  product_id?: string | null;
  group_id?: string | null;
  part_name?: string | null;
  sector?: string | null;
  consumption_sector?: string | null;
  is_active?: boolean | null;
  products?: { name?: string | null } | null;
  product_groups?: { name?: string | null } | null;
}

function arr(value: unknown): JsonLine[] {
  return Array.isArray(value) ? (value.filter((v) => v && typeof v === 'object') as JsonLine[]) : [];
}

function str(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const t = value.trim();
  return t ? t : null;
}

export function markKey(mark: Pick<ComplexItemMark, 'kind' | 'key'>): string {
  return `${mark.kind}:${mark.key}`;
}

/** Lista, na ordem da tela, os itens da ficha SALVA que podem ser marcados. */
export function listSheetComplexItems(
  sheet: ComplexItemsSheetLike,
  bom: ComplexItemsBomRow[] = [],
): ComplexItemOption[] {
  const out: ComplexItemOption[] = [];
  const seen = new Set<string>();
  const push = (o: ComplexItemOption) => {
    const k = markKey(o);
    if (seen.has(k)) return;
    seen.add(k);
    out.push(o);
  };

  arr(sheet.strap_colors).forEach((line, idx) => {
    const key = str(line.technical_strap_line_id) ?? str(line.id);
    if (!key) return;
    const label = str(line.label) ?? `Tira ${idx + 1}`;
    const group = str(line.group_name);
    const cons = Number(line.consumption);
    push({
      kind: 'strap',
      key,
      label,
      detail: [group, Number.isFinite(cons) && cons > 0 ? `${cons.toLocaleString('pt-BR')} cm/par` : null]
        .filter(Boolean)
        .join(' · ') || null,
      section: 'Tiras',
    });
  });

  if (str(sheet.upper_material_product_id) || str(sheet.upper_material_group_id)) {
    push({
      kind: 'upper',
      key: 'upper',
      label: str(sheet.upper_material) ?? 'Material do cabedal',
      detail: 'Material principal do cabedal',
      section: 'Cabedal',
    });
  }

  arr(sheet.direct_components).forEach((c) => {
    const key = str(c.product_id);
    if (!key) return;
    push({
      kind: 'direct',
      key,
      label: str(c.product_name) ?? str(c.group_name) ?? 'Componente',
      detail: [str(c.group_name), str(c.consumption_sector)].filter(Boolean).join(' · ') || null,
      section: 'Componentes',
    });
  });

  arr(sheet.components_accessories).forEach((c) => {
    const key = str(c.product_id);
    if (!key) return;
    push({
      kind: 'accessory',
      key,
      label: str(c.product_name) ?? str(c.name) ?? 'Acessório',
      detail: 'Acessório',
      section: 'Componentes',
    });
  });

  bom
    .filter((row) => row.is_active !== false && (row.product_id || row.group_id))
    .forEach((row) => {
      push({
        kind: 'bom',
        key: row.id,
        label: str(row.products?.name) ?? str(row.product_groups?.name) ?? str(row.part_name) ?? 'Material',
        detail: [str(row.part_name), str(row.consumption_sector) ?? str(row.sector)].filter(Boolean).join(' · ') || null,
        section: 'Materiais (BOM)',
      });
    });

  return out;
}

/** Liga/desliga um item. */
export function toggleMark(marks: ComplexItemMark[], option: ComplexItemMark): ComplexItemMark[] {
  const k = markKey(option);
  if (marks.some((m) => markKey(m) === k)) return marks.filter((m) => markKey(m) !== k);
  return [...marks, { kind: option.kind, key: option.key, label: option.label ?? null }];
}

/** "Marcar todas as tiras": liga todas; se já estavam todas ligadas, desliga todas. */
export function toggleAllStraps(marks: ComplexItemMark[], options: ComplexItemOption[]): ComplexItemMark[] {
  const straps = options.filter((o) => o.kind === 'strap');
  if (straps.length === 0) return marks;
  const all = straps.every((s) => marks.some((m) => markKey(m) === markKey(s)));
  const rest = marks.filter((m) => m.kind !== 'strap');
  if (all) return rest;
  return [...rest, ...straps.map((s) => ({ kind: s.kind, key: s.key, label: s.label }))];
}

/** Só as marcações que ainda existem na ficha (linha apagada some). */
export function validMarks(marks: ComplexItemMark[], options: ComplexItemOption[]): ComplexItemMark[] {
  const keys = new Set(options.map(markKey));
  return marks.filter((m) => keys.has(markKey(m)));
}

export function sameMarks(a: ComplexItemMark[], b: ComplexItemMark[]): boolean {
  const sa = new Set(a.map(markKey));
  const sb = new Set(b.map(markKey));
  if (sa.size !== sb.size) return false;
  for (const k of sa) if (!sb.has(k)) return false;
  return true;
}

/** Mesma regra do banco (atelier_reference_kit_mode). */
export function kitModeFor(markCount: number, hasStreetSector: boolean): AtelierKitMode {
  if (markCount > 0) return 'items';
  if (hasStreetSector) return 'legacy';
  return null;
}

/** Setor do Ateliê sugerido quando a referência ainda não tem nenhum ligado. */
export function suggestedSectorsForMarks(marks: ComplexItemMark[]): ('costura_cabedal' | 'aviamento')[] {
  const out = new Set<'costura_cabedal' | 'aviamento'>();
  for (const m of marks) {
    if (m.kind === 'strap' || m.kind === 'direct' || m.kind === 'accessory') out.add('aviamento');
    else out.add('costura_cabedal');
  }
  return [...out];
}

export interface AnticipationLine {
  productId: string;
  productName: string;
  required: number;
  /** Este material é de um item marcado? */
  atelierKit: boolean;
}

/**
 * O que a compra/reserva ANTECIPADA leva de um item do pedido.
 * 'legacy' → tudo · 'items' → só o kit · null → nada (referência simples).
 */
export function anticipatedLines(mode: AtelierKitMode, lines: AnticipationLine[]): AnticipationLine[] {
  if (mode === 'legacy') return lines.filter((l) => l.required > 0);
  if (mode === 'items') return lines.filter((l) => l.atelierKit && l.required > 0);
  return [];
}
