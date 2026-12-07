-- Troca de cor da tira em PV ainda não faturado.
--
-- O front passou a enviar color_mode=select_on_order, mas
-- prepare_sale_order_item_internal_straps regrava o color_mode da ficha
-- (follow_main) e a cor principal. A demanda comprometida
-- (resolve_committed_strap_identity) devolve a variante antiga enquanto
-- existir demanda corrente, então comprar pronto grava PRETO no item e a
-- demanda nova continua CRISTAL.
--
-- Um save sem mudança de identidade ainda enfileirava item_updated: o job
-- reescrevia o correlation_id, supersedia demandas e o reconcile mexia em
-- OC/reserva de outros PVs, inclusive com data no passado.
--
-- Idempotente. Sem tabela nova.
-- Marcador: troca_cor_tira_pv_aberto_20270109050000

CREATE OR REPLACE FUNCTION public.strap_date_not_past(p_date date)
RETURNS date
LANGUAGE sql
STABLE
AS $$
  SELECT CASE
    WHEN p_date IS NULL THEN NULL
    WHEN p_date < CURRENT_DATE THEN CURRENT_DATE
    ELSE p_date
  END;
$$;

COMMENT ON FUNCTION public.strap_date_not_past(date) IS
  'troca_cor_tira_pv_aberto_20270109050000: data recalculada nunca fica no passado.';

-- Troca de cor: o prazo novo não fica no passado nem mais cedo que o já gravado.
CREATE OR REPLACE FUNCTION public.strap_color_change_date(p_computed date, p_existing date)
RETURNS date
LANGUAGE sql
STABLE
AS $$
  SELECT CASE
    WHEN p_existing IS NULL THEN public.strap_date_not_past(p_computed)
    WHEN p_computed IS NULL THEN p_existing
    ELSE GREATEST(p_existing, public.strap_date_not_past(p_computed))
  END;
$$;

COMMENT ON FUNCTION public.strap_color_change_date(date, date) IS
  'troca_cor_tira_pv_aberto_20270109050000: troca de cor não antecipa prazo nem joga data no passado.';

CREATE OR REPLACE FUNCTION public.strap_measure_is_overlock_5mm(p_measure_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1
      FROM public.artisanal_strap_measures measure
      JOIN public.artisanal_strap_types strap_type
        ON strap_type.id = measure.strap_type_id
     WHERE measure.id = p_measure_id
       AND strap_type.name_norm = 'tira overlock'
       AND measure.finished_width_mm = 5
  );
END;
$$;

REVOKE ALL ON FUNCTION public.strap_measure_is_overlock_5mm(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.strap_measure_is_overlock_5mm(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.strap_prepare_color_mode(
  p_identity_basis text,
  p_sheet_color_mode text,
  p_incoming_color_mode text,
  p_incoming_color_id text,
  p_order_status text
)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN coalesce(p_identity_basis, 'reference_base') = 'finished_product_group'
      THEN 'select_on_order'
    WHEN nullif(p_incoming_color_mode, '') = 'select_on_order'
         AND nullif(p_incoming_color_id, '') IS NOT NULL
         AND (
           p_order_status IS NULL
           OR p_order_status IN ('Rascunho', 'Pendente', 'Aprovado', 'Em Produção')
         )
      THEN 'select_on_order'
    ELSE coalesce(nullif(p_sheet_color_mode, ''), 'follow_main')
  END;
$$;

COMMENT ON FUNCTION public.strap_prepare_color_mode(text, text, text, text, text) IS
  'troca_cor_tira_pv_aberto_20270109050000: select_on_order do PV vence follow_main da ficha enquanto o pedido está aberto.';

CREATE OR REPLACE FUNCTION public.strap_demand_line_has_physical_fact(
  p_sale_order_item_id uuid,
  p_technical_strap_line_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1
      FROM public.sale_order_strap_demands demand
     WHERE demand.sale_order_item_id = p_sale_order_item_id
       AND demand.technical_strap_line_id = p_technical_strap_line_id
       AND demand.is_current
       AND (
         coalesce(demand.fulfilled_m, 0) > 0
         OR EXISTS (
           SELECT 1
             FROM public.material_reservations reservation
            WHERE reservation.sale_order_strap_demand_id = demand.id
              AND (
                coalesce(reservation.quantity_consumed, 0) > 0
                OR reservation.status IN ('consumed', 'partially_consumed')
              )
         )
         OR EXISTS (
           SELECT 1
             FROM public.service_order_items item
            WHERE item.sale_order_strap_demand_id = demand.id
              AND (
                item.delivered_at IS NOT NULL
                OR coalesce(item.delivered_qty, 0) > 0
                OR coalesce(item.line_status, '') ~* 'recebid|entregue'
              )
         )
         OR EXISTS (
           SELECT 1
             FROM public.purchase_demand_contributions contribution
            WHERE contribution.sale_order_strap_demand_id = demand.id
              AND coalesce(contribution.accepted_quantity_stock_unit, 0) > 0
         )
       )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.strap_demand_line_has_physical_fact(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.strap_demand_line_has_physical_fact(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.strap_item_identity_changed(
  p_old_colors jsonb,
  p_old_sourcing jsonb,
  p_new_colors jsonb,
  p_new_sourcing jsonb
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  WITH old_lines AS (
    SELECT coalesce(line.value ->> 'technical_strap_line_id', line.value ->> 'id') AS line_id,
           line.value AS line
      FROM jsonb_array_elements(coalesce(p_old_colors, '[]'::jsonb)) line(value)
  ),
  new_lines AS (
    SELECT coalesce(line.value ->> 'technical_strap_line_id', line.value ->> 'id') AS line_id,
           line.value AS line
      FROM jsonb_array_elements(coalesce(p_new_colors, '[]'::jsonb)) line(value)
  )
  SELECT EXISTS (
    SELECT 1
      FROM old_lines
      FULL JOIN new_lines USING (line_id)
     WHERE old_lines.line_id IS NULL
        OR new_lines.line_id IS NULL
        OR coalesce(old_lines.line ->> 'color_id', '')
           IS DISTINCT FROM coalesce(new_lines.line ->> 'color_id', '')
        OR coalesce(old_lines.line ->> 'pv_origem', '')
           IS DISTINCT FROM coalesce(new_lines.line ->> 'pv_origem', '')
        OR coalesce(old_lines.line ->> 'color_mode', '')
           IS DISTINCT FROM coalesce(new_lines.line ->> 'color_mode', '')
        OR coalesce(old_lines.line ->> 'base_group_id', '')
           IS DISTINCT FROM coalesce(new_lines.line ->> 'base_group_id', '')
        OR coalesce(old_lines.line ->> 'measure_id', '')
           IS DISTINCT FROM coalesce(new_lines.line ->> 'measure_id', '')
        OR coalesce(old_lines.line ->> 'strap_type_id', '')
           IS DISTINCT FROM coalesce(new_lines.line ->> 'strap_type_id', '')
        OR coalesce(old_lines.line ->> 'group_id', '')
           IS DISTINCT FROM coalesce(new_lines.line ->> 'group_id', '')
        OR coalesce(old_lines.line ->> 'identity_group_id', '')
           IS DISTINCT FROM coalesce(new_lines.line ->> 'identity_group_id', '')
        OR coalesce(old_lines.line -> 'consumption', 'null'::jsonb)
           IS DISTINCT FROM coalesce(new_lines.line -> 'consumption', 'null'::jsonb)
        OR coalesce(old_lines.line -> 'consumption_per_size', 'null'::jsonb)
           IS DISTINCT FROM coalesce(new_lines.line -> 'consumption_per_size', 'null'::jsonb)
        OR coalesce(p_old_sourcing -> old_lines.line_id ->> 'source_mode', '')
           IS DISTINCT FROM coalesce(p_new_sourcing -> new_lines.line_id ->> 'source_mode', '')
        OR coalesce(p_old_sourcing -> old_lines.line_id ->> 'color_id', '')
           IS DISTINCT FROM coalesce(p_new_sourcing -> new_lines.line_id ->> 'color_id', '')
        OR coalesce(p_old_sourcing -> old_lines.line_id ->> 'finished_product_id', '')
           IS DISTINCT FROM coalesce(p_new_sourcing -> new_lines.line_id ->> 'finished_product_id', '')
        OR coalesce(p_old_sourcing -> old_lines.line_id ->> 'strap_variant_id', '')
           IS DISTINCT FROM coalesce(p_new_sourcing -> new_lines.line_id ->> 'strap_variant_id', '')
  );
$$;

COMMENT ON FUNCTION public.strap_item_identity_changed(jsonb, jsonb, jsonb, jsonb) IS
  'troca_cor_tira_pv_aberto_20270109050000: rótulo e chave extra não são mudança. Cor, origem e sourcing sim.';

-- Prova das funções puras. Não grava pedido.
DO $selftest$
BEGIN
  IF public.strap_prepare_color_mode(
       'reference_base', 'follow_main', 'select_on_order',
       'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Aprovado'
     ) IS DISTINCT FROM 'select_on_order' THEN
    RAISE EXCEPTION 'follow_main não honrou select_on_order em Aprovado';
  END IF;
  IF public.strap_prepare_color_mode(
       'reference_base', 'follow_main', 'select_on_order',
       'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Faturado'
     ) IS DISTINCT FROM 'follow_main' THEN
    RAISE EXCEPTION 'Faturado aceitou select_on_order';
  END IF;
  IF public.strap_prepare_color_mode(
       'finished_product_group', 'follow_main', NULL, NULL, 'Rascunho'
     ) IS DISTINCT FROM 'select_on_order' THEN
    RAISE EXCEPTION 'comprar pronto não ficou select_on_order';
  END IF;
  IF public.strap_date_not_past(DATE '2020-01-01') IS DISTINCT FROM CURRENT_DATE THEN
    RAISE EXCEPTION 'data no passado não foi para hoje';
  END IF;
  IF public.strap_date_not_past(CURRENT_DATE + 3) IS DISTINCT FROM CURRENT_DATE + 3 THEN
    RAISE EXCEPTION 'data futura foi alterada';
  END IF;
  IF public.strap_item_identity_changed(
       jsonb_build_array(jsonb_build_object(
         'technical_strap_line_id', '11111111-1111-4111-8111-111111111111',
         'color_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
         'color_mode', 'follow_main',
         'group_name', 'MEIA CANA'
       )),
       '{}'::jsonb,
       jsonb_build_array(jsonb_build_object(
         'technical_strap_line_id', '11111111-1111-4111-8111-111111111111',
         'color_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
         'color_mode', 'follow_main',
         'group_name', 'OUTRO RÓTULO'
       )),
       '{}'::jsonb
     ) THEN
    RAISE EXCEPTION 'rótulo sozinho disparou mudança';
  END IF;
  IF NOT public.strap_item_identity_changed(
       jsonb_build_array(jsonb_build_object(
         'technical_strap_line_id', '11111111-1111-4111-8111-111111111111',
         'color_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
         'color_mode', 'follow_main'
       )),
       '{}'::jsonb,
       jsonb_build_array(jsonb_build_object(
         'technical_strap_line_id', '11111111-1111-4111-8111-111111111111',
         'color_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
         'color_mode', 'select_on_order'
       )),
       '{}'::jsonb
     ) THEN
    RAISE EXCEPTION 'troca de cor não disparou mudança';
  END IF;
  IF NOT public.strap_item_identity_changed(
       jsonb_build_array(jsonb_build_object(
         'technical_strap_line_id', '11111111-1111-4111-8111-111111111111',
         'measure_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
         'consumption', '1'
       )),
       '{}'::jsonb,
       jsonb_build_array(jsonb_build_object(
         'technical_strap_line_id', '11111111-1111-4111-8111-111111111111',
         'measure_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
         'consumption', '2'
       )),
       '{}'::jsonb
     ) THEN
    RAISE EXCEPTION 'medida ou consumo não disparou mudança';
  END IF;
  IF public.strap_color_change_date(DATE '2026-12-04', DATE '2026-12-11')
       IS DISTINCT FROM DATE '2026-12-11' THEN
    RAISE EXCEPTION 'troca de cor antecipou o prazo';
  END IF;
  IF public.strap_color_change_date(DATE '2026-11-25', DATE '2026-12-02')
       < DATE '2026-12-02' THEN
    RAISE EXCEPTION 'troca de cor puxou a data para o passado';
  END IF;
END;
$selftest$;

-- prepare: select_on_order do PV vence a ficha; fábrica só na overlock;
-- tira consumida/recebida não troca de cor.
DO $patch_prepare$
DECLARE
  v_def text;
  v_old text;
  v_new text;
  v_hits integer;
BEGIN
  IF to_regprocedure('public.prepare_sale_order_item_internal_straps(jsonb)') IS NULL THEN
    RAISE EXCEPTION 'prepare_sale_order_item_internal_straps ausente; a migration não pode passar sem corrigir';
  END IF;
  v_def := pg_get_functiondef('public.prepare_sale_order_item_internal_straps(jsonb)'::regprocedure);
  IF position('troca_cor_tira_pv_aberto_20270109050000' IN v_def) > 0 THEN
    RETURN;
  END IF;

  v_old := $old$    v_color_mode := CASE
      WHEN v_sheet_basis = 'finished_product_group' THEN 'select_on_order'
      ELSE coalesce(nullif(v_sheet_line ->> 'color_mode', ''), 'follow_main')
    END;$old$;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'prepare: âncora de color_mode não encontrada (hits=%); revise 20270109050000', v_hits;
  END IF;
  v_new := $new$    -- troca_cor_tira_pv_aberto_20270109050000
    IF v_current_found
       AND (
         nullif(v_line ->> 'color_id', '') IS DISTINCT FROM (
           SELECT nullif(old_line.value ->> 'color_id', '')
             FROM jsonb_array_elements(coalesce(v_current.strap_colors, '[]'::jsonb)) old_line(value)
            WHERE coalesce(old_line.value ->> 'technical_strap_line_id', old_line.value ->> 'id') = v_line_id::text
            LIMIT 1
         )
         OR coalesce(v_line ->> 'pv_origem', '') IS DISTINCT FROM coalesce((
           SELECT nullif(old_line.value ->> 'pv_origem', '')
             FROM jsonb_array_elements(coalesce(v_current.strap_colors, '[]'::jsonb)) old_line(value)
            WHERE coalesce(old_line.value ->> 'technical_strap_line_id', old_line.value ->> 'id') = v_line_id::text
            LIMIT 1
         ), '')
       )
       AND public.strap_demand_line_has_physical_fact(v_current.id, v_line_id) THEN
      RAISE EXCEPTION 'Esta tira já foi consumida ou recebida. A cor e a origem ficam somente para leitura.'
        USING ERRCODE = 'check_violation';
    END IF;
    IF coalesce(v_line ->> 'pv_origem', '') = 'fabrica'
       AND coalesce(v_line ->> 'pv_origem', '') IS DISTINCT FROM coalesce((
         SELECT nullif(old_line.value ->> 'pv_origem', '')
           FROM jsonb_array_elements(coalesce(v_current.strap_colors, '[]'::jsonb)) old_line(value)
          WHERE coalesce(old_line.value ->> 'technical_strap_line_id', old_line.value ->> 'id') = v_line_id::text
          LIMIT 1
       ), '')
       AND NOT public.strap_measure_is_overlock_5mm(v_measure_id) THEN
      RAISE EXCEPTION 'Só a overlock 5 mm pode ser de fábrica.'
        USING ERRCODE = 'check_violation';
    END IF;
    v_color_mode := public.strap_prepare_color_mode(
      v_sheet_basis,
      v_sheet_line ->> 'color_mode',
      v_line ->> 'color_mode',
      v_line ->> 'color_id',
      v_current_order_status
    );$new$;
  v_def := replace(v_def, v_old, v_new);
  EXECUTE v_def;
END;
$patch_prepare$;

-- Writer: jsonb diferente só de rótulo não enfileira demanda.
DO $patch_writer$
DECLARE
  v_def text;
  v_old text;
  v_new text;
  v_hits integer;
BEGIN
  IF to_regprocedure('public.update_sale_order_with_teardown_pre_09100(uuid,jsonb,jsonb,uuid[])') IS NULL THEN
    RAISE EXCEPTION 'update_sale_order_with_teardown_pre_09100 ausente; a migration não pode passar sem corrigir';
  END IF;
  v_def := pg_get_functiondef('public.update_sale_order_with_teardown_pre_09100(uuid,jsonb,jsonb,uuid[])'::regprocedure);
  IF position('troca_cor_tira_pv_aberto_20270109050000' IN v_def) > 0 THEN
    RETURN;
  END IF;
  v_old := $old$          OR (
            v_item ? 'strap_colors'
            AND coalesce(v_item -> 'strap_colors', '[]'::jsonb)
                IS DISTINCT FROM coalesce(v_current.strap_colors, '[]'::jsonb)
          )
          OR (
            v_item ? 'strap_sourcing'
            AND coalesce(v_item -> 'strap_sourcing', '{}'::jsonb)
                IS DISTINCT FROM coalesce(v_current.strap_sourcing, '{}'::jsonb)
          )$old$;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'writer: âncora de strap_colors não encontrada (hits=%); revise 20270109050000', v_hits;
  END IF;
  v_new := $new$          -- troca_cor_tira_pv_aberto_20270109050000
          OR public.strap_item_identity_changed(
               v_current.strap_colors,
               v_current.strap_sourcing,
               CASE WHEN v_item ? 'strap_colors'
                 THEN v_item -> 'strap_colors'
                 ELSE v_current.strap_colors END,
               CASE WHEN v_item ? 'strap_sourcing'
                 THEN v_item -> 'strap_sourcing'
                 ELSE v_current.strap_sourcing END
             )$new$;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_writer$;

-- Demanda corrente não esconde a cor nova do sourcing.
DO $patch_identity$
DECLARE
  v_def text;
  v_old text;
  v_new text;
  v_hits integer;
BEGIN
  IF to_regprocedure('private.resolve_committed_strap_identity(uuid,uuid,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'resolve_committed_strap_identity ausente; a migration não pode passar sem corrigir';
  END IF;
  v_def := pg_get_functiondef('private.resolve_committed_strap_identity(uuid,uuid,jsonb)'::regprocedure);
  IF position('troca_cor_tira_pv_aberto_20270109050000' IN v_def) > 0 THEN
    RETURN;
  END IF;
  v_old := $old$    RETURN pg_catalog.jsonb_build_object(
      'valid', true,
      'snapshot_source', 'demand',$old$;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'resolve_committed: âncora da demanda não encontrada (hits=%); revise 20270109050000', v_hits;
  END IF;
  v_new := $new$    -- troca_cor_tira_pv_aberto_20270109050000
    v_selection := COALESCE(
      p_strap_sourcing -> p_technical_strap_line_id::text,
      '{}'::jsonb
    );
    IF pg_catalog.jsonb_typeof(v_selection) = 'object'
       AND NOT public.strap_demand_line_has_physical_fact(
         p_sale_order_item_id, p_technical_strap_line_id)
       AND (
         (public.try_parse_uuid(v_selection ->> 'finished_product_id') IS NOT NULL
          AND public.try_parse_uuid(v_selection ->> 'finished_product_id')
              IS DISTINCT FROM v_demand.finished_product_id)
         OR (public.try_parse_uuid(v_selection ->> 'strap_variant_id') IS NOT NULL
          AND public.try_parse_uuid(v_selection ->> 'strap_variant_id')
              IS DISTINCT FROM v_demand.strap_variant_id)
         OR (public.try_parse_uuid(v_selection ->> 'color_id') IS NOT NULL
          AND public.try_parse_uuid(v_selection ->> 'color_id') IS DISTINCT FROM (
            SELECT variant.color_id
              FROM public.artisanal_strap_variants variant
             WHERE variant.id = v_demand.strap_variant_id
          ))
       )     THEN
      PERFORM 1;
    ELSE
    RETURN pg_catalog.jsonb_build_object(
      'valid', true,
      'snapshot_source', 'demand',$new$;
  v_def := replace(v_def, v_old, v_new);
  -- Fecha o ELSE aberto antes do END IF do ELSIF count = 1.
  v_old := $old$      )
    );
  END IF;

  v_selection := COALESCE($old$;
  v_new := $new$      )
    );
    END IF;
  END IF;

  v_selection := COALESCE($new$;
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'resolve_committed: fechamento do ramo demanda não encontrado';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_identity$;

-- Job: linha com a mesma identidade não é reescrita e não entra no reconcile.
DO $patch_job$
DECLARE
  v_def text;
  v_old text;
  v_new text;
  v_hits integer;
BEGIN
  IF to_regprocedure('public.process_strap_demand_job(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'process_strap_demand_job ausente; a migration não pode passar sem corrigir';
  END IF;
  v_def := pg_get_functiondef('public.process_strap_demand_job(uuid,text)'::regprocedure);
  IF position('troca_cor_tira_pv_aberto_20270109050000' IN v_def) > 0 THEN
    RETURN;
  END IF;
  v_old := $old$        IF v_existing.id IS NOT NULL AND v_existing.payload_hash=v_line_hash THEN
          UPDATE public.sale_order_strap_demands SET correlation_id=v_job.correlation_id
           WHERE id=v_existing.id;
          v_affected:=array_append(v_affected,v_existing.strap_variant_id);
          CONTINUE;
        END IF;$old$;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'process_strap_demand_job: âncora do hash não encontrada (hits=%); revise 20270109050000', v_hits;
  END IF;
  v_new := $new$        -- troca_cor_tira_pv_aberto_20270109050000
        IF v_existing.id IS NOT NULL
           AND v_existing.source_mode IS NOT DISTINCT FROM v_source_mode
           AND v_existing.strap_variant_id IS NOT DISTINCT FROM v_variant_id
           AND v_existing.finished_product_id IS NOT DISTINCT FROM v_finished_product_id
           AND abs(coalesce(v_existing.gross_required_m, 0) - coalesce(v_gross, 0)) < 0.0001
           AND v_existing.required_at IS NOT DISTINCT FROM v_week.window_end
           AND v_existing.strap_start IS NOT DISTINCT FROM v_week.window_start
           AND v_existing.strap_deadline IS NOT DISTINCT FROM v_week.window_end
           AND v_existing.main_production_start IS NOT DISTINCT FROM v_main_start THEN
          CONTINUE;
        END IF;
        IF v_existing.id IS NOT NULL AND v_existing.payload_hash=v_line_hash THEN
          CONTINUE;
        END IF;$new$;
  v_def := replace(v_def, v_old, v_new);

  v_old := $old$          v_carry_fulfilled,v_carry_cancelled,v_week.window_end,
          v_main_start,v_week.window_start,v_week.window_end,v_week.target_week,$old$;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'process_strap_demand_job: âncora das datas não encontrada (hits=%); revise 20270109050000', v_hits;
  END IF;
  v_new := $new$          v_carry_fulfilled,v_carry_cancelled,
          CASE WHEN v_existing.id IS NOT NULL
                AND (v_existing.strap_variant_id IS DISTINCT FROM v_variant_id
                     OR v_existing.finished_product_id IS DISTINCT FROM v_finished_product_id)
               THEN public.strap_color_change_date(v_week.window_end, v_existing.required_at)
               ELSE v_week.window_end END,
          CASE WHEN v_existing.id IS NOT NULL
                AND (v_existing.strap_variant_id IS DISTINCT FROM v_variant_id
                     OR v_existing.finished_product_id IS DISTINCT FROM v_finished_product_id)
               THEN public.strap_color_change_date(v_main_start, v_existing.main_production_start)
               ELSE v_main_start END,
          CASE WHEN v_existing.id IS NOT NULL
                AND (v_existing.strap_variant_id IS DISTINCT FROM v_variant_id
                     OR v_existing.finished_product_id IS DISTINCT FROM v_finished_product_id)
               THEN public.strap_color_change_date(v_week.window_start, v_existing.strap_start)
               ELSE v_week.window_start END,
          CASE WHEN v_existing.id IS NOT NULL
                AND (v_existing.strap_variant_id IS DISTINCT FROM v_variant_id
                     OR v_existing.finished_product_id IS DISTINCT FROM v_finished_product_id)
               THEN public.strap_color_change_date(v_week.window_end, v_existing.strap_deadline)
               ELSE v_week.window_end END,
          v_week.target_week,$new$;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_job$;

-- Linha de OC já existente só congela o prazo quando o recalculado cairia no passado.
-- Prazo futuro legítimo continua acompanhando. OC atrasada segue visível.
DO $patch_needed$
DECLARE
  v_def text;
  v_fn regprocedure;
  v_old text := 'needed_at = coalesce(strap_manual_needed_at,v_line.needed_at)';
  v_new text := $new$needed_at = CASE
                 WHEN strap_manual_needed_at IS NOT NULL THEN strap_manual_needed_at
                 WHEN v_line.needed_at < CURRENT_DATE AND needed_at IS NOT NULL THEN needed_at
                 ELSE v_line.needed_at
               END /* troca_cor_tira_pv_aberto_20270109050000 */$new$;
  v_hits integer;
  v_body text;
BEGIN
  SELECT p.oid::regprocedure INTO v_fn
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.prokind = 'f'
     AND position(
           v_old IN CASE
             WHEN p.prokind = 'f' THEN pg_get_functiondef(p.oid)
             ELSE ''
           END
         ) > 0
   LIMIT 1;
  IF v_fn IS NULL THEN
    RAISE EXCEPTION 'needed_at da OC: função âncora ausente; a migration não pode passar sem corrigir';
  END IF;
  v_def := pg_get_functiondef(v_fn);
  IF position('troca_cor_tira_pv_aberto_20270109050000' IN v_def) > 0 THEN
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  IF v_hits < 1 THEN
    RAISE EXCEPTION 'needed_at da OC: hits=%', v_hits;
  END IF;
  v_body := replace(v_def, v_old, v_new);
  EXECUTE v_body;
END;
$patch_needed$;

-- Sem gatilho global de reserva. O motor de tira já reserva só o disponível.
DO $drop_cap$
BEGIN
  IF to_regclass('public.material_reservations') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_zz_cap_strap_reservation_without_stock
      ON public.material_reservations;
  END IF;
END;
$drop_cap$;
DROP FUNCTION IF EXISTS public.tg_cap_strap_reservation_without_stock();

-- Motivo curto já gravado não bloqueia um save que não muda o override.
DO $patch_billing$
DECLARE
  v_def text;
  v_old text;
  v_new text;
  v_name text;
  v_fn regprocedure;
BEGIN
  FOREACH v_name IN ARRAY ARRAY[
    'public.preflight_sale_order_command(uuid,text,bigint,uuid,jsonb)',
    'public.execute_sale_order_command(uuid,text,bigint,text,jsonb,uuid)'
  ]
  LOOP
    v_fn := to_regprocedure(v_name);
    IF v_fn IS NULL THEN
      RAISE EXCEPTION '% ausente; a migration não pode passar sem corrigir', v_name;
    END IF;
    v_def := pg_get_functiondef(v_fn);
    IF position('troca_cor_tira_pv_aberto_20270109050000' IN v_def) > 0 THEN
      CONTINUE;
    END IF;
    v_old := $old$      IF v_billing_target_override
         AND length(COALESCE(v_billing_target_reason, '')) < 10 THEN$old$;
    v_new := $new$      IF v_billing_target_override
         AND length(COALESCE(v_billing_target_reason, '')) < 10
         AND (
           v_billing_target_override IS DISTINCT FROM COALESCE(v_so.manual_billing_override, false)
           OR NULLIF(btrim(COALESCE(v_billing_target_reason, '')), '')
              IS DISTINCT FROM NULLIF(btrim(COALESCE(v_so.manual_override_reason, '')), '')
         ) THEN
        -- troca_cor_tira_pv_aberto_20270109050000$new$;
    IF position(v_old IN v_def) > 0 THEN
      v_def := replace(v_def, v_old, v_new);
    END IF;
    v_old := $old$          IF v_manual_billing_override
             AND length(COALESCE(v_target_manual_override_reason, '')) < 10 THEN$old$;
    v_new := $new$          IF v_manual_billing_override
             AND length(COALESCE(v_target_manual_override_reason, '')) < 10
             AND (
               v_manual_billing_override IS DISTINCT FROM COALESCE(v_so.manual_billing_override, false)
               OR NULLIF(btrim(COALESCE(v_target_manual_override_reason, '')), '')
                  IS DISTINCT FROM NULLIF(btrim(COALESCE(v_so.manual_override_reason, '')), '')
             ) THEN
            -- troca_cor_tira_pv_aberto_20270109050000$new$;
    IF position(v_old IN v_def) > 0 THEN
      v_def := replace(v_def, v_old, v_new);
    END IF;
    IF position('troca_cor_tira_pv_aberto_20270109050000' IN v_def) = 0 THEN
      RAISE EXCEPTION '% não tinha a guarda de motivo do override', v_name;
    END IF;
    EXECUTE v_def;
  END LOOP;
END;
$patch_billing$;

-- Variante ativa do SKU acabado. Comprar pronto pode chegar sem strap_variant_id.
CREATE OR REPLACE FUNCTION public.strap_variant_id_for_finished_product(p_finished_product_id uuid)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF p_finished_product_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT variant.id
    INTO v_id
    FROM public.artisanal_strap_variants variant
   WHERE variant.finished_product_id = p_finished_product_id
     AND variant.status = 'active'
   ORDER BY variant.purchase_enabled DESC, variant.id
   LIMIT 1;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.strap_variant_id_for_finished_product(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.strap_variant_id_for_finished_product(uuid) TO authenticated, service_role;

-- Tira interna: select_on_order com cor própria não é divergência da ficha.
CREATE OR REPLACE FUNCTION public.strap_reference_base_color_ok(
  p_color_mode text,
  p_line_color uuid,
  p_main_color uuid
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_color_mode = 'select_on_order' THEN p_line_color IS NOT NULL
    WHEN p_color_mode = 'follow_main' THEN p_line_color IS NOT NULL
      AND p_line_color IS NOT DISTINCT FROM p_main_color
    ELSE false
  END;
$$;

DO $color_ok$
BEGIN
  IF public.strap_reference_base_color_ok(
       'select_on_order',
       'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'::uuid,
       'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid
     ) IS NOT TRUE THEN
    RAISE EXCEPTION 'tira interna não aceitou a cor escolhida no PV';
  END IF;
  IF public.strap_reference_base_color_ok(
       'follow_main',
       'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'::uuid,
       'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid
     ) IS NOT FALSE THEN
    RAISE EXCEPTION 'follow_main aceitou cor diferente da principal';
  END IF;
END;
$color_ok$;

CREATE OR REPLACE FUNCTION public.strap_factory_origin_preflight_blockers(
  p_sale_order_id uuid,
  p_items jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_item jsonb;
  v_line jsonb;
  v_line_id text;
  v_stored text;
  v_measure uuid;
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RETURN '[]'::jsonb;
  END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    IF jsonb_typeof(v_item -> 'strap_colors') IS DISTINCT FROM 'array' THEN
      CONTINUE;
    END IF;
    FOR v_line IN SELECT value FROM jsonb_array_elements(v_item -> 'strap_colors')
    LOOP
      IF coalesce(v_line ->> 'pv_origem', '') IS DISTINCT FROM 'fabrica' THEN
        CONTINUE;
      END IF;
      v_line_id := coalesce(v_line ->> 'technical_strap_line_id', v_line ->> 'id');
      v_stored := NULL;
      IF nullif(v_item ->> 'id', '') IS NOT NULL AND to_regclass('public.sale_order_items') IS NOT NULL THEN
        SELECT nullif(old_line.value ->> 'pv_origem', '')
          INTO v_stored
          FROM public.sale_order_items item
          CROSS JOIN LATERAL jsonb_array_elements(
            coalesce(item.strap_colors, '[]'::jsonb)
          ) old_line(value)
         WHERE item.id = nullif(v_item ->> 'id', '')::uuid
           AND item.sale_order_id = p_sale_order_id
           AND coalesce(old_line.value ->> 'technical_strap_line_id', old_line.value ->> 'id') = v_line_id
         LIMIT 1;
      END IF;
      IF coalesce(v_stored, '') = 'fabrica' THEN
        CONTINUE;
      END IF;
      BEGIN
        v_measure := nullif(v_line ->> 'measure_id', '')::uuid;
      EXCEPTION WHEN OTHERS THEN
        v_measure := NULL;
      END;
      IF NOT public.strap_measure_is_overlock_5mm(v_measure) THEN
        RETURN jsonb_build_array(jsonb_build_object(
          'code', 'strap_factory_not_overlock',
          'scope', 'commercial',
          'message', 'Só a overlock 5 mm pode ser de fábrica.',
          'overridable', false
        ));
      END IF;
    END LOOP;
  END LOOP;
  RETURN '[]'::jsonb;
END;
$$;

REVOKE ALL ON FUNCTION public.strap_factory_origin_preflight_blockers(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.strap_factory_origin_preflight_blockers(uuid, jsonb) TO authenticated, service_role;

-- Guarda de alinhamento: color_mode do PV aberto vence o da ficha.
DO $patch_align$
DECLARE
  v_def text;
  v_old text := $old$    v_color_mode := CASE
      WHEN v_basis = 'finished_product_group' THEN 'select_on_order'
      ELSE coalesce(nullif(v_sheet_line ->> 'color_mode', ''), 'follow_main')
    END;$old$;
  v_new text := $new$    -- troca_cor_tira_pv_aberto_20270109050000
    v_color_mode := public.strap_prepare_color_mode(
      v_basis,
      v_sheet_line ->> 'color_mode',
      v_line ->> 'color_mode',
      v_line ->> 'color_id',
      (SELECT so.status FROM public.sale_orders so WHERE so.id = NEW.sale_order_id)
    );$new$;
  v_hits integer;
BEGIN
  IF to_regprocedure('public.tg_validate_sale_order_item_strap_color_alignment()') IS NULL THEN
    RAISE EXCEPTION 'tg_validate_sale_order_item_strap_color_alignment ausente; a migration não pode passar sem corrigir';
  END IF;
  v_def := pg_get_functiondef('public.tg_validate_sale_order_item_strap_color_alignment()'::regprocedure);
  IF position('strap_prepare_color_mode' IN v_def) > 0 THEN
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'guarda: âncora de color_mode não encontrada (hits=%)', coalesce(v_hits, 0);
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_align$;

-- Preview: a cor escolhida no PV não vira reference_base_intent_mismatch.
DO $patch_preview$
DECLARE
  v_fn regprocedure;
  v_def text;
  v_old text := $old$    v_line_color_mode := CASE
      WHEN v_line_basis = 'finished_product_group' THEN 'select_on_order'
      WHEN coalesce(nullif(v_sheet_line ->> 'color_mode', ''), 'follow_main')
           = 'select_on_order' THEN 'select_on_order'
      ELSE 'follow_main'
    END;$old$;
  v_new text := $new$    -- troca_cor_tira_pv_aberto_20270109050000
    v_line_color_mode := public.strap_prepare_color_mode(
      v_line_basis,
      v_sheet_line ->> 'color_mode',
      (
        SELECT line.value ->> 'color_mode'
          FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(p_item -> 'strap_colors') = 'array'
              THEN p_item -> 'strap_colors' ELSE '[]'::jsonb END
          ) line(value)
         WHERE line.value ->> 'technical_strap_line_id' = v_line_id::text
         LIMIT 1
      ),
      v_line_color_id::text,
      (
        SELECT so.status
          FROM public.sale_orders so
          JOIN public.sale_order_items item ON item.sale_order_id = so.id
         WHERE item.id = public.try_parse_uuid(p_item ->> 'id')
      )
    );$new$;
  v_hits integer;
  v_patched integer := 0;
BEGIN
  FOR v_fn IN
    SELECT p.oid::regprocedure
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE p.prokind = 'f'
       AND n.nspname IN ('public', 'private')
       AND position(
             v_old IN CASE
               WHEN p.prokind = 'f' THEN pg_get_functiondef(p.oid)
               ELSE ''
             END
           ) > 0
  LOOP
    v_def := pg_get_functiondef(v_fn);
    IF position('strap_prepare_color_mode' IN v_def) > 0 THEN
      CONTINUE;
    END IF;
    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
    IF v_hits <> 1 THEN
      RAISE EXCEPTION '% : color_mode do preview achado % vezes', v_fn::text, v_hits;
    END IF;
    EXECUTE replace(v_def, v_old, v_new);
    v_patched := v_patched + 1;
  END LOOP;
  IF v_patched = 0 THEN
    RAISE EXCEPTION 'preview: âncora de color_mode não encontrada; a migration não pode passar sem corrigir';
  END IF;
END;
$patch_preview$;

-- Demanda corrente não é reusada quando o SKU/variante do sourcing mudou.
DO $patch_preview_identity$
DECLARE
  v_fn regprocedure;
  v_def text;
  v_old text := $old$       AND (v_selected_variant_id IS NULL
         OR d.strap_variant_id IS NOT DISTINCT FROM v_selected_variant_id)$old$;
  v_new text := $new$       AND (v_selected_variant_id IS NULL
         OR d.strap_variant_id IS NOT DISTINCT FROM v_selected_variant_id)
       AND (
         nullif(v_selection ->> 'finished_product_id', '') IS NULL
         OR d.finished_product_id::text IS NOT DISTINCT FROM
            nullif(v_selection ->> 'finished_product_id', '')
       )
       -- troca_cor_tira_pv_aberto_20270109050000$new$;
  v_assign_old text := $old$    -- Antes da primeira demanda, o item congelado e o catalogo atual devem$old$;
  v_assign_new text := $new$    IF v_selected_variant_id IS NOT NULL THEN
      strap_variant_id := v_selected_variant_id;
      finished_product_id := COALESCE(
        public.try_parse_uuid(v_selection ->> 'finished_product_id'),
        finished_product_id
      );
    END IF;
    -- Antes da primeira demanda, o item congelado e o catalogo atual devem$new$;
  v_hits integer;
BEGIN
  FOR v_fn IN
    SELECT p.oid::regprocedure
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE p.prokind = 'f'
       AND n.nspname IN ('public', 'private')
       AND position(v_old IN CASE WHEN p.prokind = 'f' THEN pg_get_functiondef(p.oid) ELSE '' END) > 0
  LOOP
    v_def := pg_get_functiondef(v_fn);
    IF position('finished_product_id::text IS NOT DISTINCT FROM' IN v_def) > 0 THEN
      CONTINUE;
    END IF;
    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
    IF v_hits <> 1 THEN
      RAISE EXCEPTION '% : match da demanda achado % vezes', v_fn::text, v_hits;
    END IF;
    v_def := replace(v_def, v_old, v_new);
    IF position(v_assign_old IN v_def) = 0 THEN
      RAISE EXCEPTION '% : ponto da variante escolhida não encontrado', v_fn::text;
    END IF;
    EXECUTE replace(v_def, v_assign_old, v_assign_new);
  END LOOP;
  IF to_regprocedure('private.preview_sale_order_strap_demand_draft_pre_20270101015500(jsonb)') IS NOT NULL
     AND position(
           'finished_product_id::text IS NOT DISTINCT FROM' IN pg_get_functiondef(
             'private.preview_sale_order_strap_demand_draft_pre_20270101015500(jsonb)'::regprocedure
           )
         ) = 0 THEN
    RAISE EXCEPTION 'preview da demanda não passou a respeitar o SKU novo';
  END IF;
END;
$patch_preview_identity$;

-- Prepare grava a variante do SKU. O enqueue volta ao desenho original
-- (strap_pv_sku_acabado_sem_variante): linha buy_ready sem variante não entra
-- na demanda. Com a variante no sourcing, o filtro clássico a mantém.
DO $patch_prepare_variant$
DECLARE
  v_def text;
  v_old text := $old$          'strap_variant_id', NULL,
          'finished_product_id', v_catalog ->> 'finished_product_id',$old$;
  v_new text := $new$          'strap_variant_id', public.strap_variant_id_for_finished_product(
            nullif(v_catalog ->> 'finished_product_id', '')::uuid
          ),
          'finished_product_id', v_catalog ->> 'finished_product_id',
          -- troca_cor_tira_pv_aberto_20270109050000$new$;
  v_hits integer;
BEGIN
  IF to_regprocedure('public.prepare_sale_order_item_internal_straps(jsonb)') IS NULL THEN
    RAISE EXCEPTION 'prepare ausente ao gravar variante do SKU';
  END IF;
  v_def := pg_get_functiondef('public.prepare_sale_order_item_internal_straps(jsonb)'::regprocedure);
  IF position('strap_variant_id_for_finished_product' IN v_def) > 0 THEN
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'prepare: strap_variant_id NULL do strass achado % vezes', coalesce(v_hits, 0);
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_prepare_variant$;

-- A guarda do strass recusava variante. Com o SKU resolvido, a variante do
-- produto acabado é a identidade da demanda.
DO $patch_align_variant$
DECLARE
  v_def text;
  v_old text := $old$         OR v_source_variant_id IS NOT NULL THEN
        RAISE EXCEPTION 'Tira de grupo acabado exige origem buy_ready com SKU acabado e sem variante Hub';$old$;
  v_new text := $new$         THEN
        RAISE EXCEPTION 'Tira de grupo acabado exige origem buy_ready com SKU acabado';
      END IF;
      IF v_source_variant_id IS NOT NULL
         AND v_source_variant_id IS DISTINCT FROM public.strap_variant_id_for_finished_product(
           nullif(v_source ->> 'finished_product_id', '')::uuid
         ) THEN
        RAISE EXCEPTION 'Variante da tira comprada pronta nao corresponde ao SKU da cor';
      -- troca_cor_tira_pv_aberto_20270109050000$new$;
BEGIN
  IF to_regprocedure('public.tg_validate_sale_order_item_strap_color_alignment()') IS NULL THEN
    RAISE EXCEPTION 'guarda ausente ao aceitar variante do SKU';
  END IF;
  v_def := pg_get_functiondef('public.tg_validate_sale_order_item_strap_color_alignment()'::regprocedure);
  IF position('Variante da tira comprada pronta nao corresponde ao SKU da cor' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'guarda: recusa de variante Hub não encontrada';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_align_variant$;

-- Preflight recusa fábrica fora da overlock antes do execute.
DO $patch_preflight_factory$
DECLARE
  v_def text;
  v_old text := $old$  IF v_command = 'update' AND p_payload ? 'billing_patch' THEN$old$;
  v_new text := $new$  IF v_command = 'update' THEN
    v_blockers := v_blockers || public.strap_factory_origin_preflight_blockers(
      p_sale_order_id, p_payload -> 'items');
  END IF;
  -- troca_cor_tira_pv_aberto_20270109050000
  IF v_command = 'update' AND p_payload ? 'billing_patch' THEN$new$;
BEGIN
  IF to_regprocedure('public.preflight_sale_order_command(uuid,text,bigint,uuid,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'preflight_sale_order_command ausente; a migration não pode passar sem corrigir';
  END IF;
  v_def := pg_get_functiondef('public.preflight_sale_order_command(uuid,text,bigint,uuid,jsonb)'::regprocedure);
  IF position('strap_factory_origin_preflight_blockers' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'preflight: âncora do billing_patch não é única';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_preflight_factory$;

-- No-op só no writer do PV. UPDATE de outro caminho (devolução, snapshot,
-- migração de tira) não passa por aqui.
DO $patch_writer_noop$
DECLARE
  v_def text;
  v_old text := $old$                                     ELSE outsourced_sectors END
        WHERE id = v_item_id;$old$;
  v_new text := $new$                                     ELSE outsourced_sectors END
        WHERE id = v_item_id
          AND (
            reference_id IS DISTINCT FROM (v_item->>'reference_id')::uuid
            OR color IS DISTINCT FROM COALESCE(v_item->>'color', '')
            OR quantity IS DISTINCT FROM COALESCE((v_item->>'quantity')::integer, 0)
            OR unit_price IS DISTINCT FROM COALESCE((v_item->>'unit_price')::numeric, 0)
            OR grade IS DISTINCT FROM COALESCE(v_item->'grade', '{}'::jsonb)
            OR fichas IS DISTINCT FROM COALESCE((v_item->>'fichas')::integer, 1)
            OR observation IS DISTINCT FROM NULLIF(v_item->>'observation', '')
            OR material_variant_id IS DISTINCT FROM NULLIF(v_item->>'material_variant_id', '')::uuid
            OR strap_colors IS DISTINCT FROM (
                 CASE WHEN jsonb_typeof(v_item->'strap_colors') = 'array'
                      THEN v_item->'strap_colors' ELSE '[]'::jsonb END)
            OR (
              v_item ? 'strap_sourcing'
              AND strap_sourcing IS DISTINCT FROM (
                CASE WHEN jsonb_typeof(v_item->'strap_sourcing') = 'object'
                     THEN v_item->'strap_sourcing' ELSE NULL END)
            )
            OR (
              v_item ? 'selected_terceirizacao_ids'
              AND selected_terceirizacao_ids IS DISTINCT FROM (
                CASE WHEN jsonb_typeof(v_item->'selected_terceirizacao_ids') = 'array'
                     THEN ARRAY(SELECT NULLIF(t, '')::uuid
                                   FROM jsonb_array_elements_text(v_item->'selected_terceirizacao_ids') t
                                  WHERE NULLIF(t, '') IS NOT NULL)
                     ELSE '{}'::uuid[] END)
            )
            OR (
              v_item ? 'terceirizacao_quantities'
              AND terceirizacao_quantities IS DISTINCT FROM (
                CASE WHEN jsonb_typeof(v_item->'terceirizacao_quantities') = 'object'
                     THEN v_item->'terceirizacao_quantities' ELSE '{}'::jsonb END)
            )
            OR (
              v_item ? 'outsourced_sectors'
              AND outsourced_sectors IS DISTINCT FROM (
                CASE WHEN jsonb_typeof(v_item->'outsourced_sectors') = 'object'
                     THEN v_item->'outsourced_sectors' ELSE '{}'::jsonb END)
            )
          ); -- troca_cor_tira_pv_aberto_20270109050000$new$;
BEGIN
  IF to_regprocedure('public.update_sale_order_atomic_legacy_202701(uuid,jsonb,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'update_sale_order_atomic_legacy_202701 ausente; a migration não pode passar sem corrigir';
  END IF;
  v_def := pg_get_functiondef('public.update_sale_order_atomic_legacy_202701(uuid,jsonb,jsonb)'::regprocedure);
  IF position('reference_id IS DISTINCT FROM (v_item->>''reference_id'')::uuid' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'writer: âncora do UPDATE do item não encontrada';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_writer_noop$;

DO $drop_skip_trigger$
BEGIN
  IF to_regclass('public.sale_order_items') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_aa_skip_noop_sale_order_item ON public.sale_order_items;
  END IF;
  DROP FUNCTION IF EXISTS public.tg_aa_skip_noop_sale_order_item();
END;
$drop_skip_trigger$;

-- OC de tira não antecipa promised_date nem purchase_by_date.
DO $patch_oc_dates$
DECLARE
  v_def text;
  v_fn regprocedure;
  v_old text := $old$      purchase_by_date = coalesce(strap_manual_purchase_by_date,v_po.purchase_by_date),
      promised_date = coalesce(strap_manual_promised_date,v_group.needed_at),$old$;
  v_new text := $new$      purchase_by_date = CASE
        WHEN strap_manual_purchase_by_date IS NOT NULL THEN strap_manual_purchase_by_date
        WHEN purchase_by_date IS NOT NULL
             AND v_po.purchase_by_date IS NOT NULL
             AND v_po.purchase_by_date < purchase_by_date THEN purchase_by_date
        ELSE coalesce(v_po.purchase_by_date, purchase_by_date)
      END,
      promised_date = CASE
        WHEN strap_manual_promised_date IS NOT NULL THEN strap_manual_promised_date
        WHEN promised_date IS NOT NULL
             AND v_group.needed_at IS NOT NULL
             AND v_group.needed_at < promised_date THEN promised_date
        ELSE coalesce(v_group.needed_at, promised_date)
      END, -- troca_cor_tira_pv_aberto_20270109050000$new$;
BEGIN
  SELECT p.oid::regprocedure INTO v_fn
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.prokind = 'f'
     AND position(v_old IN CASE WHEN p.prokind = 'f' THEN pg_get_functiondef(p.oid) ELSE '' END) > 0
   LIMIT 1;
  IF v_fn IS NULL THEN
    RAISE EXCEPTION 'OC de tira: âncora de promised_date ausente; a migration não pode passar sem corrigir';
  END IF;
  v_def := pg_get_functiondef(v_fn);
  IF position('v_group.needed_at < promised_date' IN v_def) > 0 THEN
    RETURN;
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_oc_dates$;

-- Reserva direta do strass sem variante não nasce sem estoque.
DO $patch_reserva$
DECLARE
  v_def text;
  v_old text := $old$      IF coalesce(v_meters, 0) <= 0 THEN
        CONTINUE;
      END IF;$old$;
  v_new text := $new$      IF coalesce(v_meters, 0) <= 0 THEN
        CONTINUE;
      END IF;
      -- troca_cor_tira_pv_aberto_20270109050000: sem estoque não reserva
      IF coalesce((
           SELECT greatest(0, product.quantity - coalesce(product.reserved_stock, 0))
             FROM public.products product
            WHERE product.id = v_product_id
         ), 0) <= 0 THEN
        CONTINUE;
      END IF;
      v_meters := LEAST(v_meters, (
        SELECT greatest(0, product.quantity - coalesce(product.reserved_stock, 0))
          FROM public.products product
         WHERE product.id = v_product_id
      ));$new$;
BEGIN
  IF to_regprocedure('public.sync_buy_ready_strap_sku_reservations_for_sale_order(uuid,uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'sync_buy_ready_strap_sku_reservations ausente; a migration não pode passar sem corrigir';
  END IF;
  v_def := pg_get_functiondef('public.sync_buy_ready_strap_sku_reservations_for_sale_order(uuid,uuid,text)'::regprocedure);
  IF position('sem estoque não reserva' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'reserva buy_ready: âncora de metragem não encontrada';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_reserva$;
