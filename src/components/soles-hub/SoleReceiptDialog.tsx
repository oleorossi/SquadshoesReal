import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleNotch as Loader2, Package, ArrowRight } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import {
  billingLabel,
  fetchSoleOcLines,
  groupOcLines,
  receiveSoleForOrder,
  sortOcsForOrder,
  splitReceipt,
  type OrderInjection,
  type OrderInjectionSole,
} from '@/lib/soleInjectionPlan';

const fmt = (v: number) => Math.round(v).toLocaleString('pt-BR');

/**
 * Entrada de solado PEDIDO A PEDIDO (t435u). Escolhe a OC (a do PV primeiro),
 * digita o que chegou por numeração e confirma. O servidor
 * (sole_receive_for_order) recebe na OC — recebimento parcial por grade, o
 * mesmo da tela de Compras —, lança o que passar do saldo da OC pelo Ajuste
 * como estoque LIVRE e rateia: 1º este PV, depois a fila de faturamento.
 * Operacional: funciona no iPhone.
 */
export function SoleReceiptDialog({ open, onOpenChange, order, sole }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: OrderInjection;
  sole: OrderInjectionSole;
}) {
  const qc = useQueryClient();
  const { data: ocData, isLoading } = useQuery({
    queryKey: ['sole_open_oc_lines', sole.product_id],
    queryFn: () => fetchSoleOcLines([sole.product_id]),
    enabled: open,
    staleTime: 15_000,
  });
  const ocs = useMemo(
    () => sortOcsForOrder(groupOcLines(ocData?.rows ?? []), order.sale_order_id),
    [ocData, order.sale_order_id],
  );
  const [ocId, setOcId] = useState<string | null>(null);
  const [raw, setRaw] = useState<Record<string, string>>({});
  const [excessToFree, setExcessToFree] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setRaw({});
    setExcessToFree(true);
  }, [open]);
  useEffect(() => {
    if (open && ocId == null && ocs.length > 0) setOcId(ocs[0].purchase_order_id);
  }, [open, ocs, ocId]);

  const oc = ocs.find((o) => o.purchase_order_id === ocId) ?? null;
  const received = useMemo(() => Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k, Math.max(Math.round(Number(v.replace(',', '.')) || 0), 0)]),
  ), [raw]);
  const cells = useMemo(
    () => splitReceipt(sole.sizes, received, oc?.restante ?? {}),
    [sole.sizes, received, oc],
  );
  const tot = cells.reduce(
    (a, c) => ({ recebido: a.recebido + c.recebido, do_pedido: a.do_pedido + c.do_pedido, livre: a.livre + c.livre, a_mais: a.a_mais + c.a_mais, pela_oc: a.pela_oc + c.pela_oc }),
    { recebido: 0, do_pedido: 0, livre: 0, a_mais: 0, pela_oc: 0 },
  );

  const fillWithNeed = () => {
    setRaw(Object.fromEntries(cells.filter((c) => c.falta_pv > 0).map((c) => [c.size_key, String(c.falta_pv)])));
  };

  const confirm = async () => {
    if (!order.sale_order_id || tot.recebido <= 0 || busy) return;
    if (tot.a_mais > 0 && !excessToFree) {
      toast.error('Chegou mais que o saldo da OC. Marque "lançar o a mais como estoque livre" ou corrija.');
      return;
    }
    setBusy(true);
    try {
      const res = await receiveSoleForOrder({
        saleOrderId: order.sale_order_id,
        productId: sole.product_id,
        purchaseOrderId: oc?.purchase_order_id ?? null,
        received,
        excessToFree,
      });
      const livre = Object.values(res.livre ?? {}).reduce((a, b) => a + Number(b), 0);
      toast.success(`Entrada no ${order.order_number}: ${fmt(tot.recebido - livre)} do pedido${livre > 0 ? ` · ${fmt(livre)} para o estoque livre` : ''}.`);
      for (const key of ['sole_injection_plan', 'sole_open_oc_lines', 'sole_shortage_for_orders', 'sole_safety_targets', 'purchase_orders', 'products']) {
        qc.invalidateQueries({ queryKey: [key] });
      }
      onOpenChange(false);
    } catch (err) {
      toast.error((err as Error).message || 'Não foi possível dar entrada.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-baseline gap-x-2">
            <span>Entrada de solado</span>
            <span className="font-mono">{order.order_number}</span>
          </DialogTitle>
          <DialogDescription>
            {sole.sole_name}{sole.color ? ` · ${sole.color}` : ''}{sole.sku ? ` (${sole.sku})` : ''} · fatura {billingLabel(order.billing_week)}
            {order.client_name ? ` · ${order.client_name.trim()}` : ''}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Recebendo pela OC</p>
            {isLoading ? (
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            ) : ocs.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sem OC aberta deste solado: tudo entra pelo Ajuste como estoque livre e cobre a fila.</p>
            ) : (
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="OC do recebimento">
                {ocs.map((o) => {
                  const own = order.sale_order_id && o.source_pv_ids.length === 1 && o.source_pv_ids[0] === order.sale_order_id;
                  return (
                    <button
                      key={o.purchase_order_id}
                      type="button"
                      role="radio"
                      aria-checked={ocId === o.purchase_order_id}
                      onClick={() => setOcId(o.purchase_order_id)}
                      className={cn(
                        'rounded-md border px-3 py-1.5 text-left text-sm transition-colors',
                        ocId === o.purchase_order_id ? 'border-foreground bg-foreground/5' : 'border-border hover:border-foreground/40',
                      )}
                    >
                      <span className="font-mono font-semibold">{o.po_number}</span>
                      <span className="ml-2 text-xs text-muted-foreground">saldo {fmt(o.total)}</span>
                      {own && <Badge variant="success-soft" className="ml-2">deste PV</Badge>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Chegou por numeração</p>
            <Button type="button" variant="ghost" size="sm" onClick={fillWithNeed}>Preencher com a falta do PV</Button>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {cells.map((c) => (
              <div key={c.size_key} className="flex items-center gap-3 rounded-md border border-border bg-card px-3 py-2">
                <span className="w-10 font-mono text-lg font-bold tabular-nums">{c.size_key}</span>
                <div className="min-w-0 flex-1 text-xs leading-tight text-muted-foreground">
                  <p>falta PV <span className="font-mono text-foreground">{fmt(c.falta_pv)}</span></p>
                  <p>saldo OC <span className="font-mono text-foreground">{fmt(c.saldo_oc)}</span></p>
                </div>
                <Input
                  inputMode="numeric"
                  value={raw[c.size_key] ?? ''}
                  onChange={(e) => setRaw((r) => ({ ...r, [c.size_key]: e.target.value.replace(/[^0-9]/g, '') }))}
                  placeholder="0"
                  aria-label={`Recebido numeração ${c.size_key}`}
                  className="h-10 w-20 text-right font-mono text-base"
                />
                <div className="w-20 text-right text-[11px] leading-tight">
                  {c.recebido > 0 ? (
                    <>
                      <p className="text-success">pedido {fmt(c.do_pedido)}</p>
                      {c.livre > 0 && <p className="text-warning">livre {fmt(c.livre)}</p>}
                    </>
                  ) : <span className="text-muted-foreground/50">–</span>}
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-2 rounded-lg border border-border bg-muted/30 p-3 text-center">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Recebido</p>
              <p className="font-mono text-xl font-bold tabular-nums">{fmt(tot.recebido)}</p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-success">Do pedido</p>
              <p className="font-mono text-xl font-bold tabular-nums text-success">{fmt(tot.do_pedido)}</p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-warning">Livre</p>
              <p className="font-mono text-xl font-bold tabular-nums text-warning">{fmt(tot.livre)}</p>
            </div>
          </div>
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <ArrowRight className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
            <span>
              {fmt(tot.pela_oc)} entram pela OC{oc ? ` ${oc.po_number}` : ''} (recebimento parcial).
              {' '}O livre cobre os próximos PVs pela fila de faturamento e o estoque mínimo.
            </span>
          </p>
          {tot.a_mais > 0 && (
            <label className="flex items-start gap-2 rounded-md border border-warning/50 bg-warning/[0.08] p-3 text-sm">
              <Checkbox checked={excessToFree} onCheckedChange={(v) => setExcessToFree(v === true)} className="mt-0.5" />
              <span>
                <strong>{fmt(tot.a_mais)} pares passam do saldo da OC.</strong> Lançar o a mais como estoque livre (Ajuste de estoque), sem entrada duplicada.
              </span>
            </label>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancelar</Button>
          <Button onClick={() => void confirm()} disabled={busy || tot.recebido <= 0 || !order.sale_order_id}>
            {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Package className="mr-1.5 h-4 w-4" aria-hidden="true" />}
            Dar entrada
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default SoleReceiptDialog;
