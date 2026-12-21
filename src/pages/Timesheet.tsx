import AdjustmentWorkspace from '@/components/timesheet/AdjustmentWorkspace';
import ImportHistoryPanel from '@/components/timesheet/ImportHistoryPanel';
import { useState, useRef, useMemo, useEffect, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Clock, Upload, Plus, Trash as Trash2, CircleNotch as Loader2, Calendar, Gear as Settings2, Warning as AlertTriangle, FileXls as FileSpreadsheet, CaretDown as ChevronDown, Sun, Moon, Coffee, CheckCircle as CheckCircle2, XCircle, MinusCircle, Printer, Users as Users2, CurrencyDollar as DollarSign, Link as Link2, FileText, Clipboard as ClipboardEdit, Alarm as AlarmClock, ClockCounterClockwise as History, Wallet, ArrowsLeftRight, Archive as ArchiveBox } from '@phosphor-icons/react';
import DeleteConfirmButton from '@/components/ui/delete-confirm-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { Separator } from '@/components/ui/separator';
import { toast } from 'sonner';
import {
  useWorkSchedules, useAddWorkSchedule, useUpdateWorkSchedule, useDeleteWorkSchedule,
  useHolidays, useAddHoliday, useDeleteHoliday,
  useWorkdaySwaps, useAddWorkdaySwap, useDeleteWorkdaySwap, useSwapSets,
  useTimeRecords, useImportTimeRecords, useTimesheetCoverage,
  useAllImportsDateRange,
  parseTimesheetXlsx, parseTimesheetTxt, calculateDaySummary, resolveTimesheetRecordDate,
  WorkSchedule, Holiday, TimeRecord, ParsedEmployee, DaySummary, type TimesheetCoverageScope,
} from '@/hooks/useTimesheet';
import { useEmployees } from '@/hooks/useEmployees';
import { useAbsences } from '@/hooks/useRH';
import { computePeriodFolha, SALARY_HOUR_DIVISOR } from '@/lib/salaryPayroll';
import {
  explainEmployeeMatchFailure,
  findEmployeeMatch,
  pessoasEditHref,
  pessoasNewHref,
  resolveEmployeeName,
} from '@/lib/employeeMatching';
import { expandAbsenceDatesByEmployee, resolveHolidaysForPayrollRange } from '@/lib/ponto/periodDates';
import { applyOvernightCarry } from '@/lib/ponto/overnightPunches';
import {
  buildSystemTimesheetAssessment,
  groupTimeRecordsBySystemEmployee,
  listSystemTimesheetEmployees,
} from '@/lib/ponto/systemTimesheet';
import { StatCard, StatGrid } from '@/components/ui/stat-card';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/empty-state';
import { PeriodRangeFilter } from '@/components/hr/PeriodRangeFilter';
import { useUrlTabState } from '@/hooks/useUrlTabState';
import { usePendingTotal } from '@/hooks/useTimePendings';
import { cleanDayPunches } from '@/lib/ponto/punchHygiene';
import { cn } from '@/lib/utils';
import { createTimesheetImportBatchId } from '@/lib/timeControlFilters';
import {
  clipTimesheetEmployeesToPeriod,
  countPunchesOutsidePeriod,
} from '@/lib/ponto/clipTimesheetImportPeriod';
import { identifyPayrollClosing, inferPayrollClosingFromPunchSpan } from '@/lib/payrollClosing';
import { suggestTimesheetCoverageScope } from '@/lib/ponto/timesheetCoverageScope';
import { detectTimesheetImportPunchLoss } from '@/lib/ponto/timesheetImportPunchLoss';

const DAYS_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

const formatCurrency = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);

// ── Work Schedule Tab ──────────────────────────────────
function WorkScheduleTab() {
  const { data: schedules = [], isLoading } = useWorkSchedules();
  const addSchedule = useAddWorkSchedule();
  const updateSchedule = useUpdateWorkSchedule();
  const deleteSchedule = useDeleteWorkSchedule();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<WorkSchedule | null>(null);
  const [form, setForm] = useState({
    name: 'Jornada padrão',
    entry_time: '08:00',
    lunch_start: '12:00',
    lunch_end: '13:00',
    exit_time: '17:48',
    saturday_entry: '08:00',
    saturday_exit: '12:00',
    weekly_hours: 44,
    overtime_multiplier: 1.5,
    night_overtime_multiplier: 1.7,
    holiday_multiplier: 1.5,
    tolerance_minutes: 10,
    minimum_overtime_minutes: 0,
    is_default: false,
  });

  const openAdd = () => {
    setEditing(null);
    setForm({
      name: 'Jornada padrão', entry_time: '08:00', lunch_start: '12:00', lunch_end: '13:00',
      exit_time: '17:48', saturday_entry: '08:00', saturday_exit: '12:00',
      weekly_hours: 44, overtime_multiplier: 1.5, night_overtime_multiplier: 1.7,
      holiday_multiplier: 1.5, tolerance_minutes: 10, minimum_overtime_minutes: 0, is_default: false,
    });
    setDialogOpen(true);
  };

  const openEdit = (s: WorkSchedule) => {
    setEditing(s);
    setForm({
      name: s.name, entry_time: s.entry_time, lunch_start: s.lunch_start,
      lunch_end: s.lunch_end, exit_time: s.exit_time,
      saturday_entry: s.saturday_entry || '08:00', saturday_exit: s.saturday_exit || '12:00',
      weekly_hours: s.weekly_hours, overtime_multiplier: s.overtime_multiplier,
      night_overtime_multiplier: s.night_overtime_multiplier, holiday_multiplier: s.holiday_multiplier,
      tolerance_minutes: s.tolerance_minutes, minimum_overtime_minutes: s.minimum_overtime_minutes || 0,
      is_default: s.is_default,
    });
    setDialogOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (editing) {
      updateSchedule.mutate({ id: editing.id, data: form });
    } else {
      addSchedule.mutate(form);
    }
    setDialogOpen(false);
  };

  if (isLoading) return <Loader2 className="h-6 w-6 animate-spin mx-auto my-8" />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold">Horários de Trabalho</h3>
          <p className="text-xs text-muted-foreground">Configure jornadas de referência para avaliar o ponto e contratos PJ.</p>
        </div>
        <Button onClick={openAdd} size="sm" className="gap-1.5">
          <Plus className="h-4 w-4" /> Novo Horário
        </Button>
      </div>

      {schedules.length === 0 ? (
        <Panel flush>
          <EmptyState
            icon={Clock}
            title="Nenhum horário cadastrado"
            description="Cadastre uma jornada de referência para avaliar horas, pendências e valores contratados."
          />
        </Panel>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {schedules.map(s => {
            // Compute daily working minutes for display
            const toMin = (t: string) => {
              const [h, m] = t.split(':').map(Number);
              return h * 60 + (m || 0);
            };
            const entryMin = toMin(s.entry_time);
            const lunchStartMin = toMin(s.lunch_start);
            const lunchEndMin = toMin(s.lunch_end);
            const exitMin = toMin(s.exit_time);
            const lunchDuration = lunchEndMin - lunchStartMin;
            const dailyMins = (exitMin - entryMin) - lunchDuration;
            const dailyHours = dailyMins / 60;
            const satMin = s.saturday_entry && s.saturday_exit
              ? toMin(s.saturday_exit) - toMin(s.saturday_entry)
              : 0;
            const satLabel = satMin > 0 ? `${(satMin / 60).toFixed(1)}h` : '—';
            return (
            <Card key={s.id} className={s.is_default ? 'ring-2 ring-primary/30' : ''}>
              <CardContent className="p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <h4 className="font-semibold text-sm">{s.name}</h4>
                    {s.is_default && <Badge className="text-xs">Padrão</Badge>}
                  </div>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(s)}>
                      <Settings2 className="h-3.5 w-3.5" />
                    </Button>
                    <DeleteConfirmButton onConfirm={() => deleteSchedule.mutate(s.id)} title="Excluir escala?" />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                  <div className="flex items-center gap-1.5"><Sun className="h-3 w-3 text-amber-500" /> Entrada: <span className="font-mono tabular-nums font-medium">{s.entry_time}</span></div>
                  <div className="flex items-center gap-1.5"><Coffee className="h-3 w-3 text-orange-500" /> Almoço: <span className="font-mono tabular-nums font-medium">{s.lunch_start}–{s.lunch_end}</span></div>
                  <div className="flex items-center gap-1.5"><Moon className="h-3 w-3 text-indigo-500" /> Saída: <span className="font-mono tabular-nums font-medium">{s.exit_time}</span></div>
                  <div>Sáb: <span className="font-mono tabular-nums font-medium">{s.saturday_entry || '—'}–{s.saturday_exit || '—'}</span></div>
                </div>
                <Separator />
                <div className="grid grid-cols-3 gap-2 text-xs text-muted-foreground">
                  <div>Semanal: <span className="font-medium text-foreground">{s.weekly_hours}h</span></div>
                  <div>Dia: <span className="font-medium text-foreground">{dailyHours.toFixed(1)}h</span></div>
                  <div>Sáb: <span className="font-medium text-foreground">{satLabel}</span></div>
                </div>
                <div className="rounded-md border border-primary/20 bg-primary/5 px-2.5 py-2 text-xs text-muted-foreground">
                  HE e desconto compensam entre si no período fechado (quinzena ou mês). Relatórios: mês civil (dia 1 → último). Taxas do quadro; piso 10 min no saldo.
                </div>
              </CardContent>
            </Card>
            );
          })}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? 'Editar Horário' : 'Novo Horário de Trabalho'}</DialogTitle>
            <DialogDescription>Configure somente a jornada. As regras e taxas financeiras da folha são centralizadas.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4 mt-2">
            <div>
              <Label>Nome</Label>
              <Input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} className="mt-1" />
            </div>

            <div className="border rounded-lg p-3 space-y-3">
              <Label className="text-sm font-semibold">Jornada Seg–Sex</Label>
              <div className="grid grid-cols-2 gap-3">
                <div><Label className="text-xs">Entrada</Label><Input type="time" value={form.entry_time} onChange={e => setForm(f => ({ ...f, entry_time: e.target.value }))} className="mt-1 font-mono" /></div>
                <div><Label className="text-xs">Saída</Label><Input type="time" value={form.exit_time} onChange={e => setForm(f => ({ ...f, exit_time: e.target.value }))} className="mt-1 font-mono" /></div>
                <div><Label className="text-xs">Início Almoço</Label><Input type="time" value={form.lunch_start} onChange={e => setForm(f => ({ ...f, lunch_start: e.target.value }))} className="mt-1 font-mono" /></div>
                <div><Label className="text-xs">Fim Almoço</Label><Input type="time" value={form.lunch_end} onChange={e => setForm(f => ({ ...f, lunch_end: e.target.value }))} className="mt-1 font-mono" /></div>
              </div>
            </div>

            <div className="border rounded-lg p-3 space-y-3">
              <Label className="text-sm font-semibold">Sábado</Label>
              <div className="grid grid-cols-2 gap-3">
                <div><Label className="text-xs">Entrada</Label><Input type="time" value={form.saturday_entry} onChange={e => setForm(f => ({ ...f, saturday_entry: e.target.value }))} className="mt-1 font-mono" /></div>
                <div><Label className="text-xs">Saída</Label><Input type="time" value={form.saturday_exit} onChange={e => setForm(f => ({ ...f, saturday_exit: e.target.value }))} className="mt-1 font-mono" /></div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div><Label className="text-xs">Horas Semanais</Label><Input type="number" value={form.weekly_hours} onChange={e => setForm(f => ({ ...f, weekly_hours: Number(e.target.value) }))} className="mt-1" /></div>
            </div>

            <div className="flex items-center gap-3">
              <Switch checked={form.is_default} onCheckedChange={v => setForm(f => ({ ...f, is_default: v }))} />
              <Label>Horário padrão</Label>
            </div>

            <div className="flex justify-end gap-3">
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancelar</Button>
              <Button type="submit">{editing ? 'Salvar' : 'Cadastrar'}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Holidays Tab ──────────────────────────────────
function HolidaysTab() {
  const { data: holidays = [], isLoading } = useHolidays();
  const addHoliday = useAddHoliday();
  const deleteHoliday = useDeleteHoliday();
  const [form, setForm] = useState({ name: '', holiday_date: '', recurring: false });
  const [adding, setAdding] = useState(false);

  const handleAdd = () => {
    if (!form.name || !form.holiday_date) { toast.error('Preencha nome e data'); return; }
    addHoliday.mutate(form);
    setForm({ name: '', holiday_date: '', recurring: false });
    setAdding(false);
  };

  // ⚠ SÓ feriados de DATA FIXA. Feriados MÓVEIS (Carnaval, Sexta-feira Santa,
  // Corpus Christi) NÃO entram aqui: a data muda todo ano, então cadastrá-los como
  // MM-DD recorrente planta feriado-fantasma em dia errado (ex.: seed em 2026 punha
  // Sexta-Santa em 18/04 = a data de 2025, num sábado). Os móveis já vêm com as
  // datas certas 2024-2030 no seed do banco (migration 20260527220000); adicione
  // anos futuros manualmente pela data real, sem "recorrente".
  const defaultHolidays = [
    // Nacionais (data fixa)
    { name: 'Confraternização Universal', date: '01-01', cat: 'Nacional' },
    { name: 'Tiradentes', date: '04-21', cat: 'Nacional' },
    { name: 'Dia do Trabalho', date: '05-01', cat: 'Nacional' },
    { name: 'Independência do Brasil', date: '09-07', cat: 'Nacional' },
    { name: 'Nossa Sra. Aparecida', date: '10-12', cat: 'Nacional' },
    { name: 'Finados', date: '11-02', cat: 'Nacional' },
    { name: 'Proclamação da República', date: '11-15', cat: 'Nacional' },
    { name: 'Natal', date: '12-25', cat: 'Nacional' },
    // Estaduais RJ (data fixa)
    { name: 'Dia de São Jorge (RJ)', date: '04-23', cat: 'Estadual RJ' },
    { name: 'Dia da Consciência Negra (RJ)', date: '11-20', cat: 'Estadual RJ' },
    // Municipais Belford Roxo (data fixa)
    { name: 'Aniversário de Belford Roxo', date: '04-01', cat: 'Belford Roxo' },
    { name: 'Dia de São Cristóvão (Belford Roxo)', date: '07-25', cat: 'Belford Roxo' },
  ];

  const addDefaultHolidays = () => {
    const year = new Date().getFullYear();
    defaultHolidays.forEach(h => {
      addHoliday.mutate({ name: `${h.name}`, holiday_date: `${year}-${h.date}`, recurring: true });
    });
  };

  if (isLoading) return <Loader2 className="h-6 w-6 animate-spin mx-auto my-8" />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold">Feriados</h3>
          <p className="text-xs text-muted-foreground">Cadastre os feriados para cálculo correto de horas extras</p>
        </div>
        <div className="flex gap-2">
          {holidays.length === 0 && (
            <Button variant="outline" size="sm" onClick={addDefaultHolidays} className="gap-1.5 text-xs">
              <Calendar className="h-3.5 w-3.5" /> Adicionar Feriados (Nacionais + RJ + Belford Roxo)
            </Button>
          )}
          <Button size="sm" onClick={() => setAdding(!adding)} className="gap-1.5">
            <Plus className="h-4 w-4" /> Novo
          </Button>
        </div>
      </div>

      {adding && (
        <Card>
          <CardContent className="p-4 flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[150px]">
              <Label className="text-xs">Nome</Label>
              <Input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} className="mt-1" placeholder="Ex: Natal" />
            </div>
            <div className="w-40">
              <Label className="text-xs">Data</Label>
              <Input type="date" value={form.holiday_date} onChange={e => setForm(f => ({ ...f, holiday_date: e.target.value }))} className="mt-1" />
            </div>
            <div className="flex items-center gap-2">
              <Switch checked={form.recurring} onCheckedChange={v => setForm(f => ({ ...f, recurring: v }))} />
              <Label className="text-xs">Recorrente</Label>
            </div>
            <Button size="sm" onClick={handleAdd}>Adicionar</Button>
          </CardContent>
        </Card>
      )}

      {holidays.length === 0 ? (
        <Panel flush>
          <EmptyState
            icon={Calendar}
            title="Nenhum feriado cadastrado"
            description="Cadastre os feriados para cálculo correto de horas extras."
          />
        </Panel>
      ) : (
        <Panel flush>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40 [&_th]:text-xs [&_th]:font-bold [&_th]:uppercase [&_th]:tracking-wider [&_th]:text-muted-foreground">
                  <TableHead>Nome</TableHead>
                  <TableHead>Data</TableHead>
                  <TableHead>Recorrente</TableHead>
                  <TableHead className="w-16"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {holidays.map(h => (
                  <TableRow key={h.id}>
                    <TableCell className="font-medium text-sm">{h.name}</TableCell>
                    <TableCell className="font-mono text-sm">{new Date(h.holiday_date + 'T12:00:00').toLocaleDateString('pt-BR')}</TableCell>
                    <TableCell>{h.recurring ? <Badge variant="outline" className="text-xs">Sim</Badge> : '—'}</TableCell>
                    <TableCell>
                      <DeleteConfirmButton onConfirm={() => deleteHoliday.mutate(h.id)} title="Excluir feriado?" description={`O feriado "${h.name}" será removido. Esta ação não pode ser desfeita.`} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Panel>
      )}
    </div>
  );
}

// ── Trocas de Dia / Compensação Tab ─────────────────────
// Cadastro GLOBAL (fábrica inteira) de dias trabalhados em troca de outro
// (ponte de feriado). NÃO use pra virada à noite de um funcionário — isso vai
// em Ajustar (atalho na janela do dia). Aqui vale pra todos, igual feriados.
function WorkdaySwapsTab() {
  const { data: swaps = [], isLoading } = useWorkdaySwaps();
  const addSwap = useAddWorkdaySwap();
  const deleteSwap = useDeleteWorkdaySwap();
  const [form, setForm] = useState({ name: '', work_date: '', off_date: '' });
  const [adding, setAdding] = useState(false);

  const handleAdd = () => {
    if (!form.name || !form.work_date) { toast.error('Preencha descrição e o dia trabalhado'); return; }
    if (form.off_date && form.off_date === form.work_date) { toast.error('A folga não pode ser o mesmo dia trabalhado'); return; }
    addSwap.mutate({ name: form.name, work_date: form.work_date, off_date: form.off_date || null });
    setForm({ name: '', work_date: '', off_date: '' });
    setAdding(false);
  };

  const fmtDate = (d?: string | null) => d ? new Date(d + 'T12:00:00').toLocaleDateString('pt-BR') : '—';

  if (isLoading) return <Loader2 className="h-6 w-6 animate-spin mx-auto my-8" />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold">Trocas de Dia (fábrica)</h3>
          <p className="text-xs text-muted-foreground">
            Pontes e compensações que valem pra <span className="font-medium text-foreground">todos</span>.
            Virada à noite de uma pessoa: use <span className="font-medium text-foreground">Corrigir</span> (atalho na janela do dia).
          </p>
        </div>
        <Button size="sm" onClick={() => setAdding(!adding)} className="gap-1.5">
          <Plus className="h-4 w-4" /> Nova troca
        </Button>
      </div>

      {adding && (
        <Card>
          <CardContent className="p-4 flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[150px]">
              <Label className="text-xs">Descrição</Label>
              <Input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} className="mt-1" placeholder="Ex: Ponte Corpus Christi" />
            </div>
            <div className="w-40">
              <Label className="text-xs">Dia trabalhado</Label>
              <Input type="date" value={form.work_date} onChange={e => setForm(f => ({ ...f, work_date: e.target.value }))} className="mt-1" />
            </div>
            <div className="w-40">
              <Label className="text-xs">Folga compensatória <span className="text-muted-foreground">(opcional)</span></Label>
              <Input type="date" value={form.off_date} onChange={e => setForm(f => ({ ...f, off_date: e.target.value }))} className="mt-1" />
            </div>
            <Button size="sm" onClick={handleAdd}>Adicionar</Button>
          </CardContent>
        </Card>
      )}

      {swaps.length === 0 ? (
        <Panel flush>
          <EmptyState
            icon={ArrowsLeftRight}
            title="Nenhuma troca cadastrada"
            description="Cadastre os dias trabalhados em troca de outro para serem lidos como dia normal."
          />
        </Panel>
      ) : (
        <Panel flush>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40 [&_th]:text-xs [&_th]:font-bold [&_th]:uppercase [&_th]:tracking-wider [&_th]:text-muted-foreground">
                  <TableHead>Descrição</TableHead>
                  <TableHead>Dia trabalhado</TableHead>
                  <TableHead>Folga compensatória</TableHead>
                  <TableHead className="w-16"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {swaps.map(s => (
                  <TableRow key={s.id}>
                    <TableCell className="font-medium text-sm">{s.name || '—'}</TableCell>
                    <TableCell className="font-mono text-sm">{fmtDate(s.work_date)}</TableCell>
                    <TableCell className="font-mono text-sm text-muted-foreground">{fmtDate(s.off_date)}</TableCell>
                    <TableCell>
                      <DeleteConfirmButton onConfirm={() => deleteSwap.mutate(s.id)} title="Excluir troca de dia?" description="O registro de troca será removido. Esta ação não pode ser desfeita." />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Panel>
      )}
    </div>
  );
}

// ── Import & Records Tab ──────────────────────────────
function TimesheetRecordsTab() {
  const { data: fullDateRange } = useAllImportsDateRange();
  // Quando NÃO houver filtro de data setado, default = mês corrente.
  // Auto-preenchimento elimina a necessidade de selecionar um batch específico
  // pra começar a ver dados — usuário pode mudar pra qualquer período depois.
  const today = new Date();
  const monthStart = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`;
  const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0).toISOString().slice(0, 10);
  const [filterStartDate, setFilterStartDate] = useState<string>(monthStart);
  const [filterEndDate, setFilterEndDate] = useState<string>(monthEnd);
  const handleRangeChange = ({ from, to }: { from: string; to: string }) => {
    setFilterStartDate(from);
    setFilterEndDate(to);
  };

  const { data: records = [], isLoading } = useTimeRecords(
    undefined,
    filterStartDate,
    filterEndDate,
  );
  const { data: schedules = [] } = useWorkSchedules();
  const { data: holidays = [] } = useHolidays();
  const { swapWorkedSet, swapOffSet, swapModeFor } = useSwapSets();
  const { data: employees = [] } = useEmployees();
  const { data: coverage } = useTimesheetCoverage(filterStartDate, filterEndDate);
  const { data: absenceRows = [] } = useAbsences({ from: filterStartDate, to: filterEndDate });
  const importRecords = useImportTimeRecords();

  const fileRef = useRef<HTMLInputElement>(null);
  const [parsing, setParsing] = useState(false);
  // Mantém o File original junto com o preview pra permitir arquivá-lo no
  // bucket timesheet-imports após confirmação da importação (PR Frente 2).
  const [preview, setPreview] = useState<{
    employees: ParsedEmployee[];
    startDate: string;
    endDate: string;
    preSkipped: number;
    batchId: string;
    coverageScope: TimesheetCoverageScope | null;
    coverageAutoDetected: boolean;
    requiresCoverageConfirmation: boolean;
    coverageConfirmed: boolean;
    punchLossConfirmed: boolean;
    rawFile: File;
  } | null>(null);
  const { data: previewPeriodRecords = [] } = useTimeRecords(
    undefined,
    preview?.startDate,
    preview?.endDate,
  );
  const [selectedEmployee, setSelectedEmployee] = useState<string>('');
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const [, setRhSearchParams] = useSearchParams(); // navegar Ponto → Relatórios
  const defaultSchedule: WorkSchedule = useMemo(
    () => schedules.find(s => s.is_default) || schedules[0] || {
      id: '', name: 'Default', entry_time: '08:00', lunch_start: '12:00', lunch_end: '13:00',
      exit_time: '17:48', saturday_entry: '08:00', saturday_exit: '12:00', weekly_hours: 44,
      overtime_multiplier: 1.5, night_overtime_multiplier: 1.7, holiday_multiplier: 1.5,
      tolerance_minutes: 10, minimum_overtime_minutes: 0, is_default: true, created_at: '', updated_at: '',
      works_sunday: false, works_monday: true, works_tuesday: true, works_wednesday: true,
      works_thursday: true, works_friday: true, works_saturday: false,
    },
    [schedules],
  );

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParsing(true);
    try {
      const name = file.name.toLowerCase();
      const isTxt = name.endsWith('.txt');
      const isCsv = name.endsWith('.csv');
      const isJson = name.endsWith('.json');

      // Detecta arquivo do relógio AGL (UTF-16 LE BOM) lendo primeiros bytes
      let isAGLClock = false;
      if (isTxt || isCsv || isJson) {
        const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
        isAGLClock = isTxt && head.length >= 2 && head[0] === 0xFF && head[1] === 0xFE;
      }

      let result: {
        employees: ParsedEmployee[];
        startDate: string;
        endDate: string;
        preSkipped: number;
        requiresCoverageConfirmation: boolean;
      };
      if (isAGLClock || isCsv || isJson) {
        const { parseTimeClockFile, groupPunchesByDay } = await import('@/lib/timeClockParser');
        const parsed = await parseTimeClockFile(file);
        const days = groupPunchesByDay(parsed.punches);
        // Converte pro formato ParsedEmployee
        const empMap = new Map<string, ParsedEmployee>();
        for (const day of days) {
          const key = day.employee_external_id;
          if (!empMap.has(key)) {
            empMap.set(key, {
              externalId: day.employee_external_id,
              name: day.employee_name,
              department: '',
              records: [],
            });
          }
          const e = empMap.get(key)!;
          const dayNum = parseInt(day.date.split('-')[2], 10);
          e.records.push({ day: dayNum, dateStr: day.date, punches: day.punches });
        }
        if (!parsed.dateRange?.from || !parsed.dateRange?.to) {
          throw new Error('Arquivo válido mas sem batidas — não há datas pra importar. Confira o conteúdo do relógio.');
        }
        result = {
          employees: Array.from(empMap.values()),
          startDate: parsed.dateRange.from,
          endDate: parsed.dateRange.to,
          preSkipped: parsed.skippedRows,
          // Estes formatos não carregam, de forma confiável, o intervalo
          // solicitado na exportação. Min/max das batidas não prova domingos,
          // feriados nem um dia interno sem qualquer marcação.
          requiresCoverageConfirmation: true,
        };
        toast.info(
          `Detectado formato ${parsed.format} — ${parsed.punches.length} batidas válidas em ${parsed.employees.length} funcionários` +
          `${parsed.skippedRows > 0 ? `; ${parsed.skippedRows} entrada(s) inválida(s) descartada(s)` : ''}`,
        );
      } else if (isTxt) {
        result = { ...(await parseTimesheetTxt(file)), preSkipped: 0, requiresCoverageConfirmation: true };
      } else {
        result = { ...(await parseTimesheetXlsx(file)), preSkipped: 0, requiresCoverageConfirmation: false };
      }
      // Limpeza de leitura (auditoria 04/12/2026): batida repetida no mesmo
      // minuto e toque duplo (≤2 min) que deixava o dia ímpar. O arquivo original
      // segue guardado intacto; só a leitura que vira batida no sistema é limpa.
      let repeatedPunchesRemoved = 0;
      const datedResult = {
        ...result,
        employees: result.employees.map(emp => ({
          ...emp,
          records: emp.records.map(record => {
            const cleaned = cleanDayPunches(record.punches);
            repeatedPunchesRemoved += cleaned.exactDuplicates + cleaned.repeatedTaps;
            return {
              ...record,
              punches: cleaned.punches,
              dateStr: record.dateStr || resolveTimesheetRecordDate(record.day, result.startDate, result.endDate),
            };
          }),
        })),
      };
      // Preferir a quinzena coberta pelas BATIDAS (ex.: 01–15) — mesmo se o
      // parser/relógio ou a tela estiverem no mês cheio. Truncar mês→hoje no
      // meio do período inventava “fim 23” e alertava incompleto à toa.
      // Senão: fechamento civil do arquivo → da tela → datas cruas do parser.
      const todayCap = (() => {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      })();
      const punchDates = datedResult.employees
        .flatMap(emp => emp.records)
        .filter(record => Array.isArray(record.punches) && record.punches.length > 0)
        .map(record => record.dateStr || '')
        .filter(Boolean)
        .sort();
      const punchClosing = punchDates.length > 0
        ? inferPayrollClosingFromPunchSpan(punchDates[0], punchDates[punchDates.length - 1])
        : null;
      const fileClosing = identifyPayrollClosing({
        from: datedResult.startDate,
        to: datedResult.endDate,
      });
      const screenClosing = identifyPayrollClosing({
        from: filterStartDate,
        to: filterEndDate > todayCap ? todayCap : filterEndDate,
      });
      const chosenClosing = punchClosing || fileClosing || screenClosing;
      const alignedStart = chosenClosing?.from || datedResult.startDate;
      // Quinzena civil mantém o fim canônico (15 / fim do mês). Só o fechamento
      // MÊS no meio do período é limitado a hoje — senão o gate
      // `endDate > today` trava o botão; batidas só na 1ª quinzena já caíram em
      // `punchClosing` acima e não passam por esse truncamento.
      const alignedEnd = !chosenClosing
        ? datedResult.endDate
        : (chosenClosing.cadence === 'mes' && chosenClosing.to > todayCap
          ? todayCap
          : chosenClosing.to);
      // Quinzena/mês civil já declarado: não exige clique extra de confirmação
      // (batidas fora ainda são recortadas e avisadas).
      const needsConfirm = datedResult.requiresCoverageConfirmation && !chosenClosing;
      const coverageSuggestion = suggestTimesheetCoverageScope({
        fileExternalIds: datedResult.employees.map(employee => employee.externalId),
        employees,
        from: alignedStart,
        to: alignedEnd,
      });
      setPreview({
        ...datedResult,
        startDate: alignedStart,
        endDate: alignedEnd,
        batchId: createTimesheetImportBatchId(alignedStart, alignedEnd),
        coverageScope: coverageSuggestion.suggestedScope,
        coverageAutoDetected: coverageSuggestion.suggestedScope === 'all_employees',
        requiresCoverageConfirmation: needsConfirm || !!chosenClosing,
        // Fechamento civil reconhecido → período já confirmado; falta só o escopo.
        coverageConfirmed: !needsConfirm || !!chosenClosing,
        punchLossConfirmed: false,
        rawFile: file,
      });
      const outside = countPunchesOutsidePeriod(datedResult.employees, alignedStart, alignedEnd);
      if (outside.outsideDayCount > 0) {
        toast.warning(
          `${outside.outsideDayCount} dia(s) com batida ficam fora de ${alignedStart.split('-').reverse().join('/')}–${alignedEnd.split('-').reverse().join('/')} e não serão importados.`,
          { duration: 12000 },
        );
      }
      const employeesWithPunches = datedResult.employees.filter(emp =>
        emp.records.some(record => record.punches.length > 0),
      );
      const employeesWithExternalId = employeesWithPunches.filter(emp => emp.externalId.trim().length > 0);
      const missingExternalIdRows = employeesWithPunches.reduce(
        (total, employee) => total + (employee.externalId.trim() ? 0 : employee.records.filter(record => record.punches.length > 0).length),
        0,
      );
      const matched = employeesWithExternalId.filter(emp => emp.records.every(record =>
        record.punches.length === 0 || !!findEmployeeMatch(employees, emp.name, emp.externalId, {
          recordDate: record.dateStr,
          allowNameFallback: false,
        }),
      )).length;
      const pending = datedResult.employees.reduce((sum, emp) => sum + emp.records.filter(r => r.punches.length % 2 === 1).length, 0);
      toast.success(
        `${employeesWithExternalId.length} matrícula(s) com batidas, ${matched} vinculada(s) em todas as datas` +
        `${missingExternalIdRows ? `; ${missingExternalIdRows} dia(s) sem matrícula serão contabilizados como inválidos` : ''}` +
        `${pending ? `; ${pending} dia(s) pendente(s)` : ''}`
        + `${repeatedPunchesRemoved ? `; ${repeatedPunchesRemoved} batida(s) repetida(s) ignorada(s)` : ''}`,
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'falha desconhecida';
      toast.error('Erro ao ler arquivo: ' + message);
    } finally {
      setParsing(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const doImport = () => {
    if (!preview) return;
    if (!preview.coverageScope) {
      toast.error('Informe se o arquivo contém o quadro completo ou somente funcionários selecionados.');
      return;
    }
    const importStartDate = preview.startDate;
    const importEndDate = preview.endDate;
    const clipped = clipTimesheetEmployeesToPeriod(
      preview.employees,
      importStartDate,
      importEndDate,
    );
    if (clipped.clippedDayCount > 0) {
      toast.warning(
        `${clipped.clippedDayCount} dia(s) fora do período declarado ficaram de fora da importação.`,
        { duration: 10000 },
      );
    }
    importRecords.mutate({
      // Preserva exatamente o nome exportado como evidência; relatórios resolvem
      // o cadastro por ID do relógio e vigência, nunca por este rótulo.
      employees: clipped.employees,
      startDate: importStartDate,
      endDate: importEndDate,
      preSkipped: preview.preSkipped + clipped.clippedDayCount,
      batchId: preview.batchId,
      coverageScope: preview.coverageScope,
      file: preview.rawFile,
    }, {
      onSuccess: () => {
        // O arquivo apenas alimenta a base. A conferência sempre consulta o
        // período no sistema, somando importações e lançamentos manuais.
        setFilterStartDate(importStartDate);
        setFilterEndDate(importEndDate);
        setSelectedEmployee('__all__');
        setPreview(null);
      }
    });
  };

  // O backend importa os registros válidos atomicamente e preserva linhas sem
  // vínculo em quarentena. Isso evita que um ex-funcionário bloqueie todo o
  // arquivo sem permitir que suas horas entrem silenciosamente na folha.
  const handleImport = () => {
    if (!preview) return;
    if (preview.requiresCoverageConfirmation && !preview.coverageConfirmed) {
      toast.error('Confirme o período exato coberto pela exportação antes de importar.');
      return;
    }
    if (!preview.coverageScope) {
      toast.error('Informe se o arquivo contém o quadro completo ou somente funcionários selecionados.');
      return;
    }
    const punchLoss = detectTimesheetImportPunchLoss(
      preview.employees.flatMap(employee => employee.records.map(record => ({
        employeeExternalId: employee.externalId,
        recordDate: record.dateStr || resolveTimesheetRecordDate(record.day, preview.startDate, preview.endDate),
        punches: record.punches,
      }))),
      previewPeriodRecords.map(record => ({
        employeeExternalId: record.employee_external_id || '',
        recordDate: record.record_date,
        punches: Array.isArray(record.punches) ? record.punches.map(String) : [],
      })),
    );
    if (punchLoss.lostPunchCount > 0 && !preview.punchLossConfirmed) {
      toast.error('Este arquivo tem menos batidas do que o já gravado no período. Confirme o aviso na prévia antes de importar.');
      return;
    }
    const missingExternalIdRecordCount = preview.employees.reduce(
      (total, employee) => total + (employee.externalId.trim() ? 0 : employee.records.filter(record => record.punches.length > 0).length),
      0,
    );
    const importableEmployees = preview.employees.filter(employee => employee.externalId.trim().length > 0);
    const totalRecords = importableEmployees.reduce(
      (total, employee) => total + employee.records.filter(record => record.punches.length > 0).length,
      0,
    );
    if (totalRecords === 0) {
      toast.error(
        missingExternalIdRecordCount > 0
          ? `O arquivo possui ${missingExternalIdRecordCount} dia(s) com batidas sem matrícula e nenhuma linha importável. Corrija a exportação do relógio.`
          : 'O arquivo não possui batidas válidas para importar.',
      );
      return;
    }
    const unresolvedWithPunches = importableEmployees.filter(emp => emp.records.some(record => {
      if (!Array.isArray(record.punches) || record.punches.length === 0) return false;
      const recordDate = record.dateStr || resolveTimesheetRecordDate(record.day, preview.startDate, preview.endDate);
      return !findEmployeeMatch(employees, emp.name, emp.externalId, {
        recordDate,
        allowNameFallback: false,
      });
    }));
    const unresolvedRecordCount = unresolvedWithPunches.reduce(
      (total, employee) => total + employee.records.filter(record => {
        if (!Array.isArray(record.punches) || record.punches.length === 0) return false;
        const recordDate = record.dateStr || resolveTimesheetRecordDate(record.day, preview.startDate, preview.endDate);
        return !findEmployeeMatch(employees, employee.name, employee.externalId, {
          recordDate,
          allowNameFallback: false,
        });
      }).length,
      0,
    );
    if (missingExternalIdRecordCount > 0) {
      toast.warning(
        `${missingExternalIdRecordCount} dia(s) com batidas sem matrícula serão contabilizados como inválidos no protocolo; não entram na folha nem na quarentena.`,
        { duration: 14000 },
      );
    }
    if (preview.coverageScope === 'listed_employees') {
      toast.warning(
        'As batidas serão importadas, mas este arquivo filtrado não fecha a cobertura global do período e não cria faltas para pessoas ausentes da exportação.',
        { duration: 14000 },
      );
    }
    if (unresolvedWithPunches.length > 0) {
      const list = unresolvedWithPunches.map(e => `${e.name || '?'} (matr. ${e.externalId || '?'})`).join(', ');
      toast.warning(
        unresolvedRecordCount >= totalRecords
          ? `Todas as ${unresolvedRecordCount} linha(s) estão sem vínculo (${list}). ` +
            'Nenhuma batida entrará na folha; o arquivo será preservado e as linhas ficarão em quarentena para correção.'
          : `${unresolvedRecordCount} linha(s) sem vínculo (${list}) irão para quarentena; ` +
            'somente as batidas válidas serão aplicadas.',
        { duration: 14000 },
      );
    }
    doImport();
  };

  // O quadro nasce do cadastro interno e só depois recebe as batidas do arquivo.
  // Assim um funcionário sem linha no arquivo continua aparecendo no período.
  const employeeGroups = useMemo(() => {
    const map = new Map<string, TimeRecord[]>();
    const roster = listSystemTimesheetEmployees(employees, filterStartDate, filterEndDate);
    const grouped = groupTimeRecordsBySystemEmployee(employees, records).byEmployee;
    roster.forEach(employee => map.set(employee.name, grouped.get(employee.id) || []));
    return map;
  }, [records, employees, filterStartDate, filterEndDate]);

  const employeeNames = useMemo(() => [...employeeGroups.keys()].sort(), [employeeGroups]);

  useEffect(() => {
    if (employeeNames.length === 0) {
      if (selectedEmployee) setSelectedEmployee('');
      return;
    }

    if (!selectedEmployee || (selectedEmployee !== '__all__' && !employeeGroups.has(selectedEmployee))) {
      setSelectedEmployee('__all__');
    }
  }, [employeeNames.length, employeeGroups, selectedEmployee]);

  // Intervalo operacional vem do filtro do sistema, nunca do nome do arquivo.
  const batchDateRange = useMemo(() => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(filterStartDate)
      && /^\d{4}-\d{2}-\d{2}$/.test(filterEndDate)
      && filterStartDate <= filterEndDate) {
      return { startDate: filterStartDate, endDate: filterEndDate };
    }

    if (records.length === 0) return null;
    const dates = records.map(r => r.record_date).sort();
    return { startDate: dates[0], endDate: dates[dates.length - 1] };
  }, [filterStartDate, filterEndDate, records]);

  // Resolve uma vez por intervalo: feriado recorrente vale em todos os anos do ponto.
  const holidayDates = useMemo(
    () => batchDateRange
      ? resolveHolidaysForPayrollRange(holidays, batchDateRange.startDate, batchDateRange.endDate)
      : new Set<string>(),
    [holidays, batchDateRange],
  );
  const absenceDatesByEmployee = useMemo(
    () => batchDateRange
      ? expandAbsenceDatesByEmployee(absenceRows, batchDateRange.startDate, batchDateRange.endDate)
      : new Map<string, Set<string>>(),
    [absenceRows, batchDateRange],
  );
  const systemAssessment = useMemo(() => buildSystemTimesheetAssessment({
    employees,
    records,
    schedules,
    defaultSchedule,
    from: batchDateRange?.startDate || '',
    to: batchDateRange?.endDate || '',
    coveredDates: coverage?.coveredDates || new Set<string>(),
    holidayDates,
    swapWorkedSet,
    swapOffSet,
    absenceDatesByEmployee,
  }), [employees, records, schedules, defaultSchedule, batchDateRange, coverage, holidayDates, swapWorkedSet, swapOffSet, absenceDatesByEmployee]);
  // Troca de dia: qualquer data de troca (work/off) prevalece sobre feriado — o dia
  // é lido pela regra flex (normal quando trabalhado, neutro quando não).
  const isHolidayDate = useCallback(
    (dateStr: string) =>
      !swapWorkedSet.has(dateStr) && !swapOffSet.has(dateStr)
      && (holidayDates.has(dateStr) || resolveHolidaysForPayrollRange(holidays, dateStr, dateStr).has(dateStr)),
    [swapWorkedSet, swapOffSet, holidayDates, holidays],
  );

  const calcSummariesForEmployee = useCallback((empName: string): DaySummary[] => {
    const empRecords = employeeGroups.get(empName) || [];
    const rawMap = new Map<string, string[]>();
    empRecords.forEach(rec => {
      rawMap.set(rec.record_date, rec.punches as string[]);
    });
    const recordMap = applyOvernightCarry(rawMap).punchesByDate;

    // Resolve admission + termination dates — fix 2026-05-18 user report:
    // relatório calculava horas esperadas sobre o PRAZO TOTAL do batch,
    // inflando expected pra dias ANTES da admissão E APÓS a demissão.
    const emp = employees.find(e =>
      e.name.toLowerCase().trim() === empName.toLowerCase().trim()
    );
    const admissionDateStr = emp?.admission_date;
    const terminationDateStr = emp?.termination_date;
    // Escala INDIVIDUAL do funcionário (fallback default) — antes usava sempre
    // a default, ignorando work_schedule_id.
    const empSchedule = (emp?.work_schedule_id && schedules.find(s => s.id === emp.work_schedule_id)) || defaultSchedule;

    // Generate all days in the date range
    if (!batchDateRange) {
      // Fallback: only use existing records
      return empRecords.map(rec => {
        const date = new Date(rec.record_date + 'T12:00:00');
        const dayOfWeek = date.getDay();
        const isHol = isHolidayDate(rec.record_date);
        const summary = calculateDaySummary(rec.punches as string[], dayOfWeek, empSchedule, isHol, swapModeFor(rec.record_date));
        return { ...summary, date: rec.record_date, punches: rec.punches as string[] } as DaySummary;
      });
    }

    // Respeita admission_date + termination_date: efetivo start = max(batch.start,
    // admission_date) e efetivo end = min(batch.end, termination_date).
    // Dias fora do contrato (antes da admissão / depois da demissão) são pulados.
    // Tolerante a datas null/inválidas (cai no batch range original).
    const effectiveStartStr = (admissionDateStr && /^\d{4}-\d{2}-\d{2}$/.test(admissionDateStr) && admissionDateStr > batchDateRange.startDate)
      ? admissionDateStr
      : batchDateRange.startDate;
    const effectiveEndStr = (terminationDateStr && /^\d{4}-\d{2}-\d{2}$/.test(terminationDateStr) && terminationDateStr < batchDateRange.endDate)
      ? terminationDateStr
      : batchDateRange.endDate;

    const allDays: DaySummary[] = [];
    const start = new Date(effectiveStartStr + 'T12:00:00');
    const end = new Date(effectiveEndStr + 'T12:00:00');
     const cursor = new Date(start);
     let safetyCounter = 0;

     while (cursor <= end && safetyCounter < 1000) {
       safetyCounter++;
       const dateStr = cursor.toISOString().slice(0, 10);
      const dayOfWeek = cursor.getDay();
      const isHol = isHolidayDate(dateStr);
      const punches = recordMap.get(dateStr) || [];
      const summary = calculateDaySummary(punches, dayOfWeek, empSchedule, isHol, swapModeFor(dateStr));
      allDays.push({ ...summary, date: dateStr, punches } as DaySummary);
      cursor.setDate(cursor.getDate() + 1);
    }

    return allDays;
  }, [employeeGroups, employees, schedules, defaultSchedule, batchDateRange, isHolidayDate, swapModeFor]);

  // Calculate summaries for selected employee
  const summaries = useMemo(() => {
    if (selectedEmployee === '__all__' || !selectedEmployee) return [];
    return calcSummariesForEmployee(selectedEmployee);
  }, [selectedEmployee, calcSummariesForEmployee]);

  // Folha líquida do período de UM funcionário (a MESMA conta da aba Folha): monta os dias
  // da escala (esperado/feriado) + batidas e calcula HE líquida / atraso / falta.
  // DEFINIDA AQUI (antes de allEmployeeSummaries/folhaInd que a usam) — senão dá TDZ.
  const folhaForEmployee = (empName: string, dayData: { date: string; punches?: string[] }[]) => {
    const emp = findEmployeeMatch(employees, empName);
    const salary = Number(emp?.salary) || 0;
    const sch = (emp?.work_schedule_id && schedules.find(s => s.id === emp.work_schedule_id)) || defaultSchedule;
    const punchesByDate = new Map<string, string[]>(dayData.map(d => [d.date, Array.isArray(d.punches) ? d.punches : []]));
    const from = dayData[0]?.date || '';
    const to = dayData[dayData.length - 1]?.date || '';
    return computePeriodFolha({
      salary, from, to,
      schedule: sch, holidaysSet: resolveHolidaysForPayrollRange(holidays, from, to), swapWorkedSet, swapOffSet, punchesByDate,
      // HE em R$/h por funcionário + regime — pra o Espelho/Ponto bater com a Folha (spec req.15).
      payRegime: emp?.payment_type || 'mensalista',
      dailyRate: Number(emp?.daily_rate) || 0,
      heNormalRate: Number(emp?.he_normal_rate) || 0,
      heSundayHolidayRate: Number(emp?.he_sunday_holiday_rate) || 0,
    });
  };

  // All employees summary (weekly-based)
  const allEmployeeSummaries = useMemo(() => {
    if (selectedEmployee !== '__all__') return [];
    return employeeNames.map(name => {
      const dayData = calcSummariesForEmployee(name);
      const f = folhaForEmployee(name, dayData);   // ALINHADO À FOLHA (HE líquida)
      return {
        name,
        worked: f.worked_minutes,
        expected: f.expected_minutes,
        overtime: f.he_minutes,      // hora extra LÍQUIDA do período
        absent: f.falta_days,
        incomplete: f.pending_days,
        days: dayData.length,
      };
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEmployee, employeeNames, employeeGroups, defaultSchedule, holidays, holidayDates, swapWorkedSet, swapOffSet, schedules, batchDateRange, employees]);

  // ALINHADO À FOLHA: os números de PAGAMENTO da tela (trabalhadas, esperadas, hora extra,
  // atraso, faltas) vêm do MESMO motor da folha (computePeriodFolha — HE líquida do período,
  // esperado da escala), não mais do regime semanal 528. O Espelho/banco seguem no caminho legal.
  const folhaInd = useMemo(() => {
    if (!selectedEmployee || selectedEmployee === '__all__' || summaries.length === 0) return null;
    return folhaForEmployee(selectedEmployee, summaries);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEmployee, summaries, holidayDates, swapWorkedSet, swapOffSet, schedules, employees, defaultSchedule]);

  const totalWorked = folhaInd?.worked_minutes ?? 0;
  const totalExpected = folhaInd?.expected_minutes ?? 0;
  const compensatedOvertime = folhaInd?.he_minutes ?? 0;   // hora extra LÍQUIDA do período
  const remainingDeficit = folhaInd?.atraso_minutes ?? 0;  // atraso/déficit LÍQUIDO
  const totalOvertime = compensatedOvertime;               // não há "bruta" no modelo líquido
  const faltasFolha = folhaInd?.falta_days ?? 0;
  const heValueFolha = folhaInd?.he_value ?? 0;
  const atrasoDescontoFolha = folhaInd?.atraso_desconto ?? 0;
  const absences = faltasFolha;
  const holidayWorked = summaries.filter(d => d.isHoliday && d.workedMinutes > 0).length;
  const employeesWithGaps = useMemo(
    () => systemAssessment.employees
      .filter(item => item.missingDates.length > 0)
      .sort((left, right) => right.missingDates.length - left.missingDates.length),
    [systemAssessment],
  );

  // overtimeDays removido: overtimeMinutes por dia é sempre 0 (HE é do período).
  const deficitDays = summaries.filter(d => d.expectedMinutes > 0 && d.workedMinutes > 0 && d.workedMinutes < d.expectedMinutes);
  const absentDays = summaries.filter(d => d.isAbsent);

  // Período sempre vem do filtro aplicado no sistema.
  const periodLabel = filterStartDate && filterEndDate 
    ? `${filterStartDate.split('-').reverse().join('/')} - ${filterEndDate.split('-').reverse().join('/')}`
    : 'Período';

  // Build EmployeeTimesheetData for printing
  const getHourlySalary = (empName: string) => {
    const emp = findEmployeeMatch(employees, empName);
    if (!emp || !emp.salary) return 0;
    return emp.salary / SALARY_HOUR_DIVISOR; // valor-hora = salário ÷ 220
  };

  // ── Impressão de relatórios de ponto migrou para RH → Relatórios ──
  // (src/components/hr/RelatoriosRH.tsx — 4 visões: Horas, Pagamento, Calendário,
  // Espelho, com seletor Todos↔funcionário). Aquele componente monta o
  // EmployeeTimesheetData e chama as funções de impressão. Esta tela ficou só com
  // Importar + revisão na tela + Pendências. Unificado em 2026-06-04.

  const statusIcon = (status: DaySummary['status']) => {
    switch (status) {
      case 'normal': return <CheckCircle2 className="h-3.5 w-3.5 text-green-500" />;
      case 'overtime': return <Clock className="h-3.5 w-3.5 text-amber-500" />;
      case 'absent': return <XCircle className="h-3.5 w-3.5 text-destructive" />;
      case 'holiday': return <Calendar className="h-3.5 w-3.5 text-blue-500" />;
      case 'weekend': return <MinusCircle className="h-3.5 w-3.5 text-muted-foreground" />;
      case 'incomplete': return <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />;
    }
  };

  const minutesToDisplay = (mins: number) => {
    const sign = mins < 0 ? '-' : '';
    const abs = Math.abs(mins);
    const h = Math.floor(abs / 60);
    const m = abs % 60;
    return `${sign}${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  };

  return (
    <div className="space-y-4">
      <Panel className="border-primary/25 bg-primary/[0.025]">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
              <Upload className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <p className="section-label text-primary">COMECE AQUI</p>
              <h3 className="mt-1 text-base font-bold">Selecione o arquivo do relógio</h3>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground">
                Aceita AGL_001.TXT, RelatórioPresença.xls (cartão de ponto), XLS e XLSX. Antes de gravar, você confere o período, os funcionários vinculados e as batidas encontradas.
              </p>
            </div>
          </div>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.txt" className="hidden" onChange={handleFileUpload} />
          <Button className="w-full shrink-0 gap-1.5 sm:w-auto" onClick={() => fileRef.current?.click()} disabled={parsing}>
            {parsing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            {parsing ? 'Lendo arquivo...' : 'Selecionar arquivo'}
          </Button>
        </div>
      </Panel>

      <details className="group rounded-lg border border-border/70 bg-card">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 [&::-webkit-details-marker]:hidden">
          <span className="flex items-center gap-2 text-sm font-medium">
            <AlarmClock className="h-4 w-4 text-muted-foreground" />
            Como fechar o ponto deste período
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>
        <div className="grid gap-4 border-t border-border/70 px-4 py-4 md:grid-cols-3">
          {[
            ['1', 'Importe', 'Confira período, matrículas vinculadas e dias com batidas.'],
            ['2', 'Corrija', 'Resolva batidas ímpares ou esquecidas antes do cálculo.'],
            ['3', 'Justifique e confira', 'Registre ausências justificadas e revise os totais na Folha.'],
          ].map(([step, title, description]) => (
            <div key={step} className="flex gap-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold text-foreground">{step}</span>
              <p className="text-xs leading-relaxed text-muted-foreground">
                <strong className="block text-sm text-foreground">{title}</strong>
                {description}
              </p>
            </div>
          ))}
        </div>
      </details>

      {preview && (() => {
        const allEmployeesWithPunches = preview.employees.filter(emp =>
          emp.records.some(record => Array.isArray(record.punches) && record.punches.length > 0),
        );
        const invalidIdentityRecordCount = allEmployeesWithPunches.reduce(
          (total, employee) => total + (employee.externalId.trim() ? 0 : employee.records.filter(record => record.punches.length > 0).length),
          0,
        );
        const employeesWithPunches = allEmployeesWithPunches.filter(employee => employee.externalId.trim().length > 0);
        const unmatchedEmps = employeesWithPunches.map(employee => ({
          employee,
          unresolvedRecords: employee.records.filter(record => {
            if (!Array.isArray(record.punches) || record.punches.length === 0) return false;
            const recordDate = record.dateStr || resolveTimesheetRecordDate(record.day, preview.startDate, preview.endDate);
            return !findEmployeeMatch(employees, employee.name, employee.externalId, {
              recordDate,
              allowNameFallback: false,
            });
          }),
        })).filter(entry => entry.unresolvedRecords.length > 0);
        const matchedCount = employeesWithPunches.length - unmatchedEmps.length;
        const unmatchedRecordCount = unmatchedEmps.reduce(
          (sum, entry) => sum + entry.unresolvedRecords.length,
          0,
        );
        const totalRecords = preview.employees.reduce(
          (sum, employee) => sum + employee.records.filter(record => Array.isArray(record.punches) && record.punches.length > 0).length,
          0,
        );
        const importableRecordCount = totalRecords - invalidIdentityRecordCount;
        const preservedInvalidCount = preview.preSkipped + invalidIdentityRecordCount;
        // Range REAL de batidas (ignora placeholders punches=[]) — pra avisar
        // quando o arquivo do relógio termina antes do esperado. Causa nº1 de
        // "importei mas não entrou": a exportação do relógio não incluiu os dias
        // novos (o parser não trunca — confirmado; ele lê tudo que está no arquivo).
        const punchDates = preview.employees
          .flatMap(e => e.records)
          .filter(record => Array.isArray(record.punches) && record.punches.length > 0)
          .map(record => record.dateStr || '')
          .filter(Boolean)
          .sort();
        const firstPunch = punchDates[0] || preview.startDate;
        const lastPunch = punchDates[punchDates.length - 1] || preview.endDate;
        const punchDayCount = new Set(punchDates).size;
        const now = new Date();
        const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const gapToToday = Math.round(
          (new Date(`${todayStr}T00:00:00`).getTime() - new Date(`${lastPunch}T00:00:00`).getTime()) / 86400000,
        );
        // "Arquivo atrasado" só quando a última batida é ANTERIOR ao fim declarado
        // (export incompleto vs. o período que você confirmou). Comparar com "hoje"
        // era erro: importar a 1ª quinzena no dia 23 acusava "~8 dias atrás" e
        // parecia bloqueio — datas posteriores são indiferentes nesse fluxo.
        const gapToDeclaredEnd = Math.round(
          (new Date(`${preview.endDate}T00:00:00`).getTime() - new Date(`${lastPunch}T00:00:00`).getTime()) / 86400000,
        );
        const incompleteVsDeclared = Number.isFinite(gapToDeclaredEnd) && gapToDeclaredEnd >= 3;
        const coverageRangeInvalid = !/^\d{4}-\d{2}-\d{2}$/.test(preview.startDate)
          || !/^\d{4}-\d{2}-\d{2}$/.test(preview.endDate)
          || preview.startDate > preview.endDate
          || (preview.requiresCoverageConfirmation && preview.endDate > todayStr);
        const outsidePeriod = countPunchesOutsidePeriod(
          preview.employees,
          preview.startDate,
          preview.endDate,
        );
        const fmtBR = (d: string) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d.split('-').reverse().join('/') : '—');
        const declaredClosing = identifyPayrollClosing({
          from: preview.startDate,
          to: preview.endDate,
        });
        return (
          <Card className="border-primary/30">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <FileSpreadsheet className="h-4 w-4" />
                Prévia da Importação — {preview.startDate} a {preview.endDate}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {/* Banner de range REAL. Alerta âmbar só se o arquivo não cobre o
                  período declarado (última batida ≥3 dias antes do fim). Importar
                  só a 1ª quinzena com a data de hoje depois disso é fluxo normal. */}
              <div className={`rounded-md border p-3 ${incompleteVsDeclared ? 'border-amber-500/40 bg-amber-500/5' : 'border-border bg-muted/30'}`}>
                <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <Calendar className="h-4 w-4 shrink-0" />
                  <span>Ponto de <strong>{fmtBR(firstPunch)}</strong> até <strong>{fmtBR(lastPunch)}</strong> · {punchDayCount} dia{punchDayCount === 1 ? '' : 's'} com batida</span>
                </div>
                {declaredClosing && !incompleteVsDeclared && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Período declarado: {declaredClosing.cadence === 'mes' ? 'mês completo' : (declaredClosing.half === 'primeira' ? '1ª quinzena' : '2ª quinzena')}
                    {' '}({fmtBR(preview.startDate)}–{fmtBR(preview.endDate)}). Pode importar agora e trazer o restante depois.
                    {Number.isFinite(gapToToday) && gapToToday > 0 ? ` Hoje é ${fmtBR(todayStr)} — isso não impede o save.` : ''}
                  </p>
                )}
                {incompleteVsDeclared && (
                  <div className="mt-2 flex items-start gap-2 text-xs text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                    <span>
                      A última batida do arquivo ({fmtBR(lastPunch)}) fica ~{gapToDeclaredEnd} dia(s) antes do fim declarado ({fmtBR(preview.endDate)}).
                      Se a exportação deveria cobrir até essa data, refaça o download no relógio e reimporte.
                      Se a intenção é fechar só até {fmtBR(lastPunch)}, ajuste o “Fim exportado” abaixo.
                    </span>
                  </div>
                )}
                {outsidePeriod.outsideDayCount > 0 && (
                  <div className="mt-2 flex items-start gap-2 text-xs text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                    <span>
                      <strong>{outsidePeriod.outsideDayCount}</strong> dia(s) com batida ficam fora do período declarado
                      ({fmtBR(preview.startDate)}–{fmtBR(preview.endDate)}) e <strong>não serão importados</strong>
                      {outsidePeriod.outsideDates.length <= 4
                        ? `: ${outsidePeriod.outsideDates.map(fmtBR).join(', ')}`
                        : ''}.
                    </span>
                  </div>
                )}
              </div>
              {(preview.requiresCoverageConfirmation || outsidePeriod.outsideDayCount > 0) && (
                <div className="space-y-3 rounded-md border border-primary/30 bg-primary/5 p-3">
                  <div>
                    <p className="text-sm font-semibold">Confirme o período coberto pela exportação</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Declare a quinzena ou o mês que a folha vai fechar (ex.: 01–15). Batidas fora desse intervalo
                      ficam de fora do save — inclusive domingos e feriados dentro do intervalo contam na cobertura.
                    </p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="import-coverage-start">Início exportado</Label>
                      <Input
                        id="import-coverage-start"
                        type="date"
                        max={todayStr}
                        value={preview.startDate}
                        onChange={event => setPreview(current => current ? {
                          ...current,
                          startDate: event.target.value,
                          batchId: createTimesheetImportBatchId(event.target.value, current.endDate),
                          coverageConfirmed: false,
                        } : current)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="import-coverage-end">Fim exportado</Label>
                      <Input
                        id="import-coverage-end"
                        type="date"
                        max={todayStr}
                        value={preview.endDate}
                        onChange={event => setPreview(current => current ? {
                          ...current,
                          endDate: event.target.value,
                          batchId: createTimesheetImportBatchId(current.startDate, event.target.value),
                          coverageConfirmed: false,
                        } : current)}
                      />
                    </div>
                  </div>
                  {coverageRangeInvalid && (
                    <p role="alert" className="text-xs font-medium text-destructive">
                      Informe um período válido (início ≤ fim) que não termine no futuro.
                    </p>
                  )}
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const selectedEnd = filterEndDate > todayStr ? todayStr : filterEndDate;
                        setPreview(current => current ? {
                          ...current,
                          startDate: filterStartDate,
                          endDate: selectedEnd,
                          batchId: createTimesheetImportBatchId(filterStartDate, selectedEnd),
                          coverageConfirmed: false,
                        } : current);
                      }}
                    >
                      Usar período selecionado na tela
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={coverageRangeInvalid}
                      onClick={() => setPreview(current => current ? { ...current, coverageConfirmed: true } : current)}
                    >
                      {preview.coverageConfirmed ? 'Período confirmado' : 'Confirmar período coberto'}
                    </Button>
                  </div>
                </div>
              )}
              <div className="space-y-2 rounded-md border border-border bg-muted/20 p-3">
                <div>
                  <p className="text-sm font-semibold">Quem foi incluído nesta exportação?</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Esta declaração define se a ausência de uma pessoa no arquivo pode ser avaliada como falta. Escolha conforme o filtro usado no relógio.
                  </p>
                </div>
                <Select
                  value={preview.coverageScope || undefined}
                  onValueChange={value => setPreview(current => current ? {
                    ...current,
                    coverageScope: value as TimesheetCoverageScope,
                    coverageAutoDetected: current.coverageAutoDetected && value === 'all_employees',
                  } : current)}
                >
                  <SelectTrigger aria-label="Escopo da exportação do ponto">
                    <SelectValue placeholder="Selecione o escopo da exportação" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all_employees">Todo o quadro de funcionários</SelectItem>
                    <SelectItem value="listed_employees">Somente funcionários selecionados</SelectItem>
                  </SelectContent>
                </Select>
                {preview.coverageScope === 'all_employees' && (
                  <p className="text-xs text-muted-foreground">
                    Quem for vigente no período e não aparecer no arquivo conta como falta/ausência na folha — o save não é bloqueado por matrícula faltante.
                  </p>
                )}
                {preview.coverageAutoDetected && preview.coverageScope === 'all_employees' && (
                  <p className="text-xs text-muted-foreground">
                    O arquivo traz as matrículas do quadro ativo, então “Todo o quadro de funcionários” já veio selecionado.
                    Isso fecha a cobertura global do período na folha.
                  </p>
                )}
                {preview.coverageScope === 'listed_employees' && (
                  <p className="text-xs font-medium text-warning">
                    Arquivo filtrado: as batidas serão importadas, mas ele não fecha a cobertura global nem cria faltas para quem ficou fora da exportação.
                    Trocar para esta opção não avança a cobertura global da folha — os dias posteriores continuam sem cobertura até uma importação de quadro completo.
                  </p>
                )}
              </div>
              {(() => {
                const punchLoss = detectTimesheetImportPunchLoss(
                  preview.employees.flatMap(employee => employee.records.map(record => ({
                    employeeExternalId: employee.externalId,
                    recordDate: record.dateStr || '',
                    punches: record.punches,
                  }))),
                  previewPeriodRecords.map(record => ({
                    employeeExternalId: record.employee_external_id || '',
                    recordDate: record.record_date,
                    punches: Array.isArray(record.punches) ? record.punches.map(String) : [],
                  })),
                );
                if (punchLoss.lostPunchCount === 0) return null;
                return (
                  <div className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-3">
                    <p className="text-sm font-semibold text-foreground">Este arquivo tem menos batidas do que o já gravado</p>
                    <p className="text-xs text-muted-foreground">
                      A importação substitui as batidas brutas do dia. Um RelatórioPresença (resumo) pode apagar
                      marcações que um RegistroPresença mais completo já tinha gravado.
                      Foram encontradas {punchLoss.lostPunchCount} batida(s) a menos em {punchLoss.days.length} dia(s).
                    </p>
                    <ul className="max-h-28 overflow-y-auto text-xs text-muted-foreground">
                      {punchLoss.days.slice(0, 8).map(day => (
                        <li key={`${day.employeeExternalId}-${day.recordDate}`}>
                          Matr. {day.employeeExternalId} em {day.recordDate.split('-').reverse().join('/')}:
                          gravado {day.storedCount}, arquivo {day.incomingCount}
                          {day.missingPunches.length ? ` (faltam ${day.missingPunches.join(', ')})` : ''}
                        </li>
                      ))}
                    </ul>
                    <label className="flex items-start gap-2 text-xs font-medium text-foreground">
                      <Checkbox
                        checked={preview.punchLossConfirmed}
                        onCheckedChange={checked => setPreview(current => current ? {
                          ...current,
                          punchLossConfirmed: checked === true,
                        } : current)}
                        aria-label="Confirmar importação com menos batidas do que o já gravado"
                      />
                      Confirmo importar mesmo com menos batidas do que o já gravado neste período.
                    </label>
                  </div>
                );
              })()}
              {/* R11 (audit): badges substituem texto inline pra dar peso visual
                  igual aos status de importações concluídas (ImportHistoryPanel).
                  Verde = OK, âmbar = pede ação, neutro = informativo. */}
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant="outline" className="gap-1.5 font-normal">
                  <span className="text-muted-foreground">Funcionários</span>
                  <span className="font-semibold tabular-nums">{preview.employees.length}</span>
                </Badge>
                <Badge className="gap-1.5 bg-green-500/10 text-green-700 dark:text-green-400 border-green-500/20 font-normal">
                  <CheckCircle2 className="h-3 w-3" />
                  <span>Vinculados</span>
                  <span className="font-semibold tabular-nums">{matchedCount}</span>
                </Badge>
                {unmatchedEmps.length > 0 && (
                  <Badge className="gap-1.5 bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20 font-normal">
                    <AlertTriangle className="h-3 w-3" />
                    <span>Não vinculados</span>
                    <span className="font-semibold tabular-nums">{unmatchedEmps.length}</span>
                  </Badge>
                )}
                <Badge variant="outline" className="gap-1.5 font-normal">
                  <span className="text-muted-foreground">Registros</span>
                  <span className="font-semibold tabular-nums">{totalRecords.toLocaleString('pt-BR')}</span>
                </Badge>
                {preservedInvalidCount > 0 && (
                  <Badge className="gap-1.5 bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20 font-normal">
                    <AlertTriangle className="h-3 w-3" />
                    <span>Inválidos preservados no protocolo</span>
                    <span className="font-semibold tabular-nums">{preservedInvalidCount.toLocaleString('pt-BR')}</span>
                  </Badge>
                )}
              </div>

              {unmatchedEmps.length > 0 && (
                <div className="border rounded-lg overflow-hidden">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="text-xs">Nome no Arquivo (sem vínculo)</TableHead>
                        <TableHead className="text-xs">Motivo</TableHead>
                        <TableHead className="text-xs">Ação</TableHead>
                        <TableHead className="text-xs text-right">Dias</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {unmatchedEmps.map(({ employee, unresolvedRecords }) => {
                        const sampleDate = unresolvedRecords[0]?.dateStr
                          || resolveTimesheetRecordDate(
                            unresolvedRecords[0]?.day,
                            preview.startDate,
                            preview.endDate,
                          );
                        const failure = explainEmployeeMatchFailure(
                          employees,
                          employee.name,
                          employee.externalId,
                          { recordDate: sampleDate, allowNameFallback: false },
                        );
                        const editId = failure?.employeeId || failure?.candidates?.[0]?.id;
                        const pessoasHref = editId
                          ? pessoasEditHref(editId)
                          : pessoasNewHref({
                            externalId: employee.externalId,
                            name: employee.name,
                          });
                        return (
                          <TableRow key={employee.externalId || employee.name}>
                            <TableCell className="text-sm py-1.5">
                              {employee.name}
                              {employee.externalId && <span className="text-muted-foreground ml-1 text-xs">(ID: {employee.externalId})</span>}
                            </TableCell>
                            <TableCell className="py-1.5 text-xs text-muted-foreground max-w-md">
                              {failure?.message || 'Será preservado em quarentena e não entrará na folha.'}
                            </TableCell>
                            <TableCell className="py-1.5">
                              <Button asChild size="sm" variant="outline" className="h-7 text-xs">
                                <Link to={pessoasHref}>
                                  {editId ? 'Abrir cadastro' : 'Cadastrar em Pessoas'}
                                </Link>
                              </Button>
                            </TableCell>
                            <TableCell className="text-right font-mono text-sm py-1.5">{unresolvedRecords.length}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}

              {unmatchedEmps.length === 0 && (
                <p className="text-sm text-green-600 flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4" />
                  Todas as matrículas preenchidas têm vínculo válido nas respectivas datas.
                </p>
              )}

              {unmatchedEmps.length > 0 && (
                <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
                  As linhas válidas serão importadas; {unmatchedRecordCount} linha(s) sem vínculo ficarão em quarentena para correção.
                </p>
              )}

              {invalidIdentityRecordCount > 0 && (
                <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
                  {invalidIdentityRecordCount} dia(s) com batidas sem matrícula serão preservados no arquivo e contabilizados como inválidos no protocolo. Eles não entram na folha nem na quarentena vinculável.
                </p>
              )}

              <p className="text-xs text-muted-foreground">
                💡 Funcionários vinculados terão salário e dados usados automaticamente nos cálculos de horas extras.
              </p>
              <div className="flex gap-2 justify-end">
                <Button size="sm" variant="outline" onClick={() => setPreview(null)}>Cancelar</Button>
                <Button
                  size="sm"
                  onClick={handleImport}
                  disabled={importRecords.isPending || importableRecordCount === 0 || coverageRangeInvalid
                    || !preview.coverageScope
                    || (preview.requiresCoverageConfirmation && !preview.coverageConfirmed)
                    || (detectTimesheetImportPunchLoss(
                      preview.employees.flatMap(employee => employee.records.map(record => ({
                        employeeExternalId: employee.externalId,
                        recordDate: record.dateStr || '',
                        punches: record.punches,
                      }))),
                      previewPeriodRecords.map(record => ({
                        employeeExternalId: record.employee_external_id || '',
                        recordDate: record.record_date,
                        punches: Array.isArray(record.punches) ? record.punches.map(String) : [],
                      })),
                    ).lostPunchCount > 0 && !preview.punchLossConfirmed)}
                  className="gap-1.5"
                  title={!preview.coverageScope
                    ? 'Selecione se o arquivo traz o quadro todo ou só alguns funcionários'
                    : (preview.requiresCoverageConfirmation && !preview.coverageConfirmed
                      ? 'Confirme o período coberto pela exportação'
                      : undefined)}
                >
                  {importRecords.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                  {importableRecordCount === 0
                    ? 'Sem matrícula válida para importar'
                    : !preview.coverageScope
                    ? 'Selecione o escopo da exportação'
                    : unmatchedRecordCount >= importableRecordCount
                    ? `Arquivar ${unmatchedRecordCount} em quarentena`
                    : unmatchedRecordCount > 0
                    ? `Importar ${importableRecordCount - unmatchedRecordCount} válido(s) · ${unmatchedRecordCount} em quarentena`
                    : `Confirmar Importação (${importableRecordCount} registros)`}
                </Button>
              </div>
            </CardContent>
          </Card>
        );
      })()}

      {/* Filters */}
      <Panel
        eyebrow="CONFERÊNCIA"
        title="Avaliação pela base do sistema"
        subtitle={fullDateRange
          ? `Batidas disponíveis de ${fullDateRange.startDate.split('-').reverse().join('/')} a ${fullDateRange.endDate.split('-').reverse().join('/')} · ${fullDateRange.totalRecords.toLocaleString('pt-BR')} registros. Funcionários, escalas e lacunas vêm do cadastro interno.`
          : 'Escolha o período. O arquivo apenas alimenta as batidas; a avaliação usa o cadastro e o calendário do sistema.'}
      >
        <div className="space-y-3">
          <PeriodRangeFilter
            value={{ from: filterStartDate, to: filterEndDate }}
            onChange={handleRangeChange}
            label="Período das batidas"
          />
          <div className="flex flex-wrap gap-2 sm:justify-end">
            {fullDateRange && (
              <Button
                variant="secondary"
                size="sm"
                className="h-10 flex-1 gap-1.5 sm:flex-none"
                onClick={() => {
                  setFilterStartDate(fullDateRange.startDate);
                  setFilterEndDate(fullDateRange.endDate);
                }}
              >
                <Calendar className="h-3.5 w-3.5" />
                Todo o histórico
              </Button>
            )}

            {(filterStartDate !== monthStart || filterEndDate !== monthEnd) && (
              <Button 
                variant="ghost" 
                size="sm" 
                className="h-10 px-3 text-muted-foreground hover:text-foreground"
                onClick={() => {
                  setFilterStartDate(monthStart);
                  setFilterEndDate(monthEnd);
                }}
              >
                Voltar ao mês atual
              </Button>
            )}
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ['Funcionários avaliados', systemAssessment.employeeCount, 'Cadastro vigente no período'],
              ['Com batidas', systemAssessment.employeesWithPunches, 'Em qualquer dia coberto'],
              ['Sem batida no período', systemAssessment.employeesWithoutPunches, 'Não depende de linha no arquivo'],
              ['Dias para avaliar', systemAssessment.missingDayCount, 'Já desconta feriado, folga e ausência'],
            ].map(([label, value, hint]) => (
              <div key={String(label)} className="rounded-md border border-border/70 bg-muted/20 p-3">
                <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{label}</p>
                <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
                <p className="text-[11px] text-muted-foreground">{hint}</p>
              </div>
            ))}
          </div>

          {employeesWithGaps.length > 0 && (
            <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                    {employeesWithGaps.length} funcionário{employeesWithGaps.length === 1 ? '' : 's'} com dia coberto sem batida
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Lacunas calculadas pelo sistema; não é necessário editar o arquivo original.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setRhSearchParams(params => {
                    const next = new URLSearchParams(params);
                    next.set('subtab', 'manual');
                    return next;
                  }, { replace: true })}
                >
                  Corrigir na grade
                </Button>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {employeesWithGaps.slice(0, 10).map(item => (
                  <Badge key={item.employee.id} variant="outline" className="bg-background font-normal">
                    {item.employee.name} · {item.missingDates.length} dia{item.missingDates.length === 1 ? '' : 's'}
                  </Badge>
                ))}
                {employeesWithGaps.length > 10 && (
                  <Badge variant="secondary">+{employeesWithGaps.length - 10}</Badge>
                )}
              </div>
            </div>
          )}

          {systemAssessment.unmatchedRecordCount > 0 && (
            <p className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5" />
              {systemAssessment.unmatchedRecordCount} registro{systemAssessment.unmatchedRecordCount === 1 ? '' : 's'} sem vínculo com funcionário cadastrado. Confira a matrícula no cadastro de Pessoas.
            </p>
          )}
        </div>

        {employeeNames.length > 0 && (
          <div className="-mx-4 -mb-4 mt-4 flex flex-col gap-3 border-t border-border bg-muted/20 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <div>
                <p className="text-sm font-medium">
                  {employeeNames.length} funcionário{employeeNames.length === 1 ? '' : 's'} do cadastro no período
                </p>
                <p className="text-xs text-muted-foreground">
                  O filtro já combina todos os uploads e lançamentos manuais salvos no sistema.
                </p>
              </div>
            </div>
            <Button
              size="sm" variant="outline" className="w-full shrink-0 gap-1.5 sm:w-auto"
              onClick={() => setRhSearchParams(p => { const n = new URLSearchParams(p); n.set('tab', 'folha'); return n; }, { replace: true })}
            >
              <FileText className="h-3.5 w-3.5" /> Abrir folha
            </Button>
          </div>
        )}
      </Panel>

      {/* Resumo/financeiro/registro-diário por funcionário REMOVIDOS do Ponto
          (2026-06-20): tudo isso é visualização e vive no RH → Relatórios (Horas,
          Pagamento, Espelho, Calendário). O Ponto é SÓ ENTRADA. */}

      {!isLoading && records.length === 0 && !preview && (
        <Panel flush>
          <EmptyState
            icon={FileSpreadsheet}
            title="Nenhuma batida salva neste período"
            description="Importe o arquivo do relógio ou use Corrigir para lançar diretamente no sistema. O cadastro de funcionários permanece sendo a base da avaliação."
          />
        </Panel>
      )}

      {/* Individual employee report dialog */}
      <Dialog open={reportDialogOpen} onOpenChange={setReportDialogOpen}>
        <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Users2 className="h-5 w-5" />
              Resumo Individual — {selectedEmployee}
            </DialogTitle>
            <DialogDescription>Horas trabalhadas, esperadas e déficit do funcionário no período.</DialogDescription>
          </DialogHeader>

          {selectedEmployee && selectedEmployee !== '__all__' && summaries.length > 0 && (() => {
            // Ponto é SÓ ENTRADA: este diálogo mostra apenas HORAS (trabalhadas/
            // esperadas/faltas/déficit). Os valores em R$ (HE, descontos, líquido)
            // vivem na aba FOLHA — não duplicar pagamento aqui (2026-06-28).
            return (
              <div className="space-y-5 mt-2">
                {/* Summary cards */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <Card><CardContent className="p-3 text-center">
                    <p className="text-xs text-muted-foreground uppercase">Trabalhadas</p>
                    <p className="text-lg font-bold font-mono">{minutesToDisplay(totalWorked)}</p>
                  </CardContent></Card>
                  <Card><CardContent className="p-3 text-center">
                    <p className="text-xs text-muted-foreground uppercase">Esperadas</p>
                    <p className="text-lg font-bold font-mono">{minutesToDisplay(totalExpected)}</p>
                  </CardContent></Card>
                  <Card><CardContent className="p-3 text-center">
                    <p className="text-xs text-muted-foreground uppercase">HE Líquida</p>
                    <p className="text-lg font-bold font-mono text-green-600">{minutesToDisplay(compensatedOvertime)}</p>
                  </CardContent></Card>
                  <Card><CardContent className="p-3 text-center">
                    <p className="text-xs text-muted-foreground uppercase">Faltas</p>
                    <p className="text-lg font-bold text-destructive">{absences}</p>
                  </CardContent></Card>
                </div>

                {/* Resumo Financeiro (valor/hora, HE em R$, descontos, líquido) REMOVIDO
                    daqui (2026-06-28): pagamento é SAÍDA, vive na aba Folha. O Ponto é
                    só entrada — este diálogo fica só com horas. */}

                {/* "Dias com Hora Extra" REMOVIDO (auditoria 2026-06-17): HE é do
                    PERÍODO, não diária — overtimeMinutes por dia é sempre 0. Ver
                    card "Hora Extra" (motor da folha). */}

                {/* Deficit days */}
                {deficitDays.length > 0 && (
                  <div>
                    <h4 className="text-sm font-semibold mb-2 flex items-center gap-1.5">
                      <AlertTriangle className="h-4 w-4 text-amber-500" /> Dias com Déficit de Horas ({deficitDays.length})
                    </h4>
                    <div className="rounded-lg border overflow-hidden">
                      <Table>
                        <TableHeader><TableRow className="bg-amber-500/5">
                          <TableHead>Data</TableHead><TableHead>Dia</TableHead><TableHead>Batidas</TableHead>
                          <TableHead className="text-right">Trabalhado</TableHead><TableHead className="text-right">Esperado</TableHead>
                          <TableHead className="text-right">Déficit</TableHead>
                        </TableRow></TableHeader>
                        <TableBody>
                          {deficitDays.map(d => (
                            <TableRow key={d.date}>
                              <TableCell className="font-mono text-sm">{new Date(d.date + 'T12:00:00').toLocaleDateString('pt-BR')}</TableCell>
                              <TableCell className="text-xs">{DAYS_PT[d.dayOfWeek]}</TableCell>
                              <TableCell><div className="flex flex-wrap gap-1">{d.punches.map((p, i) => <Badge key={i} variant="outline" className="text-xs font-mono">{p}</Badge>)}</div></TableCell>
                              <TableCell className="text-right font-mono text-sm">{d.workedFormatted}</TableCell>
                              <TableCell className="text-right font-mono text-sm text-muted-foreground">{minutesToDisplay(d.expectedMinutes)}</TableCell>
                              <TableCell className="text-right font-mono text-sm font-medium text-destructive">{minutesToDisplay(d.expectedMinutes - d.workedMinutes)}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                )}

                {/* Absent days */}
                {absentDays.length > 0 && (
                  <div>
                    <h4 className="text-sm font-semibold mb-2 flex items-center gap-1.5">
                      <XCircle className="h-4 w-4 text-destructive" /> Faltas ({absentDays.length})
                    </h4>
                    <div className="rounded-lg border overflow-hidden">
                      <Table>
                        <TableHeader><TableRow className="bg-destructive/5">
                          <TableHead>Data</TableHead><TableHead>Dia</TableHead>
                          <TableHead className="text-right">Horas Devidas</TableHead>
                        </TableRow></TableHeader>
                        <TableBody>
                          {absentDays.map(d => (
                            <TableRow key={d.date}>
                              <TableCell className="font-mono text-sm">{new Date(d.date + 'T12:00:00').toLocaleDateString('pt-BR')}</TableCell>
                              <TableCell className="text-xs">{DAYS_PT[d.dayOfWeek]}</TableCell>
                              <TableCell className="text-right font-mono text-sm text-destructive">{minutesToDisplay(d.expectedMinutes)}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                )}

                {/* Impressão/PDF migrou para RH → Relatórios (visão Horas/Pagamento
                    por funcionário). Este diálogo é só a revisão rápida na tela. */}
                <div className="flex justify-end pt-2 border-t">
                  <Button
                    size="sm" variant="outline" className="gap-1.5"
                    onClick={() => { setReportDialogOpen(false); setRhSearchParams(p => { const n = new URLSearchParams(p); n.set('tab', 'relatorios'); return n; }, { replace: true }); }}
                  >
                    <FileText className="h-3.5 w-3.5" /> Imprimir em Relatórios
                  </Button>
                </div>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Main Page ──────────────────────────────────────────
export default function Timesheet() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { value: activeTab, setValue: setActiveTab } = useUrlTabState({
    values: ['records', 'corrigir', 'arquivos', 'config'] as const,
    defaultValue: 'records',
    param: 'subtab',
    clearOnChange: ['correction'],
    aliases: {
      overview: 'records',
      late: 'corrigir',
      occurrences: 'corrigir',
      pending: 'corrigir',
      pendencias: 'corrigir',
      manual: 'corrigir',
      ausencias: 'corrigir',
      reports: 'records',
      overtime: 'records',
      calendario: 'records',
      history: 'arquivos',
      schedule: 'config',
      holidays: 'config',
    },
  });

  // Legado: param ?correction= das ferramentas antigas — remove da URL.
  useEffect(() => {
    if (!searchParams.has('correction')) return;
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.delete('correction');
      return next;
    }, { replace: true });
  }, [searchParams, setSearchParams]);

  const { total: pendingTotal, overdueTotal } = usePendingTotal(30);
  const sections = [
    {
      value: 'records',
      label: 'Importar',
      description: 'Leia as batidas do relógio.',
      icon: FileSpreadsheet,
      step: '1',
    },
    {
      value: 'corrigir',
      label: 'Corrigir',
      description: 'Pendências e ajustes manuais do período.',
      icon: ClipboardEdit,
      step: '2',
    },
    {
      value: 'arquivos',
      label: 'Arquivo original',
      description: 'Baixe o TXT/XLS do relógio.',
      icon: ArchiveBox,
      step: undefined,
    },
    {
      value: 'config',
      label: 'Ajustes',
      description: 'Feriados e pontes da fábrica.',
      icon: Settings2,
      step: undefined,
    },
  ] as const;
  const processSections = sections.filter(section => section.step);
  const supportSections = sections.filter(section => !section.step);
  return (
    <div className="space-y-4 page-enter">
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <div className="rounded-xl border border-border/70 bg-card p-2 shadow-sm">
          <div className="flex flex-col gap-2 xl:flex-row xl:items-center">
            <div className="flex min-w-[132px] items-center gap-2 px-2 py-1">
              <AlarmClock className="h-4 w-4 text-primary" />
              <div>
                <span className="eyebrow block text-[9px]">Fluxo do ponto</span>
                <span className="block text-[10px] text-muted-foreground">Importar → Corrigir</span>
              </div>
            </div>
            <TabsList
              indicator="none"
              className="grid h-auto min-w-0 flex-1 grid-cols-2 gap-1 border-0 bg-muted/35 p-1"
              aria-label="Etapas do controle de ponto"
            >
              {processSections.map(section => (
              <TabsTrigger
                key={section.value}
                value={section.value}
                className={cn(
                  'group relative min-h-10 min-w-0 justify-center gap-2 rounded-md border-0 border-b-0 px-2 py-2 font-sans text-xs font-semibold normal-case tracking-normal transition-colors',
                  'data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm',
                )}
              >
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border bg-background text-[10px] font-bold text-muted-foreground group-data-[state=active]:border-primary group-data-[state=active]:bg-primary group-data-[state=active]:text-primary-foreground">
                  {section.step}
                </span>
                <span className="truncate">{section.label}</span>
                {section.value === 'corrigir' && pendingTotal > 0 && (
                  <>
                    <span
                      className={cn('h-2 w-2 shrink-0 rounded-full sm:hidden', overdueTotal > 0 ? 'bg-destructive' : 'bg-amber-500')}
                      title={`${pendingTotal} pendências de ponto`}
                    />
                    <span className="sr-only">{pendingTotal} pendências de ponto</span>
                    <Badge
                      variant="outline"
                      aria-hidden="true"
                      className={cn(
                        'hidden h-5 shrink-0 px-1.5 text-[10px] tabular-nums sm:inline-flex',
                        overdueTotal > 0
                          ? 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-400'
                          : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
                      )}
                      title={`${pendingTotal} pendências de ponto`}
                    >
                      {pendingTotal}
                    </Badge>
                  </>
                )}
              </TabsTrigger>
            ))}
            </TabsList>
            <TabsList
              indicator="none"
              className="grid h-auto grid-cols-3 gap-1 border-0 bg-transparent p-0 xl:w-auto"
              aria-label="Ferramentas do controle de ponto"
            >
              {supportSections.map(section => (
                <TabsTrigger
                  key={section.value}
                  value={section.value}
                  className="min-h-10 gap-2 rounded-md border border-transparent border-b-0 px-3 py-2 font-sans text-xs font-semibold normal-case tracking-normal text-muted-foreground data-[state=active]:border-border data-[state=active]:bg-muted data-[state=active]:text-foreground"
                >
                  <section.icon className="h-4 w-4" />
                  {section.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
        </div>

        <TabsContent value="records"><TimesheetRecordsTab /></TabsContent>
        <TabsContent value="corrigir"><AdjustmentWorkspace /></TabsContent>
        <TabsContent value="arquivos"><ImportHistoryPanel /></TabsContent>
        <TabsContent value="config" className="space-y-6">
          <HolidaysTab />
          <Separator />
          <WorkdaySwapsTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
