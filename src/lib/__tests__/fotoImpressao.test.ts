import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { urlFotoImpressao } from '@/lib/fotoImpressao';

describe('urlFotoImpressao', () => {
  const base = 'https://abc.supabase.co/storage/v1/object/public/reference-images/foto.png';
  it('pede ao Storage uma versão reduzida sem distorcer (resize=contain)', () => {
    const u = new URL(urlFotoImpressao(base)!);
    expect(u.pathname).toBe('/storage/v1/render/image/public/reference-images/foto.png');
    expect(u.searchParams.get('width')).toBe('420');
    expect(u.searchParams.get('height')).toBe('420');
    expect(u.searchParams.get('resize')).toBe('contain');
  });
  it('mantém URLs que não são do Storage público e trata vazio', () => {
    expect(urlFotoImpressao('https://exemplo.com/a.png')).toBe('https://exemplo.com/a.png');
    expect(urlFotoImpressao('data:image/png;base64,AAA')).toBe('data:image/png;base64,AAA');
    expect(urlFotoImpressao(null)).toBeNull();
  });
});

describe('geração do PDF (contrato de desempenho)', () => {
  const src = readFileSync('src/pages/ImprimirTaloesPrintWork.tsx', 'utf8');
  it('cada captura só clona a folha da vez (sem tempo quadrático)', () => {
    expect(src).toContain('ignoreElements');
    expect(src).toContain('data-pdf-i');
  });
});
