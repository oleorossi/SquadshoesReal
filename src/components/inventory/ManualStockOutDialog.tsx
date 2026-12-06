import { useEffect, useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { supabase } from '@/integrations/supabase/client';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Product } from '@/types/inventory';
import { cn } from '@/lib/utils';
import {
  ArrowDown as ArrowDownIcon,
  ArrowUp as ArrowUpIcon,
  Scales as ScaleIcon,
  Warning as AlertTriangle,
} from '@phosphor-icons/react';
import { adjustStockSafe } from '@/lib/stockAdjustments';
import { productionOrderIdFromRows } from '@/lib/ajusteRapido';
import {
  MOVEMENT_KIND_LABEL,
  MOVEMENT_REASONS,
  parseCountNumber,
  planMovement,
  type MovementKind,
} from '@/lib/stockCountImport';

/**
 * Movimentar estoque — tela única com 3 botões (Entrada, Saída, Ajuste /
 * Inventário). Substitui a antiga "Baixa manual", que só tirava material:
 * entrada avulsa (sobra da produção, devolução) obrigava a ir até
 * /ajuste-estoque e digitar o saldo final na mão.
 *
 * Toda gravação passa pelo comando de estoque canônico (adjustStockSafe →
 * execute_stock_command 'adjust_products'), com trava de concorrência e, na
 * saída, trava de reserva (enforceReserved): não come material de OP aberta.
 */
interface ManualStockOutDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  product: Product | null;
  initialKind?: MovementKind;
}

const KIND_STYLE: Record<MovementKind, { icon: typeof ArrowUpIcon; active: string; hint: string }> = {
  entrada: { icon: ArrowUpIcon, active: 'border-success bg-success/10 text-success', hint: 'Quanto ENTROU' },
  saida: { icon: ArrowDownIcon, active: 'border-destructive bg-destructive/10 text-destructive', hint: 'Quanto SAIU' },
  ajuste: { icon: ScaleIcon, active: 'border-primary bg-primary/10 text-primary', hint: 'Quanto TEM (contado)' },
};

const fmt = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 4 });

export function ManualStockOutDialog({ open, onOpenChange, product, initialKind = 'saida' }: ManualStockOutDialogProps) {
  const [kind, setKind] = useState<MovementKind>(initialKind);
  const [qtyText, setQtyText] = useState('');
  const [reasonKey, setReasonKey] = useState<string>(MOVEMENT_REASONS[initialKind][0].key);
  const [detail, setDetail] = useState('');
  const [orderNumber, setOrderNumber] = useState('');
  const [loading, setLoading] = useState(false);
  const qc = useQueryClient();

  // O componente fica montado com open controlado: sem isto, cancelar e abrir
  // OUTRO material herdava quantidade/motivo antigos.
  useEffect(() => {
    if (open) {
      setKind(initialKind);
      setReasonKey(MOVEMENT_REASONS[initialKind][0].key);
      setQtyText('');
      setDetail('');
      setOrderNumber('');
    }
  }, [open, product?.id, initialKind]);

  const chooseKind = (k: MovementKind) => {
    setKind(k);
    setReasonKey(MOVEMENT_REASONS[k][0].key);
    setQtyText('');
  };

  const current = Number(product?.quantity ?? 0);
  const reserved = Number(product?.reserved_stock ?? 0);
  const disponivel = Math.max(0, current - reserved);
  const unit = product?.unit ?? '';
  const qty = parseCountNumber(qtyText);
  const reason = MOVEMENT_REASONS[kind].find((r) => r.key === reasonKey);

  const plan = useMemo(
    () => planMovement({ kind, current, reserved, unit, qty, reasonKey, detail, orderNumber }),
    [kind, current, reserved, unit, qty, reasonKey, detail, orderNumber],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!product) return;
    if (!plan.ok) {
      toast.error(plan.error ?? 'Revise os campos.');
      return;
    }
    setLoading(true);
    try {
      // Nº do pedido (opcional) → orders.id (OP). UUID de PV quebra a FK.
      let orderId: string | null = null;
      if (orderNumber.trim()) {
        const { data: ops } = await supabase
          .from('orders')
          .select('id')
          .ilike('order_number', orderNumber.trim())
          .limit(2);
        orderId = productionOrderIdFromRows(ops);
      }
      const result = await adjustStockSafe({
        productId: product.id,
        expectedPrevious: current,
        newQty: plan.newQty,
        reason: plan.description,
        orderId,
        enforceReserved: plan.enforceReserved,
      });
      if (!result.success) throw new Error(result.errorMessage || 'Falha ao movimentar estoque');

      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['stock_movements'] });
      toast.success(
        `${MOVEMENT_KIND_LABEL[kind]} registrada em "${product.name}": ${fmt(current)} → ${fmt(plan.newQty)} ${unit}`,
      );
      onOpenChange(false);
    } catch (err: unknown) {
      toast.error(`Erro ao movimentar: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Movimentar estoque</DialogTitle>
          <DialogDescription>Escolha o que aconteceu com o material. O motivo é obrigatório.</DialogDescription>
        </DialogHeader>
        {product && (
          <form onSubmit={handleSubmit} className="space-y-4 mt-1">
            <div className="rounded-lg border bg-muted/30 p-3">
              <p className="text-sm font-semibold">
                {product.name}{product.color ? ` · ${product.color}` : ''}
              </p>
              <p className="text-xs text-muted-foreground">SKU {product.sku}</p>
              <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                <div>
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Físico</p>
                  <p className="font-mono text-sm font-semibold">{fmt(current)} {unit}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Reservado OP</p>
                  <p className="font-mono text-sm font-semibold text-warning">{fmt(reserved)} {unit}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Disponível</p>
                  <p className="font-mono text-sm font-semibold text-success">{fmt(disponivel)} {unit}</p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Tipo de movimento">
              {(Object.keys(KIND_STYLE) as MovementKind[]).map((k) => {
                const S = KIND_STYLE[k];
                const Icon = S.icon;
                return (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={kind === k}
                    onClick={() => chooseKind(k)}
                    className={cn(
                      'flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-md border px-2 py-2 text-xs font-semibold transition-colors',
                      kind === k ? S.active : 'border-border text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <Icon className="h-5 w-5" />
                    {MOVEMENT_KIND_LABEL[k]}
                  </button>
                );
              })}
            </div>

            <div>
              <Label htmlFor="mov-qty">
                {KIND_STYLE[kind].hint} <span className="text-muted-foreground">em {unit}</span> *
              </Label>
              <div className="mt-1 flex items-center gap-2">
                <Input
                  id="mov-qty"
                  inputMode="decimal"
                  autoFocus
                  value={qtyText}
                  onChange={(e) => setQtyText(e.target.value)}
                  className="font-mono text-lg"
                  placeholder="0"
                />
                <span className="w-12 text-sm font-semibold text-muted-foreground">{unit}</span>
              </div>
              {qty !== null && Number.isFinite(qty) && plan.ok && (
                <p className="mt-1.5 text-xs text-muted-foreground">
                  Saldo fica: <span className="font-mono font-semibold text-foreground">{fmt(current)} → {fmt(plan.newQty)} {unit}</span>
                  {' '}({plan.delta > 0 ? '+' : ''}{fmt(plan.delta)})
                </p>
              )}
              {plan.ok && current > 0 && plan.delta < 0 && Math.abs(plan.delta) / current > 0.8 && (
                <p className="flex items-center gap-1.5 text-xs text-warning mt-1">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  Tira {Math.round((Math.abs(plan.delta) / current) * 100)}% do estoque. Confira antes de confirmar.
                </p>
              )}
            </div>

            <div>
              <Label>Motivo *</Label>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {MOVEMENT_REASONS[kind].map((r) => (
                  <button
                    key={r.key}
                    type="button"
                    onClick={() => setReasonKey(r.key)}
                    className={cn(
                      'rounded-full border px-3 py-1.5 text-xs transition-colors',
                      reasonKey === r.key
                        ? 'border-foreground bg-foreground text-background font-semibold'
                        : 'border-border text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>

            {kind === 'saida' && reasonKey === 'consumo_manual' && (
              <div>
                <Label htmlFor="order-number">Nº do pedido / OP</Label>
                <Input
                  id="order-number"
                  value={orderNumber}
                  onChange={(e) => setOrderNumber(e.target.value)}
                  className="mt-1 font-mono"
                  placeholder="Ex: PV-00250"
                />
              </div>
            )}

            <div>
              <Label htmlFor="mov-notes">
                Detalhe {reason?.needsDetail ? '*' : <span className="text-muted-foreground">(opcional)</span>}
              </Label>
              <Textarea
                id="mov-notes"
                value={detail}
                onChange={(e) => setDetail(e.target.value)}
                className="mt-1"
                rows={2}
                placeholder="Ex.: rasgou no corte, sobra da OP 123, devolução NF 4079…"
              />
            </div>

            {!plan.ok && qtyText.trim() !== '' && (
              <p className="text-xs text-destructive">{plan.error}</p>
            )}

            <div className="flex justify-end gap-3 pt-1">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
              <Button
                type="submit"
                variant={kind === 'saida' ? 'destructive' : 'default'}
                disabled={loading || !plan.ok}
              >
                {loading ? 'Gravando…' : `Confirmar ${MOVEMENT_KIND_LABEL[kind].toLowerCase()}`}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
