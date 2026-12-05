-- oc_auto_aprovada_nao_segura_oc_obsoleta_20270103080100
--
-- #847 (20270103070000) passou a nascer a OC automática já aprovada. No
-- cleanup, se o fornecedor saía de v_desired_groups, a OC aprovada era
-- reaproveitada sem alerta — certo quando a falta líquida zerou porque a
-- própria OC cobriu, errado quando o PV deixou de precisar daquele material
-- (quantidade reduzida, item movido, cor/fornecedor trocado): a OC seguia
-- aprovada e a compra pedia o que não ia mais ser usado.
--
-- Só reaproveita a OC aprovada se este PV ainda tem needed_qty desses
-- produtos e a quantidade aberta da OC não passa disso. Caso contrário cai
-- no caminho antigo (alerta oc_obsoleta_exige_reconciliacao_manual).
-- Sem tabela nova, sem flag.

CREATE OR REPLACE FUNCTION public.process_sale_order_purchase_shortages(p_sale_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_status text;
  v_order_version bigint;
  v_desired_groups jsonb := '[]'::jsonb;
  v_blocked jsonb := '[]'::jsonb;
  v_group record;
  v_group_data jsonb;
  v_effect public.sale_order_purchase_shortage_effects%ROWTYPE;
  v_po public.purchase_orders%ROWTYPE;
  v_supplier_key text;
  v_supplier_id uuid;
  v_supplier_name text;
  v_idem text;
  v_scope text;
  v_shared boolean;
  v_desired_digest text;
  v_current_digest text;
  v_po_id uuid;
  v_conflict_po_id uuid;
  v_is_new boolean;
  v_detached uuid;
  v_created integer := 0;
  v_updated integer := 0;
  v_reused integer := 0;
  v_cancelled integer := 0;
  v_attention integer := 0;
  v_purchase_product_ids uuid[];
  v_compute_version bigint;
  -- oc_auto_aprovada_na_aprovacao_20270103070000
  v_auto boolean := false;
  v_order_number text;
  v_promoted integer := 0;
  v_promo record;
  -- oc_auto_aprovada_nao_segura_oc_obsoleta_20270103080100
  v_gross_needs jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.is_service_role_request_128() THEN
    RAISE EXCEPTION 'process_sale_order_purchase_shortages exige service_role'
      USING ERRCODE = '42501';
  END IF;
  IF p_sale_order_id IS NULL THEN
    RAISE EXCEPTION 'sale_order_id obrigatório' USING ERRCODE = '22023';
  END IF;

  PERFORM set_config('statement_timeout', '90s', true);

  PERFORM pg_advisory_xact_lock(hashtextextended(
    'sale-order-purchase-shortages:' || p_sale_order_id::text,
    0
  ));

  SELECT so.status, so.order_version, so.order_number
    INTO v_status, v_order_version, v_order_number
    FROM public.sale_orders so
   WHERE so.id = p_sale_order_id
     AND so.deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('skipped', true, 'reason', 'sale_order_not_found');
  END IF;
  v_compute_version := v_order_version;

  -- Alinha empenho/falta do PV antes de calcular a compra
  -- (spec integracao-estoque-pv-compras, defeito 2).
  IF v_status IN ('Aprovado', 'Em Produção') THEN
    BEGIN
      PERFORM public.recompute_sale_order_material_commitments(p_sale_order_id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'recompute commitments falhou para %: %', p_sale_order_id, SQLERRM;
    END;
  END IF;

  -- OC do PV ou do grupo econômico do cliente (Q10)
  v_scope := 'week:' || to_char(public.purchase_week_start(p_sale_order_id), 'YYYY-MM-DD');
  v_shared := true;

  -- Regra de 29/11 (t196s1470): com auto_purchase_orders_enabled ligada, o PV
  -- aprovado/em produção ganha OC PRÓPRIA por fornecedor (chave por PV, não
  -- semanal compartilhada), que nasce aprovada no fim desta função. Itens sem
  -- fornecedor continuam na OC 'A definir' em rascunho. PV-00249/251 ficam de
  -- fora (fluxo antigo, intocado).
  v_auto := public.auto_purchase_orders_is_enabled()
            AND v_status IN ('Aprovado', 'Em Produção')
            AND COALESCE(v_order_number, '') <> ALL (ARRAY['PV-00249', 'PV-00251']);
  IF v_auto THEN
    v_scope := 'pv:' || p_sale_order_id::text;
    v_shared := false;
  END IF;

  SELECT COALESCE(array_agg(x.product_id ORDER BY x.product_id), ARRAY[]::uuid[])
    INTO v_purchase_product_ids
    FROM (
      SELECT DISTINCT need.material_id AS product_id
        FROM public.compute_per_pv_purchase_needs_unallocated(
          ARRAY[p_sale_order_id]
        ) need
       WHERE need.material_id IS NOT NULL
      UNION
      SELECT DISTINCT poi.product_id
        FROM public.sale_order_purchase_shortage_effects e
        JOIN public.purchase_order_items poi
          ON poi.purchase_order_id = e.purchase_order_id
       WHERE e.sale_order_id = p_sale_order_id
         AND poi.product_id IS NOT NULL
    ) x;

  IF v_status IN ('Aprovado', 'Em Produção') THEN
    WITH material_rows AS (
      SELECT need.*, p.min_stock, p.max_stock, p.active,
             p.category AS product_category,
             p.min_order_quantity,
             COALESCE(NULLIF(btrim(need.unit), ''), p.unit, 'un') AS input_unit,
             COALESCE(NULLIF(p.purchase_multiple, 0), NULLIF(pg.purchase_multiple, 0)) AS purchase_multiple,
             -- Q1: havendo falta, compra a NECESSIDADE TOTAL do PV (falta +
             -- reposição do que o PV empenhou). Material com grade: soma da grade.
             COALESCE(
               (SELECT sum((g.value #>> '{}')::numeric)
                  FROM jsonb_each(CASE WHEN jsonb_typeof(need.grade) = 'object'
                                       THEN need.grade ELSE '{}'::jsonb END) g
                 WHERE left(g.key, 1) <> '_'
                   AND jsonb_typeof(g.value) = 'number'
                HAVING sum((g.value #>> '{}')::numeric) > 0),
               need.needed_qty
             ) AS buy_qty
        FROM public.compute_per_pv_purchase_needs(ARRAY[p_sale_order_id]) need
        LEFT JOIN public.products p ON p.id = need.material_id
        LEFT JOIN public.product_groups pg ON pg.id = p.group_id
       WHERE COALESCE(need.shortage, 0) > 0
         AND NOT COALESCE(pg.is_artisanal_strap, false)
         AND need.material_id NOT IN (
           SELECT f.product_id
             FROM public.dublagem_finished_product_ids(p_sale_order_id) f
         )
    ), valid_rows AS (
      SELECT m.*,
             -- Q14: arredonda PARA CIMA pelo múltiplo de compra
             CASE WHEN COALESCE(m.purchase_multiple, 0) > 0
                  THEN CEIL(n.out_qty / m.purchase_multiple) * m.purchase_multiple
                  ELSE n.out_qty END AS out_qty,
             n.out_unit,
             n.out_unit_price
        FROM material_rows m
        CROSS JOIN LATERAL public.po_normalize_line(
          m.material_id,
          m.buy_qty,
          m.input_unit,
          COALESCE(m.last_unit_price, 0)
        ) n
       WHERE m.active
         AND NOT COALESCE(m.is_artisanal, false)
         AND NOT COALESCE(m.color_mismatch, false)
         AND COALESCE(m.last_unit_price, 0) > 0
         AND NULLIF(btrim(COALESCE(m.conversion_warning, '')), '') IS NULL
    ), grouped AS (
      SELECT CASE
               WHEN v.supplier_id IS NULL THEN 'none'
               ELSE 'supplier:' || v.supplier_id::text
             END AS supplier_key,
             v.supplier_id,
             COALESCE(NULLIF(btrim(max(v.supplier_name)), ''), 'A definir')
               AS supplier_name,
             jsonb_agg(
               jsonb_build_object(
                 'product_id', v.material_id,
                 'product_name', v.product_name,
                 'quantity', v.out_qty,
                 'unit_price', v.out_unit_price,
                 'unit', v.out_unit,
                 'current_stock', COALESCE(v.stock_qty, 0),
                 'min_stock', COALESCE(v.min_stock, 0),
                 'max_stock', COALESCE(v.max_stock, 0),
                 'grade', public.sale_order_outbox_safe_shortage_grade(
                   v.product_category,
                   v.grade,
                   v.grade,
                   v.buy_qty,
                   v.out_qty
                 ),
                 'color', NULLIF(v.color, ''),
                 'min_order_warning', CASE
                   WHEN COALESCE(v.min_order_quantity, 0) > v.out_qty
                   THEN format(
                     'Mínimo de compra de %s é %s %s e não foi aplicado (pedido %s).',
                     v.product_name,
                     v.min_order_quantity,
                     v.out_unit,
                     trim(to_char(v.out_qty, 'FM999999990.999'))
                   )
                   ELSE NULL
                 END
               )
               ORDER BY v.product_name, v.material_id, COALESCE(v.color, '')
             ) AS items
        FROM valid_rows v
       WHERE v.out_qty > 0
       GROUP BY v.supplier_id
    )
    SELECT COALESCE(jsonb_agg(
             jsonb_build_object(
               'supplier_key', g.supplier_key,
               'supplier_id', g.supplier_id,
               'supplier_name', g.supplier_name,
               'items', g.items
             ) ORDER BY g.supplier_key
           ), '[]'::jsonb)
      INTO v_desired_groups
      FROM grouped g;

    SELECT COALESCE(jsonb_agg(
             jsonb_build_object(
               'product_id', need.material_id,
               'product_name', need.product_name,
               'color', need.color,
               'shortage', need.shortage,
               'reason', CASE
                 WHEN p.id IS NULL OR NOT COALESCE(p.active, false)
                   THEN 'produto_inativo_ou_ausente'
                 WHEN COALESCE(need.is_artisanal, false)
                   THEN 'material_artesanal'
                 WHEN COALESCE(need.color_mismatch, false)
                   THEN 'cor_sem_produto_exato'
                 WHEN COALESCE(need.last_unit_price, 0) <= 0
                   THEN 'preco_de_compra_ausente'
                 ELSE need.conversion_warning
               END
             ) ORDER BY need.product_name, need.material_id
           ), '[]'::jsonb)
      INTO v_blocked
      FROM public.compute_per_pv_purchase_needs(ARRAY[p_sale_order_id]) need
      LEFT JOIN public.products p ON p.id = need.material_id
     WHERE COALESCE(need.shortage, 0) > 0
       AND (
         p.id IS NULL
         OR NOT COALESCE(p.active, false)
         OR COALESCE(need.is_artisanal, false)
         OR COALESCE(need.color_mismatch, false)
         OR COALESCE(need.last_unit_price, 0) <= 0
         OR NULLIF(btrim(COALESCE(need.conversion_warning, '')), '') IS NOT NULL
       );
  END IF;

  PERFORM public.lock_sale_order_purchase_allocation();
  SELECT so.status, so.order_version
    INTO v_status, v_order_version
    FROM public.sale_orders so
   WHERE so.id = p_sale_order_id
     AND so.deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('skipped', true, 'reason', 'sale_order_not_found');
  END IF;
  IF v_order_version IS DISTINCT FROM v_compute_version THEN
    RAISE EXCEPTION 'Os produtos demandados mudaram durante a compra; repita'
      USING ERRCODE = '40001';
  END IF;
  IF v_status NOT IN ('Aprovado', 'Em Produção') THEN
    v_desired_groups := '[]'::jsonb;
    v_blocked := '[]'::jsonb;
  END IF;
  PERFORM public.lock_sale_order_purchase_products(v_purchase_product_ids);

  IF jsonb_array_length(v_blocked) > 0 THEN
    PERFORM public.emit_sale_order_purchase_attention(
      p_sale_order_id,
      v_order_version,
      'materiais_bloqueados_para_compra_automatica',
      jsonb_build_object('blocked', v_blocked)
    );
    v_attention := v_attention + 1;
  END IF;

  FOR v_group IN
    SELECT value AS data
      FROM jsonb_array_elements(v_desired_groups)
  LOOP
    v_group_data := v_group.data;
    v_supplier_key := v_group_data ->> 'supplier_key';
    v_supplier_id := NULLIF(v_group_data ->> 'supplier_id', '')::uuid;
    v_supplier_name := COALESCE(
      NULLIF(btrim(v_group_data ->> 'supplier_name'), ''),
      'A definir'
    );
    v_idem := 'auto_pv:outbox:' || v_supplier_key || ':' || v_scope;
    v_desired_digest := md5(v_group_data::text);
    v_po_id := NULL;
    v_conflict_po_id := NULL;
    v_is_new := false;
    v_effect := NULL;

    -- Vários PVs do grupo podem escrever na mesma OC: serializa por OC.
    PERFORM pg_advisory_xact_lock(hashtextextended(v_idem, 0));

    SELECT e.*
      INTO v_effect
      FROM public.sale_order_purchase_shortage_effects e
     WHERE e.sale_order_id = p_sale_order_id
       AND e.supplier_key = v_supplier_key
     FOR UPDATE;
    v_detached := NULL;
    IF v_effect.id IS NOT NULL THEN
      v_po_id := v_effect.purchase_order_id;
    END IF;
    IF v_po_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.purchase_orders po
          WHERE po.id = v_po_id
            AND po.idempotency_key = v_idem
       )
       AND public.pv_purchase_order_is_system_editable(v_po_id, false)
       AND NOT EXISTS (
         SELECT 1 FROM public.purchase_orders po
          WHERE po.idempotency_key = v_idem
       )
       AND (
         NOT v_auto
         OR COALESCE((SELECT po.source_pv_ids FROM public.purchase_orders po
                       WHERE po.id = v_po_id), ARRAY[]::uuid[])
            <@ ARRAY[p_sale_order_id]
       ) THEN
      UPDATE public.purchase_orders
         SET idempotency_key = v_idem,
             status = 'draft'
       WHERE id = v_po_id;
    ELSIF v_po_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.purchase_orders po
          WHERE po.id = v_po_id
            AND po.idempotency_key = v_idem
       )
       AND public.pv_purchase_order_is_system_editable(v_po_id, false) THEN
      v_detached := v_po_id;
      v_po_id := NULL;
    END IF;

    -- OC fechada (cancelada/recebida) não recebe contribuição nova.
    IF v_po_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.purchase_orders closed_po
       WHERE closed_po.id = v_po_id
         AND closed_po.status IN ('cancelled', 'received', 'receiving')
    ) AND v_effect.effect_status IN ('no_shortage', 'superseded') THEN
      v_po_id := NULL;
    END IF;

    -- OC manual/legada já vinculada ao PV + fornecedor é decisão humana.
    SELECT po.id
      INTO v_conflict_po_id
      FROM public.purchase_orders po
     WHERE po.id IS DISTINCT FROM v_po_id
       AND po.id IS DISTINCT FROM v_detached
       AND po.idempotency_key IS DISTINCT FROM v_idem
       AND po.status NOT IN ('cancelled', 'received', 'receiving')
       AND po.supplier_id IS NOT DISTINCT FROM v_supplier_id
       AND (
         COALESCE(po.source_pv_ids, ARRAY[]::uuid[]) @> ARRAY[p_sale_order_id]
         OR COALESCE(po.linked_sale_order_ids, ARRAY[]::uuid[])
              @> ARRAY[p_sale_order_id]
       )
     ORDER BY po.created_at, po.id
     LIMIT 1
     FOR UPDATE;

    IF v_conflict_po_id IS NOT NULL THEN
      INSERT INTO public.sale_order_purchase_shortage_effects(
        sale_order_id, supplier_key, supplier_id, purchase_order_id,
        source_order_version, desired_digest, applied_digest,
        desired_payload, effect_status, attention_reason, updated_at
      ) VALUES (
        p_sale_order_id, v_supplier_key, v_supplier_id, v_po_id,
        v_order_version, v_desired_digest, v_effect.applied_digest,
        v_group_data, 'attention_required',
        'existing_linked_purchase_order', now()
      )
      ON CONFLICT (sale_order_id, supplier_key) DO UPDATE SET
        supplier_id = EXCLUDED.supplier_id,
        source_order_version = EXCLUDED.source_order_version,
        desired_digest = EXCLUDED.desired_digest,
        desired_payload = EXCLUDED.desired_payload,
        effect_status = EXCLUDED.effect_status,
        attention_reason = EXCLUDED.attention_reason,
        updated_at = now();
      PERFORM public.emit_sale_order_purchase_attention(
        p_sale_order_id,
        v_order_version,
        'oc_ja_vinculada_ao_pv_exige_reconciliacao',
        jsonb_build_object(
          'supplier_key', v_supplier_key,
          'conflicting_purchase_order_id', v_conflict_po_id,
          'managed_purchase_order_id', v_po_id,
          'desired_digest', v_desired_digest
        )
      );
      v_attention := v_attention + 1;
      CONTINUE;
    END IF;

    IF v_po_id IS NULL THEN
      SELECT po.id
        INTO v_conflict_po_id
        FROM public.purchase_orders po
       WHERE po.idempotency_key = v_idem
         AND po.status NOT IN ('cancelled', 'received', 'receiving')
       LIMIT 1
       FOR UPDATE;
      IF v_conflict_po_id IS NOT NULL AND v_shared THEN
        -- Q10: o PV adere à OC aberta do seu grupo econômico.
        v_po_id := v_conflict_po_id;
      ELSIF v_conflict_po_id IS NOT NULL THEN
        INSERT INTO public.sale_order_purchase_shortage_effects(
          sale_order_id, supplier_key, supplier_id, source_order_version,
          desired_digest, desired_payload, effect_status, attention_reason,
          updated_at
        ) VALUES (
          p_sale_order_id, v_supplier_key, v_supplier_id, v_order_version,
          v_desired_digest, v_group_data, 'attention_required',
          'untracked_automatic_purchase_order', now()
        )
        ON CONFLICT (sale_order_id, supplier_key) DO UPDATE SET
          supplier_id = EXCLUDED.supplier_id,
          source_order_version = EXCLUDED.source_order_version,
          desired_digest = EXCLUDED.desired_digest,
          desired_payload = EXCLUDED.desired_payload,
          effect_status = EXCLUDED.effect_status,
          attention_reason = EXCLUDED.attention_reason,
          updated_at = now();
        PERFORM public.emit_sale_order_purchase_attention(
          p_sale_order_id,
          v_order_version,
          'oc_automatica_sem_contribuicao_rastreada',
          jsonb_build_object(
            'supplier_key', v_supplier_key,
            'purchase_order_id', v_conflict_po_id,
            'desired_digest', v_desired_digest
          )
        );
        v_attention := v_attention + 1;
        CONTINUE;
      ELSE
        INSERT INTO public.purchase_orders(
          supplier_id, supplier_name, notes, total_value, auto_generated,
          status, approval_status, source_type, source_pv_ids,
          linked_sale_order_ids, idempotency_key
        ) VALUES (
          v_supplier_id,
          v_supplier_name,
          'Sugestão versionada pela outbox do PV ' || p_sale_order_id::text,
          0,
          true,
          'draft',
          'pendente_aprovacao',
          'per_pv',
          ARRAY[p_sale_order_id],
          ARRAY[p_sale_order_id],
          v_idem
        ) RETURNING id INTO v_po_id;
        v_is_new := true;
        v_created := v_created + 1;
      END IF;
    END IF;

    SELECT po.*
      INTO v_po
      FROM public.purchase_orders po
     WHERE po.id = v_po_id
     FOR UPDATE;
    IF v_po.id IS NULL THEN
      UPDATE public.sale_order_purchase_shortage_effects
         SET purchase_order_id = NULL,
             source_order_version = v_order_version,
             desired_digest = v_desired_digest,
             desired_payload = v_group_data,
             effect_status = 'attention_required',
             attention_reason = 'managed_purchase_order_missing',
             updated_at = now()
       WHERE sale_order_id = p_sale_order_id
         AND supplier_key = v_supplier_key;
      PERFORM public.emit_sale_order_purchase_attention(
        p_sale_order_id,
        v_order_version,
        'oc_automatica_rastreada_nao_encontrada',
        jsonb_build_object('supplier_key', v_supplier_key)
      );
      v_attention := v_attention + 1;
      CONTINUE;
    END IF;

    -- OC própria do PV já aprovada pelo sistema e mesma necessidade: reaproveita
    -- sem abrir alerta a cada evento do PV.
    -- (compara por cobertura de quantidade, não pelo digest: estoque e
    -- reservas mudam o payload sem mudar o que a OC já cobre).
    IF v_auto
       AND NOT v_is_new
       AND v_effect.id IS NOT NULL
       AND v_effect.purchase_order_id IS NOT DISTINCT FROM v_po_id
       AND v_po.idempotency_key = v_idem
       AND v_po.status = 'approved'
       AND v_po.approval_status IN ('dispensado', 'aprovado')
       AND NOT EXISTS (
         SELECT 1
           FROM jsonb_array_elements(
                  CASE WHEN jsonb_typeof(v_group_data -> 'items') = 'array'
                       THEN v_group_data -> 'items' ELSE '[]'::jsonb END
                ) it(value)
          WHERE COALESCE((it.value ->> 'quantity')::numeric, 0)
                > COALESCE((
                    SELECT sum(poi.quantity)
                      FROM public.purchase_order_items poi
                     WHERE poi.purchase_order_id = v_po_id
                       AND poi.product_id = (it.value ->> 'product_id')::uuid
                       AND COALESCE(poi.color, '') = COALESCE(it.value ->> 'color', '')
                  ), 0) + 0.0001
       ) THEN
      UPDATE public.sale_order_purchase_shortage_effects
         SET source_order_version = v_order_version,
             desired_digest = v_desired_digest,
             desired_payload = v_group_data,
             effect_status = 'editable',
             attention_reason = NULL,
             updated_at = now()
       WHERE id = v_effect.id;
      v_reused := v_reused + 1;
      CONTINUE;
    END IF;

    v_current_digest := public.sale_order_outbox_purchase_order_digest(v_po_id);

    IF NOT public.pv_purchase_order_is_system_editable(v_po_id, v_is_new) THEN
      INSERT INTO public.sale_order_purchase_shortage_effects(
        sale_order_id, supplier_key, supplier_id, purchase_order_id,
        source_order_version, desired_digest, applied_digest,
        desired_payload, effect_status, attention_reason, updated_at
      ) VALUES (
        p_sale_order_id, v_supplier_key, v_supplier_id, v_po_id,
        v_order_version, v_desired_digest, v_current_digest,
        v_group_data, 'attention_required',
        'purchase_order_not_system_editable', now()
      )
      ON CONFLICT (sale_order_id, supplier_key) DO UPDATE SET
        supplier_id = EXCLUDED.supplier_id,
        purchase_order_id = EXCLUDED.purchase_order_id,
        source_order_version = EXCLUDED.source_order_version,
        desired_digest = EXCLUDED.desired_digest,
        desired_payload = EXCLUDED.desired_payload,
        effect_status = EXCLUDED.effect_status,
        attention_reason = EXCLUDED.attention_reason,
        updated_at = now();
      PERFORM public.emit_sale_order_purchase_attention(
        p_sale_order_id,
        v_order_version,
        'oc_nao_editavel_exige_reconciliacao_manual',
        jsonb_build_object(
          'supplier_key', v_supplier_key,
          'purchase_order_id', v_po_id,
          'purchase_order_status', v_po.status,
          'approval_status', v_po.approval_status,
          'expected_applied_digest', public.pv_purchase_order_last_applied_digest(v_po_id),
          'current_digest', v_current_digest,
          'desired_digest', v_desired_digest
        )
      );
      v_attention := v_attention + 1;
      CONTINUE;
    END IF;

    IF NOT v_is_new
       AND v_effect.id IS NOT NULL
       AND v_effect.purchase_order_id IS NOT DISTINCT FROM v_po_id
       AND v_effect.desired_digest = v_desired_digest
       AND v_effect.effect_status = 'editable' THEN
      UPDATE public.sale_order_purchase_shortage_effects
         SET source_order_version = v_order_version,
             desired_payload = v_group_data,
             attention_reason = NULL,
             updated_at = now()
       WHERE id = v_effect.id;
      v_reused := v_reused + 1;
      CONTINUE;
    END IF;

    -- Grava a contribuição deste PV e remonta a OC com TODOS os contribuintes.
    INSERT INTO public.sale_order_purchase_shortage_effects(
      sale_order_id, supplier_key, supplier_id, purchase_order_id,
      source_order_version, desired_digest, applied_digest,
      desired_payload, effect_status, attention_reason,
      last_applied_at, updated_at
    ) VALUES (
      p_sale_order_id, v_supplier_key, v_supplier_id, v_po_id,
      v_order_version, v_desired_digest, NULL,
      v_group_data, 'editable', NULL, now(), now()
    )
    ON CONFLICT (sale_order_id, supplier_key) DO UPDATE SET
      supplier_id = EXCLUDED.supplier_id,
      purchase_order_id = EXCLUDED.purchase_order_id,
      source_order_version = EXCLUDED.source_order_version,
      desired_digest = EXCLUDED.desired_digest,
      desired_payload = EXCLUDED.desired_payload,
      effect_status = 'editable',
      attention_reason = NULL,
      updated_at = now();

    UPDATE public.purchase_orders
       SET supplier_id = v_supplier_id,
           supplier_name = v_supplier_name
     WHERE id = v_po_id;

    IF v_detached IS NOT NULL AND v_detached IS DISTINCT FROM v_po_id THEN
      PERFORM public.rebuild_pv_purchase_order_from_effects(v_detached);
    END IF;
    PERFORM public.rebuild_pv_purchase_order_from_effects(v_po_id);

    IF NOT v_is_new THEN
      v_updated := v_updated + 1;
    END IF;
  END LOOP;

  -- Necessidade bruta ainda existente neste PV (needed_qty, sem abater a OC).
  -- Distingue "a OC cobriu a falta" de "o PV não precisa mais desses produtos".
  SELECT COALESCE(jsonb_agg(
           jsonb_build_object(
             'product_id', need.material_id,
             'color', COALESCE(need.color, ''),
             'needed_qty', COALESCE(need.needed_qty, 0)
           )
         ), '[]'::jsonb)
    INTO v_gross_needs
    FROM public.compute_per_pv_purchase_needs(ARRAY[p_sale_order_id]) need
   WHERE COALESCE(need.needed_qty, 0) > 0;

  -- Contribuição que deixou de existir (falta resolvida, fornecedor mudou, PV
  -- cancelado/faturado): sai da OC ainda editável (Q13). OC compartilhada é
  -- remontada com os outros PVs; sem ninguém, é cancelada. OC aprovada ou
  -- mexida por gente fica intacta e vira alerta.
  FOR v_effect IN
    SELECT e.*
      FROM public.sale_order_purchase_shortage_effects e
     WHERE e.sale_order_id = p_sale_order_id
       AND NOT EXISTS (
         SELECT 1
           FROM jsonb_array_elements(v_desired_groups) d
          WHERE d ->> 'supplier_key' = e.supplier_key
       )
     FOR UPDATE
  LOOP
    IF v_effect.purchase_order_id IS NULL
       OR v_effect.effect_status IN ('no_shortage', 'superseded') THEN
      UPDATE public.sale_order_purchase_shortage_effects
         SET source_order_version = v_order_version,
             desired_digest = NULL,
             desired_payload = '{}'::jsonb,
             effect_status = CASE WHEN v_effect.purchase_order_id IS NULL
                                  THEN 'no_shortage' ELSE effect_status END,
             attention_reason = NULL,
             updated_at = now()
       WHERE id = v_effect.id;
      CONTINUE;
    END IF;

    SELECT po.*
      INTO v_po
      FROM public.purchase_orders po
     WHERE po.id = v_effect.purchase_order_id
     FOR UPDATE;
    -- OC própria do PV já aprovada pelo sistema: a falta LÍQUIDA sumiu porque a
    -- própria OC cobre a necessidade AINDA EXISTENTE deste PV. Se o PV não
    -- precisa mais desses produtos (quantidade zerada, item movido, cor ou
    -- fornecedor trocado) ou a OC ficou maior que a necessidade, cai no alerta
    -- de OC obsoleta — senão a compra segue aprovada do material que não vai
    -- mais ser usado.
    IF v_auto
       AND v_po.id IS NOT NULL
       AND v_po.idempotency_key = 'auto_pv:outbox:' || v_effect.supplier_key || ':' || v_scope
       AND v_po.status = 'approved'
       AND v_po.approval_status IN ('dispensado', 'aprovado')
       AND EXISTS (
         SELECT 1
           FROM public.purchase_order_items poi
           JOIN jsonb_array_elements(v_gross_needs) n
             ON (n ->> 'product_id')::uuid = poi.product_id
            AND COALESCE(n ->> 'color', '') = COALESCE(poi.color, '')
          WHERE poi.purchase_order_id = v_po.id
            AND COALESCE((n ->> 'needed_qty')::numeric, 0) > 0
       )
       AND NOT EXISTS (
         SELECT 1
           FROM public.purchase_order_items poi
           LEFT JOIN jsonb_array_elements(v_gross_needs) n
             ON (n ->> 'product_id')::uuid = poi.product_id
            AND COALESCE(n ->> 'color', '') = COALESCE(poi.color, '')
          WHERE poi.purchase_order_id = v_po.id
            AND COALESCE(poi.quantity, 0) - COALESCE(poi.received_quantity, 0)
                > COALESCE((n ->> 'needed_qty')::numeric, 0) + 0.0001
       ) THEN
      UPDATE public.sale_order_purchase_shortage_effects
         SET source_order_version = v_order_version,
             attention_reason = NULL,
             updated_at = now()
       WHERE id = v_effect.id;
      v_reused := v_reused + 1;
      CONTINUE;
    END IF;
    IF v_po.id IS NULL THEN
      UPDATE public.sale_order_purchase_shortage_effects
         SET purchase_order_id = NULL,
             source_order_version = v_order_version,
             desired_digest = NULL,
             desired_payload = '{}'::jsonb,
             effect_status = 'superseded',
             attention_reason = NULL,
             updated_at = now()
       WHERE id = v_effect.id;
      CONTINUE;
    END IF;

    IF v_po.status IN ('cancelled', 'received', 'receiving') THEN
      UPDATE public.sale_order_purchase_shortage_effects
         SET source_order_version = v_order_version,
             desired_digest = NULL,
             desired_payload = '{}'::jsonb,
             effect_status = 'superseded',
             attention_reason = NULL,
             updated_at = now()
       WHERE id = v_effect.id;
      CONTINUE;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(COALESCE(v_po.idempotency_key, v_po.id::text), 0));

    IF public.pv_purchase_order_is_system_editable(v_po.id, false) THEN
      UPDATE public.sale_order_purchase_shortage_effects
         SET source_order_version = v_order_version,
             desired_digest = NULL,
             desired_payload = '{}'::jsonb,
             effect_status = 'no_shortage',
             attention_reason = NULL,
             updated_at = now()
       WHERE id = v_effect.id;
      IF public.rebuild_pv_purchase_order_from_effects(v_po.id) IS NULL THEN
        v_cancelled := v_cancelled + 1;
      ELSE
        v_updated := v_updated + 1;
      END IF;
    ELSE
      v_current_digest := public.sale_order_outbox_purchase_order_digest(v_po.id);
      UPDATE public.sale_order_purchase_shortage_effects
         SET source_order_version = v_order_version,
             desired_digest = NULL,
             desired_payload = '{}'::jsonb,
             effect_status = 'attention_required',
             attention_reason = 'obsolete_purchase_order_not_system_editable',
             updated_at = now()
       WHERE id = v_effect.id;
      PERFORM public.emit_sale_order_purchase_attention(
        p_sale_order_id,
        v_order_version,
        'oc_obsoleta_exige_reconciliacao_manual',
        jsonb_build_object(
          'supplier_key', v_effect.supplier_key,
          'purchase_order_id', v_po.id,
          'purchase_order_status', v_po.status,
          'approval_status', v_po.approval_status,
          'expected_applied_digest', public.pv_purchase_order_last_applied_digest(v_po.id),
          'current_digest', v_current_digest
        )
      );
      v_attention := v_attention + 1;
    END IF;
  END LOOP;

  -- OC própria do PV com fornecedor nasce aprovada (status approved,
  -- approval_status dispensado; a alçada, se houver, é aplicada pelo trigger
  -- tg_enforce_po_alcada). Só OCs do próprio PV, montadas pelo sistema e ainda
  -- intocadas por gente; 'A definir' fica em rascunho.
  IF v_auto THEN
    FOR v_promo IN
      SELECT po.id
        FROM public.sale_order_purchase_shortage_effects e
        JOIN public.purchase_orders po ON po.id = e.purchase_order_id
       WHERE e.sale_order_id = p_sale_order_id
         AND e.effect_status = 'editable'
         AND e.supplier_id IS NOT NULL
         AND po.supplier_id = e.supplier_id
         AND po.idempotency_key = 'auto_pv:outbox:' || e.supplier_key || ':' || v_scope
         AND COALESCE(po.source_pv_ids, ARRAY[]::uuid[]) = ARRAY[p_sale_order_id]
         AND po.order_number <> ALL (ARRAY['OC-01313', 'OC-01314'])
         AND EXISTS (
           SELECT 1 FROM public.purchase_order_items poi
            WHERE poi.purchase_order_id = po.id
              AND COALESCE(poi.quantity, 0) > 0
         )
         AND public.pv_purchase_order_is_system_editable(po.id, false)
       ORDER BY po.created_at, po.id
       FOR UPDATE OF po
    LOOP
      UPDATE public.purchase_orders po
         SET status = 'approved',
             approval_status = 'dispensado',
             approved_at = now(),
             notes = concat_ws(
               E'\n',
               'OC de compra do pedido ' || v_order_number,
               NULLIF(btrim(regexp_replace(
                 COALESCE(po.notes, ''),
                 '^(Rascunho semanal por fornecedor[^\n]*|Sugestão versionada pela outbox[^\n]*)\n?',
                 ''
               )), '')
             ),
             updated_at = now()
       WHERE po.id = v_promo.id
         AND po.status IN ('draft', 'suggested');
      IF FOUND THEN
        v_promoted := v_promoted + 1;
      END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'skipped', false,
    'auto_approved_scope', v_auto,
    'promoted', v_promoted,
    'sale_order_status', v_status,
    'source_order_version', v_order_version,
    'purchase_scope', v_scope,
    'desired_supplier_groups', jsonb_array_length(v_desired_groups),
    'created', v_created,
    'updated', v_updated,
    'reused', v_reused,
    'cancelled', v_cancelled,
    'attention_required', v_attention,
    'blocked', v_blocked
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.process_sale_order_purchase_shortages(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_sale_order_purchase_shortages(uuid) TO service_role;

