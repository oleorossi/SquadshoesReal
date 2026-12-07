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
  it('Forração Palmilha conta como Forração', () => {
    expect(classificarComponente('Forração Palmilha')).toEqual({ uso: 'Forração', detalhe: 'Forração Palmilha' });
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
      oc({ product_id: 'soft', purchase_order_id: 'oc1', po_open_qty: 180.707, po_pv_ids: ['pv1'] }),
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
    expect(group.usos.find((fatia) => fatia.detalhe === 'Forração')?.neededQty).toBeCloseTo(196.117 * 0.1);
    expect(group.usos.find((fatia) => fatia.uso === 'Tiras')).toBeUndefined();
  });

  it('filtro de Cabedal recalcula e Todos volta ao total', () => {
    const rows = [
      need({ group_key: 'napa', product_id: 'soft', sale_order_id: 'pv1', needed_qty: 100, shortage_qty: 100 }),
      oc({ product_id: 'soft', purchase_order_id: 'oc1', po_open_qty: 40, po_pv_ids: ['pv1'] }),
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

  it('Napa Soft real: Forração Palmilha mais tiras cobertas, a comprar segue 15,411', () => {
    const rows = [
      need({
        group_key: 'napa', product_id: 'soft-off', sale_order_id: 'pv-off',
        color: 'OFF WHITE', needed_qty: 153.007, shortage_qty: 153.007,
      }),
      need({
        group_key: 'napa', product_id: 'soft-ros', sale_order_id: 'pv-ros',
        color: 'ROSADO', needed_qty: 43.11, shortage_qty: 43.11, stock_qty: 40,
      }),
      need({
        origem: 'tira_interna', group_key: 'meia', group_name: 'Meia Cana 10mm',
        product_id: 'meia', sale_order_id: 'pv-tira',
        base_product_id: 'soft-off', base_group_name: 'NAPA SOFT', base_unit: 'm',
        base_shortage_qty: 29.555, needed_qty: 1789, shortage_qty: 1789,
      }),
      need({
        origem: 'tira_interna', group_key: 'over', group_name: 'TIRA OVERLOCK 5MM',
        product_id: 'over', sale_order_id: 'pv-tira-ros',
        base_product_id: 'soft-ros', base_group_name: 'NAPA SOFT', base_unit: 'm',
        base_shortage_qty: 11.321, needed_qty: 784, shortage_qty: 784,
      }),
      oc({ product_id: 'soft-off', purchase_order_id: 'oc-forro', po_open_qty: 140.707, po_source_type: 'per_pv', po_pv_ids: ['pv-off'] }),
      oc({ product_id: 'soft-ros', purchase_order_id: 'oc-forro-ros', po_number: 'OC-01400', po_open_qty: 40, po_source_type: 'per_pv', po_pv_ids: ['pv-ros'] }),
      oc({ product_id: 'soft-off', purchase_order_id: 'oc-1510', po_number: 'OC-01510', po_source_type: 'strap_demand', po_open_qty: 10 }),
      oc({ product_id: 'soft-off', purchase_order_id: 'oc-1528', po_number: 'OC-01528', po_source_type: 'strap_demand', po_open_qty: 20 }),
      oc({ product_id: 'soft-ros', purchase_order_id: 'oc-1534', po_number: 'OC-01534', po_source_type: 'strap_demand', po_open_qty: 11.32 }),
    ];
    const pesos: CompraComponentePeso[] = [
      { saleOrderId: 'pv-off', productId: 'soft-off', component: 'Forração Palmilha', peso: 153.007 },
      { saleOrderId: 'pv-ros', productId: 'soft-ros', component: 'Forração Palmilha', peso: 43.11 },
    ];
    const napa = buildCompraPorTipo(rows, '', pesos).find((grupo) => grupo.groupName === 'NAPA SOFT');
    const soma = somarFatias(napa?.usos ?? []);
    const uso = (nome: string) => napa?.usos.filter((fatia) => fatia.uso === nome).reduce((sum, fatia) => sum + fatia.neededQty, 0);
    expect(uso('Forração')).toBeCloseTo(196.117);
    expect(uso('Tiras')).toBeCloseTo(40.876);
    expect(uso('Cabedal') ?? 0).toBe(0);
    expect(napa?.aComprarQty).toBeCloseTo(15.411);
    expect(napa?.usos.filter((fatia) => fatia.uso === 'Tiras').reduce((sum, fatia) => sum + fatia.aComprarQty, 0)).toBeCloseTo(0);
    expect(soma.neededQty).toBeCloseTo(napa?.neededQty ?? 0);
    expect(soma.emOcQty).toBeCloseTo(napa?.emOcQty ?? 0);
    expect(soma.aComprarQty).toBeCloseTo(napa?.aComprarQty ?? 0);
    expect(napa?.tirasQty).toBeCloseTo(40.876);
  });

  it('excesso de OC fica no uso e a soma de Em OC fecha com o topo', () => {
    const rows = [
      need({
        group_key: 'solado', group_name: 'SOLADO 01', product_id: 'sol',
        sale_order_id: 'pv1', color: 'CARAMELO', unit: 'par',
        needed_qty: 7080, shortage_qty: 7080,
      }),
      oc({
        group_key: 'solado', group_name: 'SOLADO 01', product_id: 'sol',
        purchase_order_id: 'oc-sol', po_number: 'OC-01400', po_open_qty: 9240,
        unit: 'par', po_source_type: 'per_pv', po_pv_ids: ['pv1'],
      }),
    ];
    const [group] = buildCompraPorTipo(rows, '', [
      { saleOrderId: 'pv1', productId: 'sol', component: 'Solado', peso: 7080 },
    ]);
    const soma = somarFatias(group.usos);
    expect(group.emOcQty).toBeCloseTo(9240);
    expect(soma.emOcQty).toBeCloseTo(9240);
    expect(group.aComprarQty).toBeCloseTo(0);
    expect(group.usos[0].uso).toBe('Outros');
    expect(group.usos[0].emOcQty).toBeCloseTo(9240);
    expect(group.usos[0].emOcQty - group.usos[0].neededQty).toBeCloseTo(2160);
  });

  it('OC per_pv de PVs com usos diferentes não cai inteira em Sem classificação', () => {
    const rows = [
      need({ group_key: 'napa', product_id: 'soft', sale_order_id: 'pv-a', needed_qty: 10, shortage_qty: 10 }),
      need({ group_key: 'napa', product_id: 'soft', sale_order_id: 'pv-b', needed_qty: 30, shortage_qty: 30 }),
      oc({
        product_id: 'soft', purchase_order_id: 'oc-misto', po_open_qty: 40,
        po_source_type: 'per_pv', po_pv_ids: ['pv-a', 'pv-b'],
      }),
    ];
    const [group] = buildCompraPorTipo(rows, '', [
      { saleOrderId: 'pv-a', productId: 'soft', component: 'Cabedal', peso: 10 },
      { saleOrderId: 'pv-b', productId: 'soft', component: 'Forração', peso: 30 },
    ]);
    expect(group.ocs.map((item) => item.uso).sort()).toEqual(['Cabedal', 'Forração']);
    expect(group.ocs.find((item) => item.uso === 'Cabedal')?.openQty).toBeCloseTo(10);
    expect(group.ocs.find((item) => item.uso === 'Forração')?.openQty).toBeCloseTo(30);
    expect(somarFatias(group.usos).emOcQty).toBeCloseTo(group.emOcQty);
  });

  it('OC de PV sem linha atual cobre o único uso não-tira e não sobe o a comprar', () => {
    const rows = [
      need({
        group_key: 'glow', group_name: 'GLOW METALIC', product_id: 'glow',
        sale_order_id: 'pv-glow', needed_qty: 15.456, shortage_qty: 15.456,
      }),
      oc({
        group_key: 'glow', group_name: 'GLOW METALIC', product_id: 'glow',
        purchase_order_id: 'oc-1325', po_number: 'OC-01325', po_open_qty: 15.456,
        po_source_type: 'per_pv', po_pv_ids: ['pv-00250'],
      }),
      need({
        group_key: 'cola', group_name: 'COLA FORTE', product_id: 'cola',
        sale_order_id: 'pv-cola', needed_qty: 10.26, shortage_qty: 10.26, unit: 'kg',
      }),
      oc({
        group_key: 'cola', group_name: 'COLA FORTE', product_id: 'cola',
        purchase_order_id: 'oc-1328', po_number: 'OC-01328', po_open_qty: 10.26,
        po_source_type: 'per_pv', po_pv_ids: ['pv-00255'], unit: 'kg',
      }),
    ];
    const groups = buildCompraPorTipo(rows, '', [
      { saleOrderId: 'pv-glow', productId: 'glow', component: 'Forração Palmilha', peso: 15.456 },
      { saleOrderId: 'pv-cola', productId: 'cola', component: 'Item padrão (solado)', peso: 10.26 },
    ]);
    const glow = groups.find((grupo) => grupo.groupName === 'GLOW METALIC');
    const cola = groups.find((grupo) => grupo.groupName === 'COLA FORTE');
    expect(glow?.aComprarQty).toBeCloseTo(0);
    expect(glow?.ocs[0]?.uso).toBe('Forração');
    expect(cola?.aComprarQty).toBeCloseTo(0);
    expect(cola?.ocs[0]?.uso).toBe('Outros');
  });

  it('OC de PV sem linha reparte entre os usos não-tira na proporção da falta', () => {
    const rows = [
      need({ group_key: 'napa', product_id: 'soft', sale_order_id: 'pv-cab', needed_qty: 10, shortage_qty: 10 }),
      need({ group_key: 'napa', product_id: 'soft', sale_order_id: 'pv-for', needed_qty: 30, shortage_qty: 30 }),
      oc({ product_id: 'soft', purchase_order_id: 'oc-solta', po_open_qty: 20, po_source_type: 'per_pv', po_pv_ids: ['pv-faturado'] }),
    ];
    const [group] = buildCompraPorTipo(rows, '', [
      { saleOrderId: 'pv-cab', productId: 'soft', component: 'Cabedal', peso: 10 },
      { saleOrderId: 'pv-for', productId: 'soft', component: 'Forração', peso: 30 },
    ]);
    expect(group.ocs.find((item) => item.uso === 'Cabedal')?.openQty).toBeCloseTo(5);
    expect(group.ocs.find((item) => item.uso === 'Forração')?.openQty).toBeCloseTo(15);
    expect(group.aComprarQty).toBeCloseTo(20);
    expect(group.ocs.some((item) => item.uso === 'Sem classificação')).toBe(false);
  });

  it('não regressão: a comprar do grupo é a falta menos toda OC não-tira, mais a falta de tira menos a OC de tira', () => {
    const rows = [
      need({ group_key: 'glow', group_name: 'GLOW METALIC', product_id: 'glow', sale_order_id: 'pv-g', needed_qty: 100, shortage_qty: 100 }),
      oc({ group_key: 'glow', group_name: 'GLOW METALIC', product_id: 'glow', purchase_order_id: 'oc-g', po_open_qty: 100, po_pv_ids: ['pv-fantasma'] }),
      need({ group_key: 'napa', group_name: 'NAPA SOFT', product_id: 'soft', sale_order_id: 'pv-n', needed_qty: 50, shortage_qty: 50 }),
      need({
        origem: 'tira_interna', group_key: 'meia', group_name: 'Meia Cana 10mm', product_id: 'meia',
        sale_order_id: 'pv-t', base_product_id: 'soft', base_group_name: 'NAPA SOFT', base_unit: 'm',
        base_shortage_qty: 12, needed_qty: 400, shortage_qty: 400,
      }),
      oc({ group_key: 'napa', group_name: 'NAPA SOFT', product_id: 'soft', purchase_order_id: 'oc-n', po_open_qty: 40, po_pv_ids: ['pv-antigo'] }),
      oc({ group_key: 'napa', group_name: 'NAPA SOFT', product_id: 'soft', purchase_order_id: 'oc-t', po_number: 'OC-01510', po_source_type: 'strap_demand', po_open_qty: 12 }),
    ];
    const groups = buildCompraPorTipo(rows, '', [
      { saleOrderId: 'pv-g', productId: 'glow', component: 'Forração Palmilha', peso: 100 },
      { saleOrderId: 'pv-n', productId: 'soft', component: 'Forração Palmilha', peso: 50 },
    ]);
    const publicado = (nome: string, faltaMaterial: number, ocMaterial: number, faltaTira: number, ocTira: number) => {
      const grupo = groups.find((item) => item.groupName === nome);
      expect(grupo?.aComprarQty).toBeCloseTo(Math.max(0, faltaMaterial - ocMaterial) + Math.max(0, faltaTira - ocTira));
    };
    publicado('GLOW METALIC', 100, 100, 0, 0);
    publicado('NAPA SOFT', 50, 40, 12, 12);
  });

  it('filtro de pedidos fica só no uso e a chave não repete o PV', () => {
    const rows = [
      need({ group_key: 'napa', product_id: 'soft', sale_order_id: 'pv-250', color: 'OFF WHITE', needed_qty: 20, shortage_qty: 20 }),
      need({
        origem: 'tira_interna', group_key: 'meia', group_name: 'Meia Cana 10mm', product_id: 'meia',
        sale_order_id: 'pv-250', color: 'OFF WHITE', base_product_id: 'soft', base_group_name: 'NAPA SOFT',
        base_unit: 'm', base_shortage_qty: 8, needed_qty: 200, shortage_qty: 200,
      }),
    ];
    const napa = buildCompraPorTipo(rows, '', [
      { saleOrderId: 'pv-250', productId: 'soft', component: 'Forração Palmilha', peso: 20 },
    ]).find((grupo) => grupo.groupName === 'NAPA SOFT');
    const tiras = filtrarGrupoPorUso(napa!, 'Tiras');
    const forracao = filtrarGrupoPorUso(napa!, 'Forração');
    expect(tiras.colors.flatMap((cor) => cor.pvs).map((pv) => pv.uso)).toEqual(['Tiras']);
    expect(forracao.colors.flatMap((cor) => cor.pvs).map((pv) => pv.uso)).toEqual(['Forração']);
    const chaves = napa!.colors.flatMap((cor) => cor.pvs.map((pv) => `${pv.saleOrderId}|${pv.uso}|${cor.color ?? ''}`));
    expect(new Set(chaves).size).toBe(chaves.length);
  });

  it('cabedal só quando a ficha diz Cabedal', () => {
    const rows = [
      need({
        group_key: 'glow', group_name: 'GLOW METALIC + MASSABOX', product_id: 'mass',
        sale_order_id: 'pv-265', pv_number: 'PV-00265', needed_qty: 8.4, shortage_qty: 8.4,
      }),
    ];
    const [group] = buildCompraPorTipo(rows, '', [
      { saleOrderId: 'pv-265', productId: 'mass', component: 'Cabedal', peso: 8.4 },
    ]);
    expect(group.usos.map((fatia) => fatia.uso)).toEqual(['Cabedal']);
    expect(group.usos[0].neededQty).toBeCloseTo(8.4);
  });
});
