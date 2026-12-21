-- ============================================================================
-- Correção segura do escopo de cobertura de uma importação de ponto já
-- registrada. O protocolo continua permanente: arquivo, período, matrículas e
-- autoria não mudam. Só `coverage_scope` pode ser corrigido, por RPC, com
-- justificativa — para destravar a folha quando um arquivo do quadro inteiro
-- foi gravado como `listed_employees`.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.guard_time_import_archive_immutability()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF COALESCE(auth.role(), '') <> 'service_role'
       AND NOT public.user_has_any_role(ARRAY['admin', 'gerente', 'rh']) THEN
      RAISE EXCEPTION 'Usuário sem permissão para criar protocolo de ponto.' USING ERRCODE = '42501';
    END IF;
    IF NEW.coverage_scope NOT IN ('all_employees', 'listed_employees') THEN
      RAISE EXCEPTION 'Informe se o arquivo cobre todo o quadro ou somente funcionários selecionados.'
        USING ERRCODE = '22023';
    END IF;
    IF NEW.coverage_scope = 'all_employees'
       AND cardinality(NEW.covered_employee_external_ids) = 0 THEN
      RAISE EXCEPTION 'Um arquivo declarado como quadro completo precisa identificar ao menos uma matrícula.'
        USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM unnest(NEW.covered_employee_external_ids) external_id
      WHERE NULLIF(btrim(external_id), '') IS NULL
         OR external_id IS DISTINCT FROM btrim(external_id)
    ) OR cardinality(NEW.covered_employee_external_ids) IS DISTINCT FROM (
      SELECT count(DISTINCT btrim(external_id))::integer
      FROM unnest(NEW.covered_employee_external_ids) external_id
    ) THEN
      RAISE EXCEPTION 'A lista de matrículas cobertas contém valor vazio ou duplicado.'
        USING ERRCODE = '22023';
    END IF;
    IF NEW.start_date IS NULL OR NEW.end_date IS NULL OR NEW.start_date > NEW.end_date THEN
      RAISE EXCEPTION 'Novo protocolo precisa informar um período válido e imutável.'
        USING ERRCODE = '22023';
    END IF;
    -- Sem checagem de "todas as matrículas vigentes": ausência no arquivo,
    -- com coverage_scope=all_employees, vira falta na folha pela cobertura do período.
    IF NEW.status IS DISTINCT FROM 'processing'
       OR NEW.archive_status IS DISTINCT FROM 'pending'
       OR NEW.archived_at IS NOT NULL
       OR NEW.payload_sha256 IS NOT NULL
       OR NEW.period_id IS NOT NULL
       OR COALESCE(NEW.inserted_count, 0) <> 0
       OR COALESCE(NEW.updated_count, 0) <> 0
       OR COALESCE(NEW.skipped_count, 0) <> 0
       OR COALESCE(NEW.error_count, 0) <> 0
       OR NULLIF(btrim(COALESCE(NEW.file_path, '')), '') IS NULL THEN
      RAISE EXCEPTION 'Novo protocolo deve nascer pendente, sem resultado e com path do arquivo.'
        USING ERRCODE = '22023';
    END IF;
    IF COALESCE(auth.role(), '') <> 'service_role' THEN
      NEW.imported_by := auth.uid();
      NEW.created_at := now();
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'O histórico de arquivos de ponto é permanente e não pode ser excluído.';
  END IF;

  -- Correção pontual do escopo: a RPC liga o GUC só nesta transação. Qualquer
  -- outro campo da identidade continua imutável, inclusive em protocolo fechado.
  IF current_setting('app.timesheet_coverage_scope_correction', true) = 'on' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.file_name IS DISTINCT FROM OLD.file_name
       OR NEW.batch_id IS DISTINCT FROM OLD.batch_id
       OR NEW.start_date IS DISTINCT FROM OLD.start_date
       OR NEW.end_date IS DISTINCT FROM OLD.end_date
       OR NEW.covered_employee_external_ids IS DISTINCT FROM OLD.covered_employee_external_ids
       OR NEW.imported_by IS DISTINCT FROM OLD.imported_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.file_path IS DISTINCT FROM OLD.file_path
       OR NEW.file_size_bytes IS DISTINCT FROM OLD.file_size_bytes
       OR NEW.mime_type IS DISTINCT FROM OLD.mime_type
       OR NEW.archive_status IS DISTINCT FROM OLD.archive_status
       OR NEW.archived_at IS DISTINCT FROM OLD.archived_at
       OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.inserted_count IS DISTINCT FROM OLD.inserted_count
       OR NEW.updated_count IS DISTINCT FROM OLD.updated_count
       OR NEW.skipped_count IS DISTINCT FROM OLD.skipped_count
       OR NEW.error_count IS DISTINCT FROM OLD.error_count
       OR NEW.total_rows IS DISTINCT FROM OLD.total_rows
       OR NEW.payload_sha256 IS DISTINCT FROM OLD.payload_sha256
       OR NEW.period_id IS DISTINCT FROM OLD.period_id
       OR NEW.error_messages IS DISTINCT FROM OLD.error_messages THEN
      RAISE EXCEPTION 'A correção de escopo só pode alterar coverage_scope e a observação do protocolo.';
    END IF;
    IF NEW.coverage_scope NOT IN ('all_employees', 'listed_employees') THEN
      RAISE EXCEPTION 'Informe se o arquivo cobre todo o quadro ou somente funcionários selecionados.'
        USING ERRCODE = '22023';
    END IF;
    IF NEW.coverage_scope = 'all_employees'
       AND cardinality(NEW.covered_employee_external_ids) = 0 THEN
      RAISE EXCEPTION 'Um arquivo declarado como quadro completo precisa identificar ao menos uma matrícula.'
        USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.file_name IS DISTINCT FROM OLD.file_name
     OR NEW.batch_id IS DISTINCT FROM OLD.batch_id
     OR NEW.start_date IS DISTINCT FROM OLD.start_date
     OR NEW.end_date IS DISTINCT FROM OLD.end_date
     OR NEW.coverage_scope IS DISTINCT FROM OLD.coverage_scope
     OR NEW.covered_employee_external_ids IS DISTINCT FROM OLD.covered_employee_external_ids
     OR NEW.imported_by IS DISTINCT FROM OLD.imported_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'A identidade de uma importação de ponto é imutável.';
  END IF;

  -- A cobertura financeira usa este instante como teto. Ele precisa vir do
  -- relógio do banco, nunca do computador do usuário (que pode estar atrasado
  -- ou adiantado). Como o trigger é BEFORE UPDATE, o valor informado pelo
  -- cliente é deliberadamente substituído na transição de confirmação.
  IF OLD.archive_status = 'pending' AND NEW.archive_status = 'available' THEN
    NEW.archived_at := clock_timestamp();
  END IF;

  IF OLD.archive_status <> 'pending'
     AND (
       NEW.file_path IS DISTINCT FROM OLD.file_path
       OR NEW.file_size_bytes IS DISTINCT FROM OLD.file_size_bytes
       OR NEW.mime_type IS DISTINCT FROM OLD.mime_type
       OR NEW.archive_status IS DISTINCT FROM OLD.archive_status
      OR NEW.archived_at IS DISTINCT FROM OLD.archived_at
     ) THEN
    RAISE EXCEPTION 'O arquivo original de uma importação de ponto é imutável.';
  END IF;

  IF OLD.status IN ('success', 'partial', 'error') AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Uma importação finalizada é imutável.';
  END IF;

  IF OLD.status = 'processing'
     AND NEW.status IN ('success', 'partial')
     AND current_setting('app.timesheet_log_finalize', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Somente o importador transacional pode finalizar um protocolo.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.correct_time_import_coverage_scope(
  p_log_id uuid,
  p_coverage_scope text,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_log public.time_import_logs%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_scope text := btrim(COALESCE(p_coverage_scope, ''));
  v_is_service boolean := COALESCE(auth.role(), '') = 'service_role';
  v_note text;
BEGIN
  IF NOT v_is_service
     AND NOT public.user_has_any_role(ARRAY['admin', 'gerente', 'rh']) THEN
    RAISE EXCEPTION 'Usuário sem permissão para corrigir o escopo da importação de ponto.'
      USING ERRCODE = '42501';
  END IF;
  IF p_log_id IS NULL THEN
    RAISE EXCEPTION 'Informe o protocolo da importação.' USING ERRCODE = '22023';
  END IF;
  IF v_scope NOT IN ('all_employees', 'listed_employees') THEN
    RAISE EXCEPTION 'Informe se o arquivo cobre todo o quadro ou somente funcionários selecionados.'
      USING ERRCODE = '22023';
  END IF;
  IF length(v_reason) < 4 THEN
    RAISE EXCEPTION 'Informe uma justificativa com pelo menos 4 caracteres.';
  END IF;

  SELECT * INTO v_log
  FROM public.time_import_logs
  WHERE id = p_log_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Protocolo de importação não encontrado.' USING ERRCODE = '23503';
  END IF;
  IF v_log.status NOT IN ('success', 'partial') THEN
    RAISE EXCEPTION 'Só é possível corrigir o escopo de uma importação concluída ou parcial.';
  END IF;
  IF v_log.coverage_scope IS NOT DISTINCT FROM v_scope THEN
    RETURN jsonb_build_object(
      'corrected', true,
      'idempotent', true,
      'log_id', v_log.id,
      'coverage_scope', v_log.coverage_scope
    );
  END IF;
  IF v_scope = 'all_employees'
     AND cardinality(COALESCE(v_log.covered_employee_external_ids, ARRAY[]::text[])) = 0 THEN
    RAISE EXCEPTION 'Um arquivo declarado como quadro completo precisa identificar ao menos uma matrícula.'
      USING ERRCODE = '22023';
  END IF;

  v_note := format(
    'Escopo corrigido de %s para %s em %s: %s',
    COALESCE(v_log.coverage_scope, 'legacy_unverified'),
    v_scope,
    to_char(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI'),
    v_reason
  );

  PERFORM set_config('app.timesheet_coverage_scope_correction', 'on', true);
  UPDATE public.time_import_logs
  SET coverage_scope = v_scope,
      notes = CASE
        WHEN NULLIF(btrim(COALESCE(notes, '')), '') IS NULL THEN v_note
        ELSE notes || E'\n' || v_note
      END
  WHERE id = v_log.id
  RETURNING * INTO v_log;

  RETURN jsonb_build_object(
    'corrected', true,
    'idempotent', false,
    'log_id', v_log.id,
    'coverage_scope', v_log.coverage_scope
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.correct_time_import_coverage_scope(uuid, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.correct_time_import_coverage_scope(uuid, text, text)
  TO authenticated, service_role;

COMMENT ON FUNCTION public.correct_time_import_coverage_scope(uuid, text, text) IS
  'Corrige coverage_scope de um protocolo já gravado, sem reimportar o arquivo. '
  'Não altera batidas, período nem o original preservado.';
