import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SQL = readFileSync(
  resolve(
    __dirname,
    '../../supabase/migrations/20270109170000_solagem_parcial_mantem_reserva_reserved.sql',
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

describe('Solagem parcial mantém a reserva-mãe reserved', () => {
  it('o loop da baixa ainda vê a fatia depois do primeiro apontamento', () => {
    const pointing = fnBody('debit_sole_grade_for_solagem_pointing');
    expect(pointing).toContain("mr.status IN ('reserved', 'partially_consumed')");
    expect(pointing).not.toMatch(/mr\.status = 'reserved'/);
  });

  it('a fatia restante não soma consumed nem vira partially_consumed', () => {
    const pointing = fnBody('debit_sole_grade_for_solagem_pointing');
    const remaining = pointing.slice(pointing.indexOf('IF v_remaining_total > 0 THEN'));
    const converted = remaining.slice(0, remaining.indexOf('ELSE'));
    expect(converted).toContain("status = 'reserved'");
    expect(converted).toContain('quantity_reserved = v_remaining_total');
    expect(converted).toContain('quantity_consumed = 0');
    expect(converted).not.toContain("status = 'partially_consumed'");
    expect(converted).not.toContain('quantity_consumed = COALESCE(quantity_consumed, 0) + v_take_total');
  });

  it('finalização fecha a reserva da OP quando o teórico já saiu na Solagem', () => {
    const settle = fnBody('settle_op_theoretical_consumption');
    expect(settle).toContain('settled_already_debited');
    expect(settle).toContain("mr.status IN ('reserved', 'partially_consumed', 'pending_reconciliation')");
    expect(settle).toMatch(/IF v_missing <= 0\.0001 THEN[\s\S]*UPDATE public\.material_reservations mr/);
  });
});
