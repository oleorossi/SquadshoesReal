import { Factory } from '@phosphor-icons/react';
import { AvisoLink } from '@/components/ui/aviso-link';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { humanizeAtelierBlockReason, humanizeAtelierPendingJobs } from '@/lib/atelierBoard';
import { avisoAtelieFromHold, avisoAtelieHref } from '@/lib/avisoHref';
import {
  ATELIER_PRODUCTION_HOLD_TITLE,
  saleOrderShowsAtelierProductionHold,
  type AtelierProductionHoldLine,
} from '@/lib/atelierProductionHold';

interface Props {
  status: string | null | undefined;
  holds: AtelierProductionHoldLine[] | undefined;
  /** Número do PV, para abrir a fila já filtrada. */
  orderNumber?: string | null;
  className?: string;
}

/**
 * Selo "Ateliê (N)" na lista de PVs.
 *
 * A aprovação continua. Em Produção é recusado enquanto estes itens não
 * tiverem o cabedal de volta. A mesma lista sai no RAISE do banco.
 */
export function SaleOrderAtelierProductionHoldBadge({ status, holds, orderNumber, className }: Props) {
  if (!saleOrderShowsAtelierProductionHold(status)) return null;
  if (!holds || holds.length === 0) return null;

  const blocking = holds.some(line => line.blocks !== false);
  const aria = blocking
    ? `${holds.length} ${holds.length === 1 ? 'item' : 'itens'} com cabedal no Ateliê. Em Produção fica bloqueada até o retorno. Aprovação continua liberada.`
    : `${holds.length} ${holds.length === 1 ? 'item' : 'itens'} com cabedal parcial. Em Produção já pode nascer com o saldo recebido.`;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={e => e.stopPropagation()}
          className={cn(
            'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-700 transition-colors hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-amber-400',
            className,
          )}
          aria-label={aria}
        >
          <Factory className="h-3 w-3" weight="fill" />
          Ateliê ({holds.length})
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[min(24rem,calc(100vw-2rem))] p-0"
        onClick={e => e.stopPropagation()}
      >
        <div className="border-b border-border px-3 py-2">
          <p className="text-xs font-semibold text-foreground">
            Cabedal ainda no Ateliê
          </p>
          <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
            {blocking
              ? `${ATELIER_PRODUCTION_HOLD_TITLE} A aprovação continua liberada.`
              : 'Já há saldo conferido. Em Produção pode nascer com esses pares. O restante continua no Ateliê.'}
          </p>
        </div>
        <ul className="max-h-64 divide-y divide-border/60 overflow-y-auto">
          {holds.map(line => (
            <li key={line.itemId}>
              <AvisoLink
                to={avisoAtelieFromHold({
                  orderNumber,
                  referenceCode: line.referenceCode,
                  color: line.color,
                  itemId: line.itemId,
                  reason: line.reason,
                })}
                aria-label={`Resolver ${line.referenceCode} · ${line.color}: ${humanizeAtelierBlockReason(line.reason)}`}
                className="px-3 py-2 text-xs"
              >
                <div>
                  <div className="font-medium text-foreground">
                    {line.referenceCode} · {line.color}
                  </div>
                  <p className="mt-0.5 leading-snug text-amber-700 dark:text-amber-400">
                    {humanizeAtelierBlockReason(line.reason)}
                  </p>
                  {line.pendingJobs ? (
                    <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                      {humanizeAtelierPendingJobs(line.pendingJobs)}
                    </p>
                  ) : null}
                </div>
              </AvisoLink>
            </li>
          ))}
        </ul>
        {orderNumber ? (
          <div className="border-t border-border px-3 py-2">
            <AvisoLink
              to={avisoAtelieHref({ tab: 'receber', pedido: orderNumber, acao: 'receber' })}
              chevron={false}
              aria-label="Abrir o recebimento deste pedido no Ateliê"
              className="inline-flex w-auto min-h-11 text-xs font-medium text-foreground underline underline-offset-2 hover:bg-transparent hover:text-primary"
            >
              Abrir o recebimento
            </AvisoLink>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
