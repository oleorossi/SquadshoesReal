/**
 * Menu único "Estoque" (/estoque?tab=…&vista=…) — pedido do Leonardo em
 * 05/12/2026 ("otimizar o menu de estoque"), no mesmo molde do menu único de
 * Ordens de compra (#861).
 *
 * Abas = o que a pessoa vai fazer: consultar o Saldo, dar Entrada, Contar,
 * Ajustar; e, só no iPad/computador, Histórico e Análises.
 *
 * Regra de 05/12/2026: no iPhone aparece só o operacional (saldo, entrada,
 * contagem, ajuste). Análises e relatórios (ABC, valor, gráficos) ficam no
 * iPad e no computador.
 *
 * Usado pela página (Index), pelos redirects do App, pelos favoritos e pelo
 * teste de contrato.
 */
export const ESTOQUE_PATH = '/estoque';

export const ESTOQUE_TABS = ['saldo', 'entrada', 'contagem', 'ajuste', 'historico', 'analises'] as const;
export type EstoqueTab = (typeof ESTOQUE_TABS)[number];

export interface EstoqueVista {
  value: string;
  label: string;
  /** Aparece no iPhone. */
  phone: boolean;
  /** Só para admin. */
  admin?: boolean;
}

export interface EstoqueTabDef {
  value: EstoqueTab;
  label: string;
  /** Frase curta do que se faz na aba (iPad/computador). */
  hint: string;
  /** Aparece no iPhone. */
  phone: boolean;
  vistas: EstoqueVista[];
}

export const ESTOQUE_TAB_DEFS: readonly EstoqueTabDef[] = [
  {
    value: 'saldo',
    label: 'Saldo',
    hint: 'Quanto tem e quanto está livre',
    phone: true,
    vistas: [
      { value: 'familia', label: 'Por família', phone: true },
      { value: 'zerados', label: 'Zerados', phone: true },
      { value: 'reservas', label: 'Reservas e em produção', phone: false },
      { value: 'lista', label: 'Cadastro de materiais', phone: false },
      { value: 'organizar', label: 'Organizar grupos', phone: false },
    ],
  },
  {
    value: 'entrada',
    label: 'Entrada',
    hint: 'Nota fiscal ou entrada avulsa',
    phone: true,
    vistas: [
      { value: 'nf', label: 'Nota fiscal (XML)', phone: true },
      { value: 'avulsa', label: 'Entrada avulsa', phone: true },
    ],
  },
  {
    value: 'contagem',
    label: 'Contagem',
    hint: 'Contar um material ou fazer a contagem cíclica',
    phone: true,
    vistas: [
      { value: 'material', label: 'Contar um material', phone: true },
      { value: 'ciclica', label: 'Contagem cíclica', phone: false },
    ],
  },
  {
    value: 'ajuste',
    label: 'Ajuste',
    hint: 'Planilha, saída, perda e bloqueio',
    phone: true,
    vistas: [
      { value: 'planilha', label: 'Planilha de contagem', phone: false },
      { value: 'material', label: 'Ajuste rápido', phone: true },
      { value: 'qualidade', label: 'Quarentena e bloqueio', phone: true },
      { value: 'recall', label: 'Recall de lote', phone: false },
    ],
  },
  {
    value: 'historico',
    label: 'Histórico',
    hint: 'Quem mexeu, quando e por quê',
    phone: false,
    vistas: [{ value: 'movimentos', label: 'Movimentos', phone: false }],
  },
  {
    value: 'analises',
    label: 'Análises',
    hint: 'Valor, curva ABC e unidades',
    phone: false,
    vistas: [
      { value: 'valor', label: 'Valor do estoque', phone: false },
      { value: 'abc', label: 'Curva ABC', phone: false },
      { value: 'unidades', label: 'Auditoria de unidades', phone: false },
      { value: 'log', label: 'Log de alterações', phone: false, admin: true },
      { value: 'onde-e-usado', label: 'Onde é usado', phone: false },
    ],
  },
];

const DEF_BY_TAB = new Map(ESTOQUE_TAB_DEFS.map((d) => [d.value, d]));

export function estoqueTabDef(tab: EstoqueTab): EstoqueTabDef {
  return DEF_BY_TAB.get(tab)!;
}

/**
 * `?tab=` antigo → aba + vista. Cobre os nomes da Fase 2 (29/11), das abas
 * anteriores (Materiais, Organização, Visão geral, Alertas, Auditoria de
 * unidades, Log) e os atalhos que outras telas ainda montam.
 */
export const ESTOQUE_TAB_ALIASES: Record<string, { tab: EstoqueTab; vista?: string }> = {
  saldos: { tab: 'saldo' },
  materials: { tab: 'saldo', vista: 'lista' },
  componentes: { tab: 'saldo', vista: 'lista' },
  consumables: { tab: 'saldo', vista: 'lista' },
  organization: { tab: 'saldo', vista: 'organizar' },
  organizacao: { tab: 'saldo', vista: 'organizar' },
  grupos: { tab: 'saldo', vista: 'organizar' },
  reservas: { tab: 'saldo', vista: 'reservas' },
  movimentar: { tab: 'ajuste', vista: 'material' },
  history: { tab: 'historico' },
  inventario: { tab: 'contagem', vista: 'ciclica' },
  relatorios: { tab: 'analises' },
  overview: { tab: 'analises', vista: 'valor' },
  report: { tab: 'analises', vista: 'valor' },
  painel: { tab: 'analises', vista: 'valor' },
  alerts: { tab: 'saldo', vista: 'zerados' },
  notifications: { tab: 'saldo', vista: 'zerados' },
  conversion: { tab: 'analises', vista: 'unidades' },
  'unit-audit': { tab: 'analises', vista: 'unidades' },
  conversoes: { tab: 'analises', vista: 'unidades' },
  unidades: { tab: 'analises', vista: 'unidades' },
  audit: { tab: 'analises', vista: 'log' },
  abc: { tab: 'analises', vista: 'abc' },
};

export interface EstoqueContext {
  phone: boolean;
  admin: boolean;
}

export interface ResolvedEstoque {
  tab: EstoqueTab;
  vista: string;
  /** Aba pedida não existe no iPhone (Histórico, Análises). */
  blockedOnPhone: boolean;
  /** A URL precisa ser reescrita (alias antigo ou vista inválida). */
  canonical: boolean;
}

/** Vistas visíveis para este aparelho/perfil. */
export function visibleVistas(tab: EstoqueTab, ctx: EstoqueContext): EstoqueVista[] {
  return estoqueTabDef(tab).vistas.filter((v) => (!ctx.phone || v.phone) && (!v.admin || ctx.admin));
}

export function visibleTabs(ctx: EstoqueContext): EstoqueTabDef[] {
  return ESTOQUE_TAB_DEFS.filter((d) => !ctx.phone || d.phone);
}

/** URL crua → aba e vista válidas. */
export function resolveEstoque(rawTab: string | null, rawVista: string | null, ctx: EstoqueContext): ResolvedEstoque {
  let tab: EstoqueTab = 'saldo';
  let vista: string | null = rawVista;
  let canonical = true;
  if (rawTab && (ESTOQUE_TABS as readonly string[]).includes(rawTab)) {
    tab = rawTab as EstoqueTab;
  } else if (rawTab && ESTOQUE_TAB_ALIASES[rawTab]) {
    const a = ESTOQUE_TAB_ALIASES[rawTab];
    tab = a.tab;
    vista = a.vista ?? rawVista;
    canonical = false;
  } else if (rawTab) {
    canonical = false;
  }
  // 06/12/2026: a planilha saiu de Contagem e foi para Ajuste.
  // Links antigos (?tab=contagem&vista=planilha) acompanham.
  if (tab === 'contagem' && vista === 'planilha') {
    tab = 'ajuste';
    vista = 'planilha';
    canonical = false;
  }

  const def = estoqueTabDef(tab);
  const blockedOnPhone = ctx.phone && !def.phone;
  const vistas = blockedOnPhone ? def.vistas : visibleVistas(tab, ctx);
  const ok = vistas.find((v) => v.value === vista);
  const finalVista = ok ? ok.value : vistas[0]?.value ?? def.vistas[0].value;
  if (vista && !ok) canonical = false;
  return { tab, vista: finalVista, blockedOnPhone, canonical };
}

/** Link para aba/vista preservando os demais parâmetros (filtros). */
export function estoqueHref(tab: EstoqueTab, vista?: string, params?: URLSearchParams | Record<string, string>): string {
  const p = new URLSearchParams(params instanceof URLSearchParams ? params : params ?? {});
  p.delete('tab');
  p.delete('vista');
  const head = new URLSearchParams({ tab });
  if (vista) head.set('vista', vista);
  const rest = p.toString();
  return `${ESTOQUE_PATH}?${head.toString()}${rest ? `&${rest}` : ''}`;
}

/**
 * Rota antiga → aba do Estoque, mantendo os filtros da URL. Ex.:
 * /reservas-estoque?filter=reserved → /estoque?tab=saldo&vista=reservas&filter=reserved.
 */
export function legacyEstoqueRedirect(pathname: string, search: string): string | null {
  const params = new URLSearchParams(search);
  const take = (tab: EstoqueTab, vista?: string, drop: string[] = []) => {
    drop.forEach((k) => params.delete(k));
    return estoqueHref(tab, vista, params);
  };
  switch (pathname) {
    case '/grupos':
      return take('saldo', 'organizar');
    case '/reservas-estoque':
      return take('saldo', 'reservas');
    case '/ajuste-estoque':
      return take('ajuste', 'planilha');
    case '/estoque/inventario': {
      const aba = params.get('tab');
      return aba === 'contagens' ? take('contagem', 'ciclica', ['tab']) : take('analises', 'abc', ['tab']);
    }
    case '/estoque/qualidade': {
      const aba = params.get('tab');
      return aba === 'recall' ? take('ajuste', 'recall', ['tab']) : take('ajuste', 'qualidade', ['tab']);
    }
    case '/estoque/historico':
      return take('historico');
    case '/unit-audit':
      return take('analises', 'unidades');
    default:
      return null;
  }
}

/** Rotas antigas que viram redirect (favoritos, busca, links). */
export const ESTOQUE_LEGACY_PATHS = [
  '/grupos',
  '/reservas-estoque',
  '/ajuste-estoque',
  '/estoque/inventario',
  '/estoque/qualidade',
  '/estoque/historico',
  '/unit-audit',
] as const;
