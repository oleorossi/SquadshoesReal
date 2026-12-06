import { useMemo, useState } from 'react';
import { useDebounce } from 'use-debounce';
import { searchMatchesAllTerms } from '@/lib/searchUtils';

/**
 * Filtro local padrão das telas com lista em memória: acento/caixa/pontuação ignorados, termos
 * AND por espaço ou "/", nº de documento sem zeros ("pv250" → PV-00250) — a mesma régua da busca
 * global e do SearchInput. Debounce opcional (use ~200–300 ms em listas grandes ou quando o
 * termo vai para a URL/servidor).
 *
 *   const { search, setSearch, filtered } = useSearchFilter(suppliers, (s) => [s.name, s.cnpj]);
 *   <SearchInput value={search} onChange={setSearch} resultCount={filtered.length} totalCount={suppliers.length} />
 */
export function useSearchFilter<T>(
  items: readonly T[],
  getFields: (item: T) => Array<string | number | null | undefined>,
  { initial = '', debounceMs = 0 }: { initial?: string; debounceMs?: number } = {},
) {
  const [search, setSearch] = useState(initial);
  const [debounced] = useDebounce(search, debounceMs);
  const termo = debounceMs > 0 ? debounced : search;
  const filtered = useMemo(
    () => (termo.trim() ? items.filter((item) => searchMatchesAllTerms(termo, ...getFields(item).map((v) => (v == null ? null : String(v))))) : [...items]),
    // getFields costuma ser uma arrow inline: a identidade dela não deve invalidar o memo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, termo],
  );
  return { search, setSearch, termo, filtered, pending: termo !== search };
}
