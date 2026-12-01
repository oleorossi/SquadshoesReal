import { describe, expect, it } from 'vitest';
import {
  baseMaterialNeeded,
  buildArtisanalStrapNeeds,
  demandStatusLabel,
  filterArtisanalStrapNeeds,
  resolveStrapType,
  isArtisanalSourcingEntry,
  isArtisanalStrapServiceOrder,
  isExcludedSaleOrder,
  type StrapNeedInputs,
} from '@/lib/artisanalStrapNeeds';

const baseInputs = (): StrapNeedInputs => ({
  orders: [
    {
      id: 'so-250',
      order_number: 'PV-00250',
      client_name: 'DAKOTOON CD',
      delivery_deadline: '2026-11-23',
      status: 'Aprovado',
    },
    {
      id: 'so-145',
      order_number: 'PV-00145',
      client_name: 'LNG 10 CONFECCOES LTDA',
      delivery_deadline: '2026-07-10',
      status: 'Faturado',
    },
    {
      id: 'so-del',
      order_number: 'PV-00211',
      client_name: 'Apagado',
      delivery_deadline: '2026-09-01',
      status: 'Aprovado',
      deleted_at: '2026-09-25T00:00:00Z',
    },
  ],
  items: [
    {
      id: 'item-250',
      sale_order_id: 'so-250',
      reference_id: 'ref-i701',
      color: 'CHAMPAGNE',
      quantity: 420,
      fichas: 35,
      strap_sourcing: {
        'line-a': {
          origin: 'prestador',
          source_mode: 'internal',
          required_m: 193.2,
          product_name: 'TIRA CHATA 20MM · GLOW METALIC · CHAMPAGNE',
          strap_variant_id: 'var-20',
          finished_product_id: 'fin-20',
        },
        'line-buy': {
          source_mode: 'buy_ready',
          required_m: 80,
          product_name: 'TIRA STRASS 6MM',
        },
      },
    },
    {
      id: 'item-145',
      sale_order_id: 'so-145',
      reference_id: 'ref-cog',
      color: 'COGUMELO',
      quantity: 600,
      fichas: 50,
      strap_sourcing: {
        'line-old': {
          origin: 'prestador',
          source_mode: 'internal',
          required_m: 600,
          product_name: 'TIRA 2 COGUMELO',
        },
      },
    },
  ],
  sheets: [
    { id: 'ref-i701', name: 'I701', code: 'I701' },
    { id: 'ref-cog', name: 'COGUMELO', code: 'COGUMELO' },
  ],
  demands: [
    {
      id: 'd-250',
      sale_order_id: 'so-250',
      sale_order_item_id: 'item-250',
      technical_strap_line_id: 'line-a',
      strap_variant_id: 'var-20',
      finished_product_id: 'fin-20',
      source_mode: 'internal',
      status: 'pending',
      gross_required_m: 193.2,
      fulfilled_m: 0,
      finished_stock_reserved_m: 0,
      identity_snapshot: {
        resolved: {
          strap_product_name: 'TIRA CHATA 20MM · GLOW METALIC · CHAMPAGNE',
          measure_name: '20 mm',
        },
      },
    },
    {
      id: 'd-145',
      sale_order_id: 'so-145',
      sale_order_item_id: 'item-145',
      technical_strap_line_id: 'line-old',
      strap_variant_id: null,
      finished_product_id: null,
      source_mode: 'internal',
      status: 'pending',
      gross_required_m: 600,
    },
  ],
  serviceOrders: [
    {
      id: 'os-365',
      order_number: 'OS-00365',
      status: 'Em Andamento',
      service_order_domain: 'generic',
      material_name: 'TIRA TIRA 2 COGUMELO',
      description: 'TIRA ARTESANAL · TIRA 2 COGUMELO · Ref COGUMELO · 599 un faltam',
      quantity: 600,
      sale_order_id: 'so-145',
      contractor_name: 'FÁBRICA',
    },
  ],
  stocks: [{ id: 'fin-20', name: 'TIRA CHATA 20MM · GLOW METALIC · CHAMPAGNE', sku: 'TCH-20-CH', current_stock: 0 }],
});

describe('necessidade de tiras artesanais', () => {
  it('exclui pedido faturado, cancelado, na lixeira e tira comprada pronta', () => {
    expect(isExcludedSaleOrder({ status: 'Faturado' })).toBe(true);
    expect(isExcludedSaleOrder({ status: 'Expedido' })).toBe(true);
    expect(isExcludedSaleOrder({ status: 'Concluído' })).toBe(true);
    expect(isExcludedSaleOrder({ status: 'Finalizado s/ NF' })).toBe(true);
    expect(isExcludedSaleOrder({ status: 'Cancelado' })).toBe(true);
    expect(isExcludedSaleOrder({ status: 'Cancelada' })).toBe(true);
    expect(isExcludedSaleOrder({ status: 'Aprovado', deleted_at: '2026-09-25' })).toBe(true);
    expect(isExcludedSaleOrder({ status: 'Aprovado' })).toBe(false);
    expect(isExcludedSaleOrder({ status: 'Em Produção' })).toBe(false);
    expect(isExcludedSaleOrder({ status: 'Rascunho' })).toBe(false);
    expect(isArtisanalSourcingEntry({ source_mode: 'buy_ready' })).toBe(false);
    expect(isArtisanalSourcingEntry({ source_mode: 'internal', origin: 'prestador' })).toBe(true);
  });

  it('não lista PV-00145/OS-00365 e mostra a necessidade ativa do PV-00250', () => {
    const board = buildArtisanalStrapNeeds(baseInputs());
    expect(board.lines.map((line) => line.orderNumber)).toEqual(['PV-00250']);
    expect(board.lines.some((line) => line.orderNumber === 'PV-00145')).toBe(false);
    expect(board.lines.some((line) => line.serviceOrders.some((os) => os.osNumber === 'OS-00365'))).toBe(false);
    expect(board.lines.some((line) => line.strapName.includes('STRASS'))).toBe(false);
    const line = board.lines[0];
    expect(line.clientName).toBe('DAKOTOON CD');
    expect(line.referenceName).toBe('I701');
    expect(line.itemColor).toBe('CHAMPAGNE');
    expect(line.pairs).toBe(420);
    expect(line.neededM).toBe(193.2);
    expect(line.stockOrProducedM).toBe(0);
    expect(line.onTheStreetM).toBe(0);
    expect(line.returnedM).toBe(0);
    expect(line.missingM).toBe(193.2);
    expect(line.coverageStatus).toBe('falta');
    expect(board.totals).toHaveLength(1);
    expect(board.totals[0].neededM).toBe(193.2);
    expect(board.totals[0].missingM).toBe(193.2);
  });

  it('soma totais por tira e marca na rua quando a OS cobre a falta', () => {
    const input = baseInputs();
    input.serviceOrders.push({
      id: 'os-new',
      order_number: 'OS-01000',
      status: 'Em Andamento',
      service_order_domain: 'strap',
      description: 'TIRA ARTESANAL CHAMPAGNE',
      material_name: 'TIRA CHATA 20MM · GLOW METALIC · CHAMPAGNE',
      sale_order_id: 'so-250',
      contractor_name: 'PATRÍCIA',
      quantity: 420,
      items: [{
        sale_order_id: 'so-250',
        sale_order_strap_demand_id: 'd-250',
        strap_variant_id: 'var-20',
        color: 'CHAMPAGNE',
        quantity: 420,
        unit: 'par',
        delivered_qty: 0,
      }],
    });
    const board = buildArtisanalStrapNeeds(input);
    const line = board.lines[0];
    expect(line.sentM).toBe(193.2);
    expect(line.onTheStreetM).toBe(193.2);
    expect(line.returnedM).toBe(0);
    expect(line.missingM).toBe(193.2);
    expect(line.coverageStatus).toBe('na_rua');
    expect(line.serviceOrders[0].osNumber).toBe('OS-01000');
    expect(line.contractors).toEqual(['PATRÍCIA']);
  });

  it('desconta o retorno e ignora remessa de ateliê que não é tira', () => {
    const input = baseInputs();
    input.serviceOrders.push({
      id: 'os-atelie',
      order_number: 'OS-00391',
      status: 'Em Andamento',
      service_order_domain: 'generic',
      description: 'Remessa do Ateliê',
      notes: 'Uma OS para o prestador neste envio dividido.',
      quantity: 360,
      sale_order_id: 'so-250',
      contractor_name: 'PATRÍCIA',
      items: [{ material_name: 'I90', description: 'Aviamento · LOTE-00002 · ROSADO · PV-00250', color: 'ROSADO', quantity: 360, unit: 'par' }],
    });
    input.demands[0].fulfilled_m = 40;
    input.serviceOrders.push({
      id: 'os-back',
      order_number: 'OS-01001',
      status: 'Concluído',
      service_order_domain: 'strap',
      material_name: 'TIRA CHATA 20MM · GLOW METALIC · CHAMPAGNE',
      sale_order_id: 'so-250',
      contractor_name: 'Silvio',
      delivered_at: '2026-11-29T12:00:00Z',
      items: [{
        sale_order_strap_demand_id: 'd-250',
        strap_variant_id: 'var-20',
        color: 'CHAMPAGNE',
        quantity: 100,
        unit: 'par',
        delivered_qty: 100,
        delivered_at: '2026-11-29T12:00:00Z',
      }],
    });
    expect(isArtisanalStrapServiceOrder(input.serviceOrders[1])).toBe(false);
    const board = buildArtisanalStrapNeeds(input);
    const line = board.lines[0];
    expect(line.serviceOrders.some((os) => os.osNumber === 'OS-00391')).toBe(false);
    expect(line.stockOrProducedM).toBe(40);
    expect(line.returnedM).toBeCloseTo(100 * (193.2 / 420));
    expect(line.missingM).toBeCloseTo(193.2 - 40 - (100 * (193.2 / 420)));
    expect(line.coverageStatus).toBe('falta');
  });

  it('filtra por tira, pedido, prestador e status', () => {
    const input = baseInputs();
    input.items.push({
      id: 'item-250-ow',
      sale_order_id: 'so-250',
      reference_id: 'ref-i701',
      color: 'OFF WHITE',
      quantity: 588,
      fichas: 49,
      strap_sourcing: {
        'line-b': {
          source_mode: 'internal',
          gross_required_m: 211.68,
          product_name: 'TIRA CHATA 8 mm · NAPA SOFT · OFF WHITE',
        },
      },
    });
    const board = buildArtisanalStrapNeeds(input);
    expect(board.lines).toHaveLength(2);
    const onlyChampagne = filterArtisanalStrapNeeds(board, { strap: 'TIRA CHATA 20MM · GLOW METALIC · CHAMPAGNE' });
    expect(onlyChampagne.lines).toHaveLength(1);
    expect(onlyChampagne.totals).toHaveLength(1);
    const none = filterArtisanalStrapNeeds(board, { contractor: 'Ninguém' });
    expect(none.lines).toHaveLength(0);
    const byOrder = filterArtisanalStrapNeeds(board, { order: 'PV-00250', status: 'falta' });
    expect(byOrder.lines).toHaveLength(2);
  });

  it('não duplica a OS nem conta 2 pedidos quando a mesma tira aparece duas vezes no PV', () => {
    const input = baseInputs();
    input.items[0].strap_sourcing = {
      ...((input.items[0].strap_sourcing as Record<string, unknown>) || {}),
      'line-b': {
        origin: 'prestador',
        source_mode: 'internal',
        required_m: 193.2,
        product_name: 'TIRA CHATA 20MM · GLOW METALIC · CHAMPAGNE',
        strap_variant_id: 'var-20',
        finished_product_id: 'fin-20',
      },
    };
    input.demands.push({
      id: 'd-250-b',
      sale_order_id: 'so-250',
      sale_order_item_id: 'item-250',
      technical_strap_line_id: 'line-b',
      strap_variant_id: 'var-20',
      finished_product_id: 'fin-20',
      source_mode: 'internal',
      status: 'pending',
      gross_required_m: 193.2,
      fulfilled_m: 0,
      finished_stock_reserved_m: 0,
    });
    input.serviceOrders.push({
      id: 'os-1001',
      order_number: 'OS-01001',
      status: 'Em Andamento',
      service_order_domain: 'strap',
      material_name: 'TIRA CHATA 20MM · GLOW METALIC · CHAMPAGNE',
      sale_order_id: 'so-250',
      contractor_name: 'PATRÍCIA',
      quantity: 420,
      items: [{
        id: 'soi-1001',
        sale_order_strap_demand_id: 'd-250',
        strap_variant_id: 'var-20',
        finished_product_id: 'fin-20',
        color: 'CHAMPAGNE',
        quantity: 420,
        unit: 'par',
        meters: 193.2,
        delivered_qty: 0,
      }],
    });
    const board = buildArtisanalStrapNeeds(input);
    const champagne = board.lines.filter((line) => line.strapName.includes('CHAMPAGNE'));
    expect(champagne).toHaveLength(2);
    const withOs = champagne.filter((line) => line.serviceOrders.some((os) => os.osNumber === 'OS-01001'));
    const withoutOs = champagne.filter((line) => !line.serviceOrders.some((os) => os.osNumber === 'OS-01001'));
    expect(withOs).toHaveLength(1);
    expect(withoutOs).toHaveLength(1);
    expect(withOs[0].sentM).toBe(193.2);
    expect(withOs[0].onTheStreetM).toBe(193.2);
    expect(withoutOs[0].sentM).toBe(0);
    expect(withoutOs[0].onTheStreetM).toBe(0);
    expect(board.totals[0].orderCount).toBe(1);
    expect(board.totals[0].neededM).toBe(386.4);
    expect(board.totals[0].onTheStreetM).toBe(193.2);
    expect(board.totals[0].missingM).toBe(386.4);
    const filtered = filterArtisanalStrapNeeds(board, { strap: champagne[0].strapName });
    expect(filtered.totals[0].orderCount).toBe(1);
  });
});

describe('demandStatusLabel', () => {
  it('traduz status internos para pt-BR e ignora vazio', () => {
    expect(demandStatusLabel('pending')).toBe('Pendente');
    expect(demandStatusLabel('FULFILLED')).toBe('Atendida');
    expect(demandStatusLabel('cancelled')).toBe('Cancelada');
    expect(demandStatusLabel(null)).toBeNull();
    expect(demandStatusLabel('')).toBeNull();
    expect(demandStatusLabel('custom-status')).toBe('custom-status');
  });
});

const STRAP_TYPES = [
  { id: 'type-overlock', name: 'TIRA OVERLOCK', name_norm: 'tira overlock', active: true },
  { id: 'type-chata', name: 'TIRA CHATA', name_norm: 'tira chata', active: true },
];

describe('filtros e material base da necessidade', () => {
  it('calcula metros de base como tira ÷ rendimento e não inventa sem cadastro', () => {
    expect(baseMaterialNeeded(646.8, { confirmed_yield_snapshot: 60 }).meters).toBeCloseTo(10.78, 4);
    expect(baseMaterialNeeded(211.68, { confirmed_yield_snapshot: 70 }).meters).toBeCloseTo(3.024, 4);
    expect(baseMaterialNeeded(360, { confirmed_yield_snapshot: 60, base_required_m: 0 })).toMatchObject({
      meters: 6,
      source: 'yield',
    });
    expect(baseMaterialNeeded(100, { base_required_m: 0 }).source).toBe('missing');
    expect(baseMaterialNeeded(100, { base_required_m: 2.5 })).toMatchObject({ meters: 2.5, source: 'demand' });
  });

  it('resolve o tipo pelo cadastro e, se faltar, deriva do nome', () => {
    expect(resolveStrapType(STRAP_TYPES, { typeId: 'type-overlock' })).toEqual({
      id: 'type-overlock',
      name: 'TIRA OVERLOCK',
      derived: false,
    });
    expect(resolveStrapType(STRAP_TYPES, { strapName: 'TIRA OVERLOCK 5 mm · NAPA SOFT · OFF WHITE' })).toEqual({
      id: 'type-overlock',
      name: 'TIRA OVERLOCK',
      derived: true,
    });
  });

  it('soma material base Off White e filtra tipo overlock, combináveis', () => {
    const input = baseInputs();
    input.strapTypes = STRAP_TYPES;
    input.items[0].strap_sourcing = {
      'line-a': {
        origin: 'prestador',
        source_mode: 'internal',
        required_m: 193.2,
        product_name: 'TIRA CHATA 20MM · GLOW METALIC · CHAMPAGNE',
        strap_variant_id: 'var-20',
        finished_product_id: 'fin-20',
      },
    };
    input.items.push({
      id: 'item-250-ow',
      sale_order_id: 'so-250',
      reference_id: 'ref-i701',
      color: 'OFF WHITE',
      quantity: 588,
      fichas: 49,
      strap_sourcing: {
        'line-ow-8': {
          source_mode: 'internal',
          gross_required_m: 211.68,
          product_name: 'TIRA CHATA 8 mm · NAPA SOFT · OFF WHITE',
        },
        'line-ow-5': {
          source_mode: 'internal',
          gross_required_m: 646.8,
          product_name: 'TIRA OVERLOCK 5 mm · NAPA SOFT · OFF WHITE',
        },
      },
    });
    input.demands.push(
      {
        id: 'd-ow-8',
        sale_order_id: 'so-250',
        sale_order_item_id: 'item-250-ow',
        technical_strap_line_id: 'line-ow-8',
        strap_variant_id: null,
        finished_product_id: null,
        source_mode: 'internal',
        status: 'pending',
        gross_required_m: 211.68,
        confirmed_yield_snapshot: 70,
        identity_snapshot: {
          resolved: {
            strap_product_name: 'TIRA CHATA 8 mm · NAPA SOFT · OFF WHITE',
            strap_color_name: 'OFF WHITE',
            base_product_name: 'NAPA SOFT',
            measure_name: '8 mm',
            catalog: { strap_type_id: 'type-chata' },
            confirmed_yield_m_per_m: 70,
          },
        },
      },
      {
        id: 'd-ow-5',
        sale_order_id: 'so-250',
        sale_order_item_id: 'item-250-ow',
        technical_strap_line_id: 'line-ow-5',
        strap_variant_id: null,
        finished_product_id: null,
        source_mode: 'internal',
        status: 'pending',
        gross_required_m: 646.8,
        confirmed_yield_snapshot: 60,
        identity_snapshot: {
          resolved: {
            strap_product_name: 'TIRA OVERLOCK 5 mm · NAPA SOFT · OFF WHITE',
            strap_color_name: 'OFF WHITE',
            base_product_name: 'NAPA SOFT',
            measure_name: '5 mm',
            catalog: { strap_type_id: 'type-overlock' },
            confirmed_yield_m_per_m: 60,
          },
        },
      },
    );
    const board = buildArtisanalStrapNeeds(input);
    const offWhite = filterArtisanalStrapNeeds(board, { color: 'OFF WHITE' });
    expect(offWhite.lines.every((line) => line.baseColor === 'OFF WHITE')).toBe(true);
    expect(offWhite.lines.reduce((sum, line) => sum + line.neededM, 0)).toBeCloseTo(211.68 + 646.8, 4);
    expect(offWhite.baseTotals).toHaveLength(1);
    expect(offWhite.baseTotals[0].materialName).toBe('NAPA SOFT');
    expect(offWhite.baseTotals[0].color).toBe('OFF WHITE');
    expect(offWhite.baseTotals[0].neededM).toBeCloseTo(3.024 + 10.78, 4);
    expect(offWhite.baseTotals[0].missingConsumptionCount).toBe(0);

    const overlock = filterArtisanalStrapNeeds(board, { type: 'TIRA OVERLOCK' });
    expect(overlock.lines).toHaveLength(1);
    expect(overlock.lines[0].neededM).toBe(646.8);
    expect(overlock.baseTotals[0].neededM).toBeCloseTo(10.78, 4);

    const both = filterArtisanalStrapNeeds(board, { color: ['OFF WHITE'], type: ['TIRA OVERLOCK'] });
    expect(both.lines).toHaveLength(1);
    expect(both.lines[0].neededM).toBe(646.8);
  });
});

describe('necessidade líquida (dados reais de 30/11)', () => {
  const pv255 = (): StrapNeedInputs => ({
    orders: [{ id: 'so-255', order_number: 'PV-00255', client_name: 'LNG 10', delivery_deadline: '2026-11-23', status: 'Aprovado' }],
    items: [
      {
        id: 'item-ow', sale_order_id: 'so-255', reference_id: 'ref-sp143', color: 'OFF WHITE', quantity: 1200, fichas: 100,
        strap_sourcing: { 'line-d9': { source_mode: 'internal', base_group_name: 'NAPA SOFT', gross_required_m: 360, strap_variant_id: 'var-ow' } },
      },
      {
        id: 'item-nat', sale_order_id: 'so-255', reference_id: 'ref-sp143', color: 'NATURAL', quantity: 960, fichas: 80,
        strap_sourcing: { 'line-d9': { source_mode: 'internal', base_group_name: 'NAPA SOFT', strap_variant_id: 'var-nat' } },
      },
    ],
    sheets: [{ id: 'ref-sp143', name: 'SP143', code: 'SP143' }],
    demands: [
      {
        id: 'd-ow', sale_order_id: 'so-255', sale_order_item_id: 'item-ow', technical_strap_line_id: 'line-d9', strap_variant_id: 'var-ow',
        finished_product_id: null, source_mode: 'internal', status: 'fulfilled', gross_required_m: 360, fulfilled_m: 0, cancelled_m: 360,
        finished_stock_reserved_m: 0, confirmed_yield_snapshot: 60,
        identity_snapshot: { resolved: { strap_product_name: 'TIRA OVERLOCK 5 mm · NAPA SOFT · OFF WHITE', measure_name: '5 mm' } },
      },
      {
        id: 'd-nat', sale_order_id: 'so-255', sale_order_item_id: 'item-nat', technical_strap_line_id: 'line-d9', strap_variant_id: 'var-nat',
        finished_product_id: null, source_mode: 'internal', status: 'fulfilled', gross_required_m: 288, fulfilled_m: 0, cancelled_m: 288,
        finished_stock_reserved_m: 0, confirmed_yield_snapshot: 60,
        identity_snapshot: { resolved: { strap_product_name: 'TIRA OVERLOCK 5 mm · NAPA SOFT · NATURAL', measure_name: '5 mm' } },
      },
    ],
    serviceOrders: [],
    stocks: [],
  });

  it('PV-00255: demanda encerrada (cancelada inteira) não aparece como falta nem soma material base', () => {
    const board = buildArtisanalStrapNeeds(pv255());
    expect(board.lines).toHaveLength(0);
    expect(board.totals).toHaveLength(0);
    expect(board.baseTotals).toHaveLength(0);
  });

  it('cancelamento parcial abate do necessário; base conta só o que falta produzir', () => {
    const input = pv255();
    input.demands = [{ ...input.demands[0], status: 'pending', cancelled_m: 60, fulfilled_m: 60 }];
    const board = buildArtisanalStrapNeeds(input);
    const line = board.lines.find((row) => row.demandId === 'd-ow');
    expect(line?.neededM).toBe(300);
    expect(line?.stockOrProducedM).toBe(60);
    expect(line?.missingM).toBe(240);
    expect(line?.baseNeededM).toBeCloseTo(4, 4); // 240 m ÷ 60
  });
});
