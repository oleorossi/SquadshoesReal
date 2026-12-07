import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../..');
const MIG = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270109040000_pz103_hash_sem_exibicao_de_tira.sql'),
  'utf8',
);
const SALE_ORDERS = readFileSync(resolve(ROOT, 'src/pages/SaleOrders.tsx'), 'utf8');
const COMMAND = readFileSync(resolve(ROOT, 'src/lib/saleOrderCommand.ts'), 'utf8');

function between(sql: string, start: string, end: string): string {
  const from = sql.indexOf(start);
  expect(from, start).toBeGreaterThanOrEqual(0);
  const to = sql.indexOf(end, from + start.length);
  expect(to, end).toBeGreaterThan(from);
  return sql.slice(from, to);
}

describe('PZ103 — hash sem metadado de exibição da tira', () => {
  it('não cria tabela e não chama o bloqueio de operador de corte', () => {
    expect(MIG).not.toMatch(/CREATE TABLE/i);
    expect(MIG).toContain('aplicar_bloqueio_operador_corte() não se aplica');
    expect(MIG).not.toContain('SELECT public.aplicar_bloqueio_operador_corte()');
    expect(MIG).toContain('pz103_exibicao_tira_20270109040000');
  });

  it('tira group_name sempre e group_id só quando a identidade canônica já existe', () => {
    const derived = between(
      MIG,
      'CREATE OR REPLACE FUNCTION public.material_plan_strap_group_id_is_derived',
      'CREATE OR REPLACE FUNCTION public.normalize_material_plan_strap_colors',
    );
    for (const key of [
      'measure_id',
      'technical_strap_line_id',
      'identity_group_id',
      'identity_basis',
      'base_group_id',
    ]) {
      expect(derived).toContain(`'${key}'`);
    }
    const straps = between(
      MIG,
      'CREATE OR REPLACE FUNCTION public.normalize_material_plan_strap_colors',
      'CREATE OR REPLACE FUNCTION public.normalize_sale_order_material_plan_items',
    );
    expect(straps).toContain("s.value - 'group_name' - 'group_id'");
    expect(straps).toContain("ELSE s.value - 'group_name'");
    expect(straps).not.toContain("s.value - 'group_id'\n");
  });

  it('o hash novo passa pelo normalizador e o PZ103 compara o consumo', () => {
    expect(MIG).toContain(
      'v_hash_items := public.normalize_sale_order_material_plan_items(v_items, true);',
    );
    expect(MIG).toContain('public.material_plan_revision_requires_compensation(');
    expect(MIG).toContain("USING ERRCODE = 'PZ103'");
    const proof = between(MIG, 'DO $pz103_display_hash_proof$', 'END;\n$pz103_display_hash_proof$');
    expect(proof).toContain('group_name sozinho mudou o hash');
    expect(proof).toContain('group_id derivado mudou o hash');
    expect(proof).toContain('PZ103 disparou só com group_name diferente');
    expect(proof).toContain('PZ103 disparou só com group_id derivado diferente');
    expect(proof).toContain('mudança real de consumo não disparou PZ103');
    expect(proof).toContain('group_id legado (não derivado) deveria mudar o hash');
    expect(proof).toContain('group_id de tira com as mesmas linhas disparou PZ103');
    expect(proof).toContain(
      'source_hash realinhado com algoritmo antigo + plan_json com strap_colors antigos disparou PZ103',
    );
    expect(proof).toContain('consumo real com hash realinhado e plan_json antigo não disparou PZ103');
    expect(MIG).toContain('v_legacy_current');
    expect(MIG).toContain('v_legacy_stored');
    expect(MIG).toContain('material_plan_consumption_signature');
  });

  it('promote idempotente ajusta status e limpa fase sem rematerializar', () => {
    const promote = between(MIG, 'DO $patch_promote$', 'END;\n$patch_promote$');
    expect(promote).toContain('public.sale_order_promote_is_idempotent_noop(p_sale_order_id)');
    expect(promote).toContain("command_phase = 'idle'");
    expect(promote).toContain('command_error = NULL');
    expect(promote).toContain("'ok', true");
    expect(promote).toContain("'idempotent_promote', true");
    expect(promote).toContain("'consumption_unchanged', true");
    expect(promote).toContain("command_phase = 'idle'");
    const noopBranch = promote.slice(
      promote.indexOf('IF public.sale_order_promote_is_idempotent_noop'),
      promote.indexOf('v_plan_revision_id := public.persist_sale_order_material_plan_revision'),
    );
    expect(noopBranch).not.toContain('promote_sale_order_atomic_internal');
    expect(noopBranch).not.toContain("SET status = 'Em Produção'");
    expect(noopBranch).not.toContain('persist_sale_order_material_plan_revision');
  });

  it('estorno de faturamento reabre o plano só sem débito vivo', () => {
    const reopen = between(
      MIG,
      'CREATE OR REPLACE FUNCTION public.reopen_committed_sale_order_material_plan',
      'REVOKE ALL ON FUNCTION public.material_plan_strap_group_id_is_derived',
    );
    expect(reopen).toContain("r.status = 'committed'");
    expect(reopen).toContain('RETURN 0');
    expect(reopen).toContain('sale_order_resync_movement_supersessions');
    expect(reopen).toContain("sm.movement_type = 'out'");
    expect(reopen).toContain("SET status = 'superseded'");
    expect(reopen).toContain('is_current = false');
    expect(reopen).not.toContain('committed_at = NULL');
    const revert = between(MIG, 'DO $patch_revert$', 'END;\n$patch_revert$');
    expect(revert).toContain('PERFORM public.reopen_committed_sale_order_material_plan(p_sale_order_id);');
  });

  it('o retry da fila recusa PZ103 e a lista não oferece o botão', () => {
    const retry = between(MIG, 'DO $patch_retry$', 'END;\n$patch_retry$');
    expect(retry).toContain("v_so.command_error ILIKE '%PZ103%'");
    expect(retry).toContain("v_so.command_error ILIKE '%Plano material já comprometido%'");
    expect(retry).toContain('Tentar de novo não resolve');
    expect(retry).toContain("USING ERRCODE = 'PZ103'");

    expect(COMMAND).toContain('export function saleOrderMaterializationRetryBlocked');
    expect(SALE_ORDERS).toContain('saleOrderMaterializationRetryBlocked(cmdError)');
    expect(SALE_ORDERS).toContain('!blocksRetry');
    expect(SALE_ORDERS).toContain('SALE_ORDER_PZ103_LIST_MESSAGE');
    expect(SALE_ORDERS).toContain('Tentar de novo');
  });
});
