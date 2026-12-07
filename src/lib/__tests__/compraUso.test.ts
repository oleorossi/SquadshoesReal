import { describe, expect, it } from 'vitest';
import { buildCompraPorTipo, filtrarGrupoPorUso, type CompraComponentePeso, type CompraPorTipoRow } from '@/lib/compraPorTipo';
import { classificarComponente, ratearCobertura, somarFatias } from '@/lib/compraUso';

function need(partial: Partial<CompraPorTipoRow> & Pick<CompraPorTipoRow, 'group_key' | 'product_id' | 'sale_order_id'>): CompraPorTipoRow {
  return {
    linha: 'necessidade',
    origem: 'material',
    group_name: 'NAPA SOFT',
    product_name: 'NAPA SOFT',
    color: 'OFF WHITE',
    unit: 'm',
    stock_qty: 0,
    pv_number: 'PV-00250',
    client_name: 'DAKOTOON',
    pv_status: 'Aprovado',
    delivery_date: '2026-11-23',
    billing_week: null,
    needed_at: '2026-11-23',
    needed_qty: 100,
    shortage_qty: 100,
    base_product_id: null,
    base_product_name: null,
    base_group_name: null,
    base_unit: null,
    base_shortage_qty: 0,
    purchase_order_id: null,
    po_number: null,
    po_status: null,
    po_open_qty: null,
    po_need_date: null,
    po_counts_as_cover: false,
    po_pv_ids: null,
    supplier_name: null,
    po_source_type: null,
    ...partial,
  };
}

function oc(partial: Partial<CompraPorTipoRow> & Pick<CompraPorTipoRow, 'product_id' | 'purchase_order_id'>): CompraPorTipoRow {
  return {
    linha: 'oc',
    origem: 'oc',
    group_key: 'napa',
    group_name: 'NAPA SOFT',
    product_name: 'NAPA SOFT',
    color: 'OFF WHITE',
    unit: 'm',
    stock_qty: 0,
    sale_order_id: null,
    pv_number: null,
    client_name: null,
    pv_status: null,
    delivery_date: null,
    billing_week: null,
    needed_at: null,
    needed_qty: 0,
    shortage_qty: 0,
    base_product_id: null,
    base_product_name: null,
    base_group_name: null,
    base_unit: null,
    base_shortage_qty: 0,
    po_number: 'OC-01397',
    po_status: 'approved',
    po_open_qty: 40,
    po_need_date: '2026-12-02',
    po_counts_as_cover: true,
    po_pv_ids: null,
    supplier_name: null,
    po_source_type: 'per_pv',
    ...partial,
  };
}

describe('classificação do componente da ficha', () => {
  it('Forração Palmilha é palmilha, não a forração do cabedal', () => {
    expect(classificarComponente('Forração Palmilha')).toEqual({ uso: 'Outros', detalhe: 'Forração Palmilha' });
    expect(classificarComponente('Forração').uso).toBe('Forração');
    expect(classificarComponente('Cabedal').uso).toBe('Cabedal');
    expect(classificarComponente('Palmilha').uso).toBe('Outros');
    expect(classificarComponente('Solado').uso).toBe('Outros');
  });

  it('componente desconhecido não é chutado', () => {
    expect(classificarComponente('Acabamento especial')).toEqual({
      uso: 'Sem classificação',
      detalhe: 'Acabamento especial',
    });
    expect(classificarComponente(null).uso).toBe('Sem classificação');
    expect(classificarComponente('').uso).toBe('Sem classificação');
  });
});

describe('repartição por uso sem mudar o total', () => {
  const pesos: CompraComponentePeso[] = [
    { saleOrderId: 'pv1', productId: 'soft', component: 'Forração Palmilha', peso: 70 },
    { saleOrderId: 'pv1', productId: 'soft', component: 'Cabedal', peso: 20 },
    { saleOrderId: 'pv1', productId: 'soft', component: 'Forração', peso: 10 },
  ];

  it('a soma dos usos fecha com necessário, em OC e a comprar', () => {
    const rows = [
      need({ group_key: 'napa', product_id: 'soft', sale_order_id: 'pv1', needed_qty: 196.117, shortage_qty: 196.117 }),
      oc({ product_id: 'soft', purchase_order_id: 'oc1', po_open_qty: 180.707 }),
    ];
    const [group] = buildCompraPorTipo(rows, '', pesos);
    const soma = somarFatias(group.usos);
    expect(group.neededQty).toBeCloseTo(196.117);
    expect(group.emOcQty).toBeCloseTo(180.707);
    expect(group.aComprarQty).toBeCloseTo(15.41);
    expect(soma.neededQty).toBeCloseTo(group.neededQty);
    expect(soma.emOcQty).toBeCloseTo(group.emOcQty);
    expect(soma.aComprarQty).toBeCloseTo(group.aComprarQty);
    expect(group.usos.find((fatia) => fatia.detalhe === 'Forração Palmilha')?.neededQty).toBeCloseTo(196.117 * 0.7);
    expect(group.usos.find((fatia) => fatia.uso === 'Cabedal')?.neededQty).toBeCloseTo(196.117 * 0.2);
    expect(group.usos.find((fatia) => fatia.uso === 'Forração')?.neededQty).toBeCloseTo(196.117 * 0.1);
    expect(group.usos.find((fatia) => fatia.uso === 'Tiras')).toBeUndefined();
  });

  it('filtro de Cabedal recalcula e Todos volta ao total', () => {
    const rows = [
      need({ group_key: 'napa', product_id: 'soft', sale_order_id: 'pv1', needed_qty: 100, shortage_qty: 100 }),
      oc({ product_id: 'soft', purchase_order_id: 'oc1', po_open_qty: 40 }),
    ];
    const [group] = buildCompraPorTipo(rows, '', pesos);
    const cabedal = filtrarGrupoPorUso(group, 'Cabedal');
    expect(cabedal.neededQty).toBeCloseTo(20);
    expect(cabedal.aComprarQty).toBeCloseTo(12);
    expect(filtrarGrupoPorUso(group, 'Todos').neededQty).toBeCloseTo(100);
    expect(filtrarGrupoPorUso(group, 'Tiras').neededQty).toBe(0);
  });

  it('pedido leva o selo do uso e OC de tira é Tiras sem cobrir o cabedal', () => {
    const rows = [
      need({
        group_key: 'napa', product_id: 'soft', sale_order_id: 'pv1',
        needed_qty: 19.68, shortage_qty: 19.68, color: 'OFF WHITE',
      }),
      oc({
        product_id: 'soft', purchase_order_id: 'oc-tira', po_number: 'OC-01510',
        po_source_type: 'strap_demand', po_open_qty: 30, po_counts_as_cover: true,
      }),
      oc({
        product_id: 'soft', purchase_order_id: 'oc-pv', po_number: 'OC-01397',
        po_source_type: 'per_pv', po_open_qty: 7.38,
      }),
    ];
    const [group] = buildCompraPorTipo(rows, '', [
      { saleOrderId: 'pv1', productId: 'soft', component: 'Cabedal', peso: 19.68 },
    ]);
    expect(group.aComprarQty).toBeCloseTo(12.3);
    expect(group.colors[0].pvs[0].uso).toBe('Cabedal');
    expect(group.ocs.find((item) => item.poNumber === 'OC-01510')).toBeUndefined();
    expect(group.ocs.find((item) => item.poNumber === 'OC-01397')?.uso).toBe('Cabedal');
  });

  it('a cobertura rateada soma exatamente o valor coberto', () => {
    const partes = ratearCobertura([1, 1, 1], 1);
    expect(partes.reduce((sum, parte) => sum + parte, 0)).toBeCloseTo(1);
  });
});
