import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getNavigationResource } from '@/data/navigation';

const ROOT = resolve(__dirname, '../..');
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');

describe('UX e transição de telas', () => {
  it('a troca de rota mantém a casca e usa fallback atrasado dentro do layout', () => {
    const app = read('src/App.tsx');
    expect(app).toContain('<Suspense fallback={<AppShellSkeleton />}>');
    expect(app).toContain('<Suspense fallback={<InlinePageLoader />}>');
    expect(app).toContain('DelayedRouteFallback');
    expect(app).toContain('<MobileAppSkeleton />');
    expect(app).not.toContain('Carregando...');
  });

  it('a animação de página é curta, sem repetir dentro da própria página, e respeita reduced motion', () => {
    const css = read('src/index.css');
    expect(css).toContain('.page-enter          { animation: page-enter var(--duration-fast) var(--ease-out) both; }');
    expect(css).toContain('.page-enter .page-enter { animation: none; }');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('--duration-fast:    140ms;');
  });

  it('o menu pré-carrega no toque, no hover e no foco', () => {
    const layout = read('src/components/layout/AppLayout.tsx');
    const bottom = read('src/components/layout/BottomNav.tsx');
    const hook = read('src/hooks/usePrefetchRoute.ts');
    expect(hook).toContain('prefetchNow');
    expect(layout).toContain('onTouchStart={() => prefetchNow(item.path)}');
    expect(layout).toContain('onTouchStart={() => prefetchNow(hub.path)}');
    expect(bottom).toContain('onTouchStart={() => prefetchNow(item.path)}');
    expect(bottom).toContain('min-h-11');
  });

  it('filtros de lista preservam o resultado anterior enquanto o novo recorte carrega', () => {
    expect(read('src/hooks/useFinanceAdvanced.ts')).toContain('placeholderData: keepPreviousData');
    expect(read('src/hooks/useOrders.ts')).toContain('placeholderData: keepPreviousData');
    expect(read('src/hooks/useNfe.ts')).toContain('placeholderData: keepPreviousData');
    expect(read('src/hooks/useTaloesRelatorio.ts')).toContain('placeholderData: keepPreviousData');
    expect(read('src/hooks/usePaginatedProducts.ts')).toContain('placeholderData: keepPreviousData');
    expect(read('src/hooks/useClients.ts')).toContain('placeholderData: keepPreviousData');
  });

  it('abas de hub usam skeleton de tabela em vez de spinner solto', () => {
    expect(read('src/pages/GestaoTaloes.tsx')).toContain('<TabLoader />');
    expect(read('src/pages/Setores.tsx')).toContain("import { TabLoader } from '@/components/layout/PageSkeleton'");
    expect(read('src/pages/RHHub.tsx')).toContain("import { TabLoader } from '@/components/layout/PageSkeleton'");
    expect(read('src/pages/OrdensCompra.tsx')).toContain("import { TabLoader } from '@/components/layout/PageSkeleton'");
    expect(read('src/components/layout/PageSkeleton.tsx')).toContain('export function TabLoader()');
  });

  it('prefetch resolve destino com query string pelo path canônico', () => {
    expect(getNavigationResource('/estoque?tab=entrada')?.path).toBe('/estoque?tab=entrada');
    expect(getNavigationResource('/sales?view=consumo')?.path).toBe('/sales');
  });
});
