-- P2: process_outdated_reservations sai imediatamente quando nenhum PV
-- tem reservations_outdated_at. O cron a cada 2 min chamava a função
-- ~9.798 vezes e, na prática, não havia flag pra limpar — o SELECT+UPDATE
-- rodava mesmo assim. O índice parcial
-- idx_sale_orders_reservations_outdated torna o EXISTS barato.
-- Sem mudança de regra: o restante da função é idêntico.

CREATE OR REPLACE FUNCTION public.process_outdated_reservations(p_max_orders integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_visited_ops uuid[] := ARRAY[]::uuid[];
  v_cleared int := 0;
  v_started_at timestamptz := now();
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM public.sale_orders
     WHERE reservations_outdated_at IS NOT NULL
  ) THEN
    RETURN jsonb_build_object(
      'cleared_flags', 0,
      'swept_ops', 0,
      'note', 'auto-refresh aposentado (era dead code permission-denied); so housekeeping do flag',
      'duration_ms', extract(epoch from (now() - v_started_at)) * 1000,
      'early_exit', true
    );
  END IF;

  SELECT COALESCE(array_agg(elig.order_id), ARRAY[]::uuid[])
    INTO v_visited_ops
  FROM (
    SELECT o.id AS order_id
      FROM public.orders o
      JOIN public.sale_orders so ON so.id = o.sale_order_id
     WHERE so.reservations_outdated_at IS NOT NULL
       AND so.status IN ('Pendente', 'Aprovado', 'Em Produção')
       AND o.status IN ('Pendente', 'Reservado')
       AND NOT EXISTS (
         SELECT 1 FROM public.technical_sheet_snapshots
          WHERE sale_order_id = so.id
       )
     ORDER BY so.reservations_outdated_at ASC
     LIMIT p_max_orders
  ) elig;

  WITH cleared AS (
    UPDATE public.sale_orders so
       SET reservations_outdated_at = NULL
     WHERE so.reservations_outdated_at IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.orders o
          WHERE o.sale_order_id = so.id
            AND o.status IN ('Pendente', 'Reservado')
            AND so.status IN ('Pendente', 'Aprovado', 'Em Produção')
            AND NOT EXISTS (
              SELECT 1 FROM public.technical_sheet_snapshots tss
               WHERE tss.sale_order_id = so.id
            )
            AND o.id <> ALL (v_visited_ops)
       )
    RETURNING 1
  )
  SELECT count(*) INTO v_cleared FROM cleared;

  RETURN jsonb_build_object(
    'cleared_flags', v_cleared,
    'swept_ops', COALESCE(array_length(v_visited_ops, 1), 0),
    'note', 'auto-refresh aposentado (era dead code permission-denied); so housekeeping do flag',
    'duration_ms', extract(epoch from (now() - v_started_at)) * 1000
  );
END;
$function$;
