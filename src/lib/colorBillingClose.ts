/**
 * Desempate de cor na mesma semana de faturamento.
 * Decisão do Leonardo em 23/12/2026: agrupa por cor, e a cor que fecha
 * faturamento antes vem primeiro. Prioridade de cliente não entra.
 *
 * Regra (espelho do SQL em production_motor_candidates):
 * 1. menor data de entrega/faturamento dos PVs da cor;
 * 2. maior avanço do PV;
 * 3. menor número de PV;
 * 4. nome da cor, só para estabilidade.
 */

export interface ColorBillingCloseInput {
  color: string;
  deliveryDeadline: string | null;
  billingAnchor: string | null;
  pvProgress: number;
  pvNumber: string | null;
}

export function colorCloseDeadline(row: ColorBillingCloseInput): string {
  return row.deliveryDeadline || row.billingAnchor || '9999-12-31';
}

export function compareColorBillingClose(a: ColorBillingCloseInput, b: ColorBillingCloseInput): number {
  const da = colorCloseDeadline(a);
  const db = colorCloseDeadline(b);
  if (da !== db) return da < db ? -1 : 1;
  if (a.pvProgress !== b.pvProgress) return b.pvProgress - a.pvProgress;
  const pa = a.pvNumber || '';
  const pb = b.pvNumber || '';
  if (pa !== pb) return pa.localeCompare(pb, 'pt-BR', { numeric: true });
  return a.color.localeCompare(b.color, 'pt-BR');
}

/** Agrupa por cor e ordena as cores pela que fecha faturamento antes. */
export function sortColorsByBillingClose<T extends ColorBillingCloseInput>(rows: T[]): T[] {
  const byColor = new Map<string, T[]>();
  for (const row of rows) {
    const key = row.color.trim().toLocaleLowerCase('pt-BR');
    const list = byColor.get(key) ?? [];
    list.push(row);
    byColor.set(key, list);
  }
  const colors = [...byColor.entries()].map(([key, items]) => {
    const lead = [...items].sort(compareColorBillingClose)[0];
    return { key, lead, items };
  });
  colors.sort((a, b) => compareColorBillingClose(a.lead, b.lead));
  return colors.flatMap((c) => c.items);
}
