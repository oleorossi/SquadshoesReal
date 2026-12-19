import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SQL = readFileSync(
  resolve(
    __dirname,
    '../../supabase/migrations/20270109150000_auditoria1_baixa_saldo_negativo_e_reservas.sql',
  ),
  'utf8',
);

function fnBody(name: string): string {
  const marker = `CREATE OR REPLACE FUNCTION public.${name}(`;
  const start = SQL.indexOf(marker);
  expect(start, `${name} ausente`).toBeGreaterThanOrEqual(0);
  const tail = SQL.slice(start);
  const end = tail.search(/\n\$function\$;/);
  expect(end, `${name} sem terminador`).toBeGreaterThanOrEqual(0);
  return tail.slice(0, end);
}

describe('Auditoria 1 — baixa com saldo negativo e reservas', () => {
  it('não debita OP histórica e não mexe em sequência nem flags do motor', () => {
    expect(SQL).not.toMatch(/settle_open_reservations_for_order\(\s*o\.id/);
    expect(SQL).not.toMatch(/\bsetval\b/);
    expect(SQL).not.toMatch(/pv_number_seq/);
    expect(SQL).not.toMatch(/auto_motor_enabled/);
    expect(SQL).not.toMatch(/urgent_release_without_material/);
    expect(SQL).not.toMatch(/CREATE TABLE/i);
    expect(SQL).toContain('Não debita OP histórica já finalizada');
  });

  it('saldo negativo só entra com o GUC da baixa de produção', () => {
    expect(SQL).toContain('DROP CONSTRAINT IF EXISTS products_qty_nonneg');
    expect(SQL).toContain("app.allow_negative_stock");
    const guard = fnBody('prevent_negative_product_stock');
    expect(guard).toContain("app.allow_negative_stock");
    const grade = fnBody('check_grade_quantity_coherence');
    expect(grade).toContain('IF v_new_buckets = 0 THEN');
    expect(grade).toContain("IF TG_OP <> 'UPDATE' THEN");
    expect(grade).toContain('app.allow_negative_stock');
  });

  it('finalização debita o teórico da OP e desconta o que já saiu', () => {
    const settle = fnBody('settle_open_reservations_for_order');
    expect(settle).toContain('settle_canonical_strap_reservation_for_order');
    expect(settle).toContain('settle_op_theoretical_consumption');
    expect(settle).toContain('product_requires_strap_engine_write');
    expect(settle).not.toContain('consume_all_reservations_for_order');

    const theoretical = fnBody('settle_op_theoretical_consumption');
    expect(theoretical).toContain('op_expected_consumption_lines');
    expect(theoretical).toContain('op_product_already_debited');
    expect(theoretical).toContain('debit_product_allow_negative');
    expect(theoretical).toContain('debit_sole_grade_allow_negative');
    expect(theoretical).toContain('pv_commitment');
    expect(theoretical).toContain('v_siblings');
    expect(theoretical).not.toContain('retroactive_debit_forbidden');
  });

  it('já debitado soma movimento da OP e envio ao ateliê sem duplicar', () => {
    const already = fnBody('op_product_already_debited');
    expect(already).toContain('cabedal_prep_stock_debits');
    expect(already).toContain('sm.order_id = p_order_id');
    expect(already).toContain('d.stock_movement_id');
  });

  it('Solagem baixa a numeração inteira e não abre pendência de falta', () => {
    const solagem = fnBody('debit_sole_grade_for_solagem_pointing');
    expect(solagem).toContain('debit_sole_grade_allow_negative');
    expect(solagem).toContain('sole_grade_debited_sizes');
    expect(solagem).not.toContain('LEAST(v_available, v_size_qty)');
    expect(solagem).not.toContain("'pending_reconciliation'");
    expect(solagem).not.toContain('retroactive_debit_forbidden');
  });

  it('PV fechado ou apagado libera reserva aberta, inclusive a presa na OP', () => {
    const release = fnBody('release_open_reservations_for_closed_sale_order');
    expect(release).toContain("'reserved', 'partially_consumed', 'pending_reconciliation'");
    expect(release).toContain('r.order_id IN');
    expect(release).toContain('sale_order_strap_demand_id');

    const closed = fnBody('on_sale_order_closed');
    expect(closed).toContain('release_open_reservations_for_closed_sale_order');

    expect(SQL).toContain('trg_zz_release_reservations_on_sale_order_soft_delete');
    const cancel = fnBody('tg_release_pv_commitments_on_cancel');
    expect(cancel).toContain('is_closed_sale_order_status');
    expect(cancel).toContain('release_open_reservations_for_closed_sale_order');
  });

  it('backfill de PV já fechado só solta reserved, sem movimento de estoque', () => {
    const backfill = SQL.slice(SQL.indexOf('DO $release_closed$'));
    expect(backfill).toContain("status IN ('reserved', 'partially_consumed')");
    expect(backfill).not.toContain('pending_reconciliation');
    expect(backfill).not.toContain('INSERT INTO public.stock_movements');
    expect(backfill).not.toContain('UPDATE public.products');
  });
});
