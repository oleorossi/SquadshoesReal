import { Link } from 'react-router-dom';
import {
  Path as RouteIcon,
  Scissors,
  ClipboardText as ClipboardCheck,
  Kanban,
  Warning as AlertTriangle,
  ListChecks,
  Factory,
  Lock,
  PushPin as Pin,
  Sparkle as Sparkles,
} from '@phosphor-icons/react';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Panel } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { StatCard, StatGrid } from '@/components/ui/stat-card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAtelierCatalog } from '@/hooks/useAtelier';
import { useProductionSequence } from '@/hooks/useProductionSequence';

const fmtDay = (iso: string | null) =>
  iso
    ? new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
    : '—';

const SHORTCUTS = [
  { to: '/producao/corte-lookahead', label: 'Fila de Corte', icon: Scissors, hint: 'Liberar itens sem OP' },
  { to: '/motor?tab=plano&view=dia', label: 'Fila do dia', icon: ClipboardCheck, hint: 'Carga por dia' },
  { to: '/producao/gestao?aba=quadro', label: 'Quadro da Gestão', icon: Kanban, hint: 'Kanban / apontar' },
  { to: '/producao/estouro', label: 'Estouro', icon: AlertTriangle, hint: 'Acima da capacidade' },
  { to: '/producao/gestao?aba=setores', label: 'Apontar por setor', icon: ListChecks, hint: 'Gestão · setor a setor' },
  { to: '/motor?tab=capacidade', label: 'Capacidade e equipe', icon: Factory, hint: 'Capacidade pares/dia' },
  { to: '/terceirizados?tab=modelos', label: 'Ateliê (cadastro)', icon: Sparkles, hint: 'Refs de cabedal complexo' },
] as const;

/**
 * Sequência / Liberação — porta da Produção (specs/sequencia-producao.md).
 * Ordem oficial (motor): pin → congelados → cor em andamento → urgentes →
 * semana de faturamento → dentro da semana, COR a COR (cor → ref), com complexo
 * e simples se alternando dentro da mesma cor e a Montagem sem parar.
 * Item bloqueado (material, solado, cabedal no prestador) não segura a cor.
 */
export default function ProducaoSequencia() {
  const { data: rows = [], isLoading, isError, refetch } = useProductionSequence();
  const { data: atelierCatalog = [], isLoading: atelierLoading } = useAtelierCatalog();

  const frozenCount = rows.filter((r) => r.isFrozen).length;
  const pinnedCount = rows.filter((r) => r.isPinned).length;
  const blockedCount = rows.filter((r) => r.blockReason).length;
  const catalogEmpty = !atelierLoading && atelierCatalog.length === 0;

  return (
    <div className="space-y-4">
      <EditorialPageHeader
        sectionLabel="Produção"
        title="Sequência / Liberação"
        description="Ordem única do motor — fixados e congelados primeiro, depois a cor que já está no corte e os urgentes; em seguida a semana de faturamento. Dentro da semana o motor produz cor a cor: a cor que fecha faturamento antes vem primeiro, sem prioridade de cliente. Alterna cabedal complexo e simples dentro da mesma cor e só traz outra cor quando a Montagem ia parar. Item sem material, solado ou cabedal não segura a cor. A agenda por setor e a Fila de Corte seguem esta mesma ordem."
        actions={(
          <Button asChild variant="outline" size="sm" className="h-9">
            <Link to="/producao/corte-lookahead">
              <Scissors className="h-4 w-4" />
              Liberar Corte
            </Link>
          </Button>
        )}
      />

      {!isLoading && !isError && (
        <StatGrid>
          <StatCard label="Na sequência" value={String(rows.length)} hint="OPs na ordem oficial" />
          <StatCard label="Congeladas" value={String(frozenCount)} hint="Já apontaram 1º setor" tone="warning" />
          <StatCard label="Pinadas" value={String(pinnedCount)} hint="Exceção humana" />
          <StatCard label="Porta bloqueia" value={String(blockedCount)} hint="Ateliê ou material de corte" tone="destructive" />
        </StatGrid>
      )}

      {catalogEmpty && (
        <div className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-foreground">
            Catálogo de cabedal complexo está vazio — a porta Ateliê não distingue refs complexas até cadastrar em Ateliê.
          </p>
          <Button asChild variant="outline" size="sm" className="h-8 shrink-0">
            <Link to="/terceirizados?tab=modelos">Abrir cadastro</Link>
          </Button>
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {SHORTCUTS.map((s) => (
          <Link
            key={s.to}
            to={s.to}
            className="flex items-start gap-3 rounded-lg border border-border/60 bg-card px-3 py-2.5 transition-colors hover:bg-muted/40"
          >
            <s.icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-foreground">{s.label}</span>
              <span className="block text-xs text-muted-foreground">{s.hint}</span>
            </span>
          </Link>
        ))}
      </div>

      <Panel flush>
        {isLoading ? (
          <div className="space-y-2 p-4">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-2/3" />
          </div>
        ) : isError ? (
          <div className="p-6 text-center">
            <p className="text-sm text-destructive">Não foi possível carregar a sequência.</p>
            <Button type="button" variant="outline" size="sm" className="mt-3 h-9" onClick={() => refetch()}>
              Tentar de novo
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={RouteIcon}
            title="Nenhuma OP na fila"
            description="Libere itens pela Fila de Corte ou aguarde OPs entrarem em produção."
            action={(
              <Button asChild size="sm" className="h-9">
                <Link to="/producao/corte-lookahead">Abrir Fila de Corte</Link>
              </Button>
            )}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-12">#</TableHead>
                <TableHead>OP</TableHead>
                <TableHead>Ref</TableHead>
                <TableHead>Cor</TableHead>
                <TableHead>Semana</TableHead>
                <TableHead className="text-right" title="Pares já produzidos do PV">Produzido PV</TableHead>
                <TableHead>Flags</TableHead>
                <TableHead>Porta</TableHead>
                <TableHead>Motivo</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.orderId}>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {r.sequencePosition}
                  </TableCell>
                  <TableCell>
                    <Link
                      to={`/orders?q=${encodeURIComponent(r.orderNumber || r.orderId)}`}
                      className="font-medium text-foreground underline-offset-2 hover:underline"
                    >
                      {r.orderNumber || '—'}
                    </Link>
                  </TableCell>
                  <TableCell className="font-mono text-xs">{r.referenceCode || '—'}</TableCell>
                  <TableCell>{r.color || '—'}</TableCell>
                  <TableCell className="tabular-nums text-sm" title={r.projectedCompletion ? `Fim previsto ${fmtDay(r.projectedCompletion)}` : undefined}>{fmtDay(r.billingAnchor ?? r.dueDate)}</TableCell>
                  <TableCell className="text-right tabular-nums text-sm">
                    {Math.round((r.closeScore || 0) * 100)}%
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {r.itemClass === 'complexo' && (
                        <Badge variant="outline" className="normal-case tracking-normal text-[10px]">Complexo</Badge>
                      )}
                      {r.isUrgent && (
                        <Badge variant="destructive-soft" className="normal-case tracking-normal text-[10px]">Urgente</Badge>
                      )}
                      {r.isPinned && (
                        <Badge variant="outline" className="normal-case tracking-normal text-[10px] gap-0.5">
                          <Pin className="h-3 w-3" />
                          Pin
                        </Badge>
                      )}
                      {r.isFrozen && (
                        <Badge variant="warning-soft" className="normal-case tracking-normal text-[10px] gap-0.5">
                          <Lock className="h-3 w-3" />
                          Congelada
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="max-w-[18rem] text-xs text-muted-foreground">
                    {r.blockReason ? (
                      <Badge variant="destructive-soft" className="normal-case tracking-normal font-medium whitespace-normal text-left">
                        {r.blockReason}
                      </Badge>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                  <TableCell className="max-w-[16rem] text-xs text-muted-foreground">
                    {r.positionReason || '—'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
    </div>
  );
}
