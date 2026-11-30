import { describe, expect, it } from 'vitest';
import { MemoryRouter, useSearchParams } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useFiltrosTaloesUrl } from '@/hooks/useFiltrosTaloesUrl';
import { filtrosVazios } from '@/lib/taloesBusca';

function Probe() {
  const { busca, filtros, setBusca, setFiltros, limpar } = useFiltrosTaloesUrl();
  const [params] = useSearchParams();
  return (
    <div>
      <div data-testid="q">{busca}</div>
      <div data-testid="cor">{filtros.cores.join(',')}</div>
      <div data-testid="url">{params.toString()}</div>
      <button type="button" onClick={() => setBusca('Rossdo')}>buscar</button>
      <button type="button" onClick={() => setFiltros({ ...filtrosVazios(), cores: ['ROSADO'], tamanhos: ['37'] })}>filtrar</button>
      <button type="button" onClick={limpar}>limpar</button>
    </div>
  );
}

describe('useFiltrosTaloesUrl', () => {
  it('lê e grava busca/filtros na URL, preservando aba', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/producao/taloes?aba=chao']}>
        <Probe />
      </MemoryRouter>,
    );
    await user.click(screen.getByText('buscar'));
    expect(screen.getByTestId('q').textContent).toBe('Rossdo');
    expect(screen.getByTestId('url').textContent).toContain('q=Rossdo');
    expect(screen.getByTestId('url').textContent).toContain('aba=chao');
    await user.click(screen.getByText('filtrar'));
    expect(screen.getByTestId('cor').textContent).toBe('ROSADO');
    expect(screen.getByTestId('url').textContent).toContain('f_cor=ROSADO');
    expect(screen.getByTestId('url').textContent).toContain('f_tam=37');
    await user.click(screen.getByText('limpar'));
    expect(screen.getByTestId('q').textContent).toBe('');
    expect(screen.getByTestId('cor').textContent).toBe('');
    expect(screen.getByTestId('url').textContent).toContain('aba=chao');
    expect(screen.getByTestId('url').textContent).not.toContain('f_cor');
  });
});
