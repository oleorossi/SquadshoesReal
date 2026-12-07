import { describe, expect, it } from 'vitest';
import {
  applyStrapLineColor,
  rehydrateStrapSourcingAfterColor,
  indexStrapPhysicalFacts,
  isOpenStrapColorOrderStatus,
  isOverlock5mmStrap,
  materialPlanRequiresCompensation,
  replanStrapColorChange,
  strapColorOriginLockReason,
  strapOriginChangeRejection,
  type StrapReplanWorld,
} from '@/lib/strapColorEdit';

const LINE_BUY = '11111111-1111-4111-8111-111111111111';
const LINE_PREST = '22222222-2222-4222-8222-222222222222';
const LINE_FAB = '33333333-3333-4333-8333-333333333333';
const COLOR_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const COLOR_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROD_A = 'prod-a';
const PROD_B = 'prod-b';

function world(status: string, overrides: Partial<StrapReplanWorld> = {}): StrapReplanWorld {
  return {
    status,
    orderVersion: 4,
    stock: { [PROD_A]: 100, [PROD_B]: 80 },
    lines: [
      { lineId: LINE_BUY, kind: 'comprar_pronto', colorId: COLOR_A, productId: PROD_A, meters: 30 },
      { lineId: LINE_PREST, kind: 'prestador', colorId: COLOR_A, productId: PROD_A, meters: 20 },
      { lineId: LINE_FAB, kind: 'fabrica', colorId: COLOR_A, productId: PROD_A, meters: 10 },
    ],
    reservations: [
      { id: 'r1', lineId: LINE_BUY, productId: PROD_A, colorId: COLOR_A, quantity: 30, consumed: 0, status: 'reserved' },
      { id: 'r2', lineId: LINE_PREST, productId: PROD_A, colorId: COLOR_A, quantity: 20, consumed: 0, status: 'reserved' },
      { id: 'r3', lineId: LINE_FAB, productId: PROD_A, colorId: COLOR_A, quantity: 10, consumed: 0, status: 'reserved' },
    ],
    demands: [
      { id: 'd1', lineId: LINE_BUY, colorId: COLOR_A, meters: 30, status: 'current' },
      { id: 'd2', lineId: LINE_PREST, colorId: COLOR_A, meters: 20, status: 'current' },
      { id: 'd3', lineId: LINE_FAB, colorId: COLOR_A, meters: 10, status: 'current' },
    ],
    serviceOrders: [
      { id: 'os1', lineId: LINE_PREST, colorId: COLOR_A, quantity: 20, sent: false, received: false, status: 'aberta' },
    ],
    purchaseOrders: [
      { id: 'oc1', lineId: LINE_BUY, colorId: COLOR_A, quantity: 30, sent: false, received: false, status: 'aberta' },
    ],
    ...overrides,
  };
}

describe('cor da tira em PV aberto', () => {
  it('libera Rascunho, Aprovado e Em Produção e trava Faturado e Expedido', () => {
    for (const status of ['Rascunho', 'Pendente', 'Aprovado', 'Em Produção', 'em producao', '', null]) {
      expect(isOpenStrapColorOrderStatus(status), String(status)).toBe(true);
      expect(strapColorOriginLockReason({ status }), String(status)).toBeNull();
    }
    for (const status of ['Faturado', 'Expedido', 'Concluído', 'Finalizado s/ NF']) {
      expect(isOpenStrapColorOrderStatus(status), status).toBe(false);
      expect(strapColorOriginLockReason({ status }), status).toMatch(/faturado ou expedido/i);
    }
    expect(strapColorOriginLockReason({ status: 'Cancelado' })).toMatch(/cancelado/i);
  });

  it('trava a linha consumida ou recebida mesmo em Aprovado, e explica o motivo', () => {
    expect(strapColorOriginLockReason({ status: 'Aprovado', consumed: true }))
      .toMatch(/consumida/);
    expect(strapColorOriginLockReason({ status: 'Em Produção', received: true }))
      .toMatch(/recebida/);
    expect(strapColorOriginLockReason({ status: 'Rascunho', consumed: true, received: true }))
      .toMatch(/consumida e recebida/);
    expect(strapColorOriginLockReason({ status: 'Aprovado' })).toBeNull();
  });

  it('OS só enviada não conta como recebida', () => {
    const flags = indexStrapPhysicalFacts({
      demands: [
        { id: 'd-open', technicalStrapLineId: LINE_PREST, fulfilledM: 0, status: 'open' },
        { id: 'd-got', technicalStrapLineId: LINE_BUY, fulfilledM: 0, status: 'open' },
      ],
      reservations: [
        { demandId: 'd-open', status: 'reserved', quantityConsumed: 0 },
      ],
      serviceItems: [
        { demandId: 'd-open', sentAt: '2026-12-01', deliveredAt: null, deliveredQty: 0, lineStatus: 'enviado' },
        { demandId: 'd-got', sentAt: '2026-12-01', deliveredAt: '2026-12-02', deliveredQty: 4, lineStatus: 'recebido' },
      ],
      purchases: [{ demandId: 'd-open', acceptedQty: 0 }],
    });
    expect(flags[LINE_PREST]).toEqual({ consumed: false, received: false });
    expect(flags[LINE_BUY].received).toBe(true);
  });

  it('troca a cor de comprar pronto, prestador e fábrica sem mexer nas outras linhas', () => {
    const lines = [
      { technical_strap_line_id: LINE_BUY, identity_basis: 'finished_product_group', color_id: COLOR_A, color: 'CRISTAL', color_mode: 'select_on_order' },
      { technical_strap_line_id: LINE_PREST, identity_basis: 'reference_base', color_id: COLOR_A, color: 'CHAMPAGNE', color_mode: 'follow_main' },
      { technical_strap_line_id: LINE_FAB, identity_basis: 'reference_base', color_id: COLOR_A, color: 'PRETO', color_mode: 'follow_main' },
    ];
    for (const status of ['Rascunho', 'Aprovado', 'Em Produção']) {
      expect(strapColorOriginLockReason({ status }), status).toBeNull();
    }
    const buy = applyStrapLineColor(lines, LINE_BUY, { id: COLOR_B, name: 'PRETO' });
    expect(buy[0].color_id).toBe(COLOR_B);
    expect(buy[0].color_mode).toBe('select_on_order');
    expect(buy[1]).toEqual(lines[1]);
    expect(buy[2]).toEqual(lines[2]);
    const prest = applyStrapLineColor(lines, LINE_PREST, { id: COLOR_B, name: 'ROSADO' });
    expect(prest[1].color).toBe('ROSADO');
    expect(prest[1].color_mode).toBe('select_on_order');
    expect(prest[0]).toEqual(lines[0]);
    const fab = applyStrapLineColor(lines, LINE_FAB, { id: COLOR_B, name: 'COBRE' });
    expect(fab[2].color).toBe('COBRE');
    expect(fab[0].color_id).toBe(COLOR_A);
    expect(fab[1].color).toBe('CHAMPAGNE');
  });

  it('reidrata o sourcing da linha recolorida sem apagar a origem', () => {
    const lineId = LINE_PREST;
    const map = {
      [lineId]: {
        source_mode: 'internal' as const,
        color_id: COLOR_A,
        strap_variant_id: 'variante-antiga',
        recipe_id: 'receita',
        base_product_id: 'napa',
        base_group_id: 'napa-grupo',
      },
    };
    const next = rehydrateStrapSourcingAfterColor(map, lineId, COLOR_B, 'prestador');
    expect(next[lineId]).toMatchObject({
      source_mode: 'internal',
      color_id: COLOR_B,
      strap_variant_id: null,
      finished_product_id: null,
      recipe_id: null,
      base_product_id: null,
      base_group_id: 'napa-grupo',
    });
    const buy = rehydrateStrapSourcingAfterColor({}, LINE_BUY, COLOR_B, 'sku_acabado');
    expect(buy[LINE_BUY].source_mode).toBe('buy_ready');
    expect(buy[LINE_BUY].color_id).toBe(COLOR_B);
  });

  it('só a overlock 5 mm aceita origem de fábrica', () => {
    const overlock = { typeName: 'TIRA OVERLOCK', widthMm: 5, groupName: 'TIRA OVERLOCK 5MM' };
    const meia = { typeName: 'MEIA CANA', widthMm: 10, groupName: 'MEIA CANA 10 mm' };
    const strass = { identity_basis: 'finished_product_group', groupName: 'TIRA STRASS 6MM' };
    expect(isOverlock5mmStrap(overlock)).toBe(true);
    expect(isOverlock5mmStrap({ groupName: 'TIRA OVERLOCK REDONDA 6MM', widthMm: 6 })).toBe(false);
    expect(strapOriginChangeRejection(overlock, 'fabrica')).toBeNull();
    expect(strapOriginChangeRejection(overlock, 'prestador')).toBeNull();
    expect(strapOriginChangeRejection(meia, 'fabrica')).toMatch(/overlock 5 mm/);
    expect(strapOriginChangeRejection(meia, 'prestador')).toBeNull();
    expect(strapOriginChangeRejection(meia, 'sku_acabado')).toBeNull();
    expect(strapOriginChangeRejection(strass, 'fabrica')).toMatch(/Comprar pronto/);
    expect(strapOriginChangeRejection(strass, 'prestador')).toMatch(/Comprar pronto/);
    expect(strapOriginChangeRejection(strass, 'sku_acabado')).toBeNull();
  });
});

describe('replanejamento ao trocar a cor', () => {
  it.each(['Rascunho', 'Aprovado', 'Em Produção'])('libera a reserva antiga e cria a nova em %s', (status) => {
    const before = world(status);
    const result = replanStrapColorChange(before, {
      lineId: LINE_BUY,
      colorId: COLOR_B,
      productId: PROD_B,
      meters: 30,
      expectedOrderVersion: 4,
    });
    expect(result.ok, result.reason || '').toBe(true);
    const old = result.world.reservations.find((row) => row.id === 'r1');
    expect(old?.status).toBe('released');
    const created = result.world.reservations.filter((row) =>
      row.lineId === LINE_BUY && row.colorId === COLOR_B && row.status === 'reserved');
    expect(created).toHaveLength(1);
    expect(created[0].quantity).toBe(30);
    expect(result.world.stock[PROD_A]).toBe(130);
    expect(result.world.stock[PROD_B]).toBe(50);
    expect(Object.values(result.world.stock).every((qty) => qty >= 0)).toBe(true);
    const openSame = result.world.reservations.filter((row) =>
      row.status === 'reserved' && row.lineId === LINE_BUY && row.productId === PROD_B);
    expect(openSame).toHaveLength(1);
    expect(result.world.reservations.find((row) => row.id === 'r2')?.status).toBe('reserved');
    expect(result.world.lines.find((row) => row.lineId === LINE_PREST)?.colorId).toBe(COLOR_A);
    expect(result.world.lines.find((row) => row.lineId === LINE_FAB)?.colorId).toBe(COLOR_A);
  });

  it('não deixa estoque negativo quando a cor nova não cobre a metragem', () => {
    const before = world('Aprovado', { stock: { [PROD_A]: 100, [PROD_B]: 5 } });
    const result = replanStrapColorChange(before, {
      lineId: LINE_BUY,
      colorId: COLOR_B,
      productId: PROD_B,
      meters: 30,
      expectedOrderVersion: 4,
    });
    expect(result.ok).toBe(true);
    expect(result.world.stock[PROD_B]).toBe(0);
    expect(result.world.reservations.find((row) => row.colorId === COLOR_B)?.quantity).toBe(5);
  });

  it('cancela OC e OS abertas da linha e não mexe na OS já enviada', () => {
    const before = world('Em Produção', {
      serviceOrders: [
        { id: 'os-sent', lineId: LINE_PREST, colorId: COLOR_A, quantity: 20, sent: true, received: false, status: 'enviada' },
        { id: 'os-other', lineId: LINE_FAB, colorId: COLOR_A, quantity: 10, sent: false, received: false, status: 'aberta' },
      ],
    });
    const result = replanStrapColorChange(before, {
      lineId: LINE_PREST,
      colorId: COLOR_B,
      productId: PROD_B,
      meters: 20,
      expectedOrderVersion: 4,
    });
    expect(result.ok).toBe(true);
    const sent = result.world.serviceOrders.find((row) => row.id === 'os-sent');
    expect(sent).toMatchObject({ status: 'enviada', sent: true, colorId: COLOR_A, quantity: 20 });
    const opened = result.world.serviceOrders.filter((row) =>
      row.lineId === LINE_PREST && row.colorId === COLOR_B && row.status === 'aberta');
    expect(opened).toHaveLength(1);
    expect(result.world.serviceOrders.find((row) => row.id === 'os-other')?.status).toBe('aberta');
    const current = result.world.demands.filter((row) => row.lineId === LINE_PREST && row.status === 'current');
    expect(current).toEqual([expect.objectContaining({ colorId: COLOR_B, meters: 20 })]);
    expect(result.world.purchaseOrders.find((row) => row.id === 'oc1')?.status).toBe('aberta');
  });

  it('cancela a OC aberta da cor antiga e não duplica a OC da cor nova', () => {
    const before = world('Aprovado');
    const result = replanStrapColorChange(before, {
      lineId: LINE_BUY,
      colorId: COLOR_B,
      productId: PROD_B,
      meters: 30,
      expectedOrderVersion: 4,
    });
    expect(result.world.purchaseOrders.find((row) => row.id === 'oc1')?.status).toBe('cancelada');
    const openNew = result.world.purchaseOrders.filter((row) =>
      row.lineId === LINE_BUY && row.colorId === COLOR_B && row.status === 'aberta');
    expect(openNew).toHaveLength(1);
    const again = replanStrapColorChange(result.world, {
      lineId: LINE_BUY,
      colorId: COLOR_B,
      productId: PROD_B,
      meters: 30,
      expectedOrderVersion: result.world.orderVersion,
    });
    expect(again.world.purchaseOrders.filter((row) => row.colorId === COLOR_B && row.status !== 'cancelada')).toHaveLength(1);
  });

  it('não altera OS recebida nem pedido faturado ou expedido', () => {
    const received = world('Aprovado', {
      serviceOrders: [
        { id: 'os-in', lineId: LINE_PREST, colorId: COLOR_A, quantity: 20, sent: true, received: true, status: 'recebida' },
      ],
    });
    const blocked = replanStrapColorChange(received, {
      lineId: LINE_PREST, colorId: COLOR_B, productId: PROD_B, meters: 20, expectedOrderVersion: 4,
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.reason).toMatch(/recebida/);
    expect(blocked.world.serviceOrders[0].status).toBe('recebida');
    expect(blocked.orderVersion).toBe(4);

    for (const status of ['Faturado', 'Expedido']) {
      const closed = replanStrapColorChange(world(status), {
        lineId: LINE_BUY, colorId: COLOR_B, productId: PROD_B, meters: 30, expectedOrderVersion: 4,
      });
      expect(closed.ok, status).toBe(false);
      expect(closed.reason).toMatch(/faturado ou expedido/);
      expect(closed.world.lines[0].colorId).toBe(COLOR_A);
      expect(closed.orderVersion).toBe(4);
    }
  });

  it('rejeita versão velha e sobe order_version uma vez quando grava', () => {
    const stale = replanStrapColorChange(world('Aprovado'), {
      lineId: LINE_FAB, colorId: COLOR_B, productId: PROD_B, meters: 10, expectedOrderVersion: 3,
    });
    expect(stale.ok).toBe(false);
    expect(stale.reason).toMatch(/outra sessão/);
    expect(stale.world.orderVersion).toBe(4);
    expect(stale.world.lines.find((row) => row.lineId === LINE_FAB)?.colorId).toBe(COLOR_A);

    const saved = replanStrapColorChange(world('Em Produção'), {
      lineId: LINE_FAB, colorId: COLOR_B, productId: PROD_B, meters: 10, expectedOrderVersion: 4,
    });
    expect(saved.ok).toBe(true);
    expect(saved.orderVersion).toBe(5);
    expect(saved.world.lines.find((row) => row.lineId === LINE_FAB)?.colorId).toBe(COLOR_B);
    expect(saved.world.lines.filter((row) => row.colorId === COLOR_A)).toHaveLength(2);
  });
});

describe('PZ103 continua exigindo compensação na mudança real de consumo', () => {
  const base = {
    technical_strap_line_id: LINE_FAB,
    measure_id: 'm-overlock',
    identity_basis: 'reference_base',
    color_id: COLOR_A,
    group_name: 'TIRA OVERLOCK 5MM',
    group_id: 'grupo-derivado',
    required: 10,
  };

  it('rótulo e group_id derivado não disparam compensação', () => {
    expect(materialPlanRequiresCompensation(
      [base],
      [{ ...base, group_name: 'OUTRO RÓTULO', group_id: 'outro-grupo' }],
    )).toBe(false);
  });

  it('troca de cor ou de quantidade dispara compensação', () => {
    expect(materialPlanRequiresCompensation([base], [{ ...base, color_id: COLOR_B }])).toBe(true);
    expect(materialPlanRequiresCompensation([base], [{ ...base, required: 12 }])).toBe(true);
  });

  it('group_id legado, sem identidade, continua no hash', () => {
    const legacy = { color_id: COLOR_A, group_id: 'legado', group_name: 'TIRA', required: 10 };
    expect(materialPlanRequiresCompensation([legacy], [{ ...legacy, group_id: 'outro' }])).toBe(true);
    expect(materialPlanRequiresCompensation([legacy], [{ ...legacy, group_name: 'RÓTULO' }])).toBe(false);
  });
});
