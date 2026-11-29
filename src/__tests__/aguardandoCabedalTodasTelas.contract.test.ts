import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p: string) => readFileSync(resolve(__dirname, '..', '..', p), 'utf8');

describe('Aguardando Cabedal em todas as telas + palmilha/fibra sem porta_sequencia', () => {
  it('migration libera palmilha/fibra quando o item ainda está no Ateliê (sem gravar dados)', () => {
    const sql = read('supabase/migrations/20270101067500_aguardando_cabedal_sem_porta_sequencia_palmilha.sql');
    expect(sql).toContain('apontar_producao_setor_impl');
    expect(sql).toContain('porta_sequencia');
    expect(sql).toMatch(/atelier_item_block_reason\(\s*\(SELECT o\.sale_order_item_id/);
    expect(sql).not.toMatch(/UPDATE\s+public\.orders\s+SET\s+cabedal_preproduction_at/i);
  });

  it.each([
    'src/components/sale-orders/SaleOrdersOverviewDialog.tsx',
    'src/components/sale-orders/PendenciasView.tsx',
    'src/components/soles-hub/SoleStockMatrix.tsx',
    'src/pages/ProducaoKanbanGestao.tsx',
    'src/pages/ComercialDashboard.tsx',
    'src/pages/PickingListPage.tsx',
    'src/pages/OrderPickingPage.tsx',
    'src/pages/NfePage.tsx',
    'src/pages/PurchaseOrders.tsx',
  ])('%s usa o status exibido do PV', (p) => {
    expect(read(p)).toMatch(/useSaleOrderDisplayStatus|saleOrderDisplayStatus/);
  });

  it('imprimir fichas e card da gestão mostram o selo', () => {
    expect(read('src/pages/PrintWorkSheets.tsx')).toContain('AGUARDANDO_CABEDAL');
    expect(read('src/components/production/kanban/KanbanOpCard.tsx')).toContain('awaitingCabedal');
  });
});

  it('sessão de bipagem não inclui PV Aprovado (Aguardando Cabedal fica de fora)', () => {
    const src = read('src/pages/Picking.tsx');
    expect(src).toMatch(/\.in\('status', \['Em Produção'\]\)/);
    expect(src).not.toMatch(/\.in\('status', \['Em Produção', 'Aprovado'\]\)/);
  });
