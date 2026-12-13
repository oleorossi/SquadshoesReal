import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { GestaoUxPrevia } from '@/components/taloes/ux/GestaoUxPrevia';
import { SETOR_CORTE_EXEMPLO } from '@/lib/modoOperadorExemplo';

function renderUx(papel: 'operador' | 'admin' | 'encarregado') {
  return render(
    <MemoryRouter>
      <GestaoUxPrevia
        papel={papel}
        hoje={new Date('2026-12-13T12:00:00')}
        setores={papel === 'operador' ? [SETOR_CORTE_EXEMPLO] : undefined}
      />
    </MemoryRouter>,
  );
}

describe('Grade da Gestão', () => {
  it('admin vê a grade número a número', () => {
    renderUx('admin');
    expect(document.querySelector('[data-ux-grade]')).toBeTruthy();
    expect(document.querySelector('[data-numero="39"]')?.getAttribute('data-cortado')).toBe('0');
    expect(document.querySelector('[data-numero="39"]')?.getAttribute('data-total')).toBe('20');
    expect(document.querySelector('[data-matriz-numeros]')).toBeTruthy();
  });

  it('digitar os pares confirma no blur e não passa do total', () => {
    renderUx('operador');
    const campo = screen.getAllByLabelText('Pares cortados no 35')[0] as HTMLInputElement;
    expect(campo.inputMode).toBe('numeric');
    fireEvent.change(campo, { target: { value: '12' } });
    expect(document.querySelector('[data-numero="35"]')?.getAttribute('data-cortado')).toBe('8');
    fireEvent.blur(campo);
    expect(document.querySelector('[data-numero="35"]')?.getAttribute('data-cortado')).toBe('12');
    fireEvent.change(campo, { target: { value: '99' } });
    fireEvent.blur(campo);
    expect(document.querySelector('[data-numero="35"]')?.getAttribute('data-cortado')).toBe('20');
    expect(document.querySelector('[data-numero="35"]')?.getAttribute('data-completo')).toBe('1');
  });

  it('Tudo marca o número inteiro e o 34 da prévia já está completo', () => {
    renderUx('operador');
    const n34 = document.querySelector('[data-numero="34"]');
    expect(n34?.getAttribute('data-cortado')).toBe('10');
    expect(n34?.getAttribute('data-total')).toBe('10');
    expect(n34?.getAttribute('data-completo')).toBe('1');
    fireEvent.click(screen.getAllByRole('button', { name: 'Tudo no 39' })[0]);
    const n39 = document.querySelector('[data-numero="39"]');
    expect(n39?.getAttribute('data-cortado')).toBe('20');
    expect(n39?.getAttribute('data-completo')).toBe('1');
  });
});
