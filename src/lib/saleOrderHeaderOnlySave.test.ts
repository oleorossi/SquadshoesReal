import { describe, expect, it } from 'vitest';
import type { SaleOrderItemFormData } from '@/hooks/useSaleOrders';
import { itemDemandIntentKey, resolveHeaderOnlySaveItems } from './saleOrderHeaderOnlySave';

const line = 'tl-1';
const base = (over: Partial<SaleOrderItemFormData> = {}): SaleOrderItemFormData => ({
  id: 'i-off',
  reference_id: 'ref-i90',
  color: 'OFF WHITE',
  grade: { 25: 1, 26: 1 },
  unit_price: 31.8,
  quantity: 98,
  fichas: 49,
  strap_colors: [{ id: line, technical_strap_line_id: line, label: 'TIRA 1', color: 'OFF WHITE', color_id: 'c-1', pv_origem: 'fabrica' }],
  strap_sourcing: { [line]: { source_mode: 'internal', color_id: 'c-1', gross_required_m: 211.68, required_at: '2026-11-23', main_production_start: '2026-11-27', schedule_revision: 0 } },
  strap_sourcing_revision: 3,
  selected_terceirizacao_ids: [],
  terceirizacao_quantities: {},
  outsourced_sectors: {},
  ...over,
});

describe('save só de cabeçalho (PV-00250: só a NF)', () => {
  it('campos derivados da tira recalculados na tela não contam como mudança', () => {
    const original = [base(), base({ id: 'i-ros', color: 'ROSADO', quantity: 360 })];
    const drifted = original.map((item) => ({
      ...item,
      strap_colors: item.strap_colors!.map((s) => ({ ...s, pv_origem: null, consumption: 0.36 })),
      strap_sourcing: { [line]: { source_mode: 'internal' as const, color_id: 'c-1', gross_required_m: 199.1, required_at: '2026-12-10', main_production_start: '2026-12-12', schedule_revision: 2, strap_variant_id: 'v-1' } },
    }));
    const out = resolveHeaderOnlySaveItems(original, drifted);
    expect(out).not.toBeNull();
    // reenvia exatamente o que foi carregado → servidor classifica neutro
    expect(out![0].strap_sourcing).toEqual(original[0].strap_sourcing);
    expect(out![1].strap_colors).toEqual(original[1].strap_colors);
  });

  it('preço e observação editados seguem no payload', () => {
    const out = resolveHeaderOnlySaveItems([base()], [base({ unit_price: 40, observation: 'x' })]);
    expect(out![0].unit_price).toBe(40);
    expect(out![0].observation).toBe('x');
  });

  it('ordem de chaves e grade com zero não contam', () => {
    expect(itemDemandIntentKey(base({ grade: { 26: 1, 25: 1, 27: 0 } })))
      .toBe(itemDemandIntentKey(base()));
  });

  it.each([
    ['quantidade', { quantity: 90, fichas: 45 }],
    ['cor', { color: 'PRETO' }],
    ['grade', { grade: { 25: 2, 26: 1 } }],
    ['material', { material_variant_id: 'mv-2' }],
    ['cor da tira', { strap_colors: [{ id: line, technical_strap_line_id: line, label: 'TIRA 1', color: 'PRETO', color_id: 'c-2' }] }],
    ['origem da tira', { strap_sourcing: { [line]: { source_mode: 'buy_ready' as const } } }],
    ['terceirização', { selected_terceirizacao_ids: ['t-1'] }],
    ['dublagem', { dublagem_mode: 'internal' as const }],
    ['ateliê', { atelier_execution_mode: 'contractor' as const }],
  ])('mudança de %s segue o fluxo normal', (_label, over) => {
    expect(resolveHeaderOnlySaveItems([base()], [base(over as Partial<SaleOrderItemFormData>)])).toBeNull();
  });

  it('item novo ou removido segue o fluxo normal', () => {
    expect(resolveHeaderOnlySaveItems([base()], [base(), base({ id: undefined, color: 'AZUL' })])).toBeNull();
    expect(resolveHeaderOnlySaveItems([base(), base({ id: 'i-2' })], [base()])).toBeNull();
    expect(resolveHeaderOnlySaveItems(null, [base()])).toBeNull();
  });
});

describe('cor mantida vai como carregada (OS-00391)', () => {
  it('editar outra cor não altera o item mantido', async () => {
    const { pinUnchangedItemsToBaseline } = await import('./saleOrderHeaderOnlySave');
    const kept = base({ id: 'i-ros', color: 'ROSADO' });
    const other = base({ id: 'i-off' });
    const driftedKept = { ...kept, strap_sourcing: { [line]: { source_mode: 'internal' as const, gross_required_m: 1 } } };
    const out = pinUnchangedItemsToBaseline([other, kept], [base({ id: 'i-off', quantity: 50, fichas: 25 }), driftedKept]);
    expect(out[1].strap_sourcing).toEqual(kept.strap_sourcing);
    expect(out[0].quantity).toBe(50);
  });

  it('mudança de dublagem na cor editada não volta ao baseline', async () => {
    const { pinUnchangedItemsToBaseline } = await import('./saleOrderHeaderOnlySave');
    const original = base({ id: 'i-off', dublagem_mode: null });
    const edited = base({ id: 'i-off', dublagem_mode: 'internal' });
    const out = pinUnchangedItemsToBaseline([original], [edited]);
    expect(out[0].dublagem_mode).toBe('internal');
  });
});
