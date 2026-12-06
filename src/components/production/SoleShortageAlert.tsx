import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Warning as AlertTriangle } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';
import { useMinWidth } from '@/hooks/useMinWidth';
import { fetchSoleShortage, summarizeShortage } from '@/lib/soleInjectionPlan';

/**
 * Aviso de numeração de solado em falta — antes de lançar a Solagem / liberar OP.
 *
 * Só AVISA (regra do dono): a Solagem continua lançando só o saldo e o resto
 * vira furo, que a próxima entrada baixa. Nenhum setor é travado aqui.
 * Some sozinho quando não há falta. Funciona no iPhone (operacional).
 */
export function SoleShortageAlert({ orderIds, className, compact = false }: {
  orderIds: string[];
  className?: string;
  compact?: boolean;
}) {
  // A análise de injeção é só iPad/desktop: no iPhone o aviso não leva até lá.
  const wide = useMinWidth(768);
  const ids = useMemo(() => [...new Set(orderIds.filter(Boolean))].sort(), [orderIds]);
  const { data } = useQuery({
    queryKey: ['sole_shortage_for_orders', ids],
    queryFn: () => fetchSoleShortage(ids),
    enabled: ids.length > 0,
    staleTime: 30_000,
  });
  const groups = useMemo(() => summarizeShortage(data?.rows ?? []), [data]);
  const withShortage = groups.filter((g) => g.falta > 0);
  if (withShortage.length === 0) return null;

  const total = withShortage.reduce((a, g) => a + g.falta, 0);
  const ops = new Set(withShortage.flatMap((g) => g.ops));

  return (
    <div
      role="status"
      data-sole-shortage-alert
      className={cn('rounded-lg border border-warning/50 bg-warning/[0.08] p-3 text-sm', className)}
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" weight="fill" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-2">
          <p className="font-semibold leading-snug">
            Falta solado em {ops.size} {ops.size === 1 ? 'OP' : 'OPs'}: {total.toLocaleString('pt-BR')} pares sem estoque
          </p>
          <p className="text-xs text-muted-foreground leading-snug">
            Pode lançar: a Solagem baixa só o saldo e o resto fica como furo até a entrada do solado.
          </p>
          <ul className="space-y-1.5">
            {withShortage.slice(0, compact ? 2 : 6).map((g) => (
              <li key={g.product_id} className="space-y-1">
                <p className="text-xs font-medium">{g.label}</p>
                <div className="flex flex-wrap gap-1">
                  {g.sizes.map((s) => (
                    <span
                      key={s.size_key}
                      className="inline-flex items-baseline gap-1 rounded-md border border-warning/40 bg-card px-1.5 py-0.5 font-mono text-xs tabular-nums"
                      title={`Precisa ${s.precisa} · físico ${s.fisico}`}
                    >
                      <span className="text-muted-foreground">{s.size_key}</span>
                      <span className="font-semibold">−{s.falta.toLocaleString('pt-BR')}</span>
                    </span>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          {!compact && wide && (
            <Link to="/solados?visao=injecao" className="inline-block text-xs underline underline-offset-2 text-muted-foreground hover:text-foreground">
              Ver solicitação de injeção
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

export default SoleShortageAlert;
