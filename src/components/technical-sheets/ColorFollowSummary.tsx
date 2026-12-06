import { useMemo } from 'react';
import { Warning as AlertTriangle, Lock, Palette, ShoppingBag } from '@phosphor-icons/react';
import type { DirectComponentLine } from '@/lib/directComponentGroup';
import {
  buildColorFollowRows,
  type ColorFollowKind,
  type ColorFollowRow,
} from '@/lib/technicalSheetColorFollow';
import type { TechnicalStrapLineLike } from '@/lib/technicalStrapLines';
import { cn } from '@/lib/utils';

const COLUMNS: { kind: ColorFollowKind; title: string; hint: string; icon: typeof Palette }[] = [
  { kind: 'follows_main', title: 'Segue a cor principal', hint: 'Muda junto com a cor escolhida no pedido.', icon: Palette },
  { kind: 'chosen_on_order', title: 'Cor escolhida no pedido', hint: 'O vendedor escolhe a cor desta peça no PV.', icon: ShoppingBag },
  { kind: 'fixed', title: 'Fixo — não muda de cor', hint: 'Sempre o mesmo SKU, em qualquer cor do par.', icon: Lock },
];

/**
 * Resumo só-leitura: o que acompanha a cor principal na ficha.
 * Usa as mesmas regras do PV (`strapColorMode`, `strapMaterialMode`).
 */
export function ColorFollowSummary({
  hasStraps,
  strapLines,
  directComponents,
  groupNameById,
  upperLabel,
  className,
}: {
  hasStraps: boolean;
  strapLines: readonly (TechnicalStrapLineLike & { label?: string | null; group_name?: string | null })[] | null | undefined;
  directComponents: readonly DirectComponentLine[] | null | undefined;
  groupNameById?: ReadonlyMap<string, string>;
  /** Material do cabedal (define a cor principal). */
  upperLabel?: string | null;
  className?: string;
}) {
  const rows = useMemo(
    () => buildColorFollowRows({ hasStraps, strapLines, directComponents, groupNameById }),
    [hasStraps, strapLines, directComponents, groupNameById],
  );
  const byKind = (kind: ColorFollowKind) => rows.filter((r) => r.color === kind);

  return (
    <section
      aria-labelledby="color-follow-title"
      data-testid="color-follow-summary"
      className={cn('min-w-0 rounded-xl border bg-card p-4', className)}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="color-follow-title" className="text-sm font-semibold">O que acompanha a cor principal</h3>
        <p className="text-xs text-muted-foreground">
          Cor principal = cor do <strong className="text-foreground">cabedal</strong>
          {upperLabel ? <> ({upperLabel})</> : null} escolhida no pedido.
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">Sem tiras nem componentes avulsos: só o cabedal define a cor.</p>
      ) : (
        <div className="mt-3 grid min-w-0 grid-cols-1 gap-3 xl:grid-cols-3">
          {COLUMNS.map((col) => {
            const items = byKind(col.kind);
            const Icon = col.icon;
            return (
              <div key={col.kind} className={cn('min-w-0 rounded-lg border bg-muted/20 p-3', items.length === 0 && 'hidden xl:block')} data-color-follow-column={col.kind}>
                <div className="flex items-center gap-2">
                  <Icon className="h-3.5 w-3.5 text-primary" />
                  <span className="text-xs font-semibold">{col.title}</span>
                  <span className="ml-auto font-mono text-xs text-muted-foreground tabular-nums">{items.length}</span>
                </div>
                <p className="mt-0.5 text-[11px] text-muted-foreground">{col.hint}</p>
                {items.length === 0 ? (
                  <p className="mt-2 text-[11px] text-muted-foreground/80">—</p>
                ) : (
                  <ul className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2 xl:grid-cols-1">
                    {items.map((row) => <FollowItem key={row.key} row={row} />)}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function FollowItem({ row }: { row: ColorFollowRow }) {
  return (
    <li className={cn('min-w-0 rounded-md border bg-background px-2.5 py-1.5', row.warning && 'border-amber-500/50')}>
      <div className="flex items-center gap-1.5">
        <span className="shrink-0 rounded bg-muted px-1.5 py-px text-[9px] font-bold uppercase tracking-wider text-muted-foreground">{row.section}</span>
        <span className="min-w-0 truncate text-xs font-semibold">{row.label}</span>
      </div>
      {(row.detail || row.material) && (
        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
          {[row.detail, row.material].filter(Boolean).join(' · ')}
        </p>
      )}
      {row.warning && (
        <p className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
          <AlertTriangle className="h-3 w-3 shrink-0" /> {row.warning}
        </p>
      )}
    </li>
  );
}
