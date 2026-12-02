import { ArrowRight, Warning as AlertTriangle, Prohibit } from '@phosphor-icons/react';
import { Checkbox } from '@/components/ui/checkbox';
import {
  formatBRL,
  MOVE_CONFIRMATION_LABELS,
  type MovePreview,
} from '@/lib/saleOrderItemMove';

interface Props {
  preview: MovePreview;
  confirmations: Record<string, boolean>;
  onToggleConfirmation: (key: string, value: boolean) => void;
}

function PvCard({ title, number, client, status, before, after, pairsBefore, pairsAfter, highlight }: {
  title: string; number: string; client: string; status: string;
  before: number; after: number; pairsBefore: number; pairsAfter: number; highlight?: boolean;
}) {
  return (
    <div className={`flex-1 rounded-md border p-3 ${highlight ? 'border-primary/50 bg-primary/5' : 'border-border bg-muted/30'}`}>
      <div className="text-[11px] uppercase tracking-widest text-muted-foreground">{title}</div>
      <div className="mt-0.5 font-mono text-base font-bold">{number}</div>
      <div className="truncate text-xs text-muted-foreground">{client}</div>
      <div className="mt-1 text-xs">{status}</div>
      <div className="mt-2 text-sm tabular-nums">
        <span className="text-muted-foreground line-through decoration-1">{formatBRL(before)}</span>{' '}
        <span className="font-semibold">{formatBRL(after)}</span>
      </div>
      <div className="text-xs tabular-nums text-muted-foreground">
        {pairsBefore} → <span className="font-semibold text-foreground">{pairsAfter} pares</span>
      </div>
    </div>
  );
}

/** O que muda ao mover: totais dos dois PVs, o que vai junto, avisos e confirmações. */
export function MoveItemPreviewView({ preview, confirmations, onToggleConfirmation }: Props) {
  const facts = preview.facts;
  const statusTarget = preview.target.status_before === preview.target.status_after
    ? preview.target.status_after
    : `${preview.target.status_before} → ${preview.target.status_after}`;
  const goes: string[] = [];
  if (facts) {
    for (const op of facts.ops) {
      goes.push(`${op.order_number} · ${op.status}${op.stages_done ? ` (${op.stages_done})` : ''}`);
    }
    if (facts.taloes?.count) goes.push(`${facts.taloes.count} talões (${facts.taloes.pairs} pares)`);
    for (const os of facts.service_orders) {
      goes.push(`${os.order_number} com ${os.contractor || 'prestador'} · ${os.quantity} pares · ${formatBRL(os.total_value)} · ${os.status}`);
    }
    for (const job of facts.jobs) {
      goes.push(`Ateliê: ${job.sector.replace(/_/g, ' ')} · ${job.pairs} pares${job.lot_number ? ` · ${job.lot_number}` : ''}${job.at_contractor ? ' · com prestador' : ''}`);
    }
    if (facts.reservations?.total) goes.push(`${facts.reservations.total} reservas de material`);
    if (facts.purchase?.active) goes.push(`${facts.purchase.active} demandas de compra${facts.purchase.purchase_orders?.length ? ` (${facts.purchase.purchase_orders.join(', ')})` : ''}`);
  }

  return (
    <div className="space-y-3 text-sm">
      <div className="rounded-md border border-border p-3">
        <div className="text-[11px] uppercase tracking-widest text-muted-foreground">Item</div>
        <div className="font-semibold">{preview.label}</div>
        <div className="text-xs text-muted-foreground">{formatBRL(preview.value)} · o preço vai junto com o item</div>
      </div>

      <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
        <PvCard title="Sai de" number={preview.source.order_number} client={preview.source.client_name}
          status={preview.source.status} before={preview.source.total_before} after={preview.source.total_after}
          pairsBefore={preview.source.pairs_before} pairsAfter={preview.source.pairs_after} />
        <ArrowRight className="mx-auto h-5 w-5 shrink-0 rotate-90 text-muted-foreground sm:rotate-0" aria-hidden />
        <PvCard title="Vai para" number={preview.target.order_number} client={preview.target.client_name}
          status={statusTarget} before={preview.target.total_before} after={preview.target.total_after}
          pairsBefore={preview.target.pairs_before} pairsAfter={preview.target.pairs_after} highlight />
      </div>

      {goes.length > 0 && (
        <div className="rounded-md border border-border bg-muted/30 p-3">
          <div className="mb-1 text-[11px] uppercase tracking-widest text-muted-foreground">Vai junto (nada é apagado)</div>
          <ul className="list-disc space-y-0.5 pl-4 text-xs">
            {goes.map((line) => <li key={line}>{line}</li>)}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">Nenhuma OP nova é criada. Estoque já baixado continua baixado.</p>
        </div>
      )}

      {preview.blockers.length > 0 && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3">
          <div className="mb-1 flex items-center gap-1 text-xs font-bold uppercase tracking-widest text-destructive">
            <Prohibit className="h-4 w-4" aria-hidden /> Não dá para mover
          </div>
          <ul className="space-y-1 text-xs">
            {preview.blockers.map((b) => <li key={b.code}>{b.message}</li>)}
          </ul>
        </div>
      )}

      {preview.warnings.length > 0 && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3">
          <div className="mb-1 flex items-center gap-1 text-xs font-bold uppercase tracking-widest text-amber-600 dark:text-amber-400">
            <AlertTriangle className="h-4 w-4" aria-hidden /> Confira antes
          </div>
          <ul className="space-y-1 text-xs">
            {preview.warnings.map((w) => (
              <li key={w.code}>{w.message}{w.detail ? <span className="text-muted-foreground"> {w.detail}</span> : null}</li>
            ))}
          </ul>
        </div>
      )}

      {preview.ok && preview.required_confirmations.filter((key) => key !== 'novo_pv').length > 0 && (
        <div className="space-y-2">
          {preview.required_confirmations.filter((key) => key !== 'novo_pv').map((key) => (
            <label key={key} className="flex min-h-11 cursor-pointer items-start gap-2 rounded-md border border-border p-2 text-xs">
              <Checkbox
                checked={Boolean(confirmations[key])}
                onCheckedChange={(value) => onToggleConfirmation(key, value === true)}
                aria-label={MOVE_CONFIRMATION_LABELS[key] || key}
                className="mt-0.5"
              />
              <span>{MOVE_CONFIRMATION_LABELS[key] || key}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
