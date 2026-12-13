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
    expect(document.querySelector('[data-ux-grade]')).toBeTruthy();
    expect(document.querySelector('[data-numero="34"]')?.getAttribute('data-cortado')).toBe('6');
    expect(document.querySelector('[data-numero="34"]')?.getAttribute('data-total')).toBe('10');
  });

  it('digitar no 34 confirma no blur e o + ajusta um par', () => {
    renderPainel(<ModoOperadorPainel papel="operador" dinamicaInicial="corte" aberto />);
    const campo = screen.getAllByLabelText('Pares cortados no 34')[0] as HTMLInputElement;
    expect(campo.inputMode).toBe('numeric');
    fireEvent.focus(campo);
    fireEvent.change(campo, { target: { value: '8' } });
    fireEvent.blur(campo);
    expect(document.querySelector('[data-numero="34"]')?.getAttribute('data-cortado')).toBe('8');
    fireEvent.click(screen.getAllByRole('button', { name: 'Aumentar pares do 34' })[0]);
    expect(document.querySelector('[data-numero="34"]')?.getAttribute('data-cortado')).toBe('9');
  });

  it('Tudo preenche o total do número sem lançar ficha incompleta', () => {
    renderPainel(<ModoOperadorPainel papel="operador" dinamicaInicial="corte" aberto />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Tudo no 39' })[0]);
    expect(document.querySelector('[data-numero="39"]')?.getAttribute('data-cortado')).toBe('20');
    expect(document.querySelector('[data-numero="39"]')?.getAttribute('data-completo')).toBe('1');
    expect(screen.queryByText(/ficha entrou|fichas entraram/)).toBeNull();
  });

  it('encarregado não vê o alternador e fica no lançamento do setor', () => {
    renderPainel(<ModoOperadorPainel papel="encarregado" />);
    expect(screen.queryByRole('radiogroup', { name: 'Dinâmica' })).toBeNull();
    expect(document.querySelector('[data-modo-corte]')).toBeTruthy();
    expect(document.querySelector('[data-ux-grade]')).toBeNull();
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
