import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isRouteAllowed } from '@/hooks/useAccessControl';

const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8');
const base = { isAdmin: false, roles: ['producao'] as string[] };
const grant = (module: string) => [{ module, can_view: true }];

describe('Gestão: Fluxo entre setores + feito/falta nos lançamentos', () => {
  it('a aba Fluxo existe na Gestão, é só leitura e herda a permissão da Gestão (nunca a do operador de corte)', () => {
    const gestao = read('src/pages/GestaoTaloes.tsx');
    expect(gestao).toContain("const FluxoSetores = lazy(");
    expect(gestao).toMatch(/const podeFluxo = !ehOperador && \(previa \|\| canAccessRoute\('\/producao\/gestao\?aba=fluxo'\)\)/);
    expect(gestao).toContain("['fluxo', 'Fluxo', 'Fluxo entre setores', podeFluxo]");
    expect(gestao).toContain("const carregaLancar = aba === 'lancar' || aba === 'fluxo';");
    // Só quem tem o item Gestão abre o Fluxo; quem só tem Apontamento ou Central não.
    expect(isRouteAllowed('/producao/gestao?aba=fluxo', { ...base, perms: grant('/producao/gestao') })).toBe(true);
    expect(isRouteAllowed('/producao/gestao?aba=fluxo', { ...base, perms: grant('/producao/apontamento') })).toBe(false);
    expect(isRouteAllowed('/producao/gestao?aba=fluxo', { ...base, perms: grant('/producao/kanban') })).toBe(false);
  });

  it('o Fluxo reaproveita as fontes que já existem (talões do painel + ledger production_pointings), sem tabela nova', () => {
    const fluxo = read('src/components/taloes/FluxoSetores.tsx');
    expect(fluxo).toContain("useOrderPointings(");
    expect(fluxo).not.toMatch(/supabase\.from\(/);
    const lib = read('src/lib/fluxoSetores.ts');
    expect(lib).toContain('progressoTalao');
    const hook = read('src/hooks/useOrderPointings.ts');
    expect(hook).toContain('order_lot_id, lot_size_breakdown');
  });

  it('Lançar produção e Modo corte mostram feito/falta com o total (lista, card, painel e depois de salvar)', () => {
    const lanc = read('src/components/taloes/GestaoLancamento.tsx');
    expect(lanc).toContain('<FeitoFalta');
    expect(lanc).toContain('data-confirmacao-lancamento');
    expect(lanc).toContain('<GradePedido');
    const corte = read('src/components/taloes/ModoCorte.tsx');
    expect(corte).toContain('<FeitoFalta');
    expect(corte).toContain('data-ultimo-lancamento');
    expect(corte).toContain('<GradePedido');
    expect(corte).toContain('data-ultimo-por-setor');
    expect(corte).not.toContain('agora (já salvo)');
    const gestao = read('src/pages/GestaoTaloes.tsx');
    expect(gestao).toContain('useMinWidth(768)');
    expect(gestao).toContain('!ehOperador && isIpadOuDesktop &&');
  });

  it('feito/falta usa a mesma unidade e conta do botão Conferir fichas: o lançamento continua só por fichas', () => {
    const lanc = read('src/components/taloes/GestaoLancamento.tsx');
    expect(lanc).toContain('distribuirFichas(linha.itens, fichas)');
    // O ajuste por número que já existia fica recolhido; nenhuma aba nova de preenchimento por tamanho.
    expect(lanc).toContain('data-ajuste-numero');
    expect(lanc).not.toMatch(/role="tablist"[^>]*aria-label="Como lançar"/);
  });
  it('erro ao gravar nunca é silencioso: aviso na tela (toast) e no resumo, e o saldo do banco limita o lançamento antes', () => {
    const gestao = read('src/pages/GestaoTaloes.tsx');
    expect(gestao).toContain('Não lançou:');
    const corte = read('src/components/taloes/ModoCorte.tsx');
    expect(corte).toContain('data-erro-lancar');
    expect(corte).toContain('data-resumo-limitado');
    expect(read('supabase/migrations/20270104040000_apontar_talao_lote_limitar_saldo.sql')).toContain('p_limitar_ao_saldo');
    expect(read('src/lib/modoCorte.ts')).toContain('ajustarAoSaldoDoBanco(partes, setor)');
  });
});
