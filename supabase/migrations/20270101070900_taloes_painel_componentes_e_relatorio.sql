-- Painel: devolve palmilhaPronto / soladoPronto / cabedal a partir dos
-- lançamentos reais do talão e das OS. Libera remessa das OPs já no
-- sistema (não exige created_at >= cutover). Relatório semanal leve
-- (capacidades + lançamentos da semana). NÃO aplicar antes da aprovação.

CREATE OR REPLACE FUNCTION public.talao_setor_completo(p_lot_id uuid, p_stage text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((
    SELECT COALESCE(SUM(
             CASE
               WHEN pp.lot_size_breakdown IS NOT NULL AND pp.lot_size_breakdown <> '{}'::jsonb
                 THEN (SELECT SUM((e.value)::integer) FROM jsonb_each_text(pp.lot_size_breakdown) e)
               ELSE COALESCE(pp.quantity, 0)
             END
           ), 0) >= l.quantity
      FROM public.order_lots l
      LEFT JOIN public.production_pointings pp
        ON pp.order_lot_id = l.id
       AND public.canonical_stage_name(pp.stage_name) = public.canonical_stage_name(p_stage)
     WHERE l.id = p_lot_id
     GROUP BY l.quantity
  ), false);
$$;
REVOKE ALL ON FUNCTION public.talao_setor_completo(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_setor_completo(uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.talao_cabedal_estado(p_lot_id uuid, p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_os text;
  v_status text;
  v_prestador text;
  v_tem_costura boolean;
BEGIN
  SELECT os.os_number, i.status, os.contractor_name
    INTO v_os, v_status, v_prestador
    FROM public.atelier_talao_os_items i
    JOIN public.atelier_talao_os os ON os.id = i.os_id
   WHERE i.order_lot_id = p_lot_id
     AND i.status IN ('a_enviar', 'enviado', 'retornado')
   ORDER BY i.sent_at DESC NULLS LAST
   LIMIT 1;

  IF v_os IS NOT NULL THEN
    RETURN jsonb_build_object(
      'modo', 'prestador',
      'status', CASE
                  WHEN v_status = 'retornado' THEN 'pronto'
                  WHEN v_status = 'enviado' THEN 'na_rua'
                  ELSE 'aguardando'
                END,
      'prestador', v_prestador,
      'os', v_os
    );
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.order_stages s
     WHERE s.order_id = p_order_id
       AND public.canonical_stage_name(s.stage_name) = 'Costura Cabedal'
  ) INTO v_tem_costura;

  IF v_tem_costura THEN
    RETURN jsonb_build_object(
      'modo', 'prestador',
      'status', CASE WHEN public.talao_setor_completo(p_lot_id, 'Costura Cabedal') THEN 'pronto' ELSE 'aguardando' END,
      'prestador', NULL,
      'os', NULL
    );
  END IF;

  RETURN jsonb_build_object(
    'modo', 'interno',
    'status', CASE WHEN public.talao_setor_completo(p_lot_id, 'Colagem') THEN 'pronto' ELSE 'aguardando' END,
    'prestador', NULL,
    'os', NULL
  );
END;
$$;
REVOKE ALL ON FUNCTION public.talao_cabedal_estado(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talao_cabedal_estado(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_taloes_painel()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH ops AS (
    SELECT o.id, o.order_number, o.color, o.quantity, o.grade, o.status, o.reference_id,
           so.order_number AS pv, so.client_name,
           NULLIF(btrim(so.client_order_number), '') AS pedido_cliente,
           so.billing_week, so.delivery_deadline,
           ts.name AS ref, ms.motor_position, ms.wait_reason,
           NULLIF(btrim(cor.image_url), '') AS color_image,
           COALESCE(
             CASE
               WHEN jsonb_typeof(ts.images) = 'array' AND jsonb_typeof(ts.images->0) = 'string'
                 THEN NULLIF(btrim(ts.images->>0), '')
               WHEN jsonb_typeof(ts.images) = 'array'
                 THEN NULLIF(btrim(ts.images->0->>'url'), '')
               ELSE NULL
             END,
             NULLIF(btrim(ts.image_url), '')
           ) AS sheet_image
      FROM public.orders o
      JOIN public.sale_orders so ON so.id = o.sale_order_id
      LEFT JOIN public.technical_sheets ts ON ts.id = o.reference_id
      LEFT JOIN public.production_motor_state ms ON ms.order_id = o.id
      LEFT JOIN LATERAL (
        SELECT v.image_url
          FROM public.reference_color_variants v
         WHERE v.reference_id = o.reference_id
           AND lower(btrim(v.color)) = lower(btrim(o.color))
         LIMIT 1
      ) cor ON true
     WHERE o.deleted_at IS NULL
       AND o.status NOT IN ('Cancelada', 'Finalizado')
       AND EXISTS (SELECT 1 FROM public.order_lots l WHERE l.order_id = o.id)
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'order_id', ops.id, 'op', ops.order_number, 'pv', ops.pv, 'pedido_cliente', ops.pedido_cliente, 'client', ops.client_name,
    'ref', ops.ref, 'color', ops.color, 'quantity', ops.quantity, 'grade', ops.grade,
    'status', ops.status, 'billing_week', ops.billing_week, 'deadline', ops.delivery_deadline,
    'motor_position', ops.motor_position, 'wait_reason', ops.wait_reason,
    'photo', jsonb_build_object(
      'url', COALESCE(ops.color_image, ops.sheet_image),
      'match', CASE
                 WHEN ops.color_image IS NOT NULL THEN 'exact'
                 WHEN ops.sheet_image IS NOT NULL THEN 'fallback'
                 ELSE 'missing'
               END,
      'source', CASE
                  WHEN ops.color_image IS NOT NULL THEN 'color'
                  WHEN ops.sheet_image IS NOT NULL THEN 'ref'
                  ELSE NULL
                END
    ),
    'stages', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                 'name', os.stage_name, 'order', os.stage_order, 'status', os.status,
                 'processed', COALESCE(os.quantity_processed, 0), 'total', COALESCE(os.quantity_total, 0))
                 ORDER BY os.stage_order), '[]'::jsonb)
               FROM public.order_stages os WHERE os.order_id = ops.id),
    'lots', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'id', l.id, 'n', l.lot_number, 'quantity', l.quantity, 'grade', l.grade,
               'status', l.status, 'sector', l.current_sector,
               'palmilhaPronto', public.talao_setor_completo(l.id, 'Acabamento Palmilha'),
               'soladoPronto', public.talao_setor_completo(l.id, 'Solagem'),
               'cabedal', public.talao_cabedal_estado(l.id, l.order_id),
               'done', (SELECT COALESCE(jsonb_object_agg(z.st, z.d), '{}'::jsonb) FROM (
                          SELECT y.st, jsonb_object_agg(y.k, y.s) AS d FROM (
                            SELECT public.canonical_stage_name(pp.stage_name) AS st, e.key AS k,
                                   SUM((e.value)::integer) AS s
                              FROM public.production_pointings pp
                              CROSS JOIN LATERAL jsonb_each_text(COALESCE(pp.lot_size_breakdown,'{}'::jsonb)) e
                             WHERE pp.order_lot_id = l.id
                             GROUP BY 1, 2) y
                          GROUP BY y.st) z))
               ORDER BY l.lot_number), '[]'::jsonb)
             FROM public.order_lots l WHERE l.order_id = ops.id)
  ) ORDER BY ops.motor_position NULLS LAST, ops.order_number), '[]'::jsonb)
  FROM ops
  WHERE auth.uid() IS NOT NULL OR current_user IN ('postgres', 'service_role');
$$;
REVOKE ALL ON FUNCTION public.get_taloes_painel() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_taloes_painel() TO authenticated, service_role;

-- Remessa: aceita talões existentes com grade (backfill incluído).
-- Não exige OP criada depois do cutover. Não toca atelier_lots / service_orders.
CREATE OR REPLACE FUNCTION public.enviar_os_taloes(
  p_contractor_id uuid,
  p_lot_ids uuid[],
  p_due_back_on date DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_client_request_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_os text;
  v_id uuid;
  v_name text;
  v_lot uuid;
  v_ok int;
BEGIN
  IF p_lot_ids IS NULL OR array_length(p_lot_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Escolha ao menos 1 talão inteiro para a OS.' USING ERRCODE = '22023';
  END IF;
  SELECT c.name INTO v_name FROM public.contractors c WHERE c.id = p_contractor_id;
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Prestador não encontrado.' USING ERRCODE = '22023';
  END IF;

  FOREACH v_lot IN ARRAY p_lot_ids LOOP
    SELECT COUNT(*) INTO v_ok
      FROM public.order_lots l
      JOIN public.orders o ON o.id = l.order_id
     WHERE l.id = v_lot
       AND l.grade IS NOT NULL
       AND l.grade <> '{}'::jsonb
       AND o.deleted_at IS NULL
       AND o.status NOT IN ('Cancelada', 'Finalizado');
    IF v_ok = 0 THEN
      RAISE EXCEPTION 'O talão % não pode ir em OS (talão inválido ou OP encerrada).', v_lot USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.atelier_talao_os_items i
       WHERE i.order_lot_id = v_lot AND i.status IN ('a_enviar', 'enviado')
    ) THEN
      RAISE EXCEPTION 'Há talão que já está em uma OS em aberto.' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  v_os := public.proximo_numero_os_talao();
  INSERT INTO public.atelier_talao_os (os_number, contractor_id, contractor_name, status, sent_at, due_back_on, notes, created_by)
  VALUES (v_os, p_contractor_id, v_name, 'enviada', CURRENT_DATE, p_due_back_on, p_notes, auth.uid())
  RETURNING id INTO v_id;

  INSERT INTO public.atelier_talao_os_items (os_id, order_lot_id, status, sent_at)
  SELECT v_id, x, 'enviado', CURRENT_DATE FROM unnest(p_lot_ids) AS x;

  RETURN jsonb_build_object('success', true, 'os_id', v_id, 'os', v_os, 'taloes', array_length(p_lot_ids, 1));
END;
$$;
REVOKE ALL ON FUNCTION public.enviar_os_taloes(uuid, uuid[], date, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enviar_os_taloes(uuid, uuid[], date, text, uuid) TO authenticated, service_role;

-- Consulta leve: só capacidades e lançamentos da janela (seg–dom).
-- O front monta o relatório com o painel já carregado (sem RPC pesada).
CREATE OR REPLACE FUNCTION public.get_taloes_relatorio_semanal(p_week_start date, p_sector text DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH bounds AS (
    SELECT
      (p_week_start - ((EXTRACT(ISODOW FROM p_week_start)::int) - 1))::date AS week_start,
      (p_week_start - ((EXTRACT(ISODOW FROM p_week_start)::int) - 1) + 6)::date AS week_end
  )
  SELECT CASE
    WHEN auth.uid() IS NULL AND current_user NOT IN ('postgres', 'service_role') THEN '{}'::jsonb
    ELSE jsonb_build_object(
      'week_start', (SELECT week_start FROM bounds),
      'week_end', (SELECT week_end FROM bounds),
      'capacidades', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'setor', s.sector,
          'meta_dia', COALESCE(s.daily_capacity_pairs, 0)
        ) ORDER BY s.sector), '[]'::jsonb)
        FROM public.sector_settings s
      ),
      'pointings', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'stage_name', p.stage_name,
          'quantity', p.quantity,
          'created_at', p.created_at
        ) ORDER BY p.created_at), '[]'::jsonb)
        FROM public.production_pointings p, bounds b
        WHERE (p.created_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN b.week_start AND b.week_end
          AND (
            p_sector IS NULL OR btrim(p_sector) = ''
            OR public.canonical_stage_name(p.stage_name) = public.canonical_stage_name(p_sector)
          )
      )
    )
  END;
$$;
REVOKE ALL ON FUNCTION public.get_taloes_relatorio_semanal(date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_taloes_relatorio_semanal(date, text) TO authenticated, service_role;
