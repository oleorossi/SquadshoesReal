import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Incidente PV-00268 (03/12/2026): aprovado com material em falta, a outbox
// gerou só rascunhos semanais (draft / pendente_aprovacao) em vez das OCs já
// aprovadas da regra de 29/11. PV-00265 (aprovado via "mover item") ficou sem
// nenhuma OC porque a movimentação não publicava evento na outbox.
const MIG = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270103070000_oc_auto_aprovada_na_aprovacao_do_pv.sql'),
  'utf8',
);

const fn = (name: string) => {
  const start = MIG.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = MIG.indexOf('$function$;', start);
  expect(end).toBeGreaterThan(start);
  return MIG.slice(start, end);
};

describe('OC automática nasce aprovada na aprovação do PV (PV-00268)', () => {
  const proc = fn('process_sale_order_purchase_shortages');

  it('só muda o comportamento com a chave auto_purchase_orders_enabled e PV aprovado/em produção', () => {
    expect(proc).toContain('v_auto := public.auto_purchase_orders_is_enabled()');
    expect(proc).toMatch(/AND v_status IN \('Aprovado', 'Em Produção'\)/);
    expect(proc).toContain("<> ALL (ARRAY['PV-00249', 'PV-00251'])");
  });

  it('usa OC própria do PV por fornecedor (não a semanal compartilhada)', () => {
    expect(proc).toContain("v_scope := 'pv:' || p_sale_order_id::text;");
    expect(proc).toContain('v_shared := false;');
    // rascunho compartilhado com outros PVs não é re-chaveado para este PV
    expect(proc).toMatch(/NOT v_auto\s+OR COALESCE\(\(SELECT po\.source_pv_ids[\s\S]*?<@ ARRAY\[p_sale_order_id\]/);
    // a OC de onde a parte do PV saiu não conta como "OC manual já vinculada"
    expect(proc).toContain('AND po.id IS DISTINCT FROM v_detached');
  });

  it('promove a OC com fornecedor para approved/dispensado com a observação do pedido', () => {
    const promo = proc.slice(proc.indexOf('FOR v_promo IN'));
    expect(promo).toContain('AND e.supplier_id IS NOT NULL');
    expect(promo).toContain("COALESCE(po.source_pv_ids, ARRAY[]::uuid[]) = ARRAY[p_sale_order_id]");
    expect(promo).toContain("po.order_number <> ALL (ARRAY['OC-01313', 'OC-01314'])");
    expect(promo).toContain('public.pv_purchase_order_is_system_editable(po.id, false)');
    expect(promo).toContain("SET status = 'approved'");
    expect(promo).toContain("approval_status = 'dispensado'");
    expect(promo).toContain("'OC de compra do pedido ' || v_order_number");
    expect(proc).toContain("'promoted', v_promoted");
  });

  it('não abre alerta a cada evento quando a OC aprovada ainda cobre a falta', () => {
    expect(proc).toContain("AND v_po.status = 'approved'");
    expect(proc).toMatch(/SELECT sum\(poi\.quantity\)[\s\S]*?poi\.purchase_order_id = v_po_id/);
    expect(proc).toContain("'auto_pv:outbox:' || v_effect.supplier_key || ':' || v_scope");
  });

  it('mantém a OC A definir em rascunho e as tiras artesanais fora deste canal', () => {
    expect(proc).toContain("'draft',\n          'pendente_aprovacao',");
    expect(proc).toContain('AND NOT COALESCE(pg.is_artisanal_strap, false)');
  });

  it('não liga flags nem cria tabela', () => {
    expect(MIG).not.toMatch(/UPDATE\s+public\.system_settings/i);
    expect(MIG).not.toMatch(/INSERT\s+INTO\s+public\.system_settings/i);
    expect(MIG).not.toMatch(/CREATE\s+TABLE/i);
    expect(MIG).not.toMatch(/auto_motor_enabled[\s\S]{0,40}true/);
    expect(MIG).not.toMatch(/setval\(/i);
  });

  it('mantém o ACL: só service_role executa a compra da outbox', () => {
    expect(MIG).toContain(
      'REVOKE ALL ON FUNCTION public.process_sale_order_purchase_shortages(uuid) FROM PUBLIC, anon, authenticated;',
    );
    expect(MIG).toContain(
      'GRANT EXECUTE ON FUNCTION public.process_sale_order_purchase_shortages(uuid) TO service_role;',
    );
  });
});

describe('mover item publica evento para a compra recalcular (PV-00265)', () => {
  const move = fn('move_sale_order_item');

  it('sai do modo interno só para marcar origem e destino e volta', () => {
    const at = move.indexOf("PERFORM set_config('app.sale_order_command_internal', '', true);");
    expect(at).toBeGreaterThan(0);
    const tail = move.slice(at);
    expect(tail).toMatch(/UPDATE public\.sale_orders\s+SET costs_dirty_at = clock_timestamp\(\)\s+WHERE id IN \(v_src\.id, v_target_id\);/);
    expect(tail).toContain("PERFORM set_config('app.sale_order_command_internal', '1', true);");
    expect(tail.indexOf("set_config('app.sale_order_command_internal', '1'"))
      .toBeLessThan(tail.indexOf("set_config('app.sale_order_item_move', '', true)"));
  });

  it('mantém o ACL do mover item', () => {
    expect(MIG).toContain(
      'GRANT EXECUTE ON FUNCTION public.move_sale_order_item(uuid, uuid, bigint, bigint, text, text, jsonb) TO authenticated, service_role;',
    );
  });
});
