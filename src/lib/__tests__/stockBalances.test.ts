import { describe, expect, it } from 'vitest';
import { buildFamilyBalances, computeBalanceKpis, filterFamilyBalances, SEM_FAMILIA } from '../stockBalances';

const napa = { name: 'NAPA SOFT' };
const products = [
  { id: 'a', name: 'NAPA SOFT', color: 'AREIA', unit: 'm', quantity: 60, unit_price: 17.34, location: 'A1', product_groups: napa },
  { id: 'b', name: 'NAPA SOFT', color: 'OFF WHITE', unit: 'm', quantity: 0, unit_price: 17.34, product_groups: napa },
  { id: 'c', name: 'NAPA SOFT', color: 'MARROM', unit: 'm', quantity: 0, unit_price: 17.34, product_groups: napa },
  { id: 'd', name: 'REBITE', color: 'GOLD', unit: 'un', quantity: 3316, reserved_stock: 3316, unit_price: 0.035, product_groups: { name: 'COMPONENTES' } },
  { id: 'e', name: 'PARAFUSO', color: '', unit: 'cm', quantity: 10, unit_price: 0, product_groups: { name: 'COMPONENTES' } },
  { id: 'f', name: 'COLA PVC', unit: 'kg', quantity: 0, unit_price: 18 },
  { id: 'g', name: 'SOLA 01', category: 'Solado', quantity: 100, unit_price: 2 },
  { id: 'h', name: 'INATIVO', quantity: 5, active: false },
];
const emOc = new Map([['b', 40.71], ['f', 79.03]]);

describe('stockBalances', () => {
  const fams = buildFamilyBalances(products, emOc);

  it('agrupa por família, cor vira a linha e solado/inativo ficam fora', () => {
    const n = fams.find((f) => f.name === 'NAPA SOFT')!;
    expect(n.rows.map((r) => r.label)).toEqual(['AREIA', 'OFF WHITE']);
    expect(n.zeradas.map((r) => r.label)).toEqual(['MARROM']);
    expect(n.emOc).toBeCloseTo(40.71);
    expect(n.valor).toBeCloseTo(1040.4);
    expect(fams.flatMap((f) => f.rows).some((r) => r.id === 'g' || r.id === 'h')).toBe(false);
    expect(fams.find((f) => f.name === SEM_FAMILIA)!.rows[0].emOc).toBeCloseTo(79.03);
  });

  it('disponível = físico − reservado e unidade mista vira null', () => {
    const c = fams.find((f) => f.name === 'COMPONENTES')!;
    expect(c.unit).toBeNull();
    expect(c.rows.find((r) => r.id === 'd')!.disponivel).toBe(0);
  });

  it('KPIs', () => {
    const k = computeBalanceKpis(fams);
    expect(k.ativos).toBe(6);
    expect(k.comOc).toBe(2);
    expect(k.tudoReservado).toBe(1);
    expect(k.semLocal).toBe(2);
    expect(k.semPreco).toBe(1);
  });

  it('filtros mantêm o agrupamento', () => {
    expect(filterFamilyBalances(fams, { filter: 'com_oc' }).map((f) => f.name).sort()).toEqual(['NAPA SOFT', SEM_FAMILIA]);
    expect(filterFamilyBalances(fams, { search: 'areia' })[0].rows.map((r) => r.id)).toEqual(['a']);
    expect(filterFamilyBalances(fams, { filter: 'reservado' }).map((f) => f.name)).toEqual(['COMPONENTES']);
  });
});
