import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const FIX = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270103090000_pv_neutral_save_persiste_dublagem_atelier.sql'),
  'utf8',
);
const NEUTRAL = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270102011000_pv_embalagem_sem_cancelar_op.sql'),
  'utf8',
);
const FORM = readFileSync(resolve(ROOT, 'src/lib/saleOrderHeaderOnlySave.ts'), 'utf8');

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

describe('save neutro persiste dublagem/ateliê (20270103090000)', () => {
  const writer = sqlFunction(FIX, 'apply_sale_order_production_neutral_update');
  const isNeutral = sqlFunction(NEUTRAL, 'sale_order_update_is_production_neutral');

  it('o writer neutro grava dublagem_mode e atelier_execution_mode sem teardown', () => {
    expect(writer).toContain('pv_neutral_save_persiste_dublagem_atelier_20270103090000');
    expect(writer).toContain('sync_sale_order_items_dublagem_mode(p_sale_order_id, p_items)');
    expect(writer).toContain('sync_sale_order_items_atelier_execution_mode(p_sale_order_id, p_items)');
    expect(writer).not.toContain('update_sale_order_with_teardown');
    expect(writer).not.toContain('promote_sale_order_atomic_internal');
  });

  it('o portão neutro continua ignorando os dois modos (não cancela OP)', () => {
    expect(isNeutral).not.toContain('dublagem_mode');
    expect(isNeutral).not.toContain('atelier_execution_mode');
  });

  it('o cliente não classifica mudança de dublagem/ateliê como save só de cabeçalho', () => {
    expect(FORM).toContain('d: item.dublagem_mode ?? null');
    expect(FORM).toContain('a: item.atelier_execution_mode ?? null');
  });
});
