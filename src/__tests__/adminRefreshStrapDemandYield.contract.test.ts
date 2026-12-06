import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const MIG = resolve(
  __dirname,
  '../../supabase/migrations/20270108030000_admin_refresh_strap_demand_yield.sql',
);

describe('admin_refresh_strap_demand_yield: atualiza rendimento congelado da demanda de tira', () => {
  const sql = readFileSync(MIG, 'utf8');
  const code = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

  it('só admin/service_role, motivo obrigatório e função idempotente', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.admin_refresh_strap_demand_yield(');
    expect(code).toContain("public.has_role(v_uid, 'admin'::public.app_role)");
    expect(code).toContain('length(btrim(p_reason)) < 5');
    expect(code).toMatch(/REVOKE ALL ON FUNCTION public\.admin_refresh_strap_demand_yield\(uuid, text, uuid\) FROM PUBLIC, anon/);
  });

  it('só age em demanda corrente internal, fulfilled_m = 0 e sem compromisso externo', () => {
    expect(code).toContain('NOT v_d.is_current');
    expect(code).toContain("v_d.source_mode IS DISTINCT FROM 'internal'");
    expect(code).toContain('coalesce(v_d.fulfilled_m, 0) <> 0');
    expect(code).toContain('public.strap_demand_has_external_commitment(v_d.id)');
  });

  it('usa o rendimento da mesma receita congelada (mesma versão) e atualiza snapshot + identidade', () => {
    expect(code).toContain('v_ver IS DISTINCT FROM v_d.recipe_version_snapshot');
    expect(code).toContain('SET confirmed_yield_snapshot = v_new');
    expect(code).toContain("'{resolved,confirmed_yield_m_per_m}'");
    expect(code).toContain("'{resolved,base_required_m}'");
    expect(code).toContain('base_required_m = v_d.gross_required_m / v_new');
  });

  it('audita em tabela existente e enfileira o replanejamento; sem tabela nova, flags ou setval', () => {
    expect(code).toContain('INSERT INTO public.artisanal_strap_operational_audit_log');
    expect(code).toContain("public.enqueue_sale_order_strap_demands(v_d.sale_order_id, 'item_updated', p_correlation_id)");
    expect(code).not.toMatch(/CREATE TABLE/i);
    expect(code).not.toMatch(/auto_motor_enabled|urgent_release_without_material|setval/i);
    expect(code).not.toMatch(/\bDROP\b/i);
  });
});
