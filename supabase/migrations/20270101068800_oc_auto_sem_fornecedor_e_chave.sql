-- t197u / t196s1483: itens sem fornecedor vão para UMA OC 'A definir' por PV
-- (rascunho, aguardando definição; não nasce aprovada). Idempotente: reusa
-- rascunhos abertos (ex. OC-01248, OC-01304) e só acrescenta o que falta.
-- OCs abertas com fornecedor são só cobertura — não se promove nem se altera
-- (nem OC-01301 semanal). Só OCs NOVAS com fornecedor nascem approved/dispensado.
-- Glow Champagne tira e cabedal (OC-01309) são usos separados.
-- OC-01313/OC-01314 intactas. PV-00249/251 excluídos.
--
-- Gate próprio: system_settings.auto_purchase_orders_enabled (default false).
-- NÃO liga essa chave, NÃO altera auto_motor_enabled nem
-- urgent_release_without_material.

INSERT INTO public.system_settings (key, value, description)
VALUES (
  'auto_purchase_orders_enabled',
  'false'::jsonb,
  'Liga a geração automática de OCs (materiais do pedido + Pedido de tiras + agrupada A definir). Default false. Independente de auto_motor_enabled.'
)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.auto_purchase_orders_is_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO public
AS $$
  SELECT COALESCE(
    (
      SELECT CASE
        WHEN s.value = 'true'::jsonb THEN true
        WHEN s.value = 'false'::jsonb THEN false
        WHEN lower(coalesce(s.value #>> '{}', '')) IN ('true', '1', 'yes') THEN true
        ELSE false
      END
      FROM public.system_settings s
      WHERE s.key = 'auto_purchase_orders_enabled'
    ),
    false
  );
$$;

COMMENT ON FUNCTION public.auto_purchase_orders_is_enabled() IS
  'Lê system_settings.auto_purchase_orders_enabled. Default false. Não consulta nem altera auto_motor_enabled.';

GRANT EXECUTE ON FUNCTION public.auto_purchase_orders_is_enabled() TO authenticated, service_role;

-- ── Prévia (somente leitura) ──────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.preview_auto_purchase_orders(
  p_sale_order_ids uuid[] DEFAULT NULL
)
RETURNS TABLE(
  sale_order_number text,
  sale_order_id uuid,
  product_id uuid,
  channel text,
  action text,
  oc_number text,
  supplier_id uuid,
  supplier_name text,
  product_name text,
  color text,
  quantity numeric,
  unit text,
  status_would_be text,
  approval_status_would_be text,
  notes text,
  reason text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO public
AS $$
DECLARE
  v_frozen text[] := ARRAY['OC-01313', 'OC-01314'];
  v_exclude text[] := ARRAY['PV-00249', 'PV-00251'];
BEGIN
  RETURN QUERY
  WITH pvs AS (
    SELECT so.id, so.order_number, so.status
      FROM public.sale_orders so
     WHERE so.deleted_at IS NULL
       AND so.status IN ('Aprovado', 'Em Produção')
       AND so.order_number <> ALL (v_exclude)
       AND (
         p_sale_order_ids IS NULL
         OR so.id = ANY (p_sale_order_ids)
       )
  ),
  need AS (
    SELECT p.id AS sale_order_id, p.order_number,
           m.material_id, m.product_name, m.color, m.unit,
           m.shortage, m.supplier_id, m.supplier_name
      FROM pvs p
      CROSS JOIN LATERAL public.compute_materials_per_pv(ARRAY[p.id]) m
     WHERE m.shortage > 0.0001
  ),
  cov AS (
    SELECT so.id AS sale_order_id, poi.product_id,
           sum(greatest(poi.quantity - coalesce(poi.received_quantity, 0), 0)) AS covered_qty,
           array_agg(DISTINCT po.order_number ORDER BY po.order_number) AS ocs
      FROM public.purchase_orders po
      JOIN public.purchase_order_items poi ON poi.purchase_order_id = po.id
      JOIN public.sale_orders so
        ON so.id = ANY (coalesce(po.linked_sale_order_ids, '{}'))
        OR so.id = ANY (coalesce(po.source_pv_ids, '{}'))
     WHERE so.id IN (SELECT id FROM pvs)
       AND po.status NOT IN ('cancelled', 'canceled', 'received')
     GROUP BY so.id, poi.product_id
  ),
  strap_products AS (
    SELECT DISTINCT d.sale_order_id,
           coalesce(d.purchase_product_id, d.base_product_id) AS product_id
      FROM public.sale_order_strap_demands d
     WHERE d.is_current
       AND d.sale_order_id IN (SELECT id FROM pvs)
       AND coalesce(d.purchase_product_id, d.base_product_id) IS NOT NULL
  ),
  strap_need AS (
    SELECT d.sale_order_id, so.order_number,
           coalesce(d.purchase_product_id, d.base_product_id) AS product_id,
           p.name AS product_name, p.color, p.unit,
           coalesce(p.supplier_id, p.preferred_supplier_id) AS supplier_id,
           s.name AS supplier_name,
           sum(coalesce(nullif(d.purchase_shortage_stock_unit, 0), d.base_shortage_m)) AS shortage
      FROM public.sale_order_strap_demands d
      JOIN public.sale_orders so ON so.id = d.sale_order_id
      JOIN public.products p ON p.id = coalesce(d.purchase_product_id, d.base_product_id)
      LEFT JOIN public.suppliers s
        ON s.id = coalesce(p.supplier_id, p.preferred_supplier_id)
     WHERE d.is_current
       AND d.status IN ('pending', 'awaiting_approval', 'awaiting_purchase')
       AND so.id IN (SELECT id FROM pvs)
     GROUP BY 1,2,3,4,5,6,7,8
    HAVING sum(coalesce(nullif(d.purchase_shortage_stock_unit, 0), d.base_shortage_m)) > 0.0001
  ),
  strap_cov AS (
    SELECT so.id AS sale_order_id, poi.product_id,
           sum(greatest(poi.quantity - coalesce(poi.received_quantity, 0), 0)) AS covered_qty,
           array_agg(DISTINCT po.order_number ORDER BY po.order_number) AS ocs
      FROM public.purchase_orders po
      JOIN public.purchase_order_items poi ON poi.purchase_order_id = po.id
      JOIN public.sale_orders so
        ON so.id = ANY (coalesce(po.linked_sale_order_ids, '{}'))
        OR so.id = ANY (coalesce(po.source_pv_ids, '{}'))
     WHERE so.id IN (SELECT id FROM pvs)
       AND po.source_type = 'strap_demand'
       AND po.status NOT IN ('cancelled', 'canceled', 'received')
     GROUP BY so.id, poi.product_id
  ),
  existing_a_definir AS (
    SELECT DISTINCT ON (so.id)
           so.id AS sale_order_id,
           po.order_number,
           po.status,
           po.source_type
      FROM public.purchase_orders po
      JOIN public.sale_orders so
        ON so.id = ANY (coalesce(po.linked_sale_order_ids, '{}'))
        OR so.id = ANY (coalesce(po.source_pv_ids, '{}'))
     WHERE so.id IN (SELECT id FROM pvs)
       AND po.supplier_id IS NULL
       AND po.status IN ('draft', 'suggested')
       AND po.order_number <> ALL (v_frozen)
       AND po.status NOT IN ('cancelled', 'canceled', 'received')
     ORDER BY so.id,
              CASE WHEN po.source_type = 'per_pv' THEN 0 ELSE 1 END,
              po.created_at, po.id
  ),
  mat_rows AS (
    SELECT n.order_number AS sale_order_number,
           n.sale_order_id,
           n.material_id AS product_id,
           'materiais'::text AS channel,
           CASE
             WHEN greatest(n.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN 'coberto'
             WHEN n.supplier_id IS NULL AND ad.order_number IS NOT NULL
               THEN 'atualizar'
             WHEN n.supplier_id IS NULL
               THEN 'criar'
             ELSE 'criar'
           END AS action,
           CASE
             WHEN greatest(n.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN c.ocs[1]
             WHEN n.supplier_id IS NULL
               THEN ad.order_number
             ELSE NULL
           END AS oc_number,
           n.supplier_id,
           CASE
             WHEN n.supplier_id IS NULL THEN 'A definir'
             ELSE n.supplier_name
           END AS supplier_name,
           n.product_name,
           n.color,
           CASE
             WHEN greatest(n.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN n.shortage
             ELSE greatest(n.shortage - coalesce(c.covered_qty, 0), 0)
           END AS quantity,
           n.unit,
           CASE
             WHEN greatest(n.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN NULL
             WHEN n.supplier_id IS NULL THEN 'draft'
             ELSE 'approved'
           END AS status_would_be,
           CASE
             WHEN greatest(n.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN NULL
             WHEN n.supplier_id IS NULL THEN 'pendente_aprovacao'
             ELSE 'dispensado'
           END AS approval_status_would_be,
           CASE
             WHEN greatest(n.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN NULL
             WHEN n.supplier_id IS NULL
               THEN 'Itens sem fornecedor (A definir). Aguardando definição de fornecedor. '
                    || n.order_number
             ELSE 'OC de compra do pedido ' || n.order_number
           END AS notes,
           CASE
             WHEN greatest(n.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN 'cobertura_oc_aberta_sem_alterar'
             WHEN n.supplier_id IS NULL AND ad.order_number IS NOT NULL
               THEN 'agrupa_na_oc_a_definir_aberta'
             WHEN n.supplier_id IS NULL
               THEN 'nova_oc_a_definir'
             ELSE 'nova_oc_per_pv_sem_alterar_abertas'
           END AS reason
      FROM need n
      LEFT JOIN cov c
        ON c.sale_order_id = n.sale_order_id AND c.product_id = n.material_id
      LEFT JOIN strap_products sp
        ON sp.sale_order_id = n.sale_order_id AND sp.product_id = n.material_id
      LEFT JOIN existing_a_definir ad
        ON ad.sale_order_id = n.sale_order_id
     WHERE sp.product_id IS NULL
        OR greatest(n.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
  ),
  strap_rows AS (
    SELECT s.order_number AS sale_order_number,
           s.sale_order_id,
           s.product_id,
           'tiras'::text AS channel,
           CASE
             WHEN greatest(s.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN 'coberto'
             WHEN s.supplier_id IS NULL
               THEN CASE WHEN ad.order_number IS NOT NULL THEN 'atualizar' ELSE 'criar' END
             WHEN coalesce(c.ocs, '{}') && v_frozen
              AND greatest(s.shortage - coalesce(c.covered_qty, 0), 0) < 1
               THEN 'residual_ignorado'
             ELSE 'criar'
           END AS action,
           CASE
             WHEN greatest(s.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN c.ocs[1]
             WHEN s.supplier_id IS NULL
               THEN ad.order_number
             WHEN coalesce(c.ocs, '{}') && v_frozen
              AND greatest(s.shortage - coalesce(c.covered_qty, 0), 0) < 1
               THEN (SELECT x FROM unnest(c.ocs) x WHERE x = ANY (v_frozen) LIMIT 1)
             ELSE NULL
           END AS oc_number,
           s.supplier_id,
           CASE WHEN s.supplier_id IS NULL THEN 'A definir' ELSE s.supplier_name END,
           s.product_name,
           s.color,
           greatest(s.shortage - coalesce(c.covered_qty, 0), 0) AS quantity,
           s.unit,
           CASE
             WHEN greatest(s.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               OR (
                 coalesce(c.ocs, '{}') && v_frozen
                 AND greatest(s.shortage - coalesce(c.covered_qty, 0), 0) < 1
               )
               THEN NULL
             WHEN s.supplier_id IS NULL THEN 'draft'
             ELSE 'approved'
           END AS status_would_be,
           CASE
             WHEN greatest(s.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               OR (
                 coalesce(c.ocs, '{}') && v_frozen
                 AND greatest(s.shortage - coalesce(c.covered_qty, 0), 0) < 1
               )
               THEN NULL
             WHEN s.supplier_id IS NULL THEN 'pendente_aprovacao'
             ELSE 'dispensado'
           END AS approval_status_would_be,
           CASE
             WHEN s.supplier_id IS NULL
               THEN 'Itens sem fornecedor (A definir). Aguardando definição de fornecedor. '
                    || s.order_number
             ELSE 'Pedido de tiras. ' || s.order_number
           END AS notes,
           CASE
             WHEN greatest(s.shortage - coalesce(c.covered_qty, 0), 0) <= 0.0001
               THEN 'cobertura_oc_strap_aberta'
             WHEN s.supplier_id IS NULL AND ad.order_number IS NOT NULL
               THEN 'agrupa_na_oc_a_definir_aberta'
             WHEN s.supplier_id IS NULL
               THEN 'nova_oc_a_definir'
             WHEN coalesce(c.ocs, '{}') && v_frozen
              AND greatest(s.shortage - coalesce(c.covered_qty, 0), 0) < 1
               THEN 'residual_ficha_vs_motor_01313_01314_intactas'
             ELSE 'nova_oc_strap_demand_uso_separado_do_cabedal'
           END AS reason
      FROM strap_need s
      LEFT JOIN strap_cov c
        ON c.sale_order_id = s.sale_order_id AND c.product_id = s.product_id
      LEFT JOIN existing_a_definir ad
        ON ad.sale_order_id = s.sale_order_id
  )
  SELECT *
    FROM (
      SELECT * FROM mat_rows
      UNION ALL
      SELECT * FROM strap_rows
    ) x
   ORDER BY x.sale_order_number, x.channel, x.action, x.supplier_name NULLS LAST, x.product_name, x.color;
END;
$$;

COMMENT ON FUNCTION public.preview_auto_purchase_orders(uuid[]) IS
  'Prévia somente leitura da OC automática. Não grava. Não exige auto_purchase_orders_enabled. Sem promover rascunhos; OCs abertas são só cobertura; itens sem fornecedor agrupam-se numa OC A definir (rascunho). Exclui PV-00249/251. OC-01313/01314 intactas.';

GRANT EXECUTE ON FUNCTION public.preview_auto_purchase_orders(uuid[]) TO authenticated, service_role;

-- ── Aplicação (só com auto_purchase_orders_enabled = true) ────────────────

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
      SELECT p.unit, coalesce(p.purchase_price, p.unit_price, 0)
        INTO v_unit, v_unit_price
        FROM public.products p
       WHERE p.id = r.product_id;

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

-- ── Gate no materialize: troca auto_motor_enabled pela chave própria ──────

DO $patch_materialize_gate$
DECLARE
  v_fn text := 'public.materialize_strap_purchase_orders(integer,uuid)';
  v_def text;
  v_old text;
  v_new text;
  v_hits integer;
BEGIN
  IF to_regprocedure(v_fn) IS NULL THEN
    RAISE NOTICE 'materialize_strap_purchase_orders ausente; gate 68800 adiado';
    RETURN;
  END IF;
  v_def := pg_get_functiondef(v_fn::regprocedure);
  IF position('oc_automatica_materiais_20270101068800' IN v_def) > 0 THEN
    RAISE NOTICE 'materialize já tem o gate 68800';
    RETURN;
  END IF;

  v_new := $new$    IF v_po.id IS NULL THEN
      -- oc_automatica_materiais_20270101068800: OC nova de tira só com auto_purchase_orders_enabled.
      IF NOT public.auto_purchase_orders_is_enabled() THEN
        CONTINUE;
      END IF;
      SELECT s.name INTO v_supplier_name FROM public.suppliers s WHERE s.id = v_group.supplier_id;
      INSERT INTO public.purchase_orders ($new$;

  v_old := $old$    IF v_po.id IS NULL THEN
      -- oc_automatica_materiais_20270101068700: OC nova de tira só com o motor ligado.
      IF NOT COALESCE((SELECT s.auto_motor_enabled FROM public.atelier_settings s WHERE s.id = 1), false) THEN
        CONTINUE;
      END IF;
      SELECT s.name INTO v_supplier_name FROM public.suppliers s WHERE s.id = v_group.supplier_id;
      INSERT INTO public.purchase_orders ($old$;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
  IF coalesce(v_hits, 0) IS DISTINCT FROM 1 THEN
    v_old := $old2$    IF v_po.id IS NULL THEN
      SELECT s.name INTO v_supplier_name FROM public.suppliers s WHERE s.id = v_group.supplier_id;
      INSERT INTO public.purchase_orders ($old2$;
    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
  END IF;
  IF coalesce(v_hits, 0) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'materialize 68800 gate: âncora inesperada (hits=%)', coalesce(v_hits, 0);
  END IF;
  v_def := replace(v_def, v_old, v_new);

  v_def := regexp_replace(v_def, '^\s*CREATE\s+OR\s+REPLACE\s+FUNCTION', 'CREATE OR REPLACE FUNCTION', 'i');
  EXECUTE v_def;
END
$patch_materialize_gate$;
