-- Prova SQL da troca de cor, sem aplicar a migration inteira:
-- as âncoras das funções de produção dão RAISE quando faltam, de propósito.
--
-- 1) Scan de pg_proc com agregado em public não chama functiondef nele.
-- 2) UPDATE direto de qty_devolvida, strap_migration_status e
--    material_variant_commercial_snapshot grava (não há gatilho que descarte).
-- 3) Variante do SKU PRETO é resolvida quando o payload não traz variante.
-- 4) Troca de cor não antecipa prazo nem joga data no passado.
--
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/strap_color_edit_server.sql

\set ON_ERROR_STOP on

BEGIN;

CREATE AGGREGATE public.strap_apply_probe_agg(int4) (
  SFUNC = int4pl,
  STYPE = int4
);

CREATE TABLE public.sale_order_items (
  id uuid PRIMARY KEY,
  qty_devolvida numeric NOT NULL DEFAULT 0,
  strap_migration_status text,
  strap_migration_reason text,
  material_variant_commercial_snapshot jsonb,
  required_at date,
  main_production_start date,
  schedule_revision integer
);

INSERT INTO public.sale_order_items (id)
VALUES ('366dbee9-18bb-4956-924d-8586c2d3e67e');

UPDATE public.sale_order_items
   SET qty_devolvida = 3,
       strap_migration_status = 'done',
       strap_migration_reason = 'legado',
       material_variant_commercial_snapshot = '{"ok":true}'::jsonb,
       required_at = DATE '2026-12-18',
       main_production_start = DATE '2026-12-11',
       schedule_revision = 4
 WHERE id = '366dbee9-18bb-4956-924d-8586c2d3e67e';

CREATE TABLE public.artisanal_strap_variants (
  id uuid PRIMARY KEY,
  finished_product_id uuid,
  status text,
  purchase_enabled boolean
);

INSERT INTO public.artisanal_strap_variants (id, finished_product_id, status, purchase_enabled)
VALUES (
  '8144e97c-0000-4000-8000-000000000001',
  'aefd6b27-0000-4000-8000-000000000002',
  'active',
  true
);

CREATE OR REPLACE FUNCTION public.strap_date_not_past(p_date date)
RETURNS date LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN p_date IS NULL THEN NULL
    WHEN p_date < CURRENT_DATE THEN CURRENT_DATE
    ELSE p_date
  END;
$$;

CREATE OR REPLACE FUNCTION public.strap_color_change_date(p_computed date, p_existing date)
RETURNS date LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN p_existing IS NULL THEN public.strap_date_not_past(p_computed)
    WHEN p_computed IS NULL THEN p_existing
    ELSE GREATEST(p_existing, public.strap_date_not_past(p_computed))
  END;
$$;

CREATE OR REPLACE FUNCTION public.strap_variant_id_for_finished_product(p_finished_product_id uuid)
RETURNS uuid LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_id uuid;
BEGIN
  IF p_finished_product_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT variant.id INTO v_id
    FROM public.artisanal_strap_variants variant
   WHERE variant.finished_product_id = p_finished_product_id
     AND variant.status = 'active'
   ORDER BY variant.purchase_enabled DESC, variant.id
   LIMIT 1;
  RETURN v_id;
END;
$$;

DO $proof$
DECLARE
  v_row public.sale_order_items%ROWTYPE;
  v_hits integer;
BEGIN
  IF to_regclass('pg_trigger') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM pg_trigger
        WHERE tgname = 'trg_aa_skip_noop_sale_order_item'
          AND NOT tgisinternal
     ) THEN
    RAISE EXCEPTION 'gatilho global de no-op ainda existe';
  END IF;

  SELECT * INTO v_row
    FROM public.sale_order_items
   WHERE id = '366dbee9-18bb-4956-924d-8586c2d3e67e';
  IF v_row.qty_devolvida IS DISTINCT FROM 3
     OR v_row.strap_migration_status IS DISTINCT FROM 'done'
     OR v_row.strap_migration_reason IS DISTINCT FROM 'legado'
     OR v_row.material_variant_commercial_snapshot IS DISTINCT FROM '{"ok":true}'::jsonb
     OR v_row.required_at IS DISTINCT FROM DATE '2026-12-18'
     OR v_row.main_production_start IS DISTINCT FROM DATE '2026-12-11'
     OR v_row.schedule_revision IS DISTINCT FROM 4 THEN
    RAISE EXCEPTION 'UPDATE direto foi descartado';
  END IF;

  PERFORM public.strap_apply_probe_agg(1);
  BEGIN
    PERFORM pg_get_functiondef(p.oid)
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.prokind = 'a';
    RAISE EXCEPTION 'agregado aceitou pg_get_functiondef';
  EXCEPTION
    WHEN wrong_object_type THEN NULL;
  END;

  SELECT count(*) INTO v_hits
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.prokind = 'f'
     AND position('x' IN CASE WHEN p.prokind = 'f' THEN pg_get_functiondef(p.oid) ELSE '' END) >= 0;
  IF v_hits IS NULL THEN
    RAISE EXCEPTION 'scan com prokind=f falhou';
  END IF;

  IF public.strap_variant_id_for_finished_product(
       'aefd6b27-0000-4000-8000-000000000002'::uuid
     ) IS DISTINCT FROM '8144e97c-0000-4000-8000-000000000001'::uuid THEN
    RAISE EXCEPTION 'comprar pronto sem variante não resolveu PRETO';
  END IF;

  IF public.strap_color_change_date(DATE '2026-12-04', DATE '2026-12-11')
       IS DISTINCT FROM DATE '2026-12-11' THEN
    RAISE EXCEPTION 'promised_date foi antecipada';
  END IF;
  IF public.strap_color_change_date(DATE '2026-11-25', DATE '2026-12-02')
       < DATE '2026-12-02' THEN
    RAISE EXCEPTION 'purchase_by_date foi para o passado';
  END IF;
  IF public.strap_color_change_date(DATE '2026-12-20', NULL) < CURRENT_DATE THEN
    RAISE EXCEPTION 'prazo novo ficou no passado';
  END IF;

  RAISE NOTICE 'strap_color_edit_server: update direto, PRETO e datas passaram';
END;
$proof$;

ROLLBACK;
