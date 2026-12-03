import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const FIX = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270103070000_pv_embalagem_header_nao_bloqueia_prestador.sql'),
  'utf8',
);
const NEUTRAL = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270102011000_pv_embalagem_sem_cancelar_op.sql'),
  'utf8',
);
const BLOCK = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270101075100_pv_mover_item_salvar_incremental.sql'),
  'utf8',
);

function sqlFunction(sql: string, name: string): string {
  const marker = `CREATE OR REPLACE FUNCTION public.${name}(`;
  const start = sql.lastIndexOf(marker);
  expect(start, `${name} ausente`).toBeGreaterThanOrEqual(0);
  const tail = sql.slice(start);
  const endFn = tail.indexOf('\n$fn$;');
  const endFunction = tail.indexOf('\n$function$;');
  const end = endFn >= 0 && (endFunction < 0 || endFn < endFunction) ? endFn : endFunction;
  expect(end, `${name} sem terminador`).toBeGreaterThanOrEqual(0);
  const closer = end === endFn ? 6 : 12;
  return tail.slice(0, end + closer);
}

describe('embalagem não dispara PZ124 de prestador (20270103070000)', () => {
  const headerChanged = sqlFunction(FIX, 'sale_order_header_production_changed');
  const isNeutral = sqlFunction(NEUTRAL, 'sale_order_update_is_production_neutral');
  const assertKeeps = sqlFunction(BLOCK, 'assert_sale_order_update_keeps_production');

  it('marca a correção e deixa de tratar modo/agrupamento como demanda de OP', () => {
    expect(headerChanged).toContain('pv_embalagem_header_nao_bloqueia_prestador_20270103070000');
    expect(headerChanged).not.toContain("v_header ? 'packaging_mode'");
    expect(headerChanged).not.toContain("v_header ? 'box_grouping'");
    expect(headerChanged).toContain("v_header ? 'packaging_product_id'");
    expect(headerChanged).toContain("v_header ? 'packaging_quantity'");
    expect(headerChanged).toContain("v_header ? 'outsource_to_contractor_id'");
    expect(headerChanged).toContain("v_header ? 'outsource_to_sector'");
  });

  it('o portão neutro de #844 e o bloqueio de prestador olham o mesmo cabeçalho fabril', () => {
    expect(isNeutral).toContain('pv_embalagem_sem_cancelar_op_20270102011000');
    expect(isNeutral).not.toMatch(/IF v_header \? 'packaging_mode'/);
    expect(isNeutral).not.toMatch(/IF v_header \? 'box_grouping'/);
    expect(assertKeeps).toContain('sale_order_update_production_blockers(');
    expect(BLOCK).toContain('v_header_changed := public.sale_order_header_production_changed(');
    expect(BLOCK).toContain("ERRCODE = 'PZ124'");
  });
});
