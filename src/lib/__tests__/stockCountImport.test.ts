import { describe, it, expect } from 'vitest';
import {
  parseCountNumber, parseCountSheet, buildCountPreview, previewToDrafts, planMovement,
  type CountCatalogItem,
} from '@/lib/stockCountImport';

const HEADER = ['Família', 'SKU', 'Descrição', 'Cor', 'Unidade', 'Local', 'Saldo no sistema', 'Contado', 'Diferença', 'Preço unit.', 'Valor da diferença', 'Classe', 'Observação', 'ID (não alterar)'];
const row = (sku: string, sys: number, contado: unknown, id: string) =>
  ['FAM', sku, 'desc', null, 'm', null, sys, contado, '=H-G', 1, '', null, null, id];

const cat = (over: Partial<CountCatalogItem> & { id: string }): CountCatalogItem => ({
  sku: null, name: 'X', color: null, unit: 'm', quantity: 0, reserved_stock: 0, unit_price: 10, graded: false, ...over,
});

describe('parseCountNumber', () => {
  it('lê formatos pt-BR e en', () => {
    expect(parseCountNumber('1.234,5')).toBe(1234.5);
    expect(parseCountNumber('12.5')).toBe(12.5);
    expect(parseCountNumber(7)).toBe(7);
    expect(parseCountNumber('')).toBeNull();
    expect(parseCountNumber(null)).toBeNull();
    expect(Number.isNaN(parseCountNumber('abc') as number)).toBe(true);
  });
});

describe('parseCountSheet', () => {
  it('acha o cabeçalho e lê ID, SKU, contado e saldo da planilha', () => {
    const e = parseCountSheet([HEADER, row('A1', 10, 8, 'id-a'), row('B1', 5, '', 'id-b'), [null, null]]);
    expect(e).toHaveLength(2);
    expect(e[0]).toMatchObject({ line: 2, id: 'id-a', sku: 'A1', counted: 8, sheetSystemQty: 10 });
    expect(e[1].counted).toBeNull();
  });
  it('recusa planilha sem coluna Contado', () => {
    expect(() => parseCountSheet([['SKU', 'Qtd']])).toThrow(/Contado/);
  });
});

describe('buildCountPreview', () => {
  const catalog = [
    cat({ id: 'id-a', sku: 'A1', quantity: 10, unit_price: 17.34 }),
    cat({ id: 'id-b', sku: 'B1', quantity: 5 }),
    cat({ id: 'id-c', sku: 'C1', quantity: 3, unit: 'un' }),
    cat({ id: 'id-s', sku: 'S1', quantity: 40, unit: 'par', graded: true }),
    cat({ id: 'id-r', sku: 'R1', quantity: 100, reserved_stock: 80 }),
  ];
  it('gera diferenças, ignora brancos e iguais, e explica o que pulou', () => {
    const entries = parseCountSheet([
      HEADER,
      row('A1', 10, 4, 'id-a'),        // baixa 6
      row('B1', 4, 5, 'id-b'),         // igual ao saldo atual (mas planilha tinha 4)
      row('C1', 3, 2.5, 'id-c'),       // fracionado em "un"
      row('S1', 40, 30, 'id-s'),       // solado com grade
      row('ZZ', 0, 1, 'id-zz'),        // não existe
      row('R1', 100, 50, 'id-r'),      // fica abaixo da reserva
      row('A1', 10, 9, 'id-a'),        // duplicado
      row('B1', 5, '', 'id-b'),        // branco
    ]);
    const p = buildCountPreview(entries, catalog);
    expect(p.rows.map((r) => r.product.id)).toEqual(['id-r', 'id-a']);
    expect(p.rows[1]).toMatchObject({ current: 10, counted: 4, delta: -6, value: -104.04, changedSinceSheet: false });
    expect(p.rows[0].belowReserved).toBe(true);
    expect(p.unchanged).toBe(1);
    expect(p.blank).toBe(1);
    expect(p.skipped.map((s) => s.reason)).toEqual(['fracionado', 'grade', 'nao_encontrado', 'duplicado']);
    expect(p.totals).toEqual({ entradas: 0, baixas: 2, valorEntradas: 0, valorBaixas: -604.04 });
    expect(previewToDrafts(p)).toEqual({ 'id-r': '50', 'id-a': '4' });
  });
  it('marca quando o saldo mudou depois da planilha ser gerada e casa por SKU sem ID', () => {
    const p = buildCountPreview(
      [{ line: 2, id: null, sku: 'a1', counted: 12, rawCounted: '12', sheetSystemQty: 8 }],
      catalog,
    );
    expect(p.rows[0]).toMatchObject({ delta: 2, changedSinceSheet: true });
  });
});

describe('planMovement', () => {
  const base = { current: 100, reserved: 30, unit: 'm', detail: '' };
  it('entrada soma, saída subtrai e ajuste grava o contado', () => {
    expect(planMovement({ ...base, kind: 'entrada', qty: 5, reasonKey: 'sobra_producao' })).toMatchObject({ ok: true, newQty: 105, delta: 5, enforceReserved: false });
    expect(planMovement({ ...base, kind: 'saida', qty: 20, reasonKey: 'consumo_manual', orderNumber: 'PV-1' })).toMatchObject({ ok: true, newQty: 80, enforceReserved: true, description: 'Saída — Consumo manual (OP / PV) | Pedido: PV-1' });
    expect(planMovement({ ...base, kind: 'ajuste', qty: 90, reasonKey: 'inventario' })).toMatchObject({ ok: true, newQty: 90, delta: -10 });
  });
  it('bloqueia o que não faz sentido', () => {
    expect(planMovement({ ...base, kind: 'saida', qty: 80, reasonKey: 'consumo_manual' }).error).toMatch(/Só 70 m estão livres/);
    expect(planMovement({ ...base, kind: 'saida', qty: 5, reasonKey: 'perda' }).error).toMatch(/Descreva/);
    expect(planMovement({ ...base, kind: 'entrada', qty: 0, reasonKey: 'sobra_producao' }).error).toMatch(/maior que zero/);
    expect(planMovement({ ...base, kind: 'ajuste', qty: 100, reasonKey: 'inventario' }).error).toMatch(/igual/);
    expect(planMovement({ ...base, unit: 'un', kind: 'entrada', qty: 1.5, reasonKey: 'sobra_producao' }).error).toMatch(/inteiro/);
    expect(planMovement({ ...base, kind: 'entrada', qty: null, reasonKey: 'xx' }).error).toMatch(/motivo/);
  });
});
