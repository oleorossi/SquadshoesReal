import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SQL = readFileSync(
  'supabase/migrations/20270101074800_atelie_saldo_prestador.sql',
  'utf8',
);

describe('migration atelie_saldo_prestador (rascunho)', () => {
  it('histórico imutável, com bloqueio do operador de corte e RLS', () => {
    expect(SQL).toContain('CREATE TABLE IF NOT EXISTS public.atelier_part_adjustments');
    expect(SQL).toContain('SELECT public.aplicar_bloqueio_operador_corte();');
    expect(SQL).toContain('ALTER TABLE public.atelier_part_adjustments ENABLE ROW LEVEL SECURITY');
    expect(SQL).toContain('tg_atelier_part_adjustment_immutable');
  });
  it('motivo obrigatório e ações restritas a admin/gerência', () => {
    expect(SQL).toContain("char_length(btrim(reason)) >= 3");
    expect(SQL).toContain("char_length(v_reason) < 3");
    expect(SQL).toContain("user_has_any_role(ARRAY['admin', 'gerente'])");
  });
  it('reusa as RPCs existentes de recibo e redistribuição', () => {
    expect(SQL).toContain('public.register_atelier_job_receipt(');
    expect(SQL).toContain('public.redistribute_service_order(');
  });
  it('marcador de transação libera só quantidade e valor; preço e prestador seguem congelados', () => {
    expect(SQL).toContain("app.atelier_ajuste_parte");
    expect(SQL).toContain('NEW.unit_price IS NOT DISTINCT FROM OLD.unit_price');
    expect(SQL).toContain('NEW.contractor_id IS NOT DISTINCT FROM OLD.contractor_id');
  });
  it('OS concluída não é ajustada e não cria dado de teste', () => {
    expect(SQL).toContain("IN ('Concluído', 'Cancelado')");
    expect(SQL).not.toMatch(/INSERT INTO public\.(sale_orders|contractors)/);
  });
  it('prévia somente leitura, recibo/financeiro por OS e evento de revisão na mesma transação', () => {
    expect(SQL).toMatch(/FUNCTION public\.atelier_ajuste_previa\([\s\S]*?STABLE/);
    expect(SQL).toContain('public.atelier_os_financeiro(');
    expect(SQL).toContain('public.atelier_recibo_financeiro(');
    expect(SQL).toContain("'quantity_adjusted'");
    expect(SQL).toContain("'estornar_devolucao'");
    expect(SQL).toContain('adjust_undue_service_order_payable');
    expect(SQL).toContain('reverse_atelier_job_receipt');
  });
  it('rascunho: não aplica nada por si só nem mexe em flags de produção', () => {
    expect(SQL).toContain('NÃO APLICAR');
    expect(SQL).not.toMatch(/auto_motor_enabled|urgent_release_without_material/);
  });
});
