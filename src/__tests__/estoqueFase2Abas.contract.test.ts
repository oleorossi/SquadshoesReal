import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(__dirname, '../..', p), 'utf8');

describe('Estoque Fase 2 — 5 abas e saldos por família', () => {
  const index = read('src/pages/Index.tsx');
  it('tem exatamente as 5 abas aprovadas', () => {
    expect(index).toContain("const MAIN_TABS = ['saldos', 'movimentar', 'contagem', 'history', 'relatorios'] as const;");
    for (const label of ['Saldos', 'Movimentar', 'Contagem', 'Histórico', 'Relatórios']) {
      expect(index).toContain(`label: '${label}'`);
    }
  });
  it('links antigos caem na aba certa', () => {
    expect(index).toContain("ajuste: 'contagem'");
    expect(index).toContain("organization: 'organizar'");
    expect(read('src/App.tsx')).toContain('<LegacyRouteRedirect to="/estoque?tab=contagem" />');
  });
  it('saldos mostra Físico, Reservado, Disponível, Em OC e Valor', () => {
    const c = read('src/components/inventory/StockBalancesByFamily.tsx');
    for (const h of ['Físico', 'Reservado OP', 'Disponível', 'Em OC', 'Valor']) expect(c).toContain(`>${h}</TableHead>`);
    expect(c).toContain('useProductSupplySummaryQuery');
  });
  it('menu Estoque é uma tela só', () => {
    const nav = read('src/data/navigation.ts');
    expect(nav).not.toContain("resource('/ajuste-estoque')");
    expect(nav).not.toContain("resource('/grupos')");
  });
});
