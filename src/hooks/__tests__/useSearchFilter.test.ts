import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useSearchFilter } from '@/hooks/useSearchFilter';

const itens = [
  { n: 'PV-00250', c: 'DAKOTOON CD' },
  { n: 'PV-00251', c: 'TIANA DE ICARAÍ' },
  { n: 'OP-2026-06199', c: 'LNG 10' },
];

describe('useSearchFilter', () => {
  it('sem busca devolve tudo; acento, caixa e nº sem zeros funcionam', () => {
    const { result } = renderHook(() => useSearchFilter(itens, (i) => [i.n, i.c]));
    expect(result.current.filtered).toHaveLength(3);
    act(() => result.current.setSearch('pv250'));
    expect(result.current.filtered.map((i) => i.n)).toEqual(['PV-00250']);
    act(() => result.current.setSearch('icarai'));
    expect(result.current.filtered.map((i) => i.n)).toEqual(['PV-00251']);
    act(() => result.current.setSearch('6199'));
    expect(result.current.filtered.map((i) => i.n)).toEqual(['OP-2026-06199']);
  });

  it('termos AND por espaço', () => {
    const { result } = renderHook(() => useSearchFilter(itens, (i) => [i.n, i.c]));
    act(() => result.current.setSearch('pv dakotoon'));
    expect(result.current.filtered.map((i) => i.n)).toEqual(['PV-00250']);
  });
});
