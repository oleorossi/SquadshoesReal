import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { GestaoUxPrevia } from '@/components/taloes/ux/GestaoUxPrevia';
import { SETOR_CORTE_EXEMPLO } from '@/lib/modoOperadorExemplo';

function renderUx(opcao: 'a' | 'b' | 'c', papel: 'operador' | 'admin' | 'encarregado') {
  return render(
    <MemoryRouter>
      <GestaoUxPrevia
        opcao={opcao}
        papel={papel}
        hoje={new Date('2026-12-13T12:00:00')}
        setores={papel === 'operador' ? [SETOR_CORTE_EXEMPLO] : undefined}
      />
    </MemoryRouter>,
  );
}

describe('Prévia de UX · telas', () => {
  it('lista do operador mostra a falta do 39 e o + muda na hora', () => {
    renderUx('a', 'operador');
    expect(screen.getByText('OP 06293')).toBeTruthy();
    expect(document.querySelector('[data-numero="39"]')?.getAttribute('data-falta-numero')).toBe('20');
    fireEvent.click(screen.getByRole('button', { name: 'Aumentar pares do 39' }));
    expect(document.querySelector('[data-numero="39"]')?.getAttribute('data-falta-numero')).toBe('19');
    expect(document.querySelector('[data-analise]')?.className).toMatch(/hidden/);
    expect(document.querySelector('[data-analise]')?.className).toMatch(/md:grid/);
  });

  it('encarregado lança ficha e não conta o rascunho de novo', () => {
    renderUx('a', 'encarregado');
    expect(screen.queryByRole('button', { name: 'Aumentar pares do 39' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Lançar 1 ficha' }));
    expect(screen.getByRole('status').textContent).toMatch(/saiu do rascunho|saíram do rascunho/);
    expect(screen.queryByRole('radiogroup', { name: 'O que fazer' })).toBeNull();
  });

  it('admin alterna cortar e lançar na fila e na grade', () => {
    const { unmount } = renderUx('b', 'admin');
    expect(document.querySelector('[data-ux-previa]')?.getAttribute('data-ux-previa')).toBe('b');
    expect(document.querySelector('[data-fila-agora]')?.getAttribute('data-fila-agora')).toBe('06293');
    fireEvent.click(screen.getByRole('radio', { name: 'Lançar' }));
    expect(screen.getAllByRole('button', { name: 'Lançar 1 ficha' }).length).toBeGreaterThan(0);
    unmount();
    renderUx('c', 'admin');
    expect(document.querySelector('[data-ux-grade]')).toBeTruthy();
    expect(document.querySelector('[data-numero="39"]')?.getAttribute('data-cortado')).toBe('0');
    expect(document.querySelector('[data-numero="39"]')?.getAttribute('data-total')).toBe('20');
    expect(document.querySelector('[data-matriz-numeros]')).toBeTruthy();
  });

  it('digitar os pares confirma no blur e não passa do total', () => {
    renderUx('c', 'operador');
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
    renderUx('c', 'operador');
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
