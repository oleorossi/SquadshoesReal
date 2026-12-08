import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { GestaoLancamento } from '@/components/taloes/GestaoLancamento';
import { opsPrevia } from '@/lib/taloesPrevia';

function wrap(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

describe('GestaoLancamento (setor → ref/cor → número → quantidade)', () => {
  it('mostra todos os setores e lança 60 pares no nº 34 do INL01 ROSADO na Fibra', async () => {
    const onLancar = vi.fn();
    wrap(<GestaoLancamento ops={opsPrevia()} onLancar={onLancar} />);

    expect(screen.getByRole('radio', { name: /Palmilha · Forração/ })).toBeTruthy();
    expect(screen.getByRole('radio', { name: /Acabamento Palmilha/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /Palmilha · Fibra/ }));

    fireEvent.click(screen.getByRole('button', { name: /INL01 · ROSADO/ }));
    const card = document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]') as HTMLElement;
    const input = within(card).getByLabelText('Quantidade no 34');
    fireEvent.change(input, { target: { value: '60' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Lançar 60 pares' }));

    expect(onLancar).toHaveBeenCalledTimes(1);
    const [setor, linha, partes] = onLancar.mock.calls[0];
    expect(setor).toBe('Palmilha · Fibra');
    expect(linha.key).toBe('INL01|ROSADO|PV-00252');
    expect(partes.reduce((s: number, p: { sizes: Record<string, number> }) => s + (p.sizes['34'] ?? 0), 0)).toBe(60);
  });

  it('não deixa passar do que falta no número', () => {
    wrap(<GestaoLancamento ops={opsPrevia()} onLancar={vi.fn()} setorInicial="Palmilha · Fibra" />);
    fireEvent.click(screen.getByRole('button', { name: /INL01 · ROSADO/ }));
    const card = document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]') as HTMLElement;
    const input = within(card).getByLabelText('Quantidade no 34') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '999' } });
    expect(input.value).toBe('75');
  });
});

describe('GestaoLancamento · fichas', () => {
  it('10 fichas mostra o resumo e só grava ao confirmar', () => {
    const onLancar = vi.fn();
    wrap(<GestaoLancamento ops={opsPrevia()} onLancar={onLancar} setorInicial="Palmilha · Fibra" />);
    fireEvent.click(screen.getByRole('button', { name: /INL01 · ROSADO/ }));
    const card = document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]') as HTMLElement;
    expect((card.querySelector('[data-fichas]') as HTMLElement).textContent).toMatch(/faltam 75 fichas/);
    fireEvent.change(within(card).getByLabelText('Fichas cortadas'), { target: { value: '10' } });
    fireEvent.click(within(card).getByRole('button', { name: /Conferir 10 fichas \(120 pares\)/ }));
    const resumo = within(card).getByRole('region', { name: 'Resumo das fichas' });
    expect(resumo.textContent).toMatch(/06199-T01/);
    expect(onLancar).not.toHaveBeenCalled();
    fireEvent.click(within(resumo).getByRole('button', { name: 'Confirmar e lançar' }));
    expect(onLancar).toHaveBeenCalledTimes(1);
    expect(onLancar.mock.calls[0][2]).toHaveLength(1);
  });
});

describe('GestaoLancamento · histórico da OP', () => {
  it('o cartão abre o histórico / corrigir daquela OP', () => {
    const onHistorico = vi.fn();
    wrap(<GestaoLancamento ops={opsPrevia()} onLancar={vi.fn()} setorInicial="Palmilha · Fibra" onHistorico={onHistorico} />);
    const card = document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]') as HTMLElement;
    fireEvent.click(within(card).getAllByRole('button', { name: 'Histórico / Corrigir' })[0]);
    expect(onHistorico).toHaveBeenCalledTimes(1);
    expect(onHistorico.mock.calls[0][0].op).toMatch(/^OP-/);
    expect(onHistorico.mock.calls[0][0].order_id).toBeTruthy();
  });
});

describe('GestaoLancamento · seletor compacto', () => {
  it('usa o seletor compacto e um setor de corte chama onModoCorte', () => {
    const onModoCorte = vi.fn();
    wrap(<GestaoLancamento ops={opsPrevia()} onLancar={vi.fn()} onModoCorte={onModoCorte} />);
    expect(document.querySelector('[data-seletor-setores]')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /Palmilha · Fibra/ }));
    expect(onModoCorte).toHaveBeenCalledWith('Palmilha · Fibra');
  });
});
