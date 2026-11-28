import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SizePointingFields } from '../SizePointingFields';
import { applyFichaCountFill, clampSizeQuantity, type SizeMap } from '@/lib/production/sizePointing';

const balance = {
  sizes: ['34', '35'],
  target: { '34': 75, '35': 12 },
  known: {},
  pending: { '34': 75, '35': 12 },
  legacyUnallocated: 0,
  pairRemaining: 87,
  launchable: 87,
};

function Harness() {
  const [value, setValue] = useState<SizeMap>({ '34': 75, '35': 12 });
  return (
    <SizePointingFields
      balance={balance}
      backward={false}
      value={value}
      onChange={(size, next, blocked) => {
        const cap = balance.pending[size] || 0;
        setValue(prev => ({ ...prev, [size]: blocked ? cap : clampSizeQuantity(next, cap) }));
      }}
    />
  );
}

describe('contador ao vivo da numeração', () => {
  it('abre preenchido com o saldo e mostra concluído', () => {
    render(<Harness />);
    expect(screen.getByLabelText('Numeração 34')).toHaveValue('75');
    expect(screen.getAllByText('concluído').length).toBeGreaterThan(0);
  });

  it('ao digitar 60 no 34 mostra 60/15 com a falta em destaque', () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('Numeração 34'), { target: { value: '60' } });
    expect(screen.getByLabelText('Numeração 34')).toHaveValue('60');
    expect(screen.getByText('60')).toBeInTheDocument();
    expect(screen.getByText('15')).toBeInTheDocument();
    expect(screen.getByText('15').className).toMatch(/amber/);
  });

  it('na faixa P mostra 40/12 e bloqueia com a mensagem da faixa', () => {
    function KnifeHarness() {
      const [value, setValue] = useState<SizeMap>({ P: 0 });
      return (
        <SizePointingFields
          kind="knife"
          hints={{ P: '34·35' }}
          balance={{
            sizes: ['P'],
            target: { P: 52 },
            known: {},
            pending: { P: 52 },
            legacyUnallocated: 0,
            pairRemaining: 52,
            launchable: 52,
          }}
          backward={false}
          value={value}
          onChange={(size, next) => {
            setValue(prev => ({ ...prev, [size]: clampSizeQuantity(next, 52) }));
          }}
        />
      );
    }
    render(<KnifeHarness />);
    expect(screen.getByText('34·35')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Faixa P'), { target: { value: '40' } });
    expect(screen.getByText('40')).toBeInTheDocument();
    expect(screen.getByText('12').className).toMatch(/amber/);
    fireEvent.change(screen.getByLabelText('Faixa P'), { target: { value: '60' } });
    expect(screen.getByLabelText('Faixa P')).toHaveValue('52');
    expect(screen.getByRole('alert')).toHaveTextContent('Faixa P: 60 passa o saldo de 52 pares.');
  });

  it('não deixa passar do saldo', () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('Numeração 34'), { target: { value: '80' } });
    expect(screen.getByLabelText('Numeração 34')).toHaveValue('75');
    expect(screen.getByRole('alert')).toHaveTextContent('O 34 só tem 75 pares');
  });

  it('a grade usa colunas responsivas, sem rolagem horizontal', () => {
    render(<Harness />);
    const grid = screen.getByTestId('size-pointing-grid');
    expect(grid.className).toMatch(/grid/);
    expect(grid.className).toMatch(/grid-cols-4/);
    expect(grid.className).toMatch(/xl:grid-cols-12/);
    expect(grid.className).not.toMatch(/overflow-x-auto/);
  });

  it('mostra o toggle de grade proporcional quando há mais de um tamanho', () => {
    function ProportionalHarness() {
      const [value, setValue] = useState<SizeMap>({ '34': 75, '35': 12 });
      const [enabled, setEnabled] = useState(true);
      return (
        <SizePointingFields
          balance={balance}
          backward={false}
          value={value}
          proportionalEnabled={enabled}
          onProportionalEnabledChange={setEnabled}
          onChange={(size, next) => {
            const cap = balance.pending[size] || 0;
            setValue(prev => ({ ...prev, [size]: clampSizeQuantity(next, cap) }));
          }}
        />
      );
    }
    render(<ProportionalHarness />);
    expect(screen.getByLabelText('Preencher grade proporcional')).toBeChecked();
  });
});

describe('atalho preencher por fichas', () => {
  const fichaGrade = { '34': 1, '35': 1 };
  function FichaHarness() {
    const [value, setValue] = useState<SizeMap>({ '34': 75, '35': 12 });
    const [limit, setLimit] = useState<string | null>(null);
    return (
      <SizePointingFields
        balance={balance}
        backward={false}
        value={value}
        fichaGrade={fichaGrade}
        totalStandardFichas={12}
        fichaLimitMessage={limit}
        onFillByFichas={count => {
          const res = applyFichaCountFill({
            sizes: balance.sizes,
            fichaGrade,
            count,
            caps: balance.pending,
          });
          setValue(res.next);
          setLimit(res.limited
            ? `Pediu ${res.requested} fichas, mas o saldo limitou alguns números.`
            : null);
        }}
        onChange={(size, next) => {
          const cap = balance.pending[size] || 0;
          setValue(prev => ({ ...prev, [size]: clampSizeQuantity(next, cap) }));
        }}
      />
    );
  }

  it('mostra o campo Fichas e quantas cabem no saldo', () => {
    render(<FichaHarness />);
    expect(screen.getByTestId('ficha-fill')).toBeInTheDocument();
    expect(screen.getByLabelText('Quantidade de fichas')).toBeInTheDocument();
    expect(screen.getByText(/Neste saldo cabem 12 de 12 fichas/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Preencher grade' })).toBeDisabled();
  });

  it('preenche a grade padrão vezes o número de fichas e deixa o campo editável', () => {
    render(<FichaHarness />);
    fireEvent.change(screen.getByLabelText('Quantidade de fichas'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preencher grade' }));
    expect(screen.getByLabelText('Numeração 34')).toHaveValue('10');
    expect(screen.getByLabelText('Numeração 35')).toHaveValue('10');
    fireEvent.change(screen.getByLabelText('Numeração 34'), { target: { value: '12' } });
    expect(screen.getByLabelText('Numeração 34')).toHaveValue('12');
    expect(screen.getByLabelText('Numeração 35')).toHaveValue('10');
  });

  it('avisa quando o saldo limita a grade pedida', () => {
    render(<FichaHarness />);
    fireEvent.change(screen.getByLabelText('Quantidade de fichas'), { target: { value: '80' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preencher grade' }));
    expect(screen.getByLabelText('Numeração 34')).toHaveValue('75');
    expect(screen.getByLabelText('Numeração 35')).toHaveValue('12');
    expect(screen.getByRole('alert')).toHaveTextContent('o saldo limitou alguns números');
  });
});
