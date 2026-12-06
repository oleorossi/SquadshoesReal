import { useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { CircleNotch as Loader2, ArrowUp, ArrowDown, Eye, ArrowsClockwise as RefreshCw, MagnifyingGlass } from '@phosphor-icons/react';
import ProductReservationDetailsDialog from '@/components/inventory/ProductReservationDetailsDialog';
import { EmptyState } from '@/components/ui/empty-state';
import { searchNormOrFilter } from '@/lib/searchUtils';
import { cn } from '@/lib/utils';
import { CompactPagination } from '@/components/inventory/CompactPagination';

/**
 * Estoque › Saldo › Reservas e em produção (ex-/reservas-estoque).
 *
 * Antes (até 05/12/2026): baixava a visão inteira (301 produtos, inclusive
 * inativos), filtrava no navegador e somava "Reservado/Disponível" de
 * materiais com unidades diferentes (m + kg + un) num número só, além de
 * apagar ?tab/&vista da URL ao sincronizar os filtros.
 *
 * Agora: filtro, busca, ordem e página no servidor (50 por página, só
 * produtos ativos); os números do topo são CONTAGENS de produtos, nunca soma
 * de quantidades; e a URL só mexe nos próprios parâmetros.
 */

interface StockRow {
  id: string;
  name: string;
  sku: string | null;
  category: string | null;
  unit: string | null;
  color: string | null;
  quantity: number;
  reserved_quantity: number;
  in_production_quantity: number;
  available_quantity: number;
}

type ReservasFiltro = 'reserved' | 'in_production' | 'low' | 'all';
type SortKey = 'name' | 'quantity' | 'reserved_quantity' | 'in_production_quantity' | 'available_quantity';

const PAGE_SIZE = 50;
const VIEW = 'product_stock_with_reservations';
const COLS = 'id, name, sku, category, unit, color, quantity, reserved_quantity, in_production_quantity, available_quantity';

const FILTROS: { value: ReservasFiltro; label: string }[] = [
  { value: 'reserved', label: 'Com reserva' },
  { value: 'in_production', label: 'Em produção' },
  { value: 'low', label: 'Reserva maior que o saldo' },
  { value: 'all', label: 'Todos' },
];

/** Filtros antigos da URL (?filter=alert e o "≤ limite") caem no equivalente. */
function parseReservasFiltro(raw: string | null): ReservasFiltro {
  if (raw === 'reserved' || raw === 'in_production' || raw === 'low' || raw === 'all') return raw;
  if (raw === 'alert') return 'low';
  return 'reserved';
}

function parseSort(raw: string | null): SortKey {
  return raw === 'quantity' || raw === 'reserved_quantity' || raw === 'in_production_quantity' || raw === 'available_quantity'
    ? raw
    : 'name';
}

const fmt = (n: number | null | undefined) =>
  Number(n ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyFiltro(q: any, filtro: ReservasFiltro, search: string) {
  let out = q.eq('active', true);
  if (filtro === 'reserved') out = out.gt('reserved_quantity', 0);
  if (filtro === 'in_production') out = out.gt('in_production_quantity', 0);
  // "Sem disponibilidade" de verdade: tem saldo, mas as reservas já passam dele.
  // (Saldo zero sem reserva não é alerta de reserva — ia para a lista de 217.)
  if (filtro === 'low') out = out.lt('available_quantity', 0);
  const or = searchNormOrFilter(search);
  if (or) out = out.or(or);
  return out;
}

export function ReservasEstoquePanel() {
  const [searchParams, setSearchParams] = useSearchParams();
  const filtro = parseReservasFiltro(searchParams.get('filter'));
  const sortKey = parseSort(searchParams.get('sortKey'));
  const sortDir: 'asc' | 'desc' = searchParams.get('sortDir') === 'desc' ? 'desc' : 'asc';
  const page = Math.max(1, Number(searchParams.get('pagina')) || 1);
  const urlSearch = searchParams.get('search') ?? '';
  const [detailsProduct, setDetailsProduct] = useState<StockRow | null>(null);

  /** Mexe só nos parâmetros desta vista; ?tab e &vista ficam. */
  const patch = (changes: Record<string, string | null>) => {
    setSearchParams((prev) => {
      const p = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(changes)) {
        if (v === null || v === '') p.delete(k);
        else p.set(k, v);
      }
      return p;
    }, { replace: true });
  };

  const listQuery = useQuery({
    queryKey: ['reservas-estoque', filtro, urlSearch, sortKey, sortDir, page],
    queryFn: async () => {
      const from = (page - 1) * PAGE_SIZE;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const base = (supabase as any).from(VIEW).select(COLS, { count: 'exact' });
      const { data, error, count } = await applyFiltro(base, filtro, urlSearch)
        .order(sortKey, { ascending: sortDir === 'asc' })
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw error;
      return { rows: (data ?? []) as StockRow[], total: count ?? 0 };
    },
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });

  // Quantos produtos em cada filtro — contagem no servidor (head), sem baixar linhas.
  const countsQuery = useQuery({
    queryKey: ['reservas-estoque-contagens', urlSearch],
    queryFn: async () => {
      const entries = await Promise.all(
        FILTROS.map(async (f) => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const base = (supabase as any).from(VIEW).select('id', { count: 'exact', head: true });
          const { count, error } = await applyFiltro(base, f.value, urlSearch);
          if (error) throw error;
          return [f.value, count ?? 0] as const;
        }),
      );
      return Object.fromEntries(entries) as Record<ReservasFiltro, number>;
    },
    staleTime: 60_000,
  });

  const rows = listQuery.data?.rows ?? [];
  const total = listQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) patch({ sortDir: sortDir === 'asc' ? 'desc' : null, pagina: null });
    else patch({ sortKey: key === 'name' ? null : key, sortDir: key === 'name' ? null : 'desc', pagina: null });
  };

  const SortHead = ({ col, children, className }: { col: SortKey; children: string; className?: string }) => (
    <TableHead className={className}>
      <button
        type="button"
        onClick={() => toggleSort(col)}
        className="inline-flex items-center gap-1 hover:text-foreground"
        aria-label={`Ordenar por ${children}`}
      >
        {children}
        {sortKey === col && (sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
      </button>
    </TableHead>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {FILTROS.map((f) => (
          <button
            key={f.value}
            type="button"
            onClick={() => patch({ filter: f.value === 'reserved' ? null : f.value, pagina: null })}
            className={cn(
              'rounded-full border px-3 py-1.5 text-sm transition-colors',
              filtro === f.value
                ? 'border-foreground bg-foreground text-background'
                : 'border-border bg-card text-muted-foreground hover:text-foreground',
            )}
            aria-pressed={filtro === f.value}
          >
            {f.label}
            {countsQuery.data && <span className="ml-1.5 tabular-nums opacity-80">{countsQuery.data[f.value]}</span>}
          </button>
        ))}
        <SearchInput
          className="ml-auto w-full sm:w-72"
          value={urlSearch}
          onChange={(v) => patch({ search: v.trim() || null, pagina: null })}
          debounceMs={300}
          placeholder="Buscar material, SKU ou cor"
          aria-label="Buscar material"
        />
        <Button
          size="icon"
          variant="ghost"
          onClick={() => { listQuery.refetch(); countsQuery.refetch(); }}
          disabled={listQuery.isFetching}
          aria-label="Atualizar"
        >
          <RefreshCw className={cn('h-4 w-4', listQuery.isFetching && 'animate-spin')} />
        </Button>
      </div>

      <p className="text-sm text-muted-foreground">
        Cada material na sua unidade. Os números dos filtros contam materiais, não somam quantidades.
      </p>

      <div className="rounded-md border border-border bg-card">
        {listQuery.isLoading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : listQuery.error ? (
          <div className="py-6 text-center text-sm text-destructive">
            Não foi possível carregar. Confira a conexão e tente de novo.
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            size="sm"
            icon={MagnifyingGlass}
            title={urlSearch ? `Nada encontrado para "${urlSearch}"` : 'Nenhum material neste filtro'}
            action={urlSearch ? (
              <Button variant="outline" size="sm" onClick={() => patch({ search: null, pagina: null })}>
                Limpar busca
              </Button>
            ) : undefined}
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="[&_th]:text-xs [&_th]:font-medium [&_th]:text-muted-foreground">
                  <SortHead col="name">Material</SortHead>
                  <TableHead className="hidden lg:table-cell">SKU</TableHead>
                  <SortHead col="quantity" className="text-right">Físico</SortHead>
                  <SortHead col="reserved_quantity" className="text-right">Reservado</SortHead>
                  <SortHead col="in_production_quantity" className="text-right">Em produção</SortHead>
                  <SortHead col="available_quantity" className="text-right">Disponível</SortHead>
                  <TableHead className="w-[52px]"><span className="sr-only">Detalhes</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => {
                  const avail = Number(r.available_quantity || 0);
                  return (
                    <TableRow key={r.id}>
                      <TableCell>
                        <div className="font-medium">{r.name}</div>
                        {r.color && <div className="text-xs text-muted-foreground">{r.color}</div>}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell text-sm text-muted-foreground">{r.sku || '—'}</TableCell>
                      <TableCell className="text-right tabular-nums text-sm">
                        {fmt(r.quantity)} <span className="text-xs text-muted-foreground">{r.unit || ''}</span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-sm">
                        {Number(r.reserved_quantity) > 0 ? fmt(r.reserved_quantity) : <span className="text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-sm">
                        {Number(r.in_production_quantity) > 0 ? fmt(r.in_production_quantity) : <span className="text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className={cn('text-right tabular-nums text-sm font-semibold', avail < 0 && 'text-destructive')}>
                        {fmt(avail)}
                      </TableCell>
                      <TableCell>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8"
                          onClick={() => setDetailsProduct(r)}
                          aria-label={`Ver reservas de ${r.name}`}
                        >
                          <Eye className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <CompactPagination
        page={page}
        totalPages={totalPages}
        totalItems={total}
        itemLabel="materiais"
        onChange={(p) => patch({ pagina: p === 1 ? null : String(p) })}
      />

      <ProductReservationDetailsDialog
        open={!!detailsProduct}
        onOpenChange={(open) => { if (!open) setDetailsProduct(null); }}
        productId={detailsProduct?.id ?? null}
        productName={detailsProduct?.name}
        unit={detailsProduct?.unit}
        quantity={Number(detailsProduct?.quantity) || 0}
        reservedStock={Number(detailsProduct?.reserved_quantity) || 0}
      />
    </div>
  );
}

export default ReservasEstoquePanel;
