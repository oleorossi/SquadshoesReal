import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HUBS, navigationCatalog } from '@/data/navigation';
import { EXPEDIR_CONFIRM_WORD, expedirBlockedReason } from '@/lib/saidaExpedir';

const read = (p: string) => readFileSync(resolve(__dirname, '..', '..', p), 'utf8');

describe('Saída unificada (contrato)', () => {
  it('o menu da Expedição troca Conferência por Saída e mantém a ficha', () => {
    const expedicao = HUBS.find((hub) => hub.path === '/expedicao');
    expect(expedicao?.children.map((child) => child.path)).toEqual([
      '/embalagens',
      '/picking',
      '/expedicao/ficha-conferencia',
      '/expedicao/saida',
      '/label-system',
      '/etiquetagem-cliente',
    ]);
    expect(expedicao?.children).toHaveLength(6);
    expect(navigationCatalog.find((item) => item.path === '/expedicao/saida')?.label).toBe('Saída');
    expect(navigationCatalog.find((item) => item.path === '/expedicao/ficha-conferencia')?.label).toBe('Ficha de conferência');
  });

  it('a rota antiga /conferencia-saida redireciona para /expedicao/saida e preserva a query', () => {
    const page = read('src/pages/OrderPickingPage.tsx');
    const app = read('src/App.tsx');
    expect(page).toContain('to={`/expedicao/saida${search}`}');
    expect(app).toMatch(/path: "expedicao\/saida"/);
    expect(app).toMatch(/path: "conferencia-saida"/);
  });

  it('a busca digitada é o caminho principal e a câmera é opcional', () => {
    const src = read('src/pages/SaidaPage.tsx');
    expect(src).toContain('data-saida-localizar');
    expect(src).toContain('data-saida-input');
    expect(src).toMatch(/No iPhone, pelo Safari/);
    expect(src).toContain('QrScanDialog');
    expect(src).not.toMatch(/aba Antigos|setFaixa|faixa === 'antigas'/);
  });

  it('o Expedir exige a palavra EXPEDIR e o checklist não trava', () => {
    const src = read('src/pages/SaidaPage.tsx');
    expect(src).toContain('data-saida-expedir');
    expect(src).toContain('data-saida-confirmar-expedir');
    expect(src).toContain(EXPEDIR_CONFIRM_WORD);
    expect(src).toMatch(/Pode expedir sem marcar/);
    expect(src).toMatch(/disabled=\{pending \|\| lista\.length === 0\}/);
    expect(src).not.toMatch(/checklist\.(nf|etiqueta|romaneio).{0,40}disabled/);
    expect(expedirBlockedReason({ previa: false, confirmWord: 'EXPEDIR', orderCount: 2 })).toBeNull();
  });

  it('o destino Prestador reutiliza o EnvioView e não cria outro comando de envio', () => {
    const src = read('src/pages/SaidaPage.tsx');
    expect(src).toContain("import { EnvioView } from '@/components/contractors/TalaoQrPanel'");
    expect(src).toContain('<EnvioView seed={talao} />');
    expect(src).not.toMatch(/enviar_taloes_prestador/);
    expect(src).toMatch(/Ateliê › Receber/);
  });

  it('não dispara o Expedir na prévia', () => {
    const src = read('src/pages/SaidaPage.tsx');
    expect(src).toContain("params.get('previa') === '1'");
    expect(src).toMatch(/Prévia: a expedição não é disparada/);
    expect(expedirBlockedReason({ previa: true, confirmWord: 'EXPEDIR', orderCount: 1 })).toBeTruthy();
  });
});
