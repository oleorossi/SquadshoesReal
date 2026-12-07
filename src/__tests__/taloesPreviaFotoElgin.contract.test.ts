import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(p, 'utf8');
const PREVIA = read('src/components/taloes/PreviaImpressaoDialog.tsx');
const VIEW = read('src/components/taloes/TaloesView.tsx');
const PAGE = read('src/pages/ImprimirTaloesPrintWork.tsx');
const FICHA = read('src/components/taloes/FichasTalaoPrintWork.tsx');
const RESUMO = read('src/components/taloes/ResumoTaloesPrintWork.tsx');

describe('prévia, foto da referência e Elgin', () => {
  it('o padrão é sempre a folha de cada talão (formato não fica lembrado)', () => {
    expect(PREVIA).toContain("useState<FormatoImpressao>('folhas')");
    expect(PREVIA).not.toContain('CHAVE_FORMATO');
  });

  it('a prévia abre sempre: nenhuma entrada de impressão de talões pula a prévia', () => {
    expect(VIEW).not.toMatch(/onImprimirSelecao\?\.\(compactarSelecao\(opsTodas, (marcados|new Set\(codigosVisiveis\))/);
    expect(VIEW).toContain('const gerar = () => abrirPrevia(alvo)');
    expect(VIEW).toContain('abrirPreviaAoCarregar');
    // com 1 talão também: não há condição de quantidade para abrir
    expect(VIEW).toMatch(/const abrirPrevia = \(codigos: string\[\]\) => \{\s+if \(!onImprimirSelecao \|\| !codigos\.length\) return;/);
  });

  it('a ficha e o resumo mostram a foto da referência e esperam ela antes de imprimir', () => {
    expect(FICHA).toContain('<FotoSandalia op={op} widthMm={36} heightMm={36} />');
    expect(FICHA).toContain('sem foto');
    expect(RESUMO).toContain('<MiniFoto op={op} />');
    expect(PAGE).toContain('ESPERA_FOTOS_MS');
    expect(PAGE).toContain('|| !pronto');
    expect(PAGE).toContain('Carregando fotos…');
    expect(PREVIA).toContain('new Image()');
  });

  it('a Elgin é opção da prévia e gera PDF 106 × 30 mm', () => {
    expect(PREVIA).toContain("data-acao={naElgin ? 'gerar-elgin' : 'abrir-impressao'}");
    expect(PREVIA).toContain('gerarPdfResumoElgin');
  });
});
