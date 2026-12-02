import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const SQL = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270101074500_atelie_kit_estoque_e_oc.sql'),
  'utf8',
);

function fn(name: string): string {
  const start = SQL.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  const end = SQL.indexOf('$function$;', start);
  return SQL.slice(start, end > 0 ? end : undefined);
}

describe('Ateliê — kit, estoque e OC (074500)', () => {
  it('OC Ateliê (kit) só entra com itens de referência com kit de ateliê', () => {
    const legacy = fn('cabedal_prep_material_product_ids_legacy');
    expect(legacy).toContain('atelier_reference_kit_mode');
    expect(legacy).toContain('production_excluded_at IS NULL');
  });

  it('datas da OC do kit não ficam no passado', () => {
    const po = fn('process_cabedal_prep_purchase_shortages_po');
    expect(po).toContain('br_today()');
  });

  it('OC automática órfã (PV faturado/excluído) não cobre falta de outro PV', () => {
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.purchase_order_is_orphan_auto_draft(');
    expect(fn('compute_per_pv_purchase_needs')).toContain('NOT public.purchase_order_is_orphan_auto_draft(po.id)');
  });

  it('ressalva não cria entrada fictícia: só registra a falta no lote', () => {
    const confirm = fn('atelier_confirm_open_kit_send');
    expect(confirm).not.toContain('atelier_settle_open_kit_shortages(p_lot_id)');
    expect(fn('atelier_kit_send_block_message')).toContain('Nada entra no estoque sem nota');
    expect(fn('atelier_kit_send_block_message')).toContain('O kit ainda não fechou');
    const inbound = fn('apply_atelier_inbound');
    expect(inbound).toContain("'kit_prestador'");
    expect(inbound).toContain("'liberacao_atelier'");
  });

  it('kit do prestador baixa estoque no envio e pede ressalva quando falta', () => {
    const lancar = fn('atelier_lancar_e_enviar');
    expect(lancar).toContain('atelier_job_kit_itens');
    expect(lancar).toContain("'consumo_op'");
    expect(lancar).toContain("'kit_prestador'");
    expect(lancar).toContain('(kit do prestador): faltam');
    expect(lancar).toContain('open_kit_send_at IS NOT NULL');
  });

  it('não trava ordem entre aviamento e costura', () => {
    expect(SQL).not.toMatch(/costura[^\n]*antes do aviamento/i);
  });
});
