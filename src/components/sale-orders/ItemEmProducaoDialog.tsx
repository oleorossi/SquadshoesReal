import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Warning as AlertTriangle } from '@phosphor-icons/react';
import type { UpdateProductionBlocker } from '@/lib/saleOrderItemMove';

interface Props {
  open: boolean;
  blockers: UpdateProductionBlocker[];
  canMove: boolean;
  onMove: (itemId: string) => void;
  onOpenAtelier: () => void;
  onKeep: () => void;
}

/**
 * Antes de salvar: a edição tiraria (ou recriaria) uma cor que já está em
 * produção ou com o prestador. Em vez do erro de FK, diz qual OP/OS e os caminhos.
 */
export function ItemEmProducaoDialog({ open, blockers, canMove, onMove, onOpenAtelier, onKeep }: Props) {
  const removed = blockers.filter((b) => b.kind === 'removed');
  const changed = blockers.filter((b) => b.kind !== 'removed');
  return (
    <AlertDialog open={open} onOpenChange={(value) => { if (!value) onKeep(); }}>
      <AlertDialogContent className="max-h-[92vh] w-[calc(100vw-1rem)] max-w-xl overflow-y-auto p-4 sm:p-6">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
            <AlertTriangle className="h-5 w-5" aria-hidden />
            {removed.length > 0 ? 'Esta cor já está em produção' : 'Esta cor está com o prestador'}
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-3 text-sm text-foreground">
              {removed.length > 0 && (
                <p>Tirar do pedido apagaria a produção dela. O pedido <strong>não foi salvo</strong>.</p>
              )}
              {changed.length > 0 && (
                <p>Reduzir a quantidade desta cor cancelaria a OP e deixaria a OS sem dono. O pedido <strong>não foi salvo</strong>. Cores que você não tirou nem reduziu continuam como estão.</p>
              )}
              <ul className="space-y-2">
                {blockers.map((b) => (
                  <li key={`${b.kind}-${b.item_id}`} className="rounded-md border border-border bg-muted/30 p-2 text-xs">
                    {b.summary}
                  </li>
                ))}
              </ul>
              <div className="rounded-md border border-border p-3 text-xs">
                <div className="mb-1 font-semibold">Caminhos</div>
                <ol className="list-decimal space-y-1 pl-4">
                  {removed.length > 0 && <li><strong>Mover para outro pedido</strong>: a cor vai com OP, talões, OS e reservas, sem refazer nada.</li>}
                  <li><strong>Ateliê → Com prestadores</strong>: reduzir envio, receber parcial, transferir ou cancelar saldo com o prestador.</li>
                </ol>
              </div>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="flex-col gap-2 sm:flex-row sm:gap-0">
          <Button type="button" variant="outline" className="min-h-11" onClick={onKeep}>Manter o item</Button>
          <Button type="button" variant="outline" className="min-h-11" onClick={onOpenAtelier}>Ateliê → Com prestadores</Button>
          {removed.length > 0 && (
            <Button type="button" className="min-h-11" disabled={!canMove}
              title={canMove ? undefined : 'Só Admin ou Gerência move item entre pedidos'}
              onClick={() => onMove(removed[0].item_id)}>
              Mover para outro pedido
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
