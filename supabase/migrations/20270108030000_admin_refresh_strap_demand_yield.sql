-- 20270108030000_admin_refresh_strap_demand_yield.sql (idempotente: CREATE OR REPLACE; sem tabela nova)
-- Motivo (PV-00268 / Meia Cana 10mm NL03): o motor congela o rendimento confirmado em
-- sale_order_strap_demands.confirmed_yield_snapshot + identity_snapshot.resolved. Quando o Leonardo corrige o
-- rendimento da receita (55 -> 52 m/m) a demanda corrente continua com 55, o preview acusa
-- "Identidade da receita congelada esta divergente" e a demanda fica suspensa, sem caminho pela tela.
--
-- admin_refresh_strap_demand_yield(p_demand_id, p_reason, p_correlation_id):
--   * so admin (ou service_role) e motivo obrigatorio (>= 5 caracteres);
--   * so age em demanda corrente, source_mode='internal', fulfilled_m = 0, sem compromisso externo
--     (strap_demand_has_external_commitment = false: OS enviada, custodia, recebimento ou perda);
--   * le o rendimento da MESMA receita congelada (recipe_id / recipe_version_snapshot): nao troca receita, variante,
--     base nem modo -- apenas confirmed_yield_m_per_m aprovado hoje nessa receita;
--   * atualiza confirmed_yield_snapshot, identity_snapshot.resolved.confirmed_yield_m_per_m (e .catalog quando existe)
--     e base_required_m = gross_required_m / rendimento;
--   * grava auditoria (action 'update', after_data.operation='admin_refresh_strap_demand_yield') em artisanal_strap_operational_audit_log (antes/depois, motivo, ator) -- tabela existente;
--   * enfileira o replanejamento do PV (enqueue_sale_order_strap_demands 'item_updated'); OC/OS so mudam quando o job
--     roda e dentro das regras normais do motor (OC nao travada, OS nao enviada);
--   * sem mudanca (rendimento ja igual) devolve replayed=true e nao audita nem enfileira.
-- Nao mexe em auto_motor_enabled nem em urgent_release_without_material.
CREATE OR REPLACE FUNCTION public.admin_refresh_strap_demand_yield(
  p_demand_id uuid,
  p_reason text,
  p_correlation_id uuid DEFAULT gen_random_uuid()
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_d public.sale_order_strap_demands%ROWTYPE;
  v_new numeric;
  v_ver integer;
  v_status text;
  v_before jsonb;
  v_ident jsonb;
  v_job uuid;
BEGIN
  IF auth.role() <> 'service_role'
     AND (v_uid IS NULL OR NOT public.has_role(v_uid, 'admin'::public.app_role)) THEN
    RAISE EXCEPTION 'Somente administrador pode atualizar o rendimento congelado da demanda de tira'
      USING ERRCODE = '42501';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 5 THEN
    RAISE EXCEPTION 'Informe o motivo (minimo 5 caracteres)';
  END IF;
  IF p_correlation_id IS NULL THEN
    RAISE EXCEPTION 'correlation_id obrigatorio';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('strap-pv-auto-intent', 0));
  SELECT * INTO v_d FROM public.sale_order_strap_demands WHERE id = p_demand_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Demanda de tira nao encontrada'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'strap-demand-source:sale_order:' || v_d.sale_order_id::text, 0));
  SELECT * INTO v_d FROM public.sale_order_strap_demands WHERE id = p_demand_id FOR UPDATE;

  IF NOT v_d.is_current THEN
    RAISE EXCEPTION 'Demanda nao e a corrente do item; atualize a corrente';
  END IF;
  IF v_d.source_mode IS DISTINCT FROM 'internal' THEN
    RAISE EXCEPTION 'So demanda de producao (internal) tem rendimento de napa congelado (modo atual: %)', v_d.source_mode;
  END IF;
  IF v_d.status IN ('cancelled', 'superseded', 'fulfilled', 'completed') THEN
    RAISE EXCEPTION 'Demanda em status % nao pode ser atualizada', v_d.status;
  END IF;
  IF coalesce(v_d.fulfilled_m, 0) <> 0 THEN
    RAISE EXCEPTION 'Demanda ja tem producao atendida (fulfilled_m=%); nao atualiza rendimento', v_d.fulfilled_m;
  END IF;
  IF public.strap_demand_has_external_commitment(v_d.id) THEN
    RAISE EXCEPTION 'Demanda ja tem OS enviada/custodia/recebimento/perda; nao atualiza rendimento';
  END IF;
  IF v_d.recipe_id IS NULL THEN
    RAISE EXCEPTION 'Demanda sem receita congelada';
  END IF;

  SELECT r.confirmed_yield_m_per_m, r.version, r.status
    INTO v_new, v_ver, v_status
    FROM public.artisanal_strap_recipes r
   WHERE r.id = v_d.recipe_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Receita congelada da demanda nao encontrada'; END IF;
  IF v_status <> 'approved' THEN
    RAISE EXCEPTION 'Receita da demanda nao esta aprovada (status %)', v_status;
  END IF;
  IF v_ver IS DISTINCT FROM v_d.recipe_version_snapshot THEN
    RAISE EXCEPTION 'Versao da receita (%) difere da congelada na demanda (%); use o fluxo normal de nova versao',
      v_ver, v_d.recipe_version_snapshot;
  END IF;
  IF v_new IS NULL OR NOT (v_new > 0) THEN
    RAISE EXCEPTION 'Receita sem rendimento confirmado maior que zero';
  END IF;

  IF v_d.confirmed_yield_snapshot IS NOT DISTINCT FROM v_new THEN
    RETURN jsonb_build_object('ok', true, 'replayed', true, 'demand_id', v_d.id,
      'yield', v_new, 'message', 'Rendimento da demanda ja esta igual ao da receita');
  END IF;

  v_before := jsonb_build_object(
    'confirmed_yield_snapshot', v_d.confirmed_yield_snapshot,
    'base_required_m', v_d.base_required_m,
    'status', v_d.status,
    'identity_yield', v_d.identity_snapshot #> '{resolved,confirmed_yield_m_per_m}');

  v_ident := jsonb_set(coalesce(v_d.identity_snapshot, '{}'::jsonb),
                       '{resolved,confirmed_yield_m_per_m}', to_jsonb(v_new), true);
  v_ident := jsonb_set(v_ident, '{resolved,base_required_m}',
                       to_jsonb(v_d.gross_required_m / v_new), true);
  IF v_ident #> '{resolved,catalog}' IS NOT NULL
     AND (v_ident #> '{resolved,catalog}') ? 'confirmed_yield_m_per_m' THEN
    v_ident := jsonb_set(v_ident, '{resolved,catalog,confirmed_yield_m_per_m}', to_jsonb(v_new), false);
  END IF;

  PERFORM pg_catalog.set_config('app.strap_engine_write', '1', true);
  UPDATE public.sale_order_strap_demands
     SET confirmed_yield_snapshot = v_new,
         identity_snapshot = v_ident,
         base_required_m = v_d.gross_required_m / v_new,
         updated_at = now()
   WHERE id = v_d.id;

  INSERT INTO public.artisanal_strap_operational_audit_log
    (entity_type, entity_id, action, before_data, after_data, reason, correlation_id, actor_id)
  VALUES ('sale_order_strap_demand', v_d.id, 'update', v_before,
          jsonb_build_object('operation', 'admin_refresh_strap_demand_yield',
                             'confirmed_yield_snapshot', v_new,
                             'base_required_m', v_d.gross_required_m / v_new,
                             'recipe_id', v_d.recipe_id, 'recipe_version', v_ver),
          btrim(p_reason), p_correlation_id, v_uid);

  v_job := public.enqueue_sale_order_strap_demands(v_d.sale_order_id, 'item_updated', p_correlation_id);

  RETURN jsonb_build_object('ok', true, 'replayed', false, 'demand_id', v_d.id,
    'yield_before', v_before->'confirmed_yield_snapshot', 'yield_after', v_new,
    'base_required_m_after', v_d.gross_required_m / v_new, 'job_id', v_job);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_refresh_strap_demand_yield(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_refresh_strap_demand_yield(uuid, text, uuid) TO authenticated, service_role;

-- Sem tabela nova (auditoria reutiliza artisanal_strap_operational_audit_log) => aplicar_bloqueio_operador_corte() nao se aplica.
