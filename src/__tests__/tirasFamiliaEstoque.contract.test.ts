import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const read = (file: string) => readFileSync(resolve(ROOT, file), 'utf8');

const MIGRATION = read('supabase/migrations/20270101067600_tiras_familia_estoque.sql');
const SHEET = read('src/pages/TechnicalSheets.tsx');
const ITEM_FORM = read('src/components/sale-orders/SaleOrderItemForm.tsx');
const RESOLUTION_HOOK = read('src/hooks/useSaleOrderStrapResolution.ts');
const DRAIN_LIVE = MIGRATION;

describe('tiras família + estoque (20270101067600)', () => {
  it('o resolver prioriza saldo e devolve stock_m', () => {
    expect(MIGRATION).toContain('CREATE OR REPLACE FUNCTION private.resolve_strap_sku(');
    expect(MIGRATION).toContain('(coalesce(p.quantity, 0) > 0) DESC');
    expect(MIGRATION).toContain('(p.strap_base_group_id IS NOT DISTINCT FROM v_napa) DESC');
    expect(MIGRATION).toContain("'stock_m'");
  });

  it('o writer do PV expõe uso/falta e exige confirmação de SKU comprar-pronto novo', () => {
    expect(MIGRATION).toContain('CREATE OR REPLACE FUNCTION private.prepare_sale_order_item_straps_v2(');
    expect(MIGRATION).toContain("'uses_stock_m'");
    expect(MIGRATION).toContain("'shortage_m'");
    expect(MIGRATION).toContain("'stock_available_m'");
    expect(MIGRATION).toContain('confirm_new_sku');
    expect(MIGRATION).toContain('confirme a criação do SKU desta tira comprada pronta em cor nova');
  });

  it('não aplica origem comprar_pronto nem preenchimento de ficha real', () => {
    expect(MIGRATION).not.toMatch(/UPDATE\s+public\.product_groups[\s\S]{0,400}strap_origin\s*=\s*'comprar_pronto'/);
    expect(MIGRATION).not.toContain('049cef09-f46f-4017-b9c7-e927b52b8632');
    expect(MIGRATION).not.toContain('PV-00249');
  });

  it('mapeia Elástico G 20/25/30 e cria a medida chata 16 mm', () => {
    expect(MIGRATION).toContain('a20b0000-7c52-4776-958f-fb49e7835920');
    expect(MIGRATION).toContain('a25b0000-7c52-4776-958f-fb49e7835925');
    expect(MIGRATION).toContain('a30b0000-7c52-4776-958f-fb49e7835930');
    expect(MIGRATION).toContain('c16a5bc4-208b-4951-a6d5-6aeb44201616');
    expect(MIGRATION).toContain('ade47386-6e24-4cbf-87a8-d86eaf1a0fc6');
    expect(MIGRATION).toContain("origem_padrao");
    expect(MIGRATION).toContain("'sempre_sku_acabado'");
  });

  it('a ficha recusa tira sem família quando strap_colors muda, sem auto-preencher', () => {
    expect(MIGRATION).toContain('tg_require_technical_strap_family');
    expect(MIGRATION).toContain('NEW.strap_colors IS NOT DISTINCT FROM OLD.strap_colors');
    expect(MIGRATION).not.toMatch(/WHEN\s*\(\s*TG_OP/);
    expect(MIGRATION).not.toMatch(/jsonb_set\([\s\S]*group_id/);
  });

  it('o drain vivo sai cedo com fila vazia e preserva watchdog e strike', () => {
    const early = DRAIN_LIVE.indexOf("reason', 'empty_queue'");
    const watchdog = DRAIN_LIVE.indexOf('FROM cron.job_run_details');
    const lock = DRAIN_LIVE.indexOf("reason', 'drain_in_progress'");
    const strike = DRAIN_LIVE.indexOf('IF v_blocked > 0 AND v_processed = 0 AND v_cabeca IS NOT NULL THEN');
    expect(lock).toBeGreaterThan(-1);
    expect(early).toBeGreaterThan(lock);
    expect(watchdog).toBeGreaterThan(early);
    expect(strike).toBeGreaterThan(watchdog);
    expect(DRAIN_LIVE).toContain('strap_demand_jobs_claim_idx');
    expect(DRAIN_LIVE).not.toMatch(/CREATE OR REPLACE PROCEDURE public\.drain_strap_demand_jobs/);
  });

  it('cria o índice de contributions por demanda e status', () => {
    expect(MIGRATION).toContain('purchase_demand_contributions_demand_status_idx');
    expect(MIGRATION).toContain('(sale_order_strap_demand_id, status)');
  });

  it('a ficha usa o rótulo Tipo / família da tira e bloqueia salvamento sem grupo', () => {
    expect(SHEET).toContain('Tipo / família da tira');
    expect(SHEET).toContain('hasStrapFamilyGroup');
    expect(SHEET).toContain('selecione o tipo/família da tira antes de salvar');
  });

  it('o PV mostra uso do estoque e pede confirmação de cor nova em tira pronta', () => {
    expect(ITEM_FORM).toContain('formatStrapStockUse');
    expect(ITEM_FORM).toContain('confirm_new_sku');
    expect(ITEM_FORM).toContain("colorMode === 'follow_main'");
    expect(RESOLUTION_HOOK).toContain('preview_sale_order_strap_resolution');
  });
});
