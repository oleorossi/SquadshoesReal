import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ListaLancamentosDaOp } from '@/components/taloes/LancamentosDaOp';
import type { LancamentoDaOp } from '@/hooks/useTaloes';
import type { TalaoOp } from '@/lib/taloes';

function linha(parcial: Partial<LancamentoDaOp> & Pick<LancamentoDaOp, 'id' | 'stage'>): LancamentoDaOp {
  return {
    batch_key: 'lote-1',
    created_at: '2026-12-08T15:00:00.000Z',
    user_id: 'u1',
    user_name: 'Ana',
    origin: 'fichas',
    quantity: 240,
    note: null,
    taloes: [{ lot_id: 'l1', n: 1, pares: 240 }],
    reversed: false,
    reversed_at: null,
    reversed_by_name: null,
    ...parcial,
  };
}

const op = {
  order_id: 'op1',
  op: 'OP-2026-07010',
  pv: 'PV-1',
  ref: 'I701',
  color: 'Preto',
  quantity: 240,
  grade: { '34': 80, '35': 80, '36': 80 },
  lots: [{ id: 'l1', n: 1, quantity: 240, grade: { '34': 80, '35': 80, '36': 80 }, status: 'in_progress', sector: 'Solagem', done: {} }],
  stages: [],
  status: 'Em Produção',
} as unknown as TalaoOp;

function renderLista(linhas: LancamentoDaOp[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ListaLancamentosDaOp op={op} linhas={linhas} admin userId="u1" simular />
    </QueryClientProvider>,
  );
}

describe('ListaLancamentosDaOp', () => {
  it('lista do mais novo ao mais antigo, marca o estornado e desfaz o setor escolhido na prévia', () => {
    renderLista([
      linha({ id: 'velho', stage: 'Palmilha · Fibra', created_at: '2026-12-08T10:00:00.000Z' }),
      linha({
        id: 'novo', stage: 'Solagem', created_at: '2026-12-08T18:00:00.000Z',
        reversed: true, reversed_by_name: 'Leo', reversed_at: '2026-12-08T19:00:00.000Z',
      }),
    ]);
    const itens = screen.getAllByRole('listitem');
    expect(itens[0].textContent).toMatch(/Solagem/);
    expect(itens[0].textContent).toMatch(/estornado por Leo/);
    expect(itens[1].textContent).toMatch(/Fibra/);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Desfazer Fibra' }));
    fireEvent.click(screen.getByRole('button', { name: /Desfazer/ }));
    fireEvent.click(screen.getByRole('button', { name: 'setor marcado por engano' }));
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }));
    expect(screen.getByText(/estornado por Você \(prévia\)/)).toBeTruthy();
  });

  it('no mesmo horário segue Fibra, Forração e o talão, e a linha do desfazer tem 44px', () => {
    const hora = '2026-12-08T15:00:00.000Z';
    renderLista([
      linha({ id: 's', stage: 'Solagem', created_at: hora, taloes: [{ lot_id: 'a', n: 1, pares: 24 }] }),
      linha({ id: 'f2', stage: 'Palmilha · Fibra', created_at: hora, taloes: [{ lot_id: 'b', n: 2, pares: 24 }] }),
      linha({ id: 'f1', stage: 'Palmilha · Fibra', created_at: hora, taloes: [{ lot_id: 'c', n: 1, pares: 24 }] }),
    ]);
    const itens = screen.getAllByRole('listitem');
    expect(itens.map((el) => el.getAttribute('data-lancamento-setor'))).toEqual([
      'Palmilha · Fibra', 'Palmilha · Fibra', 'Solagem',
    ]);
    expect(itens[0].textContent).toMatch(/T01/);
    expect(itens[1].textContent).toMatch(/T02/);
    const caixa = screen.getAllByRole('checkbox', { name: /Desfazer Fibra/ })[0];
    expect(caixa.className).toMatch(/h-11/);
    expect(caixa.className).toMatch(/w-11/);
    expect(caixa.closest('label')?.className).toMatch(/min-h-11/);
    const busca = screen.getByRole('textbox', { name: 'Buscar lançamento' });
    expect(busca.className).toMatch(/md:h-11/);
  });

  it('os talões da mesma linha saem em ordem crescente', () => {
    renderLista([
      linha({
        id: 'm',
        stage: 'Costura Cabedal',
        taloes: [
          { lot_id: 'b', n: 2, pares: 12 },
          { lot_id: 'a', n: 1, pares: 12 },
        ],
      }),
    ]);
    const texto = screen.getByRole('listitem').textContent ?? '';
    expect(texto.indexOf('T01')).toBeGreaterThanOrEqual(0);
    expect(texto.indexOf('T01')).toBeLessThan(texto.indexOf('T02'));
  });

  it('Corrigir para N fichas usa o total do setor na OP, não o da linha clicada', () => {
    const grade = { '34': 1, '35': 2, '36': 3, '37': 6 };
    const opDoze = {
      ...op,
      quantity: 240,
      grade,
      lots: [{ ...op.lots[0], quantity: 240, grade }],
    } as unknown as TalaoOp;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ListaLancamentosDaOp
          op={opDoze}
          linhas={[
            linha({
              id: 'manha', stage: 'Palmilha · Forração', batch_key: 'a',
              quantity: 120, created_at: '2026-12-08T10:00:00.000Z',
              taloes: [{ lot_id: 'l1', n: 1, pares: 120 }],
            }),
            linha({
              id: 'tarde', stage: 'Palmilha · Forração', batch_key: 'b',
              quantity: 120, created_at: '2026-12-08T16:00:00.000Z',
              taloes: [{ lot_id: 'l1', n: 1, pares: 120 }],
            }),
          ]}
          admin
          userId="u1"
          simular
        />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Corrigir para N fichas' })[0]);
    expect(screen.getByText(/total do setor nesta OP/)).toBeTruthy();
    expect(screen.getByText(/Antes:/).textContent).toMatch(/20 fichas/);
    expect(screen.getByLabelText('Fichas depois da correção')).toHaveValue('20');
  });
});
