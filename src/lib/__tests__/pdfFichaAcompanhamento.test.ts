import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { alturaImagemMm, ehIOS, nomePdfFicha } from '@/lib/pdfFichaAcompanhamento';
import { urlFichaAcompanhamento } from '@/lib/fichaAcompanhamento';

describe('PDF da ficha de acompanhamento / relatório do encarregado', () => {
  it('nome do arquivo: um PV, vários e todos', () => {
    expect(nomePdfFicha({ pvs: ['pv-00255'] }, '2026-12-01T13:00:00.000Z')).toBe('ficha-acompanhamento-PV-00255.pdf');
    expect(nomePdfFicha({ pvs: ['PV-00255', 'PV-00257'] }, '2026-12-01T13:00:00.000Z')).toBe('relatorio-encarregado-2026-12-01.pdf');
    expect(nomePdfFicha({ todos: true }, '2026-12-01T13:00:00.000Z')).toBe('relatorio-encarregado-2026-12-01.pdf');
  });
  it('reconhece iPhone e iPad (iPadOS se diz Macintosh com toque), não o Mac', () => {
    expect(ehIOS({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', maxTouchPoints: 5 })).toBe(true);
    expect(ehIOS({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 })).toBe(true);
    expect(ehIOS({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 })).toBe(false);
  });
  it('imagem ocupa a A4 paisagem inteira na largura, sem passar da altura', () => {
    expect(alturaImagemMm(1123, 794)).toBeCloseTo(210, 0);
    expect(alturaImagemMm(1123, 900)).toBe(210);
    expect(alturaImagemMm(1200, 600)).toBeCloseTo(148.5, 1);
  });
  it('URL do "Baixar PDF" abre a mesma janela de impressão com baixar=1', () => {
    expect(urlFichaAcompanhamento('PV-00255', { baixar: '1' })).toBe('/producao/taloes/acompanhamento?pv=PV-00255&baixar=1');
    expect(urlFichaAcompanhamento('todos', { baixar: '1' })).toBe('/producao/taloes/acompanhamento?todos=1&baixar=1');
  });
  it('seletor e entradas por PV oferecem Baixar PDF e mantêm Imprimir', () => {
    const dlg = readFileSync('src/components/taloes/RelatorioEncarregadoDialog.tsx', 'utf8');
    expect(dlg).toContain('Baixar PDF (');
    expect(dlg).toContain('Imprimir ficha');
    expect(dlg).toContain("{ baixar: '1' }");
    const page = readFileSync('src/pages/ImprimirAcompanhamentoPedidoPrintWork.tsx', 'utf8');
    expect(page).toContain("params.get('baixar') === '1'");
    expect(page).toContain('Salvar / Compartilhar');
    expect(page).toContain('window.print()');
    expect(readFileSync('src/pages/SaleOrders.tsx', 'utf8')).toContain('Ficha de acompanhamento (baixar PDF)');
    expect(readFileSync('src/components/taloes/EtiquetasCartoesTaloes.tsx', 'utf8')).toContain('Baixar PDF da ficha de acompanhamento');
    expect(readFileSync('src/components/taloes/TaloesView.tsx', 'utf8')).toContain('Baixar PDF da ficha de acompanhamento');
  });
});
