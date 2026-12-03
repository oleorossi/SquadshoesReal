import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HUBS, grantableDestinations, secondaryRoutes } from '@/data/navigation';
import { isRouteAllowed, resolveMenuOwner } from '@/hooks/useAccessControl';
import { canonicalizeFavorites } from '@/hooks/useMenuFavorites';
import { avisoApontamentoHref } from '@/lib/avisoHref';
import { rotaLiberadaParaOperador } from '@/lib/lancamentosHistorico';
import { searchScreens } from '@/lib/screenSearch';

const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8');
const base = { isAdmin: false, roles: ['producao'] as string[] };
const grant = (module: string) => [{ module, can_view: true }];

describe('unificação Gestão + Chão de Fábrica (Apontamento dentro da Gestão)', () => {
  it('a sidebar e o hub Produção não têm mais o item Apontamento; a Gestão continua', () => {
    const producao = HUBS.find((h) => h.path === '/producao')!;
    const paths = producao.children.map((c) => c.path);
    expect(paths).toContain('/producao/gestao');
    expect(paths).toContain('/producao/taloes');
    expect(paths).not.toContain('/producao/apontamento');
    expect(paths).not.toContain('/producao/kanban');
    expect(secondaryRoutes.map((r) => r.path)).not.toContain('/producao/apontamento');
    expect(secondaryRoutes.map((r) => r.path)).not.toContain('/producao/kanban');
  });

  it('o path do Apontamento continua concedível (portão do banco e permissões gravadas usam ele)', () => {
    expect(grantableDestinations.map((d) => d.path)).toContain('/producao/apontamento');
    // Idem a Central: o portão do banco (can_execute_production_pointing) e o useCan do quadro leem '/producao/kanban'.
    expect(grantableDestinations.map((d) => d.path)).toContain('/producao/kanban');
  });

  it('a Central de Produção não tem mais página nem rota própria: as duas rotas antigas redirecionam para a aba Quadro', () => {
    const app = read('src/App.tsx');
    expect(app).toMatch(/path: "producao\/kanban",\s*element: <LegacyRouteRedirect to="\/producao\/gestao\?aba=quadro" \/>/);
    expect(app).toMatch(/path: "\/producao\/kanban\/gestao",\s*element: \(\s*<ProtectedRoute>\s*<LegacyRouteRedirect to="\/producao\/gestao\?aba=quadro" \/>/);
    expect(app).not.toMatch(/<ProducaoKanban/);
    expect(app).toContain('LegacyRouteRedirect to="/producao/gestao?aba=quadro"');
    expect(read('src/pages/GestaoTaloes.tsx')).toContain("const QuadroProducao = lazy(() => import('./ProducaoKanbanGestao'));");
    expect(read('src/pages/PCPHub.tsx')).not.toContain('/producao/kanban');
    expect(canonicalizeFavorites([{ name: 'Central de Produção', path: '/producao/kanban' }]))
      .toEqual([{ name: 'Gestão · Quadro', path: '/producao/gestao?aba=quadro' }]);
  });

  it('a rota antiga redireciona para a aba da Gestão, sem tela própria nem import da página solta', () => {
    const app = read('src/App.tsx');
    expect(app).toMatch(/path: "producao\/apontamento",\s*element: <LegacyRouteRedirect to="\/producao\/gestao\?aba=setores" \/>/);
    expect(app).not.toContain('const ProducaoApontamento');
    expect(app).toContain('LegacyRouteRedirect to="/producao/gestao?aba=setores&sub=corte"');
    expect(app).not.toContain('to="/producao/apontamento');
  });

  it('avisos, PCP e favoritos antigos apontam direto para a aba (sem salto duplo)', () => {
    expect(avisoApontamentoHref()).toBe('/producao/gestao?aba=setores');
    expect(avisoApontamentoHref('Silk')).toBe('/producao/gestao?aba=setores&sub=silk');
    expect(read('src/pages/PCPHub.tsx')).not.toContain('/producao/apontamento');
    expect(canonicalizeFavorites([{ name: 'Apontamento', path: '/producao/apontamento' }]))
      .toEqual([{ name: 'Gestão · Apontar por setor', path: '/producao/gestao?aba=setores' }]);
  });

  it('permissão por perfil não muda: Apontamento abre a aba, Gestão abre o lançamento, um não vaza no outro', () => {
    const soApontamento = { ...base, perms: grant('/producao/apontamento') };
    expect(isRouteAllowed('/producao/gestao?aba=setores', soApontamento)).toBe(true);
    expect(isRouteAllowed('/producao/gestao?aba=setores&sub=corte', soApontamento)).toBe(true);
    expect(isRouteAllowed('/producao/gestao', soApontamento)).toBe(false);

    const soGestao = { ...base, perms: grant('/producao/gestao') };
    expect(isRouteAllowed('/producao/gestao', soGestao)).toBe(true);
    expect(isRouteAllowed('/producao/gestao?aba=setores', soGestao)).toBe(false);
    expect(resolveMenuOwner('/producao/gestao?aba=setores')).toBe('/producao/apontamento');
    expect(resolveMenuOwner('/producao/gestao')).toBe('/producao/gestao');

    // Sem grants granulares: papel produção (módulo "producao") abre as duas, como antes.
    expect(isRouteAllowed('/producao/gestao?aba=setores', { ...base, perms: [] })).toBe(true);
    expect(isRouteAllowed('/producao/gestao', { ...base, perms: [] })).toBe(true);
    expect(isRouteAllowed('/producao/gestao?aba=quadro', { ...base, perms: [] })).toBe(true);

    // Central: o item '/producao/kanban' abre só a aba Quadro (e as buscas ?q=OP que vêm do A fazer).
    const soCentral = { ...base, perms: grant('/producao/kanban') };
    expect(isRouteAllowed('/producao/gestao?aba=quadro', soCentral)).toBe(true);
    expect(isRouteAllowed('/producao/gestao?aba=quadro&q=OP-2026-06226', soCentral)).toBe(true);
    expect(isRouteAllowed('/producao/gestao', soCentral)).toBe(false);
    expect(isRouteAllowed('/producao/gestao?aba=setores', soCentral)).toBe(false);
    expect(isRouteAllowed('/producao/gestao?aba=quadro', soGestao)).toBe(false);
    expect(isRouteAllowed('/producao/gestao?aba=quadro', soApontamento)).toBe(false);
  });

  it('Operador de corte: só a rota da Gestão (que mostra só o Modo corte); o resto, inclusive o Apontamento antigo, é negado', () => {
    const op = { ...base, perms: [], operadorSectors: ['Palmilha · Fibra'] };
    expect(rotaLiberadaParaOperador('/producao/gestao?aba=setores')).toBe(true);
    expect(isRouteAllowed('/producao/kanban', op)).toBe(false);
    expect(isRouteAllowed('/producao/kanban/gestao', op)).toBe(false);
    expect(isRouteAllowed('/producao/apontamento', op)).toBe(false);
    expect(isRouteAllowed('/producao/gestao/historico', op)).toBe(false);
    const gestao = read('src/pages/GestaoTaloes.tsx');
    // A aba "por setor" nunca é montada para o operador (as telas dela leem tabelas bloqueadas pela RLS dele).
    expect(gestao).toMatch(/const podeSetores = !ehOperador/);
    expect(gestao).toMatch(/const podeQuadro = !ehOperador/);
    expect(gestao).toMatch(/const aba: AbaGestao \| null = ehOperador\s*\? 'lancar'/);
  });

  it('as abas só baixam os dados da aba aberta e a tela por setor fica em chunk separado', () => {
    const gestao = read('src/pages/GestaoTaloes.tsx');
    expect(gestao).toContain("const ApontarPorSetor = lazy(() => import('./Setores'));");
    expect(gestao).toContain('useTaloesPainel(!previa && carregaLancar)');
  });

  it('o Cmd+K acha a Gestão por "apontamento" e "chão de fábrica"', () => {
    for (const q of ['apontamento', 'chão de fábrica', 'apontar por setor', 'central', 'central de produção', 'kanban', 'fluxo entre setores', 'passo a passo']) {
      expect(searchScreens(q).map((h) => h.path), q).toContain('/producao/gestao');
    }
  });

  it('nenhum rótulo de menu ou aba chama algo de "Chão de fábrica" (só a descrição de perfil)', () => {
    expect(read('src/pages/Taloes.tsx')).not.toMatch(/label: 'Chão de fábrica'|sectionLabel="[^"]*Chão de fábrica/);
    expect(read('src/data/navigation.ts')).not.toMatch(/label: '[^']*Chão de F/i);
  });
});
