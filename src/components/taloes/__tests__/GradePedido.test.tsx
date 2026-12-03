import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GradePedido } from '@/components/taloes/GradePedido';

const celulas = [
  { numero: '34', total: 80, feito: 20, falta: 60 },
  { numero: '37', total: 160, feito: 160, falta: 0 },
];

describe('GradePedido (número a número, só leitura)', () => {
  it('mostra cada número com feito/total e o que falta (34 → 20/80, falta 60)', () => {
    render(<GradePedido celulas={celulas} fichas={{ total: 80, feito: 35, falta: 45 }} />);
    const t34 = document.querySelector('[data-numero-grade="34"]') as HTMLElement;
    expect(t34.getAttribute('data-feito-total')).toBe('20/80');
    expect(within(t34).getByText('falta')).toBeTruthy();
    expect(t34.textContent).toContain('20/80');
    expect(t34.textContent).toContain('60');
    const t37 = document.querySelector('[data-numero-grade="37"]') as HTMLElement;
    expect(t37.textContent).toContain('completo');
    // Resumo em fichas: 35/80, faltam 45.
    expect(document.querySelector('[data-resumo-fichas="35/80"]')!.textContent).toContain('faltam 45');
  });

  it('mostra a grade individual da ficha com o total de pares por ficha', () => {
    render(<GradePedido celulas={celulas} ficha={{ grade: { '34': 1, '35': 2, '36': 3 }, pares: 12, uniforme: true }} />);
    expect(document.querySelector('[data-grade-ficha="12"]')!.textContent).toContain('12 pares por ficha');
    expect(document.querySelector('[data-ficha-numero="35"]')!.textContent).toContain('2');
  });

  it('com fichas a lançar, o número aparece já com o acréscimo e o saldo novo', () => {
    render(<GradePedido celulas={celulas} acrescimo={{ '34': 10 }} />);
    const t34 = document.querySelector('[data-numero-grade="34"]') as HTMLElement;
    expect(t34.getAttribute('data-feito-total')).toBe('30/80');
    expect(t34.getAttribute('data-falta')).toBe('50');
    expect(screen.getByText('+10')).toBeTruthy();
  });

  it('avisa quando parte do feito foi apontada no total do setor, sem número', () => {
    render(<GradePedido celulas={celulas} semNumero={120} />);
    expect(document.querySelector('[data-sem-numero="120"]')).toBeTruthy();
  });

  it('não tem nenhum campo de preenchimento (derivado, só leitura)', () => {
    const { container } = render(<GradePedido celulas={celulas} />);
    expect(container.querySelector('input, button')).toBeNull();
  });
});
