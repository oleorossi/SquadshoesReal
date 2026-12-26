import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');

function sqlFunction(source: string, name: string): string {
  const marker = `CREATE OR REPLACE FUNCTION public.${name}`;
  const start = source.indexOf(marker);
  expect(start, name).toBeGreaterThanOrEqual(0);
  return source.slice(start, start + 4000);
}

describe('troca de cor da tira em PV aberto — contrato', () => {
  const form = read('src/components/sale-orders/SaleOrderItemForm.tsx');
  const chooser = read('src/components/sale-orders/StrapPvOrigemChooser.tsx');
  const edit = read('src/lib/strapColorEdit.ts');
  const origem = read('src/lib/strapPvOrigem.ts');
  const writer = read('supabase/migrations/20270101005500_auto_internal_strap_intent_from_pv.sql');
  const preflight = read('supabase/migrations/20270101022300_sale_order_compensatory_cancel_physical_fact.sql');
  const os = read('supabase/migrations/20270109030000_os_tira_automatica_prestador.sql');
  const fechado = read('supabase/migrations/20270109020000_pedido_fechado_sem_demanda.sql');
  const pz103 = read('supabase/migrations/20270109040000_pz103_hash_sem_exibicao_de_tira.sql');
  const troca = read('supabase/migrations/20270109050000_troca_cor_tira_pv_aberto.sql');
  const saleOrders = read('src/hooks/useSaleOrders.ts');
  const overlock = read('supabase/migrations/20270101035000_tira-origem-fabrica-overlock.sql');
  const version = read('supabase/migrations/20270101015300_evitar_reentrada_snapshot_ao_alterar_status_pv.sql');

  it('a tela não usa mais o snapshot comprometido para travar cor e origem', () => {
    expect(form).toContain('strapColorOriginLockReason');
    expect(form).toContain('applyStrapLineColor');
    expect(form).toContain('resolveStrapOperationalOrigin');
    expect(read('src/lib/strapOrigin.ts')).toContain('isOverlock5mmStrap');
    expect(form).toContain('const readOnlyHistoricalColor = !!colorOriginLock');
    expect(form).not.toContain('readOnlyHistoricalColor = persistedLegacySnapshot');
    expect(form).not.toContain('Snapshot histórico preservado:');
    expect(form).toContain("pv_origem: 'prestador'");
    expect(form).not.toContain("pv_origem: 'fabrica' as const");
    expect(chooser).toContain('allowFactory');
    expect(chooser).toContain("value=\"prestador\"");
    expect(chooser).toContain("value=\"fabrica\"");
    expect(edit).toContain('Só a overlock 5 mm pode ser de fábrica.');
    expect(edit).toContain('Pedido já faturado ou expedido.');
    expect(origem).toContain("fabrica: 'Fábrica'");
    expect(origem).toContain("prestador: 'Prestador'");
    expect(origem).toContain("DEFAULT_STRAP_PV_ORIGEM: SelectableStrapPvOrigem = 'prestador'");
  });

  it('o save em Aprovado/Em Produção enfileira item_updated quando a cor muda', () => {
    expect(writer).toContain("v_item ? 'strap_colors'");
    expect(writer).toContain('IS DISTINCT FROM coalesce(v_current.strap_colors');
    expect(writer).toContain("v_event_type := CASE WHEN");
    expect(writer).toContain("'item_updated'");
    expect(writer).toContain("v_order_after.status IN ('Aprovado', 'Em Produção')");
    expect(writer).toContain('enqueue_sale_order_strap_demands');
  });

  it('Faturado e Expedido continuam recusados no preflight, e a versão do item sobe', () => {
    expect(preflight).toContain("v_command = 'update'");
    expect(preflight).toContain("'Faturado', 'Expedido', 'Concluído', 'Concluido'");
    expect(preflight).toContain('terminal_sale_order');
    expect(preflight).toContain('PV fechado/terminal não aceita edição.');
    const touch = sqlFunction(version, 'tg_touch_sale_order_version_from_item');
    expect(touch).toContain('sale_order_version_touch');
    expect(version).toContain('UPDATE public.sale_orders');
  });

  it('OS enviada não é reescrita e o fechado não cancela reserva de OS já enviada', () => {
    expect(os).toContain('sent_at IS NULL');
    expect(os).toContain('x.sent_at IS NOT NULL');
    expect(fechado).toContain('i.sent_at IS NOT NULL');
    expect(fechado).toContain('j.sent_at IS NULL');
    expect(fechado).toContain('j.received_at IS NULL');
  });

  it('PZ103 ignora rótulo e continua vendo cor e quantidade', () => {
    expect(pz103).toContain('normalize_material_plan_strap_colors');
    expect(pz103).toContain("s.value - 'group_name' - 'group_id'");
    expect(pz103).toContain("s.value - 'group_name'");
    expect(pz103).not.toContain("s.value - 'group_name' - 'group_id' - 'color_id'");
    expect(pz103).toContain('group_name sozinho mudou o hash');
    expect(pz103).toContain("USING ERRCODE = 'PZ103'");
    expect(overlock).toContain('sempre_fabrica');
    expect(overlock).toContain("t.name_norm = 'tira overlock'");
    expect(overlock).toContain('m.finished_width_mm = 5');
  });

  it('o servidor honra select_on_order, não reescreve linha igual e não cria reserva sem estoque', () => {
    expect(troca).toContain('CREATE OR REPLACE FUNCTION public.strap_prepare_color_mode');
    expect(troca).toContain('select_on_order do PV vence follow_main');
    expect(troca).toContain('public.strap_prepare_color_mode(');
    expect(troca).toContain('Só a overlock 5 mm pode ser de fábrica.');
    expect(troca).toContain('Esta tira já foi consumida ou recebida.');
    expect(troca).toContain('public.strap_item_identity_changed(');
    expect(troca).toContain('abs(coalesce(v_existing.gross_required_m, 0) - coalesce(v_gross, 0)) < 0.0001');
    expect(troca).toContain('v_existing.required_at IS NOT DISTINCT FROM v_week.window_end');
    expect(troca).toContain('IF v_existing.id IS NOT NULL AND v_existing.payload_hash=v_line_hash THEN\n          CONTINUE;');
    expect(troca).toContain('LANGUAGE sql\nSTABLE');
    expect(troca).toContain('WHEN v_line.needed_at < CURRENT_DATE AND needed_at IS NOT NULL THEN needed_at');
    expect(troca).toContain('p.prokind = \'f\'');
    expect(troca).toContain('strap_prepare_color_mode');
    expect(troca).toContain('strap_variant_id_for_finished_product');
    expect(troca).toContain('strap_factory_origin_preflight_blockers');
    expect(troca).toContain('strap_color_change_date');
    expect(troca).toContain('reference_id IS DISTINCT FROM (v_item->>\'reference_id\')::uuid');
    expect(troca).toContain('sem estoque não reserva');
    expect(troca).toContain('a migration não pode passar sem corrigir');
    expect(troca).not.toContain('CREATE TRIGGER trg_aa_skip_noop_sale_order_item');
    expect(troca).not.toContain('RAISE NOTICE');
    expect(troca).not.toContain('purchase_by_date := public.strap_date_not_past');
    expect(troca).not.toContain('CREATE TRIGGER trg_zz_cap_strap_reservation_without_stock');
    expect(troca).toContain('follow_main não honrou select_on_order em Aprovado');
    expect(troca).toContain('Faturado aceitou select_on_order');
    expect(troca).toContain('rótulo sozinho disparou mudança');
    expect(form).toContain('rehydrateStrapSourcingAfterColor');
    expect(saleOrders).toContain('skipBillingPatch');
    expect(saleOrders).toContain('delete (commandPayload as { billing_patch?: unknown }).billing_patch');
  });
});
