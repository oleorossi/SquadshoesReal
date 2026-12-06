/**
 * Conferências CLT por dia a partir das batidas (auditoria do motor de horas
 * extras, 04/12/2026). Somente LEITURA/ALERTA: nada aqui muda o valor da folha.
 * Servem pra o espelho semanal mostrar o que a CLT pede e o motor ainda não paga
 * (decisões pendentes do dono — ver docs/AUDITORIA_HORAS_EXTRAS_2026-12-04.md):
 *
 *  - Adicional noturno (art. 73): trabalho entre 22:00 e 05:00, com hora reduzida
 *    de 52min30s (7 h de relógio = 8 h noturnas).
 *  - Intervalo intrajornada (art. 71): jornada acima de 6 h exige 1 h de pausa;
 *    o que faltar é "intervalo suprimido" (art. 71 §4).
 *  - Limite diário (art. 59): no máximo 2 h extras por dia → acima de 10 h é alerta.
 *  - Interjornada (art. 66): 11 h de descanso entre a saída de um dia e a entrada
 *    do seguinte.
 */
import { orderPunchMinutesForIntervals } from './overnightPunches';

export const NIGHT_START_MIN = 22 * 60;
export const NIGHT_END_MIN = 5 * 60;
/** Hora noturna reduzida: 52min30s. */
export const NIGHT_HOUR_MIN = 52.5;
export const DAILY_LIMIT_MIN = 10 * 60;
export const INTERJORNADA_MIN = 11 * 60;
export const MIN_BREAK_LONG_DAY_MIN = 60;
const LONG_DAY_MIN = 6 * 60;
const BREAK_SEARCH_START = 11 * 60;
const BREAK_SEARCH_END = 15 * 60;

export interface CltDayCheck {
  /** Minutos de relógio entre 22:00 e 05:00. */
  nightClockMinutes: number;
  /** Mesmos minutos em hora noturna reduzida (×60/52,5). */
  nightReducedMinutes: number;
  /** Minutos que faltaram pra 1 h de intervalo em jornada > 6 h. */
  shortBreakMinutes: number;
  /** Trabalhou mais de 10 h no dia (pares reais). */
  overDailyLimit: boolean;
  /** Minutos trabalhados pelos pares reais (sem desconto de almoço). */
  pairedMinutes: number;
  /** Primeira e última batida em minutos (a última pode passar de 1440). */
  firstMinute: number | null;
  lastMinute: number | null;
}

const EMPTY: CltDayCheck = {
  nightClockMinutes: 0,
  nightReducedMinutes: 0,
  shortBreakMinutes: 0,
  overDailyLimit: false,
  pairedMinutes: 0,
  firstMinute: null,
  lastMinute: null,
};

function overlap(a: number, b: number, s: number, e: number): number {
  return Math.max(0, Math.min(b, e) - Math.max(a, s));
}

/** Só dias com nº PAR de batidas (≥2) são avaliados — ímpar é pendência. */
export function checkCltDay(punches: string[]): CltDayCheck {
  const list = Array.isArray(punches) ? punches : [];
  if (list.length < 2 || list.length % 2 !== 0) return EMPTY;
  const mins = orderPunchMinutesForIntervals(list);
  if (mins.length !== list.length) return EMPTY;
  const intervals: [number, number][] = [];
  for (let i = 0; i + 1 < mins.length; i += 2) intervals.push([mins[i], mins[i + 1]]);

  let paired = 0;
  let night = 0;
  for (const [a, b] of intervals) {
    if (b <= a) continue;
    paired += b - a;
    // Madrugada do próprio dia (00:00–05:00) e noite (22:00–05:00 do dia seguinte).
    night += overlap(a, b, 0, NIGHT_END_MIN);
    night += overlap(a, b, NIGHT_START_MIN, 1440 + NIGHT_END_MIN);
  }

  let largestBreak = 0;
  for (let i = 0; i + 1 < intervals.length; i++) {
    const gs = intervals[i][1];
    const ge = intervals[i + 1][0];
    if (ge > gs && gs < BREAK_SEARCH_END && ge > BREAK_SEARCH_START) {
      largestBreak = Math.max(largestBreak, ge - gs);
    }
  }
  const shortBreak = paired > LONG_DAY_MIN ? Math.max(0, MIN_BREAK_LONG_DAY_MIN - largestBreak) : 0;

  return {
    nightClockMinutes: night,
    nightReducedMinutes: Math.round((night * 60) / NIGHT_HOUR_MIN),
    shortBreakMinutes: shortBreak,
    overDailyLimit: paired > DAILY_LIMIT_MIN,
    pairedMinutes: paired,
    firstMinute: mins[0],
    lastMinute: mins[mins.length - 1],
  };
}

/**
 * Descanso entre a última batida de um dia e a primeira do dia seguinte (min).
 * `null` quando algum dos dois não tem batidas completas.
 */
export function restBetweenDays(prev: CltDayCheck, next: CltDayCheck): number | null {
  if (prev.lastMinute == null || next.firstMinute == null) return null;
  return 1440 - prev.lastMinute + next.firstMinute;
}
