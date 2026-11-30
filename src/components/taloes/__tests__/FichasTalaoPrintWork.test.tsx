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
    expect(container.querySelectorAll('.folha-talao').length).toBe(1);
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
    expect(screen.getByText(/FRENTE · TIRA OVERLOCK 5MM · 30 cm\/par/)).toBeTruthy();
  });

  it('mostra aviso visível quando a ref/cor não tem foto', () => {
    const base = opsPrevia().find((o) => o.op === 'OP-2026-06203')!;
    const sem: TalaoOp = { ...base, photo: { url: null, match: 'missing', source: null }, lots: base.lots.slice(0, 1) };
    render(<FichasTalaoPrint op={sem} somenteTalao={1} />);
    expect(screen.getByText('SEM FOTO')).toBeTruthy();
    expect(document.querySelector('[data-foto-talao="missing"]')).toBeTruthy();
  });
});
