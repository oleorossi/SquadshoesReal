-- t190u: (b) Gerar OC cria OC avulsa com observação 'Pedido de tiras';
-- (c) resync/materialize_strap_purchase_orders NÃO cria OC sem clique.

-- ── Bloqueio do caminho automático (resync → materialize) ───────────────────
-- O caminho que gerou OC-01313/OC-01314 (source_type=strap_demand, notas
-- "Demanda automatica de tiras/napa; cobertura pre-netted.") passa por
-- materialize_strap_purchase_orders. Sem app.allow_strap_auto_purchase=1,
-- a função retorna imediatamente e não insere purchase_orders.
-- Gerar OC NÃO usa esta função: cria a OC via execute_purchase_order_command.

DO $block_auto_oc$
DECLARE
  v_fn text := 'public.materialize_strap_purchase_orders(integer,uuid)';
  v_def text;
  v_anchor text := $a$PERFORM set_config('app.strap_po_engine','1',true);$a$;
  v_guard text := $g$PERFORM set_config('app.strap_po_engine','1',true);
  -- atelier_tiras_estoque_e_oc_20270101068600
  -- t190u: resync/reconcile NÃO cria OC. Só o clique em Gerar OC cria.
  IF current_setting('app.allow_strap_auto_purchase', true) IS DISTINCT FROM '1' THEN
    RETURN;
  END IF;$g$;
  v_hits integer;
BEGIN
  IF to_regprocedure(v_fn) IS NULL THEN
    RAISE EXCEPTION 'materialize_strap_purchase_orders ausente';
  END IF;
  v_def := pg_get_functiondef(v_fn::regprocedure);
  IF position('app.allow_strap_auto_purchase' IN v_def) > 0 THEN
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_anchor, ''))) / nullif(length(v_anchor), 0);
  IF v_hits IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'materialize_strap_purchase_orders: âncora inesperada (hits=%)', coalesce(v_hits, 0);
  END IF;
  EXECUTE replace(v_def, v_anchor, v_guard);
END;
$block_auto_oc$;

COMMENT ON FUNCTION public.materialize_strap_purchase_orders(integer, uuid) IS
  'Materializa contribuições de tira em OC. Bloqueado por padrão (t190u): só roda com app.allow_strap_auto_purchase=1. A OC de tira do Ateliê nasce no clique Gerar OC.';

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
