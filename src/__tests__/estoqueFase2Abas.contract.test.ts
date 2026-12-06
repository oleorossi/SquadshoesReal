import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(__dirname, '../..', p), 'utf8');

// Fase 2 (29/11/2026) virou o menu único de 05/12/2026 — abas em
// src/lib/estoqueTabs.ts e contrato em estoqueMenuUnico.contract.test.ts.
describe('Estoque Fase 2 — saldos por família', () => {
  it('links da Fase 2 continuam caindo na aba certa', () => {
    const tabs = read('src/lib/estoqueTabs.ts');
    expect(tabs).toContain("saldos: { tab: 'saldo' }");
    expect(tabs).toContain("movimentar: { tab: 'ajuste', vista: 'material' }");
    expect(tabs).toContain("organization: { tab: 'saldo', vista: 'organizar' }");
    expect(read('src/App.tsx')).toMatch(/path: "ajuste-estoque",\s*element: <LegacyInventoryRedirect \/>/);
  });
  it('saldos mostra Físico, Reservado, Disponível, Em OC e Valor', () => {
    const c = read('src/components/inventory/StockBalancesByFamily.tsx');
    for (const h of ['Físico', 'Reservado', 'Disponível', 'Em OC', 'Valor']) expect(c).toContain(`>${h}</TableHead>`);
    expect(c).toContain('useProductSupplySummaryQuery');
  });
  it('menu Estoque é uma tela só', () => {
    const nav = read('src/data/navigation.ts');
    expect(nav).not.toContain("resource('/ajuste-estoque')");
    expect(nav).not.toContain("resource('/grupos')");
  });
});
