import { describe, expect, it } from 'vitest';
import type { ArtisanalStrapNeedLine } from '@/lib/artisanalStrapNeeds';
import { formatMeters } from '@/lib/artisanalStrapNeeds';
import {
  groupOpenStrapShortages,
  strapMeterBreakdown,
  strapQuickFilterOptions,
  strapScopeLabel,
  strapScopeParts,
  strapTypeMeasureLabel,
  summarizeStrapOperate,
  type StrapQuickFilter,
} from '@/lib/strapOperateView';

function line(overrides: Partial<ArtisanalStrapNeedLine> = {}): ArtisanalStrapNeedLine {
  return {
    key: 'k',
    saleOrderId: 'so-1',
    saleOrderItemId: 'item-1',
    orderNumber: 'PV-001',
    clientName: 'Loja',
    deliveryDeadline: null,
    orderStatus: 'Aprovado',
    referenceName: 'SR01',
    referenceCode: null,
    itemColor: 'CHAMPAGNE',
    pairs: 24,
    fichas: 2,
    technicalStrapLineId: null,
    strapVariantId: null,
    finishedProductId: null,
    demandId: null,
    demandStatus: null,
    strapName: 'TIRA CHATA 20MM',
    strapCode: null,
    measureName: '20 mm',
    neededM: 10,
    stockOrProducedM: 0,
    sentM: 0,
    onTheStreetM: 0,
    returnedM: 0,
    missingM: 10,
    coverageStatus: 'falta',
    contractors: [],
    serviceOrders: [],
    productStockM: null,
    strapTypeId: null,
    strapTypeName: 'TIRA CHATA',
    strapTypeDerived: false,
    baseColor: 'CHAMPAGNE',
    baseMaterialName: 'GLOW METALIC',
    baseProductId: null,
    baseUnit: 'm',
    yieldPerM: 4,
    baseNeededM: 2.5,
    baseConsumptionSource: 'yield',
    ...overrides,
  };
}

describe('resumo operacional de tiras', () => {
  it('pede quando toda a falta está sem consumo cadastrado', () => {
    const summary = summarizeStrapOperate([
      line({ missingM: 4, baseConsumptionSource: 'missing', saleOrderId: 'a' }),
      line({ missingM: 2, baseConsumptionSource: 'missing', saleOrderId: 'b', key: 'k2' }),
      line({ missingM: 0, coverageStatus: 'completo', saleOrderId: 'c', key: 'k3' }),
    ]);
    expect(summary).toEqual({ kind: 'pedir', missingM: 6, orderCount: 2 });
  });

  it('produz quando alguma linha já tem consumo', () => {
    const summary = summarizeStrapOperate([
      line({ missingM: 8, baseConsumptionSource: 'yield' }),
      line({ missingM: 3, baseConsumptionSource: 'missing', key: 'k2', saleOrderId: 'so-2' }),
    ]);
    expect(summary.kind).toBe('produzir');
    expect(summary.missingM).toBe(11);
    expect(summary.orderCount).toBe(2);
  });

  it('não conta pedido coberto', () => {
    expect(summarizeStrapOperate([line({ missingM: 0, coverageStatus: 'completo' })])).toEqual({
      kind: 'ok',
      missingM: 0,
      orderCount: 0,
    });
  });
});

describe('lista de tiras em falta', () => {
  it('agrupa família, medida, napa e cor e ignora o que não falta', () => {
    const groups = groupOpenStrapShortages([
      line({ missingM: 12, saleOrderId: 'so-1' }),
      line({ missingM: 8, saleOrderId: 'so-2', key: 'k2', saleOrderItemId: 'item-2' }),
      line({
        missingM: 5,
        key: 'k3',
        strapTypeName: 'TIRA STRASS',
        measureName: '6 mm',
        baseMaterialName: 'NAPA SOFT',
        baseColor: 'CRISTAL',
        baseConsumptionSource: 'missing',
        saleOrderId: 'so-3',
      }),
      line({ missingM: 0, coverageStatus: 'completo', key: 'done' }),
    ]);
    expect(groups.map((group) => [group.family, group.measure, group.napa, group.color, group.missingM, group.orderCount, group.action])).toEqual([
      ['TIRA CHATA', '20 mm', 'GLOW METALIC', 'CHAMPAGNE', 20, 2, 'produzir'],
      ['TIRA STRASS', '6 mm', 'NAPA SOFT', 'CRISTAL', 5, 1, 'pedir'],
    ]);
    expect(groups[0].href).toBe('/tiras-artesanais?tab=producao');
    expect(groups[1].href).toBe('/tiras-artesanais?tab=ocs');
  });

  it('abre a OS quando a tira em falta já está na rua', () => {
    const [group] = groupOpenStrapShortages([
      line({
        serviceOrders: [{
          osNumber: 'OS-88',
          osId: 'os-1',
          contractorName: 'Ateliê',
          sentM: 4,
          returnedM: 0,
          onTheStreetM: 4,
        }],
      }),
    ]);
    expect(group.action).toBe('abrir-os');
    expect(group.href).toBe('/terceirizados?tab=orders&q=OS-88');
  });
});

const none: StrapQuickFilter = {
  color: null, typeMeasure: null, napa: null, order: null, client: null, billingWeek: null,
};

describe('filtro rápido e metragem por tipo', () => {
  const rows = [
    line({ key: 'a', neededM: 42.5, missingM: 42.5, saleOrderId: 'so-1', orderNumber: 'PV-1' }),
    line({ key: 'b', neededM: 30, missingM: 30, saleOrderId: 'so-2', orderNumber: 'PV-2' }),
    line({
      key: 'c',
      neededM: 11,
      missingM: 11,
      measureName: '8 mm',
      strapName: 'TIRA CHATA 8MM',
      saleOrderId: 'so-3',
      orderNumber: 'PV-3',
    }),
    line({
      key: 'd',
      neededM: 9.2,
      missingM: 9.2,
      strapTypeName: 'TIRA STRASS',
      measureName: '6 mm',
      baseColor: 'CRISTAL',
      itemColor: 'CRISTAL',
      baseMaterialName: 'NAPA SOFT',
      saleOrderId: 'so-4',
      orderNumber: 'PV-4',
    }),
  ];

  it('o rótulo do total junta pedido, cliente, semana e cor', () => {
    expect(strapScopeLabel({ order: 'PV-00268', color: 'Champagne' })).toBe('PV-00268 · Champagne');
    expect(strapScopeLabel({ billingWeek: '2026-12-S2', client: 'AGITO' })).toBe('AGITO · dez/2026 · semana 2');
    expect(strapScopeParts({ billingWeek: '2026-12-S2', client: 'AGITO' })).toEqual([
      'AGITO',
      'dez/2026 · semana 2',
    ]);
    expect(strapScopeLabel({})).toBe('Todas');
  });

  it('sem cor soma o total geral e separa tipo + medida', () => {
    const view = strapQuickFilterOptions(rows, none);
    const breakdown = strapMeterBreakdown(view.lines);
    expect(breakdown.totalM).toBe(92.7);
    expect(breakdown.rows.map((row) => [row.label, row.meters])).toEqual([
      ['Tira chata 20 mm', 72.5],
      ['Tira chata 8 mm', 11],
      ['Tira strass 6 mm', 9.2],
    ]);
    expect(formatMeters(breakdown.rows[0].meters)).toBe('72,5');
  });

  it('cor selecionada restringe o total, o subtotal e as opções seguintes', () => {
    const view = strapQuickFilterOptions(rows, { ...none, color: 'CHAMPAGNE' });
    const breakdown = strapMeterBreakdown(view.lines);
    expect(view.active.color).toBe('CHAMPAGNE');
    expect(breakdown.totalM).toBe(83.5);
    expect(breakdown.rows.map((row) => row.label)).toEqual(['Tira chata 20 mm', 'Tira chata 8 mm']);
    expect(view.napas).toEqual(['GLOW METALIC']);
    expect(view.orders).toEqual(['PV-1', 'PV-2', 'PV-3']);
    expect(strapTypeMeasureLabel('TIRA CHATA|20 mm')).toBe('Tira chata 20 mm');
  });

  it('cliente e semana de faturamento restringem o total e o subtotal', () => {
    const dated = rows.map((row, index) => ({
      ...row,
      clientName: index < 2 ? 'AGITO' : 'PONTO MIX',
      billingWeek: index === 0 ? '2026-12-S2' : '2026-12-S3',
      deliveryDeadline: null,
    }));
    const view = strapQuickFilterOptions(dated, { ...none, client: 'AGITO', billingWeek: '2026-12-S2' });
    const breakdown = strapMeterBreakdown(view.lines);
    expect(view.active.client).toBe('AGITO');
    expect(view.active.billingWeek).toBe('2026-12-S2');
    expect(view.lines.map((row) => row.orderNumber)).toEqual(['PV-1']);
    expect(breakdown.totalM).toBe(42.5);
    expect(breakdown.rows.map((row) => row.label)).toEqual(['Tira chata 20 mm']);
    expect(view.orders).toEqual(['PV-1', 'PV-2']);
    expect(view.weeks).toEqual(['2026-12-S2', '2026-12-S3']);
  });

  it('pedido faturado não entra nas opções', () => {
    const view = strapQuickFilterOptions([
      ...rows,
      line({
        key: 'fat',
        orderNumber: 'PV-FAT',
        clientName: 'FATURADO LTDA',
        orderStatus: 'Faturado',
        neededM: 100,
        billingWeek: '2026-01-S1',
      }),
    ], none);
    expect(view.orders).not.toContain('PV-FAT');
    expect(view.clients).not.toContain('FATURADO LTDA');
    expect(view.weeks).not.toContain('2026-01-S1');
  });

  it('tipo que não existe na cor escolhida volta para todas', () => {
    const view = strapQuickFilterOptions(rows, { ...none, color: 'CRISTAL', typeMeasure: 'TIRA CHATA|20 mm' });
    expect(view.active.typeMeasure).toBeNull();
    expect(view.lines).toHaveLength(1);
    expect(view.lines[0].baseColor).toBe('CRISTAL');
  });
});
