import { describe, expect, it } from 'vitest';
import {
  buildArtisanalStrapNeeds,
  coverageStatus,
  roundMeters,
  type ArtisanalStrapNeedLine,
  type StrapNeedInputs,
} from '@/lib/artisanalStrapNeeds';
import {
  aggregateStrapNeedsByType,
  filterLinesForStrapSummary,
  strapOriginSummaryLabel,
  strapSummaryStatusLabel,
} from '@/lib/strapNeedsSummary';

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
    strapName: 'TIRA CHATA 8 mm · NAPA SOFT · ROSADO',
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
    serviceOrders: [],
    productStockM: 0,
    strapTypeId: 'chata',
    strapTypeName: 'TIRA CHATA',
    strapTypeDerived: false,
    baseColor: 'ROSADO',
    baseMaterialName: 'NAPA SOFT',
    baseProductId: null,
    baseUnit: 'm',
    yieldPerM: 70,
    baseNeededM: 1.851,
    baseConsumptionSource: 'yield',
    strapOrigin: 'prestador',
    ...overrides,
  };
}

function sumOf(lines: ArtisanalStrapNeedLine[], field: 'neededM' | 'stockOrProducedM' | 'sentM' | 'onTheStreetM' | 'returnedM' | 'missingM'): number {
  return roundMeters(lines.reduce((sum, row) => sum + row[field], 0));
}

describe('resumo de tiras por tipo e cor', () => {
  it('soma os metros do card, sem recalcular a falta', () => {
    const naRua = line({
      key: 'rua',
      saleOrderId: 'so-2',
      saleOrderItemId: 'item-2',
      orderNumber: 'PV-00251',
      neededM: 10,
      stockOrProducedM: 0,
      sentM: 10,
      onTheStreetM: 10,
      returnedM: 0,
      missingM: 10,
      coverageStatus: 'na_rua',
      baseNeededM: 0.5,
    });
    const falta = line({ key: 'falta', neededM: 129.6, missingM: 129.6, baseNeededM: 1.851 });
    const rows = [falta, naRua];
    const [group] = aggregateStrapNeedsByType(rows);
    const row = group.rows[0];

    expect(row.neededM).toBe(sumOf(rows, 'neededM'));
    expect(row.stockOrProducedM).toBe(sumOf(rows, 'stockOrProducedM'));
    expect(row.sentM).toBe(sumOf(rows, 'sentM'));
    expect(row.onTheStreetM).toBe(sumOf(rows, 'onTheStreetM'));
    expect(row.returnedM).toBe(sumOf(rows, 'returnedM'));
    expect(row.missingM).toBe(sumOf(rows, 'missingM'));
    expect(row.missingM).toBe(139.6);
    expect(row.baseNeededM).toBe(roundMeters(1.851 + 0.5));
    expect(row.coverageStatus).toBe(coverageStatus(row.neededM, row.stockOrProducedM, row.returnedM, row.onTheStreetM));
    expect(row.coverageStatus).toBe('falta');
    expect(group.neededM).toBe(row.neededM);
    expect(group.missingM).toBe(row.missingM);
    expect(group.orderCount).toBe(2);
  });

  it('agrupa por tipo e, dentro, por cor e material base, com total do tipo', () => {
    const groups = aggregateStrapNeedsByType([
      line(),
      line({
        key: 'ow',
        saleOrderId: 'so-2',
        saleOrderItemId: 'item-2',
        orderNumber: 'PV-00251',
        clientName: 'OUTRA LOJA',
        itemColor: 'OFF WHITE',
        baseColor: 'OFF WHITE',
        neededM: 70,
        missingM: 70,
        baseNeededM: 1,
      }),
      line({
        key: 'over',
        saleOrderId: 'so-1',
        saleOrderItemId: 'item-9',
        strapName: 'TIRA OVERLOCK 5 mm · NAPA SOFT · ROSADO',
        strapTypeId: 'over',
        strapTypeName: 'TIRA OVERLOCK',
        measureName: '5 mm',
        neededM: 80,
        missingM: 80,
        stockOrProducedM: 0,
        sentM: 80,
        onTheStreetM: 80,
        returnedM: 0,
        coverageStatus: 'na_rua',
        baseNeededM: 6.6,
        yieldPerM: 60,
      }),
      line({
        key: 'sudani',
        saleOrderId: 'so-3',
        saleOrderItemId: 'item-3',
        orderNumber: 'PV-00260',
        baseMaterialName: 'NAPA SUDANI',
        neededM: 20,
        missingM: 20,
        baseNeededM: 0.4,
      }),
    ]);

    expect(groups.map((group) => group.label)).toEqual(['Tira chata 8 mm', 'Tira overlock 5 mm']);
    const chata = groups[0];
    expect(chata.rows.map((row) => `${row.color}|${row.baseMaterialName}`)).toEqual([
      'ROSADO|NAPA SOFT',
      'OFF WHITE|NAPA SOFT',
      'ROSADO|NAPA SUDANI',
    ]);
    expect(chata.rows[0].orderCount).toBe(1);
    expect(chata.orderCount).toBe(3);
    expect(chata.neededM).toBe(roundMeters(129.6 + 70 + 20));
    expect(chata.missingM).toBe(roundMeters(129.6 + 70 + 20));
    expect(groups[1].rows).toHaveLength(1);
    expect(groups[1].onTheStreetM).toBe(80);
    expect(groups[1].missingM).toBe(80);
    expect(groups[1].coverageStatus).toBe('na_rua');
    expect(strapSummaryStatusLabel(groups[1].coverageStatus)).toBe('NA RUA');
  });

  it('conta o pedido uma vez e não duplica a OS nem os pares do mesmo item', () => {
    const os = {
      osNumber: 'OS-01000',
      osId: 'os-1',
      contractorName: 'PATRÍCIA',
      sentM: 10,
      returnedM: 0,
      onTheStreetM: 10,
    };
    const [group] = aggregateStrapNeedsByType([
      line({ key: 'a', pairs: 360, neededM: 100, missingM: 100, serviceOrders: [os] }),
      line({
        key: 'b',
        saleOrderItemId: 'item-1',
        pairs: 360,
        neededM: 29.6,
        missingM: 29.6,
        serviceOrders: [os],
      }),
      line({
        key: 'c',
        saleOrderItemId: 'item-2',
        pairs: 12,
        neededM: 4,
        missingM: 4,
      }),
    ]);
    const row = group.rows[0];
    expect(row.orderCount).toBe(1);
    expect(row.orders).toHaveLength(1);
    expect(row.orders[0].neededM).toBe(133.6);
    expect(row.orders[0].pairs).toBe(372);
    expect(row.orders[0].serviceOrders).toEqual([os]);
    expect(group.orderCount).toBe(1);
  });

  it('separa origem fábrica e prestador, e junta quando a cor mistura as duas', () => {
    expect(strapOriginSummaryLabel(['prestador'])).toBe('Prestador');
    expect(strapOriginSummaryLabel(['fabrica'])).toBe('Fábrica');
    expect(strapOriginSummaryLabel([])).toBe('—');
    const [group] = aggregateStrapNeedsByType([
      line({ strapOrigin: 'prestador' }),
      line({
        key: 'fab',
        saleOrderId: 'so-9',
        saleOrderItemId: 'item-9',
        orderNumber: 'PV-00270',
        strapOrigin: 'fabrica',
      }),
    ]);
    expect(strapOriginSummaryLabel(group.rows[0].origins)).toBe('Fábrica · Prestador');
    expect(strapSummaryStatusLabel('completo')).toBe('OK');
    expect(strapSummaryStatusLabel('falta')).toBe('FALTA');
  });

  it('filtra só falta, na rua e a cor, e deixa o pedido ok de fora da falta', () => {
    const lines = [
      line(),
      line({
        key: 'rua',
        saleOrderId: 'so-2',
        saleOrderItemId: 'item-2',
        orderNumber: 'PV-00251',
        baseColor: 'OFF WHITE',
        itemColor: 'OFF WHITE',
        neededM: 40,
        missingM: 40,
        sentM: 40,
        onTheStreetM: 40,
        coverageStatus: 'na_rua',
      }),
      line({
        key: 'ok',
        saleOrderId: 'so-3',
        saleOrderItemId: 'item-3',
        orderNumber: 'PV-00252',
        baseColor: 'PRETO',
        itemColor: 'PRETO',
        neededM: 10,
        stockOrProducedM: 10,
        missingM: 0,
        coverageStatus: 'completo',
      }),
    ];
    expect(filterLinesForStrapSummary(lines, { status: 'all' })).toHaveLength(3);
    const falta = aggregateStrapNeedsByType(filterLinesForStrapSummary(lines, { status: 'falta' }));
    expect(falta).toHaveLength(1);
    expect(falta[0].rows.map((row) => row.color)).toEqual(['ROSADO']);
    expect(falta[0].missingM).toBe(129.6);
    const rua = filterLinesForStrapSummary(lines, { status: 'na_rua' });
    expect(rua.map((row) => row.orderNumber)).toEqual(['PV-00251']);
    const rosa = filterLinesForStrapSummary(lines, { colorQuery: 'rosá' });
    expect(rosa.map((row) => row.baseColor)).toEqual(['ROSADO']);
    const off = filterLinesForStrapSummary(lines, { status: 'na_rua', colorQuery: 'off white' });
    expect(off).toHaveLength(1);
    expect(filterLinesForStrapSummary(lines, { colorQuery: 'azul' })).toHaveLength(0);
  });

  it('marca consumo de base ausente sem inventar metro', () => {
    const [group] = aggregateStrapNeedsByType([
      line({ baseNeededM: null, baseConsumptionSource: 'missing', yieldPerM: null }),
      line({
        key: 'b',
        saleOrderId: 'so-2',
        saleOrderItemId: 'item-2',
        orderNumber: 'PV-00251',
        baseNeededM: 2,
        baseConsumptionSource: 'yield',
      }),
    ]);
    expect(group.rows[0].baseNeededM).toBe(2);
    expect(group.rows[0].missingConsumptionCount).toBe(1);
    expect(group.baseNeededM).toBe(2);
  });

  it('o mesmo pedido em duas cores conta uma vez no total do tipo', () => {
    const [group] = aggregateStrapNeedsByType([
      line({ neededM: 10, missingM: 10, baseNeededM: 1 }),
      line({
        key: 'ow',
        saleOrderItemId: 'item-2',
        baseColor: 'OFF WHITE',
        itemColor: 'OFF WHITE',
        neededM: 5,
        missingM: 5,
        baseNeededM: 0.5,
      }),
    ]);
    expect(group.rows).toHaveLength(2);
    expect(group.rows.every((row) => row.orderCount === 1)).toBe(true);
    expect(group.orderCount).toBe(1);
    expect(group.neededM).toBe(15);
  });
});

describe('resumo usa a necessidade que o card já calculou', () => {
  it('não traz pedido faturado e lê a origem do sourcing, sem outra conta', () => {
    const input: StrapNeedInputs = {
      orders: [
        {
          id: 'so-250',
          order_number: 'PV-00250',
          client_name: 'DAGOTON CO',
          delivery_deadline: '2026-11-23',
          status: 'Em Produção',
        },
        {
          id: 'so-fat',
          order_number: 'PV-00145',
          client_name: 'LOJA FATURADA',
          delivery_deadline: '2026-07-10',
          status: 'Faturado',
        },
      ],
      items: [
        {
          id: 'item-250',
          sale_order_id: 'so-250',
          reference_id: 'ref',
          color: 'ROSADO',
          quantity: 360,
          fichas: 36,
          strap_sourcing: {
            'line-a': {
              origin: 'prestador',
              source_mode: 'internal',
              required_m: 129.6,
              product_name: 'TIRA CHATA 8 mm · NAPA SOFT · ROSADO',
              measure_name: '8 mm',
              base_group_name: 'NAPA SOFT',
              strap_color_name: 'ROSADO',
            },
            'line-fab': {
              origin: 'fabrica',
              source_mode: 'internal',
              required_m: 40,
              product_name: 'TIRA OVERLOCK 5 mm · NAPA SOFT · ROSADO',
              measure_name: '5 mm',
              base_group_name: 'NAPA SOFT',
              strap_color_name: 'ROSADO',
            },
          },
        },
        {
          id: 'item-fat',
          sale_order_id: 'so-fat',
          reference_id: 'ref',
          color: 'PRETO',
          quantity: 100,
          fichas: 1,
          strap_sourcing: {
            'line-old': {
              origin: 'prestador',
              source_mode: 'internal',
              required_m: 600,
              product_name: 'TIRA CHATA 8 mm',
            },
          },
        },
      ],
      sheets: [{ id: 'ref', name: 'I701', code: 'I701' }],
      demands: [],
      serviceOrders: [],
      stocks: [],
      strapTypes: [
        { id: 'chata', name: 'TIRA CHATA', name_norm: 'tira chata' },
        { id: 'over', name: 'TIRA OVERLOCK', name_norm: 'tira overlock' },
      ],
    };
    const board = buildArtisanalStrapNeeds(input);
    expect(board.lines.map((row) => row.orderNumber)).toEqual(['PV-00250', 'PV-00250']);
    expect(board.lines.map((row) => row.strapOrigin)).toEqual(['prestador', 'fabrica']);
    const groups = aggregateStrapNeedsByType(board.lines);
    expect(groups.map((group) => group.label)).toEqual(['Tira chata 8 mm', 'Tira overlock 5 mm']);
    expect(groups[0].neededM).toBe(board.lines[0].neededM);
    expect(groups[0].missingM).toBe(board.lines[0].missingM);
    expect(groups[0].rows[0].orders[0]).toMatchObject({
      orderNumber: 'PV-00250',
      clientName: 'DAGOTON CO',
      deliveryDeadline: '2026-11-23',
      neededM: 129.6,
    });
    expect(strapOriginSummaryLabel(groups[0].rows[0].origins)).toBe('Prestador');
    expect(strapOriginSummaryLabel(groups[1].rows[0].origins)).toBe('Fábrica');
    expect(groups.some((group) => group.rows.some((row) => row.orders.some((order) => order.orderNumber === 'PV-00145')))).toBe(false);
  });
});
