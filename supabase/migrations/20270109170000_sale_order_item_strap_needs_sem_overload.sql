-- Auditoria 2 deixou duas sale_order_item_strap_needs: a de 1 arg (fonte única)
-- e a de 3 args com DEFAULT. Chamada com um uuid vira "function is not unique":
-- onda, MRP, custeio, finalização da OP e OC de tira comprada quebram.
-- Sem tabela nova: aplicar_bloqueio_operador_corte() não se aplica.

BEGIN;

-- Corpos SQL dependem da assinatura de 3 args. Recria em plpgsql para o DROP
-- não arrastar strap_needs_batch / order_strap_consumption_items.
CREATE OR REPLACE FUNCTION private.order_strap_consumption_items(
  p_item_id uuid,
  p_grade jsonb,
  p_quantity numeric
) RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'product_id', n.product_id,
             'product_name', p.name,
             'required', n.required_m,
             'unit', 'm',
             'debit_mode', 'soft',
             'component', 'Tira',
             'source', 'strap',
             'matched_by', 'strap_sku'
           ) ORDER BY p.name), '[]'::jsonb)
      FROM (
        SELECT sn.product_id, sum(sn.required_m) AS required_m
          FROM public.sale_order_item_strap_needs(p_item_id, p_grade, p_quantity) sn
         GROUP BY sn.product_id
      ) n
      JOIN public.products p ON p.id = n.product_id
     WHERE p_item_id IS NOT NULL
  );
END;
$function$;

REVOKE ALL ON FUNCTION private.order_strap_consumption_items(uuid, jsonb, numeric) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.strap_needs_batch(p_requests jsonb)
 RETURNS TABLE(
   request_key text,
   sale_order_item_id uuid,
   technical_strap_line_id uuid,
   label text,
   product_id uuid,
   product_name text,
   required_m numeric,
   origin text,
   group_id uuid,
   base_group_id uuid,
   color_id uuid
 )
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  RETURN QUERY
  SELECT r.value ->> 'key',
         public.try_parse_uuid(r.value ->> 'sale_order_item_id'),
         n.technical_strap_line_id, n.label, n.product_id, n.product_name,
         n.required_m, n.origin, n.group_id, n.base_group_id, n.color_id
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(p_requests) = 'array' THEN p_requests ELSE '[]'::jsonb END
    ) r(value)
    CROSS JOIN LATERAL public.sale_order_item_strap_needs(
      public.try_parse_uuid(r.value ->> 'sale_order_item_id'),
      CASE WHEN jsonb_typeof(r.value -> 'grade') = 'object' THEN r.value -> 'grade' END,
      CASE WHEN coalesce(r.value ->> 'quantity', '') ~ '^\s*[0-9]+(\.[0-9]+)?\s*$'
           THEN (r.value ->> 'quantity')::numeric END
    ) n
   WHERE public.is_approved_user();
END;
$function$;

REVOKE ALL ON FUNCTION public.strap_needs_batch(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.strap_needs_batch(jsonb) TO authenticated;

DROP FUNCTION IF EXISTS public.sale_order_item_strap_needs(uuid, jsonb, numeric);

-- Mesmo corpo legado, sem DEFAULT: f(uuid) resolve só a fonte única.
CREATE FUNCTION public.sale_order_item_strap_needs(
  p_item_id uuid,
  p_grade jsonb,
  p_quantity numeric
) RETURNS TABLE(
  technical_strap_line_id uuid,
  label text,
  product_id uuid,
  product_name text,
  required_m numeric,
  origin text,
  group_id uuid,
  base_group_id uuid,
  color_id uuid
)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_item public.sale_order_items%ROWTYPE;
  v_line jsonb;
  v_src jsonb;
  v_lid text;
BEGIN
  SELECT * INTO v_item FROM public.sale_order_items i WHERE i.id = p_item_id;
  IF NOT FOUND OR jsonb_typeof(v_item.strap_colors) IS DISTINCT FROM 'array' THEN
    RETURN;
  END IF;
  FOR v_line IN SELECT l.value FROM jsonb_array_elements(v_item.strap_colors) l(value)
  LOOP
    v_lid := coalesce(nullif(v_line ->> 'technical_strap_line_id', ''), v_line ->> 'id');
    v_src := coalesce(v_item.strap_sourcing, '{}'::jsonb) -> v_lid;
    IF v_src IS NULL OR coalesce(v_src ->> 'product_id', '') !~* '^[0-9a-f-]{36}$' THEN
      CONTINUE;
    END IF;
    technical_strap_line_id := v_lid::uuid;
    label := coalesce(nullif(v_line ->> 'label', ''), 'TIRA');
    product_id := (v_src ->> 'product_id')::uuid;
    product_name := v_src ->> 'product_name';
    required_m := private.strap_line_required_m(
      v_line,
      coalesce(p_grade, v_item.grade),
      coalesce(p_quantity, v_item.quantity::numeric)
    );
    origin := coalesce(nullif(v_src ->> 'origin', ''), 'comprar_pronto');
    group_id := nullif(v_line ->> 'group_id', '')::uuid;
    base_group_id := nullif(v_src ->> 'base_group_id', '')::uuid;
    color_id := nullif(v_src ->> 'color_id', '')::uuid;
    IF required_m > 0 THEN
      RETURN NEXT;
    END IF;
  END LOOP;
END;
$function$;

COMMENT ON FUNCTION public.sale_order_item_strap_needs(uuid, jsonb, numeric) IS
  'Fatia de OP pelo snapshot do item. Sem DEFAULT: a chamada de 1 arg é a fonte única (sale_order_strap_demands).';

REVOKE ALL ON FUNCTION public.sale_order_item_strap_needs(uuid, jsonb, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sale_order_item_strap_needs(uuid, jsonb, numeric)
  TO authenticated, service_role;

-- Comprar-pronto ainda lê origin/technical_strap_line_id da fatia de 3 args.
CREATE OR REPLACE FUNCTION private.purchasable_strap_consumption_lines(p_item_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_out jsonb;
  v_purchased jsonb := '{}'::jsonb;
BEGIN
  IF p_item_id IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;
  IF to_regclass('public.strap_buy_ready_purchases') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(jsonb_object_agg(x.line_id::text, x.purchased_m), ''{}''::jsonb)
               FROM (SELECT technical_strap_line_id AS line_id, sum(purchased_m) AS purchased_m
                       FROM public.strap_buy_ready_purchases
                      WHERE sale_order_item_id = $1
                      GROUP BY 1) x'
      INTO v_purchased
      USING p_item_id;
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'product_id', x.product_id,
           'product_name', p.name,
           'color', coalesce(p.color, ''),
           'required', x.required_m,
           'unit', 'm',
           'component', 'Tira',
           'matched_by', 'strap_sku'
         )), '[]'::jsonb)
    INTO v_out
    FROM (
      SELECT sn.product_id,
             sum(greatest(
               sn.required_m
                 - coalesce((v_purchased ->> sn.technical_strap_line_id::text)::numeric, 0),
               0
             )) AS required_m
        FROM public.sale_order_item_strap_needs(p_item_id, NULL, NULL) sn
       WHERE sn.origin = 'comprar_pronto'
       GROUP BY sn.product_id
    ) x
    JOIN public.products p ON p.id = x.product_id
   WHERE x.required_m > 0;
  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION private.purchasable_strap_consumption_lines(uuid) FROM PUBLIC;

DO $assert_unique$
DECLARE
  v_defaults integer;
BEGIN
  SELECT p.pronargdefaults
    INTO v_defaults
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname = 'sale_order_item_strap_needs'
     AND pg_get_function_identity_arguments(p.oid) = 'uuid, jsonb, numeric';
  IF v_defaults IS NULL THEN
    RAISE EXCEPTION 'sale_order_item_strap_needs(uuid, jsonb, numeric) ausente após o recreate';
  END IF;
  IF v_defaults <> 0 THEN
    RAISE EXCEPTION 'sale_order_item_strap_needs(uuid, jsonb, numeric) ainda tem % DEFAULT(s)', v_defaults;
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = 'sale_order_item_strap_needs'
       AND pg_get_function_identity_arguments(p.oid) = 'uuid'
  ) THEN
    RAISE EXCEPTION 'sale_order_item_strap_needs(uuid) ausente — a fonte única precisa continuar';
  END IF;
END;
$assert_unique$;

COMMIT;
