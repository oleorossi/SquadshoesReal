import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const SQL = readFileSync(resolve(ROOT, 'supabase/migrations/20270101074600_os_contas_atelie.sql'), 'utf8');

function fn(name: string): string {
  const start = SQL.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  const end = SQL.indexOf('$function$;', start);
  return SQL.slice(start, end > 0 ? end : undefined);
}

describe('Ateliê — OS e contas a pagar (074600)', () => {
  it('preço diferente do sugerido grava origem digitado', () => {
    expect(fn('atelier_send_split')).toContain("THEN 'digitado' ELSE COALESCE(v_source, 'digitado') END");
    expect(fn('atelier_send_remessa')).toContain("THEN 'digitado'");
  });

  it('retorno de retrabalho não soma de novo no entregue e a linha fecha pelo defeito da própria parte', () => {
    const post = fn('atelier_post_receipt_return');
    expect(post).toContain('atelier_pending_defect_part');
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.atelier_pending_defect_part(');
  });

  it('vencimento segue o prazo do prestador (fim do período + dias), igual ao fechamento', () => {
    const due = fn('contractor_payable_due_date');
    expect(due).toContain('contractor_settlement_period');
    expect(due).toContain('LEAST(');
    expect(fn('tg_ap_per_service_order_return')).toContain('contractor_payable_due_date');
    expect(fn('tg_create_ap_for_service_order')).toContain('contractor_payable_due_date');
    expect(fn('atelier_post_receipt_return')).toContain('contractor_payable_due_date');
  });

  it('título fica ligado ao prestador e ao fornecedor financeiro', () => {
    const ap = fn('tg_ap_per_service_order_return');
    expect(ap).toContain('financial_supplier_id');
    expect(ap).toContain('contractor_id');
    expect(ap).not.toContain('c.supplier_id');
  });

  it('REC tem sequência própria e não consome a numeração de OS', () => {
    expect(SQL).toContain('CREATE SEQUENCE IF NOT EXISTS public.service_order_receipt_number_seq');
    const rec = fn('generate_receipt_number');
    expect(rec).toContain("nextval('public.service_order_receipt_number_seq')");
    expect(rec).not.toContain('so_number_seq');
  });
});
