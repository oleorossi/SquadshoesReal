import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FOLHA_ACOMP_H_MM, FOLHA_ACOMP_W_MM } from '@/lib/fichaAcompanhamento';
import { CSS_FICHA_ACOMPANHAMENTO } from '@/components/taloes/FichaAcompanhamentoPrintWork';

describe('impressão da ficha: uma folha = uma página, sem páginas brancas', () => {
  const margem = Number(/@page \{ size: A4 landscape; margin: (\d+(?:\.\d+)?)mm; \}/.exec(CSS_FICHA_ACOMPANHAMENTO)?.[1]);
  it('a folha cabe na área imprimível com folga (o Mac arredonda pt/px)', () => {
    expect(margem).toBeGreaterThan(0);
    const areaW = 297 - 2 * margem;
    const areaH = 210 - 2 * margem;
    // ≥ 1,4% de folga nos dois sentidos (4 mm): 1% a mais já dobrava as páginas.
    expect(FOLHA_ACOMP_W_MM).toBeLessThanOrEqual(areaW * 0.986);
    expect(FOLHA_ACOMP_H_MM).toBeLessThanOrEqual(areaH * 0.986);
  });
  it('a folha não quebra por dentro e a próxima começa em página nova', () => {
    expect(CSS_FICHA_ACOMPANHAMENTO).toMatch(/break-inside: avoid/);
    expect(CSS_FICHA_ACOMPANHAMENTO).toMatch(/\.folha-acomp \+ \.folha-acomp \{ break-before: page/);
    expect(CSS_FICHA_ACOMPANHAMENTO).toMatch(/\.ficha-acomp-raiz \{ min-height: 0 !important; \}/);
  });
  it('tabela e cabeçalho do Cabedal não passam da borda direita', () => {
    const tsx = readFileSync('src/components/taloes/FichaAcompanhamentoPrintWork.tsx', 'utf8');
    expect(tsx).toContain('FOLHA_ACOMP_W_MM - 1 - usado');
    expect(tsx).toContain('width: `${FOLHA_ACOMP_W_MM - 1}mm`');
    expect(tsx).not.toContain('1 TAMANHO · TOTAL');
    expect(tsx).toMatch(/TOTAL <span[^>]*>1 tam\.<\/span>/);
  });
});
