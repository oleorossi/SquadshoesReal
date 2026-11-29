-- Aguardando Cabedal: apontar palmilha/fibra/corte não pede mais o aviso
-- "porta_sequencia" ("Ateliê — aviamento ainda sem recebimento") quando o
-- item do PV ainda tem cabedal complexo no Ateliê.
--
-- Antes só a OP com orders.cabedal_preproduction_at (gerada pelo botão da
-- fase, PV-00250) pulava o aviso. As OPs do PV-00255 nasceram antes da fase
-- (Em Produção, sem a marca) e pediam confirmação em Palmilha · Fibra /
-- Forração. Decisão do Leonardo (29/11/2026): o 255 se comporta igual ao 250.
-- Sem gravar dado: a condição é derivada de atelier_item_block_reason, a
-- mesma fonte da fase na tela (list_sale_order_atelier_production_blocks).
-- Corpo idêntico ao vivo, só com a condição nova no bloco porta_sequencia.

CREATE OR REPLACE FUNCTION public.apontar_producao_setor_impl(p_order_id uuid, p_stage_name text, p_quantity integer, p_operator_employee_id uuid DEFAULT NULL::uuid, p_note text DEFAULT NULL::text, p_finalize boolean DEFAULT false, p_confirmed_warnings text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_stage record;
  v_settings record;
  v_new_processed integer;
  v_stage_processed integer;
  v_finalize_result jsonb := NULL;
  v_warnings jsonb := '[]'::jsonb;
  v_unconfirmed text[] := '{}';
  v_raised text[] := '{}';
  v_prev_delivered integer;
  v_has_reservation boolean;
  v_reopening boolean := false;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Permission denied: usuário não aprovado';
  END IF;

  SELECT id, stage_name, status, quantity_processed, quantity_total
    INTO v_stage
    FROM public.order_stages
   WHERE order_id = p_order_id
     AND public.canonical_stage_name(stage_name) = public.canonical_stage_name(p_stage_name)
   ORDER BY (stage_name = p_stage_name) DESC
   LIMIT 1
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Setor "%" não existe nesta OP.', p_stage_name;
  END IF;

  IF v_stage.status = 'concluido' AND COALESCE(p_quantity, 0) >= 0 THEN
    RAISE EXCEPTION 'Setor "%" já está concluído — apontamento bloqueado (estorno negativo é permitido).', v_stage.stage_name;
  END IF;
  v_reopening := (v_stage.status = 'concluido' AND COALESCE(p_quantity, 0) < 0);

  v_new_processed := COALESCE(v_stage.quantity_processed, 0) + COALESCE(p_quantity, 0);

  IF v_new_processed < 0 THEN
    RAISE EXCEPTION 'Correção inválida: quantidade acumulada ficaria negativa (% pares).', v_new_processed;
  END IF;

  SELECT check_prev_sector_limit, check_material_reserved
    INTO v_settings
    FROM public.sector_settings
   WHERE sector = public.canonical_stage_name(v_stage.stage_name);

  IF COALESCE(p_quantity, 0) > 0 AND COALESCE(v_settings.check_prev_sector_limit, true) THEN
    WITH op_stages AS (
      SELECT public.canonical_stage_name(os.stage_name) AS sector,
             os.quantity_processed, os.quantity_total, os.status
      FROM order_stages os WHERE os.order_id = p_order_id
    ),
    leveled AS (
      SELECT s.*,
             dense_rank() OVER (ORDER BY COALESCE(g.grp_order, ss.flow_order)) AS level
      FROM op_stages s
      JOIN sector_settings ss ON ss.sector = s.sector
      LEFT JOIN (SELECT parallel_group, MIN(flow_order) AS grp_order
                   FROM sector_settings WHERE parallel_group IS NOT NULL GROUP BY 1) g
             ON g.parallel_group = ss.parallel_group
    ),
    me AS (
      SELECT level FROM leveled
      WHERE sector = public.canonical_stage_name(v_stage.stage_name)
      LIMIT 1
    )
    SELECT lo.delivered
      INTO v_prev_delivered
      FROM (
        SELECT l.level,
               MIN(CASE
                     WHEN l.status = 'concluido' AND COALESCE(l.quantity_processed, 0) = 0 THEN NULL
                     WHEN l.status = 'concluido' THEN l.quantity_total
                     ELSE COALESCE(l.quantity_processed, 0)
                   END) AS delivered
          FROM leveled l
         GROUP BY l.level
      ) lo, me
     WHERE lo.level < me.level
       AND lo.delivered IS NOT NULL
     ORDER BY lo.level DESC
     LIMIT 1;

    IF v_prev_delivered IS NOT NULL AND v_new_processed > v_prev_delivered THEN
      v_raised := array_append(v_raised, 'limite_setor_anterior');
      v_warnings := v_warnings || jsonb_build_object(
        'code', 'limite_setor_anterior',
        'message', format('O setor anterior entregou só %s de %s pares — você está apontando %s no acumulado.',
                          v_prev_delivered, v_stage.quantity_total, v_new_processed),
        'delivered', v_prev_delivered);
    END IF;
  END IF;

  IF (COALESCE(p_quantity, 0) > 0 OR v_stage.status = 'pendente')
     AND COALESCE(v_settings.check_material_reserved, true) THEN
    IF lower(trim(COALESCE(v_stage.stage_name, ''))) IN (
         'corte cabedal',
         'corte forração', 'corte forracao',
         'corte fibra',
         'corte palmilha',
         'palmilha · fibra', 'palmilha · forração', 'palmilha · forracao',
         'palmilha - fibra', 'palmilha - forração'
       )
       AND NOT EXISTS (
         SELECT 1 FROM public.production_queue q
          WHERE q.order_id = p_order_id AND q.pinned_position IS NOT NULL
       )
       AND NOT EXISTS (
         SELECT 1 FROM public.orders opre
          WHERE opre.id = p_order_id AND opre.cabedal_preproduction_at IS NOT NULL
       )
       -- Aguardando Cabedal (cabedal complexo ainda no Ateliê): a fase existe
       -- para liberar palmilha/fibra/corte. OP criada antes da fase (sem
       -- cabedal_preproduction_at, ex. PV-00255) se comporta igual à OP de
       -- pré-produção. As travas de Costura/Aviamento e o teto de Colagem em
       -- diante seguem nos seus próprios lugares.
       AND public.atelier_item_block_reason(
             (SELECT o.sale_order_item_id FROM public.orders o WHERE o.id = p_order_id)
           ) IS NULL
       AND public.sale_order_item_factory_gate_block_reason(
             (SELECT o.sale_order_item_id FROM public.orders o WHERE o.id = p_order_id)
           ) IS NOT NULL THEN
      v_raised := array_append(v_raised, 'porta_sequencia');
      v_warnings := v_warnings || jsonb_build_object(
        'code', 'porta_sequencia',
        'message', public.sale_order_item_factory_gate_block_reason(
          (SELECT o.sale_order_item_id FROM public.orders o WHERE o.id = p_order_id)
        ));
    ELSE
      SELECT EXISTS (
        SELECT 1 FROM material_reservations
        WHERE order_id = p_order_id AND status IN ('reserved','consumed','converted')
      ) INTO v_has_reservation;
      IF NOT v_has_reservation THEN
        v_raised := array_append(v_raised, 'material_nao_reservado');
        v_warnings := v_warnings || jsonb_build_object(
          'code', 'material_nao_reservado',
          'message', 'Esta OP não tem reserva ativa de material no estoque.');
      END IF;
    END IF;
  END IF;

  IF v_new_processed > v_stage.quantity_total THEN
    v_raised := array_append(v_raised, 'acima_do_total');
    v_warnings := v_warnings || jsonb_build_object(
      'code', 'acima_do_total',
      'message', format('Apontamento excede o total da OP: %s já apontados + %s agora > %s pares. O estágio será limitado ao total; o ledger guarda o valor real.',
                        v_stage.quantity_processed, p_quantity, v_stage.quantity_total));
  END IF;

  SELECT COALESCE(array_agg(w), '{}') INTO v_unconfirmed
    FROM unnest(v_raised) w
   WHERE NOT (w = ANY (COALESCE(p_confirmed_warnings, '{}')));

  IF array_length(v_unconfirmed, 1) > 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'needs_confirmation', true,
      'warnings', v_warnings,
      'stage_name', v_stage.stage_name,
      'quantity_processed', v_stage.quantity_processed,
      'quantity_total', v_stage.quantity_total
    );
  END IF;

  v_stage_processed := LEAST(v_new_processed, v_stage.quantity_total);

  UPDATE public.order_stages
     SET quantity_processed = v_stage_processed,
         operator_employee_id = COALESCE(p_operator_employee_id, operator_employee_id),
         status = CASE
           WHEN v_reopening AND v_stage_processed < v_stage.quantity_total THEN 'em_andamento'
           WHEN status = 'pendente' THEN 'em_andamento'
           ELSE status END,
         completed_at = CASE WHEN v_reopening AND v_stage_processed < v_stage.quantity_total
                             THEN NULL ELSE completed_at END,
         completed_by = CASE WHEN v_reopening AND v_stage_processed < v_stage.quantity_total
                             THEN NULL ELSE completed_by END,
         started_at = COALESCE(started_at, now()),
         updated_at = now()
   WHERE id = v_stage.id;

  IF COALESCE(p_quantity, 0) <> 0
     OR array_length(v_raised, 1) > 0
     OR (p_finalize AND NULLIF(trim(p_note), '') IS NOT NULL) THEN
    INSERT INTO public.production_pointings
      (order_id, order_stage_id, stage_name, quantity, operator_employee_id, note,
       confirmed_warnings, confirmed_warnings_detail)
    VALUES
      (p_order_id, v_stage.id, v_stage.stage_name, COALESCE(p_quantity, 0),
       p_operator_employee_id, NULLIF(trim(p_note), ''),
       CASE WHEN array_length(v_raised, 1) > 0 THEN v_raised
            WHEN COALESCE(array_length(p_confirmed_warnings, 1), 0) > 0 THEN p_confirmed_warnings
            ELSE NULL END,
       CASE WHEN array_length(v_raised, 1) > 0 THEN v_warnings ELSE NULL END);
  END IF;

  IF p_finalize THEN
    v_finalize_result := public.finalize_production_sector(
      p_order_id, v_stage.stage_name, v_stage_processed, p_operator_employee_id);
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'stage_name', v_stage.stage_name,
    'quantity_processed', v_stage_processed,
    'quantity_total', v_stage.quantity_total,
    'finalized', p_finalize,
    'confirmed_warnings', CASE WHEN array_length(v_raised, 1) > 0 THEN to_jsonb(v_raised) ELSE NULL END,
    'finalize_result', v_finalize_result
  );
END;
$function$;
