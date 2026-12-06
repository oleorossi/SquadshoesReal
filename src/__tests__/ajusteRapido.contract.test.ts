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

  it('na aba Ajuste aponta a planilha antiga, sem tirá-la de Contagem', () => {
    expect(index).toContain('planilhaHref="/estoque?tab=contagem&vista=planilha"');
    expect(legacyEstoqueRedirect('/ajuste-estoque', '')).toBe('/estoque?tab=contagem&vista=planilha');
    expect(read('src/lib/estoqueTabs.ts')).toContain("label: 'Planilha de contagem'");
    expect(read('src/lib/estoqueTabs.ts')).toContain("value: 'ajuste'");
  });

  it('não remove a aba Ajuste nem a planilha', () => {
    expect(index).toContain("kinds={['saida', 'ajuste']}");
    expect(index).toContain('<StockAdjustmentPage embedded />');
  });
});
