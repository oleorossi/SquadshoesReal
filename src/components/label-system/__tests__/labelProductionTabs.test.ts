import { describe, expect, it } from 'vitest';
import { matchesOrderSearch } from '@/lib/orderCodeSearch';
import { labelOrderIncludedInCentral } from '@/lib/labelProductionQueries';
import {
  groupOrdersByReference,
  partitionLabelProductionOrders,
} from '../LabelProductionTab';

/**
 * OP-2026-06293 (NL02 PRATA do PV-00269) estava `Finalizado` com o PV ainda
 * em produção. O filtro antigo tirava a OP de Em Produção pelo status dela,
 * e a busca da aba — que só varre a lista da aba — deixava de achá-la.
 */
const PV_00269 = 'pv-00269';
const PV_FATURADO = 'pv-faturado';

const op6293 = {
  id: 'op-2026-06293',
  order_number: 'OP-2026-06293',
  status: 'Finalizado',
  sale_order_id: PV_00269,
  reference_id: 'ref-nl02',
  color: 'PRATA',
  quantity: 24,
  technical_sheets: { name: 'NL02', code: 'NL02' },
};

const opAbertaMesmoPv = {
  id: 'op-aberta-pv-269',
  order_number: 'OP-2026-06290',
  status: 'Em Produção',
  sale_order_id: PV_00269,
  reference_id: 'ref-nl02',
  color: 'PRETO',
  quantity: 12,
  technical_sheets: { name: 'NL02', code: 'NL02' },
};

const opDePvEncerrado = {
  id: 'op-pv-encerrado',
  order_number: 'OP-2026-05000',
  status: 'Em Produção',
  sale_order_id: PV_FATURADO,
  reference_id: 'ref-outra',
  color: 'PRETO',
  quantity: 6,
  technical_sheets: { name: 'OUTRA', code: 'OUTRA' },
};

const opFinalizadaDePvEncerrado = {
  id: 'op-finalizada-pv-encerrado',
  order_number: 'OP-2026-05001',
  status: 'Finalizado',
  sale_order_id: PV_FATURADO,
  reference_id: 'ref-outra',
  color: 'BRANCO',
  quantity: 6,
  technical_sheets: { name: 'OUTRA', code: 'OUTRA' },
};

const opCancelada = {
  id: 'op-cancelada',
  order_number: 'OP-2026-00001',
  status: 'Cancelada',
  sale_order_id: PV_00269,
  reference_id: 'ref-nl02',
  color: 'PRATA',
  quantity: 99,
  technical_sheets: { name: 'NL02', code: 'NL02' },
};

const opRascunho = {
  id: 'op-rascunho',
  order_number: 'OP-2026-00002',
  status: 'Rascunho',
  sale_order_id: PV_FATURADO,
  reference_id: 'ref-outra',
  color: 'PRETO',
  quantity: 1,
  technical_sheets: { name: 'OUTRA', code: 'OUTRA' },
};

const finishedSaleOrderIds = new Set([PV_FATURADO]);
const saleOrdersMap = new Map([
  [PV_00269, { order_number: 'PV-00269', client_name: 'Loja', status: 'Em Produção' }],
  [PV_FATURADO, { order_number: 'PV-00999', client_name: 'Loja', status: 'Faturado' }],
]);

const orders = [
  op6293,
  opAbertaMesmoPv,
  opDePvEncerrado,
  opFinalizadaDePvEncerrado,
  opCancelada,
  opRascunho,
];

function ids(list: { id: string }[]) {
  return list.map((order) => order.id);
}

function tabCount(list: typeof orders) {
  return list.length > 0 ? groupOrdersByReference(list, saleOrdersMap).length : 0;
}

describe('abas da Central de Etiquetagem seguem o PV', () => {
  it('OP finalizada de PV em produção fica em Em Produção e entra na busca', () => {
    const tabs = partitionLabelProductionOrders(orders, finishedSaleOrderIds, new Set());

    expect(ids(tabs.activeOrders)).toEqual(['op-2026-06293', 'op-aberta-pv-269']);
    expect(ids(tabs.printedActiveOrders)).toEqual([]);
    expect(ids(tabs.finishedOrders)).toEqual(['op-pv-encerrado', 'op-finalizada-pv-encerrado']);

    const emProducao = groupOrdersByReference(tabs.activeOrders, saleOrdersMap);
    const card = emProducao.find((group) => group.orderNumbers.includes('OP-2026-06293'));
    expect(card?.colors).toContain('PRATA');
    expect(card?.refName).toBe('NL02');
    expect(card?.saleOrderNumber).toBe('PV-00269');
    expect(matchesOrderSearch('OP-2026-06293', {
      orderNumber: card?.orderNumbers.join(' '),
      saleOrderNumber: card?.saleOrderNumber,
      clientName: card?.clientName,
      referenceName: card?.refName,
      color: card?.colors.join(' '),
    })).toBe(true);

    const finalizados = groupOrdersByReference(tabs.finishedOrders, saleOrdersMap);
    expect(finalizados.some((group) => group.orderNumbers.includes('OP-2026-06293'))).toBe(false);

    expect(tabCount(tabs.activeOrders)).toBe(emProducao.length);
    expect(tabCount(tabs.activeOrders)).toBeGreaterThan(0);
  });

  it('impressão confirmada manda a OP finalizada para Imprimidos, sem duplicar', () => {
    const tabs = partitionLabelProductionOrders(
      orders,
      finishedSaleOrderIds,
      new Set(['op-2026-06293']),
    );

    expect(ids(tabs.activeOrders)).toEqual(['op-aberta-pv-269']);
    expect(ids(tabs.printedActiveOrders)).toEqual(['op-2026-06293']);
    expect(ids(tabs.finishedOrders)).toEqual(['op-pv-encerrado', 'op-finalizada-pv-encerrado']);
    expect(tabCount(tabs.printedActiveOrders)).toBe(1);
    expect(tabCount(tabs.activeOrders)).toBe(1);
  });

  it('PV encerrado não volta para Em Produção nem Imprimidos, mesmo com impressão', () => {
    const tabs = partitionLabelProductionOrders(
      orders,
      finishedSaleOrderIds,
      new Set(['op-finalizada-pv-encerrado', 'op-pv-encerrado']),
    );

    expect(ids(tabs.printedActiveOrders)).not.toContain('op-finalizada-pv-encerrado');
    expect(ids(tabs.activeOrders)).not.toContain('op-pv-encerrado');
    expect(ids(tabs.finishedOrders)).toEqual(['op-pv-encerrado', 'op-finalizada-pv-encerrado']);
  });

  it('OP Reservado de PV ainda aberto entra em Em Produção', () => {
    const reservada = {
      id: 'op-2026-06299',
      order_number: 'OP-2026-06299',
      status: 'Reservado',
      sale_order_id: PV_00269,
      reference_id: 'ref-nl02',
      color: 'BRANCO',
      quantity: 600,
      technical_sheets: { name: 'NL02', code: 'NL02' },
    };
    const tabs = partitionLabelProductionOrders(
      [...orders, reservada],
      finishedSaleOrderIds,
      new Set(),
    );

    expect(ids(tabs.activeOrders)).toContain('op-2026-06299');
    expect(ids(tabs.printedActiveOrders)).not.toContain('op-2026-06299');
    expect(ids(tabs.finishedOrders)).not.toContain('op-2026-06299');
  });

  it('aba Finalizados recebe o PV faturado depois do recorte de abertura', () => {
    const visible = orders.filter((order) => labelOrderIncludedInCentral({
      saleOrderId: order.sale_order_id,
      scheduled: false,
      saleOrderStatus: saleOrdersMap.get(order.sale_order_id)?.status,
      orderStatus: order.status,
      allowFinishedHistory: true,
    }));
    const tabs = partitionLabelProductionOrders(visible, finishedSaleOrderIds, new Set());

    expect(ids(tabs.finishedOrders)).toEqual(['op-pv-encerrado', 'op-finalizada-pv-encerrado']);
    expect(ids(tabs.activeOrders)).toEqual(['op-2026-06293', 'op-aberta-pv-269']);
  });

  it('lista padrão esconde o PV faturado antes da partição', () => {
    const visible = orders.filter((order) => labelOrderIncludedInCentral({
      saleOrderId: order.sale_order_id,
      scheduled: false,
      saleOrderStatus: saleOrdersMap.get(order.sale_order_id)?.status,
      orderStatus: order.status,
    }));
    const tabs = partitionLabelProductionOrders(visible, finishedSaleOrderIds, new Set());

    expect(ids(tabs.finishedOrders)).toEqual([]);
    expect(ids(tabs.activeOrders)).toEqual(['op-2026-06293', 'op-aberta-pv-269']);
  });

  it('cancelada e rascunho ficam fora das três abas, e o resto não se repete', () => {
    const tabs = partitionLabelProductionOrders(
      orders,
      finishedSaleOrderIds,
      new Set(['op-2026-06293']),
    );
    const placed = [
      ...tabs.activeOrders,
      ...tabs.printedActiveOrders,
      ...tabs.finishedOrders,
    ];

    expect(placed.map((order) => order.id)).not.toContain('op-cancelada');
    expect(placed.map((order) => order.id)).not.toContain('op-rascunho');
    expect(new Set(placed.map((order) => order.id)).size).toBe(placed.length);
    expect(placed).toHaveLength(4);
  });
});
