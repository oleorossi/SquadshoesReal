import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FolhasMarcacaoFichas } from '@/components/taloes/MarcacaoFichasPrintWork';
import { documentosMarcacao } from '@/lib/marcacaoFichas';
import type { TalaoOp } from '@/lib/taloes';

const GRADE_TALAO = { '34': 10, '35': 10, '36': 20, '37': 30, '38': 20, '39': 20, '40': 10 };

function opDeCemFichas(): TalaoOp {
  return {
    order_id: 'op-06203',
    op: 'OP-2026-06203',
    pv: 'PV-00255',
    pedido_cliente: null,
    client: 'LNG 10 CONFECCOES LTDA',
    ref: 'SP143',
    color: 'OFF WHITE',
    quantity: 1200,
    grade: { '34': 100, '35': 100, '36': 200, '37': 300, '38': 200, '39': 200, '40': 100 },
    status: 'Finalizado',
    billing_week: null,
    deadline: null,
    motor_position: null,
    wait_reason: null,
    stages: [{ name: 'Corte de Tiras', order: 4, status: null, processed: 0, total: 1200 }],
    tirasCorte: [{ label: 'TIRA STRASS 6MM' }, { label: 'TIRA CHATA 8MM' }],
    lots: Array.from({ length: 10 }, (_, i) => ({
      id: `lot-${i + 1}`,
      n: i + 1,
      quantity: 120,
      grade: { ...GRADE_TALAO },
      status: 'pending',
      sector: null,
      done: {},
    })),
  };
}

describe('FolhasMarcacaoFichas', () => {
  it('mostra as 100 fichas, o total por tamanho e o visto', () => {
    const op = opDeCemFichas();
    const docs = documentosMarcacao(op.lots.map((talao) => ({ op, talao })), 'Corte de Tiras');
    render(<FolhasMarcacaoFichas docs={docs} />);
    expect(document.querySelectorAll('[data-marcar-ficha]')).toHaveLength(100);
    expect(screen.getAllByText('Corte de Tiras').length).toBeGreaterThan(0);
    expect(document.body.textContent).toContain('TIRA STRASS 6MM · TIRA CHATA 8MM');
    expect(screen.getAllByText('Anotado').length).toBeGreaterThan(0);
    expect(document.querySelector('[data-visto-marcacao]')).toBeTruthy();
    expect(screen.getByText('Visto do encarregado')).toBeTruthy();
    expect(screen.getAllByText(/não lança nada/i)).toHaveLength(1);
    const primeira = document.querySelector('[data-marcar-ficha="1"]')!;
    expect(primeira.textContent).toContain('1');
    expect(primeira.textContent).toContain('3');
  });
});
