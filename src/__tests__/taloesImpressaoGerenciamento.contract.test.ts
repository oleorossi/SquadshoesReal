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
    expect(PAGE).toContain('somenteTalao');
    expect(PAGE).toContain("tipo: 'pedido'");
  });

  it('Ficha do card imprime só o talão aberto', () => {
    expect(VIEW).toContain('onImprimirTalao(selOp, selTalao.n)');
    expect(VIEW).not.toMatch(/onImprimir=\{onImprimirOp \? \(\) => onImprimirOp\(selOp\)/);
  });

  it('Remessa e Montagem usam dados reais, sem trava de prévia', () => {
    expect(PAGE).toContain('useOsTaloesPainel');
    expect(PAGE).toContain('completarComponentes');
    expect(PAGE).not.toContain('depois da aprovação');
    expect(PAGE).not.toContain('só para as OPs novas');
    expect(PAGE).toContain("id: 'gerenciamento'");
    expect(PAGE).toContain('podeVerGerenciamentoTaloes');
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
