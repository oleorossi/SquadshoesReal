import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const MIG = readFileSync(join(root, 'supabase/migrations/20270101070200_central_rpc_crons_atelie_leitura.sql'), 'utf8');
const ENGINE = readFileSync(join(root, 'src/hooks/useProductionEngine.ts'), 'utf8');
const STAGES = readFileSync(join(root, 'src/hooks/useOrderStages.ts'), 'utf8');
const GATE = readFileSync(join(root, 'src/hooks/useMaterialGate.ts'), 'utf8');

const fn = (name: string) => {
  const i = MIG.indexOf(`FUNCTION public.${name}(`);
  expect(i).toBeGreaterThan(-1);
  const j = MIG.indexOf('$function$;', i);
  return MIG.slice(i, j);
};

describe('DES-30 · crons saem cedo sem mudar o que fazem', () => {
  it('gatilho da outbox checa trabalho antes do vault e dispara a cada 5 min para o registro', () => {
    const body = fn('trigger_sale_order_outbox_cron');
    expect(body.indexOf('sale_order_outbox_has_work()')).toBeLessThan(body.indexOf('vault.decrypted_secrets'));
    expect(body).toMatch(/% 5 <> 0/);
    expect(body).toContain("'/functions/v1/process-sale-order-outbox'");
  });
  it('checagem da outbox cobre o claim (lease 300 s, 8 tentativas, causalidade) e os holds vencidos', () => {
    const body = fn('sale_order_outbox_has_work');
    expect(body).toContain("interval '300 seconds'");
    expect(body).toContain('o.attempts < 8');
    expect(body).toContain("earlier.status IN ('pending', 'failed', 'processing', 'dead_letter')");
    expect(body).toContain('standalone_nfe_stock_holds');
    expect(body).toMatch(/STABLE/);
  });
  it('gatilho da materialização sai cedo só sem job aberto e sem PV preso', () => {
    const body = fn('trigger_sale_order_materialization_worker');
    expect(body).toContain("j.status IN ('pending', 'failed', 'processing')");
    expect(body).toContain("so.command_phase = 'processing'");
    expect(body.indexOf('RETURN NULL')).toBeLessThan(body.indexOf('vault.decrypted_secrets'));
  });
  it('não altera agenda dos jobs nem os claims', () => {
    expect(MIG).not.toMatch(/cron\.(schedule|alter_job|unschedule)/);
    expect(MIG).not.toMatch(/FUNCTION public\.claim_sale_order/);
  });
});

describe('DES-30 · Central em 1 RPC', () => {
  it('get_production_board é leitura com a RLS de quem chama', () => {
    const body = fn('get_production_board');
    expect(body).toMatch(/STABLE\s+SECURITY INVOKER/);
    expect(body).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/);
    for (const k of ["'queue'", "'orders'", "'sale_orders'", "'stages'"]) expect(body).toContain(k);
    expect(MIG).toContain('GRANT EXECUTE ON FUNCTION public.get_production_board() TO authenticated');
  });
  it('hook usa a RPC com fallback e semeia as chaves dos hooks de etapas e gate', () => {
    expect(ENGINE).toContain("rpc('get_production_board'");
    expect(ENGINE).toContain('return fetchQueueDetailLegacy();');
    expect(ENGINE).toContain("['order_stages', [...orderIds].sort().join(',')]");
    expect(STAGES).toContain("queryKey: ['order_stages', orderIds ? [...orderIds].sort().join(',') : 'all']");
    expect(ENGINE).toContain("['orders-material-gate', gateIds.join(',')]");
    expect(GATE).toContain("queryKey: ['orders-material-gate', ids.join(',')]");
  });
});

describe('DES-30 · lista do Ateliê só lê', () => {
  it('list_atelier_lots_with_gate_refresh não grava e calcula o gate na hora', () => {
    const body = fn('list_atelier_lots_with_gate_refresh');
    expect(body).toMatch(/STABLE/);
    expect(body).not.toContain('atelier_refresh_lot_kit_gate');
    expect(body).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/);
    expect(body).toContain('atelier_lot_kit_gate_calc');
    const calc = fn('atelier_lot_kit_gate_calc');
    expect(calc).not.toMatch(/\bUPDATE\b/);
    expect(calc).toContain("'awaiting_components'");
  });
});
