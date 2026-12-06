import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildPerPvGroups,
  isCancelledOcStatus,
  ordersShownInGroup,
} from '@/lib/perPvPurchaseOrderList';

const read = (p: string) => readFileSync(resolve(p), 'utf8');

const oc = (
  id: string,
  order_number: string,
  status: string,
  total: number,
  created_at: string,
  pv: string | string[],
) => ({
  id,
  order_number,
  status,
  total_value: total,
  created_at,
  source_pv_ids: Array.isArray(pv) ? pv : [pv],
});

describe('OCs por pedido — recorte da lista dedicada', () => {
  const pvs = [
    { id: 'pv-268', order_number: 'PV-00268', status: 'Aprovado', deleted_at: null },
    { id: 'pv-265', order_number: 'PV-00265', status: 'Aprovado', deleted_at: null },
    { id: 'pv-97', order_number: 'PV-2026-00097', status: 'Cancelado', deleted_at: null },
    { id: 'pv-gone', order_number: 'PV-00216', status: 'Aprovado', deleted_at: '2026-09-26T00:00:00-03:00' },
    { id: 'pv-fat', order_number: 'PV-00241', status: 'Faturado', deleted_at: null },
  ];

  const orders = [
    oc('a', 'OC-01399', 'approved', 3596.05, '2026-12-03T05:49:02-03:00', 'pv-268'),
    oc('b', 'OC-01397', 'approved', 5330.42, '2026-12-03T05:49:02-03:00', 'pv-268'),
    oc('c', 'OC-01421', 'approved', 1092, '2026-12-03T09:43:42-03:00', 'pv-265'),
    oc('d', 'OC-00495', 'cancelled', 57.4528, '2026-09-14T22:40:04-03:00', 'pv-97'),
    oc('e', 'OC-00405', 'cancelled', 100, '2026-09-07T15:11:07-03:00', 'pv-97'),
    oc('f', 'OC-00981', 'cancelled', 68.4, '2026-09-25T13:08:07-03:00', 'pv-gone'),
    oc('g', 'OC-01227', 'cancelled', 500, '2026-10-26T09:37:02-03:00', 'pv-fat'),
    oc('h', 'OC-MISSING', 'cancelled', 10, '2026-09-01T00:00:00-03:00', 'pv-unknown'),
  ];

  it('esconde por padrão grupos cancelados, PV cancelado, excluído ou inexistente', () => {
    const built = buildPerPvGroups(orders, pvs);
    expect(built.groups.map((g) => g.pvNumber)).toEqual([
      'PV-00265',
      'PV-00268',
      'PV-00241',
      'PV-00216',
      'PV-2026-00097',
      'pv-unknown',
    ]);
    expect(built.groups.filter((g) => !g.hiddenByDefault).map((g) => g.pvNumber)).toEqual([
      'PV-00265',
      'PV-00268',
    ]);
    expect(built.activeOcCount).toBe(3);
    expect(built.activeOcTotal).toBeCloseTo(3596.05 + 5330.42 + 1092, 2);
    expect(built.hiddenGroupCount).toBe(4);
    expect(built.hiddenOcCount).toBe(5);
    expect(built.activeOrdersOnInactivePvs).toEqual([]);
    expect(built.groups.find((g) => g.pvNumber === 'PV-2026-00097')?.cancelledPv).toBe(true);
    expect(built.groups.find((g) => g.pvNumber === 'PV-00216')?.deleted).toBe(true);
    expect(built.groups.find((g) => g.pvId === 'pv-unknown')?.missing).toBe(true);
  });

  it('não coloca PV-2026-… cancelado acima dos pedidos ativos, mesmo com o toggle ligado', () => {
    const built = buildPerPvGroups(orders, pvs);
    expect(built.groups[0].pvNumber).toBe('PV-00265');
    expect(built.groups[1].pvNumber).toBe('PV-00268');
    const idx97 = built.groups.findIndex((g) => g.pvNumber === 'PV-2026-00097');
    expect(idx97).toBeGreaterThan(1);
  });

  it('OC aberta em PV cancelado/inexistente entra no alerta e o grupo fica oculto por padrão', () => {
    const stray = oc('z', 'OC-09999', 'approved', 10, '2026-12-04T00:00:00-03:00', 'pv-97');
    const built = buildPerPvGroups([...orders, stray], pvs);
    expect(built.activeOrdersOnInactivePvs.map((o) => o.id)).toEqual(['z']);
    const g = built.groups.find((x) => x.pvNumber === 'PV-2026-00097');
    expect(g?.hiddenByDefault).toBe(true);
    expect(g?.openCount).toBe(1);
    expect(built.activeOcCount).toBe(3);
  });

  it('toggle desligado mostra só OCs abertas dentro do grupo ativo', () => {
    const mixed = [
      oc('a', 'OC-01304', 'draft', 60, '2026-11-25T15:02:02-03:00', 'pv-265'),
      oc('b', 'OC-01301', 'cancelled', 109.9384, '2026-11-25T15:02:02-03:00', 'pv-265'),
    ];
    const built = buildPerPvGroups(mixed, pvs);
    const g = built.groups[0];
    expect(g.hiddenByDefault).toBe(false);
    expect(ordersShownInGroup(g, false).map((o) => o.id)).toEqual(['a']);
    expect(ordersShownInGroup(g, true).map((o) => o.id)).toEqual(['a', 'b']);
    expect(built.hiddenOcCount).toBe(1);
  });

  it('reconhece cancelled e canceled', () => {
    expect(isCancelledOcStatus('cancelled')).toBe(true);
    expect(isCancelledOcStatus('canceled')).toBe(true);
    expect(isCancelledOcStatus('approved')).toBe(false);
  });

  it('página usa formatMoney, toggle padrão desligado e hook lê status/deleted_at', () => {
    const page = read('src/pages/PurchaseOrdersPerPv.tsx');
    expect(page).toContain('formatMoney');
    expect(page).not.toContain('formatCurrency');
    expect(page).toContain('Mostrar canceladas/antigas');
    expect(page).toContain('useState(false)');
    expect(page).toContain('buildPerPvGroups');
    expect(page).not.toContain("localeCompare(pvNumById[a[0]]");
    const hook = read('src/hooks/usePurchaseOrders.ts');
    expect(hook).toContain("select('id, order_number, status, deleted_at')");
  });
});
