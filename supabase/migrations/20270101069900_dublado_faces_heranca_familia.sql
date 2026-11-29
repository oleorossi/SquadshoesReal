-- Material dublado (Face A / Face B) + herança técnica por família.
--
-- Pedidos do Leonardo (29/11/2026):
--   * t199u: dublado é UM material com duas faces; a OC deve sair com as faces.
--   * "B e c": padrão = comprar as faces e mandar dublar fora; também pode
--     dublar na fábrica, escolhido por material.
--   * "Preto pra preto e todas as demais LF BEGE": regra de cor da base.
--   * t203u/t204u: na família, tudo que é técnico é igual; a cor só muda a
--     tonalidade (com override opcional).
--
-- INATIVO NA PUBLICAÇÃO:
--   * system_settings.dublado_faces_enabled = false → preview/apply da OC
--     automática devolvem exatamente o mesmo resultado de hoje.
--   * product_groups.inherit_specs = false em todas as famílias → nenhum SKU é
--     reescrito. A normalização por família só roda quando alguém liga a
--     herança (e vê antes a lista de divergências).
--   * Nenhuma OC, reserva ou PV é criada/alterada por esta migration.

-- ─── 0. Chave geral ─────────────────────────────────────────────────────────
INSERT INTO public.system_settings (key, value, description)
VALUES (
  'dublado_faces_enabled',
  'false'::jsonb,
  'Liga a troca do SKU dublado pronto pelas faces (Face A + Face B + serviço) na OC automática. Default false.'
)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.dublado_faces_is_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO public
AS $$
  SELECT COALESCE((
    SELECT CASE
      WHEN s.value = 'true'::jsonb THEN true
      WHEN lower(coalesce(s.value #>> '{}', '')) IN ('true', '1', 'yes') THEN true
      ELSE false
    END
    FROM public.system_settings s
    WHERE s.key = 'dublado_faces_enabled'
  ), false);
$$;
GRANT EXECUTE ON FUNCTION public.dublado_faces_is_enabled() TO authenticated, service_role;

-- ─── 1. Família: dados técnicos herdados + dublado ──────────────────────────
ALTER TABLE public.product_groups
  ADD COLUMN IF NOT EXISTS inherit_specs boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS purchase_unit text,
  ADD COLUMN IF NOT EXISTS conversion_rate numeric,
  ADD COLUMN IF NOT EXISTS preferred_supplier_id uuid REFERENCES public.suppliers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS ncm text,
  ADD COLUMN IF NOT EXISTS min_order_quantity numeric,
  ADD COLUMN IF NOT EXISTS lead_time_days integer,
  ADD COLUMN IF NOT EXISTS dublado_purchase_mode text,
  ADD COLUMN IF NOT EXISTS dublagem_supplier_id uuid REFERENCES public.suppliers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS dublagem_service_price_per_m numeric,
  ADD COLUMN IF NOT EXISTS dublagem_service_product_id uuid REFERENCES public.products(id) ON DELETE SET NULL;

ALTER TABLE public.product_groups DROP CONSTRAINT IF EXISTS product_groups_dublado_purchase_mode_chk;
ALTER TABLE public.product_groups ADD CONSTRAINT product_groups_dublado_purchase_mode_chk CHECK (
  dublado_purchase_mode IS NULL
  OR dublado_purchase_mode = ANY (ARRAY['pronto'::text, 'faces_dubladora'::text, 'faces_interna'::text])
);
ALTER TABLE public.product_groups DROP CONSTRAINT IF EXISTS product_groups_dublagem_service_price_chk;
ALTER TABLE public.product_groups ADD CONSTRAINT product_groups_dublagem_service_price_chk CHECK (
  dublagem_service_price_per_m IS NULL OR dublagem_service_price_per_m >= 0
);

COMMENT ON COLUMN public.product_groups.inherit_specs IS
  'Quando true, os SKUs (cores) herdam da família: unidades, conversão, largura/comprimento/espessura, NCM, fornecedor preferencial, preço padrão, múltiplo, pedido mínimo e prazo. Campo listado em products.spec_overrides fica com o valor do SKU.';
COMMENT ON COLUMN public.product_groups.dublado_purchase_mode IS
  'pronto = compra o dublado acabado; faces_dubladora = compra Face A + Face B e paga serviço de dublagem; faces_interna = compra as faces e dubla na fábrica. NULL = pronto (legado).';

-- ─── 2. SKU: lista de campos personalizados ─────────────────────────────────
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS spec_overrides text[] NOT NULL DEFAULT '{}'::text[];

COMMENT ON COLUMN public.products.spec_overrides IS
  'Campos técnicos em que este SKU NÃO segue a família: unidade, conversao, largura, comprimento, espessura, ncm, fornecedor, preco, multiplo, pedido_minimo, prazo.';

-- ─── 3. Camadas: face, regra de cor e proporção ─────────────────────────────
ALTER TABLE public.product_group_layers
  ADD COLUMN IF NOT EXISTS face text,
  ADD COLUMN IF NOT EXISTS color_rule text NOT NULL DEFAULT 'cor_do_pv',
  ADD COLUMN IF NOT EXISTS fixed_product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS color_map jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS consumption_ratio numeric NOT NULL DEFAULT 1;

ALTER TABLE public.product_group_layers DROP CONSTRAINT IF EXISTS product_group_layers_face_chk;
ALTER TABLE public.product_group_layers ADD CONSTRAINT product_group_layers_face_chk CHECK (
  face IS NULL OR face = ANY (ARRAY['A'::text, 'B'::text, 'meio'::text])
);
ALTER TABLE public.product_group_layers DROP CONSTRAINT IF EXISTS product_group_layers_color_rule_chk;
ALTER TABLE public.product_group_layers ADD CONSTRAINT product_group_layers_color_rule_chk CHECK (
  color_rule = ANY (ARRAY['cor_do_pv'::text, 'fixa'::text, 'mapa'::text])
);
ALTER TABLE public.product_group_layers DROP CONSTRAINT IF EXISTS product_group_layers_ratio_chk;
ALTER TABLE public.product_group_layers ADD CONSTRAINT product_group_layers_ratio_chk CHECK (consumption_ratio > 0);

COMMENT ON COLUMN public.product_group_layers.color_map IS
  'Regra "mapa": {"PRETO":{"product_id":"<uuid>","label":"MASSABOX PRETO"},"*":{"product_id":null,"label":"LF BEGE"}}. "*" = demais cores. product_id null = SKU ainda não cadastrado (o motor mantém o dublado pronto e avisa).';

-- ─── 4. Herança: divergências (leitura) e aplicação ─────────────────────────
CREATE OR REPLACE FUNCTION public.family_spec_divergences(p_group_id uuid DEFAULT NULL)
RETURNS TABLE (
  group_id uuid,
  group_name text,
  field text,
  distinct_values integer,
  values_found text[],
  skus integer
)
LANGUAGE sql
STABLE
SET search_path TO public
AS $$
  WITH p AS (
    SELECT p.*, g.name AS gname
      FROM public.products p
      JOIN public.product_groups g ON g.id = p.group_id
     WHERE COALESCE(p.active, true)
       AND NOT COALESCE(g.is_artisanal_strap, false)
       AND (p_group_id IS NULL OR g.id = p_group_id)
  ), f AS (
    SELECT group_id, gname, 'unidade' AS field, coalesce(unit, '∅') || ' / compra ' || coalesce(purchase_unit, '∅') AS v FROM p
    UNION ALL SELECT group_id, gname, 'largura', coalesce(dimensions_width::text, '∅') FROM p
    UNION ALL SELECT group_id, gname, 'espessura', coalesce(dimensions_thickness::text, '∅') FROM p
    UNION ALL SELECT group_id, gname, 'conversao', coalesce(conversion_rate::text, '∅') FROM p
    UNION ALL SELECT group_id, gname, 'preco', coalesce(unit_price::text, '∅') FROM p
    UNION ALL SELECT group_id, gname, 'fornecedor', coalesce((SELECT s.name FROM public.suppliers s WHERE s.id = coalesce(p.preferred_supplier_id, p.supplier_id)), 'sem fornecedor') FROM p
    UNION ALL SELECT group_id, gname, 'ncm', coalesce(ncm, '∅') FROM p
  )
  SELECT f.group_id, f.gname, f.field,
         count(DISTINCT f.v)::int,
         array_agg(DISTINCT f.v ORDER BY f.v),
         count(*)::int
    FROM f
   GROUP BY f.group_id, f.gname, f.field
  HAVING count(DISTINCT f.v) > 1
   ORDER BY f.gname, f.field;
$$;
GRANT EXECUTE ON FUNCTION public.family_spec_divergences(uuid) TO authenticated, service_role;

-- Copia os dados técnicos da família para um SKU (respeita spec_overrides).
CREATE OR REPLACE FUNCTION public.family_specs_fill_product(p public.products, g public.product_groups)
RETURNS public.products
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO public
AS $$
DECLARE
  o text[] := coalesce(p.spec_overrides, '{}');
BEGIN
  IF NOT coalesce(g.inherit_specs, false) THEN
    RETURN p;
  END IF;
  IF NOT ('unidade' = ANY (o)) AND nullif(g.consumption_unit, '') IS NOT NULL THEN
    p.unit := g.consumption_unit;
    p.consumption_unit := g.consumption_unit;
    p.production_unit := g.consumption_unit;
    p.purchase_unit := coalesce(nullif(g.purchase_unit, ''), g.consumption_unit);
    p.purchase_order_unit := coalesce(nullif(g.purchase_unit, ''), g.consumption_unit);
  END IF;
  IF NOT ('conversao' = ANY (o)) AND g.conversion_rate IS NOT NULL THEN
    p.conversion_rate := g.conversion_rate;
  END IF;
  IF NOT ('largura' = ANY (o)) AND coalesce(g.dimensions_width, 0) > 0 THEN
    p.dimensions_width := g.dimensions_width;
    p.dimensions_unit := coalesce(g.dimensions_unit, p.dimensions_unit);
  END IF;
  IF NOT ('comprimento' = ANY (o)) AND coalesce(g.dimensions_length, 0) > 0 THEN
    p.dimensions_length := g.dimensions_length;
  END IF;
  IF NOT ('espessura' = ANY (o)) AND g.dimensions_thickness IS NOT NULL THEN
    p.dimensions_thickness := g.dimensions_thickness;
  END IF;
  IF NOT ('ncm' = ANY (o)) AND nullif(g.ncm, '') IS NOT NULL THEN
    p.ncm := g.ncm;
  END IF;
  IF NOT ('fornecedor' = ANY (o)) AND g.preferred_supplier_id IS NOT NULL THEN
    p.preferred_supplier_id := g.preferred_supplier_id;
    p.supplier_id := g.preferred_supplier_id;
  END IF;
  IF NOT ('preco' = ANY (o)) AND coalesce(g.default_unit_price, 0) > 0 THEN
    p.unit_price := g.default_unit_price;
    p.purchase_price := g.default_unit_price;
  END IF;
  IF NOT ('multiplo' = ANY (o)) AND g.purchase_multiple IS NOT NULL THEN
    p.purchase_multiple := g.purchase_multiple;
  END IF;
  IF NOT ('pedido_minimo' = ANY (o)) AND g.min_order_quantity IS NOT NULL THEN
    p.min_order_quantity := g.min_order_quantity;
  END IF;
  IF NOT ('prazo' = ANY (o)) AND g.lead_time_days IS NOT NULL THEN
    p.lead_time_days := g.lead_time_days;
  END IF;
  RETURN p;
END;
$$;

-- Nova cor numa família com herança: preenche o técnico antes de gravar.
CREATE OR REPLACE FUNCTION public.tg_products_inherit_family_specs()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public
AS $$
DECLARE
  g public.product_groups;
BEGIN
  IF NEW.group_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO g FROM public.product_groups WHERE id = NEW.group_id;
  IF NOT FOUND OR NOT coalesce(g.inherit_specs, false) THEN
    RETURN NEW;
  END IF;
  RETURN public.family_specs_fill_product(NEW, g);
END;
$$;

DROP TRIGGER IF EXISTS trg_a0_products_inherit_family_specs ON public.products;
CREATE TRIGGER trg_a0_products_inherit_family_specs
BEFORE INSERT OR UPDATE OF group_id, spec_overrides ON public.products
FOR EACH ROW EXECUTE FUNCTION public.tg_products_inherit_family_specs();

-- Aplica a família a todos os SKUs (só com inherit_specs = true).
CREATE OR REPLACE FUNCTION public.apply_family_specs(p_group_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public
AS $$
DECLARE
  g public.product_groups;
  r public.products;
  n public.products;
  v_changed int := 0;
BEGIN
  IF NOT (public.is_approved_user() OR coalesce(auth.role(), '') = 'service_role'
          OR current_setting('app.family_specs_apply', true) = '1') THEN
    RAISE EXCEPTION 'não autorizado' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO g FROM public.product_groups WHERE id = p_group_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Família não encontrada' USING ERRCODE = '22023';
  END IF;
  IF NOT coalesce(g.inherit_specs, false) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'inherit_specs=false', 'changed', 0);
  END IF;
  FOR r IN SELECT * FROM public.products WHERE group_id = p_group_id AND coalesce(active, true) FOR UPDATE
  LOOP
    n := public.family_specs_fill_product(r, g);
    IF row(n.unit, n.purchase_unit, n.conversion_rate, n.dimensions_width, n.dimensions_length,
           n.dimensions_thickness, n.ncm, n.preferred_supplier_id, n.unit_price, n.purchase_multiple,
           n.min_order_quantity, n.lead_time_days)
       IS DISTINCT FROM
       row(r.unit, r.purchase_unit, r.conversion_rate, r.dimensions_width, r.dimensions_length,
           r.dimensions_thickness, r.ncm, r.preferred_supplier_id, r.unit_price, r.purchase_multiple,
           r.min_order_quantity, r.lead_time_days) THEN
      UPDATE public.products SET
        unit = n.unit, consumption_unit = n.consumption_unit, production_unit = n.production_unit,
        purchase_unit = n.purchase_unit, purchase_order_unit = n.purchase_order_unit,
        conversion_rate = n.conversion_rate, dimensions_width = n.dimensions_width,
        dimensions_unit = n.dimensions_unit, dimensions_length = n.dimensions_length,
        dimensions_thickness = n.dimensions_thickness, ncm = n.ncm,
        preferred_supplier_id = n.preferred_supplier_id, supplier_id = n.supplier_id,
        unit_price = n.unit_price, purchase_price = n.purchase_price,
        purchase_multiple = n.purchase_multiple, min_order_quantity = n.min_order_quantity,
        lead_time_days = n.lead_time_days, updated_at = now()
      WHERE id = r.id;
      v_changed := v_changed + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'changed', v_changed);
END;
$$;
REVOKE ALL ON FUNCTION public.apply_family_specs(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_family_specs(uuid) TO authenticated, service_role;

-- Ao editar a família com herança ligada, propaga aos SKUs.
CREATE OR REPLACE FUNCTION public.tg_product_groups_propagate_specs()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public
AS $$
BEGIN
  IF coalesce(NEW.inherit_specs, false) THEN
    PERFORM set_config('app.family_specs_apply', '1', true);
    PERFORM public.apply_family_specs(NEW.id);
    PERFORM set_config('app.family_specs_apply', '', true);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_zz_product_groups_propagate_specs ON public.product_groups;
CREATE TRIGGER trg_zz_product_groups_propagate_specs
AFTER UPDATE OF inherit_specs, consumption_unit, purchase_unit, conversion_rate, dimensions_width,
  dimensions_length, dimensions_thickness, dimensions_unit, ncm, preferred_supplier_id,
  default_unit_price, purchase_multiple, min_order_quantity, lead_time_days
ON public.product_groups
FOR EACH ROW
WHEN (NEW.inherit_specs)
EXECUTE FUNCTION public.tg_product_groups_propagate_specs();

-- ─── 5. Faces de um SKU dublado ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.dublado_face_lines(p_product_id uuid, p_quantity numeric)
RETURNS TABLE (
  composite_group_id uuid,
  purchase_mode text,
  face text,
  layer_label text,
  product_id uuid,
  product_name text,
  color text,
  unit text,
  quantity numeric,
  supplier_id uuid,
  supplier_name text,
  missing_label text
)
LANGUAGE sql
STABLE
SET search_path TO public
AS $$
  SELECT g.id,
         coalesce(g.dublado_purchase_mode, 'pronto'),
         coalesce(l.face, CASE WHEN l.is_color_source THEN 'A' ELSE 'B' END),
         l.component_label,
         fp.id, fp.name, fp.color, fp.unit,
         round(coalesce(p_quantity, 0) * l.consumption_ratio, 4),
         s.id, s.name,
         CASE WHEN fp.id IS NULL THEN coalesce(m.entry ->> 'label', l.component_label || ' ' || coalesce(dp.color, '')) END
    FROM public.products dp
    JOIN public.product_groups g ON g.id = dp.group_id
    JOIN public.product_group_layers l ON l.composite_group_id = g.id
    LEFT JOIN LATERAL (
      SELECT CASE
               WHEN l.color_rule = 'mapa' THEN coalesce(
                 l.color_map -> public.dublagem_normalize_color(dp.color),
                 l.color_map -> '*')
             END AS entry
    ) m ON true
    LEFT JOIN LATERAL (
      SELECT CASE l.color_rule
               WHEN 'fixa' THEN l.fixed_product_id
               WHEN 'mapa' THEN nullif(m.entry ->> 'product_id', '')::uuid
               ELSE public.dublagem_resolve_product_in_group(l.component_group_id, dp.color)
             END AS pid
    ) r ON true
    LEFT JOIN public.products fp ON fp.id = r.pid AND coalesce(fp.active, true)
    LEFT JOIN public.suppliers s ON s.id = coalesce(fp.preferred_supplier_id, fp.supplier_id)
   WHERE dp.id = p_product_id
     AND (SELECT count(*) FROM public.product_group_layers x WHERE x.composite_group_id = g.id) >= 2
   ORDER BY l.display_order;
$$;
GRANT EXECUTE ON FUNCTION public.dublado_face_lines(uuid, numeric) TO authenticated, service_role;

-- ─── 6. OC automática: troca pronto → faces (só com a chave ligada) ─────────
ALTER FUNCTION public.preview_auto_purchase_orders(uuid[]) RENAME TO preview_auto_purchase_orders_base;
COMMENT ON FUNCTION public.preview_auto_purchase_orders_base(uuid[]) IS
  'Prévia canônica da OC automática (sem dublado por faces). Chamada pela preview_auto_purchase_orders.';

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
#variable_conflict use_column
BEGIN
  IF NOT public.dublado_faces_is_enabled() THEN
    RETURN QUERY SELECT * FROM public.preview_auto_purchase_orders_base(p_sale_order_ids);
    RETURN;
  END IF;

  RETURN QUERY
  WITH base AS (
    SELECT b.* FROM public.preview_auto_purchase_orders_base(p_sale_order_ids) b
  ),
  -- SKU dublado de grupo em modo faces, sem OC "de verdade" (com fornecedor).
  cand AS (
    SELECT b.*, g.id AS gid, g.dublado_purchase_mode AS mode,
           g.dublagem_supplier_id, g.dublagem_service_product_id
      FROM base b
      JOIN public.products p ON p.id = b.product_id
      JOIN public.product_groups g ON g.id = p.group_id
     WHERE b.channel = 'materiais'
       AND g.dublado_purchase_mode IN ('faces_dubladora', 'faces_interna')
       AND (
         b.action IN ('criar', 'atualizar')
         OR (b.action = 'coberto' AND EXISTS (
               SELECT 1 FROM public.purchase_orders po
                WHERE po.order_number = b.oc_number
                  AND po.supplier_id IS NULL
                  AND po.status IN ('draft', 'suggested')))
       )
  ),
  faces AS (
    SELECT c.sale_order_number, c.sale_order_id, c.product_id AS dub_id, c.mode,
           c.dublagem_supplier_id, c.dublagem_service_product_id, c.quantity AS dub_qty,
           c.product_name AS dub_name, c.color AS dub_color, f.*
      FROM cand c
      CROSS JOIN LATERAL public.dublado_face_lines(c.product_id, c.quantity) f
  ),
  -- Só troca quando TODAS as faces têm SKU cadastrado.
  swap AS (
    SELECT c.* FROM cand c
     WHERE EXISTS (SELECT 1 FROM faces f WHERE f.sale_order_id = c.sale_order_id AND f.dub_id = c.product_id)
       AND NOT EXISTS (SELECT 1 FROM faces f WHERE f.sale_order_id = c.sale_order_id AND f.dub_id = c.product_id AND f.product_id IS NULL)
  ),
  face_need AS (
    SELECT f.sale_order_id, f.sale_order_number, f.product_id, f.product_name, f.color, f.unit,
           f.supplier_id, f.supplier_name,
           sum(f.quantity) AS qty,
           string_agg(DISTINCT f.dub_name || ' ' || coalesce(f.dub_color, ''), ', ') AS dub_list
      FROM faces f
      JOIN swap s ON s.sale_order_id = f.sale_order_id AND s.product_id = f.dub_id
     GROUP BY 1,2,3,4,5,6,7,8
  ),
  face_avail AS (
    SELECT fn.*,
           -- Saldo livre (current_stock − reservado) só quando o SKU não é falta
           -- em outro uso do mesmo PV (ex.: Glow puro no forro).
           CASE WHEN EXISTS (SELECT 1 FROM base b WHERE b.sale_order_id = fn.sale_order_id
                                AND b.product_id = fn.product_id)
                THEN 0
                ELSE greatest(coalesce(p.current_stock, 0) - coalesce((
                       SELECT sum(mr.quantity_reserved - coalesce(mr.quantity_consumed, 0))
                         FROM public.material_reservations mr
                        WHERE mr.product_id = p.id
                          AND mr.status IN ('reserved', 'partially_consumed')), 0), 0)
           END AS free_stock,
           -- Cobertura: só OCs de faces do próprio PV (chave auto_pv:dublado:*) ou
           -- itens da OC "A definir" do PV que não são de outro uso.
           coalesce((
             SELECT sum(greatest(poi.quantity - coalesce(poi.received_quantity, 0), 0))
               FROM public.purchase_orders po
               JOIN public.purchase_order_items poi ON poi.purchase_order_id = po.id
              WHERE poi.product_id = fn.product_id
                AND po.status NOT IN ('cancelled', 'canceled', 'received')
                AND (po.linked_sale_order_ids @> ARRAY[fn.sale_order_id] OR po.source_pv_ids @> ARRAY[fn.sale_order_id])
                AND (po.idempotency_key LIKE 'auto_pv:dublado:%'
                     OR (po.supplier_id IS NULL AND po.status IN ('draft', 'suggested')
                         AND NOT EXISTS (SELECT 1 FROM base b WHERE b.sale_order_id = fn.sale_order_id
                                           AND b.product_id = fn.product_id)))
           ), 0) AS covered
      FROM face_need fn
      JOIN public.products p ON p.id = fn.product_id
  ),
  face_rows AS (
    SELECT fa.sale_order_number, fa.sale_order_id, fa.product_id,
           'dublado_faces'::text AS channel,
           CASE WHEN greatest(fa.qty - fa.free_stock - fa.covered, 0) <= 0.0001 THEN 'coberto'
                WHEN fa.supplier_id IS NULL AND ad.oc IS NOT NULL THEN 'atualizar'
                ELSE 'criar' END AS action,
           CASE WHEN fa.supplier_id IS NULL THEN ad.oc END AS oc_number,
           fa.supplier_id,
           coalesce(fa.supplier_name, 'A definir'),
           fa.product_name, fa.color,
           CASE WHEN greatest(fa.qty - fa.free_stock - fa.covered, 0) <= 0.0001 THEN fa.qty
                ELSE round(greatest(fa.qty - fa.free_stock - fa.covered, 0), 4) END AS quantity,
           fa.unit,
           CASE WHEN greatest(fa.qty - fa.free_stock - fa.covered, 0) <= 0.0001 THEN NULL
                WHEN fa.supplier_id IS NULL THEN 'draft' ELSE 'approved' END,
           CASE WHEN greatest(fa.qty - fa.free_stock - fa.covered, 0) <= 0.0001 THEN NULL
                WHEN fa.supplier_id IS NULL THEN 'pendente_aprovacao' ELSE 'dispensado' END,
           CASE WHEN fa.supplier_id IS NULL
                THEN 'Itens sem fornecedor (A definir). Aguardando definição de fornecedor. ' || fa.sale_order_number
                ELSE 'Faces do dublado (' || fa.dub_list || '). ' || fa.sale_order_number END,
           CASE WHEN greatest(fa.qty - fa.free_stock - fa.covered, 0) <= 0.0001 THEN 'dublado_face_coberta_estoque_ou_oc'
                WHEN fa.supplier_id IS NULL THEN 'dublado_face_sem_fornecedor_a_definir'
                ELSE 'dublado_face_oc_por_fornecedor' END
      FROM face_avail fa
      LEFT JOIN LATERAL (
        SELECT b.oc_number AS oc FROM base b
         WHERE b.sale_order_id = fa.sale_order_id AND b.supplier_id IS NULL AND b.oc_number IS NOT NULL
           AND EXISTS (SELECT 1 FROM public.purchase_orders po WHERE po.order_number = b.oc_number
                         AND po.supplier_id IS NULL AND po.status IN ('draft', 'suggested'))
         LIMIT 1
      ) ad ON true
  ),
  service_rows AS (
    SELECT s.sale_order_number, s.sale_order_id, s.dublagem_service_product_id,
           'dublado_servico'::text,
           CASE WHEN s.dublagem_service_product_id IS NULL THEN 'pendente_cadastro'
                WHEN coalesce((SELECT sum(greatest(poi.quantity - coalesce(poi.received_quantity, 0), 0))
                                 FROM public.purchase_orders po
                                 JOIN public.purchase_order_items poi ON poi.purchase_order_id = po.id
                                WHERE poi.product_id = s.dublagem_service_product_id
                                  AND po.status NOT IN ('cancelled', 'canceled', 'received')
                                  AND (po.linked_sale_order_ids @> ARRAY[s.sale_order_id]
                                       OR po.source_pv_ids @> ARRAY[s.sale_order_id])), 0) >= s.quantity - 0.0001
                  THEN 'coberto'
                ELSE 'criar' END,
           NULL::text,
           s.dublagem_supplier_id,
           coalesce((SELECT x.name FROM public.suppliers x WHERE x.id = s.dublagem_supplier_id), 'A definir'),
           'Serviço de dublagem · ' || s.product_name,
           s.color,
           s.quantity,
           'm'::text,
           CASE WHEN s.dublagem_service_product_id IS NULL THEN NULL
                WHEN s.dublagem_supplier_id IS NULL THEN 'draft' ELSE 'approved' END,
           CASE WHEN s.dublagem_service_product_id IS NULL THEN NULL
                WHEN s.dublagem_supplier_id IS NULL THEN 'pendente_aprovacao' ELSE 'dispensado' END,
           'Serviço de dublagem. ' || s.sale_order_number,
           CASE WHEN s.dublagem_service_product_id IS NULL THEN 'dublado_servico_sem_sku_de_servico'
                ELSE 'dublado_servico_dubladora' END
      FROM swap s
     WHERE s.mode = 'faces_dubladora'
  ),
  swapped_rows AS (
    SELECT s.sale_order_number, s.sale_order_id, s.product_id, 'dublado_pronto'::text,
           'substituir'::text, s.oc_number, s.supplier_id, s.supplier_name, s.product_name, s.color,
           s.quantity, s.unit, NULL::text, NULL::text,
           'Dublado pronto trocado pelas faces (modo ' || s.mode || ').',
           'dublado_troca_pronto_por_faces'::text
      FROM swap s
  ),
  missing_rows AS (
    SELECT DISTINCT ON (f.sale_order_id, f.dub_id, f.face)
           f.sale_order_number, f.sale_order_id, f.dub_id, 'dublado_faces'::text, 'pendente_cadastro'::text,
           NULL::text, NULL::uuid, 'A definir'::text,
           'Face ' || f.face || ' sem SKU: ' || f.missing_label, f.dub_color, f.quantity, 'm'::text,
           NULL::text, NULL::text,
           'Cadastre o SKU ' || f.missing_label || ' para trocar o dublado pronto pelas faces.',
           'dublado_face_sem_sku_mantem_pronto'::text
      FROM faces f
     WHERE f.product_id IS NULL
  )
  SELECT * FROM (
    SELECT b.* FROM base b
     WHERE NOT EXISTS (SELECT 1 FROM swap s WHERE s.sale_order_id = b.sale_order_id
                         AND s.product_id = b.product_id AND b.channel = 'materiais')
    UNION ALL SELECT * FROM face_rows
    UNION ALL SELECT * FROM service_rows
    UNION ALL SELECT * FROM swapped_rows
    UNION ALL SELECT * FROM missing_rows
  ) x
  ORDER BY 1, 4, 5, 8 NULLS LAST, 9, 10;
END;
$$;

COMMENT ON FUNCTION public.preview_auto_purchase_orders(uuid[]) IS
  'Prévia da OC automática. Com dublado_faces_enabled=false devolve a prévia canônica (preview_auto_purchase_orders_base). Ligada: SKU dublado de família em modo faces vira Face A + Face B (+ serviço no modo dubladora), sem compra dupla.';
GRANT EXECUTE ON FUNCTION public.preview_auto_purchase_orders(uuid[]) TO authenticated, service_role;

-- Aplicação: mesma regra de hoje + canais dublado_faces/dublado_servico
-- (OC por fornecedor com chave auto_pv:dublado:*) e remoção do pronto em
-- rascunho "A definir". Continua exigindo auto_purchase_orders_enabled.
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
  v_removed_ready integer := 0;
BEGIN
  -- Marker oc_automatica_materiais_20270101069900_dublado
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

  PERFORM set_config('app.strap_po_engine', '1', true);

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
        SELECT * INTO v_po
          FROM public.purchase_orders po
         WHERE po.order_number <> ALL (v_frozen)
           AND po.supplier_id IS NULL
           AND po.status IN ('draft', 'suggested')
           AND (
             po.idempotency_key = v_idem
             OR po.idempotency_key = format('auto_pv:outbox:none:%s', r.sale_order_id::text)
             OR (
               po.linked_sale_order_ids @> ARRAY[r.sale_order_id]
               OR po.source_pv_ids @> ARRAY[r.sale_order_id]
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
            'per_pv',
            ARRAY[r.sale_order_id],
            ARRAY[r.sale_order_id],
            v_idem
          ) RETURNING id INTO v_po_id;
          v_created := v_created + 1;
        END IF;
      ELSE
        v_idem := format(
          CASE WHEN r.channel LIKE 'dublado%%'
               THEN 'auto_pv:dublado:supplier:%s:%s'
               ELSE 'auto_pv:approved:supplier:%s:%s' END,
          r.supplier_id::text,
          r.sale_order_id::text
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
    IF r.action = 'atualizar' AND v_po.supplier_id IS NOT NULL THEN
      v_skipped_items := v_skipped_items + 1;
      CONTINUE;
    END IF;

    IF r.action IN ('criar', 'atualizar') AND r.quantity > 0.0001 AND r.product_id IS NOT NULL THEN
      SELECT p.unit,
             coalesce(
               nullif(p.purchase_price, 0),
               nullif(p.unit_price, 0),
               (
                 SELECT poi.unit_price
                   FROM public.purchase_order_items poi
                   JOIN public.purchase_orders po ON po.id = poi.purchase_order_id
                  WHERE poi.product_id = r.product_id
                    AND coalesce(poi.unit_price, 0) > 0
                  ORDER BY po.created_at DESC, poi.id DESC
                  LIMIT 1
               )
             )
        INTO v_unit, v_unit_price
        FROM public.products p
       WHERE p.id = r.product_id;
      IF r.channel = 'dublado_servico' AND (v_unit_price IS NULL OR v_unit_price <= 0) THEN
        SELECT nullif(g.dublagem_service_price_per_m, 0) INTO v_unit_price
          FROM public.product_groups g
         WHERE g.dublagem_service_product_id = r.product_id
         LIMIT 1;
      END IF;
      IF v_unit_price IS NULL OR v_unit_price <= 0 THEN
        IF r.supplier_id IS NULL THEN
          v_unit_price := 0.01;
        ELSE
          RAISE EXCEPTION 'Produto % sem preço de compra positivo para OC automática',
            r.product_name;
        END IF;
      END IF;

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

  END LOOP;

  -- Dublado trocado pelas faces: tira o SKU pronto das OCs "A definir" em
  -- rascunho do mesmo PV (nunca de OC aprovada/com fornecedor).
  IF public.dublado_faces_is_enabled() THEN
    FOR r IN
      SELECT *
        FROM public.preview_auto_purchase_orders(p_sale_order_ids)
       WHERE action = 'substituir' AND channel = 'dublado_pronto'
    LOOP
      IF r.sale_order_number = ANY (v_exclude) THEN
        CONTINUE;
      END IF;
      DELETE FROM public.purchase_order_items poi
       USING public.purchase_orders po
       WHERE po.id = poi.purchase_order_id
         AND poi.product_id = r.product_id
         AND po.supplier_id IS NULL
         AND po.status IN ('draft', 'suggested')
         AND po.order_number <> ALL (v_frozen)
         AND (po.linked_sale_order_ids @> ARRAY[r.sale_order_id]
              OR po.source_pv_ids @> ARRAY[r.sale_order_id]);
      IF FOUND THEN
        v_removed_ready := v_removed_ready + 1;
      END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'skipped', false,
    'reason', 'applied',
    'dublado_pronto_removido', v_removed_ready,
    'created', v_created,
    'updated', v_updated,
    'promoted', 0,
    'skipped_items', v_skipped_items
  );
END;
$$;

COMMENT ON FUNCTION public.apply_auto_purchase_orders(uuid[]) IS
  'Grava OCs automáticas novas já aprovadas (materiais + Pedido de tiras + faces do dublado) e agrupa itens sem fornecedor numa OC rascunho A definir. Recusa se auto_purchase_orders_enabled=false. Faces/serviço do dublado só com dublado_faces_enabled=true. Nunca altera OC-01313/01314 nem PV-00249/251.';
GRANT EXECUTE ON FUNCTION public.apply_auto_purchase_orders(uuid[]) TO service_role;

-- ─── 7. Ordem de dublagem: baixa Face A + Face B, entrada no SKU dublado ─────
CREATE TABLE IF NOT EXISTS public.dublagem_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number text UNIQUE,
  composite_product_id uuid NOT NULL REFERENCES public.products(id),
  quantity_m numeric NOT NULL CHECK (quantity_m > 0),
  mode text NOT NULL CHECK (mode = ANY (ARRAY['faces_dubladora'::text, 'faces_interna'::text])),
  supplier_id uuid REFERENCES public.suppliers(id) ON DELETE SET NULL,
  sale_order_id uuid REFERENCES public.sale_orders(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'aberta' CHECK (status = ANY (ARRAY['aberta'::text, 'enviada'::text, 'concluida'::text, 'cancelada'::text])),
  faces jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  completed_by uuid
);

CREATE SEQUENCE IF NOT EXISTS public.dublagem_orders_seq;

ALTER TABLE public.dublagem_orders ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS dublagem_orders_read ON public.dublagem_orders;
CREATE POLICY dublagem_orders_read ON public.dublagem_orders
  FOR SELECT TO authenticated USING (public.is_approved_user());

COMMENT ON TABLE public.dublagem_orders IS
  'Ordem de dublagem: na conclusão baixa as faces (current_stock) e dá entrada no SKU dublado. Escrita só pelas RPCs create_/complete_/cancel_dublagem_order.';

CREATE OR REPLACE FUNCTION public.create_dublagem_order(
  p_composite_product_id uuid,
  p_quantity_m numeric,
  p_sale_order_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public
AS $$
DECLARE
  v_mode text;
  v_supplier uuid;
  v_faces jsonb;
  v_id uuid;
  v_number text;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'não autorizado' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_quantity_m, 0) <= 0 THEN
    RAISE EXCEPTION 'Quantidade inválida' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(g.dublado_purchase_mode, 'pronto'), g.dublagem_supplier_id
    INTO v_mode, v_supplier
    FROM public.products p JOIN public.product_groups g ON g.id = p.group_id
   WHERE p.id = p_composite_product_id;
  IF v_mode NOT IN ('faces_dubladora', 'faces_interna') THEN
    RAISE EXCEPTION 'Material não está em modo de faces (modo %)', v_mode USING ERRCODE = '22023';
  END IF;
  SELECT jsonb_agg(jsonb_build_object(
           'face', f.face, 'product_id', f.product_id, 'product_name', f.product_name,
           'color', f.color, 'quantity', f.quantity, 'missing', f.missing_label))
    INTO v_faces
    FROM public.dublado_face_lines(p_composite_product_id, p_quantity_m) f;
  IF v_faces IS NULL OR EXISTS (
       SELECT 1 FROM jsonb_array_elements(v_faces) e WHERE e ->> 'product_id' IS NULL) THEN
    RAISE EXCEPTION 'Face sem SKU cadastrado: %', v_faces USING ERRCODE = '22023';
  END IF;
  v_number := 'DUB-' || lpad(nextval('public.dublagem_orders_seq')::text, 5, '0');
  INSERT INTO public.dublagem_orders (order_number, composite_product_id, quantity_m, mode,
                                      supplier_id, sale_order_id, faces, notes)
  VALUES (v_number, p_composite_product_id, p_quantity_m, v_mode,
          CASE WHEN v_mode = 'faces_dubladora' THEN v_supplier END,
          p_sale_order_id, v_faces, p_notes)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'order_number', v_number, 'faces', v_faces);
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_dublagem_order(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public
AS $$
DECLARE
  o public.dublagem_orders;
  f jsonb;
  v_prev numeric;
  v_new numeric;
  v_qty numeric;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'não autorizado' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO o FROM public.dublagem_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR o.status NOT IN ('aberta', 'enviada') THEN
    RAISE EXCEPTION 'Ordem de dublagem não está aberta' USING ERRCODE = '22023';
  END IF;

  FOR f IN SELECT value FROM jsonb_array_elements(o.faces)
  LOOP
    v_qty := (f ->> 'quantity')::numeric;
    SELECT coalesce(current_stock, 0) INTO v_prev
      FROM public.products WHERE id = (f ->> 'product_id')::uuid FOR UPDATE;
    IF v_prev < v_qty - 0.0001 THEN
      RAISE EXCEPTION 'Saldo insuficiente de % (tem %, precisa %)', f ->> 'product_name', v_prev, v_qty
        USING ERRCODE = '22023';
    END IF;
    v_new := greatest(v_prev - v_qty, 0);
    UPDATE public.products SET current_stock = v_new, quantity = v_new, updated_at = now()
     WHERE id = (f ->> 'product_id')::uuid;
    INSERT INTO public.stock_movements (product_id, movement_type, quantity, previous_stock, new_stock,
                                        description, user_id, user_email)
    VALUES ((f ->> 'product_id')::uuid, 'out', v_qty, v_prev, v_new,
            'Ordem de dublagem ' || o.order_number || ' · face ' || (f ->> 'face'),
            auth.uid(), coalesce(auth.jwt() ->> 'email', ''));
  END LOOP;

  SELECT coalesce(current_stock, 0) INTO v_prev
    FROM public.products WHERE id = o.composite_product_id FOR UPDATE;
  v_new := v_prev + o.quantity_m;
  UPDATE public.products SET current_stock = v_new, quantity = v_new, updated_at = now()
   WHERE id = o.composite_product_id;
  INSERT INTO public.stock_movements (product_id, movement_type, quantity, previous_stock, new_stock,
                                      description, user_id, user_email)
  VALUES (o.composite_product_id, 'in', o.quantity_m, v_prev, v_new,
          'Ordem de dublagem ' || o.order_number || ' · entrada do dublado',
          auth.uid(), coalesce(auth.jwt() ->> 'email', ''));

  UPDATE public.dublagem_orders
     SET status = 'concluida', completed_at = now(), completed_by = auth.uid()
   WHERE id = o.id;
  RETURN jsonb_build_object('ok', true, 'order_number', o.order_number, 'entrada_m', o.quantity_m);
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_dublagem_order(p_order_id uuid, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public
AS $$
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'não autorizado' USING ERRCODE = '42501';
  END IF;
  UPDATE public.dublagem_orders
     SET status = 'cancelada',
         notes = concat_ws(E'\n', nullif(notes, ''), 'Cancelada: ' || coalesce(nullif(btrim(p_reason), ''), 'sem motivo'))
   WHERE id = p_order_id AND status IN ('aberta', 'enviada');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ordem de dublagem não está aberta' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.create_dublagem_order(uuid, numeric, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.complete_dublagem_order(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cancel_dublagem_order(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_dublagem_order(uuid, numeric, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.complete_dublagem_order(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_dublagem_order(uuid, text) TO authenticated;

-- ─── 8. Configuração aprovada dos dublados com Massabox (inerte com a chave
--         desligada): modo faces_dubladora, Face A = cor do PV, Face B =
--         PRETO → MASSABOX PRETO, demais → LF BEGE (SKU ainda não existe).
DO $cfg$
DECLARE
  v_massabox uuid;
  v_preto uuid;
  v_gid uuid;
BEGIN
  SELECT id INTO v_massabox FROM public.product_groups WHERE upper(btrim(name)) = 'MASSABOX' LIMIT 1;
  SELECT id INTO v_preto FROM public.products WHERE sku = 'MASSABOX-PRETO' AND coalesce(active, true) LIMIT 1;
  FOR v_gid IN
    SELECT id FROM public.product_groups
     WHERE upper(btrim(name)) IN ('NAPA SOFT + MASSABOX', 'GLOW METALIC + MASSABOX')
  LOOP
    UPDATE public.product_groups
       SET dublado_purchase_mode = coalesce(dublado_purchase_mode, 'faces_dubladora')
     WHERE id = v_gid;
    UPDATE public.product_group_layers
       SET face = 'A'
     WHERE composite_group_id = v_gid AND is_color_source AND face IS NULL;
    UPDATE public.product_group_layers
       SET face = 'B',
           component_group_id = coalesce(component_group_id, v_massabox),
           color_rule = 'mapa',
           color_map = jsonb_build_object(
             'PRETO', jsonb_build_object('product_id', v_preto, 'label', 'MASSABOX PRETO'),
             '*', jsonb_build_object('product_id', NULL, 'label', 'LF BEGE'))
     WHERE composite_group_id = v_gid AND NOT is_color_source AND face IS NULL;
  END LOOP;
END
$cfg$;

-- ─── 9. "Possui variação de cor?" → família matriz + SKU/código por cor ─────
ALTER TABLE public.product_groups
  ADD COLUMN IF NOT EXISTS has_color_variants boolean,
  ADD COLUMN IF NOT EXISTS sku_prefix text;
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS color_code text,
  ADD COLUMN IF NOT EXISTS color_hex text;

ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_color_hex_chk;
ALTER TABLE public.products ADD CONSTRAINT products_color_hex_chk CHECK (
  color_hex IS NULL OR color_hex ~ '^#[0-9A-Fa-f]{6}$'
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_products_group_color_code
  ON public.products (group_id, upper(color_code))
  WHERE color_code IS NOT NULL AND coalesce(active, true);

COMMENT ON COLUMN public.product_groups.has_color_variants IS
  'true = família matriz (cadastro só de cores; cada cor gera SKU = sku_prefix-código). false = SKU único com dados técnicos no próprio cadastro. NULL = legado (não muda nada).';
COMMENT ON COLUMN public.product_groups.sku_prefix IS
  'Prefixo do SKU das novas cores (ex.: NAPASOFT). SKUs existentes não são renomeados.';
COMMENT ON COLUMN public.products.color_code IS
  'Código da cor dentro da família (ex.: 001). Sugerido automaticamente; editável.';

-- Prefixo sugerido: nome da família sem espaços/acentos/símbolos.
CREATE OR REPLACE FUNCTION public.family_default_sku_prefix(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO public
AS $$
  SELECT left(regexp_replace(upper(extensions.unaccent(coalesce(p_name, ''))), '[^A-Z0-9]+', '', 'g'), 16);
$$;

-- Próximo código de cor (001, 002…) e SKU sugerido, sem colidir com SKUs atuais.
CREATE OR REPLACE FUNCTION public.suggest_family_color_code(p_group_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO public
AS $$
DECLARE
  v_prefix text;
  v_n int;
  v_code text;
  v_sku text;
BEGIN
  SELECT coalesce(nullif(btrim(g.sku_prefix), ''), public.family_default_sku_prefix(g.name))
    INTO v_prefix
    FROM public.product_groups g WHERE g.id = p_group_id;
  IF v_prefix IS NULL THEN
    RAISE EXCEPTION 'Família não encontrada' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(max(nullif(regexp_replace(p.color_code, '\D', '', 'g'), '')::int), 0)
    INTO v_n
    FROM public.products p
   WHERE p.group_id = p_group_id AND p.color_code ~ '^\d+$';
  LOOP
    v_n := v_n + 1;
    v_code := lpad(v_n::text, 3, '0');
    v_sku := v_prefix || '-' || v_code;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.products p WHERE upper(p.sku) = upper(v_sku))
          AND NOT EXISTS (SELECT 1 FROM public.products p WHERE p.group_id = p_group_id AND upper(p.color_code) = v_code);
  END LOOP;
  RETURN jsonb_build_object('prefix', v_prefix, 'color_code', v_code, 'sku', v_sku);
END;
$$;
GRANT EXECUTE ON FUNCTION public.family_default_sku_prefix(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.suggest_family_color_code(uuid) TO authenticated, service_role;

-- ─── 10. Nova cor: SKU editável (sugestão automática), código do fornecedor ─
CREATE OR REPLACE FUNCTION public.sku_is_available(p_sku text, p_ignore_product_id uuid DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO public
AS $$
  SELECT nullif(btrim(p_sku), '') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.products p
        WHERE upper(btrim(p.sku)) = upper(btrim(p_sku))
          AND (p_ignore_product_id IS NULL OR p.id <> p_ignore_product_id)
     );
$$;
GRANT EXECUTE ON FUNCTION public.sku_is_available(text, uuid) TO authenticated;

-- Reusa create_group_color_variant (saldo inicial, cópia do modelo, ficha de
-- componente) e depois grava SKU escolhido, código da cor, código do
-- fornecedor e amostra. Família com herança: o trigger copia o técnico.
CREATE OR REPLACE FUNCTION public.create_family_color(
  p_group_id uuid,
  p_template_product_id uuid,
  p_color text,
  p_quantity numeric,
  p_unit_price numeric,
  p_request_id uuid,
  p_sku text DEFAULT NULL,
  p_color_code text DEFAULT NULL,
  p_supplier_color_code text DEFAULT NULL,
  p_color_hex text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public
AS $$
DECLARE
  v jsonb;
  v_id uuid;
  v_sku text := nullif(upper(btrim(coalesce(p_sku, ''))), '');
  v_code text := nullif(upper(btrim(coalesce(p_color_code, ''))), '');
BEGIN
  IF v_sku IS NOT NULL AND NOT public.sku_is_available(v_sku) THEN
    RAISE EXCEPTION 'SKU_ALREADY_EXISTS: %', v_sku USING ERRCODE = '23505';
  END IF;
  IF v_code IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.products p
        WHERE p.group_id = p_group_id AND upper(p.color_code) = v_code AND coalesce(p.active, true)) THEN
    RAISE EXCEPTION 'COLOR_CODE_ALREADY_EXISTS: %', v_code USING ERRCODE = '23505';
  END IF;

  v := public.create_group_color_variant(p_group_id, p_template_product_id, p_color,
                                         p_quantity, p_unit_price, p_request_id);
  v_id := (v ->> 'product_id')::uuid;
  IF coalesce((v ->> 'replayed')::boolean, false) THEN
    RETURN v;
  END IF;

  -- A herança pode trocar o fornecedor nesta mesma linha; o código do
  -- fornecedor informado agora é explícito e não pode ser limpo pelo trigger
  -- normalize_product_supplier_color_code.
  IF nullif(btrim(p_supplier_color_code), '') IS NOT NULL THEN
    PERFORM set_config('app.product_supplier_color_code_explicit_id', v_id::text, true);
  END IF;

  UPDATE public.products
     SET sku = coalesce(v_sku, sku),
         color_code = coalesce(v_code, color_code),
         supplier_color_code = coalesce(nullif(btrim(p_supplier_color_code), ''), supplier_color_code),
         color_hex = coalesce(nullif(btrim(p_color_hex), ''), color_hex),
         spec_overrides = '{}'::text[],
         updated_at = now()
   WHERE id = v_id;

  RETURN v || jsonb_build_object(
    'sku', (SELECT sku FROM public.products WHERE id = v_id),
    'color_code', v_code,
    'supplier_color_code', nullif(btrim(p_supplier_color_code), ''));
END;
$$;
REVOKE ALL ON FUNCTION public.create_family_color(uuid, uuid, text, numeric, numeric, uuid, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_family_color(uuid, uuid, text, numeric, numeric, uuid, text, text, text, text) TO authenticated;
