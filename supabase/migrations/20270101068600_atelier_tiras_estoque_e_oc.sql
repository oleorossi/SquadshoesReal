-- t190u/t195u: estoque pronto primeiro; falta de TIRAS gera OC AUTOMÁTICA
-- avulsa (uma por fornecedor por pedido), observação 'Pedido de tiras',
-- idempotente (atualiza OC aberta; não duplica no resync).
-- OC-01313/OC-01314 permanecem intactas e contam como cobertura existente.
-- Só o canal strap_demand; não gera OC automática de outros materiais.
-- O clique Gerar OC continua disponível (napa+OS do prestador), no mesmo formato.

-- ── Caminho automático: materialize_strap_purchase_orders no formato novo ──

DO $patch_materialize$
DECLARE
  v_fn text := 'public.materialize_strap_purchase_orders(integer,uuid)';
  v_def text;
  v_old text;
  v_new text;
  v_hits integer;

BEGIN
  IF to_regprocedure(v_fn) IS NULL THEN
    RAISE EXCEPTION 'materialize_strap_purchase_orders ausente';
  END IF;
  v_def := pg_get_functiondef(v_fn::regprocedure);

  -- Idempotente: já no formato novo.
  IF position('atelier_tiras_estoque_e_oc_20270101068600' IN v_def) > 0 THEN
    RETURN;
  END IF;

  -- Remove guarda t190u (bloquear auto OC), se esta função já o tiver.
  IF position('app.allow_strap_auto_purchase' IN v_def) > 0 THEN
    v_old := $old$PERFORM set_config('app.strap_po_engine','1',true);
  -- atelier_tiras_estoque_e_oc_20270101068600
  -- t190u: resync/reconcile NÃO cria OC. Só o clique em Gerar OC cria.
  IF current_setting('app.allow_strap_auto_purchase', true) IS DISTINCT FROM '1' THEN
    RETURN;
  END IF;$old$;
    v_new := $new$PERFORM set_config('app.strap_po_engine','1',true);$new$;
    IF position(v_old IN v_def) > 0 THEN
      v_def := replace(v_def, v_old, v_new);
    END IF;
  END IF;

  v_old := $old$  v_bucket_provisional boolean;$old$;
    v_new := $new$  v_bucket_provisional boolean;
  v_bucket_sale_order_id uuid;
  v_frozen boolean;
  v_leftover boolean;
  -- atelier_tiras_estoque_e_oc_20270101068600
$new$;
    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
    IF coalesce(v_hits, 0) IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'materialize %: âncora inesperada (hits=%)', 'declare', coalesce(v_hits, 0);
    END IF;
    v_def := replace(v_def, v_old, v_new);

  v_old := $old$    SELECT c.supplier_id, c.billing_year, c.billing_month, c.billing_fortnight,
           c.provisional, min(c.needed_at) AS needed_at,$old$;
    v_new := $new$    SELECT c.supplier_id, c.sale_order_id,
           min(c.billing_year) AS billing_year,
           min(c.billing_month) AS billing_month,
           min(c.billing_fortnight) AS billing_fortnight,
           c.provisional, min(c.needed_at) AS needed_at,$new$;
    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
    IF coalesce(v_hits, 0) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'materialize %: âncora inesperada (hits=%)', 'select bucket', coalesce(v_hits, 0);
    END IF;
    v_def := replace(v_def, v_old, v_new);

  v_old := $old$     GROUP BY c.supplier_id, c.billing_year, c.billing_month, c.billing_fortnight, c.provisional
     ORDER BY c.billing_year, c.billing_month, c.billing_fortnight, c.supplier_id NULLS FIRST$old$;
    v_new := $new$     GROUP BY c.supplier_id, c.sale_order_id, c.provisional
     ORDER BY c.sale_order_id NULLS FIRST, c.supplier_id NULLS FIRST$new$;
    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
    IF coalesce(v_hits, 0) IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'materialize %: âncora inesperada (hits=%)', 'group candidate', coalesce(v_hits, 0);
    END IF;
    v_def := replace(v_def, v_old, v_new);

  v_old := $old$     GROUP BY c.supplier_id, c.billing_year, c.billing_month,
       c.billing_fortnight, c.provisional;$old$;
    v_new := $new$     GROUP BY c.supplier_id, c.sale_order_id, c.provisional;$new$;
    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
    IF coalesce(v_hits, 0) IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'materialize %: âncora inesperada (hits=%)', 'group relock', coalesce(v_hits, 0);
    END IF;
    v_def := replace(v_def, v_old, v_new);

  v_old := $old$    v_bucket_supplier_id:=v_group.supplier_id;
    v_bucket_year:=v_group.billing_year;
    v_bucket_month:=v_group.billing_month;
    v_bucket_fortnight:=v_group.billing_fortnight;
    v_bucket_provisional:=v_group.provisional;$old$;
    v_new := $new$    v_bucket_supplier_id:=v_group.supplier_id;
    v_bucket_sale_order_id:=v_group.sale_order_id;
    v_bucket_year:=v_group.billing_year;
    v_bucket_month:=v_group.billing_month;
    v_bucket_fortnight:=v_group.billing_fortnight;
    v_bucket_provisional:=v_group.provisional;$new$;
    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
    IF coalesce(v_hits, 0) IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'materialize %: âncora inesperada (hits=%)', 'bucket assign', coalesce(v_hits, 0);
    END IF;
    v_def := replace(v_def, v_old, v_new);

  v_old := $old$      'strap-po:%s:%s:%s:%s:%s', coalesce(v_bucket_supplier_id::text,'provisional'),
      v_bucket_year, v_bucket_month, v_bucket_fortnight,
      v_bucket_provisional), 0));$old$;
    v_new := $new$      'strap-po-pv:%s:%s:%s', coalesce(v_bucket_supplier_id::text,'provisional'),
      coalesce(v_bucket_sale_order_id::text,'sem-pv'),
      v_bucket_provisional), 0));$new$;
    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
    IF coalesce(v_hits, 0) IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'materialize %: âncora inesperada (hits=%)', 'lock key', coalesce(v_hits, 0);
    END IF;
    v_def := replace(v_def, v_old, v_new);

  v_old := $old$       AND c.supplier_id IS NOT DISTINCT FROM v_bucket_supplier_id
       AND c.billing_year = v_bucket_year
       AND c.billing_month = v_bucket_month
       AND c.billing_fortnight = v_bucket_fortnight
       AND c.provisional = v_bucket_provisional$old$;
    v_new := $new$       AND c.supplier_id IS NOT DISTINCT FROM v_bucket_supplier_id
       AND c.sale_order_id IS NOT DISTINCT FROM v_bucket_sale_order_id
       AND c.provisional = v_bucket_provisional$new$;
    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
    IF coalesce(v_hits, 0) IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'materialize %: âncora inesperada (hits=%)', 'relock filters', coalesce(v_hits, 0);
    END IF;
    v_def := replace(v_def, v_old, v_new);

  -- Loop de itens: mesmo recorte por PV, não por quinzena.
  v_old := $old$         AND c.supplier_id IS NOT DISTINCT FROM v_group.supplier_id
         AND c.billing_year = v_group.billing_year
         AND c.billing_month = v_group.billing_month
         AND c.billing_fortnight = v_group.billing_fortnight
         AND c.provisional = v_group.provisional$old$;
    v_new := $new$         AND c.supplier_id IS NOT DISTINCT FROM v_group.supplier_id
         AND c.sale_order_id IS NOT DISTINCT FROM v_group.sale_order_id
         AND c.provisional = v_group.provisional$new$;
    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
    -- Live tem o recorte da quinzena em dois pontos (itens e contribuições).
    IF coalesce(v_hits, 0) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'materialize %: âncora inesperada (hits=%)', 'item filters', coalesce(v_hits, 0);
    END IF;
    v_def := replace(v_def, v_old, v_new);

  v_old := $old$    SELECT * INTO v_po FROM public.purchase_orders po
     WHERE po.source_type = 'strap_demand'
       AND po.supplier_id IS NOT DISTINCT FROM v_group.supplier_id
       AND po.billing_year = v_group.billing_year
       AND po.billing_month = v_group.billing_month
       AND po.billing_fortnight = v_group.billing_fortnight
       AND po.provisional = v_group.provisional
       AND po.status IN ('draft','pending','Pendente')
       AND po.snapshot_locked_at IS NULL
     ORDER BY po.created_at, po.id FOR UPDATE LIMIT 1;
    IF v_po.id IS NOT NULL THEN
      v_before:=public.build_strap_purchase_order_commercial_snapshot(v_po.id);
    END IF;

    IF v_po.id IS NULL THEN$old$;
    v_new := $new$    -- t195u: uma OC por fornecedor por pedido. Reusa OC strap_demand aberta
    -- já ligada ao PV (inclui OC-01313/01314). Nunca toca outro source_type.
    SELECT * INTO v_po FROM public.purchase_orders po
     WHERE po.source_type = 'strap_demand'
       AND po.supplier_id IS NOT DISTINCT FROM v_group.supplier_id
       AND po.provisional = v_group.provisional
       AND po.status IN ('draft','pending','Pendente','approved')
       AND po.snapshot_locked_at IS NULL
       AND (
         po.idempotency_key = format(
           'strap-po-pv:%s:%s:%s',
           coalesce(v_group.supplier_id::text,'provisional'),
           coalesce(v_group.sale_order_id::text,'sem-pv'),
           v_group.provisional
         )
         OR (
           v_group.sale_order_id IS NOT NULL
           AND po.linked_sale_order_ids @> ARRAY[v_group.sale_order_id]
         )
       )
     ORDER BY
       CASE WHEN po.order_number IN ('OC-01313','OC-01314') THEN 0 ELSE 1 END,
       po.created_at, po.id
     FOR UPDATE LIMIT 1;
    IF v_po.id IS NOT NULL THEN
      v_before:=public.build_strap_purchase_order_commercial_snapshot(v_po.id);
    END IF;

    v_frozen := v_po.order_number IN ('OC-01313','OC-01314');
    v_leftover := false;
    IF v_frozen THEN
      -- Produtos do bucket que a OC congelada ainda não cobre.
      SELECT EXISTS (
        SELECT 1
          FROM public.purchase_demand_contributions c
         WHERE c.status IN ('proposed','awaiting_approval')
           AND c.supplier_id IS NOT DISTINCT FROM v_group.supplier_id
           AND c.sale_order_id IS NOT DISTINCT FROM v_group.sale_order_id
           AND c.provisional = v_group.provisional
           AND NOT EXISTS (
             SELECT 1 FROM public.purchase_order_items i
              WHERE i.purchase_order_id = v_po.id
                AND i.product_id = c.purchase_product_id
                AND greatest(i.quantity - coalesce(i.received_quantity, 0), 0) > 0
           )
      ) INTO v_leftover;
      IF NOT v_leftover THEN
        -- Cobertura existente (OC-01313/01314). Não altera cabeçalho nem itens.
        purchase_order_id := v_po.id;
        SELECT count(*)::integer INTO contribution_count
          FROM public.purchase_demand_contributions c
         WHERE c.purchase_order_id = v_po.id;
        RETURN NEXT;
        CONTINUE;
      END IF;
      -- Sobra de produto não coberto: procura/cria outra OC, sem mexer na congelada.
      SELECT * INTO v_po FROM public.purchase_orders po
       WHERE po.source_type = 'strap_demand'
         AND po.supplier_id IS NOT DISTINCT FROM v_group.supplier_id
         AND po.provisional = v_group.provisional
         AND po.status IN ('draft','pending','Pendente','approved')
         AND po.snapshot_locked_at IS NULL
         AND po.order_number NOT IN ('OC-01313','OC-01314')
         AND (
           po.idempotency_key = format(
             'strap-po-pv:%s:%s:%s',
             coalesce(v_group.supplier_id::text,'provisional'),
             coalesce(v_group.sale_order_id::text,'sem-pv'),
             v_group.provisional
           )
           OR (
             v_group.sale_order_id IS NOT NULL
             AND po.linked_sale_order_ids @> ARRAY[v_group.sale_order_id]
           )
         )
       ORDER BY po.created_at, po.id
       FOR UPDATE LIMIT 1;
      IF NOT FOUND THEN
        v_po := NULL::public.purchase_orders;
      END IF;
      v_frozen := false;
      v_before := CASE WHEN v_po.id IS NOT NULL
        THEN public.build_strap_purchase_order_commercial_snapshot(v_po.id)
        ELSE NULL END;
    END IF;

    IF v_po.id IS NULL THEN$new$;
    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
    IF coalesce(v_hits, 0) IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'materialize %: âncora inesperada (hits=%)', 'lookup + freeze', coalesce(v_hits, 0);
    END IF;
    v_def := replace(v_def, v_old, v_new);

  v_old := $old$        CASE WHEN v_group.provisional THEN 'draft' ELSE 'pending' END,
        'pendente_aprovacao', v_group.supplier_id,
        coalesce(v_supplier_name, 'OC Provisoria - Sem fornecedor'), 0,
        CASE WHEN v_group.provisional THEN 'OC Provisoria - Sem fornecedor; aprovacao bloqueada.'
             ELSE 'Demanda automatica de tiras/napa; cobertura pre-netted.' END,
        true, 'strap_demand', v_group.billing_year, v_group.billing_month,
        v_group.billing_fortnight, v_group.provisional, v_group.payment_terms_label,
        v_group.payment_terms,
        v_group.needed_at, NULL,
        format('strap-po:%s:%s:%s:%s:%s', coalesce(v_group.supplier_id::text,'provisional'),
          v_group.billing_year, v_group.billing_month, v_group.billing_fortnight,
          v_group.provisional)$old$;
    v_new := $new$        CASE WHEN v_group.provisional THEN 'draft' ELSE 'approved' END,
        CASE WHEN v_group.provisional THEN 'pendente_aprovacao' ELSE 'dispensado' END,
        v_group.supplier_id,
        coalesce(v_supplier_name, 'OC Provisoria - Sem fornecedor'), 0,
        CASE WHEN v_group.provisional THEN 'Pedido de tiras. OC Provisoria - Sem fornecedor; aprovacao bloqueada.'
             ELSE 'Pedido de tiras. Demanda automática; cobertura após estoque pronto e produção interna.' END,
        true, 'strap_demand', v_group.billing_year, v_group.billing_month,
        v_group.billing_fortnight, v_group.provisional, v_group.payment_terms_label,
        v_group.payment_terms,
        v_group.needed_at, NULL,
        format('strap-po-pv:%s:%s:%s', coalesce(v_group.supplier_id::text,'provisional'),
          coalesce(v_group.sale_order_id::text,'sem-pv'),
          v_group.provisional)$new$;
    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
    IF coalesce(v_hits, 0) IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'materialize %: âncora inesperada (hits=%)', 'insert status notes key', coalesce(v_hits, 0);
    END IF;
    v_def := replace(v_def, v_old, v_new);

  EXECUTE v_def;
END;
$patch_materialize$;

COMMENT ON FUNCTION public.materialize_strap_purchase_orders(integer, uuid) IS
  't195u: materializa contribuições de TIRA (só source_type=strap_demand) em OC automática avulsa, uma por fornecedor por pedido, observação Pedido de tiras, status approved/dispensado (sem clique de aprovação; não há alçada cadastrada). Idempotente: atualiza a OC aberta. OC-01313/OC-01314 não são alteradas e valem como cobertura. Não gera OC de outros materiais.';

-- ── Gerar OC (clique): OC SEPARADA, observação 'Pedido de tiras' ─────────────
-- Reserva estoque pronto do canônico primeiro; a OC cobre só o restante.
-- source_type manual_avulsa + execute_purchase_order_command('create') = OC
-- nova, não um item na OC de compra de materiais do pedido.

DO $patch_generate$
DECLARE
  v_fn text;
  v_def text;
  v_old text;
  v_new text;
  v_hits integer;
BEGIN
  -- purchase_and_service (botão Gerar OC)
  v_fn := 'public.generate_atelier_strap_purchase_and_service(uuid,uuid,numeric,uuid,uuid,numeric)';
  IF to_regprocedure(v_fn) IS NULL THEN
    RAISE EXCEPTION 'generate_atelier_strap_purchase_and_service ausente';
  END IF;
  v_def := pg_get_functiondef(v_fn::regprocedure);
  IF position('atelier_tiras_estoque_e_oc_20270101068600' IN v_def) = 0 THEN
    v_old := $old$  v_job_id uuid := gen_random_uuid();$old$;
    v_new := $new$  v_job_id uuid := gen_random_uuid();
  v_color_id uuid;
  v_allocated jsonb;
  -- atelier_tiras_estoque_e_oc_20270101068600$new$;
    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
    IF v_hits IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'generate: âncora v_job_id inesperada (hits=%)', coalesce(v_hits, 0);
    END IF;
    v_def := replace(v_def, v_old, v_new);

    v_old := $old$  IF coalesce(p_strap_m, 0) <= 0 THEN
    RAISE EXCEPTION 'Informe os metros de tira a encomendar';
  END IF;$old$;
    IF position(v_old IN v_def) = 0 THEN
      v_old := $old$  IF coalesce(p_strap_m, 0) <= 0 THEN
    RAISE EXCEPTION 'Informe os metros de tira a produzir';
  END IF;$old$;
    END IF;
    v_new := $new$  -- t190u: p_strap_m=0 só reserva estoque pronto; OC só se houver restante.
  IF coalesce(p_strap_m, 0) < 0 THEN
    RAISE EXCEPTION 'Metros de tira inválidos';
  END IF;$new$;
    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
    IF v_hits IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'generate: âncora p_strap_m inesperada (hits=%)', coalesce(v_hits, 0);
    END IF;
    v_def := replace(v_def, v_old, v_new);

    v_old := $old$  PERFORM private._assert_atelier_strap_is_artisanal(v_group);$old$;
    v_new := $new$  PERFORM private._assert_atelier_strap_is_artisanal(v_group);
  -- atelier_tiras_estoque_e_oc_20270101068600
  v_color_id := public.resolve_strap_canonical_color_id(v_strap.color);
  v_allocated := private.allocate_atelier_finished_strap_stock(v_group.id, v_color_id, NULL);
  IF coalesce(p_strap_m, 0) <= 0 THEN
    RETURN jsonb_build_object(
      'ok', true,
      'purchase_order_created', false,
      'purchase_order_id', NULL,
      'allocated_stock', v_allocated,
      'reason', 'somente_reserva_estoque'
    );
  END IF;$new$;
    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
    IF v_hits IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'generate: âncora assert inesperada (hits=%)', coalesce(v_hits, 0);
    END IF;
    v_def := replace(v_def, v_old, v_new);

    v_old := $old$'source_type', 'manual',$old$;
    v_new := $new$'source_type', 'manual_avulsa',$new$;
    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
    IF v_hits IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'generate: âncora source_type inesperada (hits=%)', coalesce(v_hits, 0);
    END IF;
    v_def := replace(v_def, v_old, v_new);

    v_old := $old$'notes', 'Napa para produzir ' ||$old$;
    v_new := $new$'notes', 'Pedido de tiras. Napa para produzir ' ||$new$;
    IF position(v_old IN v_def) = 0 THEN
      v_old := $old$'notes', 'Napa para ' ||$old$;
      v_new := $new$'notes', 'Pedido de tiras. Napa para ' ||$new$;
    END IF;
    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
    IF v_hits IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'generate: âncora notes inesperada (hits=%)', coalesce(v_hits, 0);
    END IF;
    v_def := replace(v_def, v_old, v_new);

    EXECUTE v_def;
  END IF;

  -- napa_purchase (mesmo texto de observação, se ainda for chamada)
  v_fn := 'public.generate_atelier_strap_napa_purchase(uuid,uuid,numeric,uuid)';
  IF to_regprocedure(v_fn) IS NOT NULL THEN
    v_def := pg_get_functiondef(v_fn::regprocedure);
    IF position('Pedido de tiras' IN v_def) = 0 THEN
      v_old := $old$'notes', 'Napa para produzir ' ||$old$;
      v_new := $new$'notes', 'Pedido de tiras. Napa para produzir ' ||$new$;
      IF position(v_old IN v_def) = 0 THEN
        v_old := $old$'notes', 'Napa para ' ||$old$;
        v_new := $new$'notes', 'Pedido de tiras. Napa para ' ||$new$;
      END IF;
      v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / nullif(length(v_old), 0);
      IF v_hits IS DISTINCT FROM 1 THEN
        RAISE EXCEPTION 'napa_purchase: âncora notes inesperada (hits=%)', coalesce(v_hits, 0);
      END IF;
      v_def := replace(v_def, v_old, v_new);

      v_old := $old$'source_type', 'manual',$old$;
      v_new := $new$'source_type', 'manual_avulsa',$new$;
      IF position(v_old IN v_def) > 0 THEN
        v_def := replace(v_def, v_old, v_new);
      END IF;
      EXECUTE v_def;
    END IF;
  END IF;
END;
$patch_generate$;

COMMENT ON FUNCTION public.generate_atelier_strap_purchase_and_service(uuid, uuid, numeric, uuid, uuid, numeric) IS
  'Clique Gerar OC: reserva tira pronta do canônico e cria OC SEPARADA (manual_avulsa) com observação Pedido de tiras, só para o restante. Não é o caminho automático de materialize.';
