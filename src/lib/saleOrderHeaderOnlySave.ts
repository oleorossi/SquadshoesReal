import type { SaleOrderItemFormData } from '@/hooks/useSaleOrders';

/**
 * pv_header_only_save_20270102: salvar só cabeçalho (NF, observações,
 * cliente, transportadora, datas) não pode virar "mudança de produção".
 *
 * Ao abrir um PV comprometido, efeitos do formulário de item recalculam
 * campos DERIVADOS da tira (metros, datas de agenda, variante resolvida,
 * pv_origem). Esses valores mudavam o payload sem o usuário tocar no item,
 * o servidor tratava o save como mudança de demanda e exigia cancelar as OPs
 * (PV-00250, 02/12/2026: só a NF foi digitada).
 *
 * Aqui comparamos apenas o que o usuário de fato decide em cada item. Se
 * nada disso mudou, o save reenvia os itens EXATAMENTE como foram carregados
 * (com preço/observação atuais), que é o que o servidor classifica como
 * neutro — sem tocar OP, reserva ou OS.
 */

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((acc, key) => {
        const v = (value as Record<string, unknown>)[key];
        if (v === undefined) return acc;
        acc[key] = stable(v);
        return acc;
      }, {});
  }
  return value ?? null;
}

function numericMap(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object') return {};
  const out: Record<string, number> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const n = Number(raw) || 0;
    if (n !== 0) out[key] = n;
  }
  return out;
}

function sourceModeOf(entry: unknown): string | null {
  if (typeof entry === 'string') return entry || null;
  if (entry && typeof entry === 'object') {
    const mode = (entry as { source_mode?: unknown }).source_mode;
    return typeof mode === 'string' && mode ? mode : null;
  }
  return null;
}

const norm = (value: unknown) => String(value ?? '').trim().toUpperCase();

/** Chave só com as decisões do usuário que mudam demanda/produção do item. */
export function itemDemandIntentKey(item: Partial<SaleOrderItemFormData>): string {
  const straps = Array.isArray(item.strap_colors) ? item.strap_colors : [];
  const sourcing = (item.strap_sourcing && typeof item.strap_sourcing === 'object')
    ? item.strap_sourcing as Record<string, unknown>
    : {};
  const modes: Record<string, string> = {};
  for (const [lineId, entry] of Object.entries(sourcing)) {
    const mode = sourceModeOf(entry);
    if (mode) modes[lineId] = mode;
  }
  return JSON.stringify(stable({
    r: item.reference_id || null,
    q: Number(item.quantity) || 0,
    c: norm(item.color),
    g: numericMap(item.grade),
    f: Number(item.fichas) || 1,
    mv: item.material_variant_id || null,
    s: straps.map((line) => ({
      line: line?.technical_strap_line_id || line?.id || null,
      color_id: line?.color_id || null,
      color: line?.color_id ? null : norm(line?.color),
      fp: line?.finished_product_id || null,
    })),
    sm: modes,
    t: [...(item.selected_terceirizacao_ids || [])].sort(),
    tq: numericMap(item.terceirizacao_quantities),
    os: stable(item.outsourced_sectors || {}),
    d: item.dublagem_mode ?? null,
    a: item.atelier_execution_mode ?? null,
  }));
}

/**
 * Itens a enviar num save que só mexeu no cabeçalho, ou `null` quando o
 * usuário alterou, adicionou ou removeu algum item (aí segue o fluxo normal).
 */
export function resolveHeaderOnlySaveItems(
  baseline: readonly SaleOrderItemFormData[] | null | undefined,
  current: readonly SaleOrderItemFormData[],
): SaleOrderItemFormData[] | null {
  if (!baseline) return null;
  const base = baseline.filter((item) => !!item.reference_id);
  const cur = current.filter((item) => !!item.reference_id);
  if (base.length === 0 || base.length !== cur.length) return null;
  const byId = new Map(base.map((item) => [item.id, item] as const));
  if (byId.size !== base.length || base.some((item) => !item.id)) return null;
  const out: SaleOrderItemFormData[] = [];
  for (const item of cur) {
    const original = item.id ? byId.get(item.id) : undefined;
    if (!original) return null;
    if (itemDemandIntentKey(item) !== itemDemandIntentKey(original)) return null;
    out.push({
      ...original,
      unit_price: item.unit_price,
      observation: item.observation ?? null,
    });
  }
  return out;
}

/**
 * Em qualquer edição, item cuja decisão de produção não mudou volta a ser
 * enviado exatamente como carregado (com preço/observação atuais). Assim a cor
 * mantida nunca "muda" por causa de campo derivado recalculado na tela e não
 * pede cancelar OP nem ajustar OS (caso OS-00391).
 */
export function pinUnchangedItemsToBaseline(
  baseline: readonly SaleOrderItemFormData[] | null | undefined,
  current: readonly SaleOrderItemFormData[],
): SaleOrderItemFormData[] {
  if (!baseline) return [...current];
  const byId = new Map(baseline.filter((item) => item.id).map((item) => [item.id, item] as const));
  return current.map((item) => {
    const original = item.id ? byId.get(item.id) : undefined;
    if (!original || itemDemandIntentKey(item) !== itemDemandIntentKey(original)) return item;
    return { ...original, unit_price: item.unit_price, observation: item.observation ?? null };
  });
}
