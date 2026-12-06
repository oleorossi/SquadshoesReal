import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: vi.fn() } }));

import {
  billingLabel,
  groupByOrder,
  groupBySole,
  groupOcLines,
  mapInjectionRow,
  sortOcsForOrder,
  splitReceipt,
  toInjector,
  mapShortageRow,
  summarizeShortage,
} from '@/lib/soleInjectionPlan';

const row = (o: Record<string, unknown>) => mapInjectionRow({
  sale_order_id: 'pv-a', order_number: 'PV-A', client_name: 'Cliente', pv_status: 'Aprovado',
  billing_week: '2026-12-S2', fila: 1, origem: 'reserva', product_id: 'sol-1', sku: 'SL01-02',
  sole_name: '01', color: 'CARAMELO', size_key: '37', size_ord: 37, necessario: 0,
  coberto_estoque: 0, em_oc: 0, oc_numeros: null, quebra: 0, a_injetar: 0, fisico: 0, ...o,
});

describe('soleInjectionPlan', () => {
  it('groupBySole soma por numeração e conta PVs', () => {
    const g = groupBySole([
      row({ necessario: 100, coberto_estoque: 40, a_injetar: 60 }),
      row({ sale_order_id: 'pv-b', order_number: 'PV-B', necessario: 50, a_injetar: 50 }),
      row({ size_key: '36', size_ord: 36, necessario: 30, em_oc: 30 }),
    ]);
    expect(g).toHaveLength(1);
    expect(g[0].pedidos).toBe(2);
    expect(g[0].sizes.map((s) => s.size_key)).toEqual(['36', '37']);
    expect(g[0].totals).toMatchObject({ necessario: 180, coberto_estoque: 40, em_oc: 30, a_injetar: 110 });
  });

  it('groupByOrder põe furo primeiro, depois o faturamento mais cedo, segurança por último', () => {
    const g = groupByOrder([
      row({ sale_order_id: null, order_number: 'Segurança', origem: 'seguranca', billing_week: null, fila: 99 }),
      row({ sale_order_id: 'pv-dez', order_number: 'PV-268', billing_week: '2026-12-S2', fila: 2 }),
      row({ sale_order_id: 'pv-nov', order_number: 'PV-255', billing_week: '2026-11-S5', fila: 1 }),
      row({ sale_order_id: 'pv-furo', order_number: 'PV-252', billing_week: '2026-11-S5', origem: 'furo', fila: 1 }),
    ]);
    expect(g.map((o) => o.order_number)).toEqual(['PV-252', 'PV-255', 'PV-268', 'Segurança']);
    expect(g[0].furo).toBe(true);
  });

  it('groupByOrder junta OCs distintas do PV', () => {
    const [o] = groupByOrder([
      row({ em_oc: 10, oc_numeros: 'OC-01, OC-02' }),
      row({ size_key: '38', size_ord: 38, em_oc: 5, oc_numeros: 'OC-02' }),
    ]);
    expect(o.soles[0].oc_numeros).toEqual(['OC-01', 'OC-02']);
    expect(o.totals.em_oc).toBe(15);
  });

  it('billingLabel', () => {
    expect(billingLabel('2026-12-S2')).toBe('S2 dez/26');
    expect(billingLabel(null)).toBe('sem prazo');
  });

  it('summarizeShortage mostra só o que falta, por solado e numeração', () => {
    const base = { order_id: 'op1', order_number: 'OP-1', product_id: 'sol-1', sku: 'SL01-02', sole_name: '01', color: 'CARAMELO', fisico: 0, outras_ops: 0, furo: 0 };
    const s = summarizeShortage([
      mapShortageRow({ ...base, size_key: '37', size_ord: 37, precisa: 240, falta: 240 }),
      mapShortageRow({ ...base, order_id: 'op2', order_number: 'OP-2', size_key: '37', size_ord: 37, precisa: 300, falta: 300 }),
      mapShortageRow({ ...base, size_key: '36', size_ord: 36, precisa: 10, falta: 0, fisico: 10 }),
    ]);
    expect(s).toHaveLength(1);
    expect(s[0].falta).toBe(540);
    expect(s[0].sizes).toEqual([expect.objectContaining({ size_key: '37', falta: 540 })]);
    expect(s[0].ops).toEqual(['OP-1', 'OP-2']);
  });

  it('mapInjectionRow separa do pedido, livre e injetor', () => {
    const r = row({ necessario: 100, coberto_estoque: 70, do_pedido: 50, coberto_livre: 20, em_oc: 30, injetor: 'INJ' });
    expect(r.do_pedido).toBe(50);
    expect(r.coberto_livre).toBe(20);
    expect(r.injetor).toBe('INJ');
    expect(toInjector(r)).toBe(30);
  });

  it('splitReceipt: até o saldo da OC vai pela OC, o resto vira livre', () => {
    const cells = splitReceipt(
      [{ size_key: '34', size_ord: 34, necessario: 490, do_pedido: 0 }, { size_key: '35', size_ord: 35, necessario: 980, do_pedido: 0 }],
      { 34: 500, 35: 980 },
      { 34: 490, 35: 980 },
    );
    expect(cells[0]).toMatchObject({ size_key: '34', pela_oc: 490, a_mais: 10, do_pedido: 490, livre: 10 });
    expect(cells[1]).toMatchObject({ size_key: '35', pela_oc: 980, a_mais: 0, do_pedido: 980, livre: 0 });
  });

  it('groupOcLines agrupa e sortOcsForOrder põe a OC do PV primeiro', () => {
    const base = { po_status: 'sent', supplier_name: 'INJ', product_id: 'sol-1' };
    const ocs = groupOcLines([
      { ...base, purchase_order_id: 'a', po_number: 'OC-01342', source_pv_ids: ['x', 'y'], item_id: '1', size_key: '39', restante: 40 },
      { ...base, purchase_order_id: 'b', po_number: 'OC-01400', source_pv_ids: ['pv-a'], item_id: '2', size_key: '34', restante: 490 },
      { ...base, purchase_order_id: 'b', po_number: 'OC-01400', source_pv_ids: ['pv-a'], item_id: '3', size_key: '35', restante: 980 },
      { ...base, purchase_order_id: 'c', po_number: 'OC-01001', source_pv_ids: [], item_id: '4', size_key: '35', restante: 0 },
    ]);
    expect(ocs.map((o) => o.po_number)).toEqual(['OC-01342', 'OC-01400']);
    expect(ocs[1].total).toBe(1470);
    expect(sortOcsForOrder(ocs, 'pv-a')[0].po_number).toBe('OC-01400');
  });
});
