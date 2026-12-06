import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { MoveItemPreviewView } from '@/components/sale-orders/MoveItemPreviewView';
import {
  listMoveTargets,
  moveSaleOrderItem,
  previewMoveSaleOrderItem,
  type MoveTargetOption,
} from '@/hooks/useSaleOrderItemMove';
import { formatBRL, friendlySaleOrderSaveError, type MovePreview, type MoveResult } from '@/lib/saleOrderItemMove';

export interface MoveItemOption {
  id: string;
  label: string;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  saleOrderId: string;
  clientId: string | null;
  items: MoveItemOption[];
  initialItemId?: string | null;
  onMoved: (result: MoveResult) => void;
}

const NEW_PV = '__novo__';

/**
 * Mover item (ref+cor) para outro pedido com OP, talões, ateliê, OS e reservas.
 * Passo 1: item e destino. Passo 2: prévia do que muda + motivo + confirmar.
 */
export function MoveItemDialog({ open, onOpenChange, saleOrderId, clientId, items, initialItemId, onMoved }: Props) {
  const [itemId, setItemId] = useState<string | null>(initialItemId ?? null);
  const [otherClients, setOtherClients] = useState(false);
  const [search, setSearch] = useState('');
  const [targets, setTargets] = useState<MoveTargetOption[]>([]);
  const [targetsLoading, setTargetsLoading] = useState(false);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [preview, setPreview] = useState<MovePreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [confirmations, setConfirmations] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState('');
  const [moving, setMoving] = useState(false);
  const idempotencyKeyRef = useRef<string>('');

  useEffect(() => {
    if (!open) return;
    setItemId(initialItemId ?? (items.length === 1 ? items[0].id : null));
    setTargetId(null);
    setPreview(null);
    setPreviewError(null);
    setConfirmations({});
    setReason('');
    idempotencyKeyRef.current = crypto.randomUUID();
  }, [open, initialItemId, items]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setTargetsLoading(true);
    const timer = setTimeout(() => {
      listMoveTargets({ currentSaleOrderId: saleOrderId, clientId, otherClients, search })
        .then((rows) => { if (alive) setTargets(rows); })
        .catch(() => { if (alive) setTargets([]); })
        .finally(() => { if (alive) setTargetsLoading(false); });
    }, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [open, saleOrderId, clientId, otherClients, search]);

  useEffect(() => {
    if (!open || !itemId || targetId === null) return;
    let alive = true;
    setPreviewLoading(true);
    setPreviewError(null);
    setConfirmations({});
    previewMoveSaleOrderItem(itemId, targetId === NEW_PV ? null : targetId)
      .then((data) => { if (alive) setPreview(data); })
      .catch((err) => { if (alive) { setPreview(null); setPreviewError(friendlySaleOrderSaveError(err) || err?.message || 'Não consegui montar a prévia.'); } })
      .finally(() => { if (alive) setPreviewLoading(false); });
    return () => { alive = false; };
  }, [open, itemId, targetId]);

  const pendingConfirmations = useMemo(() => (preview?.required_confirmations || [])
    .filter((key) => key !== 'novo_pv' && !confirmations[key]), [preview, confirmations]);
  const canConfirm = Boolean(preview?.ok) && pendingConfirmations.length === 0
    && reason.trim().length >= 5 && !moving && !previewLoading;

  const handleConfirm = async () => {
    if (!preview || !itemId || !canConfirm) return;
    setMoving(true);
    try {
      const result = await moveSaleOrderItem({
        itemId,
        targetSaleOrderId: targetId === NEW_PV ? null : targetId,
        expectedSourceVersion: preview.source.order_version ?? null,
        expectedTargetVersion: preview.target.order_version ?? null,
        reason: reason.trim(),
        idempotencyKey: idempotencyKeyRef.current,
        confirmations,
      });
      toast.success(`${result.label} foi para o ${result.target.order_number}`, {
        description: `${result.source.order_number}: ${formatBRL(result.source.total_after)} · ${result.target.order_number}: ${formatBRL(result.target.total_after)}`,
      });
      onMoved(result);
      onOpenChange(false);
    } catch (caught: unknown) {
      const err = caught as { code?: string; message?: string } | null;
      toast.error('Não foi possível mover o item', {
        description: friendlySaleOrderSaveError(err) || err?.message || 'Nada foi alterado.',
        duration: 10000,
      });
    } finally {
      setMoving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!moving) onOpenChange(value); }}>
      <DialogContent className="max-h-[92vh] w-[calc(100vw-1rem)] max-w-2xl overflow-y-auto p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>Mover item para outro pedido</DialogTitle>
          <DialogDescription>
            A cor vai com a OP, os talões, o ateliê, a OS e as reservas. Nada é apagado nem refeito.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Item</Label>
            <div className="flex flex-wrap gap-2">
              {items.map((item) => (
                <Button key={item.id} type="button" size="sm"
                  variant={item.id === itemId ? 'default' : 'outline'}
                  className="min-h-11"
                  onClick={() => { setItemId(item.id); setPreview(null); }}>
                  {item.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="move-target-search">Pedido de destino</Label>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <Switch checked={otherClients} onCheckedChange={setOtherClients} aria-label="Mostrar pedidos de outros clientes" />
                Outros clientes
              </label>
            </div>
            <SearchInput id="move-target-search" placeholder="Buscar PV ou cliente" value={search}
              onChange={setSearch} disableSlashFocus inputClassName="min-h-11" />
            <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-border p-1">
              {targetsLoading && <div className="p-2 text-xs text-muted-foreground">Carregando pedidos…</div>}
              {!targetsLoading && targets.length === 0 && (
                <div className="p-2 text-xs text-muted-foreground">Nenhum pedido aberto {otherClients ? '' : 'deste cliente'}.</div>
              )}
              {targets.map((target) => (
                <button key={target.id} type="button"
                  onClick={() => setTargetId(target.id)}
                  className={`flex min-h-11 w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-sm ${targetId === target.id ? 'bg-primary/10 ring-1 ring-primary/40' : 'hover:bg-muted'}`}>
                  <span className="min-w-0">
                    <span className="font-mono font-semibold">{target.order_number}</span>{' '}
                    <span className="text-xs text-muted-foreground">{target.status}</span>
                    <span className="block truncate text-xs text-muted-foreground">{target.client_name}</span>
                  </span>
                  <span className="shrink-0 text-xs tabular-nums">{formatBRL(target.total)}</span>
                </button>
              ))}
              <button type="button" onClick={() => setTargetId(NEW_PV)}
                className={`flex min-h-11 w-full items-center rounded px-2 py-1.5 text-left text-sm ${targetId === NEW_PV ? 'bg-primary/10 ring-1 ring-primary/40' : 'hover:bg-muted'}`}>
                + Novo pedido para o mesmo cliente
              </button>
            </div>
          </div>

          {previewLoading && <div className="text-xs text-muted-foreground">Montando a prévia…</div>}
          {previewError && <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs">{previewError}</div>}
          {preview && !previewLoading && (
            <MoveItemPreviewView preview={preview} confirmations={confirmations}
              onToggleConfirmation={(key, value) => setConfirmations((prev) => ({ ...prev, [key]: value }))} />
          )}

          {preview?.ok && (
            <div className="space-y-1.5">
              <Label htmlFor="move-reason">Motivo</Label>
              <Textarea id="move-reason" rows={2} value={reason} onChange={(event) => setReason(event.target.value)}
                placeholder="Ex.: cliente pediu esta cor em outro pedido, com outra embalagem" />
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button type="button" variant="outline" className="min-h-11" disabled={moving} onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button type="button" className="min-h-11" disabled={!canConfirm} onClick={handleConfirm}>
            {moving ? 'Movendo…' : preview ? `Mover para ${preview.target.order_number}` : 'Mover'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
