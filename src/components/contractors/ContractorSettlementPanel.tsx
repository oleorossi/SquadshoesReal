/**
 * Fechamento do prestador (E2) — substitui a planilha "Prestadores de Serviço".
 *
 * Escolhe o prestador, anda pelo período dele (semanal/quinzenal/mensal),
 * mostra o extrato do que ainda não foi fechado (inclui pendência anterior),
 * desconta toda perda (serviço + material, regra do prestador), aceita
 * adiantamento/acréscimo e fecha: gera UM título em Contas a Pagar e o recibo.
 * ?previa=1 mostra um exemplo e não grava nada.
 */
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  CaretLeft,
  CaretRight,
  CircleNotch as Loader2,
  FilePdf,
  Gear,
  Plus,
  Receipt,
  Trash,
  XCircle,
} from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useContractors } from '@/hooks/useContractors';
import { useCurrentUserRoles } from '@/hooks/useUserManagement';
import {
  fetchContractorSettlement,
  useCancelSettlement,
  useCloseSettlement,
  useContractorSettlements,
  useSetSettlementRules,
  useSettlementPreview,
  type ContractorSettlementRow,
} from '@/hooks/useContractorSettlements';
import {
  SETTLEMENT_LINE_LABEL,
  SETTLEMENT_PERIOD_LABEL,
  SETTLEMENT_STATUS_LABEL,
  applyMaterialOverrides,
  defaultSettlementDueDate,
  formatPeriodLabel,
  previewSampleSettlement,
  settlementDisplayStatus,
  settlementPeriodFor,
  shiftSettlementPeriod,
  summarizeSettlement,
  validateSettlement,
  type SettlementAdjustment,
  type SettlementPeriodKind,
} from '@/lib/contractorSettlement';
import { printContractorSettlementReceipt } from '@/lib/printContractorSettlementReceipt';
import { formatCurrency, cn } from '@/lib/utils';
import { formatDateBR } from '@/lib/dateOnly';

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const STATUS_VARIANT: Record<string, 'success-soft' | 'warning-soft' | 'destructive-soft' | 'outline'> = {
  pago: 'success-soft',
  pago_parcial: 'warning-soft',
  fechado: 'warning-soft',
  cancelado: 'destructive-soft',
  sem_titulo: 'outline',
};

const PREVIA_HISTORICO: ContractorSettlementRow[] = [{
  id: 'previa-fp', settlement_number: 'FP-00001', contractor_id: 'previa', contractor_name: 'Patricia (exemplo)',
  period_kind: 'semanal', period_start: '2026-11-16', period_end: '2026-11-22', good_pairs: 360, lost_pairs: 0,
  gross_amount: 540, loss_discount: 0, reversal_amount: 0, adjustments_amount: 0, net_amount: 540,
  due_date: '2026-11-29', status: 'fechado', closed_at: '2026-11-23T10:00:00-03:00', cancel_reason: null,
  accounts_payable_id: 'x', payable_status: 'paid', amount_paid: 540, payment_date: '2026-11-30',
}];

export function ContractorSettlementPanel() {
  const [params] = useSearchParams();
  const previa = params.get('previa') === '1';
  const { data: roles = [], isLoading: rolesLoading } = useCurrentUserRoles();
  const canManage = previa || roles.some((r) => r.role === 'admin' || r.role === 'gerente');
  const { data: contractors = [] } = useContractors();

  const options = useMemo(() => {
    if (previa) return [{ id: 'previa', label: 'Patricia (exemplo)', period: 'semanal' as SettlementPeriodKind, days: 7 }];
    return contractors
      .filter((c) => c.active && (c.payment_days ?? 0) < 999)
      .map((c) => ({
        id: c.id,
        label: c.trade_name || c.name,
        period: (c.payment_period || 'mensal') as SettlementPeriodKind,
        days: c.payment_days ?? 0,
      }))
      .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
  }, [contractors, previa]);

  const [contractorId, setContractorId] = useState<string | null>(null);
  useEffect(() => {
    if (!contractorId && options.length) setContractorId(options[0].id);
  }, [options, contractorId]);
  const selected = options.find((o) => o.id === contractorId) ?? null;
  const kind: SettlementPeriodKind = selected?.period ?? 'mensal';

  const [refDate, setRefDate] = useState<string>(previa ? '2026-11-26' : todayIso());
  const period = settlementPeriodFor(kind, refDate);

  const previewQ = useSettlementPreview(contractorId, period.start, period.end, canManage && !previa);
  const preview = previa ? previewSampleSettlement() : previewQ.data;
  const historyQ = useContractorSettlements(contractorId, canManage && !previa && !!contractorId);
  const history = previa ? PREVIA_HISTORICO : historyQ.data ?? [];

  const [adjustments, setAdjustments] = useState<SettlementAdjustment[]>([]);
  const [overrides, setOverrides] = useState<Record<string, number>>({});
  const [dueDate, setDueDate] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<ContractorSettlementRow | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  // Troca de prestador/período zera o rascunho.
  useEffect(() => {
    setAdjustments([]);
    setOverrides({});
    setNotes('');
    setDueDate(defaultSettlementDueDate(period.end, selected?.days));
  }, [contractorId, period.start, period.end, selected?.days]);

  const lines = useMemo(() => applyMaterialOverrides(preview?.lines ?? [], overrides), [preview, overrides]);
  const totals = summarizeSettlement(lines, adjustments);
  const validation = validateSettlement(lines, adjustments);

  const close = useCloseSettlement();
  const cancel = useCancelSettlement();
  const setRules = useSetSettlementRules();

  if (!previa && rolesLoading) {
    return <p className="text-sm text-muted-foreground">Carregando permissões…</p>;
  }
  if (!canManage) {
    return (
      <div className="rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">
        O fechamento do prestador é só para administrador ou gerente.
      </div>
    );
  }

  const doClose = () => {
    if (!contractorId) return;
    if (previa) {
      toast.info('Prévia: nada foi gravado. No sistema real isso gera o título em Contas a Pagar e o recibo.');
      setConfirmOpen(false);
      return;
    }
    close.mutate({
      contractorId,
      start: period.start,
      end: period.end,
      adjustments,
      materialOverrides: overrides,
      dueDate: dueDate || null,
      notes: notes.trim() || null,
      expectedNet: totals.net,
    }, { onSuccess: () => setConfirmOpen(false) });
  };

  const openReceipt = async (row: ContractorSettlementRow) => {
    try {
      if (previa) {
        const p = previewSampleSettlement();
        printContractorSettlementReceipt({
          settlementNumber: row.settlement_number, contractorName: row.contractor_name,
          document: '529.982.247-25', personType: 'pf', pixKey: 'pix-exemplo@exemplo.com',
          periodStart: row.period_start, periodEnd: row.period_end, dueDate: row.due_date,
          paymentDate: row.payment_date, goodPairs: row.good_pairs, lostPairs: row.lost_pairs,
          gross: row.gross_amount, lossDiscount: row.loss_discount, reversal: row.reversal_amount,
          adjustments: row.adjustments_amount, net: row.net_amount,
          lines: [0, 1, 2].map((i) => ({ ...p.lines[0], source_id: `ex-${i}`, os_number: `OS-EX0${i + 1}`, line_date: `2026-11-${17 + i * 2}`, previous_period: false })),
        });
        return;
      }
      const d = await fetchContractorSettlement(row.id);
      printContractorSettlementReceipt({
        settlementNumber: d.settlement_number,
        contractorName: d.contractor.trade_name || d.contractor.name,
        document: d.contractor.cnpj_cpf,
        personType: d.contractor.person_type ?? null,
        pixKey: d.contractor.pix_key ?? null,
        city: d.contractor.city || undefined,
        periodStart: d.period_start, periodEnd: d.period_end, dueDate: d.due_date,
        paymentDate: d.payable?.payment_date ?? null,
        goodPairs: Number(d.good_pairs), lostPairs: Number(d.lost_pairs),
        gross: Number(d.gross_amount), lossDiscount: Number(d.loss_discount),
        reversal: Number(d.reversal_amount), adjustments: Number(d.adjustments_amount),
        net: Number(d.net_amount), lines: d.lines,
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não abriu o recibo.');
    }
  };

  const doCancel = () => {
    if (!cancelTarget) return;
    if (previa) {
      toast.info('Prévia: nada foi cancelado.');
      setCancelTarget(null);
      return;
    }
    cancel.mutate({ id: cancelTarget.id, reason: cancelReason.trim() }, {
      onSuccess: () => { setCancelTarget(null); setCancelReason(''); },
    });
  };

  const rules = preview?.contractor;

  return (
    <div className="space-y-4" data-fechamento-prestador>
      {previa && (
        <div className="rounded-md border border-dashed border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          PRÉVIA · dados de exemplo (números da planilha de novembro) · nada é gravado
        </div>
      )}

      {/* Prestador + período */}
      <div className="flex flex-col gap-3 rounded-md border border-border bg-card p-3 md:flex-row md:items-end">
        <div className="min-w-0 flex-1 space-y-1">
          <Label className="text-xs text-muted-foreground">Prestador</Label>
          <Select value={contractorId ?? ''} onValueChange={(v) => setContractorId(v)}>
            <SelectTrigger className="h-11 md:h-9"><SelectValue placeholder="Escolha o prestador" /></SelectTrigger>
            <SelectContent>
              {options.map((o) => <SelectItem key={o.id} value={o.id}>{o.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">Período · {SETTLEMENT_PERIOD_LABEL[kind]}</Label>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" className="h-11 w-11 md:h-9 md:w-9" aria-label="Período anterior"
              onClick={() => setRefDate(shiftSettlementPeriod(kind, refDate, -1).start)}>
              <CaretLeft size={16} />
            </Button>
            <div className="min-w-[11.5rem] rounded-md border border-border px-3 py-2 text-center text-sm font-semibold tabular-nums">
              {formatPeriodLabel(period.start, period.end)}
            </div>
            <Button variant="outline" size="icon" className="h-11 w-11 md:h-9 md:w-9" aria-label="Próximo período"
              onClick={() => setRefDate(shiftSettlementPeriod(kind, refDate, 1).start)}>
              <CaretRight size={16} />
            </Button>
          </div>
        </div>
        <Button variant="outline" className="h-11 md:h-9" onClick={() => setRulesOpen(true)} disabled={!rules}>
          <Gear size={16} className="mr-1" /> Regras do prestador
        </Button>
      </div>

      {!previa && previewQ.isLoading && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="animate-spin" size={16} /> Calculando o fechamento…</p>
      )}
      {!previa && previewQ.isError && (
        <p className="text-sm text-destructive">{(previewQ.error as Error)?.message ?? 'Não calculou o fechamento.'}</p>
      )}

      {preview && (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem] md:grid-cols-[minmax(0,1fr)_18rem]">
          {/* Extrato */}
          <section className="min-w-0 space-y-2 rounded-md border border-border bg-card p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-bold">Extrato a fechar · {preview.contractor.name}</h3>
              <span className="text-xs text-muted-foreground">
                {lines.length} linha(s){totals.previousCount ? ` · ${totals.previousCount} de período anterior` : ''}
              </span>
            </div>
            {lines.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Nada conferido e ainda não fechado até {formatDateBR(period.end)}.
              </p>
            ) : (
              <>
                {/* Celular e iPad: cartões */}
                <ul className="space-y-2 xl:hidden">
                  {lines.map((l, i) => (
                    <li key={`${l.line_kind}-${l.source_id ?? i}`} className="rounded-md border border-border p-2" data-linha={l.line_kind}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs text-muted-foreground">
                            {l.line_date ? formatDateBR(l.line_date) : ''} · {l.os_number}
                            {l.previous_period && <Badge variant="outline" className="ml-1">anterior</Badge>}
                          </div>
                          <div className="text-sm">{l.description}</div>
                        </div>
                        <div className={cn('shrink-0 text-right text-sm font-bold tabular-nums', l.amount < 0 && 'text-destructive')}>
                          {formatCurrency(l.amount)}
                        </div>
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        {SETTLEMENT_LINE_LABEL[l.line_kind]}
                        {l.line_kind === 'servico' && ` · ${l.quantity} × ${formatCurrency(l.unit_price)}`}
                        {l.line_kind === 'perda' && ` · ${l.quantity} × (${formatCurrency(l.unit_price)} serviço + material)`}
                      </div>
                      {l.line_kind === 'perda' && l.source_id && (
                        <MaterialInput value={l.material_per_pair} onChange={(v) => setOverrides((o) => ({ ...o, [l.source_id!]: v }))} />
                      )}
                    </li>
                  ))}
                </ul>
                {/* PC largo: tabela */}
                <div className="hidden overflow-x-auto xl:block">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-xs text-muted-foreground">
                        <th className="py-1 pr-2">Data</th><th className="pr-2">OS</th><th className="pr-2">Tipo</th>
                        <th className="pr-2">Descrição</th><th className="pr-2 text-right">Pares</th>
                        <th className="pr-2 text-right">R$/par</th><th className="text-right">Valor</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((l, i) => (
                        <tr key={`${l.line_kind}-${l.source_id ?? i}`} className="border-b border-border/60 align-top" data-linha={l.line_kind}>
                          <td className="py-1.5 pr-2 tabular-nums">{l.line_date ? formatDateBR(l.line_date) : ''}</td>
                          <td className="pr-2">{l.os_number}</td>
                          <td className="pr-2">
                            {SETTLEMENT_LINE_LABEL[l.line_kind]}
                            {l.previous_period && <Badge variant="outline" className="ml-1">anterior</Badge>}
                          </td>
                          <td className="pr-2">
                            {l.description}
                            {l.line_kind === 'perda' && l.source_id && (
                              <MaterialInput value={l.material_per_pair} onChange={(v) => setOverrides((o) => ({ ...o, [l.source_id!]: v }))} />
                            )}
                          </td>
                          <td className="pr-2 text-right tabular-nums">{l.quantity || ''}</td>
                          <td className="pr-2 text-right tabular-nums">{l.unit_price ? formatCurrency(l.unit_price) : ''}</td>
                          <td className={cn('text-right font-semibold tabular-nums', l.amount < 0 && 'text-destructive')}>{formatCurrency(l.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {preview.paid_outside.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {preview.paid_outside.length} título(s) deste prestador já foram pagos avulsos neste período e não entram no fechamento.
              </p>
            )}
          </section>

          {/* Resumo + fechar */}
          <aside className="space-y-3 rounded-md border border-border bg-card p-3" data-resumo-fechamento>
            <Resumo label="Pares bons" value={totals.goodPairs.toLocaleString('pt-BR')} />
            <Resumo label="Serviço (bruto)" value={formatCurrency(totals.gross)} />
            <Resumo label={`Perdas (${totals.lostPairs} pares · serviço + material)`} value={`− ${formatCurrency(totals.lossDiscount)}`} danger={totals.lossDiscount > 0} />
            {totals.reversal !== 0 && <Resumo label="Estornos" value={formatCurrency(totals.reversal)} danger />}

            <div className="space-y-2 border-t border-border pt-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase text-muted-foreground">Ajustes / adiantamentos</span>
                <Button variant="ghost" size="sm" className="h-8" onClick={() => setAdjustments((a) => [...a, { description: '', amount: 0 }])}>
                  <Plus size={14} className="mr-1" /> Ajuste
                </Button>
              </div>
              {adjustments.map((a, i) => (
                <div key={i} className="flex items-center gap-1" data-ajuste>
                  <Input className="h-10 min-w-0 flex-1" placeholder="Ex.: adiantamento 25/11" value={a.description}
                    onChange={(e) => setAdjustments((xs) => xs.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
                  <Input className="h-10 w-24 text-right" inputMode="decimal" placeholder="-50,00"
                    defaultValue={a.amount ? String(a.amount).replace('.', ',') : ''}
                    onChange={(e) => {
                      const v = Number(e.target.value.replace(/\./g, '').replace(',', '.'));
                      setAdjustments((xs) => xs.map((x, j) => (j === i ? { ...x, amount: Number.isFinite(v) ? v : 0 } : x)));
                    }} />
                  <Button variant="ghost" size="icon" className="h-10 w-10" aria-label="Remover ajuste"
                    onClick={() => setAdjustments((xs) => xs.filter((_, j) => j !== i))}>
                    <Trash size={14} />
                  </Button>
                </div>
              ))}
              {adjustments.length > 0 && (
                <p className="text-xs text-muted-foreground">Negativo desconta (adiantamento, vale). Positivo soma.</p>
              )}
            </div>

            <div className="flex items-baseline justify-between border-t border-border pt-2">
              <span className="text-sm font-bold">Líquido a pagar</span>
              <span className={cn('text-2xl font-extrabold tabular-nums', totals.net < 0 && 'text-destructive')} data-liquido>
                {formatCurrency(totals.net)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">Vencimento</Label>
                <Input type="date" className="h-10" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">Observação</Label>
                <Input className="h-10" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="opcional" />
              </div>
            </div>

            {!validation.ok && lines.length > 0 && (
              <ul className="space-y-0.5 text-xs text-destructive">{validation.errors.map((e) => <li key={e}>{e}</li>)}</ul>
            )}
            <Button className="h-12 w-full text-base" disabled={!validation.ok || close.isPending} onClick={() => setConfirmOpen(true)}>
              <Receipt size={18} className="mr-2" /> Fechar e gerar Contas a Pagar
            </Button>
            <p className="text-xs text-muted-foreground">
              Gera um título só, cancela os títulos avulsos de cada retorno e libera o recibo para assinar.
            </p>
          </aside>
        </div>
      )}

      {/* Histórico */}
      <section className="space-y-2 rounded-md border border-border bg-card p-3" data-historico-fechamentos>
        <h3 className="text-sm font-bold">Fechamentos deste prestador</h3>
        {history.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum fechamento ainda.</p>
        ) : (
          <ul className="divide-y divide-border">
            {history.map((h) => {
              const st = settlementDisplayStatus(h);
              const canCancel = h.status !== 'cancelado' && !(Number(h.amount_paid) > 0) && (h.payable_status ?? '') !== 'paid';
              return (
                <li key={h.id} className="flex flex-col gap-2 py-2 md:flex-row md:items-center md:justify-between">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold">
                      {h.settlement_number} · {formatPeriodLabel(h.period_start, h.period_end)}
                      <Badge variant={STATUS_VARIANT[st]} className="ml-2">{SETTLEMENT_STATUS_LABEL[st]}</Badge>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {h.good_pairs} pares · bruto {formatCurrency(h.gross_amount)} · descontos {formatCurrency(Number(h.loss_discount) - Number(h.reversal_amount) - Number(h.adjustments_amount))}
                      {' '}· líquido <b>{formatCurrency(h.net_amount)}</b> · vence {formatDateBR(h.due_date)}
                      {h.cancel_reason ? ` · cancelado: ${h.cancel_reason}` : ''}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" className="h-10 md:h-8" onClick={() => openReceipt(h)} disabled={h.status === 'cancelado'}>
                      <FilePdf size={16} className="mr-1" /> Recibo
                    </Button>
                    {canCancel && (
                      <Button variant="ghost" className="h-10 text-destructive md:h-8" onClick={() => { setCancelTarget(h); setCancelReason(''); }}>
                        <XCircle size={16} className="mr-1" /> Cancelar
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Fechar {formatPeriodLabel(period.start, period.end)}?</AlertDialogTitle>
            <AlertDialogDescription>
              {preview?.contractor.name}: {totals.goodPairs} pares bons, descontos {formatCurrency(totals.lossDiscount - totals.reversal - totals.adjustments)}.
              Vai gerar 1 título de <b>{formatCurrency(totals.net)}</b> com vencimento em {formatDateBR(dueDate)}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); doClose(); }} disabled={close.isPending}>
              {close.isPending ? 'Fechando…' : 'Fechar agora'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={!!cancelTarget} onOpenChange={(o) => !o && setCancelTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancelar {cancelTarget?.settlement_number}?</DialogTitle>
            <DialogDescription>
              O título do fechamento é cancelado e os retornos voltam para o próximo fechamento. Só dá para cancelar sem pagamento lançado.
            </DialogDescription>
          </DialogHeader>
          <Textarea value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Motivo (obrigatório)" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelTarget(null)}>Voltar</Button>
            <Button variant="destructive" disabled={!cancelReason.trim() || cancel.isPending} onClick={doCancel}>Cancelar fechamento</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {rules && (
        <RulesDialog
          open={rulesOpen}
          onOpenChange={setRulesOpen}
          initial={rules}
          saving={setRules.isPending}
          onSave={(v) => {
            if (previa) { toast.info('Prévia: regras não foram salvas.'); setRulesOpen(false); return; }
            setRules.mutate({ contractorId: rules.id, ...v }, { onSuccess: () => setRulesOpen(false) });
          }}
        />
      )}
    </div>
  );
}

function Resumo({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn('font-semibold tabular-nums', danger && 'text-destructive')}>{value}</span>
    </div>
  );
}

function MaterialInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <label className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
      Material por par perdido R$
      <Input className="h-9 w-20 text-right" inputMode="decimal" defaultValue={String(value ?? 0).replace('.', ',')}
        onChange={(e) => {
          const v = Number(e.target.value.replace(',', '.'));
          if (Number.isFinite(v) && v >= 0) onChange(v);
        }} />
    </label>
  );
}

interface RulesValue {
  paymentPeriod: SettlementPeriodKind;
  lossDiscountEnabled: boolean;
  lossDiscountMaterial: boolean;
  lossMaterialCostPerPair: number;
}

function RulesDialog({ open, onOpenChange, initial, saving, onSave }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initial: { payment_period: SettlementPeriodKind; loss_discount_enabled: boolean; loss_discount_material: boolean; loss_material_cost_per_pair: number; name: string };
  saving: boolean;
  onSave: (v: RulesValue) => void;
}) {
  const [v, setV] = useState<RulesValue>({
    paymentPeriod: initial.payment_period,
    lossDiscountEnabled: initial.loss_discount_enabled,
    lossDiscountMaterial: initial.loss_discount_material,
    lossMaterialCostPerPair: Number(initial.loss_material_cost_per_pair) || 0,
  });
  useEffect(() => {
    if (open) setV({
      paymentPeriod: initial.payment_period,
      lossDiscountEnabled: initial.loss_discount_enabled,
      lossDiscountMaterial: initial.loss_discount_material,
      lossMaterialCostPerPair: Number(initial.loss_material_cost_per_pair) || 0,
    });
  }, [open, initial]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Regras do fechamento · {initial.name}</DialogTitle>
          <DialogDescription>Valem para os próximos fechamentos deste prestador.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label>Período de pagamento</Label>
            <Select value={v.paymentPeriod} onValueChange={(p) => setV({ ...v, paymentPeriod: p as SettlementPeriodKind })}>
              <SelectTrigger className="h-11"><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.keys(SETTLEMENT_PERIOD_LABEL) as SettlementPeriodKind[]).map((k) => (
                  <SelectItem key={k} value={k}>{SETTLEMENT_PERIOD_LABEL[k]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <label className="flex items-center justify-between gap-2 text-sm">
            Toda perda vira desconto
            <Switch checked={v.lossDiscountEnabled} onCheckedChange={(c) => setV({ ...v, lossDiscountEnabled: c })} />
          </label>
          <label className="flex items-center justify-between gap-2 text-sm">
            Descontar também o material
            <Switch checked={v.lossDiscountMaterial} disabled={!v.lossDiscountEnabled}
              onCheckedChange={(c) => setV({ ...v, lossDiscountMaterial: c })} />
          </label>
          <div className="space-y-1">
            <Label>Material por par perdido (R$)</Label>
            <Input className="h-11" inputMode="decimal" value={String(v.lossMaterialCostPerPair).replace('.', ',')}
              disabled={!v.lossDiscountEnabled || !v.lossDiscountMaterial}
              onChange={(e) => {
                const n = Number(e.target.value.replace(',', '.'));
                setV({ ...v, lossMaterialCostPerPair: Number.isFinite(n) && n >= 0 ? n : 0 });
              }} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Voltar</Button>
          <Button disabled={saving} onClick={() => onSave(v)}>Salvar regras</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
