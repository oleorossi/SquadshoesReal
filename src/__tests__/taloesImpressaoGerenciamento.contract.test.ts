import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(p, 'utf8');
const PAGE = read('src/pages/Taloes.tsx');
const VIEW = read('src/components/taloes/TaloesView.tsx');
const SALE = read('src/pages/SaleOrders.tsx');
const SQL = read('supabase/migrations/20270101070900_taloes_painel_componentes_e_relatorio.sql');
const SQL_OS = read('supabase/migrations/20270101070600_taloes_os_atelier.sql');

describe('impressão, abas reais e gerenciamento', () => {
  it('botão Imprimir talões oferece este talão, esta OP e este pedido', () => {
    expect(VIEW).toContain('Imprimir talões');
    expect(VIEW).toContain('Este talão');
    expect(VIEW).toContain('Esta OP');
    expect(VIEW).toContain('Este pedido');
    expect(VIEW).toContain('onImprimirTalao');
    expect(PAGE).toContain("tipo: 'talao'");
    expect(PAGE).toContain("tipo: 'pedido'");
    expect(PAGE).toContain("tipo: 'selecao'");
    expect(VIEW).toContain('data-acao="marcacao-fichas"');
    expect(VIEW).toContain('Marcação por ficha das OPs listadas');
    expect(VIEW).toContain('ops: opsVisiveis.map((o) => o.op)');
    expect(PAGE).toContain("tipo: 'marcacao'");
    expect(read('src/pages/ImprimirTaloesPrintWork.tsx')).toContain('FolhasMarcacaoFichas');
    expect(read('src/pages/ImprimirTaloesPrintWork.tsx')).toContain('data-setor-marcacao');
    expect(read('src/pages/ImprimirTaloesPrintWork.tsx')).not.toContain('<select');
  });

  it('imprime numa janela dedicada, fora do layout do app (sem barra inferior/sidebar na folha)', () => {
    const APP = read('src/App.tsx');
    const IMP = read('src/pages/ImprimirTaloesPrintWork.tsx');
    const LIB = read('src/lib/taloesImpressao.ts');
    expect(PAGE).toContain('abrirJanelaImpressao(urlImpressao(');
    expect(PAGE).not.toContain('<FichasTalaoPrint');
    expect(APP).toContain('path: "/producao/taloes/imprimir"');
    const rota = APP.indexOf('path: "/producao/taloes/imprimir"');
    const layout = APP.indexOf('<AppLayout>');
    expect(rota).toBeGreaterThan(-1);
    expect(rota).toBeLessThan(layout);
    // Ficha do talão em A4 paisagem (página nomeada); cartões e corte seguem em retrato.
    expect(LIB).toContain('@page talao { size: A4 landscape');
    expect(LIB).toContain('.folha-paisagem { page: talao; }');
    expect(LIB).toContain('size: A4 portrait');
    // Só talões: página padrão já em paisagem (sem folha em branco na frente no Chrome).
    expect(LIB).toContain("'paisagem'");
    expect(IMP).toContain("'landscape'");
    expect(LIB).toContain('.folha-talao + .folha-talao');
    expect(IMP).toContain('Baixar PDF');
    expect(IMP).toContain('FolhaTalaoA4');
  });

  it('lista tem busca parcial por pedido e checkboxes para imprimir só os marcados', () => {
    expect(VIEW).toContain('buscarOps');
    expect(VIEW).toContain('data-marcar-talao');
    expect(VIEW).toContain('data-marcar-op');
    expect(VIEW).toContain('Selecionados');
  });

  it('busca tolera typo e tem filtros combináveis refletidos na URL', () => {
    expect(VIEW).toContain('Você quis dizer');
    expect(VIEW).toContain('aplicarFiltros');
    expect(VIEW).toContain('useFiltrosTaloesUrl');
    expect(VIEW).toContain('Selecionar os ${codigosVisiveis.length}');
    expect(VIEW).toContain('data-marcar-listados');
    expect(VIEW).toContain('data-acao="gerar-taloes"');
    expect(VIEW).toContain('data-resumo-selecao');
    const BUSCA = read('src/lib/taloesBusca.ts');
    expect(BUSCA).toContain('distanciaEdicao');
    expect(BUSCA).toContain('f_cor');
    expect(BUSCA).toContain('f_tam');
    expect(BUSCA).not.toMatch(/supabase|rpc\(/i);
  });

  it('Ficha do card imprime só o talão aberto', () => {
    expect(VIEW).toContain('abrirPrevia([codigoTalao(selOp.op, selTalao.n)])');
    expect(VIEW).not.toMatch(/onImprimir=\{onImprimirOp \? \(\) => onImprimirOp\(selOp\)/);
  });

  it('Remessa e Montagem usam dados reais, sem trava de prévia', () => {
    expect(PAGE).toContain('useOsTaloesPainel');
    expect(PAGE).toContain('completarComponentes');
    expect(PAGE).not.toContain('depois da aprovação');
    expect(PAGE).not.toContain('só para as OPs novas');
    expect(PAGE).toContain('/producao/gestao');
    expect(PAGE).toContain("abaRaw !== 'gerenciamento'");
    expect(read('src/pages/GestaoTaloes.tsx')).toContain('podeVerGerenciamentoTaloes');
    expect(read('src/pages/GestaoTaloes.tsx')).toContain('ModoCorte');
    expect(read('src/App.tsx')).toContain('path: "producao/gestao"');
  });

  it('Pedidos aponta Fichas dos talões para a ficha nova e renomeia o legado', () => {
    expect(SALE).toContain('Fichas dos talões');
    expect(SALE).toContain('/producao/taloes?pv=');
    expect(SALE).toContain('Fichas de operador (legado)');
    expect(SALE).not.toContain('Ficha Montagem');
  });

  it('não usa <select> nativo nem inventa papel encarregado', () => {
    expect(read('src/components/taloes/GerenciamentoTaloes.tsx')).not.toMatch(/<select[\s>]/);
    expect(VIEW).not.toMatch(/<select[\s>]/);
    expect(read('src/lib/taloesComponentes.ts')).toContain('gerente');
    expect(read('src/__tests__/menuReorg.contract.test.ts')).toContain("'/producao/taloes'");
  });

  it('migration 70900 devolve componentes, relaxa a remessa e tem RPC leve', () => {
    expect(SQL).toContain('palmilhaPronto');
    expect(SQL).toContain('soladoPronto');
    expect(SQL).toContain('talao_cabedal_estado');
    expect(SQL).toContain('get_taloes_relatorio_semanal');
    expect(SQL).toContain("LANGUAGE sql\nSTABLE");
    expect(SQL).not.toContain('o.created_at >= v_cutover');
    expect(SQL).not.toContain('só talões de OPs novas');
    expect(SQL).toContain('talão inválido ou OP encerrada');
    expect(SQL).not.toMatch(/INSERT\s+INTO\s+public\.(service_orders|atelier_lots)/);
    expect(SQL).not.toMatch(/UPDATE\s+public\.(service_orders|atelier_lots)/);
    // a 70600 antiga permanece no histórico; a 70900 é que vale depois de aplicar
    expect(SQL_OS).toContain('só talões de OPs novas');
  });
});
