-- ════════════════════════════════════════════════════════════════════════════
-- Ateliê: estoque e compras corretos no kit (teste E2E de 01/12, aprovado pelo
-- Leonardo). Nada de dado é alterado aqui; só funções.
--
-- 1) OC do kit Ateliê só com material de item COMPLEXO.
--    Antes: no modo "referência complexa sem itens marcados" (legacy) a lista
--    de material do kit pegava a ficha de TODOS os itens do PV, inclusive os de
--    cabedal simples. No teste, o EC02 (simples) gerou "OC Ateliê (kit)" de
--    NAPA ROOTS PRETO (cabedal dele) e de NAPA SOFT PRETO (forração dele), que
--    deveriam ir pela OC semanal normal. Agora: só itens de referência complexa
--    e, em qualquer modo, a quantidade comprada no kit tem teto no consumo do
--    próprio item complexo (o resto do PV segue a compra normal).
-- 2) Data de compra no passado: "comprar até" e "chegar até" nunca ficam antes
--    de hoje (a OC já sai marcada como urgente pela janela de urgência).
-- 3) Cobertura fantasma de OC: OC automática em rascunho/sugerida (nunca
--    aprovada) que só atende PV já faturado/finalizado/cancelado/excluído não
--    conta mais como "a caminho". Era isso que zerava a falta de COLA PVC e
--    COLA FORTE (OC-01049, OC-01171, OC-01180 sugeridas desde set/out para PVs
--    já faturados) e impedia a OC.
-- 4) Envio com ressalva sem entrada fictícia de estoque.
--    Antes (20270101066200): a ressalva dava ENTRADA automática da falta (sem
--    nota) e baixa na mesma hora. Agora: a ressalva só autoriza o envio; a falta
--    fica registrada no débito do lote (pending_qty) e é baixada quando a nota
--    de entrada chegar (apply_atelier_inbound), como em 20270101066000.
--    Componentes da liberação com falta também ficam pendentes (não travam o
--    envio com ressalva) e entram na mesma quitação pela entrada.
-- 5) Kit do prestador (ex.: REBITE do Aviamento): o material que vai junto na
--    OS agora sai do estoque (movimento 'out' ligado ao lote, consome o
--    empenho do PV). Sem estoque, o envio pede ressalva como o kit do corte; com
--    ressalva a falta fica pendente (setor kit_prestador) e é baixada na entrada.
--    Antes: só registrava "kit em poder do prestador", sem baixa, com estoque 0.
--    Não existe trava entre Aviamento e Costura: em alguns cabedais o
--    aviamento vem antes da costura.
-- ════════════════════════════════════════════════════════════════════════════


-- ─── 1. Material do kit: só itens complexos ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.cabedal_prep_material_product_ids_legacy(p_sale_order_id uuid, p_only_unmarked boolean DEFAULT false)
 RETURNS TABLE(product_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH items AS (
    SELECT soi.id, soi.reference_id, soi.color FROM public.sale_order_items soi
     WHERE soi.sale_order_id = p_sale_order_id AND soi.reference_id IS NOT NULL
       AND soi.production_excluded_at IS NULL
       -- atelie_kit_estoque_e_oc: só item de cabedal COMPLEXO entra no kit.
       AND public.atelier_reference_kit_mode(soi.reference_id) IS NOT NULL
       AND (NOT p_only_unmarked OR NOT public.atelier_reference_has_item_marks(soi.reference_id))
  ),
  sheets AS (SELECT ts.* FROM public.technical_sheets ts WHERE ts.id IN (SELECT reference_id FROM items)),
  from_upper AS (
    SELECT DISTINCT ts.upper_material_product_id AS product_id FROM sheets ts WHERE ts.upper_material_product_id IS NOT NULL
    UNION
    SELECT DISTINCT p.id FROM sheets ts JOIN public.products p ON p.group_id = ts.upper_material_group_id
     WHERE ts.upper_material_group_id IS NOT NULL AND COALESCE(p.active, true)
  ),
  from_accessories AS (
    SELECT DISTINCT (acc ->> 'product_id')::uuid AS product_id FROM sheets ts
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(ts.components_accessories) = 'array' THEN ts.components_accessories ELSE '[]'::jsonb END
    ) acc WHERE NULLIF(acc ->> 'product_id', '') IS NOT NULL
  ),
  from_bom AS (
    SELECT DISTINCT sm.product_id FROM public.sheet_materials sm
     WHERE sm.sheet_id IN (SELECT id FROM sheets) AND sm.product_id IS NOT NULL
  )
  SELECT product_id FROM from_upper WHERE product_id IS NOT NULL
  UNION SELECT product_id FROM from_accessories WHERE product_id IS NOT NULL
  UNION SELECT product_id FROM from_bom WHERE product_id IS NOT NULL;
$function$
;

-- ─── 1b/2. OC do kit: teto no item complexo e datas a partir de hoje ────────
CREATE OR REPLACE FUNCTION public.process_cabedal_prep_purchase_shortages_po(p_sale_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_status text;
  v_mat record;
  v_supplier_id uuid;
  v_supplier_name text;
  v_idem text;
  v_po_id uuid;
  v_created int := 0;
  v_reused int := 0;
  v_skipped int := 0;
  v_cabedal_ids uuid[];
  v_by_supplier jsonb := '{}'::jsonb;
  v_key text;
  v_items jsonb;
  v_entry jsonb;
  v_total numeric;
  v_ready date;
  v_promised date;
  v_buy date;
  v_pipeline int;
  v_lead int;
  v_product_ids uuid[];
  v_timing record;
  v_send date;
  v_urgent boolean := false;
  v_window int;
  v_expedite boolean := false;
  v_caps jsonb := '{}'::jsonb;
  v_qty numeric;
BEGIN
  SELECT MIN(d.ready_date)
    INTO v_ready
    FROM public.cabedal_prep_demands d
   WHERE d.sale_order_id = p_sale_order_id
     AND d.status IN ('open', 'planned', 'stale')
     AND d.ready_date IS NOT NULL;

  SELECT so.status INTO v_status
    FROM public.sale_orders so
   WHERE so.id = p_sale_order_id AND so.deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('skipped', true, 'reason', 'sale_order_not_found');
  END IF;
  IF v_status NOT IN ('Aprovado', 'Em Produção') THEN
    RETURN jsonb_build_object('skipped', true, 'reason', 'status_not_aprovado');
  END IF;

  SELECT COALESCE(array_agg(DISTINCT c.product_id), ARRAY[]::uuid[])
    INTO v_cabedal_ids
    FROM public.cabedal_prep_material_product_ids(p_sale_order_id) c;

  -- atelie_kit_estoque_e_oc: teto = consumo dos itens COMPLEXOS do PV (modo
  -- items = só os itens marcados; modo legacy = ficha inteira do item complexo).
  -- A falta do mesmo produto em item simples fica para a compra normal do PV.
  SELECT COALESCE(jsonb_object_agg(k.product_id::text, k.req), '{}'::jsonb)
    INTO v_caps
    FROM (
      SELECT kl.product_id, SUM(kl.required) AS req
        FROM public.atelier_pv_kit_lines(p_sale_order_id) kl
       GROUP BY kl.product_id
    ) k;

  IF coalesce(array_length(v_cabedal_ids, 1), 0) = 0 THEN
    RETURN jsonb_build_object('ok', true, 'created', 0, 'reason', 'no_cabedal_products');
  END IF;

  FOR v_mat IN
    SELECT need.*
      FROM public.compute_materials_per_pv(ARRAY[p_sale_order_id]) need
     WHERE COALESCE(need.shortage, 0) > 0
       AND need.material_id = ANY (v_cabedal_ids)
       AND NOT COALESCE(need.is_artisanal, false)
       AND COALESCE(need.last_unit_price, 0) > 0
  LOOP
    v_qty := v_mat.shortage;
    IF v_caps ? v_mat.material_id::text THEN
      v_qty := LEAST(v_qty, GREATEST((v_caps ->> v_mat.material_id::text)::numeric, 0));
    ELSE
      -- Produto sem consumo em item complexo não entra na OC do kit.
      v_qty := 0;
    END IF;
    IF COALESCE(v_qty, 0) <= 0 THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;
    v_key := CASE
      WHEN v_mat.supplier_id IS NULL THEN 'none'
      ELSE 'supplier:' || v_mat.supplier_id::text
    END;
    v_entry := jsonb_build_object(
      'product_id', v_mat.material_id,
      'product_name', v_mat.product_name,
      'quantity', v_qty,
      'unit_price', v_mat.last_unit_price,
      'unit', COALESCE(NULLIF(btrim(v_mat.unit), ''), 'un'),
      'color', NULLIF(v_mat.color, ''),
      'current_stock', COALESCE(v_mat.stock_qty, 0)
    );
    IF v_by_supplier ? v_key THEN
      v_by_supplier := jsonb_set(
        v_by_supplier,
        ARRAY[v_key, 'items'],
        (v_by_supplier -> v_key -> 'items') || jsonb_build_array(v_entry)
      );
    ELSE
      v_by_supplier := v_by_supplier || jsonb_build_object(
        v_key,
        jsonb_build_object(
          'supplier_id', v_mat.supplier_id,
          'supplier_name', COALESCE(NULLIF(btrim(v_mat.supplier_name), ''), 'A definir'),
          'items', jsonb_build_array(v_entry)
        )
      );
    END IF;
  END LOOP;

  FOR v_key, v_entry IN SELECT * FROM jsonb_each(v_by_supplier)
  LOOP
    v_supplier_id := NULLIF(v_entry ->> 'supplier_id', '')::uuid;
    v_supplier_name := v_entry ->> 'supplier_name';
    v_items := v_entry -> 'items';
    v_idem := 'cabedal_prep:outbox:' || COALESCE(v_supplier_id::text, 'none') || ':' || p_sale_order_id::text;

    SELECT COALESCE(array_agg(DISTINCT (i ->> 'product_id')::uuid), ARRAY[]::uuid[])
      INTO v_product_ids
      FROM jsonb_array_elements(v_items) i
     WHERE NULLIF(i ->> 'product_id', '') IS NOT NULL;

    SELECT t.*
      INTO v_timing
      FROM public.atelier_oc_dates_from_ready(v_ready, v_product_ids) t
     LIMIT 1;

    v_promised := v_timing.promised_date;
    v_buy := v_timing.purchase_by_date;
    v_pipeline := v_timing.pipeline_days;
    v_lead := v_timing.lead_days;

    -- motor_compras_20270101054900: o kit tem de CHEGAR até o envio ao
    -- prestador (envio = pronto − prazo do prestador); comprar = chegar − lead.
    SELECT MIN(j.target_start) INTO v_send
      FROM public.cabedal_prep_jobs j
     WHERE j.sale_order_id = p_sale_order_id
       AND j.pipeline_status = 'awaiting_cut'
       AND j.target_start IS NOT NULL;
    IF v_send IS NOT NULL THEN
      v_lead := COALESCE(v_lead, public.motor_default_oc_lead_days());
      v_promised := v_send;
      v_buy := v_send - GREATEST(v_lead, 0);
    END IF;
    -- atelie_kit_estoque_e_oc: nunca "comprar até"/"chegar até" no passado.
    IF v_buy IS NOT NULL AND v_buy < public.br_today() THEN
      v_buy := public.br_today();
    END IF;
    IF v_promised IS NOT NULL AND v_promised < COALESCE(v_buy, public.br_today()) THEN
      v_promised := COALESCE(v_buy, public.br_today());
    END IF;
    SELECT (lower(btrim(COALESCE(so.order_type, ''))) = 'urgente') INTO v_urgent
      FROM public.sale_orders so WHERE so.id = p_sale_order_id;
    SELECT COALESCE(s.oc_urgency_window_business_days, 2) INTO v_window
      FROM public.atelier_settings s WHERE s.id = 1;
    v_expedite := COALESCE(v_urgent, false)
      OR (v_buy IS NOT NULL AND v_buy <= public.add_business_days(public.br_today(), COALESCE(v_window, 2)));

    SELECT po.id INTO v_po_id
      FROM public.purchase_orders po
     WHERE po.idempotency_key = v_idem
     LIMIT 1;

    IF v_po_id IS NOT NULL THEN
      IF v_buy IS NOT NULL OR v_promised IS NOT NULL THEN
        UPDATE public.purchase_orders po
           SET purchase_by_date = CASE
                 WHEN v_buy IS NULL THEN po.purchase_by_date
                 WHEN po.purchase_by_date IS NULL THEN v_buy
                 ELSE LEAST(po.purchase_by_date, v_buy)
               END,
               promised_date = CASE
                 WHEN v_promised IS NULL THEN po.promised_date
                 WHEN po.promised_date IS NULL THEN v_promised
                 ELSE LEAST(po.promised_date, v_promised)
               END,
               eta_days = COALESCE(v_lead, po.eta_days),
               sector_need_date = CASE
                 WHEN v_send IS NULL THEN po.sector_need_date
                 WHEN po.sector_need_date IS NULL THEN v_send
                 ELSE LEAST(po.sector_need_date, v_send)
               END,
               expedite = COALESCE(po.expedite, false) OR v_expedite,
               notes = CASE
                 WHEN po.notes LIKE 'OC Ateliê (kit)%' OR po.notes LIKE 'OC preparação de cabedal%'
                 THEN 'OC Ateliê (kit) · pronto ' || COALESCE(v_ready::text, '?')
                      || ' · chegar ' || COALESCE(v_promised::text, '?')
                      || ' · comprar até ' || COALESCE(v_buy::text, '?')
                      || ' · PV ' || p_sale_order_id::text
                 ELSE po.notes
               END,
               updated_at = now()
         WHERE po.id = v_po_id
           AND (
             (v_buy IS NOT NULL AND (po.purchase_by_date IS NULL OR po.purchase_by_date > v_buy))
             OR (v_promised IS NOT NULL AND (po.promised_date IS NULL OR po.promised_date > v_promised))
           );
      END IF;
      v_reused := v_reused + 1;
      CONTINUE;
    END IF;

    SELECT COALESCE(SUM((i ->> 'quantity')::numeric * (i ->> 'unit_price')::numeric), 0)
      INTO v_total
      FROM jsonb_array_elements(v_items) i;

    INSERT INTO public.purchase_orders(
      supplier_id, supplier_name, notes, total_value, auto_generated,
      status, approval_status, source_type, source_pv_ids,
      linked_sale_order_ids, idempotency_key,
      purchase_by_date, promised_date, eta_days,
      sector_need_date, expedite
    ) VALUES (
      v_supplier_id,
      v_supplier_name,
      'OC Ateliê (kit) · pronto ' || COALESCE(v_ready::text, '?')
        || ' · chegar ' || COALESCE(v_promised::text, '?')
        || ' · comprar até ' || COALESCE(v_buy::text, '?')
        || ' · PV ' || p_sale_order_id::text,
      v_total,
      true,
      CASE WHEN v_supplier_id IS NULL THEN 'draft' ELSE 'suggested' END,
      'pendente_aprovacao',
      'cabedal_prep',
      ARRAY[p_sale_order_id],
      ARRAY[p_sale_order_id],
      v_idem,
      v_buy,
      v_promised,
      v_lead,
      v_send,
      v_expedite
    ) RETURNING id INTO v_po_id;

    INSERT INTO public.purchase_order_items (
      purchase_order_id, product_id, quantity, suggested_quantity,
      unit_price, unit, current_stock, color
    )
    SELECT
      v_po_id,
      (i ->> 'product_id')::uuid,
      (i ->> 'quantity')::numeric,
      (i ->> 'quantity')::numeric,
      (i ->> 'unit_price')::numeric,
      COALESCE(i ->> 'unit', 'un'),
      COALESCE((i ->> 'current_stock')::numeric, 0),
      i ->> 'color'
    FROM jsonb_array_elements(v_items) i;

    v_created := v_created + 1;
  END LOOP;

  -- Rascunho já nasce priorizado (topo/destaque na lista de OCs)
  BEGIN
    PERFORM public.refresh_purchase_order_motor_priority();
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[cabedal_prep_po] prioridade de OC não atualizada: %', SQLERRM;
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'created', v_created,
    'reused', v_reused,
    'skipped', v_skipped,
    'ready_date', v_ready,
    'pipeline_days', (
      SELECT t.pipeline_days FROM public.atelier_oc_dates_from_ready(v_ready, NULL) t LIMIT 1
    )
  );
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object(
    'ok', false,
    'error', SQLERRM
  );
END;
$function$
;

-- ─── 3. Cobertura de OC: sem rascunho órfão ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.purchase_order_is_orphan_auto_draft(p_purchase_order_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.purchase_orders po
     WHERE po.id = p_purchase_order_id
       AND COALESCE(po.auto_generated, false)
       AND lower(COALESCE(po.status, '')) IN ('draft', 'suggested')
       AND cardinality(COALESCE(po.linked_sale_order_ids, po.source_pv_ids, ARRAY[]::uuid[])) > 0
       AND NOT EXISTS (
         SELECT 1
           FROM unnest(COALESCE(po.linked_sale_order_ids, po.source_pv_ids, ARRAY[]::uuid[])) x(so_id)
           JOIN public.sale_orders so ON so.id = x.so_id
          WHERE so.deleted_at IS NULL
            AND so.status IN ('Rascunho', 'Aguardando Aprovação', 'Aprovado', 'Em Produção')
       )
  );
$function$;

REVOKE ALL ON FUNCTION public.purchase_order_is_orphan_auto_draft(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.purchase_order_is_orphan_auto_draft(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.purchase_order_is_orphan_auto_draft(uuid) IS
  'OC automática em rascunho/sugerida (nunca aprovada) cujos PVs já encerraram. Não cobre falta de outro PV.';

CREATE OR REPLACE FUNCTION public.compute_per_pv_purchase_needs(p_pv_ids uuid[])
 RETURNS TABLE(material_id uuid, product_name text, unit text, color text, needed_qty numeric, stock_qty numeric, shortage numeric, supplier_id uuid, supplier_name text, last_unit_price numeric, is_artisanal boolean, grade jsonb, color_mismatch boolean, conversion_warning text, shortage_grade jsonb, open_purchase_warning text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
  WITH scope AS (
    SELECT COALESCE(array_agg(DISTINCT id), ARRAY[]::uuid[]) AS ids
      FROM (
        SELECT so.id
          FROM public.sale_orders so
         WHERE so.deleted_at IS NULL
           AND so.status IN ('Aprovado', 'Em Produção')
        UNION
        SELECT unnest(COALESCE(p_pv_ids, ARRAY[]::uuid[]))
      ) ids
  ),
  lines AS (
    SELECT l.*,
           public.resolve_billing_week_for_order(l.sale_order_id) AS billing_week,
           so.created_at AS sale_order_created_at
      FROM public.compute_allocated_per_pv_purchase_need_lines(
             (SELECT ids FROM scope),
             NULL
           ) l
      JOIN public.sale_orders so ON so.id = l.sale_order_id
  ),
  cover AS (
    SELECT poi.product_id,
           sum(greatest(
             0,
             COALESCE(poi.quantity, 0) - COALESCE(poi.received_quantity, 0)
           )) AS open_qty
      FROM public.purchase_order_items poi
      JOIN public.purchase_orders po ON po.id = poi.purchase_order_id
     WHERE poi.product_id IS NOT NULL
       AND lower(COALESCE(po.status, '')) NOT IN (
             'cancelled', 'canceled', 'cancelada',
             'received', 'recebida', 'receiving'
           )
       AND NOT (
         COALESCE(po.auto_generated, false)
         AND po.source_type = 'per_pv'
         AND lower(COALESCE(po.status, '')) IN ('draft', 'suggested')
       )
       -- atelie_kit_estoque_e_oc: OC automática nunca aprovada que só atende PV
       -- encerrado (faturado/finalizado/cancelado/excluído) não é "a caminho".
       AND NOT public.purchase_order_is_orphan_auto_draft(po.id)
       -- Napa da aba Tiras vai para o prestador. Não cobre a falta da fábrica.
       AND NOT EXISTS (
         SELECT 1
           FROM public.strap_atelier_jobs j
          WHERE j.purchase_order_id = po.id
       )
     GROUP BY poi.product_id
  ),
  ordered AS (
    SELECT l.*,
           COALESCE(sum(GREATEST(l.shortage, 0)) OVER (
             PARTITION BY l.material_id
             ORDER BY l.billing_week NULLS LAST,
                      l.sale_order_created_at,
                      l.sale_order_id,
                      COALESCE(l.color, '')
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
           ), 0) AS prior_shortage
      FROM lines l
  ),
  netted AS (
    SELECT o.*,
           public.sale_order_purchase_allocated_shortage(
             o.shortage,
             COALESCE(c.open_qty, 0),
             o.prior_shortage
           ) AS net_shortage,
           COALESCE(o.supplier_id, p.preferred_supplier_id) AS resolved_supplier_id,
           COALESCE(pref.name, o.supplier_name) AS resolved_supplier_name
      FROM ordered o
      LEFT JOIN cover c ON c.product_id = o.material_id
      LEFT JOIN public.products p ON p.id = o.material_id
      LEFT JOIN public.suppliers pref
        ON pref.id = COALESCE(o.supplier_id, p.preferred_supplier_id)
  ),
  target AS (
    SELECT n.*,
           CASE
             WHEN n.shortage > 0
              AND n.net_shortage < n.shortage
              AND jsonb_typeof(n.shortage_grade) = 'object'
             THEN (
               SELECT COALESCE(jsonb_object_agg(
                        e.key,
                        round((e.value #>> '{}')::numeric * n.net_shortage / n.shortage, 4)
                        ORDER BY e.key
                      ), '{}'::jsonb)
                 FROM jsonb_each(n.shortage_grade) e(key, value)
                WHERE left(e.key, 1) <> '_'
                  AND jsonb_typeof(e.value) = 'number'
                  AND round((e.value #>> '{}')::numeric * n.net_shortage / n.shortage, 4) > 0
             )
             ELSE n.shortage_grade
           END AS net_shortage_grade
      FROM netted n
     WHERE n.sale_order_id = ANY(COALESCE(p_pv_ids, ARRAY[]::uuid[]))
  ),
  grouped AS (
    SELECT t.material_id,
           max(t.product_name) AS product_name,
           max(t.unit) AS unit,
           t.color,
           sum(t.needed_qty) AS needed_qty,
           sum(GREATEST(0, t.needed_qty - t.net_shortage)) AS stock_qty,
           sum(t.net_shortage) AS shortage,
           max(t.resolved_supplier_id::text)::uuid AS supplier_id,
           max(t.resolved_supplier_name) AS supplier_name,
           max(t.last_unit_price) AS last_unit_price,
           bool_or(t.is_artisanal) AS is_artisanal,
           bool_or(t.color_mismatch) AS color_mismatch,
           max(t.conversion_warning) AS conversion_warning,
           max(t.open_purchase_warning) AS open_purchase_warning
      FROM target t
     GROUP BY t.material_id, t.color
  ),
  demand_grade_values AS (
    SELECT t.material_id,
           t.color,
           ge.key,
           sum((ge.value #>> '{}')::numeric) AS quantity
      FROM target t
      CROSS JOIN LATERAL jsonb_each(
        CASE WHEN jsonb_typeof(t.grade) = 'object' THEN t.grade ELSE '{}'::jsonb END
      ) ge(key, value)
     WHERE left(ge.key, 1) <> '_'
       AND jsonb_typeof(ge.value) = 'number'
     GROUP BY t.material_id, t.color, ge.key
  ),
  demand_grades AS (
    SELECT d.material_id,
           d.color,
           jsonb_object_agg(d.key, d.quantity ORDER BY d.key) AS grade
      FROM demand_grade_values d
     WHERE d.quantity > 0
     GROUP BY d.material_id, d.color
  ),
  shortage_grades AS (
    SELECT s.material_id,
           s.color,
           jsonb_object_agg(s.key, s.quantity ORDER BY s.key) AS shortage_grade
      FROM (
        SELECT t.material_id,
               t.color,
               e.key,
               sum((e.value #>> '{}')::numeric) AS quantity
          FROM target t
          CROSS JOIN LATERAL jsonb_each(
            CASE WHEN jsonb_typeof(t.net_shortage_grade) = 'object'
                 THEN t.net_shortage_grade ELSE '{}'::jsonb END
          ) e(key, value)
         WHERE left(e.key, 1) <> '_'
           AND jsonb_typeof(e.value) = 'number'
         GROUP BY t.material_id, t.color, e.key
      ) s
     WHERE s.quantity > 0
     GROUP BY s.material_id, s.color
  )
  SELECT g.material_id,
         g.product_name,
         g.unit,
         g.color,
         g.needed_qty,
         g.stock_qty,
         g.shortage,
         g.supplier_id,
         g.supplier_name,
         g.last_unit_price,
         g.is_artisanal,
         dg.grade,
         g.color_mismatch,
         g.conversion_warning,
         sg.shortage_grade,
         g.open_purchase_warning
    FROM grouped g
    LEFT JOIN demand_grades dg
      ON dg.material_id = g.material_id
     AND dg.color IS NOT DISTINCT FROM g.color
    LEFT JOIN shortage_grades sg
      ON sg.material_id = g.material_id
     AND sg.color IS NOT DISTINCT FROM g.color
   ORDER BY g.supplier_name NULLS LAST, g.product_name, COALESCE(g.color, '');
$function$;
-- ─── 4. Ressalva sem entrada fictícia ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.atelier_confirm_open_kit_send(p_lot_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_lot public.atelier_lots%ROWTYPE;
  v_msg text;
  v_closed boolean;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Usuário não aprovado' USING ERRCODE = '42501';
  END IF;
  IF p_lot_id IS NULL THEN
    RAISE EXCEPTION 'Informe o lote' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_lot FROM public.atelier_lots WHERE id = p_lot_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lote do Ateliê não encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_lot.status IS DISTINCT FROM 'cut' THEN
    RAISE EXCEPTION 'Lote % precisa estar cortado para autorizar o envio com ressalva', v_lot.lot_number
      USING ERRCODE = '22023';
  END IF;

  v_closed := public.atelier_lot_kit_is_closed(p_lot_id);
  IF v_closed THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already_closed', true,
      'lot_number', v_lot.lot_number,
      'kit_closed', true,
      'settled', jsonb_build_object('entries', 0, 'exits', 0)
    );
  END IF;

  -- atelie_kit_estoque_e_oc: a ressalva NÃO mexe no estoque. A falta continua
  -- no débito do lote (pending_qty) e é baixada quando a nota de entrada
  -- chegar (apply_atelier_inbound).
  v_msg := public.atelier_kit_pending_message(p_lot_id);

  UPDATE public.atelier_lots
     SET open_kit_send_at = COALESCE(open_kit_send_at, now()),
         open_kit_send_by = COALESCE(open_kit_send_by, auth.uid()),
         open_kit_send_note = v_msg,
         updated_at = now()
   WHERE id = p_lot_id;

  RETURN jsonb_build_object(
    'ok', true,
    'already_closed', false,
    'lot_number', v_lot.lot_number,
    'kit_closed', false,
    'note', v_msg,
    'settled', jsonb_build_object('entries', 0, 'exits', 0),
    'confirmed_at', (SELECT open_kit_send_at FROM public.atelier_lots WHERE id = p_lot_id)
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.atelier_confirm_open_kit_send(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atelier_confirm_open_kit_send(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.atelier_confirm_open_kit_send(uuid) IS
  'Autoriza o envio do lote com kit pendente. Não dá entrada nem baixa: a falta fica no débito do lote e é baixada na entrada da nota.';

COMMENT ON FUNCTION public.atelier_settle_open_kit_shortages(uuid) IS
  'DESATIVADA (20270101074500): dava entrada fictícia da falta na ressalva. Não é mais chamada.';

CREATE OR REPLACE FUNCTION public.atelier_kit_send_block_message(p_lot_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
  SELECT 'O kit ainda não fechou: '
    || public.atelier_kit_pending_message(p_lot_id)
    || '. Confirme o envio com ressalva na tela: a falta fica registrada no lote e é baixada do estoque quando a nota de entrada chegar. Nada entra no estoque sem nota.';
$fn$;

REVOKE ALL ON FUNCTION public.atelier_kit_send_block_message(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atelier_kit_send_block_message(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.atelier_confirm_lot_release(p_lot_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_lot public.atelier_lots%ROWTYPE;
  v_line record;
  v_prev numeric;
  v_debit numeric;
  v_mov uuid;
  v_res_id uuid;
  v_lines int := 0;
  v_pending int := 0;
  v_skipped int := 0;
  v_gate text;
  v_already boolean;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Usuário não aprovado' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('atelier-release:' || p_lot_id::text, 0));

  SELECT * INTO v_lot FROM public.atelier_lots WHERE id = p_lot_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lote do Ateliê não encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_lot.status <> 'cut' THEN
    RAISE EXCEPTION 'Lote % precisa estar cortado', v_lot.lot_number USING ERRCODE = '22023';
  END IF;

  v_gate := public.atelier_refresh_lot_kit_gate(p_lot_id);
  -- atelie_kit_estoque_e_oc: com a ressalva confirmada no lote, a liberação
  -- baixa o que tem e deixa o resto pendente (quitado na entrada da nota).
  IF v_gate = 'awaiting_components' AND v_lot.open_kit_send_at IS NULL THEN
    RAISE EXCEPTION 'Ainda falta estoque de componentes/tiras no lote %', v_lot.lot_number
      USING ERRCODE = '22023';
  END IF;

  FOR v_line IN
    SELECT * FROM public.atelier_lot_release_lines(p_lot_id)
  LOOP
    -- Idempotência: débito liberacao_atelier deste lote+item+produto já existe.
    -- Ignora ANTES de alterar o estoque. Segunda chamada (envio ou entrada) não duplica.
    SELECT EXISTS (
      SELECT 1
        FROM public.cabedal_prep_stock_debits s
       WHERE s.lot_id = p_lot_id
         AND s.sale_order_item_id = v_line.sale_order_item_id
         AND s.product_id = v_line.product_id
         AND s.sector = 'liberacao_atelier'
       FOR UPDATE
    ) INTO v_already;
    IF v_already THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    SELECT quantity INTO v_prev FROM public.products WHERE id = v_line.product_id FOR UPDATE;
    v_debit := LEAST(GREATEST(COALESCE(v_prev, 0), 0), v_line.required);
    v_mov := NULL;

    IF v_debit > 0 THEN
      UPDATE public.products
         SET quantity = quantity - v_debit,
             current_stock = quantity - v_debit,
             updated_at = now()
       WHERE id = v_line.product_id;

      INSERT INTO public.stock_movements (
        product_id, order_id, lot_id, atelier_lot_id, movement_type, quantity,
        previous_stock, new_stock, description, movement_reason
      ) VALUES (
        v_line.product_id, NULL, NULL, p_lot_id, 'out', v_debit,
        v_prev, v_prev - v_debit,
        'Ateliê · liberação ' || v_lot.lot_number || ' · ' || v_line.component,
        'consumo_op'
      )
      RETURNING id INTO v_mov;

      SELECT mr.id INTO v_res_id
        FROM public.material_reservations mr
       WHERE mr.sale_order_id = v_line.sale_order_id
         AND mr.product_id = v_line.product_id
         AND mr.status IN ('reserved', 'partially_consumed')
         AND COALESCE(mr.metadata ->> 'kind', '') IN ('pv_commitment', 'atelier_prep')
       ORDER BY mr.created_at
       LIMIT 1
       FOR UPDATE;

      IF v_res_id IS NOT NULL THEN
        UPDATE public.material_reservations
           SET quantity_consumed = COALESCE(quantity_consumed, 0) + v_debit,
               quantity_reserved = GREATEST(quantity_reserved, COALESCE(quantity_consumed, 0) + v_debit),
               status = CASE
                 WHEN GREATEST(quantity_reserved, COALESCE(quantity_consumed, 0) + v_debit)
                      <= COALESCE(quantity_consumed, 0) + v_debit
                   THEN 'consumed'
                 ELSE 'partially_consumed'
               END,
               consumed_at = now(),
               metadata = COALESCE(metadata, '{}'::jsonb)
                 || jsonb_build_object('atelier_consumed', true),
               updated_at = now()
         WHERE id = v_res_id;
      END IF;
    ELSE
      v_res_id := NULL;
    END IF;

    INSERT INTO public.cabedal_prep_stock_debits (
      sale_order_id, sale_order_item_id, product_id, quantity,
      required_qty, pending_qty, component,
      stock_movement_id, sector, lot_id, reservation_id
    )
    SELECT
      v_line.sale_order_id, v_line.sale_order_item_id, v_line.product_id, v_debit,
      v_line.required, GREATEST(v_line.required - v_debit, 0), v_line.component,
      v_mov, 'liberacao_atelier', p_lot_id, v_res_id
     WHERE NOT EXISTS (
       SELECT 1
         FROM public.cabedal_prep_stock_debits s
        WHERE s.lot_id = p_lot_id
          AND s.sale_order_item_id = v_line.sale_order_item_id
          AND s.product_id = v_line.product_id
          AND s.sector = 'liberacao_atelier'
     );
    IF NOT FOUND THEN
      IF v_mov IS NOT NULL THEN
        RAISE EXCEPTION 'Liberação do lote % disputou o mesmo item; a transação foi desfeita para não debitar duas vezes',
          v_lot.lot_number
          USING ERRCODE = '40001';
      END IF;
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    v_lines := v_lines + 1;
    IF v_line.required - v_debit > 0 THEN
      v_pending := v_pending + 1;
    END IF;
  END LOOP;

  v_gate := public.atelier_refresh_lot_kit_gate(p_lot_id);

  RETURN jsonb_build_object(
    'ok', true, 'lot_number', v_lot.lot_number,
    'lines', v_lines, 'pending_lines', v_pending,
    'skipped_already_debited', v_skipped, 'kit_gate', v_gate
  );
END;
$function$
;

-- ─── 4b. Entrada da nota quita as faltas pendentes do lote ──────────────────
CREATE OR REPLACE FUNCTION public.apply_atelier_inbound(p_product_id uuid, p_movement_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_phys numeric;
  v_name text;
  v_need record;
  v_donor record;
  v_take numeric;
  v_free numeric;
  v_open numeric;
  v_held numeric;
  v_qty numeric;
  v_consume numeric;
  v_prev numeric;
  v_mov uuid;
  v_res uuid;
  v_lot uuid;
  v_filled int := 0;
  v_stolen int := 0;
BEGIN
  IF p_product_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'product_null');
  END IF;
  IF public.product_requires_strap_engine_write(p_product_id) THEN
    RETURN jsonb_build_object('ok', true, 'skipped', 'strap_product');
  END IF;

  SELECT COALESCE(p.quantity, 0), p.name
    INTO v_phys, v_name
    FROM public.products p
   WHERE p.id = p_product_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'product_not_found');
  END IF;

  FOR v_need IN
    SELECT d.id,
           d.sale_order_id,
           d.lot_id,
           d.sector,
           d.pending_qty,
           so.order_number,
           public.billing_fortnight_start(public.resolve_billing_week_for_order(d.sale_order_id)) AS fortnight,
           public.commitment_cover_priority(d.sale_order_id) AS prio
      FROM public.cabedal_prep_stock_debits d
      LEFT JOIN public.sale_orders so ON so.id = d.sale_order_id
     WHERE d.product_id = p_product_id
       -- atelie_kit_estoque_e_oc: também quita falta da liberação e do kit do prestador.
       AND d.sector IN ('corte_atelier', 'liberacao_atelier', 'kit_prestador')
       AND d.pending_qty > 0.0000001
       AND d.lot_id IS NOT NULL
     ORDER BY public.billing_fortnight_start(public.resolve_billing_week_for_order(d.sale_order_id)) NULLS LAST,
              public.commitment_cover_priority(d.sale_order_id),
              d.created_at,
              d.id
     FOR UPDATE OF d
  LOOP
    SELECT mr.id,
           GREATEST(COALESCE(mr.quantity_reserved, 0) - COALESCE(mr.quantity_consumed, 0), 0)
      INTO v_res, v_open
      FROM public.material_reservations mr
     WHERE mr.sale_order_id = v_need.sale_order_id
       AND mr.product_id = p_product_id
       AND mr.status IN ('reserved', 'partially_consumed')
       AND COALESCE(mr.metadata ->> 'kind', '') IN ('pv_commitment', 'atelier_prep', 'component')
       AND mr.strap_variant_id IS NULL
     ORDER BY mr.created_at
     LIMIT 1
     FOR UPDATE;

    SELECT v_phys - COALESCE(sum(GREATEST(
             COALESCE(mr.quantity_reserved, 0) - COALESCE(mr.quantity_consumed, 0), 0
           )), 0)
      INTO v_free
      FROM public.material_reservations mr
     WHERE mr.product_id = p_product_id
       AND mr.status IN ('reserved', 'partially_consumed');
    v_free := GREATEST(COALESCE(v_free, 0), 0) + COALESCE(v_open, 0);

    IF COALESCE(v_open, 0) + v_free < v_need.pending_qty THEN
      FOR v_donor IN
        SELECT mr.id,
               mr.sale_order_id,
               so.order_number,
               GREATEST(COALESCE(mr.quantity_reserved, 0) - COALESCE(mr.quantity_consumed, 0), 0) AS open_qty,
               public.billing_fortnight_start(public.resolve_billing_week_for_order(mr.sale_order_id)) AS fortnight,
               public.commitment_cover_priority(mr.sale_order_id) AS prio
          FROM public.material_reservations mr
          LEFT JOIN public.sale_orders so ON so.id = mr.sale_order_id
         WHERE mr.product_id = p_product_id
           AND mr.id IS DISTINCT FROM v_res
           AND mr.status IN ('reserved', 'partially_consumed')
           AND COALESCE(mr.metadata ->> 'kind', '') IN ('pv_commitment', 'component')
           AND mr.sale_order_id IS DISTINCT FROM v_need.sale_order_id
           AND GREATEST(COALESCE(mr.quantity_reserved, 0) - COALESCE(mr.quantity_consumed, 0), 0) > 0
           AND public.billing_fortnight_start(public.resolve_billing_week_for_order(mr.sale_order_id))
               >= COALESCE(v_need.fortnight, '0001-01-01'::date)
           AND public.atelier_inbound_cover_tier(mr.sale_order_id, p_product_id) > 0
           AND NOT EXISTS (
             SELECT 1
               FROM public.cabedal_prep_stock_debits stuck
              WHERE stuck.sale_order_id = mr.sale_order_id
                AND stuck.product_id = p_product_id
                AND stuck.sector IN ('corte_atelier', 'liberacao_atelier', 'kit_prestador')
                AND stuck.pending_qty > 0.0000001
           )
         ORDER BY public.billing_fortnight_start(public.resolve_billing_week_for_order(mr.sale_order_id)) DESC,
                  public.atelier_inbound_cover_tier(mr.sale_order_id, p_product_id) DESC,
                  public.commitment_cover_priority(mr.sale_order_id) DESC,
                  mr.created_at DESC
         FOR UPDATE OF mr
      LOOP
        EXIT WHEN COALESCE(v_open, 0) + v_free >= v_need.pending_qty;
        v_take := LEAST(
          v_donor.open_qty,
          v_need.pending_qty - COALESCE(v_open, 0) - v_free
        );
        IF v_take <= 0 THEN
          CONTINUE;
        END IF;
        UPDATE public.material_reservations
           SET quantity_reserved = quantity_reserved - v_take,
               quantity_short = COALESCE(quantity_short, 0) + v_take,
               updated_at = now()
         WHERE id = v_donor.id;
        IF v_res IS NOT NULL THEN
          UPDATE public.material_reservations
             SET quantity_reserved = quantity_reserved + v_take,
                 quantity_short = GREATEST(COALESCE(quantity_short, 0) - v_take, 0),
                 updated_at = now()
           WHERE id = v_res;
          v_open := COALESCE(v_open, 0) + v_take;
        END IF;
        INSERT INTO public.reservation_reallocations (
          product_id, product_name, from_sale_order_id, to_sale_order_id,
          from_order_number, to_order_number, quantity, reason, stock_movement_id
        ) VALUES (
          p_product_id, v_name, v_donor.sale_order_id, v_need.sale_order_id,
          v_donor.order_number, v_need.order_number, v_take,
          'Ateliê parado na mesma quinzena ou quinzena anterior tomou empenho de PV com prazo pior',
          p_movement_id
        );
        v_stolen := v_stolen + 1;
      END LOOP;
    END IF;

    SELECT COALESCE(sum(GREATEST(
             COALESCE(mr.quantity_reserved, 0) - COALESCE(mr.quantity_consumed, 0), 0
           )), 0)
      INTO v_held
      FROM public.material_reservations mr
     WHERE mr.product_id = p_product_id
       AND mr.status IN ('reserved', 'partially_consumed')
       AND mr.id IS DISTINCT FROM v_res;

    SELECT COALESCE(quantity, 0) INTO v_prev
      FROM public.products WHERE id = p_product_id FOR UPDATE;
    -- Reserva aberta zero não bloqueia a quitação do corte. Entra o físico
    -- que não está empenhado nos outros PVs (o empenho deste PV, se houver,
    -- também entra porque ficou de fora de v_held).
    v_qty := LEAST(
      v_need.pending_qty,
      GREATEST(COALESCE(v_prev, 0) - COALESCE(v_held, 0), 0)
    );

    -- Sem saldo que caiba, a falta permanece. Não zera pending_qty.
    IF v_qty <= 0.0000001 THEN
      CONTINUE;
    END IF;

    UPDATE public.products
       SET quantity = quantity - v_qty,
           current_stock = quantity - v_qty,
           updated_at = now()
     WHERE id = p_product_id;

    INSERT INTO public.stock_movements (
      product_id, order_id, lot_id, atelier_lot_id, movement_type, quantity,
      previous_stock, new_stock, description, movement_reason
    ) VALUES (
      p_product_id, NULL, NULL, v_need.lot_id, 'out', v_qty,
      v_prev, v_prev - v_qty,
      CASE v_need.sector
        WHEN 'kit_prestador' THEN 'Ateliê · kit do prestador baixado na entrada · lote '
        WHEN 'liberacao_atelier' THEN 'Ateliê · liberação completada pela entrada · lote '
        ELSE 'Ateliê · corte completado pela entrada · lote '
      END || COALESCE((SELECT l.lot_number FROM public.atelier_lots l WHERE l.id = v_need.lot_id), v_need.lot_id::text),
      'consumo_op'
    )
    RETURNING id INTO v_mov;

    UPDATE public.cabedal_prep_stock_debits
       SET quantity = COALESCE(quantity, 0) + v_qty,
           pending_qty = pending_qty - v_qty,
           fill_movement_ids = fill_movement_ids || v_mov
     WHERE id = v_need.id
       AND pending_qty >= v_qty - 0.0000001;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Falta do corte mudou durante a entrada; nada foi zerado sem movimento';
    END IF;

    v_consume := LEAST(COALESCE(v_open, 0), v_qty);
    IF v_res IS NOT NULL AND v_consume > 0 THEN
      UPDATE public.material_reservations
         SET quantity_consumed = COALESCE(quantity_consumed, 0) + v_consume,
             quantity_reserved = GREATEST(quantity_reserved, COALESCE(quantity_consumed, 0) + v_consume),
             status = CASE
               WHEN GREATEST(quantity_reserved, COALESCE(quantity_consumed, 0) + v_consume)
                    <= COALESCE(quantity_consumed, 0) + v_consume
                 THEN 'consumed'
               ELSE 'partially_consumed'
             END,
             consumed_at = now(),
             metadata = COALESCE(metadata, '{}'::jsonb)
               || jsonb_build_object('atelier_consumed', true, 'cut_fill_movement_id', v_mov),
             updated_at = now()
       WHERE id = v_res;
    END IF;

    v_phys := v_prev - v_qty;
    v_filled := v_filled + 1;
    v_lot := v_need.lot_id;

    IF public.atelier_lot_kit_is_closed(v_lot)
       AND EXISTS (
         SELECT 1
           FROM public.cabedal_prep_jobs j
          WHERE j.lot_id = v_lot
            AND COALESCE(j.execution_mode, 'contractor') <> 'internal'
            AND j.pipeline_status = 'cut'
       ) THEN
      PERFORM public.atelier_confirm_lot_release(v_lot);
      UPDATE public.atelier_lots
         SET dispatch_signal = 'Kit pronto. Escolha o prestador e envie — o envio não foi feito sozinho.',
             updated_at = now()
       WHERE id = v_lot;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true, 'filled', v_filled, 'reallocations', v_stolen, 'product_id', p_product_id
  );
END;
$function$
;

-- ─── 5. Kit do prestador sai do estoque ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.atelier_lancar_e_enviar(p_job_id uuid, p_parts jsonb, p_ressalva boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_job public.cabedal_prep_jobs%ROWTYPE;
  v_closed boolean := true;
  v_ressalva jsonb := NULL;
  v_release jsonb := NULL;
  v_send jsonb;
  v_part record;
  v_item record;
  v_kit_itens int := 0;
  v_kit record;
  v_short_msg text;
  v_prev numeric;
  v_debit numeric;
  v_mov uuid;
  v_res_id uuid;
  v_kit_debits int := 0;
  v_kit_pending int := 0;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Usuário não aprovado' USING ERRCODE = '42501';
  END IF;
  IF p_job_id IS NULL THEN
    RAISE EXCEPTION 'Informe a cor do pedido' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_job FROM public.cabedal_prep_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Job Ateliê não encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_job.pipeline_status NOT IN ('cut', 'partially_sent') THEN
    RAISE EXCEPTION 'Esta cor não está em saldo de envio (status %).', v_job.pipeline_status
      USING ERRCODE = '22023';
  END IF;

  -- atelie_kit_estoque_e_oc: kit do prestador (material que vai junto na OS)
  -- precisa de estoque. Sem estoque, pede ressalva como o kit do corte.
  CREATE TEMP TABLE IF NOT EXISTS atelier_lancar_kit_need (
    product_id uuid PRIMARY KEY, quantity numeric
  ) ON COMMIT DROP;
  DELETE FROM atelier_lancar_kit_need WHERE TRUE;
  INSERT INTO atelier_lancar_kit_need (product_id, quantity)
  SELECT k.product_id, round(sum(k.quantity), 6)
    FROM jsonb_array_elements(COALESCE(p_parts, '[]'::jsonb)) e
    CROSS JOIN LATERAL public.atelier_job_kit_itens(p_job_id, COALESCE(e.value -> 'grade', '{}'::jsonb)) k
   WHERE COALESCE(e.value ->> 'mode', 'contractor') = 'contractor'
     AND k.product_id IS NOT NULL
     AND k.quantity > 0
     -- produto que já sai na liberação do lote não é baixado duas vezes
     AND NOT EXISTS (
       SELECT 1 FROM public.cabedal_prep_stock_debits s
        WHERE v_job.lot_id IS NOT NULL
          AND s.lot_id = v_job.lot_id
          AND s.sale_order_item_id IS NOT DISTINCT FROM v_job.sale_order_item_id
          AND s.product_id = k.product_id
          AND s.sector IS DISTINCT FROM 'kit_prestador'
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.atelier_lot_release_lines(v_job.lot_id) rl
        WHERE v_job.lot_id IS NOT NULL
          AND rl.sale_order_item_id IS NOT DISTINCT FROM v_job.sale_order_item_id
          AND rl.product_id = k.product_id
     )
   GROUP BY k.product_id;

  SELECT string_agg(
           p.name || ' (kit do prestador): faltam '
             || trim(to_char(n.quantity - GREATEST(COALESCE(p.quantity, 0), 0), 'FM999999990.###'))
             || ' ' || COALESCE(p.unit, 'un')
             || ' (estoque ' || trim(to_char(GREATEST(COALESCE(p.quantity, 0), 0), 'FM999999990.###')) || ')',
           '; ' ORDER BY p.name)
    INTO v_short_msg
    FROM atelier_lancar_kit_need n
    JOIN public.products p ON p.id = n.product_id
   WHERE GREATEST(COALESCE(p.quantity, 0), 0) < n.quantity - 0.0000001;

  IF v_short_msg IS NOT NULL AND NOT COALESCE(p_ressalva, false) THEN
    RAISE EXCEPTION 'O kit ainda não fechou: %. Confirme o envio com ressalva na tela: a falta fica registrada no lote e é baixada do estoque quando a nota de entrada chegar. Nada entra no estoque sem nota.',
      v_short_msg USING ERRCODE = '22023';
  END IF;

  IF v_job.lot_id IS NOT NULL THEN
    v_closed := public.atelier_lot_kit_is_closed(v_job.lot_id);
    IF NOT v_closed THEN
      -- atelie_kit_estoque_e_oc: o kit não fecha mais por entrada fictícia.
      -- Lote já liberado com ressalva segue enviando (mesma regra de
      -- atelier_kit_allows_send); a falta continua pendente até a nota.
      IF COALESCE(p_ressalva, false) THEN
        v_ressalva := public.atelier_confirm_open_kit_send(v_job.lot_id);
      ELSIF NOT EXISTS (SELECT 1 FROM public.atelier_lots l
                         WHERE l.id = v_job.lot_id AND l.open_kit_send_at IS NOT NULL) THEN
        RAISE EXCEPTION '%', public.atelier_kit_send_block_message(v_job.lot_id)
          USING ERRCODE = '22023';
      END IF;
    END IF;
    v_release := public.atelier_confirm_lot_release(v_job.lot_id);
  END IF;

  IF v_short_msg IS NOT NULL THEN
    v_closed := false;
    IF v_ressalva IS NULL AND v_job.lot_id IS NOT NULL THEN
      UPDATE public.atelier_lots
         SET open_kit_send_at = COALESCE(open_kit_send_at, now()),
             open_kit_send_by = COALESCE(open_kit_send_by, auth.uid()),
             open_kit_send_note = concat_ws(' · ', NULLIF(open_kit_send_note, ''), v_short_msg),
             updated_at = now()
       WHERE id = v_job.lot_id;
      v_ressalva := jsonb_build_object('ok', true, 'note', v_short_msg, 'kit_prestador', true);
    END IF;
  END IF;

  v_send := public.atelier_send_split(p_job_id, p_parts);

  -- Baixa do kit do prestador: o que tem sai agora; a falta fica pendente.
  FOR v_kit IN
    SELECT n.product_id, n.quantity, p.name, p.unit
      FROM atelier_lancar_kit_need n
      JOIN public.products p ON p.id = n.product_id
     ORDER BY p.name
  LOOP
    SELECT quantity INTO v_prev FROM public.products WHERE id = v_kit.product_id FOR UPDATE;
    v_debit := LEAST(GREATEST(COALESCE(v_prev, 0), 0), v_kit.quantity);
    v_mov := NULL;
    v_res_id := NULL;
    IF v_debit > 0 THEN
      UPDATE public.products
         SET quantity = quantity - v_debit,
             current_stock = quantity - v_debit,
             updated_at = now()
       WHERE id = v_kit.product_id;
      INSERT INTO public.stock_movements (
        product_id, order_id, lot_id, atelier_lot_id, movement_type, quantity,
        previous_stock, new_stock, description, movement_reason
      ) VALUES (
        v_kit.product_id, NULL, NULL, v_job.lot_id, 'out', v_debit,
        v_prev, v_prev - v_debit,
        'Ateliê · kit do prestador · ' || COALESCE((SELECT l.lot_number FROM public.atelier_lots l WHERE l.id = v_job.lot_id), 'sem lote')
          || ' · ' || COALESCE(v_job.sector, ''),
        'consumo_op'
      )
      RETURNING id INTO v_mov;

      SELECT mr.id INTO v_res_id
        FROM public.material_reservations mr
       WHERE mr.sale_order_id = v_job.sale_order_id
         AND mr.product_id = v_kit.product_id
         AND mr.status IN ('reserved', 'partially_consumed')
         AND COALESCE(mr.metadata ->> 'kind', '') IN ('pv_commitment', 'atelier_prep')
       ORDER BY mr.created_at
       LIMIT 1
       FOR UPDATE;
      IF v_res_id IS NOT NULL THEN
        UPDATE public.material_reservations
           SET quantity_consumed = COALESCE(quantity_consumed, 0) + v_debit,
               quantity_reserved = GREATEST(quantity_reserved, COALESCE(quantity_consumed, 0) + v_debit),
               status = CASE
                 WHEN GREATEST(quantity_reserved, COALESCE(quantity_consumed, 0) + v_debit)
                      <= COALESCE(quantity_consumed, 0) + v_debit
                   THEN 'consumed'
                 ELSE 'partially_consumed'
               END,
               consumed_at = now(),
               metadata = COALESCE(metadata, '{}'::jsonb)
                 || jsonb_build_object('atelier_consumed', true, 'kit_prestador', true),
               updated_at = now()
         WHERE id = v_res_id;
      END IF;
    ELSE
      SELECT mr.id INTO v_res_id
        FROM public.material_reservations mr
       WHERE mr.sale_order_id = v_job.sale_order_id
         AND mr.product_id = v_kit.product_id
         AND mr.status IN ('reserved', 'partially_consumed')
         AND COALESCE(mr.metadata ->> 'kind', '') IN ('pv_commitment', 'atelier_prep')
       ORDER BY mr.created_at
       LIMIT 1;
    END IF;

    -- Um débito por item+produto (uq_cabedal_prep_stock_debits_item_product_lot):
    -- envio seguinte do mesmo kit soma no mesmo débito.
    UPDATE public.cabedal_prep_stock_debits
       SET quantity = COALESCE(quantity, 0) + v_debit,
           required_qty = COALESCE(required_qty, 0) + v_kit.quantity,
           pending_qty = COALESCE(pending_qty, 0) + GREATEST(v_kit.quantity - v_debit, 0),
           fill_movement_ids = CASE WHEN v_mov IS NULL THEN fill_movement_ids ELSE fill_movement_ids || v_mov END,
           reservation_id = COALESCE(reservation_id, v_res_id)
     WHERE sale_order_item_id IS NOT DISTINCT FROM v_job.sale_order_item_id
       AND product_id = v_kit.product_id
       AND lot_id IS NOT NULL
       AND sector = 'kit_prestador';
    IF NOT FOUND THEN
      INSERT INTO public.cabedal_prep_stock_debits (
        sale_order_id, sale_order_item_id, product_id, quantity,
        required_qty, pending_qty, component,
        stock_movement_id, sector, lot_id, reservation_id
      ) VALUES (
        v_job.sale_order_id, v_job.sale_order_item_id, v_kit.product_id, v_debit,
        v_kit.quantity, GREATEST(v_kit.quantity - v_debit, 0), 'Kit do prestador · ' || COALESCE(v_job.sector, ''),
        v_mov, 'kit_prestador', v_job.lot_id, v_res_id
      );
    END IF;
    v_kit_debits := v_kit_debits + 1;
    IF v_kit.quantity - v_debit > 0.0000001 THEN
      v_kit_pending := v_kit_pending + 1;
    END IF;
  END LOOP;

  -- Kit em poder do prestador (E5), por parte enviada agora (OS nova).
  FOR v_part IN
    SELECT p.id, p.contractor_id, p.service_order_id, p.grade
      FROM public.atelier_job_parts p
     WHERE p.job_id = p_job_id
       AND p.contractor_id IS NOT NULL
       AND p.service_order_id IS NOT NULL
       AND p.service_order_id IN (
         SELECT (x #>> '{}')::uuid FROM jsonb_array_elements(COALESCE(v_send -> 'service_order_ids', '[]'::jsonb)) x
       )
  LOOP
    FOR v_item IN
      SELECT k.product_id, sum(k.quantity) AS quantity
        FROM public.atelier_job_kit_itens(p_job_id, v_part.grade) k
       GROUP BY k.product_id
    LOOP
      CONTINUE WHEN COALESCE(v_item.quantity, 0) <= 0;
      INSERT INTO public.atelier_kit_movements
        (contractor_id, talao_os_id, service_order_id, product_id, kind, quantity, unit, unit_cost, reason, created_by)
      SELECT v_part.contractor_id, NULL, v_part.service_order_id, pr.id, 'enviado', round(v_item.quantity, 6), pr.unit,
             NULLIF(COALESCE(NULLIF(pr.purchase_price, 0), pr.unit_price), 0),
             'Kit do Lançar e enviar (Ateliê)', auth.uid()
        FROM public.products pr
       WHERE pr.id = v_item.product_id;
      v_kit_itens := v_kit_itens + 1;
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'kit_was_closed', v_closed,
    'ressalva', v_ressalva,
    'release', v_release,
    'service_order_ids', COALESCE(v_send -> 'service_order_ids', '[]'::jsonb),
    'remaining_pairs', v_send -> 'remaining_pairs',
    'kit_itens', v_kit_itens,
    'kit_baixas', v_kit_debits,
    'kit_pendentes', v_kit_pending
  );
END;
$function$
;
