import type { ReactNode } from 'react';
import { Lock } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';
import { PERM_ACTIONS } from '@/lib/permissionModel';

export function initials(name: string): string {
  const parts = name.replace(/[-–].*$/, '').trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

export function titleCase(name: string): string {
  return name.trim().toLowerCase().replace(/(^|\s|-)(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase());
}

export function Avatar({ name, strong, className }: { name: string; strong?: boolean; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-mono text-sm font-bold',
        strong ? 'bg-foreground text-background' : 'border border-border bg-muted/60 text-muted-foreground',
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}

/** Letras V L E X $ com a mesma gramática em todas as vistas. */
export function Letters({ letters, className, compact }: { letters: string; className?: string; compact?: boolean }) {
  if (!letters) return <span className={cn('text-muted-foreground/50', className)} aria-label="Sem acesso">—</span>;
  if (compact) {
    return (
      <span className={cn('inline-flex font-mono text-xs font-bold tracking-tight', className)} aria-label={PERM_ACTIONS.filter((a) => letters.includes(a.letter)).map((a) => a.label).join(', ')}>
        {PERM_ACTIONS.filter((a) => letters.includes(a.letter)).map((a) => (
          <span key={a.key} className={cn(a.key === 'valores' && 'rounded-sm bg-[hsl(var(--warning-soft))] px-px text-[hsl(var(--warning-soft-foreground))]', a.key === 'excluir' && 'text-destructive')}>
            {a.letter.toUpperCase()}
          </span>
        ))}
      </span>
    );
  }
  return (
    <span className={cn('inline-flex gap-px font-mono text-2xs font-bold', className)} aria-label={PERM_ACTIONS.filter((a) => letters.includes(a.letter)).map((a) => a.label).join(', ')}>
      {PERM_ACTIONS.map((a) =>
        letters.includes(a.letter) ? (
          <span
            key={a.key}
            className={cn(
              'flex h-5 min-w-[1.1rem] items-center justify-center rounded-sm px-0.5',
              a.key === 'valores' ? 'bg-[hsl(var(--warning-soft))] text-[hsl(var(--warning-soft-foreground))]'
                : a.key === 'excluir' ? 'bg-destructive/10 text-destructive' : 'bg-muted text-foreground',
            )}
          >
            {a.letter.toUpperCase()}
          </span>
        ) : null,
      )}
    </span>
  );
}

export function LockedValue({ label = 'Valor restrito' }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-muted-foreground" aria-label={label} title={label}>
      <Lock className="h-3 w-3" weight="bold" aria-hidden />
      <span aria-hidden className="font-mono tracking-widest">•••</span>
    </span>
  );
}

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('font-mono text-2xs font-semibold uppercase tracking-[0.14em] text-muted-foreground', className)}>{children}</p>;
}

export function Segmented<T extends string>({
  items, value, onChange, label,
}: { items: ReadonlyArray<{ key: T; label: string; count?: number }>; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <nav aria-label={label} className="-mx-1 overflow-x-auto px-1">
      <ul className="flex min-w-max gap-1 rounded-lg border bg-muted/50 p-1">
        {items.map((s) => (
          <li key={s.key}>
            <button
              type="button"
              onClick={() => onChange(s.key)}
              aria-current={value === s.key ? 'page' : undefined}
              className={cn(
                'flex h-10 min-w-[4.5rem] items-center justify-center gap-1.5 rounded-md px-3 text-sm font-semibold transition-colors',
                value === s.key ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-background hover:text-foreground',
              )}
            >
              {s.label}
              {s.count != null && (
                <span className={cn('rounded px-1 font-mono text-2xs', value === s.key ? 'bg-background/20' : 'bg-background')}>{s.count}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function fmtDateBR(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

export function daysSince(iso: string | null, now = new Date()): number | null {
  if (!iso) return null;
  return Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000);
}
