import { describe, expect, it } from 'vitest';
import type { ArtisanalStrapNeedLine } from '@/lib/artisanalStrapNeeds';
import {
  groupOpenStrapShortages,
  summarizeStrapOperate,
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
    expect(groups[1].href).toBe('/terceirizados?tab=tiras');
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
