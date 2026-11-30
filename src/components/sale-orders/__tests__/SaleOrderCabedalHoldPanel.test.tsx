import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { SaleOrderCabedalHoldPanel } from '@/components/sale-orders/SaleOrderCabedalHoldPanel';
import type { AtelierProductionHoldLine } from '@/lib/atelierProductionHold';

const holds: AtelierProductionHoldLine[] = [
  {
    saleOrderId: 'pv-255',
    itemId: 'item-nat',
    referenceCode: 'SP143',
    color: 'NATURAL',
    pendingJobs: '',
    reason: 'Ateliê — aviamento ainda sem recebimento (0/960)',
  },
  {
    saleOrderId: 'pv-255',
    itemId: 'item-off',
    referenceCode: 'SP143',
    color: 'OFF WHITE',
    pendingJobs: '',
    reason: 'Ateliê — aviamento ainda sem recebimento (0/1200)',
  },
];

describe('painel Aguardando cabedal', () => {
  it('cada item abre o recebimento do Ateliê já filtrado', () => {
    render(
      <MemoryRouter initialEntries={['/sales?pv=pv-255']}>
        <SaleOrderCabedalHoldPanel
          orderNumber="PV-00255"
          holds={holds}
          totalItems={2}
          canGenerate={false}
        />
      </MemoryRouter>,
    );

    const nat = screen.getByRole('link', { name: /Resolver SP143 · NATURAL/i });
    expect(nat).toHaveAttribute('href', expect.stringContaining('/terceirizados?tab=receber'));
    expect(nat.getAttribute('href')).toContain('pedido=PV-00255');
    expect(nat.getAttribute('href')).toContain('ref=SP143');
    expect(nat.getAttribute('href')).toContain('cor=NATURAL');
    expect(nat.getAttribute('href')).toContain('item=item-nat');
    expect(nat.getAttribute('href')).toContain('setor=aviamento');
    expect(nat.getAttribute('href')).toContain('acao=receber');
    expect(nat.getAttribute('href')).toContain('returnTo=');

    const off = screen.getByRole('link', { name: /Resolver SP143 · OFF WHITE/i });
    expect(off.getAttribute('href')).toContain('cor=OFF+WHITE');
    expect(off.getAttribute('href')).toContain('item=item-off');
  });
});
