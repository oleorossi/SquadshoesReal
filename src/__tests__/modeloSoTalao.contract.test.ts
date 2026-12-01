import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Modelo só-talão (decisão do dono: "Prefiro só o talão, sem controlar fardo no sistema").
 * O talão é o único código. Fardo/caixa/montador saem da tela; os dados antigos ficam no banco.
 */
const root = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

describe('modelo só-talão (contrato)', () => {
  const taloes = read('pages/Taloes.tsx');
  const aba = read('components/taloes/EtiquetasCartoesTaloes.tsx');
  const elgin = read('lib/etiquetaTalaoElgin.ts');
  const corr = read('lib/talaoCorrugados.ts');
  const app = read('App.tsx');
  const nav = read('data/navigation.ts');
  const busca = read('components/layout/GlobalSearch.tsx');
  const telaBusca = read('lib/screenSearch.ts');
  const impressao = read('pages/ImprimirTaloesPrintWork.tsx');

  it('aba de Talões usa etiquetas/cartões do talão, não a tela antiga de cartões', () => {
    expect(taloes).toContain('<EtiquetasCartoesTaloes');
    expect(taloes).not.toContain('PrintWorkSheets');
    expect(taloes).toContain("label: 'Etiquetas e cartões'");
    expect(aba).toMatch(/Elgin \(/);
    expect(aba).toMatch(/Cartão A4/);
    expect(aba).toMatch(/Pacote do talão/);
  });

  it('nada grava no banco: sem supabase, rpc ou ficha_cartoes nas peças novas', () => {
    for (const src of [aba, elgin, corr, read('components/taloes/CartaoTalaoA4PrintWork.tsx'), read('components/taloes/EtiquetasTalaoElgin.tsx'), read('components/taloes/EtiquetaTalaoElginPrintWork.tsx')]) {
      expect(src).not.toMatch(/supabase|\brpc\(|ficha_cartoes|useEnsureFichaCartoes|insert\(|update\(/);
    }
  });

  it('etiqueta Elgin leva só o código do talão, sem código de barras, e sai em PDF (sem .zpl)', () => {
    expect(elgin).toContain('codigoTalao');
    expect(elgin).not.toMatch(/\^BC|code128|PM-|zpl/i);
    expect(elgin).toContain('STANDARD_TEXT_LABEL_PAGE_WIDTH_MM');
    const dialogo = read('components/taloes/EtiquetasTalaoElgin.tsx');
    expect(dialogo).toContain('Baixar PDF');
    expect(dialogo).toContain('deliverJsPdf');
    expect(dialogo).not.toMatch(/zpl/i);
  });

  it('Bipar fardo saiu da navegação; /bipar redireciona para as etiquetas do talão', () => {
    expect(nav).not.toContain("'/bipar'");
    expect(existsSync(resolve(root, 'pages/BiparFardo.tsx'))).toBe(false);
    expect(app).toContain('<Navigate to="/producao/taloes?aba=cartoes" replace />');
  });

  it('busca não oferece mais cartão do fardo/caixa/montador', () => {
    expect(busca).not.toMatch(/keywords: '[^']*(fardo|montador)[^']*'.*aba=cartoes|aba=cartoes.*keywords: '[^']*(fardo|montador)/);
    expect(telaBusca).not.toMatch(/cart[aã]o do montador/);
    expect(busca).toContain('Etiquetas e cartões do talão');
  });

  it('Corte e OPs: atalho único "Etiquetas e cartões", sem cartões do fardo/caixa', () => {
    for (const p of ['pages/Corte.tsx', 'pages/Orders.tsx']) {
      const s = read(p);
      expect(s).toContain('etiquetasTalaoPath');
      expect(s).not.toMatch(/Cartões do fardo|Cartões da caixa|fardoPrintPath|caixaPrintPath/);
    }
  });

  it('janela de impressão aceita cartões A4 (6/folha) e pacote do talão', () => {
    expect(impressao).toMatch(/tipoUrl === 'cartoes'/);
    expect(impressao).toMatch(/tipoUrl === 'pacote'/);
    expect(impressao).toContain('<FolhaCartoesA4');
    expect(impressao).toContain('PacoteDoTalao');
  });

  it('sem migration nova neste modelo', () => {
    const migs = readdirSync(resolve(root, '../supabase/migrations'));
    expect(migs.some((m) => /fardos_filhos_do_talao|so_talao/.test(m))).toBe(false);
  });
});
