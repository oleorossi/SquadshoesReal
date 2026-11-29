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

describe('OC automática: agrupada A definir e chave própria (68800)', () => {
  const mig = read(
    'supabase/migrations/20270101068800_oc_auto_sem_fornecedor_e_chave.sql',
  );

  it('cria a chave auto_purchase_orders_enabled desligada e não mexe no motor', () => {
    expect(mig).toContain("INSERT INTO public.system_settings");
    expect(mig).toContain("'auto_purchase_orders_enabled'");
    expect(mig).toContain("'false'::jsonb");
    expect(mig).toContain('ON CONFLICT (key) DO NOTHING');
    expect(mig).toContain('auto_purchase_orders_is_enabled');
    expect(mig).not.toMatch(/SET\s+auto_motor_enabled\s*=\s*true/i);
    expect(mig).not.toMatch(
      /UPDATE\s+public\.atelier_settings[\s\S]{0,400}auto_motor_enabled/i,
    );
    expect(mig).not.toMatch(/urgent_release_without_material\s*=\s*true/i);
    expect(mig).not.toMatch(
      /UPDATE\s+public\.system_settings[\s\S]{0,300}value\s*=\s*'true'::jsonb/i,
    );
    expect(mig).not.toMatch(
      /INSERT INTO public\.system_settings[\s\S]{0,200}'true'::jsonb/i,
    );
    expect(mig).toContain("'auto_purchase_orders_enabled',\n  'false'::jsonb".replace("\\n  ", "\n  "));
  });

  it('agrupa itens sem fornecedor numa OC rascunho A definir, idempotente', () => {
    expect(mig).toContain("'A definir'");
    expect(mig).toContain('auto_pv:nosupplier:');
    expect(mig).toContain('auto_pv:outbox:none:');
    expect(mig).toContain('agrupa_na_oc_a_definir_aberta');
    expect(mig).toContain('Itens sem fornecedor (A definir). Aguardando definição de fornecedor.');
    expect(mig).toContain("'draft'");
    expect(mig).toContain("'pendente_aprovacao'");
    expect(mig).toContain('existing_a_definir');
    expect(mig).toContain('supplier_id IS NULL');
  });

  it('não promove nem altera OCs abertas com fornecedor; só cria OCs novas aprovadas', () => {
    expect(mig).toContain('cobertura_oc_aberta_sem_alterar');
    expect(mig).toContain('nova_oc_per_pv_sem_alterar_abertas');
    expect(mig).toContain('Não promove');
    expect(mig).not.toMatch(/WHERE action IN \('criar', 'atualizar', 'promover'\)/);
    expect(mig).toContain("WHERE action IN ('criar', 'atualizar')");
    expect(mig).toContain("'promoted', 0");
    expect(mig).toContain('OC-01301');
    expect(mig).toContain('OC-01313');
    expect(mig).toContain('OC-01314');
    expect(mig).toContain('Pedido de tiras');
    expect(mig).toContain('nova_oc_strap_demand_uso_separado_do_cabedal');
  });

  it('apply e materialize usam a chave própria, não auto_motor_enabled', () => {
    expect(mig).toContain("reason', 'auto_purchase_orders_enabled=false'");
    expect(mig).toContain('auto_purchase_orders_is_enabled()');
    expect(mig).toContain('oc_automatica_materiais_20270101068800');
    expect(mig).toContain('OC nova de tira só com auto_purchase_orders_enabled');
    expect(mig).not.toMatch(
      /IF NOT v_motor THEN/,
    );
    // A âncora $old$ cita o gate 68700 só para substituí-lo.
    expect(mig).toContain("$old$");
    expect(mig).toContain("IF NOT public.auto_purchase_orders_is_enabled()");
    const liveGate = mig.split("$old$")[0] + mig.split("$old$").slice(2).join("$old$");
    expect(liveGate).not.toMatch(
      /SELECT s\.auto_motor_enabled FROM public\.atelier_settings/,
    );
    expect(mig).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.apply_auto_purchase_orders\(uuid\[\]\) TO service_role;/,
    );
    expect(mig).not.toMatch(
      /GRANT EXECUTE ON FUNCTION public\.apply_auto_purchase_orders\(uuid\[\]\) TO authenticated/,
    );
  });
});

describe('OC automática: preço positivo na linha (69100)', () => {
  const mig = read(
    'supabase/migrations/20270101069100_oc_auto_preco_positivo.sql',
  );

  it('não liga flags e preenche preço da agrupada A definir sem cadastro', () => {
    expect(mig).not.toMatch(/SET\s+auto_motor_enabled\s*=\s*true/i);
    expect(mig).not.toMatch(/urgent_release_without_material\s*=\s*true/i);
    expect(mig).not.toMatch(/auto_purchase_orders_enabled[\s\S]{0,80}'true'::jsonb/);
    expect(mig).toContain('0.01');
    expect(mig).toContain('sem preço de compra positivo');
    expect(mig).toContain('apply_auto_purchase_orders');
  });
});

describe('OC automática: tira nasce aprovada com a chave (69200)', () => {
  const mig = read(
    'supabase/migrations/20270101069200_oc_auto_tira_nasce_aprovada.sql',
  );

  it('afrouxa só o INSERT com a chave ligada e preserva 01313/01314 no fluxo de aprovação', () => {
    expect(mig).toContain('auto_purchase_orders_is_enabled');
    expect(mig).toContain("'approved'");
    expect(mig).toContain("'dispensado'");
    expect(mig).toContain("app.strap_po_engine");
    expect(mig).toContain('approve_strap_purchase_order');
    expect(mig).toContain('01313');
    expect(mig).toContain('01314');
    expect(mig).not.toMatch(/SET\s+auto_motor_enabled\s*=\s*true/i);
    expect(mig).not.toMatch(/urgent_release_without_material\s*=\s*true/i);
  });
});

describe('OC automática: tira pending depois aprovada (69300)', () => {
  const mig = read(
    'supabase/migrations/20270101069300_oc_auto_tira_promove_apos_itens.sql',
  );

  it('promove só OC nova de tira após incluir itens, sem tocar 01313/01314', () => {
    expect(mig).toContain("'pending'");
    expect(mig).toContain("'approved'");
    expect(mig).toContain("app.strap_po_engine");
    expect(mig).toContain('OC-01313');
    expect(mig).toContain('OC-01314');
    expect(mig).not.toMatch(/SET\s+auto_motor_enabled\s*=\s*true/i);
  });
});

describe('OC automática: Pedido de tiras avulso per_pv (69400)', () => {
  const mig = read(
    'supabase/migrations/20270101069400_oc_auto_tiras_per_pv.sql',
  );

  it('nasce aprovada com obs Pedido de tiras, sem canal strap_demand canônico', () => {
    expect(mig).toContain('strap-po-pv:');
    expect(mig).toContain('Pedido de tiras');
    expect(mig).toContain("'per_pv'");
    expect(mig).toContain("'approved'");
    expect(mig).toContain('OC-01313');
    expect(mig).toContain('OC-01314');
    expect(mig).not.toMatch(/SET\s+auto_motor_enabled\s*=\s*true/i);
  });
});
