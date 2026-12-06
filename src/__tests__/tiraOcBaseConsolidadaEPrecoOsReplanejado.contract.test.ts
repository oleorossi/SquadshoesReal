import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const MIG = resolve(
  __dirname,
  '../../supabase/migrations/20270108020000_tira_oc_base_consolidada_e_preco_os_replanejado.sql',
);

describe('Tiras via prestador: OC base consolidada aprovada e preço da OS replanejada', () => {
  const sql = readFileSync(MIG, 'utf8');
  const code = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

  it('A) base consolidada multi-variante também vale para OC strap_demand approved sem snapshot travado', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.tg_validate_purchase_order_item()');
    expect(sql).toContain("AND po.status IN ('draft', 'pending', 'Pendente', 'approved')");
    expect(sql).toContain('AND coalesce(v_engine_mutable, false)');
    expect(sql).toMatch(/po\.source_type = 'strap_demand'\s+AND po\.snapshot_locked_at IS NULL/);
  });

  it('B) replanejar contribuição existente recalcula unit_price/total_value da OS em vez de zerar', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.ensure_strap_production_contribution(');
    expect(sql).toContain(
      'unit_price = public.strap_remessa_unit_price_per_m(v_recipe_id, v_recipe.default_contractor_id)',
    );
    expect(sql).toContain(
      'total_value = public.strap_remessa_unit_price_per_m(v_recipe_id, v_recipe.default_contractor_id) * p_finished_m',
    );
    expect(code).not.toContain('unit_price=0,total_value=0');
  });

  it('é idempotente (só CREATE OR REPLACE) e só redefine as 2 funções, sem DROP e sem ligar flags', () => {
    expect(code).not.toMatch(/auto_motor_enabled|urgent_release_without_material|setval/i);
    expect(code).not.toMatch(/\bDROP\b/i);
  });
});
