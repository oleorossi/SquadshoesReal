import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { STATUS_BAND, STATUS_COLORS, STATUS_DOT } from '@/components/sale-orders/saleOrderListConstants';
import { StatusPill } from '@/components/ui/status-pill';
import { DestaqueCodigos } from '@/components/taloes/DestaqueCodigos';
import { diasAtraso, statusOp } from '../statusOp';
import { TOM_STATUS_PV, TONE_CLASS, tomDoStatusPv } from '../statusTone';

describe('statusTone', () => {
  it('todo status de PV tem classe, ponto e faixa; cancelado é o único "late"', () => {
    for (const st of Object.keys(TOM_STATUS_PV)) {
      expect(STATUS_COLORS[st]).toBeTruthy();
      expect(STATUS_DOT[st]).toBeTruthy();
      expect(STATUS_BAND[st]).toBeTruthy();
    }
    expect(Object.entries(TOM_STATUS_PV).filter(([, t]) => t === 'late').map(([k]) => k)).toEqual(['Cancelado']);
    expect(tomDoStatusPv('desconhecido')).toBe('mute');
  });
  it('Aguardando Cabedal (esperando terceiro) usa o tom "wait"', () => {
    expect(STATUS_COLORS['Aguardando Cabedal']).toBe(TONE_CLASS.wait);
  });
  it('StatusPill marca o tom', () => {
    const { container } = render(<StatusPill tone="wait">No prestador</StatusPill>);
    expect(container.querySelector('[data-status-tone="wait"]')?.textContent).toBe('No prestador');
  });
});

describe('statusOp', () => {
  const hoje = new Date(2026, 11, 2);
  it('conta dias de atraso e ignora prazo futuro ou ausente', () => {
    expect(diasAtraso('2026-11-23', hoje)).toBe(9);
    expect(diasAtraso('2026-12-02', hoje)).toBe(0);
    expect(diasAtraso('2026-12-10', hoje)).toBe(0);
    expect(diasAtraso(null, hoje)).toBe(0);
  });
  it('junta atraso e motivo de espera', () => {
    expect(statusOp({ deadline: '2026-11-23', wait_reason: 'aguardando_prestador' }, hoje)).toEqual([
      { label: 'Atrasada 9 d', tone: 'late' },
      { label: 'No prestador', tone: 'wait' },
    ]);
    expect(statusOp({ deadline: '2026-12-20', wait_reason: null }, hoje)).toEqual([]);
    expect(statusOp({ wait_reason: 'x_desconhecido' }, hoje)).toEqual([]);
  });
});

describe('DestaqueCodigos — identificadores neutros', () => {
  it('não usa o vermelho da marca nos chips', () => {
    const { container } = render(<DestaqueCodigos items={[{ label: 'Nosso pedido', value: 'PV-00250' }, { label: 'Cor', value: 'CHAMPAGNE' }]} />);
    const chips = container.querySelectorAll('[data-destaque]');
    expect(chips).toHaveLength(2);
    chips.forEach((c) => {
      expect(c.className).not.toMatch(/destructive|primary/);
      expect(c.className).toMatch(/bg-card/);
    });
  });
});
