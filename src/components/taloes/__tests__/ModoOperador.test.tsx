import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ModoOperadorPainel } from '@/components/taloes/ModoOperadorPainel';

afterEach(() => {
  localStorage.removeItem('gestao.modoCorte.setores');
});

function renderPainel(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe('Modo Operador · telas', () => {
  it('administrador alterna as três dinâmicas', () => {
    renderPainel(<ModoOperadorPainel papel="admin" dinamicaInicial="corte" aberto />);
    const alt = screen.getByRole('radiogroup', { name: 'Dinâmica' });
    expect(within(alt).getByRole('radio', { name: 'Lançamento do setor' })).toBeTruthy();
    expect(within(alt).getByRole('radio', { name: 'Corte por talão' })).toBeTruthy();
    expect(within(alt).getByRole('radio', { name: 'Total da OP' })).toBeTruthy();
    expect(document.querySelector('[data-corte-por-talao]')).toBeTruthy();
    expect(document.querySelector('[data-numero="34"]')?.getAttribute('data-falta-numero')).toBe('4');
  });

  it('digitar no 34 atualiza a falta na hora', () => {
    renderPainel(<ModoOperadorPainel papel="operador" dinamicaInicial="corte" aberto />);
    const campo = screen.getByLabelText('Pares cortados no 34') as HTMLInputElement;
    fireEvent.change(campo, { target: { value: '8' } });
    expect(document.querySelector('[data-numero="34"]')?.getAttribute('data-falta-numero')).toBe('2');
    fireEvent.click(screen.getByRole('button', { name: 'Aumentar pares do 34' }));
    expect(document.querySelector('[data-numero="34"]')?.getAttribute('data-falta-numero')).toBe('1');
  });

  it('guardar sem ficha fechada não mexe no lançamento do setor', () => {
    renderPainel(<ModoOperadorPainel papel="operador" dinamicaInicial="corte" aberto />);
    fireEvent.click(screen.getByRole('button', { name: 'Guardar corte' }));
    expect(screen.getByRole('status').textContent).toMatch(/não mudou/);
  });

  it('encarregado não vê o alternador e fica no lançamento do setor', () => {
    renderPainel(<ModoOperadorPainel papel="encarregado" />);
    expect(screen.queryByRole('radiogroup', { name: 'Dinâmica' })).toBeNull();
    expect(document.querySelector('[data-modo-corte]')).toBeTruthy();
    expect(document.querySelector('[data-corte-por-talao]')).toBeNull();
    expect(screen.getByRole('button', { name: /06293/ })).toBeTruthy();
  });

  it('operador lança o total e avisa que o rascunho não soma de novo', () => {
    renderPainel(<ModoOperadorPainel papel="operador" dinamicaInicial="total" aberto />);
    expect(screen.queryByRole('radio', { name: 'Lançamento do setor' })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Lançamento' })).toBeTruthy();
    expect(document.querySelector('[data-previa-numero="34"]')?.textContent).toMatch(/30/);
    fireEvent.click(screen.getByRole('button', { name: 'Lançar 30 fichas' }));
    expect(screen.getByRole('status').textContent).toMatch(/não foram somados de novo/);
  });
});
