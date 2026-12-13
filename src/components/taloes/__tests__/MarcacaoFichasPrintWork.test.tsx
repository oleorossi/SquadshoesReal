import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FolhasMarcacaoFichas } from '@/components/taloes/MarcacaoFichasPrintWork';
import { documentoMarcacao } from '@/lib/marcacaoFichas';
import type { TalaoOp } from '@/lib/taloes';

const GRADE = { '34': 10, '35': 10, '36': 20, '37': 30, '38': 20, '39': 20, '40': 10 };

function op(id: string, numero: string, ref: string, color: string, taloes: number): TalaoOp {
  return {
    order_id: id,
    op: numero,
    pv: 'PV-00250',
    pedido_cliente: null,
    client: 'DAKOTOON CD',
    ref,
    color,
    quantity: taloes * 120,
    grade: null,
    status: 'Em Produção',
    billing_week: null,
    deadline: null,
    motor_position: null,
    wait_reason: null,
    stages: [{ name: 'Corte de Tiras', order: 4, status: null, processed: 0, total: taloes * 120 }],
    lots: Array.from({ length: taloes }, (_, i) => ({
      id: `${id}-${i + 1}`,
      n: i + 1,
      quantity: 120,
      grade: { ...GRADE },
      status: 'pending',
      sector: null,
      done: {},
    })),
  };
}

describe('FolhasMarcacaoFichas', () => {
  it('um papel, blocos por talão, total do documento e um visto', () => {
    const ops = [
      op('a', 'OP-2026-06226', 'I90', 'OFF WHITE', 2),
      op('b', 'OP-2026-06228', 'I90', 'ROSADO', 1),
    ];
    const doc = documentoMarcacao(ops.flatMap((o) => o.lots.map((talao) => ({ op: o, talao }))), 'Corte de Tiras')!;
    render(<FolhasMarcacaoFichas doc={doc} />);
    expect(document.querySelectorAll('[data-bloco-talao]')).toHaveLength(3);
    expect(document.querySelectorAll('[data-marcar-ficha]')).toHaveLength(30);
    expect(document.querySelector('[data-visto-marcacao]')).toBeTruthy();
    expect(screen.getAllByText(/não lança nada/i)).toHaveLength(1);
    expect(screen.getByText('Visto do encarregado')).toBeTruthy();
    expect(document.body.textContent).toContain('OP 06226');
    expect(document.body.textContent).toContain('OP 06228');
    expect(document.body.textContent).toContain('Talão T01');
    expect(document.body.textContent).toContain('OFF WHITE');
    expect(document.body.textContent).toContain('ROSADO');
  });
});