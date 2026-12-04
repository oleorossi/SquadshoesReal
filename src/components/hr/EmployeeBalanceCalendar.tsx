import { Badge } from '@/components/ui/badge';
import { Panel } from '@/components/ui/panel';
import {
  formatBalanceMinutes,
  groupWeeksByCivilMonth,
  type EmployeeTimeBalanceReport,
  type TimeBalanceDay,
  type TimeBalanceReportKind,
  type TimeBalanceWeek,
} from '@/lib/ponto/timeBalanceReports';
import { cn } from '@/lib/utils';

const DAY_LABELS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

function shortDate(date: string): string {
  return date ? `${date.slice(8, 10)}/${date.slice(5, 7)}` : '—';
}

function daySlot(dayOfWeek: number): number {
  return dayOfWeek === 0 ? 6 : dayOfWeek - 1;
}

function formatBRL(value: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value || 0);
}

function balanceOutcome(minutes: number): { label: string; className: string } {
  if (minutes > 0) return { label: 'Horas extras a pagar', className: 'text-success' };
  if (minutes < 0) return { label: 'Débito de horas', className: 'text-destructive' };
  return { label: 'Horas compensadas', className: 'text-foreground' };
}

function dayBalanceLabel(day: TimeBalanceDay, contractMeta = false): string {
  if (day.status === 'pending') return 'Batida pendente';
  if (day.status === 'excused') return 'Abonado';
  if (day.status === 'neutral') return 'Folga';
  // Meta do contrato (ex.: 8h48): o saldo do dia é contra ela, pra fechar com a semana.
  if (contractMeta) {
    if (day.punches.length === 0 && day.expectedMinutes > 0) return 'Falta';
    return formatBalanceMinutes(day.balanceMinutes);
  }
  // Falta / atraso / HE: mesma classificação da folha (horas + compensação).
  if (day.cellLabel && day.cellKind !== 'worked' && day.cellKind !== 'empty') return day.cellLabel;
  return formatBalanceMinutes(day.balanceMinutes);
}

function dayPunchesLabel(day: TimeBalanceDay): string {
  if (day.punches.length === 0) return 'Sem batidas';
  if (day.punches.length <= 2) return day.punches.join(' · ');
  return `${day.punches[0]} → ${day.punches[day.punches.length - 1]}`;
}

function BalanceDayCell({ day, contractMeta = false }: { day?: TimeBalanceDay; contractMeta?: boolean }) {
  if (!day) return <div className="min-h-28 border-l border-t border-border/60 bg-muted/10" aria-hidden="true" />;
  const isPending = day.status === 'pending' || day.cellKind === 'pending';
  const isPositive = !isPending && (contractMeta
    ? day.balanceMinutes > 0
    : (day.cellKind === 'he' || day.cellKind === 'credit' || day.balanceMinutes > 0));
  const isNegative = !isPending && (contractMeta
    ? day.balanceMinutes < 0
    : (day.cellKind === 'delay' || day.cellKind === 'debit' || day.balanceMinutes < 0));
  const isCompensated = !contractMeta && day.cellKind === 'compensated';
  return (
    <div
      className={cn(
        'min-h-28 border-l border-t border-border/60 p-2.5 transition-colors',
        isCompensated && 'bg-sky-500/5',
        isPositive && !isCompensated && 'bg-success/5',
        isNegative && !isCompensated && 'bg-destructive/5',
        isPending && 'bg-warning/10',
        !isPositive && !isNegative && !isPending && !isCompensated && 'bg-muted/20',
      )}
      title={day.punches.join(' · ') || undefined}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="font-mono text-[11px] font-semibold text-muted-foreground">{shortDate(day.date)}</span>
        {day.isHoliday && <span className="text-[10px] font-semibold text-warning">FER.</span>}
      </div>
      <p className="mt-2 truncate font-mono text-[11px] text-foreground">{dayPunchesLabel(day)}</p>
      <p className="mt-1 text-[10px] tabular-nums text-muted-foreground">
        {formatBalanceMinutes(day.workedMinutes, false)} / {formatBalanceMinutes(day.expectedMinutes, false)}
      </p>
      <p className={cn(
        'mt-2 text-xs font-bold tabular-nums',
        isCompensated && 'text-sky-700 dark:text-sky-400',
        isPositive && !isCompensated && 'text-success',
        isNegative && !isCompensated && 'text-destructive',
        isPending && 'text-warning',
        !isPositive && !isNegative && !isPending && !isCompensated && 'text-muted-foreground',
      )}>
        {dayBalanceLabel(day, contractMeta)}
      </p>
    </div>
  );
}

function weekVerdict(week: TimeBalanceWeek): { label: string; value: string; className: string } {
  if (week.expectedMinutes === 0 && week.workedMinutes === 0) {
    return week.pendingDays > 0
      ? { label: 'A confirmar', value: '—', className: 'text-warning' }
      : { label: 'Sem meta', value: '—', className: 'text-muted-foreground' };
  }
  if (week.balanceMinutes < 0) {
    return { label: 'Devendo', value: formatBalanceMinutes(-week.balanceMinutes, false), className: 'text-destructive' };
  }
  if (week.balanceMinutes > 0) {
    return { label: 'Hora extra', value: formatBalanceMinutes(week.balanceMinutes), className: 'text-success' };
  }
  return { label: 'Meta cumprida', value: '0h00', className: 'text-foreground' };
}

function weekAlertChips(week: TimeBalanceWeek): string[] {
  const a = week.alerts;
  const chips: string[] = [];
  if (a.nightClockMinutes > 0) chips.push(`Noturno ${formatBalanceMinutes(a.nightReducedMinutes, false)}`);
  if (a.overDailyLimitDays > 0) chips.push(`+10h/dia: ${a.overDailyLimitDays}`);
  if (a.shortBreakDays > 0) chips.push(`Almoço < 1h: ${a.shortBreakDays}`);
  if (a.shortRestDays > 0) chips.push(`Descanso < 11h: ${a.shortRestDays}`);
  return chips;
}

function weekRangeLabel(week: TimeBalanceWeek): string {
  return week.partial
    ? `${shortDate(week.firstDate)}–${shortDate(week.lastDate)}`
    : `${shortDate(week.startDate)}–${shortDate(week.endDate)}`;
}

function WeekPendingNote({ week }: { week: TimeBalanceWeek }) {
  if (week.pendingDays === 0) return null;
  return (
    <p className="mt-1 text-[10px] font-semibold leading-tight text-warning">
      {week.pendingDays} {week.pendingDays === 1 ? 'dia' : 'dias'} com batida incompleta
      {week.pendingExpectedMinutes > 0 && ` · ${formatBalanceMinutes(week.pendingExpectedMinutes, false)} a confirmar`}
    </p>
  );
}

function WeekSummaryCell({ week }: { week: TimeBalanceWeek }) {
  const target = Math.max(1, week.expectedMinutes);
  const fulfilled = Math.min(100, Math.round((week.workedMinutes / target) * 100));
  const verdict = weekVerdict(week);
  const chips = weekAlertChips(week);
  return (
    <div className="min-h-28 border-t border-border/60 bg-muted/35 p-3">
      <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
        {weekRangeLabel(week)}
        {week.partial && <span className="ml-1 normal-case tracking-normal text-muted-foreground/80">(parcial)</span>}
      </p>
      <p className="mt-2 text-xs font-semibold tabular-nums text-foreground">
        {formatBalanceMinutes(week.workedMinutes, false)} de {formatBalanceMinutes(week.expectedMinutes, false)}
      </p>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-border/70" aria-hidden="true">
        <div
          className={cn('h-full rounded-full', week.deficitMinutes > 0 ? 'bg-destructive' : 'bg-success')}
          style={{ width: `${fulfilled}%` }}
        />
      </div>
      <p className={cn('mt-2 text-[10px] font-bold uppercase tracking-wider', verdict.className)}>{verdict.label}</p>
      <p className={cn('font-mono text-sm font-bold tabular-nums', verdict.className)}>{verdict.value}</p>
      <WeekPendingNote week={week} />
      {chips.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {chips.map(chip => (
            <span key={chip} className="rounded border border-warning/40 bg-warning/10 px-1 py-px text-[9px] font-semibold text-warning">{chip}</span>
          ))}
        </div>
      )}
    </div>
  );
}

/** iPhone: uma linha por semana (trabalhou × meta → devendo / HE), sem rolar de lado. */
function WeekCompactRow({ week }: { week: TimeBalanceWeek }) {
  const verdict = weekVerdict(week);
  const chips = weekAlertChips(week);
  const target = Math.max(1, week.expectedMinutes);
  const fulfilled = Math.min(100, Math.round((week.workedMinutes / target) * 100));
  const slots = Array.from<TimeBalanceDay | undefined>({ length: 7 });
  for (const day of week.days) slots[daySlot(day.dayOfWeek)] = day;
  return (
    <div className="border-t border-border/60 px-3 py-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold text-foreground">
            {weekRangeLabel(week)}
            {week.partial && <span className="ml-1 font-normal text-muted-foreground">(parcial)</span>}
          </p>
          <p className="text-[11px] tabular-nums text-muted-foreground">
            {formatBalanceMinutes(week.workedMinutes, false)} de {formatBalanceMinutes(week.expectedMinutes, false)}
          </p>
        </div>
        <div className="text-right">
          <p className={cn('text-[10px] font-bold uppercase tracking-wider', verdict.className)}>{verdict.label}</p>
          <p className={cn('font-mono text-base font-bold tabular-nums', verdict.className)}>{verdict.value}</p>
        </div>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-border/70" aria-hidden="true">
        <div className={cn('h-full rounded-full', week.deficitMinutes > 0 ? 'bg-destructive' : 'bg-success')} style={{ width: `${fulfilled}%` }} />
      </div>
      <div className="mt-2 grid grid-cols-7 gap-1">
        {slots.map((day, index) => {
          const pending = day?.status === 'pending';
          const tone = !day ? 'bg-muted/20 text-muted-foreground/50'
            : pending ? 'bg-warning/15 text-warning'
              : day.status === 'neutral' || day.status === 'excused' ? 'bg-muted/30 text-muted-foreground'
                : day.balanceMinutes > 0 ? 'bg-success/10 text-success'
                  : day.balanceMinutes < 0 ? 'bg-destructive/10 text-destructive'
                    : 'bg-muted/30 text-foreground';
          return (
            <div key={day?.date || `${week.key}-${index}`} className={cn('rounded px-0.5 py-1 text-center', tone)} title={day?.punches.join(' · ') || undefined}>
              <p className="text-[9px] font-semibold uppercase">{DAY_LABELS[index]}</p>
              <p className="font-mono text-[9px] font-bold tabular-nums">
                {!day ? '·' : pending ? '?' : day.status === 'neutral' ? '—' : formatBalanceMinutes(day.balanceMinutes).replace('h', ':')}
              </p>
            </div>
          );
        })}
      </div>
      <WeekPendingNote week={week} />
      {chips.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {chips.map(chip => (
            <span key={chip} className="rounded border border-warning/40 bg-warning/10 px-1 py-px text-[9px] font-semibold text-warning">{chip}</span>
          ))}
        </div>
      )}
    </div>
  );
}

export function EmployeeBalanceCalendar({ report, kind }: { report: EmployeeTimeBalanceReport; kind: TimeBalanceReportKind }) {
  const mainMinutes = kind === 'overtime'
    ? report.totalOvertimeMinutes
    : kind === 'deficit'
      ? -report.totalDeficitMinutes
      : report.finalPayableBalanceMinutes;
  const mainWeeks = kind === 'overtime'
    ? report.overtimeWeeks
    : kind === 'deficit'
      ? report.deficitWeeks
      : report.weeks.length;
  const outcome = balanceOutcome(report.finalPayableBalanceMinutes);
  const badgeClass = kind === 'overtime'
    ? 'border-success/30 bg-success/10 text-success'
    : kind === 'deficit'
      ? 'border-destructive/30 bg-destructive/10 text-destructive'
      : outcome.className === 'text-success'
        ? 'border-success/30 bg-success/10 text-success'
        : outcome.className === 'text-destructive'
          ? 'border-destructive/30 bg-destructive/10 text-destructive'
          : 'border-border bg-muted/30 text-foreground';
  // Blocos por mês só com breakdown de fechamento civil; recorte parcial fica contínuo.
  const monthBlocks = report.monthBreakdown && report.monthBreakdown.length > 1
    ? groupWeeksByCivilMonth(report.weeks)
    : [{ period: 'all', label: '', weeks: report.weeks }];
  const MES_CURTO = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  return (
    <Panel
      eyebrow={kind === 'overtime' ? 'CRÉDITO SEMANAL' : kind === 'deficit' ? 'ABAIXO DA META SEMANAL' : 'ESPELHO SEMANAL'}
      title={report.name}
      subtitle={`${report.department} · ${mainWeeks} ${mainWeeks === 1 ? 'semana' : 'semanas'} no relatório`}
      actions={
        <Badge variant="outline" className={cn('font-mono text-xs tabular-nums', badgeClass)}>
          {formatBalanceMinutes(mainMinutes)}
        </Badge>
      }
      flush
    >
      {report.weeklyContractMinutes != null && (
        <div className="border-b border-border bg-muted/20 px-3 py-2 text-[11px] text-muted-foreground">
          <strong className="text-foreground">Meta semanal: {formatBalanceMinutes(report.weeklyContractMinutes, false)} do contrato</strong>
          {' '}· feriado e abono reduzem a meta · batida incompleta fica a confirmar
        </div>
      )}
      <div className="lg:hidden">
        {monthBlocks.map(block => (
          <div key={block.period}>
            {block.label && (
              <div className="border-t border-border bg-muted/40 px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-foreground">
                {block.label}
              </div>
            )}
            {block.weeks.map(week => <WeekCompactRow key={week.key} week={week} />)}
          </div>
        ))}
      </div>
      <div className="hidden overflow-x-auto lg:block">
        <div className="min-w-[940px]">
          <div className="grid grid-cols-[160px_repeat(7,minmax(104px,1fr))] border-b border-border bg-muted/20">
            <div className="px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Fechamento semanal</div>
            {DAY_LABELS.map(label => <div key={label} className="border-l border-border/60 px-2 py-2 text-center text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{label}</div>)}
          </div>
          {monthBlocks.map(block => (
            <div key={block.period}>
              {block.label && (
                <div className="border-t border-border bg-muted/40 px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-foreground">
                  {block.label}
                </div>
              )}
              {block.weeks.map(week => {
                const slots = Array.from<TimeBalanceDay | undefined>({ length: 7 });
                for (const day of week.days) slots[daySlot(day.dayOfWeek)] = day;
                return (
                  <div key={week.key} className="grid grid-cols-[160px_repeat(7,minmax(104px,1fr))]">
                    <WeekSummaryCell week={week} />
                    {slots.map((day, index) => <BalanceDayCell key={day?.date || `${week.key}-${index}`} day={day} contractMeta={report.weeklyContractMinutes != null} />)}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="grid border-t border-border sm:grid-cols-2 xl:grid-cols-4">
        <div className="border-b border-border px-4 py-3 sm:border-r xl:border-b-0">
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Pendências de horas</p>
          <p className="mt-1 font-mono text-lg font-bold tabular-nums text-destructive">{formatBalanceMinutes(-report.totalRawDebitMinutes)}</p>
        </div>
        <div className="border-b border-border px-4 py-3 xl:border-b-0 xl:border-r">
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Horas extras</p>
          <p className="mt-1 font-mono text-lg font-bold tabular-nums text-success">{formatBalanceMinutes(report.totalRawCreditMinutes)}</p>
        </div>
        <div className="border-b border-border px-4 py-3 sm:border-b-0 sm:border-r">
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Resultado final</p>
          <p className={cn('mt-1 font-mono text-lg font-bold tabular-nums', outcome.className)}>{formatBalanceMinutes(report.finalPayableBalanceMinutes)}</p>
          <p className={cn('mt-0.5 text-[10px] font-semibold', outcome.className)}>{outcome.label}</p>
        </div>
        <div className="px-4 py-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Valor de HE a pagar</p>
          <p className="mt-1 font-mono text-lg font-bold tabular-nums text-foreground">{formatBRL(report.overtimeValue)}</p>
          <p className="mt-0.5 text-[10px] text-muted-foreground">{formatBalanceMinutes(report.payableOvertimeForPaymentMinutes, false)} após compensação</p>
          {report.overtimeValue > 0 && report.monthBreakdown && report.monthBreakdown.length > 1 && (
            <div className="mt-2 space-y-0.5 border-t border-border/60 pt-2">
              {report.monthBreakdown.map(month => {
                const [, m] = month.period.split('-').map(Number);
                return (
                  <p key={month.period} className="flex justify-between gap-2 text-[10px] tabular-nums text-muted-foreground">
                    <span className="capitalize">{MES_CURTO[(m || 1) - 1]}</span>
                    <span className="text-foreground">{formatBRL(month.overtimeValue)}</span>
                  </p>
                );
              })}
            </div>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-border px-4 py-3 text-[11px] text-muted-foreground">
        <span><strong className="text-foreground">Célula:</strong> batidas · trabalhado/meta · horas (falta integra e compensa HE)</span>
        <span><strong className="text-foreground">Semana:</strong> créditos e débitos se compensam somente dentro dela · Devendo = abaixo da meta · Hora extra = só o que passou da meta</span>
        <span><strong className="text-foreground">Resultado final:</strong> mesma compensação do período usada pela folha</span>
        {report.pendingPunchDays > 0 && <span className="font-semibold text-warning">{report.pendingPunchDays} {report.pendingPunchDays === 1 ? 'dia pendente — não calculado' : 'dias pendentes — não calculados'}</span>}
        {report.overtimeRateMissing && <span className="font-semibold text-warning">Taxa de hora extra não cadastrada</span>}
        {report.alerts.nightClockMinutes > 0 && <span className="font-semibold text-warning">Trabalho noturno (22h–5h): {formatBalanceMinutes(report.alerts.nightReducedMinutes, false)} em hora reduzida — ainda sem adicional na folha</span>}
        {report.alerts.shortBreakDays > 0 && <span className="font-semibold text-warning">{report.alerts.shortBreakDays} {report.alerts.shortBreakDays === 1 ? 'dia' : 'dias'} com almoço menor que 1h ({formatBalanceMinutes(report.alerts.shortBreakMinutes, false)})</span>}
        {report.alerts.overDailyLimitDays > 0 && <span className="font-semibold text-warning">{report.alerts.overDailyLimitDays} {report.alerts.overDailyLimitDays === 1 ? 'dia' : 'dias'} acima de 10h</span>}
        {report.alerts.shortRestDays > 0 && <span className="font-semibold text-warning">{report.alerts.shortRestDays} {report.alerts.shortRestDays === 1 ? 'vez' : 'vezes'} com descanso menor que 11h entre um dia e outro</span>}
      </div>
    </Panel>
  );
}
