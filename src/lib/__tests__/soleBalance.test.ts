import { describe, expect, it } from 'vitest';
import {
  balanceTotals,
  dropSupersededZeroRows,
  fmtPares,
  freeGradesForNewOrder,
  groupCommitmentOrders,
  mapBalanceRow,
  saldoFrase,
  type SoleCommitmentOrderRow,
} from '@/lib/soleBalance';
import { buildBalanceSnapshot } from '@/lib/soleAvailability';

// Dados reais de 03/12/2026 (SELECT): SL01-02 01 CARAMELO, físico 0,
// PV-00255 (2.160) + PV-00257 (960) + PV-00268 (5.880) aprovados.
const sl0102 = [
  ['34', 750], ['35', 1240], ['36', 1500], ['37', 2250], ['38', 1500], ['39', 1010], ['40', 750],
].map(([k, emp]) => mapBalanceRow({ product_id: 'sl01-02', size_key: String(k), fisico: 0, empenhado: Number(emp) }));

// SL01-03 01 PRETO: físico 639, PV-00257 empenha 960.
const sl0103 = [
  ['34', 80, 80], ['35', 60, 80], ['36', 150, 160], ['37', 119, 240], ['38', 110, 160], ['39', 40, 160], ['40', 80, 80],
].map(([k, f, e]) => mapBalanceRow({ product_id: 'sl01-03', size_key: String(k), fisico: Number(f), empenhado: Number(e) }));

describe('saldo de solado = físico − empenho dos pedidos aprovados', () => {
  it('fica NEGATIVO e diz quanto dar entrada (regra do dono)', () => {
    const t = balanceTotals(sl0102);
    expect(t.empenhado).toBe(9000);
    expect(t.saldo).toBe(-9000);
    expect(t.dar_entrada).toBe(9000);
    expect(saldoFrase(t.saldo, t.dar_entrada)).toBe('−9.000 pares · dar entrada de 9.000 pares');
  });

  it('dar entrada soma por NUMERAÇÃO — sobra num número não cobre outro', () => {
    const rows = [
      mapBalanceRow({ product_id: 'x', size_key: '35', fisico: 100, empenhado: 0 }),
      mapBalanceRow({ product_id: 'x', size_key: '37', fisico: 0, empenhado: 60 }),
    ];
    const t = balanceTotals(rows);
    expect(t.saldo).toBe(40);
    expect(t.dar_entrada).toBe(60);
  });

  it('caso real 01 PRETO: 639 físicos, 960 empenhados ⇒ dar entrada de 321', () => {
    const t = balanceTotals(sl0103);
    expect(t.saldo).toBe(-321);
    expect(t.dar_entrada).toBe(321);
  });

  it('entrada de solado abate o negativo sem mexer no empenho', () => {
    const depois = sl0102.map(r => mapBalanceRow({ ...r, saldo: undefined, dar_entrada: undefined, saldo_com_compra: undefined, a_pedir: undefined, fisico: r.fisico + 100 }));
    expect(balanceTotals(depois).dar_entrada).toBe(9000 - 700);
    expect(balanceTotals(depois).empenhado).toBe(9000);
  });

  it('a pedir arredonda para cima em múltiplo de 10 depois das compras', () => {
    const r = mapBalanceRow({ product_id: 'x', size_key: '36', fisico: 10, empenhado: 100, em_compra: 6 });
    expect(r.saldo_com_compra).toBe(-84);
    expect(r.a_pedir).toBe(90);
  });

  it('esconde as chaves soltas zeradas cobertas por um balde conjugado (204 CARAMELO)', () => {
    const rows = ['25', '25/26', '26', '27'].map(k =>
      mapBalanceRow({ product_id: '204', size_key: k, fisico: k.includes('/') || k === '27' ? 100 : 0 }));
    expect(dropSupersededZeroRows(rows).map(r => r.size_key)).toEqual(['25/26', '27']);
  });

  it('formata com sinal menos tipográfico e singular', () => {
    expect(fmtPares(-1)).toBe('−1 par');
    expect(fmtPares(2000)).toBe('2.000 pares');
  });
});

describe('pedido novo usa o saldo livre (empenho dos outros já descontado)', () => {
  it('01 CARAMELO com 9.000 empenhados: nada livre, OC só cobre depois dos outros', () => {
    const rows = sl0102.map(r => ({ ...r }));
    rows[0] = mapBalanceRow({ product_id: 'sl01-02', size_key: '34', fisico: 0, empenhado: 750, em_compra: 800 });
    const free = freeGradesForNewOrder(rows);
    expect(free.livre['34']).toBe(0);
    expect(free.emCompraLivre['34']).toBe(50);
    expect(free.livre['37']).toBe(0);
  });

  it('fotografia do diálogo: 24 pares novos ⇒ saldo depois −9.024', () => {
    const grade = { '34': 2, '35': 4, '36': 4, '37': 6, '38': 4, '39': 2, '40': 2 };
    const snap = buildBalanceSnapshot(sl0102, grade, 9000);
    expect(snap.committed_elsewhere).toBe(9000);
    expect(snap.by_size['37']).toEqual({ fisico: 0, outros: 2250, saldo: -2250, este: 6 });
    expect(snap.saldo_depois).toBe(-9024);
    expect(snap.dar_entrada_depois).toBe(9024);
  });
});

describe('groupCommitmentOrders', () => {
  const linha = (over: Partial<SoleCommitmentOrderRow>): SoleCommitmentOrderRow => ({
    sale_order_id: 'pv-255', order_number: 'PV-00255', client_name: 'LNG 10', pv_status: 'Aprovado',
    billing_monday: '2026-11-23', priority: 1, origem: 'reserva', size_key: '34', size_ord: 34,
    empenhado: 180, com_estoque: 0, sem_estoque: 180, ...over,
  });

  it('agrupa por PV preservando a prioridade e soma o sem estoque', () => {
    const g = groupCommitmentOrders([
      linha({}),
      linha({ size_key: '35', empenhado: 180, sem_estoque: 100, com_estoque: 80 }),
      linha({ sale_order_id: 'pv-268', order_number: 'PV-00268', empenhado: 490, sem_estoque: 490 }),
    ]);
    expect(g.map(x => x.orderNumber)).toEqual(['PV-00255', 'PV-00268']);
    expect(g[0].empenhadoTotal).toBe(360);
    expect(g[0].semEstoqueTotal).toBe(280);
  });

  it('quem fatura antes vem primeiro; sem data vai para o fim', () => {
    const g = groupCommitmentOrders([
      linha({ sale_order_id: 'pv-268', order_number: 'PV-00268', billing_monday: '2026-12-07' }),
      linha({ sale_order_id: 'pv-x', order_number: 'PV-X', billing_monday: null }),
      linha({ sale_order_id: 'pv-257', order_number: 'PV-00257', billing_monday: '2026-11-30' }),
      linha({}),
    ]);
    expect(g.map(x => x.orderNumber)).toEqual(['PV-00255', 'PV-00257', 'PV-00268', 'PV-X']);
  });
});
