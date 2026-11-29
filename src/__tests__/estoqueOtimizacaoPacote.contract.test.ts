import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');

const p1 = read('supabase/migrations/20270101068400_sole_stock_matrix_por_modelo.sql');
const p2 = read('supabase/migrations/20270101068100_process_outdated_reservations_early_exit.sql');
const p4 = read('supabase/migrations/20270101068200_fk_indexes_e_indices_sem_uso.sql');
const p7 = read('supabase/migrations/20270101068000_material_reservations_archive.sql');
const matrixHook = read('src/hooks/useSoleStockMatrix.ts');
const movementsHook = read('src/hooks/useOrders.ts');
const historyPage = read('src/pages/StockHistory.tsx');
const historyTab = read('src/components/production/StockHistoryTab.tsx');
const adjustment = read('src/pages/StockAdjustmentPage.tsx');
const materialsTab = read('src/components/inventory/tabs/MaterialsTab.tsx');
const solesHub = read('src/pages/SolesHub.tsx');

describe('Pacote estoque/solados/embalagens — P1 matriz por modelo', () => {
  it('cria RPC em lote com a carteira calculada uma vez e as mesmas regras', () => {
    expect(p1).toContain('CREATE OR REPLACE FUNCTION public.sole_stock_matrix_for_products(p_product_ids uuid[])');
    expect(p1).toMatch(/compute_allocated_per_pv_purchase_need_lines\(/);
    expect(p1).toMatch(/carteira_cte AS MATERIALIZED/);
    expect((p1.match(/compute_allocated_per_pv_purchase_need_lines\(/g) ?? []).length).toBe(1);
    expect(p1).toMatch(/so\.status = 'Em Produção'/);
    expect(p1).toMatch(/so\.status IN \('Aprovado', 'Em Produção'\)/);
    expect(p1).toMatch(/po\.status NOT IN \('cancelled', 'received', 'suggested', 'draft'\)/);
    expect(p1).toMatch(/ceil\(COALESCE\(f\.qty, 0\) \/ 10\.0\) \* 10/);
    expect(p1).toMatch(/COALESCE\(ca\.qty, 0\)\s*\+\s*COALESCE\(c\.qty, 0\) AS projetado_carteira/);
    expect(p1).toContain('public.is_approved_user()');
    expect(p1).toMatch(/REVOKE ALL ON FUNCTION public\.sole_stock_matrix_for_products\(uuid\[\]\) FROM PUBLIC, anon;/);
    expect(p1).toMatch(/GRANT EXECUTE ON FUNCTION public\.sole_stock_matrix_for_products\(uuid\[\]\)/);
  });

  it('sole_stock_matrix(uuid) delega para o lote e a tela prefetcha as cores do modelo', () => {
    expect(p1).toContain('FROM public.sole_stock_matrix_for_products(ARRAY[p_product_id])');
    expect(matrixHook).toContain('sole_stock_matrix_for_products');
    expect(matrixHook).toContain('fetchSoleStockMatrixRows');
    expect(matrixHook).toContain('siblingIds');
    expect(solesHub).toContain('siblingProductIds={siblingProductIds}');
  });
});

describe('Pacote estoque/solados/embalagens — P2 early exit', () => {
  it('sai cedo quando não há PV com reservations_outdated_at', () => {
    expect(p2).toContain('IF NOT EXISTS (');
    expect(p2).toContain('FROM public.sale_orders');
    expect(p2).toContain('WHERE reservations_outdated_at IS NOT NULL');
    expect(p2).toContain("'early_exit', true");
    expect(p2).toContain('swept_ops');
  });
});

describe('Pacote estoque/solados/embalagens — P4 índices', () => {
  it('cria as 12 FKs sem índice e só derruba índices não-FK sem uso em products', () => {
    for (const idx of [
      'fkidx_atelier_complex_references_default_contractor_id',
      'fkidx_atelier_cut_launches_job_id',
      'fkidx_atelier_job_parts_contractor_id',
      'fkidx_atelier_job_receipts_part_id',
      'fkidx_atelier_job_receipts_rework_resolution_id',
      'fkidx_atelier_launch_reservations_contractor_id',
      'fkidx_atelier_launch_reservations_job_id',
      'fkidx_contractor_reference_rates_technical_sheet_id',
      'fkidx_purchase_invoice_receipts_purchase_order_id',
      'fkidx_reservation_reallocations_product_id',
      'fkidx_service_order_redistributions_source_service_order_id',
      'fkidx_stock_movements_invoice_id',
    ]) {
      expect(p4).toContain(`CREATE INDEX IF NOT EXISTS ${idx}`);
    }
    expect(p4).toContain('DROP INDEX IF EXISTS public.idx_products_search');
    expect(p4).toContain('DROP INDEX IF EXISTS public.idx_products_low_stock');
    expect(p4).toContain('DROP INDEX IF EXISTS public.idx_products_ncm');
    expect(p4).not.toMatch(/DROP INDEX.*linked_last_id/);
    expect(p4).not.toMatch(/DROP INDEX.*box_type_id/);
    expect(p4).not.toMatch(/DROP INDEX.*strap_/);
  });
});

describe('Pacote estoque/solados/embalagens — P7 arquivo', () => {
  it('cria a tabela de arquivo de forma idempotente, com RLS e sem acesso anon', () => {
    expect(p7).toContain('CREATE TABLE IF NOT EXISTS public.material_reservations_archive');
    expect(p7).toContain('LIKE public.material_reservations');
    expect(p7).toContain('archived_at');
    expect(p7).toContain('ENABLE ROW LEVEL SECURITY');
    expect(p7).toContain('REVOKE ALL ON TABLE public.material_reservations_archive FROM PUBLIC, anon, authenticated');
  });
});

describe('Pacote estoque/solados/embalagens — P3 telas', () => {
  it('histórico pagina e filtra tipo/data/responsável no banco', () => {
    expect(movementsHook).toContain("select('*', { count: 'exact' })");
    expect(movementsHook).toContain('.range((page - 1) * pageSize, page * pageSize - 1)');
    expect(movementsHook).toContain("q.eq('movement_type', movementType)");
    expect(movementsHook).toContain("q.gte('created_at', new Date(dateFrom).toISOString())");
    expect(historyPage).toContain('dateFrom: dateRange.from');
    expect(historyPage).toContain('pageSize: itemsPerPage');
    expect(historyTab).toContain('movementType: type');
  });

  it('ajuste de estoque filtra no banco e usa catálogo leve pra dropdown/cola', () => {
    expect(adjustment).toContain('stock-adjustment-catalog-lite');
    expect(adjustment).toContain('q.eq("category", categoryFilter)');
    expect(adjustment).toContain('name.ilike.%${term}%');
  });

  it('MaterialsTab continua sem disparar o universo antes da página útil', () => {
    expect(materialsTab).toContain('useProducts({ enabled: pageFetched })');
    expect(materialsTab).toContain('isFetched: pageFetched');
  });
});
