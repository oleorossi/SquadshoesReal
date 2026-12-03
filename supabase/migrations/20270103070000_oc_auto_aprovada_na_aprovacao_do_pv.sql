-- oc_auto_aprovada_na_aprovacao_20270103070000
--
-- Incidente PV-00268 (03/12/2026): o PV foi aprovado às 05:47 e a outbox
-- gerou as compras às 05:49, mas como RASCUNHO semanal por fornecedor
-- (status draft / pendente_aprovacao, "Não é enviada sozinha"). A regra
-- vigente desde 29/11 (t196s1470, chave auto_purchase_orders_enabled = true)
-- é: na aprovação, OC automática JÁ APROVADA para todo material em falta;
-- itens sem fornecedor numa OC agrupada 'A definir'. O motor dessa regra
-- (apply_auto_purchase_orders) foi rodado uma vez à mão em 29/11 e nunca foi
-- ligado ao fluxo da aprovação — a outbox continuou no rascunho semanal.
--
-- 1) process_sale_order_purchase_shortages (outbox da aprovação/edição):
--    com auto_purchase_orders_enabled ligada e PV Aprovado/Em Produção
--    (fora PV-00249/251):
--      - a OC é do PRÓPRIO PV por fornecedor (chave auto_pv:outbox:<forn>:pv:<id>),
--        não mais semanal compartilhada; rascunho exclusivo do PV é
--        reaproveitado (re-chaveado), rascunho compartilhado perde só a parte
--        deste PV (a dos outros PVs é remontada);
--      - OC com fornecedor nasce approved / dispensado, observação
--        "OC de compra do pedido PV-xxxxx" (alçada, se houver, pelo trigger);
--      - 'A definir' continua rascunho agrupado;
--      - OC já aprovada pelo sistema que ainda cobre a falta é reaproveitada
--        sem alerta; falta maior que a OC aprovada vira alerta (como hoje).
--    Com a chave desligada, comportamento idêntico ao anterior.
--    Tiras artesanais continuam no motor de tiras (fora deste canal).
-- 2) move_sale_order_item: o destino rascunho que vira Aprovado (e a origem)
--    agora publicam evento na outbox, para a compra recalcular (caso PV-00265,
--    aprovado via "mover item" em 02/12 e sem nenhuma OC).
--
-- Não liga flags; não altera auto_motor_enabled nem
-- urgent_release_without_material. Sem tabela nova.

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
    -- OC própria do PV já aprovada pelo sistema: a falta sumiu porque a própria
    -- OC passou a cobrir. Fica como está, sem alerta.
    IF v_auto
       AND v_po.id IS NOT NULL
       AND v_po.idempotency_key = 'auto_pv:outbox:' || v_effect.supplier_key || ':' || v_scope
       AND v_po.status = 'approved'
       AND v_po.approval_status IN ('dispensado', 'aprovado') THEN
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

CREATE OR REPLACE FUNCTION public.move_sale_order_item(p_item_id uuid, p_target_sale_order_id uuid, p_expected_source_version bigint, p_expected_target_version bigint, p_reason text, p_idempotency_key text, p_options jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_opts jsonb := COALESCE(p_options, '{}'::jsonb);
  v_prev public.sale_order_item_moves%ROWTYPE;
  v_item public.sale_order_items%ROWTYPE;
  v_src public.sale_orders%ROWTYPE;
  v_tgt public.sale_orders%ROWTYPE;
  v_target_id uuid := p_target_sale_order_id;
  v_target_created boolean := false;
  v_preview jsonb;
  v_need text;
  v_missing text[] := '{}'::text[];
  v_ops uuid[];
  v_jobs uuid[];
  v_osi uuid[];
  v_os uuid[];
  v_res uuid[];
  v_moved jsonb := '{}'::jsonb;
  v_n integer;
  v_t text;
  v_os_id uuid;
  v_mixed text[] := '{}'::text[];
  v_absorb jsonb;
  v_src_before numeric;
  v_tgt_before numeric;
  v_src_after numeric;
  v_tgt_after numeric;
  v_tgt_status_before text;
  v_result jsonb;
  v_move_id uuid;
  v_first uuid;
  v_second uuid;
  v_new_item uuid;
  v_cols text;
  v_src_item_snapshot jsonb;
BEGIN
  -- pv_mover_item_20270101075100
  IF COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
     AND COALESCE(auth.role(), '') <> 'service_role'
     AND (NOT public.is_approved_user()
          OR NOT public.user_has_any_role(ARRAY['admin', 'gerente'])) THEN
    RAISE EXCEPTION 'Somente Admin ou Gerência pode mover item de um pedido para outro'
      USING ERRCODE = '42501';
  END IF;
  IF char_length(btrim(COALESCE(p_reason, ''))) < 5 THEN
    RAISE EXCEPTION 'Informe o motivo (pelo menos 5 letras)' USING ERRCODE = '22023';
  END IF;
  IF NULLIF(btrim(COALESCE(p_idempotency_key, '')), '') IS NULL OR length(p_idempotency_key) > 200 THEN
    RAISE EXCEPTION 'idempotency_key é obrigatório' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_prev FROM public.sale_order_item_moves WHERE idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF v_prev.sale_order_item_id <> p_item_id
       OR (p_target_sale_order_id IS NOT NULL AND v_prev.target_sale_order_id <> p_target_sale_order_id) THEN
      RAISE EXCEPTION 'Chave de idempotência já usada em outra movimentação' USING ERRCODE = '22023';
    END IF;
    RETURN v_prev.result || jsonb_build_object('replay', true);
  END IF;

  SELECT * INTO v_item FROM public.sale_order_items WHERE id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item não encontrado; recarregue o pedido' USING ERRCODE = '40001';
  END IF;

  PERFORM set_config('app.sale_order_command_internal', '1', true);
  PERFORM set_config('app.production_order_command_internal', '1', true);
  PERFORM set_config('app.sale_order_item_move', 'move:' || pg_current_xact_id()::text, true);

  -- Novo PV do mesmo cliente: nasce Rascunho com o cabeçalho da origem e
  -- segue o mesmo caminho de um destino rascunho.
  IF v_target_id IS NULL THEN
    IF NOT COALESCE((v_opts ->> 'novo_pv')::boolean, false) THEN
      RAISE EXCEPTION 'Escolha o pedido de destino ou confirme "novo pedido"' USING ERRCODE = '22023';
    END IF;
    v_preview := public.preview_move_sale_order_item(p_item_id, NULL, v_opts);
    IF jsonb_array_length(v_preview -> 'blockers') > 0 THEN
      RAISE EXCEPTION USING ERRCODE = 'PZ130',
        MESSAGE = (v_preview -> 'blockers' -> 0 ->> 'message'),
        DETAIL = (v_preview -> 'blockers')::text;
    END IF;
    INSERT INTO public.sale_orders (
      client_id, client_name, client_cnpj, client_contact, representative, representative_id,
      payment_condition, delivery_deadline, delivery_week, delivery_month, billing_week,
      packaging_mode, box_grouping, company_id, modalidade_frete, transport_company_id,
      nfe_required, own_delivery, brand, order_type, status, total, commission_value, notes
    )
    SELECT so.client_id, so.client_name, so.client_cnpj, so.client_contact, so.representative, so.representative_id,
           so.payment_condition, so.delivery_deadline, so.delivery_week, so.delivery_month, so.billing_week,
           so.packaging_mode, so.box_grouping, so.company_id, so.modalidade_frete, so.transport_company_id,
           so.nfe_required, so.own_delivery, so.brand, so.order_type, 'Rascunho', 0, 0,
           format('Criado ao mover %s do %s. Motivo: %s', v_preview ->> 'label', so.order_number, btrim(p_reason))
      FROM public.sale_orders so
     WHERE so.id = v_item.sale_order_id
    RETURNING id INTO v_target_id;
    v_target_created := true;
    v_opts := v_opts || jsonb_build_object('aprovar_destino', true);
  END IF;

  -- Trava os dois PVs sempre na mesma ordem (evita ciclo com outro mover)
  IF v_item.sale_order_id < v_target_id THEN
    v_first := v_item.sale_order_id; v_second := v_target_id;
  ELSE
    v_first := v_target_id; v_second := v_item.sale_order_id;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('promote_sale_order:' || v_first::text));
  PERFORM pg_advisory_xact_lock(hashtext('promote_sale_order:' || v_second::text));
  PERFORM 1 FROM public.sale_orders WHERE id = v_first FOR UPDATE;
  PERFORM 1 FROM public.sale_orders WHERE id = v_second FOR UPDATE;
  SELECT * INTO v_src FROM public.sale_orders WHERE id = v_item.sale_order_id;
  SELECT * INTO v_tgt FROM public.sale_orders WHERE id = v_target_id;

  IF p_expected_source_version IS NOT NULL AND v_src.order_version IS DISTINCT FROM p_expected_source_version THEN
    RAISE EXCEPTION 'O % mudou desde a prévia (versão % → %). Abra a prévia de novo.',
      v_src.order_number, p_expected_source_version, v_src.order_version USING ERRCODE = '40001';
  END IF;
  IF NOT v_target_created AND p_expected_target_version IS NOT NULL
     AND v_tgt.order_version IS DISTINCT FROM p_expected_target_version THEN
    RAISE EXCEPTION 'O % mudou desde a prévia (versão % → %). Abra a prévia de novo.',
      v_tgt.order_number, p_expected_target_version, v_tgt.order_version USING ERRCODE = '40001';
  END IF;

  v_preview := public.preview_move_sale_order_item(p_item_id, v_target_id, v_opts);
  IF jsonb_array_length(v_preview -> 'blockers') > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'PZ130',
      MESSAGE = (v_preview -> 'blockers' -> 0 ->> 'message'),
      DETAIL = (v_preview -> 'blockers')::text;
  END IF;
  FOR v_need IN SELECT jsonb_array_elements_text(v_preview -> 'required_confirmations') LOOP
    IF v_need = 'novo_pv' THEN CONTINUE; END IF;
    IF NOT COALESCE((v_opts ->> v_need)::boolean, false) THEN
      v_missing := v_missing || v_need;
    END IF;
  END LOOP;
  IF cardinality(v_missing) > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'PZ131',
      MESSAGE = 'Falta confirmar: ' || array_to_string(v_missing, ', ') || '. Nada foi alterado.',
      DETAIL = to_jsonb(v_missing)::text;
  END IF;

  v_src_before := COALESCE(v_src.total, 0);
  v_tgt_before := COALESCE(v_tgt.total, 0);
  v_tgt_status_before := v_tgt.status;

  -- O vínculo item→PV é imutável (capture_sale_order_item_material_variant_snapshot):
  -- a linha do destino é a linha igual sem OP que já existe lá (caso do
  -- rascunho copiado à mão) ou uma cópia nova; a produção passa para ela e a
  -- linha da origem, já sem nada ligado, sai do PV de origem.
  v_absorb := v_preview #> '{target,absorb_item}';
  IF v_absorb IS NOT NULL AND jsonb_typeof(v_absorb) = 'object' THEN
    v_new_item := (v_absorb ->> 'id')::uuid;
    PERFORM 1 FROM public.sale_order_items ti
     WHERE ti.id = v_new_item AND ti.sale_order_id = v_target_id
       AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.sale_order_item_id = ti.id)
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'A linha igual do destino mudou; abra a prévia de novo' USING ERRCODE = '40001';
    END IF;
    -- Vale o que está em produção (quantidade, grade, tiras, preço do item).
    PERFORM set_config('app.strap_source_rpc', '1', true);
    UPDATE public.sale_order_items ti
       SET quantity = v_item.quantity,
           grade = v_item.grade,
           fichas = v_item.fichas,
           unit_price = v_item.unit_price,
           strap_colors = v_item.strap_colors,
           strap_sourcing = v_item.strap_sourcing,
           selected_terceirizacao_ids = v_item.selected_terceirizacao_ids,
           terceirizacao_quantities = v_item.terceirizacao_quantities,
           outsourced_sectors = v_item.outsourced_sectors
     WHERE ti.id = v_new_item
       AND (ti.quantity, ti.grade, ti.fichas, ti.unit_price, ti.strap_colors, ti.strap_sourcing,
            ti.selected_terceirizacao_ids, ti.terceirizacao_quantities, ti.outsourced_sectors)
           IS DISTINCT FROM
           (v_item.quantity, v_item.grade, v_item.fichas, v_item.unit_price, v_item.strap_colors, v_item.strap_sourcing,
            v_item.selected_terceirizacao_ids, v_item.terceirizacao_quantities, v_item.outsourced_sectors);
    PERFORM set_config('app.strap_source_rpc', '', true);
  ELSE
    v_absorb := NULL;
    SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO v_cols
      FROM pg_attribute a
     WHERE a.attrelid = 'public.sale_order_items'::regclass
       AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
       AND a.attname NOT IN ('id', 'sale_order_id', 'created_at', 'updated_at',
                             'material_variant_commercial_snapshot');
    EXECUTE format(
      'INSERT INTO public.sale_order_items (sale_order_id, %1$s) SELECT $1, %1$s FROM public.sale_order_items WHERE id = $2 RETURNING id',
      v_cols) INTO v_new_item USING v_target_id, p_item_id;
  END IF;

  SELECT COALESCE(array_agg(o.id), '{}'::uuid[]) INTO v_ops
    FROM public.orders o WHERE o.sale_order_item_id = p_item_id;
  SELECT COALESCE(array_agg(j.id), '{}'::uuid[]) INTO v_jobs
    FROM public.cabedal_prep_jobs j WHERE j.sale_order_item_id = p_item_id;
  SELECT COALESCE(array_agg(soi.id), '{}'::uuid[]) INTO v_osi
    FROM public.service_order_items soi
   WHERE soi.sale_order_id = v_src.id
     AND (soi.atelier_job_id = ANY(v_jobs) OR soi.order_id = ANY(v_ops));
  SELECT COALESCE(array_agg(DISTINCT x.id), '{}'::uuid[]) INTO v_os
    FROM (
      SELECT soi.service_order_id AS id FROM public.service_order_items soi WHERE soi.id = ANY(v_osi)
      UNION SELECT j.service_order_id FROM public.cabedal_prep_jobs j
             WHERE j.id = ANY(v_jobs) AND j.service_order_id IS NOT NULL
      UNION SELECT so.id FROM public.service_orders so
             WHERE so.source_sale_order_item_id = p_item_id
                OR p_item_id = ANY(COALESCE(so.selected_sale_order_item_ids, '{}'::uuid[]))
                OR so.order_id = ANY(v_ops) OR so.related_order_id = ANY(v_ops)
    ) x WHERE x.id IS NOT NULL;
  SELECT COALESCE(array_agg(DISTINCT r.id), '{}'::uuid[]) INTO v_res
    FROM public.material_reservations r
   WHERE r.sale_order_id = v_src.id
     AND (r.order_id = ANY(v_ops)
          OR r.service_order_item_id = ANY(v_osi)
          OR r.id IN (SELECT d.reservation_id FROM public.cabedal_prep_stock_debits d
                       WHERE d.sale_order_item_id = p_item_id AND d.reservation_id IS NOT NULL));

  -- A linha absorvida (rascunho) só tem dados derivados; eles saem para dar
  -- lugar aos da produção. Qualquer outra coisa ligada a ela recusa o mover.
  IF v_absorb IS NOT NULL THEN
    FOREACH v_t IN ARRAY ARRAY['order_costs', 'technical_sheet_snapshots',
                               'production_motor_forecast', 'production_motor_state'] LOOP
      IF to_regclass('public.' || v_t) IS NOT NULL THEN
        EXECUTE format('DELETE FROM public.%I WHERE sale_order_item_id = $1', v_t) USING v_new_item;
      END IF;
    END LOOP;
    FOREACH v_t IN ARRAY ARRAY['cabedal_prep_demands', 'cabedal_prep_jobs', 'dublagem_demands',
                               'purchase_demand_contributions', 'sale_order_strap_demands'] LOOP
      EXECUTE format('SELECT count(*) FROM public.%I WHERE sale_order_item_id = $1', v_t) INTO v_n USING v_new_item;
      IF v_n > 0 THEN
        RAISE EXCEPTION USING ERRCODE = 'PZ130',
          MESSAGE = format('A linha do %s já tem %s em %s; não dá para juntar. Nada foi alterado.', v_tgt.order_number, v_n, v_t);
      END IF;
    END LOOP;
  END IF;

  -- A(s) OP(s)
  UPDATE public.orders SET sale_order_id = v_target_id, sale_order_item_id = v_new_item
   WHERE id = ANY(v_ops);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_moved := v_moved || jsonb_build_object('orders', v_n);

  -- Tudo que é do item (ateliê, demandas, custos, snapshots, tiras, compras)
  FOREACH v_t IN ARRAY ARRAY[
    'cabedal_prep_demands', 'cabedal_prep_jobs', 'cabedal_prep_stock_debits', 'dublagem_demands',
    'order_costs', 'production_motor_forecast', 'production_motor_state', 'production_wave_item_sources',
    'purchase_demand_contributions', 'sale_order_promotion_failures', 'sale_order_resync_snapshot_history',
    'sale_order_strap_demands', 'technical_sheet_snapshots'
  ] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns c
                WHERE c.table_schema = 'public' AND c.table_name = v_t AND c.column_name = 'sale_order_item_id')
       AND EXISTS (SELECT 1 FROM information_schema.columns c
                    WHERE c.table_schema = 'public' AND c.table_name = v_t AND c.column_name = 'sale_order_id') THEN
      EXECUTE format('UPDATE public.%I SET sale_order_id = $1, sale_order_item_id = $4 WHERE sale_order_item_id = $2 AND sale_order_id = $3', v_t)
        USING v_target_id, p_item_id, v_src.id, v_new_item;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n > 0 THEN v_moved := v_moved || jsonb_build_object(v_t, v_n); END IF;
    END IF;
  END LOOP;

  -- Tudo que é da(s) OP(s)
  FOREACH v_t IN ARRAY ARRAY[
    'cogs_entries', 'cost_variance_reports', 'finished_goods_receipts', 'goods_issues',
    'mrp_suggestions', 'stock_inbound_allocations', 'wip_ledger'
  ] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns c
                WHERE c.table_schema = 'public' AND c.table_name = v_t AND c.column_name = 'order_id')
       AND EXISTS (SELECT 1 FROM information_schema.columns c
                    WHERE c.table_schema = 'public' AND c.table_name = v_t AND c.column_name = 'sale_order_id') THEN
      EXECUTE format('UPDATE public.%I SET sale_order_id = $1 WHERE order_id = ANY($2) AND sale_order_id = $3', v_t)
        USING v_target_id, v_ops, v_src.id;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n > 0 THEN v_moved := v_moved || jsonb_build_object(v_t, v_n); END IF;
    END IF;
  END LOOP;

  UPDATE public.material_reservations SET sale_order_id = v_target_id
   WHERE id = ANY(v_res) AND sale_order_id = v_src.id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n > 0 THEN v_moved := v_moved || jsonb_build_object('material_reservations', v_n); END IF;

  UPDATE public.service_order_items SET sale_order_id = v_target_id
   WHERE id = ANY(v_osi) AND sale_order_id = v_src.id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n > 0 THEN v_moved := v_moved || jsonb_build_object('service_order_items', v_n); END IF;

  v_n := 0;
  FOREACH v_os_id IN ARRAY v_os LOOP
    IF EXISTS (SELECT 1 FROM public.service_order_items soi
                WHERE soi.service_order_id = v_os_id AND soi.sale_order_id = v_src.id) THEN
      -- OS mista: as linhas desta cor já foram; a OS fica ligada aos dois PVs.
      UPDATE public.service_orders so
         SET linked_sale_order_ids = ARRAY(
               SELECT DISTINCT x FROM unnest(COALESCE(so.linked_sale_order_ids, '{}'::uuid[]) || v_target_id) x),
             selected_sale_order_item_ids = ARRAY(
               SELECT DISTINCT x FROM unnest(array_replace(COALESCE(so.selected_sale_order_item_ids, '{}'::uuid[]), p_item_id, v_new_item)) x),
             source_sale_order_item_id = CASE WHEN so.source_sale_order_item_id = p_item_id THEN v_new_item ELSE so.source_sale_order_item_id END
       WHERE so.id = v_os_id;
      SELECT array_append(v_mixed, so.order_number) INTO v_mixed FROM public.service_orders so WHERE so.id = v_os_id;
    ELSE
      UPDATE public.service_orders so
         SET sale_order_id = CASE WHEN so.sale_order_id = v_src.id THEN v_target_id ELSE so.sale_order_id END,
             source_sale_order_id = CASE WHEN so.source_sale_order_id = v_src.id THEN v_target_id ELSE so.source_sale_order_id END,
             source_sale_order_item_id = CASE WHEN so.source_sale_order_item_id = p_item_id THEN v_new_item ELSE so.source_sale_order_item_id END,
             linked_sale_order_ids = ARRAY(
               SELECT DISTINCT x FROM unnest(array_replace(COALESCE(so.linked_sale_order_ids, '{}'::uuid[]), v_src.id, v_target_id)) x),
             selected_sale_order_item_ids = ARRAY(
               SELECT DISTINCT x FROM unnest(array_replace(COALESCE(so.selected_sale_order_item_ids, '{}'::uuid[]), p_item_id, v_new_item)) x)
       WHERE so.id = v_os_id;
    END IF;
    v_n := v_n + 1;
  END LOOP;
  IF v_n > 0 THEN v_moved := v_moved || jsonb_build_object('service_orders', v_n); END IF;

  -- A linha da origem ficou sem nada ligado: sai do PV de origem (a foto dela
  -- fica no histórico). Se algo ainda apontar para ela, a FK recusa e tudo volta.
  v_src_item_snapshot := to_jsonb(v_item);
  DELETE FROM public.sale_order_items WHERE id = p_item_id;
  v_moved := v_moved || jsonb_build_object('source_item_removed', 1, 'target_item_id', v_new_item);

  -- Destino rascunho (ou novo): passa ao status da origem, sem materializar nada
  IF v_tgt_status_before = 'Rascunho' AND v_src.status IN ('Aprovado', 'Em Produção') THEN
    UPDATE public.sale_orders SET status = v_src.status, updated_at = now() WHERE id = v_target_id;
  END IF;

  v_src_after := public.recalc_sale_order_total(v_src.id);
  v_tgt_after := public.recalc_sale_order_total(v_target_id);
  UPDATE public.sale_orders so
     SET commission_value = round(COALESCE(so.total, 0) * COALESCE(r.commission_pct, 0) / 100, 2),
         costs_dirty_at = now()
    FROM public.representatives r
   WHERE so.id IN (v_src.id, v_target_id) AND r.id = so.representative_id;
  UPDATE public.sale_orders SET costs_dirty_at = now()
   WHERE id IN (v_src.id, v_target_id) AND representative_id IS NULL;
  UPDATE public.sale_order_min_billing_cache SET dirty = true
   WHERE sale_order_id IN (v_src.id, v_target_id);

  SELECT * INTO v_tgt FROM public.sale_orders WHERE id = v_target_id;
  SELECT * INTO v_src FROM public.sale_orders WHERE id = v_src.id;

  v_result := jsonb_build_object(
    'ok', true,
    'item_id', p_item_id,
    'label', v_preview ->> 'label',
    'source', jsonb_build_object('id', v_src.id, 'order_number', v_src.order_number,
      'total_before', v_src_before, 'total_after', v_src_after, 'order_version', v_src.order_version),
    'target', jsonb_build_object('id', v_tgt.id, 'order_number', v_tgt.order_number,
      'created', v_target_created, 'status_before', v_tgt_status_before, 'status_after', v_tgt.status,
      'total_before', v_tgt_before, 'total_after', v_tgt_after, 'order_version', v_tgt.order_version),
    'moved_rows', v_moved,
    'mixed_service_orders', to_jsonb(v_mixed),
    'absorbed_target_item', v_absorb,
    'target_item_id', v_new_item
  );

  INSERT INTO public.sale_order_item_moves (
    idempotency_key, sale_order_item_id, source_sale_order_id, target_sale_order_id, target_created,
    target_status_before, target_status_after, item_rows, reason,
    source_total_before, source_total_after, target_total_before, target_total_after,
    moved_rows, preview, result
  ) VALUES (
    p_idempotency_key, p_item_id, v_src.id, v_target_id, v_target_created,
    v_tgt_status_before, v_tgt.status, jsonb_build_object('target_item', v_absorb, 'source_item', v_src_item_snapshot), btrim(p_reason),
    v_src_before, v_src_after, v_tgt_before, v_tgt_after,
    v_moved, v_preview, v_result
  ) RETURNING id INTO v_move_id;

  -- oc_auto_aprovada_na_aprovacao_20270103070000: a movimentação roda como
  -- comando interno (sem evento da outbox). Origem e destino mudaram de
  -- necessidade de material (e o destino rascunho pode ter virado Aprovado),
  -- então cada um publica um evento de invalidação técnica para a compra
  -- automática recalcular (sem isso o destino ficava sem OC — caso PV-00265).
  PERFORM set_config('app.sale_order_command_internal', '', true);
  UPDATE public.sale_orders
     SET costs_dirty_at = clock_timestamp()
   WHERE id IN (v_src.id, v_target_id);
  PERFORM set_config('app.sale_order_command_internal', '1', true);

  PERFORM set_config('app.sale_order_item_move', '', true);
  RETURN v_result || jsonb_build_object('move_id', v_move_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.move_sale_order_item(uuid, uuid, bigint, bigint, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.move_sale_order_item(uuid, uuid, bigint, bigint, text, text, jsonb) TO authenticated, service_role;
