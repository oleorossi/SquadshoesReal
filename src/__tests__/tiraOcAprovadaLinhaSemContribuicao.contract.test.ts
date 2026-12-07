import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const MIG = resolve(
  __dirname,
  '../../supabase/migrations/20270108040000_tira_oc_aprovada_linha_sem_contribuicao_nao_derruba_commit.sql',
);

describe('OC de tira aprovada: linha momentaneamente sem contribuição não derruba o COMMIT do worker', () => {
  const sql = readFileSync(MIG, 'utf8');
  const code = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

  it('redefine só o gatilho diferido de origem da linha de OC de tira', () => {
    expect(code).toContain('CREATE OR REPLACE FUNCTION public.tg_assert_strap_purchase_order_item_origin()');
    expect(code).toContain("RAISE EXCEPTION 'Item de OC de tira sem contribuicao canonica estrutural'");
    expect(code).toContain('NOT public.strap_purchase_item_has_canonical_origin(current_item.id)');
  });

  it('tolera apenas OC approved destravada, não exportada, sem recebimento e sem NENHUMA contribuição viva', () => {
    expect(code).toContain("current_order.status = 'approved'");
    expect(code).toContain('current_order.snapshot_locked_at IS NULL');
    expect(code).toContain('current_order.exported_at IS NULL');
    expect(code).toContain("current_order.order_number NOT IN ('OC-01313', 'OC-01314')");
    expect(code).toContain('coalesce(current_item.received_quantity, 0) = 0');
    expect(code).toMatch(/c\.status NOT IN \('cancelled', 'superseded'\)/);
  });

  it('não remove/cancela OC, não cria tabela, não liga flags', () => {
    expect(code).not.toMatch(/\bDELETE\b|\bDROP\b|CREATE TABLE/i);
    expect(code).not.toMatch(/auto_motor_enabled|urgent_release_without_material|setval/i);
  });
});
