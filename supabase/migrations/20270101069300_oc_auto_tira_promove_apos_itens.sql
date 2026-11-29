-- OC de tira nova: nasce pending (para aceitar itens de napa), depois o
-- apply promove para approved/dispensado com a chave ligada e o token do
-- motor, sem PDF. OC-01313/01314 não entram nesse atalho.
-- Não liga flags; não altera auto_motor_enabled.

CREATE OR REPLACE FUNCTION public.tg_guard_strap_purchase_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public
AS $function$
DECLARE v_old_canonical boolean:=false; v_new_canonical boolean:=false;
  v_has_token boolean;
  v_auto boolean;
BEGIN
  IF TG_OP<>'INSERT' THEN v_old_canonical:=OLD.source_type='strap_demand'; END IF;
  IF TG_OP<>'DELETE' THEN v_new_canonical:=NEW.source_type='strap_demand'; END IF;
  v_has_token:=current_setting('app.strap_po_engine',true)='1'
    OR current_setting('app.strap_po_approval',true)='1'
    OR current_setting('app.strap_po_preflight',true)='1'
    OR current_setting('app.strap_po_receipt',true)='1'
    OR current_setting('app.strap_po_suspend',true)='1';
  v_auto := public.auto_purchase_orders_is_enabled();

  IF NOT v_old_canonical AND NOT v_new_canonical THEN
    RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF NOT v_has_token THEN
    RAISE EXCEPTION 'OC automatica so pode ser alterada pelas RPCs canonicas';
  END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.snapshot_locked_at IS NOT NULL THEN
      RAISE EXCEPTION 'OC automatica deve nascer sem snapshot congelado';
    END IF;
    IF NEW.status IN ('draft','pending','Pendente') THEN
      RETURN NEW;
    END IF;
    -- t196s1483: OC nova de tira já aprovada, sem clique, só com a chave ligada.
    IF v_auto
       AND NEW.status = 'approved'
       AND NEW.approval_status = 'dispensado'
       AND NEW.supplier_id IS NOT NULL
       AND NEW.auto_generated
    THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'OC automatica deve nascer Provisoria/Aguardando aprovacao e sem snapshot congelado';
  END IF;
  IF TG_OP='DELETE' THEN
    IF OLD.snapshot_locked_at IS NOT NULL THEN
      RAISE EXCEPTION 'OC automatica aprovada nao pode ser apagada';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.source_type IS DISTINCT FROM OLD.source_type THEN
    IF current_setting('app.strap_po_engine',true) IS DISTINCT FROM '1'
       OR OLD.snapshot_locked_at IS NOT NULL OR NEW.snapshot_locked_at IS NOT NULL THEN
      RAISE EXCEPTION 'Conversao de/para OC automatica exige motor e documento reversivel';
    END IF;
  END IF;
  IF OLD.snapshot_locked_at IS NOT NULL AND (
    NEW.supplier_id IS DISTINCT FROM OLD.supplier_id
    OR NEW.billing_year IS DISTINCT FROM OLD.billing_year
    OR NEW.billing_month IS DISTINCT FROM OLD.billing_month
    OR NEW.billing_fortnight IS DISTINCT FROM OLD.billing_fortnight
    OR NEW.total_value IS DISTINCT FROM OLD.total_value
    OR NEW.payment_condition_snapshot IS DISTINCT FROM OLD.payment_condition_snapshot
    OR NEW.payment_terms_snapshot IS DISTINCT FROM OLD.payment_terms_snapshot
    OR NEW.supplier_snapshot IS DISTINCT FROM OLD.supplier_snapshot
    OR NEW.delivery_company_snapshot IS DISTINCT FROM OLD.delivery_company_snapshot
    OR NEW.commercial_revision IS DISTINCT FROM OLD.commercial_revision
    OR NEW.commercial_digest IS DISTINCT FROM OLD.commercial_digest
    OR NEW.approved_by_name_snapshot IS DISTINCT FROM OLD.approved_by_name_snapshot
    OR NEW.pdf_storage_path IS DISTINCT FROM OLD.pdf_storage_path
    OR NEW.pdf_sha256 IS DISTINCT FROM OLD.pdf_sha256
    OR NEW.strap_manual_purchase_by_date IS DISTINCT FROM OLD.strap_manual_purchase_by_date
    OR NEW.strap_manual_promised_date IS DISTINCT FROM OLD.strap_manual_promised_date
    OR NEW.strap_manual_adjustment_reason IS DISTINCT FROM OLD.strap_manual_adjustment_reason
    OR NEW.strap_manual_adjusted_by IS DISTINCT FROM OLD.strap_manual_adjusted_by
    OR NEW.strap_manual_adjusted_at IS DISTINCT FROM OLD.strap_manual_adjusted_at
  ) THEN RAISE EXCEPTION 'OC aprovada possui snapshot imutavel'; END IF;
  IF OLD.snapshot_locked_at IS NOT NULL AND NEW.status IS DISTINCT FROM OLD.status
     AND current_setting('app.strap_po_receipt',true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'Status de OC aprovada so muda por RPC operacional autorizada';
  END IF;
  IF NEW.status = 'approved' AND OLD.status IS DISTINCT FROM NEW.status THEN
    -- OC nova do apply: nasce pending, recebe itens, depois é promovida
    -- sem PDF. OC-01313/01314 e qualquer snapshot congelado ficam de fora.
    IF v_auto
       AND current_setting('app.strap_po_engine', true) = '1'
       AND OLD.status IN ('draft', 'pending', 'Pendente')
       AND OLD.snapshot_locked_at IS NULL
       AND NEW.snapshot_locked_at IS NULL
       AND NEW.approval_status = 'dispensado'
       AND NEW.auto_generated
       AND NEW.supplier_id IS NOT NULL
       AND coalesce(NEW.provisional, false) = false
       AND coalesce(OLD.order_number, '') NOT IN ('OC-01313', 'OC-01314')
    THEN
      RETURN NEW;
    END IF;
    -- Promoção de OC existente (ex. 01313/01314) continua exigindo
    -- approve_strap_purchase_order.
    IF current_setting('app.strap_po_approval',true) IS DISTINCT FROM '1'
       OR NOT public.user_has_any_role(ARRAY['admin']) THEN
      RAISE EXCEPTION 'Use approve_strap_purchase_order para aprovar a OC';
    END IF;
    IF NEW.provisional OR NEW.supplier_id IS NULL THEN
      RAISE EXCEPTION 'OC Provisoria sem fornecedor nao pode ser aprovada';
    END IF;
    IF NEW.snapshot_locked_at IS NULL OR nullif(btrim(NEW.pdf_storage_path),'') IS NULL
       OR nullif(btrim(NEW.pdf_sha256),'') IS NULL THEN
      RAISE EXCEPTION 'Use approve_strap_purchase_order para congelar snapshots e PDF';
    END IF;
    IF lower(NEW.pdf_sha256) !~ '^[0-9a-f]{64}$'
       OR NEW.pdf_storage_path <> NEW.id::text || '/' || lower(NEW.pdf_sha256) || '.pdf'
       OR NOT EXISTS (SELECT 1 FROM storage.objects o
         WHERE o.bucket_id='strap-purchase-orders' AND o.name=NEW.pdf_storage_path
           AND lower(coalesce(o.user_metadata->>'sha256',''))=lower(NEW.pdf_sha256)) THEN
      RAISE EXCEPTION 'PDF congelado/hash/objeto invalido';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- apply: liga o token do motor de tiras nesta transação (exigido pelo guard).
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
  -- Marker oc_automatica_materiais_20270101069200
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

  PERFORM set_config('app.strap_po_engine', '1', true);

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
        SELECT * INTO v_po
          FROM public.purchase_orders po
         WHERE po.order_number <> ALL (v_frozen)
           AND po.supplier_id IS NULL
           AND po.status IN ('draft', 'suggested')
           AND (
             po.idempotency_key = v_idem
             OR po.idempotency_key = format('auto_pv:outbox:none:%s', r.sale_order_id::text)
             OR (
               po.linked_sale_order_ids @> ARRAY[r.sale_order_id]
               OR po.source_pv_ids @> ARRAY[r.sale_order_id]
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
            'pending',
            'pendente_aprovacao',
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

    IF r.channel = 'tiras'
       AND v_po_id IS NOT NULL
    THEN
      UPDATE public.purchase_orders po
         SET status = 'approved',
             approval_status = 'dispensado',
             updated_at = now()
       WHERE po.id = v_po_id
         AND po.source_type = 'strap_demand'
         AND po.status IN ('draft', 'pending', 'Pendente')
         AND po.supplier_id IS NOT NULL
         AND po.snapshot_locked_at IS NULL
         AND po.order_number <> ALL (v_frozen);
    END IF;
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
  'Grava OCs automáticas novas já aprovadas (materiais per_pv + Pedido de tiras) e agrupa itens sem fornecedor numa OC rascunho A definir. Recusa se auto_purchase_orders_enabled=false. Não promove nem altera OCs abertas com fornecedor. Nunca altera OC-01313/01314 nem PV-00249/251. Liga app.strap_po_engine só nesta transação.';

GRANT EXECUTE ON FUNCTION public.apply_auto_purchase_orders(uuid[]) TO service_role;
