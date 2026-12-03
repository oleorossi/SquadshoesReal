import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Spec: specs/solado-empenho-pedidos-aprovados.md
const sql = readFileSync(
  join(process.cwd(), 'supabase/migrations/20270103060000_solado_saldo_empenho_pedidos_aprovados.sql'),
  'utf8',
);
const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

function fnBody(name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start, `função ${name} ausente`).toBeGreaterThanOrEqual(0);
  const end = sql.slice(start).search(/\n\$function\$;/);
  expect(end).toBeGreaterThan(0);
  return sql.slice(start, start + end);
}

describe('solado: saldo = físico − empenho de todos os PVs aprovados (contract)', () => {
  it('E1: empenho conta PV Aprovado e Em Produção — Concluído não empenha', () => {
    const body = fnBody('sole_commitment_lines');
    expect(body).toMatch(/so\.status IN \('Aprovado', 'Em Produção'\)/);
    expect(body).not.toMatch(/'Concluído'/);
    expect(body).not.toMatch(/so\.status = 'Em Produção'/);
  });

  it('E9: estoque parcial cobre primeiro quem fatura antes (semana de faturamento mais cedo)', () => {
    const body = fnBody('sole_commitment_orders');
    expect(body).toMatch(/resolve_billing_week_for_order\(so\.id\) AS fat/);
    expect(body).toMatch(/ORDER BY pv\.fat ASC NULLS LAST, pv\.prio NULLS LAST, pv\.order_number/);
    expect(body).toMatch(/ORDER BY a\.fat ASC NULLS LAST/);
  });

  it('E10: Solagem sem estoque (pending_reconciliation) fica fora — reserva só via is_pv_managed', () => {
    const body = fnBody('sole_commitment_lines');
    expect(body).not.toMatch(/pending_reconciliation/);
  });

  it('E1/E5: empenho é o effective_grade da reserva (encolhe na Solagem), não o covered_grade', () => {
    const body = fnBody('sole_commitment_lines');
    expect(body).toMatch(/'effective_grade'/);
    expect(body).not.toMatch(/covered_grade/);
    expect(body).toMatch(/material_reservation_is_pv_managed\(mr\)/);
  });

  it('E1: PV aprovado sem reserva de solado empenha pela demanda do pedido', () => {
    const body = fnBody('sole_commitment_lines');
    expect(body).toMatch(/compute_allocated_per_pv_purchase_need_lines\(v_sem_reserva/);
    expect(body).toMatch(/mr\.status <> 'cancelled'/);
  });

  it('E2/E3: saldo pode ser negativo e dar entrada é por numeração', () => {
    const body = fnBody('sole_balance_for_products');
    expect(body).toMatch(/b\.fisico - b\.empenhado\s+AS saldo/);
    expect(body).not.toMatch(/greatest\(b\.fisico - b\.empenhado, 0\)/);
    expect(body).toMatch(/greatest\(b\.empenhado - b\.fisico, 0\)\s+AS dar_entrada/);
    expect(body).toMatch(/p_exclude_sale_order_id/);
  });

  it('E5: nenhuma escrita — só leitura, baixa física continua na Solagem', () => {
    expect(sql).not.toMatch(/^\s*(INSERT|UPDATE|DELETE)\b/im);
    expect(sql).not.toMatch(/CREATE TABLE|CREATE TRIGGER/i);
    for (const fn of ['sole_commitment_lines', 'sole_balance_for_products', 'sole_commitment_orders', 'sole_balance_summary']) {
      expect(fnBody(fn)).toMatch(/\bSTABLE\b/);
    }
  });

  it('acesso: funções do app exigem is_approved_user() e não expõem anon; a interna nem authenticated', () => {
    for (const [fn, sig] of [
      ['sole_balance_for_products', 'uuid\\[\\], uuid'],
      ['sole_commitment_orders', 'uuid'],
      ['sole_balance_summary', 'uuid\\[\\]'],
    ] as const) {
      expect(fnBody(fn)).toMatch(/public\.is_approved_user\(\)/);
      expect(sql).toMatch(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\(${sig}\\) FROM PUBLIC, anon;`));
    }
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.sole_commitment_lines\(uuid\[\]\) FROM PUBLIC, anon, authenticated;/);
  });

  it('E7: o pedido novo desconta o empenho dos outros PVs (e não o dele mesmo)', () => {
    const form = read('src/pages/SaleOrderForm.tsx');
    expect(form).toMatch(/commitments: \{ excludeSaleOrderId: isEdit \? id \?\? null : null \}/);
    const avail = read('src/lib/soleAvailability.ts');
    expect(avail).toMatch(/freeGradesForNewOrder/);
    // A aba de compras (pedidos que já empenham) NÃO pode usar o modo: contaria duas vezes.
    expect(read('src/components/purchase/SolePurchaseTab.tsx')).toMatch(/checkSoleAvailability\(items\)/);
  });

  it('entrada de solado invalida o saldo', () => {
    const hook = read('src/hooks/useSoleStockMatrix.ts');
    expect(hook).toMatch(/queryKey: \['sole-balance'\]/);
    expect(hook).toMatch(/queryKey: \['sole-balance-summary'\]/);
  });
});
