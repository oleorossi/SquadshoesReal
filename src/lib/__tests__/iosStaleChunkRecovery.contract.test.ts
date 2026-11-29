import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Contrato da recuperação de chunk velho no Safari iOS.
 * location.reload() reusa o HTML em memória; o botão "Recarregar página"
 * da tela de erro precisa usar reloadFreshPage / replace com cache-bust.
 */
describe('recuperação de chunk no iOS', () => {
  const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');

  it('main.tsx usa reloadFreshPage no vite:preloadError, não location.reload', () => {
    const src = read('src/main.tsx');
    expect(src).toContain('vite:preloadError');
    expect(src).toContain('reloadFreshPage()');
    expect(src).not.toMatch(/vite:preloadError[\s\S]{0,400}location\.reload\(/);
  });

  it('chunkErrorHandler recarrega com reloadFreshPage', () => {
    const src = read('src/lib/chunkErrorHandler.ts');
    expect(src).toContain('reloadFreshPage()');
    expect(src).not.toContain('location.reload(');
  });

  it('tela de erro do router não usa location.reload no Recarregar', () => {
    const src = read('src/App.tsx');
    const start = src.indexOf('const RouteErrorFallback');
    const end = src.indexOf('const DESIGN_PREVIEW_ROUTES');
    const block = src.slice(start, end);
    expect(block).toContain('reloadFreshPage()');
    expect(block).toContain("tryReserveReload()");
    expect(block).toContain('/?_r=');
    expect(block).not.toMatch(/onClick=\{\(\) => window\.location\.reload\(\)\}/);
    expect(block).not.toMatch(/onClick=\{\(\) => \{ window\.location\.reload/);
  });

  it('não injeta registerSW.js a cada load', () => {
    const src = read('vite.config.ts');
    expect(src).toMatch(/injectRegister:\s*false/);
    expect(src).not.toMatch(/injectRegister:\s*'auto'/);
  });

  it('trava o build target em Safari 14 / es2020', () => {
    const src = read('vite.config.ts');
    expect(src).toContain("target: ['es2020', 'safari14']");
  });
});
