import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../BottomNav.tsx'),
  'utf8',
);

describe('BottomNav no celular', () => {
  it('a barra primária tem Gestão no lugar de A fazer', () => {
    const primary = src.slice(src.indexOf('const PRIMARY_ITEMS'), src.indexOf('function pathOnly'));
    expect(primary).toContain("label: 'Gestão'");
    expect(primary).toContain("/producao/taloes?aba=gerenciamento");
    expect(primary).not.toContain("label: 'A fazer'");
    expect(primary).toContain("label: 'Painel'");
    expect(primary).toContain("label: 'Vendas'");
    expect(primary).toContain("label: 'Produção'");
    expect(primary).toContain("label: 'Estoque'");
  });

  it('A fazer permanece no menu Mais', () => {
    expect(src).toContain("navigate('/a-fazer')");
    expect(src).toContain('A fazer');
    expect(src).toContain("canAccessRoute('/a-fazer')");
  });

  it('o fechar do menu Mais tem alvo de toque de 44px', () => {
    expect(src).toContain('aria-label="Fechar menu"');
    expect(src).toMatch(/aria-label="Fechar menu"[\s\S]{0,200}h-11 w-11/);
  });
});
