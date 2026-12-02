import { describe, expect, it } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useFabsVisiveis } from '../useFabsVisiveis';

const wrap = (path: string) => ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>;

describe('useFabsVisiveis', () => {
  it('some enquanto há teclado/modal aberto e volta ao fechar', async () => {
    const { result } = renderHook(() => useFabsVisiveis(), { wrapper: wrap('/dashboard') });
    await waitFor(() => expect(result.current).toBe(true));
    const el = document.createElement('div');
    el.setAttribute('data-teclado', '1');
    act(() => { document.body.appendChild(el); });
    await waitFor(() => expect(result.current).toBe(false));
    act(() => { el.remove(); });
    await waitFor(() => expect(result.current).toBe(true));
  });
  it('some na rota de Lançar', async () => {
    const { result } = renderHook(() => useFabsVisiveis(), { wrapper: wrap('/producao/gestao') });
    expect(result.current).toBe(false);
  });
});
