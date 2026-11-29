import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (rel: string) => readFileSync(resolve(rel), 'utf8');

describe('OC automática aprovada para todos os materiais (68700)', () => {
  const mig = read(
    'supabase/migrations/20270101068700_oc_automatica_materiais_aprovada.sql',
  );

  it('não liga auto_motor_enabled nem urgent_release em produção', () => {
    expect(mig).not.toMatch(/SET\s+auto_motor_enabled\s*=\s*true/i);
    expect(mig).not.toMatch(
      /UPDATE\s+public\.atelier_settings[\s\S]{0,400}auto_motor_enabled\s*=\s*true/i,
    );
    expect(mig).not.toMatch(/urgent_release_without_material\s*=\s*true/i);
    expect(mig).toContain('auto_motor_enabled=false');
    expect(mig).toContain('apply_auto_purchase_orders só grava se auto_motor_enabled = true');
  });

  it('oferece prévia somente leitura e apply idempotente, com tiras separadas', () => {
    expect(mig).toContain('preview_auto_purchase_orders');
    expect(mig).toContain('apply_auto_purchase_orders');
    expect(mig).toContain('compute_materials_per_pv');
    expect(mig).toContain('Pedido de tiras');
    expect(mig).toContain('OC de compra do pedido');
    expect(mig).toContain('strap-po-pv:');
    expect(mig).toContain('auto_pv:approved:');
    expect(mig).toContain("source_type");
    expect(mig).toContain('strap_demand');
    expect(mig).toContain('per_pv');
    expect(mig).toContain("'approved'");
    expect(mig).toContain("'dispensado'");
    expect(mig).toContain('OC-01313');
    expect(mig).toContain('OC-01314');
    expect(mig).toContain('PV-00249');
    expect(mig).toContain('PV-00251');
    expect(mig).toContain('blocked_sem_fornecedor'.replace('blocked', 'bloqueado'));
    expect(mig).toContain('residual_ignorado');
    expect(mig).toContain('sale_order_strap_demands');
    expect(mig).toContain('reservas');
  });

  it('apply recusa com a flag desligada e nunca toca 01313/01314', () => {
    expect(mig).toContain("reason', 'auto_motor_enabled=false'");
    expect(mig).toContain('v_frozen');
    expect(mig).toContain("ARRAY['OC-01313', 'OC-01314']");
    expect(mig).toMatch(/GRANT EXECUTE ON FUNCTION public\.preview_auto_purchase_orders/);
    // apply não é liberado para authenticated — só service_role.
    expect(mig).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.apply_auto_purchase_orders\(uuid\[\]\) TO service_role;/,
    );
    expect(mig).not.toMatch(
      /GRANT EXECUTE ON FUNCTION public\.apply_auto_purchase_orders\(uuid\[\]\) TO authenticated/,
    );
  });

  it('materialize de tiras não cria OC nova enquanto o motor estiver desligado', () => {
    expect(mig).toContain('materialize_strap_purchase_orders');
    expect(mig).toContain('oc_automatica_materiais_20270101068700');
    expect(mig).toContain('OC nova de tira só com o motor ligado');
    expect(mig).toContain('CONTINUE;');
  });
});
