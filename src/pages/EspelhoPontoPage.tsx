/**
 * Espelho de Ponto Eletrônico — Portaria MTE 671/2021, art. 84.
 *
 * Obrigações cumpridas (das que o schema atual permite):
 *  - Identificação do empregador (configurável via VITE_APP_COMPANY_NAME +
 *    VITE_APP_COMPANY_CNPJ — placeholder enquanto não há tabela company_settings)
 *  - Identificação do trabalhador (nome, cargo, admissão; CPF "—" enquanto
 *    coluna não existe em employees)
 *  - Data de emissão e período
 *  - Carga contratual e jornada (do work_schedule do funcionário)
 *  - Batidas registradas (brutas) e tratadas (com tolerância e intervalo)
 *  - Duração das jornadas realizadas
 *  - Movimentações de banco de horas no período
 *
 * Layout A4 retrato, otimizado pra impressão (botão "Imprimir" usa
 * window.print + @media print no CSS global).
 */
import { useMemo, useState } from 'react';
import { useParams, useSearchParams, useNavigate, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Printer, ArrowLeft, CircleNotch as Loader2, FileText, Download } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { useEmployees } from '@/hooks/useEmployees';
import { useWorkSchedules, useHolidays, useSwapSets, useTimesheetCoverage, useTimeRecords, calculateDaySummary, type WorkSchedule } from '@/hooks/useTimesheet';
import { useAbsences } from '@/hooks/useRH';
import { useCompanySettings } from '@/hooks/useCompanySettings';
import { generateAEJ, downloadAEJ } from '@/lib/aejExporter';
import { computePeriodFolha } from '@/lib/salaryPayroll';
import { applyOvernightCarry } from '@/lib/ponto/overnightPunches';
import { expandAbsenceCreditsByEmployee, resolveHolidaysForPayrollRange } from '@/lib/ponto/periodDates';
import { format, parseISO, startOfMonth, endOfMonth } from 'date-fns';
import { ptBR } from 'date-fns/locale';

function formatDoc(doc: string | null | undefined, type: 'cpf' | 'cnpj'): string {
  if (!doc) return '—';
  const clean = doc.replace(/\D/g, '');
  if (type === 'cpf' && clean.length === 11) {
    return `${clean.slice(0, 3)}.${clean.slice(3, 6)}.${clean.slice(6, 9)}-${clean.slice(9)}`;
  }
  if (type === 'cnpj' && clean.length === 14) {
    return `${clean.slice(0, 2)}.${clean.slice(2, 5)}.${clean.slice(5, 8)}/${clean.slice(8, 12)}-${clean.slice(12)}`;
  }
  return doc;
}

const fmtMin = (m: number) => {
  if (!m) return '00:00';
  const sign = m < 0 ? '-' : '';
  const abs = Math.abs(m);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
};

const cleanPunch = (p: string) => p.replace(/[*"]/g, '');

function nextPeriods(count = 6): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  const now = new Date();
  for (let i = 0; i < count; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    out.push({ value, label: label.charAt(0).toUpperCase() + label.slice(1) });
  }
  return out;
}

export default function EspelhoPontoPage() {
  const { employeeId } = useParams<{ employeeId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const periods = useMemo(() => nextPeriods(6), []);
  const periodParam = searchParams.get('period');
  const [period, setPeriod] = useState(periodParam || periods[0].value);

  const periodDate = parseISO(period + '-01');
  const periodStart = format(startOfMonth(periodDate), 'yyyy-MM-dd');
  const periodEnd = format(endOfMonth(periodDate), 'yyyy-MM-dd');

  const { data: employees = [] } = useEmployees();
  const { data: schedules = [] } = useWorkSchedules();
  const { data: holidays = [] } = useHolidays();
  const { data: records = [], isLoading: recsLoading } = useTimeRecords(undefined, periodStart, periodEnd);
  const { data: absences = [] } = useAbsences({ employeeId, from: periodStart, to: periodEnd });
  const { data: company } = useCompanySettings();

  const employee = employees.find(e => e.id === employeeId);
  const schedule = employee?.work_schedule_id
    ? schedules.find(s => s.id === employee.work_schedule_id)
    : schedules.find(s => s.is_default);

  // A FK resolvida pelo servidor é a única identidade financeira. Registros sem
  // vínculo ficam na fila de pendências; o navegador não tenta adivinhar a pessoa.
  const employeeRecords = useMemo(() => {
    if (!employee) return [];
    return records.filter(r => r.employee_id === employee.id);
  }, [records, employee]);

  const holidaySet = useMemo(
    () => resolveHolidaysForPayrollRange(holidays, periodStart, periodEnd),
    [holidays, periodStart, periodEnd],
  );
  const absenceCredits = useMemo(
    () => expandAbsenceCreditsByEmployee(absences, periodStart, periodEnd),
    [absences, periodStart, periodEnd],
  );
  // Troca de dia: espelho lê o dia trocado como normal (não feriado/domingo) e a
  // folga da troca como neutra — alinhado à folha e ao banco de horas.
  const { swapWorkedSet, swapOffSet, swapModeFor } = useSwapSets();
  // Cobertura da importação: dia útil sem batida só é FALTA se o relógio foi lido
  // nesse dia. Dias após o arquivo importado (ou lacunas) não viram falta — alinhado
  // à Folha e ao Relatório de Faltas.
  const { data: espCoverage } = useTimesheetCoverage(periodStart, periodEnd);
  const coveredDates = espCoverage?.coveredDates;

  // O espelho usa o MESMO ledger da folha para saldo/abonos. Antes recalculava
  // `trabalhado - previsto` localmente: ausência integral continuava reduzindo o
  // saldo e ausência parcial virava falta cheia, embora a folha dissesse outra coisa.
  const ledgerByDate = useMemo(() => {
    if (!schedule || !employee) return new Map();
    const punchesByDate = new Map<string, string[]>();
    for (const record of employeeRecords) punchesByDate.set(record.record_date, (record.punches as string[]) || []);
    const result = computePeriodFolha({
      salary: Number(employee.salary) || 0,
      from: periodStart,
      to: periodEnd,
      schedule,
      holidaysSet: holidaySet,
      swapWorkedSet,
      swapOffSet,
      punchesByDate,
      absenceDates: absenceCredits.fullDayDates.get(employee.id),
      absenceMinutes: absenceCredits.partialMinutes.get(employee.id),
      coveredDates,
      activeFrom: employee.admission_date || null,
      activeTo: employee.termination_date || null,
    });
    return new Map((result.day_ledger || []).map(day => [day.date, day]));
  }, [schedule, employee, employeeRecords, periodStart, periodEnd, holidaySet, swapWorkedSet, swapOffSet, absenceCredits, coveredDates]);

  // Banco de horas REMOVIDO (reforma 2026-07-09): o espelho passa a mostrar só o
  // realizado vs. esperado do período (tabela dia-a-dia + totais no rodapé). Não há
  // mais saldo de banco nem movimentações — o modelo paga HE na folha.

  // Tabela dia-a-dia do período
  const days = useMemo(() => {
    if (!schedule) return [];
    const out: Array<{
      date: string;
      dow: number;
      dayLabel: string;
      isHoliday: boolean;
      punchesRaw: string[];
      punchesTreated: string[];
      workedMin: number;
      expectedMin: number;
      diffMin: number;
      status: string;
    }> = [];
    const rawByDate = new Map<string, string[]>();
    employeeRecords.forEach(r => rawByDate.set(r.record_date, (r.punches as string[]) || []));
    const { punchesByDate: recordMap } = applyOvernightCarry(rawByDate);

    const start = parseISO(periodStart + 'T00:00:00');
    const end = parseISO(periodEnd + 'T00:00:00');
    const cursor = new Date(start);
    let safety = 0;
    while (cursor <= end && safety < 35) {
      safety++;
      const dateStr = format(cursor, 'yyyy-MM-dd');
      const dow = cursor.getDay();
      const withinEmployment = (!employee?.admission_date || dateStr >= employee.admission_date)
        && (!employee?.termination_date || dateStr <= employee.termination_date);
      const swapMode = swapModeFor(dateStr);
      const isSwap = swapMode !== undefined;
      // Dia de troca prevalece sobre feriado (é lido como dia útil normal / neutro).
      const isHoliday = !isSwap && holidaySet.has(dateStr);
      const punchesRaw = withinEmployment ? (rawByDate.get(dateStr) || []) : [];
      const ledger = ledgerByDate.get(dateStr);
      const punchesTreated = withinEmployment
        ? ((ledger?.punches as string[] | undefined) || recordMap.get(dateStr) || []).map(cleanPunch)
        : [];
      const summary = calculateDaySummary(punchesTreated, dow, schedule as WorkSchedule, isHoliday, swapMode);
      const workedMin = withinEmployment ? (ledger?.worked_minutes ?? summary.workedMinutes) : 0;
      const expectedMin = withinEmployment ? (ledger?.expected_minutes ?? summary.expectedMinutes) : 0;
      const excusedMin = Number(ledger?.excused_minutes) || 0;
      const diffMin = !withinEmployment || ledger?.status === 'neutral' || ledger?.status === 'pending' || ledger?.status === 'excused'
        ? 0
        : ledger?.status === 'absence'
          ? -expectedMin
          : (ledger?.raw_balance_minutes ?? (workedMin - expectedMin));
      out.push({
        date: dateStr,
        dow,
        dayLabel: format(cursor, 'EEE', { locale: ptBR }).slice(0, 3).toUpperCase(),
        isHoliday,
        punchesRaw,
        punchesTreated,
        workedMin,
        expectedMin,
        diffMin,
        // Dia de troca trabalhado = 'Troca' (lê normal); sem batida = neutro ('—').
        // Falta só em dia útil COBERTO pelo relógio (se houver set de cobertura); dia
        // sem importação (lacuna/além do arquivo) = '—', não falta.
        status: !withinEmployment ? 'Fora do vínculo'
              : isSwap ? ((ledger?.worked_minutes || 0) > 0 ? 'Troca'
                : ledger?.status === 'pending' ? 'Pendência' : '—')
              : isHoliday ? 'Feriado'
              : dow === 0 ? 'Domingo'
              : ledger?.status === 'excused' ? 'Abonado'
              : ledger?.status === 'absence' ? 'Falta'
              : ledger?.status === 'pending' ? 'Pendência'
              : excusedMin > 0 ? `Abono ${fmtMin(excusedMin)}`
              : (ledger?.worked_minutes || 0) === 0 && (ledger?.expected_minutes || summary.expectedMinutes) > 0 && (!coveredDates || coveredDates.has(dateStr)) ? 'Falta'
              : punchesTreated.length === 0 ? '—'
              : 'Normal',
      });
      cursor.setDate(cursor.getDate() + 1);
    }
    return out;
  }, [employeeRecords, employee, holidaySet, ledgerByDate, swapModeFor, coveredDates, schedule, periodStart, periodEnd]);

  const totals = useMemo(() => {
    return days.reduce((acc, d) => ({
      worked: acc.worked + (d.workedMin || 0),
      expected: acc.expected + (d.expectedMin || 0),
      balance: acc.balance + (d.diffMin || 0),
      diasComBatida: acc.diasComBatida + (d.punchesTreated.length > 0 ? 1 : 0),
      diasFalta: acc.diasFalta + (d.status === 'Falta' ? 1 : 0),
      diasPendentes: acc.diasPendentes + (d.status === 'Pendência' ? 1 : 0),
    }), { worked: 0, expected: 0, balance: 0, diasComBatida: 0, diasFalta: 0, diasPendentes: 0 });
  }, [days]);

  const handlePeriodChange = (v: string) => {
    setPeriod(v);
    setSearchParams({ period: v }, { replace: true });
  };

  if (!employeeId || !employee) {
    return (
      <div className="p-8 max-w-3xl mx-auto">
        <Button variant="ghost" size="sm" onClick={() => navigate(-1)} className="mb-4"><ArrowLeft className="h-4 w-4 mr-1" /> Voltar</Button>
        <p className="text-sm text-muted-foreground">Funcionário não encontrado.</p>
      </div>
    );
  }

  const companyName = company?.razao_social || 'Squad Shoes';
  const companyCnpj = formatDoc(company?.cnpj, 'cnpj');
  const companyExtraId = company?.cei ? `CEI ${company.cei}` : company?.caepf ? `CAEPF ${company.caepf}` : company?.cno ? `CNO ${company.cno}` : null;
  const emissionDate = format(new Date(), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR });

  return (
    <div className="bg-background min-h-screen">
      {/* Toolbar — escondida na impressão */}
      <div className="print:hidden border-b border-border/60 px-4 py-3 flex items-center gap-3 sticky top-0 bg-background z-10">
        <Button variant="ghost" size="sm" onClick={() => navigate(-1)}><ArrowLeft className="h-4 w-4 mr-1" /> Voltar</Button>
        <span className="text-sm font-semibold">Espelho de Ponto — {employee.name}</span>
        <div className="flex-1" />
        <Select value={period} onValueChange={handlePeriodChange}>
          <SelectTrigger className="h-8 w-44 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            {periods.map(p => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5"
          disabled={!company || employeeRecords.length === 0}
          onClick={() => {
            if (!employee || !company) return;
            const result = generateAEJ({
              company: {
                razao_social: company.razao_social,
                cnpj: company.cnpj,
                cpf: company.cpf,
                cei: company.cei,
                caepf: company.caepf,
                cno: company.cno,
              },
              employees: [{
                employee: {
                  name: employee.name,
                  cpf: employee.cpf,
                  admission_date: employee.admission_date,
                  external_id: employee.external_id,
                },
                records: employeeRecords.map(r => ({
                  record_date: r.record_date,
                  punches: (r.punches as string[]) || [],
                })),
              }],
              periodStart,
              periodEnd,
            });
            downloadAEJ(result);
            result.warnings.forEach(w => toast.warning(w, { duration: 6000 }));
          }}
        >
          <Download className="h-4 w-4" /> AEJ (.txt)
        </Button>
        <Button size="sm" onClick={() => window.print()} className="gap-1.5">
          <Printer className="h-4 w-4" /> Imprimir
        </Button>
      </div>

      {/* Folha A4 — print-natural: pode ocupar múltiplas A4 se necessário */}
      <div
        className="w-[210mm] mx-auto bg-white text-black p-[12mm] print:p-[8mm] print:shadow-none shadow-lg my-6 print:my-0 print-natural"
        style={{ minHeight: '297mm', fontFamily: "'Fira Sans', sans-serif", fontSize: '10pt' }}
      >
        {/* Cabeçalho — atómico */}
        <div className="border-b-2 border-black pb-2 mb-3 keep-together keep-with-next">
          <h1 className="text-lg font-bold uppercase tracking-tight">Espelho de Ponto Eletrônico</h1>
          <p className="text-[9pt] text-black/80">Portaria MTE 671/2021, art. 84 — emitido em {emissionDate}</p>
        </div>

        {/* Identificação empregador */}
        <table className="w-full border-collapse mb-3 text-[9pt]">
          <tbody>
            <tr>
              <td className="border border-black px-2 py-1 w-[18%] font-bold uppercase text-[8pt] bg-black/5">Empregador</td>
              <td className="border border-black px-2 py-1">{companyName}</td>
              <td className="border border-black px-2 py-1 w-[12%] font-bold uppercase text-[8pt] bg-black/5">CNPJ</td>
              <td className="border border-black px-2 py-1 font-mono">{companyCnpj}</td>
            </tr>
            {(company?.endereco || companyExtraId) && (
              <tr>
                <td className="border border-black px-2 py-1 font-bold uppercase text-[8pt] bg-black/5">Endereço</td>
                <td className="border border-black px-2 py-1">
                  {company?.endereco || '—'}{company?.cidade ? ` · ${company.cidade}` : ''}{company?.uf ? `/${company.uf}` : ''}
                </td>
                <td className="border border-black px-2 py-1 font-bold uppercase text-[8pt] bg-black/5">{companyExtraId ? companyExtraId.split(' ')[0] : 'CEI/CAEPF'}</td>
                <td className="border border-black px-2 py-1 font-mono">{companyExtraId ? companyExtraId.split(' ').slice(1).join(' ') : '—'}</td>
              </tr>
            )}
          </tbody>
        </table>

        {/* Identificação trabalhador */}
        <table className="w-full border-collapse mb-3 text-[9pt]">
          <tbody>
            <tr>
              <td className="border border-black px-2 py-1 w-[15%] font-bold uppercase text-[8pt] bg-black/5">Nome</td>
              <td className="border border-black px-2 py-1">{employee.name}</td>
              <td className="border border-black px-2 py-1 w-[10%] font-bold uppercase text-[8pt] bg-black/5">CPF</td>
              <td className="border border-black px-2 py-1 font-mono">{formatDoc(employee.cpf, 'cpf')}</td>
            </tr>
            <tr>
              <td className="border border-black px-2 py-1 font-bold uppercase text-[8pt] bg-black/5">Cargo</td>
              <td className="border border-black px-2 py-1">{employee.role || '—'}</td>
              <td className="border border-black px-2 py-1 font-bold uppercase text-[8pt] bg-black/5 w-[15%]">Setor</td>
              <td className="border border-black px-2 py-1">{employee.department || '—'}</td>
            </tr>
            <tr>
              <td className="border border-black px-2 py-1 font-bold uppercase text-[8pt] bg-black/5">Matrícula</td>
              <td className="border border-black px-2 py-1">{employee.external_id || '—'}</td>
              <td className="border border-black px-2 py-1 font-bold uppercase text-[8pt] bg-black/5">Admissão</td>
              <td className="border border-black px-2 py-1">
                {employee.admission_date ? format(parseISO(employee.admission_date), 'dd/MM/yyyy') : '—'}
              </td>
            </tr>
            <tr>
              <td className="border border-black px-2 py-1 font-bold uppercase text-[8pt] bg-black/5">Período</td>
              <td className="border border-black px-2 py-1">
                {format(parseISO(periodStart), 'dd/MM/yyyy')} a {format(parseISO(periodEnd), 'dd/MM/yyyy')}
              </td>
              <td className="border border-black px-2 py-1 font-bold uppercase text-[8pt] bg-black/5">Carga</td>
              <td className="border border-black px-2 py-1">
                {schedule?.weekly_hours || 44}h/sem · {schedule?.name || '—'}
              </td>
            </tr>
          </tbody>
        </table>

        {/* Tabela diária */}
        <div className="mb-3">
          <p className="font-bold uppercase text-[8pt] mb-1">Registros do Período</p>
          <table className="w-full border-collapse text-[8pt]">
            <thead>
              <tr className="bg-black/10">
                <th className="border border-black px-1 py-1 w-10">Dia</th>
                <th className="border border-black px-1 py-1 w-10">DOW</th>
                <th className="border border-black px-1 py-1 print:hidden">Batidas brutas</th>
                <th className="border border-black px-1 py-1">
                  <span className="print:hidden">Batidas tratadas</span>
                  <span className="hidden print:inline">Batidas</span>
                </th>
                <th className="border border-black px-1 py-1 w-14">Previsto</th>
                <th className="border border-black px-1 py-1 w-14">Trabalhado</th>
                <th className="border border-black px-1 py-1 w-14">Saldo</th>
                <th className="border border-black px-1 py-1 w-16">Status</th>
              </tr>
            </thead>
            <tbody>
              {days.map(d => (
                <tr key={d.date} className={d.status === 'Falta' ? 'bg-rose-50' : d.status === 'Pendência' ? 'bg-amber-50' : ''}>
                  <td className="border border-black px-1 py-0.5 text-center">{format(parseISO(d.date), 'dd/MM')}</td>
                  <td className="border border-black px-1 py-0.5 text-center text-[7pt]">{d.dayLabel}</td>
                  <td className="border border-black px-1 py-0.5 font-mono text-[7pt] print:hidden">
                    {d.punchesRaw.length > 0 ? d.punchesRaw.join(' ') : '—'}
                  </td>
                  <td className="border border-black px-1 py-0.5 font-mono text-[7pt]">
                    {d.punchesTreated.length > 0 ? d.punchesTreated.join(' ') : '—'}
                  </td>
                  <td className="border border-black px-1 py-0.5 text-right font-mono">{d.expectedMin > 0 ? fmtMin(d.expectedMin) : '—'}</td>
                  <td className="border border-black px-1 py-0.5 text-right font-mono">{d.workedMin > 0 ? fmtMin(d.workedMin) : '—'}</td>
                  <td className={`border border-black px-1 py-0.5 text-right font-mono ${d.diffMin > 0 ? 'text-emerald-700' : d.diffMin < 0 ? 'text-rose-700' : ''}`}>
                    {d.diffMin !== 0 ? (d.diffMin > 0 ? '+' : '') + fmtMin(d.diffMin) : '—'}
                  </td>
                  <td className="border border-black px-1 py-0.5 text-center text-[7pt]">{d.status}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-black/10 font-bold">
                <td colSpan={4} className="border border-black px-1 py-1 text-right text-[8pt] print:hidden">TOTAIS</td>
                <td colSpan={3} className="border border-black px-1 py-1 text-right text-[8pt] hidden print:table-cell">TOTAIS</td>
                <td className="border border-black px-1 py-1 text-right font-mono">{fmtMin(totals.expected)}</td>
                <td className="border border-black px-1 py-1 text-right font-mono">{fmtMin(totals.worked)}</td>
                <td className={`border border-black px-1 py-1 text-right font-mono ${totals.balance > 0 ? 'text-emerald-700' : totals.balance < 0 ? 'text-rose-700' : ''}`}>
                  {totals.balance > 0 ? '+' : ''}{fmtMin(totals.balance)}
                </td>
                <td className="border border-black px-1 py-1 text-center text-[7pt]">
                  {totals.diasFalta > 0 && `${totals.diasFalta}F `}{totals.diasPendentes > 0 && `${totals.diasPendentes}P`}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Saldo apurado pelo ledger da folha, já considerando cobertura e abonos. */}
        <table className="w-full border-collapse mb-3 text-[9pt]">
          <tbody>
            <tr>
              <td className="border border-black px-2 py-1 font-bold uppercase text-[8pt] bg-black/5 w-[30%]">Total esperado</td>
              <td className="border border-black px-2 py-1 font-mono">{fmtMin(totals.expected)}</td>
              <td className="border border-black px-2 py-1 font-bold uppercase text-[8pt] bg-black/5 w-[25%]">Total trabalhado</td>
              <td className="border border-black px-2 py-1 font-mono">{fmtMin(totals.worked)}</td>
              <td className="border border-black px-2 py-1 font-bold uppercase text-[8pt] bg-black/5 w-[20%]">SALDO DO PERÍODO</td>
              <td className={`border border-black px-2 py-1 font-mono font-bold ${totals.balance > 0 ? 'text-emerald-700' : totals.balance < 0 ? 'text-rose-700' : ''}`}>
                {totals.balance > 0 ? '+' : ''}{fmtMin(totals.balance)}
              </td>
            </tr>
          </tbody>
        </table>

        {/* Assinaturas — bloco atômico, nunca quebra no meio */}
        <div className="grid grid-cols-2 gap-8 mt-10 keep-together">
          <div className="text-center">
            <div className="border-t border-black pt-1 mt-12">
              <p className="text-[8pt] uppercase">Assinatura do Empregado</p>
              <p className="text-[7pt] text-black/60 mt-1">{employee.name}</p>
            </div>
          </div>
          <div className="text-center">
            <div className="border-t border-black pt-1 mt-12">
              <p className="text-[8pt] uppercase">Assinatura do Empregador</p>
              <p className="text-[7pt] text-black/60 mt-1">{companyName}</p>
            </div>
          </div>
        </div>

        {recsLoading && (
          <div className="mt-6 flex items-center justify-center gap-2 text-[8pt] text-black/60">
            <Loader2 className="h-3 w-3 animate-spin" /> Carregando registros…
          </div>
        )}

        <div className="mt-6 text-[7pt] text-black/40 border-t border-black/30 pt-1">
          Documento gerado automaticamente pelo sistema. Conforme Portaria MTE 671/2021, art. 84, este espelho deve ser disponibilizado ao trabalhador
          em até 2 dias após o pedido ou fechamento da folha. <Link to="/rh/funcionarios" className="text-primary print:hidden">Editar dados do funcionário</Link>
        </div>
      </div>
    </div>
  );
}
