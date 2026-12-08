import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DirectComponentGroupSelect,
  DirectComponentSelect,
  GroupMaterialSelect,
  SoleProductSelect,
  selectorListScroll,
} from '@/components/technical-sheets/sheetSelectors';

type QueryResult = { data: unknown; error: { message: string } | null };

const harness = vi.hoisted(() => {
  const state: { next: () => Promise<QueryResult> } = {
    next: () => Promise.resolve({ data: [], error: null }),
  };
  const api: Record<string, unknown> = {};
  const passthrough = () => api;
  for (const method of ['select', 'ilike', 'eq', 'or', 'not', 'order']) {
    api[method] = vi.fn(passthrough);
  }
  api.then = (onFulfilled: (value: QueryResult) => unknown, onRejected?: (reason: unknown) => unknown) =>
    state.next().then(onFulfilled, onRejected);
  return {
    state,
    api,
    from: vi.fn(() => api),
  };
});

const catalogs = vi.hoisted(() => ({
  groups: {
    data: undefined as unknown,
    isPending: true,
    isError: false,
    refetch: vi.fn(),
  },
  products: {
    data: undefined as unknown,
    isPending: true,
    isError: false,
    refetch: vi.fn(),
  },
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: harness.from },
}));

vi.mock('@/hooks/useGroups', () => ({
  useGroups: () => catalogs.groups,
}));

vi.mock('@/hooks/useProducts', () => ({
  useProducts: () => catalogs.products,
}));

vi.mock('@/components/groups/GroupEditDialog', () => ({ default: () => null }));

Element.prototype.scrollIntoView = vi.fn();
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

function renderSelect(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function openCombobox() {
  fireEvent.click(screen.getByRole('combobox'));
}

describe('selectorListScroll', () => {
  function box(top: number, bottom: number): DOMRect {
    return { top, bottom, left: 0, right: 100, width: 100, height: bottom - top, x: 0, y: top, toJSON() { return {}; } } as DOMRect;
  }

  it('aproxima o item cortado só na lista e não chama scrollIntoView', () => {
    const list = document.createElement('div');
    const item = document.createElement('div');
    item.setAttribute('data-selector-selected', 'true');
    list.appendChild(item);
    const scrollIntoView = vi.fn();
    item.scrollIntoView = scrollIntoView;
    list.getBoundingClientRect = () => box(100, 200);
    item.getBoundingClientRect = () => box(250, 296);
    Object.defineProperty(list, 'clientHeight', { value: 100 });
    let scrollTop = 0;
    Object.defineProperty(list, 'scrollTop', { get: () => scrollTop, set: (value: number) => { scrollTop = value; } });

    selectorListScroll.scrollSelectedWithinList(list);

    expect(scrollTop).toBe(96);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('não mexe na lista quando o item já está visível', () => {
    const list = document.createElement('div');
    const item = document.createElement('div');
    item.setAttribute('data-selector-selected', 'true');
    list.appendChild(item);
    list.getBoundingClientRect = () => box(100, 200);
    item.getBoundingClientRect = () => box(120, 160);
    Object.defineProperty(list, 'clientHeight', { value: 100 });
    let scrollTop = 12;
    Object.defineProperty(list, 'scrollTop', { get: () => scrollTop, set: (value: number) => { scrollTop = value; } });

    selectorListScroll.scrollSelectedWithinList(list);

    expect(scrollTop).toBe(12);
  });
});

describe('SoleProductSelect', () => {
  beforeEach(() => {
    harness.from.mockClear();
    (harness.api.select as ReturnType<typeof vi.fn>).mockClear();
    harness.state.next = () => new Promise<QueryResult>(() => {});
  });

  it('mostra carregando e não a lista vazia enquanto a query está pendente', async () => {
    renderSelect(<SoleProductSelect label="Solado" value="" onChange={() => undefined} />);
    openCombobox();

    expect(await screen.findByText('Carregando solados…')).toBeInTheDocument();
    expect(screen.getByLabelText('Carregando')).toHaveTextContent('…');
    expect(screen.queryByText(/Nenhum solado encontrado/)).toBeNull();
    const popover = screen.getByRole('dialog');
    expect(popover).toHaveAttribute('data-side', 'bottom');
    expect(popover.className).toContain('max-h-[var(--radix-popover-content-available-height)]');
    expect(popover.querySelector('[cmdk-list]')?.className).toContain('var(--radix-popover-content-available-height)');
  });

  it('mostra o vazio só depois de uma resposta sem solados', async () => {
    harness.state.next = () => Promise.resolve({ data: [], error: null });
    renderSelect(<SoleProductSelect label="Solado" value="" onChange={() => undefined} />);
    openCombobox();

    expect(await screen.findByText('Nenhum solado encontrado nos grupos de solado.')).toBeInTheDocument();
    expect(screen.queryByText('Carregando solados…')).toBeNull();
    expect(screen.queryByLabelText('Carregando')).toBeNull();
  });

  it('mostra o erro com nova tentativa e não trata falha como lista vazia', async () => {
    let calls = 0;
    harness.state.next = () => {
      calls += 1;
      if (calls === 1) return Promise.resolve({ data: null, error: { message: 'rede' } });
      return Promise.resolve({
        data: [{
          id: 'branco',
          name: 'SOLADO 01 - BRANCO',
          sku: 'S-BRANCO',
          color: 'BRANCO',
          group_id: 'g1',
          quantity: 9,
          product_groups: { id: 'g1', name: 'SOLADO 01' },
        }],
        error: null,
      });
    };
    const onChange = vi.fn();
    renderSelect(<SoleProductSelect label="Solado" value="" onChange={onChange} />);
    openCombobox();

    expect(await screen.findByText('Não foi possível carregar os solados')).toBeInTheDocument();
    expect(screen.queryByText(/Nenhum solado encontrado/)).toBeNull();
    expect(String((harness.api.select as ReturnType<typeof vi.fn>).mock.calls[0][0])).not.toContain('unit_price');

    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText('SOLADO 01')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /SOLADO 01/ }));
    expect(onChange).toHaveBeenCalledWith('SOLADO 01', 'g1', 'branco');
  });

  it('ao abrir, chama a rolagem com a lista já montada', async () => {
    harness.state.next = () => Promise.resolve({
      data: [
        {
          id: 'inf',
          name: 'INFANTIL',
          sku: 'INF',
          color: null,
          group_id: 'g-inf',
          quantity: 4,
          product_groups: { id: 'g-inf', name: 'INFANTIL' },
        },
        {
          id: 's204',
          name: 'SOLADO 204',
          sku: 'S204',
          color: null,
          group_id: 'g-204',
          quantity: 2,
          product_groups: { id: 'g-204', name: 'SOLADO 204' },
        },
      ],
      error: null,
    });
    const spy = vi.spyOn(selectorListScroll, 'scrollSelectedWithinList');
    try {
      renderSelect(<SoleProductSelect label="Solado" value="INFANTIL" onChange={() => undefined} />);
      openCombobox();
      expect(await screen.findByRole('option', { name: /INFANTIL/ })).toBeInTheDocument();
      const list = screen.getByRole('dialog').querySelector('[cmdk-list]');
      expect(list).toBeInstanceOf(HTMLElement);
      await waitFor(() => {
        expect(spy).toHaveBeenCalledWith(list);
      });
    } finally {
      spy.mockRestore();
    }
  });
});

describe('seletores vizinhos', () => {
  beforeEach(() => {
    catalogs.groups = { data: undefined, isPending: true, isError: false, refetch: vi.fn() };
    catalogs.products = { data: undefined, isPending: true, isError: false, refetch: vi.fn() };
    harness.state.next = () => new Promise<QueryResult>(() => {});
  });

  it('GroupMaterialSelect não diz que não há grupo enquanto grupos e produtos carregam', async () => {
    renderSelect(
      <GroupMaterialSelect label="Cabedal" value="" onChange={() => undefined} />,
    );
    openCombobox();

    expect(await screen.findByText('Carregando materiais…')).toBeInTheDocument();
    expect(screen.queryByText('Nenhum grupo-folha encontrado')).toBeNull();
  });

  it('GroupMaterialSelect oferece nova tentativa quando a leitura falha', async () => {
    catalogs.groups = { data: undefined, isPending: false, isError: true, refetch: vi.fn() };
    catalogs.products = { data: [], isPending: false, isError: false, refetch: vi.fn() };
    renderSelect(
      <GroupMaterialSelect label="Cabedal" value="" onChange={() => undefined} />,
    );
    openCombobox();

    expect(await screen.findByText('Não foi possível carregar os materiais')).toBeInTheDocument();
    expect(screen.queryByText('Nenhum grupo-folha encontrado')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(catalogs.groups.refetch).toHaveBeenCalledTimes(1);
    expect(catalogs.products.refetch).toHaveBeenCalledTimes(1);
  });

  it('DirectComponentSelect distingue carregamento de estoque vazio', async () => {
    renderSelect(
      <DirectComponentSelect label="Fivela" value="" onChange={() => undefined} />,
    );
    openCombobox();

    expect(await screen.findByText('Carregando itens…')).toBeInTheDocument();
    expect(screen.queryByText('Nenhum item ativo no estoque.')).toBeNull();
  });

  it('DirectComponentGroupSelect distingue erro de grupo sem item', async () => {
    harness.state.next = () => Promise.resolve({ data: null, error: { message: 'rede' } });
    renderSelect(
      <DirectComponentGroupSelect label="Grupo" groupId={null} onChange={() => undefined} />,
    );
    openCombobox();

    expect(await screen.findByText('Não foi possível carregar os grupos')).toBeInTheDocument();
    expect(screen.queryByText('Nenhum grupo com item ativo.')).toBeNull();
  });
});
