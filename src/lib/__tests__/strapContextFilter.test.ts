import { describe, expect, it } from 'vitest';
import { strapBillingWeek } from '@/lib/billingWeek';
import {
  formatStrapBillingWeek,
  readStrapOperateParams,
  scopeShortageRows,
  strapContextView,
  strapMeterSlices,
  writeStrapOperateParams,
} from '@/lib/strapContextFilter';

describe('semana de faturamento da tira', () => {
  it('prefere a semana gravada no pedido', () => {
    expect(strapBillingWeek({ billingWeek: '2026-09-S3', deliveryDeadline: '2026-09-01' })).toBe('2026-09-S3');
  });

  it('deriva a semana do mês a partir da data de entrega', () => {
    expect(strapBillingWeek({ deliveryDeadline: '2026-09-14' })).toBe('2026-09-S3');
    expect(formatStrapBillingWeek('2026-09-S3')).toBe('set/2026 · semana 3');
  });

  it('pedido faturado não vira opção', () => {
    const view = strapContextView([
      { orderNumber: 'PV-1', clientName: 'AGITO', billingWeek: '2026-12-S2', orderStatus: 'Aprovado', meters: 10, label: 'Tira chata 8 mm' },
      { orderNumber: 'PV-9', clientName: 'FECHADO', billingWeek: '2026-12-S2', orderStatus: 'Faturado', meters: 80, label: 'Tira chata 8 mm' },
    ], { order: null, client: null, billingWeek: null }, (row) => row);
    expect(view.orders).toEqual(['PV-1']);
    expect(view.clients).toEqual(['AGITO']);
    expect(view.rows).toHaveLength(2);
  });

  it('cliente, pedido e semana juntos mudam o subtotal por tipo', () => {
    const rows = [
      { orderNumber: 'PV-1', clientName: 'AGITO', billingWeek: '2026-12-S2', orderStatus: 'Aprovado', meters: 10, label: 'Tira chata 8 mm' },
      { orderNumber: 'PV-1', clientName: 'AGITO', billingWeek: '2026-12-S2', orderStatus: 'Aprovado', meters: 4, label: 'Meia cana 10 mm' },
      { orderNumber: 'PV-2', clientName: 'AGITO', billingWeek: '2026-12-S3', orderStatus: 'Aprovado', meters: 7, label: 'Tira chata 8 mm' },
    ];
    const view = strapContextView(rows, {
      order: 'PV-1',
      client: 'AGITO',
      billingWeek: '2026-12-S2',
    }, (row) => row);
    const breakdown = strapMeterSlices(view.rows.map((row) => ({ label: row.label, meters: row.meters })));
    expect(breakdown.totalM).toBe(14);
    expect(breakdown.rows.map((row) => [row.label, row.meters])).toEqual([
      ['Tira chata 8 mm', 10],
      ['Meia cana 10 mm', 4],
    ]);
  });

  it('a URL guarda e relê o filtro sem apagar a aba', () => {
    const params = writeStrapOperateParams(new URLSearchParams('tab=producao'), {
      color: 'PRETO',
      typeMeasure: 'TIRA CHATA|8 mm',
      napa: null,
      order: 'PV-00240',
      client: 'AGITO',
      billingWeek: '2026-12-S2',
    });
    expect(params.get('tab')).toBe('producao');
    expect(readStrapOperateParams(params)).toMatchObject({
      color: 'PRETO',
      order: 'PV-00240',
      client: 'AGITO',
      billingWeek: '2026-12-S2',
      napa: null,
    });
  });

  it('recorta a falta do Ateliê e reescala a napa', () => {
    const scoped = scopeShortageRows([{
      order_number: 'PV-1',
      client_name: 'AGITO',
      shortage_m: 30,
      needed_m: 30,
      to_produce_m: 30,
      napa_required_m: 6,
      details: [
        { order_number: 'PV-1', client_name: 'AGITO', shortage_m: 10, needed_m: 10 },
        { order_number: 'PV-2', client_name: 'OUTRA', shortage_m: 20, needed_m: 20 },
      ],
    }], { order: 'PV-1', client: null, billingWeek: null }, new Map([
      ['PV-1', { clientName: 'AGITO', billingWeek: '2026-12-S2', status: 'Aprovado' }],
      ['PV-2', { clientName: 'OUTRA', billingWeek: '2026-12-S2', status: 'Aprovado' }],
    ]));
    expect(scoped).toHaveLength(1);
    expect(scoped[0].shortage_m).toBe(10);
    expect(scoped[0].napa_required_m).toBe(2);
    expect(scoped[0].details).toHaveLength(1);
  });
});
