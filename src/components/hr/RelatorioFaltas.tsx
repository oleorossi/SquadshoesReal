// RelatorioFaltas — relatório de FALTAS por funcionário no período. Espelha o
// visual do RelatorioAtrasos (calendário do mês com os dias destacados), mas em
// vez de atrasos mostra APENAS os dias em que o funcionário FALTOU (dia útil
// esperado, coberto por importação, SEM batida e SEM ausência justificada).
//
// Fonte da verdade: o MESMO motor da folha (computePeriodFolha → falta_dates).
// Desde 2026-09-14 a falta injustificada entra na conta de HORAS (compensa HE;
// sem desconto R$/dia). Este relatório lista os dias e a jornada em minutos.
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useEmployees } from '@/hooks/useEmployees';
import { useHolidays, useSwapSets, useTimesheetCoverage, useWorkSchedules, type WorkSchedule } from '@/hooks/useTimesheet';
import { useAbsences } from '@/hooks/useRH';
import { computePeriodFolha, expectedDayMinutes } from '@/lib/salaryPayroll';
import { fetchTimeRecordsInRange } from '@/lib/ponto/fetchTimeRecords';
import { expandAbsenceCreditsByEmployee, resolveHolidaysForPayrollRange } from '@/lib/ponto/periodDates';
import { Panel } from '@/components/ui/panel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { EmptyState } from '@/components/ui/empty-state';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Link } from 'react-router-dom';
import { CircleNotch as Loader2, UserMinus, CalendarX, Users, CheckCircle, CalendarBlank, CaretRight, Warning as AlertTriangle, FilePdf } from '@phosphor-icons/react';
import { printRhReport, type RhCell } from '@/lib/printRhReport';
import { employeeOverlapsEmploymentRange } from '@/lib/employeeEmployment';
import { employeeUsesTimeClock } from '@/lib/ponto/systemTimesheet';
import { groupPayrollPunchesByEmployee } from '@/lib/payrollComparativo';

const pad = (n: number) => String(n).padStart(2, '0');
const todayISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const fmtDia = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '');
const dowShort = (iso: string) => ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'][new Date(iso + 'T12:00:00').getUTCDay()];
const hhmm = (t: string) => String(t || '').slice(0, 5);
const fmtMin = (mins: number) => {
  const m = Math.round(mins);
  const h = Math.floor(m / 60), mm = m % 60;
  if (h === 0) return `${mm}min`;
  return mm === 0 ? `${h}h` : `${h}h${pad(mm)}`;
};
const fmtBRL = (v: number) => `R$ ${(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Mode = 'q1' | 'q2' | 'mes' | 'custom';
function periodRange(mode: Mode, cFrom: string, cTo: string) {
  const now = new Date(); const y = now.getFullYear(), m = now.getMonth();
  const last = new Date(y, m + 1, 0).getDate();
  switch (mode) {
    case 'q1': return { from: `${y}-${pad(m + 1)}-01`, to: `${y}-${pad(m + 1)}-15` };
    case 'q2': return { from: `${y}-${pad(m + 1)}-16`, to: `${y}-${pad(m + 1)}-${pad(last)}` };
    case 'mes': return { from: `${y}-${pad(m + 1)}-01`, to: `${y}-${pad(m + 1)}-${pad(last)}` };
    case 'custom': return { from: cFrom, to: cTo };
  }
}

interface FaltaRow {
  id: string;
  name: string;
  /** Datas (YYYY-MM-DD) em que o funcionário faltou (dia útil coberto sem batida). */
  days: string[];
  /** Batidas por data (do relógio) — alimenta o calendário (dias trabalhados). */
  punchesByDate: Map<string, string[]>;
  schedule: WorkSchedule | null;
  /** Minutos de jornada que entram na conta de horas (dias × jornada esperada). */
  hoursMinutes: number;
}

interface PendingPunchRow {
  id: string;
  name: string;
  days: string[];
}

function monthsBetween(from: string, to: string): { y: number; m: number }[] {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  const out: { y: number; m: number }[] = [];
  let y = fy, m = fm;
  while (y < ty || (y === ty && m <= tm)) { out.push({ y, m }); m++; if (m > 12) { m = 1; y++; } }
  return out;
}
const MES_LABEL = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

// ─── Calendário de faltas de UM funcionário ──────────────────────────────────
function FaltaCalendarDialog({ row, from, to, onClose }: { row: FaltaRow | null; from: string; to: string; onClose: () => void }) {
  if (!row) return null;
  const faltaSet = new Set(row.days);
  const expMin = expectedDayMinutes(row.schedule);
  const hoursMin = row.hoursMinutes || row.days.length * expMin;
  const expWindow = row.schedule
    ? `${hhmm(row.schedule.entry_time)}–${hhmm(row.schedule.exit_time)}${row.schedule.lunch_start ? ` · almoço ${hhmm(row.schedule.lunch_start)}–${hhmm(row.schedule.lunch_end)}` : ''}`
    : '—';
  const months = monthsBetween(from, to);

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5 min-w-0">
              <CalendarBlank className="h-5 w-5 text-primary shrink-0" />
              <div className="min-w-0 leading-tight">
                <span className="block text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Faltas · {fmtDia(from)}–{fmtDia(to)}</span>
                <span className="text-xl font-extrabold tracking-tight">{row.name}</span>
              </div>
            </div>
            <div className="text-right shrink-0">
              <span className="block text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Total de faltas</span>
              <span className="text-2xl font-extrabold tabular-nums text-red-600 dark:text-red-400 leading-none">{row.days.length}</span>
              <span className="block text-xs text-muted-foreground mt-0.5">{row.days.length} dia{row.days.length === 1 ? '' : 's'} · {fmtMin(hoursMin)} na conta de horas</span>
            </div>
          </DialogTitle>
        </DialogHeader>

        <div className="-mt-1">
          <p className="text-xs text-muted-foreground">
            Jornada esperada: <strong className="text-foreground">{expWindow}</strong> ({fmtMin(expMin)}/dia). Falta = dia útil coberto pelo relógio, sem batida e sem ausência justificada.
          </p>
        </div>

        {/* Calendário(s) do período — só os dias de FALTA ficam destacados */}
        <div className="space-y-4">
          {months.map(({ y, m }) => {
            const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
            const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
            const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
            return (
              <div key={`${y}-${m}`}>
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-1.5">{MES_LABEL[m - 1]} {y}</p>
                <div className="grid grid-cols-7 gap-1">
                  {['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((w, i) => (
                    <div key={i} className="text-center text-[10px] font-bold uppercase text-muted-foreground py-0.5">{w}</div>
                  ))}
                  {cells.map((day, idx) => {
                    if (day == null) return <div key={`b-${idx}`} />;
                    const date = `${y}-${pad(m)}-${pad(day)}`;
                    const inPeriod = date >= from && date <= to;
                    const punches = row.punchesByDate.get(date) || [];
                    const isFalta = faltaSet.has(date);
                    return (
                      <div
                        key={date}
                        className={[
                          'rounded-md border p-1 min-h-[3.25rem] flex flex-col',
                          !inPeriod ? 'opacity-30 border-border/40' : '',
                          isFalta ? 'border-red-500/40 bg-red-500/10'
                            : punches.length > 0 ? 'border-border bg-card'
                            : 'border-border/40 bg-muted/20',
                        ].join(' ')}
                      >
                        <span className={`text-[10px] font-bold tabular-nums leading-none ${isFalta ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground'}`}>{day}</span>
                        {isFalta ? (
                          <span className="mt-auto">
                            <span className="block text-[10px] font-bold uppercase tracking-wide text-red-600 dark:text-red-400 leading-tight">Falta</span>
                          </span>
                        ) : punches[0] ? (
                          <span className="mt-auto text-[9px] font-mono text-muted-foreground leading-none">{hhmm(punches[0])}</span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* Detalhe dia-a-dia das faltas */}
        <div className="rounded-lg border border-border overflow-hidden">
          <div className="bg-muted/40 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
            <span>Dias de falta</span>
            <span>Na conta de horas</span>
          </div>
          <div className="divide-y divide-border">
            {row.days.map((date) => (
              <div key={date} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold tabular-nums">
                    {fmtDia(date)} <span className="text-xs font-normal text-muted-foreground">{dowShort(date)}</span>
                  </p>
                  <p className="text-xs font-mono text-muted-foreground mt-0.5 truncate">sem batidas</p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-sm font-bold tabular-nums text-red-600 dark:text-red-400 leading-none">−{fmtMin(expMin)}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function RelatorioFaltas() {
  const { data: employees = [] } = useEmployees();
  const { data: schedules = [] } = useWorkSchedules();
  const { data: holidaysList = [] } = useHolidays();
  const defaultSchedule = useMemo(() => schedules.find(s => s.is_default) || schedules[0] || null, [schedules]);
  const { swapWorkedSet, swapOffSet } = useSwapSets();
  // Chave de conteúdo (datas ordenadas), não .size — trocar uma data por outra de
  // mesma contagem precisa invalidar o cache do relatório.
  const swapKey = useMemo(
    () => [...swapWorkedSet].sort().join(',') + '|' + [...swapOffSet].sort().join(','),
    [swapWorkedSet, swapOffSet],
  );

  const [mode, setMode] = useState<Mode>('mes');
  const [cFrom, setCFrom] = useState(todayISO());
  const [cTo, setCTo] = useState(todayISO());
  const [selected, setSelected] = useState<FaltaRow | null>(null);
  const { from, to } = useMemo(() => periodRange(mode, cFrom, cTo), [mode, cFrom, cTo]);
  const holidaysSet = useMemo(
    () => resolveHolidaysForPayrollRange(holidaysList, from, to),
    [holidaysList, from, to],
  );
  const { data: absences = [], isLoading: absencesLoading } = useAbsences({ from, to });
  const absenceCredits = useMemo(
    () => expandAbsenceCreditsByEmployee(absences, from, to),
    [absences, from, to],
  );
  const holidayKey = useMemo(() => [...holidaysSet].sort().join(','), [holidaysSet]);
  const absenceKey = useMemo(
    () => absences.map(a => `${a.employee_id}:${a.start_date}:${a.end_date}:${a.absence_type}:${a.paid}:${a.justified}:${a.hours_per_day ?? 'integral'}`).sort().join(','),
    [absences],
  );

  // Cobertura do relógio: até que dia o ponto foi de fato importado. FALTA só conta
  // em dia COBERTO (relógio lido). Dias após a última importação NÃO viram falta —
  // senão puxar um relatório além do arquivo importado marcaria falta de graça.
  const { data: coverage, isLoading: coverageLoading } = useTimesheetCoverage(from, to);
  const partial = !!(coverage?.maxCovered && coverage.maxCovered < to);
  const coverageKey = useMemo(
    () => [...(coverage?.coveredDates || new Set<string>())].sort().join(','),
    [coverage?.coveredDates],
  );

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['relatorio-faltas', from, to, employees.length, schedules.length, holidayKey, absenceKey, swapKey, coverageKey],
    enabled: !!from && !!to && from <= to && employees.length > 0 && !absencesLoading && !coverageLoading,
    staleTime: 60_000,
    queryFn: async (): Promise<{ rows: FaltaRow[]; pending: PendingPunchRow[] }> => {
      // Batidas do período via fonte ÚNICA paginada (mesma da folha e do calendário).
      const recs = await fetchTimeRecordsInRange(from, to);

      const identity = groupPayrollPunchesByEmployee(employees, recs);
      if (identity.conflicts.length > 0) {
        console.warn('[RelatorioFaltas] Registros duplicados conflitantes foram marcados como pendência:', identity.conflicts);
      }

      const out: FaltaRow[] = [];
      const pending: PendingPunchRow[] = [];
      for (const emp of employees.filter(e => employeeUsesTimeClock(e) && employeeOverlapsEmploymentRange(e, from, to))) {
        const empPunches = identity.byEmployee.get(emp.id) || new Map<string, string[]>();
        const sch = (emp.work_schedule_id && schedules.find(s => s.id === emp.work_schedule_id)) || defaultSchedule;
        const res = computePeriodFolha({
          salary: Number(emp.salary) || 0, from, to, schedule: sch, holidaysSet, swapWorkedSet, swapOffSet,
          punchesByDate: empPunches,
          absenceDates: absenceCredits.fullDayDates.get(emp.id),
          absenceMinutes: absenceCredits.partialMinutes.get(emp.id),
          // Recorta por vínculo: quem foi admitido depois (ou demitido antes) não
          // pode gerar falta nos dias fora do contrato.
          activeFrom: emp.admission_date || null, activeTo: emp.termination_date || null,
          // Cobertura por-dia: falta só em dia lido pelo relógio (o motor já exclui
          // dias sem importação — lacuna ou além do arquivo).
          coveredDates: coverage?.coveredDates,
          payRegime: (String(emp.payment_type || 'mensalista').toLowerCase() as 'mensalista' | 'remoto' | 'diarista'),
          dailyRate: Number(emp.daily_rate) || 0,
        });
        const faltas = (res.falta_dates || []).slice().sort((a, b) => a.localeCompare(b));
        const pendingDays = (res.day_ledger || [])
          .filter((d) => d.status === 'pending')
          .map((d) => d.date)
          .sort((a, b) => a.localeCompare(b));
        if (pendingDays.length > 0) {
          pending.push({ id: emp.id, name: emp.name, days: pendingDays });
        }
        if (faltas.length > 0) {
          out.push({
            id: emp.id, name: emp.name, days: faltas,
            punchesByDate: empPunches, schedule: sch, hoursMinutes: faltas.length * expectedDayMinutes(sch),
          });
        }
      }
      return {
        rows: out.sort((a, b) => b.days.length - a.days.length),
        pending: pending.sort((a, b) => b.days.length - a.days.length),
      };
    },
  });
  const rows = data?.rows ?? [];
  const pendingRows = data?.pending ?? [];

  const totals = useMemo(() => {
    const dias = rows.reduce((s, r) => s + r.days.length, 0);
    const horasMin = rows.reduce((s, r) => s + r.hoursMinutes, 0);
    const pendingDias = pendingRows.reduce((s, r) => s + r.days.length, 0);
    return { funcionarios: rows.length, dias, horasMin, pendingFunc: pendingRows.length, pendingDias };
  }, [rows, pendingRows]);

  const periodBtn = (m: Mode, label: string) => (
    <Button type="button" variant={mode === m ? 'default' : 'outline'} size="sm" className="h-9" onClick={() => setMode(m)}>{label}</Button>
  );

  // Gera o PDF de TODOS os funcionários com falta no período (mesma infra de
  // impressão dos outros relatórios). Espelha exatamente o que a tela mostra.
  const handlePrintPdf = () => {
    printRhReport({
      title: 'Faltas — Relatório por Funcionário',
      periodo: `${fmtDia(from)} – ${fmtDia(to)}`,
      generatedAt: fmtDia(todayISO()),
      kpis: [
        { label: 'Funcionários c/ falta', value: String(totals.funcionarios) },
        { label: 'Total de faltas', value: String(totals.dias) },
        { label: 'Horas na conta', value: fmtMin(totals.horasMin) },
      ],
      headers: [
        { label: 'Funcionário' },
        { label: 'Faltas', align: 'r' },
        { label: 'Datas' },
        { label: 'Horas', align: 'r' },
      ],
      rows: rows.map((r): RhCell[] => {
        return [
          { v: r.name },
          { v: String(r.days.length), align: 'r', strong: true },
          { v: r.days.map(d => `${fmtDia(d)} ${dowShort(d)}`).join(', ') },
          { v: `− ${fmtMin(r.hoursMinutes)}`, align: 'r', neg: true },
        ];
      }),
      totals: [
        { v: `Total · ${totals.funcionarios} func.`, strong: true },
        { v: String(totals.dias), align: 'r', strong: true },
        { v: '' },
        { v: `− ${fmtMin(totals.horasMin)}`, align: 'r', neg: true, strong: true },
      ],
      footNote: 'Falta = dia útil coberto pelo relógio, sem batida e sem ausência justificada. Entra na conta de horas (compensa HE; sem desconto R$/dia).',
    });
  };

  return (
    <div className="space-y-4">
      {/* período */}
      <div className="flex flex-wrap items-end gap-2">
        {periodBtn('q1', '1ª quinz.')}
        {periodBtn('q2', '2ª quinz.')}
        {periodBtn('mes', 'Mês')}
        <div className="flex items-center gap-1.5">
          <Input type="date" value={mode === 'custom' ? cFrom : from} onChange={(e) => { setMode('custom'); setCFrom(e.target.value); }} className="h-9 w-40" />
          <span className="text-xs text-muted-foreground">até</span>
          <Input type="date" value={mode === 'custom' ? cTo : to} onChange={(e) => { setMode('custom'); setCTo(e.target.value); }} className="h-9 w-40" />
        </div>
        {isFetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 gap-1.5 ml-auto"
          onClick={handlePrintPdf}
          disabled={rows.length === 0}
          title="Gerar PDF de todos os funcionários com falta no período"
        >
          <FilePdf className="h-4 w-4" /> Gerar PDF
        </Button>
      </div>

      {/* Aviso de cobertura parcial: ponto importado só até X — dias após não contam. */}
      {partial && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            Ponto importado só até <b>{fmtDia(coverage!.maxCovered!)}</b>. Os dias após essa data não entram no relatório
            (não foram lidos do relógio) — importe o arquivo até {fmtDia(to)} para o período completo.
          </span>
        </div>
      )}

      {totals.pendingDias > 0 && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-xs text-amber-900 dark:text-amber-300 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {totals.pendingDias} dia{totals.pendingDias === 1 ? '' : 's'} com batida pendente — não calculado
              ({totals.pendingFunc} funcionário{totals.pendingFunc === 1 ? '' : 's'})
            </p>
            <Button asChild size="sm" variant="outline" className="h-7 text-xs">
              <Link to="/rh?tab=ponto&subtab=corrigir">Resolver em Corrigir</Link>
            </Button>
          </div>
          <ul className="space-y-1 max-h-28 overflow-y-auto">
            {pendingRows.slice(0, 12).map((p) => (
              <li key={p.id}>
                <span className="font-medium">{p.name}</span>
                <span className="text-muted-foreground"> · {p.days.map(fmtDia).join(', ')}</span>
              </li>
            ))}
            {pendingRows.length > 12 && (
              <li className="text-muted-foreground">+{pendingRows.length - 12} outros…</li>
            )}
          </ul>
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {[
          { label: 'Funcionários com falta', value: String(totals.funcionarios), icon: Users },
          { label: 'Total de faltas', value: String(totals.dias), icon: CalendarX, accent: true },
          { label: 'Horas na conta', value: fmtMin(totals.horasMin), icon: UserMinus },
        ].map((k) => (
          <div key={k.label} className={`rounded-lg border p-3 ${k.accent ? 'border-red-500/30 bg-red-500/5' : 'border-border bg-card'}`}>
            <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground font-bold">
              <k.icon className="h-3.5 w-3.5" /> {k.label}
            </p>
            <p className={`mt-1 tabular-nums font-bold leading-none ${k.accent ? 'text-2xl text-red-600 dark:text-red-400' : 'text-xl text-foreground'}`}>{k.value}</p>
          </div>
        ))}
      </div>

      <Panel
        eyebrow={`FALTAS · ${fmtDia(from)}–${fmtDia(to)}`}
        title="Resumo por funcionário"
        subtitle="Clique num funcionário para ver o calendário com os dias de falta"
      >
        {isLoading || coverageLoading ? (
          <div className="flex items-center justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : rows.length === 0 ? (
          <EmptyState icon={CheckCircle} title="Nenhuma falta no período" description="Todos os funcionários bateram ponto nos dias úteis cobertos pelo relógio." />
        ) : (
          <div className="divide-y divide-border">
            {rows.map((r) => (
              <button
                type="button"
                key={r.id}
                onClick={() => setSelected(r)}
                className="w-full flex flex-col gap-2 py-3 text-left sm:flex-row sm:items-start sm:justify-between hover:bg-muted/40 -mx-2 px-2 rounded-md transition-colors group"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-foreground flex items-center gap-1.5">
                    {r.name}
                    <CaretRight className="h-3.5 w-3.5 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {r.days.map((date) => (
                      <span key={date} className="inline-flex items-baseline gap-1 rounded-md border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-xs">
                        <span className="font-mono tabular-nums text-foreground">{fmtDia(date)}</span>
                        <span className="text-muted-foreground">{dowShort(date)}</span>
                      </span>
                    ))}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-lg font-bold tabular-nums text-red-600 dark:text-red-400 leading-none">{r.days.length}</p>
                  <p className="text-[11px] text-muted-foreground">falta{r.days.length === 1 ? '' : 's'}</p>
                </div>
              </button>
            ))}
          </div>
        )}
      </Panel>

      <FaltaCalendarDialog row={selected} from={from} to={to} onClose={() => setSelected(null)} />
    </div>
  );
}
