import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  resolve(__dirname, '../../supabase/migrations/20270109150000_auditoria2_tiras_fonte_unica.sql'),
  'utf8',
);

describe('Auditoria 2 — tiras com fonte única', () => {
  it('faz onda, MRP, custo, consumo e débito lerem a demanda do item', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.sale_order_item_strap_needs');
    expect(sql).toContain('sale_order_item_strap_needs(soi.id)');
    expect(sql).toContain('sale_order_item_strap_needs(p_sale_order_item_id)');
    expect(sql).toContain('sale_order_item_strap_needs(v_o.sale_order_item_id)');
    expect(sql).toContain('sale_order_item_strap_needs(ops.sale_order_item_id)');
    expect(sql).toContain('public.is_closed_sale_order_status(v_so.status)');
    expect(sql).not.toMatch(/CREATE TABLE/i);
  });

  it('centraliza a origem: só overlock 5 mm é fábrica', () => {
    expect(sql).toContain('canonical_strap_measure_origin');
    expect(sql).toContain("v_type = 'tira overlock' AND v_width = 5");
    expect(sql).toContain('origem_excecao');
    expect(sql).toContain('pv_origem não manda chata 8 mm');
    expect(sql).toContain("NEW.executor_type := 'factory'");
    expect(sql).toContain("NEW.executor_type := 'contractor'");
  });

  it('não recria demanda quando só a agenda da virada de dia mudou', () => {
    expect(sql).toContain('auditoria2_os_idempotente');
    expect(sql).toContain('v_existing.base_product_id IS NOT DISTINCT FROM v_base_product_id');
    expect(sql).toContain('v_existing.recipe_id IS NOT DISTINCT FROM v_recipe_id');
    const applied = sql.slice(sql.indexOf('v_new := $new$'), sql.indexOf('$new$;'));
    expect(applied).toContain('auditoria2_os_idempotente');
    expect(applied).not.toContain('v_existing.required_at IS NOT DISTINCT FROM v_week.window_end');
  });
});
