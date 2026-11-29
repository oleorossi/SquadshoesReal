-- P4: índices nas 12 FKs que estavam sem índice de cobertura (DELETE/UPDATE
-- do pai faziam seq scan) e remoção só de índices NÃO-FK, em tabela quente,
-- com idx_scan = 0 após longa coleta de estatística (products_pkey ~915 mil
-- scans). Índices de FK mesmo com 0 scans foram MANTIDOS — protegem o pai.
-- Índices de tira (strap_*) também ficam.

-- 12 FKs sem índice
CREATE INDEX IF NOT EXISTS fkidx_atelier_complex_references_default_contractor_id
  ON public.atelier_complex_references (default_contractor_id);

CREATE INDEX IF NOT EXISTS fkidx_atelier_cut_launches_job_id
  ON public.atelier_cut_launches (job_id);

CREATE INDEX IF NOT EXISTS fkidx_atelier_job_parts_contractor_id
  ON public.atelier_job_parts (contractor_id);

CREATE INDEX IF NOT EXISTS fkidx_atelier_job_receipts_part_id
  ON public.atelier_job_receipts (part_id);

CREATE INDEX IF NOT EXISTS fkidx_atelier_job_receipts_rework_resolution_id
  ON public.atelier_job_receipts (rework_resolution_id);

CREATE INDEX IF NOT EXISTS fkidx_atelier_launch_reservations_contractor_id
  ON public.atelier_launch_reservations (contractor_id);

CREATE INDEX IF NOT EXISTS fkidx_atelier_launch_reservations_job_id
  ON public.atelier_launch_reservations (job_id);

CREATE INDEX IF NOT EXISTS fkidx_contractor_reference_rates_technical_sheet_id
  ON public.contractor_reference_rates (technical_sheet_id);

CREATE INDEX IF NOT EXISTS fkidx_purchase_invoice_receipts_purchase_order_id
  ON public.purchase_invoice_receipts (purchase_order_id);

CREATE INDEX IF NOT EXISTS fkidx_reservation_reallocations_product_id
  ON public.reservation_reallocations (product_id);

CREATE INDEX IF NOT EXISTS fkidx_service_order_redistributions_source_service_order_id
  ON public.service_order_redistributions (source_service_order_id);

CREATE INDEX IF NOT EXISTS fkidx_stock_movements_invoice_id
  ON public.stock_movements (invoice_id);

-- products: índices não-FK sem nenhum uso. Checagem em 29/11/2026:
--   idx_products_search (GIN to_tsvector) 0 scans, 104 kB — a busca usa search_norm
--   idx_products_low_stock                 0 scans,  32 kB
--   idx_products_ncm                       0 scans,   8 kB
-- Mantidos (FK, mesmo com 0 scans): linked_last_id, preferred_supplier_id,
-- box_type_id, default_bin_location_id, strap_migration_cutover_id.
DROP INDEX IF EXISTS public.idx_products_search;
DROP INDEX IF EXISTS public.idx_products_low_stock;
DROP INDEX IF EXISTS public.idx_products_ncm;
