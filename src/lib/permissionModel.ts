/**
 * Modelo de permissões por SETOR (perfil) × MÓDULO × AÇÃO + camada de CAMPOS
 * SENSÍVEIS. Camada pura/testável — a mesma matriz alimenta a tela de gestão
 * (Configurações › Permissões) e, quando a migration
 * 20270101075000_permissoes_matriz_campos_sensiveis.sql for aplicada, é
 * espelhada no banco (tabelas permission_*), de onde RLS/views/RPCs leem.
 *
 * PRÉVIA: nada aqui é lido pelo guard de rotas atual (useAccessControl). A
 * matriz abaixo é a PROPOSTA padrão ("padrão fechado": sem grant = sem acesso).
 */

/** Ações possíveis num módulo. `excluir` = remover/cancelar com histórico. */
export type PermAction = 'ver' | 'criar' | 'editar' | 'excluir' | 'aprovar';
export const PERM_ACTIONS: ReadonlyArray<{ key: PermAction; letter: string; label: string }> = [
  { key: 'ver', letter: 'v', label: 'Ver' },
  { key: 'criar', letter: 'c', label: 'Criar' },
  { key: 'editar', letter: 'e', label: 'Editar' },
  { key: 'excluir', letter: 'x', label: 'Excluir' },
  { key: 'aprovar', letter: 'a', label: 'Aprovar' },
];

export interface PermModule {
  key: string;
  label: string;
  hint: string;
  /** Ações que fazem sentido no módulo (as demais nem aparecem na matriz). */
  actions: PermAction[];
}

export const PERM_MODULES: ReadonlyArray<PermModule> = [
  { key: 'pedidos', label: 'Pedidos de venda', hint: 'PV, itens, grade, faturamento', actions: ['ver', 'criar', 'editar', 'excluir', 'aprovar'] },
  { key: 'fichas', label: 'Fichas técnicas e Referências', hint: 'Ficha, BOM, cores, cabedal', actions: ['ver', 'criar', 'editar', 'excluir', 'aprovar'] },
  { key: 'op_taloes', label: 'OP e Talões', hint: 'Ordens de produção, setores, talões', actions: ['ver', 'criar', 'editar', 'excluir', 'aprovar'] },
  { key: 'lancar', label: 'Lançar produção', hint: 'Apontar talão, parcial, retrabalho', actions: ['ver', 'criar', 'editar', 'excluir'] },
  { key: 'atelie', label: 'Ateliê, OS e prestadores', hint: 'Envio/retorno, OS, saldo por prestador', actions: ['ver', 'criar', 'editar', 'excluir', 'aprovar'] },
  { key: 'estoque', label: 'Estoque', hint: 'Saldo, movimentos, contagem, ajuste', actions: ['ver', 'criar', 'editar', 'excluir', 'aprovar'] },
  { key: 'compras', label: 'Compras e OC', hint: 'Necessidade, OC, entrada de nota', actions: ['ver', 'criar', 'editar', 'excluir', 'aprovar'] },
  { key: 'financeiro', label: 'Financeiro', hint: 'Títulos, fechamentos, contas a pagar/receber', actions: ['ver', 'criar', 'editar', 'excluir', 'aprovar'] },
  { key: 'expedicao', label: 'Expedição', hint: 'Conferência, romaneio, envio', actions: ['ver', 'criar', 'editar', 'excluir', 'aprovar'] },
  { key: 'fiscal', label: 'Fiscal / NF-e', hint: 'Emitir, cancelar, devolução', actions: ['ver', 'criar', 'editar', 'excluir', 'aprovar'] },
  { key: 'cadastros', label: 'Cadastros', hint: 'Clientes, fornecedores, prestadores, materiais', actions: ['ver', 'criar', 'editar', 'excluir'] },
  { key: 'rh', label: 'RH e Ponto', hint: 'Funcionários, ponto, folha', actions: ['ver', 'criar', 'editar', 'excluir', 'aprovar'] },
  { key: 'config', label: 'Configurações e Usuários', hint: 'Usuários, permissões, parâmetros', actions: ['ver', 'criar', 'editar', 'excluir'] },
];

export interface PermProfile {
  key: string;
  label: string;
  short: string;
  description: string;
  /** Papel legado (app_role) que já cai neste perfil. null = perfil novo. */
  legacyRole: string | null;
  /** Cor semântica do selo do perfil (tokens do design system). */
  tone: 'primary' | 'warning' | 'success' | 'info' | 'muted' | 'destructive';
}

export const PERM_PROFILES: ReadonlyArray<PermProfile> = [
  { key: 'admin', label: 'Administrador', short: 'Admin', description: 'Acesso total, inclusive valores. Único que gerencia permissões.', legacyRole: 'admin', tone: 'destructive' },
  { key: 'gerencia', label: 'Gerência / PCP', short: 'Gerência', description: 'Planeja e acompanha toda a produção. Não vê valores por padrão.', legacyRole: 'gerente', tone: 'primary' },
  { key: 'comercial', label: 'Comercial', short: 'Comercial', description: 'Pedidos e clientes. Vê valor do pedido e preço de venda.', legacyRole: 'comercial', tone: 'info' },
  { key: 'compras', label: 'Compras', short: 'Compras', description: 'Necessidade, OC e fornecedores. Vê valor de OC e custo de material.', legacyRole: null, tone: 'warning' },
  { key: 'estoque', label: 'Estoque / Almoxarifado', short: 'Estoque', description: 'Saldo, entrada de nota, contagem. Sem valores.', legacyRole: 'almoxarifado', tone: 'success' },
  { key: 'corte', label: 'Corte', short: 'Corte', description: 'Lança corte e talões do setor. Vê pedido e referência sem valores.', legacyRole: null, tone: 'muted' },
  { key: 'atelie', label: 'Ateliê / Terceirizados', short: 'Ateliê', description: 'Envia e recebe de prestadores. Vê quantidades, não tarifas.', legacyRole: null, tone: 'warning' },
  { key: 'producao', label: 'Costura / Montagem / Acabamento', short: 'Produção', description: 'Lança talão dos setores internos. Sem valores.', legacyRole: 'producao', tone: 'success' },
  { key: 'expedicao', label: 'Expedição', short: 'Expedição', description: 'Conferência e envio. Vê pedido sem valores.', legacyRole: null, tone: 'info' },
  { key: 'financeiro', label: 'Financeiro', short: 'Financeiro', description: 'Títulos, fechamentos e pagamentos. Vê todos os valores financeiros.', legacyRole: null, tone: 'primary' },
  { key: 'fiscal', label: 'Fiscal / NF-e', short: 'Fiscal', description: 'Emite NF-e. Vê valor do pedido para emitir.', legacyRole: 'nfe_operator', tone: 'info' },
  { key: 'rh', label: 'RH', short: 'RH', description: 'Funcionários, ponto e banco de horas. Folha só admin.', legacyRole: 'rh', tone: 'muted' },
  { key: 'consulta', label: 'Consulta', short: 'Consulta', description: 'Somente leitura, sem valores.', legacyRole: 'consulta', tone: 'muted' },
];

/**
 * Matriz padrão proposta. Letras: v=ver c=criar e=editar x=excluir a=aprovar.
 * Ausente = sem acesso. `x` (excluir) é concedido só onde excluir é seguro;
 * onde há movimento de estoque/financeiro, a regra é CANCELAR com histórico.
 */
const M = (s: string) => s;
function allLetters(actions: PermAction[]): string {
  return PERM_ACTIONS.filter((a) => actions.includes(a.key)).map((a) => a.letter).join('');
}
export const DEFAULT_MATRIX: Record<string, Record<string, string>> = {
  admin: Object.fromEntries(PERM_MODULES.map((m) => [m.key, allLetters(m.actions)])),
  gerencia: {
    pedidos: M('vce'), fichas: M('vcea'), op_taloes: M('vcea'), lancar: M('vce'), atelie: M('vcea'),
    estoque: M('vce'), compras: M('vc'), expedicao: M('vce'), cadastros: M('vce'),
  },
  comercial: { pedidos: M('vce'), fichas: M('v'), expedicao: M('v'), cadastros: M('vce') },
  compras: { pedidos: M('v'), fichas: M('v'), estoque: M('v'), compras: M('vcea'), cadastros: M('vce') },
  estoque: { fichas: M('v'), op_taloes: M('v'), estoque: M('vce'), compras: M('v'), expedicao: M('v'), cadastros: M('v') },
  corte: { pedidos: M('v'), fichas: M('v'), op_taloes: M('v'), lancar: M('vc') },
  atelie: { pedidos: M('v'), fichas: M('v'), op_taloes: M('v'), lancar: M('vc'), atelie: M('vce'), estoque: M('v'), cadastros: M('v') },
  producao: { pedidos: M('v'), fichas: M('v'), op_taloes: M('v'), lancar: M('vce'), estoque: M('v') },
  expedicao: { pedidos: M('v'), op_taloes: M('v'), estoque: M('v'), expedicao: M('vce'), cadastros: M('v') },
  financeiro: { pedidos: M('v'), atelie: M('v'), compras: M('v'), financeiro: M('vcea'), fiscal: M('v'), cadastros: M('v') },
  fiscal: { pedidos: M('v'), expedicao: M('v'), fiscal: M('vcea'), cadastros: M('v') },
  rh: { rh: M('vce'), cadastros: M('v') },
  consulta: { pedidos: M('v'), fichas: M('v'), op_taloes: M('v'), estoque: M('v'), expedicao: M('v') },
};

/** Campo sensível: valor que só aparece para quem tem grant explícito. */
export interface SensitiveField {
  key: string;
  label: string;
  where: string;
  /** Colunas/tabelas reais que o campo protege no banco. */
  db: string;
  group: 'Vendas' | 'Produto' | 'Produção' | 'Compras' | 'Financeiro' | 'RH';
}

export const SENSITIVE_FIELDS: ReadonlyArray<SensitiveField> = [
  { key: 'pedido.valor', label: 'Valor do pedido e dos itens', where: 'Pedidos, Painel, Expedição, PDF', db: 'sale_orders.total, commission_value · sale_order_items.unit_price', group: 'Vendas' },
  { key: 'pedido.comissao', label: 'Comissão e frete', where: 'Pedidos', db: 'sale_orders.commission_value, valor_frete', group: 'Vendas' },
  { key: 'ref.preco_venda', label: 'Preço de venda da sandália', where: 'Fichas, Catálogo, Tabelas de preço', db: 'technical_sheets.sale_price · price_list_items.unit_price · products.price_*', group: 'Produto' },
  { key: 'ref.custo', label: 'Custo industrial, margem e cálculo', where: 'Ficha › Custos / Precificação', db: 'technical_sheets.cost_price, custom_overhead, safety_margin_pct', group: 'Produto' },
  { key: 'atelie.tarifa', label: 'Tarifa e valor pago ao prestador', where: 'Ateliê, OS, recibo, saldo por prestador', db: 'service_orders.unit_price, total_value · contractors.*_amount', group: 'Produção' },
  { key: 'compras.valor_oc', label: 'Valor de OC e preço de compra', where: 'Compras, Entrada de nota', db: 'purchase_orders.total_value · purchase_order_items.unit_price', group: 'Compras' },
  { key: 'estoque.custo', label: 'Custo de material em estoque', where: 'Estoque, Materiais, Custos de insumos', db: 'materials.last_price · movimentos com custo', group: 'Compras' },
  { key: 'fin.titulos', label: 'Títulos, fechamentos e saldos', where: 'Financeiro, Fechamento do prestador', db: 'financial_entries · accounts_payable/receivable', group: 'Financeiro' },
  { key: 'rh.folha', label: 'Salários e folha', where: 'RH › Folha', db: 'payroll_* · employees.salary', group: 'RH' },
];

/** Quem vê cada campo sensível por padrão (além do Admin, que sempre vê). */
export const DEFAULT_FIELD_GRANTS: Record<string, string[]> = {
  'pedido.valor': ['comercial', 'fiscal', 'financeiro'],
  'pedido.comissao': ['comercial'],
  'ref.preco_venda': ['comercial'],
  'ref.custo': [],
  'atelie.tarifa': ['financeiro'],
  'compras.valor_oc': ['compras', 'financeiro'],
  'estoque.custo': ['compras'],
  'fin.titulos': ['financeiro'],
  'rh.folha': [],
};

export type MatrixState = {
  matrix: Record<string, Record<string, string>>;
  fields: Record<string, string[]>;
};

export const cloneDefaults = (): MatrixState => ({
  matrix: Object.fromEntries(Object.entries(DEFAULT_MATRIX).map(([p, mods]) => [p, { ...mods }])),
  fields: Object.fromEntries(Object.entries(DEFAULT_FIELD_GRANTS).map(([k, v]) => [k, [...v]])),
});

const letterOf = (a: PermAction) => PERM_ACTIONS.find((x) => x.key === a)!.letter;

export function hasAction(letters: string | undefined, action: PermAction): boolean {
  return !!letters && letters.includes(letterOf(action));
}

/** Liga/desliga uma ação respeitando dependências: agir exige Ver; sem Ver zera. */
export function toggleAction(letters: string | undefined, action: PermAction): string {
  const cur = new Set((letters ?? '').split('').filter(Boolean));
  const l = letterOf(action);
  if (cur.has(l)) {
    if (action === 'ver') return '';
    cur.delete(l);
  } else {
    cur.add(l);
    cur.add('v');
  }
  return PERM_ACTIONS.map((a) => a.letter).filter((x) => cur.has(x)).join('');
}

export interface UserOverride {
  /** 'modulo' ou 'campo' */
  kind: 'modulo' | 'campo';
  key: string;
  effect: 'permitir' | 'negar';
  /** Só para módulo: letras concedidas/negadas. */
  letters?: string;
}

export interface EffectiveInput {
  profiles: string[];
  state: MatrixState;
  overrides?: UserOverride[];
}

export function effectiveActions(input: EffectiveInput, moduleKey: string): string {
  if (input.profiles.includes('admin')) return allLetters(PERM_MODULES.find((m) => m.key === moduleKey)?.actions ?? []);
  const union = new Set<string>();
  for (const p of input.profiles) (input.state.matrix[p]?.[moduleKey] ?? '').split('').forEach((c) => union.add(c));
  for (const o of input.overrides ?? []) {
    if (o.kind !== 'modulo' || o.key !== moduleKey) continue;
    const letters = (o.letters ?? '').split('');
    if (o.effect === 'permitir') letters.forEach((c) => union.add(c));
    else letters.forEach((c) => union.delete(c));
  }
  if (!union.has('v')) return '';
  return PERM_ACTIONS.map((a) => a.letter).filter((x) => union.has(x)).join('');
}

/** Negar vence permitir; admin sempre vê; sem grant = oculto (padrão fechado). */
export function canSeeField(input: EffectiveInput, fieldKey: string): boolean {
  if (input.profiles.includes('admin')) return true;
  const ov = (input.overrides ?? []).filter((o) => o.kind === 'campo' && o.key === fieldKey);
  if (ov.some((o) => o.effect === 'negar')) return false;
  if (ov.some((o) => o.effect === 'permitir')) return true;
  return input.profiles.some((p) => (input.state.fields[fieldKey] ?? []).includes(p));
}

/** Mapeia o papel legado (app_role) para perfis do modelo novo (transição). */
export function profilesFromLegacyRoles(roles: string[]): string[] {
  const out = new Set<string>();
  for (const r of roles) {
    const p = PERM_PROFILES.find((x) => x.legacyRole === r);
    if (p) out.add(p.key);
  }
  return [...out];
}

/** Resumo de uma linha por perfil: nº de módulos, nº de ações de escrita, nº de campos sensíveis. */
export function profileSummary(state: MatrixState, profileKey: string) {
  const row = state.matrix[profileKey] ?? {};
  const modules = Object.values(row).filter((l) => l.includes('v')).length;
  const writes = Object.values(row).filter((l) => /[cexa]/.test(l)).length;
  const fields = profileKey === 'admin'
    ? SENSITIVE_FIELDS.length
    : SENSITIVE_FIELDS.filter((f) => (state.fields[f.key] ?? []).includes(profileKey)).length;
  return { modules, writes, fields };
}

/** Diferença entre duas matrizes (para o resumo "o que vai mudar" antes de salvar). */
export function diffMatrix(a: MatrixState, b: MatrixState) {
  const changes: Array<{ profile: string; kind: 'modulo' | 'campo'; key: string; from: string; to: string }> = [];
  for (const p of PERM_PROFILES) {
    if (p.key === 'admin') continue;
    for (const m of PERM_MODULES) {
      const from = a.matrix[p.key]?.[m.key] ?? '';
      const to = b.matrix[p.key]?.[m.key] ?? '';
      if (from !== to) changes.push({ profile: p.key, kind: 'modulo', key: m.key, from, to });
    }
    for (const f of SENSITIVE_FIELDS) {
      const from = (a.fields[f.key] ?? []).includes(p.key) ? 'ver' : '';
      const to = (b.fields[f.key] ?? []).includes(p.key) ? 'ver' : '';
      if (from !== to) changes.push({ profile: p.key, kind: 'campo', key: f.key, from, to });
    }
  }
  return changes;
}

/**
 * Chave de ativação da PRÉVIA no navegador. Desligada = comportamento atual do
 * sistema, sem nenhuma mudança. Ligar (admin/dev): localStorage.perm_v2 = '1'
 * ou VITE_PERMISSOES_V2=1. Sai de cena quando a migration for aplicada e o
 * modelo virar padrão.
 */
export function isPermissoesV2(): boolean {
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem('perm_v2') === '1') return true;
  } catch { /* storage indisponível */ }
  return (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_PERMISSOES_V2 === '1';
}
