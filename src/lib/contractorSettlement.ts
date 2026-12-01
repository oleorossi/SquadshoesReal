/**
 * Fechamento do prestador (E2) — regras puras, espelho do SQL em
 * supabase/migrations/20270101072000_fechamento_prestador.sql.
 *
 * O banco calcula e grava; aqui a tela recalcula o resumo na hora em que o
 * usuário mexe em ajuste ou material da perda, e a prévia (?previa=1) usa os
 * mesmos números sem tocar no banco.
 */

export type SettlementPeriodKind = 'semanal' | 'quinzenal' | 'mensal';
export type SettlementLineKind = 'servico' | 'perda' | 'estorno' | 'ajuste';

export const SETTLEMENT_PERIOD_LABEL: Record<SettlementPeriodKind, string> = {
  semanal: 'Semanal (seg a dom)',
  quinzenal: 'Quinzenal (1–15 e 16–fim)',
  mensal: 'Mensal',
};

export const SETTLEMENT_LINE_LABEL: Record<SettlementLineKind, string> = {
  servico: 'Serviço',
  perda: 'Perda',
  estorno: 'Estorno',
  ajuste: 'Ajuste',
};

export interface SettlementLine {
  line_kind: SettlementLineKind;
  source_type: 'service_order_return' | 'service_order' | 'manual';
  source_id: string | null;
  service_order_id: string | null;
  os_number: string | null;
  line_date: string | null;
  description: string | null;
  quantity: number;
  unit_price: number;
  material_per_pair: number;
  service_amount: number;
  material_amount: number;
  amount: number;
  replaced_payable_id?: string | null;
  previous_period: boolean;
}

export interface SettlementAdjustment {
  description: string;
  /** Negativo = desconto/adiantamento; positivo = acréscimo. */
  amount: number;
}

export interface SettlementContractorRules {
  id: string;
  name: string;
  payment_period: SettlementPeriodKind;
  payment_days: number | null;
  loss_discount_enabled: boolean;
  loss_discount_material: boolean;
  loss_material_cost_per_pair: number;
}

export interface SettlementPreview {
  contractor: SettlementContractorRules;
  period_start: string;
  period_end: string;
  lines: SettlementLine[];
  paid_outside: Array<{ payable_id: string; description: string; amount: number; amount_paid: number; status: string; due_date: string }>;
}

export interface SettlementTotals {
  goodPairs: number;
  lostPairs: number;
  gross: number;
  lossDiscount: number;
  reversal: number;
  adjustments: number;
  net: number;
  previousCount: number;
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function toIso(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function fromIso(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

/** Mesmo recorte de contractor_settlement_period(). */
export function settlementPeriodFor(kind: SettlementPeriodKind, refIso: string): { start: string; end: string } {
  const ref = fromIso(refIso);
  const y = ref.getUTCFullYear();
  const m = ref.getUTCMonth();
  const day = ref.getUTCDate();
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  if (kind === 'semanal') {
    const isoDow = ref.getUTCDay() === 0 ? 7 : ref.getUTCDay();
    const start = new Date(ref.getTime() - (isoDow - 1) * 86400000);
    const end = new Date(start.getTime() + 6 * 86400000);
    return { start: toIso(start), end: toIso(end) };
  }
  if (kind === 'quinzenal') {
    return day <= 15
      ? { start: toIso(new Date(Date.UTC(y, m, 1))), end: toIso(new Date(Date.UTC(y, m, 15))) }
      : { start: toIso(new Date(Date.UTC(y, m, 16))), end: toIso(new Date(Date.UTC(y, m, lastDay))) };
  }
  return { start: toIso(new Date(Date.UTC(y, m, 1))), end: toIso(new Date(Date.UTC(y, m, lastDay))) };
}

/** Período anterior (-1) ou seguinte (+1) ao que contém refIso. */
export function shiftSettlementPeriod(kind: SettlementPeriodKind, refIso: string, step: -1 | 1) {
  const cur = settlementPeriodFor(kind, refIso);
  const pivot = step < 0
    ? new Date(fromIso(cur.start).getTime() - 86400000)
    : new Date(fromIso(cur.end).getTime() + 86400000);
  return settlementPeriodFor(kind, toIso(pivot));
}

export function formatPeriodLabel(startIso: string, endIso: string) {
  const f = (iso: string) => {
    const [y, m, d] = iso.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  };
  return `${f(startIso)} a ${f(endIso)}`;
}

/**
 * Aplica o material por par informado na tela às linhas de perda (mesma conta
 * do p_material_overrides do close_contractor_settlement).
 */
export function applyMaterialOverrides(
  lines: SettlementLine[],
  overrides: Record<string, number | null | undefined>,
): SettlementLine[] {
  return lines.map((l) => {
    if (l.line_kind !== 'perda' || !l.source_id) return l;
    const raw = overrides[l.source_id];
    if (raw === undefined || raw === null || Number.isNaN(Number(raw))) return l;
    const perPair = Math.max(0, Number(raw));
    const material = round2(l.quantity * perPair);
    return { ...l, material_per_pair: perPair, material_amount: material, amount: -round2(l.service_amount + material) };
  });
}

export function summarizeSettlement(
  lines: SettlementLine[],
  adjustments: SettlementAdjustment[] = [],
): SettlementTotals {
  let gross = 0;
  let lossDiscount = 0;
  let reversal = 0;
  let goodPairs = 0;
  let lostPairs = 0;
  let previousCount = 0;
  for (const l of lines) {
    const amount = Number(l.amount) || 0;
    if (l.previous_period) previousCount += 1;
    if (l.line_kind === 'servico') { gross += amount; goodPairs += Number(l.quantity) || 0; }
    else if (l.line_kind === 'perda') { lossDiscount += -amount; lostPairs += Number(l.quantity) || 0; }
    else if (l.line_kind === 'estorno') reversal += amount;
  }
  const adj = adjustments
    .filter((a) => a.description.trim() && Number(a.amount))
    .reduce((s, a) => s + round2(Number(a.amount)), 0);
  const net = round2(gross - lossDiscount + reversal + adj);
  return {
    goodPairs, lostPairs, previousCount,
    gross: round2(gross), lossDiscount: round2(lossDiscount), reversal: round2(reversal),
    adjustments: round2(adj), net,
  };
}

export interface SettlementValidation {
  ok: boolean;
  errors: string[];
}

export function validateSettlement(lines: SettlementLine[], adjustments: SettlementAdjustment[]): SettlementValidation {
  const errors: string[] = [];
  const t = summarizeSettlement(lines, adjustments);
  if (lines.length === 0 && adjustments.every((a) => !Number(a.amount))) errors.push('Nada a fechar neste período.');
  if (adjustments.some((a) => Number(a.amount) && !a.description.trim())) errors.push('Todo ajuste precisa de descrição.');
  if (t.net < 0) errors.push('Os descontos passam do valor a pagar. Revise as perdas ou os ajustes.');
  return { ok: errors.length === 0, errors };
}

export type SettlementDisplayStatus = 'fechado' | 'pago' | 'pago_parcial' | 'cancelado' | 'sem_titulo';

export function settlementDisplayStatus(row: {
  status: string;
  net_amount: number;
  payable_status?: string | null;
  amount_paid?: number | null;
}): SettlementDisplayStatus {
  if (row.status === 'cancelado') return 'cancelado';
  if (Number(row.net_amount) === 0) return 'sem_titulo';
  if ((row.payable_status ?? '').toLowerCase() === 'paid') return 'pago';
  if (Number(row.amount_paid) > 0) return 'pago_parcial';
  return 'fechado';
}

export const SETTLEMENT_STATUS_LABEL: Record<SettlementDisplayStatus, string> = {
  fechado: 'A pagar',
  pago: 'Pago',
  pago_parcial: 'Pago em parte',
  cancelado: 'Cancelado',
  sem_titulo: 'Fechado (nada a pagar)',
};

/** Data de vencimento padrão (fim do período + prazo do prestador, teto 120). */
export function defaultSettlementDueDate(periodEndIso: string, paymentDays: number | null | undefined) {
  const days = Math.min(Math.max(Number(paymentDays) || 0, 0), 120);
  return toIso(new Date(fromIso(periodEndIso).getTime() + days * 86400000));
}

/** Prévia (?previa=1): exemplo com os números da planilha de novembro, nada é gravado. */
export function previewSampleSettlement(): SettlementPreview {
  const linha = (d: string, os: string, desc: string, q: number, p: number, prev = false): SettlementLine => ({
    line_kind: 'servico', source_type: 'service_order_return', source_id: `ex-${d}-${os}`,
    service_order_id: null, os_number: os, line_date: d, description: desc, quantity: q, unit_price: p,
    material_per_pair: 0, service_amount: round2(q * p), material_amount: 0, amount: round2(q * p),
    replaced_payable_id: null, previous_period: prev,
  });
  return {
    contractor: {
      id: 'previa', name: 'Patricia (exemplo)', payment_period: 'semanal', payment_days: 7,
      loss_discount_enabled: true, loss_discount_material: true, loss_material_cost_per_pair: 3,
    },
    period_start: '2026-11-23',
    period_end: '2026-11-29',
    lines: [
      linha('2026-11-19', 'OS-EX01', 'Traseiro · Preto · 120 pares bons', 120, 1.5, true),
      linha('2026-11-24', 'OS-EX02', 'Traseiro · Preto · 120 pares bons', 120, 1.5),
      linha('2026-11-25', 'OS-EX03', 'Remessa do Ateliê · I90 Preto · 118 pares bons', 118, 1.2),
      linha('2026-11-27', 'OS-EX04', 'Remessa do Ateliê · I701 Off · 240 pares bons', 240, 1.2),
      {
        line_kind: 'perda', source_type: 'service_order_return', source_id: 'ex-perda-1',
        service_order_id: null, os_number: 'OS-EX03', line_date: '2026-11-25',
        description: 'Remessa do Ateliê · I90 Preto · 2 pares perdidos', quantity: 2, unit_price: 1.2,
        material_per_pair: 3, service_amount: 2.4, material_amount: 6, amount: -8.4,
        replaced_payable_id: null, previous_period: false,
      },
    ],
    paid_outside: [],
  };
}
