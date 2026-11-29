import { Fragment, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CaretDown, CaretRight, ArrowsDownUp, CircleNotch } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useProducts } from '@/hooks/useProducts';
import { useProductSupplySummaryQuery } from '@/hooks/useProductSupplySummary';
import { ManualStockOutDialog } from '@/components/inventory/ManualStockOutDialog';
import { formatCurrency, cn } from '@/lib/utils';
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
 * Estoque › Saldos — família → cor com Físico / Reservado / Disponível /
 * Em OC / Valor (spec `estoque-simplificacao.md`, Fase 2).
 */
export function StockBalancesByFamily() {
  const navigate = useNavigate();
  const { data: products = [], isLoading } = useProducts();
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
  const byId = useMemo(() => new Map((products as Product[]).map((p) => [p.id, p])), [products]);

  const toggle = (set: Set<string>, key: string, update: (s: Set<string>) => void) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key); else next.add(key);
    update(next);
  };

  if (isLoading) {
    return <div className="flex justify-center py-12"><CircleNotch className="h-6 w-6 animate-spin text-primary" /></div>;
  }

  const kpiCards: { label: string; value: string; tone?: string }[] = [
    { label: 'Valor em estoque', value: formatCurrency(kpis.valor) },
    { label: 'Em OC aberta', value: `${kpis.comOc} itens`, tone: 'text-primary' },
    { label: 'Zerados', value: `${kpis.zerados} de ${kpis.ativos}` },
    { label: 'Sem preço', value: String(kpis.semPreco), tone: kpis.semPreco ? 'text-warning' : undefined },
    { label: 'Sem local', value: String(kpis.semLocal), tone: kpis.semLocal ? 'text-warning' : undefined },
    { label: 'Tudo reservado', value: String(kpis.tudoReservado), tone: kpis.tudoReservado ? 'text-destructive' : undefined },
  ];

  const renderRow = (r: BalanceRow) => (
    <TableRow key={r.id} className="cursor-pointer" onClick={() => navigate(`/estoque/${r.id}`)}>
      <TableCell className="pl-9">
        <span className="font-medium">{r.label}</span>
        {r.sku && <span className="ml-2 font-mono text-[11px] text-muted-foreground">{r.sku}</span>}
      </TableCell>
      <TableCell className="text-right font-mono">{fmt(r.fisico)}</TableCell>
      <TableCell className="text-right font-mono text-warning">{fmt(r.reservado)}</TableCell>
      <TableCell className={cn('text-right font-mono font-semibold', r.disponivel <= 0 ? 'text-destructive' : 'text-success')}>
        {r.disponivel.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}
      </TableCell>
      <TableCell className="text-right font-mono font-semibold text-primary">{fmt(r.emOc)}</TableCell>
      <TableCell className="text-right font-mono">{r.valor > 0 ? formatCurrency(r.valor) : '—'}</TableCell>
      <TableCell className="text-sm text-muted-foreground">{r.location || '—'}</TableCell>
      <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
        <Button
          variant="outline"
          size="sm"
          className="h-7 gap-1 text-xs"
          aria-label="Movimentar estoque"
          disabled={!byId.get(r.id)}
          onClick={() => setMoveProduct(byId.get(r.id) ?? null)}
        >
          <ArrowsDownUp className="h-3.5 w-3.5" /> Movimentar
        </Button>
      </TableCell>
    </TableRow>
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {kpiCards.map((k) => (
          <div key={k.label} className="border border-border bg-background px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{k.label}</div>
            <div className={cn('font-mono text-lg font-semibold', k.tone)}>{k.value}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          className="w-72"
          inputClassName="h-8 text-sm"
          placeholder="Buscar família, cor ou SKU…"
          value={search}
          onChange={setSearch}
          debounceMs={150}
        />
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            onClick={() => setFilter(f.value)}
            className={
              filter === f.value
                ? 'px-3 py-1.5 rounded-full text-xs font-semibold bg-foreground text-background'
                : 'px-3 py-1.5 rounded-full text-xs font-medium border border-border bg-background text-muted-foreground hover:text-foreground'
            }
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="border border-border">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40 [&_th]:text-xs [&_th]:font-bold [&_th]:uppercase [&_th]:tracking-wider">
              <TableHead>Família / cor</TableHead>
              <TableHead className="text-right">Físico</TableHead>
              <TableHead className="text-right">Reservado OP</TableHead>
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
                        <span className="rounded-full border border-border px-2 py-0.5 text-[10px] font-normal text-muted-foreground">
                          {f.comSaldo} de {f.total} com saldo
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="text-right font-mono">{f.unit ? `${fmt(f.fisico)}${u}` : 'misto'}</TableCell>
                    <TableCell className="text-right font-mono text-warning">{f.unit ? fmt(f.reservado) : '—'}</TableCell>
                    <TableCell className="text-right font-mono text-success">{f.unit ? fmt(f.disponivel) : '—'}</TableCell>
                    <TableCell className="text-right font-mono text-primary">{f.unit ? fmt(f.emOc) : (f.emOc > 0 ? 'misto' : '—')}</TableCell>
                    <TableCell className="text-right font-mono">{f.valor > 0 ? formatCurrency(f.valor) : '—'}</TableCell>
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
