import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { legacyEstoqueRedirect } from '@/lib/estoqueTabs';

const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8');

describe('lançamento rápido na aba Ajuste', () => {
  const panel = read('src/components/inventory/StockMovePanel.tsx');
  const index = read('src/pages/Index.tsx');

  it('busca no servidor (sem useProducts) e limita o resultado', () => {
    expect(panel).not.toContain("from '@/hooks/useProducts'");
    expect(panel).toContain('searchNormOrFilter');
    expect(panel).toContain('.limit(MAX_RESULTS)');
  });

  it('permite vários materiais no mesmo comando de estoque', () => {
    expect(panel).toContain('adjustProductsStock');
    expect(panel).toContain('Neste lançamento');
    expect(panel).toContain('Confirmar');
  });

  it('abre com motivo padrão e teclado numérico no iPhone', () => {
    expect(panel).toContain('defaultMoveKind');
    expect(panel).toContain('inputMode="decimal"');
    expect(panel).toContain("MOVEMENT_REASONS[defaultMoveKind(kinds)][0].key");
  });

  it('mostra os últimos materiais e pede confirmação em baixa grande', () => {
    expect(panel).toContain('Usados recentemente');
    expect(panel).toContain('rememberRecente');
    expect(panel).toContain('isDebitoGrande');
    expect(panel).toContain('Confirmar baixa grande?');
  });

  it('a planilha mora na aba Ajuste; /ajuste-estoque abre essa vista', () => {
    expect(index).toContain('planilhaHref="/estoque?tab=ajuste&vista=planilha"');
    expect(legacyEstoqueRedirect('/ajuste-estoque', '')).toBe('/estoque?tab=ajuste&vista=planilha');
    const tabs = read('src/lib/estoqueTabs.ts');
    expect(tabs).toContain("label: 'Planilha de contagem'");
    expect(tabs).toMatch(/value: 'ajuste'[^]*value: 'planilha'/);
    // Contagem não tem mais a vista planilha.
    const contagem = tabs.slice(tabs.indexOf("value: 'contagem'"), tabs.indexOf("value: 'ajuste'"));
    expect(contagem).not.toContain("value: 'planilha'");
    expect(contagem).toContain("value: 'material'");
    expect(contagem).toContain("value: 'ciclica'");
  });

  it('não remove a aba Ajuste nem a planilha', () => {
    expect(index).toContain("kinds={['saida', 'ajuste']}");
    expect(index).toContain('<StockAdjustmentPage embedded />');
  });

  it('liga o nº do pedido à OP (orders), nunca ao PV — senão a FK de stock_movements.order_id recusa o save', () => {
    expect(panel).toContain("from('orders')");
    expect(panel).toContain('productionOrderIdFromRows');
    expect(panel).not.toMatch(/from\(['"]sale_orders['"]\)/);
    const manual = read('src/components/inventory/ManualStockOutDialog.tsx');
    expect(manual).toContain("from('orders')");
    expect(manual).not.toMatch(/from\(['"]sale_orders['"]\)/);
  });
});
