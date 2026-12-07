import { describe, expect, it } from 'vitest';
import {
  buildCompraPorTipo,
  COMPRA_DEMANDA_STATUSES,
  demandaEntraNaCompra,
  type CompraPorTipoRow,
} from '@/lib/compraPorTipo';

function need(partial: Partial<CompraPorTipoRow> & Pick<CompraPorTipoRow, 'group_key' | 'product_id' | 'sale_order_id'>): CompraPorTipoRow {
  return {
    linha: 'necessidade',
    origem: 'material',
    group_name: 'TIRA STRASS 6MM',
    product_name: 'Tira Strass 6mm',
    color: 'CRISTAL',
    unit: 'm',
    stock_qty: 0,
    pv_number: 'PV-00001',
    client_name: 'Loja',
    pv_status: 'Aprovado',
    delivery_date: '2026-12-20',
    billing_week: null,
    needed_at: '2026-12-11',
    needed_qty: 10,
    shortage_qty: 10,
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
    group_key: 'g-strass',
    group_name: 'TIRA STRASS 6MM',
    product_name: 'Tira Strass 6mm',
    color: 'CRISTAL',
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
    po_number: 'OC-00001',
    po_status: 'approved',
    po_open_qty: 4,
    po_need_date: '2026-12-18',
    po_counts_as_cover: true,
    po_pv_ids: null,
    supplier_name: 'Fornecedor',
    po_source_type: null,
    ...partial,
  };
}

describe('demanda de compra — filtro de status', () => {
  it('só Aprovado e Em Produção entram', () => {
    expect(COMPRA_DEMANDA_STATUSES).toEqual(['Aprovado', 'Em Produção']);
    expect(demandaEntraNaCompra('Aprovado')).toBe(true);
    expect(demandaEntraNaCompra(' Em Produção ')).toBe(true);
    for (const status of [
      'Rascunho',
      'Pendente',
      'Faturado',
      'Expedido',
      'Concluído',
      'Finalizado s/ NF',
      'Cancelado',
      'Cancelada',
      '',
      null,
    ]) {
      expect(demandaEntraNaCompra(status)).toBe(false);
    }
  });

  it('linha de PV faturado, rascunho ou pendente não vira grupo', () => {
    const rows = [
      need({ group_key: 'g1', product_id: 'p1', sale_order_id: 's1', pv_status: 'Aprovado', needed_qty: 5, shortage_qty: 5 }),
      need({ group_key: 'g2', product_id: 'p2', sale_order_id: 's2', pv_status: 'Faturado', group_name: 'SOLADO', needed_qty: 90, shortage_qty: 90 }),
      need({ group_key: 'g3', product_id: 'p3', sale_order_id: 's3', pv_status: 'Rascunho', group_name: 'PALMILHA', needed_qty: 40, shortage_qty: 40 }),
      need({ group_key: 'g4', product_id: 'p4', sale_order_id: 's4', pv_status: 'Pendente', group_name: 'NAPA', needed_qty: 12, shortage_qty: 12 }),
      need({ group_key: 'g5', product_id: 'p5', sale_order_id: 's5', pv_status: 'Expedido', group_name: 'OVERLOCK', needed_qty: 8, shortage_qty: 8 }),
      need({ group_key: 'g6', product_id: 'p6', sale_order_id: 's6', pv_status: 'Cancelado', group_name: 'MEIA', needed_qty: 3, shortage_qty: 3 }),
    ];
    const groups = buildCompraPorTipo(rows);
    expect(groups.map((g) => g.groupName)).toEqual(['TIRA STRASS 6MM']);
    expect(groups[0].aComprarQty).toBe(5);
  });
});

describe('agrupamento por tipo', () => {
  it('soma cores do mesmo grupo e separa outro tipo', () => {
    const rows = [
      need({
        group_key: 'strass', product_id: 'cristal', sale_order_id: 'pv1',
        color: 'CRISTAL COM FUNDO BRANCO', needed_qty: 696, shortage_qty: 696, pv_number: 'PV-00268',
      }),
      need({
        group_key: 'strass', product_id: 'rosado', sale_order_id: 'pv2',
        color: 'ROSADO COM FUNDO ROSADO', product_name: 'Tira Strass rosado',
        needed_qty: 840, shortage_qty: 840, pv_number: 'PV-00269', needed_at: '2026-12-15',
      }),
      need({
        group_key: 'solado', group_name: 'SOLADO 01', product_id: 'solado', sale_order_id: 'pv3',
        product_name: '01', color: 'CARAMELO', unit: 'par',
        needed_qty: 120, shortage_qty: 120, needed_at: '2026-12-30',
      }),
    ];
    const groups = buildCompraPorTipo(rows);
    expect(groups.map((g) => g.groupName)).toEqual(['TIRA STRASS 6MM', 'SOLADO 01']);
    const strass = groups[0];
    expect(strass.colors).toHaveLength(2);
    expect(strass.neededQty).toBe(1536);
    expect(strass.aComprarQty).toBe(1536);
    expect(strass.unit).toBe('m');
    expect(groups[1].unit).toBe('par');
    expect(groups[1].aComprarQty).toBe(120);
  });

  it('OC aprovada cobre o saldo e rascunho não cobre', () => {
    const rows = [
      need({
        group_key: 'strass', product_id: 'cristal', sale_order_id: 'pv1',
        needed_qty: 100, shortage_qty: 100, stock_qty: 10,
      }),
      oc({
        product_id: 'cristal', purchase_order_id: 'oc-ap',
        po_number: 'OC-01509', po_status: 'approved', po_open_qty: 60,
        po_counts_as_cover: true, po_need_date: '2026-12-01',
      }),
      oc({
        product_id: 'cristal', purchase_order_id: 'oc-dr',
        po_number: 'OC-01999', po_status: 'draft', po_open_qty: 100,
        po_counts_as_cover: false, po_need_date: '2026-12-28',
      }),
    ];
    const [group] = buildCompraPorTipo(rows);
    expect(group.neededQty).toBe(100);
    expect(group.stockOnHand).toBe(10);
    expect(group.emOcQty).toBe(60);
    expect(group.emOcRascunhoQty).toBe(100);
    expect(group.aComprarQty).toBe(40);
    expect(group.ocs.map((o) => o.poNumber)).toEqual(['OC-01509', 'OC-01999']);
    expect(group.urgency).toBe('2026-12-11');
  });

  it('a data da demanda ordena o tipo; data antiga da OC não', () => {
    const rows = [
      need({
        group_key: 'napa', group_name: 'NAPA SOFT', product_id: 'napa', sale_order_id: 'pv-n',
        product_name: 'NAPA SOFT', color: 'OFF WHITE', needed_at: '2026-12-20',
        needed_qty: 30, shortage_qty: 30,
      }),
      need({
        group_key: 'solado', group_name: 'SOLADO 01', product_id: 'sol', sale_order_id: 'pv-s',
        product_name: '01', color: 'CARAMELO', unit: 'par', needed_at: '2026-12-18',
        needed_qty: 12, shortage_qty: 12,
      }),
      oc({
        group_key: 'napa', group_name: 'NAPA SOFT', product_id: 'napa', purchase_order_id: 'oc-n',
        po_number: 'OC-01001', po_open_qty: 5, po_need_date: '2026-11-02', po_counts_as_cover: true,
      }),
    ];
    const groups = buildCompraPorTipo(rows);
    expect(groups.map((g) => g.groupName)).toEqual(['SOLADO 01', 'NAPA SOFT']);
    expect(groups[0].urgency).toBe('2026-12-18');
    expect(groups[1].urgency).toBe('2026-12-20');
  });

  it('OC de tira zera o saldo da tira de casa e não cobre a napa do cabedal', () => {
    const rows = [
      need({
        origem: 'tira_interna', group_key: 'meia', group_name: 'Meia Cana 10mm',
        product_id: 'meia-glow', product_name: 'MEIA CANA GLOW', color: 'CHAMPAGNE',
        sale_order_id: 'pv-meia', needed_qty: 965, shortage_qty: 965, needed_at: '2026-12-11',
        base_product_id: 'glow', base_product_name: 'GLOW METALIC', base_group_name: 'GLOW METALIC',
        base_unit: 'm', base_shortage_qty: 18.56,
      }),
      need({
        origem: 'tira_interna', group_key: 'meia', group_name: 'Meia Cana 10mm',
        product_id: 'meia-soft', product_name: 'MEIA CANA SOFT', color: 'OFF WHITE',
        sale_order_id: 'pv-meia', needed_qty: 508, shortage_qty: 508, needed_at: '2026-12-11',
        base_product_id: 'soft', base_product_name: 'NAPA SOFT', base_group_name: 'NAPA SOFT',
        base_unit: 'm', base_shortage_qty: 9.77,
      }),
      need({
        origem: 'tira_interna', group_key: 'elastico', group_name: 'ELÁSTICO FORRADO 7MM',
        product_id: 'elastico', sale_order_id: 'pv-el', needed_at: '2026-12-04',
        base_product_id: 'glow', base_group_name: 'GLOW METALIC', base_unit: 'm',
        base_shortage_qty: 18.24, needed_qty: 547, shortage_qty: 547,
      }),
      need({
        origem: 'tira_interna', group_key: 'chata', group_name: 'TIRA CHATA 8MM',
        product_id: 'chata', sale_order_id: 'pv-ch', needed_at: '2026-12-11',
        base_product_id: 'soft', base_group_name: 'NAPA SOFT', base_unit: 'm',
        base_shortage_qty: 14.63, needed_qty: 635, shortage_qty: 635,
      }),
      need({
        origem: 'tira_interna', group_key: 'over', group_name: 'TIRA OVERLOCK 5MM',
        product_id: 'over', sale_order_id: 'pv-ov', needed_at: '2026-12-11',
        base_product_id: 'soft', base_group_name: 'NAPA SOFT', base_unit: 'm',
        base_shortage_qty: 16.48, needed_qty: 1042, shortage_qty: 1042,
      }),
      need({
        origem: 'material', group_key: 'soft', group_name: 'NAPA SOFT',
        product_id: 'soft', product_name: 'NAPA SOFT', color: 'OFF WHITE',
        sale_order_id: 'pv-250', pv_number: 'PV-00250', needed_at: '2026-11-23',
        needed_qty: 19.68, shortage_qty: 19.68,
      }),
      need({
        origem: 'material', group_key: 'soft', group_name: 'NAPA SOFT',
        product_id: 'soft-ros', product_name: 'NAPA SOFT', color: 'ROSADO',
        sale_order_id: 'pv-250', pv_number: 'PV-00250', needed_at: '2026-11-23',
        needed_qty: 12.05, shortage_qty: 12.05,
      }),
      oc({
        product_id: 'glow', purchase_order_id: 'oc-1510-glow', po_number: 'OC-01510',
        po_source_type: 'strap_demand', po_open_qty: 36.8, po_counts_as_cover: true,
        group_name: 'GLOW METALIC', po_need_date: '2026-08-19',
      }),
      oc({
        product_id: 'soft', purchase_order_id: 'oc-1510-soft', po_number: 'OC-01510',
        po_source_type: 'strap_demand', po_open_qty: 10, po_counts_as_cover: true,
        color: 'OFF WHITE', po_need_date: '2026-08-19',
      }),
      oc({
        product_id: 'soft', purchase_order_id: 'oc-1528', po_number: 'OC-01528',
        po_source_type: 'strap_demand', po_open_qty: 20, po_counts_as_cover: true,
        color: 'OFF WHITE', po_need_date: '2026-08-19',
      }),
      oc({
        product_id: 'soft', purchase_order_id: 'oc-1534', po_number: 'OC-01534',
        po_source_type: 'strap_demand', po_open_qty: 11.32, po_counts_as_cover: true,
        color: 'ROSADO', po_need_date: '2026-08-19',
      }),
      oc({
        product_id: 'glow', purchase_order_id: 'oc-1397', po_number: 'OC-01397',
        po_source_type: 'per_pv', po_open_qty: 161.9, po_counts_as_cover: true,
        group_name: 'GLOW METALIC', color: 'CHAMPAGNE', po_need_date: '2026-08-19',
      }),
      oc({
        product_id: 'soft', purchase_order_id: 'oc-pv-off', po_number: 'OC-01397',
        po_source_type: 'per_pv', po_open_qty: 7.38, po_counts_as_cover: true,
        color: 'OFF WHITE', po_need_date: '2026-08-19',
      }),
      oc({
        product_id: 'soft-ros', purchase_order_id: 'oc-pv-ros', po_number: 'OC-01397',
        po_source_type: 'per_pv', po_open_qty: 8.95, po_counts_as_cover: true,
        color: 'ROSADO', po_need_date: '2026-08-19',
      }),
    ];
    const groups = buildCompraPorTipo(rows);
    const saldo = (name: string) => groups.find((g) => g.groupName === name)?.aComprarQty;
    expect(saldo('Meia Cana 10mm')).toBeCloseTo(0);
    expect(saldo('ELÁSTICO FORRADO 7MM')).toBeCloseTo(0);
    expect(saldo('TIRA OVERLOCK 5MM')).toBeCloseTo(0);
    expect(saldo('TIRA CHATA 8MM')).toBeCloseTo(0);

    const napa = groups.find((g) => g.groupName === 'NAPA SOFT');
    const off = napa?.colors.find((c) => c.color === 'OFF WHITE');
    const ros = napa?.colors.find((c) => c.color === 'ROSADO');
    expect(off?.aComprarQty).toBeCloseTo(12.3);
    expect(ros?.aComprarQty).toBeCloseTo(3.1);
    expect(napa?.usos.find((fatia) => fatia.uso === 'Tiras')?.aComprarQty).toBeCloseTo(0);
    expect(napa?.ocs.filter((item) => item.uso === 'Tiras').map((item) => item.poNumber).sort())
      .toEqual(['OC-01510', 'OC-01528', 'OC-01534']);
    expect(napa?.ocs.filter((item) => item.poNumber === 'OC-01397').every((item) => item.uso !== 'Tiras')).toBe(true);
    expect(napa?.urgency).toBe('2026-11-23');

    const meia = groups.find((g) => g.groupName === 'Meia Cana 10mm');
    expect(meia?.ocs.map((o) => o.poNumber).sort()).toEqual(['OC-01510', 'OC-01510', 'OC-01528', 'OC-01534']);
    expect(meia?.ocs.some((o) => o.poNumber === 'OC-01397')).toBe(false);
  });

  it('tira interna compra a napa, não o metro bruto da tira', () => {
    const rows = [
      need({
        linha: 'necessidade', origem: 'tira_interna',
        group_key: 'meia', group_name: 'Meia Cana 10mm',
        product_id: 'meia-champagne', product_name: 'MEIA CANA 10 mm · GLOW METALIC · CHAMPAGNE',
        color: 'CHAMPAGNE', sale_order_id: 'pv1',
        needed_qty: 965.2, shortage_qty: 965.2,
        base_product_id: 'glow', base_product_name: 'GLOW METALIC', base_group_name: 'GLOW METALIC',
        base_unit: 'm', base_shortage_qty: 18.56,
      }),
      need({
        origem: 'material', group_key: 'glow', group_name: 'GLOW METALIC',
        product_id: 'glow', product_name: 'GLOW METALIC', color: 'CHAMPAGNE',
        sale_order_id: 'pv1', needed_qty: 163, shortage_qty: 163, needed_at: '2026-12-20',
      }),
    ];
    const groups = buildCompraPorTipo(rows);
    const meia = groups.find((g) => g.groupName === 'Meia Cana 10mm');
    const glow = groups.find((g) => g.groupName === 'GLOW METALIC');
    expect(meia?.modo).toBe('tira_interna');
    expect(meia?.neededQty).toBeCloseTo(965.2);
    expect(meia?.aComprarQty).toBeCloseTo(18.56);
    expect(meia?.compraInclusa).toBe(true);
    expect(meia?.baseLabel).toBe('GLOW METALIC');
    expect(meia?.buyUnit).toBe('m');
    expect(glow?.usos.find((fatia) => fatia.uso === 'Tiras')?.neededQty).toBeCloseTo(18.56);
    expect(glow?.aComprarQty).toBeCloseTo(181.56);
    expect(glow?.modo).toBe('compra');
  });

  it('busca por cor fica só naquela variante e busca por tipo traz o grupo', () => {
    const rows = [
      need({
        group_key: 'strass', product_id: 'cristal', sale_order_id: 'pv1',
        color: 'CRISTAL COM FUNDO BRANCO', needed_qty: 696, shortage_qty: 696,
      }),
      need({
        group_key: 'strass', product_id: 'rosado', sale_order_id: 'pv2',
        color: 'ROSADO COM FUNDO ROSADO', product_name: 'Tira rosado',
        needed_qty: 840, shortage_qty: 840,
      }),
    ];
    const porCor = buildCompraPorTipo(rows, 'rosado');
    expect(porCor).toHaveLength(1);
    expect(porCor[0].colors.map((c) => c.color)).toEqual(['ROSADO COM FUNDO ROSADO']);
    expect(porCor[0].aComprarQty).toBe(840);

    const porTipo = buildCompraPorTipo(rows, 'strass');
    expect(porTipo[0].colors).toHaveLength(2);
    expect(porTipo[0].aComprarQty).toBe(1536);
  });

  it('Em Produção entra junto com Aprovado no mesmo tipo', () => {
    const rows = [
      need({
        group_key: 'over', group_name: 'TIRA OVERLOCK 5MM', product_id: 'ov',
        sale_order_id: 'pv-a', pv_status: 'Aprovado', needed_qty: 4, shortage_qty: 4,
        needed_at: '2026-12-10',
      }),
      need({
        group_key: 'over', group_name: 'TIRA OVERLOCK 5MM', product_id: 'ov',
        sale_order_id: 'pv-b', pv_status: 'Em Produção', pv_number: 'PV-00250',
        needed_qty: 6, shortage_qty: 2, stock_qty: 4, needed_at: '2026-11-19',
      }),
    ];
    const [group] = buildCompraPorTipo(rows);
    expect(group.neededQty).toBe(10);
    expect(group.stockCoverQty).toBe(4);
    expect(group.aComprarQty).toBe(6);
    expect(group.colors[0].pvs.map((p) => p.pvStatus)).toEqual(['Em Produção', 'Aprovado']);
    expect(group.urgency).toBe('2026-11-19');
  });

  it('tira pronta continua descontando a OC strap_demand do próprio item', () => {
    const rows = [
      need({
        origem: 'tira_pronta', group_key: 'strass', group_name: 'TIRA STRASS 6MM',
        product_id: 'cristal', sale_order_id: 'pv1', color: 'CRISTAL COM FUNDO BRANCO',
        needed_qty: 7384.8, shortage_qty: 7384.8,
      }),
      oc({
        product_id: 'cristal', purchase_order_id: 'oc-1509', po_number: 'OC-01509',
        po_source_type: 'strap_demand', po_open_qty: 6185, po_counts_as_cover: true,
      }),
      oc({
        product_id: 'cristal', purchase_order_id: 'oc-1442', po_number: 'OC-01442',
        po_source_type: 'strap_demand', po_open_qty: 1200, po_counts_as_cover: true,
      }),
    ];
    const [group] = buildCompraPorTipo(rows);
    expect(group.neededQty).toBeCloseTo(7384.8);
    expect(group.emOcQty).toBe(7385);
    expect(group.aComprarQty).toBeCloseTo(0);
  });
});
