-- =============================================================================
-- PV fechado: libera o resto de reserva parcialmente consumida
-- =============================================================================
-- on_sale_order_closed já escrevia
--   quantity_reserved = coalesce(quantity_consumed, 0)
-- mas o WHERE exigia quantity_consumed = 0, então o SET nunca via resto.
--
-- Gatilho: PV Em Produção reserva 100 m (pv_commitment / tira). Produção
-- consome 40 → status partially_consumed, reserved 100, consumed 40. Cliente
-- cancela (ou o PV é excluído). O restante 60 continuava em
-- reserved/partially_consumed. sync_product_reserved_stock soma
-- reserved − consumed nesses status, então 60 m ficavam empenhados para um
-- pedido morto: falta falsa, OC automática a mais, material que não dá para
-- outro PV.
--
-- Reserva 100% consumida (reserved <= consumed) não muda. OS/job já enviado
-- continua de fora, como na 20270109020000.
-- Patch via pg_get_functiondef. Sem tabela nova, sem dado, sem índice.
-- Marcador: pv_fechado_libera_resto_reserva_parcial_20270115110000
-- =============================================================================

DO $$
DECLARE
  v_fn regprocedure := 'public.on_sale_order_closed(uuid, text)'::regprocedure;
  v_src text;
  v_new text;
  v_old constant text :=
    E'   WHERE r.status IN (''reserved'', ''partially_consumed'')\n'
    || E'     AND coalesce(r.quantity_consumed, 0) = 0';
  v_fix constant text :=
    E'   WHERE r.status IN (''reserved'', ''partially_consumed'')\n'
    || E'     AND coalesce(r.quantity_reserved, 0) > coalesce(r.quantity_consumed, 0)'
    || E' -- pv_fechado_libera_resto_reserva_parcial_20270115110000';
  v_hits integer;
BEGIN
  v_src := pg_catalog.pg_get_functiondef(v_fn);

  IF position('pv_fechado_libera_resto_reserva_parcial_20270115110000' IN v_src) > 0 THEN
    RETURN;
  END IF;

  v_hits := (length(v_src) - length(replace(v_src, v_old, ''))) / length(v_old);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION
      'on_sale_order_closed: ancora da reserva parcial (%) nao e unica',
      v_hits;
  END IF;

  v_new := replace(v_src, v_old, v_fix);
  IF position('pv_fechado_libera_resto_reserva_parcial_20270115110000' IN v_new) = 0 THEN
    RAISE EXCEPTION 'on_sale_order_closed: patch da reserva parcial nao aplicou';
  END IF;

  EXECUTE v_new;
END
$$;

COMMENT ON FUNCTION public.on_sale_order_closed(uuid, text) IS
  'pedido_fechado_20270109020000 + 20270115110000: encerra demanda de tira, cabedal, dublagem e PCP de um PV fechado ou excluido. Libera o resto (reserved − consumed) de reserva ainda aberta; OS/job enviado nao muda. Rascunho/aprovada nao enviada vira pendencia.';
