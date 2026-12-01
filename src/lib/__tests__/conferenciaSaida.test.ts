import { describe, expect, it } from 'vitest';
import { faixaConferencia, partitionConferencia } from '@/lib/conferenciaSaida';

describe('faixa da Conferência de Saída', () => {
  const today = '2026-12-01';

  it('mantém no chão o que ainda tem OP em produção, mesmo com prazo antigo', () => {
    expect(faixaConferencia({
      delivery_deadline: '2026-03-17',
      production_orders: [{ status: 'Em Produção' }],
    }, today)).toBe('atual');
  });

  it('mantém no chão o prazo de hoje, futuro ou vencido há até 14 dias', () => {
    expect(faixaConferencia({ delivery_deadline: '2026-12-01' }, today)).toBe('atual');
    expect(faixaConferencia({ delivery_deadline: '2026-12-10' }, today)).toBe('atual');
    expect(faixaConferencia({ delivery_deadline: '2026-11-17' }, today)).toBe('atual');
  });

  it('classifica como faturado antigo o prazo vencido há mais de 14 dias sem OP ativa', () => {
    expect(faixaConferencia({
      delivery_deadline: '2026-11-16',
      production_orders: [{ status: 'Finalizado' }],
    }, today)).toBe('antiga');
    expect(faixaConferencia({ delivery_deadline: '2026-03-17' }, today)).toBe('antiga');
  });

  it('sem prazo vai para atuais, para não esconder o pedido', () => {
    expect(faixaConferencia({ delivery_deadline: null }, today)).toBe('atual');
  });

  it('parte a lista sem alterar os pedidos', () => {
    const rows = [
      { id: 'a', delivery_deadline: '2026-12-01' },
      { id: 'b', delivery_deadline: '2026-03-17' },
    ];
    const { atuais, antigas } = partitionConferencia(rows, today);
    expect(atuais.map((r) => r.id)).toEqual(['a']);
    expect(antigas.map((r) => r.id)).toEqual(['b']);
    expect(rows).toHaveLength(2);
  });
});
