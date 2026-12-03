-- pv_embalagem_sem_cancelar_op_20270102011000
-- Trocar a EMBALAGEM de um PV aprovado com OPs em produção não exige mais
-- cancelar OP: o save vai pelo caminho neutro, grava packaging_mode /
-- box_grouping e o trigger trg_reconcile_packaging_on_sale_order_mode
-- reconcilia a embalagem (debit_packaging_for_order: estorna a caixa do modo
-- antigo e baixa a do novo). As OPs ficam intactas.
-- preview_sale_order_packaging_change mostra antes o que vai estornar/baixar.

CREATE OR REPLACE FUNCTION public.sale_order_update_is_production_neutral(p_sale_order_id uuid, p_header jsonb, p_items jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_so public.sale_orders%ROWTYPE;
  v_header jsonb := COALESCE(p_header, '{}'::jsonb);
  v_existing_ids uuid[] := '{}'::uuid[];
  v_payload_ids uuid[] := '{}'::uuid[];
BEGIN
  -- pv_header_save_skips_op_rewrite_20270101024100
  IF p_sale_order_id IS NULL THEN
    RETURN false;
  END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RETURN false;
  END IF;

  SELECT so.*
    INTO v_so
    FROM public.sale_orders so
   WHERE so.id = p_sale_order_id;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- pv_embalagem_sem_cancelar_op_20270102011000: modo de embalagem e
  -- agrupamento de caixa NÃO são demanda de OP. A troca só reconcilia o
  -- material de embalagem (estorna o antigo, baixa o novo) no caminho neutro.
  IF v_header ? 'packaging_product_id'
     AND NULLIF(btrim(v_header ->> 'packaging_product_id'), '')::uuid
         IS DISTINCT FROM v_so.packaging_product_id THEN
    RETURN false;
  END IF;
  IF v_header ? 'packaging_quantity'
     AND COALESCE((v_header ->> 'packaging_quantity')::numeric, 0)
         IS DISTINCT FROM COALESCE(v_so.packaging_quantity, 0) THEN
    RETURN false;
  END IF;
  IF v_header ? 'outsource_to_contractor_id'
     AND NULLIF(btrim(v_header ->> 'outsource_to_contractor_id'), '')::uuid
         IS DISTINCT FROM v_so.outsource_to_contractor_id THEN
    RETURN false;
  END IF;
  IF v_header ? 'outsource_to_sector'
     AND NULLIF(btrim(v_header ->> 'outsource_to_sector'), '')
         IS DISTINCT FROM v_so.outsource_to_sector THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM jsonb_array_elements(p_items) AS item(value)
     WHERE NULLIF(item.value ->> 'reference_id', '') IS NOT NULL
       AND NULLIF(item.value ->> 'production_excluded_at', '') IS NULL
       AND (
         NULLIF(item.value ->> 'id', '') IS NULL
         OR (item.value ->> 'id') !~*
            '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       )
  ) THEN
    RETURN false;
  END IF;

  SELECT COALESCE(array_agg(soi.id ORDER BY soi.id), '{}'::uuid[])
    INTO v_existing_ids
    FROM public.sale_order_items soi
   WHERE soi.sale_order_id = p_sale_order_id
     AND soi.production_excluded_at IS NULL
     AND soi.reference_id IS NOT NULL;

  SELECT COALESCE(array_agg(parsed.id ORDER BY parsed.id), '{}'::uuid[])
    INTO v_payload_ids
    FROM (
      SELECT DISTINCT NULLIF(item.value ->> 'id', '')::uuid AS id
        FROM jsonb_array_elements(p_items) AS item(value)
       WHERE NULLIF(item.value ->> 'reference_id', '') IS NOT NULL
         AND NULLIF(item.value ->> 'production_excluded_at', '') IS NULL
         AND NULLIF(item.value ->> 'id', '') IS NOT NULL
    ) parsed;

  IF v_existing_ids IS DISTINCT FROM v_payload_ids THEN
    RETURN false;
  END IF;

  RETURN NOT EXISTS (
    SELECT 1
      FROM public.sale_order_items soi
      JOIN LATERAL (
        SELECT item.value
          FROM jsonb_array_elements(p_items) AS item(value)
         WHERE item.value ->> 'id' = soi.id::text
         LIMIT 1
      ) proposed ON true
     WHERE soi.sale_order_id = p_sale_order_id
       AND soi.production_excluded_at IS NULL
       AND soi.reference_id IS NOT NULL
       AND (
         NULLIF(proposed.value ->> 'reference_id', '')::uuid
           IS DISTINCT FROM soi.reference_id
         OR COALESCE(
              NULLIF(proposed.value ->> 'quantity', '')::integer,
              0
            ) IS DISTINCT FROM soi.quantity
         OR COALESCE(proposed.value ->> 'color', '')
            IS DISTINCT FROM COALESCE(soi.color, '')
         OR COALESCE(proposed.value -> 'grade', '{}'::jsonb)
            IS DISTINCT FROM COALESCE(soi.grade, '{}'::jsonb)
         OR COALESCE(
              NULLIF(proposed.value ->> 'fichas', '')::integer,
              1
            ) IS DISTINCT FROM COALESCE(soi.fichas, 1)
         OR NULLIF(proposed.value ->> 'material_variant_id', '')::uuid
            IS DISTINCT FROM soi.material_variant_id
         -- neutralidade_ignora_pv_origem_derivavel_20270101041000
         -- pv_origem AUSENTE e preenchido nos DOIS lados antes de comparar:
         -- e derivavel de strap_sourcing.source_mode, que ja e comparado em
         -- separado logo abaixo. Conta-lo aqui contava o mesmo dado 2x e fazia
         -- a hidratacao do cliente (recoverEmptyStrapSnapshotsForSubmit) virar
         -- "mudanca de demanda" num save que so mexeu em NF/CNPJ emitente.
         OR private.strap_colors_neutrality_shape(
              CASE
                WHEN jsonb_typeof(proposed.value -> 'strap_colors') = 'array'
                  THEN proposed.value -> 'strap_colors'
                ELSE '[]'::jsonb
              END,
              CASE
                WHEN jsonb_typeof(proposed.value -> 'strap_sourcing') = 'object'
                  THEN proposed.value -> 'strap_sourcing'
                ELSE COALESCE(soi.strap_sourcing, '{}'::jsonb)
              END
            ) IS DISTINCT FROM private.strap_colors_neutrality_shape(
              COALESCE(soi.strap_colors, '[]'::jsonb),
              COALESCE(soi.strap_sourcing, '{}'::jsonb)
            )
         OR (
           proposed.value ? 'strap_sourcing'
           AND CASE
             WHEN jsonb_typeof(proposed.value -> 'strap_sourcing') = 'object'
               THEN proposed.value -> 'strap_sourcing'
             ELSE NULL
           END IS DISTINCT FROM soi.strap_sourcing
         )
         OR (
           proposed.value ? 'selected_terceirizacao_ids'
           AND CASE
             WHEN jsonb_typeof(
               proposed.value -> 'selected_terceirizacao_ids'
             ) = 'array' THEN ARRAY(
               SELECT NULLIF(selected_id, '')::uuid
                 FROM jsonb_array_elements_text(
                   proposed.value -> 'selected_terceirizacao_ids'
                 ) AS selected(selected_id)
                WHERE NULLIF(selected_id, '') IS NOT NULL
             )
             ELSE '{}'::uuid[]
           END IS DISTINCT FROM COALESCE(
             soi.selected_terceirizacao_ids,
             '{}'::uuid[]
           )
         )
         OR (
           proposed.value ? 'terceirizacao_quantities'
           AND CASE
             WHEN jsonb_typeof(
               proposed.value -> 'terceirizacao_quantities'
             ) = 'object' THEN proposed.value -> 'terceirizacao_quantities'
             ELSE '{}'::jsonb
           END IS DISTINCT FROM COALESCE(
             soi.terceirizacao_quantities,
             '{}'::jsonb
           )
         )
         OR (
           proposed.value ? 'outsourced_sectors'
           AND CASE
             WHEN jsonb_typeof(proposed.value -> 'outsourced_sectors') = 'object'
               THEN proposed.value -> 'outsourced_sectors'
             ELSE '{}'::jsonb
           END IS DISTINCT FROM COALESCE(
             soi.outsourced_sectors,
             '{}'::jsonb
           )
         )
       )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.explain_sale_order_update_non_neutrality(p_sale_order_id uuid, p_header jsonb, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_so public.sale_orders%ROWTYPE;
  v_header jsonb := COALESCE(p_header, '{}'::jsonb);
  v_header_fields text[] := '{}'::text[];
  v_items jsonb := '[]'::jsonb;
  v_partes text[] := '{}'::text[];
BEGIN
  -- bloqueio_de_neutralidade_nomeia_culpado_20270101041200
  IF p_sale_order_id IS NULL THEN
    RETURN jsonb_build_object('summary', 'pedido não identificado');
  END IF;

  SELECT so.* INTO v_so FROM public.sale_orders so WHERE so.id = p_sale_order_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('summary', 'pedido não encontrado');
  END IF;

  -- Cabeçalho: os MESMOS 6 campos do portão. NF, OC, notas, marca e CNPJ
  -- emitente não entram aqui de propósito — eles são documentais.
  -- pv_embalagem_sem_cancelar_op_20270102011000: modo de embalagem e
  -- agrupamento de caixa NÃO são demanda de OP. A troca só reconcilia o
  -- material de embalagem (estorna o antigo, baixa o novo) no caminho neutro.
  IF v_header ? 'packaging_product_id'
     AND NULLIF(btrim(v_header ->> 'packaging_product_id'), '')::uuid
         IS DISTINCT FROM v_so.packaging_product_id THEN
    v_header_fields := v_header_fields || 'produto de embalagem'::text;
  END IF;
  IF v_header ? 'packaging_quantity'
     AND COALESCE((v_header ->> 'packaging_quantity')::numeric, 0)
         IS DISTINCT FROM COALESCE(v_so.packaging_quantity, 0) THEN
    v_header_fields := v_header_fields || 'quantidade de embalagem'::text;
  END IF;
  IF v_header ? 'outsource_to_contractor_id'
     AND NULLIF(btrim(v_header ->> 'outsource_to_contractor_id'), '')::uuid
         IS DISTINCT FROM v_so.outsource_to_contractor_id THEN
    v_header_fields := v_header_fields || 'terceirizado do pedido'::text;
  END IF;
  IF v_header ? 'outsource_to_sector'
     AND NULLIF(btrim(v_header ->> 'outsource_to_sector'), '')
         IS DISTINCT FROM v_so.outsource_to_sector THEN
    v_header_fields := v_header_fields || 'setor terceirizado'::text;
  END IF;

  IF jsonb_typeof(p_items) <> 'array' THEN
    RETURN jsonb_build_object(
      'summary', 'o payload de itens não chegou como lista',
      'header_fields', to_jsonb(v_header_fields)
    );
  END IF;

  -- Conjunto de itens mudou (inclusão/remoção) — o portão reprova antes de
  -- olhar campo a campo, então a explicação também precisa dizer isso.
  IF (
    SELECT COALESCE(array_agg(soi.id ORDER BY soi.id), '{}'::uuid[])
      FROM public.sale_order_items soi
     WHERE soi.sale_order_id = p_sale_order_id
       AND soi.production_excluded_at IS NULL
       AND soi.reference_id IS NOT NULL
  ) IS DISTINCT FROM (
    SELECT COALESCE(array_agg(DISTINCT NULLIF(item.value ->> 'id', '')::uuid), '{}'::uuid[])
      FROM jsonb_array_elements(p_items) AS item(value)
     WHERE NULLIF(item.value ->> 'reference_id', '') IS NOT NULL
       AND NULLIF(item.value ->> 'production_excluded_at', '') IS NULL
       AND NULLIF(item.value ->> 'id', '') IS NOT NULL
  ) THEN
    v_partes := v_partes || 'a lista de itens do pedido (item incluído ou removido)'::text;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'sale_order_item_id', x.id,
           'color', x.color,
           'fields', to_jsonb(x.fields)
         ) ORDER BY x.color), '[]'::jsonb)
    INTO v_items
    FROM (
      SELECT soi.id, soi.color, array_remove(ARRAY[
        CASE WHEN NULLIF(proposed.value ->> 'reference_id', '')::uuid
                  IS DISTINCT FROM soi.reference_id
             THEN 'referência' END,
        CASE WHEN COALESCE(NULLIF(proposed.value ->> 'quantity', '')::integer, 0)
                  IS DISTINCT FROM soi.quantity
             THEN 'quantidade' END,
        CASE WHEN COALESCE(proposed.value ->> 'color', '')
                  IS DISTINCT FROM COALESCE(soi.color, '')
             THEN 'cor' END,
        CASE WHEN COALESCE(proposed.value -> 'grade', '{}'::jsonb)
                  IS DISTINCT FROM COALESCE(soi.grade, '{}'::jsonb)
             THEN 'grade' END,
        CASE WHEN COALESCE(NULLIF(proposed.value ->> 'fichas', '')::integer, 1)
                  IS DISTINCT FROM COALESCE(soi.fichas, 1)
             THEN 'fichas' END,
        CASE WHEN NULLIF(proposed.value ->> 'material_variant_id', '')::uuid
                  IS DISTINCT FROM soi.material_variant_id
             THEN 'variante de material' END,
        CASE WHEN private.strap_colors_neutrality_shape(
                    CASE WHEN jsonb_typeof(proposed.value -> 'strap_colors') = 'array'
                      THEN proposed.value -> 'strap_colors' ELSE '[]'::jsonb END,
                    CASE WHEN jsonb_typeof(proposed.value -> 'strap_sourcing') = 'object'
                      THEN proposed.value -> 'strap_sourcing'
                      ELSE COALESCE(soi.strap_sourcing, '{}'::jsonb) END
                  ) IS DISTINCT FROM private.strap_colors_neutrality_shape(
                    COALESCE(soi.strap_colors, '[]'::jsonb),
                    COALESCE(soi.strap_sourcing, '{}'::jsonb)
                  )
             THEN 'tiras do item' END,
        CASE WHEN proposed.value ? 'strap_sourcing'
              AND (CASE WHEN jsonb_typeof(proposed.value -> 'strap_sourcing') = 'object'
                     THEN proposed.value -> 'strap_sourcing' ELSE NULL END)
                  IS DISTINCT FROM soi.strap_sourcing
             THEN 'origem das tiras' END,
        CASE WHEN proposed.value ? 'selected_terceirizacao_ids'
              AND (CASE WHEN jsonb_typeof(proposed.value -> 'selected_terceirizacao_ids') = 'array'
                     THEN ARRAY(SELECT NULLIF(s, '')::uuid
                                  FROM jsonb_array_elements_text(
                                    proposed.value -> 'selected_terceirizacao_ids') AS t(s)
                                 WHERE NULLIF(s, '') IS NOT NULL)
                     ELSE '{}'::uuid[] END)
                  IS DISTINCT FROM COALESCE(soi.selected_terceirizacao_ids, '{}'::uuid[])
             THEN 'terceirização' END,
        CASE WHEN proposed.value ? 'terceirizacao_quantities'
              AND (CASE WHEN jsonb_typeof(proposed.value -> 'terceirizacao_quantities') = 'object'
                     THEN proposed.value -> 'terceirizacao_quantities' ELSE '{}'::jsonb END)
                  IS DISTINCT FROM COALESCE(soi.terceirizacao_quantities, '{}'::jsonb)
             THEN 'quantidades de terceirização' END,
        CASE WHEN proposed.value ? 'outsourced_sectors'
              AND (CASE WHEN jsonb_typeof(proposed.value -> 'outsourced_sectors') = 'object'
                     THEN proposed.value -> 'outsourced_sectors' ELSE '{}'::jsonb END)
                  IS DISTINCT FROM COALESCE(soi.outsourced_sectors, '{}'::jsonb)
             THEN 'setores terceirizados' END
      ], NULL) AS fields
      FROM public.sale_order_items soi
      JOIN LATERAL (
        SELECT item.value
          FROM jsonb_array_elements(p_items) AS item(value)
         WHERE item.value ->> 'id' = soi.id::text
         LIMIT 1
      ) proposed ON true
     WHERE soi.sale_order_id = p_sale_order_id
       AND soi.production_excluded_at IS NULL
       AND soi.reference_id IS NOT NULL
    ) x
   WHERE cardinality(x.fields) > 0;

  IF cardinality(v_header_fields) > 0 THEN
    v_partes := v_partes || array_to_string(v_header_fields, ', ')::text;
  END IF;

  SELECT v_partes || COALESCE(array_agg(
           'item ' || COALESCE(NULLIF(btrim(it.value ->> 'color'), ''), 'sem cor')
           || ' (' || array_to_string(ARRAY(
                SELECT jsonb_array_elements_text(it.value -> 'fields')), ', ') || ')'
         ), '{}'::text[])
    INTO v_partes
    FROM jsonb_array_elements(v_items) AS it(value);

  RETURN jsonb_build_object(
    'summary', NULLIF(array_to_string(v_partes, '; '), ''),
    'header_fields', to_jsonb(v_header_fields),
    'items', v_items
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.sale_order_packaging_moves_in_tx(p_sale_order_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- Movimentos de embalagem gerados NESTA transação para as OPs do PV.
  WITH mv AS (
    SELECT bt.id AS box_type_id, bt.nome AS box_name,
           sum(CASE WHEN sm.movement_type = 'in' THEN sm.quantity ELSE 0 END) AS restored,
           sum(CASE WHEN sm.movement_type = 'out' THEN sm.quantity ELSE 0 END) AS debited
      FROM public.stock_movements sm
      JOIN public.orders o ON o.id = sm.order_id
      JOIN public.box_types bt ON bt.id = sm.product_id
     WHERE o.sale_order_id = p_sale_order_id
       AND sm.created_at = now()
     GROUP BY bt.id, bt.nome
  ), plan AS (
    SELECT p.box_type_id, max(p.box_name) AS box_name,
           sum(GREATEST(COALESCE(p.required_quantity, 0) - COALESCE(p.actual_debited, 0), 0)) AS shortfall
      FROM public.orders o
      CROSS JOIN LATERAL public.plan_packaging_for_order(o.id) p
     WHERE o.sale_order_id = p_sale_order_id
       AND o.deleted_at IS NULL
       AND o.status IN ('Reservado', 'Em Produção')
       AND p.box_type_id IS NOT NULL
     GROUP BY p.box_type_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'box_type_id', COALESCE(mv.box_type_id, plan.box_type_id),
           'box_name', COALESCE(mv.box_name, plan.box_name),
           'restored_qty', COALESCE(mv.restored, 0),
           'debited_qty', COALESCE(mv.debited, 0),
           'shortfall_qty', COALESCE(plan.shortfall, 0),
           'stock_after', (SELECT bt.quantity FROM public.box_types bt
                            WHERE bt.id = COALESCE(mv.box_type_id, plan.box_type_id))
         ) ORDER BY COALESCE(mv.box_name, plan.box_name)), '[]'::jsonb)
    FROM mv FULL JOIN plan ON plan.box_type_id = mv.box_type_id
   WHERE COALESCE(mv.restored, 0) > 0 OR COALESCE(mv.debited, 0) > 0
      OR COALESCE(plan.shortfall, 0) > 0;
$function$;

CREATE OR REPLACE FUNCTION public.apply_sale_order_production_neutral_update(p_sale_order_id uuid, p_header jsonb, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_total numeric;
  v_so public.sale_orders%ROWTYPE;
  v_mode text;
  v_grouping text;
  v_packaging jsonb := NULL;
BEGIN
  -- pv_header_save_skips_op_rewrite_20270101024100
  PERFORM public.apply_sale_order_documentary_header(p_sale_order_id, p_header);

  -- pv_embalagem_sem_cancelar_op_20270102011000
  SELECT * INTO v_so FROM public.sale_orders so WHERE so.id = p_sale_order_id FOR UPDATE;
  v_mode := CASE WHEN p_header ? 'packaging_mode'
                 THEN NULLIF(lower(btrim(p_header ->> 'packaging_mode')), '') END;
  v_grouping := CASE WHEN p_header ? 'box_grouping'
                     THEN NULLIF(btrim(p_header ->> 'box_grouping'), '') END;
  IF (v_mode IS NOT NULL AND v_mode IS DISTINCT FROM v_so.packaging_mode)
     OR (v_grouping IS NOT NULL AND v_grouping IS DISTINCT FROM v_so.box_grouping) THEN
    IF v_so.status IN ('Faturado', 'Finalizado s/ NF', 'Expedido', 'Cancelado', 'Concluído') THEN
      RAISE EXCEPTION 'Status % não permite alterar embalagem', v_so.status
        USING ERRCODE = 'PZ119';
    END IF;
    IF v_mode IS NOT NULL AND v_mode NOT IN (
      'individual_master', 'colmeia', 'individual_fitilho', 'individual_amarrado'
    ) THEN
      RAISE EXCEPTION 'Modo de embalagem inválido: %', v_mode USING ERRCODE = '22023';
    END IF;
    IF v_grouping IS NOT NULL AND v_grouping NOT IN ('grade', 'numeracao_unica') THEN
      RAISE EXCEPTION 'box_grouping inválido: %', v_grouping USING ERRCODE = '22023';
    END IF;
    -- O trigger trg_reconcile_packaging_on_sale_order_mode estorna/baixa.
    UPDATE public.sale_orders so
       SET packaging_mode = COALESCE(v_mode, so.packaging_mode),
           box_grouping = COALESCE(v_grouping, so.box_grouping),
           updated_at = now()
     WHERE so.id = p_sale_order_id;
    IF v_mode IS NOT NULL AND v_mode IS DISTINCT FROM v_so.packaging_mode THEN
      v_packaging := jsonb_build_object(
        'previous_packaging_mode', v_so.packaging_mode,
        'packaging_mode', v_mode,
        'lines', public.sale_order_packaging_moves_in_tx(p_sale_order_id)
      );
    END IF;
  END IF;

  IF jsonb_typeof(p_items) = 'array' THEN
    UPDATE public.sale_order_items soi
       SET unit_price = COALESCE(
             NULLIF(item.value ->> 'unit_price', '')::numeric,
             soi.unit_price
           ),
           observation = CASE
             WHEN item.value ? 'observation'
               THEN NULLIF(item.value ->> 'observation', '')
             ELSE soi.observation
           END
      FROM jsonb_array_elements(p_items) AS item(value)
     WHERE soi.sale_order_id = p_sale_order_id
       AND soi.id = NULLIF(item.value ->> 'id', '')::uuid;
  END IF;

  v_total := public.recalc_sale_order_total(p_sale_order_id);

  RETURN jsonb_build_object(
    'production_neutral', true,
    'order_id', p_sale_order_id,
    'total', v_total,
    'packaging_reconcile', v_packaging
  );
END;
$function$;

-- Prévia SEM efeito: aplica a troca numa subtransação, lê o que o
-- reconciliador estornaria/baixaria e desfaz tudo.
CREATE OR REPLACE FUNCTION public.preview_sale_order_packaging_change(p_sale_order_id uuid, p_packaging_mode text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_mode text := lower(btrim(COALESCE(p_packaging_mode, '')));
  v_from text;
  v_lines jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Usuário não aprovado' USING ERRCODE = '42501';
  END IF;
  IF v_mode NOT IN ('individual_master', 'colmeia', 'individual_fitilho', 'individual_amarrado') THEN
    RAISE EXCEPTION 'Modo de embalagem inválido: %', p_packaging_mode USING ERRCODE = '22023';
  END IF;
  SELECT so.packaging_mode INTO v_from FROM public.sale_orders so WHERE so.id = p_sale_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido de venda não encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_from IS NOT DISTINCT FROM v_mode THEN
    RETURN jsonb_build_object('packaging_mode', v_mode, 'previous_packaging_mode', v_from,
                              'unchanged', true, 'lines', '[]'::jsonb);
  END IF;
  BEGIN
    PERFORM set_config('app.sale_order_command_internal', '1', true);
    UPDATE public.sale_orders so SET packaging_mode = v_mode WHERE so.id = p_sale_order_id;
    v_lines := public.sale_order_packaging_moves_in_tx(p_sale_order_id);
    RAISE EXCEPTION 'preview rollback' USING ERRCODE = 'PZ199';
  EXCEPTION WHEN SQLSTATE 'PZ199' THEN
    NULL;
  END;
  RETURN jsonb_build_object('packaging_mode', v_mode, 'previous_packaging_mode', v_from,
                            'unchanged', false, 'lines', v_lines);
END;
$function$;

REVOKE ALL ON FUNCTION public.sale_order_packaging_moves_in_tx(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.preview_sale_order_packaging_change(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.preview_sale_order_packaging_change(uuid, text) TO authenticated;
