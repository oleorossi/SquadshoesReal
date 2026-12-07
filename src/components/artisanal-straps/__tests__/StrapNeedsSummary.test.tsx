import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { StrapNeedsSummary } from '@/components/artisanal-straps/StrapNeedsSummary';
import type { ArtisanalStrapNeedLine } from '@/lib/artisanalStrapNeeds';
import { strapSummaryRowKey } from '@/lib/strapNeedsSummary';

function line(overrides: Partial<ArtisanalStrapNeedLine> = {}): ArtisanalStrapNeedLine {
  return {
    key: 'k',
    saleOrderId: 'so-1',
    saleOrderItemId: 'item-1',
    orderNumber: 'PV-00250',
    clientName: 'DAGOTON CO',
    deliveryDeadline: '2026-11-23',
    orderStatus: 'Em Produção',
    referenceName: 'I701',
    referenceCode: null,
    itemColor: 'ROSADO',
    pairs: 360,
    fichas: 36,
    technicalStrapLineId: null,
    strapVariantId: null,
    finishedProductId: null,
    demandId: null,
    demandStatus: null,
    strapName: 'TIRA CHATA 8 mm',
    strapCode: null,
    measureName: '8 mm',
    neededM: 129.6,
    stockOrProducedM: 0,
    sentM: 0,
    onTheStreetM: 0,
    returnedM: 0,
    missingM: 129.6,
    coverageStatus: 'falta',
    contractors: [],
    serviceOrders: [{
      osNumber: 'OS-01000',
      osId: 'os-1',
      contractorName: 'PATRÍCIA',
      sentM: 0,
      returnedM: 0,
      onTheStreetM: 0,
    }],
    productStockM: 0,
    strapTypeId: 'chata',
    strapTypeName: 'TIRA CHATA',
    strapTypeDerived: false,
    baseColor: 'ROSADO',
    baseMaterialName: 'NAPA SOFT',
    baseProductId: null,
    baseUnit: 'm',
    yieldPerM: 70,
    baseNeededM: 1.85,
    baseConsumptionSource: 'yield',
    strapOrigin: 'prestador',
    ...overrides,
  };
}

function renderSummary(lines: ArtisanalStrapNeedLine[]) {
  return render(
    <MemoryRouter>
      <StrapNeedsSummary
        lines={lines}
        pendencias={[]}
        expandedKey={null}
        onToggleRow={() => undefined}
      />
    </MemoryRouter>,
  );
}

describe('resumo na tela', () => {
  it('mostra tipo, cor e status sem tabela no celular, e a tabela completa no desktop', () => {
    renderSummary([line()]);
    const phone = screen.getByTestId('strap-summary-phone');
    const table = screen.getByTestId('strap-summary-table');
    expect(phone.querySelector('table')).toBeNull();
    expect(phone).toHaveTextContent('Tira chata 8 mm');
    expect(phone).toHaveTextContent('ROSADO');
    expect(phone).toHaveTextContent('FALTA');
    expect(table.querySelector('table')).not.toBeNull();
    expect(table).toHaveTextContent('Estoque');
    expect(table).toHaveTextContent('Prestador');
    expect(table).toHaveTextContent('Total');
  });

  it('abre os pedidos da cor e o link da OS', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    render(
      <MemoryRouter>
        <StrapNeedsSummary
          lines={[line()]}
          pendencias={[]}
          expandedKey={null}
          onToggleRow={(key) => calls.push(key)}
        />
      </MemoryRouter>,
    );
    const buttons = screen.getAllByRole('button', { expanded: false });
    await user.click(buttons[0]);
    expect(calls).toHaveLength(1);
  });

  it('lista o PV e a OS quando a linha está aberta', () => {
    const sample = line();
    render(
      <MemoryRouter>
        <StrapNeedsSummary
          lines={[sample]}
          pendencias={[]}
          expandedKey={strapSummaryRowKey(sample)}
          onToggleRow={() => undefined}
        />
      </MemoryRouter>,
    );
    expect(screen.getAllByText(/PV-00250/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/DAGOTON CO/).length).toBeGreaterThan(0);
    const links = screen.getAllByRole('link', { name: 'Abrir OS OS-01000' });
    expect(links[0]).toHaveAttribute('href', '/terceirizados?tab=orders&q=OS-01000');
  });
});
