import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TaloesView } from '@/components/taloes/TaloesView';
import { opsPrevia } from '@/lib/taloesPrevia';
import { codigoTalao } from '@/lib/taloes';

function wrap(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

describe('TaloesView — parte física (sem lançamento)', () => {
  it('não tem botão Lançar nem painel de lançamento; aponta para a Gestão', () => {
    wrap(<TaloesView ops={opsPrevia()} onImprimirSelecao={vi.fn()} />);
    expect(screen.queryAllByRole('button', { name: 'Lançar' })).toHaveLength(0);
    expect(screen.queryByRole('dialog', { name: 'Lançamento do talão' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Gestão' }).getAttribute('href')).toBe('/producao/gestao');
  });

  it('tocar no talão marca para imprimir', () => {
    const ops = opsPrevia();
    const cod = codigoTalao(ops[0].op, ops[0].lots[0].n);
    wrap(<TaloesView ops={ops} onImprimirSelecao={vi.fn()} />);
    fireEvent.click(document.querySelector(`[data-codigo="${cod}"]`) as HTMLElement);
    expect(screen.getByText(/1 talão selecionado/i)).toBeTruthy();
    const box = screen.getByRole('checkbox', { name: `Marcar talão ${cod} para imprimir` });
    expect(box.getAttribute('data-state')).toBe('checked');
  });
});
