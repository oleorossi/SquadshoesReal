/**
 * Prestador: rendimento no grupo + aba Tiras do Ateliê.
 * specs/tira-material-de-estoque.md R3 / R17 / R18.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  STRAP_NAPA_MISSING_YIELD_REASON,
  strapNapaBlockReason,
  type CanonicalStrapDemandPreview,
} from '@/lib/canonicalStrapDemandPreview';

const read = (path: string) => readFileSync(path, 'utf8');

describe('rendimento canônico no grupo da tira', () => {
  it('GroupEditDialog hospeda origem + rendimento via StrapGroupConfigPanel', () => {
    const edit = read('src/components/groups/GroupEditDialog.tsx');
    expect(edit).toContain("from '@/components/groups/StrapGroupConfigPanel'");
    expect(edit).toContain('<StrapGroupConfigPanel');
    expect(edit).toContain('strap_origin');
    expect(edit).toContain('strap_labor_cost_per_m');
    // Não manda mais o rendimento só pro Hub.
    expect(edit).not.toMatch(/Cadastre rendimento no Hub de Tiras/u);
  });

  it('painel grava rendimento com set_strap_group_napa_yield', () => {
    const panel = read('src/components/groups/StrapGroupConfigPanel.tsx');
    const hook = read('src/hooks/useStrapGroupYields.ts');
    expect(hook).toContain("rpc('set_strap_group_napa_yield'");
    expect(panel).toContain('useSetStrapGroupNapaYield');
    expect(panel).toContain('m/m');
    expect(panel).toContain('prestador');
  });

  it('migration do preview prefere strap_group_napa_yields', () => {
    const mig = read('supabase/migrations/20270101043900_strap-yield-prefers-group.sql');
    expect(mig).toContain('strap_group_napa_yields');
    expect(mig).toContain('group_yield_preferred');
    expect(mig).toContain('enrich_consumo_strap_preview_recipe_yield');
    expect(mig).toContain('recipe_yield_fallback');
  });

  it('bloqueio de napa exige rendimento, não recipeId do Hub', () => {
    expect(STRAP_NAPA_MISSING_YIELD_REASON).toMatch(/grupo da tira/i);
    const withYieldNoRecipe: Pick<
      CanonicalStrapDemandPreview,
      'sourceMode' | 'recipeId' | 'confirmedYieldMPerM' | 'blockingReasons' | 'snapshotWarning' | 'softBlockingReasons'
    > = {
      sourceMode: 'internal',
      recipeId: null,
      confirmedYieldMPerM: 70,
      blockingReasons: [],
      softBlockingReasons: [],
    };
    expect(strapNapaBlockReason(withYieldNoRecipe)).toBeNull();

    const noYield = { ...withYieldNoRecipe, confirmedYieldMPerM: null };
    expect(strapNapaBlockReason(noYield)).toContain('grupo da tira');
  });
});

describe('Ateliê — aba Tiras', () => {
  it('view=tiras do Ateliê redireciona para o hub único de Tiras', () => {
    const page = read('src/pages/Atelie.tsx');
    expect(page).toContain("/tiras-artesanais?tab=ocs");
    const hub = read('src/pages/TerceirizadosHub.tsx');
    expect(hub).toContain("raw === 'tiras'");
    expect(hub).toContain('/tiras-artesanais?tab=ocs');
    expect(hub).not.toContain('AtelierStrapsView');
    expect(read('src/pages/ArtisanalStraps.tsx')).toContain('AtelierStrapsView');
  });

  it('hook e view chamam as RPCs vivas do Ateliê de tira', () => {
    const hook = read('src/hooks/useAtelierStraps.ts');
    const view = read('src/components/atelier/AtelierStrapsView.tsx');
    for (const rpc of [
      'list_atelier_strap_shortages',
      'generate_atelier_strap_service',
      'register_atelier_strap_received',
      'register_atelier_strap_produced',
      'list_atelier_strap_jobs',
      'set_strap_group_napa_yield',
    ]) {
      expect(hook).toContain(rpc);
    }
    expect(view).toContain('OS automática');
    expect(view).not.toContain('Gerar OS');
    expect(view).not.toContain('Gerar OC');
    expect(view).toContain('Recebido');
    expect(view).toContain('Produzido');
    expect(view).toContain('Salvar rendimento');
  });
});


describe('Ateliê — produção interna na nova dinâmica', () => {
  it('lista demandas por família+cor e subtotaliza napa por cor, sem gerar OC', () => {
    const mig = read('supabase/migrations/20270101068500_atelier_tiras_familia_cor.sql');
    expect(mig).toContain('sale_order_strap_demands');
    expect(mig).toContain('resolve_strap_sku');
    expect(mig).toContain('register_atelier_internal_strap_produced');
    expect(mig).toContain('p_create');
    expect(mig).toContain('false');
    expect(mig).not.toMatch(/materialize_strap_purchase_orders\(/u);
    expect(mig).not.toMatch(/generate_atelier_strap_purchase_and_service\(/u);
    expect(mig).not.toMatch(/auto_create_purchase_order\(/u);
    expect(mig).toContain('purchase_order_created');

    const hook = read('src/hooks/useAtelierStraps.ts');
    expect(hook).toContain("rpc('register_atelier_internal_strap_produced'");
    expect(hook).toContain('napa_required_m');
    expect(hook).toContain('demand_ids');

    const view = read('src/components/atelier/AtelierStrapsView.tsx');
    expect(view).toContain('groupInternalShortagesByColor');
    expect(view).toContain('Subtotal napa');
    expect(view).toContain('gera OC');
    expect(view).toContain('automática');
    expect(view).toContain('Produzido');
    expect(view).toContain('emEstoqueAProduzirLabel');
    expect(view).toContain('OS automática');
    expect(view).toContain('Reservar estoque');
    expect(view).not.toContain('Gerar OS');
    expect(view).toContain('Pedido de tiras');

    expect(mig).toContain('in_stock_m');
    expect(mig).toContain('finished_available_m');
    expect(mig).toContain('allocate_atelier_finished_strap_stock');
    expect(mig).toContain('reserved_stock');
  });

  it('gera OC automática de tira no formato novo, idempotente, sem tocar OC-01313/01314', () => {
    const mig = read('supabase/migrations/20270101068600_atelier_tiras_estoque_e_oc.sql');
    expect(mig).toContain('materialize_strap_purchase_orders');
    expect(mig).toContain('Pedido de tiras');
    expect(mig).toContain('strap-po-pv:');
    expect(mig).toContain("source_type = 'strap_demand'");
    expect(mig).toContain("'approved'");
    expect(mig).toContain("'dispensado'");
    expect(mig).toContain('OC-01313');
    expect(mig).toContain('OC-01314');
    expect(mig).toContain('linked_sale_order_ids');
    expect(mig).toContain('sale_order_id');
    expect(mig).toContain('manual_avulsa');
    expect(mig).toContain('generate_atelier_strap_purchase_and_service');
    // Não reativa um GUC de auto-compra genérica; só o canal strap_demand.
    expect(mig).not.toMatch(/set_config\('app\.allow_strap_auto_purchase',\s*'1'/u);
    expect(mig).toContain('Demanda automática');
    expect(mig).toContain("CONTINUE;");

    const view = read('src/components/atelier/AtelierStrapsView.tsx');
    expect(view).not.toContain('Gerar OC');
    expect(view).toContain('Pedido de tiras');
    expect(view).toContain('automática');
    expect(view).not.toContain('Gerar OC da napa e OS');
  });
});
