-- Prova SQL da migration 20270109050000.
-- 1) APPLY num schema que tem agregado em public (o scan antigo estourava 42809).
-- 2) follow_main → cor nova é aceita na tira interna.
-- 3) comprar pronto sem variante no payload resolve a variante do SKU.
--
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/strap_color_edit_server.sql

\set ON_ERROR_STOP on

SELECT format('CREATE ROLE %I NOLOGIN', rolname)
  FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS role(rolname)
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = role.rolname)
\gexec

BEGIN;

CREATE AGGREGATE public.strap_apply_probe_agg(int4) (
  SFUNC = int4pl,
  STYPE = int4
);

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

\ir ../migrations/20270109050000_troca_cor_tira_pv_aberto.sql

DO $apply$
DECLARE
  v_hits integer;
BEGIN
  -- O agregado continua chamável. O scan da migration não pode passar por ele.
  PERFORM public.strap_apply_probe_agg(1);

  BEGIN
    PERFORM pg_get_functiondef(p.oid)
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.prokind = 'a';
    RAISE EXCEPTION 'agregado aceitou pg_get_functiondef';
  EXCEPTION
    WHEN wrong_object_type THEN
      NULL;
  END;

  SELECT count(*) INTO v_hits
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.prokind = 'f'
     AND position(
           'needed_at = coalesce(strap_manual_needed_at,v_line.needed_at)' IN CASE
             WHEN p.prokind = 'f' THEN pg_get_functiondef(p.oid)
             ELSE ''
           END
         ) > 0;
  IF v_hits IS NULL THEN
    RAISE EXCEPTION 'scan com prokind=f falhou';
  END IF;

  IF public.strap_variant_id_for_finished_product(
       'aefd6b27-0000-4000-8000-000000000002'::uuid
     ) IS DISTINCT FROM '8144e97c-0000-4000-8000-000000000001'::uuid THEN
    RAISE EXCEPTION 'comprar pronto sem variante não resolveu PRETO';
  END IF;

  IF public.strap_reference_base_color_ok(
       'select_on_order',
       'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'::uuid,
       'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid
     ) IS NOT TRUE THEN
    RAISE EXCEPTION 'tira interna follow_main→cor nova foi recusada';
  END IF;

  IF public.strap_prepare_color_mode(
       'reference_base', 'follow_main', 'select_on_order',
       'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Aprovado'
     ) IS DISTINCT FROM 'select_on_order' THEN
    RAISE EXCEPTION 'Aprovado não gravou select_on_order';
  END IF;

  IF public.strap_prepare_color_mode(
       'reference_base', 'follow_main', 'select_on_order',
       'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Faturado'
     ) IS DISTINCT FROM 'follow_main' THEN
    RAISE EXCEPTION 'Faturado aceitou trocar a cor';
  END IF;

  IF pg_get_function_identity_arguments('public.strap_date_not_past(date)'::regprocedure) IS NULL THEN
    RAISE EXCEPTION 'strap_date_not_past ausente';
  END IF;
  IF (SELECT provolatile FROM pg_proc WHERE oid = 'public.strap_date_not_past(date)'::regprocedure)
       IS DISTINCT FROM 's' THEN
    RAISE EXCEPTION 'strap_date_not_past não é STABLE';
  END IF;

  RAISE NOTICE 'strap_color_edit_server: apply e cenários passaram';
END;
$apply$;

ROLLBACK;
