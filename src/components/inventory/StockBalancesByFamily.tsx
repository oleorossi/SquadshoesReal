import { Fragment, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CaretDown, CaretRight, ArrowsDownUp, CircleNotch } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useStockBalanceProducts } from '@/hooks/useStockBalanceProducts';
import { useProductSupplySummaryQuery } from '@/hooks/useProductSupplySummary';
import { ManualStockOutDialog } from '@/components/inventory/ManualStockOutDialog';
import { formatMoney, cn } from '@/lib/utils';
import type { Product } from '@/types/inventory';
import {
  buildFamilyBalances,
  computeBalanceKpis,
  filterFamilyBalances,
  isBalanceCandidate,
  type BalanceFilter,
  type BalanceInput,
  type BalanceRow,
} from '@/lib/stockBalances';

const fmt = (v: number) => (Math.abs(v) < 1e-9 ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: 2 }));

const FILTERS: { value: BalanceFilter; label: string }[] = [
  { value: 'all', label: 'Tudo' },
  { value: 'com_saldo', label: 'Só com saldo' },
  { value: 'com_oc', label: 'Com OC aberta' },
  { value: 'reservado', label: 'Reservado' },
  { value: 'sem_local', label: 'Sem local' },
];

/**
 * Estoque › Saldo — família → cor com Físico / Reservado / Disponível /
 * Em OC / Valor (spec `estoque-simplificacao.md`, Fase 2).
 *
 * Menu único (05/12/2026): busca enxuta no servidor (só ativos, sem solado,
 * ~12 colunas) em vez de useProducts() com tudo; valores em reais com 2 casas
 * (formatMoney — antes saía "R$ 19.353,4842"). No iPhone (`compact`) vira
 * lista de cartões, sem coluna de valor nem indicadores de valorização.
 */
export function StockBalancesByFamily({ compact = false }: { compact?: boolean }) {
  const navigate = useNavigate();
  const { data: products = [], isLoading } = useStockBalanceProducts();
  const candidates = useMemo(
    () => (products as BalanceInput[]).filter(isBalanceCandidate),
    [products],
  );
  const ids = useMemo(() => candidates.map((p) => p.id), [candidates]);
  const { supply } = useProductSupplySummaryQuery(ids);
  const emOcById = useMemo(() => {
    const m = new Map<string, number>();
    for (const [id, s] of supply) if (s.emCompra > 0) m.set(id, s.emCompra);
    return m;
  }, [supply]);

  const families = useMemo(() => buildFamilyBalances(candidates, emOcById), [candidates, emOcById]);
  const kpis = useMemo(() => computeBalanceKpis(families), [families]);

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<BalanceFilter>('all');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [showZero, setShowZero] = useState<Set<string>>(new Set());
  const [moveProduct, setMoveProduct] = useState<Product | null>(null);

  const visible = useMemo(() => filterFamilyBalances(families, { search, filter }), [families, search, filter]);
  const autoOpen = search.trim().length > 0 || filter !== 'all';
  const byId = useMemo(() => new Map((products as unknown as Product[]).map((p) => [p.id, p])), [products]);

  const toggle = (set: Set<string>, key: string, update: (s: Set<string>) => void) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key); else next.add(key);
    update(next);
  };

  if (isLoading) {
    return <div className="flex justify-center py-12"><CircleNotch className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  }

  const kpiCards: { label: string; value: string; tone?: string }[] = [
    { label: 'Valor em estoque', value: formatMoney(kpis.valor) },
    { label: 'Em OC aberta', value: `${kpis.comOc} itens` },
    { label: 'Zerados', value: `${kpis.zerados} de ${kpis.ativos}` },
    { label: 'Sem preço', value: String(kpis.semPreco), tone: kpis.semPreco ? 'text-warning' : undefined },
    { label: 'Sem local', value: String(kpis.semLocal), tone: kpis.semLocal ? 'text-warning' : undefined },
    { label: 'Tudo reservado', value: String(kpis.tudoReservado), tone: kpis.tudoReservado ? 'text-destructive' : undefined },
  ];

  const renderRow = (r: BalanceRow) => (
    <TableRow key={r.id} className="cursor-pointer" onClick={() => navigate(`/estoque/${r.id}`)}>
      <TableCell className="pl-9">
        <span className="font-medium">{r.label}</span>
        {r.sku && <span className="ml-2 text-xs text-muted-foreground">{r.sku}</span>}
      </TableCell>
      <TableCell className="text-right tabular-nums">{fmt(r.fisico)}</TableCell>
      <TableCell className="text-right tabular-nums">{fmt(r.reservado)}</TableCell>
      <TableCell className={cn('text-right tabular-nums font-semibold', r.disponivel <= 0 && 'text-destructive')}>
        {r.disponivel.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}
      </TableCell>
      <TableCell className="text-right tabular-nums">{fmt(r.emOc)}</TableCell>
      <TableCell className="text-right tabular-nums">{r.valor > 0 ? formatMoney(r.valor) : '—'}</TableCell>
      <TableCell className="text-sm text-muted-foreground">{r.location || '—'}</TableCell>
      <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
        <Button
          variant="outline"
          size="sm"
          className="h-8 gap-1 text-xs"
          aria-label={`Movimentar ${r.label}`}
          disabled={!byId.get(r.id)}
          onClick={() => setMoveProduct(byId.get(r.id) ?? null)}
        >
          <ArrowsDownUp className="h-3.5 w-3.5" /> Movimentar
        </Button>
      </TableCell>
    </TableRow>
  );

  const filterBar = (
    <div className={cn('flex items-center gap-2', compact ? 'flex-col items-stretch' : 'flex-wrap')}>
      <SearchInput
        className="w-full sm:w-72"
        inputClassName="h-10 text-base sm:h-8 sm:text-sm"
        placeholder="Buscar família, cor ou SKU"
        value={search}
        onChange={setSearch}
        debounceMs={150}
      />
      <div className={cn('flex gap-2', compact && '-mx-1 overflow-x-auto px-1 pb-1')}>
        {FILTERS.filter((f) => !compact || f.value !== 'sem_local').map((f) => (
          <button
            key={f.value}
            type="button"
            onClick={() => setFilter(f.value)}
            aria-pressed={filter === f.value}
            className={cn(
              'shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-sm',
              filter === f.value
                ? 'bg-foreground font-medium text-background'
                : 'border border-border bg-background text-muted-foreground hover:text-foreground',
            )}
          >
            {f.label}
          </button>
        ))}
      </div>
    </div>
  );

  if (compact) {
    const card = (r: BalanceRow) => (
      <li key={r.id} className="flex items-center gap-3 px-3 py-3">
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => navigate(`/estoque/${r.id}`)}>
          <div className="truncate font-medium">{r.label}</div>
          <div className="text-xs text-muted-foreground tabular-nums">
            Físico {fmt(r.fisico)}{r.reservado ? `, reservado ${fmt(r.reservado)}` : ''}{r.emOc ? `, em OC ${fmt(r.emOc)}` : ''}
            {r.location ? `, ${r.location}` : ''}
          </div>
        </button>
        <div className={cn('text-right tabular-nums', r.disponivel <= 0 && 'text-destructive')}>
          <div className="text-base font-semibold">{r.disponivel.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}</div>
          <div className="text-[11px] text-muted-foreground">{r.unit || 'livre'}</div>
        </div>
        <Button
          variant="outline"
          size="icon"
          className="h-10 w-10 shrink-0"
          aria-label={`Movimentar ${r.label}`}
          disabled={!byId.get(r.id)}
          onClick={() => setMoveProduct(byId.get(r.id) ?? null)}
        >
          <ArrowsDownUp className="h-4 w-4" />
        </Button>
      </li>
    );
    return (
      <div className="space-y-3">
        {filterBar}
        <p className="text-xs text-muted-foreground">Número grande = disponível (físico menos reservado).</p>
        {visible.length === 0 && <p className="py-10 text-center text-muted-foreground">Nada encontrado.</p>}
        <div className="space-y-2">
          {visible.map((f) => {
            const isOpen = autoOpen || open.has(f.key);
            const zeroOpen = showZero.has(f.key);
            return (
              <section key={f.key} className="rounded-md border border-border bg-card">
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-3 py-3 text-left"
                  onClick={() => toggle(open, f.key, setOpen)}
                  aria-expanded={isOpen}
                >
                  {isOpen ? <CaretDown className="h-4 w-4 shrink-0" /> : <CaretRight className="h-4 w-4 shrink-0" />}
                  <span className="min-w-0 flex-1 truncate font-semibold">{f.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{f.comSaldo} de {f.total} com saldo</span>
                </button>
                {isOpen && (
                  <ul className="divide-y divide-border border-t border-border">
                    {f.rows.map(card)}
                    {f.zeradas.length > 0 && (
                      <li className="px-3 py-2">
                        <button
                          type="button"
                          className="text-sm text-muted-foreground underline-offset-2 hover:underline"
                          onClick={() => toggle(showZero, f.key, setShowZero)}
                        >
                          {zeroOpen ? 'Esconder' : 'Mostrar'} {f.zeradas.length} zerada{f.zeradas.length > 1 ? 's' : ''} sem OC
                        </button>
                      </li>
                    )}
                    {zeroOpen && f.zeradas.map(card)}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
        <ManualStockOutDialog
          open={!!moveProduct}
          onOpenChange={(o) => { if (!o) setMoveProduct(null); }}
          product={moveProduct}
          initialKind="entrada"
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-3 gap-x-6 gap-y-3 lg:grid-cols-6">
        {kpiCards.map((k) => (
          <div key={k.label}>
            <dt className="text-xs text-muted-foreground">{k.label}</dt>
            <dd className={cn('text-lg font-semibold tabular-nums', k.tone)}>{k.value}</dd>
          </div>
        ))}
      </dl>

      {filterBar}

      <div className="rounded-md border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent [&_th]:text-xs [&_th]:font-medium [&_th]:text-muted-foreground">
              <TableHead>Família e cor</TableHead>
              <TableHead className="text-right">Físico</TableHead>
              <TableHead className="text-right">Reservado</TableHead>
              <TableHead className="text-right">Disponível</TableHead>
              <TableHead className="text-right">Em OC</TableHead>
              <TableHead className="text-right">Valor</TableHead>
              <TableHead>Local</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.length === 0 && (
              <TableRow><TableCell colSpan={8} className="py-10 text-center text-muted-foreground">Nada encontrado.</TableCell></TableRow>
            )}
            {visible.map((f) => {
              const isOpen = autoOpen || open.has(f.key);
              const zeroOpen = showZero.has(f.key);
              const u = f.unit ? ` ${f.unit}` : '';
              return (
                <Fragment key={f.key}>
                  <TableRow
                    className="cursor-pointer bg-muted/20 font-semibold hover:bg-muted/40"
                    onClick={() => toggle(open, f.key, setOpen)}
                    aria-expanded={isOpen}
                  >
                    <TableCell>
                      <span className="inline-flex items-center gap-1.5">
                        {isOpen ? <CaretDown className="h-3.5 w-3.5" /> : <CaretRight className="h-3.5 w-3.5" />}
                        {f.name}
                        <span className="text-xs font-normal text-muted-foreground">
                          {f.comSaldo} de {f.total} com saldo
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{f.unit ? `${fmt(f.fisico)}${u}` : 'misto'}</TableCell>
                    <TableCell className="text-right tabular-nums">{f.unit ? fmt(f.reservado) : '—'}</TableCell>
                    <TableCell className="text-right tabular-nums">{f.unit ? fmt(f.disponivel) : '—'}</TableCell>
                    <TableCell className="text-right tabular-nums">{f.unit ? fmt(f.emOc) : (f.emOc > 0 ? 'misto' : '—')}</TableCell>
                    <TableCell className="text-right tabular-nums">{f.valor > 0 ? formatMoney(f.valor) : '—'}</TableCell>
                    <TableCell className={cn('text-xs', f.semLocal ? 'text-warning' : 'text-muted-foreground')}>
                      {f.semLocal ? `${f.semLocal} sem local` : 'ok'}
                    </TableCell>
                    <TableCell />
                  </TableRow>
                  {isOpen && f.rows.map(renderRow)}
                  {isOpen && f.zeradas.length > 0 && (
                    <>
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={8} className="py-1 pl-9">
                          <button
                            type="button"
                            className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                            onClick={() => toggle(showZero, f.key, setShowZero)}
                          >
                            {zeroOpen ? 'Esconder' : 'Mostrar'} {f.zeradas.length} zerada{f.zeradas.length > 1 ? 's' : ''} sem OC
                          </button>
                        </TableCell>
                      </TableRow>
                      {zeroOpen && f.zeradas.map(renderRow)}
                    </>
                  )}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </div>

      <ManualStockOutDialog
        open={!!moveProduct}
        onOpenChange={(o) => { if (!o) setMoveProduct(null); }}
        product={moveProduct}
        initialKind="entrada"
      />
    </div>
  );
}

export default StockBalancesByFamily;
