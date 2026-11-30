import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, CheckCircle, Clock } from '@phosphor-icons/react';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Panel } from '@/components/ui/panel';
import { useAFazer, useActOnAFazer } from '@/hooks/useAFazer';
import { withReturnTo } from '@/lib/avisoHref';
import {
  A_FAZER_PRIORIDADES,
  countAFazerByPrioridade,
  formatAFazerGeneratedAt,
  groupAFazerItems,
  type AFazerItem,
  type AFazerPrioridade,
} from '@/lib/aFazer';

const PRIORIDADE_TONE: Record<AFazerPrioridade, string> = {
  Urgente: 'border-l-[3px] border-primary bg-primary/5',
  Hoje: 'border-l-[3px] border-amber-500 bg-amber-50 dark:bg-amber-950/30',
  Atenção: 'border-l-[3px] border-muted-foreground/40 bg-card',
};

const PRIORIDADE_PILL: Record<AFazerPrioridade, string> = {
  Urgente: 'bg-primary text-primary-foreground',
  Hoje: 'bg-amber-500 text-white',
  Atenção: 'bg-muted text-muted-foreground',
};

function AFazerRow({ item }: { item: AFazerItem }) {
  const navigate = useNavigate();
  const act = useActOnAFazer();
  const busy = act.isPending && act.variables?.itemKey === item.item_key;
  const open = () => {
    if (item.link) navigate(withReturnTo(item.link, '/a-fazer'));
  };

  return (
    <article
      className={`rounded-md px-4 py-3 ${PRIORIDADE_TONE[item.prioridade]} ${item.link ? 'cursor-pointer hover:brightness-[0.98]' : ''}`}
      onClick={item.link ? open : undefined}
      onKeyDown={item.link ? (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          open();
        }
      } : undefined}
      role={item.link ? 'link' : undefined}
      tabIndex={item.link ? 0 : undefined}
      aria-label={item.link ? `Abrir ${item.ref_label ?? item.categoria}` : undefined}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            <span>{item.categoria}</span>
            {item.ref_label && (
              <span className="font-mono normal-case tracking-normal text-foreground">{item.ref_label}</span>
            )}
          </div>
          <p className="text-sm font-medium text-foreground leading-snug">{item.descricao}</p>
          {item.porque && (
            <p className="text-xs text-muted-foreground leading-snug">{item.porque}</p>
          )}
        </div>
        <div
          className="flex shrink-0 flex-wrap items-center gap-1.5"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          {item.link && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={open}
            >
              Abrir
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => act.mutate({ itemKey: item.item_key, action: 'adiar' })}
          >
            <Clock className="h-3.5 w-3.5" />
            Adiar
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={() => act.mutate({ itemKey: item.item_key, action: 'feito' })}
          >
            <CheckCircle className="h-3.5 w-3.5" />
            Feito
          </Button>
        </div>
      </div>
    </article>
  );
}

export default function AFazer() {
  const { data: items = [], isLoading, isError, error, dataUpdatedAt } = useAFazer();
  const groups = useMemo(() => groupAFazerItems(items), [items]);
  const counts = useMemo(() => countAFazerByPrioridade(items), [items]);
  const generatedAt = items[0]?.generated_at;
  const generatedLabel = formatAFazerGeneratedAt(generatedAt);

  return (
    <div className="flex flex-col gap-6 page-enter editorial-stagger">
      <EditorialPageHeader
        sectionLabel="A FAZER · PRIORIDADES DA MANHÃ"
        title="A fazer"
        description="Lista gerada todo dia às 6:30, de segunda a sábado. Feito e adiar escondem o item até amanhã; se a pendência continuar, ela volta."
        meta={
          <>
            GERADA{' '}
            <strong>{generatedLabel}</strong>
            {' · '}
            <strong>{items.length}</strong> {items.length === 1 ? 'ITEM' : 'ITENS'}
          </>
        }
        kpis={
          <div className="grid grid-cols-3 gap-3 pt-3">
            {A_FAZER_PRIORIDADES.map((prioridade) => (
              <div key={prioridade} className="rounded-md border border-border/70 px-3 py-2">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{prioridade}</p>
                <p className="font-display text-2xl tabular-nums">{isLoading ? '—' : counts[prioridade]}</p>
              </div>
            ))}
          </div>
        }
      />

      {isLoading && (
        <p className="text-sm text-muted-foreground">Carregando as prioridades da manhã…</p>
      )}

      {isError && (
        <Panel className="p-4 text-sm text-destructive">
          Não foi possível carregar o painel A fazer
          {error instanceof Error ? `: ${error.message}` : '.'}
        </Panel>
      )}

      {!isLoading && !isError && items.length === 0 && (
        <EmptyState
          title="Nada pendente nesta lista"
          description="A próxima geração é amanhã às 6:30. Se alguma pendência continuar, ela volta a aparecer."
        />
      )}

      {A_FAZER_PRIORIDADES.map((prioridade) => {
        const rows = groups[prioridade];
        if (rows.length === 0) return null;
        return (
          <section key={prioridade} className="space-y-3">
            <div className="flex items-baseline gap-3">
              <span className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${PRIORIDADE_PILL[prioridade]}`}>
                {prioridade}
              </span>
              <h2 className="section-label">{rows.length} {rows.length === 1 ? 'item' : 'itens'}</h2>
            </div>
            <div className="space-y-2">
              {rows.map((item) => (
                <AFazerRow key={item.item_key} item={item} />
              ))}
            </div>
          </section>
        );
      })}

      {dataUpdatedAt > 0 && items.length > 0 && (
        <p className="text-xs text-muted-foreground">
          A lista não muda no meio do dia, mesmo se o restante do sistema avançar.
        </p>
      )}
    </div>
  );
}
