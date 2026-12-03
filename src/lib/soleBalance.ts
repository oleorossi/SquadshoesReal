/**
 * Saldo de solado por numeração = físico − empenho de TODOS os pedidos aprovados.
 *
 * Spec: specs/solado-empenho-pedidos-aprovados.md · migration
 * 20270103060000_solado_saldo_empenho_pedidos_aprovados.sql.
 *
 * Regra do dono (03/12/2026): o saldo PODE ficar negativo. "−2.000" quer dizer
 * "dar entrada de 2.000 pares" para produzir o que já está aprovado, mesmo sem
 * pedido novo. Sobra num número não cobre falta em outro: "dar entrada" soma
 * por numeração.
 *
 * Funções puras — sem Supabase — para a tela, o diálogo do pedido novo e os testes.
 */

export interface SoleBalanceRow {
  product_id: string;
  size_key: string;
  size_ord: number | null;
  fisico: number;
  empenhado: number;
  /** físico − empenhado. Negativo = faltam pares para os pedidos aprovados. */
  saldo: number;
  /** max(empenhado − físico, 0) por numeração. */
  dar_entrada: number;
  em_compra: number;
  saldo_com_compra: number;
  /** ceil(−saldo_com_compra / 10) × 10 quando negativo. */
  a_pedir: number;
  pedidos: number;
}

export interface SoleCommitmentOrderRow {
  sale_order_id: string;
  order_number: string | null;
  client_name: string | null;
  pv_status: string | null;
  billing_monday: string | null;
  priority: number | null;
  /** 'reserva' = reserva da OP; 'pedido' = PV aprovado sem OP ainda (demanda). */
  origem: string | null;
  size_key: string;
  size_ord: number | null;
  empenhado: number;
  com_estoque: number;
  sem_estoque: number;
}

export interface SoleBalanceSummaryRow {
  product_id: string;
  fisico: number;
  empenhado: number;
  saldo: number;
  dar_entrada: number;
  em_compra: number;
  pedidos: number;
}

const n = (v: unknown) => Number(v) || 0;

export function mapBalanceRow(r: Partial<SoleBalanceRow> & { product_id: string; size_key: string }): SoleBalanceRow {
  const fisico = n(r.fisico);
  const empenhado = n(r.empenhado);
  const em_compra = n(r.em_compra);
  const saldo = r.saldo == null ? fisico - empenhado : n(r.saldo);
  const saldo_com_compra = r.saldo_com_compra == null ? saldo + em_compra : n(r.saldo_com_compra);
  return {
    product_id: r.product_id,
    size_key: r.size_key,
    size_ord: r.size_ord ?? (Number(String(r.size_key).split('/')[0]) || null),
    fisico,
    empenhado,
    saldo,
    dar_entrada: r.dar_entrada == null ? Math.max(-saldo, 0) : n(r.dar_entrada),
    em_compra,
    saldo_com_compra,
    a_pedir: r.a_pedir == null
      ? (saldo_com_compra < 0 ? Math.ceil(-saldo_com_compra / 10) * 10 : 0)
      : n(r.a_pedir),
    pedidos: n(r.pedidos),
  };
}

export function mapCommitmentOrderRow(r: SoleCommitmentOrderRow): SoleCommitmentOrderRow {
  return { ...r, empenhado: n(r.empenhado), com_estoque: n(r.com_estoque), sem_estoque: n(r.sem_estoque) };
}

export function mapSummaryRow(r: SoleBalanceSummaryRow): SoleBalanceSummaryRow {
  return {
    product_id: r.product_id,
    fisico: n(r.fisico),
    empenhado: n(r.empenhado),
    saldo: n(r.saldo),
    dar_entrada: n(r.dar_entrada),
    em_compra: n(r.em_compra),
    pedidos: n(r.pedidos),
  };
}

/**
 * Solado conjugado guarda o par no balde "25/26" e às vezes deixa as chaves
 * soltas "25" e "26" zeradas no stock_grade. Linha toda zerada coberta por um
 * balde conjugado só polui a tabela — some. Linha com qualquer número fica.
 */
export function dropSupersededZeroRows<T extends { size_key: string; fisico: number; empenhado: number; em_compra: number }>(
  rows: T[],
): T[] {
  const conjugados = rows
    .filter(r => r.size_key.includes('/'))
    .map(r => r.size_key.split('/').map(s => s.trim()));
  return rows.filter(r => {
    if (r.size_key.includes('/')) return true;
    const zerada = r.fisico === 0 && r.empenhado === 0 && r.em_compra === 0;
    if (!zerada) return true;
    return !conjugados.some(partes => partes.includes(r.size_key));
  });
}

export interface BalanceTotals {
  fisico: number;
  empenhado: number;
  saldo: number;
  dar_entrada: number;
  em_compra: number;
  saldo_com_compra: number;
  a_pedir: number;
}

export function balanceTotals(rows: SoleBalanceRow[]): BalanceTotals {
  const t: BalanceTotals = { fisico: 0, empenhado: 0, saldo: 0, dar_entrada: 0, em_compra: 0, saldo_com_compra: 0, a_pedir: 0 };
  for (const r of rows) {
    t.fisico += r.fisico;
    t.empenhado += r.empenhado;
    t.saldo += r.saldo;
    t.dar_entrada += r.dar_entrada;
    t.em_compra += r.em_compra;
    t.saldo_com_compra += r.saldo_com_compra;
    t.a_pedir += r.a_pedir;
  }
  return t;
}

/** Agrupa (PV, numeração) por PV, na ordem de faturamento (quem fatura antes primeiro). */
export interface SoleCommitmentOrderGroup {
  saleOrderId: string;
  orderNumber: string;
  clientName: string;
  pvStatus: string;
  origem: string;
  billingMonday: string | null;
  porNumero: Record<string, { empenhado: number; semEstoque: number }>;
  empenhadoTotal: number;
  semEstoqueTotal: number;
}

export function groupCommitmentOrders(rows: SoleCommitmentOrderRow[]): SoleCommitmentOrderGroup[] {
  const out: SoleCommitmentOrderGroup[] = [];
  const byId = new Map<string, SoleCommitmentOrderGroup>();
  for (const r of rows) {
    let g = byId.get(r.sale_order_id);
    if (!g) {
      g = {
        saleOrderId: r.sale_order_id,
        orderNumber: r.order_number ?? '—',
        clientName: r.client_name ?? '—',
        pvStatus: r.pv_status ?? '—',
        origem: r.origem ?? 'reserva',
        billingMonday: r.billing_monday,
        porNumero: {},
        empenhadoTotal: 0,
        semEstoqueTotal: 0,
      };
      byId.set(r.sale_order_id, g);
      out.push(g);
    }
    const cell = g.porNumero[r.size_key] ?? { empenhado: 0, semEstoque: 0 };
    cell.empenhado += r.empenhado;
    cell.semEstoque += r.sem_estoque;
    g.porNumero[r.size_key] = cell;
    g.empenhadoTotal += r.empenhado;
    g.semEstoqueTotal += r.sem_estoque;
  }
  // Quem fatura antes vem primeiro (é quem o estoque físico cobre primeiro).
  // Sem data vai para o fim; empate mantém a ordem da RPC (sort estável).
  return out
    .map((g, i) => ({ g, i }))
    .sort((a, b) => {
      const da = a.g.billingMonday ?? '9999-12-31';
      const db = b.g.billingMonday ?? '9999-12-31';
      return da < db ? -1 : da > db ? 1 : a.i - b.i;
    })
    .map(x => x.g);
}

/**
 * Para o pedido novo: o que sobra para ESTE pedido depois de descontar o
 * empenho dos outros. `livre` vira o estoque usado na cobertura (nunca < 0) e
 * a OC em trânsito só cobre o que os outros pedidos já não consumiram.
 */
export function freeGradesForNewOrder(rows: SoleBalanceRow[]): {
  livre: Record<string, number>;
  emCompraLivre: Record<string, number>;
  fisico: Record<string, number>;
  empenhadoOutros: Record<string, number>;
  saldo: Record<string, number>;
} {
  const livre: Record<string, number> = {};
  const emCompraLivre: Record<string, number> = {};
  const fisico: Record<string, number> = {};
  const empenhadoOutros: Record<string, number> = {};
  const saldo: Record<string, number> = {};
  for (const r of rows) {
    fisico[r.size_key] = r.fisico;
    empenhadoOutros[r.size_key] = r.empenhado;
    saldo[r.size_key] = r.saldo;
    livre[r.size_key] = Math.max(r.saldo, 0);
    emCompraLivre[r.size_key] = r.saldo >= 0 ? r.em_compra : Math.max(r.em_compra + r.saldo, 0);
  }
  return { livre, emCompraLivre, fisico, empenhadoOutros, saldo };
}

const fmtNum = (v: number) => Math.abs(v).toLocaleString('pt-BR', { maximumFractionDigits: 0 });

/** "−9.000 pares" — sinal menos tipográfico (U+2212), o hífen some em fonte condensada. */
export function fmtPares(v: number): string {
  const s = v < 0 ? `−${fmtNum(v)}` : fmtNum(v);
  return `${s} ${Math.abs(v) === 1 ? 'par' : 'pares'}`;
}

/** Frase do saldo, como o dono pediu: "−2.000 pares, dar entrada de 2.000 pares". */
export function saldoFrase(saldo: number, darEntrada: number): string {
  if (darEntrada > 0) return `${fmtPares(saldo)} · dar entrada de ${fmtPares(darEntrada)}`;
  return `${fmtPares(saldo)} livres`;
}
