/**
 * Folha por HORA TRABALHADA — modelo ÚNICO do RH (decisão do usuário, 2026-06-01).
 *
 * O setor de RH existe pra UMA coisa: pagar cada funcionário pelas horas que ele
 * efetivamente bateu no ponto. Não há mais jornada esperada, falta, banco de
 * horas, HE automática 50/100, DSR, INSS/IRRF nem VR/VA/VT — tudo isso foi
 * aposentado. O único desconto é ADIANTAMENTO (vale).
 *
 * Cada funcionário tem um SALÁRIO-REFERÊNCIA de jornada cheia (220h/mês):
 *   valor-hora (VH) = salário ÷ 220        (as 44h/semana viram 220h/mês com DSR)
 *
 * Soma-se só as horas batidas (pares entrada→saída). Cada hora vale:
 *   - 1,5×  → sábado, domingo ou feriado (dia inteiro), OU depois das 18:00 num
 *             dia útil;
 *   - 1,0×  → o resto (dia útil, até as 18:00).
 * NÃO acumula: feriado depois das 18h continua 1,5× (não 2,25×).
 *
 *   bruto   = horas_normais × VH + horas_1,5 × VH × 1,5
 *   líquido = bruto − adiantamentos
 *
 * Quem trabalha menos (meio período, dia sim-dia não) recebe menos
 * automaticamente, porque bate menos horas — a proporção vem das HORAS, não do
 * salário. O salário cadastrado é sempre a referência cheia de 220h/mês.
 */

import { orderPunchMinutesForIntervals } from './ponto/overnightPunches';
import { twoPunchesNeedLunchMarks } from './ponto/interpretDayPunches';

/** 44h/semana → 220h/mês (DSR embutido). Base do valor-hora. */
export const MONTHLY_HOURS_DIVISOR = 220;
/** Após 18:00 em dia útil, a hora é 1,5×. */
export const PREMIUM_CUTOFF_MIN = 18 * 60;
/** Multiplicador da hora "extra" (após 18h / fim de semana / feriado). */
export const PREMIUM_MULTIPLIER = 1.5;
/** Almoço padrão deduzido quando o almoço NÃO foi batido (só entrada+saída,
 *  ou batida faltando) e o dia é longo. */
export const STANDARD_LUNCH_MIN = 60;
/** Acima disso (6h) o dia é longo o bastante pra incluir almoço. */
export const LONG_DAY_MIN = 360;
/** Janela em que o almoço acontece: 12:00–14:00 (decisão 2026-06-02). */
export const LUNCH_WINDOW_START = 12 * 60;
export const LUNCH_WINDOW_END = 14 * 60;
/** Faixa onde uma lacuna entre batidas é reconhecida como pausa de almoço. Uma
 *  pausa que TOCA esta faixa conta inteira (ex.: 13:12→14:47 = 1h35). */
export const LUNCH_BREAK_SEARCH_START = 11 * 60;
export const LUNCH_BREAK_SEARCH_END = 15 * 60;

export interface HourlyDayInput {
  date: string; // YYYY-MM-DD
  dayOfWeek: number; // 0=domingo … 6=sábado
  isHoliday: boolean;
  punches: string[]; // ['08:00','12:00','15:00','18:00']
}

export interface HourlyPayrollResult {
  hourly_rate: number; // salário ÷ 220
  normal_minutes: number; // minutos 1,0×
  premium_minutes: number; // minutos 1,5×
  worked_minutes: number; // normais + 1,5×
  normal_value: number; // R$ das horas normais
  premium_value: number; // R$ das horas 1,5× (já com o ×1,5)
  gross_value: number; // bruto
  advances_total: number; // adiantamentos (único desconto)
  net_value: number; // líquido a pagar
  incomplete_days: number; // dias com nº ímpar de batidas (falta entrada/saída)
  days_worked: number; // dias com alguma hora batida
}

function timeToMin(t: string): number {
  // Tolera anotações do relógio de ponto: '18:00*' marca batida lançada À MÃO pelo
  // RH (e há minutos ≠ 0, ex.: '12:37*'). Sem descartar o '*',
  // Number('37*')=NaN zeraria os minutos. Remove tudo que não for dígito/':'.
  const clean = String(t).replace(/[^\d:]/g, '');
  const [h, m] = clean.split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

/**
 * Batida com hora que não existe no relógio (auditoria RH 2026-07-29, D5).
 * `timeToMin` só soma h*60+m, sem checar faixa — então '29:59' virava 1.799 min e
 * ['08:00','29:59'] era PAGO como 20h59. O regex da RPC `complete_punches`
 * (`^[0-2][0-9]:[0-5][0-9]$`) aceita '29:59', então o valor chega do banco.
 * Fora da faixa → o dia vira PENDÊNCIA (não paga, não desconta), coerente com a
 * decisão de mandar toda exceção pro fluxo manual.
 */
function isPunchOutOfRange(t: string): boolean {
  const clean = String(t).replace(/[^\d:]/g, '');
  const [h, m] = clean.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return true;
  return h < 0 || h > 23 || m < 0 || m > 59;
}

/**
 * Divide os minutos batidos de UM dia em normais × 1,5×.
 * - Sábado/domingo/feriado → tudo 1,5×.
 * - Dia útil → antes das 18:00 normal; depois das 18:00 vira 1,5×.
 *
 * Batidas:
 * - **Par ≥4** (ex.: 08:00,12:00,13:00,18:00) → soma os pares reais.
 * - **n=2 turno parcial** (só manhã / só tarde / curto) → paga o par, SEM
 *   inferir almoço (decisão do dono 19/10/2026 — Mariane 13:06→18:06).
 * - **n=2 jornada cheia** (entrou de manhã e saiu ≥18h) → pendência: faltam
 *   marcas de almoço (mantém o espírito da 2026-10-17 sem travar meio período).
 * - **1, 3 ou ímpar ≥5** → pendência (auditoria 2026-07-30 / 2026-10-17).
 *
 * Almoço (decisão 2026-06-02): em dia longo (>6h) que cruza o meio-dia, garante
 * **no mínimo 1h** de almoço — se a pessoa bateu pausa MENOR que 1h, desconta o
 * que faltar; se bateu pausa MAIOR, respeita a real. A pausa considerada é a
 * maior lacuna entre batidas que toca 11:00–15:00, contada inteira (04/12/2026:
 * antes só a parte dentro de 12–14 contava e a pausa era descontada duas vezes). O desconto sai da hora normal; o que
 * sobrar sai do 1,5×. Turno parcial n=2 não cruza essa janela → sem desconto.
 */
export function splitDayMinutes(
  punches: string[],
  dayOfWeek: number,
  isHoliday: boolean,
  /**
   * Troca de dia / compensação (folga trocada): quando true, o dia é tratado como
   * dia útil NORMAL mesmo caindo em sábado/domingo/feriado — o corte das 18:00
   * ainda vale, mas o fim de semana/feriado NÃO joga tudo pra 1,5×. Usado quando
   * o funcionário trabalha um dia em troca de outro (tabela workday_swaps).
   */
  forceNormalDay: boolean = false,
): { normal: number; premium: number; incomplete: boolean } {
  const n = punches.length;
  if (n === 0) return { normal: 0, premium: 0, incomplete: false };
  // Ímpar → fila. n=2 jornada cheia sem almoço → fila. n=2 parcial e par ≥4 pagam.
  if (n % 2 !== 0) return { normal: 0, premium: 0, incomplete: true };
  if (n === 2 && twoPunchesNeedLunchMarks(punches)) {
    return { normal: 0, premium: 0, incomplete: true };
  }
  if (n < 2) return { normal: 0, premium: 0, incomplete: true };
  // Hora inexistente (ex.: '29:59') → PENDÊNCIA, nunca pagamento. Ver isPunchOutOfRange.
  if (punches.some(isPunchOutOfRange)) return { normal: 0, premium: 0, incomplete: true };
  // Ordena antes de parear (relógio fora de ordem). Virada à noite: saída de
  // madrugada na cauda da lista original ganha +1440 — senão ['08:14','03:04']
  // vira manhã 03:04→08:14. Ver overnightPunches.ts.
  const orderedMins = orderPunchMinutesForIntervals(punches);
  const intervals: [number, number][] = [];
  for (let i = 0; i + 1 < n; i += 2) intervals.push([orderedMins[i], orderedMins[i + 1]]);
  const allPremium = !forceNormalDay && (isHoliday || dayOfWeek === 0 || dayOfWeek === 6);

  // Classifica normal × 1,5× (corte às 18:00; tudo 1,5× em sáb/dom/feriado).
  let normal = 0;
  let premium = 0;
  for (const [a, b] of intervals) {
    const segments: [number, number][] = b < a ? [[a, 1440], [0, b]] : [[a, b]];
    for (const [s, e] of segments) {
      const dur = e - s;
      if (dur <= 0) continue;
      if (allPremium) { premium += dur; continue; }
      const normalPart = Math.max(0, Math.min(e, PREMIUM_CUTOFF_MIN) - s);
      normal += normalPart;
      premium += dur - normalPart;
    }
  }

  // Almoço mínimo de 1h dentro de 12:00–14:00, em dia longo que cruza o meio-dia.
  // Usa minutos já ajustados (+1440 na virada). A janela de almoço só olha o
  // trecho até 24:00 — a madrugada seguinte não entra no cálculo do almoço.
  const first = orderedMins[0];
  const last = orderedMins[n - 1];
  const sameDayEnd = Math.min(last, 1440);
  const spansLunch = sameDayEnd > first
    && first < 13 * 60
    && sameDayEnd > 13 * 60
    && (last - first) > LONG_DAY_MIN;
  if (spansLunch) {
    // Pausa REAL do almoço = a MAIOR lacuna entre pares que toca a faixa
    // 11:00–15:00, contada INTEIRA (auditoria 2026-12-04). Antes só contava a
    // parte da pausa dentro de 12:00–14:00: quem almoçou 13:12→14:47 (1h35) tinha
    // 48 min reconhecidos e perdia +12 min; 10:54→13:19 / 14:08→18:10 perdia 19 min
    // em vez de 11. A regra do dono (mínimo de 1h de almoço) continua igual — só
    // deixa de descontar duas vezes a pausa que já foi batida.
    let breakTaken = 0;
    for (let i = 0; i + 1 < intervals.length; i++) {
      const gapStart = intervals[i][1];
      const gapEnd = intervals[i + 1][0];
      if (gapEnd <= gapStart) continue;
      if (gapStart < LUNCH_BREAK_SEARCH_END && gapEnd > LUNCH_BREAK_SEARCH_START) {
        breakTaken = Math.max(breakTaken, gapEnd - gapStart);
      }
    }
    let lunch = Math.max(0, STANDARD_LUNCH_MIN - breakTaken); // completa até 1h
    const fromNormal = Math.min(lunch, normal);
    normal -= fromNormal;
    lunch -= fromNormal;
    premium = Math.max(0, premium - lunch);
  }

  return { normal, premium, incomplete: false };
}

export function calculateHourlyPayroll(
  salary: number,
  days: HourlyDayInput[],
  advancesTotal: number,
  divisor: number = MONTHLY_HOURS_DIVISOR,
): HourlyPayrollResult {
  const hourlyRate = divisor > 0 ? (Number(salary) || 0) / divisor : 0;
  let normalMin = 0;
  let premiumMin = 0;
  let incompleteDays = 0;
  let daysWorked = 0;

  for (const d of days) {
    const punches = Array.isArray(d.punches) ? d.punches : [];
    if (punches.length < 2) {
      if (punches.length === 1) incompleteDays++;
      continue;
    }
    const { normal, premium, incomplete } = splitDayMinutes(punches, d.dayOfWeek, d.isHoliday);
    if (incomplete) incompleteDays++;
    if (normal + premium > 0) daysWorked++;
    normalMin += normal;
    premiumMin += premium;
  }

  const normalValue = (normalMin / 60) * hourlyRate;
  const premiumValue = (premiumMin / 60) * hourlyRate * PREMIUM_MULTIPLIER;
  const gross = normalValue + premiumValue;
  const adv = Number(advancesTotal) || 0;
  const round2 = (n: number) => Math.round(n * 100) / 100;

  return {
    hourly_rate: Number(hourlyRate.toFixed(4)),
    normal_minutes: normalMin,
    premium_minutes: premiumMin,
    worked_minutes: normalMin + premiumMin,
    normal_value: round2(normalValue),
    premium_value: round2(premiumValue),
    gross_value: round2(gross),
    advances_total: round2(adv),
    net_value: round2(gross - adv),
    incomplete_days: incompleteDays,
    days_worked: daysWorked,
  };
}
