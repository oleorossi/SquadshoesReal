import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');

describe('auditoria banco × frontend — contratos das correções', () => {
  it('painel de consumo do período lê a ficha pelo id, não por reference_id', () => {
    const src = read('src/components/inventory/PeriodConsumptionPanel.tsx');
    expect(src).toContain(".select('id')");
    expect(src).toContain(".in('id', referenceIds)");
    expect(src).not.toContain(".select('id, reference_id')");
    expect(src).not.toContain(".in('reference_id', referenceIds)");
  });

  it('guarda de débito não consulta technical_sheets.reference_id', () => {
    const src = read('src/lib/fichaDebitGuard.ts');
    expect(src).toContain("sheetsTable().select('id').in('id', refs)");
    expect(src).not.toContain("sheetsTable().select('id, reference_id')");
    expect(src).not.toContain(".in('reference_id'");
  });

  it('LGPD não grava subject_email e exige subject_id do cadastro', () => {
    const src = read('src/pages/LGPD.tsx');
    expect(src).not.toContain('subject_email: form.subject_email');
    expect(src).toContain('subject_id');
    expect(src).toContain('E-mail do titular:');
  });

  it('conciliação bancária grava bank_account_id', () => {
    const src = read('src/pages/BankReconciliation.tsx');
    expect(src).toContain('bank_account_id: form.bank_account_id');
    expect(src).toContain('bank_accounts(name, bank_name)');
    expect(src).not.toContain('bank_account: form.bank_account');
  });

  it('bipagem não ordena picking_items por created_at', () => {
    const src = read('src/pages/Picking.tsx');
    expect(src).toContain(".order('id', { ascending: true })");
    expect(src).not.toMatch(/picking_items[\s\S]{0,400}order\('created_at'/);
  });

  it('mapeamento de palmilha usa a unique real sheet_id,cabedal_color', () => {
    const src = read('src/hooks/usePalmilhaColorMappings.ts');
    expect(src).toContain("onConflict: 'sheet_id,cabedal_color'");
    expect(src).not.toContain('sole_color:');
    expect(src).not.toContain("eq('sole_color'");
  });

  it('auditoria de fluxo e reservas não embutem a tabela references', () => {
    expect(read('src/pages/OrderFlowAudit.tsx')).not.toContain('references(name)');
    expect(read('src/hooks/useReservations.ts')).not.toContain('references(name)');
    expect(read('src/pages/OrderFlowAudit.tsx')).toContain('technical_sheets:reference_id(name)');
  });

  it('split de lotes não chama a RPC restrita a service_role', () => {
    const hook = read('src/hooks/useOrderLots.ts');
    const page = read('src/pages/LotSplitPage.tsx');
    expect(hook).not.toContain("rpc('split_order_into_lots'");
    expect(page).not.toContain('Splitar');
    expect(page).toContain('talões nascem no fluxo de produção');
  });

  it('análises de produção ficam fora do iPhone', () => {
    const src = read('src/pages/ProducaoAnalises.tsx');
    expect(src).toContain('useMinWidth(768)');
    expect(src).toContain('ficam no iPad e no computador');
  });

  it('migration da auditoria revoga anon da view de tiras e solta subject_id', () => {
    const sql = read('supabase/migrations/20270109210000_auditoria_frontend_revoke_anon_strap_lgpd.sql');
    expect(sql).toContain('REVOKE ALL ON TABLE public.v_strap_demands_operational FROM anon');
    expect(sql).toContain('GRANT SELECT ON TABLE public.v_strap_demands_operational TO authenticated');
    expect(sql).toContain('ALTER COLUMN subject_id DROP NOT NULL');
    expect(sql).not.toMatch(/^\s*(UPDATE|DELETE|INSERT)\b/im);
    expect(sql).not.toContain('setval');
  });
});
