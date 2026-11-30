import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { GestaoLancamento } from '@/components/taloes/GestaoLancamento';
import { opsPrevia } from '@/lib/taloesPrevia';
import { faltaTotal, setorAtual } from '@/lib/taloes';

function wrap(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

describe('GestaoLancamento', () => {
  it('escolhe o setor, lista os pendentes e abre o lançamento por numeração', () => {
    const ops = opsPrevia();
    const onLancar = vi.fn();
    wrap(<GestaoLancamento ops={ops} onLancar={onLancar} />);

    expect(screen.getByRole('heading', { name: 'Lançar como operador' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Palmilha · Fibra/i }));

    const fibra = ops.flatMap((op) => op.lots.map((l) => ({ op, l }))).filter(({ op, l }) => setorAtual(op, l) === 'Palmilha · Fibra');
    expect(fibra.length).toBeGreaterThan(0);
    const { op, l } = fibra[0];
    const falta = faltaTotal(l, 'Palmilha · Fibra');
    expect(screen.getAllByText(new RegExp(`${op.op.replace(/^OP-\d{4}-/, '')}-T${String(l.n).padStart(2, '0')}`)).length).toBeGreaterThan(0);

    fireEvent.click(screen.getAllByRole('button', { name: 'Lançar' })[0]);
    expect(screen.getByRole('dialog', { name: 'Lançamento do talão' })).toBeTruthy();
    expect(screen.getByLabelText('Fechar lançamento')).toBeTruthy();
    expect(screen.getAllByText(/feito/i).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: new RegExp(`Lançar tudo que falta \\(${falta}\\)`) })).toBeTruthy();
  });
});
