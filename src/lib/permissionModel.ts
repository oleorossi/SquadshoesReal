/**
 * PERMISSÕES v2 — "Pessoas e acesso" (prévia, 06/12/2026).
 *
 * Modelo simples: cada usuário recebe UM PERFIL pronto + os SETORES em que atua
 * (+ exceções pontuais). O perfil diz, tela a tela, o que a pessoa pode:
 *   V ver · L lançar · E editar · X excluir/cancelar · $ ver valores (R$)
 *
 * Camada pura/testável. A mesma matriz alimenta a tela Configurações › Pessoas
 * e acesso e é espelhada no banco pela migration
 * 20270106010000_permissoes_v2_pessoas_acesso.sql (NÃO aplicada), de onde
 * RLS / views mascaradas / RPCs passam a ler.
 *
 * PRÉVIA: atrás da chave perm_v2 (isPermissoesV2). Desligada = sistema de hoje.
 */

export type PermAction = 'ver' | 'lancar' | 'editar' | 'excluir' | 'valores';
export const PERM_ACTIONS: ReadonlyArray<{ key: PermAction; letter: string; label: string; hint: string }> = [
  { key: 'ver', letter: 'v', label: 'Ver', hint: 'Abre a tela e consulta' },
  { key: 'lancar', letter: 'l', label: 'Lançar', hint: 'Cria registros: pedido, apontamento, entrada…' },
  { key: 'editar', letter: 'e', label: 'Editar', hint: 'Altera o que já existe' },
  { key: 'excluir', letter: 'x', label: 'Excluir', hint: 'Cancela/exclui (fica no histórico)' },
  { key: 'valores', letter: '$', label: 'Ver R$', hint: 'Preços, custos, salários, totais' },
];
const ACTION_ORDER = PERM_ACTIONS.map((a) => a.letter).join('');

export type PermArea = 'Vendas' | 'Engenharia' | 'Produção' | 'Suprimentos' | 'Saída e fiscal' | 'Financeiro' | 'Pessoas' | 'Sistema';
export interface PermScreen {
  key: string;
  label: string;
  area: PermArea;
  /** O que entra na tela hoje (abas/rotas). */
  hint: string;
  /** Ações que fazem sentido na tela (as demais nem aparecem). */
  actions: string;
  /** O que o "$" revela nesta tela. */
  valuesHint?: string;
  /** Usa recorte por setor (Gestão, Talões…): a pessoa só lança nos setores dela. */
  bySector?: boolean;
  /** Tela que o iPhone mostra no modo "só operacional". */
  phone?: boolean;
  /** Só Administrador (não liberável por perfil). */
  adminOnly?: boolean;
}

export const PERM_SCREENS: ReadonlyArray<PermScreen> = [
  { key: 'painel', label: 'Painel e A fazer', area: 'Sistema', hint: 'Tela inicial, avisos, busca', actions: 'v', phone: true },
  { key: 'pedidos', label: 'Pedidos de venda', area: 'Vendas', hint: 'PV, itens, grade, faturamento, catálogo', actions: 'vlex$', valuesHint: 'Valor do pedido e dos itens, comissão, frete' },
  { key: 'cadastros', label: 'Clientes e fornecedores', area: 'Vendas', hint: 'Clientes, grupos, fornecedores', actions: 'vlex' },
  { key: 'fichas', label: 'Fichas técnicas', area: 'Engenharia', hint: 'Referências, BOM, cores, tiras, ateliê-cabedal', actions: 'vlex$', valuesHint: 'Preço de venda da sandália, custo, margem' },
  { key: 'gestao', label: 'Gestão da produção', area: 'Produção', hint: 'Lançar, Fluxo, Quadro, Por setor', actions: 'vlex', bySector: true, phone: true },
  { key: 'taloes', label: 'Talões e OP', area: 'Produção', hint: 'Gerar/imprimir talões, ordens de produção', actions: 'vlex', bySector: true, phone: true },
  { key: 'motor', label: 'Planejamento (Motor)', area: 'Produção', hint: 'Plano, agenda, análises', actions: 've' },
  { key: 'atelie', label: 'Ateliê e prestadores', area: 'Produção', hint: 'Na rua, OS, envio/retorno, saldo por prestador', actions: 'vlex$', valuesHint: 'Tarifa e valor pago ao prestador' },
  { key: 'estoque', label: 'Estoque', area: 'Suprimentos', hint: 'Saldo, Entrada, Contagem, Ajuste, Histórico, Análises', actions: 'vlex$', valuesHint: 'Custo de material', phone: true },
  { key: 'solados', label: 'Solados e Injeção', area: 'Suprimentos', hint: 'Saldo, solicitação de injeção, recebimento', actions: 'vlex', phone: true },
  { key: 'compras', label: 'Compras e OC', area: 'Suprimentos', hint: 'Ordens de compra, itens, entrada de NF', actions: 'vlex$', valuesHint: 'Valor da OC e preço de compra' },
  { key: 'expedicao', label: 'Expedição e etiquetas', area: 'Saída e fiscal', hint: 'Separação, etiquetas, conferência, saída', actions: 'vlex', phone: true },
  { key: 'fiscal', label: 'NF-e', area: 'Saída e fiscal', hint: 'Emitir, cancelar, devolução', actions: 'vlex$', valuesHint: 'Valores da nota' },
  { key: 'financeiro', label: 'Financeiro', area: 'Financeiro', hint: 'Contas a pagar/receber, fechamentos', actions: 'vlex$', valuesHint: 'Títulos, fechamentos e saldos' },
  { key: 'funcionarios', label: 'Funcionários', area: 'Pessoas', hint: 'Cadastro, setor, jornada, acesso ao sistema', actions: 'vlex$', valuesHint: 'Salário, diária, valor/par, PIX e CPF' },
  { key: 'ponto', label: 'Ponto e horas', area: 'Pessoas', hint: 'Relógio, correções, banco de horas, espelho', actions: 'vlex', bySector: true },
  { key: 'folha', label: 'Folha e pagamentos', area: 'Pessoas', hint: 'Folha, vales, pagamentos', actions: 'vlex$', valuesHint: 'Tudo da folha' },
  { key: 'usuarios', label: 'Usuários e permissões', area: 'Sistema', hint: 'Perfis, acessos, histórico, configurações', actions: 'vlex', adminOnly: true },
];

export type PhoneMode = 'completo' | 'operacional';
export interface PermProfile {
  key: string;
  label: string;
  short: string;
  description: string;
  /** Papel legado (app_role) que hoje cai neste perfil. */
  legacyRoles: string[];
  /** iPhone: tudo, ou só as telas operacionais (Gestão, Talões, Estoque…). */
  phone: PhoneMode;
  /** Perfil exige escolher setor(es). */
  needsSectors?: boolean;
}

export const PERM_PROFILES: ReadonlyArray<PermProfile> = [
  { key: 'admin', label: 'Administrador', short: 'Admin', description: 'Tudo, inclusive valores, usuários e permissões.', legacyRoles: ['admin'], phone: 'completo' },
  { key: 'gerencia', label: 'Gerência', short: 'Gerência', description: 'Toca a fábrica: produção, estoque, compras e pedidos. Sem R$ por padrão.', legacyRoles: ['gerente'], phone: 'completo' },
  { key: 'comercial', label: 'Comercial', short: 'Comercial', description: 'Pedidos e clientes, com valor do pedido e preço de venda.', legacyRoles: ['comercial'], phone: 'completo' },
  { key: 'financeiro', label: 'Financeiro', short: 'Financ.', description: 'Contas, NF-e, compras e folha — vê os valores.', legacyRoles: ['nfe_operator'], phone: 'completo' },
  { key: 'administrativo', label: 'Administrativo / RH', short: 'Adm/RH', description: 'Cadastro de funcionários e ponto. Sem salários nem folha.', legacyRoles: ['rh'], phone: 'completo' },
  { key: 'encarregado', label: 'Encarregado de setor', short: 'Encarr.', description: 'Lança e corrige a produção dos seus setores; vê o ponto da equipe.', legacyRoles: ['producao', 'almoxarifado'], phone: 'operacional', needsSectors: true },
  { key: 'operador', label: 'Operador de setor', short: 'Operador', description: 'Só lança a produção do próprio setor, pelo iPhone.', legacyRoles: [], phone: 'operacional', needsSectors: true },
  { key: 'corte', label: 'Corte', short: 'Corte', description: 'Modo corte da Gestão nos setores de corte. Nada além disso.', legacyRoles: [], phone: 'operacional', needsSectors: true },
  { key: 'consulta', label: 'Consulta', short: 'Consulta', description: 'Só olha: pedidos, fichas, produção e estoque. Sem R$.', legacyRoles: ['consulta'], phone: 'completo' },
];

/** Matriz: perfil → tela → letras (subconjunto de PermScreen.actions). */
export type Matrix = Record<string, Record<string, string>>;
export interface MatrixState { matrix: Matrix }

const ALL = (s: PermScreen) => s.actions;
const screen = (k: string) => PERM_SCREENS.find((s) => s.key === k);

/** Proposta padrão ("padrão fechado": o que não está aqui = sem acesso). */
export const DEFAULT_MATRIX: Matrix = {
  admin: Object.fromEntries(PERM_SCREENS.map((s) => [s.key, ALL(s)])),
  gerencia: {
    painel: 'v', pedidos: 'vle', cadastros: 'vle', fichas: 'vle', gestao: 'vlex', taloes: 'vlex', motor: 've',
    atelie: 'vle', estoque: 'vlex', solados: 'vlex', compras: 'vle', expedicao: 'vle', ponto: 'v', funcionarios: 'v',
  },
  comercial: { painel: 'v', pedidos: 'vle$', cadastros: 'vle', fichas: 'v$', estoque: 'v', expedicao: 'v', taloes: 'v' },
  financeiro: {
    painel: 'v', pedidos: 'v$', cadastros: 'vle', fichas: 'v', atelie: 'v$', estoque: 'v$', compras: 'vle$',
    fiscal: 'vlex$', financeiro: 'vlex$', funcionarios: 'v$', folha: 'vle$',
  },
  administrativo: { painel: 'v', funcionarios: 'vle', ponto: 'vlex', cadastros: 'v', expedicao: 'v' },
  encarregado: { painel: 'v', gestao: 'vle', taloes: 'vl', estoque: 'vl', solados: 'vl', expedicao: 'v', fichas: 'v', ponto: 'v' },
  operador: { painel: 'v', gestao: 'vl', taloes: 'v' },
  corte: { gestao: 'vl' },
  consulta: { painel: 'v', pedidos: 'v', fichas: 'v', gestao: 'v', taloes: 'v', motor: 'v', estoque: 'v', solados: 'v', compras: 'v', expedicao: 'v' },
};

export function cloneDefaults(): MatrixState {
  return { matrix: JSON.parse(JSON.stringify(DEFAULT_MATRIX)) as Matrix };
}

function normalize(letters: string, allowed: string): string {
  return ACTION_ORDER.split('').filter((l) => letters.includes(l) && allowed.includes(l)).join('');
}
function letterOf(a: PermAction): string {
  return PERM_ACTIONS.find((x) => x.key === a)!.letter;
}

export function hasAction(letters: string | undefined, action: PermAction): boolean {
  return !!letters && letters.includes(letterOf(action));
}

/**
 * Liga/desliga uma ação mantendo a coerência:
 *  - sem "ver" não sobra nada (tirar Ver zera a tela);
 *  - qualquer outra ação liga "ver" junto;
 *  - telas só-admin e o perfil Administrador não mudam.
 */
export function toggleAction(state: MatrixState, profile: string, screenKey: string, action: PermAction): MatrixState {
  const s = screen(screenKey);
  if (!s || profile === 'admin' || s.adminOnly) return state;
  const l = letterOf(action);
  if (!s.actions.includes(l)) return state;
  const cur = state.matrix[profile]?.[screenKey] ?? '';
  let next: string;
  if (cur.includes(l)) next = l === 'v' ? '' : cur.replace(l, '');
  else next = cur + l + (cur.includes('v') ? '' : 'v');
  next = normalize(next, s.actions);
  const row = { ...(state.matrix[profile] ?? {}) };
  if (next) row[screenKey] = next; else delete row[screenKey];
  return { matrix: { ...state.matrix, [profile]: row } };
}

export interface UserOverride { screen: string; allow?: string; deny?: string }
export interface EffectiveInput {
  profile: string | null;
  state: MatrixState;
  overrides?: UserOverride[];
}

/** Ações efetivas numa tela: perfil + "permitir" − "negar" ("negar" vence; sem V = nada). */
export function effectiveActions(input: EffectiveInput, screenKey: string): string {
  const s = screen(screenKey);
  if (!s || !input.profile) return '';
  if (input.profile === 'admin') return s.actions;
  if (s.adminOnly) return '';
  let letters = input.state.matrix[input.profile]?.[screenKey] ?? '';
  for (const o of input.overrides ?? []) {
    if (o.screen !== screenKey) continue;
    if (o.allow) letters += o.allow;
  }
  for (const o of input.overrides ?? []) {
    if (o.screen !== screenKey || !o.deny) continue;
    letters = letters.split('').filter((c) => !o.deny!.includes(c)).join('');
  }
  letters = normalize(letters, s.actions);
  return letters.includes('v') ? letters : '';
}

/**
 * Campos sensíveis usados pelas telas (SensitiveValue). Cada um pertence a uma
 * tela: vê quem tem "$" nela. Padrão fechado: chave desconhecida = oculto.
 */
export const SENSITIVE_FIELDS: ReadonlyArray<{ key: string; screen: string; label: string }> = [
  { key: 'pedido.valor', screen: 'pedidos', label: 'Valor do pedido e dos itens' },
  { key: 'pedido.comissao', screen: 'pedidos', label: 'Comissão e frete' },
  { key: 'ref.preco_venda', screen: 'fichas', label: 'Preço de venda da sandália' },
  { key: 'ref.custo', screen: 'fichas', label: 'Custo, margem e cálculo' },
  { key: 'atelie.tarifa', screen: 'atelie', label: 'Tarifa e valor do prestador' },
  { key: 'estoque.custo', screen: 'estoque', label: 'Custo de material' },
  { key: 'compras.valor_oc', screen: 'compras', label: 'Valor da OC e preço de compra' },
  { key: 'fiscal.valor', screen: 'fiscal', label: 'Valores da NF-e' },
  { key: 'fin.titulos', screen: 'financeiro', label: 'Títulos, fechamentos e saldos' },
  { key: 'rh.salario', screen: 'funcionarios', label: 'Salário, diária, valor/par, PIX e CPF' },
  { key: 'rh.folha', screen: 'folha', label: 'Folha e pagamentos' },
];

export function canSeeField(input: EffectiveInput, fieldKey: string): boolean {
  const f = SENSITIVE_FIELDS.find((x) => x.key === fieldKey);
  if (!f) return input.profile === 'admin';
  return effectiveActions(input, f.screen).includes('$');
}

/** Perfil sugerido a partir dos papéis de hoje (o de maior alcance vence). */
const LEGACY_PRIORITY = ['admin', 'gerente', 'nfe_operator', 'comercial', 'rh', 'producao', 'almoxarifado', 'consulta'];
export function profileFromLegacyRoles(roles: string[], opts: { corte?: boolean } = {}): string | null {
  if (roles.includes('admin')) return 'admin';
  if (opts.corte) return 'corte';
  for (const r of LEGACY_PRIORITY) {
    if (!roles.includes(r)) continue;
    const p = PERM_PROFILES.find((x) => x.legacyRoles.includes(r));
    if (p) return p.key;
  }
  return null;
}

/** Telas visíveis no iPhone para o perfil. */
export function phoneScreens(profileKey: string, state: MatrixState): string[] {
  const p = PERM_PROFILES.find((x) => x.key === profileKey);
  return PERM_SCREENS
    .filter((s) => effectiveActions({ profile: profileKey, state }, s.key))
    .filter((s) => !p || p.phone === 'completo' || s.phone)
    .map((s) => s.key);
}

export function profileSummary(state: MatrixState, profileKey: string) {
  const input = { profile: profileKey, state };
  let screens = 0; let writes = 0; let values = 0;
  for (const s of PERM_SCREENS) {
    const a = effectiveActions(input, s.key);
    if (!a) continue;
    screens++;
    if (/[lex]/.test(a)) writes++;
    if (a.includes('$')) values++;
  }
  return { screens, writes, values };
}

/** Diferença entre duas matrizes (resumo "o que vai mudar" antes de salvar). */
export function diffMatrix(a: MatrixState, b: MatrixState) {
  const changes: Array<{ profile: string; screen: string; from: string; to: string }> = [];
  for (const p of PERM_PROFILES) {
    if (p.key === 'admin') continue;
    for (const s of PERM_SCREENS) {
      const from = a.matrix[p.key]?.[s.key] ?? '';
      const to = b.matrix[p.key]?.[s.key] ?? '';
      if (from !== to) changes.push({ profile: p.key, screen: s.key, from, to });
    }
  }
  return changes;
}

/** Letras → texto curto ("Ver, Lançar e R$"). */
export function describeLetters(letters: string): string {
  const names = PERM_ACTIONS.filter((a) => letters.includes(a.letter)).map((a) => a.label);
  if (names.length <= 1) return names[0] ?? 'Sem acesso';
  return `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
}

/** Pendências do cadastro do funcionário (obrigatórios propostos). */
export interface PersonFlags {
  setor?: string | null; cargo?: string | null; tem_cpf?: boolean; tem_fone?: boolean;
  tem_jornada?: boolean; tem_id_relogio?: boolean; tem_pix?: boolean; tipo_pagto?: string | null;
}
export function missingFields(p: PersonFlags): string[] {
  const out: string[] = [];
  if (!p.setor) out.push('setor');
  if (!p.cargo) out.push('cargo');
  if (!p.tem_cpf) out.push('CPF');
  if (!p.tem_fone) out.push('telefone');
  if (!p.tem_jornada && p.tipo_pagto !== 'producao') out.push('jornada');
  if (!p.tem_id_relogio) out.push('ID do relógio');
  if (!p.tem_pix) out.push('PIX');
  return out;
}

/**
 * Chave da PRÉVIA no navegador. Desligada = sistema de hoje, sem mudança.
 * Ligar (admin/dev): localStorage.perm_v2 = '1' ou VITE_PERMISSOES_V2=1.
 */
export function isPermissoesV2(): boolean {
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem('perm_v2') === '1') return true;
  } catch { /* storage indisponível */ }
  return (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_PERMISSOES_V2 === '1';
}
