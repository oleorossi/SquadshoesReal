import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CaretDown, DownloadSimple, FileCsv, FilePdf, FileXls, FunnelSimple, ShoppingCart, X,
} from '@phosphor-icons/react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { EmptyState } from '@/components/ui/empty-state';
import { Panel } from '@/components/ui/panel';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SearchInput } from '@/components/ui/search-input';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn, formatCurrency, formatMoney } from '@/lib/utils';
import {
  EMPTY_FILTERS, NO_SUPPLIER_LABEL, buildFilterOptions, filterLines, formatQty, groupLines,
  hasActiveFilters, summarizeLines, unitDisplay,
  type FilterOption, type GroupBy, type ItemFilters, type PurchaseItemLine, type QtyByUnit,
} from '@/lib/purchaseItemLines';
import type { ExportKind } from '@/lib/purchaseItemLinesExport';

const GROUP_OPTIONS: { value: GroupBy; label: string }[] = [
  { value: 'pedido', label: 'Pedido' },
  { value: 'fornecedor', label: 'Fornecedor' },
  { value: 'cor', label: 'Cor' },
  { value: 'tipo', label: 'Tipo' },
  { value: 'lista', label: 'Lista' },
];

type FilterKey = 'pvs' | 'fornecedores' | 'cores' | 'tipos' | 'status';

const FILTER_META: { key: FilterKey; label: string; optKey: 'pvs' | 'fornecedores' | 'cores' | 'tipos' | 'status' }[] = [
  { key: 'pvs', label: 'Pedido', optKey: 'pvs' },
  { key: 'fornecedores', label: 'Fornecedor', optKey: 'fornecedores' },
  { key: 'cores', label: 'Cor', optKey: 'cores' },
  { key: 'tipos', label: 'Tipo', optKey: 'tipos' },
  { key: 'status', label: 'Status', optKey: 'status' },
];

function qtyText(q: QtyByUnit): string {
  return q.map((x) => `${formatQty(x.qty, x.unit)} ${unitDisplay(x.unit, x.qty)}`).join(' · ') || '—';
}

function FilterChip({
  label, options, selected, onChange,
}: { label: string; options: FilterOption[]; selected: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const active = selected.length > 0;
  const summary = selected.length === 1 ? selected[0] : selected.length > 1 ? `${selected.length}` : '';
  const toggle = (v: string) => onChange(selected.includes(v) ? selected.filter((s) => s !== v) : [...selected, v]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Filtrar por ${label}`}
          className={cn(
            'inline-flex min-h-[40px] max-w-full items-center gap-1.5 border-[1.5px] px-3 text-sm transition-colors md:min-h-[34px]',
            active ? 'border-foreground bg-foreground text-background' : 'border-foreground/25 bg-background text-foreground hover:border-foreground/60',
          )}
        >
          <span className="font-semibold">{label}</span>
          {summary && <span className="max-w-[9rem] truncate font-normal opacity-90">· {summary}</span>}
          <CaretDown className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(20rem,calc(100vw-2rem))] p-0">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{label}</span>
          {active && (
            <button type="button" className="text-xs text-primary hover:underline" onClick={() => onChange([])}>Limpar</button>
          )}
        </div>
        <div className="max-h-72 overflow-y-auto py-1">
          {options.length === 0 && <p className="px-3 py-3 text-sm text-muted-foreground">Nada para filtrar.</p>}
          {options.map((o) => (
            <label key={o.value} className="flex min-h-[42px] cursor-pointer items-center gap-3 px-3 py-1.5 hover:bg-muted/60">
              <Checkbox checked={selected.includes(o.value)} onCheckedChange={() => toggle(o.value)} />
              {o.hex && <span className="h-3 w-3 shrink-0 rounded-full border border-foreground/20" style={{ background: o.hex }} aria-hidden="true" />}
              <span className={cn('min-w-0 flex-1 truncate text-sm', o.value === NO_SUPPLIER_LABEL && 'font-medium text-warning')}>{o.label}</span>
              <span className="text-xs tabular-nums text-muted-foreground">{o.count}</span>
            </label>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function StatusBadge({ line }: { line: PurchaseItemLine }) {
  const draftNoSupplier = line.ocStatus === 'draft' && line.supplier === NO_SUPPLIER_LABEL;
  const variant = line.ocStatus === 'approved' ? 'success' : draftNoSupplier ? 'warning' : 'outline';
  return (
    <Badge variant={variant} className="whitespace-nowrap">
      {draftNoSupplier ? 'Rascunho · A definir' : line.statusLabel}
    </Badge>
  );
}

function ColorCell({ line }: { line: PurchaseItemLine }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {line.colorHex && <span className="h-2.5 w-2.5 shrink-0 rounded-full border border-foreground/20" style={{ background: line.colorHex }} aria-hidden="true" />}
      <span className="font-semibold">{line.color}</span>
    </span>
  );
}

function GradeLine({ grade }: { grade: Record<string, number> }) {
  const sizes = Object.keys(grade).filter((k) => grade[k] > 0).sort((a, b) => parseFloat(a) - parseFloat(b));
  return (
    <div className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
      Grade: {sizes.map((s) => `${s}=${grade[s].toLocaleString('pt-BR')}`).join(' · ')}
    </div>
  );
}

function SharedFlag() {
  return <Badge variant="info" className="ml-1 whitespace-nowrap">compartilhada</Badge>;
}

function MobileRow({ l, showPv, showSupplier }: { l: PurchaseItemLine; showPv: boolean; showSupplier: boolean }) {
  return (
    <div className="px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[15px] font-semibold leading-snug">{l.material}{l.shared && <SharedFlag />}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <ColorCell line={l} />
            {l.sku && <span className="font-mono">{l.sku}</span>}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-[15px] font-semibold tabular-nums">{formatMoney(l.total)}</div>
        </div>
      </div>
      <div className="mt-1 text-sm tabular-nums">
        <span className="font-semibold">{formatQty(l.qty, l.unit)} {unitDisplay(l.unit, l.qty)}</span>
        <span className="text-muted-foreground"> × {formatCurrency(l.unitPrice)}</span>
      </div>
      {l.grade && <GradeLine grade={l.grade} />}
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {showPv && <span className="font-mono font-semibold text-foreground">{l.pvLabels.join(' + ') || '—'}</span>}
        {showSupplier && <span className={cn(l.supplier === NO_SUPPLIER_LABEL && 'font-semibold text-warning')}>{l.supplier}</span>}
        <span className="font-mono">{l.ocNumber}</span>
        <StatusBadge line={l} />
      </div>
    </div>
  );
}

function DesktopTable({ lines, showPv, showSupplier }: { lines: PurchaseItemLine[]; showPv: boolean; showSupplier: boolean }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b-[1.5px] border-foreground text-left text-[11px] uppercase tracking-wider text-muted-foreground">
          {showPv && <th className="px-3 py-2 font-semibold">Pedido</th>}
          <th className="px-3 py-2 font-semibold">Material</th>
          <th className="px-3 py-2 font-semibold">Cor</th>
          <th className="px-3 py-2 text-right font-semibold">Quantidade</th>
          <th className="px-3 py-2 text-right font-semibold">Preço unit.</th>
          <th className="px-3 py-2 text-right font-semibold">Total</th>
          {showSupplier && <th className="px-3 py-2 font-semibold">Fornecedor</th>}
          <th className="px-3 py-2 font-semibold">OC</th>
          <th className="px-3 py-2 font-semibold">Status</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.id} className="border-b border-border last:border-0 align-top hover:bg-muted/40">
            {showPv && <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">{l.pvLabels.join(' + ') || '—'}{l.shared && <SharedFlag />}</td>}
            <td className="px-3 py-2">
              <div className="font-semibold leading-snug">{l.material}{!showPv && l.shared && <SharedFlag />}</div>
              {l.sku && <div className="font-mono text-[11px] text-muted-foreground">{l.sku}</div>}
              {l.grade && <GradeLine grade={l.grade} />}
            </td>
            <td className="whitespace-nowrap px-3 py-2"><ColorCell line={l} /></td>
            <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums font-semibold">{formatQty(l.qty, l.unit)} <span className="font-normal text-muted-foreground">{unitDisplay(l.unit, l.qty)}</span></td>
            <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted-foreground">{formatCurrency(l.unitPrice)}</td>
            <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums font-semibold">{formatMoney(l.total)}</td>
            {showSupplier && <td className={cn('px-3 py-2', l.supplier === NO_SUPPLIER_LABEL && 'font-semibold text-warning')}>{l.supplier}</td>}
            <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">{l.ocNumber}</td>
            <td className="px-3 py-2"><StatusBadge line={l} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export interface PurchaseItemsViewProps {
  lines: PurchaseItemLine[];
  filters: ItemFilters;
  onFiltersChange: (f: ItemFilters) => void;
  groupBy: GroupBy;
  onGroupByChange: (g: GroupBy) => void;
  onExport: (kind: ExportKind) => void;
  exporting?: boolean;
  isLoading?: boolean;
}

export function PurchaseItemsView({
  lines, filters, onFiltersChange, groupBy, onGroupByChange, onExport, exporting, isLoading,
}: PurchaseItemsViewProps) {
  const options = useMemo(() => buildFilterOptions(lines), [lines]);
  const visible = useMemo(() => filterLines(lines, filters), [lines, filters]);
  const groups = useMemo(() => groupLines(visible, groupBy), [visible, groupBy]);
  const sum = useMemo(() => summarizeLines(visible), [visible]);
  const active = hasActiveFilters(filters);
  const set = (k: FilterKey) => (v: string[]) => onFiltersChange({ ...filters, [k]: v });

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <SearchInput
          value={filters.q}
          onChange={(q) => onFiltersChange({ ...filters, q })}
          placeholder="Buscar material, cor, fornecedor, OC ou pedido…"
          resultCount={visible.length}
          totalCount={lines.length}
        />
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtros">
          <FunnelSimple className="hidden h-4 w-4 text-muted-foreground sm:block" aria-hidden="true" />
          {FILTER_META.map((m) => (
            <FilterChip key={m.key} label={m.label} options={options[m.optKey]} selected={filters[m.key]} onChange={set(m.key)} />
          ))}
          {active && (
            <button type="button" onClick={() => onFiltersChange(EMPTY_FILTERS)}
              className="inline-flex min-h-[40px] items-center gap-1 px-2 text-sm text-primary hover:underline md:min-h-[34px]">
              <X className="h-3.5 w-3.5" aria-hidden="true" /> Limpar tudo
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Agrupar</span>
            <div className="inline-flex border-[1.5px] border-foreground/25" role="radiogroup" aria-label="Agrupar por">
              {GROUP_OPTIONS.map((g) => (
                <button key={g.value} type="button" role="radio" aria-checked={groupBy === g.value}
                  onClick={() => onGroupByChange(g.value)}
                  className={cn('min-h-[40px] px-3 text-sm font-semibold transition-colors md:min-h-[34px]',
                    groupBy === g.value ? 'bg-foreground text-background' : 'bg-background hover:bg-muted')}>
                  {g.label}
                </button>
              ))}
            </div>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" className="min-h-[40px] gap-1.5 md:min-h-[34px]" disabled={visible.length === 0 || exporting}>
                <DownloadSimple className="h-4 w-4" aria-hidden="true" /> {exporting ? 'Gerando…' : 'Gerar arquivo'}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => onExport('pdf')}><FilePdf className="mr-2 h-4 w-4" /> PDF (imprimir / WhatsApp)</DropdownMenuItem>
              <DropdownMenuItem onClick={() => onExport('xlsx')}><FileXls className="mr-2 h-4 w-4" /> Excel (.xlsx)</DropdownMenuItem>
              <DropdownMenuItem onClick={() => onExport('csv')}><FileCsv className="mr-2 h-4 w-4" /> CSV</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-px border border-border bg-border md:grid-cols-4" aria-label="Resumo">
        <div className="bg-card p-3"><div className="text-[11px] uppercase tracking-wider text-muted-foreground">Itens</div><div className="text-lg font-semibold tabular-nums">{sum.lineCount}</div></div>
        <div className="bg-card p-3"><div className="text-[11px] uppercase tracking-wider text-muted-foreground">OCs</div><div className="text-lg font-semibold tabular-nums">{sum.ocCount}</div></div>
        <div className="col-span-2 bg-card p-3 md:col-span-1"><div className="text-[11px] uppercase tracking-wider text-muted-foreground">Quantidades</div><div className="text-sm font-semibold tabular-nums leading-snug">{qtyText(sum.qtyByUnit)}</div></div>
        <div className="col-span-2 bg-card p-3 md:col-span-1"><div className="text-[11px] uppercase tracking-wider text-muted-foreground">Total</div><div className="text-xl font-bold tabular-nums">{formatMoney(sum.total)}</div></div>
      </div>

      {isLoading ? (
        <p className="py-10 text-center text-sm text-muted-foreground">Carregando itens…</p>
      ) : groups.length === 0 ? (
        <EmptyState icon={ShoppingCart} title="Nenhum item encontrado"
          description={active ? 'Nenhuma linha de OC em aberto combina com esses filtros.' : 'Não há OCs em aberto com itens.'}
          action={active ? <Button size="sm" variant="outline" onClick={() => onFiltersChange(EMPTY_FILTERS)}>Limpar filtros</Button> : undefined} />
      ) : (
        groups.map((g) => (
          <Panel key={g.key} flush>
            <div className="flex items-start justify-between gap-3 border-b border-border bg-muted/40 px-4 py-2.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  <span className={cn(g.key === NO_SUPPLIER_LABEL && 'text-warning')}>{g.label}</span>
                  <Badge variant="outline">{g.lines.length} {g.lines.length === 1 ? 'item' : 'itens'}</Badge>
                </div>
                <div className="mt-0.5 text-xs tabular-nums text-muted-foreground">{qtyText(g.qtyByUnit)}</div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Subtotal</div>
                <div className="text-base font-bold tabular-nums">{formatMoney(g.total)}</div>
              </div>
            </div>
            <div className="divide-y divide-border md:hidden">
              {g.lines.map((l) => <MobileRow key={l.id} l={l} showPv={groupBy !== 'pedido'} showSupplier={groupBy !== 'fornecedor'} />)}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <DesktopTable lines={g.lines} showPv={groupBy !== 'pedido'} showSupplier={groupBy !== 'fornecedor'} />
            </div>
          </Panel>
        ))
      )}

      {!isLoading && groups.length > 0 && (
        <div className="flex items-center justify-between border-[1.5px] border-foreground bg-card px-4 py-3">
          <span className="text-sm font-semibold uppercase tracking-wider">Total geral</span>
          <span className="text-xl font-bold tabular-nums">{formatMoney(sum.total)}</span>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Só OCs não canceladas. Tira de demanda automática aparece ao filtrar Tipo = Tira. Preço unitário mostra a precisão cadastrada; totais em R$ com 2 casas.
        {' '}<Link to="/purchase-orders/per-pv" className="text-primary hover:underline">Voltar para OCs por pedido</Link>
      </p>
    </div>
  );
}
