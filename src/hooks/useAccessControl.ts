import { useMemo } from 'react';
import { useCurrentUserRoles, useCurrentUserPermissions } from './useUserManagement';
import { useAuth } from './useAuth';
import { grantableDestinations, getNavigationHub } from '@/data/navigation';
import { useOperadorCorteScope } from './useOperadorCorte';
import { rotaLiberadaParaOperador } from '@/lib/lancamentosHistorico';
import { canSeeField, cloneDefaults, isPermissoesV2, profileFromLegacyRoles } from '@/lib/permissionModel';

/**
 * Route-to-module mapping.
 * Each route prefix is mapped to a module key used for access control.
 */
const ROUTE_MODULE_MAP: Record<string, string> = {
  '/conferencia-saida': 'expedicao',
  '/estoque/historico': 'estoque',
  '/estoque/qualidade': 'estoque',
  '/estoque/inventario': 'estoque',
  // Menu único de Estoque (05/12/2026): abas/vistas concedíveis e do Cmd+K.
  // As rotas antigas (/grupos, /reservas-estoque, /ajuste-estoque, /unit-audit,
  // /estoque/qualidade, /estoque/inventario) seguem mapeadas abaixo como redirect.
  '/estoque?tab=conversion': 'estoque',
  '/estoque?tab=contagem': 'estoque',
  '/estoque?tab=entrada': 'estoque',
  '/estoque?tab=ajuste': 'estoque',
  '/estoque?tab=ajuste&vista=planilha': 'estoque',
  '/estoque?tab=saldo&vista=reservas': 'estoque',
  '/estoque?tab=saldo&vista=zerados': 'estoque',
  '/estoque?tab=saldo&vista=organizar': 'estoque',
  '/estoque?tab=ajuste&vista=qualidade': 'estoque',
  '/estoque?tab=historico': 'estoque',
  '/estoque?tab=analises': 'estoque',
  '/estoque?tab=analises&vista=abc': 'estoque',
  '/estoque?tab=analises&vista=unidades': 'estoque',
  '/compras/alcadas': 'financeiro',
  '/compras/inspecao': 'financeiro',
  '/compras/pendencias-material': 'financeiro',
  '/compras/entrada-nf': 'financeiro',
  '/references': 'produtos',
  '/dashboard': 'dashboard',
  '/a-fazer': 'dashboard',
  '/pcp': 'producao',
  // Deep-links do hub do PCP (itens de menu/Cmd+K apontam direto pra aba)
  '/pcp?tab=setores': 'producao',
  '/pcp?tab=quadro&modo=matriz': 'producao',
  '/pcp?tab=quadro&modo=cartoes': 'producao',
  '/pcp?tab=quadro&modo=timeline': 'producao',
  '/pcp?tab=quadro&modo=lote': 'producao',
  '/estoque': 'estoque',
  '/grupos': 'estoque',
  '/fichas-tecnicas': 'produtos',
  '/engenharia/corte-de-tiras': 'produtos',
  '/fichas-tecnicas/padroes': 'produtos', // ferramenta de padrões da Engenharia
  '/engenharia/fichas-rascunho': 'produtos',
  '/engenharia/materiais-base': 'produtos',
  '/atelie': 'produtos', // Ateliê — cabedal complexo (rua)
  '/escalonamento': 'produtos',
  '/tiras-artesanais': 'produtos',
  '/calculadora-tiras': 'produtos',
  '/orders': 'ordens',
  '/setores': 'ordens',
  '/shop-floor': 'ordens',
  '/pcp-dashboard': 'producao',
  '/picking': 'ordens',
  '/mrp': 'producao',
  // '/wip-control' e '/cycle-count' saíram no L4 (29/07/2026): os dois aliases
  // levavam a uma tela semanticamente diferente do que o nome prometia.
  '/ajuste-estoque': 'estoque',
  '/order-flow-audit': 'ordens',
  '/labels': 'expedicao',
  '/label-system': 'expedicao',
  '/etiquetagem-cliente': 'expedicao',
  '/entregas': 'expedicao',
  '/sales': 'vendas',
  // PWA do representante (/m, /m/new, /m/pending, /m/profile). Cria PV, então
  // recebe o MESMO módulo das telas de PV do desktop. Uma entrada cobre as 4:
  // resolveModuleForPath casa por prefixo com fronteira '/' ou '?' — igual a
  // '/sales' cobrir '/sales/new'. Sem colisão com '/mrp', '/mdfe', '/manifests'
  // etc.: a fronteira impede '/m' de casar '/mrp', e chaves mais longas são
  // testadas antes.
  '/m': 'vendas',
  '/pronta-entrega': 'vendas',
  '/catalogo': 'vendas',
  '/sales-report': 'relatorios',
  '/suppliers': 'fornecedores',
  '/clients': 'clientes',
  '/grupos-economicos': 'clientes',
  '/finance': 'financeiro',
  '/companies': 'empresas_fiscal',
  '/nfe': 'nfe',
  '/contractors': 'terceirizados',
  '/employees': 'rh',
  '/timesheet': 'rh',
  '/time-control': 'rh',
  '/rh/payroll': 'rh_folha',
  '/payroll': 'rh_folha',
  '/purchase-orders': 'financeiro',
  '/purchase-orders/per-pv': 'financeiro',
  '/purchase-orders/itens': 'financeiro',
  // Menu único de Ordens de compra (05/12/2026): abas deep-linkadas, mesmo módulo do hub.
  '/purchase-orders/per-pv?aba=por-tipo': 'financeiro',
  '/purchase-orders/per-pv?aba=itens': 'financeiro',
  '/purchase-orders/per-pv?aba=todas': 'financeiro',
  '/purchase-orders/per-pv?aba=faltas': 'financeiro',
  '/purchase-orders/per-pv?aba=envio': 'financeiro',
  '/purchase-planning': 'financeiro',
  '/mrp-advanced': 'financeiro',
  '/pricing-calculator': 'financeiro',
  '/weekly-purchasing-plan': 'financeiro',
  '/comercial': 'vendas',
  '/engenharia': 'produtos',
  '/materiais': 'estoque',
  '/compras': 'financeiro',
  '/fiscal': 'nfe',
  '/producao': 'producao',
  '/producao/live': 'producao',
  '/producao/timeline': 'producao',
  '/producao/fluxo': 'producao',
  // Rotas do menu de Produção (remodelagem do motor diário, 0747cea) — todas
  // governadas pelo módulo 'producao', igual às demais /producao/*.
  '/producao/planejamento': 'producao',
  // Bookmark legado → redirect /atelie; mesmo módulo do Ateliê.
  '/producao/antecipacao': 'produtos',
  '/producao/sequencia': 'producao',
  '/producao/corte-lookahead': 'producao',
  '/producao/kanban': 'producao',
  '/producao/estouro': 'producao',
  '/producao/setores': 'producao',
  '/motor': 'producao',
  '/producao/taloes': 'producao',
  '/producao/gestao': 'producao',
  '/producao/apontamento': 'producao',
  '/producao/calculadora-grade': 'producao',
  '/producao/analises': 'producao',
  '/producao/produtividade': 'producao',
  '/relatorios/diario-producao': 'reports',
  '/relatorios/op': 'reports',
  '/relatorios/oee': 'reports',
  // Rota raiz /relatorios é admin-only (item aparece em systemItems da sidebar,
  // só visível para admins). Sub-rotas continuam acessíveis a gerente via
  // módulo 'reports'. Mantém consistência com NavigationAccessConsistency.test.
  '/relatorios': 'sistema',
  '/cost-policies': 'financeiro',
  '/cronoanalise': 'producao',
  '/producao/paradas': 'producao',
  '/producao/setup-times': 'producao',
  '/patrimonio': 'financeiro',
  '/relatorios/qualidade': 'reports',
  '/relatorios/refugo': 'reports',
  '/relatorios/semanal': 'reports',
  '/production-dashboard': 'producao',
  '/financeiro': 'financeiro',
  '/financeiro?tab=accounts': 'financeiro', // item "Contas (AR/AP)" deep-linka a aba; mesmo módulo
  '/rh': 'rh',
  '/transporte': 'expedicao',
  '/embalagens': 'expedicao',
  '/optimized-production': 'producao',
  '/capacity-planning': 'producao',
  '/gargalos': 'producao',
  // Hub unificado "Terceirizados" (rota canônica /terceirizados): Na Rua + OS +
  // Planejamento + Prestadores + Relatório. Governado pelo módulo
  // 'terceirizados' (mesmo do antigo /contractors) — e o papel 'producao' recebe
  // esse módulo em ROLE_MODULES, então quem acessava QUALQUER uma das duas telas
  // antigas continua com acesso.
  '/terceirizados': 'terceirizados',
  '/terceirizados?tab=os-ativas': 'terceirizados',
  '/terceirizados?tab=gestao': 'terceirizados',
  '/ordens-servico': 'terceirizados',       // atalho no menu Compras → aba OS do hub
  '/terceiros': 'terceirizados',            // nome canônico anterior → redireciona pro hub
  '/terceiros-na-rua': 'terceirizados',     // legado → redireciona pro hub
  '/terceiros/relatorios': 'terceirizados', // legado → redireciona pro hub
  '/rh/pendencias-ponto': 'rh', // redirect legado → /rh?tab=ponto&subtab=corrigir
  '/rh?tab=ponto&subtab=corrigir': 'rh',
  '/rh?tab=ponto&subtab=pendencias': 'rh', // alias → corrigir
  '/rh?tab=ponto&subtab=manual': 'rh', // alias → corrigir
  '/rh/fechamento-semanal': 'rh',
  '/rh/ausencias': 'rh', // redirect legado → Corrigir
  '/producao/visao-agregada': 'producao',
  '/inventory': 'estoque',
  '/production': 'producao',
  '/quality': 'producao',
  '/groups': 'produtos',
  '/stock-history': 'estoque',
  '/component-sheets': 'produtos',
  '/orders/summary': 'ordens',
  '/orders/grouped-summary': 'ordens',
  '/artisanal-recipes': 'produtos',
  '/expedicao': 'expedicao',
  '/silk-registrations': 'produtos',
  '/silks': 'produtos',
  '/consumo-base': 'produtos',
  '/reservas-estoque': 'estoque',
  '/custos-insumos': 'estoque',
  '/imagens-cores': 'produtos',
  '/solados': 'produtos',
  '/rh?tab=folha': 'rh_folha',
  '/rh?tab=relatorios': 'rh',
  '/rh?tab=funcionarios': 'rh',
  '/rh?tab=ponto': 'rh',
  '/rh?tab=banco-horas': 'rh',
  // Páginas novas da Onda 1-7 (adicionadas em mai/2026)
  '/price-lists': 'vendas',
  '/crm': 'vendas',
  '/notas': 'vendas',
  '/tarefas': 'vendas',
  '/sac': 'vendas',
  '/forecast': 'vendas',
  '/centro-controle': 'producao',
  '/imprimir-fichas': 'producao',
  '/expedicao/ficha-conferencia': 'expedicao',
  '/bipar': 'producao',
  '/fichas-montadores': 'ficha_montadores',
  '/quotations': 'financeiro',
  '/manifests': 'expedicao',
  '/transporters': 'expedicao',
  '/delivery-tracking': 'expedicao',
  '/picking-sessions': 'expedicao',
  '/cte': 'financeiro',
  '/mdfe': 'financeiro',
  '/cnab': 'financeiro',
  '/bank-reconciliation': 'financeiro',
  '/sped': 'financeiro',
  '/sped/bloco-k': 'financeiro',
  '/perfis-tributarios': 'financeiro',
  '/apuracao-impostos': 'financeiro',
  '/lgpd': 'sistema',
  '/security': 'sistema',
  // System pages — admin only
  '/admin/aprovacao-ordens-compra': 'sistema',
  '/settings': 'sistema',
  '/automations': 'sistema',
  '/system-monitor': 'sistema',
  '/reports': 'sistema',
  '/audit-logs': 'sistema',
  '/system-diagnostics': 'sistema',
  // Alias → /estoque?tab=analises&vista=unidades (mesmo módulo do destino)
  '/unit-audit': 'estoque',
  '/navigation-audit': 'sistema',

  // ── Aliases legados ───────────────────────────────────────────────────
  // Não renderizam tela: só redirecionam. Mesmo assim precisam de módulo,
  // porque `isRouteAllowed` passou a NEGAR rota não classificada (fail-closed,
  // 29/07/2026). Cada um recebe o módulo do seu DESTINO — assim o alias nunca
  // é mais permissivo nem mais restritivo que a tela pra onde ele leva.
  // Ao aposentar um alias, apague a linha daqui junto.
  '/technical-sheets': 'produtos',
  '/products': 'estoque',
  '/consumo-material': 'estoque',
  '/stock': 'estoque',
  '/pedidos': 'vendas',
  '/pedidos-venda': 'vendas',
  '/ordens-de-producao': 'ordens',
  '/ordens': 'ordens',
  '/lead-time': 'producao',
  '/modules': 'producao',
  '/modules/reports': 'vendas',   // leva a /comercial, não à produção
  '/corte': 'producao',
  '/costura': 'producao',
  '/aviamento': 'producao',
  '/montagem': 'producao',
  '/solagem': 'producao',
  '/acabamento': 'producao',
  '/fornecedores': 'fornecedores',
  '/clientes': 'clientes',
  '/ponto': 'rh',
  '/auditoria': 'sistema',
  '/diagnostico': 'sistema',
  '/monitoramento': 'sistema',
};

/**
 * Modules each role can access.
 */
export const ROLE_MODULES: Record<string, string[]> = {
  admin: ['*'], // all
  gerente: [
    'dashboard', 'estoque', 'produtos', 'ordens', 'vendas', 'clientes',
    'relatorios', 'financeiro', 'nfe', 'empresas_fiscal',
    'fornecedores', 'terceirizados', 'rh', 'rh_folha',
    'producao', 'expedicao', 'ficha_montadores', 'ficha_pagamento',
  ],
  producao: [
    'dashboard', 'estoque', 'produtos', 'ordens', 'producao', 'vendas', 'expedicao', 'ficha_montadores',
    // 'terceirizados': o hub /terceiros (Na Rua + cadastro de contratadas) é função
    // operacional de produção. Antes a produção via /terceiros pelo módulo 'producao';
    // como o hub passou a ser governado por 'terceirizados', concedemos aqui pra não
    // tirar acesso de ninguém na unificação.
    'terceirizados',
  ],
  almoxarifado: [
    'dashboard', 'estoque',
  ],
  comercial: [
    'dashboard', 'vendas', 'clientes', 'relatorios',
  ],
  consulta: [
    'dashboard', 'estoque', 'produtos', 'ordens', 'vendas', 'clientes',
    'relatorios', 'financeiro', 'nfe', 'empresas_fiscal', 'fornecedores',
    'terceirizados', 'rh', 'producao', 'expedicao', 'ficha_montadores',
  ],
  // Operador NF-e: emite/cancela NF + vê PVs com valores + cadastra clientes/empresas.
  // Não tem acesso a AR/AP/DRE/bancos/folha.
  nfe_operator: [
    'dashboard', 'vendas', 'clientes', 'nfe', 'empresas_fiscal',
  ],
  // RH: cadastros, ponto, banco de horas, escalas, faltas. SEM folha de pagamento
  // (gera financial_entries, restrito a admin).
  rh: [
    'dashboard', 'rh', 'terceirizados', 'ficha_montadores',
  ],
};

/**
 * Roles que NÃO podem ver valores financeiros (preços, totais, comissão,
 * faturamento) nas telas de vendas. Usado pra esconder colunas/campos sem
 * remover a navegação. Produção e operador NF-e enquadram-se aqui pra
 * diferentes razões: produção não decide preço (informação irrelevante);
 * operador NF-e tem acesso a valores mas não a fluxo financeiro completo —
 * e o nfe_operator NÃO entra aqui porque PRECISA ver valor pra emitir NF.
 */
const ROLES_BLOCKED_FROM_FINANCIAL_VALUES = new Set(['producao', 'almoxarifado']);

function getAllowedModules(roles: string[]): Set<string> {
  const modules = new Set<string>();
  for (const role of roles) {
    const mods = ROLE_MODULES[role];
    if (!mods) continue;
    if (mods.includes('*')) return new Set(['*']);
    mods.forEach(m => modules.add(m));
  }
  return modules;
}

// Módulos que só admin acessa — nunca liberáveis por role/granular a outros.
const ADMIN_ONLY_MODULES = new Set(['sistema', 'financeiro_admin']);

// Caminhos de TODOS os destinos concedíveis — usado pra resolver o "dono" de
// uma rota navegada no modo granular por item. Calculado uma vez.
const ALL_MENU_PATHS: string[] = grantableDestinations.map((i) => i.path);

function resolveCanonicalAliasOwner(path: string): string | null {
  const [pathname, query = ''] = path.split('?');
  if (pathname === '/label-system' && new URLSearchParams(query).get('tab') === 'client-import') {
    return '/etiquetagem-cliente';
  }
  // Apontamento e Central moram dentro da Gestão (abas "Apontar por setor" e "Quadro"): quem tem o
  // item Apontamento (ou Central) abre a aba, sem precisar do item Gestão; o grant de Gestão não abre as abas.
  if (pathname === '/producao/gestao') {
    const aba = new URLSearchParams(query).get('aba');
    if (aba === 'setores') return '/producao/apontamento';
    // Quadro = ex-Central de Produção: quem tem o item Central abre a aba.
    if (aba === 'quadro') return '/producao/kanban';
  }
  if (pathname === '/calculadora-tiras' || pathname === '/artisanal-recipes') {
    return '/tiras-artesanais';
  }
  if (pathname === '/terceirizados' && ['recipes', 'tiras'].includes(new URLSearchParams(query).get('tab') ?? '')) {
    return '/tiras-artesanais';
  }
  return null;
}

/** Módulo associado a uma rota (maior prefixo do ROUTE_MODULE_MAP que casa). */
export function resolveModuleForPath(path: string): string | null {
  const aliasOwner = resolveCanonicalAliasOwner(path);
  if (aliasOwner) return ROUTE_MODULE_MAP[aliasOwner] || null;
  const matchedKey = Object.keys(ROUTE_MODULE_MAP)
    .sort((a, b) => b.length - a.length)
    .find((prefix) => path === prefix || path.startsWith(prefix + '/') || path.startsWith(prefix + '?'));
  return matchedKey ? ROUTE_MODULE_MAP[matchedKey] : null;
}

/** Destino concedível "dono" de uma rota = maior path concedível que é prefixo dela.
 *  Garante que liberar "/estoque" NÃO libere o item irmão "/estoque/historico"
 *  (que tem item próprio), mas cubra sub-rotas sem item próprio (/estoque/x). */
export function resolveMenuOwner(path: string, allMenuPaths: string[] = ALL_MENU_PATHS): string | null {
  const aliasOwner = resolveCanonicalAliasOwner(path);
  if (aliasOwner && allMenuPaths.includes(aliasOwner)) return aliasOwner;
  let best: string | null = null;
  for (const p of allMenuPaths) {
    if (path === p || path.startsWith(p + '/') || path.startsWith(p + '?')) {
      if (best === null || p.length > best.length) best = p;
    }
  }
  return best;
}

/** Ações controláveis por área/tela (module = path). 'view' governa a rota. */
export type PermissionAction = 'view' | 'create' | 'edit' | 'delete';

export interface PermRow {
  module: string;
  can_view: boolean;
  can_create?: boolean;
  can_edit?: boolean;
  can_delete?: boolean;
}

export interface RouteAccessInput {
  isAdmin: boolean;
  roles: string[];
  /** Linhas de user_permissions (module pode ser key de módulo OU path '/...'). */
  perms: PermRow[];
  allMenuPaths?: string[];
  /** Operador de corte (setores liberados). Restringe a Gestão › Modo corte; admin ignora. */
  operadorSectors?: readonly string[] | null;
}

/**
 * Regra ÚNICA de acesso a uma rota (pura/testável). Usada pelo usuário logado
 * (useAccessControl) e pra pré-marcar o painel de permissões de OUTRO usuário.
 *
 * Precedência:
 *   1. admin → tudo.
 *   2. módulos admin-only (sistema) → só admin; rh_folha → admin/gerente.
 *   3. dashboard → sempre liberado (tela inicial).
 *   4. tem permissão granular (rows em user_permissions):
 *        - libera se o ITEM dono da rota está liberado por PATH, OU
 *        - (retrocompat) se o MÓDULO da rota está liberado por key.
 *      Caso contrário, bloqueia (allow-list estrita — "só os selecionados").
 *   5. sem granular → RBAC por role (comportamento legado).
 */
export function isRouteAllowed(path: string, input: RouteAccessInput): boolean {
  const { isAdmin, roles, perms } = input;
  const allMenuPaths = input.allMenuPaths ?? ALL_MENU_PATHS;
  if (isAdmin || roles.includes('admin')) return true;
  // Operador de corte: só a Gestão (Modo corte dos seus setores). Vence papéis e grants.
  if (input.operadorSectors && input.operadorSectors.length > 0) return rotaLiberadaParaOperador(path);

  // Hub canônico: liberado se ≥1 filho for liberado (Modo 2+3).
  // Só a landing exata (`/rh`, não `/rh?tab=…`) entra aqui — senão o filho
  // que compartilha o pathname reentra no hub e estoura a pilha.
  const hub = getNavigationHub(path);
  if (hub && path === hub.path) {
    if (hub.children.some((child) => isRouteAllowed(child.path, input))) return true;
  }

  const mod = resolveModuleForPath(path);
  // Gates admin-only valem em QUALQUER modo (não-admin chega aqui).
  if (mod && ADMIN_ONLY_MODULES.has(mod)) return false;
  if (mod === 'rh_folha' && !roles.includes('gerente')) return false;

  if (path === '/dashboard' || mod === 'dashboard') return true;

  const view = perms.filter((p) => p.can_view).map((p) => p.module);
  const grantedPaths = new Set(view.filter((m) => m.startsWith('/')));
  const grantedModules = new Set(view.filter((m) => !m.startsWith('/')));
  const hasGranular = grantedPaths.size > 0 || grantedModules.size > 0;

  if (hasGranular) {
    const owner = resolveMenuOwner(path, allMenuPaths);
    if (owner && grantedPaths.has(owner)) return true;
    if (mod && grantedModules.has(mod)) return true; // retrocompat módulo
    return false;
  }

  // Sem granular → RBAC por role (legado).
  //
  // FAIL-CLOSED desde 29/07/2026. Antes era `return true`: rota não classificada
  // era LIBERADA no modo legado e NEGADA assim que o usuário ganhasse qualquer
  // permissão granular — os dois modos discordavam sobre a mesma tela. Agora
  // rota sem módulo é negada nos dois, e classificar virou obrigação:
  // `check-navigation-access.mjs` falha o build em rota sob RouteGuard sem
  // entrada em ROUTE_MODULE_MAP, e os 25 aliases legados foram classificados
  // pelo módulo do destino.
  //
  // A URL inexistente NÃO passa por aqui: o RouteGuard deixa o catch-all
  // renderizar o NotFound, senão errar o endereço viraria "Acesso Restrito".
  if (!mod) return false;
  const roleMods = getAllowedModules(roles);
  if (roleMods.has('*')) return true;
  return roleMods.has(mod);
}

const ACTION_COL: Record<Exclude<PermissionAction, 'view'>, keyof PermRow> = {
  create: 'can_create',
  edit: 'can_edit',
  delete: 'can_delete',
};

/**
 * Pode executar uma AÇÃO (criar/editar/excluir) numa tela/área — regra pura.
 *
 * Precedência (alinhada com isRouteAllowed):
 *   0. Precisa PODER VER a tela; sem visão, nenhuma ação.
 *   1. admin → tudo.
 *   2. 'view' → delega pra isRouteAllowed.
 *   3. tem granular (rows por PATH com flags): usa a flag da AÇÃO na row dona.
 *        - grant legado por MÓDULO (key, sem flags de ação) → concede a ação
 *          (retrocompat: antes ver o módulo já dava tudo).
 *   4. sem granular → RBAC por role: ver a tela ⇒ pode agir (comportamento
 *      legado — não havia gate de ação antes desta feature).
 *
 * Backward-compat garantida pela migration: linhas antigas com can_view=true
 * foram backfilladas com as 3 ações=true, então usuários existentes não perdem
 * capacidade quando os gates passam a valer.
 */
/** Telas de produção onde "consulta" é só leitura (espelha can_execute_production_pointing). */
function ehTelaDeProducao(path: string): boolean {
  return path.startsWith('/producao') || path === '/orders' || path.startsWith('/orders/');
}

/** Papel 'consulta' sem gerente/produção: vê, não aponta. */
export function soConsulta(roles: readonly string[]): boolean {
  return roles.includes('consulta') && !roles.some((r) => r === 'gerente' || r === 'producao' || r === 'admin');
}

export function isActionAllowed(path: string, action: PermissionAction, input: RouteAccessInput): boolean {
  const { isAdmin, roles, perms } = input;
  if (isAdmin || roles.includes('admin')) return true;
  if (!isRouteAllowed(path, input)) return false; // sem ver, nada
  if (action === 'view') return true;

  const allMenuPaths = input.allMenuPaths ?? ALL_MENU_PATHS;
  const grantsView = perms.filter((p) => p.can_view);
  const hasGranular = grantsView.length > 0;
  // Consulta na produção: só com grant EXPLÍCITO da ação na tela (o banco faz igual).
  if (soConsulta(roles) && ehTelaDeProducao(path)) {
    if (!hasGranular) return false;
    const dono = resolveMenuOwner(path, allMenuPaths);
    const row = dono ? perms.find((p) => p.module === dono && p.can_view) : undefined;
    return !!row && row[ACTION_COL[action]] === true;
  }
  // RBAC legado (sem rows): ver a tela já concedia todas as ações.
  if (!hasGranular) return true;

  const owner = resolveMenuOwner(path, allMenuPaths);
  const pathRow = owner ? perms.find((p) => p.module === owner && p.can_view) : undefined;
  if (pathRow) {
    const v = pathRow[ACTION_COL[action]];
    // Coluna AUSENTE (row legado, gravado antes das colunas de ação existirem,
    // ou lido de cache pré-migration) => trata como acesso completo (semântica
    // antiga: ver a tela = poder tudo nela). Só NEGA quando a flag existe e é
    // explicitamente false — restrição salva pela matriz nova. Sem isso, um
    // usuário existente perderia ações no intervalo entre deploy e backfill.
    return v === undefined || v === null ? true : Boolean(v);
  }

  // Retrocompat: liberado por key de módulo (grant antigo sem split de ação).
  const mod = resolveModuleForPath(path);
  const grantedModules = new Set(grantsView.filter((p) => !p.module.startsWith('/')).map((p) => p.module));
  if (mod && grantedModules.has(mod)) return true;
  return false;
}

 export type PermissionStatus = 'loading' | 'ready' | 'error';
 
 export function useAccessControl() {
   const { user, loading: authLoading } = useAuth();
   const rolesQuery = useCurrentUserRoles();
   const { data: roles = [] } = rolesQuery;
   // Permissões granulares por usuário (sobrescrevem ROLE_MODULES quando
   // o admin marcou menus individuais no dialog de criação de usuário).
   // Se o user TEM rows em user_permissions, usamos só elas. Se NÃO tem,
   // caímos no RBAC tradicional via roles. Admin sempre vê tudo.
   const permsQuery = useCurrentUserPermissions();
   const { data: granularPerms = [] } = permsQuery;
   // Perfil Operador de corte (production_operator_scopes). Admin nunca é operador.
   const operadorQuery = useOperadorCorteScope(user?.id);
 
    // Cálculo do status de permissão.
    //
    // Regras importantes para evitar o banner de "Sessão Instável" indevido:
    // - Sem usuário logado → 'ready' (a guarda de auth cuidará do redirect).
    // - Se já temos roles em cache (mesmo que esteja revalidando ou tenha
    //   falhado uma revalidação), seguimos como 'ready' usando o cache.
    // - Só consideramos 'error' quando não há nenhum dado e a query falhou.
    const status: PermissionStatus = useMemo(() => {
      if (authLoading) return 'loading';
      if (!user) return 'ready';

      const hasCachedRoles = roles.length > 0;
      if (hasCachedRoles) return 'ready';

      // Sem cache: ainda buscando pela primeira vez
      if (rolesQuery.isPending || rolesQuery.fetchStatus === 'fetching') {
        return 'loading';
      }

      // Sem cache + falha definitiva
      if (rolesQuery.isError) return 'error';

      return 'ready';
    }, [authLoading, user, roles.length, rolesQuery.isPending, rolesQuery.fetchStatus, rolesQuery.isError]);
 
   const loading = status === 'loading';
   const isError = status === 'error';
   // Permissões do próprio usuário ainda na 1ª busca. Os gates de AÇÃO usam isto
   // pra NÃO liberar por RBAC (fail-open) antes dos grants granulares chegarem.
   const permsLoading = !!user && (
     (permsQuery.isPending && permsQuery.fetchStatus === 'fetching')
     || (operadorQuery.isPending && operadorQuery.fetchStatus === 'fetching')
   );
   // Grants do próprio usuário falharam SEM nenhum dado em cache. O guard de rota
   // usa isto pra NEGAR (em vez de cair no RBAC legado — fail-open da auditoria
   // P12): se o usuário tem allow-list restritiva mas ela não pôde ser lida,
   // conceder acesso pelo papel legado vazaria telas que a allow-list negaria.
   const permsError = !!user && (
     (permsQuery.isError && granularPerms.length === 0)
     || (operadorQuery.isError && operadorQuery.data === undefined)
   );


  const roleKeys = useMemo(() => roles.map(r => r.role), [roles]);
   const isAdmin = useMemo(() => roleKeys.includes('admin'), [roleKeys]);
  const operadorCorte = useMemo<string[] | null>(
    () => (!isAdmin && operadorQuery.data?.sectors?.length ? operadorQuery.data.sectors : null),
    [isAdmin, operadorQuery.data],
  );

  // Resolve módulos permitidos com precedência:
  //   1. Admin → '*' (tudo)
  //   2. Tem rows em user_permissions com can_view=true → usa essas
  //      (sobrescreve totalmente o RBAC, exceto admin)
  //   3. Senão → usa ROLE_MODULES baseado nas roles do user
  // Sem isso, admin não tinha como liberar SÓ "Pedido de Venda" pra alguém
  // que não fosse comercial — agora dá override granular.
  const allowedModules = useMemo<Set<string>>(() => {
    if (roleKeys.includes('admin')) return new Set(['*']);
    const granular = granularPerms.filter(p => p.can_view).map(p => p.module);
    if (granular.length > 0) {
      // dashboard sempre liberado pra qualquer user (tela inicial)
      return new Set(['dashboard', ...granular]);
    }
    return getAllowedModules(roleKeys);
  }, [roleKeys, granularPerms]);

  /**
   * Pode ver valores financeiros (preço unitário, total do PV, comissão).
   * Admin sempre vê. Produção/almoxarifado nunca veem (mesmo que tenham
   * acesso à página de Vendas pra contexto de produção).
   */
  const canSeeFinancialValues = useMemo(() => {
    if (isAdmin) return true;
    if (roleKeys.length === 0) return false;
    // PRÉVIA do modelo de permissões (desligada por padrão): campo sensível
    // 'pedido.valor' da matriz — padrão fechado, só quem tem grant explícito.
    if (isPermissoesV2()) {
      return canSeeField({ profile: profileFromLegacyRoles(roleKeys), state: cloneDefaults() }, 'pedido.valor');
    }
    // Bloqueia só quando TODAS as roles do usuário estão na blocklist.
    // Se ele acumula 'producao' + 'comercial', mantém acesso a valores
    // pelo papel comercial.
    return roleKeys.some(r => !ROLES_BLOCKED_FROM_FINANCIAL_VALUES.has(r));
  }, [isAdmin, roleKeys]);

  /** Check if a given route path is accessible.
   *  Modo granular por ITEM: rows em user_permissions (path '/...' ou key de
   *  módulo legado) viram allow-list estrita — só os menus selecionados pro
   *  usuário aparecem/abrem. Sem rows → RBAC por role (legado). */
  const canAccessRoute = (path: string): boolean => {
    if (!user) return false;
    return isRouteAllowed(path, { isAdmin, roles: roleKeys, perms: granularPerms, operadorSectors: operadorCorte });
  };

  /** Pode executar uma ação (view/create/edit/delete) numa tela/área. Admin
   *  sempre pode; sem rows granulares cai no RBAC legado (ver ⇒ agir). */
  const can = (path: string, action: PermissionAction = 'view'): boolean => {
    if (!user) return false;
    return isActionAllowed(path, action, { isAdmin, roles: roleKeys, perms: granularPerms, operadorSectors: operadorCorte });
  };

  /** Check if a module key is accessible. Mantido por compatibilidade de API
   *  (sem consumidores externos hoje). Path-grants não implicam módulo inteiro. */
  const canAccessModule = (moduleKey: string): boolean => {
    if (!user) return false;
    if (allowedModules.has('*')) return true;
    if (operadorCorte) return false;
    if (moduleKey === 'sistema' || moduleKey === 'financeiro_admin') return isAdmin;
    if (moduleKey === 'rh_folha') return isAdmin || roleKeys.includes('gerente');
    return allowedModules.has(moduleKey);
  };

  return {
    loading,
    isError,
    isAdmin,
    roles: roleKeys,
    canAccessRoute,
    canAccessModule,
    can,
    permsLoading,
    permsError,
    canSeeFinancialValues: canSeeFinancialValues && !operadorCorte,
    /** Setores do Operador de corte (null = não é operador). */
    operadorCorte,
  };
}

/**
 * Conveniência: resolve as 4 capacidades de uma tela/área de uma vez.
 * Uso: `const perm = useCan('/financeiro'); perm.canDelete && <BotãoExcluir/>`.
 * ⚠ Passe o path do ITEM DE MENU (o que a matriz grava), não uma rota-redirect.
 */
export function useCan(path: string) {
  const { can, loading, isAdmin, roles, permsLoading } = useAccessControl();
  // NÃO memoizar: `can` fecha sobre perms/roles que chegam async — memoizar por
  // deps incompletas congelava gates desatualizados (fail-open) e não recalculava
  // quando os grants chegavam. Recalcular a cada render é barato e sempre reflete
  // os grants atuais. Enquanto as permissões do próprio usuário carregam, um
  // não-admin pode ter restrições que ainda não chegaram → negar as AÇÕES até
  // saber (conservador). Admin não depende de perms (can() já curto-circuita).
  const actionsReady = isAdmin || !permsLoading;
  return {
    loading: loading || permsLoading,
    isAdmin,
    roles,
    canView: can(path, 'view'),
    canCreate: actionsReady && can(path, 'create'),
    canEdit: actionsReady && can(path, 'edit'),
    canDelete: actionsReady && can(path, 'delete'),
  };
}

export { ROUTE_MODULE_MAP };
