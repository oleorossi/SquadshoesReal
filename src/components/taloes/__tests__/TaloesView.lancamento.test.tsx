import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TaloesView } from '@/components/taloes/TaloesView';
import { opsPrevia } from '@/lib/taloesPrevia';
import { codigoTalao } from '@/lib/taloes';

function wrap(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

describe('TaloesView — toque no talão vs checkbox', () => {
  it('tocar no talão ou em Lançar abre o lançamento, sem marcar para impressão', () => {
    const ops = opsPrevia();
    const op = ops[0];
    const talao = op.lots[0];
    const cod = codigoTalao(op.op, talao.n);
    wrap(<TaloesView ops={ops} onLancar={vi.fn()} onImprimirSelecao={vi.fn()} />);

    expect(screen.queryByRole('checkbox', { name: new RegExp(`Marcar talão ${cod}`) })).toBeNull();
    fireEvent.click(screen.getByTestId ? screen.getAllByRole('button', { name: 'Lançar' })[0] : screen.getAllByRole('button', { name: 'Lançar' })[0]);
    expect(screen.getByRole('dialog', { name: 'Lançamento do talão' })).toBeTruthy();
    expect(screen.getByLabelText('Fechar lançamento')).toBeTruthy();
    expect(screen.queryByText(/talões marcados/i)).toBeNull();
  });

  it('o checkbox só aparece no modo Selecionar para imprimir e não abre o lançamento', () => {
    const ops = opsPrevia();
    const op = ops[0];
    const talao = op.lots[0];
    const cod = codigoTalao(op.op, talao.n);
    wrap(<TaloesView ops={ops} onLancar={vi.fn()} onImprimirSelecao={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Selecionar para imprimir' }));
    const box = screen.getByRole('checkbox', { name: `Marcar talão ${cod} para imprimir` });
    fireEvent.click(box);
    expect(screen.getByText(/1 talões marcados|1 talão marcado/i)).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Lançamento do talão' })).toBeNull();
  });
});
