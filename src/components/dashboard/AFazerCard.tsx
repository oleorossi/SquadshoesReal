import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, ListChecks } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Panel } from '@/components/ui/panel';
import { useAFazer } from '@/hooks/useAFazer';
import {
  A_FAZER_PRIORIDADES,
  countAFazerByPrioridade,
  formatAFazerGeneratedAt,
} from '@/lib/aFazer';

const PILL: Record<string, string> = {
  Urgente: 'text-primary',
  Hoje: 'text-amber-600 dark:text-amber-400',
  Atenção: 'text-muted-foreground',
};

export function AFazerCard() {
  const navigate = useNavigate();
  const { data: items = [], isLoading } = useAFazer();
  const counts = useMemo(() => countAFazerByPrioridade(items), [items]);
  const preview = items.slice(0, 4);
  const generatedLabel = formatAFazerGeneratedAt(items[0]?.generated_at);

  return (
    <Panel className="p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="section-label">A fazer</p>
          <h2 className="font-display text-xl tracking-tight">Prioridades da manhã</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {isLoading ? 'Carregando…' : `Gerada ${generatedLabel} · ${items.length} ${items.length === 1 ? 'item' : 'itens'}`}
          </p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => navigate('/a-fazer')}>
          Ver lista
          <ArrowRight className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div className="mt-3 flex flex-wrap gap-3 text-sm">
        {A_FAZER_PRIORIDADES.map((prioridade) => (
          <span key={prioridade} className={`tabular-nums ${PILL[prioridade]}`}>
            <strong>{isLoading ? '—' : counts[prioridade]}</strong> {prioridade}
          </span>
        ))}
      </div>

      {!isLoading && preview.length > 0 && (
        <ul className="mt-3 space-y-2">
          {preview.map((item) => (
            <li key={item.item_key}>
              <button
                type="button"
                className={`flex w-full items-start gap-2 text-left text-sm leading-snug ${item.link ? 'cursor-pointer hover:underline' : 'cursor-default'}`}
                onClick={() => item.link && navigate(item.link)}
                disabled={!item.link}
              >
                <ListChecks className={`mt-0.5 h-4 w-4 shrink-0 ${PILL[item.prioridade]}`} />
                <span className="min-w-0 font-medium">{item.descricao}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {!isLoading && items.length === 0 && (
        <p className="mt-3 text-sm text-muted-foreground">Nada pendente nesta lista de manhã.</p>
      )}
    </Panel>
  );
}
