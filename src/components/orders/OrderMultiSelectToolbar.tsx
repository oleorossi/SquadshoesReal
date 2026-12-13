import { useState, type ReactNode } from 'react';
import { SearchInput } from '@/components/ui/search-input';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { looksLikeOrderCodeList } from '@/lib/orderCodeSearch';
import { getDeliveryWeekOptions } from '@/lib/deliveryWeekOptions';
import { CheckSquare, Funnel, Square } from '@phosphor-icons/react';
import { useMinWidth } from '@/hooks/useMinWidth';

export interface OrderMultiSelectToolbarProps {
  search: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder?: string;
  resultCount?: number;
  totalCount?: number;
  /** Clientes presentes na lista carregada (não filtrada). */
  clientOptions: string[];
  clientFilter: string;
  onClientFilterChange: (value: string) => void;
  weekFilter: string;
  onWeekFilterChange: (value: string) => void;
  /** Filtros extras da tela (status, PV dropdown, etc.). */
  extraFilters?: ReactNode;
  allVisibleSelected: boolean;
  visibleCount: number;
  onToggleVisible: () => void;
  /** Quantos ids a lista colada casaria (pra habilitar o botão). */
  matchedCodeCount: number;
  onSelectMatched: () => void;
  /** OP/PV carregados — heurística pra não tratar ref/cor como lista. */
  knownOrderCodes?: Iterable<string>;
  className?: string;
}

/**
 * Barra compartilhada de busca + seleção em listas de OP/PV.
 * Campo único: `ref/cor` posicional, `;` refina em qualquer campo; colar ≥2 códigos OP/PV (heurística)
 * ativa OR exato e o botão “Selecionar os que bateram”.
 *
 * iPhone (< md): busca + [Filtros (n)] + [Marcar visíveis] numa linha; cliente,
 * semana e os filtros extras ficam atrás de “Filtros” (abrem em coluna, 44px).
 * iPad/computador: tudo na mesma faixa, como antes.
 */
export function OrderMultiSelectToolbar({
  search,
  onSearchChange,
  searchPlaceholder = 'Buscar OP, PV, cliente… ; refina, ou ref/cor',
  resultCount,
  totalCount,
  clientOptions,
  clientFilter,
  onClientFilterChange,
  weekFilter,
  onWeekFilterChange,
  extraFilters,
  allVisibleSelected,
  visibleCount,
  onToggleVisible,
  matchedCodeCount,
  onSelectMatched,
  knownOrderCodes,
  className,
}: OrderMultiSelectToolbarProps) {
  const weekOptions = getDeliveryWeekOptions();
  const showSelectMatched = looksLikeOrderCodeList(search, knownOrderCodes);
  const isIpadOuDesktop = useMinWidth(768);
  const [filtrosAbertos, setFiltrosAbertos] = useState(false);
  const filtrosAtivos = (clientFilter !== 'all' ? 1 : 0) + (weekFilter !== 'all' ? 1 : 0);
  const mostraFiltros = isIpadOuDesktop || filtrosAbertos;

  return (
    <div className={className ?? 'flex flex-wrap items-center gap-2'}>
      <div className="w-full min-w-0 md:w-auto md:min-w-[220px] md:flex-1">
        <SearchInput
          value={search}
          onChange={onSearchChange}
          placeholder={searchPlaceholder}
          resultCount={resultCount}
          totalCount={totalCount}
        />
      </div>

      {showSelectMatched && (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="h-11 gap-1.5 md:h-9"
          disabled={matchedCodeCount === 0}
          onClick={onSelectMatched}
          title="Marca todas as linhas cujo OP/PV casa exatamente com a lista colada"
        >
          <CheckSquare className="h-4 w-4" />
          Selecionar os que bateram
          {matchedCodeCount > 0 ? ` (${matchedCodeCount})` : ''}
        </Button>
      )}

      {!isIpadOuDesktop && (
        <Button
          type="button"
          size="sm"
          variant={filtrosAbertos ? 'default' : 'outline'}
          className="h-11 flex-1 gap-1.5"
          aria-expanded={filtrosAbertos}
          onClick={() => setFiltrosAbertos((v) => !v)}
          data-filtros-celular
        >
          <Funnel className="h-4 w-4" />
          Filtros{filtrosAtivos > 0 ? ` (${filtrosAtivos})` : ''}
        </Button>
      )}

      {mostraFiltros && (
      <div className="order-last grid w-full grid-cols-1 gap-2 md:order-none md:contents" data-filtros-lista>
      <Select value={clientFilter} onValueChange={onClientFilterChange}>
        <SelectTrigger className="h-11 w-full md:h-9 md:w-[180px]">
          <SelectValue placeholder="Cliente" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Todos os clientes</SelectItem>
          {clientOptions.map((name) => (
            <SelectItem key={name} value={name}>
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select value={weekFilter} onValueChange={onWeekFilterChange}>
        <SelectTrigger className="h-11 w-full md:h-9 md:w-[180px]">
          <SelectValue placeholder="Semana" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Todas as semanas</SelectItem>
          {weekOptions.map((w) => (
            <SelectItem key={w.value} value={w.value}>
              {w.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {extraFilters}
      </div>
      )}

      <Button
        type="button"
        size="sm"
        variant={allVisibleSelected ? 'default' : 'outline'}
        className="h-11 flex-1 gap-1.5 md:h-9 md:flex-none"
        disabled={visibleCount === 0}
        onClick={onToggleVisible}
      >
        {allVisibleSelected ? (
          <Square className="h-4 w-4" />
        ) : (
          <CheckSquare className="h-4 w-4" />
        )}
        {allVisibleSelected ? 'Desmarcar visíveis' : `Marcar visíveis (${visibleCount})`}
      </Button>
    </div>
  );
}
