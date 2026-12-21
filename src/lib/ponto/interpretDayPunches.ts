// interpretDayPunches.ts — lê uma lista plana de batidas e diz QUAL marcação
// faltou, pra pré-preencher os 4 slots nomeados na UI de pendências.
//
// Decisão 2026-10-17: n=3 SEMPRE pendência. n=2 jornada cheia (cruza almoço)
// deixou de ser pendência em 21/12/2026: o motor desconta 1h de almoço
// (jornada >6h cruzando o meio-dia) e paga o dia. n=2 turno parcial
// (só manhã/tarde) continua pagando o par. Este módulo classifica *qual*
// slot falta em n=3 (mapThreePunchesToNamedSlots); threePunchesStayPending
// continua true.

export const LUNCH_START_MIN = 12 * 60;
export const LUNCH_END_MIN = 13 * 60;
export const LUNCH_MID_MIN = 12 * 60 + 30;
export const WEEKDAY_EXIT_MIN = 18 * 60;
/** Jornada canônica de dia útil: 08:00–12:00 + 13:00–18:00. */
export const WEEKDAY_JOURNEY_MIN = 9 * 60;

export type ThreePunchKind =
  | 'missing_final_exit'
  | 'missing_lunch_out'
  | 'missing_lunch_return';

export interface ThreePunchInterpretation {
  kind: ThreePunchKind;
  incomplete: boolean;
  intervals: [number, number][];
}

/** 'HH:MM' / 'HH:MM*' → minutos do dia. Fora da faixa → null. */
export function punchToMin(t: string): number | null {
  const clean = String(t).replace(/[^\d:]/g, '');
  const [h, m] = clean.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

export function sortedPunchMinutes(punches: string[]): number[] | null {
  const mins: number[] = [];
  for (const p of punches) {
    const m = punchToMin(p);
    if (m == null) return null;
    mins.push(m);
  }
  return mins.sort((a, b) => a - b);
}

/**
 * 3 batidas ordenadas — só classifica QUAL slot falta pra UI.
 * Sempre `incomplete: true` (decisão 2026-10-17): não paga, não some da fila.
 * `intervals` fica vazio de propósito (o motor não consome mais este caminho).
 */
export function interpretThreePunches(sortedMinutes: number[]): ThreePunchInterpretation {
  if (sortedMinutes.length !== 3) {
    return { kind: 'missing_final_exit', incomplete: true, intervals: [] };
  }
  const [, b, c] = sortedMinutes;
  if (c <= LUNCH_END_MIN) {
    return { kind: 'missing_final_exit', incomplete: true, intervals: [] };
  }
  if (b >= LUNCH_MID_MIN) {
    return { kind: 'missing_lunch_out', incomplete: true, intervals: [] };
  }
  return { kind: 'missing_lunch_return', incomplete: true, intervals: [] };
}

export function interpretDayPunches(punches: string[]): ThreePunchInterpretation | null {
  const mins = sortedPunchMinutes(punches || []);
  if (!mins || mins.length !== 3) return null;
  return interpretThreePunches(mins);
}

/**
 * Sábado (fora da escala) que MESMO ASSIM parece jornada de dia útil:
 * entrou de manhã e saiu às 18h ou depois. HE = só o excedente das 9h, não o
 * dia inteiro (caso 22/08: 08:01→18:25 não é +9h24 de extra). Domingo e
 * feriado continuam crédito integral (folga trabalhada).
 */
export function looksLikeWeekdayJourney(punches: string[]): boolean {
  const mins = sortedPunchMinutes(punches || []);
  if (!mins || mins.length < 2) return false;
  const first = mins[0];
  const last = mins[mins.length - 1];
  return first < LUNCH_START_MIN && last >= WEEKDAY_EXIT_MIN;
}

/**
 * Duas batidas nunca pedem marcas de almoço para fechar o dia (21/12/2026).
 *
 * Jornada cheia que cruza o almoço (ex.: 08:11→20:37) e virada à noite
 * (ex.: 07:18→02:22) são pagas pelo motor com desconto automático de 1h
 * quando a jornada >6h cruza o meio-dia. Turno parcial continua pagando
 * o par. A função permanece para os callers da UI/SQL espelho.
 */
export function twoPunchesNeedLunchMarks(_punches: string[]): boolean {
  return false;
}

/**
 * Sempre true (decisão 2026-10-17): n=3 não é mais interpretado como completo.
 * Mantido como API pra callers da fila/serviço de pendências.
 */
export function threePunchesStayPending(_punches?: string[]): boolean {
  return true;
}

export interface NamedPunchSlots {
  entrada: string;
  saidaAlmoco: string;
  voltaAlmoco: string;
  saida: string;
}

/**
 * 3 batidas nos slots nomeados do lançamento manual. Sem isto a UI posicional
 * joga a saída real em "Volta almoço" e o RH acrescenta 18:00 em cima.
 */
export function mapThreePunchesToNamedSlots(punches: string[]): NamedPunchSlots | null {
  const interp = interpretDayPunches(punches);
  if (!interp) return null;
  const mins = sortedPunchMinutes(punches);
  if (!mins) return null;
  const sorted = [...punches].sort((a, b) => (punchToMin(a) ?? 0) - (punchToMin(b) ?? 0));
  const [p1, p2, p3] = sorted;
  if (interp.kind === 'missing_lunch_out') {
    return { entrada: p1, saidaAlmoco: '', voltaAlmoco: p2, saida: p3 };
  }
  if (interp.kind === 'missing_lunch_return') {
    return { entrada: p1, saidaAlmoco: p2, voltaAlmoco: '', saida: p3 };
  }
  return { entrada: p1, saidaAlmoco: p2, voltaAlmoco: p3, saida: '' };
}

/** Sugere 18:00 enquanto o dia não tem os 4 slots (sempre, se incompleto). */
export function shouldSuggestFinalExit(punches: string[]): boolean {
  return (punches || []).length < 4;
}
