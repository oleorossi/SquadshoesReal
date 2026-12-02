-- ════════════════════════════════════════════════════════════════════════════
-- OS do Ateliê e contas a pagar (teste E2E de 01/12, aprovado pelo Leonardo).
-- Só funções e uma sequência nova; nenhum dado existente é alterado.
--
-- 1) Origem do preço: R$/par digitado diferente do sugerido grava 'digitado'
--    (antes gravava 'ficha' mesmo quando o valor foi mudado na tela).
-- 2) Linha da OS presa em "Pendente": a linha só virava "Entregue" se o JOB
--    inteiro não tivesse defeito pendente; o defeito de OUTRO prestador
--    (MARCO) segurava a linha da PATRÍCIA e do Silvio. Agora o defeito
--    pendente é contado só na parte (prestador) daquela linha.
-- 3) Retrabalho contado duas vezes: o par com defeito já entra no "entregue"
--    na primeira conferência; a volta do retrabalho não soma de novo
--    (MARCO aparecia com 7 entregues de 6).
-- 4) Vencimento do título: segue o período de pagamento do prestador, igual ao
--    Fechamento (FP): fim do período (semanal/quinzenal/mensal) + prazo em
--    dias. Antes era sempre "data da conferência + dias".
-- 5) Título com prestador: contractor_id e o fornecedor financeiro
--    (contractors.financial_supplier_id) passam a ser gravados no título.
-- 6) Número do recibo (REC-) tem sequência própria e não consome mais a
--    numeração das OS (so_number_seq).
-- ════════════════════════════════════════════════════════════════════════════

-- ─── Helpers ────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.contractor_payable_due_date(p_contractor_id uuid, p_base date)
RETURNS date
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN c.id IS NULL THEN COALESCE(p_base, CURRENT_DATE) + 30
    WHEN c.payment_period IN ('semanal', 'quinzenal', 'mensal') THEN
      (SELECT per.period_end
         FROM public.contractor_settlement_period(c.payment_period, COALESCE(p_base, CURRENT_DATE)) per)
      + LEAST(GREATEST(COALESCE(c.payment_days, 0), 0), 120)
    ELSE COALESCE(p_base, CURRENT_DATE) + COALESCE(c.payment_days, 30)
  END
  FROM (SELECT 1) one
  LEFT JOIN public.contractors c ON c.id = p_contractor_id;
$function$;

REVOKE ALL ON FUNCTION public.contractor_payable_due_date(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contractor_payable_due_date(uuid, date) TO authenticated, service_role;

COMMENT ON FUNCTION public.contractor_payable_due_date(uuid, date) IS
  'Vencimento do título do prestador: fim do período de pagamento (semanal/quinzenal/mensal) + prazo em dias (máx. 120), como no Fechamento.';

CREATE OR REPLACE FUNCTION public.atelier_pending_defect_part(p_job_id uuid, p_part_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN p_part_id IS NULL THEN public.atelier_pending_defect(p_job_id) ELSE
    GREATEST(0, COALESCE((
             SELECT SUM(r.qty_defect)::int
               FROM public.atelier_job_receipts r
              WHERE r.job_id = p_job_id AND r.part_id = p_part_id AND r.reversed_at IS NULL
           ), 0)
           - COALESCE((
             SELECT SUM(d.pairs)::int
               FROM public.atelier_defect_resolutions d
               JOIN public.atelier_job_receipts r ON r.id = d.receipt_id
              WHERE r.job_id = p_job_id AND r.part_id = p_part_id
                AND r.reversed_at IS NULL
                AND d.kind = 'scrap'
           ), 0)
           - COALESCE((
             SELECT SUM(r.pairs)::int
               FROM public.atelier_job_receipts r
              WHERE r.job_id = p_job_id AND r.part_id = p_part_id
                AND r.reversed_at IS NULL
                AND r.rework_resolution_id IS NOT NULL
           ), 0))::int
  END;
$function$;

REVOKE ALL ON FUNCTION public.atelier_pending_defect_part(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atelier_pending_defect_part(uuid, uuid) TO authenticated, service_role;

-- ─── 6. Sequência própria do recibo ─────────────────────────────────────────
CREATE SEQUENCE IF NOT EXISTS public.service_order_receipt_number_seq;
DO $seq$
DECLARE
  v_max bigint;
BEGIN
  SELECT MAX(NULLIF(substring(receipt_number FROM '(\d+)$'), '')::bigint)
    INTO v_max
    FROM public.service_orders
   WHERE receipt_number LIKE 'REC-%';
  IF COALESCE(v_max, 0) > 0 THEN
    PERFORM setval('public.service_order_receipt_number_seq', v_max, true);
  END IF;
END
$seq$;
GRANT USAGE, SELECT ON SEQUENCE public.service_order_receipt_number_seq TO authenticated, service_role;


CREATE OR REPLACE FUNCTION public.generate_receipt_number()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF (NEW.status = 'Concluído' AND (OLD.status IS NULL OR OLD.status <> 'Concluído')) THEN
    IF NEW.receipt_number IS NULL OR NEW.receipt_number = '' THEN
      NEW.receipt_number := 'REC-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.service_order_receipt_number_seq')::text, 5, '0');
      NEW.receipt_generated_at := now();
    END IF;
  END IF;
  RETURN NEW;
END;
$function$
;

-- ─── 1. Origem do preço (envio dividido) ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.atelier_send_split(p_job_id uuid, p_parts jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_job public.cabedal_prep_jobs%ROWTYPE;
  v_remaining jsonb;
  v_elem jsonb;
  v_mode text;
  v_contractor uuid;
  v_grade jsonb;
  v_key text;
  v_qty int;
  v_pairs int;
  v_used jsonb := '{}'::jsonb;
  v_have int;
  v_price numeric;
  v_suggested numeric;
  v_source text;
  v_save boolean;
  v_part uuid;
  v_os uuid;
  v_os_number text;
  v_orders uuid[];
  v_label text;
  v_sector text;
  v_lot text;
  v_order text;
  v_capacity int;
  v_offset int;
  v_days int;
  v_due date;
  v_os_ids uuid[] := ARRAY[]::uuid[];
  v_alloc int;
  v_any_contractor boolean := false;
  v_edited boolean;
BEGIN
  PERFORM set_config('app.atelier_send_os', '1', true);
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Usuário não aprovado' USING ERRCODE = '42501';
  END IF;
  IF p_parts IS NULL OR jsonb_typeof(p_parts) <> 'array' OR jsonb_array_length(p_parts) = 0 THEN
    RAISE EXCEPTION 'Inclua ao menos uma parte' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_job FROM public.cabedal_prep_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Job Ateliê não encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_job.pipeline_status NOT IN ('cut', 'partially_sent') THEN
    RAISE EXCEPTION 'O envio dividido sai de um job cortado, com ou sem saldo' USING ERRCODE = '22023';
  END IF;
  IF v_job.sale_order_id IS NULL THEN
    RAISE EXCEPTION 'A OS do Ateliê precisa do PV do job.' USING ERRCODE = '22023';
  END IF;
  IF v_job.lot_id IS NOT NULL AND NOT public.atelier_kit_allows_send(v_job.lot_id) THEN
    RAISE EXCEPTION '%', public.atelier_kit_send_block_message(v_job.lot_id) USING ERRCODE = '22023';
  END IF;

  v_remaining := public.atelier_job_remaining_grade(p_job_id);

  -- Validação por tamanho contra o saldo, e gravação das partes.
  CREATE TEMP TABLE IF NOT EXISTS atelier_split_buffer (
    mode text, contractor_id uuid, grade jsonb, pairs int, unit_price numeric,
    suggested numeric, source text, save_rate boolean, part_id uuid
  ) ON COMMIT DROP;
  DELETE FROM atelier_split_buffer WHERE TRUE;

  FOR v_elem IN SELECT value FROM jsonb_array_elements(p_parts) LOOP
    v_mode := COALESCE(v_elem ->> 'mode', 'contractor');
    IF v_mode NOT IN ('contractor', 'internal') THEN
      RAISE EXCEPTION 'Parte inválida' USING ERRCODE = '22023';
    END IF;
    v_contractor := NULLIF(v_elem ->> 'contractor_id', '')::uuid;
    v_grade := COALESCE(v_elem -> 'grade', '{}'::jsonb);
    v_pairs := 0;
    FOR v_key, v_qty IN
      SELECT g.key, trunc(COALESCE(NULLIF(g.value, '')::numeric, 0))::int
        FROM jsonb_each_text(v_grade) g
    LOOP
      IF v_qty < 0 THEN
        RAISE EXCEPTION 'A grade só aceita pares inteiros, sem fração e sem negativo' USING ERRCODE = '22023';
      END IF;
      IF (v_elem -> 'grade' ->> v_key)::numeric <> trunc((v_elem -> 'grade' ->> v_key)::numeric) THEN
        RAISE EXCEPTION 'A grade só aceita pares inteiros, sem fração e sem negativo' USING ERRCODE = '22023';
      END IF;
      v_have := COALESCE((v_used ->> v_key)::int, 0) + v_qty;
      IF v_have > COALESCE((v_remaining ->> v_key)::int, 0) THEN
        RAISE EXCEPTION 'O tamanho % passa do saldo: % de %', v_key, v_have, COALESCE((v_remaining ->> v_key)::int, 0)
          USING ERRCODE = '22023';
      END IF;
      v_used := jsonb_set(v_used, ARRAY[v_key], to_jsonb(v_have), true);
      v_pairs := v_pairs + v_qty;
    END LOOP;
    IF v_pairs <= 0 THEN
      CONTINUE;
    END IF;
    v_price := NULL;
    v_suggested := NULL;
    v_source := NULL;
    v_save := COALESCE((v_elem ->> 'save_reference_rate')::boolean, false);
    IF v_mode = 'contractor' THEN
      IF v_contractor IS NULL THEN
        RAISE EXCEPTION 'Escolha o prestador' USING ERRCODE = '22023';
      END IF;
      IF NOT public.atelier_contractor_can_take(v_contractor, v_job.sector) THEN
        RAISE EXCEPTION 'Este prestador não atende este setor' USING ERRCODE = '22023';
      END IF;
      SELECT s.price, s.source INTO v_suggested, v_source
        FROM public.atelier_suggested_pair_price(v_contractor, v_job.sector, v_job.technical_sheet_id, CURRENT_DATE) s
       LIMIT 1;
      v_price := round(COALESCE((v_elem ->> 'unit_price')::numeric, v_suggested), 2);
      IF v_price IS NULL OR v_price <= 0 THEN
        RAISE EXCEPTION 'Informe o R$/par deste prestador' USING ERRCODE = '22023';
      END IF;
      v_edited := v_suggested IS NULL OR round(v_suggested, 2) IS DISTINCT FROM v_price;
      IF (v_edited OR v_save) AND NOT public.user_has_any_role(ARRAY['admin', 'gerente']) THEN
        RAISE EXCEPTION 'Só admin ou gerência altera o R$/par' USING ERRCODE = '42501';
      END IF;
      v_any_contractor := true;
    ELSE
      v_contractor := NULL;
      v_save := false;
    END IF;
    INSERT INTO atelier_split_buffer (mode, contractor_id, grade, pairs, unit_price, suggested, source, save_rate)
    VALUES (v_mode, v_contractor, v_grade, v_pairs, v_price, v_suggested, v_source, v_save);
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM atelier_split_buffer) THEN
    RAISE EXCEPTION 'Informe ao menos 1 par' USING ERRCODE = '22023';
  END IF;

  SELECT so.order_number INTO v_order FROM public.sale_orders so WHERE so.id = v_job.sale_order_id;
  SELECT l.lot_number INTO v_lot FROM public.atelier_lots l WHERE l.id = v_job.lot_id;
  v_sector := public.atelier_rate_sector(v_job.sector);
  v_label := CASE v_sector
    WHEN 'costura' THEN 'Costura de cabedal'
    WHEN 'mesa' THEN 'Aviamento'
    ELSE COALESCE(v_sector, v_job.sector)
  END;
  SELECT CASE WHEN v_job.sector = 'aviamento' THEN s.aviamento_offset_days ELSE s.costura_offset_days END
    INTO v_offset FROM public.atelier_settings s WHERE s.id = 1;
  v_offset := GREATEST(0, COALESCE(v_offset, 5));

  FOR v_contractor IN
    SELECT DISTINCT contractor_id FROM atelier_split_buffer WHERE mode = 'contractor'
  LOOP
    v_orders := ARRAY[v_job.sale_order_id];
    INSERT INTO public.service_orders (
      contractor_id, status, service_date, description, notes,
      dispatch_tracked, quantity, unit_price, total_value,
      service_order_domain, material_requirements, is_avulsa,
      sale_order_id, source_sale_order_id,
      linked_sale_order_ids, selected_sale_order_item_ids
    ) VALUES (
      v_contractor, 'Em Andamento', CURRENT_DATE, 'Remessa do Ateliê',
      'Uma OS para o prestador neste envio dividido.',
      true, 0, 0, 0, 'generic', '{}'::jsonb, false,
      v_job.sale_order_id, v_job.sale_order_id, v_orders,
      CASE WHEN v_job.sale_order_item_id IS NULL THEN NULL ELSE ARRAY[v_job.sale_order_item_id] END
    )
    RETURNING id, order_number INTO v_os, v_os_number;
    v_os_ids := v_os_ids || v_os;

    FOR v_elem IN
      SELECT row_to_json(b)::jsonb FROM atelier_split_buffer b WHERE b.contractor_id = v_contractor
    LOOP
      v_grade := v_elem -> 'grade';
      v_pairs := (v_elem ->> 'pairs')::int;
      v_price := (v_elem ->> 'unit_price')::numeric;
      v_suggested := NULLIF(v_elem ->> 'suggested', '')::numeric;
      v_source := v_elem ->> 'source';
      v_save := COALESCE((v_elem ->> 'save_rate')::boolean, false);
      SELECT c.capacity_pairs_per_day INTO v_capacity
        FROM public.contractor_model_capacities c
       WHERE c.contractor_id = v_contractor
         AND c.technical_sheet_id = v_job.technical_sheet_id
         AND c.sector = v_job.sector
       LIMIT 1;
      v_days := CASE WHEN v_capacity IS NOT NULL AND v_capacity > 0
        THEN CEIL(v_pairs::numeric / v_capacity)::int ELSE v_offset END;
      v_due := public.add_business_days(CURRENT_DATE, v_days);

      INSERT INTO public.atelier_job_parts (
        job_id, execution_mode, contractor_id, pairs, grade, service_order_id,
        unit_price, suggested_unit_price, price_source, return_on,
        pipeline_status, sent_at, created_by
      ) VALUES (
        p_job_id, 'contractor', v_contractor, v_pairs, v_grade, v_os,
        v_price, v_suggested,
        CASE WHEN v_suggested IS NULL OR round(v_suggested, 2) IS DISTINCT FROM round(v_price, 2)
             THEN 'digitado' ELSE COALESCE(v_source, 'digitado') END,
        v_due,
        'sent_to_contractor', now(), auth.uid()
      ) RETURNING id INTO v_part;

      INSERT INTO public.service_order_items (
        service_order_id, atelier_job_id, atelier_part_id, source_item_key,
        material_name, description, sale_order_id, color,
        target_sector, sector, quantity, unit, unit_price, total_value,
        line_status, sent_at
      ) VALUES (
        v_os, p_job_id, v_part, 'atelier-part:' || v_part::text,
        COALESCE(NULLIF(btrim(v_job.reference_code), ''), 'Ateliê'),
        trim(both ' · ' FROM concat_ws(' · ', v_label, NULLIF(btrim(v_lot), ''), NULLIF(btrim(v_job.color), ''), NULLIF(btrim(v_order), ''))),
        v_job.sale_order_id, NULLIF(btrim(v_job.color), ''),
        v_sector, v_sector, v_pairs, 'par', v_price, round(v_pairs * v_price, 2),
        'Pendente', now()
      );

      IF v_suggested IS NULL OR round(v_suggested, 2) IS DISTINCT FROM round(v_price, 2) THEN
        INSERT INTO public.audit_logs (user_id, action, resource, resource_id, new_data, success, created_at)
        VALUES (
          auth.uid(), 'preco_parte_atelie', 'service_orders', v_os::text,
          jsonb_build_object(
            'part_id', v_part, 'order_number', v_os_number,
            'suggested_unit_price', v_suggested, 'unit_price', v_price,
            'contractor_id', v_contractor
          ),
          true, now()
        );
      END IF;
      IF v_save THEN
        PERFORM public.atelier_save_reference_rate(v_contractor, v_job.technical_sheet_id, v_job.sector, v_price);
      END IF;
    END LOOP;

    UPDATE public.service_orders so
       SET quantity = src.qty,
           total_value = src.total,
           unit_price = CASE WHEN src.qty > 0 THEN round(src.total / src.qty, 4) ELSE 0 END,
           quoted_deadline = src.due,
           updated_at = now()
      FROM (
        SELECT COALESCE(SUM(i.quantity), 0) AS qty,
               COALESCE(SUM(i.total_value), 0) AS total,
               MIN(p.return_on) AS due
          FROM public.service_order_items i
          LEFT JOIN public.atelier_job_parts p ON p.id = i.atelier_part_id
         WHERE i.service_order_id = v_os
      ) src
     WHERE so.id = v_os;

    INSERT INTO public.service_order_dispatches (
      service_order_id, contractor_id, qty_dispatched, dispatched_at, notes, grade, created_by
    )
    SELECT v_os, v_contractor, p.pairs, now(), 'atelier-part:' || p.id::text, p.grade, auth.uid()
      FROM public.atelier_job_parts p
     WHERE p.service_order_id = v_os
       AND NOT EXISTS (
         SELECT 1 FROM public.service_order_dispatches d
          WHERE d.notes = 'atelier-part:' || p.id::text
       );

    UPDATE public.cabedal_prep_jobs
       SET atelier_service_number = v_os_number
     WHERE id = p_job_id
       AND (atelier_service_number IS NULL OR atelier_service_number LIKE 'ATELIE-%');
  END LOOP;

  FOR v_elem IN
    SELECT row_to_json(b)::jsonb FROM atelier_split_buffer b WHERE b.mode = 'internal'
  LOOP
    v_due := public.add_business_days(COALESCE(v_job.target_end, CURRENT_DATE), v_offset);
    INSERT INTO public.atelier_job_parts (
      job_id, execution_mode, pairs, grade, return_on, pipeline_status, sent_at, created_by
    ) VALUES (
      p_job_id, 'internal', (v_elem ->> 'pairs')::int, v_elem -> 'grade', v_due,
      'in_progress', now(), auth.uid()
    );
  END LOOP;

  SELECT COALESCE(SUM(pairs), 0) INTO v_alloc FROM public.atelier_job_parts WHERE job_id = p_job_id;
  UPDATE public.cabedal_prep_jobs
     SET          pipeline_status = CASE
           WHEN v_alloc + 1e-9 >= pairs THEN
             CASE WHEN v_any_contractor THEN 'sent_to_contractor' ELSE 'in_progress' END
           ELSE 'partially_sent'
         END,
         sent_at = COALESCE(sent_at, now()),
         service_order_id = COALESCE(service_order_id, v_os_ids[1]),
         contractor_id = COALESCE(contractor_id, (
           SELECT p.contractor_id FROM public.atelier_job_parts p
            WHERE p.job_id = p_job_id AND p.contractor_id IS NOT NULL
            ORDER BY p.created_at LIMIT 1
         )),
         updated_at = now()
   WHERE id = p_job_id;

  UPDATE public.atelier_lots l
     SET dispatch_signal = NULL, updated_at = now()
   WHERE l.id = v_job.lot_id
     AND NOT EXISTS (
       SELECT 1 FROM public.cabedal_prep_jobs j
        WHERE j.lot_id = l.id
          AND j.pipeline_status IN ('awaiting_cut', 'cut')
          AND COALESCE(j.execution_mode, 'contractor') <> 'internal'
     );

  RETURN jsonb_build_object(
    'ok', true,
    'service_order_ids', to_jsonb(v_os_ids),
    'remaining_pairs', GREATEST(trunc(v_job.pairs)::int - v_alloc, 0)
  );
END;
$function$
;

-- ─── 1b. Origem do preço (remessa) ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.atelier_send_remessa(p_lot_id uuid, p_sector text, p_contractor_id uuid, p_grade jsonb, p_unit_price numeric, p_internal boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_key text;
  v_qty int;
  v_left int;
  v_have int;
  v_take int;
  v_row record;
  v_job public.cabedal_prep_jobs%ROWTYPE;
  v_os uuid;
  v_os_number text;
  v_reused boolean := false;
  v_price numeric;
  v_suggested numeric;
  v_source text;
  v_edited boolean;
  v_part uuid;
  v_pairs int;
  v_grade jsonb;
  v_orders uuid[] := ARRAY[]::uuid[];
  v_items uuid[] := ARRAY[]::uuid[];
  v_part_ids uuid[] := ARRAY[]::uuid[];
  v_label text;
  v_lot text;
  v_order text;
  v_sector text;
  v_offset int;
  v_capacity int;
  v_due date;
  v_alloc int;
  v_sheet uuid;
BEGIN
  PERFORM set_config('app.atelier_send_os', '1', true);
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'Usuário não aprovado' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(p_internal, false) THEN
    p_contractor_id := NULL;
  ELSIF p_contractor_id IS NULL THEN
    RAISE EXCEPTION 'Escolha o prestador' USING ERRCODE = '22023';
  ELSIF NOT public.atelier_contractor_can_take(p_contractor_id, p_sector) THEN
    RAISE EXCEPTION 'Este prestador não atende este setor' USING ERRCODE = '22023';
  END IF;
  IF p_grade IS NULL OR jsonb_typeof(p_grade) <> 'object' THEN
    RAISE EXCEPTION 'Informe a grade da remessa' USING ERRCODE = '22023';
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS atelier_remessa_remain (
    ord int PRIMARY KEY,
    job_id uuid NOT NULL,
    remain jsonb NOT NULL
  ) ON COMMIT DROP;
  DELETE FROM atelier_remessa_remain WHERE TRUE;
  CREATE TEMP TABLE IF NOT EXISTS atelier_remessa_take (
    job_id uuid PRIMARY KEY,
    take jsonb NOT NULL
  ) ON COMMIT DROP;
  DELETE FROM atelier_remessa_take WHERE TRUE;

  PERFORM 1
    FROM public.cabedal_prep_jobs j
   WHERE j.lot_id = p_lot_id
     AND j.sector = p_sector
     AND j.pipeline_status IN ('cut', 'partially_sent')
     AND COALESCE(j.execution_mode, 'contractor') <> 'internal'
   ORDER BY j.created_at, j.id
   FOR UPDATE;

  INSERT INTO atelier_remessa_remain (ord, job_id, remain)
  SELECT row_number() OVER (ORDER BY j.created_at, j.id)::int,
         j.id,
         public.atelier_job_remaining_grade(j.id)
    FROM public.cabedal_prep_jobs j
   WHERE j.lot_id = p_lot_id
     AND j.sector = p_sector
     AND j.pipeline_status IN ('cut', 'partially_sent')
     AND COALESCE(j.execution_mode, 'contractor') <> 'internal';

  IF NOT EXISTS (SELECT 1 FROM atelier_remessa_remain) THEN
    RAISE EXCEPTION 'Este lote não tem saldo cortado para enviar nesta etapa' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.cabedal_prep_jobs j
     WHERE j.lot_id = p_lot_id
       AND NOT public.atelier_kit_allows_send(j.lot_id)
  ) THEN
    RAISE EXCEPTION '%', public.atelier_kit_send_block_message(p_lot_id) USING ERRCODE = '22023';
  END IF;

  FOR v_key, v_qty IN
    SELECT g.key, trunc(COALESCE(NULLIF(g.value, '')::numeric, 0))::int
      FROM jsonb_each_text(p_grade) g
  LOOP
    IF v_qty < 0 OR (p_grade ->> v_key)::numeric <> trunc((p_grade ->> v_key)::numeric) THEN
      RAISE EXCEPTION 'A grade só aceita pares inteiros, sem fração e sem negativo' USING ERRCODE = '22023';
    END IF;
    IF v_qty = 0 THEN
      CONTINUE;
    END IF;
    v_left := v_qty;
    FOR v_row IN SELECT * FROM atelier_remessa_remain ORDER BY ord LOOP
      EXIT WHEN v_left <= 0;
      v_have := COALESCE((v_row.remain ->> v_key)::int, 0);
      v_take := LEAST(v_left, v_have);
      IF v_take <= 0 THEN
        CONTINUE;
      END IF;
      UPDATE atelier_remessa_remain
         SET remain = jsonb_set(remain, ARRAY[v_key], to_jsonb(v_have - v_take), true)
       WHERE job_id = v_row.job_id;
      INSERT INTO atelier_remessa_take (job_id, take)
      VALUES (v_row.job_id, jsonb_build_object(v_key, v_take))
      ON CONFLICT (job_id) DO UPDATE
        SET take = atelier_remessa_take.take || EXCLUDED.take;
      v_left := v_left - v_take;
    END LOOP;
    IF v_left > 0 THEN
      RAISE EXCEPTION 'O tamanho % passa do saldo', v_key USING ERRCODE = '22023';
    END IF;
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM atelier_remessa_take) THEN
    RAISE EXCEPTION 'Informe ao menos 1 par' USING ERRCODE = '22023';
  END IF;

  SELECT so.id, so.order_number, so.unit_price
    INTO v_os, v_os_number, v_price
    FROM public.service_orders so
   WHERE so.accepting_shipments
     AND (
       (COALESCE(p_internal, false) AND so.internal_execution AND so.contractor_id IS NULL)
       OR (NOT COALESCE(p_internal, false) AND so.contractor_id = p_contractor_id AND NOT so.internal_execution)
     )
     AND public.normalize_service_order_status(so.status) NOT IN ('Concluído', 'Cancelado')
     AND EXISTS (
       SELECT 1
         FROM public.atelier_job_parts p
         JOIN public.cabedal_prep_jobs j ON j.id = p.job_id
        WHERE p.service_order_id = so.id
          AND j.lot_id = p_lot_id
          AND j.sector = p_sector
     )
   ORDER BY so.created_at, so.id
   LIMIT 1
   FOR UPDATE OF so;

  SELECT j.technical_sheet_id INTO v_sheet
    FROM public.cabedal_prep_jobs j
    JOIN atelier_remessa_take t ON t.job_id = j.id
   ORDER BY j.created_at, j.id
   LIMIT 1;

  IF NOT COALESCE(p_internal, false) THEN
    SELECT s.price, s.source INTO v_suggested, v_source
      FROM public.atelier_suggested_pair_price(p_contractor_id, p_sector, v_sheet, CURRENT_DATE) s
     LIMIT 1;
  END IF;

  IF v_os IS NULL THEN
    IF COALESCE(p_internal, false) THEN
      v_price := round(COALESCE(p_unit_price, 0), 2);
      IF v_price < 0 THEN
        RAISE EXCEPTION 'O custo interno não pode ser negativo' USING ERRCODE = '22023';
      END IF;
    ELSE
      v_price := round(COALESCE(p_unit_price, v_suggested), 2);
      IF v_price IS NULL OR v_price <= 0 THEN
        RAISE EXCEPTION 'Informe o R$/par deste prestador' USING ERRCODE = '22023';
      END IF;
      v_edited := v_suggested IS NULL OR round(v_suggested, 2) IS DISTINCT FROM v_price;
      IF v_edited AND NOT public.user_has_any_role(ARRAY['admin', 'gerente']) THEN
        RAISE EXCEPTION 'Só admin ou gerência altera o R$/par' USING ERRCODE = '42501';
      END IF;
    END IF;
    SELECT COALESCE(array_agg(DISTINCT j.sale_order_id), '{}'::uuid[]),
           COALESCE(array_agg(DISTINCT j.sale_order_item_id) FILTER (WHERE j.sale_order_item_id IS NOT NULL), '{}'::uuid[])
      INTO v_orders, v_items
      FROM public.cabedal_prep_jobs j
      JOIN atelier_remessa_take t ON t.job_id = j.id;
    INSERT INTO public.service_orders (
      contractor_id, status, service_date, description, notes,
      dispatch_tracked, quantity, unit_price, total_value,
      service_order_domain, material_requirements, is_avulsa,
      sale_order_id, source_sale_order_id,
      linked_sale_order_ids, selected_sale_order_item_ids,
      accepting_shipments, internal_execution
    ) VALUES (
      p_contractor_id, 'Em Andamento', CURRENT_DATE,
      CASE WHEN COALESCE(p_internal, false) THEN 'Produção interna do Ateliê' ELSE 'Remessa do Ateliê' END,
      CASE WHEN COALESCE(p_internal, false)
        THEN 'OS interna aberta. Não gera conta a pagar.'
        ELSE 'OS aberta para novas remessas deste lote e etapa.' END,
      true, 0, v_price, 0, 'generic', '{}'::jsonb, false,
      CASE WHEN cardinality(v_orders) = 1 THEN v_orders[1] ELSE NULL END,
      CASE WHEN cardinality(v_orders) = 1 THEN v_orders[1] ELSE NULL END,
      v_orders,
      CASE WHEN cardinality(v_items) = 0 THEN NULL ELSE v_items END,
      true, COALESCE(p_internal, false)
    )
    RETURNING id, order_number INTO v_os, v_os_number;
  ELSE
    v_reused := true;
    IF NOT COALESCE(p_internal, false) AND (v_price IS NULL OR v_price <= 0) THEN
      RAISE EXCEPTION 'A OS aberta não tem R$/par' USING ERRCODE = '22023';
    END IF;
    v_price := COALESCE(v_price, 0);
  END IF;

  SELECT l.lot_number INTO v_lot FROM public.atelier_lots l WHERE l.id = p_lot_id;
  v_sector := public.atelier_rate_sector(p_sector);
  v_label := CASE v_sector
    WHEN 'costura' THEN 'Costura de cabedal'
    WHEN 'mesa' THEN 'Aviamento'
    ELSE COALESCE(v_sector, p_sector)
  END;
  SELECT CASE WHEN p_sector = 'aviamento' THEN s.aviamento_offset_days ELSE s.costura_offset_days END
    INTO v_offset FROM public.atelier_settings s WHERE s.id = 1;
  v_offset := GREATEST(0, COALESCE(v_offset, 5));

  FOR v_row IN SELECT job_id, take FROM atelier_remessa_take LOOP
    SELECT * INTO v_job FROM public.cabedal_prep_jobs WHERE id = v_row.job_id;
    v_grade := v_row.take;
    SELECT COALESCE(sum(trunc(g.value::numeric)::int), 0)
      INTO v_pairs
      FROM jsonb_each_text(v_grade) g;
    IF v_pairs <= 0 THEN
      CONTINUE;
    END IF;
    SELECT so.order_number INTO v_order FROM public.sale_orders so WHERE so.id = v_job.sale_order_id;
    SELECT c.capacity_pairs_per_day INTO v_capacity
      FROM public.contractor_model_capacities c
     WHERE c.contractor_id = p_contractor_id
       AND c.technical_sheet_id = v_job.technical_sheet_id
       AND c.sector = p_sector
     LIMIT 1;
    v_due := public.add_business_days(
      CURRENT_DATE,
      CASE WHEN v_capacity IS NOT NULL AND v_capacity > 0
        THEN CEIL(v_pairs::numeric / v_capacity)::int ELSE v_offset END
    );
    INSERT INTO public.atelier_job_parts (
      job_id, execution_mode, contractor_id, pairs, grade, service_order_id,
      unit_price, suggested_unit_price, price_source, return_on,
      pipeline_status, sent_at, created_by
    ) VALUES (
      v_job.id, CASE WHEN COALESCE(p_internal, false) THEN 'internal' ELSE 'contractor' END,
      p_contractor_id, v_pairs, v_grade, v_os,
      v_price, v_suggested, CASE WHEN v_reused THEN 'os'
           WHEN v_suggested IS NULL OR round(v_suggested, 2) IS DISTINCT FROM round(v_price, 2) THEN 'digitado'
           ELSE COALESCE(v_source, 'digitado') END,
      v_due, 'sent_to_contractor', now(), auth.uid()
    ) RETURNING id INTO v_part;
    v_part_ids := v_part_ids || v_part;

    INSERT INTO public.service_order_items (
      service_order_id, atelier_job_id, atelier_part_id, source_item_key,
      material_name, description, sale_order_id, color,
      target_sector, sector, quantity, unit, unit_price, total_value,
      line_status, sent_at
    ) VALUES (
      v_os, v_job.id, v_part, 'atelier-part:' || v_part::text,
      COALESCE(NULLIF(btrim(v_job.reference_code), ''), 'Ateliê'),
      trim(both ' · ' FROM concat_ws(' · ', v_label, NULLIF(btrim(v_lot), ''), NULLIF(btrim(v_job.color), ''), NULLIF(btrim(v_order), ''))),
      v_job.sale_order_id, NULLIF(btrim(v_job.color), ''),
      v_sector, v_sector, v_pairs, 'par', v_price, round(v_pairs * v_price, 2),
      'Pendente', now()
    );

    INSERT INTO public.service_order_dispatches (
      service_order_id, contractor_id, qty_dispatched, dispatched_at, notes, grade, created_by
    ) VALUES (
      v_os, p_contractor_id, v_pairs, now(), 'atelier-part:' || v_part::text, v_grade, auth.uid()
    );

    SELECT COALESCE(SUM(pairs), 0) INTO v_alloc
      FROM public.atelier_job_parts WHERE job_id = v_job.id;
    UPDATE public.cabedal_prep_jobs
       SET pipeline_status = CASE
             WHEN v_alloc + 1e-9 >= pairs THEN 'sent_to_contractor'
             ELSE 'partially_sent'
           END,
           sent_at = COALESCE(sent_at, now()),
           service_order_id = COALESCE(service_order_id, v_os),
           contractor_id = CASE
             WHEN COALESCE(p_internal, false) THEN contractor_id
             ELSE COALESCE(contractor_id, p_contractor_id)
           END,
           atelier_service_number = COALESCE(atelier_service_number, v_os_number),
           updated_at = now()
     WHERE id = v_job.id;
  END LOOP;

  UPDATE public.service_orders so
     SET quantity = src.qty,
         total_value = src.total,
         unit_price = CASE WHEN src.qty > 0 THEN round(src.total / src.qty, 4) ELSE so.unit_price END,
         quoted_deadline = COALESCE(so.quoted_deadline, src.due),
         linked_sale_order_ids = (
           SELECT ARRAY(SELECT DISTINCT x FROM unnest(COALESCE(so.linked_sale_order_ids, '{}'::uuid[]) || src.orders) x)
         ),
         updated_at = now()
    FROM (
      SELECT COALESCE(SUM(i.quantity), 0) AS qty,
             COALESCE(SUM(i.total_value), 0) AS total,
             MIN(p.return_on) AS due,
             COALESCE(array_agg(DISTINCT i.sale_order_id) FILTER (WHERE i.sale_order_id IS NOT NULL), '{}'::uuid[]) AS orders
        FROM public.service_order_items i
        LEFT JOIN public.atelier_job_parts p ON p.id = i.atelier_part_id
       WHERE i.service_order_id = v_os
    ) src
   WHERE so.id = v_os;

  IF NOT v_reused AND NOT COALESCE(p_internal, false) AND (v_suggested IS NULL OR round(v_suggested, 2) IS DISTINCT FROM round(v_price, 2)) THEN
    INSERT INTO public.audit_logs (user_id, action, resource, resource_id, new_data, success, created_at)
    VALUES (
      auth.uid(), 'preco_parte_atelie', 'service_orders', v_os::text,
      jsonb_build_object('order_number', v_os_number, 'suggested_unit_price', v_suggested, 'unit_price', v_price, 'contractor_id', p_contractor_id),
      true, now()
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'service_order_id', v_os,
    'order_number', v_os_number,
    'reused', v_reused,
    'part_ids', to_jsonb(v_part_ids),
    'unit_price', v_price
  );
END;
$function$;

-- ─── 2/3/5. Conferência: linha da OS, retrabalho e título ───────────────────
CREATE OR REPLACE FUNCTION public.atelier_post_receipt_return(p_receipt_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_receipt public.atelier_job_receipts%ROWTYPE;
  v_job public.cabedal_prep_jobs%ROWTYPE;
  v_part public.atelier_job_parts%ROWTYPE;
  v_line public.service_order_items%ROWTYPE;
  v_os uuid;
  v_contractor uuid;
  v_price numeric;
  v_return uuid;
  v_good integer;
  v_defect integer;
  v_loss integer;
  v_amount numeric;
  v_physical integer;
  v_add integer;
BEGIN
  SELECT * INTO v_receipt FROM public.atelier_job_receipts WHERE id = p_receipt_id;
  IF NOT FOUND OR v_receipt.reversed_at IS NOT NULL THEN
    RETURN;
  END IF;
  v_good := public.atelier_whole_pairs(v_receipt.pairs, 'Pares bons');
  v_defect := public.atelier_whole_pairs(COALESCE(v_receipt.qty_defect, 0), 'Pares com defeito');
  v_loss := public.atelier_whole_pairs(COALESCE(v_receipt.qty_loss, 0), 'Pares perdidos');
  IF v_good <= 0 THEN
    RAISE EXCEPTION 'A conferência precisa de ao menos 1 par bom' USING ERRCODE = '22023';
  END IF;
  v_physical := v_good + v_defect + v_loss;
  SELECT * INTO v_job FROM public.cabedal_prep_jobs WHERE id = v_receipt.job_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF v_receipt.part_id IS NOT NULL THEN
    SELECT * INTO v_part FROM public.atelier_job_parts WHERE id = v_receipt.part_id;
    IF NOT FOUND OR v_part.service_order_id IS NULL THEN
      RETURN;
    END IF;
    v_os := v_part.service_order_id;
    v_contractor := v_part.contractor_id;
    v_price := COALESCE(v_part.unit_price, 0);
    SELECT * INTO v_line FROM public.service_order_items WHERE atelier_part_id = v_part.id LIMIT 1;
  ELSE
    IF v_job.execution_mode = 'internal' OR v_job.service_order_id IS NULL THEN
      RETURN;
    END IF;
    v_os := v_job.service_order_id;
    v_contractor := v_job.contractor_id;
    SELECT * INTO v_line
      FROM public.service_order_items
     WHERE atelier_job_id = v_job.id
     ORDER BY created_at
     LIMIT 1;
    IF NOT FOUND THEN
      RETURN;
    END IF;
    v_price := COALESCE(v_line.unit_price, 0);
  END IF;
  IF v_receipt.rework_resolution_id IS NOT NULL THEN
    v_amount := 0;
  ELSE
    v_amount := ROUND(v_good * COALESCE(v_price, 0), 2);
  END IF;
  INSERT INTO public.service_order_returns (
    service_order_id, contractor_id, returned_at,
    qty_good, qty_defect, qty_defect_scrapped, qty_loss,
    defect_notes, created_by, atelier_job_receipt_id, adjustment_kind
  ) VALUES (
    v_os, v_contractor, COALESCE(v_receipt.created_at, now()),
    v_good, v_defect, 0, v_loss,
    NULLIF(btrim(COALESCE(v_receipt.note, '')), ''),
    v_receipt.created_by, v_receipt.id, CASE WHEN v_receipt.rework_resolution_id IS NOT NULL THEN 'rework_return' ELSE NULL END
  )
  ON CONFLICT (atelier_job_receipt_id) DO NOTHING
  RETURNING id INTO v_return;
  IF v_return IS NULL THEN
    SELECT id INTO v_return FROM public.service_order_returns WHERE atelier_job_receipt_id = v_receipt.id;
  END IF;
  IF v_job.sale_order_item_id IS NOT NULL AND v_return IS NOT NULL THEN
    INSERT INTO public.service_order_return_items (
      service_order_return_id, service_order_id, sale_order_item_id,
      qty_good, qty_defect, qty_defect_scrapped, qty_loss
    )
    SELECT v_return, v_os, v_job.sale_order_item_id, v_good, v_defect, 0, v_loss
     WHERE NOT EXISTS (
       SELECT 1 FROM public.service_order_return_items i
        WHERE i.service_order_return_id = v_return
          AND i.sale_order_item_id = v_job.sale_order_item_id
     );
  END IF;
  IF v_line.id IS NOT NULL THEN
    -- os_contas_atelie: a volta do retrabalho não soma de novo (o par já entrou
    -- como defeito na 1ª conferência) e o defeito pendente é só desta parte.
    v_add := CASE WHEN v_receipt.rework_resolution_id IS NOT NULL THEN 0 ELSE v_physical END;
    UPDATE public.service_order_items
       SET delivered_qty = COALESCE(delivered_qty, 0) + v_add,
           line_status = CASE
             WHEN COALESCE(delivered_qty, 0) + v_add >= quantity
                  AND public.atelier_pending_defect_part(v_job.id, v_receipt.part_id) = 0 THEN 'Entregue'
             ELSE line_status
           END,
           updated_at = now()
     WHERE id = v_line.id;
  END IF;
  UPDATE public.accounts_payable
     SET amount = v_amount,
         contractor_id = COALESCE(contractor_id, v_contractor),
         notes = COALESCE(notes, '') || ' Valor dos pares bons, na tarifa travada no envio.'
   WHERE reference_type = 'service_order_return'
     AND reference_id = v_return
     AND status = 'pending';
  IF NOT FOUND AND v_amount > 0 THEN
    INSERT INTO public.accounts_payable (
      description, category, due_date, amount, status, reference_id, reference_type, notes,
      contractor_id, supplier_id
    )
    SELECT
      'OS ' || COALESCE(so.order_number, so.id::text) || ' — conferência Ateliê (' || v_good || ' pares bons)',
      'service', public.contractor_payable_due_date(COALESCE(v_contractor, so.contractor_id), CURRENT_DATE),
      v_amount, 'pending', v_return,
      'service_order_return',
      'Pares bons × tarifa travada no envio. Defeito e perda não geram título.',
      COALESCE(v_contractor, so.contractor_id), c.financial_supplier_id
    FROM public.service_orders so
    LEFT JOIN public.contractors c ON c.id = COALESCE(v_contractor, so.contractor_id)
    WHERE so.id = v_os AND NOT COALESCE(so.internal_execution, false) AND COALESCE(c.payment_days, 30) < 999
    ON CONFLICT (reference_id) WHERE reference_type = 'service_order_return' DO NOTHING;
  END IF;
END;
$function$
;

-- ─── 4/5. Título por conferência ────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.tg_ap_per_service_order_return()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_so public.service_orders%ROWTYPE;
  v_contractor uuid;
  v_amount numeric;
  v_days integer;
  v_due date;
  v_base date;
  v_cname text;
  v_supplier_id uuid;
  v_has_supplier_col boolean;
BEGIN
  IF NEW.reverses_return_id IS NOT NULL
     OR COALESCE(NEW.adjustment_kind, '') IN ('reversal', 'rework_return', 'unproduced_return') THEN
    UPDATE public.accounts_payable
       SET status = 'cancelled',
           notes = concat_ws(' ', notes, 'Este retorno não gera título.'),
           updated_at = now()
     WHERE reference_type = 'service_order_return'
       AND reference_id = NEW.id
       AND lower(btrim(status)) IN ('pending', 'pendente', 'open', 'aberto');
    RETURN NEW;
  END IF;

  SELECT * INTO v_so FROM public.service_orders WHERE id = NEW.service_order_id;
  IF NOT FOUND OR COALESCE(v_so.internal_execution, false) OR NOT COALESCE(v_so.dispatch_tracked, false) OR COALESCE(NEW.qty_good, 0) <= 0 THEN
    RETURN NEW;
  END IF;

  v_contractor := COALESCE(NEW.contractor_id, v_so.contractor_id);
  SELECT COALESCE(payment_days, 30), COALESCE(NULLIF(trade_name, ''), name), financial_supplier_id
    INTO v_days, v_cname, v_supplier_id FROM public.contractors WHERE id = v_contractor;
  v_days := COALESCE(v_days, 30);
  IF v_days >= 999 THEN RETURN NEW; END IF;

  v_amount := NEW.qty_good * COALESCE(v_so.unit_price, 0);
  IF v_amount <= 0 THEN RETURN NEW; END IF;
  v_base := COALESCE(NEW.returned_at::date, CURRENT_DATE);
  -- os_contas_atelie: vencimento pelo período de pagamento (como o Fechamento).
  v_due := public.contractor_payable_due_date(v_contractor, v_base);

  INSERT INTO public.accounts_payable (
    description, supplier_id, contractor_id, category, due_date, amount, status,
    reference_id, reference_type, notes
  ) VALUES (
    'OS ' || COALESCE(v_so.order_number, v_so.id::text) || ' — '
      || COALESCE(NULLIF(v_cname, ''), 'prestador') || ' (' || NEW.qty_good || ' pares aceitos)',
    v_supplier_id, v_contractor, 'service', v_due, v_amount, 'pending', NEW.id, 'service_order_return',
    'Gerado pela conferência de ' || v_base::text || ': '
      || NEW.qty_good || ' pares bons × ' || COALESCE(v_so.unit_price, 0)::text
      || '. Vencimento ' || to_char(v_due, 'DD/MM/YYYY') || ' (fim do período + ' || v_days || ' dias).'
  ) ON CONFLICT (reference_id) WHERE reference_type = 'service_order_return' DO NOTHING;
  RETURN NEW;
END;
$function$
;

-- ─── 4/5. Título na conclusão da OS (OS sem conferência por retorno) ───────
CREATE OR REPLACE FUNCTION public.tg_create_ap_for_service_order()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_supplier_id uuid;
  v_due_date date;
  v_amount numeric;
  v_has_supplier_col boolean;
  v_payment_days integer;
  v_base_date date;
BEGIN
  IF COALESCE(NEW.dispatch_tracked, false) THEN RETURN NEW; END IF;
  IF public.normalize_service_order_status(NEW.status) <> 'Concluído' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND public.normalize_service_order_status(OLD.status) = 'Concluído' THEN RETURN NEW; END IF;

  v_amount := public.service_order_payable_amount(NEW);
  IF v_amount <= 0 THEN RETURN NEW; END IF;
  IF EXISTS (
    SELECT 1 FROM public.accounts_payable
     WHERE reference_type = 'service_order' AND reference_id = NEW.id
  ) THEN RETURN NEW; END IF;

  SELECT COALESCE(payment_days, 30) INTO v_payment_days
    FROM public.contractors WHERE id = NEW.contractor_id;
  v_payment_days := COALESCE(v_payment_days, 30);
  IF v_payment_days >= 999 THEN RETURN NEW; END IF;

  SELECT financial_supplier_id INTO v_supplier_id
    FROM public.contractors WHERE id = NEW.contractor_id;

  v_base_date := COALESCE(NEW.delivered_at::date, CURRENT_DATE);
  -- os_contas_atelie: vencimento pelo período de pagamento (como o Fechamento).
  v_due_date := public.contractor_payable_due_date(NEW.contractor_id, v_base_date);
  INSERT INTO public.accounts_payable (
    description, supplier_id, contractor_id, category, due_date, amount, status,
    reference_id, reference_type, notes
  ) VALUES (
    'OS ' || COALESCE(NEW.order_number, NEW.id::text) || ' — '
      || COALESCE(NULLIF(NEW.description, ''), 'Ordem de serviço'),
    v_supplier_id, NEW.contractor_id, 'service', v_due_date, v_amount, 'pending',
    NEW.id, 'service_order',
    'Gerado na conclusão da OS em ' || v_base_date::text
      || '. Vencimento ' || to_char(v_due_date, 'DD/MM/YYYY') || ' (fim do período + ' || v_payment_days || ' dias).'
  );
  RETURN NEW;
END;
$function$
;
