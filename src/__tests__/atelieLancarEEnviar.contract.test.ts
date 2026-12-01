import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');
const sql = readFileSync(resolve(root, 'supabase/migrations/20270101073800_atelie_lancar_e_enviar.sql'), 'utf8');
const screen = readFileSync(resolve(root, 'src/components/atelier/AtelierLancamento.tsx'), 'utf8');
const panel = readFileSync(resolve(root, 'src/components/sale-orders/SaleOrderCabedalHoldPanel.tsx'), 'utf8');

describe('Ateliê › Lançar e enviar', () => {
  it('a função faz ressalva, liberação e envio numa transação, nessa ordem', () => {
    const ressalva = sql.indexOf('public.atelier_confirm_open_kit_send(v_job.lot_id)');
    const release = sql.indexOf('public.atelier_confirm_lot_release(v_job.lot_id)');
    const send = sql.indexOf('public.atelier_send_split(p_job_id, p_parts)');
    expect(ressalva).toBeGreaterThan(0);
    expect(release).toBeGreaterThan(ressalva);
    expect(send).toBeGreaterThan(release);
    expect(sql).toContain('IF NOT COALESCE(p_ressalva, false) THEN');
    expect(sql).toContain('public.atelier_kit_send_block_message(v_job.lot_id)');
    expect(sql).toContain('is_approved_user()');
    expect(sql).toContain('FROM PUBLIC, anon');
    expect(sql).not.toMatch(/CREATE TABLE/i);
    expect(send).toBeLessThan(sql.indexOf('INSERT INTO public.atelier_kit_movements'));
    expect(sql).toContain('CHECK (kind <> \'enviado\' OR talao_os_id IS NOT NULL OR service_order_id IS NOT NULL)');
    expect(sql).toContain('atelier_prog AS (');
  });

  it('a tela chama a função única e pede a ressalva quando o kit não fechou', () => {
    expect(screen).toContain('lancarEEnviarAtelier');
    expect(screen).toContain('Lançar e enviar ao prestador');
    expect(screen).toContain('Baixar o kit e enviar');
    expect(screen).toContain('buildLaunchSendPlan(inputs, { saveAsDefault: canEditPrice })');
    expect(screen).toContain('disabled={sending || (!!sendConfirm?.kitPending && !kitAck)}');
  });

  it('o painel do PV leva para a aba Lançar', () => {
    expect(panel).toContain("tab: 'lancar'");
    expect(panel).toContain('Lançar e enviar no Ateliê');
  });
});
