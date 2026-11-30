import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { AvisoVoltar } from '@/components/ui/aviso-voltar';

describe('AvisoVoltar', () => {
  it('não aparece sem returnTo', () => {
    render(
      <MemoryRouter initialEntries={['/terceirizados?tab=receber']}>
        <AvisoVoltar />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('aviso-voltar')).toBeNull();
  });

  it('volta para a tela de origem com rótulo em português', () => {
    render(
      <MemoryRouter initialEntries={['/terceirizados?tab=receber&returnTo=%2Fsales%3Fpv%3Dpv-255']}>
        <AvisoVoltar />
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: 'Voltar para Pedidos' });
    expect(link).toHaveAttribute('href', '/sales?pv=pv-255');
  });
});
