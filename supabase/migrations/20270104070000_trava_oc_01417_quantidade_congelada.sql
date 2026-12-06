-- Trava a quantidade da OC-01417 (1.500 pares INFANTIL do PV-00252).
-- Decisão do Leonardo (06/12/2026, card t425s3116): manter 1.500 pares e
-- não deixar a reconciliação automática reduzir sozinha. Se a necessidade
-- calculada cair, o outbox emite alerta e a OC permanece intacta.
--
-- Não altera a linha da OC-01417 (status, itens, aprovação) e não a tira
-- de pv_purchase_order_is_system_reconcilable: se saísse, os 1.500 pares
-- passariam a cobrir falta de outros PVs (ex.: OC-01250 do PV-00250).

CREATE OR REPLACE FUNCTION public.reconcile_approved_pv_purchase_order(
  p_purchase_order_id uuid,
  p_sale_order_id uuid,
  p_order_version bigint
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_pvs uuid[];
  v_total numeric;
  v_desired_total numeric;
  v_digest text;
  v_note text;
  v_order_number text;
  v_current_qty numeric;
  v_desired_qty numeric;
BEGIN
  -- oc_outbox_reconcilia_aprovada_20270104020000
  IF NOT public.is_service_role_request_128() THEN
    RAISE EXCEPTION 'reconcile_approved_pv_purchase_order exige service_role'
      USING ERRCODE = '42501';
  END IF;

  -- trava_oc_01417_20270104070000: não remonta nem cancela a OC congelada.
  SELECT po.order_number
    INTO v_order_number
    FROM public.purchase_orders po
   WHERE po.id = p_purchase_order_id;
  IF v_order_number = 'OC-01417' THEN
    SELECT COALESCE(sum(poi.quantity), 0)
      INTO v_current_qty
      FROM public.purchase_order_items poi
     WHERE poi.purchase_order_id = p_purchase_order_id;
    SELECT COALESCE(sum(COALESCE((i ->> 'quantity')::numeric, 0)), 0)
      INTO v_desired_qty
      FROM public.sale_order_purchase_shortage_effects e,
           LATERAL jsonb_array_elements(COALESCE(e.desired_payload -> 'items', '[]'::jsonb)) i
     WHERE e.purchase_order_id = p_purchase_order_id
       AND e.effect_status = 'editable';
    IF v_desired_qty IS DISTINCT FROM v_current_qty THEN
      PERFORM public.emit_sale_order_purchase_attention(
        p_sale_order_id, p_order_version,
        'oc_quantidade_congelada_por_decisao',
        jsonb_build_object(
          'purchase_order_id', p_purchase_order_id,
          'order_number', 'OC-01417',
          'current_qty', v_current_qty,
          'desired_qty', v_desired_qty,
          'reason', 'Manter 1.500 pares; decisão Leonardo 06/12/2026'
        )
      );
    END IF;
    RETURN public.sale_order_outbox_purchase_order_digest(p_purchase_order_id);
  END IF;

  SELECT COALESCE(array_agg(DISTINCT e.sale_order_id), ARRAY[]::uuid[])
    INTO v_pvs
    FROM public.sale_order_purchase_shortage_effects e
   WHERE e.purchase_order_id = p_purchase_order_id
     AND e.effect_status = 'editable';

  v_note := '[SISTEMA] ' || to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI')
            || ' itens ajustados à necessidade do pedido (ficha alterada ou item movido), antes do envio.';

  IF cardinality(v_pvs) = 0 THEN
    PERFORM public.close_pv_purchase_order_without_contributors(p_purchase_order_id);
    UPDATE public.purchase_orders
       SET notes = concat_ws(E'\n', NULLIF(notes, ''),
             '[SISTEMA] OC aprovada automaticamente e ainda não enviada: cancelada porque o pedido deixou de precisar destes materiais.')
     WHERE id = p_purchase_order_id;
    RETURN NULL;
  END IF;

  SELECT COALESCE(sum(COALESCE((i ->> 'quantity')::numeric, 0) * COALESCE((i ->> 'unit_price')::numeric, 0)), 0)
    INTO v_desired_total
    FROM public.sale_order_purchase_shortage_effects e,
         LATERAL jsonb_array_elements(COALESCE(e.desired_payload -> 'items', '[]'::jsonb)) i
   WHERE e.purchase_order_id = p_purchase_order_id
     AND e.effect_status = 'editable';

  -- Ajuste que passaria a exigir alçada não é feito sozinho.
  IF (SELECT t.id FROM public.po_alcada_tier(v_desired_total) t) IS NOT NULL THEN
    UPDATE public.sale_order_purchase_shortage_effects
       SET effect_status = 'attention_required',
           attention_reason = 'reconciliacao_excede_alcada',
           updated_at = now()
     WHERE purchase_order_id = p_purchase_order_id
       AND sale_order_id = p_sale_order_id;
    PERFORM public.emit_sale_order_purchase_attention(
      p_sale_order_id, p_order_version,
      'oc_aprovada_reconciliacao_excede_alcada',
      jsonb_build_object('purchase_order_id', p_purchase_order_id, 'desired_total', v_desired_total)
    );
    RETURN public.sale_order_outbox_purchase_order_digest(p_purchase_order_id);
  END IF;

  PERFORM public.replace_pv_purchase_order_items_from_effects(p_purchase_order_id);

  SELECT COALESCE(sum(quantity * unit_price), 0) INTO v_total
    FROM public.purchase_order_items WHERE purchase_order_id = p_purchase_order_id;

  UPDATE public.purchase_orders
     SET total_value = v_total,
         source_pv_ids = v_pvs,
         linked_sale_order_ids = v_pvs,
         commercial_revision = COALESCE(commercial_revision, 0) + 1,
         commercial_digest = NULL,
         notes = concat_ws(
           E'\n',
           NULLIF(btrim(regexp_replace(COALESCE(notes, ''),
             '\n?\[SISTEMA\] [0-9]{2}/[0-9]{2} [0-9]{2}:[0-9]{2} itens ajustados[^\n]*', '', 'g')), ''),
           v_note
         ),
         updated_at = now()
   WHERE id = p_purchase_order_id;

  v_digest := public.sale_order_outbox_purchase_order_digest(p_purchase_order_id);
  UPDATE public.sale_order_purchase_shortage_effects
     SET applied_digest = v_digest,
         last_applied_at = now(),
         updated_at = now()
   WHERE purchase_order_id = p_purchase_order_id
     AND effect_status = 'editable';
  RETURN v_digest;
END;
$fn$;

COMMENT ON FUNCTION public.reconcile_approved_pv_purchase_order(uuid, uuid, bigint) IS
  'Remonta os itens de uma OC própria de PV aprovada pelo sistema e ainda não enviada, mantendo '
  'a aprovação (dispensado). Sem contribuinte: cancela. Acima de alçada: alerta. '
  'OC-01417 não é alterada (quantidade congelada). 20270104070000.';

REVOKE ALL ON FUNCTION public.reconcile_approved_pv_purchase_order(uuid, uuid, bigint)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reconcile_approved_pv_purchase_order(uuid, uuid, bigint)
  TO service_role;
