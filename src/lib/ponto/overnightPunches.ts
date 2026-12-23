/**
 * Virada à noite — batida de saída após meia-noite.
 *
 * O relógio grava a saída na data civil seguinte (ex.: entrada 08:14 no dia D e
 * saída 03:04 no dia D+1). Sem tratamento:
 *  1. D fica incompleto / pendente;
 *  2. D+1 vira "entrada" solta ou jornada fantasma se houver outras batidas;
 *  3. o sort cronológico de `splitDayMinutes` transforma `['08:14','03:04']` em
 *     manhã 03:04→08:14 em vez de virada 08:14→03:04(+1d).
 *
 * Este módulo:
 *  - detecta e carrega batidas de madrugada (D+1 → D) quando D precisa de saída;
 *  - ordena minutos de intervalo com saída de virada em +1440.
 *
 * Folga/Troca de Dia NÃO são o caminho: com falta-como-horas-v3 o descanso no
 * dia seguinte entra como débito de horas e já compensa a HE da noite.
 */

/** Fim do período noturno convencional (CLT 22h–5h). Saídas < 05:00 são virada. */
export const OVERNIGHT_DAWN_CUTOFF_MIN = 5 * 60;

export interface OvernightCarry {
  workDate: string;
  nextDate: string;
  /** Batidas de madrugada movidas de nextDate → workDate (ordem original). */
  carriedPunches: string[];
  /** Batidas que permanecem em nextDate. */
  remainingNextPunches: string[];
  workPunchesBefore: string[];
  workPunchesAfter: string[];
}

function cleanPunch(raw: string): string {
  return String(raw || '').replace(/[^\d:]/g, '');
}

export function punchToMinutes(raw: string): number {
  const clean = cleanPunch(raw);
  const [h, m] = clean.split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function isValidPunch(raw: string): boolean {
  const clean = cleanPunch(raw);
  const [h, m] = clean.split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) && h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

function addCalendarDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

/**
 * Dia "precisa de saída de virada": ímpar ou 1 batida. n=3 sempre pode
 * receber a madrugada de D+1 — inclusive quando a última batida é após 16h
 * (ex.: [13:15, 16:32, 16:51] + 01:23 no dia seguinte). Sem madrugada em
 * D+1 o carry simplesmente não dispara.
 */
export function dayNeedsOvernightExit(punches: string[]): boolean {
  const valid = (punches || []).filter(isValidPunch);
  const n = valid.length;
  if (n === 0) return false;
  if (n === 1) return true;
  return n % 2 === 1;
}

/** Prefixo de madrugada (< 05:00) na ordem original do relógio. */
export function takeDawnPrefix(punches: string[]): { dawn: string[]; rest: string[] } {
  const dawn: string[] = [];
  const rest: string[] = [];
  let inPrefix = true;
  for (const punch of punches || []) {
    if (!isValidPunch(punch)) {
      if (inPrefix) dawn.push(punch);
      else rest.push(punch);
      continue;
    }
    if (inPrefix && punchToMinutes(punch) < OVERNIGHT_DAWN_CUTOFF_MIN) {
      dawn.push(punch);
      continue;
    }
    inPrefix = false;
    rest.push(punch);
  }
  return { dawn, rest };
}

/**
 * Minutos para parear intervalos. Saída(s) de virada no fim da lista original
 * (relógio) ganham +1440 para o sort não invertê-las pra manhã.
 *
 * Ex.: ['08:14','03:04'] → [494, 1634] → intervalo 08:14→03:04(+1).
 */
export function orderPunchMinutesForIntervals(punches: string[]): number[] {
  const raw = (punches || []).filter(isValidPunch).map(punchToMinutes);
  if (raw.length < 2) return [...raw].sort((a, b) => a - b);

  const adjusted = [...raw];
  // Cauda: batida final de madrugada gravada DEPOIS de uma batida diurna
  // (ordem do relógio / Relatório de Presença com `+`).
  const last = adjusted[adjusted.length - 1];
  const prev = adjusted[adjusted.length - 2];
  if (last < OVERNIGHT_DAWN_CUTOFF_MIN && last < prev) {
    adjusted[adjusted.length - 1] = last + 1440;
    return adjusted.sort((a, b) => a - b);
  }

  // Import TXT/XLS ordena o dia: a madrugada vai para o início. Só n=2
  // é reinterpretado — par ≥4 com entrada de madrugada é turno noturno
  // (02:25→08:39 + 12:56→20:28), não virada.
  const sorted = [...raw].sort((a, b) => a - b);
  if (sorted.length === 2) {
    const [first, last] = sorted;
    if (first < OVERNIGHT_DAWN_CUTOFF_MIN && last >= OVERNIGHT_DAWN_CUTOFF_MIN) {
      const morningSpan = last - first;
      // 00:00 no corpus costuma ser início de jornada (RH), não saída de virada.
      const looksLikeOvernight = (last >= 12 * 60 && first > 0) || morningSpan < 6 * 60;
      if (looksLikeOvernight) {
        return [last, first + 1440];
      }
    }
  }
  return sorted;
}

/**
 * Detecta pares (D, D+1) em que a madrugada de D+1 completa a saída de D.
 * Não grava nada — devolve o plano pra UI / motor.
 *
 * Encadeia na ordem civil: depois de mover a madrugada de D+1 para D, o
 * que restou em D+1 é que decide se D+1 ainda precisa de saída. Detectar
 * todos os pares no mapa original e aplicar depois duplicava a madrugada
 * (ficava em D e voltava em D+1 via workPunchesAfter obsoleto).
 */
export function detectOvernightCarries(
  punchesByDate: Map<string, string[]>,
): OvernightCarry[] {
  return planOvernightCarry(punchesByDate).carries;
}

/**
 * Aplica o carregamento de virada em memória (folha/espelho). Idempotente.
 */
export function applyOvernightCarry(
  punchesByDate: Map<string, string[]>,
): { punchesByDate: Map<string, string[]>; carries: OvernightCarry[] } {
  const planned = planOvernightCarry(punchesByDate);
  if (planned.carries.length === 0) {
    return { punchesByDate, carries: planned.carries };
  }
  return planned;
}

function planOvernightCarry(
  punchesByDate: Map<string, string[]>,
): { punchesByDate: Map<string, string[]>; carries: OvernightCarry[] } {
  const carries: OvernightCarry[] = [];
  const next = new Map<string, string[]>();
  for (const [date, punches] of punchesByDate) next.set(date, [...punches]);

  const dates = [...punchesByDate.keys()].sort();
  for (const workDate of dates) {
    const nextDate = addCalendarDays(workDate, 1);
    const workPunches = next.get(workDate) || [];
    const nextPunches = next.get(nextDate) || [];
    if (!dayNeedsOvernightExit(workPunches)) continue;
    const { dawn, rest } = takeDawnPrefix(nextPunches);
    if (dawn.length === 0) continue;
    const workPunchesAfter = [...workPunches, ...dawn];
    carries.push({
      workDate,
      nextDate,
      carriedPunches: dawn,
      remainingNextPunches: rest,
      workPunchesBefore: [...workPunches],
      workPunchesAfter,
    });
    next.set(workDate, workPunchesAfter);
    if (rest.length > 0) {
      next.set(nextDate, rest);
    } else {
      next.delete(nextDate);
    }
  }
  return { punchesByDate: next, carries };
}
