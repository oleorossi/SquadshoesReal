import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RelatorioEncarregadoDialog } from '@/components/taloes/RelatorioEncarregadoDialog';
import { TaloesView } from '@/components/taloes/TaloesView';
import type { TalaoOp } from '@/lib/taloes';

const op = (o: Partial<TalaoOp>): TalaoOp => ({
  order_id: o.op ?? 'x', op: o.op ?? 'OP-2026-06199', pv: o.pv ?? 'PV-00252',
  pedido_cliente: o.pedido_cliente ?? '306866', client: 'LNG 10 CONFECCOES LTDA',
  ref: o.ref ?? 'INL01', color: o.color ?? 'ROSADO', quantity: 240,
  grade: { '35': 120, '37': 120 }, status: 'Em Produção', billing_week: '2026-11-S5',
  deadline: '2026-12-12', motor_position: 1, wait_reason: null, stages: [],
  lots: o.lots ?? [1, 2].map((n) => ({
    id: `${o.op ?? 'OP-2026-06199'}-${n}`, n,
    grade: n === 1 ? { '35': 120 } : { '37': 120 },
    quantity: 120, status: 'pending', sector: null, done: {},
    cabedal: { modo: 'prestador' as const, status: 'aguardando' as const, prestador: 'PATRÍCIA', os: 'OS-00394' },
  })),
  ...o,
} as TalaoOp);

const OPS: TalaoOp[] = [
  op({ op: 'OP-2026-06199', pv: 'PV-00252', ref: 'INL01', color: 'ROSADO' }),
  op({ op: 'OP-2026-06228', pv: 'PV-00250', ref: 'I90', color: 'ROSADO', client: 'DAKOTOON CD' }),
  op({ op: 'OP-2026-06203', pv: 'PV-00250', ref: 'SP143', color: 'OFF WHITE', client: 'DAKOTOON CD',
    lots: [1].map((n) => ({
      id: `OP-2026-06203-${n}`, n, grade: { '37': 120 }, quantity: 120, status: 'pending', sector: null, done: {},
      cabedal: { modo: 'interno' as const, status: 'aguardando' as const },
    })),
  }),
];

function renderView(initial = '/producao/taloes') {
  const onImprimirSelecao = vi.fn();
  const r = render(
    <MemoryRouter initialEntries={[initial]}>
      <TaloesView ops={OPS} onImprimirSelecao={onImprimirSelecao} />
    </MemoryRouter>,
  );
  return { ...r, onImprimirSelecao };
}

describe('Relatório do encarregado — busca com ;', () => {
  it('champagne;lng lista só o PV que tem os dois e o botão conta os listados', async () => {
    const user = userEvent.setup();
    const ops = [
      op({ op: 'OP-2026-06227', pv: 'PV-00251', ref: 'I701', color: 'CHAMPAGNE', client: 'LNG 10 CONFECCOES LTDA' }),
      op({ op: 'OP-2026-06229', pv: 'PV-00253', ref: 'I80', color: 'CHAMPAGNE', client: 'DAKOTOON CD' }),
      op({ op: 'OP-2026-06199', pv: 'PV-00252', ref: 'INL01', color: 'ROSADO', client: 'LNG 10 CONFECCOES LTDA' }),
    ];
    render(<RelatorioEncarregadoDialog open onOpenChange={() => {}} ops={ops} />);
    await user.type(screen.getByLabelText(/buscar pedido por PV/i), 'champagne;lng');
    expect(screen.getByRole('button', { name: /marcar os 1 listados/i })).toBeTruthy();
    expect(document.body.textContent).toContain('PV-00251');
    expect(document.body.textContent).not.toContain('PV-00253');
    expect(document.body.textContent).not.toContain('PV-00252');
  });
});

describe('TaloesView — busca e filtros', () => {
  it('digitar Rossdo sugere ROSADO e mostra as OPs da cor', async () => {
    const user = userEvent.setup();
    renderView();
    const input = screen.getByLabelText(/buscar por número da OP/i);
    await user.type(input, 'Rossdo');
    expect(await screen.findByText(/você quis dizer/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'ROSADO' })).toBeTruthy();
    expect(document.body.textContent).toContain('06199-T');
    expect(document.body.textContent).not.toContain('06203-T');
  });

  it('clicar em Você quis dizer ROSADO deixa a busca exata', async () => {
    const user = userEvent.setup();
    renderView();
    await user.type(screen.getByLabelText(/buscar por número da OP/i), 'Rossdo');
    await user.click(screen.getByRole('button', { name: 'ROSADO' }));
    expect((screen.getByLabelText(/buscar por número da OP/i) as HTMLInputElement).value).toBe('ROSADO');
    expect(screen.queryByText(/nenhum resultado exato/i)).toBeNull();
  });

  it('champagne;lng deixa só a OP que tem a cor e o cliente', async () => {
    const user = userEvent.setup();
    const ops = [
      ...OPS,
      op({ op: 'OP-2026-06227', pv: 'PV-00251', ref: 'I701', color: 'CHAMPAGNE', client: 'LNG 10 CONFECCOES LTDA' }),
      op({ op: 'OP-2026-06229', pv: 'PV-00253', ref: 'I80', color: 'CHAMPAGNE', client: 'DAKOTOON CD' }),
    ];
    render(
      <MemoryRouter>
        <TaloesView ops={ops} onImprimirSelecao={vi.fn()} />
      </MemoryRouter>,
    );
    const input = screen.getByLabelText(/buscar por número da OP/i);
    await user.type(input, 'champagne;lng');
    const lista = document.querySelector('[aria-label="Talões por OP"]')!.textContent ?? '';
    expect(lista).toContain('06227');
    expect(lista).not.toContain('06229');
    expect(lista).not.toContain('06199');
    expect(screen.getByText(/de \d+/)).toBeTruthy();
  });

  it('filtro de cor e tamanho 37 restringe a lista e o Marcar os N listados', async () => {
    const user = userEvent.setup();
    const { onImprimirSelecao } = renderView('/producao/taloes?f_cor=ROSADO&f_tam=37');
    const lista = document.querySelector('[aria-label="Talões por OP"]')!.textContent ?? '';
    expect(document.body.textContent).toContain('nº 37');
    expect(lista).toContain('06199-T02');
    expect(lista).not.toContain('06199-T01');
    await user.click(screen.getByText(/selecionar os \d+/i));
    await user.click(screen.getByRole('button', { name: /gerar \d+ talões/i }));
    // Gerar abre a prévia; nada vai para a impressão antes de confirmar.
    expect(onImprimirSelecao).not.toHaveBeenCalled();
    expect(await screen.findByText('Prévia da impressão')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /imprimir \d+ folhas?/i }));
    expect(onImprimirSelecao).toHaveBeenCalled();
    const sel = onImprimirSelecao.mock.calls[0][0];
    const codigos = [...(sel.taloes ?? []), ...(sel.ops ?? [])].join(' ');
    expect(codigos + JSON.stringify(sel)).toMatch(/06199-T02|OP-2026-06199/);
  });
});
