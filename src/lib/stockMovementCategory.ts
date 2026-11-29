/**
 * Categoria legível do movimento de estoque. Espelho TS de
 * `public.stock_movement_category` (migration 20270101070300): movimentos
 * novos já gravam `movement_category`; os antigos (NULL) são classificados
 * aqui pelo motivo + prefixo da descrição — mesma regra do banco.
 */

export type StockMovementCategory =
  | 'consumo_op' | 'estorno' | 'compra' | 'devolucao_cliente' | 'sobra_producao'
  | 'compra_sem_oc' | 'transferencia' | 'perda' | 'consumo_manual' | 'amostra'
  | 'correcao' | 'inventario' | 'cadastro' | 'alinhamento_sistema' | 'ajuste_manual' | 'outro';

export const STOCK_MOVEMENT_CATEGORY_LABEL: Record<StockMovementCategory, string> = {
  consumo_op: 'Consumo de OP',
  estorno: 'Estorno',
  compra: 'Compra (NF/OC)',
  devolucao_cliente: 'Devolução de cliente',
  sobra_producao: 'Sobra de produção',
  compra_sem_oc: 'Compra sem OC',
  transferencia: 'Transferência',
  perda: 'Perda / avaria',
  consumo_manual: 'Consumo manual',
  amostra: 'Amostra',
  correcao: 'Correção',
  inventario: 'Inventário',
  cadastro: 'Cadastro',
  alinhamento_sistema: 'Alinhamento do sistema',
  ajuste_manual: 'Ajuste manual',
  outro: 'Outro',
};

type Rule = { cat: StockMovementCategory; reason?: string; prefixes?: string[]; contains?: string[] };

/** Ordem = ordem do CASE no SQL. */
const RULES: Rule[] = [
  { cat: 'consumo_op', reason: 'consumo_op' },
  { cat: 'estorno', reason: 'estorno' },
  { cat: 'compra', reason: 'compra' },
  { cat: 'devolucao_cliente', reason: 'devolucao' },
  { cat: 'sobra_producao', prefixes: ['Entrada — Sobra'] },
  { cat: 'devolucao_cliente', prefixes: ['Entrada — Devolução de cliente'] },
  { cat: 'compra_sem_oc', prefixes: ['Entrada — Compra sem OC'] },
  { cat: 'transferencia', prefixes: ['Entrada — Transferência', 'Saída — Transferência'] },
  { cat: 'perda', prefixes: ['Saída — Perda'] },
  { cat: 'consumo_manual', prefixes: ['Saída — Consumo manual', 'Baixa manual'] },
  { cat: 'amostra', prefixes: ['Saída — Amostra'] },
  { cat: 'perda', prefixes: ['Ajuste manual — Avaria'] },
  { cat: 'amostra', prefixes: ['Ajuste manual — Saída de amostra'] },
  { cat: 'devolucao_cliente', prefixes: ['Ajuste manual — Devolução de cliente'] },
  { cat: 'transferencia', prefixes: ['Ajuste manual — Transferência'] },
  { cat: 'correcao', contains: ['Correção de lançamento'] },
  { cat: 'inventario', contains: ['Inventário', 'contagem física'] },
  { cat: 'compra', prefixes: ['Entrada via NF'] },
  { cat: 'cadastro', prefixes: ['Cadastro'] },
  { cat: 'alinhamento_sistema', prefixes: ['Alinhamento', 'Auditoria', 'Baixa grande aprovada', 'Junção tiras'] },
  { cat: 'ajuste_manual', prefixes: ['Ajuste manual'] },
];

const low = (s: string) => s.toLocaleLowerCase('pt-BR');

export function classifyStockMovement(m: {
  movement_category?: string | null;
  movement_reason?: string | null;
  description?: string | null;
}): StockMovementCategory {
  if (m.movement_category && m.movement_category in STOCK_MOVEMENT_CATEGORY_LABEL) {
    return m.movement_category as StockMovementCategory;
  }
  const d = low(m.description ?? '');
  for (const r of RULES) {
    if (r.reason && m.movement_reason === r.reason) return r.cat;
    if (r.prefixes?.some((p) => d.startsWith(low(p)))) return r.cat;
    if (r.contains?.some((p) => d.includes(low(p)))) return r.cat;
  }
  return 'outro';
}

/**
 * Filtro PostgREST (`.or(...)`) para uma categoria: o valor gravado OU, para
 * movimentos antigos sem categoria, o motivo/prefixo equivalente. Aproximação
 * do CASE (não reproduz precedência entre regras) — suficiente para filtrar.
 */
export function categoryOrFilter(cat: StockMovementCategory): string {
  const parts = [`movement_category.eq.${cat}`];
  for (const r of RULES) {
    if (r.cat !== cat) continue;
    if (r.reason) parts.push(`and(movement_category.is.null,movement_reason.eq.${r.reason})`);
    for (const p of r.prefixes ?? []) parts.push(`and(movement_category.is.null,description.ilike.${p}*)`);
    for (const p of r.contains ?? []) parts.push(`and(movement_category.is.null,description.ilike.*${p}*)`);
  }
  return parts.join(',');
}
