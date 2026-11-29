import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  join(process.cwd(), 'supabase/migrations/20270101069500_a_fazer_painel.sql'),
  'utf8',
);

describe('painel A fazer — contrato da migration 69500', () => {
  it('cria snapshot, itens e ações com RLS e sem grant amplo', () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.a_fazer_snapshots/);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.a_fazer_items/);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.a_fazer_actions/);
    expect(sql).toMatch(/ENABLE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/REVOKE ALL ON public\.a_fazer_snapshots FROM PUBLIC, anon, authenticated/);
    expect(sql).toMatch(/action text NOT NULL CHECK \(action IN \('feito', 'adiar'\)\)/);
  });

  it('expõe listagem e ação para autenticados, e o refresh só no servidor', () => {
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.refresh_a_fazer_snapshot\(\)/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.list_a_fazer_items\(\)/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.act_on_a_fazer_item\(p_item_key text, p_action text\)/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.refresh_a_fazer_snapshot\(\) FROM PUBLIC, anon, authenticated/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.list_a_fazer_items\(\) TO authenticated/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.act_on_a_fazer_item\(text, text\) TO authenticated/);
    expect(sql).toMatch(/IF auth\.uid\(\) IS NULL THEN/);
  });

  it('agenda o snapshot às 06:30 de segunda a sábado no fuso do banco (BRT)', () => {
    expect(sql).toMatch(/'a-fazer-snapshot-matinal'/);
    expect(sql).toMatch(/'30 6 \* \* 1-6'/);
    expect(sql).toMatch(/America\/Sao_Paulo/);
  });

  it('feito e adiar valem só até a próxima geração', () => {
    expect(sql).toMatch(/NOT EXISTS \(/);
    expect(sql).toMatch(/a_fazer_actions a/);
    expect(sql).toMatch(/volta na manhã seguinte/);
  });

  it('abre o registro certo, não só a lista da tela', () => {
    expect(sql).toMatch(/\/sales\?pv='/);
    expect(sql).toMatch(/\/purchase-orders\?q='/);
    expect(sql).toMatch(/&open='/);
    expect(sql).toMatch(/\/atelie\?view=tiras&pedido='/);
    expect(sql).toMatch(/\/producao\/kanban\/gestao\?q='/);
    expect(sql).toMatch(/\/fichas-tecnicas\?ref='/);
    expect(sql).toMatch(/\/ajuste-estoque'/);
    expect(sql).toMatch(/\/financeiro\?tab=receivable&status=overdue'/);
  });

  it('não gera OC, não toca flags do motor e não mexe em lote ou PV', () => {
    expect(sql).not.toMatch(/auto_purchase_orders_enabled/);
    expect(sql).not.toMatch(/INSERT INTO public\.purchase_orders/);
    expect(sql).not.toMatch(/UPDATE public\.sale_orders/);
    expect(sql).not.toMatch(/LOTE-00004/);
  });
});
