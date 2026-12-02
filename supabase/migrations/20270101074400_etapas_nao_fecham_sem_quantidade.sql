-- ════════════════════════════════════════════════════════════════════════════
-- Etapas da OP não fecham sozinhas com 0 pares (teste E2E do Ateliê, 01/12).
--
-- Bug: o gatilho antigo do kanban (sync_order_stages_with_kanban) marcava como
-- 'concluido' TODA etapa com stage_order menor que a do novo production_step.
-- Desde as etapas em paralelo (Palmilha · Fibra / Forração / Acabamento
-- Palmilha / Corte de Tiras correm ao lado da Costura e do Aviamento), o
-- production_step passa a ser a primeira etapa 'em_andamento'. Quando ela
-- pulava para Costura Cabedal ou Aviamento, as etapas do ramo da palmilha que
-- ainda estavam pendentes viravam "concluído" com 0 de N pares, sem nenhum
-- apontamento (caso real: OP-2026-06228 · PV-00250, Corte de Tiras e
-- Acabamento Palmilha 0/360).
--
-- Agora: ao mudar o production_step, só fecha a etapa anterior que JÁ está
-- completa (quantidade processada >= planejada) ou que não tem quantidade
-- planejada (OP antiga, sem controle por par). Etapa com falta fica como está.
-- 'Pronto' continua fechando tudo (ação explícita de finalizar).
-- Nenhum dado é alterado por esta migration.
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.sync_order_stages_with_kanban()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF (TG_OP = 'UPDATE' AND OLD.production_step IS NOT DISTINCT FROM NEW.production_step) THEN
    RETURN NEW;
  END IF;

  IF NEW.production_step IS NOT NULL AND NEW.production_step != 'Pendente' THEN
    UPDATE public.order_stages
    SET status = 'concluido', completed_at = COALESCE(completed_at, NOW()), updated_at = NOW()
    WHERE order_id = NEW.id
      AND stage_order < (
        SELECT COALESCE(MIN(stage_order), 999)
        FROM public.order_stages
        WHERE order_id = NEW.id AND stage_name = NEW.production_step
      )
      AND status != 'concluido'
      -- etapas_nao_fecham_sem_quantidade: só fecha o que já está completo.
      AND (
        COALESCE(quantity_total, 0) <= 0
        OR COALESCE(quantity_processed, 0) >= quantity_total
      );

    UPDATE public.order_stages
    SET status = 'em_andamento', started_at = COALESCE(started_at, NOW()), updated_at = NOW()
    WHERE order_id = NEW.id
      AND stage_name = NEW.production_step
      AND status = 'pendente';
  END IF;

  IF NEW.production_step = 'Pronto' THEN
    UPDATE public.order_stages
    SET status = 'concluido', completed_at = COALESCE(completed_at, NOW()), updated_at = NOW()
    WHERE order_id = NEW.id
      AND status != 'concluido';

    NEW.status := 'Pronto';
  END IF;

  RETURN NEW;
END;
$function$;

COMMENT ON FUNCTION public.sync_order_stages_with_kanban() IS
  'Ao mudar production_step: fecha só etapas anteriores já completas (ou sem quantidade planejada) e abre a etapa atual. Não fecha etapa com falta de pares.';
