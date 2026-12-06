import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, ArrowsLeftRight, LockKey, Storefront, Factory, Warning } from '@phosphor-icons/react';
import { toast } from 'sonner';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { CurrencyInput } from '@/components/ui/currency-input';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { useSuppliers } from '@/hooks/useSuppliers';
import { currentLocationPath } from '@/lib/avisoHref';
import {
  describeStrapSwitchEffects,
  hubEditorHref,
  issueAffectedLabel,
  strapFixHref,
  suggestStrapFix,
  type StrapViabilityIssue,
} from '@/lib/strapViability';
import {
  useEnableStrapVariantBuyReady,
  useStrapSwitchPreview,
  useSwitchStrapLineToPrestador,
} from '@/hooks/useStrapViability';

interface Props {
  issue: StrapViabilityIssue | null;
  /** Outras linhas resolvidas pelo MESMO cadastro (mesma tira, outras cores/PVs). */
  related?: StrapViabilityIssue[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Cadastro gravado: quem abriu revalida a ficha/pedido. */
  onResolved?: () => void;
  /** Aberto de dentro do pedido: troca a origem da linha ali mesmo. */
  onSwitchToPrestador?: () => void;
  /**
   * Aberto de uma ficha/pedido com edição não salva: o cadastro abre em outra
   * aba para não perder o que foi digitado; ao voltar, a tela revalida.
   */
  openInNewTab?: boolean;
}

export default function StrapViabilityFixDialog({
  issue, related = [], open, onOpenChange, onResolved, onSwitchToPrestador, openInNewTab = false,
}: Props) {
  const navigate = useNavigate();
  const location = useLocation();
  const returnTo = currentLocationPath(location.pathname, location.search);
  const fix = useMemo(() => (issue ? suggestStrapFix(issue) : null), [issue]);
  const needsSuppliers = open && fix?.type === 'liberar_comprar_pronto';
  const suppliersQuery = useSuppliers(needsSuppliers);
  const enable = useEnableStrapVariantBuyReady();
  const switchMutation = useSwitchStrapLineToPrestador();
  // Pedido aprovado: a troca é administrativa (RPC com motivo). O preview diz se é o caso.
  const wantsSwitchPreview = open && fix?.type === 'trocar_prestador' && issue?.kind === 'pv'
    && !!issue.sale_order_item_id && !!issue.line_id;
  const previewQuery = useStrapSwitchPreview(issue?.sale_order_item_id, issue?.line_id, wantsSwitchPreview);
  const preview = previewQuery.data ?? null;
  const adminSwitch = preview?.mode === 'override_admin' ? preview : null;
  const [switchReason, setSwitchReason] = useState('');

  const [supplierId, setSupplierId] = useState('');
  const [price, setPrice] = useState(0);
  const [minQty, setMinQty] = useState('1');
  const [multiple, setMultiple] = useState('1');
  const [prepDays, setPrepDays] = useState('0');
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!open) return;
    setSupplierId(''); setPrice(0); setMinQty('1'); setMultiple('1'); setPrepDays('0'); setReason('');
    setSwitchReason('');
  }, [open, issue?.fix_key]);

  // Motivo pré-preenchido com a sugestão do preview (o admin pode editar).
  const suggestedReason = adminSwitch?.suggested_reason ?? '';
  useEffect(() => {
    if (suggestedReason) setSwitchReason((cur) => (cur ? cur : suggestedReason));
  }, [suggestedReason]);

  if (!issue || !fix) return null;

  const affected = Array.from(new Set([issue, ...related].map(issueAffectedLabel)));
  const colors = Array.from(new Set([issue, ...related].map((i) => i.color).filter(Boolean))) as string[];
  const missingIdentity = !issue.measure_id || !issue.base_group_id || !issue.color_id;
  const supplierOptions = (suppliersQuery.data ?? []).map((s) => ({ value: s.id, label: s.name }));
  const canSubmit = !!supplierId && price > 0 && Number(minQty) > 0 && Number(multiple) > 0 && Number(prepDays) >= 0;

  const go = (href: string | null) => {
    if (!href) return;
    onOpenChange(false);
    if (openInNewTab) {
      window.open(href, '_blank', 'noopener');
      toast.info('Cadastro aberto em outra aba. Ao voltar, a trava é conferida de novo.');
      return;
    }
    navigate(href);
  };

  const submitBuyReady = async () => {
    if (!issue.measure_id || !issue.base_group_id || !issue.color_id) return;
    try {
      await enable.mutateAsync({
        measureId: issue.measure_id,
        baseGroupId: issue.base_group_id,
        colorId: issue.color_id,
        supplierId,
        purchasePrice: price,
        minOrderQuantity: Number(minQty),
        purchaseMultiple: Number(multiple),
        preparationDays: Number(prepDays),
        reason: reason.trim() || undefined,
      });
      toast.success('Item pronto liberado para compra. A linha já gera OC.');
      onOpenChange(false);
      onResolved?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err), { duration: 9000 });
    }
  };

  const submitAdminSwitch = async () => {
    if (!adminSwitch || !issue.sale_order_item_id || !issue.line_id) return;
    try {
      const result = await switchMutation.mutateAsync({
        saleOrderItemId: issue.sale_order_item_id,
        lineId: issue.line_id,
        reason: switchReason.trim(),
        expectedRevision: adminSwitch.revision,
      });
      const suspended = (result.new_demands ?? []).find((d) => d.status === 'suspended' && d.suspension_reason);
      toast.success('Tira trocada para Prestador. A pendência foi fechada.');
      if (suspended) {
        toast.warning(`A demanda nova ficou suspensa: ${suspended.suspension_reason}. A OS sai quando isso for cadastrado.`, { duration: 12000 });
      }
      onOpenChange(false);
      onResolved?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err), { duration: 9000 });
    }
  };

  const title = issue.group_name || issue.label || 'Tira';
  const FixIcon = fix.type === 'trocar_prestador' ? ArrowsLeftRight
    : fix.type === 'liberar_comprar_pronto' || fix.type === 'cadastrar_variante' ? Storefront
      : fix.type === 'cadastrar_producao' ? Factory : Warning;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] w-[calc(100vw-1.5rem)] max-w-lg overflow-y-auto p-4 sm:p-6">
        <DialogHeader className="text-left">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Cadastrar o que falta</p>
          <DialogTitle className="flex items-start gap-2 text-base leading-snug">
            <FixIcon className="mt-0.5 h-5 w-5 shrink-0 text-primary" weight="duotone" />
            <span>{fix.title}: {title}</span>
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">{fix.detail}</DialogDescription>
        </DialogHeader>

        <div className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs">
          <p className="font-semibold text-destructive">Por que não gera consumo, OC nem OS</p>
          <ul className="list-disc space-y-0.5 pl-4 text-foreground/90">
            {(issue.reasons ?? []).map((r, i) => <li key={`${r.code}-${i}`}>{r.message}</li>)}
          </ul>
          {colors.length > 0 && <p><span className="text-muted-foreground">Cores:</span> {colors.join(', ')}</p>}
          <p><span className="text-muted-foreground">Afeta:</span> {affected.join(', ')}</p>
        </div>

        {fix.type === 'liberar_comprar_pronto' && (
          missingIdentity ? (
            <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-xs">
              A linha não tem medida, material e cor definidos. Abra o cadastro da variante no Hub de Tiras.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs">Fornecedor do item pronto</Label>
                <SearchableSelect
                  value={supplierId}
                  onChange={setSupplierId}
                  options={supplierOptions}
                  placeholder={suppliersQuery.isLoading ? 'Carregando…' : 'Escolha o fornecedor'}
                  searchPlaceholder="Buscar fornecedor"
                  emptyText="Nenhum fornecedor"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs" htmlFor="svf-price">Preço de compra (R$/m)</Label>
                <CurrencyInput id="svf-price" value={price} onChange={setPrice} className="h-10" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs" htmlFor="svf-prep">Prazo de preparo (dias)</Label>
                <Input id="svf-prep" inputMode="numeric" className="h-10" value={prepDays} onChange={(e) => setPrepDays(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs" htmlFor="svf-min">Lote mínimo (m)</Label>
                <Input id="svf-min" inputMode="decimal" className="h-10" value={minQty} onChange={(e) => setMinQty(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs" htmlFor="svf-mult">Múltiplo de compra (m)</Label>
                <Input id="svf-mult" inputMode="decimal" className="h-10" value={multiple} onChange={(e) => setMultiple(e.target.value)} />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs" htmlFor="svf-reason">Motivo (fica no histórico da variante)</Label>
                <Textarea id="svf-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)}
                  placeholder="Ex.: fornecedor passou a vender pronto nesta cor" />
              </div>
            </div>
          )
        )}

        {fix.type === 'trocar_prestador' && wantsSwitchPreview && previewQuery.isLoading && (
          <p className="text-xs text-muted-foreground">Conferindo o que a troca muda…</p>
        )}
        {adminSwitch && (
          <div className="space-y-3 rounded-md border border-primary/30 bg-primary/5 p-3 text-xs" data-testid="strap-admin-switch">
            <p className="flex items-center gap-1.5 font-semibold text-primary">
              <LockKey className="h-4 w-4" weight="duotone" />
              {adminSwitch.order_number ?? 'O pedido'} já está {adminSwitch.order_status?.toLowerCase() ?? 'aprovado'}: troca administrativa
            </p>
            <div className="space-y-1">
              <p className="font-semibold">O que vai mudar</p>
              <ul className="list-disc space-y-0.5 pl-4 text-foreground/90">
                {describeStrapSwitchEffects(adminSwitch).map((line) => <li key={line}>{line}</li>)}
              </ul>
            </div>
            {!adminSwitch.can_apply ? (
              <p
                className="rounded-md border border-warning/40 bg-warning/10 p-2.5 font-medium"
                data-testid="strap-admin-switch-blocked"
              >
                {adminSwitch.block_message ?? 'A troca não pode ser feita agora.'}
              </p>
            ) : (
              <div className="space-y-1">
                <Label className="text-xs" htmlFor="svf-switch-reason">Motivo da troca (obrigatório, fica no histórico)</Label>
                <Textarea
                  id="svf-switch-reason"
                  rows={3}
                  value={switchReason}
                  onChange={(e) => setSwitchReason(e.target.value)}
                />
              </div>
            )}
          </div>
        )}
        {fix.type === 'trocar_prestador' && wantsSwitchPreview && previewQuery.isError && (
          <p className="rounded-md border border-warning/40 bg-warning/10 p-2.5 text-xs">
            Não foi possível conferir a troca agora: {previewQuery.error instanceof Error ? previewQuery.error.message : 'erro ao consultar'}.
          </p>
        )}

        <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="ghost" className="h-10" onClick={() => onOpenChange(false)}>Agora não</Button>
          {fix.type === 'trocar_prestador' && adminSwitch && adminSwitch.can_apply && (
            <Button
              type="button"
              className="h-10 gap-2"
              disabled={!switchReason.trim() || switchMutation.isPending}
              onClick={submitAdminSwitch}
            >
              <ArrowsLeftRight className="h-4 w-4" />
              {switchMutation.isPending ? 'Trocando…' : 'Confirmar troca para Prestador'}
            </Button>
          )}
          {fix.type === 'trocar_prestador' && !adminSwitch && !(wantsSwitchPreview && previewQuery.isLoading) && (
            onSwitchToPrestador ? (
              <Button type="button" className="h-10 gap-2" onClick={() => { onSwitchToPrestador(); onOpenChange(false); onResolved?.(); }}>
                <ArrowsLeftRight className="h-4 w-4" /> Trocar esta tira para Prestador
              </Button>
            ) : (
              <Button type="button" className="h-10 gap-2" onClick={() => go(strapFixHref(issue, returnTo))}>
                {issue.kind === 'pv' ? 'Abrir pedido e trocar para Prestador' : 'Abrir ficha'} <ArrowRight className="h-4 w-4" />
              </Button>
            )
          )}
          {fix.type === 'liberar_comprar_pronto' && (
            missingIdentity ? (
              <Button type="button" className="h-10 gap-2" onClick={() => go(hubEditorHref(issue, 'stock_variant', returnTo))}>
                Abrir variante no Hub <ArrowRight className="h-4 w-4" />
              </Button>
            ) : (
              <Button type="button" className="h-10" disabled={!canSubmit || enable.isPending} onClick={submitBuyReady}>
                {enable.isPending ? 'Salvando…' : 'Liberar Comprar pronto'}
              </Button>
            )
          )}
          {fix.type === 'cadastrar_variante' && (
            <Button type="button" className="h-10 gap-2" onClick={() => go(hubEditorHref(issue, 'stock_variant', returnTo))}>
              Cadastrar variante no Hub <ArrowRight className="h-4 w-4" />
            </Button>
          )}
          {fix.type === 'cadastrar_producao' && (
            <Button type="button" className="h-10 gap-2" onClick={() => go(hubEditorHref(issue, 'conversion', returnTo))}>
              Cadastrar receita / produção <ArrowRight className="h-4 w-4" />
            </Button>
          )}
          {(fix.type === 'abrir_ficha' || fix.type === 'abrir_pedido') && (
            <Button type="button" className="h-10 gap-2" onClick={() => go(strapFixHref(issue, returnTo))}>
              {fix.title} <ArrowRight className="h-4 w-4" />
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
