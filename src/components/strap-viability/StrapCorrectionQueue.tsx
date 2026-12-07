import { useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { ArrowRight, ArrowsClockwise, CheckCircle, Warning, X } from '@phosphor-icons/react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { cn } from '@/lib/utils';
import { currentLocationPath } from '@/lib/avisoHref';
import { useStrapViabilityIssues } from '@/hooks/useStrapViability';
import {
  filterStrapViabilityIssues,
  groupStrapViabilityIssues,
  issueAffectedLabel,
  strapFixHref,
  type StrapViabilityIssue,
  type StrapViabilityIssueGroup,
} from '@/lib/strapViability';
import StrapViabilityFixDialog from './StrapViabilityFixDialog';

const FIX_TONE: Record<StrapViabilityIssueGroup['fix']['type'], string> = {
  trocar_prestador: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  liberar_comprar_pronto: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  cadastrar_variante: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  cadastrar_producao: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  abrir_ficha: 'border-border bg-muted text-foreground',
  abrir_pedido: 'border-border bg-muted text-foreground',
};

interface Props {
  /** Usado nos prints/testes; na tela vem do RPC. */
  issuesOverride?: StrapViabilityIssue[] | null;
}

export default function StrapCorrectionQueue({ issuesOverride }: Props) {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const returnTo = currentLocationPath(location.pathname, location.search);
  const query = useStrapViabilityIssues(issuesOverride == null);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<{ issue: StrapViabilityIssue; related: StrapViabilityIssue[] } | null>(null);

  const pv = searchParams.get('pv');
  const ficha = searchParams.get('ficha');
  const all = useMemo(() => issuesOverride ?? query.data ?? [], [issuesOverride, query.data]);
  const filtered = useMemo(() => filterStrapViabilityIssues(all, { pv, ficha, search }), [all, pv, ficha, search]);
  const groups = useMemo(() => groupStrapViabilityIssues(filtered), [filtered]);
  const pvCount = new Set(filtered.filter((i) => i.kind === 'pv').map((i) => i.sale_order_id)).size;
  const fichaCount = new Set(filtered.filter((i) => i.kind !== 'pv').map((i) => i.sheet_id)).size;
  const filterLabel = pv
    ? (all.find((i) => i.sale_order_id === pv)?.order_number ?? 'pedido')
    : ficha ? (all.find((i) => i.sheet_id === ficha)?.ref ?? 'ficha') : null;

  const clearFilter = () => setSearchParams((prev) => {
    const next = new URLSearchParams(prev);
    next.delete('pv'); next.delete('ficha');
    return next;
  }, { replace: true });

  if (issuesOverride == null && query.isLoading) {
    return <div className="space-y-3"><Skeleton className="h-20 w-full" /><Skeleton className="h-40 w-full" /><Skeleton className="h-40 w-full" /></div>;
  }
  if (issuesOverride == null && query.data === null) {
    return (
      <Alert>
        <Warning className="h-4 w-4" />
        <AlertTitle>Correção ainda não disponível</AlertTitle>
        <AlertDescription>A trava de tira inviável ainda não foi instalada no banco. Depois da atualização, esta fila mostra as fichas e pedidos com tira que não gera consumo, OC nem OS.</AlertDescription>
      </Alert>
    );
  }
  if (issuesOverride == null && query.isError) {
    return (
      <Alert variant="destructive">
        <Warning className="h-4 w-4" />
        <AlertTitle>Não foi possível carregar a fila</AlertTitle>
        <AlertDescription className="space-y-2">
          <p>{query.error instanceof Error ? query.error.message : 'Erro ao consultar.'}</p>
          <Button size="sm" variant="outline" onClick={() => query.refetch()}>Tentar novamente</Button>
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <section className="space-y-3" aria-label="Correção de tiras e componentes">
      <div className="rounded-lg border border-border bg-card p-3 sm:p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Fila de correção</p>
            <h2 className="mt-0.5 text-sm font-semibold">Tiras e componentes que não geram consumo, OC nem OS</h2>
            <p className="mt-1 text-xs text-muted-foreground">Agrupado pelo cadastro que resolve: uma correção libera várias fichas e pedidos.</p>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="secondary" className="font-mono">{groups.length} correções</Badge>
            <Badge variant="outline" className="font-mono">{pvCount} PVs · {fichaCount} fichas</Badge>
            {issuesOverride == null && (
              <Button size="icon" variant="ghost" className="h-9 w-9" aria-label="Atualizar" onClick={() => query.refetch()}>
                <ArrowsClockwise className={cn('h-4 w-4', query.isFetching && 'animate-spin')} />
              </Button>
            )}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Filtrar por referência, PV, tira ou cor"
            resultCount={filtered.length}
            totalCount={all.length}
            disableSlashFocus
            className="min-w-0 flex-1 basis-56"
          />
          {filterLabel && (
            <Button size="sm" variant="secondary" className="h-10 gap-1.5" onClick={clearFilter}>
              Só {filterLabel} <X className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>

      {groups.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border bg-card px-4 py-10 text-center">
          <CheckCircle className="h-8 w-8 text-success" weight="duotone" />
          <p className="text-sm font-semibold">Nada para corrigir</p>
          <p className="max-w-sm text-xs text-muted-foreground">Todas as tiras e componentes das fichas ativas e dos pedidos abertos geram consumo e ordem.</p>
        </div>
      ) : (
        <ul className="grid gap-3 xl:grid-cols-2">
          {groups.map((group) => (
            <li key={group.key} className="flex flex-col overflow-hidden rounded-lg border border-border bg-card">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border px-3 py-2.5 sm:px-4">
                <div className="min-w-0">
                  <p className="text-sm font-semibold leading-snug">{group.title}</p>
                  <p className="mt-0.5 text-xs text-destructive">{group.reason}</p>
                </div>
                <span className={cn('shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold', FIX_TONE[group.fix.type])}>
                  {group.fix.title}
                </span>
              </div>
              <div className="space-y-2 px-3 py-2.5 text-xs sm:px-4">
                {group.colors.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="mr-1 text-muted-foreground">Cores</span>
                    {group.colors.map((c) => <Badge key={c} variant="outline" className="h-5 px-1.5 text-[10px] font-medium">{c}</Badge>)}
                  </div>
                )}
                <p className="text-muted-foreground">{group.fix.detail}</p>
                <ul className="divide-y divide-border rounded-md border border-border">
                  {group.issues.slice(0, 6).map((issue, idx) => {
                    const href = strapFixHref(issue, returnTo);
                    return (
                      <li key={`${issue.kind}-${issue.sale_order_item_id ?? issue.sheet_id}-${issue.line_id ?? idx}`}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                        <span className="min-w-0 truncate">
                          <Badge variant="secondary" className="mr-1.5 h-4 px-1 text-[9px] uppercase">{issue.kind === 'pv' ? 'PV' : issue.kind === 'componente' ? 'Comp.' : 'Ficha'}</Badge>
                          <span className="font-mono font-semibold">{issueAffectedLabel(issue)}</span>
                          {issue.kind === 'pv' && issue.ref ? <span className="text-muted-foreground"> · {issue.ref}</span> : null}
                          <span className="text-muted-foreground"> · {issue.label}{issue.color ? ` · ${issue.color}` : ''}</span>
                        </span>
                        {href && (
                          <Link to={href} className="shrink-0 text-[11px] font-semibold text-primary hover:underline">Abrir</Link>
                        )}
                      </li>
                    );
                  })}
                  {group.issues.length > 6 && (
                    <li className="px-2.5 py-1.5 text-muted-foreground">+ {group.issues.length - 6} linhas: {group.affected.slice(0, 12).join(', ')}{group.affected.length > 12 ? '…' : ''}</li>
                  )}
                </ul>
              </div>
              <div className="mt-auto flex justify-end border-t border-border px-3 py-2 sm:px-4">
                <Button size="sm" className="h-10 gap-1.5" onClick={() => setSelected({ issue: group.issues[0], related: group.issues.slice(1) })}>
                  Corrigir <ArrowRight className="h-4 w-4" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <StrapViabilityFixDialog
        issue={selected?.issue ?? null}
        related={selected?.related}
        open={!!selected}
        onOpenChange={(open) => { if (!open) setSelected(null); }}
        onResolved={() => { if (issuesOverride == null) void query.refetch(); }}
      />
    </section>
  );
}
