import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const MIG = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270103080100_oc_auto_aprovada_nao_segura_oc_obsoleta.sql'),
  'utf8',
);

const fn = (name: string) => {
  const start = MIG.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = MIG.indexOf('$function$;', start);
  expect(end).toBeGreaterThan(start);
  return MIG.slice(start, end);
};

describe('OC automática aprovada não segura material que o PV não precisa mais', () => {
  const proc = fn('process_sale_order_purchase_shortages');

  it('reaproveita a OC aprovada só quando o PV ainda precisa e a OC não passou da necessidade', () => {
    const skip = proc.slice(proc.indexOf('a falta LÍQUIDA sumiu porque a'));
    expect(skip).toContain("AND v_po.status = 'approved'");
    expect(skip).toContain("'auto_pv:outbox:' || v_effect.supplier_key || ':' || v_scope");
    expect(skip).toContain('jsonb_array_elements(v_gross_needs)');
    expect(skip).toContain("COALESCE((n ->> 'needed_qty')::numeric, 0) > 0");
    expect(skip).toContain('COALESCE(poi.quantity, 0) - COALESCE(poi.received_quantity, 0)');
    expect(skip).toContain("COALESCE((n ->> 'needed_qty')::numeric, 0) + 0.0001");
    expect(skip).toContain("attention_reason = 'obsolete_purchase_order_not_system_editable'");
  });

  it('monta a necessidade bruta do PV antes do cleanup, sem abater a OC', () => {
    expect(proc).toContain('v_gross_needs jsonb := \'[]\'::jsonb;');
    expect(proc).toContain('INTO v_gross_needs');
    expect(proc).toContain('FROM public.compute_per_pv_purchase_needs(ARRAY[p_sale_order_id]) need');
    expect(proc).toContain('WHERE COALESCE(need.needed_qty, 0) > 0;');
    const cleanupAt = proc.indexOf('INTO v_gross_needs');
    const skipAt = proc.indexOf('a falta LÍQUIDA sumiu porque a');
    expect(cleanupAt).toBeGreaterThan(0);
    expect(skipAt).toBeGreaterThan(cleanupAt);
  });

  it('não liga flags nem cria tabela', () => {
    expect(MIG).not.toMatch(/UPDATE\s+public\.system_settings/i);
    expect(MIG).not.toMatch(/INSERT\s+INTO\s+public\.system_settings/i);
    expect(MIG).not.toMatch(/CREATE\s+TABLE/i);
  });

  it('mantém o ACL: só service_role executa a compra da outbox', () => {
    expect(MIG).toContain(
      'REVOKE ALL ON FUNCTION public.process_sale_order_purchase_shortages(uuid) FROM PUBLIC, anon, authenticated;',
    );
    expect(MIG).toContain(
      'GRANT EXECUTE ON FUNCTION public.process_sale_order_purchase_shortages(uuid) TO service_role;',
    );
  });
});
