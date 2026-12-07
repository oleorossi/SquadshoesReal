-- =============================================================================
-- PZ103: hash do plano material ignora metadado de exibição da tira
-- =============================================================================
-- PV-00255: execute_sale_order_command(..., 'promote') chamava
-- persist_sale_order_material_plan_revision e recebia PZ103
-- ("Plano material já comprometido no fato físico; mudança exige compensação")
-- porque o source_hash do plano comprometido diferia do atual só por
-- group_id/group_name em strap_colors. As linhas de consumo eram idênticas.
-- "Tentar de novo" na lista só subia a versão (16 → 38) e gerava dead_letter.
--
-- 1. O hash compara o consumo real. group_name sai sempre. group_id sai quando
--    é desnormalização (a linha já tem identidade canônica: medida, id técnico,
--    identity_basis/identity_group_id ou base_group_id). group_id legado, sem
--    essa identidade, continua no hash — é a chave do material.
-- 2. Revisão já gravada com o hash antigo (group_name dentro) não dispara
--    PZ103 se o consumo normalizado for o mesmo e a embalagem não mudou.
--    Mudança real de consumo, de group_id legado ou de embalagem continua
--    PZ103.
-- 3. Promote idempotente: todas as OPs já existem e o consumo não mudou →
--    só ajusta o status para Em Produção e limpa fase/erro. Não chama PZ103.
-- 4. Desfazer faturamento reabre o plano (sai de committed) quando não sobrou
--    débito de produção sem estorno. Idempotente: sem revisão comprometida
--    vigente, ou com débito ainda vivo, não faz nada.
-- 5. retry_sale_order_materialization recusa PZ103. A lista não oferece
--    "Tentar de novo" nesse erro.
--
-- Sem tabela nova → aplicar_bloqueio_operador_corte() não se aplica.
-- Marcador: pz103_exibicao_tira_20270109040000
-- =============================================================================

-- Revisão comprometida que é reaberta vira superseded e conserva committed_at
-- (o momento em que o fato existiu). O check antigo exigia committed_at NULL
-- em qualquer status que não fosse committed, então o reopen apagaria a data.
ALTER TABLE public.sale_order_material_plan_revisions
  DROP CONSTRAINT IF EXISTS sale_order_material_plan_commit_state;

ALTER TABLE public.sale_order_material_plan_revisions
  ADD CONSTRAINT sale_order_material_plan_commit_state
  CHECK (
    (status = 'committed' AND committed_at IS NOT NULL)
    OR (status = 'proposed' AND committed_at IS NULL)
    OR (status = 'superseded')
  );

-- group_id é rótulo derivado quando a linha já tem identidade canônica.
-- Sem isso, group_id é a chave legada do material e entra no hash.
CREATE OR REPLACE FUNCTION public.material_plan_strap_group_id_is_derived(p_line jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT COALESCE(jsonb_typeof(p_line), '') = 'object'
     AND (
       nullif(btrim(COALESCE(p_line ->> 'measure_id', '')), '') IS NOT NULL
       OR nullif(btrim(COALESCE(p_line ->> 'technical_strap_line_id', '')), '') IS NOT NULL
       OR nullif(btrim(COALESCE(p_line ->> 'identity_group_id', '')), '') IS NOT NULL
       OR nullif(btrim(COALESCE(p_line ->> 'identity_basis', '')), '') IS NOT NULL
       OR nullif(btrim(COALESCE(p_line ->> 'base_group_id', '')), '') IS NOT NULL
     );
$$;

CREATE OR REPLACE FUNCTION public.normalize_material_plan_strap_colors(p_lines jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT COALESCE(
    jsonb_agg(
      CASE
        WHEN jsonb_typeof(s.value) <> 'object' THEN s.value
        WHEN public.material_plan_strap_group_id_is_derived(s.value)
          THEN s.value - 'group_name' - 'group_id'
        ELSE s.value - 'group_name'
      END
      ORDER BY s.ordinality
    ),
    '[]'::jsonb
  )
  FROM jsonb_array_elements(COALESCE(p_lines, '[]'::jsonb))
    WITH ORDINALITY AS s(value, ordinality);
$$;

-- Mesma redução que o hash original (tira saldo volátil e ordena), mais a
-- opção de tirar metadado de exibição da tira. p_strip_strap_display = false
-- reproduz o hash gravado antes desta migration.
CREATE OR REPLACE FUNCTION public.normalize_sale_order_material_plan_items(
  p_items jsonb,
  p_strip_strap_display boolean
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_item jsonb;
  v_out jsonb := '[]'::jsonb;
  v_lines jsonb;
BEGIN
  FOR v_item IN
    SELECT i.value
      FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) AS i(value)
     ORDER BY i.value ->> 'item_id'
  LOOP
    IF COALESCE(p_strip_strap_display, false)
       AND jsonb_typeof(v_item -> 'strap_colors') = 'array' THEN
      v_item := (v_item - 'strap_colors') || jsonb_build_object(
        'strap_colors',
        public.normalize_material_plan_strap_colors(v_item -> 'strap_colors')
      );
    END IF;

    SELECT COALESCE(
             jsonb_agg(
               l.value - ARRAY[
                 'available', 'available_qty', 'reserved',
                 'reserved_stock', 'stock_ok', 'shortage'
               ]
               ORDER BY
                 l.value ->> 'product_id',
                 l.value ->> 'component',
                 l.value ->> 'source',
                 l.value ->> 'color',
                 l.value ->> 'required'
             ),
             '[]'::jsonb
           )
      INTO v_lines
      FROM jsonb_array_elements(COALESCE(v_item -> 'lines', '[]'::jsonb)) AS l(value);

    v_item := (v_item - 'lines') || jsonb_build_object('lines', v_lines);
    v_out := v_out || jsonb_build_array(v_item);
  END LOOP;
  RETURN v_out;
END;
$$;

CREATE OR REPLACE FUNCTION public.sale_order_material_plan_source_hash(
  p_sale_order_id uuid,
  p_packaging_mode text,
  p_packaging_product_id uuid,
  p_packaging_quantity numeric,
  p_box_grouping text,
  p_items jsonb
)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT md5(jsonb_build_object(
    'sale_order_id', p_sale_order_id,
    'packaging_mode', p_packaging_mode,
    'packaging_product_id', p_packaging_product_id,
    'packaging_quantity', p_packaging_quantity,
    'box_grouping', p_box_grouping,
    'items', COALESCE(p_items, '[]'::jsonb)
  )::text);
$$;

-- Assinatura do consumo real: material, quantidade e unidade de cada linha.
-- Rótulo e grupo da tira não entram. required é numérico para 15 e 15.0 baterem.
CREATE OR REPLACE FUNCTION public.material_plan_consumption_signature(p_items jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'item_id', i.value ->> 'item_id',
        'lines', COALESCE((
          SELECT jsonb_agg(
                   jsonb_build_object(
                     'material', COALESCE(
                       NULLIF(l.value ->> 'product_id', ''),
                       NULLIF(l.value ->> 'component', ''),
                       NULLIF(l.value ->> 'product_name', ''),
                       ''
                     ),
                     'required', CASE
                       WHEN NULLIF(l.value ->> 'required', '') IS NULL THEN NULL
                       WHEN btrim(l.value ->> 'required') ~ '^-?[0-9]+([.][0-9]+)?$'
                         THEN btrim(l.value ->> 'required')::numeric
                       ELSE NULL
                     END,
                     'unit', COALESCE(l.value ->> 'unit', '')
                   )
                   ORDER BY
                     COALESCE(
                       NULLIF(l.value ->> 'product_id', ''),
                       NULLIF(l.value ->> 'component', ''),
                       ''
                     ),
                     CASE
                       WHEN NULLIF(l.value ->> 'required', '') IS NULL THEN 0
                       WHEN btrim(l.value ->> 'required') ~ '^-?[0-9]+([.][0-9]+)?$'
                         THEN btrim(l.value ->> 'required')::numeric
                       ELSE 0
                     END,
                     COALESCE(l.value ->> 'unit', '')
                 )
            FROM jsonb_array_elements(COALESCE(i.value -> 'lines', '[]'::jsonb)) AS l(value)
        ), '[]'::jsonb)
      )
      ORDER BY i.value ->> 'item_id'
    ),
    '[]'::jsonb
  )
  FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) AS i(value);
$$;

-- true = a revisão comprometida não pode ser reescrita (PZ103).
-- false = o consumo real não mudou (metadado de exibição, ou hash idêntico).
CREATE OR REPLACE FUNCTION public.material_plan_change_requires_compensation(
  p_sale_order_id uuid,
  p_packaging_mode text,
  p_packaging_product_id uuid,
  p_packaging_quantity numeric,
  p_box_grouping text,
  p_stored_hash text,
  p_stored_items jsonb,
  p_new_items jsonb
)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_new_hash text;
  v_legacy_current text;
  v_legacy_stored text;
  v_lines_same boolean;
BEGIN
  -- Três leituras do mesmo plano. Qualquer uma que bata com o hash gravado
  -- descreve os itens de agora ou o snapshot, sem ser mudança de consumo:
  --   hash novo (sem rótulos) dos itens atuais;
  --   hash legado dos itens atuais (realinhamento manual do PV-00255);
  --   hash legado do plan_json armazenado, e só se as linhas também baterem
  --   (sozinho ele é verdadeiro em todo plano honesto e esconderia consumo).
  v_new_hash := public.sale_order_material_plan_source_hash(
    p_sale_order_id,
    p_packaging_mode,
    p_packaging_product_id,
    p_packaging_quantity,
    p_box_grouping,
    public.normalize_sale_order_material_plan_items(p_new_items, true)
  );
  v_legacy_current := public.sale_order_material_plan_source_hash(
    p_sale_order_id,
    p_packaging_mode,
    p_packaging_product_id,
    p_packaging_quantity,
    p_box_grouping,
    public.normalize_sale_order_material_plan_items(p_new_items, false)
  );
  v_legacy_stored := public.sale_order_material_plan_source_hash(
    p_sale_order_id,
    p_packaging_mode,
    p_packaging_product_id,
    p_packaging_quantity,
    p_box_grouping,
    public.normalize_sale_order_material_plan_items(p_stored_items, false)
  );

  IF p_stored_hash IS NOT DISTINCT FROM v_new_hash
     OR p_stored_hash IS NOT DISTINCT FROM v_legacy_current THEN
    RETURN false;
  END IF;

  v_lines_same := public.material_plan_consumption_signature(p_stored_items)
    IS NOT DISTINCT FROM public.material_plan_consumption_signature(p_new_items);

  IF p_stored_hash IS NOT DISTINCT FROM v_legacy_stored AND v_lines_same THEN
    RETURN false;
  END IF;

  -- Hashes divergiram. Rótulo e grupo da tira não são consumo: material,
  -- quantidade e unidade iguais não disparam PZ103.
  IF v_lines_same THEN
    RETURN false;
  END IF;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.material_plan_revision_requires_compensation(
  p_sale_order_id uuid,
  p_stored_hash text,
  p_stored_items jsonb,
  p_new_plan jsonb
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_so public.sale_orders%ROWTYPE;
BEGIN
  SELECT *
    INTO v_so
    FROM public.sale_orders so
   WHERE so.id = p_sale_order_id;
  RETURN public.material_plan_change_requires_compensation(
    p_sale_order_id,
    v_so.packaging_mode,
    v_so.packaging_product_id,
    v_so.packaging_quantity,
    v_so.box_grouping,
    p_stored_hash,
    p_stored_items,
    COALESCE(p_new_plan -> 'items', '[]'::jsonb)
  );
END;
$$;

-- Todas as OPs vivas já existem e o consumo vigente não mudou.
CREATE OR REPLACE FUNCTION public.sale_order_promote_is_idempotent_noop(
  p_sale_order_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_items integer;
  v_with_op integer;
  v_rev record;
  v_plan jsonb;
BEGIN
  SELECT count(*)::integer
    INTO v_items
    FROM public.sale_order_items soi
   WHERE soi.sale_order_id = p_sale_order_id
     AND soi.reference_id IS NOT NULL;
  IF COALESCE(v_items, 0) = 0 THEN
    RETURN false;
  END IF;

  SELECT count(*)::integer
    INTO v_with_op
    FROM public.sale_order_items soi
   WHERE soi.sale_order_id = p_sale_order_id
     AND soi.reference_id IS NOT NULL
     AND (
       SELECT count(*)
         FROM public.orders o
        WHERE o.sale_order_item_id = soi.id
          AND o.deleted_at IS NULL
          AND o.status NOT IN (
            'Cancelada', 'Cancelado', 'Finalizado', 'FINALIZADO',
            'Concluído', 'Concluido', 'Concluída'
          )
     ) = 1;
  IF v_with_op IS DISTINCT FROM v_items THEN
    RETURN false;
  END IF;

  SELECT r.source_hash, r.plan_json
    INTO v_rev
    FROM public.sale_order_material_plan_revisions r
   WHERE r.sale_order_id = p_sale_order_id
     AND r.is_current
   ORDER BY r.revision_no DESC
   LIMIT 1;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  v_plan := public.build_sale_order_material_plan(p_sale_order_id);
  RETURN NOT public.material_plan_revision_requires_compensation(
    p_sale_order_id,
    v_rev.source_hash,
    v_rev.plan_json,
    v_plan
  );
END;
$$;

-- Sai de committed só quando não resta débito de produção sem estorno.
-- Segunda chamada (já superseded / sem vigente) devolve 0.
CREATE OR REPLACE FUNCTION public.reopen_committed_sale_order_material_plan(
  p_sale_order_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_n integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM public.sale_order_material_plan_revisions r
     WHERE r.sale_order_id = p_sale_order_id
       AND r.is_current
       AND r.status = 'committed'
  ) THEN
    RETURN 0;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.orders o
      JOIN public.stock_movements sm ON sm.order_id = o.id
     WHERE o.sale_order_id = p_sale_order_id
       AND o.deleted_at IS NULL
       AND sm.movement_type = 'out'
       AND sm.strap_variant_id IS NULL
       AND sm.sale_order_strap_demand_id IS NULL
       AND sm.strap_stock_floor_contribution_id IS NULL
       AND sm.strap_batch_item_id IS NULL
       AND sm.service_order_item_id IS NULL
       AND COALESCE(sm.description, '') NOT ILIKE 'Debito Tira%'
       AND NOT EXISTS (
         SELECT 1
           FROM public.sale_order_resync_movement_supersessions rms
          WHERE rms.original_movement_id = sm.id
       )
  ) THEN
    RETURN 0;
  END IF;

  UPDATE public.sale_order_material_plan_revisions
     SET status = 'superseded',
         is_current = false
   WHERE sale_order_id = p_sale_order_id
     AND is_current
     AND status = 'committed';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

REVOKE ALL ON FUNCTION public.material_plan_strap_group_id_is_derived(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.normalize_material_plan_strap_colors(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.normalize_sale_order_material_plan_items(jsonb, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.sale_order_material_plan_source_hash(uuid, text, uuid, numeric, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.material_plan_consumption_signature(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.material_plan_change_requires_compensation(uuid, text, uuid, numeric, text, text, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.material_plan_revision_requires_compensation(uuid, text, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.sale_order_promote_is_idempotent_noop(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.reopen_committed_sale_order_material_plan(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION public.material_plan_change_requires_compensation(uuid, text, uuid, numeric, text, text, jsonb, jsonb) IS
  'pz103_exibicao_tira_20270109040000 — true quando o plano comprometido mudou de consumo (PZ103). group_name e group_id derivado não contam.';

-- ---------------------------------------------------------------------------
-- build_sale_order_material_plan: hash sem metadado de exibição
-- ---------------------------------------------------------------------------
DO $patch_build_hash$
DECLARE
  v_oid oid := 'public.build_sale_order_material_plan(uuid)'::regprocedure;
  v_def text;
  v_hits integer;
  v_old text := $old$  -- O hash identifica somente fontes materiais/técnicas. Saldo disponível,
  -- warnings e order_version são deliberadamente excluídos: uma alteração
  -- financeira/status ou outra OP consumindo estoque não muda o plano deste PV.
  SELECT COALESCE(
           jsonb_agg(
             (i.value - 'lines') || jsonb_build_object(
               'lines', COALESCE((
                 SELECT jsonb_agg(
                          l.value - ARRAY[
                            'available', 'available_qty', 'reserved',
                            'reserved_stock', 'stock_ok', 'shortage'
                          ]
                          ORDER BY
                            l.value ->> 'product_id',
                            l.value ->> 'component',
                            l.value ->> 'source',
                            l.value ->> 'color',
                            l.value ->> 'required'
                        )
                   FROM jsonb_array_elements(
                     COALESCE(i.value -> 'lines', '[]'::jsonb)
                   ) AS l(value)
               ), '[]'::jsonb)
             )
             ORDER BY i.value ->> 'item_id'
           ),
           '[]'::jsonb
         )
    INTO v_hash_items
    FROM jsonb_array_elements(v_items) AS i(value);

  v_source_hash := md5(jsonb_build_object(
    'sale_order_id', p_sale_order_id,
    'packaging_mode', v_so.packaging_mode,
    'packaging_product_id', v_so.packaging_product_id,
    'packaging_quantity', v_so.packaging_quantity,
    'box_grouping', v_so.box_grouping,
    'items', v_hash_items
  )::text);$old$;
  v_new text := $new$  -- O hash identifica somente fontes materiais/técnicas. Saldo disponível,
  -- warnings e order_version são deliberadamente excluídos: uma alteração
  -- financeira/status ou outra OP consumindo estoque não muda o plano deste PV.
  -- pz103_exibicao_tira_20270109040000: group_name e group_id derivado
  -- (rótulo da tira) não entram. O hash compara o consumo real.
  v_hash_items := public.normalize_sale_order_material_plan_items(v_items, true);
  v_source_hash := public.sale_order_material_plan_source_hash(
    p_sale_order_id,
    v_so.packaging_mode,
    v_so.packaging_product_id,
    v_so.packaging_quantity,
    v_so.box_grouping,
    v_hash_items
  );$new$;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'build_sale_order_material_plan ausente';
  END IF;
  v_def := pg_get_functiondef(v_oid);
  IF position('pz103_exibicao_tira_20270109040000' IN v_def) > 0 THEN
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION
      'build_sale_order_material_plan: bloco do hash não encontrado (hits=%); revise 20270109040000',
      coalesce(v_hits, 0);
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
  IF position('normalize_sale_order_material_plan_items' IN pg_get_functiondef(v_oid)) = 0 THEN
    RAISE EXCEPTION 'build_sale_order_material_plan não passou a usar o hash sem exibição';
  END IF;
END;
$patch_build_hash$;

-- ---------------------------------------------------------------------------
-- persist: PZ103 só quando o consumo real mudou
-- ---------------------------------------------------------------------------
DO $patch_persist$
DECLARE
  v_oid oid := 'public.persist_sale_order_material_plan_revision(uuid,text)'::regprocedure;
  v_def text;
  v_hits integer;
  v_old text := $old$  IF FOUND AND v_current.status = 'committed' THEN
    IF v_current.source_hash IS DISTINCT FROM v_plan ->> 'source_hash' THEN
      RAISE EXCEPTION
        'Plano material já comprometido no fato físico; mudança exige compensação'
        USING ERRCODE = 'PZ103';
    END IF;
    RETURN v_current.id;
  END IF;$old$;
  v_new text := $new$  IF FOUND AND v_current.status = 'committed' THEN
    -- pz103_exibicao_tira_20270109040000: hash idêntico OU só metadado de
    -- exibição (group_name / group_id derivado) não é mudança de consumo.
    IF public.material_plan_revision_requires_compensation(
      p_sale_order_id,
      v_current.source_hash,
      (
        SELECT r.plan_json
          FROM public.sale_order_material_plan_revisions r
         WHERE r.id = v_current.id
      ),
      v_plan
    ) THEN
      RAISE EXCEPTION
        'Plano material já comprometido no fato físico; mudança exige compensação'
        USING ERRCODE = 'PZ103';
    END IF;
    RETURN v_current.id;
  END IF;$new$;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'persist_sale_order_material_plan_revision ausente';
  END IF;
  v_def := pg_get_functiondef(v_oid);
  IF position('material_plan_revision_requires_compensation' IN v_def) > 0 THEN
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION
      'persist_sale_order_material_plan_revision: guarda PZ103 não encontrada (hits=%); revise 20270109040000',
      coalesce(v_hits, 0);
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_persist$;

-- ---------------------------------------------------------------------------
-- promote: OPs já existem e consumo igual → status + limpa fase/erro
-- ---------------------------------------------------------------------------
DO $patch_promote$
DECLARE
  v_oid oid := 'public.execute_sale_order_command(uuid,text,bigint,text,jsonb,uuid)'::regprocedure;
  v_def text;
  v_hits integer;
  v_old text := $old$      WHEN 'promote' THEN
        v_plan_revision_id := public.persist_sale_order_material_plan_revision(
          p_sale_order_id,
          'promotion'
        );
        IF v_config.promotion_atomicity_mode = 'partial'
           AND v_config.partial_promotion_enabled THEN
          v_result := public.promote_sale_order_partial_internal(
            p_sale_order_id,
            'Em Produção'
          );
          PERFORM set_config('app.promote_sale_order_to_production', '1', true);
          UPDATE public.sale_orders
             SET status = 'Em Produção', updated_at = now()
           WHERE id = p_sale_order_id
             AND status IS DISTINCT FROM 'Em Produção';
          v_result := v_result || jsonb_build_object('atomicity_mode', 'partial');
        ELSE
          v_result := public.promote_sale_order_atomic_internal(
            p_sale_order_id,
            'Em Produção'
          );
        END IF;$old$;
  v_new text := $new$      WHEN 'promote' THEN
        -- pz103_exibicao_tira_20270109040000: OPs já existem e o consumo não
        -- mudou. Não regrava o plano (evita PZ103 por rótulo de tira), não
        -- cria OP/OC/OS/CMV e não movimenta estoque. Só limpa a fase falha.
        IF public.sale_order_promote_is_idempotent_noop(p_sale_order_id) THEN
          -- Não grava status. UPDATE OF status dispara OP, OC, OS, CMV e
          -- estoque mesmo quando o valor já é Em Produção. As OPs já existem
          -- e o consumo não mudou: só limpa a fase falha.
          UPDATE public.sale_orders
             SET command_phase = 'idle',
                 command_error = NULL,
                 command_target_status = NULL,
                 command_job_id = NULL,
                 command_started_at = NULL
           WHERE id = p_sale_order_id
             AND (
               command_phase IS DISTINCT FROM 'idle'
               OR command_error IS NOT NULL
               OR command_target_status IS NOT NULL
               OR command_job_id IS NOT NULL
               OR command_started_at IS NOT NULL
             );
          v_result := jsonb_build_object(
            'ok', true,
            'idempotent_promote', true,
            'consumption_unchanged', true,
            'target_status', 'Em Produção',
            'sale_order_id', p_sale_order_id
          );
        ELSE
        v_plan_revision_id := public.persist_sale_order_material_plan_revision(
          p_sale_order_id,
          'promotion'
        );
        IF v_config.promotion_atomicity_mode = 'partial'
           AND v_config.partial_promotion_enabled THEN
          v_result := public.promote_sale_order_partial_internal(
            p_sale_order_id,
            'Em Produção'
          );
          PERFORM set_config('app.promote_sale_order_to_production', '1', true);
          UPDATE public.sale_orders
             SET status = 'Em Produção', updated_at = now()
           WHERE id = p_sale_order_id
             AND status IS DISTINCT FROM 'Em Produção';
          v_result := v_result || jsonb_build_object('atomicity_mode', 'partial');
        ELSE
          v_result := public.promote_sale_order_atomic_internal(
            p_sale_order_id,
            'Em Produção'
          );
        END IF;
        END IF;$new$;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'execute_sale_order_command ausente';
  END IF;
  v_def := pg_get_functiondef(v_oid);
  IF position('sale_order_promote_is_idempotent_noop' IN v_def) > 0 THEN
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION
      'execute_sale_order_command: ramo promote não encontrado (hits=%); revise 20270109040000',
      coalesce(v_hits, 0);
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_promote$;

-- ---------------------------------------------------------------------------
-- Desfazer faturamento: débito estornado reabre o plano
-- ---------------------------------------------------------------------------
DO $patch_revert$
DECLARE
  v_oid oid := 'public.revert_invoiced_sale_order_internal_108(uuid,text)'::regprocedure;
  v_def text;
  v_hits integer;
  v_old text := $old$  PERFORM set_config('app.sale_order_command_parent_receipt_id', COALESCE(v_prev_parent, ''), true);

  -- h) financeiro$old$;
  v_new text := $new$  PERFORM set_config('app.sale_order_command_parent_receipt_id', COALESCE(v_prev_parent, ''), true);

  -- pz103_exibicao_tira_20270109040000: se o débito de produção foi estornado
  -- (não sobrou OUT sem supersessão), o plano deixa de estar committed.
  -- Com apontamento real o débito permanece e a função devolve 0.
  -- Segunda reversão não chega aqui (status já não é Faturado); a função
  -- em si também é idempotente.
  PERFORM public.reopen_committed_sale_order_material_plan(p_sale_order_id);

  -- h) financeiro$new$;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'revert_invoiced_sale_order_internal_108 ausente';
  END IF;
  v_def := pg_get_functiondef(v_oid);
  IF position('reopen_committed_sale_order_material_plan' IN v_def) > 0 THEN
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION
      'revert_invoiced_sale_order_internal_108: âncora do financeiro não encontrada (hits=%); revise 20270109040000',
      coalesce(v_hits, 0);
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_revert$;

-- ---------------------------------------------------------------------------
-- Retry da fila não entra em loop no PZ103
-- ---------------------------------------------------------------------------
DO $patch_retry$
DECLARE
  v_oid oid := 'public.retry_sale_order_materialization(uuid)'::regprocedure;
  v_def text;
  v_hits integer;
  v_old text := $old$  IF COALESCE(v_so.command_phase, 'idle') IS DISTINCT FROM 'failed' THEN
    RAISE EXCEPTION 'Só é possível retentar PV em command_phase=failed'
      USING ERRCODE = 'P0001';
  END IF;$old$;
  v_new text := $new$  IF COALESCE(v_so.command_phase, 'idle') IS DISTINCT FROM 'failed' THEN
    RAISE EXCEPTION 'Só é possível retentar PV em command_phase=failed'
      USING ERRCODE = 'P0001';
  END IF;
  -- pz103_exibicao_tira_20270109040000: erro determinístico. Cada clique
  -- criava job dead_letter e subia order_version (PV-00255, 16 → 38).
  IF v_so.command_error ILIKE '%PZ103%'
     OR v_so.command_error ILIKE '%Plano material já comprometido%'
     OR v_so.command_error ILIKE '%mudança exige compensação%'
     OR v_so.command_error ILIKE '%mudanca exige compensacao%' THEN
    RAISE EXCEPTION
      'Plano material já comprometido no fato físico; mudança exige compensação. Tentar de novo não resolve — compense o débito antes de promover outra vez.'
      USING ERRCODE = 'PZ103';
  END IF;$new$;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'retry_sale_order_materialization ausente';
  END IF;
  v_def := pg_get_functiondef(v_oid);
  IF position('pz103_exibicao_tira_20270109040000' IN v_def) > 0 THEN
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION
      'retry_sale_order_materialization: guarda de fase não encontrada (hits=%); revise 20270109040000',
      coalesce(v_hits, 0);
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$patch_retry$;

-- ---------------------------------------------------------------------------
-- Prova do caso PV-00255, sem gravar pedido e sem schema_migrations.
-- Hash só com group_name (ou group_id) diferente NÃO exige compensação.
-- source_hash realinhado no algoritmo antigo sobre os itens atuais, com
-- plan_json ainda nas strap_colors antigas, também não exige.
-- Mudança de quantidade consumida exige.
-- ---------------------------------------------------------------------------
DO $pz103_display_hash_proof$
DECLARE
  v_id uuid := '00000000-0000-4000-8000-000000000255';
  v_line uuid := '11111111-1111-4111-8111-111111111111';
  v_group uuid := '22222222-2222-4222-8222-222222222222';
  v_group_b uuid := '33333333-3333-4333-8333-333333333333';
  v_base jsonb;
  v_name jsonb;
  v_derived jsonb;
  v_stock jsonb;
  v_legacy_a jsonb;
  v_legacy_b jsonb;
  v_consumo jsonb;
  v_hash_base text;
  v_hash_name text;
  v_hash_derived text;
  v_hash_stock text;
  v_hash_legacy_a text;
  v_hash_legacy_b text;
  v_hash_consumo text;
  v_legacy_stored text;
  v_old_json jsonb;
  v_realigned text;
  v_mode text := 'individual_amarrado';
BEGIN
  v_base := jsonb_build_array(jsonb_build_object(
    'item_id', v_id,
    'reference_id', v_id,
    'quantity', 10,
    'strap_colors', jsonb_build_array(jsonb_build_object(
      'technical_strap_line_id', v_line,
      'measure_id', v_line,
      'identity_basis', 'reference_base',
      'group_id', v_group,
      'group_name', 'TIRA OVERLOCK',
      'color', 'PRETO',
      'consumption', 1.5
    )),
    'lines', jsonb_build_array(jsonb_build_object(
      'product_id', v_id,
      'component', 'Tira',
      'source', 'strap',
      'color', 'PRETO',
      'required', 15,
      'available', 999
    ))
  ));

  v_name := jsonb_set(v_base, '{0,strap_colors,0,group_name}', '"OUTRO RÓTULO"'::jsonb);
  v_derived := jsonb_set(v_base, '{0,strap_colors,0,group_id}', to_jsonb(v_group_b::text));
  v_stock := jsonb_set(v_base, '{0,lines,0,available}', '1'::jsonb);
  v_consumo := jsonb_set(v_base, '{0,lines,0,required}', '99'::jsonb);

  v_legacy_a := jsonb_build_array(jsonb_build_object(
    'item_id', v_id,
    'quantity', 10,
    'strap_colors', jsonb_build_array(jsonb_build_object(
      'group_id', v_group,
      'group_name', 'TIRA LEGADA',
      'consumption', 1.5
    )),
    'lines', jsonb_build_array(jsonb_build_object(
      'product_id', v_id,
      'component', 'Tira',
      'required', 15
    ))
  ));
  v_legacy_b := jsonb_set(v_legacy_a, '{0,strap_colors,0,group_id}', to_jsonb(v_group_b::text));

  v_hash_base := public.sale_order_material_plan_source_hash(
    v_id, v_mode, NULL, NULL, NULL,
    public.normalize_sale_order_material_plan_items(v_base, true)
  );
  v_hash_name := public.sale_order_material_plan_source_hash(
    v_id, v_mode, NULL, NULL, NULL,
    public.normalize_sale_order_material_plan_items(v_name, true)
  );
  v_hash_derived := public.sale_order_material_plan_source_hash(
    v_id, v_mode, NULL, NULL, NULL,
    public.normalize_sale_order_material_plan_items(v_derived, true)
  );
  v_hash_stock := public.sale_order_material_plan_source_hash(
    v_id, v_mode, NULL, NULL, NULL,
    public.normalize_sale_order_material_plan_items(v_stock, true)
  );
  v_hash_legacy_a := public.sale_order_material_plan_source_hash(
    v_id, v_mode, NULL, NULL, NULL,
    public.normalize_sale_order_material_plan_items(v_legacy_a, true)
  );
  v_hash_legacy_b := public.sale_order_material_plan_source_hash(
    v_id, v_mode, NULL, NULL, NULL,
    public.normalize_sale_order_material_plan_items(v_legacy_b, true)
  );
  v_hash_consumo := public.sale_order_material_plan_source_hash(
    v_id, v_mode, NULL, NULL, NULL,
    public.normalize_sale_order_material_plan_items(v_consumo, true)
  );

  IF v_hash_base IS DISTINCT FROM v_hash_name THEN
    RAISE EXCEPTION 'group_name sozinho mudou o hash';
  END IF;
  IF v_hash_base IS DISTINCT FROM v_hash_derived THEN
    RAISE EXCEPTION 'group_id derivado mudou o hash';
  END IF;
  IF v_hash_base IS DISTINCT FROM v_hash_stock THEN
    RAISE EXCEPTION 'saldo disponível mudou o hash';
  END IF;
  IF v_hash_legacy_a IS NOT DISTINCT FROM v_hash_legacy_b THEN
    RAISE EXCEPTION 'group_id legado (não derivado) deveria mudar o hash';
  END IF;
  IF v_hash_base IS NOT DISTINCT FROM v_hash_consumo THEN
    RAISE EXCEPTION 'consumo real não mudou o hash';
  END IF;

  -- Hash gravado no algoritmo antigo, com group_name dentro.
  v_legacy_stored := public.sale_order_material_plan_source_hash(
    v_id, v_mode, NULL, NULL, NULL,
    public.normalize_sale_order_material_plan_items(v_base, false)
  );
  IF v_legacy_stored IS NOT DISTINCT FROM v_hash_base THEN
    RAISE EXCEPTION 'fixture não diferencia hash antigo do novo';
  END IF;

  IF public.material_plan_change_requires_compensation(
       v_id, v_mode, NULL, NULL, NULL,
       v_legacy_stored, v_base, v_name
     ) THEN
    RAISE EXCEPTION 'PZ103 disparou só com group_name diferente';
  END IF;
  IF public.material_plan_change_requires_compensation(
       v_id, v_mode, NULL, NULL, NULL,
       v_legacy_stored, v_base, v_derived
     ) THEN
    RAISE EXCEPTION 'PZ103 disparou só com group_id derivado diferente';
  END IF;
  IF NOT public.material_plan_change_requires_compensation(
       v_id, v_mode, NULL, NULL, NULL,
       v_legacy_stored, v_base, v_consumo
     ) THEN
    RAISE EXCEPTION 'mudança real de consumo não disparou PZ103';
  END IF;
  -- Embalagem e group_id, com as mesmas linhas, não são consumo.
  IF public.material_plan_change_requires_compensation(
       v_id, 'caixa_fechada', NULL, NULL, NULL,
       v_legacy_stored, v_base, v_base
     ) THEN
    RAISE EXCEPTION 'embalagem sem mudar linhas disparou PZ103';
  END IF;
  IF public.material_plan_change_requires_compensation(
       v_id, v_mode, NULL, NULL, NULL,
       v_hash_legacy_a, v_legacy_a, v_legacy_b
     ) THEN
    RAISE EXCEPTION 'group_id de tira com as mesmas linhas disparou PZ103';
  END IF;

  -- Correção manual de 07/12: source_hash da rev 2 foi regravado com o
  -- algoritmo ANTIGO sobre os itens ATUAIS (63e9a00f -> c90c6d87), e o
  -- plan_json ficou com strap_colors antigos (group_id nulo, group_name vazio).
  v_old_json := jsonb_set(
    jsonb_set(v_base, '{0,strap_colors,0,group_id}', 'null'::jsonb),
    '{0,strap_colors,0,group_name}',
    '""'::jsonb
  );
  v_realigned := public.sale_order_material_plan_source_hash(
    v_id, v_mode, NULL, NULL, NULL,
    public.normalize_sale_order_material_plan_items(v_base, false)
  );
  IF v_realigned IS DISTINCT FROM v_legacy_stored THEN
    RAISE EXCEPTION 'hash realinhado não é o legado dos itens atuais';
  END IF;
  IF v_realigned IS NOT DISTINCT FROM public.sale_order_material_plan_source_hash(
       v_id, v_mode, NULL, NULL, NULL,
       public.normalize_sale_order_material_plan_items(v_old_json, false)
     ) THEN
    RAISE EXCEPTION 'fixture não separa hash realinhado do plan_json antigo';
  END IF;
  IF public.material_plan_change_requires_compensation(
       v_id, v_mode, NULL, NULL, NULL,
       v_realigned, v_old_json, v_base
     ) THEN
    RAISE EXCEPTION 'source_hash realinhado com algoritmo antigo + plan_json com strap_colors antigos disparou PZ103';
  END IF;
  IF NOT public.material_plan_change_requires_compensation(
       v_id, v_mode, NULL, NULL, NULL,
       v_realigned, v_old_json, v_consumo
     ) THEN
    RAISE EXCEPTION 'consumo real com hash realinhado e plan_json antigo não disparou PZ103';
  END IF;
END;
$pz103_display_hash_proof$;
