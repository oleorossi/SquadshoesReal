-- 20270109240000_prestador_tira_start_nao_passa_do_prazo.sql
-- Marcador: prestador_tira_start_nao_passa_do_prazo_20270109240000
--
-- #923 (20270109230000) passou a marcar o lote de prestador como planned sem
-- grade diaria, com production_start_date = current_date. O prazo do lote e
-- window_end da semana fabril anterior. PV da semana corrente (e todo
-- reprocess de lote ja atrasado) tem deadline < hoje, e o CHECK
-- strap_production_batches_dates_ck (start <= deadline) aborta a transacao:
-- some OS, lote, contribuicao e a reserva de tira acabada gravada antes.
--
-- Sem tabela nova. Sem UPDATE de dado vivo.

DO $patch_contractor_start$
DECLARE
  v_fn regprocedure := 'public.schedule_strap_batch_item(uuid,text,uuid)'::regprocedure;
  v_def text;
  v_old text := 'production_start_date = coalesce(production_start_date, current_date)';
  v_new text := 'production_start_date = coalesce(production_start_date, least(current_date, deadline))';
BEGIN
  v_def := pg_get_functiondef(v_fn);
  IF position(v_new IN v_def) > 0 THEN
    RAISE NOTICE 'schedule_strap_batch_item ja limita start do prestador ao prazo';
    RETURN;
  END IF;
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'schedule_strap_batch_item: ancora de production_start_date do prestador nao encontrada';
  END IF;
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'schedule_strap_batch_item: ancora de production_start_date do prestador nao e unica';
  END IF;
  BEGIN
    EXECUTE replace(v_def, v_old, v_new);
  EXCEPTION
    WHEN syntax_error THEN
      RAISE EXCEPTION 'schedule_strap_batch_item: funcao resultante nao compila: %', SQLERRM;
  END;
END;
$patch_contractor_start$;

COMMENT ON FUNCTION public.schedule_strap_batch_item(uuid, text, uuid) IS
  'prestador_tira_start_nao_passa_do_prazo_20270109240000: lote de prestador agenda a metragem inteira; production_start_date nao passa do deadline (CHECK dates_ck). Fábrica continua na grade diaria.';
