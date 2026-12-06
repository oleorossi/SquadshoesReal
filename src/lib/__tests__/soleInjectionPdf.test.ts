import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: vi.fn() } }));

import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { groupByOrder, mapInjectionRow } from '@/lib/soleInjectionPlan';
import { buildSoleInjectionPdf, injectorsOf, soleInjectionPdfName } from '@/lib/soleInjectionPdf';

const row = (o: Record<string, unknown>) => mapInjectionRow({
  sale_order_id: 'pv-a', order_number: 'PV-00268', client_name: 'Cliente', pv_status: 'Aprovado',
  billing_week: '2026-12-S2', fila: 1, origem: 'reserva', product_id: 'sol-1', sku: 'SL01-02',
  sole_name: '01', color: 'CARAMELO', size_key: '34', size_ord: 34, necessario: 490,
  coberto_estoque: 0, em_oc: 490, oc_numeros: 'OC-01400', quebra: 0, a_injetar: 0, fisico: 0,
  injetor: 'SOLADOS DO RICARDO', ...o,
});

describe('soleInjectionPdf', () => {
  it('gera uma página por pedido, com a segurança separada', () => {
    const orders = groupByOrder([
      row({}),
      row({ sale_order_id: null, order_number: 'Segurança', origem: 'seguranca', fila: 99, necessario: 89, em_oc: 0, a_injetar: 89, oc_numeros: null }),
    ]);
    const doc = buildSoleInjectionPdf(jsPDF as never, autoTable as never, orders);
    expect(doc.getNumberOfPages()).toBe(2);
    expect(injectorsOf(orders)).toEqual(['SOLADOS DO RICARDO']);
    expect(soleInjectionPdfName(orders.slice(0, 1))).toContain('PV_00268');
  });
});
