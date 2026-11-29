-- tiras_familia_estoque_20270101067600
-- Setor de tiras: família na ficha, resolução por família+napa+cor priorizando
-- saldo, estoque visível no PV, confirmação para SKU comprado pronto em cor nova,
-- mapa Hub↔grupo (elástico G 20/25/30 e tira chata 16 mm), índice e drain
-- com saída antecipada em fila vazia.
--
-- NÃO aplica: preenchimento das fichas I701/S33/SP143, junção de SKUs
-- duplicados, nem strap_origin='comprar_pronto' nos grupos elástico G / chata 16.
-- Isso fica no pacote de aprovação (docs/aprovacao-tiras-familia/).
-- Não mexe em saldo, flags de motor, OC, nem nos pedidos protegidos do piloto.

-- Resolver SKU
CREATE OR REPLACE FUNCTION private.resolve_strap_sku(p_group_id uuid, p_napa_group_id uuid, p_color_id uuid, p_create boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_group public.product_groups%ROWTYPE;
  v_napa uuid := p_napa_group_id;
  v_napa_name text;
  v_color_name text;
  v_pid uuid;
  v_pname text;
  v_match text;
  v_name text;
  v_stock numeric := 0;
BEGIN
  SELECT * INTO v_group FROM public.product_groups g WHERE g.id = p_group_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'o grupo de estoque da tira não existe mais — corrija a ficha técnica';
  END IF;
  SELECT c.name INTO v_color_name
    FROM public.canonical_colors c
   WHERE c.id = p_color_id AND c.active;
  IF v_color_name IS NULL THEN
    RAISE EXCEPTION 'a cor da tira não existe ou está inativa';
  END IF;
  IF NOT coalesce(v_group.strap_uses_napa, true) THEN
    v_napa := NULL;
  END IF;
  IF v_napa IS NOT NULL THEN
    SELECT g.name INTO v_napa_name FROM public.product_groups g WHERE g.id = v_napa;
  END IF;

  IF p_create THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'strap-sku:' || p_group_id::text || ':' || coalesce(v_napa::text, '-') || ':' || p_color_id::text,
      0
    ));
  END IF;

  -- tiras_familia_estoque_20270101067600: candidatos com napa exata OU
  -- sem napa; prioriza quem tem saldo, depois napa exata, depois quantidade.
  SELECT p.id, p.name, coalesce(p.quantity, 0),
         CASE WHEN p.strap_base_group_id IS NOT DISTINCT FROM v_napa
              THEN 'exact' ELSE 'sem_napa' END
    INTO v_pid, v_pname, v_stock, v_match
    FROM public.products p
   WHERE p.active
     AND p.group_id = p_group_id
     AND public.resolve_strap_canonical_color_id(p.color) = p_color_id
     AND (
       p.strap_base_group_id IS NOT DISTINCT FROM v_napa
       OR (v_napa IS NOT NULL AND p.strap_base_group_id IS NULL)
     )
   ORDER BY (coalesce(p.quantity, 0) > 0) DESC,
            (p.strap_base_group_id IS NOT DISTINCT FROM v_napa) DESC,
            p.quantity DESC NULLS LAST,
            p.created_at,
            p.id
   LIMIT 1;

  IF v_pid IS NULL THEN
    v_name := upper(concat_ws(' · ', v_group.name, v_napa_name, v_color_name));
    IF NOT p_create THEN
      RETURN jsonb_build_object(
        'product_id', NULL, 'product_name', v_name, 'match', 'would_create',
        'stock_m', 0,
        'group_name', v_group.name, 'napa_group_id', v_napa, 'napa_name', v_napa_name,
        'color_id', p_color_id, 'color_name', v_color_name
      );
    END IF;
    PERFORM pg_catalog.set_config('app.artisanal_strap_catalog_write', '1', true);
    INSERT INTO public.products (
      name, sku, category, group_id, color,
      quantity, min_stock, unit, unit_price, location, active, is_artisanal,
      purchase_unit, conversion_rate, min_order_quantity, purchase_multiple,
      strap_base_group_id
    ) VALUES (
      v_name,
      'TP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 24)),
      coalesce(nullif(v_group.sector, ''), 'Material Base'),
      p_group_id,
      v_color_name,
      0, 0, 'm', 0, '', true, false,
      'm', 1, 1, 1,
      v_napa
    )
    RETURNING id, name INTO v_pid, v_pname;
    v_match := 'created';
  END IF;

  RETURN jsonb_build_object(
    'product_id', v_pid, 'product_name', v_pname, 'match', v_match,
    'stock_m', coalesce(v_stock, 0),
    'group_name', v_group.name, 'napa_group_id', v_napa, 'napa_name', v_napa_name,
    'color_id', p_color_id, 'color_name', v_color_name
  );
END;
$function$;

-- Writer do PV
CREATE OR REPLACE FUNCTION private.prepare_sale_order_item_straps_v2(p_item jsonb, p_dry_run boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_item_id uuid;
  v_reference_id uuid;
  v_variant_id uuid;
  v_in_lines jsonb := CASE WHEN jsonb_typeof(p_item -> 'strap_colors') = 'array'
                           THEN p_item -> 'strap_colors' ELSE '[]'::jsonb END;
  v_grade jsonb := p_item -> 'grade';
  v_qty numeric := 0;
  v_sheet public.technical_sheets%ROWTYPE;
  v_sheet_lines jsonb;
  v_current public.sale_order_items%ROWTYPE;
  v_status text;
  v_model text;
  v_item_color text := coalesce(nullif(trim(p_item ->> 'color'), ''), 'sem cor principal');
  v_sheet_line jsonb;
  v_ord bigint;
  v_in_line jsonb;
  v_line_id uuid;
  v_label text;
  v_gid uuid;
  v_group public.product_groups%ROWTYPE;
  v_color_mode text;
  v_color_id uuid;
  v_color_name text;
  v_selected_napa uuid;
  v_ctx jsonb;
  v_napa uuid;
  v_explicit_origin text;
  v_origin text;
  v_sku jsonb;
  v_required numeric;
  v_line_out jsonb;
  v_out_lines jsonb := '[]'::jsonb;
  v_sourcing jsonb := '{}'::jsonb;
  v_report jsonb := '[]'::jsonb;
  v_created jsonb := '[]'::jsonb;
  v_confirm_new boolean;
  v_stock numeric;
  v_uses numeric;
  v_shortage numeric;
BEGIN
  IF jsonb_typeof(p_item) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Item do PV deve ser objeto';
  END IF;
  BEGIN
    v_item_id := nullif(p_item ->> 'id', '')::uuid;
    v_reference_id := nullif(p_item ->> 'reference_id', '')::uuid;
    v_variant_id := nullif(p_item ->> 'material_variant_id', '')::uuid;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Referência ou variante de material inválida no item';
  END;
  IF coalesce(p_item ->> 'quantity', '') ~ '^\s*[0-9]+(\.[0-9]+)?\s*$' THEN
    v_qty := (p_item ->> 'quantity')::numeric;
  END IF;

  SELECT * INTO v_sheet FROM public.technical_sheets ts WHERE ts.id = v_reference_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ficha técnica inexistente';
  END IF;
  v_model := coalesce(nullif(v_sheet.code, ''), nullif(v_sheet.name, ''), v_reference_id::text);
  v_sheet_lines := CASE WHEN jsonb_typeof(v_sheet.strap_colors) = 'array'
                        THEN v_sheet.strap_colors ELSE '[]'::jsonb END;

  IF v_variant_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.reference_material_variants rmv
     WHERE rmv.id = v_variant_id
       AND rmv.reference_id = v_reference_id
       AND coalesce(rmv.active, true)
  ) THEN
    RAISE EXCEPTION 'Modelo % / %: a variante de material não pertence à referência ou está inativa',
      v_model, v_item_color;
  END IF;

  IF NOT p_dry_run AND v_item_id IS NOT NULL THEN
    SELECT * INTO v_current FROM public.sale_order_items i WHERE i.id = v_item_id;
    IF FOUND THEN
      SELECT so.status INTO v_status FROM public.sale_orders so WHERE so.id = v_current.sale_order_id;
      IF v_status IN ('Aprovado', 'Em Produção')
         AND current_setting('app.strap_force_revalidate', true) IS DISTINCT FROM '1'
         AND v_reference_id IS NOT DISTINCT FROM v_current.reference_id
         AND v_variant_id IS NOT DISTINCT FROM v_current.material_variant_id
         AND (p_item ->> 'color') IS NOT DISTINCT FROM v_current.color
         AND (
           SELECT coalesce(jsonb_agg(l.value ORDER BY l.value::text), '[]'::jsonb)
             FROM jsonb_array_elements(v_in_lines) l(value)
         ) IS NOT DISTINCT FROM (
           SELECT coalesce(jsonb_agg(l.value ORDER BY l.value::text), '[]'::jsonb)
             FROM jsonb_array_elements(coalesce(v_current.strap_colors, '[]'::jsonb)) l(value)
         ) THEN
        RETURN jsonb_build_object(
          'item', p_item || jsonb_build_object(
            'strap_colors', coalesce(v_current.strap_colors, '[]'::jsonb),
            'strap_sourcing', coalesce(v_current.strap_sourcing, '{}'::jsonb),
            'strap_sourcing_revision', v_current.strap_sourcing_revision
          ),
          'ensured', '[]'::jsonb,
          'lines_report', '[]'::jsonb,
          'created_skus', '[]'::jsonb,
          'frozen', true
        );
      END IF;
    END IF;
  END IF;

  FOR v_sheet_line, v_ord IN
    SELECT l.value, l.ordinality FROM jsonb_array_elements(v_sheet_lines) WITH ORDINALITY l(value, ordinality)
  LOOP
    v_label := coalesce(nullif(trim(v_sheet_line ->> 'label'), ''), 'TIRA ' || v_ord);
    v_line_id := NULL;
    v_in_line := NULL;
    BEGIN
      BEGIN
        v_line_id := nullif(v_sheet_line ->> 'technical_strap_line_id', '')::uuid;
      EXCEPTION WHEN OTHERS THEN
        v_line_id := NULL;
      END;
      IF v_line_id IS NULL THEN
        RAISE EXCEPTION 'a ficha tem esta tira sem identificador estável — abra e salve a ficha técnica';
      END IF;

      SELECT l.value INTO v_in_line
        FROM jsonb_array_elements(v_in_lines) l(value)
       WHERE l.value ->> 'technical_strap_line_id' = v_line_id::text
          OR l.value ->> 'id' = v_line_id::text
       LIMIT 1;
      IF v_in_line IS NULL THEN
        SELECT l.value INTO v_in_line
          FROM jsonb_array_elements(v_in_lines) l(value)
         WHERE coalesce(l.value ->> 'technical_strap_line_id', '') = ''
           AND upper(trim(coalesce(l.value ->> 'label', ''))) = upper(v_label)
         LIMIT 1;
      END IF;
      v_in_line := coalesce(v_in_line, '{}'::jsonb);

      v_gid := NULL;
      BEGIN
        v_gid := coalesce(
          nullif(v_sheet_line ->> 'group_id', '')::uuid,
          nullif(v_sheet_line ->> 'identity_group_id', '')::uuid
        );
      EXCEPTION WHEN OTHERS THEN
        v_gid := NULL;
      END;
      IF v_gid IS NULL THEN
        RAISE EXCEPTION 'a ficha não diz qual tira (grupo de estoque) usar — corrija a ficha técnica';
      END IF;
      SELECT * INTO v_group FROM public.product_groups g WHERE g.id = v_gid;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'o grupo de estoque da tira não existe mais — corrija a ficha técnica';
      END IF;

      v_color_mode := coalesce(
        nullif(v_sheet_line ->> 'color_mode', ''),
        CASE WHEN coalesce(v_group.strap_uses_napa, true) THEN 'follow_main' ELSE 'select_on_order' END
      );
      IF v_color_mode NOT IN ('follow_main', 'select_on_order') THEN
        RAISE EXCEPTION 'a ficha tem política de cor inválida nesta tira';
      END IF;
      -- Cor vem do modelo (follow_main) mas permanece editável no PV:
      -- se a linha trouxer color_id/color, ela vence; senão, segue o item.
      v_color_id := NULL;
      BEGIN
        v_color_id := nullif(v_in_line ->> 'color_id', '')::uuid;
      EXCEPTION WHEN OTHERS THEN
        v_color_id := NULL;
      END;
      IF v_color_id IS NULL AND nullif(trim(v_in_line ->> 'color'), '') IS NOT NULL THEN
        v_color_id := public.resolve_strap_canonical_color_id(v_in_line ->> 'color');
        IF v_color_id IS NULL THEN
          RAISE EXCEPTION 'a cor "%" não corresponde a uma única cor cadastrada', trim(v_in_line ->> 'color');
        END IF;
      END IF;
      IF v_color_id IS NULL AND v_color_mode = 'follow_main' THEN
        v_color_id := public.resolve_strap_canonical_color_id(p_item ->> 'color');
        IF v_color_id IS NULL THEN
          RAISE EXCEPTION 'a cor do item não corresponde a uma única cor cadastrada';
        END IF;
      END IF;
      IF v_color_id IS NULL THEN
        RAISE EXCEPTION 'escolha a cor desta tira no PV';
      END IF;
      SELECT c.name INTO v_color_name FROM public.canonical_colors c WHERE c.id = v_color_id AND c.active;
      IF v_color_name IS NULL THEN
        RAISE EXCEPTION 'a cor escolhida para a tira não existe ou está inativa';
      END IF;

      v_ctx := NULL;
      v_napa := NULL;
      IF coalesce(v_group.strap_uses_napa, true) THEN
        v_selected_napa := NULL;
        BEGIN
          v_selected_napa := nullif(v_in_line ->> 'base_group_id', '')::uuid;
        EXCEPTION WHEN OTHERS THEN
          v_selected_napa := NULL;
        END;
        v_ctx := private.resolve_technical_strap_material(
          v_reference_id, v_variant_id, v_line_id, v_selected_napa, true
        );
        v_napa := nullif(v_ctx ->> 'base_group_id', '')::uuid;
      END IF;

      v_explicit_origin := CASE v_in_line ->> 'pv_origem'
        WHEN 'sku_acabado' THEN 'comprar_pronto'
        WHEN 'comprar_pronto' THEN 'comprar_pronto'
        WHEN 'fabrica' THEN 'fabrica'
        WHEN 'prestador' THEN 'prestador'
        ELSE NULL
      END;
      -- tira_virada_ajustes_20270101037150: sem napa (strass) é sempre Comprar pronto.
      v_origin := CASE
        WHEN NOT coalesce(v_group.strap_uses_napa, true) THEN 'comprar_pronto'
        ELSE coalesce(v_explicit_origin, v_group.strap_origin, 'comprar_pronto')
      END;

      v_confirm_new := lower(coalesce(v_in_line ->> 'confirm_new_sku', '')) IN ('true', 't', '1');
      IF coalesce(v_group.strap_uses_napa, true) THEN
        v_sku := private.resolve_strap_sku(v_gid, v_napa, v_color_id, NOT p_dry_run);
      ELSE
        -- Comprar pronto / Strass: só cria SKU de cor nova com confirmação.
        v_sku := private.resolve_strap_sku(v_gid, v_napa, v_color_id, false);
        IF v_sku ->> 'match' = 'would_create' THEN
          IF NOT p_dry_run THEN
            IF NOT v_confirm_new THEN
              RAISE EXCEPTION 'confirme a criação do SKU desta tira comprada pronta em cor nova';
            END IF;
            v_sku := private.resolve_strap_sku(v_gid, v_napa, v_color_id, true);
          END IF;
        END IF;
      END IF;
      v_required := private.strap_line_required_m(v_sheet_line, v_grade, v_qty);
      v_stock := coalesce((v_sku ->> 'stock_m')::numeric, 0);
      v_uses := least(coalesce(v_required, 0), greatest(v_stock, 0));
      v_shortage := greatest(0, coalesce(v_required, 0) - v_uses);

      v_line_out := (
        v_sheet_line
          - 'identity_basis' - 'identity_group_id' - 'measure_id' - 'strap_type_id'
          - 'internal_production_enabled' - 'color' - 'color_id' - 'base_group_id'
          - 'base_group_name' - 'pv_origem' - 'group_name' - 'id' - 'label'
      ) || jsonb_build_object(
        'id', v_line_id,
        'technical_strap_line_id', v_line_id,
        'label', v_label,
        'group_id', v_gid,
        'group_name', v_group.name,
        'color_mode', v_color_mode,
        'color', v_color_name,
        'color_id', v_color_id,
        'base_group_id', v_napa,
        'base_group_name', v_sku ->> 'napa_name'
      ) || CASE WHEN v_explicit_origin IS NOT NULL
                THEN jsonb_build_object('pv_origem', v_explicit_origin)
                ELSE '{}'::jsonb END
        || CASE WHEN v_ctx IS NOT NULL THEN jsonb_build_object(
             'material_mode', v_ctx -> 'material_mode',
             'material_group_id', v_ctx -> 'material_group_id',
             'allowed_material_group_ids', v_ctx -> 'allowed_material_group_ids'
           ) ELSE '{}'::jsonb END;

      v_sourcing := v_sourcing || jsonb_build_object(v_line_id::text, jsonb_build_object(
        'origin', v_origin,
        'source_mode', CASE WHEN v_origin = 'comprar_pronto' THEN 'buy_ready' ELSE 'internal' END,
        'color_id', v_color_id,
        'base_group_id', v_napa,
        'base_group_name', v_sku ->> 'napa_name',
        'product_id', v_sku -> 'product_id',
        'finished_product_id', v_sku -> 'product_id',
        'product_name', v_sku ->> 'product_name',
        'sku_match', v_sku ->> 'match',
        'required_m', v_required,
        'stock_available_m', v_stock,
        'uses_stock_m', v_uses,
        'shortage_m', v_shortage
      ));
      v_report := v_report || jsonb_build_array(jsonb_build_object(
        'technical_strap_line_id', v_line_id,
        'label', v_label,
        'status', CASE v_sku ->> 'match'
                    WHEN 'would_create' THEN 'create_sku'
                    WHEN 'created' THEN 'created'
                    ELSE 'ok' END,
        'group_id', v_gid,
        'group_name', v_group.name,
        'uses_napa', coalesce(v_group.strap_uses_napa, true),
        'napa_group_id', v_napa,
        'napa_name', v_sku ->> 'napa_name',
        'color_mode', v_color_mode,
        'color_id', v_color_id,
        'color_name', v_color_name,
        'product_id', v_sku -> 'product_id',
        'product_name', v_sku ->> 'product_name',
        'sku_match', v_sku ->> 'match',
        'origin', v_origin,
        'required_m', v_required,
        'stock_available_m', v_stock,
        'uses_stock_m', v_uses,
        'shortage_m', v_shortage,
        'needs_confirmation', (v_sku ->> 'match' = 'would_create'
                               AND NOT coalesce(v_group.strap_uses_napa, true)
                               AND NOT v_confirm_new)
      ));
      IF v_sku ->> 'match' = 'created' THEN
        v_created := v_created || jsonb_build_array(jsonb_build_object(
          'product_id', v_sku -> 'product_id', 'product_name', v_sku ->> 'product_name'
        ));
      END IF;
      v_out_lines := v_out_lines || jsonb_build_array(v_line_out);
    EXCEPTION WHEN OTHERS THEN
      IF p_dry_run THEN
        v_report := v_report || jsonb_build_array(jsonb_build_object(
          'technical_strap_line_id', v_line_id,
          'label', v_label,
          'status', 'pending',
          'message', SQLERRM
        ));
        v_out_lines := v_out_lines || jsonb_build_array(coalesce(nullif(v_in_line, '{}'::jsonb), v_sheet_line));
      ELSE
        RAISE EXCEPTION 'Modelo % / %, %: %', v_model, v_item_color, v_label, SQLERRM
          USING ERRCODE = SQLSTATE;
      END IF;
    END;
  END LOOP;

  RETURN jsonb_build_object(
    'item', p_item || jsonb_build_object(
      'strap_colors', v_out_lines,
      'strap_sourcing', v_sourcing
    ),
    'ensured', '[]'::jsonb,
    'lines_report', v_report,
    'created_skus', v_created
  );
END;
$function$;

-- preview_sale_order_strap_resolution não muda a assinatura: já encaminha lines_report.

-- Drain: saída antecipada em fila vazia (preserva watchdog e strike).
CREATE OR REPLACE FUNCTION public.drain_strap_demand_jobs(p_limit integer DEFAULT 100, p_worker_id text DEFAULT 'pg_cron'::text, p_time_budget_ms integer DEFAULT 3000)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_result jsonb;
  v_processed integer := 0;
  v_completed integer := 0;
  v_retry integer := 0;
  v_blocked integer := 0;
  v_blocked_state text;
  v_started timestamptz := clock_timestamp();
  v_budget interval := make_interval(
    secs => greatest(0, coalesce(p_time_budget_ms, 3000)) / 1000.0);
  v_falhas_seguidas integer := 0;
  v_suspeito uuid;
  -- Job que seria reivindicado agora. Espiado ANTES do laco pra que, se a
  -- passada morrer por cancelamento sem completar nada, saibamos a quem
  -- creditar o strike.
  v_cabeca uuid;
  v_cabeca_attempts integer;
  v_cabeca_max integer;
  c_strikes constant integer := 3;
BEGIN
  IF auth.role() <> 'service_role'
     AND session_user NOT IN ('postgres', 'supabase_admin')
     AND NOT public.user_has_any_role(ARRAY['admin']) THEN
    RAISE EXCEPTION 'Permission denied';
  END IF;

  IF NOT pg_try_advisory_xact_lock(
    hashtextextended('strap-demand-drain:singleton', 0)
  ) THEN
    RETURN jsonb_build_object(
      'worker_id', p_worker_id, 'skipped', true, 'reason', 'drain_in_progress');
  END IF;

  -- tiras_familia_estoque_20270101067600: fila vazia sai antes do watchdog
  -- (a varredura do histórico do cron a cada minuto era o maior custo).
  -- O índice parcial strap_demand_jobs_claim_idx cobre este EXISTS.
  IF NOT EXISTS (
    SELECT 1
      FROM public.strap_demand_jobs j
     WHERE j.status IN ('queued', 'retry')
       AND j.next_attempt_at <= now()
  ) THEN
    RETURN jsonb_build_object(
      'worker_id', p_worker_id,
      'processed', 0,
      'completed', 0,
      'retry', 0,
      'blocked', 0,
      'skipped', true,
      'reason', 'empty_queue',
      'elapsed_ms', round(extract(epoch FROM clock_timestamp() - v_started) * 1000)
    );
  END IF;

  -- WATCHDOG (040000): rede pra falha que escapa do EXCEPTION e deixa a
  -- execucao `failed` em cron.job_run_details.
  IF p_worker_id = 'pg_cron' THEN
    WITH recentes AS (
      SELECT d.status, d.start_time
        FROM cron.job_run_details d
        JOIN cron.job j ON j.jobid = d.jobid
       WHERE j.command ILIKE '%drain_strap_demand_jobs%'
         AND d.status IN ('succeeded', 'failed')
         AND d.start_time > now() - interval '2 hours'
       ORDER BY d.start_time DESC
       LIMIT 40
    ), marcadas AS (
      SELECT status,
             bool_or(status = 'succeeded') OVER (
               ORDER BY start_time DESC
               ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
             ) AS ja_teve_sucesso
        FROM recentes
    )
    SELECT count(*) INTO v_falhas_seguidas
      FROM marcadas WHERE NOT ja_teve_sucesso;

    IF v_falhas_seguidas >= c_strikes THEN
      SELECT j.id INTO v_suspeito
        FROM public.strap_demand_jobs j
        LEFT JOIN public.sale_order_strap_demand_clocks clock
               ON j.source_type = 'sale_order'
              AND clock.sale_order_id = j.source_id
       WHERE j.status IN ('queued', 'retry')
         AND j.next_attempt_at <= now()
         AND NOT EXISTS (
           SELECT 1 FROM public.strap_demand_jobs ativo
            WHERE ativo.source_type = j.source_type
              AND ativo.source_id = j.source_id
              AND ativo.status = 'processing')
         AND (j.source_type <> 'sale_order'
              OR j.source_revision >= coalesce(clock.revision, 0))
       ORDER BY j.next_attempt_at, j.created_at, j.id
       LIMIT 1;

      IF v_suspeito IS NOT NULL THEN
        UPDATE public.strap_demand_jobs
           SET status = 'dead_letter',
               last_error = format(
                 'watchdog: %s execucoes seguidas do worker falharam sem commit; '
                 'job isolado para destravar a fila',
                 v_falhas_seguidas),
               result = jsonb_build_object(
                 'watchdog_quarantined', true,
                 'consecutive_worker_failures', v_falhas_seguidas),
               completed_at = now(),
               updated_at = now()
         WHERE id = v_suspeito
           AND status IN ('queued', 'retry');

        RETURN jsonb_build_object(
          'worker_id', p_worker_id,
          'watchdog', 'quarantined',
          'quarantined_job_id', v_suspeito,
          'consecutive_failures', v_falhas_seguidas,
          'processed', 0,
          'elapsed_ms', round(
            extract(epoch FROM clock_timestamp() - v_started) * 1000));
      END IF;
    END IF;
  END IF;

  -- Espia a cabeca da fila. Mesma ordenacao e mesmos filtros do claim.
  SELECT j.id, j.attempts, j.max_attempts
    INTO v_cabeca, v_cabeca_attempts, v_cabeca_max
    FROM public.strap_demand_jobs j
    LEFT JOIN public.sale_order_strap_demand_clocks clock
           ON j.source_type = 'sale_order'
          AND clock.sale_order_id = j.source_id
   WHERE j.status IN ('queued', 'retry')
     AND j.next_attempt_at <= now()
     AND NOT EXISTS (
       SELECT 1 FROM public.strap_demand_jobs ativo
        WHERE ativo.source_type = j.source_type
          AND ativo.source_id = j.source_id
          AND ativo.status = 'processing')
     AND (j.source_type <> 'sale_order'
          OR j.source_revision >= coalesce(clock.revision, 0))
   ORDER BY j.next_attempt_at, j.created_at, j.id
   LIMIT 1;

  LOOP
    EXIT WHEN v_processed >= greatest(1, least(coalesce(p_limit, 100), 500));
    EXIT WHEN v_processed > 0 AND clock_timestamp() - v_started >= v_budget;

    BEGIN
      v_result := public.process_next_strap_demand_job(p_worker_id);
    EXCEPTION
      WHEN lock_not_available OR serialization_failure OR deadlock_detected
        OR query_canceled THEN
        v_blocked_state := SQLSTATE;
        v_blocked := v_blocked + 1;
        EXIT;
    END;

    EXIT WHEN NOT coalesce((v_result ->> 'claimed')::boolean, true);

    v_processed := v_processed + 1;
    IF v_result ->> 'status' = 'retry' OR v_result ? 'error' THEN
      v_retry := v_retry + 1;
    ELSE
      v_completed := v_completed + 1;
    END IF;
  END LOOP;

  -- STRIKE. Escopo externo: sobrevive ao rollback da subtransacao e commita
  -- junto com a passada. So com v_processed = 0 o cancelado e, de fato, a
  -- cabeca espiada no inicio.
  IF v_blocked > 0 AND v_processed = 0 AND v_cabeca IS NOT NULL THEN
    UPDATE public.strap_demand_jobs
       SET attempts = coalesce(v_cabeca_attempts, 0) + 1,
           status = CASE
             WHEN coalesce(v_cabeca_attempts, 0) + 1 >= coalesce(v_cabeca_max, 8)
               THEN 'dead_letter' ELSE 'retry' END,
           next_attempt_at = now() + make_interval(
             mins => least(60, 5 * (coalesce(v_cabeca_attempts, 0) + 1))),
           last_error = format(
             'o trabalho deste job nao coube no orcamento do worker (sqlstate %s); '
             'tentativa %s de %s',
             coalesce(v_blocked_state, '57014'),
             coalesce(v_cabeca_attempts, 0) + 1,
             coalesce(v_cabeca_max, 8)),
           completed_at = CASE
             WHEN coalesce(v_cabeca_attempts, 0) + 1 >= coalesce(v_cabeca_max, 8)
               THEN now() ELSE completed_at END,
           updated_at = now()
     WHERE id = v_cabeca
       AND status IN ('queued', 'retry', 'processing');
  END IF;

  IF v_blocked > 0 THEN
    RAISE WARNING 'drain_strap_demand_jobs cedeu a vez: worker=% sqlstate=% processados=%',
      p_worker_id, v_blocked_state, v_processed;
  END IF;

  RETURN jsonb_build_object(
    'worker_id', p_worker_id,
    'processed', v_processed,
    'completed', v_completed,
    'retry', v_retry,
    'blocked', v_blocked,
    'blocked_sqlstate', v_blocked_state,
    'struck_job_id', CASE WHEN v_blocked > 0 AND v_processed = 0 THEN v_cabeca END,
    'consecutive_failures_seen', v_falhas_seguidas,
    'elapsed_ms', round(extract(epoch FROM clock_timestamp() - v_started) * 1000)
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- Hub ↔ grupo: Elástico Especial G 20/25/30 e medida nova Tira chata 16 mm.
-- origem_padrao da medida 16 mm já nasce sempre_sku_acabado (comprada pronta).
-- strap_origin / strap_uses_napa dos GRUPOS só no pacote de aprovação.
-- ---------------------------------------------------------------------------
SELECT set_config(
  'app.strap_change_reason',
  'Alinhar Hub↔grupo: Elástico Especial G 20/25/30 e Tira chata 16 mm',
  true
);
SELECT set_config('app.artisanal_strap_catalog_write', '1', true);

INSERT INTO public.artisanal_strap_measures (
  id, strap_type_id, display_name, finished_width_mm, active, origem_padrao
)
SELECT 'c16a5bc4-208b-4951-a6d5-6aeb44201616'::uuid,
       t.id,
       '16 mm',
       16,
       true,
       'sempre_sku_acabado'
  FROM public.artisanal_strap_types t
 WHERE t.id = '485a45d9-e532-479f-aed5-cad4be5b33da'::uuid
   AND t.name_norm = public.normalize_strap_catalog_text('TIRA CHATA')
   AND NOT EXISTS (
     SELECT 1 FROM public.artisanal_strap_measures m
      WHERE m.strap_type_id = t.id
        AND m.finished_width_mm = 16
        AND m.active
   )
ON CONFLICT (id) DO UPDATE
   SET strap_type_id = EXCLUDED.strap_type_id,
       display_name = EXCLUDED.display_name,
       finished_width_mm = EXCLUDED.finished_width_mm,
       active = true,
       origem_padrao = 'sempre_sku_acabado';

INSERT INTO public.strap_hub_measure_group_map (measure_id, strap_group_id)
VALUES
  ('e1a52000-7c52-4776-958f-fb49e7835920'::uuid, 'a20b0000-7c52-4776-958f-fb49e7835920'::uuid),
  ('e1a52500-7c52-4776-958f-fb49e7835925'::uuid, 'a25b0000-7c52-4776-958f-fb49e7835925'::uuid),
  ('e1a53000-7c52-4776-958f-fb49e7835930'::uuid, 'a30b0000-7c52-4776-958f-fb49e7835930'::uuid),
  ('c16a5bc4-208b-4951-a6d5-6aeb44201616'::uuid, 'ade47386-6e24-4cbf-87a8-d86eaf1a0fc6'::uuid)
ON CONFLICT (measure_id) DO UPDATE
   SET strap_group_id = EXCLUDED.strap_group_id,
       updated_at = now()
 WHERE strap_hub_measure_group_map.strap_group_id IS DISTINCT FROM EXCLUDED.strap_group_id;


-- ---------------------------------------------------------------------------
-- Ficha: recusa linha de tira sem família/grupo quando strap_colors muda.
-- Não preenche automaticamente (I701/S33/SP143 entram no pacote de aprovação).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_require_technical_strap_family()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $fn_req$
DECLARE
  v_line jsonb;
  v_gid uuid;
  v_label text;
  v_ord integer := 0;
BEGIN
  -- TG_OP não é válido na cláusula WHEN do CREATE TRIGGER (Postgres trata
  -- como coluna e falha com 42703). A guarda fica no corpo da função.
  IF TG_OP = 'UPDATE' AND NEW.strap_colors IS NOT DISTINCT FROM OLD.strap_colors THEN
    RETURN NEW;
  END IF;
  IF NEW.strap_colors IS NULL THEN
    RETURN NEW;
  END IF;
  IF jsonb_typeof(NEW.strap_colors) IS DISTINCT FROM 'array' THEN
    RETURN NEW;
  END IF;

  FOR v_line IN SELECT value FROM jsonb_array_elements(NEW.strap_colors)
  LOOP
    v_ord := v_ord + 1;
    v_gid := NULL;
    BEGIN
      v_gid := coalesce(
        nullif(v_line ->> 'group_id', '')::uuid,
        nullif(v_line ->> 'identity_group_id', '')::uuid
      );
    EXCEPTION WHEN OTHERS THEN
      v_gid := NULL;
    END;
    IF v_gid IS NULL THEN
      v_label := coalesce(nullif(trim(v_line ->> 'label'), ''), 'Tira ' || v_ord);
      RAISE EXCEPTION
        '%: selecione o tipo/família da tira (grupo de estoque) antes de salvar',
        v_label
        USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.product_groups g WHERE g.id = v_gid) THEN
      v_label := coalesce(nullif(trim(v_line ->> 'label'), ''), 'Tira ' || v_ord);
      RAISE EXCEPTION
        '%: o tipo/família da tira não existe mais — escolha outro grupo de estoque',
        v_label
        USING ERRCODE = '23514';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$fn_req$;

DROP TRIGGER IF EXISTS trg_require_technical_strap_family ON public.technical_sheets;
CREATE TRIGGER trg_require_technical_strap_family
  BEFORE INSERT OR UPDATE ON public.technical_sheets
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_require_technical_strap_family();

COMMENT ON FUNCTION public.tg_require_technical_strap_family() IS
  'Exige group_id ou identity_group_id em cada linha de tira quando strap_colors muda. Não preenche sozinho.';


-- ---------------------------------------------------------------------------
-- Índice de contributions por demanda+status (consultas de falta/empenho).
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS purchase_demand_contributions_demand_status_idx
  ON public.purchase_demand_contributions (sale_order_strap_demand_id, status);


REVOKE ALL ON FUNCTION private.resolve_strap_sku(uuid, uuid, uuid, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.resolve_strap_sku(uuid, uuid, uuid, boolean)
  TO postgres;

REVOKE ALL ON FUNCTION private.prepare_sale_order_item_straps_v2(jsonb, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.prepare_sale_order_item_straps_v2(jsonb, boolean)
  TO postgres;

REVOKE ALL ON FUNCTION public.preview_sale_order_strap_resolution(jsonb)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.preview_sale_order_strap_resolution(jsonb)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.drain_strap_demand_jobs(integer, text, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.drain_strap_demand_jobs(integer, text, integer)
  TO service_role;

COMMENT ON FUNCTION private.resolve_strap_sku(uuid, uuid, uuid, boolean) IS
  'Resolve o SKU da tira por grupo+napa+cor. Prioriza item com saldo, depois napa exata. Devolve stock_m.';

COMMENT ON FUNCTION private.prepare_sale_order_item_straps_v2(jsonb, boolean) IS
  'Writer do PV: cor editável (padrão do modelo), usa/falta metros, confirmação para SKU comprar-pronto em cor nova.';
