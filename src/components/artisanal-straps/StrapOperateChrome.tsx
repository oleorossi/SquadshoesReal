import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { DotsThree } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { formatMeters, type ArtisanalStrapNeedLine } from '@/lib/artisanalStrapNeeds';
import {
  groupOpenStrapShortages,
  strapShortageActionLabel,
  type StrapMeterBreakdown,
  type StrapOperateKind,
} from '@/lib/strapOperateView';
import { cn } from '@/lib/utils';

const PHONE_SEGMENTS = [
  { value: 'necessidade', label: 'Necessidade' },
  { value: 'producao', label: 'Produzir' },
  { value: 'variantes', label: 'Estoque' },
  { value: 'demandas', label: 'Reposição' },
] as const;

export interface StrapDeskDestination {
  value: string;
  label: string;
  badge?: number;
}

export function StrapDeskKpis({ items }: { items: Array<[string, number | string]> }) {
  if (items.length === 0) return null;
  return (
    <div className={cn(
      'hidden gap-px overflow-hidden rounded-lg border border-border bg-border md:grid',
      items.length > 2 ? 'md:grid-cols-4' : 'md:grid-cols-2',
    )}>
      {items.map(([label, value]) => (
        <div key={label} className="bg-card px-3 py-3">
          <p className="font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{label}</p>
          <p className="font-mono text-xl font-bold tabular-nums text-foreground">{value}</p>
        </div>
      ))}
    </div>
  );
}

export function StrapFocusLine({ text }: { text: string }) {
  if (!text) return null;
  return (
    <p className="hidden min-w-0 truncate text-sm md:block md:min-w-0 md:flex-1">
      <span className="font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Tira em foco</span>
      <span className="text-muted-foreground"> · </span>
      <span className="font-medium text-foreground">{text}</span>
    </p>
  );
}

function useScrollEdges(dep: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      setEdges({
        left: el.scrollLeft > 2,
        right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2,
      });
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, [dep]);
  return { ref, edges };
}

function ScrollFade({ edge }: { edge: 'left' | 'right' }) {
  return (
    <div
      aria-hidden
      className={cn(
        'pointer-events-none absolute inset-y-0 w-8',
        edge === 'left' ? 'left-0 bg-gradient-to-r from-background to-transparent' : 'right-0 bg-gradient-to-l from-background to-transparent',
      )}
    />
  );
}

export function StrapDeskNav({
  value,
  items,
  onChange,
}: {
  value: string;
  items: StrapDeskDestination[];
  onChange: (value: string) => void;
}) {
  const { ref, edges } = useScrollEdges(items.map((item) => item.value).join('|'));
  return (
    <div className="relative hidden w-full min-w-0 max-w-full md:block" aria-label="Seções de Tiras">
      <div ref={ref} className="w-full overflow-x-auto overscroll-x-contain">
      <div className="flex w-max min-w-full gap-0.5 rounded-lg border border-border/50 bg-muted/40 p-1" role="tablist">
        {items.map((item) => {
          const selected = item.value === value;
          return (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => onChange(item.value)}
              className={cn(
                'flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                selected ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {item.label}
              {item.badge ? (
                <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary/15 px-1 text-xs font-bold leading-none text-primary">
                  {item.badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      </div>
      {edges.left && <ScrollFade edge="left" />}
      {edges.right && <ScrollFade edge="right" />}
    </div>
  );
}

function PhoneMenu({
  canConfigure,
  onConfigure,
  onCadastro,
  onSimulacao,
  onCorrecao,
  onRefresh,
}: {
  canConfigure: boolean;
  onConfigure: () => void;
  onCadastro: () => void;
  onSimulacao: () => void;
  onCorrecao: () => void;
  onRefresh: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="icon" className="h-11 w-11 shrink-0" aria-label="Mais ações de tiras">
          <DotsThree className="h-5 w-5" weight="bold" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {canConfigure && (
          <DropdownMenuItem onSelect={onConfigure}>Configurar tira</DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={onCadastro}>Cadastro</DropdownMenuItem>
        <DropdownMenuItem onSelect={onSimulacao}>Histórico e simulação</DropdownMenuItem>
        <DropdownMenuItem onSelect={onCorrecao}>Correção</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/terceirizados?tab=tiras">Reserva de napa e OC</Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onRefresh}>Atualizar</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function StrapPhoneOperate({
  missingM,
  orderCount,
  loading,
  failed = false,
  kind,
  focusLine,
  reviewCount,
  pendingRecipes,
  onProduce,
  onReview,
  onRecipes,
  canConfigure,
  onConfigure,
  onCadastro,
  onSimulacao,
  onCorrecao,
  onRefresh,
  segment,
  onSegment,
}: {
  missingM: number;
  orderCount: number;
  loading: boolean;
  failed?: boolean;
  kind: StrapOperateKind;
  focusLine: string;
  reviewCount: number;
  pendingRecipes: number;
  onProduce: () => void;
  onReview: () => void;
  onRecipes: () => void;
  canConfigure: boolean;
  onConfigure: () => void;
  onCadastro: () => void;
  onSimulacao: () => void;
  onCorrecao: () => void;
  onRefresh: () => void;
  segment: string;
  onSegment: (value: string) => void;
}) {
  const covered = !loading && !failed && kind === 'ok';
  const pending = [
    reviewCount > 0 ? { key: 'review', label: `Aguardando revisão ${reviewCount}`, onClick: onReview } : null,
    pendingRecipes > 0 ? { key: 'recipes', label: `Receitas pendentes ${pendingRecipes}`, onClick: onRecipes } : null,
  ].filter((item): item is { key: string; label: string; onClick: () => void } => item != null);

  return (
    <div className="space-y-2 md:hidden">
      <section className="overflow-hidden rounded-lg border border-border bg-card" aria-label="Resumo do que falta">
        <div className="border-l-4 border-primary px-3 py-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
                {covered ? 'Coberto' : 'Falta'}
              </p>
              <p className={cn(
                'font-display text-4xl leading-none tabular-nums',
                covered ? 'text-foreground' : 'text-primary',
              )}>
                {loading || failed ? '—' : formatMeters(missingM)}
                <span className="ml-1 text-lg">m</span>
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {loading ? 'Calculando pedidos' : failed ? 'A falta não respondeu' : covered ? 'Nada em falta nos pedidos ativos' : `${orderCount} ${orderCount === 1 ? 'pedido' : 'pedidos'}`}
              </p>
            </div>
            <PhoneMenu
              canConfigure={canConfigure}
              onConfigure={onConfigure}
              onCadastro={onCadastro}
              onSimulacao={onSimulacao}
              onCorrecao={onCorrecao}
              onRefresh={onRefresh}
            />
          </div>
          {!covered && !loading && !failed && (
            <div className="mt-3 flex items-center gap-2">
              {kind === 'pedir' ? (
                <Button asChild variant="editorial-red" className="min-h-11">
                  <Link to="/terceirizados?tab=tiras">Pedir</Link>
                </Button>
              ) : (
                <Button type="button" variant="editorial-red" className="min-h-11" onClick={onProduce}>
                  Produzir
                </Button>
              )}
              {kind === 'pedir' ? (
                <button type="button" onClick={onProduce} className="min-h-11 px-2 text-sm font-semibold text-primary">
                  Produzir
                </button>
              ) : (
                <Link to="/terceirizados?tab=tiras" className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-primary">
                  Pedir
                </Link>
              )}
            </div>
          )}
        </div>
        {focusLine ? (
          <p className="truncate border-t border-border px-3 py-2 text-xs">
            <span className="font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Tira em foco</span>
            <span className="text-muted-foreground"> · </span>
            <span className="font-medium text-foreground">{focusLine}</span>
          </p>
        ) : null}
        {pending.length > 0 && (
          <div className="flex flex-wrap gap-2 border-t border-border px-3 py-2">
            {pending.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={item.onClick}
                className="min-h-11 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-primary"
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </section>

      <div className="grid grid-cols-4 gap-1" role="tablist" aria-label="Operar tiras">
        {PHONE_SEGMENTS.map((item) => {
          const selected = segment === item.value;
          return (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => onSegment(item.value)}
              className={cn(
                'min-h-11 rounded-md px-1 text-[11px] font-semibold leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                selected ? 'bg-foreground text-background' : 'border border-border bg-card text-muted-foreground',
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function FilterChip({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onClick}
      className={cn(
        'max-w-full min-w-0 min-h-11 shrink-0 truncate rounded-md px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:min-h-8',
        selected ? 'bg-foreground text-background' : 'border border-border bg-card text-foreground',
      )}
    >
      {children}
    </button>
  );
}

export function StrapChipRow({
  label,
  value,
  options,
  onChange,
  formatOption,
}: {
  label: string;
  value: string | null;
  options: string[];
  onChange: (value: string | null) => void;
  formatOption?: (value: string) => string;
}) {
  if (options.length === 0) return null;
  const labelOf = formatOption ?? ((option: string) => option);
  return (
    <div className="flex w-full min-w-0 items-start gap-2">
      <span className="w-14 shrink-0 pt-3.5 font-mono text-[9px] font-bold uppercase tracking-[0.12em] text-muted-foreground">{label}</span>
      <div
        className="flex min-w-0 flex-1 flex-wrap gap-1"
        role="listbox"
        aria-label={`Filtrar por ${label}`}
      >
        <FilterChip selected={value == null} onClick={() => onChange(null)}>Todas</FilterChip>
        {options.map((option) => (
          <FilterChip
            key={option}
            selected={value === option}
            onClick={() => onChange(value === option ? null : option)}
          >
            {labelOf(option)}
          </FilterChip>
        ))}
      </div>
    </div>
  );
}

export function StrapMeterBreakdownView({
  scopeLabel,
  scopeParts,
  breakdown,
}: {
  scopeLabel: string;
  /** Cada filtro ativo. Quebra só entre segmentos, nunca no meio de um. */
  scopeParts?: string[];
  breakdown: StrapMeterBreakdown;
}) {
  const parts = scopeParts ?? (scopeLabel === 'Todas' ? [] : [scopeLabel]);
  return (
    <section className="overflow-hidden rounded-lg border border-border bg-card" aria-label="Metragem de tira">
      <div className="border-l-4 border-primary px-3 py-3">
        <p className="flex flex-wrap gap-x-1 font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
          <span className="whitespace-nowrap">Tira necessária</span>
          {parts.length === 0 ? (
            <span className="whitespace-nowrap">· todas</span>
          ) : parts.map((part, index) => (
            <span key={`${index}-${part}`} className="max-w-full min-w-0 truncate whitespace-nowrap">· {part}</span>
          ))}
        </p>
        <p className="font-display text-3xl leading-none tabular-nums text-foreground">
          {formatMeters(breakdown.totalM)}
          <span className="ml-1 text-lg">m</span>
        </p>
      </div>
      {breakdown.rows.length > 0 && (
        <ul className="divide-y divide-border border-t border-border">
          {breakdown.rows.map((row) => (
            <li key={row.key} className="flex min-h-11 items-center justify-between gap-3 px-3">
              <span className="min-w-0 truncate text-sm text-foreground">{row.label}</span>
              <span className="shrink-0 font-mono text-sm font-bold tabular-nums text-foreground">{formatMeters(row.meters)} m</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function StrapShortageList({ lines }: { lines: ArtisanalStrapNeedLine[] }) {
  const groups = groupOpenStrapShortages(lines);
  if (groups.length === 0) {
    return (
      <p className="rounded-lg border border-border bg-card px-3 py-4 text-sm text-muted-foreground">
        Nada em falta nos pedidos ativos.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
      {groups.map((group) => {
        const action = strapShortageActionLabel(group.action);
        return (
          <li key={group.key}>
            <Link
              to={group.href}
              className="flex min-h-11 items-center gap-3 px-3 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              aria-label={`${group.family}, ${group.measure}, ${group.napa}, ${group.color}, ${formatMeters(group.missingM)} metros. ${action}`}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-foreground">{group.family}</span>
                <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                  {group.measure} · {group.napa} · {group.color}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block font-mono text-sm font-bold tabular-nums text-primary">{formatMeters(group.missingM)} m</span>
                <span className="block text-[11px] font-semibold text-foreground">{action}</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
