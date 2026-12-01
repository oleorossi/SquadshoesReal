import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270101073000_cabedal_complexo_por_item.sql'),
  'utf8',
);

describe('cabedal complexo por item (mig 73000)', () => {
  it('cria o cadastro por item com RLS e escrita só pela RPC', () => {
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.atelier_complex_items');
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    expect(sql).toMatch(/REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public\.atelier_complex_items FROM authenticated/);
    expect(sql).toContain('FUNCTION public.atelier_set_complex_items');
    expect(sql).toContain("RAISE EXCEPTION 'Sem permissão para alterar a ficha técnica'");
  });

  it('não marca nada nem liga o motor', () => {
    expect(sql).not.toMatch(/INSERT INTO public\.atelier_complex_items[\s\S]{0,200}SELECT/);
    expect(sql).not.toMatch(/UPDATE public\.atelier_settings/);
    expect(sql).not.toMatch(/auto_motor_enabled\s*=\s*true/);
  });

  it('PV sem itens marcados segue exatamente o corpo antigo', () => {
    expect(sql).toContain('cabedal_prep_material_product_ids_legacy(p_sale_order_id, false)');
    expect(sql).toMatch(/Nenhuma referência do PV com itens marcados/);
  });

  it('OC do kit limita a quantidade ao consumo dos itens marcados', () => {
    expect(sql).toContain("kl.kit_mode = 'items'");
    expect(sql).toContain('v_qty := LEAST(v_qty');
    expect(sql).toContain("'quantity', v_qty,");
  });

  it('reserva antecipada e snapshot do motor respeitam o kit', () => {
    expect(sql).toContain('v_kit IS NULL OR o.pid = ANY (v_kit)');
    expect(sql).toContain('atelier_item_kit_product_ids(p_sale_order_item_id)');
    expect(sql).toContain("'kit_mode', public.atelier_reference_kit_mode(soi.reference_id)");
    expect(sql).toContain("'atelier_kit', CASE");
  });
});
