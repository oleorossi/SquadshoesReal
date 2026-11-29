-- Preço da linha da OC automática: usa purchase_price, unit_price ou último
-- preço de OC. Itens da agrupada A definir sem preço recebem 0,01 (rascunho
-- a preencher). Não liga flags; não altera auto_motor_enabled.

CREATE OR REPLACE FUNCTION public.apply_auto_purchase_orders(
  p_sale_order_ids uuid[] DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public
AS $$
DECLARE
  r record;
  v_created integer := 0;
  v_updated integer := 0;
  v_skipped_items integer := 0;
  v_po public.purchase_orders;
  v_po_id uuid;
  v_idem text;
  v_frozen text[] := ARRAY['OC-01313', 'OC-01314'];
  v_exclude text[] := ARRAY['PV-00249', 'PV-00251'];
  v_unit_price numeric;
  v_unit text;
BEGIN
  -- Marker oc_automatica_materiais_20270101068800
  IF NOT public.auto_purchase_orders_is_enabled() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'skipped', true,
      'reason', 'auto_purchase_orders_enabled=false',
      'created', 0,
      'updated', 0,
      'promoted', 0
    );
  END IF;

  FOR r IN
    SELECT *
      FROM public.preview_auto_purchase_orders(p_sale_order_ids)
     WHERE action IN ('criar', 'atualizar')
  LOOP
    IF r.sale_order_number = ANY (v_exclude) THEN
      v_skipped_items := v_skipped_items + 1;
      CONTINUE;
    END IF;
    IF r.oc_number = ANY (v_frozen) THEN
      v_skipped_items := v_skipped_items + 1;
      CONTINUE;
    END IF;

    v_po_id := NULL;
    v_po := NULL::public.purchase_orders;

    -- Atualizar só rascunho A definir (sem fornecedor). Nunca altera OC com fornecedor.
    IF r.action = 'atualizar' THEN
      IF r.oc_number IS NULL THEN
        v_skipped_items := v_skipped_items + 1;
        CONTINUE;
      END IF;
      SELECT * INTO v_po
        FROM public.purchase_orders po
       WHERE po.order_number = r.oc_number
       FOR UPDATE;
      IF v_po.id IS NULL
         OR v_po.order_number = ANY (v_frozen)
         OR v_po.supplier_id IS NOT NULL
         OR v_po.status NOT IN ('draft', 'suggested')
      THEN
        v_skipped_items := v_skipped_items + 1;
        CONTINUE;
      END IF;
      v_po_id := v_po.id;
    END IF;

    IF r.action = 'criar' THEN
      IF r.supplier_id IS NULL THEN
        v_idem := format('auto_pv:nosupplier:%s', r.sale_order_id::text);
        -- Reusa rascunho A definir já ligado ao PV (ex. OC-01248 / OC-01304).
        SELECT * INTO v_po
          FROM public.purchase_orders po
         WHERE po.order_number <> ALL (v_frozen)
           AND po.supplier_id IS NULL
           AND po.status IN ('draft', 'suggested')
           AND (
             po.idempotency_key = v_idem
             OR po.idempotency_key = format('auto_pv:outbox:none:%s', r.sale_order_id::text)
             OR (
               (
                 po.linked_sale_order_ids @> ARRAY[r.sale_order_id]
                 OR po.source_pv_ids @> ARRAY[r.sale_order_id]
               )
             )
           )
         ORDER BY
           CASE WHEN po.source_type = 'per_pv' THEN 0 ELSE 1 END,
           po.created_at, po.id
         FOR UPDATE
         LIMIT 1;
        IF v_po.id IS NOT NULL THEN
          v_po_id := v_po.id;
        ELSE
          INSERT INTO public.purchase_orders(
            supplier_id, supplier_name, notes, total_value, auto_generated,
            status, approval_status, source_type,
            source_pv_ids, linked_sale_order_ids, idempotency_key
          ) VALUES (
            NULL,
            'A definir',
            r.notes,
            0,
            true,
            'draft',
            'pendente_aprovacao',
            'per_pv',
            ARRAY[r.sale_order_id],
            ARRAY[r.sale_order_id],
            v_idem
          ) RETURNING id INTO v_po_id;
          v_created := v_created + 1;
        END IF;
      ELSIF r.channel = 'tiras' THEN
        v_idem := format(
          'strap-po-pv:%s:%s:%s',
          r.supplier_id::text,
          r.sale_order_id::text,
          false
        );
        SELECT * INTO v_po
          FROM public.purchase_orders po
         WHERE po.idempotency_key = v_idem
           AND po.status NOT IN ('cancelled', 'canceled', 'received')
           AND po.order_number <> ALL (v_frozen)
         FOR UPDATE
         LIMIT 1;
        IF v_po.id IS NOT NULL THEN
          v_po_id := v_po.id;
        ELSE
          INSERT INTO public.purchase_orders(
            supplier_id, supplier_name, notes, total_value, auto_generated,
            status, approval_status, source_type,
            source_pv_ids, linked_sale_order_ids, idempotency_key
          ) VALUES (
            r.supplier_id,
            coalesce(r.supplier_name, 'A definir'),
            r.notes,
            0,
            true,
            'approved',
            'dispensado',
            'strap_demand',
            ARRAY[r.sale_order_id],
            ARRAY[r.sale_order_id],
            v_idem
          ) RETURNING id INTO v_po_id;
          v_created := v_created + 1;
        END IF;
      ELSE
        v_idem := format(
          'auto_pv:approved:supplier:%s:%s',
          r.supplier_id::text,
          r.sale_order_id::text
        );
        -- Só a chave desta feature: não reaproveita/altera OC aberta de outro fluxo
        -- (ex. OC-01301 semanal, sugestões 01249/01250/01309).
        SELECT * INTO v_po
          FROM public.purchase_orders po
         WHERE po.idempotency_key = v_idem
           AND po.status NOT IN ('cancelled', 'canceled', 'received')
           AND po.order_number <> ALL (v_frozen)
         FOR UPDATE
         LIMIT 1;
        IF v_po.id IS NOT NULL THEN
          v_po_id := v_po.id;
        ELSE
          INSERT INTO public.purchase_orders(
            supplier_id, supplier_name, notes, total_value, auto_generated,
            status, approval_status, source_type,
            source_pv_ids, linked_sale_order_ids, idempotency_key
          ) VALUES (
            r.supplier_id,
            coalesce(r.supplier_name, 'A definir'),
            r.notes,
            0,
            true,
            'approved',
            'dispensado',
            'per_pv',
            ARRAY[r.sale_order_id],
            ARRAY[r.sale_order_id],
            v_idem
          ) RETURNING id INTO v_po_id;
          v_created := v_created + 1;
        END IF;
      END IF;
    END IF;

    IF v_po_id IS NULL THEN
      v_skipped_items := v_skipped_items + 1;
      CONTINUE;
    END IF;

    SELECT * INTO v_po FROM public.purchase_orders po WHERE po.id = v_po_id FOR UPDATE;
    IF v_po.order_number = ANY (v_frozen) THEN
      v_skipped_items := v_skipped_items + 1;
      CONTINUE;
    END IF;
    -- Defesa: nunca gravar item em OC que tem fornecedor e não nasceu deste apply.
    IF r.action = 'atualizar' AND v_po.supplier_id IS NOT NULL THEN
      v_skipped_items := v_skipped_items + 1;
      CONTINUE;
    END IF;

    IF r.action IN ('criar', 'atualizar') AND r.quantity > 0.0001 AND r.product_id IS NOT NULL THEN
      SELECT p.unit,
             coalesce(
               nullif(p.purchase_price, 0),
               nullif(p.unit_price, 0),
               (
                 SELECT poi.unit_price
                   FROM public.purchase_order_items poi
                   JOIN public.purchase_orders po ON po.id = poi.purchase_order_id
                  WHERE poi.product_id = r.product_id
                    AND coalesce(poi.unit_price, 0) > 0
                  ORDER BY po.created_at DESC, poi.id DESC
                  LIMIT 1
               )
             )
        INTO v_unit, v_unit_price
        FROM public.products p
       WHERE p.id = r.product_id;
      -- Itens sem fornecedor podem não ter preço cadastrado; rascunho A definir
      -- aceita 0,01 a preencher. OC aprovada exige preço positivo.
      IF v_unit_price IS NULL OR v_unit_price <= 0 THEN
        IF r.supplier_id IS NULL THEN
          v_unit_price := 0.01;
        ELSE
          RAISE EXCEPTION 'Produto % sem preço de compra positivo para OC automática',
            r.product_name;
        END IF;
      END IF;

      IF EXISTS (
        SELECT 1 FROM public.purchase_order_items poi
         WHERE poi.purchase_order_id = v_po_id
           AND poi.product_id = r.product_id
      ) THEN
        UPDATE public.purchase_order_items poi
           SET quantity = greatest(poi.quantity, r.quantity),
               suggested_quantity = greatest(coalesce(poi.suggested_quantity, 0), r.quantity)
         WHERE poi.purchase_order_id = v_po_id
           AND poi.product_id = r.product_id;
      ELSE
        INSERT INTO public.purchase_order_items(
          purchase_order_id, product_id, quantity, suggested_quantity,
          unit_price, unit, color
        ) VALUES (
          v_po_id, r.product_id, r.quantity, r.quantity,
          coalesce(v_unit_price, 0), coalesce(r.unit, v_unit), r.color
        );
      END IF;

      v_updated := v_updated + 1;
    END IF;

    -- Sem promoção: rascunhos existentes (com ou sem fornecedor) permanecem como estão.
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'skipped', false,
    'reason', 'applied',
    'created', v_created,
    'updated', v_updated,
    'promoted', 0,
    'skipped_items', v_skipped_items
  );
END;
$$;

COMMENT ON FUNCTION public.apply_auto_purchase_orders(uuid[]) IS
  'Grava OCs automáticas novas já aprovadas (materiais per_pv + Pedido de tiras) e agrupa itens sem fornecedor numa OC rascunho A definir. Recusa se auto_purchase_orders_enabled=false. Não promove nem altera OCs abertas com fornecedor (ex. OC-01301). Nunca altera OC-01313/01314 nem PV-00249/251. Não usa auto_motor_enabled.';

GRANT EXECUTE ON FUNCTION public.apply_auto_purchase_orders(uuid[]) TO service_role;
