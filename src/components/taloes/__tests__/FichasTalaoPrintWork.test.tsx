import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FichasTalaoPrint } from '@/components/taloes/FichasTalaoPrintWork';
import { opsPrevia } from '@/lib/taloesPrevia';
import { type TalaoOp } from '@/lib/taloes';

describe('FichasTalaoPrint — opção B com foto', () => {
  it('imprime a foto da sandália, o ped. cliente e o QR do ticket', () => {
    const op = opsPrevia().find((o) => o.op === 'OP-2026-06203')!;
    const { container } = render(<FichasTalaoPrint op={op} somenteTalao={1} />);
    expect(screen.getAllByText('06203-T01').length).toBeGreaterThan(0);
    // A4 paisagem: o roteiro inteiro (capa + todos os tickets) cabe numa folha só, em 4 colunas.
    expect(container.querySelectorAll('.folha-talao').length).toBe(1);
    expect(container.querySelector('.folha-talao')?.classList.contains('folha-paisagem')).toBe(true);
    expect(container.querySelector('[data-grade-tickets]')?.getAttribute('data-grade-tickets')).toBe('4');
    expect(container.querySelectorAll('[data-qtd="palmilha"] [data-qtd-ticket="palmilha"]').length).toBe(3);
    expect(container.querySelector('[data-setor="Montagem"] [data-qtd-ticket]')).toBeNull();
    expect(container.querySelectorAll('[data-ticket]').length).toBe(op.stages.length);
    expect(container.querySelector('[data-destaque="Ped. cliente"]')?.textContent).toContain('306187');
    expect(container.querySelector('[data-destaque="Nosso pedido"]')?.textContent).toContain('PV-00255');
    expect(container.querySelector('[data-destaque="OP"]')?.textContent).toContain('OP-2026-06203');
    expect(container.querySelector('[data-destaque="Talão"]')?.textContent).toContain('06203-T01');
    expect(container.querySelector('[data-destaque="Referência"]')?.textContent).toContain('SP143');
    expect(container.querySelector('[data-destaque="Cor"]')?.textContent).toContain('OFF WHITE');
    expect(screen.getByAltText(/SP143 OFF WHITE/)).toHaveAttribute('src', expect.stringContaining('1791732464731-rm6lh2n0pvn.png'));
    expect(container.querySelector('[data-foto-talao="fallback"]')).toBeTruthy();
    expect(screen.getByText('06203-T01-09')).toBeTruthy();
    expect(screen.getByText(/09 · Montagem/)).toBeTruthy();
    expect(screen.getByText(/03 · Corte de Tiras · Preparação/)).toBeTruthy();
    expect(screen.getByText(/FRENTE TIRA OVERLOCK 5MM 30 cm\/par/)).toBeTruthy();
    const tiras = container.querySelector('[data-navalha="Corte de Tiras"]');
    expect(tiras?.getAttribute('data-navalha-vazia')).toBe('1');
    expect(tiras?.textContent).toMatch(/número a número/);
  });

  it('talão de Tiras e de Cabedal mostram os tamanhos do próprio setor', () => {
    const base = opsPrevia().find((o) => o.op === 'OP-2026-06203')!;
    const idx = base.stages.findIndex((st) => st.name === 'Corte de Tiras');
    const stages = [
      ...base.stages.slice(0, idx),
      { name: 'Corte Cabedal', order: idx + 1, status: 'pendente', processed: 0, total: base.quantity },
      ...base.stages.slice(idx),
    ];
    const op: TalaoOp = {
      ...base,
      stages,
      facasTiras: [
        { label: 'P', sizes: ['34', '35', '36'] },
        { label: 'G', sizes: ['37', '38', '39', '40'] },
      ],
    };
    const { container } = render(<FichasTalaoPrint op={op} somenteTalao={1} />);
    const tiras = container.querySelector('[data-navalha="Corte de Tiras"]');
    expect(tiras?.textContent).toMatch(/P/);
    expect(tiras?.textContent).toMatch(/G/);
    expect(tiras?.textContent).not.toMatch(/\bM\b/);
    const cabedal = container.querySelector('[data-navalha="Corte Cabedal"]');
    expect(cabedal?.textContent).toMatch(/P/);
    expect(cabedal?.textContent).toMatch(/M/);
    expect(cabedal?.textContent).toMatch(/G/);
  });

  it('mostra aviso visível quando a ref/cor não tem foto', () => {
    const base = opsPrevia().find((o) => o.op === 'OP-2026-06203')!;
    const sem: TalaoOp = { ...base, photo: { url: null, match: 'missing', source: null }, lots: base.lots.slice(0, 1) };
    render(<FichasTalaoPrint op={sem} somenteTalao={1} />);
    expect(screen.getByText('sem foto')).toBeTruthy();
    expect(document.querySelector('[data-foto-talao="missing"]')).toBeTruthy();
  });
});
