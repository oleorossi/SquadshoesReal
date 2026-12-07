import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ORDENS_COMPRA_TABS,
  legacyOrdensCompraRedirect,
  ordensCompraHref,
} from '@/lib/ordensCompraTabs';
import { navigationCatalog } from '@/data/navigation';

const read = (p: string) => readFileSync(resolve(__dirname, '..', '..', p), 'utf8');
const APP = read('src/App.tsx');
const MIG_UNIDADE = read('supabase/migrations/20270104010000_oc_unidade_normalizada.sql');
const MIG_OUTBOX = read('supabase/migrations/20270104020000_oc_outbox_falta_liquida_reconcilia.sql');
const MIG_FILA = read('supabase/migrations/20270104030000_oc_fila_envio_aprovadas.sql');
const SALE_ORDERS = read('src/pages/SaleOrders.tsx');
const PENDENCIA = read('src/pages/RelatorioPendenciaMaterial.tsx');

describe('Ordens de compra — menu único', () => {
  it('tem as abas na ordem combinada, com Por tipo depois de Por pedido', () => {
    expect(ORDENS_COMPRA_TABS).toEqual(['por-pedido', 'por-tipo', 'itens', 'todas', 'faltas', 'envio']);
  });

  it('rotas antigas caem na aba equivalente sem perder parâmetros', () => {
    expect(legacyOrdensCompraRedirect('/purchase-orders', '?open=po-1&q=OC-01396'))
      .toBe('/purchase-orders/per-pv?aba=todas&open=po-1&q=OC-01396');
    expect(legacyOrdensCompraRedirect('/purchase-orders/itens', '?pv=PV-00268&agrupar=fornecedor'))
      .toBe('/purchase-orders/per-pv?aba=itens&pv=PV-00268&agrupar=fornecedor');
    expect(legacyOrdensCompraRedirect('/compras/pendencias-material', ''))
      .toBe('/purchase-orders/per-pv?aba=faltas');
    expect(legacyOrdensCompraRedirect('/purchase-planning', '?tab=fila-envio'))
      .toBe('/purchase-orders/per-pv?aba=envio');
    expect(legacyOrdensCompraRedirect('/purchase-planning', '?tab=gerar-oc&view=pedido'))
      .toBe('/purchase-orders/per-pv?aba=faltas');
    expect(legacyOrdensCompraRedirect('/purchase-planning', '?tab=projecao')).toBeNull();
    expect(ordensCompraHref('envio')).toBe('/purchase-orders/per-pv?aba=envio');
  });

  it('App redireciona as rotas antigas e monta a página única', () => {
    expect(APP).toContain('<LegacyRouteRedirect to="/purchase-orders/per-pv?aba=itens" />');
    expect(APP).toContain('<LegacyRouteRedirect to="/purchase-orders/per-pv?aba=todas" />');
    expect(APP).toContain('<LegacyRouteRedirect to="/purchase-orders/per-pv?aba=faltas" />');
    expect(APP).toMatch(/path: "purchase-orders\/per-pv",\s*element: <OrdensCompra \/>/);
  });

  it('menu lateral tem só "Ordens de compra" para OC', () => {
    const hubChildren = navigationCatalog
      .filter((n) => n.group === 'Compras' && n.surfaces.includes('hub-child'))
      .map((n) => n.path);
    expect(hubChildren).toContain('/purchase-orders/per-pv');
    expect(hubChildren).not.toContain('/purchase-orders');
    expect(hubChildren).not.toContain('/purchase-orders/itens');
    expect(hubChildren).not.toContain('/compras/pendencias-material');
    expect(navigationCatalog.find((n) => n.path === '/purchase-orders/per-pv')?.label).toBe('Ordens de compra');
  });

  it('PV e Faltas levam às OCs em vez de gerar OC à mão', () => {
    expect(SALE_ORDERS).not.toContain('GeneratePurchaseOrdersDialog');
    expect(SALE_ORDERS).toContain('Ver OCs do pedido');
    expect(PENDENCIA).not.toContain('GeneratePurchaseOrdersDialog');
    expect(PENDENCIA).not.toContain('Gerar/atualizar OC');
  });
});

describe('OC — migrations preparadas (não aplicadas)', () => {
  it('(a) cobertura converte para a unidade de estoque e o apply soma o resíduo', () => {
    expect(MIG_UNIDADE).toContain('FUNCTION public.po_item_open_qty_stock_unit');
    expect(MIG_UNIDADE).not.toMatch(/sum\(greatest\(poi\.quantity - coalesce\(poi\.received_quantity, 0\), 0\)\)/);
    expect(MIG_UNIDADE).not.toContain('SET quantity = greatest(poi.quantity, r.quantity)');
    expect(MIG_UNIDADE).toContain('poi.quantity + round(');
  });

  it('(b) outbox compra a falta líquida, não a necessidade total', () => {
    expect(MIG_OUTBOX).toContain('compute_per_pv_purchase_needs_outbox(ARRAY[p_sale_order_id])');
    expect(MIG_OUTBOX).toMatch(/need\.shortage\s*\)\s*AS buy_qty/);
    expect(MIG_OUTBOX).not.toMatch(/need\.needed_qty\s*\)\s*AS buy_qty/);
  });

  it('(c)(d) OC aprovada pelo sistema e não enviada acompanha o PV, só a partir da data de corte', () => {
    expect(MIG_OUTBOX).toContain("'oc_auto_reconcile_since'");
    expect(MIG_OUTBOX).toContain('ON CONFLICT (key) DO NOTHING');
    expect(MIG_OUTBOX).toContain('po.created_at >= public.oc_auto_reconcile_since()');
    expect(MIG_OUTBOX).toContain('po.exported_at IS NULL');
    expect(MIG_OUTBOX).toContain("ARRAY['OC-01313', 'OC-01314']");
    expect(MIG_OUTBOX).toContain('reconcile_approved_pv_purchase_order');
    expect(MIG_OUTBOX).toContain('private.enqueue_purchase_recheck_for_sheet');
    expect(MIG_OUTBOX).toContain("ARRAY['PV-00249', 'PV-00251']");
  });

  it('(e) fila de envio inclui as automáticas aprovadas ainda não enviadas', () => {
    expect(MIG_FILA).toContain("'to_send'");
    expect(MIG_FILA).toContain('security_invoker = true');
    expect(MIG_FILA).toMatch(/po\.status = 'approved'::text\s+AND \(po\.exported_at IS NULL/);
  });
});
