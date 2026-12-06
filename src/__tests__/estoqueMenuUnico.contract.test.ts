import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ESTOQUE_TABS,
  ESTOQUE_TAB_DEFS,
  estoqueHref,
  legacyEstoqueRedirect,
  resolveEstoque,
  visibleTabs,
  visibleVistas,
} from '@/lib/estoqueTabs';
import { navigationCatalog } from '@/data/navigation';
import { canonicalizeFavorites } from '@/hooks/useMenuFavorites';

const read = (p: string) => readFileSync(resolve(__dirname, '..', '..', p), 'utf8');
const APP = read('src/App.tsx');
const INDEX = read('src/pages/Index.tsx');

const PHONE = { phone: true, admin: true };
const DESK = { phone: false, admin: true };

describe('Estoque — menu único (05/12/2026)', () => {
  it('tem as seis abas na ordem combinada', () => {
    expect(ESTOQUE_TABS).toEqual(['saldo', 'entrada', 'contagem', 'ajuste', 'historico', 'analises']);
  });

  it('no iPhone só aparece o operacional: saldo, entrada, contagem e ajuste', () => {
    expect(visibleTabs(PHONE).map((t) => t.value)).toEqual(['saldo', 'entrada', 'contagem', 'ajuste']);
    expect(visibleTabs(DESK).map((t) => t.value)).toEqual(ESTOQUE_TABS);
    // Análise/relatório nunca é vista de iPhone.
    const analises = ESTOQUE_TAB_DEFS.find((t) => t.value === 'analises')!;
    expect(analises.phone).toBe(false);
    expect(analises.vistas.every((v) => !v.phone)).toBe(true);
    expect(resolveEstoque('analises', 'abc', PHONE).blockedOnPhone).toBe(true);
    expect(resolveEstoque('historico', null, PHONE).blockedOnPhone).toBe(true);
    // A planilha mora em Ajuste (iPad/computador). No iPhone a aba Ajuste
    // abre o lançamento rápido; Contagem abre "contar um material".
    expect(resolveEstoque('contagem', null, PHONE).vista).toBe('material');
    expect(resolveEstoque('contagem', null, DESK).vista).toBe('material');
    expect(resolveEstoque('ajuste', 'planilha', PHONE).vista).toBe('material');
    expect(resolveEstoque('ajuste', 'planilha', DESK).vista).toBe('planilha');
    expect(resolveEstoque('ajuste', null, DESK).vista).toBe('planilha');
    expect(resolveEstoque('ajuste', null, PHONE).vista).toBe('material');
    expect(resolveEstoque('contagem', 'planilha', DESK)).toMatchObject({ tab: 'ajuste', vista: 'planilha', canonical: false });
    expect(visibleVistas('saldo', PHONE).map((v) => v.value)).toEqual(['familia', 'zerados']);
    expect(INDEX).toContain('useMinWidth(768)');
  });

  it('log de alterações só para admin', () => {
    expect(visibleVistas('analises', { phone: false, admin: false }).map((v) => v.value)).not.toContain('log');
    expect(resolveEstoque('analises', 'log', { phone: false, admin: false }).vista).toBe('valor');
  });

  it('?tab= antigo cai na aba e vista novas', () => {
    expect(resolveEstoque('materials', null, DESK)).toMatchObject({ tab: 'saldo', vista: 'lista', canonical: false });
    expect(resolveEstoque('organization', null, DESK)).toMatchObject({ tab: 'saldo', vista: 'organizar' });
    expect(resolveEstoque('alerts', null, DESK)).toMatchObject({ tab: 'saldo', vista: 'zerados' });
    expect(resolveEstoque('conversion', null, DESK)).toMatchObject({ tab: 'analises', vista: 'unidades' });
    expect(resolveEstoque('history', null, DESK)).toMatchObject({ tab: 'historico' });
    expect(resolveEstoque('relatorios', null, DESK)).toMatchObject({ tab: 'analises', vista: 'valor' });
    expect(resolveEstoque('movimentar', null, DESK)).toMatchObject({ tab: 'ajuste', vista: 'material' });
    expect(resolveEstoque('saldo', 'reservas', DESK)).toMatchObject({ tab: 'saldo', vista: 'reservas', canonical: true });
    expect(resolveEstoque(null, null, DESK)).toMatchObject({ tab: 'saldo', vista: 'familia', canonical: true });
    expect(resolveEstoque('lixo', null, DESK)).toMatchObject({ tab: 'saldo', canonical: false });
  });

  it('rotas antigas redirecionam para a aba certa mantendo os filtros', () => {
    expect(legacyEstoqueRedirect('/reservas-estoque', '?filter=reserved&search=napa'))
      .toBe('/estoque?tab=saldo&vista=reservas&filter=reserved&search=napa');
    expect(legacyEstoqueRedirect('/grupos', '?q=cabedal')).toBe('/estoque?tab=saldo&vista=organizar&q=cabedal');
    expect(legacyEstoqueRedirect('/ajuste-estoque', '')).toBe('/estoque?tab=ajuste&vista=planilha');
    expect(legacyEstoqueRedirect('/estoque/inventario', '')).toBe('/estoque?tab=analises&vista=abc');
    expect(legacyEstoqueRedirect('/estoque/inventario', '?tab=contagens')).toBe('/estoque?tab=contagem&vista=ciclica');
    expect(legacyEstoqueRedirect('/estoque/qualidade', '')).toBe('/estoque?tab=ajuste&vista=qualidade');
    expect(legacyEstoqueRedirect('/estoque/qualidade', '?tab=recall')).toBe('/estoque?tab=ajuste&vista=recall');
    expect(legacyEstoqueRedirect('/unit-audit', '')).toBe('/estoque?tab=analises&vista=unidades');
    expect(legacyEstoqueRedirect('/estoque/historico', '?product=abc')).toBe('/estoque?tab=historico&product=abc');
    expect(legacyEstoqueRedirect('/compras/entrada-nf', '')).toBeNull();
    expect(estoqueHref('entrada', 'nf')).toBe('/estoque?tab=entrada&vista=nf');
  });

  it('App troca as telas antigas por redirect e não monta mais as páginas soltas', () => {
    for (const path of ['grupos', 'reservas-estoque', 'ajuste-estoque', 'unit-audit', 'estoque/qualidade', 'estoque/inventario']) {
      expect(APP).toMatch(new RegExp(`path: "${path}",\\s*element: <LegacyInventoryRedirect />`));
    }
    expect(APP).not.toContain('import("./pages/Groups")');
    expect(APP).not.toContain('import("./pages/StockReservations")');
    expect(APP).not.toContain('import("./pages/InventarioABC")');
    expect(APP).not.toContain('import("./pages/EstoqueQualidade")');
    // Entrada por NF continua rota real em Compras (e aba Entrada no Estoque).
    expect(APP).toContain('compras/entrada-nf');
  });

  it('menu e Cmd+K apontam para o destino final, nunca para rota antiga', () => {
    const paths = navigationCatalog.map((n) => n.path);
    for (const old of ['/grupos', '/reservas-estoque', '/ajuste-estoque', '/estoque/qualidade', '/estoque/inventario', '/unit-audit']) {
      expect(paths).not.toContain(old);
    }
    expect(paths).toContain('/estoque?tab=entrada');
    expect(paths).toContain('/estoque?tab=saldo&vista=reservas');
    const access = read('src/hooks/useAccessControl.ts');
    for (const p of paths.filter((x) => x.startsWith('/estoque?'))) {
      expect(access).toContain(`'${p}': 'estoque'`);
    }
  });

  it('favoritos antigos viram a aba nova', () => {
    const out = canonicalizeFavorites([
      { path: '/reservas-estoque', name: 'Reservas' },
      { path: '/grupos', name: 'Grupos' },
      { path: '/estoque?tab=conversion', name: 'Auditoria' },
    ]);
    expect(out.map((f) => f.path)).toEqual([
      '/estoque?tab=saldo&vista=reservas',
      '/estoque?tab=saldo&vista=organizar',
      '/estoque?tab=analises&vista=unidades',
    ]);
  });
});

describe('Estoque — desempenho e correções', () => {
  it('Saldo e Movimentar não baixam todos os produtos', () => {
    const saldo = read('src/components/inventory/StockBalancesByFamily.tsx');
    const mover = read('src/components/inventory/StockMovePanel.tsx');
    expect(saldo).not.toContain("from '@/hooks/useProducts'");
    expect(saldo).toContain('useStockBalanceProducts');
    expect(mover).not.toContain("from '@/hooks/useProducts'");
    expect(mover).toContain('searchNormOrFilter');
    expect(mover).toContain('.limit(MAX_RESULTS)');
    const hook = read('src/hooks/useStockBalanceProducts.ts');
    expect(hook).toContain(".eq('active', true)");
    expect(hook).toContain('.or(NOT_SOLADO_OR)');
  });

  it('Reservas filtra, ordena e pagina no servidor e não soma unidades diferentes', () => {
    const r = read('src/components/inventory/ReservasEstoquePanel.tsx');
    expect(r).not.toContain('fetchAllPages');
    expect(r).toContain("{ count: 'exact' }");
    expect(r).toContain('.range(from, from + PAGE_SIZE - 1)');
    expect(r).toContain(".eq('active', true)");
    expect(r).not.toMatch(/acc\.reserved\s*\+=/);
    // Sincroniza só os próprios parâmetros (não apaga ?tab e &vista).
    expect(r).toContain('new URLSearchParams(prev)');
  });

  it('valores em reais com 2 casas e sem links quebrados', () => {
    const saldo = read('src/components/inventory/StockBalancesByFamily.tsx');
    expect(saldo).not.toContain('formatCurrency');
    expect(saldo).toContain('formatMoney');
    const report = read('src/components/inventory/tabs/ReportTab.tsx');
    expect(report).not.toMatch(/navigate\(['"`]\/produtos/);
    expect(report).not.toMatch(/link:\s*["']\/financeiro/);
    expect(report).not.toContain("from '@/hooks/useProducts'");
    const nf = read('src/pages/EntradaNfPage.tsx');
    expect(nf).not.toContain('<Link to="/purchase-orders">');
  });

  it('Zerados não chama o resumo financeiro', () => {
    const z = read('src/components/inventory/ZeradosPanel.tsx');
    expect(z).not.toContain('apiService');
    expect(z).toContain(".eq('quantity', 0)");
  });

  it('Histórico usa paginação curta (não um botão por página)', () => {
    const h = read('src/pages/StockHistory.tsx');
    expect(h).toContain('CompactPagination');
    expect(h).not.toContain('Array.from({ length: totalPages }');
  });
});
