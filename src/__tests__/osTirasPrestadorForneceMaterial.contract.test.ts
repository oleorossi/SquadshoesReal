import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const MIG = resolve(
  __dirname,
  '../../supabase/migrations/20270109010000_os_tiras_prestador_fornece_material.sql',
);

describe('OS de tiras: prestador fornece napa e cobra material + mão de obra', () => {
  const sql = readFileSync(MIG, 'utf8');
  const code = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

  it('tem o marcador, é idempotente e não liga flags nem mexe em OC/OS existentes', () => {
    expect(sql).toContain('os_tiras_prestador_fornece_material_20270109010000');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS strap_supplies_material');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.contractor_strap_material_prices');
    expect(sql).toContain('SELECT public.aplicar_bloqueio_operador_corte();');
    expect(code).not.toMatch(/auto_motor_enabled|urgent_release_without_material|setval/i);
    expect(code).not.toMatch(/strap_supplies_material\s*=\s*true/);
    expect(code).not.toMatch(/\bUPDATE\s+public\.purchase_orders\b/i);
    expect(code).not.toMatch(/\bUPDATE\s+public\.service_orders\b[\s\S]{0,300}order_number/i);
    expect(code).not.toMatch(/\bOC-01510\b/);
    expect(code).not.toMatch(/\bOS-00433\b/);
  });

  it('cadastra preço do material por prestador e cai no preço da napa como provisório', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.strap_os_material_unit_price');
    expect(sql).toContain('FROM public.contractor_strap_material_prices p');
    expect(sql).toContain('provisional := true');
    expect(sql).toContain('coalesce(nullif(pr.purchase_price, 0), nullif(pr.unit_price, 0), 0)');
  });

  it('a OC de napa não nasce no modo novo e contribuições já existentes ficam intocadas', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.upsert_strap_purchase_contribution');
    expect(sql).toContain('strap_demand_contractor_supplies_material(p_sale_order_strap_demand_id)');
    expect(sql).toContain("AND c.status IN ('proposed','awaiting_approval','suspended')");
    expect(sql).toContain('RETURN v_id;');
  });

  it('OS nova ganha linha de material; OS antiga no modo company permanece só com mão de obra', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.ensure_strap_production_contribution(');
    expect(sql).toContain("strap_material_supply_mode");
    expect(sql).toContain("THEN 'contractor' ELSE 'company' END");
    expect(sql).toContain('PERFORM public.sync_strap_os_material_line');
    expect(sql).toContain("line_kind");
    expect(sql).toContain("'labor'");
    expect(sql).toContain("'material'");
    expect(sql).toContain('OS existente no modo company permanece só com mão de obra');
  });

  it('recebimento no modo novo não exige remessa nem consumo de napa da fábrica', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.register_strap_production_receipt(');
    expect(sql).toContain('AND NOT public.strap_os_item_skips_napa_remessa(p_service_order_item_id)');
    expect(sql).toContain('Recebimento terceirizado exige remessa estrutural anterior da napa');
  });

  it('oferece prévia somente leitura e a view operacional esconde a linha de material', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.preview_contractor_supplied_strap_os');
    expect(sql).toContain("'somente_leitura', true");
    expect(sql).toContain('CREATE OR REPLACE VIEW public.v_strap_service_order_items_operational');
    expect(sql).toContain("AND coalesce(soi.line_kind, 'labor') = 'labor'");
  });
});
