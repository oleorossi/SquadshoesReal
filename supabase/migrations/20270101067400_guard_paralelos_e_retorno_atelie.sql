-- Gestão / Kanban: mudança de setor com setores paralelos e retorno do Ateliê.
--
-- Testado com OPs reais em transação descartada (28/11/2026):
--  * OP-2026-06203: apontar Palmilha · Forração antes da Fibra falhava com
--    "não pode iniciar porque o setor anterior Palmilha · Fibra…". As duas
--    estão no mesmo grupo paralelo ("corte").
--  * OP-2026-06203: fechar a Fibra (finalize) liberava Costura Cabedal e o
--    guard barrava porque Acabamento Palmilha (irmã paralela, stage_order
--    menor) estava em_andamento com 0 pares → o apontamento inteiro falhava.
--  * OP-2026-06226 (PV-00250): registrar o retorno do Ateliê (aviamento)
--    falhava enquanto o Acabamento Palmilha não tivesse começado.
--
-- Regra mantida: o setor anterior libera se concluído (inclusive pulado) ou
-- se já entregou pares. Muda só QUEM é o setor anterior: irmão do mesmo
-- grupo paralelo (sector_settings.parallel_group) não conta, e o retorno do
-- Ateliê (atelier_sync_stage_from_job) não depende do avanço da palmilha.

CREATE OR REPLACE FUNCTION public.fn_guard_manual_stage_transition()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_my_level        integer;
  v_prev_stage_name text;
  v_prev_status     text;
  v_prev_processed  integer;
BEGIN
  -- Only enforce pendente → em_andamento transitions
  IF NEW.status <> 'em_andamento' OR OLD.status <> 'pendente' THEN
    RETURN NEW;
  END IF;

  -- Retorno do Ateliê (cabedal_prep_jobs → etapa): o trabalho foi feito fora,
  -- a fábrica só registra o que voltou. Não depende do avanço da palmilha.
  IF COALESCE(pg_catalog.current_setting('app.atelier_stage_sync', true), '') = '1' THEN
    RETURN NEW;
  END IF;

  -- Nível do setor: grupo paralelo (sector_settings.parallel_group) conta
  -- como um nível só. Irmão paralelo NÃO é predecessor.
  SELECT COALESCE(g.grp_order, ss.flow_order)
    INTO v_my_level
    FROM public.sector_settings ss
    LEFT JOIN (SELECT parallel_group, MIN(flow_order) AS grp_order
                 FROM public.sector_settings
                WHERE parallel_group IS NOT NULL
                GROUP BY 1) g ON g.parallel_group = ss.parallel_group
   WHERE ss.sector = public.canonical_stage_name(NEW.stage_name)
   LIMIT 1;

  -- Setor imediatamente anterior na rota, ignorando irmãos do mesmo nível.
  SELECT os.stage_name, os.status, COALESCE(os.quantity_processed, 0)
    INTO v_prev_stage_name, v_prev_status, v_prev_processed
    FROM public.order_stages os
    LEFT JOIN public.sector_settings ss
           ON ss.sector = public.canonical_stage_name(os.stage_name)
    LEFT JOIN (SELECT parallel_group, MIN(flow_order) AS grp_order
                 FROM public.sector_settings
                WHERE parallel_group IS NOT NULL
                GROUP BY 1) g ON g.parallel_group = ss.parallel_group
   WHERE os.order_id = NEW.order_id
     AND os.stage_order < NEW.stage_order
     AND (v_my_level IS NULL
          OR COALESCE(g.grp_order, ss.flow_order) IS DISTINCT FROM v_my_level)
   ORDER BY os.stage_order DESC, os.id
   LIMIT 1;

  -- No predecessor → first stage, always allowed
  IF v_prev_stage_name IS NULL THEN
    RETURN NEW;
  END IF;

  -- Concluído (produção total ou pulo com 0) OU parcial já entregue libera.
  IF v_prev_status IS DISTINCT FROM 'concluido'
     AND COALESCE(v_prev_processed, 0) <= 0 THEN
    RAISE EXCEPTION 'Setor "%": não pode iniciar porque o setor anterior "%" não está finalizado (status atual: %).',
      NEW.stage_name, v_prev_stage_name, COALESCE(v_prev_status, 'desconhecido');
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.atelier_sync_stage_from_job(p_job_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_job public.cabedal_prep_jobs%ROWTYPE;
  v_stage text;
  v_received numeric;
  v_prev_sync text;
BEGIN
  SELECT * INTO v_job FROM public.cabedal_prep_jobs WHERE id = p_job_id;
  IF NOT FOUND OR v_job.sale_order_item_id IS NULL THEN
    RETURN;
  END IF;
  v_stage := CASE v_job.sector
    WHEN 'costura_cabedal' THEN 'Costura Cabedal'
    WHEN 'aviamento' THEN 'Aviamento'
    ELSE NULL
  END;
  IF v_stage IS NULL THEN
    RETURN;
  END IF;
  v_received := COALESCE(v_job.received_pairs, 0);
  v_prev_sync := pg_catalog.current_setting('app.atelier_stage_sync', true);
  PERFORM pg_catalog.set_config('app.order_stage_command_internal', '1', true);
  PERFORM pg_catalog.set_config('app.atelier_stage_sync', '1', true);
  UPDATE public.order_stages os
     SET quantity_processed = LEAST(COALESCE(os.quantity_total, v_received), v_received),
         status = CASE
           WHEN os.quantity_total IS NOT NULL AND os.quantity_total > 0
                AND v_received >= os.quantity_total THEN 'concluido'
           WHEN v_received > 0 THEN 'em_andamento'
           ELSE 'pendente'
         END,
         completed_at = CASE
           WHEN os.quantity_total IS NOT NULL AND v_received >= os.quantity_total
             THEN COALESCE(os.completed_at, now())
           ELSE NULL
         END,
         updated_at = now()
    FROM public.orders o
   WHERE o.id = os.order_id
     AND o.sale_order_item_id = v_job.sale_order_item_id
     AND o.deleted_at IS NULL
     AND os.stage_name = v_stage;
  PERFORM pg_catalog.set_config('app.atelier_stage_sync', COALESCE(v_prev_sync, ''), true);
END;
$function$;
