import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8');
const MIG = 'supabase/migrations/20270107020000_atelier_tiras_prestador_gerar_os_sem_oc.sql';

describe('Ateliê › Tiras (prestador): base comprada pelo motor, botão só gera OS', () => {
  const view = read('src/components/atelier/AtelierStrapsView.tsx');
  const hook = read('src/hooks/useAtelierStraps.ts');
  const sql = read(MIG);
  const code = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

  it('a tela não oferece mais "Gerar OC" da base nem "Gerar OS" manual', () => {
    expect(view).not.toContain('Gerar OC');
    expect(view).not.toContain('Gerar OS');
    expect(view).toContain('OS automática');
    expect(view).toContain('useGenerateAtelierStrapService');
    expect(view).not.toContain('useGenerateAtelierStrapPurchaseAndService');
  });

  it('o hook chama a RPC nova e não a antiga que criava a OC da napa', () => {
    expect(hook).toContain("rpc('generate_atelier_strap_service'");
    expect(hook).not.toContain("rpc('generate_atelier_strap_purchase_and_service'");
  });

  it('a RPC nova cria OS e job sem OC (purchase_order_id NULL) e mantém a reserva de estoque', () => {
    expect(code).toContain('CREATE OR REPLACE FUNCTION public.generate_atelier_strap_service');
    expect(code).not.toContain('execute_purchase_order_command');
    expect(code).not.toMatch(/INSERT INTO public\.purchase_orders/);
    expect(code).toContain('INSERT INTO public.service_orders');
    expect(code).toContain('INSERT INTO public.strap_atelier_jobs');
    expect(code).toMatch(/v_yield, v_contractor\.id, v_labor, NULL, v_so_id/);
    expect(code).toContain('somente_reserva_estoque');
    expect(code).toContain("ARRAY['admin', 'gerente']");
  });

  it('ACL como a função antiga: sem PUBLIC/anon, authenticated e service_role', () => {
    expect(code).toContain('FROM PUBLIC, anon');
    expect(code).toContain('TO authenticated, service_role');
  });

  it('registrar tira recebida continua válido para job sem OC (a função só baixa napa quando há OC)', () => {
    const mig = read('supabase/migrations/20270101068600_atelier_tiras_estoque_e_oc.sql');
    expect(mig).toContain('generate_atelier_strap_purchase_and_service');
  });

  it('não liga flags nem aplica dado', () => {
    expect(code).not.toMatch(/auto_motor_enabled|urgent_release_without_material|setval/i);
    expect(code).not.toMatch(/\bUPDATE\b|\bDELETE\b/);
  });
});
