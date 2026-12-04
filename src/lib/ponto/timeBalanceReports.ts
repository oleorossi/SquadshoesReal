import type { SalaryDayLedger, SalaryDayLedgerStatus } from '@/lib/salaryPayroll';
import { classifyPayrollCalendarDay, type PayrollCalendarDayKind } from '@/lib/ponto/payrollCalendarDay';
import type { MonthHeBreakdown } from '@/lib/ponto/timeBalancePeriod';
import { getISOWeekKey, getWeekMonday, getWeekSunday } from '@/lib/weeklyTimeCalculation';
import { checkCltDay, restBetweenDays, INTERJORNADA_MIN, type CltDayCheck } from '@/lib/ponto/cltDayChecks';

export type TimeBalanceReportKind = 'overtime' | 'deficit' | 'all';

export interface TimeBalanceEmployeeInput {
  id: string;
  name: string;
  department?: string | null;
  paymentType?: string | null;
  /** Ausência = ativo (não quebra callers/testes antigos). */
  active?: boolean;
  ledger?: SalaryDayLedger[] | null;
  rawCreditMinutes?: number | null;
  rawDebitMinutes?: number | null;
  compensatedMinutes?: number | null;
  payableOvertimeMinutes?: number | null;
  payableDebitMinutes?: number | null;
  overtimeValue?: number | null;
  overtimeRateMissing?: boolean | null;
  /** Soma mês a mês quando o intervalo é feito de meses civis completos. */
  monthBreakdown?: MonthHeBreakdown[] | null;
  /**
   * Carga semanal CONTRATUAL em minutos (ex.: 44h = 2640). Quando presente, a
   * meta da semana sai do contrato (44h ÷ dias escalados = 8h48/dia), não da
   * jornada diária da escala (08–18 c/ 1h = 9h/dia = 45h/sem). Ausente = legado.
   */
  weeklyContractMinutes?: number | null;
  /** Dias da semana escalados (0=dom … 6=sáb). Usado com weeklyContractMinutes. */
  scheduledDows?: number[] | null;
}

/** Alertas CLT da semana (somente leitura — não alteram valores da folha). */
export interface TimeBalanceWeekAlerts {
  /** Minutos entre 22:00 e 05:00 (relógio). */
  nightClockMinutes: number;
  /** Os mesmos minutos em hora noturna reduzida (52min30s). */
  nightReducedMinutes: number;
  /** Dias com mais de 10h trabalhadas. */
  overDailyLimitDays: number;
  /** Dias com intervalo de almoço menor que 1h em jornada > 6h. */
  shortBreakDays: number;
  /** Minutos de intervalo que faltaram pra 1h, somados. */
  shortBreakMinutes: number;
  /** Dias em que o descanso desde a saída anterior foi menor que 11h. */
  shortRestDays: number;
}

export interface TimeBalanceDay {
  date: string;
  dayOfWeek: number;
  punches: string[];
  expectedMinutes: number;
  workedMinutes: number;
  balanceMinutes: number;
  status: SalaryDayLedgerStatus;
  isHoliday: boolean;
  /** Rótulo da célula (HE / −Xh / compensado) — mesma regra do calendário da folha. */
  cellKind: PayrollCalendarDayKind;
  cellLabel: string;
  /** Meta do dia que ficou FORA da conta por batida incompleta (a confirmar). */
  pendingExpectedMinutes: number;
  clt: CltDayCheck;
}

export interface TimeBalanceWeek {
  key: string;
  startDate: string;
  endDate: string;
  expectedMinutes: number;
  workedMinutes: number;
  balanceMinutes: number;
  overtimeMinutes: number;
  deficitMinutes: number;
  hasPendingPunches: boolean;
  /** Dias da semana com batida incompleta (fora da conta até resolver). */
  pendingDays: number;
  /** Meta desses dias — "a confirmar", não vira débito (igual à folha). */
  pendingExpectedMinutes: number;
  /** A semana foi cortada pelo início/fim do período consultado. */
  partial: boolean;
  /** Primeiro e último dia da semana DENTRO do período consultado. */
  firstDate: string;
  lastDate: string;
  alerts: TimeBalanceWeekAlerts;
  days: TimeBalanceDay[];
}

export interface EmployeeTimeBalanceReport {
  id: string;
  name: string;
  department: string;
  paymentType: string;
  /** Ausência = ativo (não quebra callers/testes antigos). */
  active?: boolean;
  weeks: TimeBalanceWeek[];
  /** Carga semanal contratual usada como meta (min) ou null quando legado. */
  weeklyContractMinutes: number | null;
  alerts: TimeBalanceWeekAlerts;
  totalExpectedMinutes: number;
  totalWorkedMinutes: number;
  totalOvertimeMinutes: number;
  totalDeficitMinutes: number;
  overtimeWeeks: number;
  deficitWeeks: number;
  pendingPunchDays: number;
  totalRawCreditMinutes: number;
  totalRawDebitMinutes: number;
  totalCompensatedMinutes: number;
  totalPayableOvertimeMinutes: number;
  totalPayableDebitMinutes: number;
  finalPayableBalanceMinutes: number;
  /**
   * Minutos de HE usados só no card/coluna "Valor de HE a pagar".
   * Zera quando o período fecha em débito ou compensado — o
   * `totalPayableOvertimeMinutes` continua intacto pra montar o resultado final.
   */
  payableOvertimeForPaymentMinutes: number;
  overtimeValue: number;
  overtimeRateMissing: boolean;
  /** Presente só com meses civis completos agregados. */
  monthBreakdown?: MonthHeBreakdown[];
}

const MES_LABEL = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

/** Agrupa semanas por mês civil da startDate — usado na grade em blocos. */
export function groupWeeksByCivilMonth(weeks: TimeBalanceWeek[]): { period: string; label: string; weeks: TimeBalanceWeek[] }[] {
  const map = new Map<string, TimeBalanceWeek[]>();
  for (const week of weeks) {
    const period = week.startDate.slice(0, 7);
    const list = map.get(period) || [];
    list.push(week);
    map.set(period, list);
  }
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, monthWeeks]) => {
      const [y, m] = period.split('-').map(Number);
      return {
        period,
        label: `${MES_LABEL[(m || 1) - 1]} de ${y}`,
        weeks: monthWeeks,
      };
    });
}

interface MetaContext {
  /** Meta por dia escalado (contrato ÷ dias escalados) ou null = usa o ledger. */
  contractDayMinutes: number | null;
  scheduledDows: Set<number> | null;
}

function ledgerMetaMinutes(day: SalaryDayLedger, ctx: MetaContext): number {
  if (ctx.contractDayMinutes == null || !ctx.scheduledDows) {
    return Math.max(0, Number(day.expected_minutes) || 0);
  }
  // Meta contratual: só dia ESCALADO e não feriado (feriado reduz a meta da semana).
  // Sábado/domingo fora da escala têm meta 0 — tudo que for trabalhado ali é extra
  // da semana, depois de cumprida a carga contratual.
  if (day.is_holiday || !ctx.scheduledDows.has(day.day_of_week)) return 0;
  if (!(Number(day.expected_minutes) > 0) && day.status !== 'absence') return 0;
  return ctx.contractDayMinutes;
}

function effectiveExpectedMinutes(day: SalaryDayLedger, ctx: MetaContext): number {
  // Dia abonado ou sem cobertura não reduz a meta semanal. A folha já os marca
  // no ledger; o relatório apenas respeita essa decisão, sem recalcular batidas.
  // No abono parcial, reduz somente os minutos efetivamente aplicados pelo motor.
  // Batida incompleta (pendente) também fica FORA da conta, como na folha: não é
  // falta nem débito até o RH resolver — aparece como "meta a confirmar".
  if (day.status === 'neutral' || day.status === 'excused' || day.status === 'pending') return 0;
  return Math.max(0, ledgerMetaMinutes(day, ctx) - (Number(day.excused_minutes) || 0));
}

function effectiveWorkedMinutes(day: TimeBalanceDay): number {
  // Abono neutraliza o dia inteiro no fechamento semanal. Se houve uma batida
  // parcial no mesmo dia, ela continua visível no calendário, mas não vira HE
  // artificial só porque a meta foi abonada.
  if (day.status === 'neutral' || day.status === 'excused') return 0;
  return day.workedMinutes;
}

function toReportDay(day: SalaryDayLedger, paymentType: string | null | undefined, ctx: MetaContext): TimeBalanceDay {
  const expectedMinutes = effectiveExpectedMinutes(day, ctx);
  const workedMinutes = Math.max(0, Number(day.worked_minutes) || 0);
  const ignoredInWeeklyBalance = day.status === 'neutral' || day.status === 'excused' || day.status === 'pending';
  const tone = classifyPayrollCalendarDay(day, paymentType || 'mensalista');
  const punches = Array.isArray(day.punches) ? day.punches : [];
  return {
    date: day.date,
    dayOfWeek: day.day_of_week,
    punches,
    expectedMinutes,
    workedMinutes,
    balanceMinutes: ignoredInWeeklyBalance ? 0 : workedMinutes - expectedMinutes,
    status: day.status,
    isHoliday: !!day.is_holiday,
    cellKind: tone.kind,
    cellLabel: tone.label,
    pendingExpectedMinutes: day.status === 'pending' ? ledgerMetaMinutes(day, ctx) : 0,
    clt: checkCltDay(punches),
  };
}

function emptyAlerts(): TimeBalanceWeekAlerts {
  return {
    nightClockMinutes: 0,
    nightReducedMinutes: 0,
    overDailyLimitDays: 0,
    shortBreakDays: 0,
    shortBreakMinutes: 0,
    shortRestDays: 0,
  };
}

function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function sumAlerts(list: TimeBalanceWeekAlerts[]): TimeBalanceWeekAlerts {
  return list.reduce((acc, a) => ({
    nightClockMinutes: acc.nightClockMinutes + a.nightClockMinutes,
    nightReducedMinutes: acc.nightReducedMinutes + a.nightReducedMinutes,
    overDailyLimitDays: acc.overDailyLimitDays + a.overDailyLimitDays,
    shortBreakDays: acc.shortBreakDays + a.shortBreakDays,
    shortBreakMinutes: acc.shortBreakMinutes + a.shortBreakMinutes,
    shortRestDays: acc.shortRestDays + a.shortRestDays,
  }), emptyAlerts());
}

/**
 * Deriva os dois relatórios do extrato diário CANÔNICO da folha.
 *
 * A unidade de fechamento é a semana ISO (segunda a domingo): horas positivas
 * e negativas se compensam somente dentro da mesma semana. Assim, o relatório
 * de pendências inclui exclusivamente quem não cumpriu a meta semanal; uma
 * semana superavitária não apaga o débito de outra.
 */
export function buildEmployeeTimeBalanceReport(input: TimeBalanceEmployeeInput): EmployeeTimeBalanceReport {
  const weekMap = new Map<string, TimeBalanceDay[]>();
  const sortedLedger = [...(input.ledger || [])].sort((a, b) => a.date.localeCompare(b.date));
  const dows = Array.isArray(input.scheduledDows) ? input.scheduledDows.filter(d => d >= 0 && d <= 6) : [];
  const contract = Number(input.weeklyContractMinutes) || 0;
  const ctx: MetaContext = contract > 0 && dows.length > 0
    ? { contractDayMinutes: Math.round(contract / dows.length), scheduledDows: new Set(dows) }
    : { contractDayMinutes: null, scheduledDows: null };

  // Interjornada: compara cada dia com o dia CIVIL anterior (precisa do período todo).
  const cltByDate = new Map<string, CltDayCheck>();
  for (const ledgerDay of sortedLedger) cltByDate.set(ledgerDay.date, checkCltDay(ledgerDay.punches || []));
  const rangeFirst = sortedLedger[0]?.date || '';
  const rangeLast = sortedLedger[sortedLedger.length - 1]?.date || '';

  for (const ledgerDay of sortedLedger) {
    const day = toReportDay(ledgerDay, input.paymentType, ctx);
    const key = getISOWeekKey(day.date);
    const list = weekMap.get(key) || [];
    list.push(day);
    weekMap.set(key, list);
  }

  const weeks = [...weekMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, days]) => {
    const expectedMinutes = days.reduce((sum, day) => sum + day.expectedMinutes, 0);
    const workedMinutes = days.reduce((sum, day) => sum + effectiveWorkedMinutes(day), 0);
    const balanceMinutes = workedMinutes - expectedMinutes;
    const startDate = getWeekMonday(days[0].date);
    const endDate = getWeekSunday(days[days.length - 1].date);
    const firstDate = days[0].date;
    const lastDate = days[days.length - 1].date;
    const alerts = emptyAlerts();
    for (const day of days) {
      if (day.status === 'pending') continue;
      alerts.nightClockMinutes += day.clt.nightClockMinutes;
      alerts.nightReducedMinutes += day.clt.nightReducedMinutes;
      if (day.clt.overDailyLimit) alerts.overDailyLimitDays++;
      if (day.clt.shortBreakMinutes > 0) {
        alerts.shortBreakDays++;
        alerts.shortBreakMinutes += day.clt.shortBreakMinutes;
      }
      const prev = cltByDate.get(addDaysIso(day.date, -1));
      const rest = prev ? restBetweenDays(prev, day.clt) : null;
      if (rest != null && rest < INTERJORNADA_MIN) alerts.shortRestDays++;
    }
    return {
      key,
      startDate,
      endDate,
      expectedMinutes,
      workedMinutes,
      balanceMinutes,
      overtimeMinutes: Math.max(0, balanceMinutes),
      deficitMinutes: Math.max(0, -balanceMinutes),
      hasPendingPunches: days.some(day => day.status === 'pending'),
      pendingDays: days.filter(day => day.status === 'pending').length,
      pendingExpectedMinutes: days.reduce((sum, day) => sum + day.pendingExpectedMinutes, 0),
      // Semana cortada pelo período (ex.: mês começa numa quarta): a meta é só
      // dos dias dentro do período — o card avisa pra não ler como semana cheia.
      partial: (firstDate === rangeFirst && firstDate > startDate) || (lastDate === rangeLast && lastDate < endDate),
      firstDate,
      lastDate,
      alerts,
      days,
    } satisfies TimeBalanceWeek;
  });

  const totalRawCreditMinutes = input.rawCreditMinutes
    ?? sortedLedger.reduce((sum, day) => sum + (Number(day.raw_credit_minutes) || 0), 0);
  const totalRawDebitMinutes = input.rawDebitMinutes
    ?? sortedLedger.reduce((sum, day) => sum + (Number(day.raw_delay_minutes) || 0), 0);
  const totalCompensatedMinutes = input.compensatedMinutes
    ?? Math.min(totalRawCreditMinutes, totalRawDebitMinutes);
  const totalPayableOvertimeMinutes = input.payableOvertimeMinutes
    ?? sortedLedger.reduce((sum, day) => sum + (Number(day.payable_overtime_minutes) || 0), 0);
  const totalPayableDebitMinutes = input.payableDebitMinutes
    ?? sortedLedger.reduce((sum, day) => sum + (Number(day.payable_delay_minutes) || 0), 0);
  const finalPayableBalanceMinutes = totalPayableOvertimeMinutes - totalPayableDebitMinutes;
  // Período em débito/compensado: não há HE a pagar no relatório do intervalo,
  // mesmo que algum mês civil isolado tenha fechado com HE (soma multi-mês).
  const periodHasPayableHe = finalPayableBalanceMinutes > 0;
  const overtimeValue = periodHasPayableHe
    ? Math.max(0, Number(input.overtimeValue) || 0)
    : 0;
  const payableOvertimeForPaymentMinutes = periodHasPayableHe
    ? totalPayableOvertimeMinutes
    : 0;
  const rawBreakdown = Array.isArray(input.monthBreakdown) && input.monthBreakdown.length > 0
    ? input.monthBreakdown
    : undefined;
  const monthBreakdown = rawBreakdown
    ? (periodHasPayableHe
      ? rawBreakdown
      : rawBreakdown.map(month => ({ ...month, overtimeValue: 0 })))
    : undefined;

  return {
    id: input.id,
    name: input.name,
    department: input.department?.trim() || 'Sem setor',
    paymentType: input.paymentType || 'mensalista',
    active: input.active,
    weeks,
    weeklyContractMinutes: ctx.contractDayMinutes != null ? contract : null,
    alerts: sumAlerts(weeks.map(week => week.alerts)),
    totalExpectedMinutes: weeks.reduce((sum, week) => sum + week.expectedMinutes, 0),
    totalWorkedMinutes: weeks.reduce((sum, week) => sum + week.workedMinutes, 0),
    totalOvertimeMinutes: weeks.reduce((sum, week) => sum + week.overtimeMinutes, 0),
    totalDeficitMinutes: weeks.reduce((sum, week) => sum + week.deficitMinutes, 0),
    overtimeWeeks: weeks.filter(week => week.overtimeMinutes > 0).length,
    deficitWeeks: weeks.filter(week => week.deficitMinutes > 0).length,
    pendingPunchDays: weeks.reduce((sum, week) => sum + week.days.filter(day => day.status === 'pending').length, 0),
    totalRawCreditMinutes,
    totalRawDebitMinutes,
    totalCompensatedMinutes,
    totalPayableOvertimeMinutes,
    totalPayableDebitMinutes,
    finalPayableBalanceMinutes,
    payableOvertimeForPaymentMinutes,
    overtimeValue,
    overtimeRateMissing: input.overtimeRateMissing === true,
    monthBreakdown,
  };
}

export function buildTimeBalanceReports(inputs: TimeBalanceEmployeeInput[]): EmployeeTimeBalanceReport[] {
  return inputs
    // Remoto, diarista e produção têm regras próprias e não são avaliados por
    // meta semanal de ponto. O ledger desses regimes é neutro por definição.
    .filter(input => (input.paymentType || 'mensalista') === 'mensalista')
    .map(buildEmployeeTimeBalanceReport)
    .filter(report => report.weeks.some(week => week.expectedMinutes > 0 || week.workedMinutes > 0))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

export function reportsForKind(
  reports: EmployeeTimeBalanceReport[],
  kind: TimeBalanceReportKind,
): EmployeeTimeBalanceReport[] {
  if (kind === 'all') return reports;
  return reports.filter(report => kind === 'overtime'
    ? report.active !== false && report.totalOvertimeMinutes > 0
    : report.totalDeficitMinutes > 0);
}

export function formatBalanceMinutes(minutes: number, showPlus = true): string {
  const rounded = Math.round(Number(minutes) || 0);
  const sign = rounded < 0 ? '−' : rounded > 0 && showPlus ? '+' : '';
  const absolute = Math.abs(rounded);
  return `${sign}${Math.floor(absolute / 60)}h${String(absolute % 60).padStart(2, '0')}`;
}
