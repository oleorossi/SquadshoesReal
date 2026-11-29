import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8');
const PAGE = read('src/pages/EntradaNfPage.tsx');
const TAB = read('src/components/finance/InvoicesEntradaTab.tsx') + read('src/hooks/useSuppliers.ts');

describe('Entrada por NF — a nota não fica sem entrada no estoque sem ninguém ver', () => {
  it('sem OC, o botão principal dá entrada no estoque; só cadastrar é secundário e pede confirmação', () => {
    expect(PAGE).toContain("void confirm(!selectedPo)");
    expect(PAGE).toContain('Dar entrada no estoque (sem OC)');
    expect(PAGE).toContain('Só cadastrar a NF (sem estoque)');
    expect(PAGE).toMatch(/window\.confirm\('Cadastrar só a NF, SEM dar entrada no estoque/);
  });

  it('a lista de NFs mostra estoque pendente por nota e um aviso no topo', () => {
    expect(TAB).toContain("eq('added_to_stock', false)");
    expect(TAB).toContain('Estoque pendente (');
    expect(TAB).toContain('sem entrada no estoque.');
  });
});
