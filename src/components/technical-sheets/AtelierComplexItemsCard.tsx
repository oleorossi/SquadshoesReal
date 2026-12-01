import { useEffect, useMemo, useState } from 'react';
import { CircleNotch as Loader2, Info, Warning } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import {
  COMPLEX_ITEM_SECTIONS,
  kitModeFor,
  listSheetComplexItems,
  markKey,
  sameMarks,
  suggestedSectorsForMarks,
  toggleAllStraps,
  toggleMark,
  validMarks,
  type ComplexItemMark,
  type ComplexItemOption,
  type ComplexItemsBomRow,
  type ComplexItemsSheetLike,
} from '@/lib/atelierComplexItems';
import { ATELIER_SECTOR_LABEL, type AtelierSector } from '@/lib/atelier';

export interface AtelierComplexItemsCardProps {
  sheet: ComplexItemsSheetLike;
  bom: ComplexItemsBomRow[];
  /** Marcação salva no banco. */
  savedMarks: ComplexItemMark[];
  /** A migration ainda não está no banco: só leitura com aviso. */
  unavailable?: boolean;
  loading?: boolean;
  saving?: boolean;
  /** Há alteração não salva na ficha: a marcação vale para a ficha salva. */
  dirty?: boolean;
  /** Costura/Aviamento já ligados nesta referência. */
  streetSectorsActive: AtelierSector[];
  /** Setores que a ficha suporta (para ligar junto quando nenhum está ligado). */
  supportedSectors: AtelierSector[];
  onSave: (marks: ComplexItemMark[], sectorsToActivate: AtelierSector[]) => void;
}

/**
 * "Itens do cabedal complexo" — na aba Ateliê da ficha. Uma caixa por linha
 * (tira, material do cabedal, componente, BOM). Só os itens marcados entram na
 * compra e na reserva antecipada; o restante segue a OP normal.
 */
export function AtelierComplexItemsCard({
  sheet,
  bom,
  savedMarks,
  unavailable,
  loading,
  saving,
  dirty,
  streetSectorsActive,
  supportedSectors,
  onSave,
}: AtelierComplexItemsCardProps) {
  const options = useMemo(() => listSheetComplexItems(sheet, bom), [sheet, bom]);
  const saved = useMemo(() => validMarks(savedMarks, options), [savedMarks, options]);
  const savedSig = saved.map(markKey).sort().join('|');
  const [marks, setMarks] = useState<ComplexItemMark[]>(saved);
  // Recarrega quando a marcação salva muda (assinatura estável, sem laço).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setMarks(saved), [savedSig]);

  const changed = !sameMarks(marks, saved);
  const marked = new Set(marks.map(markKey));
  const straps = options.filter((o) => o.kind === 'strap');
  const allStraps = straps.length > 0 && straps.every((s) => marked.has(markKey(s)));
  const savedMode = kitModeFor(saved.length, streetSectorsActive.length > 0);
  const disabled = !!unavailable || !!saving || !!dirty;

  const sectorsToActivate: AtelierSector[] =
    marks.length > 0 && streetSectorsActive.length === 0
      ? suggestedSectorsForMarks(marks).filter((s) => supportedSectors.includes(s))
      : [];

  const grouped = COMPLEX_ITEM_SECTIONS.map((section) => ({
    section,
    rows: options.filter((o) => o.section === section),
  })).filter((g) => g.rows.length > 0);

  return (
    <section
      aria-labelledby="atelie-itens-complexos"
      className="space-y-3 rounded-lg border border-border bg-card p-3 sm:p-4"
      data-testid="atelier-complex-items"
    >
      <header className="space-y-1">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h4 id="atelie-itens-complexos" className="text-sm font-bold text-foreground">
            Itens do cabedal complexo
          </h4>
          <span className="text-xs tabular-nums text-muted-foreground">
            {marks.length} de {options.length} marcados
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          Marque só o que vai para o Ateliê. A compra e a reserva antecipadas levam apenas estes
          itens; o resto entra na OP normal. Tira marcada é reservada para o Ateliê, mas a base dela
          continua no Pedido de tiras.
        </p>
      </header>

      {unavailable && (
        <p className="flex items-start gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          A marcação por item ainda não foi ativada no banco.
        </p>
      )}

      {!unavailable && savedMode === 'legacy' && !changed && (
        <p
          className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
          data-testid="atelier-complex-items-legacy"
        >
          <Warning className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            <strong>Marque os itens.</strong> Esta referência é cabedal complexo, mas nenhum item está
            marcado: hoje todo o material dela é comprado e reservado antes.
          </span>
        </p>
      )}

      {dirty && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          Salve a ficha antes de marcar: a marcação vale para a ficha salva.
        </p>
      )}

      {loading ? (
        <p className="text-xs text-muted-foreground">Carregando itens da ficha…</p>
      ) : options.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3 py-3 text-xs text-muted-foreground">
          A ficha ainda não tem tiras, material do cabedal, componentes nem BOM.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {straps.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-10 min-w-[44px] sm:h-9"
                disabled={disabled}
                onClick={() => setMarks((m) => toggleAllStraps(m, options))}
              >
                {allStraps ? 'Desmarcar as tiras' : `Marcar todas as tiras (${straps.length})`}
              </Button>
            )}
            {marks.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-10 sm:h-9"
                disabled={disabled}
                onClick={() => setMarks([])}
              >
                Limpar
              </Button>
            )}
          </div>

          <div className="space-y-3">
            {grouped.map(({ section, rows }) => (
              <fieldset key={section} className="space-y-1.5">
                <legend className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {section}
                </legend>
                <ul className="grid gap-1.5 md:grid-cols-2">
                  {rows.map((o) => (
                    <ItemRow
                      key={markKey(o)}
                      option={o}
                      checked={marked.has(markKey(o))}
                      disabled={disabled}
                      onToggle={() => setMarks((m) => toggleMark(m, o))}
                    />
                  ))}
                </ul>
              </fieldset>
            ))}
          </div>

          {sectorsToActivate.length > 0 && (
            <p className="flex items-start gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-foreground">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Ao salvar, a referência passa a ser cabedal complexo e liga{' '}
              {sectorsToActivate.map((s) => ATELIER_SECTOR_LABEL[s]).join(' e ')} no Ateliê.
            </p>
          )}

          {(changed || saving) && (
            <div className="sticky bottom-2 z-10 flex flex-wrap items-center justify-end gap-2 rounded-lg border border-border bg-background/95 p-2 shadow-sm backdrop-blur">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-10 sm:h-9"
                disabled={saving}
                onClick={() => setMarks(saved)}
              >
                Desfazer
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-10 sm:h-9"
                disabled={disabled}
                onClick={() => onSave(marks, sectorsToActivate)}
              >
                {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Salvar marcação
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function ItemRow({
  option,
  checked,
  disabled,
  onToggle,
}: {
  option: ComplexItemOption;
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const id = `cx-${option.kind}-${option.key}`;
  return (
    <li>
      <label
        htmlFor={id}
        className={cn(
          'flex min-h-[44px] cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-left transition-colors',
          checked
            ? 'border-foreground/50 bg-muted/60'
            : 'border-border bg-background hover:bg-muted/30',
          disabled && 'cursor-not-allowed opacity-60',
        )}
      >
        <Checkbox
          id={id}
          checked={checked}
          disabled={disabled}
          onCheckedChange={onToggle}
          aria-label={`Cabedal complexo (Ateliê): ${option.label}`}
          className="h-5 w-5"
        />
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-sm', checked ? 'font-semibold text-foreground' : 'text-foreground')}>
            {option.label}
          </span>
          {option.detail && (
            <span className="block truncate text-[11px] text-muted-foreground">{option.detail}</span>
          )}
        </span>
        {checked && (
          <span className="shrink-0 rounded-full bg-foreground px-2 py-0.5 text-[10px] font-semibold text-background">
            Ateliê
          </span>
        )}
      </label>
    </li>
  );
}
