import { useState } from 'react';
import { SlidersHorizontal, X } from '@phosphor-icons/react';
import { StrapChipRow } from '@/components/artisanal-straps/StrapOperateChrome';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { formatStrapBillingWeek, type StrapContextFilter } from '@/lib/strapContextFilter';

interface Props {
  orders: string[];
  clients: string[];
  weeks: string[];
  value: StrapContextFilter;
  onChange: (next: StrapContextFilter) => void;
  /** Só as linhas, para embutir numa folha que já tem o botão Filtros. */
  rowsOnly?: boolean;
}

function activeChips(value: StrapContextFilter): Array<{ key: keyof StrapContextFilter; label: string }> {
  const chips: Array<{ key: keyof StrapContextFilter; label: string }> = [];
  if (value.order) chips.push({ key: 'order', label: value.order });
  if (value.client) chips.push({ key: 'client', label: value.client });
  if (value.billingWeek) chips.push({ key: 'billingWeek', label: formatStrapBillingWeek(value.billingWeek) });
  return chips;
}

function Rows({
  orders,
  clients,
  weeks,
  value,
  onChange,
}: Props) {
  return (
    <div className="space-y-2">
      <StrapChipRow
        label="Pedido"
        value={value.order}
        options={orders}
        onChange={(order) => onChange({ ...value, order })}
      />
      <StrapChipRow
        label="Cliente"
        value={value.client}
        options={clients}
        onChange={(client) => onChange({ ...value, client })}
      />
      <StrapChipRow
        label="Semana"
        value={value.billingWeek}
        options={weeks}
        onChange={(billingWeek) => onChange({ ...value, billingWeek })}
        formatOption={formatStrapBillingWeek}
      />
    </div>
  );
}

/** Pedido, cliente e semana de faturamento. No iPhone, uma folha. No iPad, visível. */
export function StrapContextFilters(props: Props) {
  const [open, setOpen] = useState(false);
  if (props.rowsOnly) return <Rows {...props} />;
  const chips = activeChips(props.value);
  const clear = () => props.onChange({ order: null, client: null, billingWeek: null });

  return (
    <>
      <div className="hidden w-full min-w-0 md:contents">
        <StrapChipRow
          label="Pedido"
          value={props.value.order}
          options={props.orders}
          onChange={(order) => props.onChange({ ...props.value, order })}
        />
        <StrapChipRow
          label="Cliente"
          value={props.value.client}
          options={props.clients}
          onChange={(client) => props.onChange({ ...props.value, client })}
        />
        <StrapChipRow
          label="Semana"
          value={props.value.billingWeek}
          options={props.weeks}
          onChange={(billingWeek) => props.onChange({ ...props.value, billingWeek })}
          formatOption={formatStrapBillingWeek}
        />
      </div>
      <div className="space-y-2 md:hidden">
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11 gap-2"
            onClick={() => setOpen(true)}
          >
            <SlidersHorizontal className="h-4 w-4" />
            Filtros
          </Button>
          {chips.length > 0 && (
            <Button type="button" variant="ghost" size="sm" className="min-h-11 gap-2" onClick={clear}>
              <X className="h-4 w-4" />
              Limpar
            </Button>
          )}
        </div>
        {chips.length > 0 && (
          <div className="flex gap-1 overflow-x-auto" aria-label="Filtros ativos">
            {chips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                className="min-h-11 shrink-0 rounded-md bg-foreground px-3 text-xs font-semibold text-background"
                onClick={() => props.onChange({ ...props.value, [chip.key]: null })}
              >
                {chip.label}
              </button>
            ))}
          </div>
        )}
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent side="bottom" className="gap-4">
            <SheetHeader>
              <SheetTitle>Filtros</SheetTitle>
              <SheetDescription>Pedido, cliente e semana de faturamento. Combinam com cor, tipo e napa.</SheetDescription>
            </SheetHeader>
            <p className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">Semana de faturamento</p>
            <Rows {...props} />
            {chips.length > 0 && (
              <Button type="button" variant="outline" className="min-h-11" onClick={clear}>
                Limpar filtros
              </Button>
            )}
          </SheetContent>
        </Sheet>
      </div>
    </>
  );
}
