-- =============================================================================
-- PV: salvar sem desmontar o que já está em produção + "Mover item para outro pedido"
-- =============================================================================
-- Marcador: pv_mover_item_20270101075100
--
-- RASCUNHO PARA REVISÃO — NÃO APLICAR sem o "pode publicar" do Leonardo.
--
-- Incidente (02/12/2026, PV-00250): tirar a I701 CHAMPAGNE do PV para levá-la ao
-- PV-00265 abriu "Cancelar 3 OPs e editar": o update pedia o cancelamento de
-- TODAS as OPs Em Produção do PV (inclusive OFF WHITE e ROSADO, que ficavam) e
-- as recriaria. Só não aconteceu porque apagar o item cascateava até o
-- cabedal_prep_jobs da OS-00393 e a FK service_order_items.atelier_job_id
-- recusou (23503).
--
-- O que muda:
--  1. sale_order_item_production_facts(item): o que está ligado a um item
--     (OPs, etapas, talões, jobs do ateliê, OS/prestador, reservas, OCs).
--  2. Update de PV nunca tira item com OP em produção ou OS no prestador, nem
--     cancela OP de cor que está com prestador: recusa com PZ124 e mensagem
--     clara (qual OP/OS e o caminho), no lugar do erro de FK.
--  3. "OP avançada" que precisa de consentimento passa a ser só a OP do item
--     removido/alterado (ou todas, se mudou embalagem/terceirização do PV).
--     OPs de itens que ficaram iguais não são mais canceladas e recriadas.
--  4. preview_move_sale_order_item / move_sale_order_item: move o item (ref+cor,
--     com a grade) para outro PV levando OP, talões, jobs do ateliê, OS,
--     reservas, demandas de compra e de tiras, sem apagar nada, numa transação,
--     com versão esperada dos dois PVs, motivo e histórico
--     (sale_order_item_moves).
--  5. check_stock_availability_batch: checagem de estoque do PV numa chamada.
--
-- Fora daqui (de propósito): títulos a receber. O AR de PV aprovado está
-- pausado (20270101069000) e é refeito no faturamento; a prévia avisa.
-- =============================================================================

-- Número no formato brasileiro (1.234,56) para as mensagens.
CREATE OR REPLACE FUNCTION public.pv_mover_num_br(p_value numeric)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $fn$
  SELECT translate(to_char(COALESCE(p_value, 0), 'FM999G999G990D00'), ',.', '.,');
$fn$;

-- ---------------------------------------------------------------------------
-- 1) Fatos de produção de um item
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sale_order_item_production_facts(p_item_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_item record;
  v_ops jsonb;
  v_jobs jsonb;
  v_os jsonb;
  v_taloes jsonb;
  v_res jsonb;
  v_oc jsonb;
  v_op_ids uuid[];
  v_job_ids uuid[];
  v_os_ids uuid[];
  v_blocking boolean;
  v_os_open integer;
  v_label text;
BEGIN
  -- pv_mover_item_20270101075100
  SELECT i.id, i.sale_order_id, i.reference_id, i.color, i.quantity, i.unit_price,
         i.grade, i.fichas, i.material_variant_id,
         COALESCE(NULLIF(btrim(ts.code), ''), ts.name, 'ref') AS ref_code
    INTO v_item
    FROM public.sale_order_items i
    LEFT JOIN public.technical_sheets ts ON ts.id = i.reference_id
   WHERE i.id = p_item_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(array_agg(o.id ORDER BY o.created_at, o.id), '{}'::uuid[])
    INTO v_op_ids
    FROM public.orders o
   WHERE o.sale_order_item_id = p_item_id
     AND o.deleted_at IS NULL;

  SELECT COALESCE(array_agg(j.id ORDER BY j.created_at, j.id), '{}'::uuid[])
    INTO v_job_ids
    FROM public.cabedal_prep_jobs j
   WHERE j.sale_order_item_id = p_item_id;

  SELECT COALESCE(array_agg(DISTINCT x.id), '{}'::uuid[])
    INTO v_os_ids
    FROM (
      SELECT j.service_order_id AS id FROM public.cabedal_prep_jobs j
       WHERE j.id = ANY(v_job_ids) AND j.service_order_id IS NOT NULL
      UNION
      SELECT soi.service_order_id FROM public.service_order_items soi
       WHERE soi.atelier_job_id = ANY(v_job_ids) OR soi.order_id = ANY(v_op_ids)
      UNION
      SELECT so.id FROM public.service_orders so
       WHERE so.source_sale_order_item_id = p_item_id
          OR so.order_id = ANY(v_op_ids)
          OR so.related_order_id = ANY(v_op_ids)
    ) x
    JOIN public.service_orders so ON so.id = x.id
   WHERE so.archived_at IS NULL;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', o.id,
           'order_number', o.order_number,
           'status', o.status,
           'quantity', o.quantity,
           'grade', o.grade,
           'has_facts', (
             o.status IN ('Em Produção', 'Concluída', 'Finalizado')
             OR public.order_has_non_reversible_production_facts(o.id)
           ),
           'stages_done', (
             SELECT string_agg(s.stage_name || ' ' || s.quantity_processed || '/'
                               || COALESCE(s.quantity_total, o.quantity), ', '
                               ORDER BY s.stage_order)
               FROM public.order_stages s
              WHERE s.order_id = o.id
                AND COALESCE(s.quantity_processed, 0) > 0
           )
         ) ORDER BY o.created_at, o.id), '[]'::jsonb)
    INTO v_ops
    FROM public.orders o
   WHERE o.id = ANY(v_op_ids);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', j.id,
           'sector', j.sector,
           'pairs', j.pairs,
           'pipeline_status', j.pipeline_status,
           'received_pairs', j.received_pairs,
           'service_order_id', j.service_order_id,
           'os_number', j.atelier_service_number,
           'lot_id', j.lot_id,
           'lot_number', l.lot_number,
           'contractor', c.name,
           'at_contractor', j.pipeline_status IN ('sent_to_contractor', 'partially_received')
         ) ORDER BY j.created_at, j.id), '[]'::jsonb)
    INTO v_jobs
    FROM public.cabedal_prep_jobs j
    LEFT JOIN public.contractors c ON c.id = j.contractor_id
    LEFT JOIN public.atelier_lots l ON l.id = j.lot_id
   WHERE j.id = ANY(v_job_ids);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', so.id,
           'order_number', so.order_number,
           'status', so.status,
           'contractor', c.name,
           'quantity', so.quantity,
           'total_value', so.total_value,
           'open', so.status NOT IN ('Concluído', 'Concluída', 'Cancelada', 'Cancelado'),
           'shared_with_other_items', EXISTS (
             SELECT 1 FROM public.service_order_items soi
              WHERE soi.service_order_id = so.id
                AND NOT (COALESCE(soi.atelier_job_id, '00000000-0000-0000-0000-000000000000'::uuid) = ANY(v_job_ids))
                AND NOT (COALESCE(soi.order_id, '00000000-0000-0000-0000-000000000000'::uuid) = ANY(v_op_ids))
           )
         ) ORDER BY so.order_number), '[]'::jsonb),
         COUNT(*) FILTER (WHERE so.status NOT IN ('Concluído', 'Concluída', 'Cancelada', 'Cancelado'))
    INTO v_os, v_os_open
    FROM public.service_orders so
    LEFT JOIN public.contractors c ON c.id = so.contractor_id
   WHERE so.id = ANY(v_os_ids);

  SELECT jsonb_build_object(
           'count', COUNT(*),
           'pairs', COALESCE(SUM(ol.quantity), 0),
           'started', COUNT(*) FILTER (
             WHERE ol.started_at IS NOT NULL
                OR lower(COALESCE(ol.status, '')) NOT IN ('', 'pendente', 'pending')
           )
         )
    INTO v_taloes
    FROM public.order_lots ol
   WHERE ol.order_id = ANY(v_op_ids);

  SELECT jsonb_build_object(
           'active', COUNT(*) FILTER (WHERE mr.status = 'reserved'),
           'consumed', COUNT(*) FILTER (WHERE mr.status = 'consumed' OR COALESCE(mr.quantity_consumed, 0) > 0),
           'total', COUNT(*)
         )
    INTO v_res
    FROM public.material_reservations mr
   WHERE mr.order_id = ANY(v_op_ids);

  SELECT jsonb_build_object(
           'active', COUNT(*) FILTER (WHERE pdc.status NOT IN ('cancelled', 'superseded')),
           'purchase_orders', COALESCE((
             SELECT jsonb_agg(DISTINCT po.order_number)
               FROM public.purchase_demand_contributions p2
               JOIN public.purchase_orders po ON po.id = p2.purchase_order_id
              WHERE p2.sale_order_item_id = p_item_id
                AND p2.status NOT IN ('cancelled', 'superseded')
           ), '[]'::jsonb)
         )
    INTO v_oc
    FROM public.purchase_demand_contributions pdc
   WHERE pdc.sale_order_item_id = p_item_id;

  v_blocking := EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_ops) e WHERE (e ->> 'has_facts')::boolean
    )
    OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_jobs) e WHERE (e ->> 'at_contractor')::boolean
    )
    OR COALESCE(v_os_open, 0) > 0;

  v_label := v_item.ref_code || ' ' || COALESCE(NULLIF(btrim(v_item.color), ''), 'sem cor')
    || ' (' || v_item.quantity || ' pares)';

  RETURN jsonb_build_object(
    'item', jsonb_build_object(
      'id', v_item.id,
      'sale_order_id', v_item.sale_order_id,
      'reference_id', v_item.reference_id,
      'ref_code', v_item.ref_code,
      'color', v_item.color,
      'quantity', v_item.quantity,
      'unit_price', v_item.unit_price,
      'value', round(COALESCE(v_item.quantity, 0) * COALESCE(v_item.unit_price, 0), 2),
      'grade', v_item.grade,
      'fichas', v_item.fichas,
      'material_variant_id', v_item.material_variant_id
    ),
    'label', v_label,
    'ops', v_ops,
    'jobs', v_jobs,
    'service_orders', v_os,
    'open_service_orders', COALESCE(v_os_open, 0),
    'taloes', v_taloes,
    'reservations', v_res,
    'purchase', v_oc,
    'blocking', v_blocking,
    'summary', v_label || ': ' || COALESCE(NULLIF(concat_ws('; ',
      (SELECT string_agg(
                (e ->> 'order_number') || ' ' || lower(e ->> 'status')
                  || COALESCE(' (' || (e ->> 'stages_done') || ')', ''),
                ', ')
         FROM jsonb_array_elements(v_ops) e),
      (SELECT string_agg(
                (e ->> 'order_number') || ' com ' || COALESCE(e ->> 'contractor', 'prestador')
                  || ' (' || (e ->> 'quantity') || ' pares, ' || (e ->> 'status') || ')',
                ', ')
         FROM jsonb_array_elements(v_os) e
        WHERE (e ->> 'open')::boolean)
    ), ''), 'sem produção')
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.sale_order_item_production_facts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sale_order_item_production_facts(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2) O que torna um item / o cabeçalho "fabril"
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sale_order_header_production_changed(
  p_sale_order_id uuid,
  p_header jsonb
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_so public.sale_orders%ROWTYPE;
  v_header jsonb := COALESCE(p_header, '{}'::jsonb);
BEGIN
  -- pv_mover_item_20270101075100 (mesmos campos de sale_order_update_is_production_neutral)
  SELECT * INTO v_so FROM public.sale_orders WHERE id = p_sale_order_id;
  IF NOT FOUND THEN
    RETURN true;
  END IF;
  RETURN (v_header ? 'packaging_mode'
           AND NULLIF(btrim(v_header ->> 'packaging_mode'), '') IS DISTINCT FROM v_so.packaging_mode)
      OR (v_header ? 'box_grouping'
           AND NULLIF(btrim(v_header ->> 'box_grouping'), '') IS DISTINCT FROM v_so.box_grouping)
      OR (v_header ? 'packaging_product_id'
           AND NULLIF(btrim(v_header ->> 'packaging_product_id'), '')::uuid
               IS DISTINCT FROM v_so.packaging_product_id)
      OR (v_header ? 'packaging_quantity'
           AND COALESCE(NULLIF(v_header ->> 'packaging_quantity', '')::numeric, 0)
               IS DISTINCT FROM COALESCE(v_so.packaging_quantity, 0))
      OR (v_header ? 'outsource_to_contractor_id'
           AND NULLIF(btrim(v_header ->> 'outsource_to_contractor_id'), '')::uuid
               IS DISTINCT FROM v_so.outsource_to_contractor_id)
      OR (v_header ? 'outsource_to_sector'
           AND NULLIF(btrim(v_header ->> 'outsource_to_sector'), '')
               IS DISTINCT FROM v_so.outsource_to_sector);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.sale_order_item_demand_changed(
  p_item_id uuid,
  p_items jsonb
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_soi public.sale_order_items%ROWTYPE;
  v_proposed jsonb;
BEGIN
  -- pv_mover_item_20270101075100 (mesma comparação por item da neutralidade)
  SELECT * INTO v_soi FROM public.sale_order_items WHERE id = p_item_id;
  IF NOT FOUND THEN
    RETURN true;
  END IF;
  SELECT item.value INTO v_proposed
    FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) AS item(value)
   WHERE item.value ->> 'id' = p_item_id::text
   LIMIT 1;
  IF v_proposed IS NULL THEN
    RETURN true; -- removido do payload
  END IF;

  RETURN NULLIF(v_proposed ->> 'reference_id', '')::uuid IS DISTINCT FROM v_soi.reference_id
    OR COALESCE(NULLIF(v_proposed ->> 'quantity', '')::integer, 0) IS DISTINCT FROM v_soi.quantity
    OR COALESCE(v_proposed ->> 'color', '') IS DISTINCT FROM COALESCE(v_soi.color, '')
    OR COALESCE(v_proposed -> 'grade', '{}'::jsonb) IS DISTINCT FROM COALESCE(v_soi.grade, '{}'::jsonb)
    OR COALESCE(NULLIF(v_proposed ->> 'fichas', '')::integer, 1) IS DISTINCT FROM COALESCE(v_soi.fichas, 1)
    OR NULLIF(v_proposed ->> 'material_variant_id', '')::uuid IS DISTINCT FROM v_soi.material_variant_id
    OR private.strap_colors_neutrality_shape(
         CASE WHEN jsonb_typeof(v_proposed -> 'strap_colors') = 'array'
              THEN v_proposed -> 'strap_colors' ELSE '[]'::jsonb END,
         CASE WHEN jsonb_typeof(v_proposed -> 'strap_sourcing') = 'object'
              THEN v_proposed -> 'strap_sourcing' ELSE COALESCE(v_soi.strap_sourcing, '{}'::jsonb) END
       ) IS DISTINCT FROM private.strap_colors_neutrality_shape(
         COALESCE(v_soi.strap_colors, '[]'::jsonb),
         COALESCE(v_soi.strap_sourcing, '{}'::jsonb)
       )
    OR (v_proposed ? 'strap_sourcing'
        AND CASE WHEN jsonb_typeof(v_proposed -> 'strap_sourcing') = 'object'
                 THEN v_proposed -> 'strap_sourcing' ELSE NULL END
            IS DISTINCT FROM v_soi.strap_sourcing)
    OR (v_proposed ? 'selected_terceirizacao_ids'
        AND CASE WHEN jsonb_typeof(v_proposed -> 'selected_terceirizacao_ids') = 'array'
                 THEN ARRAY(SELECT NULLIF(s, '')::uuid
                              FROM jsonb_array_elements_text(v_proposed -> 'selected_terceirizacao_ids') s
                             WHERE NULLIF(s, '') IS NOT NULL)
                 ELSE '{}'::uuid[] END
            IS DISTINCT FROM COALESCE(v_soi.selected_terceirizacao_ids, '{}'::uuid[]))
    OR (v_proposed ? 'terceirizacao_quantities'
        AND CASE WHEN jsonb_typeof(v_proposed -> 'terceirizacao_quantities') = 'object'
                 THEN v_proposed -> 'terceirizacao_quantities' ELSE '{}'::jsonb END
            IS DISTINCT FROM COALESCE(v_soi.terceirizacao_quantities, '{}'::jsonb))
    OR (v_proposed ? 'outsourced_sectors'
        AND CASE WHEN jsonb_typeof(v_proposed -> 'outsourced_sectors') = 'object'
                 THEN v_proposed -> 'outsourced_sectors' ELSE '{}'::jsonb END
            IS DISTINCT FROM COALESCE(v_soi.outsourced_sectors, '{}'::jsonb));
END;
$fn$;

-- OP avançada só exige consentimento (cancelar e recriar) quando a demanda
-- dela muda de verdade: item removido/alterado, ou embalagem/terceirização.
CREATE OR REPLACE FUNCTION public.sale_order_op_requires_cancel_consent(
  p_order_id uuid,
  p_header jsonb,
  p_items jsonb
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_op record;
BEGIN
  -- pv_mover_item_20270101075100
  SELECT o.id, o.sale_order_id, o.sale_order_item_id INTO v_op
    FROM public.orders o WHERE o.id = p_order_id;
  IF NOT FOUND OR v_op.sale_order_item_id IS NULL THEN
    RETURN true;
  END IF;
  IF public.sale_order_header_production_changed(v_op.sale_order_id, p_header) THEN
    RETURN true;
  END IF;
  RETURN public.sale_order_item_demand_changed(v_op.sale_order_item_id, p_items);
END;
$fn$;

REVOKE ALL ON FUNCTION public.sale_order_header_production_changed(uuid, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sale_order_item_demand_changed(uuid, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sale_order_op_requires_cancel_consent(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sale_order_header_production_changed(uuid, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sale_order_item_demand_changed(uuid, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sale_order_op_requires_cancel_consent(uuid, jsonb, jsonb) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3) Bloqueios do update: item com produção não sai; OP com prestador não cai
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sale_order_update_production_blockers(
  p_sale_order_id uuid,
  p_header jsonb,
  p_items jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_out jsonb := '[]'::jsonb;
  v_item record;
  v_facts jsonb;
  v_header_changed boolean;
  v_payload_ids uuid[];
BEGIN
  -- pv_mover_item_20270101075100
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RETURN v_out;
  END IF;
  SELECT COALESCE(array_agg(NULLIF(item.value ->> 'id', '')::uuid), '{}'::uuid[])
    INTO v_payload_ids
    FROM jsonb_array_elements(p_items) AS item(value)
   WHERE NULLIF(item.value ->> 'id', '') IS NOT NULL;
  v_header_changed := public.sale_order_header_production_changed(p_sale_order_id, p_header);

  FOR v_item IN
    SELECT soi.id
      FROM public.sale_order_items soi
     WHERE soi.sale_order_id = p_sale_order_id
       AND soi.production_excluded_at IS NULL
     ORDER BY soi.created_at, soi.id
  LOOP
    IF NOT (v_item.id = ANY(v_payload_ids)) THEN
      v_facts := public.sale_order_item_production_facts(v_item.id);
      IF COALESCE((v_facts ->> 'blocking')::boolean, false) THEN
        v_out := v_out || jsonb_build_array(jsonb_build_object(
          'kind', 'removed',
          'item_id', v_item.id,
          'summary', v_facts ->> 'summary',
          'facts', v_facts
        ));
      END IF;
    ELSIF v_header_changed OR public.sale_order_item_demand_changed(v_item.id, p_items) THEN
      v_facts := public.sale_order_item_production_facts(v_item.id);
      -- Mudar a demanda cancela e recria a OP; com OS aberta no prestador isso
      -- deixaria a OS e o talão sem dono: recusa.
      IF COALESCE((v_facts ->> 'open_service_orders')::integer, 0) > 0
         OR EXISTS (
           SELECT 1 FROM jsonb_array_elements(v_facts -> 'jobs') e
            WHERE (e ->> 'at_contractor')::boolean
         ) THEN
        v_out := v_out || jsonb_build_array(jsonb_build_object(
          'kind', CASE WHEN v_header_changed THEN 'header_changed_with_contractor'
                       ELSE 'changed_with_contractor' END,
          'item_id', v_item.id,
          'summary', v_facts ->> 'summary',
          'facts', v_facts
        ));
      END IF;
    END IF;
  END LOOP;
  RETURN v_out;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.sale_order_update_production_block_message(p_blockers jsonb)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $fn$
  -- pv_mover_item_20270101075100
  SELECT CASE
    WHEN jsonb_typeof(p_blockers) IS DISTINCT FROM 'array' OR jsonb_array_length(p_blockers) = 0 THEN NULL
    ELSE concat_ws(' ',
      CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(p_blockers) b WHERE b ->> 'kind' = 'removed') THEN
        'Não dá para tirar do pedido o que já está em produção: '
        || (SELECT string_agg(b ->> 'summary', ' | ') FROM jsonb_array_elements(p_blockers) b WHERE b ->> 'kind' = 'removed')
        || '. Para levar a cor a outro pedido, use “Mover para outro pedido”. Para mudar o que está com o prestador, use Ateliê → Com prestadores.'
      END,
      CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(p_blockers) b WHERE b ->> 'kind' <> 'removed') THEN
        'Não dá para mudar quantidade, grade, cor, embalagem ou terceirização de item que está com prestador (isso cancelaria a OP e deixaria a OS sem dono): '
        || (SELECT string_agg(b ->> 'summary', ' | ') FROM jsonb_array_elements(p_blockers) b WHERE b ->> 'kind' <> 'removed')
        || '. Ajuste primeiro em Ateliê → Com prestadores.'
      END,
      'Nada foi alterado.')
  END;
$fn$;

CREATE OR REPLACE FUNCTION public.assert_sale_order_update_keeps_production(
  p_sale_order_id uuid,
  p_header jsonb,
  p_items jsonb
)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_blockers jsonb;
BEGIN
  -- pv_mover_item_20270101075100
  v_blockers := public.sale_order_update_production_blockers(p_sale_order_id, p_header, p_items);
  IF jsonb_array_length(v_blockers) > 0 THEN
    RAISE EXCEPTION USING
      ERRCODE = 'PZ124',
      MESSAGE = public.sale_order_update_production_block_message(v_blockers),
      DETAIL = v_blockers::text,
      HINT = 'Mover para outro pedido ou Ateliê → Com prestadores';
  END IF;
END;
$fn$;

REVOKE ALL ON FUNCTION public.sale_order_update_production_blockers(uuid, jsonb, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.assert_sale_order_update_keeps_production(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sale_order_update_production_blockers(uuid, jsonb, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.assert_sale_order_update_keeps_production(uuid, jsonb, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sale_order_update_production_block_message(jsonb) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4) Liga os bloqueios e o consentimento restrito nas funções VIVAS.
--    Substituição ancorada sobre pg_get_functiondef: se a âncora não aparecer
--    exatamente uma vez, a migration falha e nada é trocado.
-- ---------------------------------------------------------------------------
DO $patch$
DECLARE
  v_def text;
  v_new text;
  v_anchor text;
  v_advanced text := E'                 WHERE o.status IN (\n'
    || E'                   ''Em Produção'', ''Concluída'', ''Finalizado''\n'
    || E'                 )\n'
    || E'               ), ''{}''::uuid[]),';
BEGIN
  -- execute_sale_order_command -----------------------------------------------
  SELECT pg_get_functiondef('public.execute_sale_order_command(uuid,text,bigint,text,jsonb,uuid)'::regprocedure)
    INTO v_def;
  IF position('pv_mover_item_20270101075100' IN v_def) = 0 THEN
    v_anchor := E'          RAISE EXCEPTION ''items contém id que não pertence ao PV''\n'
      || E'            USING ERRCODE = ''40001'';\n'
      || E'        END IF;\n';
    IF (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 THEN
      RAISE EXCEPTION 'execute_sale_order_command: âncora do guard não aparece exatamente 1x';
    END IF;
    v_new := replace(v_def, v_anchor, v_anchor
      || E'\n'
      || E'        -- pv_mover_item_20270101075100: item com OP em produção ou OS no\n'
      || E'        -- prestador não sai do PV pelo update (mover ou ajustar no ateliê).\n'
      || E'        PERFORM public.assert_sale_order_update_keeps_production(\n'
      || E'          p_sale_order_id, COALESCE(v_header, ''{}''::jsonb), v_items\n'
      || E'        );\n');

    IF (length(v_new) - length(replace(v_new, v_advanced, ''))) / length(v_advanced) <> 1 THEN
      RAISE EXCEPTION 'execute_sale_order_command: âncora de OP avançada não aparece exatamente 1x';
    END IF;
    v_new := replace(v_new, v_advanced,
      E'                 WHERE o.status IN (\n'
      || E'                   ''Em Produção'', ''Concluída'', ''Finalizado''\n'
      || E'                 )\n'
      || E'                   -- pv_mover_item_20270101075100: só a OP cuja demanda muda\n'
      || E'                   AND public.sale_order_op_requires_cancel_consent(\n'
      || E'                     o.id, COALESCE(v_header, ''{}''::jsonb), v_items\n'
      || E'                   )\n'
      || E'               ), ''{}''::uuid[]),');
    EXECUTE v_new;
  END IF;

  -- preflight_sale_order_command (5 args) -------------------------------------
  SELECT pg_get_functiondef('public.preflight_sale_order_command(uuid,text,bigint,uuid,jsonb)'::regprocedure)
    INTO v_def;
  IF position('pv_mover_item_20270101075100' IN v_def) = 0 THEN
    v_anchor := E'    v_update_payload_inspected := true;\n';
    IF (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 THEN
      RAISE EXCEPTION 'preflight_sale_order_command: âncora do guard não aparece exatamente 1x';
    END IF;
    v_new := replace(v_def, v_anchor, v_anchor
      || E'\n'
      || E'    -- pv_mover_item_20270101075100\n'
      || E'    IF jsonb_typeof(v_update_items) = ''array'' THEN\n'
      || E'      DECLARE\n'
      || E'        v_pv_mover_blockers jsonb := public.sale_order_update_production_blockers(\n'
      || E'          p_sale_order_id, COALESCE(p_payload -> ''header'', ''{}''::jsonb), v_update_items);\n'
      || E'      BEGIN\n'
      || E'        IF jsonb_array_length(v_pv_mover_blockers) > 0 THEN\n'
      || E'          v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(\n'
      || E'            ''code'', ''item_in_production_cannot_leave_by_update'',\n'
      || E'            ''scope'', ''production'',\n'
      || E'            ''message'', public.sale_order_update_production_block_message(v_pv_mover_blockers),\n'
      || E'            ''details'', jsonb_build_object(''blockers'', v_pv_mover_blockers),\n'
      || E'            ''overridable'', false\n'
      || E'          ));\n'
      || E'        END IF;\n'
      || E'      END;\n'
      || E'    END IF;\n');

    IF (length(v_new) - length(replace(v_new, v_advanced, ''))) / length(v_advanced) <> 1 THEN
      RAISE EXCEPTION 'preflight_sale_order_command: âncora de OP avançada não aparece exatamente 1x';
    END IF;
    v_new := replace(v_new, v_advanced,
      E'                 WHERE o.status IN (\n'
      || E'                   ''Em Produção'', ''Concluída'', ''Finalizado''\n'
      || E'                 )\n'
      || E'                   -- pv_mover_item_20270101075100\n'
      || E'                   AND public.sale_order_op_requires_cancel_consent(\n'
      || E'                     o.id, COALESCE(p_payload -> ''header'', ''{}''::jsonb), v_update_items\n'
      || E'                   )\n'
      || E'               ), ''{}''::uuid[]),');
    EXECUTE v_new;
  END IF;

  -- update_sale_order_with_atomic_op_cancel ----------------------------------
  SELECT pg_get_functiondef('public.update_sale_order_with_atomic_op_cancel(uuid,jsonb,jsonb,uuid[],uuid[])'::regprocedure)
    INTO v_def;
  IF position('pv_mover_item_20270101075100' IN v_def) = 0 THEN
    v_anchor := E'       AND o.status IN (''Em Produção'', ''Concluída'', ''Finalizado'')\n'
      || E'       AND NOT (o.id = ANY(p_cancel_op_ids))\n';
    IF (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 THEN
      RAISE EXCEPTION 'update_sale_order_with_atomic_op_cancel: âncora de OPs irmãs não aparece exatamente 1x';
    END IF;
    v_new := replace(v_def, v_anchor, v_anchor
      || E'       -- pv_mover_item_20270101075100: OP cuja demanda não muda fica como está\n'
      || E'       AND public.sale_order_op_requires_cancel_consent(o.id, p_header, p_items)\n');
    EXECUTE v_new;
  END IF;
  -- tg_guard_service_order_item_identity: a única mudança aceita é o PV da
  -- linha acompanhar a OP no "mover item", com token preso à transação.
  SELECT pg_get_functiondef('public.tg_guard_service_order_item_identity()'::regprocedure)
    INTO v_def;
  IF position('pv_mover_item_20270101075100' IN v_def) = 0 THEN
    v_anchor := E'    IF NOT v_strap_writer THEN\n      IF v_identity_changed THEN\n';
    IF (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 THEN
      RAISE EXCEPTION 'tg_guard_service_order_item_identity: âncora não aparece exatamente 1x';
    END IF;
    v_new := replace(v_def, v_anchor,
      E'    -- pv_mover_item_20270101075100: move_sale_order_item leva a linha junto\n'
      || E'    -- com a OP para o PV de destino; nada além de sale_order_id muda.\n'
      || E'    IF v_identity_changed\n'
      || E'       AND COALESCE(pg_catalog.current_setting(''app.sale_order_item_move'', true), '''')\n'
      || E'           = ''move:'' || pg_catalog.pg_current_xact_id()::text\n'
      || E'       AND (pg_catalog.to_jsonb(NEW) - ''sale_order_id'' - ''updated_at'')\n'
      || E'           = (pg_catalog.to_jsonb(OLD) - ''sale_order_id'' - ''updated_at'') THEN\n'
      || E'      v_identity_changed := false;\n'
      || E'    END IF;\n'
      || v_anchor);
    EXECUTE v_new;
  END IF;
END
$patch$;

-- ---------------------------------------------------------------------------
-- 5) Histórico das movimentações
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sale_order_item_moves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid DEFAULT auth.uid(),
  idempotency_key text NOT NULL UNIQUE,
  sale_order_item_id uuid NOT NULL,
  source_sale_order_id uuid NOT NULL REFERENCES public.sale_orders(id),
  target_sale_order_id uuid NOT NULL REFERENCES public.sale_orders(id),
  target_created boolean NOT NULL DEFAULT false,
  target_status_before text,
  target_status_after text,
  item_rows jsonb,
  reason text NOT NULL CHECK (char_length(btrim(reason)) >= 5),
  source_total_before numeric,
  source_total_after numeric,
  target_total_before numeric,
  target_total_after numeric,
  moved_rows jsonb NOT NULL DEFAULT '{}'::jsonb,
  preview jsonb NOT NULL DEFAULT '{}'::jsonb,
  result jsonb NOT NULL DEFAULT '{}'::jsonb
);
COMMENT ON TABLE public.sale_order_item_moves IS
  'Item (ref+cor) movido de um PV para outro com OP, talões, ateliê, OS e reservas. Só move_sale_order_item grava; não se edita nem se apaga.';
CREATE INDEX IF NOT EXISTS idx_sale_order_item_moves_source ON public.sale_order_item_moves (source_sale_order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sale_order_item_moves_target ON public.sale_order_item_moves (target_sale_order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sale_order_item_moves_item ON public.sale_order_item_moves (sale_order_item_id);

ALTER TABLE public.sale_order_item_moves ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sale_order_item_moves FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sale_order_item_moves TO authenticated;
GRANT ALL ON public.sale_order_item_moves TO service_role;
DROP POLICY IF EXISTS sale_order_item_moves_select ON public.sale_order_item_moves;
CREATE POLICY sale_order_item_moves_select ON public.sale_order_item_moves
  FOR SELECT TO authenticated
  USING (public.is_approved_user() AND public.user_has_any_role(ARRAY['admin', 'gerente', 'comercial']));

SELECT public.aplicar_bloqueio_operador_corte();

-- ---------------------------------------------------------------------------
-- 6) Prévia do "Mover item para outro pedido" (somente leitura)
--    p_target_sale_order_id NULL = novo PV do mesmo cliente (cabeçalho copiado)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.preview_move_sale_order_item(
  p_item_id uuid,
  p_target_sale_order_id uuid,
  p_options jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_facts jsonb;
  v_item public.sale_order_items%ROWTYPE;
  v_src public.sale_orders%ROWTYPE;
  v_tgt public.sale_orders%ROWTYPE;
  v_new_target boolean := p_target_sale_order_id IS NULL;
  v_blockers jsonb := '[]'::jsonb;
  v_warnings jsonb := '[]'::jsonb;
  v_confirm jsonb := '[]'::jsonb;
  v_value numeric;
  v_src_pairs integer;
  v_src_other integer;
  v_tgt_pairs integer := 0;
  v_tgt_total numeric := 0;
  v_absorb record;
  v_absorb_json jsonb;
  v_dup_active text;
  v_other_unmaterialized integer := 0;
  v_tgt_price_list uuid;
  v_src_price_list uuid;
  v_expected numeric;
  v_ar_total numeric;
  v_tgt_status_after text;
  v_label text;
  v_closed text[] := ARRAY['Faturado', 'Concluído', 'Concluída', 'Finalizado',
    'Finalizado s/ NF', 'Cancelado', 'Cancelada', 'Expedido', 'Entregue'];
BEGIN
  -- pv_mover_item_20270101075100
  IF COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
     AND COALESCE(auth.role(), '') <> 'service_role'
     AND (NOT public.is_approved_user()
          OR NOT public.user_has_any_role(ARRAY['admin', 'gerente', 'comercial'])) THEN
    RAISE EXCEPTION 'Somente Admin, Gerência ou Comercial vê a prévia de mover item'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_item FROM public.sale_order_items WHERE id = p_item_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'warnings', '[]'::jsonb, 'required_confirmations', '[]'::jsonb,
      'blockers', jsonb_build_array(jsonb_build_object(
        'code', 'item_not_found', 'message', 'Item não encontrado. Recarregue o pedido.')));
  END IF;
  SELECT * INTO v_src FROM public.sale_orders WHERE id = v_item.sale_order_id;
  v_facts := public.sale_order_item_production_facts(p_item_id);
  v_value := round(COALESCE(v_item.quantity, 0) * COALESCE(v_item.unit_price, 0), 2);
  v_label := v_facts ->> 'label';

  SELECT COALESCE(SUM(quantity), 0)::integer,
         COUNT(*) FILTER (WHERE id <> p_item_id)
    INTO v_src_pairs, v_src_other
    FROM public.sale_order_items
   WHERE sale_order_id = v_src.id AND production_excluded_at IS NULL;

  -- Origem ---------------------------------------------------------------
  IF v_src.deleted_at IS NOT NULL OR v_src.status = ANY(v_closed) OR v_src.shipped_at IS NOT NULL THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code', 'source_closed',
      'message', format('O %s está %s: item de pedido faturado, expedido ou cancelado não muda de pedido.',
        v_src.order_number, COALESCE(CASE WHEN v_src.deleted_at IS NOT NULL THEN 'excluído' END,
          CASE WHEN v_src.shipped_at IS NOT NULL THEN 'expedido' END, v_src.status))));
  ELSIF v_src.status NOT IN ('Aprovado', 'Em Produção') THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code', 'source_not_active',
      'message', format('O %s está em %s: sem OP ainda, basta tirar o item pela edição normal do pedido.',
        v_src.order_number, v_src.status)));
  END IF;
  IF EXISTS (SELECT 1 FROM public.nfe_emitidas n WHERE n.sale_order_id = v_src.id
              AND n.status IN ('autorizada', 'processando')) THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code', 'source_has_nfe',
      'message', format('O %s tem NF-e autorizada ou em processamento.', v_src.order_number)));
  END IF;
  IF v_src_other = 0 THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code', 'source_would_be_empty',
      'message', format('%s é o único item do %s; o pedido ficaria vazio. Ajuste os dados do próprio pedido em vez de mover.',
        v_label, v_src.order_number)));
  END IF;
  IF EXISTS (SELECT 1 FROM public.sale_order_lot_allocations a WHERE a.sale_order_item_id = p_item_id) THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code', 'item_has_lot_allocation',
      'message', 'O item tem alocação de lote de produção; resolva a alocação antes de mover.'));
  END IF;
  IF jsonb_array_length(COALESCE(v_facts -> 'ops', '[]'::jsonb)) > 1 THEN
    v_warnings := v_warnings || jsonb_build_array(jsonb_build_object('code', 'item_has_many_ops',
      'message', format('O item tem %s OPs; todas vão juntas para o pedido de destino.',
        jsonb_array_length(v_facts -> 'ops'))));
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(v_facts -> 'service_orders', '[]'::jsonb)) e
              WHERE (e ->> 'shared_with_other_items')::boolean) THEN
    v_warnings := v_warnings || jsonb_build_array(jsonb_build_object('code', 'shared_service_order',
      'message', 'Uma OS deste item também tem outras cores: as linhas desta cor vão para o destino e a OS fica ligada aos dois pedidos.'));
  END IF;
  IF COALESCE((v_facts #>> '{taloes,count}')::integer, 0) > 0 THEN
    v_warnings := v_warnings || jsonb_build_array(jsonb_build_object('code', 'reprint_taloes',
      'message', 'Talões e etiquetas já impressos mostram o pedido antigo; reimprima se forem para o cliente.'));
  END IF;

  -- Destino ----------------------------------------------------------------
  IF v_new_target THEN
    v_tgt := v_src;
    v_tgt.id := NULL;
    v_tgt.order_number := '(novo PV)';
    v_tgt.status := 'Rascunho';
    v_tgt.total := 0;
    v_tgt.order_version := NULL;
    v_tgt_status_after := v_src.status;
    v_confirm := v_confirm || jsonb_build_array('novo_pv');
    v_warnings := v_warnings || jsonb_build_array(jsonb_build_object('code', 'new_target',
      'message', format('Será criado um PV novo para %s, com prazo, pagamento, representante e embalagem do %s. Ele já nasce %s porque o item está em produção.',
        v_src.client_name, v_src.order_number, v_src.status)));
  ELSE
    SELECT * INTO v_tgt FROM public.sale_orders WHERE id = p_target_sale_order_id;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'warnings', '[]'::jsonb, 'required_confirmations', '[]'::jsonb,
        'blockers', jsonb_build_array(jsonb_build_object(
          'code', 'target_not_found', 'message', 'Pedido de destino não encontrado.')));
    END IF;
    v_tgt_status_after := v_tgt.status;
    IF v_tgt.id = v_src.id THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code', 'same_order',
        'message', 'Escolha um pedido diferente do atual.'));
    END IF;
    IF v_tgt.deleted_at IS NOT NULL OR v_tgt.status = ANY(v_closed) OR v_tgt.shipped_at IS NOT NULL THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code', 'target_closed',
        'message', format('O %s está %s e não recebe itens.', v_tgt.order_number,
          COALESCE(CASE WHEN v_tgt.deleted_at IS NOT NULL THEN 'excluído' END,
            CASE WHEN v_tgt.shipped_at IS NOT NULL THEN 'expedido' END, v_tgt.status))));
    END IF;
    IF EXISTS (SELECT 1 FROM public.nfe_emitidas n WHERE n.sale_order_id = v_tgt.id
                AND n.status IN ('autorizada', 'processando')) THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code', 'target_has_nfe',
        'message', format('O %s tem NF-e autorizada ou em processamento e não recebe itens.', v_tgt.order_number)));
    END IF;
    IF v_tgt.client_id IS DISTINCT FROM v_src.client_id THEN
      v_confirm := v_confirm || jsonb_build_array('outro_cliente');
      v_warnings := v_warnings || jsonb_build_array(jsonb_build_object('code', 'other_client',
        'message', format('O %s é de outro cliente (%s). O item sai de %s.',
          v_tgt.order_number, v_tgt.client_name, v_src.client_name)));
    END IF;

    -- Mesma ref+cor já com OP no destino: não junta duas OPs na mesma linha.
    SELECT string_agg(o.order_number, ', ') INTO v_dup_active
      FROM public.sale_order_items ti
      JOIN public.orders o ON o.sale_order_item_id = ti.id
       AND o.deleted_at IS NULL AND o.status NOT IN ('Cancelada', 'Cancelado')
     WHERE ti.sale_order_id = v_tgt.id
       AND ti.reference_id = v_item.reference_id
       AND upper(btrim(COALESCE(ti.color, ''))) = upper(btrim(COALESCE(v_item.color, '')))
       AND ti.material_variant_id IS NOT DISTINCT FROM v_item.material_variant_id;
    IF v_dup_active IS NOT NULL THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code', 'target_has_same_item_in_production',
        'message', format('O %s já tem essa referência e cor com OP (%s). Mover juntaria duas OPs na mesma cor.',
          v_tgt.order_number, v_dup_active)));
    END IF;

    -- Mesma ref+cor SEM OP no destino (ex.: linha lançada à mão): é substituída.
    SELECT ti.id, ti.quantity, ti.unit_price, ti.grade, ti.fichas
      INTO v_absorb
      FROM public.sale_order_items ti
     WHERE ti.sale_order_id = v_tgt.id
       AND ti.reference_id = v_item.reference_id
       AND upper(btrim(COALESCE(ti.color, ''))) = upper(btrim(COALESCE(v_item.color, '')))
       AND ti.material_variant_id IS NOT DISTINCT FROM v_item.material_variant_id
       AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.sale_order_item_id = ti.id AND o.deleted_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM public.cabedal_prep_jobs j WHERE j.sale_order_item_id = ti.id)
     ORDER BY ti.created_at
     LIMIT 1;
    IF v_absorb.id IS NOT NULL THEN
      v_absorb_json := jsonb_build_object(
        'id', v_absorb.id,
        'quantity', v_absorb.quantity,
        'unit_price', v_absorb.unit_price,
        'value', round(COALESCE(v_absorb.quantity, 0) * COALESCE(v_absorb.unit_price, 0), 2),
        'grade', v_absorb.grade,
        'fichas', v_absorb.fichas,
        'same_quantity', v_absorb.quantity IS NOT DISTINCT FROM v_item.quantity,
        'same_grade', COALESCE(v_absorb.grade, '{}'::jsonb) = COALESCE(v_item.grade, '{}'::jsonb)
                      AND COALESCE(v_absorb.fichas, 1) = COALESCE(v_item.fichas, 1),
        'same_price', v_absorb.unit_price IS NOT DISTINCT FROM v_item.unit_price
      );
      v_confirm := v_confirm || jsonb_build_array('absorver_rascunho');
      v_warnings := v_warnings || jsonb_build_array(jsonb_build_object('code', 'absorb_draft_item',
        'message', format('O %s já tem %s sem OP (%s pares, R$ %s/par). Essa linha passa a receber a produção da origem (%s pares, R$ %s/par) e a linha do pedido de origem sai, para não duplicar OP nem material.',
          v_tgt.order_number, v_label, v_absorb.quantity, public.pv_mover_num_br(v_absorb.unit_price),
          v_item.quantity, public.pv_mover_num_br(v_item.unit_price)),
        'detail', CASE WHEN (v_absorb_json ->> 'same_quantity')::boolean AND (v_absorb_json ->> 'same_grade')::boolean
                       THEN 'Mesma quantidade e grade.'
                       ELSE 'Quantidade ou grade do rascunho é diferente: fica a do item em produção.' END));
    END IF;

    IF v_tgt.status = 'Rascunho' THEN
      SELECT COUNT(*) INTO v_other_unmaterialized
        FROM public.sale_order_items ti
       WHERE ti.sale_order_id = v_tgt.id
         AND ti.production_excluded_at IS NULL
         AND ti.id IS DISTINCT FROM v_absorb.id
         AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.sale_order_item_id = ti.id AND o.deleted_at IS NULL);
      IF v_other_unmaterialized > 0 THEN
        v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code', 'draft_target_has_other_items',
          'message', format('O %s é rascunho e tem mais %s item(ns) sem OP. Aprove o %s pelo fluxo normal primeiro, ou escolha outro pedido.',
            v_tgt.order_number, v_other_unmaterialized, v_tgt.order_number)));
      ELSIF v_src.status IN ('Aprovado', 'Em Produção') THEN
        v_tgt_status_after := v_src.status;
        v_confirm := v_confirm || jsonb_build_array('aprovar_destino');
        v_warnings := v_warnings || jsonb_build_array(jsonb_build_object('code', 'promote_draft_target',
          'message', format('O %s sai de Rascunho e fica %s, porque passa a ter item em produção. Nenhuma OP nova é criada: a OP atual vai junto.',
            v_tgt.order_number, v_src.status)));
      END IF;
    END IF;

    IF v_tgt.packaging_mode IS DISTINCT FROM v_src.packaging_mode THEN
      v_warnings := v_warnings || jsonb_build_array(jsonb_build_object('code', 'packaging_differs',
        'message', format('Embalagem do %s (%s) é diferente da do %s (%s). A OP mantém a embalagem já reservada para ela.',
          v_tgt.order_number, COALESCE(replace(v_tgt.packaging_mode, '_', ' com '), '—'),
          v_src.order_number, COALESCE(replace(v_src.packaging_mode, '_', ' com '), '—'))));
    END IF;
    IF v_tgt.delivery_deadline IS DISTINCT FROM v_src.delivery_deadline THEN
      v_warnings := v_warnings || jsonb_build_array(jsonb_build_object('code', 'deadline_differs',
        'message', format('Prazo do %s: %s (o %s era %s).',
          v_tgt.order_number, COALESCE(to_char(v_tgt.delivery_deadline, 'DD/MM/YYYY'), '—'),
          v_src.order_number, COALESCE(to_char(v_src.delivery_deadline, 'DD/MM/YYYY'), '—'))));
    END IF;

    SELECT COALESCE(SUM(quantity), 0)::integer INTO v_tgt_pairs
      FROM public.sale_order_items
     WHERE sale_order_id = v_tgt.id AND production_excluded_at IS NULL;
    v_tgt_total := COALESCE(v_tgt.total, 0);
  END IF;

  -- Preço: vai o do item; avisa se a tabela do cliente destino diz outro ----
  SELECT c.price_list_id INTO v_tgt_price_list FROM public.clients c WHERE c.id = v_tgt.client_id;
  SELECT c.price_list_id INTO v_src_price_list FROM public.clients c WHERE c.id = v_src.client_id;
  IF v_tgt_price_list IS NOT NULL THEN
    SELECT r.expected_price INTO v_expected
      FROM public.resolve_sale_order_item_commercial_price(
        v_item.reference_id, v_item.color, v_item.quantity::numeric,
        v_item.material_variant_id, v_tgt_price_list) r
     LIMIT 1;
    IF COALESCE(v_expected, 0) > 0 AND v_expected IS DISTINCT FROM v_item.unit_price THEN
      v_confirm := v_confirm || jsonb_build_array('preco_diferente');
      v_warnings := v_warnings || jsonb_build_array(jsonb_build_object('code', 'price_differs',
        'message', format('A tabela do cliente de destino diz R$ %s/par; o item vai com o preço atual, R$ %s/par.',
          public.pv_mover_num_br(v_expected), public.pv_mover_num_br(v_item.unit_price))));
    END IF;
  ELSIF v_tgt.client_id IS DISTINCT FROM v_src.client_id AND v_src_price_list IS NOT NULL THEN
    v_warnings := v_warnings || jsonb_build_array(jsonb_build_object('code', 'price_list_missing',
      'message', 'O cliente de destino não tem tabela de preço; o item vai com o preço atual.'));
  END IF;
  IF v_absorb_json IS NOT NULL AND NOT (v_absorb_json ->> 'same_price')::boolean THEN
    v_warnings := v_warnings || jsonb_build_array(jsonb_build_object('code', 'draft_price_differs',
      'message', format('O rascunho do %s tinha R$ %s/par; fica o preço do item em produção, R$ %s/par.',
        v_tgt.order_number, public.pv_mover_num_br((v_absorb_json ->> 'unit_price')::numeric),
        public.pv_mover_num_br(v_item.unit_price))));
  END IF;

  -- Financeiro: AR não é mexido aqui (pausado p/ PV aprovado; refeito no faturamento)
  SELECT SUM(ar.amount) INTO v_ar_total
    FROM public.accounts_receivable ar
   WHERE ar.sale_order_id = v_src.id AND COALESCE(ar.status, '') NOT IN ('cancelled', 'cancelado');
  IF v_ar_total IS NOT NULL THEN
    v_warnings := v_warnings || jsonb_build_array(jsonb_build_object('code', 'receivable_not_changed',
      'message', format('O título a receber do %s (R$ %s) não muda agora; ele é refeito pelo total do pedido no faturamento.',
        v_src.order_number, public.pv_mover_num_br(v_ar_total))));
  END IF;

  RETURN jsonb_build_object(
    'ok', jsonb_array_length(v_blockers) = 0,
    'blockers', v_blockers,
    'warnings', v_warnings,
    'required_confirmations', v_confirm,
    'item', v_facts -> 'item',
    'label', v_label,
    'facts', v_facts,
    'source', jsonb_build_object(
      'id', v_src.id, 'order_number', v_src.order_number, 'client_name', v_src.client_name,
      'status', v_src.status, 'order_version', v_src.order_version,
      'total_before', COALESCE(v_src.total, 0),
      'total_after', round(COALESCE(v_src.total, 0) - v_value, 2),
      'pairs_before', v_src_pairs,
      'pairs_after', v_src_pairs - COALESCE(v_item.quantity, 0),
      'items_after', v_src_other
    ),
    'target', jsonb_build_object(
      'id', v_tgt.id, 'order_number', v_tgt.order_number, 'client_name', v_tgt.client_name,
      'client_id', v_tgt.client_id,
      'status_before', v_tgt.status, 'status_after', v_tgt_status_after,
      'order_version', v_tgt.order_version, 'is_new', v_new_target,
      'total_before', v_tgt_total,
      'total_after', round(v_tgt_total - COALESCE((v_absorb_json ->> 'value')::numeric, 0) + v_value, 2),
      'pairs_before', v_tgt_pairs,
      'pairs_after', v_tgt_pairs - COALESCE((v_absorb_json ->> 'quantity')::integer, 0) + COALESCE(v_item.quantity, 0),
      'absorb_item', v_absorb_json
    ),
    'value', v_value
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.preview_move_sale_order_item(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.preview_move_sale_order_item(uuid, uuid, jsonb) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7) Mover (uma transação; a produção muda de pedido, nada dela é apagado)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.move_sale_order_item(
  p_item_id uuid,
  p_target_sale_order_id uuid,
  p_expected_source_version bigint,
  p_expected_target_version bigint,
  p_reason text,
  p_idempotency_key text,
  p_options jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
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

  PERFORM set_config('app.sale_order_item_move', '', true);
  RETURN v_result || jsonb_build_object('move_id', v_move_id);
END;
$fn$;

REVOKE ALL ON FUNCTION public.move_sale_order_item(uuid, uuid, bigint, bigint, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.move_sale_order_item(uuid, uuid, bigint, bigint, text, text, jsonb) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8) Checagem de estoque do PV numa chamada só
--    p_items: [{key, reference_id, quantity, color, grade, strap_colors, material_variant_id}]
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_stock_availability_batch(
  p_items jsonb,
  p_packaging_mode text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $fn$
DECLARE
  v_item jsonb;
  v_out jsonb := '{}'::jsonb;
  v_rows jsonb;
  v_key text;
BEGIN
  -- pv_mover_item_20270101075100
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RETURN v_out;
  END IF;
  IF jsonb_array_length(p_items) > 60 THEN
    RAISE EXCEPTION 'Máximo de 60 itens por checagem' USING ERRCODE = '22023';
  END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_key := COALESCE(NULLIF(v_item ->> 'key', ''), md5(v_item::text));
    BEGIN
      SELECT COALESCE(jsonb_agg(to_jsonb(c)), '[]'::jsonb) INTO v_rows
        FROM public.check_stock_availability(
          NULLIF(v_item ->> 'reference_id', '')::uuid,
          COALESCE(NULLIF(v_item ->> 'quantity', '')::integer, 0),
          COALESCE(v_item ->> 'color', ''),
          CASE WHEN jsonb_typeof(v_item -> 'grade') = 'object' THEN v_item -> 'grade' END,
          CASE WHEN jsonb_typeof(v_item -> 'strap_colors') = 'array' THEN v_item -> 'strap_colors' END,
          p_packaging_mode,
          NULLIF(v_item ->> 'material_variant_id', '')::uuid
        ) c;
      v_out := v_out || jsonb_build_object(v_key, jsonb_build_object('ok', true, 'rows', v_rows));
    EXCEPTION WHEN OTHERS THEN
      v_out := v_out || jsonb_build_object(v_key, jsonb_build_object('ok', false, 'error', SQLERRM));
    END;
  END LOOP;
  RETURN v_out;
END;
$fn$;

REVOKE ALL ON FUNCTION public.check_stock_availability_batch(jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_stock_availability_batch(jsonb, text) TO authenticated, service_role;
