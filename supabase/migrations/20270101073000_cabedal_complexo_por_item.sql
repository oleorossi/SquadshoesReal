-- ════════════════════════════════════════════════════════════════════════════
-- Cabedal complexo por ITEM da ficha técnica (pedido do Leonardo, 30/11 22:02).
--
-- Antes: a referência inteira era "cabedal complexo" (atelier_complex_references
-- por setor) e a compra/reserva ANTECIPADA levava todo o material da ficha
-- (cabedal + acessórios + BOM inteira) — cabedal_prep_material_product_ids.
--
-- Agora: na ficha, cada item (material do cabedal, linha da BOM, componente
-- direto, acessório, linha de tira) pode ser marcado "Cabedal complexo (Ateliê)".
--  * Referência COM itens marcados → OC do kit, reserva do kit e motor
--    antecipam só o material desses itens (e só a quantidade deles). O resto
--    segue o fluxo normal da OP.
--  * Referência complexa SEM itens marcados → continua como hoje (tudo
--    antecipado). A ficha mostra o aviso "marque os itens".
--  * Nada é marcado por esta migration: o cadastro nasce vazio.
-- Leitura: usuário aprovado. Escrita: só pela RPC atelier_set_complex_items.
-- ════════════════════════════════════════════════════════════════════════════

-- ─── 1. Cadastro: itens marcados ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.atelier_complex_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_id uuid NOT NULL REFERENCES public.technical_sheets(id) ON DELETE CASCADE,
  item_kind text NOT NULL CHECK (item_kind IN ('upper', 'bom', 'direct', 'accessory', 'strap')),
  -- upper: 'upper' · bom: sheet_materials.id · direct/accessory: product_id ·
  -- strap: technical_strap_line_id
  item_key text NOT NULL CHECK (btrim(item_key) <> ''),
  label text,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (reference_id, item_kind, item_key)
);

CREATE INDEX IF NOT EXISTS idx_atelier_complex_items_ref
  ON public.atelier_complex_items (reference_id);

COMMENT ON TABLE public.atelier_complex_items IS
  'Itens da ficha técnica que fazem parte do cabedal complexo (Ateliê). Só eles entram na compra/reserva antecipada. Vazio = referência complexa antiga (tudo antecipado).';

ALTER TABLE public.atelier_complex_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS atelier_complex_items_select ON public.atelier_complex_items;
CREATE POLICY atelier_complex_items_select ON public.atelier_complex_items
  FOR SELECT TO authenticated USING (public.is_approved_user());
REVOKE ALL ON public.atelier_complex_items FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.atelier_complex_items FROM authenticated;
GRANT SELECT ON public.atelier_complex_items TO authenticated;
GRANT ALL ON public.atelier_complex_items TO service_role;

-- Bloqueio do Operador de corte (PR #807), se já estiver no banco.
DO $do$
BEGIN
  IF to_regprocedure('public.aplicar_bloqueio_operador_corte()') IS NOT NULL THEN
    PERFORM public.aplicar_bloqueio_operador_corte();
  END IF;
END
$do$;

-- ─── 2. Helpers ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.atelier_reference_has_item_marks(p_reference_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.atelier_complex_items i WHERE i.reference_id = p_reference_id
  );
$function$;

-- 'items' = antecipa só os itens marcados · 'legacy' = complexa sem marcação
-- (tudo antecipado) · NULL = referência simples.
CREATE OR REPLACE FUNCTION public.atelier_reference_kit_mode(p_reference_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN p_reference_id IS NULL THEN NULL
    WHEN public.atelier_reference_has_item_marks(p_reference_id) THEN 'items'
    WHEN cardinality(public.atelier_reference_street_sectors(p_reference_id)) > 0 THEN 'legacy'
    ELSE NULL
  END;
$function$;

-- Item marcado → produtos/grupos que ele consome, lidos AO VIVO da ficha
-- (se o material da linha mudar na ficha, a marcação acompanha).
CREATE OR REPLACE FUNCTION public.atelier_complex_item_targets(p_reference_id uuid)
RETURNS TABLE (item_kind text, item_key text, label text, product_ids uuid[], group_ids uuid[])
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH ts AS (
    SELECT t.* FROM public.technical_sheets t WHERE t.id = p_reference_id
  ),
  m AS (
    SELECT i.* FROM public.atelier_complex_items i WHERE i.reference_id = p_reference_id
  )
  SELECT
    m.item_kind,
    m.item_key,
    m.label,
    COALESCE(CASE m.item_kind
      WHEN 'upper' THEN array_remove(ARRAY[ts.upper_material_product_id], NULL)
      WHEN 'bom' THEN (
        SELECT array_remove(array_agg(sm.product_id), NULL)
          FROM public.sheet_materials sm
         WHERE sm.sheet_id = ts.id AND sm.id::text = m.item_key
      )
      WHEN 'direct' THEN (
        SELECT array_remove(array_agg(NULLIF(e ->> 'product_id', '')::uuid), NULL)
          FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(ts.direct_components) = 'array' THEN ts.direct_components ELSE '[]'::jsonb END
          ) e
         WHERE e ->> 'product_id' = m.item_key
      )
      WHEN 'accessory' THEN (
        SELECT array_remove(array_agg(NULLIF(e ->> 'product_id', '')::uuid), NULL)
          FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(ts.components_accessories) = 'array' THEN ts.components_accessories ELSE '[]'::jsonb END
          ) e
         WHERE e ->> 'product_id' = m.item_key
      )
    END, ARRAY[]::uuid[]) AS product_ids,
    COALESCE(CASE m.item_kind
      WHEN 'upper' THEN CASE
        WHEN ts.upper_material_product_id IS NULL THEN array_remove(ARRAY[ts.upper_material_group_id], NULL)
        ELSE ARRAY[]::uuid[] END
      WHEN 'bom' THEN (
        SELECT array_remove(array_agg(sm.group_id) FILTER (WHERE sm.product_id IS NULL), NULL)
          FROM public.sheet_materials sm
         WHERE sm.sheet_id = ts.id AND sm.id::text = m.item_key
      )
      WHEN 'strap' THEN (
        SELECT array_remove(ARRAY[
                 NULLIF(e ->> 'material_group_id', '')::uuid,
                 NULLIF(e ->> 'base_group_id', '')::uuid,
                 NULLIF(e ->> 'group_id', '')::uuid
               ], NULL)
          FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(ts.strap_colors) = 'array' THEN ts.strap_colors ELSE '[]'::jsonb END
          ) e
         WHERE COALESCE(NULLIF(e ->> 'technical_strap_line_id', ''), e ->> 'id') = m.item_key
         LIMIT 1
      )
    END, ARRAY[]::uuid[]) AS group_ids
  FROM m CROSS JOIN ts;
$function$;

-- Linhas de consumo (ficha × grade) dos itens COMPLEXOS de um PV.
--  kit_mode 'legacy' → todas as linhas do item (como antes)
--  kit_mode 'items'  → só as linhas dos itens marcados
CREATE OR REPLACE FUNCTION public.atelier_pv_kit_lines(p_sale_order_id uuid)
RETURNS TABLE (sale_order_item_id uuid, product_id uuid, required numeric, kit_mode text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.sale_order_items soi
     WHERE soi.sale_order_id = p_sale_order_id
       AND soi.reference_id IS NOT NULL
       AND soi.production_excluded_at IS NULL
       AND public.atelier_reference_kit_mode(soi.reference_id) IS NOT NULL
  ) THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH cx AS (
    SELECT soi.id, soi.reference_id, public.atelier_reference_kit_mode(soi.reference_id) AS mode
      FROM public.sale_order_items soi
     WHERE soi.sale_order_id = p_sale_order_id
       AND soi.reference_id IS NOT NULL
       AND soi.production_excluded_at IS NULL
  ),
  dl AS (
    SELECT d.sale_order_item_id AS item_id, d.product_id AS pid, d.required AS req
      FROM public.sale_order_material_demand_lines(p_sale_order_id) d
  ),
  tg AS (
    SELECT cx.id AS item_id, t.item_kind, t.item_key, t.product_ids, t.group_ids
      FROM cx CROSS JOIN LATERAL public.atelier_complex_item_targets(cx.reference_id) t
     WHERE cx.mode = 'items'
  ),
  strap_p AS (
    SELECT tg.item_id, x.pid
      FROM tg
      JOIN public.sale_order_strap_demands sd
        ON sd.sale_order_item_id = tg.item_id
       AND sd.technical_strap_line_id::text = tg.item_key
       AND COALESCE(sd.is_current, true)
      CROSS JOIN LATERAL unnest(ARRAY[sd.base_product_id, sd.finished_product_id, sd.purchase_product_id]) x(pid)
     WHERE tg.item_kind = 'strap' AND x.pid IS NOT NULL
  )
  SELECT dl.item_id, dl.pid, SUM(dl.req)::numeric, 'legacy'::text
    FROM dl JOIN cx ON cx.id = dl.item_id AND cx.mode = 'legacy'
   GROUP BY dl.item_id, dl.pid
  UNION ALL
  SELECT dl.item_id, dl.pid, SUM(dl.req)::numeric, 'items'::text
    FROM dl
    JOIN cx ON cx.id = dl.item_id AND cx.mode = 'items'
    JOIN public.products p ON p.id = dl.pid
   WHERE EXISTS (
           SELECT 1 FROM tg
            WHERE tg.item_id = dl.item_id
              AND (dl.pid = ANY (tg.product_ids) OR p.group_id = ANY (tg.group_ids))
         )
      OR EXISTS (SELECT 1 FROM strap_p s WHERE s.item_id = dl.item_id AND s.pid = dl.pid)
   GROUP BY dl.item_id, dl.pid;
END;
$function$;

-- Produtos do kit de UM item do PV (só referência com itens marcados).
-- NULL = sem marcação (quem chama mantém o comportamento antigo).
CREATE OR REPLACE FUNCTION public.atelier_item_kit_product_ids(p_sale_order_item_id uuid)
RETURNS uuid[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_so uuid;
  v_ref uuid;
  v_out uuid[];
BEGIN
  SELECT soi.sale_order_id, soi.reference_id INTO v_so, v_ref
    FROM public.sale_order_items soi WHERE soi.id = p_sale_order_item_id;
  IF v_ref IS NULL OR NOT public.atelier_reference_has_item_marks(v_ref) THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(array_agg(DISTINCT x.pid), ARRAY[]::uuid[])
    INTO v_out
    FROM (
      SELECT kl.product_id AS pid
        FROM public.atelier_pv_kit_lines(v_so) kl
       WHERE kl.sale_order_item_id = p_sale_order_item_id AND kl.kit_mode = 'items'
      UNION
      -- tira marcada: base/acabada da demanda de tira desta linha
      SELECT y.pid
        FROM public.atelier_complex_item_targets(v_ref) t
        JOIN public.sale_order_strap_demands sd
          ON sd.sale_order_item_id = p_sale_order_item_id
         AND sd.technical_strap_line_id::text = t.item_key
         AND COALESCE(sd.is_current, true)
        CROSS JOIN LATERAL unnest(ARRAY[sd.base_product_id, sd.finished_product_id]) y(pid)
       WHERE t.item_kind = 'strap'
      UNION
      -- componente/acessório/BOM com SKU fixo marcado
      SELECT unnest(t.product_ids)
        FROM public.atelier_complex_item_targets(v_ref) t
    ) x
   WHERE x.pid IS NOT NULL;
  RETURN v_out;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.atelier_reference_has_item_marks(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.atelier_reference_kit_mode(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.atelier_complex_item_targets(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.atelier_pv_kit_lines(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.atelier_item_kit_product_ids(uuid) TO authenticated, service_role;

-- ─── 3. RPC de gravação (a ficha chama) ─────────────────────────────────────
-- p_items: [{"kind":"strap","key":"<technical_strap_line_id>","label":"FRENTE"}, ...]
-- Substitui a lista inteira da referência. Lista vazia = volta ao modo antigo.
CREATE OR REPLACE FUNCTION public.atelier_set_complex_items(p_reference_id uuid, p_items jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_ts public.technical_sheets%ROWTYPE;
  v_e jsonb;
  v_kind text;
  v_key text;
  v_ok boolean;
  v_keep text[] := ARRAY[]::text[];
  v_n int := 0;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Sem permissão para alterar a ficha técnica' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_ts FROM public.technical_sheets WHERE id = p_reference_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ficha técnica não encontrada' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(COALESCE(p_items, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'Lista de itens inválida' USING ERRCODE = '22023';
  END IF;

  FOR v_e IN SELECT value FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) LOOP
    v_kind := NULLIF(btrim(v_e ->> 'kind'), '');
    v_key := NULLIF(btrim(v_e ->> 'key'), '');
    IF v_kind IS NULL OR v_key IS NULL THEN
      RAISE EXCEPTION 'Item sem tipo ou chave' USING ERRCODE = '22023';
    END IF;
    v_ok := CASE v_kind
      WHEN 'upper' THEN v_key = 'upper' AND (
        v_ts.upper_material_product_id IS NOT NULL OR v_ts.upper_material_group_id IS NOT NULL)
      WHEN 'bom' THEN EXISTS (
        SELECT 1 FROM public.sheet_materials sm WHERE sm.sheet_id = p_reference_id AND sm.id::text = v_key)
      WHEN 'direct' THEN EXISTS (
        SELECT 1 FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(v_ts.direct_components) = 'array' THEN v_ts.direct_components ELSE '[]'::jsonb END) e
         WHERE e ->> 'product_id' = v_key)
      WHEN 'accessory' THEN EXISTS (
        SELECT 1 FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(v_ts.components_accessories) = 'array' THEN v_ts.components_accessories ELSE '[]'::jsonb END) e
         WHERE e ->> 'product_id' = v_key)
      WHEN 'strap' THEN EXISTS (
        SELECT 1 FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(v_ts.strap_colors) = 'array' THEN v_ts.strap_colors ELSE '[]'::jsonb END) e
         WHERE COALESCE(NULLIF(e ->> 'technical_strap_line_id', ''), e ->> 'id') = v_key)
      ELSE false
    END;
    IF NOT COALESCE(v_ok, false) THEN
      RAISE EXCEPTION 'Item % não existe na ficha salva. Salve a ficha e tente de novo.', COALESCE(v_e ->> 'label', v_key)
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.atelier_complex_items (reference_id, item_kind, item_key, label)
    VALUES (p_reference_id, v_kind, v_key, NULLIF(btrim(v_e ->> 'label'), ''))
    ON CONFLICT (reference_id, item_kind, item_key)
      DO UPDATE SET label = EXCLUDED.label;
    v_keep := v_keep || (v_kind || ':' || v_key);
    v_n := v_n + 1;
  END LOOP;

  DELETE FROM public.atelier_complex_items i
   WHERE i.reference_id = p_reference_id
     AND NOT ((i.item_kind || ':' || i.item_key) = ANY (v_keep));

  RETURN jsonb_build_object('ok', true, 'marked', v_n,
    'kit_mode', public.atelier_reference_kit_mode(p_reference_id));
END;
$function$;

REVOKE ALL ON FUNCTION public.atelier_set_complex_items(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atelier_set_complex_items(uuid, jsonb) TO authenticated, service_role;

-- ─── 4. Compra antecipada: só o material dos itens marcados ─────────────────
-- Corpo antigo, com opção de ignorar referências que já têm itens marcados.
CREATE OR REPLACE FUNCTION public.cabedal_prep_material_product_ids_legacy(
  p_sale_order_id uuid,
  p_only_unmarked boolean DEFAULT false
)
RETURNS TABLE(product_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH items AS (
    SELECT soi.id, soi.reference_id, soi.color FROM public.sale_order_items soi
     WHERE soi.sale_order_id = p_sale_order_id AND soi.reference_id IS NOT NULL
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
$function$;

CREATE OR REPLACE FUNCTION public.cabedal_prep_material_product_ids(p_sale_order_id uuid)
RETURNS TABLE(product_id uuid)
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $function$
BEGIN
  -- Nenhuma referência do PV com itens marcados → exatamente como antes.
  IF NOT EXISTS (
    SELECT 1 FROM public.sale_order_items soi
     WHERE soi.sale_order_id = p_sale_order_id
       AND soi.reference_id IS NOT NULL
       AND public.atelier_reference_has_item_marks(soi.reference_id)
  ) THEN
    RETURN QUERY SELECT l.product_id FROM public.cabedal_prep_material_product_ids_legacy(p_sale_order_id, false) l;
    RETURN;
  END IF;

  RETURN QUERY
    SELECT l.product_id FROM public.cabedal_prep_material_product_ids_legacy(p_sale_order_id, true) l
    UNION
    SELECT kl.product_id FROM public.atelier_pv_kit_lines(p_sale_order_id) kl WHERE kl.kit_mode = 'items';
END;
$function$;

GRANT EXECUTE ON FUNCTION public.cabedal_prep_material_product_ids_legacy(uuid, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cabedal_prep_material_product_ids(uuid) TO authenticated, service_role;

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

  -- cabedal_complexo_itens: referência com itens marcados na ficha antecipa só
  -- esses itens, e só a quantidade deles (teto = consumo dos itens marcados).
  -- Produto que também vem de referência sem marcação segue sem teto (como antes).
  SELECT COALESCE(jsonb_object_agg(k.product_id::text, k.req), '{}'::jsonb)
    INTO v_caps
    FROM (
      SELECT kl.product_id, SUM(kl.required) AS req
        FROM public.atelier_pv_kit_lines(p_sale_order_id) kl
       WHERE kl.kit_mode = 'items'
         AND NOT EXISTS (
           SELECT 1
             FROM public.cabedal_prep_material_product_ids_legacy(p_sale_order_id, true) lg
            WHERE lg.product_id = kl.product_id
         )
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
$function$;

-- ─── 5. Reserva antecipada (soft do job / adoção do empenho do PV) ──────────
-- Sem marcação: igual a antes. Com marcação: só produtos do kit do item.
CREATE OR REPLACE FUNCTION public.atelier_resolve_sector_product_ids(p_sale_order_item_id uuid, p_sector text)
 RETURNS TABLE(product_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ref uuid;
  v_color text;
  v_upper_pid uuid;
  v_upper_gid uuid;
  v_kit uuid[];
  v_out uuid[] := ARRAY[]::uuid[];
BEGIN
  SELECT soi.reference_id, soi.color,
         ts.upper_material_product_id, ts.upper_material_group_id
    INTO v_ref, v_color, v_upper_pid, v_upper_gid
    FROM public.sale_order_items soi
    JOIN public.technical_sheets ts ON ts.id = soi.reference_id
   WHERE soi.id = p_sale_order_item_id;

  IF v_ref IS NULL THEN
    RETURN;
  END IF;

  IF p_sector IN ('corte_cabedal', 'costura_cabedal') THEN
    IF v_upper_pid IS NOT NULL THEN
      v_out := ARRAY[v_upper_pid];
    ELSIF v_upper_gid IS NOT NULL THEN
      SELECT COALESCE(array_agg(x.id), ARRAY[]::uuid[]) INTO v_out FROM (
        SELECT p.id
          FROM public.products p
         WHERE p.group_id = v_upper_gid
           AND COALESCE(p.active, true)
           AND (
             v_color IS NULL OR btrim(v_color) = ''
             OR lower(btrim(COALESCE(p.color, ''))) = lower(btrim(v_color))
           )
         ORDER BY p.name
         LIMIT 5
      ) x;
    END IF;
  ELSIF p_sector = 'aviamento' THEN
    SELECT COALESCE(array_agg(DISTINCT y.pid), ARRAY[]::uuid[]) INTO v_out FROM (
      SELECT d.finished_product_id AS pid
        FROM public.sale_order_strap_demands d
       WHERE d.sale_order_item_id = p_sale_order_item_id
         AND d.finished_product_id IS NOT NULL
      UNION
      SELECT d.base_product_id
        FROM public.sale_order_strap_demands d
       WHERE d.sale_order_item_id = p_sale_order_item_id
         AND d.base_product_id IS NOT NULL
    ) y;
  END IF;

  -- cabedal_complexo_itens: com itens marcados, só o que é do kit.
  v_kit := public.atelier_item_kit_product_ids(p_sale_order_item_id);
  RETURN QUERY
    SELECT DISTINCT o.pid
      FROM unnest(v_out) o(pid)
     WHERE o.pid IS NOT NULL
       AND (v_kit IS NULL OR o.pid = ANY (v_kit));
END;
$function$;

CREATE OR REPLACE FUNCTION public.atelier_link_kit_reservations_for_item(p_sale_order_item_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_so uuid;
  v_ref uuid;
  v_jobs uuid[];
  v_kit uuid[];
  v_item_products uuid[];
  v_n int := 0;
BEGIN
  SELECT soi.sale_order_id, soi.reference_id INTO v_so, v_ref
    FROM public.sale_order_items soi WHERE soi.id = p_sale_order_item_id;
  IF v_so IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'item_not_found');
  END IF;

  SELECT COALESCE(array_agg(j.id ORDER BY j.sector), ARRAY[]::uuid[])
    INTO v_jobs
    FROM public.cabedal_prep_jobs j
   WHERE j.sale_order_item_id = p_sale_order_item_id
     AND j.pipeline_status <> 'cancelled';
  IF cardinality(v_jobs) = 0 THEN
    RETURN jsonb_build_object('ok', true, 'linked', 0, 'reason', 'sem_servico_atelie');
  END IF;

  -- só o que este item realmente consome (cor certa)
  SELECT COALESCE(array_agg(DISTINCT d.product_id), ARRAY[]::uuid[])
    INTO v_item_products
    FROM public.sale_order_material_demand_lines(v_so) d
   WHERE d.sale_order_item_id = p_sale_order_item_id;

  SELECT COALESCE(array_agg(DISTINCT x.pid), ARRAY[]::uuid[])
    INTO v_kit
    FROM (
      SELECT k.product_id AS pid
        FROM public.cabedal_prep_jobs j
        CROSS JOIN LATERAL public.atelier_resolve_sector_product_ids(j.sale_order_item_id, j.sector) k
       WHERE j.id = ANY (v_jobs)
      UNION
      SELECT unnest(COALESCE(public.atelier_lot_kit_product_ids(v_ref), ARRAY[]::uuid[]))
      UNION
      -- cabedal_complexo_itens: itens marcados na ficha entram no kit
      SELECT unnest(COALESCE(public.atelier_item_kit_product_ids(p_sale_order_item_id), ARRAY[]::uuid[]))
    ) x
   WHERE x.pid IS NOT NULL
     AND x.pid = ANY (v_item_products);

  IF cardinality(v_kit) = 0 THEN
    RETURN jsonb_build_object('ok', true, 'linked', 0, 'reason', 'kit_sem_produto');
  END IF;

  -- Empenho do PV (nível PV, sem OP) → atelier_prep: nunca é encolhido por
  -- outro PV na realocação (reallocate_product_commitments). Quantidade não muda:
  -- o empenhado continua empenhado, a falta continua falta (→ OC rascunho).
  UPDATE public.material_reservations mr
     SET metadata = COALESCE(mr.metadata, '{}'::jsonb) || jsonb_build_object(
           'kind', 'atelier_prep',
           'adopted_from', COALESCE(NULLIF(mr.metadata ->> 'kind', ''), 'pv_commitment'),
           'sale_order_id', v_so,
           'atelier_item_ids', (
             SELECT to_jsonb(array_agg(DISTINCT e))
               FROM unnest(
                 COALESCE(ARRAY(SELECT jsonb_array_elements_text(mr.metadata -> 'atelier_item_ids')), ARRAY[]::text[])
                 || ARRAY[p_sale_order_item_id::text]) e),
           'atelier_job_ids', (
             SELECT to_jsonb(array_agg(DISTINCT e))
               FROM unnest(
                 COALESCE(ARRAY(SELECT jsonb_array_elements_text(mr.metadata -> 'atelier_job_ids')), ARRAY[]::text[])
                 || ARRAY(SELECT unnest(v_jobs)::text)) e),
           'motor_link', 'kit_cabedal_complexo'
         ),
         notes = CASE WHEN COALESCE(mr.notes, '') LIKE '%· kit Ateliê%' THEN mr.notes
                      ELSE COALESCE(mr.notes, '') || ' · kit Ateliê' END,
         updated_at = now()
   WHERE mr.sale_order_id = v_so
     AND mr.order_id IS NULL
     AND mr.product_id = ANY (v_kit)
     AND mr.status IN ('reserved', 'partially_consumed')
     AND COALESCE(mr.metadata ->> 'kind', '') IN ('pv_commitment', 'component', 'atelier_prep')
     AND mr.strap_variant_id IS NULL
     AND mr.sale_order_strap_demand_id IS NULL
     AND NOT (
       COALESCE(mr.metadata ->> 'kind', '') = 'atelier_prep'
       AND COALESCE(mr.metadata -> 'atelier_item_ids', '[]'::jsonb) ? p_sale_order_item_id::text
     );
  GET DIAGNOSTICS v_n = ROW_COUNT;

  RETURN jsonb_build_object('ok', true, 'linked', v_n, 'kit_products', cardinality(v_kit));
END;
$function$;

CREATE OR REPLACE FUNCTION public.list_cabedal_motor_purchase_snapshot()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN NOT public.is_approved_user() THEN jsonb_build_object(
      'motor_enabled', false,
      'items', '[]'::jsonb,
      'stock', '[]'::jsonb
    )
    ELSE jsonb_build_object(
      'motor_enabled', COALESCE((SELECT s.auto_motor_enabled FROM public.atelier_settings s WHERE s.id = 1), false),
      'urgent_release_without_material', COALESCE((SELECT s.urgent_release_without_material FROM public.atelier_settings s WHERE s.id = 1), false),
      'purchase_horizon_business_days', COALESCE((SELECT s.purchase_horizon_business_days FROM public.atelier_settings s WHERE s.id = 1), 10),
      'weekly_purchase_cap_brl', (SELECT s.weekly_purchase_cap_brl FROM public.atelier_settings s WHERE s.id = 1),
      'buffer_business_days', COALESCE((SELECT s.buffer_business_days FROM public.atelier_settings s WHERE s.id = 1), 2),
      'ready_before_billing_days', COALESCE((SELECT s.ready_before_billing_days FROM public.atelier_settings s WHERE s.id = 1), 7),
      'default_oc_lead_days', public.motor_default_oc_lead_days(),
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'sale_order_id', so.id,
          'order_number', so.order_number,
          'order_type', so.order_type,
          'billing_week', so.billing_week,
          'item_id', soi.id,
          'reference_code', COALESCE(NULLIF(btrim(ts.code), ''), NULLIF(btrim(ts.name), ''), ''),
          'color', soi.color,
          'pairs', soi.quantity,
          'assembly_capacity_per_day', ts.assembly_capacity_per_day,
          'prep_business_days', CASE
            WHEN cardinality(public.atelier_reference_street_sectors(soi.reference_id)) > 0
            THEN (SELECT MAX(public.atelier_effective_prep_business_days(soi.reference_id, x))
                    FROM unnest(public.atelier_reference_street_sectors(soi.reference_id)) x)
          END,
          'explicit_complex', EXISTS (
            SELECT 1
              FROM public.atelier_complex_references acr
             WHERE acr.reference_id = soi.reference_id
               AND acr.active IS TRUE
               AND acr.sector IN ('costura_cabedal', 'aviamento')
          ),
          -- cabedal_complexo_itens: 'items' = só os itens marcados na ficha vão
          -- no relógio do Ateliê; 'legacy' = referência complexa sem marcação
          -- (tudo antecipado, como antes); null = referência simples.
          'kit_mode', public.atelier_reference_kit_mode(soi.reference_id),
          'materials', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
              'atelier_kit', CASE
                WHEN public.atelier_reference_kit_mode(soi.reference_id) = 'items'
                THEN p.id = ANY (COALESCE(kit.ids, ARRAY[]::uuid[]))
                ELSE NULL
              END,
              'product_id', p.id,
              'product_name', p.name,
              'unit', p.unit,
              'required', agg.required,
              'unit_price', p.unit_price,
              'supplier_id', s.id,
              'supplier_name', s.name,
              'supplier_lead_days', public.get_effective_supplier_lead_days(p.id, NULL)
            ))
              FROM (
                -- motor_compras_20270101054900: consumo DESTE item (ficha × grade),
                -- não as reservas do PV inteiro repetidas em cada item.
                SELECT d.product_id, SUM(d.required) AS required
                  FROM public.sale_order_material_demand_lines(so.id) d
                 WHERE d.sale_order_item_id = soi.id
                 GROUP BY d.product_id
                UNION ALL
                -- solado (sole_grade) é por OP do item
                SELECT mr.product_id,
                       SUM(COALESCE(mr.quantity_reserved, 0) + COALESCE(mr.quantity_short, 0))
                  FROM public.material_reservations mr
                  JOIN public.orders o ON o.id = mr.order_id
                 WHERE mr.status = 'reserved'
                   AND o.sale_order_item_id = soi.id
                   AND COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'
                 GROUP BY mr.product_id
              ) agg
              JOIN public.products p ON p.id = agg.product_id
              LEFT JOIN public.suppliers s ON s.id = p.supplier_id
              LEFT JOIN LATERAL (
                SELECT public.atelier_item_kit_product_ids(soi.id) AS ids
                 WHERE public.atelier_reference_kit_mode(soi.reference_id) = 'items'
              ) kit ON true
             WHERE agg.required > 0
          ), '[]'::jsonb)
        ))
          FROM public.sale_orders so
          JOIN public.sale_order_items soi ON soi.sale_order_id = so.id
          LEFT JOIN public.technical_sheets ts ON ts.id = soi.reference_id
         WHERE so.deleted_at IS NULL
           AND so.status IN ('Aprovado', 'Em Produção')
           AND soi.production_excluded_at IS NULL
           AND COALESCE(soi.quantity, 0) > 0
      ), '[]'::jsonb),
      'stock', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'product_id', p.id,
          'free', GREATEST(COALESCE(p.quantity, 0), 0)
        ))
          FROM public.products p
         WHERE p.id IN (
           SELECT mr.product_id
             FROM public.material_reservations mr
            WHERE mr.status = 'reserved'
         )
      ), '[]'::jsonb)
    )
  END;
$function$;
