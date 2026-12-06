import { useMemo } from 'react';
import { Warning as AlertTriangle, Cube as Box, Plus, Trash as Trash2, ArrowRight } from '@phosphor-icons/react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NumberInput } from '@/components/ui/number-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DirectComponentSelect } from '@/components/technical-sheets/sheetSelectors';
import { CONSUMPTION_SECTORS } from '@/lib/consumptionSector';
import { emptyDirectComponentLine, type DirectComponentLine } from '@/lib/directComponentGroup';
import { directComponentDisplayUnit, type DirectComponentLabelLike, type LiveProductLabelLike } from '@/lib/directComponentLabel';
import {
  directComponentLooksLikeStrap,
  findDuplicateDirectComponents,
  removeDuplicateDirectComponents,
  usedDirectComponentIds,
} from '@/lib/technicalSheetColorFollow';
import { cn } from '@/lib/utils';

type ProductLike = {
  id: string;
  group_id?: string | null;
  unit?: string | null;
  groupName?: string | null;
  product_groups?: { name?: string | null } | null;
};
type GroupLike = { id: string; name?: string | null };

/**
 * Componentes da ficha (ABS, fivelas, ilhós…) — SKU obrigatório.
 * Mesmo payload de antes (`direct_components`), com proteção contra SKU
 * repetido: o seletor bloqueia o que já está na ficha e um aviso oferece
 * remover as linhas repetidas (caso NL03/NL04, Elástico 6MM 3x).
 */
export function DirectComponentsEditor({
  lines,
  onChange,
  products,
  groups,
  liveProducts,
  onMoveToStrap,
}: {
  lines: DirectComponentLine[];
  onChange: (next: DirectComponentLine[]) => void;
  products: readonly ProductLike[];
  groups: readonly GroupLike[];
  liveProducts: readonly LiveProductLabelLike[];
  /** Converte a linha em tira (Range Aviamento) — cor escolhida no pedido. */
  onMoveToStrap?: (idx: number) => void;
}) {
  const duplicates = useMemo(() => findDuplicateDirectComponents(lines), [lines]);
  const repeatedIdx = useMemo(
    () => new Set(duplicates.flatMap((d) => d.indexes.slice(1))),
    [duplicates],
  );
  const hasBlankLine = lines.some((l) => !String(l?.product_id || '').trim());

  const patch = (idx: number, next: Partial<DirectComponentLine>) => {
    const arr = [...lines];
    arr[idx] = { ...arr[idx], ...next };
    onChange(arr);
  };

  return (
    <div className="space-y-3" data-testid="direct-components-editor">
      <div className="flex flex-wrap items-center gap-2">
        <Box className="h-3.5 w-3.5 text-primary" />
        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Componentes</span>
        {lines.length > 0 && (
          <Badge variant="secondary" className="text-[10px] font-semibold">
            {lines.length} {lines.length === 1 ? 'item' : 'itens'}
          </Badge>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Avulsos (ABS, fivelas, ilhós…). Cada item entra <strong className="text-foreground">uma vez</strong> com o
        SKU exato e <strong className="text-foreground">não muda de cor</strong> com o pedido. Tira ou elástico que
        deve acompanhar a cor vai em <strong className="text-foreground">Range Aviamento → Tiras</strong>.
        {' '}A unidade da quantidade vem do cadastro do item.
      </p>

      {duplicates.length > 0 && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-100 sm:flex-row sm:items-center sm:justify-between"
          data-testid="direct-components-duplicates"
        >
          <p className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {duplicates.map((d) => `“${d.label}” aparece ${d.indexes.length}x`).join(' · ')}. Cada linha debita de novo no estoque.
            </span>
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="shrink-0 border-amber-500/50 bg-background"
            onClick={() => onChange(removeDuplicateDirectComponents(lines))}
          >
            Remover repetidos (fica 1 de cada)
          </Button>
        </div>
      )}

      {lines.length === 0 ? (
        <div className="rounded-xl border border-dashed px-4 py-5 text-center text-xs text-muted-foreground">
          Nenhum componente avulso nesta ficha.
        </div>
      ) : (
        <ul className="space-y-2">
          {lines.map((comp, idx) => {
            const live = liveProducts.find((p) => p.id === comp.product_id);
            const unit = directComponentDisplayUnit(comp as DirectComponentLabelLike, live);
            const repeated = repeatedIdx.has(idx);
            const strapLike = directComponentLooksLikeStrap(comp);
            return (
              <li
                key={idx}
                data-direct-component-row
                className={cn(
                  'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-x-3 gap-y-2 rounded-xl border bg-card p-3 lg:grid-cols-[minmax(0,1fr)_110px_160px_auto]',
                  repeated && 'border-amber-500/60 bg-amber-500/5',
                )}
              >
                <div className="col-span-3 min-w-0 lg:col-span-1">
                  <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <Label className="text-xs text-muted-foreground">Componente {idx + 1}</Label>
                    {repeated && (
                      <span className="rounded-full bg-amber-500/15 px-2 py-px text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-200">
                        Repetido
                      </span>
                    )}
                    {strapLike && (
                      <span className="rounded-full bg-muted px-2 py-px text-[10px] font-semibold text-muted-foreground" title="Componentes não mudam de cor. Se deve seguir a cor principal, cadastre como tira.">
                        cor fixa
                      </span>
                    )}
                  </div>
                  <DirectComponentSelect
                    label={`Componente ${idx + 1}`}
                    hideLabel
                    value={comp.product_id || ''}
                    fallbackLabel={comp.product_name || ''}
                    fallbackGroupLabel={comp.group_name || ''}
                    usedProductIds={usedDirectComponentIds(lines, idx)}
                    onChange={(pid, pname, price, pUnit) => {
                      const prod = products.find((p) => p.id === pid);
                      const gid = prod?.group_id || null;
                      const gname = groups.find((g) => g.id === gid)?.name
                        || prod?.product_groups?.name
                        || prod?.groupName
                        || null;
                      const liveUnit = (pUnit || prod?.unit || '').toString().trim() || null;
                      patch(idx, {
                        product_id: pid,
                        product_name: pname,
                        unit_price: price,
                        unit: liveUnit,
                        group_id: gid,
                        group_name: gname,
                      });
                    }}
                  />
                </div>
                {strapLike && onMoveToStrap && (
                  <div
                    className="col-span-3 flex flex-col gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between lg:col-span-4"
                    data-testid="direct-component-move-to-strap"
                  >
                    <p className="min-w-0">
                      <strong>Elástico/tira muda de cor com o pedido.</strong> Aqui o componente é um SKU de cor fixa.
                      Como <em>tira</em>, a cor é escolhida no Pedido de Venda e o consumo, a compra e a reserva usam a cor do item.
                    </p>
                    <Button type="button" size="sm" className="shrink-0 gap-1.5" onClick={() => onMoveToStrap(idx)}>
                      <ArrowRight className="h-3.5 w-3.5" /> Mover para Tiras
                    </Button>
                  </div>
                )}
                <div>
                  <Label className="text-xs text-muted-foreground">
                    Qtd/par{unit ? <span className="font-mono"> ({unit})</span> : null}
                  </Label>
                  <NumberInput
                    value={comp.quantity || 0}
                    onChange={(v) => patch(idx, { quantity: v })}
                    className="mt-1 h-9 text-sm"
                    placeholder="0"
                    step={!unit || unit === 'un' ? '1' : '0.01'}
                  />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Setor de consumo</Label>
                  <Select
                    value={comp.consumption_sector || 'Aviamento'}
                    onValueChange={(sector) => patch(idx, { consumption_sector: sector })}
                  >
                    <SelectTrigger className="mt-1 h-9 text-sm"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {CONSUMPTION_SECTORS.map((sector) => <SelectItem key={sector} value={sector}>{sector}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-end">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remover componente ${idx + 1}`}
                    className="h-9 w-9 text-destructive hover:text-destructive"
                    onClick={() => {
                      const arr = [...lines];
                      arr.splice(idx, 1);
                      onChange(arr);
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-1.5"
          disabled={hasBlankLine}
          onClick={() => onChange([...lines, emptyDirectComponentLine()])}
        >
          <Plus className="h-3.5 w-3.5" /> Adicionar componente
        </Button>
        {hasBlankLine && (
          <span className="text-[11px] text-muted-foreground">Escolha o item da linha vazia antes de adicionar outra.</span>
        )}
      </div>
    </div>
  );
}
