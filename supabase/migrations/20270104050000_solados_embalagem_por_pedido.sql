-- =============================================================================
-- Solados e embalagem por pedido (PV × OP) + pendências do setor   20270104050000
--
-- Pedido do Leonardo (06/12/2026): "análise e integração do setor de solados e
-- embalagem, alinhado com pedido de venda e ficha técnica".
--
-- O diagnóstico (só leitura, 06/12/2026) mostrou que cada pedaço já existe, mas
-- espalhado em telas que não conversam:
--   • solado: empenho por PV (sole_commitment_lines, 20270103060000) e baixa na
--     Solagem (debit_sole_grade_up_to);
--   • embalagem: plano por OP (plan_packaging_for_order) e débito quando a OP
--     vira Reservado/Em Produção (tg_reconcile_packaging_for_order);
--   • compra: a outbox de OC automática usa compute_allocated_per_pv_purchase_
--     need_lines, que NÃO inclui caixas (box_types) — embalagem nunca entra em
--     OC automática.
--
-- Esta migration cria SÓ FUNÇÕES DE LEITURA (STABLE). Nenhuma tabela, trigger,
-- UPDATE, INSERT ou DELETE. Não muda baixa, empenho, OC nem estoque.
--   1. pv_sole_packaging_lines(p_sale_order_ids uuid[])
--        Uma linha por OP viva de PV aprovado/em produção: ficha, cor, pares,
--        solado (SKU/cor), pares de solado ainda a consumir por numeração,
--        o que já foi baixado na Solagem, o que tem no físico, quanto está em
--        OC do próprio PV, e a embalagem (caixa, necessário, baixado, físico,
--        em compra, status do plano).
--   2. sole_packaging_integrity_report()
--        Pendências do setor com número e ação sugerida (nada é corrigido
--        aqui — as correções de dados ficam para o ok do Leonardo).
--
-- ⚠ Sem tabela nova ⇒ aplicar_bloqueio_operador_corte() não se aplica; as
--   funções exigem is_approved_user(), igual a plan_packaging_for_order.
-- ⚠ PV-00249, PV-00251 e LOTE-00004 não são tocados (só leitura).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1) Linhas por OP
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pv_sole_packaging_lines(
  p_sale_order_ids uuid[] DEFAULT NULL
)
RETURNS TABLE(
  sale_order_id uuid,
  sale_order_number text,
  sale_order_status text,
  client_name text,
  billing_week text,
  packaging_mode text,
  order_id uuid,
  order_number text,
  order_status text,
  reference_id uuid,
  reference_code text,
  color text,
  pairs integer,
  sole_group_id uuid,
  sole_group_name text,
  sole_product_id uuid,
  sole_sku text,
  sole_color text,
  sole_pending_grade jsonb,
  sole_pending_pairs numeric,
  sole_debited_pairs numeric,
  sole_stock_grade jsonb,
  sole_stock_pairs numeric,
  sole_short_pairs numeric,
  sole_on_order_pv numeric,
  solagem_processed numeric,
  packaging jsonb,
  issues text[]
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
#variable_conflict use_column
DECLARE
  r record;
  v_pack jsonb;
  v_issues text[];
  v_res record;
  v_stock jsonb;
  v_short numeric;
  v_stock_pairs numeric;
  v_on_order numeric;
  v_debited numeric;
  v_solagem numeric;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Permission denied: usuário não aprovado';
  END IF;

  FOR r IN
    SELECT so.id AS so_id, so.order_number AS so_number, so.status AS so_status,
           so.client_name AS so_client, so.billing_week AS so_week,
           so.packaging_mode AS so_mode,
           o.id AS o_id, o.order_number AS o_number, o.status AS o_status,
           o.reference_id AS ref_id, COALESCE(NULLIF(ts.code, ''), ts.name) AS ref_code,
           o.color AS o_color, COALESCE(o.quantity, 0)::integer AS o_qty,
           ts.sole_group_id AS sg_id, pg.name AS sg_name,
           ts.primary_sole_id AS primary_sole
      FROM public.sale_orders so
      JOIN public.orders o ON o.sale_order_id = so.id AND o.deleted_at IS NULL
      LEFT JOIN public.technical_sheets ts ON ts.id = o.reference_id
      LEFT JOIN public.product_groups pg ON pg.id = ts.sole_group_id
     WHERE so.deleted_at IS NULL
       AND (
         (p_sale_order_ids IS NULL AND so.status IN ('Aprovado', 'Em Produção'))
         OR so.id = ANY (COALESCE(p_sale_order_ids, ARRAY[]::uuid[]))
       )
       AND COALESCE(o.status, '') NOT IN ('Cancelado', 'Cancelada', 'cancelled')
     ORDER BY public.resolve_billing_week_for_order(so.id) NULLS LAST,
              so.order_number, o.order_number
  LOOP
    v_issues := ARRAY[]::text[];

    -- Solado: reserva sole_grade viva da OP (o que ainda falta passar na Solagem).
    -- Soma por numeração entre TODAS as reservas vivas da OP (uma OP pode ter
    -- várias reservas sole_grade: jsonb_object_agg direto perderia valores).
    SELECT x.product_id,
           p.sku, p.color, p.stock_grade,
           jsonb_object_agg(x.size_key, x.qty) FILTER (WHERE x.size_key IS NOT NULL) AS pend,
           COALESCE(sum(x.qty), 0) AS pend_pairs
      INTO v_res
      FROM (
        SELECT mr.product_id, e.key AS size_key, sum(e.value::numeric) AS qty
          FROM public.material_reservations mr
          LEFT JOIN LATERAL (
            SELECT g.key, g.value
              FROM jsonb_each_text(
                     CASE WHEN jsonb_typeof(mr.metadata -> 'effective_grade') = 'object'
                          THEN mr.metadata -> 'effective_grade' ELSE '{}'::jsonb END) g
             WHERE left(g.key, 1) <> '_'
               AND g.value ~ '^[0-9]+(\.[0-9]+)?$'
               AND g.value::numeric > 0
          ) e ON true
         WHERE mr.order_id = r.o_id
           AND COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'
           AND mr.status NOT IN ('cancelled', 'consumed', 'converted')
         GROUP BY mr.product_id, e.key
      ) x
      JOIN public.products p ON p.id = x.product_id
     GROUP BY x.product_id, p.sku, p.color, p.stock_grade
     ORDER BY COALESCE(sum(x.qty), 0) DESC
     LIMIT 1;

    IF v_res.product_id IS NULL THEN
      -- Sem reserva viva: mostra o solado padrão da ficha (sem pendência).
      SELECT p.id AS product_id, p.sku, p.color, p.stock_grade,
             NULL::jsonb AS pend, 0::numeric AS pend_pairs
        INTO v_res
        FROM public.products p
       WHERE p.id = r.primary_sole;
      IF r.sg_id IS NULL THEN
        v_issues := array_append(v_issues, 'ficha_sem_solado');
      ELSIF r.o_status NOT IN ('Finalizado', 'Concluído') THEN
        v_issues := array_append(v_issues, 'sem_empenho_solado');
      END IF;
    END IF;

    v_stock := CASE WHEN jsonb_typeof(v_res.stock_grade) = 'object' THEN v_res.stock_grade ELSE '{}'::jsonb END;
    SELECT COALESCE(sum(e.value::numeric), 0) INTO v_stock_pairs
      FROM jsonb_each_text(v_stock) e
     WHERE left(e.key, 1) <> '_' AND e.value ~ '^-?[0-9]+(\.[0-9]+)?$';

    -- Falta desta OP olhando só o físico por numeração (sem disputar com outras
    -- OPs: a disputa entre pedidos fica no saldo/empenho do solado).
    SELECT COALESCE(sum(GREATEST(pd.value::numeric
             - COALESCE(NULLIF(v_stock ->> pd.key, '')::numeric, 0), 0)), 0)
      INTO v_short
      FROM jsonb_each_text(COALESCE(v_res.pend, '{}'::jsonb)) pd;

    IF v_res.product_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM jsonb_object_keys(v_stock) k
          WHERE left(k, 1) <> '_'
       ) THEN
      v_issues := array_append(v_issues, 'solado_sem_grade');
    END IF;

    -- OC aberta do PRÓPRIO PV para este solado.
    SELECT COALESCE(sum(GREATEST(COALESCE(poi.quantity, 0) - COALESCE(poi.received_quantity, 0), 0)), 0)
      INTO v_on_order
      FROM public.purchase_order_items poi
      JOIN public.purchase_orders po ON po.id = poi.purchase_order_id
     WHERE poi.product_id = v_res.product_id
       AND r.so_id = ANY (COALESCE(po.source_pv_ids, ARRAY[]::uuid[]))
       AND po.cancelled_at IS NULL
       AND lower(COALESCE(po.status, '')) NOT IN
           ('cancelled', 'canceled', 'cancelada', 'received', 'recebida');

    v_debited := COALESCE(public.sole_grade_already_debited_pairs(r.o_id), 0);

    SELECT os.quantity_processed INTO v_solagem
      FROM public.order_stages os
     WHERE os.order_id = r.o_id
       AND public.canonical_stage_name(os.stage_name) = 'Solagem'
     ORDER BY os.stage_order, os.id
     LIMIT 1;

    IF COALESCE(v_solagem, 0) > v_debited THEN
      v_issues := array_append(v_issues, 'solagem_sem_baixa');
    END IF;
    IF v_short > 0 THEN
      v_issues := array_append(v_issues, 'falta_solado');
    END IF;

    -- Embalagem: o mesmo plano usado no débito (plan_packaging_for_order).
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'packaging_type', pl.packaging_type,
             'box_type_id', pl.box_type_id,
             'box_name', pl.box_name,
             'unit', pl.unit_label,
             'pairs_per_package', pl.pairs_per_package,
             'required', pl.required_quantity,
             'debited', pl.actual_debited,
             'remaining', pl.remaining_quantity,
             'available', pl.available_quantity,
             'on_order', (
               SELECT COALESCE(sum(GREATEST(COALESCE(poi.quantity, 0) - COALESCE(poi.received_quantity, 0), 0)), 0)
                 FROM public.purchase_order_items poi
                 JOIN public.purchase_orders po ON po.id = poi.purchase_order_id
                WHERE pl.box_type_id IS NOT NULL
                  AND (poi.box_type_id = pl.box_type_id OR poi.product_id = pl.box_type_id)
                  AND po.cancelled_at IS NULL
                  AND lower(COALESCE(po.status, '')) NOT IN
                      ('cancelled', 'canceled', 'cancelada', 'received', 'recebida')
             ),
             'status', pl.audit_status
           ) ORDER BY pl.packaging_type), '[]'::jsonb)
      INTO v_pack
      FROM public.plan_packaging_for_order(r.o_id) pl;

    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_pack) x
       WHERE x ->> 'status' IN ('sem_caixa', 'caixa_inativa', 'tipo_caixa_incompativel',
                                'modo_embalagem_invalido', 'sem_solado')
    ) THEN
      v_issues := array_append(v_issues, 'embalagem_nao_configurada');
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_pack) x
       WHERE COALESCE(NULLIF(x ->> 'remaining', '')::numeric, 0) > 0
         AND COALESCE(NULLIF(x ->> 'remaining', '')::numeric, 0)
             > COALESCE(NULLIF(x ->> 'available', '')::numeric, 0)
    ) THEN
      v_issues := array_append(v_issues, 'falta_caixa');
    END IF;

    sale_order_id := r.so_id;
    sale_order_number := r.so_number;
    sale_order_status := r.so_status;
    client_name := r.so_client;
    billing_week := r.so_week;
    packaging_mode := r.so_mode;
    order_id := r.o_id;
    order_number := r.o_number;
    order_status := r.o_status;
    reference_id := r.ref_id;
    reference_code := r.ref_code;
    color := r.o_color;
    pairs := r.o_qty;
    sole_group_id := r.sg_id;
    sole_group_name := r.sg_name;
    sole_product_id := v_res.product_id;
    sole_sku := v_res.sku;
    sole_color := v_res.color;
    sole_pending_grade := v_res.pend;
    sole_pending_pairs := COALESCE(v_res.pend_pairs, 0);
    sole_debited_pairs := v_debited;
    sole_stock_grade := v_stock;
    sole_stock_pairs := v_stock_pairs;
    sole_short_pairs := v_short;
    sole_on_order_pv := v_on_order;
    solagem_processed := COALESCE(v_solagem, 0);
    packaging := v_pack;
    issues := v_issues;
    RETURN NEXT;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.pv_sole_packaging_lines(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pv_sole_packaging_lines(uuid[]) TO authenticated, service_role;

COMMENT ON FUNCTION public.pv_sole_packaging_lines(uuid[]) IS
  'Solados e embalagem por OP de PV aprovado/em produção: solado a consumir por numeração, baixa da Solagem, físico, OC do PV e plano de caixas (plan_packaging_for_order). Só leitura. 20270104050000.';

-- -----------------------------------------------------------------------------
-- 2) Pendências do setor
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sole_packaging_integrity_report()
RETURNS TABLE(
  code text,
  severity text,
  title text,
  subject text,
  detail text,
  quantity numeric,
  action text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
#variable_conflict use_column
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Permission denied: usuário não aprovado';
  END IF;

  -- a) OP encerrada com reserva de solado ainda viva (pares que não tiveram baixa).
  RETURN QUERY
  SELECT 'op_finalizada_sem_baixa_solado'::text, 'alta'::text,
         'OP encerrada com solado sem baixa'::text,
         so.order_number || ' · ' || o.order_number,
         p.sku || ' ' || COALESCE(p.color, '') || ': ' || sum(COALESCE(mr.quantity_reserved, 0))::text
           || ' pares sem baixa (reserva ' || string_agg(DISTINCT mr.status, '/') || '); já baixados '
           || COALESCE(public.sole_grade_already_debited_pairs(o.id), 0)::text,
         sum(COALESCE(mr.quantity_reserved, 0)),
         'Conferir se o solado saiu do físico. Se saiu, dar entrada do que chegou e registrar a baixa; se não, cancelar a reserva.'::text
    FROM public.material_reservations mr
    JOIN public.orders o ON o.id = mr.order_id
    JOIN public.sale_orders so ON so.id = o.sale_order_id
    JOIN public.products p ON p.id = mr.product_id
   WHERE COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'
     AND mr.status IN ('reserved', 'pending_reconciliation')
     AND o.status IN ('Finalizado', 'Concluído')
     AND o.deleted_at IS NULL
     AND so.deleted_at IS NULL
   GROUP BY so.order_number, o.id, o.order_number, p.sku, p.color
  HAVING sum(COALESCE(mr.quantity_reserved, 0)) > 0;

  -- b) OC de solado aberta cujo(s) PV(s) já estão encerrados.
  RETURN QUERY
  SELECT 'oc_solado_pv_encerrado'::text, 'alta'::text,
         'OC de solado de pedido já encerrado'::text,
         po.order_number,
         string_agg(DISTINCT p.sku || ' ' || COALESCE(p.color, '') || ' '
                    || GREATEST(COALESCE(poi.quantity, 0) - COALESCE(poi.received_quantity, 0), 0)::text, ', ')
           || ' pares em aberto; PV ' || (
             SELECT string_agg(s.order_number || ' ' || s.status, ', ')
               FROM public.sale_orders s WHERE s.id = ANY (po.source_pv_ids)),
         sum(GREATEST(COALESCE(poi.quantity, 0) - COALESCE(poi.received_quantity, 0), 0)),
         'Decidir: receber (se o solado chegou fisicamente) ou cancelar a OC.'::text
    FROM public.purchase_orders po
    JOIN public.purchase_order_items poi ON poi.purchase_order_id = po.id
    JOIN public.products p ON p.id = poi.product_id AND p.category = 'Solado'
   WHERE po.cancelled_at IS NULL
     AND lower(COALESCE(po.status, '')) NOT IN ('cancelled', 'canceled', 'cancelada', 'received', 'recebida')
     AND cardinality(COALESCE(po.source_pv_ids, ARRAY[]::uuid[])) > 0
     AND NOT EXISTS (
       SELECT 1 FROM public.sale_orders s
        WHERE s.id = ANY (po.source_pv_ids)
          AND s.deleted_at IS NULL
          AND s.status IN ('Rascunho', 'Aprovado', 'Em Produção')
     )
   GROUP BY po.id, po.order_number, po.source_pv_ids
  HAVING sum(GREATEST(COALESCE(poi.quantity, 0) - COALESCE(poi.received_quantity, 0), 0)) > 0;

  -- c) Caixa que os pedidos abertos precisam e que não está em OC nenhuma.
  RETURN QUERY
  WITH need AS (
    SELECT pl.box_type_id, pl.box_name, pl.unit_label,
           sum(COALESCE(pl.remaining_quantity, 0)) AS remaining,
           max(COALESCE(pl.available_quantity, 0)) AS available,
           count(DISTINCT pl.sale_order_number) AS pvs
      FROM public.sale_orders so
      JOIN public.orders o ON o.sale_order_id = so.id AND o.deleted_at IS NULL
      CROSS JOIN LATERAL public.plan_packaging_for_order(o.id) pl
     WHERE so.deleted_at IS NULL
       AND so.status IN ('Aprovado', 'Em Produção')
       AND o.status NOT IN ('Finalizado', 'Concluído', 'Cancelado')
       AND pl.box_type_id IS NOT NULL
     GROUP BY pl.box_type_id, pl.box_name, pl.unit_label
  ), cover AS (
    SELECT COALESCE(poi.box_type_id, poi.product_id) AS box_type_id,
           sum(GREATEST(COALESCE(poi.quantity, 0) - COALESCE(poi.received_quantity, 0), 0)) AS open_qty
      FROM public.purchase_order_items poi
      JOIN public.purchase_orders po ON po.id = poi.purchase_order_id
     WHERE po.cancelled_at IS NULL
       AND lower(COALESCE(po.status, '')) NOT IN ('cancelled', 'canceled', 'cancelada', 'received', 'recebida')
     GROUP BY 1
  )
  SELECT 'embalagem_sem_compra'::text, 'alta'::text,
         'Caixa faltando e fora da OC automática'::text,
         n.box_name,
         n.remaining::text || ' ' || COALESCE(n.unit_label, 'caixas') || ' para ' || n.pvs::text
           || ' PV(s); físico ' || n.available::text || '; em OC ' || COALESCE(c.open_qty, 0)::text,
         GREATEST(n.remaining - n.available - COALESCE(c.open_qty, 0), 0),
         'Comprar a falta (a OC automática por PV ainda não inclui caixas).'::text
    FROM need n
    LEFT JOIN cover c ON c.box_type_id = n.box_type_id
   WHERE n.remaining - n.available - COALESCE(c.open_qty, 0) > 0;

  -- d) OP encerrada sem baixa de embalagem.
  RETURN QUERY
  SELECT 'op_finalizada_sem_baixa_embalagem'::text, 'media'::text,
         'OP encerrada sem baixa de caixa'::text,
         pl.sale_order_number || ' · ' || pl.order_number,
         COALESCE(pl.box_name, '?') || ': ' || pl.remaining_quantity::text || ' de '
           || pl.required_quantity::text || ' ' || COALESCE(pl.unit_label, 'caixas') || ' sem baixa',
         pl.remaining_quantity,
         'Registrar a saída das caixas usadas (ajuste de estoque) ou confirmar que não foram usadas.'::text
    FROM public.sale_orders so
    JOIN public.orders o ON o.sale_order_id = so.id AND o.deleted_at IS NULL
    CROSS JOIN LATERAL public.plan_packaging_for_order(o.id) pl
   WHERE so.deleted_at IS NULL
     AND so.status IN ('Aprovado', 'Em Produção', 'Concluído')
     AND o.status IN ('Finalizado', 'Concluído')
     AND COALESCE(pl.remaining_quantity, 0) > 0;

  -- e) Linha de solado usada por pedido aberto sem caixa para o modo do pedido.
  RETURN QUERY
  SELECT DISTINCT ON (pl.sole_group_name, pl.packaging_type)
         'solado_sem_caixa_no_modo'::text, 'alta'::text,
         'Linha de solado sem caixa para o modo do pedido'::text,
         COALESCE(pl.sole_group_name, '(ficha sem solado)'),
         'Modo ' || COALESCE(pl.packaging_mode, '?') || ' / ' || COALESCE(pl.packaging_type, '?')
           || ': ' || pl.audit_status || ' (ex.: ' || pl.sale_order_number || ')',
         NULL::numeric,
         'Configurar a caixa na linha do solado (Embalagens → Configuração por Solado).'::text
    FROM public.sale_orders so
    JOIN public.orders o ON o.sale_order_id = so.id AND o.deleted_at IS NULL
    CROSS JOIN LATERAL public.plan_packaging_for_order(o.id) pl
   WHERE so.deleted_at IS NULL
     AND so.status IN ('Rascunho', 'Aprovado', 'Em Produção')
     AND pl.audit_status IN ('sem_caixa', 'caixa_inativa', 'tipo_caixa_incompativel', 'sem_solado', 'modo_embalagem_invalido');

  -- f) Linha de solado ativa sem nenhuma caixa configurada.
  RETURN QUERY
  SELECT 'linha_solado_sem_embalagem'::text, 'media'::text,
         'Linha de solado sem nenhuma caixa'::text,
         pg.name,
         (SELECT count(*) FROM public.products p WHERE p.group_id = pg.id AND p.active)::text
           || ' solado(s) ativo(s); ' ||
         (SELECT count(*) FROM public.technical_sheets ts WHERE ts.sole_group_id = pg.id AND ts.retired_at IS NULL)::text
           || ' ficha(s) ativa(s)',
         NULL::numeric,
         'Definir caixa individual/colmeia/master/fitilho antes de vender nessa linha.'::text
    FROM public.product_groups pg
   WHERE pg.sector = 'Solado'
     AND NOT COALESCE(pg.is_family, false)
     AND pg.box_type_id IS NULL AND pg.box_type_master_id IS NULL
     AND pg.box_type_colmeia_id IS NULL AND pg.box_type_fitilho_id IS NULL
     AND EXISTS (SELECT 1 FROM public.products p WHERE p.group_id = pg.id AND p.active);

  -- g) Caixa individual configurada com mais de 1 par por caixa.
  RETURN QUERY
  SELECT 'caixa_individual_varios_pares'::text, 'media'::text,
         'Caixa individual com mais de 1 par'::text,
         pg.name,
         'pairs_per_box_individual = ' || pg.pairs_per_box_individual::text
           || ' (no modo individual cada caixa conta como ' || pg.pairs_per_box_individual::text || ' pares)',
         pg.pairs_per_box_individual::numeric,
         'Confirmar: caixa individual normalmente leva 1 par.'::text
    FROM public.product_groups pg
   WHERE pg.sector = 'Solado'
     AND pg.box_type_id IS NOT NULL
     AND COALESCE(pg.pairs_per_box_individual, 1) > 1;

  -- h) Caixas duplicadas (mesmo tipo e medida/nome parecido) e caixa como produto.
  RETURN QUERY
  SELECT 'caixa_duplicada'::text, 'media'::text,
         'Caixa cadastrada em duplicidade'::text,
         string_agg(bt.nome || ' (' || COALESCE(bt.pairs_per_box_default, 0)::text || ' pares, físico '
                    || COALESCE(bt.quantity, 0)::text || ')', ' × ' ORDER BY bt.nome),
         'Mesmo tipo ' || bt.tipo::text || ' e mesmo código "' ||
           regexp_replace(upper(bt.nome), '[^0-9]', '', 'g') || '"',
         count(*)::numeric,
         'Escolher uma, migrar vínculos e desativar a outra.'::text
    FROM public.box_types bt
   WHERE bt.active
     AND regexp_replace(upper(bt.nome), '[^0-9]', '', 'g') <> ''
   GROUP BY bt.tipo, regexp_replace(upper(bt.nome), '[^0-9]', '', 'g')
  HAVING count(*) > 1;

  RETURN QUERY
  SELECT 'caixa_como_produto'::text, 'media'::text,
         'Caixa cadastrada também como produto'::text,
         p.name || ' (' || COALESCE(p.sku, '-') || ')',
         'Produto ' || COALESCE(p.category, '-') || ' com físico ' || COALESCE(p.quantity, 0)::text
           || '; a embalagem real vive em Caixas (box_types). Já gerou OC por ponto de pedido.',
         COALESCE(p.quantity, 0),
         'Desativar o produto duplicado (as caixas ficam só em Embalagens).'::text
    FROM public.products p
   WHERE p.active
     AND COALESCE(p.category, '') <> 'Solado'
     AND p.name ~* '^\s*caixa\s';

  -- i) Caixa sem fornecedor (OC sai como "A definir").
  RETURN QUERY
  SELECT 'caixa_sem_fornecedor'::text, 'baixa'::text,
         'Caixa sem fornecedor'::text,
         bt.nome,
         'Tipo ' || bt.tipo::text || '; físico ' || COALESCE(bt.quantity, 0)::text,
         NULL::numeric,
         'Cadastrar fornecedor para a compra não sair como "A definir".'::text
    FROM public.box_types bt
   WHERE bt.active AND bt.supplier_id IS NULL;

  -- j) Solado ativo sem grade de numeração.
  RETURN QUERY
  SELECT 'solado_sem_grade'::text,
         CASE WHEN EXISTS (
           SELECT 1 FROM public.technical_sheets ts
            WHERE ts.primary_sole_id = p.id AND ts.retired_at IS NULL) THEN 'alta' ELSE 'media' END,
         'Solado sem grade de numeração'::text,
         p.name || ' ' || COALESCE(p.color, '') || ' (' || COALESCE(p.sku, '-') || ')',
         'stock_grade sem numerações; entrada e baixa por numeração não funcionam',
         NULL::numeric,
         'Definir a grade (numeração inicial/final) no cadastro do solado.'::text
    FROM public.products p
   WHERE p.active AND p.category = 'Solado'
     AND NOT EXISTS (
       SELECT 1 FROM jsonb_object_keys(
         CASE WHEN jsonb_typeof(p.stock_grade) = 'object' THEN p.stock_grade ELSE '{}'::jsonb END) k
        WHERE left(k, 1) <> '_'
     );

  -- k) Solado ativo sem linha (grupo) ⇒ sem embalagem e sem conjugação.
  RETURN QUERY
  SELECT 'solado_sem_linha'::text, 'media'::text,
         'Solado sem linha de solado'::text,
         p.name || ' ' || COALESCE(p.color, '') || ' (' || COALESCE(p.sku, '-') || ')',
         'Sem grupo: a ficha que usar este solado fica sem embalagem configurada' ||
           CASE WHEN COALESCE(p.unit_price, 0) <= 0 THEN '; preço zerado' ELSE '' END,
         NULL::numeric,
         'Vincular à linha de solado correta.'::text
    FROM public.products p
   WHERE p.active AND p.category = 'Solado' AND p.group_id IS NULL;

  -- l) Ficha ativa sem solado.
  RETURN QUERY
  SELECT 'ficha_sem_solado'::text,
         CASE WHEN EXISTS (
           SELECT 1 FROM public.sale_order_items i
             JOIN public.sale_orders so ON so.id = i.sale_order_id
            WHERE i.reference_id = ts.id AND so.deleted_at IS NULL
              AND so.status IN ('Rascunho', 'Aprovado', 'Em Produção')) THEN 'alta' ELSE 'baixa' END,
         'Ficha ativa sem linha de solado'::text,
         COALESCE(NULLIF(ts.code, ''), ts.name),
         'Sem sole_group_id: não empenha solado nem calcula caixa',
         NULL::numeric,
         'Escolher o solado na ficha técnica.'::text
    FROM public.technical_sheets ts
   WHERE ts.retired_at IS NULL
     AND ts.sole_group_id IS NULL
     AND COALESCE(ts.status_ficha, '') <> 'rascunho';
END;
$function$;

REVOKE ALL ON FUNCTION public.sole_packaging_integrity_report() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sole_packaging_integrity_report() TO authenticated, service_role;

COMMENT ON FUNCTION public.sole_packaging_integrity_report() IS
  'Pendências do setor de solados e embalagem (baixa faltando, OC de PV encerrado, caixa fora de OC, cadastro). Só leitura; nada é corrigido. 20270104050000.';
