import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildFilterOptions, buildPurchaseItemLines, filterLines, filtersFromParams, formatQty, groupLines,
  normalizeUnit, paramsFromFilters, summarizeLines, EMPTY_FILTERS,
  type RawPurchaseItemRow,
} from '@/lib/purchaseItemLines';
import {
  XLSX_MONEY_FORMAT, buildCsvRows, buildExportModel, buildXlsxBytes, flatRows,
} from '@/lib/purchaseItemLinesExport';

const read = (p: string) => readFileSync(resolve(p), 'utf8');

type Over = Partial<RawPurchaseItemRow> & { po?: Partial<RawPurchaseItemRow['purchase_orders']> };
let seq = 0;
function row(o: Over = {}): RawPurchaseItemRow {
  seq += 1;
  const { po, ...rest } = o;
  return {
    id: `i${seq}`, purchase_order_id: 'oc1', quantity: 10, unit: 'm', unit_price: 2, color: 'OFF WHITE', grade: null,
    products: { name: 'EVA 3MM', sku: 'EVA01', category: 'Palmilha', color: '' },
    purchase_orders: {
      id: 'oc1', order_number: 'OC-1', status: 'approved', supplier_id: 's1', supplier_name: 'Magma',
      source_type: 'per_pv', source_pv_ids: ['pv268'], notes: null, created_at: '2026-12-03T05:49:02-03:00', ...po,
    },
    ...rest,
  };
}
const pvs = [
  { id: 'pv268', order_number: 'PV-00268', status: 'Aprovado' },
  { id: 'pv255', order_number: 'PV-00255', status: 'Aprovado' },
];

describe('Itens de compra — normalização e unidades', () => {
  it('cm vira metros sem mudar o total; unidade de compra da OC é respeitada', () => {
    const cm = normalizeUnit(21600, 'cm', 0.01);
    expect(cm.unit).toBe('m');
    expect(cm.qty).toBeCloseTo(216, 6);
    expect(cm.qty * cm.unitPrice).toBeCloseTo(21600 * 0.01, 6);
    expect(normalizeUnit(216, 'm', 1)).toEqual({ qty: 216, unit: 'm', unitPrice: 1 });
    expect(normalizeUnit(5880, 'par', 1.9).unit).toBe('par');
    expect(normalizeUnit(2100, 'g', 0.005).unit).toBe('kg');
  });

  it('formata quantidade em pt-BR (un/par inteiros, m/kg com 2 casas)', () => {
    expect(formatQty(163.2973, 'm')).toBe('163,30');
    expect(formatQty(5880, 'par')).toBe('5.880');
    expect(formatQty(840, 'un')).toBe('840');
    expect(formatQty(35.28, 'kg')).toBe('35,28');
  });

  it('exclui OC cancelada e calcula total = quantidade × preço', () => {
    const lines = buildPurchaseItemLines([
      row({ quantity: 106.04, unit_price: 9 }),
      row({ po: { status: 'cancelled' } }),
    ], pvs);
    expect(lines).toHaveLength(1);
    expect(lines[0].total).toBeCloseTo(954.36, 2);
    expect(lines[0].pvLabels).toEqual(['PV-00268']);
  });
});

describe('Itens de compra — classificação, filtros e grupos', () => {
  const rows: RawPurchaseItemRow[] = [
    row({ quantity: 120, unit_price: 17.34, color: 'OFF WHITE', products: { name: 'NAPA SOFT', sku: 'N1', category: 'Forração da Palmilha', color: 'OFF WHITE' }, po: { id: 'a', order_number: 'OC-A', supplier_name: 'SOARES' } }),
    row({ quantity: 15.456, unit_price: 19.9, color: 'CHAMPAGNE', products: { name: 'GLOW METALIC', sku: 'G1', category: 'Forração da Palmilha', color: 'CHAMPAGNE' }, po: { id: 'b', order_number: 'OC-B', supplier_name: 'SOARES', notes: 'Pedido de tiras. PV-00255', source_pv_ids: ['pv255'] } }),
    row({ quantity: 840, unit: 'un', unit_price: 0.27, color: null, products: { name: 'Fivela 12mm', sku: 'F1', category: 'Componente', color: '' }, po: { id: 'c', order_number: 'OC-C', status: 'draft', supplier_id: null, supplier_name: 'A definir' } }),
    row({ quantity: 11.32, unit_price: 0, color: null, products: { name: 'NAPA SOFT', sku: 'N1', category: 'Forração da Palmilha', color: '' }, po: { id: 'd', order_number: 'OC-D', status: 'pending', source_type: 'strap_demand', source_pv_ids: [] } }),
    row({ quantity: 5880, unit: 'par', unit_price: 1.9, color: 'CARAMELO', products: { name: '01', sku: 'SL', category: 'Solado', color: 'CARAMELO' }, po: { id: 'e', order_number: 'OC-E', supplier_name: 'SOLADOS DO RICARDO' } }),
    row({ quantity: 10, po: { id: 'f', order_number: 'OC-F', status: 'received' } }),
    row({ quantity: 5, po: { id: 'g', order_number: 'OC-G', source_pv_ids: ['pv268', 'pv255'], supplier_name: 'Magma' } }),
  ];
  const lines = buildPurchaseItemLines(rows, pvs);

  it('tira = notas "Pedido de tiras" ou strap_demand; demais por categoria', () => {
    const byOc = Object.fromEntries(lines.map((l) => [l.ocNumber, l]));
    expect(byOc['OC-B'].tipo).toBe('Tira');
    expect(byOc['OC-D'].tipo).toBe('Tira');
    expect(byOc['OC-A'].tipo).toBe('Forração');
    expect(byOc['OC-C'].tipo).toBe('Componente');
    expect(byOc['OC-E'].tipo).toBe('Solado');
    expect(byOc['OC-C'].supplier).toBe('A definir');
    expect(byOc['OC-C'].color).toBe('Sem cor');
    expect(byOc['OC-G'].shared).toBe(true);
  });

  it('padrão: sem tira de demanda automática e sem recebidas', () => {
    const vis = filterLines(lines, EMPTY_FILTERS);
    expect(vis.map((l) => l.ocNumber)).not.toContain('OC-D');
    expect(vis.map((l) => l.ocNumber)).not.toContain('OC-F');
  });

  it('filtro Tipo = Tira inclui a tira de demanda automática', () => {
    const tira = filterLines(lines, { ...EMPTY_FILTERS, tipos: ['Tira'] });
    expect(tira.map((l) => l.ocNumber).sort()).toEqual(['OC-B', 'OC-D']);
  });

  it('filtros combinam (pedido + cor + fornecedor + status + busca)', () => {
    expect(filterLines(lines, { ...EMPTY_FILTERS, pvs: ['PV-00268'] }).map((l) => l.ocNumber).sort())
      .toEqual(['OC-A', 'OC-C', 'OC-E', 'OC-G']);
    expect(filterLines(lines, { ...EMPTY_FILTERS, pvs: ['PV-00268'], cores: ['OFF WHITE'] }).map((l) => l.ocNumber).sort())
      .toEqual(['OC-A', 'OC-G']);
    expect(filterLines(lines, { ...EMPTY_FILTERS, fornecedores: ['A definir'], status: ['draft'] }).map((l) => l.ocNumber))
      .toEqual(['OC-C']);
    expect(filterLines(lines, { ...EMPTY_FILTERS, status: ['received'] }).map((l) => l.ocNumber)).toEqual(['OC-F']);
    expect(filterLines(lines, { ...EMPTY_FILTERS, pvs: ['Sem pedido'], tipos: ['Tira'] }).map((l) => l.ocNumber)).toEqual(['OC-D']);
    expect(filterLines(lines, { ...EMPTY_FILTERS, q: 'glow champagne' }).map((l) => l.ocNumber)).toEqual(['OC-B']);
  });

  it('agrupa e soma subtotais; total geral = soma das linhas', () => {
    const vis = filterLines(lines, { ...EMPTY_FILTERS, pvs: ['PV-00268'] });
    const byForn = groupLines(vis, 'fornecedor');
    expect(byForn.map((g) => g.label)).toEqual(['Magma', 'SOARES', 'SOLADOS DO RICARDO', 'A definir']);
    const sum = summarizeLines(vis);
    expect(byForn.reduce((s, g) => s + g.total, 0)).toBeCloseTo(sum.total, 6);
    expect(sum.qtyByUnit.find((q) => q.unit === 'par')?.qty).toBe(5880);
    expect(groupLines(vis, 'cor').map((g) => g.label)).toContain('Sem cor');
    expect(groupLines(vis, 'lista')).toHaveLength(1);
  });

  it('opções de filtro trazem contagem e pedido ordenado do mais novo ao mais antigo', () => {
    const o = buildFilterOptions(lines);
    expect(o.pvs.map((x) => x.value)).toEqual(['PV-00268', 'PV-00255', 'Sem pedido']);
    expect(o.tipos.map((x) => x.value)[0]).toBe('Tira');
    expect(o.fornecedores.at(-1)?.value).toBe('A definir');
  });

  it('URL ↔ filtros: PV único abre agrupado por fornecedor', () => {
    const p = paramsFromFilters({ ...EMPTY_FILTERS, pvs: ['PV-00268'], cores: ['OFF WHITE', 'CHAMPAGNE'] }, 'fornecedor');
    const back = filtersFromParams(new URLSearchParams(p.toString()));
    expect(back.filters.pvs).toEqual(['PV-00268']);
    expect(back.filters.cores).toEqual(['OFF WHITE', 'CHAMPAGNE']);
    expect(filtersFromParams(new URLSearchParams('pv=PV-00268')).groupBy).toBe('fornecedor');
    expect(filtersFromParams(new URLSearchParams('')).groupBy).toBe('pedido');
  });
});

describe('Itens de compra — arquivo exportado', () => {
  const lines = buildPurchaseItemLines([
    row({ quantity: 106.04, unit_price: 9, color: 'OFF WHITE' }),
    row({ quantity: 35.28, unit: 'kg', unit_price: 5.3733333333, color: null, products: { name: 'COLA ADESIVO HOTMELT', sku: 'C1', category: 'Componente', color: '' }, po: { id: 'q', order_number: 'OC-Q', supplier_name: 'QUIMICOLLA' } }),
  ], pvs);
  const model = buildExportModel(lines, { ...EMPTY_FILTERS, pvs: ['PV-00268'] }, 'fornecedor', new Date('2026-12-04T07:00:00Z'));

  it('nome do arquivo e cabeçalho refletem o filtro; total com 2 casas', () => {
    expect(model.filenameBase).toBe('itens_compra_PV_00268_2026-12-04');
    expect(model.subtitle).toContain('Pedido: PV-00268');
    expect(flatRows(model)).toHaveLength(2);
    const csv = buildCsvRows(model);
    expect(csv.rows.at(-1)?.[0]).toBe('TOTAL');
    expect(csv.rows.at(-1)?.[11]).toMatch(/^\d{1,3}(\.\d{3})*,\d{2}$/);
  });

  it('xlsx Mac-safe: moeda "R$"#,##0.00, sem R$ solto, aba ASCII', async () => {
    expect(XLSX_MONEY_FORMAT).toBe('"R$"#,##0.00');
    const bytes = await buildXlsxBytes(model);
    expect(bytes[0]).toBe(0x50); expect(bytes[1]).toBe(0x4b); // zip "PK"
    const XLSX = await import('xlsx');
    const wb = XLSX.read(bytes, { type: 'array', cellStyles: true });
    expect(wb.SheetNames).toEqual(['Itens de compra']);
    const ws = wb.Sheets['Itens de compra'];
    const tot = ws['L6'];
    expect(tot.t).toBe('n');
    expect(tot.z).toBe('"R$"#,##0.00');
  });
});

describe('Itens de compra — fiação', () => {
  it('rota, menu e acesso registrados; só leitura (sem escrita)', () => {
    // Menu único (05/12/2026): Itens virou aba de Ordens de compra; a rota
    // antiga redireciona com os filtros.
    expect(read('src/App.tsx')).toContain('<LegacyRouteRedirect to="/purchase-orders/per-pv?aba=itens" />');
    expect(read('src/data/navigation.ts')).toContain("'/purchase-orders/per-pv?aba=itens'");
    expect(read('src/hooks/useAccessControl.ts')).toContain("'/purchase-orders/itens': 'financeiro'");
    expect(read('src/hooks/usePurchaseItemLines.ts')).not.toMatch(/\.(insert|update|upsert|delete)\(/);
    const perPv = read('src/pages/PurchaseOrdersPerPv.tsx');
    expect(perPv).toContain('/purchase-orders/per-pv?aba=itens&pv=');
  });

  it('exporta com formatMoney/2 casas e xlsx sem formato R$ solto', () => {
    const src = read('src/lib/purchaseItemLinesExport.ts');
    expect(src).not.toContain("'R$ #,##0.00'");
    expect(src).toContain('"R$"#,##0.00');
  });
});
