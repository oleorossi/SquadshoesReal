/**
 * E5 · Kit e material em poder do prestador.
 *
 * Tipos e contas da tela para os RPCs talao_kit_sugestao, kit_prestador_saldo,
 * registrar_kit_devolucao e ajustar_kit_prestador. A regra de verdade (saldo,
 * consumo previsto, limites) mora no banco; aqui só o que evita uma ida e
 * volta inútil e a formatação por unidade.
 */

export interface KitItem {
  productId: string;
  name: string;
  unit: string | null;
  color: string | null;
  /** Quantidade sugerida pela ficha para os talões bipados. */
  quantity: number;
  source: 'ficha' | 'ficha_media' | null;
  taloes: number;
}

export interface KitSugestao {
  pares: number;
  items: KitItem[];
  /** Talões cuja ficha não tem material de Costura (vai só o cabedal cortado). */
  semKit: string[];
}

/** Linha da lista de separação na tela: o encarregado marca e ajusta. */
export interface KitLinha extends KitItem {
  separado: boolean;
  qtyText: string | null;
}

export interface KitSaldoMaterial {
  productId: string;
  name: string;
  unit: string | null;
  enviado: number;
  consumo: number;
  devolvido: number;
  ajuste: number;
  emPoder: number;
  desde: string | null;
  dias: number | null;
  osAbertas: number;
  /** Só admin/gerente recebem. */
  unitCost: number | null;
  value: number | null;
}

export interface KitSaldoPrestador {
  contractorId: string;
  contractorName: string;
  value: number | null;
  materials: KitSaldoMaterial[];
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const numOrNull = (v: unknown) => (v === null || v === undefined || v === '' ? null : num(v));

export function normalizeKitSugestao(raw: unknown): KitSugestao {
  const r = (raw ?? {}) as Record<string, unknown>;
  const items = Array.isArray(r.items) ? r.items : [];
  return {
    pares: num(r.pares),
    items: items.map((x) => {
      const i = (x ?? {}) as Record<string, unknown>;
      return {
        productId: String(i.productId ?? ''),
        name: String(i.name ?? 'Material'),
        unit: (i.unit as string) ?? null,
        color: (i.color as string) || null,
        quantity: num(i.quantity),
        source: (i.source === 'ficha' || i.source === 'ficha_media' ? i.source : null) as KitItem['source'],
        taloes: num(i.taloes),
      };
    }).filter((i) => i.productId),
    semKit: Array.isArray(r.semKit) ? r.semKit.map(String) : [],
  };
}

export function normalizeKitSaldo(raw: unknown): KitSaldoPrestador[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((x) => {
    const c = (x ?? {}) as Record<string, unknown>;
    const mats = Array.isArray(c.materials) ? c.materials : [];
    return {
      contractorId: String(c.contractorId ?? ''),
      contractorName: String(c.contractorName ?? 'Prestador'),
      value: numOrNull(c.value),
      materials: mats.map((y) => {
        const m = (y ?? {}) as Record<string, unknown>;
        return {
          productId: String(m.productId ?? ''),
          name: String(m.name ?? 'Material'),
          unit: (m.unit as string) ?? null,
          enviado: num(m.enviado),
          consumo: num(m.consumo),
          devolvido: num(m.devolvido),
          ajuste: num(m.ajuste),
          emPoder: num(m.emPoder),
          desde: (m.desde as string) ?? null,
          dias: numOrNull(m.dias),
          osAbertas: num(m.osAbertas),
          unitCost: numOrNull(m.unitCost),
          value: numOrNull(m.value),
        };
      }),
    };
  });
}

/** Casas decimais por unidade: kg 3, m/l 2, un/par/cone 0. */
export function unitDecimals(unit: string | null | undefined): number {
  const u = (unit ?? '').trim().toLowerCase();
  if (['kg', 'g'].includes(u)) return u === 'g' ? 0 : 3;
  if (['m', 'mt', 'metro', 'metros', 'l', 'lt', 'm2', 'm²'].includes(u)) return 2;
  if (['un', 'und', 'unid', 'par', 'pares', 'pc', 'pç', 'cone', 'cones', 'rolo', 'rolos'].includes(u)) return 0;
  return 2;
}

/** Arredonda para cima nas unidades inteiras (não se manda meio cone). */
export function roundForUnit(q: number, unit: string | null | undefined): number {
  const d = unitDecimals(unit);
  const f = 10 ** d;
  return d === 0 ? Math.ceil(q - 1e-9) : Math.round(q * f) / f;
}

export function formatQty(q: number, unit: string | null | undefined): string {
  const d = unitDecimals(unit);
  const s = q.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: d });
  return unit ? `${s} ${unit}` : s;
}

export function parseQty(text: string | null | undefined): number | null {
  if (text == null) return null;
  const t = text.trim().replace(/\s/g, '');
  if (!t) return null;
  const norm = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  const n = Number(norm);
  return Number.isFinite(n) ? n : null;
}

export function kitLinhas(items: KitItem[], prev: KitLinha[] = []): KitLinha[] {
  return items.map((i) => {
    const p = prev.find((x) => x.productId === i.productId);
    return { ...i, quantity: roundForUnit(i.quantity, i.unit), separado: p?.separado ?? false, qtyText: p?.qtyText ?? null };
  });
}

export function linhaQty(l: KitLinha): number {
  return l.qtyText != null ? (parseQty(l.qtyText) ?? NaN) : l.quantity;
}

/** O que vai para o banco: só o que foi marcado como separado, com quantidade > 0. */
export function kitPayload(linhas: KitLinha[]): { productId: string; quantity: number }[] {
  return linhas
    .filter((l) => l.separado)
    .map((l) => ({ productId: l.productId, quantity: linhaQty(l) }))
    .filter((x) => Number.isFinite(x.quantity) && x.quantity > 0);
}

export function validateKit(linhas: KitLinha[]): string[] {
  const e: string[] = [];
  for (const l of linhas) {
    if (!l.separado) continue;
    const q = linhaQty(l);
    if (!Number.isFinite(q) || q < 0) e.push(`${l.name}: quantidade inválida.`);
    else if (q === 0) e.push(`${l.name}: marcado como separado com quantidade zero.`);
    else if (l.quantity > 0 && q > l.quantity * 3) e.push(`${l.name}: ${formatQty(q, l.unit)} é mais que o triplo do previsto pela ficha.`);
  }
  return e;
}

export function kitResumo(linhas: KitLinha[]): { separados: number; total: number } {
  return { separados: linhas.filter((l) => l.separado).length, total: linhas.length };
}

/** Devolução: cada quantidade entre 0 e o saldo em poder; ao menos uma > 0. */
export function validateDevolucao(materials: KitSaldoMaterial[], qty: Record<string, string>): string[] {
  const e: string[] = [];
  let any = false;
  for (const m of materials) {
    const raw = qty[m.productId];
    if (raw == null || raw.trim() === '') continue;
    const q = parseQty(raw);
    if (q == null || q < 0) { e.push(`${m.name}: quantidade inválida.`); continue; }
    if (q === 0) continue;
    any = true;
    if (q > m.emPoder + 1e-6) e.push(`${m.name}: o prestador tem ${formatQty(m.emPoder, m.unit)} em poder.`);
  }
  if (!any && e.length === 0) e.push('Informe quanto voltou de algum material.');
  return e;
}

export function devolucaoPayload(materials: KitSaldoMaterial[], qty: Record<string, string>) {
  return materials
    .map((m) => ({ productId: m.productId, quantity: parseQty(qty[m.productId]) ?? 0 }))
    .filter((x) => x.quantity > 0);
}

export type AgeTone = 'ok' | 'atencao' | 'alerta';
/** Material na rua há mais de 30 dias pede revisão (mockup 05). */
export function ageTone(dias: number | null): AgeTone {
  if (dias == null) return 'ok';
  if (dias > 30) return 'alerta';
  if (dias > 15) return 'atencao';
  return 'ok';
}
