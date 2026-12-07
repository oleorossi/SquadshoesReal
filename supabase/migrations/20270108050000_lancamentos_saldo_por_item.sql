-- ════════════════════════════════════════════════════════════════════════════
-- Lançamentos: saldo por item (talão e setor), status por item e fechamento
-- dos talões quando o setor conclui fora do Lançar.
--
--  F1  apontar_talao_lote limita cada item ao que falta NO TALÃO (grade − feito)
--      e pula com aviso o item que já está cheio, sem derrubar o lote.
--  F2  com limitar/fechar, cada item roda num savepoint: erro de regra
--      (P0001 / 22023 — sequência, setor concluído, teto do Ateliê, talão cheio)
--      pula só aquele item e volta em results[].status = 'pulado' + motivo.
--      Permissão (42501) e confirmação (P0900) continuam valendo pro lote todo.
--  F3  setores por faixa de faca (knife_range) entram no limite ao saldo do
--      setor; limitar ao saldo SEMPRE fecha o que já foi lançado antes dos
--      talões; item que não grava nada volta 'sem_saldo' com motivo (nada
--      de 0 em silêncio).
--  F4/F5  setor que passa a concluído (Finalizar no "Por setor", Ateliê, etc.)
--      ou talão novo numa OP com setor já concluído grava linhas de fechamento
--      por talão (quantity 0, origem 'legado', com usuário). Só daqui pra frente:
--      esta migration NÃO mexe em nenhum dado existente.
--  F6  desfazer/estorno que zera o setor volta o setor a 'pendente';
--      papel 'consulta' (sem allow-list granular) deixa de apontar;
--      histórico esconde por padrão as linhas "TESTE AGENTE SEQUENCIA" (só
--      filtro de exibição, nada é apagado; p_incluir_testes = true mostra).
--
-- Idempotente: só CREATE OR REPLACE / DROP ... IF EXISTS / DROP TRIGGER IF EXISTS.
-- Nenhuma tabela nova (por isso não há aplicar_bloqueio_operador_corte aqui;
-- a chamada no fim é só reforço idempotente das policies existentes).
-- ════════════════════════════════════════════════════════════════════════════

-- ── F1 · F2 · F3 ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.apontar_talao_lote(
  p_batch_id uuid,
  p_origin text,
  p_items jsonb,
  p_confirmed_warnings text[] DEFAULT NULL::text[],
  p_limitar_ao_saldo boolean DEFAULT false,
  p_fechar_ja_lancado boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_item jsonb;
  v_idx integer := 0;
  v_req uuid;
  v_res jsonb;
  v_results jsonb := '[]'::jsonb;
  v_warnings jsonb := '[]'::jsonb;
  v_avisos jsonb := '[]'::jsonb;
  v_n integer;
  v_sizes jsonb;
  v_pedido integer;
  v_lancado integer;
  v_tot_pedido integer := 0;
  v_tot_lancado integer := 0;
  v_order uuid;
  v_stage text;
  v_mode text;
  v_caps jsonb;
  v_pending jsonb;
  v_remaining integer;
  v_k text;
  v_v integer;
  v_take integer;
  v_has_neg boolean;
  v_clamped jsonb;
  v_clamp boolean;
  v_fechar boolean;
  v_elegivel boolean;
  v_req_sizes jsonb;
  v_fecha jsonb;
  v_fechado integer;
  v_tot_fechado integer := 0;
  v_gap jsonb;
  v_gap_total integer;
  v_os_id uuid;
  v_os_name text;
  v_os_status text;
  v_lot uuid;
  v_lot_n integer;
  v_lot_grade jsonb;
  v_lot_done jsonb;
  v_rem integer;
  v_talao_cap integer;
  v_status text;
  v_motivo text;
  v_rotulo text;
  v_pulados integer := 0;
BEGIN
  v_clamp := COALESCE(p_limitar_ao_saldo, false) OR COALESCE(p_fechar_ja_lancado, false);
  -- F3: limitar ao saldo sempre fecha o que já foi lançado antes dos talões.
  v_fechar := v_clamp;
  IF auth.uid() IS NULL AND current_user NOT IN ('postgres', 'service_role') THEN
    RAISE EXCEPTION 'Sem sessão' USING ERRCODE = '42501';
  END IF;
  IF p_batch_id IS NULL THEN
    RAISE EXCEPTION 'batch_id é obrigatório' USING ERRCODE = '22004';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Nada para lançar' USING ERRCODE = '22023';
  END IF;
  v_n := jsonb_array_length(p_items);
  IF v_n > 200 THEN
    RAISE EXCEPTION 'Lote grande demais (% itens; máximo 200)', v_n USING ERRCODE = '22023';
  END IF;

  -- Duas chamadas do mesmo lote (toque duplo) esperam uma pela outra.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('apontar-talao-lote:' || p_batch_id::text, 0));

  BEGIN
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
      v_idx := v_idx + 1;
      v_req := pg_catalog.md5(p_batch_id::text || ':' || v_idx::text)::uuid;
      v_sizes := COALESCE(v_item -> 'sizes', '{}'::jsonb);
      SELECT COALESCE(SUM(trunc((e.value)::numeric)), 0)::integer INTO v_pedido
        FROM jsonb_each_text(v_sizes) e
       WHERE left(e.key, 1) <> '_' AND e.value ~ '^-?[0-9]+(\.[0-9]+)?$';

      v_req_sizes := v_sizes;
      v_elegivel := false;
      v_fecha := '{}'::jsonb;
      v_fechado := 0;
      v_status := 'lancado';
      v_motivo := NULL;
      v_lot := (v_item ->> 'lot_id')::uuid;
      v_stage := v_item ->> 'stage_name';
      v_order := NULL;
      v_lot_n := NULL;
      v_talao_cap := NULL;
      v_res := NULL;

      IF v_clamp AND v_pedido > 0 THEN
        SELECT l.order_id, l.lot_number, l.grade INTO v_order, v_lot_n, v_lot_grade
          FROM public.order_lots l WHERE l.id = v_lot;
        SELECT CASE
                 WHEN COALESCE(bool_or(s.point_by_size_mode = 'knife_range'), false) THEN 'knife_range'
                 WHEN COALESCE(bool_or(s.point_by_size), false)
                   OR COALESCE(bool_or(s.point_by_size_mode = 'size'), false) THEN 'size'
                 ELSE 'total'
               END
          INTO v_mode
          FROM public.sector_settings s
         WHERE public.canonical_stage_name(s.sector) = public.canonical_stage_name(v_stage);
        SELECT bool_or(trunc((e.value)::numeric) < 0) INTO v_has_neg
          FROM jsonb_each_text(v_sizes) e
         WHERE left(e.key, 1) <> '_' AND e.value ~ '^-?[0-9]+(\.[0-9]+)?$';

        IF v_order IS NOT NULL AND NOT COALESCE(v_has_neg, false) THEN
          -- F1: nunca passa do que falta no talão (grade − já feito neste setor).
          v_lot_done := public.talao_stage_done(v_lot, v_stage);
          v_clamped := '{}'::jsonb;
          v_talao_cap := 0;
          FOR v_k, v_v IN
            SELECT e.key, trunc((e.value)::numeric)::integer
              FROM jsonb_each_text(v_sizes) e
             WHERE left(e.key, 1) <> '_' AND e.value ~ '^-?[0-9]+(\.[0-9]+)?$'
          LOOP
            IF v_v <= 0 THEN CONTINUE; END IF;
            v_rem := GREATEST(COALESCE((v_lot_grade ->> v_k)::integer, 0)
                              - COALESCE((v_lot_done ->> v_k)::integer, 0), 0);
            v_take := LEAST(v_v, v_rem);
            IF v_take > 0 THEN
              v_clamped := jsonb_set(v_clamped, ARRAY[v_k], to_jsonb(v_take));
              v_talao_cap := v_talao_cap + v_take;
            END IF;
          END LOOP;
          v_sizes := v_clamped;

          -- Saldo do setor na OP (size, total e — F3 — faixa de faca).
          v_caps := public.pointing_size_caps(v_order, v_stage);
          v_remaining := COALESCE((v_caps ->> 'pair_remaining')::integer, 0);
          v_pending := COALESCE(v_caps -> 'pending', '{}'::jsonb);
          v_clamped := '{}'::jsonb;
          v_lancado := 0;
          FOR v_k, v_v IN
            SELECT e.key, trunc((e.value)::numeric)::integer FROM jsonb_each_text(v_sizes) e
          LOOP
            v_take := v_v;
            IF v_mode = 'size' THEN
              v_take := LEAST(v_v, COALESCE((v_pending ->> v_k)::integer, 0));
            END IF;
            IF v_take > 0 THEN
              v_clamped := jsonb_set(v_clamped, ARRAY[v_k], to_jsonb(v_take));
              v_lancado := v_lancado + v_take;
            END IF;
          END LOOP;
          IF v_lancado > v_remaining THEN
            IF v_remaining <= 0 THEN
              v_clamped := '{}'::jsonb;
            ELSE
              v_clamped := public.scale_grade_to_total(v_clamped, v_remaining);
            END IF;
          END IF;
          SELECT COALESCE(SUM(trunc((e.value)::numeric)), 0)::integer INTO v_lancado
            FROM jsonb_each_text(v_clamped) e WHERE left(e.key, 1) <> '_';
          v_sizes := v_clamped;
          v_elegivel := true;
        ELSE
          v_lancado := v_pedido;
        END IF;
      ELSE
        v_lancado := v_pedido;
      END IF;

      v_rotulo := COALESCE(v_stage, '?') || CASE WHEN v_lot_n IS NOT NULL THEN ' · T' || v_lot_n::text ELSE '' END;

      IF NOT v_clamp THEN
        -- Sem limitar: comportamento antigo (atômico — qualquer erro derruba o lote).
        v_res := public.apontar_talao_registrado(
          v_lot, v_stage, v_sizes, v_req, p_batch_id, p_origin, NULL, p_confirmed_warnings);
        IF COALESCE((v_res ->> 'needs_confirmation')::boolean, false) THEN
          v_warnings := v_warnings || COALESCE(v_res -> 'warnings', '[]'::jsonb);
          RAISE EXCEPTION 'lote precisa de confirmação' USING ERRCODE = 'P0900';
        END IF;
      ELSIF v_lancado > 0 THEN
        -- F2: cada item no seu savepoint; regra de negócio pula só este item.
        BEGIN
          v_res := public.apontar_talao_registrado(
            v_lot, v_stage, v_sizes, v_req, p_batch_id, p_origin, NULL, p_confirmed_warnings);
          IF COALESCE((v_res ->> 'needs_confirmation')::boolean, false) THEN
            v_warnings := v_warnings || COALESCE(v_res -> 'warnings', '[]'::jsonb);
            RAISE EXCEPTION 'lote precisa de confirmação' USING ERRCODE = 'P0900';
          END IF;
        EXCEPTION
          WHEN SQLSTATE 'P0900' THEN RAISE;
          WHEN SQLSTATE 'P0001' OR SQLSTATE '22023' THEN
            v_status := 'pulado';
            v_motivo := SQLERRM;
            v_res := NULL;
            v_lancado := 0;
            v_sizes := '{}'::jsonb;
        END;
      END IF;

      -- Excedente além do saldo: fecha como "já lançado antes dos talões" (quantity = 0).
      IF v_fechar AND v_elegivel AND v_pedido > v_lancado THEN
        IF NOT public.can_execute_production_pointing() THEN
          RAISE EXCEPTION USING ERRCODE = '42501',
            MESSAGE = 'Permission denied: usuário sem permissão de edição para apontar produção';
        END IF;
        SELECT os.id, os.stage_name, os.status INTO v_os_id, v_os_name, v_os_status
          FROM public.order_stages os
         WHERE os.order_id = v_order
           AND public.canonical_stage_name(os.stage_name) = public.canonical_stage_name(v_stage)
         ORDER BY os.created_at
         LIMIT 1;
        IF v_os_id IS NOT NULL THEN
          BEGIN
            -- Serializa com outros lançamentos do mesmo talão.
            PERFORM 1 FROM public.order_lots l WHERE l.id = v_lot FOR UPDATE;
            v_gap := public.pointing_legacy_gap(v_order, v_stage);
            v_gap_total := COALESCE((v_gap ->> 'total')::integer, 0);
            FOR v_k, v_v IN
              SELECT e.key, trunc((e.value)::numeric)::integer
                FROM jsonb_each_text(v_req_sizes) e
               WHERE left(e.key, 1) <> '_' AND e.value ~ '^-?[0-9]+(\.[0-9]+)?$'
            LOOP
              v_take := v_v - COALESCE((v_sizes ->> v_k)::integer, 0);
              IF v_take <= 0 THEN CONTINUE; END IF;
              SELECT GREATEST(COALESCE((l.grade ->> v_k)::integer, 0)
                     - COALESCE((public.talao_stage_done(l.id, v_stage) ->> v_k)::integer, 0), 0)
                INTO v_rem
                FROM public.order_lots l WHERE l.id = v_lot;
              v_take := LEAST(v_take, COALESCE(v_rem, 0));
              -- Setor concluído: tudo que falta no talão já foi feito (gap total limita).
              IF v_mode = 'size' AND v_os_status IS DISTINCT FROM 'concluido' THEN
                v_take := LEAST(v_take, COALESCE((v_gap -> 'per_size' ->> v_k)::integer, 0));
              END IF;
              IF v_take > 0 THEN
                v_fecha := jsonb_set(v_fecha, ARRAY[v_k], to_jsonb(v_take));
                v_fechado := v_fechado + v_take;
              END IF;
            END LOOP;
            IF v_fechado > v_gap_total THEN
              IF v_gap_total <= 0 THEN
                v_fecha := '{}'::jsonb;
              ELSE
                v_fecha := public.scale_grade_to_total(v_fecha, v_gap_total);
              END IF;
              SELECT COALESCE(SUM(trunc((e.value)::numeric)), 0)::integer INTO v_fechado
                FROM jsonb_each_text(v_fecha) e WHERE left(e.key, 1) <> '_';
            END IF;
            IF v_fechado > 0 THEN
              INSERT INTO public.production_pointings (
                id, order_id, order_stage_id, stage_name, quantity, note,
                order_lot_id, lot_size_breakdown, launch_origin
              ) VALUES (
                pg_catalog.md5(p_batch_id::text || ':' || v_idx::text || ':fecha')::uuid,
                v_order, v_os_id, v_os_name, 0,
                'Fechado sem somar pares: ' || v_fechado::text || ' pares já lançados antes dos talões (lote ' || p_batch_id::text || ')',
                v_lot, v_fecha, 'legado'
              ) ON CONFLICT (id) DO NOTHING;
            END IF;
          EXCEPTION
            WHEN SQLSTATE 'P0001' OR SQLSTATE '22023' THEN
              v_fecha := '{}'::jsonb;
              v_fechado := 0;
              IF v_motivo IS NULL THEN v_motivo := SQLERRM; END IF;
          END;
        END IF;
      END IF;

      IF v_clamp AND v_pedido > 0 THEN
        IF v_status = 'pulado' THEN
          NULL;
        ELSIF v_lancado <= 0 AND v_fechado > 0 THEN
          v_status := 'fechado';
          v_motivo := COALESCE(v_motivo, v_fechado::text || ' pares já estavam lançados no setor (antes dos talões): só fechou o talão.');
        ELSIF v_lancado <= 0 THEN
          v_status := 'sem_saldo';
          v_motivo := COALESCE(v_motivo, CASE
            WHEN v_talao_cap IS NOT NULL AND v_talao_cap <= 0 THEN 'o talão já está completo neste setor.'
            ELSE 'o setor não tem saldo para estes pares.' END);
        ELSIF v_lancado < v_pedido THEN
          v_status := 'limitado';
          v_motivo := COALESCE(v_motivo, 'lançou ' || v_lancado::text || ' de ' || v_pedido::text
            || ' pares (o resto passava do saldo)' || CASE WHEN v_fechado > 0 THEN '; fechou ' || v_fechado::text || ' já lançados antes' ELSE '' END || '.');
        END IF;
        IF v_status <> 'lancado' THEN
          v_avisos := v_avisos || jsonb_build_array(jsonb_build_object(
            'status', v_status, 'rotulo', v_rotulo, 'mensagem', v_rotulo || ': ' || v_motivo));
        END IF;
        IF v_status IN ('pulado', 'sem_saldo') THEN v_pulados := v_pulados + 1; END IF;
      END IF;

      v_tot_pedido := v_tot_pedido + GREATEST(v_pedido, 0);
      v_tot_lancado := v_tot_lancado + GREATEST(v_lancado, 0);
      v_tot_fechado := v_tot_fechado + v_fechado;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'lot_id', v_item ->> 'lot_id',
        'stage_name', v_stage,
        'lot_done', CASE WHEN v_res IS NULL THEN NULL ELSE v_res -> 'lot_done' END,
        'sizes', v_sizes,
        'pedido', v_pedido,
        'lancado', v_lancado,
        'fechado', v_fechado,
        'sizes_fechado', v_fecha,
        'status', v_status,
        'motivo', v_motivo));
    END LOOP;
  EXCEPTION WHEN SQLSTATE 'P0900' THEN
    RETURN jsonb_build_object(
      'success', false,
      'needs_confirmation', true,
      'warnings', (SELECT COALESCE(jsonb_agg(DISTINCT w), '[]'::jsonb) FROM jsonb_array_elements(v_warnings) w),
      'batch_id', p_batch_id);
  END;

  RETURN jsonb_build_object(
    'success', true,
    'batch_id', p_batch_id,
    'itens', v_n,
    'limitado', v_clamp AND v_tot_lancado < v_tot_pedido,
    'pares_pedidos', v_tot_pedido,
    'pares_lancados', v_tot_lancado,
    'pares_fechados', v_tot_fechado,
    'pulados', v_pulados,
    'avisos', v_avisos,
    'results', v_results);
END;
$$;

REVOKE ALL ON FUNCTION public.apontar_talao_lote(uuid, text, jsonb, text[], boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apontar_talao_lote(uuid, text, jsonb, text[], boolean, boolean) TO authenticated, service_role;

-- ── F6 · desfazer que zera o setor volta a 'pendente' ───────────────────────
-- (cópia fiel da versão em produção; muda só o CASE de status e o started_at)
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
           -- Desfazer/estorno que zera o setor: volta a pendente (não fica "em andamento" com 0).
           WHEN COALESCE(p_quantity, 0) < 0 AND v_stage_processed <= 0 THEN 'pendente'
           WHEN v_reopening AND v_stage_processed < v_stage.quantity_total THEN 'em_andamento'
           WHEN status = 'pendente' THEN 'em_andamento'
           ELSE status END,
         completed_at = CASE WHEN v_reopening AND v_stage_processed < v_stage.quantity_total
                             THEN NULL ELSE completed_at END,
         completed_by = CASE WHEN v_reopening AND v_stage_processed < v_stage.quantity_total
                             THEN NULL ELSE completed_by END,
         started_at = CASE WHEN COALESCE(p_quantity, 0) < 0 AND v_stage_processed <= 0
                           THEN NULL ELSE COALESCE(started_at, now()) END,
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

REVOKE ALL ON FUNCTION public.apontar_producao_setor_impl(uuid, text, integer, uuid, text, boolean, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apontar_producao_setor_impl(uuid, text, integer, uuid, text, boolean, text[]) TO service_role;

-- ── F6 · papel 'consulta' não aponta ────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.can_execute_production_pointing()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_has_granular boolean := false;
  v_so_consulta boolean := false;
BEGIN
  IF v_user_id IS NOT NULL
     AND COALESCE(pg_catalog.current_setting('app.modo_corte_operador', true), '') = v_user_id::text
     AND public.is_cutting_operator_restricted() THEN
    RETURN true;
  END IF;

  IF v_user_id IS NULL OR NOT public.is_approved_user() THEN
    RETURN false;
  END IF;

  -- Admin ignora allow-list granular, igual ao `isActionAllowed` do frontend.
  IF EXISTS (
    SELECT 1
      FROM public.user_roles ur
     WHERE ur.user_id = v_user_id
       AND ur.role::text = 'admin'
  ) THEN
    RETURN true;
  END IF;

  -- Só rows que CONCEDEM visualização ativam o modo granular. Rows negativas
  -- isoladas não desligam o RBAC legado no frontend e não desligam aqui.
  SELECT EXISTS (
    SELECT 1
      FROM public.user_permissions up
     WHERE up.user_id = v_user_id
       AND up.can_view
  ) INTO v_has_granular;

  -- Papel 'consulta' sozinho (sem gerente/produção) é só leitura: aponta apenas
  -- com grant EXPLÍCITO de edição por tela; grant legado por módulo e o
  -- "ver ⇒ agir" do RBAC não valem para ele.
  SELECT EXISTS (SELECT 1 FROM public.user_roles ur
                  WHERE ur.user_id = v_user_id AND ur.role::text = 'consulta')
     AND NOT EXISTS (SELECT 1 FROM public.user_roles ur
                      WHERE ur.user_id = v_user_id AND ur.role::text IN ('gerente', 'producao'))
    INTO v_so_consulta;

  IF v_has_granular AND v_so_consulta THEN
    RETURN EXISTS (
      SELECT 1
        FROM public.user_permissions up
       WHERE up.user_id = v_user_id
         AND up.can_view
         AND up.can_edit
         AND up.module IN ('/producao/kanban', '/producao/apontamento', '/producao/analises', '/orders')
    );
  END IF;

  IF v_has_granular THEN
    RETURN EXISTS (
      SELECT 1
        FROM public.user_permissions up
       WHERE up.user_id = v_user_id
         AND up.can_view
         AND (
           -- Grant legado por módulo: a UI mantém ações liberadas por
           -- retrocompatibilidade, mesmo sem flags CRUD por path.
           up.module IN ('producao', 'ordens')
           OR (
             up.module IN (
               '/producao/kanban',
               '/producao/apontamento',
               '/producao/analises',
               '/orders'
             )
             AND up.can_edit
           )
         )
    );
  END IF;

  -- Sem allow-list: espelha ROLE_MODULES + a regra histórica "ver ⇒ agir",
  -- MENOS o papel 'consulta' (só leitura: vê a produção, não aponta).
  RETURN EXISTS (
    SELECT 1
      FROM public.user_roles ur
     WHERE ur.user_id = v_user_id
       AND ur.role::text IN ('gerente', 'producao')
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.can_execute_production_pointing() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_execute_production_pointing() TO service_role;

-- ── F6 · histórico esconde linhas de teste antigas (filtro de exibição) ─────
DROP FUNCTION IF EXISTS public.get_historico_lancamentos(timestamp with time zone, timestamp with time zone, uuid, text, text, integer);
CREATE OR REPLACE FUNCTION public.get_historico_lancamentos(p_desde timestamp with time zone, p_ate timestamp with time zone, p_user_id uuid DEFAULT NULL::uuid, p_setor text DEFAULT NULL::text, p_busca text DEFAULT NULL::text, p_limite integer DEFAULT 500, p_incluir_testes boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_busca text := NULLIF(btrim(COALESCE(p_busca, '')), '');
  v_lim integer := LEAST(GREATEST(COALESCE(p_limite, 500), 1), 2000);
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Histórico de lançamentos: só administrador.' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'rows', COALESCE((
      SELECT jsonb_agg(r ORDER BY (r ->> 'created_at') DESC)
        FROM (
          SELECT jsonb_build_object(
                   'id', pp.id,
                   'batch_key', COALESCE(pp.launch_batch_id, pp.id),
                   'launch_batch_id', pp.launch_batch_id,
                   'origin', pp.launch_origin,
                   'reverses_batch_id', pp.reverses_batch_id,
                   'created_at', pp.created_at,
                   'user_id', pp.created_by,
                   'user_name', COALESCE(NULLIF(btrim(pr.full_name), ''), pr.email),
                   'user_roles', (SELECT COALESCE(jsonb_agg(ur.role::text ORDER BY ur.role::text), '[]'::jsonb)
                                    FROM public.user_roles ur WHERE ur.user_id = pp.created_by),
                   'operator_sectors', to_jsonb(public.operator_scope_sectors(pp.created_by)),
                   'stage', pp.stage_name,
                   'quantity', pp.quantity,
                   'sizes', COALESCE(pp.lot_size_breakdown, pp.size_breakdown),
                   'note', pp.note,
                   'order_id', pp.order_id,
                   'op', o.order_number,
                   'pv', so.order_number,
                   'ref', ts.name,
                   'color', o.color,
                   'lot_id', pp.order_lot_id,
                   'lot_n', ol.lot_number,
                   'reversed', EXISTS (SELECT 1 FROM public.production_pointings x
                                        WHERE x.reverses_batch_id = COALESCE(pp.launch_batch_id, pp.id))
                 ) AS r
            FROM public.production_pointings pp
            LEFT JOIN public.profiles pr ON pr.id = pp.created_by
            LEFT JOIN public.orders o ON o.id = pp.order_id
            LEFT JOIN public.sale_orders so ON so.id = o.sale_order_id
            LEFT JOIN public.technical_sheets ts ON ts.id = o.reference_id
            LEFT JOIN public.order_lots ol ON ol.id = pp.order_lot_id
           WHERE pp.created_at >= COALESCE(p_desde, now() - interval '7 days')
             AND pp.created_at < COALESCE(p_ate, now() + interval '1 day')
             AND (p_user_id IS NULL OR pp.created_by = p_user_id)
             AND (p_setor IS NULL OR public.canonical_stage_name(pp.stage_name) = public.canonical_stage_name(p_setor))
             -- Linhas de teste antigas (E2E de out/2026): só escondidas da tela, nunca apagadas.
             AND (COALESCE(p_incluir_testes, false) OR pp.note IS NULL
                  OR pp.note NOT ILIKE 'TESTE AGENTE SEQUENCIA%')
             AND (v_busca IS NULL OR concat_ws(' ', o.order_number, so.order_number, ts.name, o.color,
                                               so.client_name, pp.note) ILIKE '%' || v_busca || '%')
           ORDER BY pp.created_at DESC
           LIMIT v_lim
        ) q), '[]'::jsonb),
    'users', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', COALESCE(NULLIF(btrim(p.full_name), ''), p.email))
                       ORDER BY COALESCE(NULLIF(btrim(p.full_name), ''), p.email))
        FROM public.profiles p
       WHERE EXISTS (SELECT 1 FROM public.production_pointings x WHERE x.created_by = p.id)), '[]'::jsonb),
    'limit', v_lim
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_historico_lancamentos(timestamp with time zone, timestamp with time zone, uuid, text, text, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_historico_lancamentos(timestamp with time zone, timestamp with time zone, uuid, text, text, integer, boolean) TO authenticated, service_role;

-- ── F4 · F5 · setor concluído fora do Lançar fecha os talões ────────────────
-- Grava, por talão, uma linha de fechamento (quantity = 0, origem 'legado',
-- lot_size_breakdown = o que faltava) para que Lançar/Fluxo por talão batam com
-- o Quadro/Por setor. Limitado por pointing_legacy_gap (nunca fecha além do
-- que o setor registrou na OP). Nunca derruba a operação que concluiu o setor:
-- qualquer erro vira WARNING e nada é gravado.
CREATE OR REPLACE FUNCTION public.fechar_taloes_setor_concluido(
  p_order_id uuid,
  p_stage_name text,
  p_lot_id uuid DEFAULT NULL,
  p_motivo text DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_os record;
  v_gap jsonb;
  v_gap_total integer;
  v_lot record;
  v_done jsonb;
  v_fecha jsonb;
  v_sum integer;
  v_k text;
  v_v integer;
  v_take integer;
  v_tot integer := 0;
  v_meta text;
  v_user uuid;
  v_motivo text;
BEGIN
  IF p_order_id IS NULL OR p_stage_name IS NULL THEN RETURN 0; END IF;

  SELECT os.id, os.stage_name, os.status, os.completed_by, os.observations
    INTO v_os
    FROM public.order_stages os
   WHERE os.order_id = p_order_id
     AND public.canonical_stage_name(os.stage_name) = public.canonical_stage_name(p_stage_name)
   ORDER BY (os.stage_name = p_stage_name) DESC, os.created_at
   LIMIT 1;
  IF NOT FOUND OR v_os.status IS DISTINCT FROM 'concluido' THEN RETURN 0; END IF;

  -- Talões sem grade não têm o que fechar.
  IF NOT EXISTS (SELECT 1 FROM public.order_lots l
                  WHERE l.order_id = p_order_id AND l.status <> 'cancelled' AND l.grade IS NOT NULL
                    AND (p_lot_id IS NULL OR l.id = p_lot_id)) THEN
    RETURN 0;
  END IF;

  v_user := COALESCE(auth.uid(), v_os.completed_by);
  v_motivo := COALESCE(NULLIF(btrim(p_motivo), ''),
    CASE WHEN COALESCE(pg_catalog.current_setting('app.atelier_stage_sync', true), '') = '1'
              OR COALESCE(v_os.observations, '') ILIKE '%Ateliê%'
         THEN 'setor concluído pelo Ateliê'
         ELSE 'setor finalizado sem talão' END);

  -- Não deixa o metadado de um lançamento em curso "grudar" nestas linhas.
  v_meta := pg_catalog.current_setting('app.pointing_meta', true);
  PERFORM pg_catalog.set_config('app.pointing_meta', '', true);
  BEGIN
    v_gap := public.pointing_legacy_gap(p_order_id, v_os.stage_name);
    v_gap_total := COALESCE((v_gap ->> 'total')::integer, 0);

    FOR v_lot IN
      SELECT l.id, l.grade
        FROM public.order_lots l
       WHERE l.order_id = p_order_id
         AND l.status <> 'cancelled'
         AND l.grade IS NOT NULL
         AND (p_lot_id IS NULL OR l.id = p_lot_id)
       ORDER BY l.lot_number, l.id
       FOR UPDATE
    LOOP
      EXIT WHEN v_gap_total <= 0;
      v_done := public.talao_stage_done(v_lot.id, v_os.stage_name);
      v_fecha := '{}'::jsonb;
      v_sum := 0;
      FOR v_k, v_v IN
        SELECT g.key, (g.value)::integer FROM jsonb_each_text(v_lot.grade) g
         WHERE left(g.key, 1) <> '_' AND g.value ~ '^[0-9]+$'
         ORDER BY g.key
      LOOP
        v_take := LEAST(GREATEST(v_v - COALESCE((v_done ->> v_k)::integer, 0), 0), v_gap_total - v_sum);
        IF v_take > 0 THEN
          v_fecha := jsonb_set(v_fecha, ARRAY[v_k], to_jsonb(v_take));
          v_sum := v_sum + v_take;
        END IF;
      END LOOP;
      IF v_sum > 0 THEN
        INSERT INTO public.production_pointings (
          order_id, order_stage_id, stage_name, quantity, note,
          order_lot_id, lot_size_breakdown, launch_origin, created_by
        ) VALUES (
          p_order_id, v_os.id, v_os.stage_name, 0,
          'Fechado sem somar pares: ' || v_sum::text || ' pares — ' || v_motivo,
          v_lot.id, v_fecha, 'legado', v_user
        );
        v_tot := v_tot + v_sum;
        v_gap_total := v_gap_total - v_sum;
      END IF;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_catalog.set_config('app.pointing_meta', COALESCE(v_meta, ''), true);
    RAISE WARNING 'fechar_taloes_setor_concluido(%, %): % (%)', p_order_id, p_stage_name, SQLERRM, SQLSTATE;
    RETURN 0;
  END;
  PERFORM pg_catalog.set_config('app.pointing_meta', COALESCE(v_meta, ''), true);
  RETURN v_tot;
END;
$$;

REVOKE ALL ON FUNCTION public.fechar_taloes_setor_concluido(uuid, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fechar_taloes_setor_concluido(uuid, text, uuid, text) TO service_role;

-- Setor passou a concluído (Finalizar no "Por setor", Kanban, Ateliê, último talão…).
CREATE OR REPLACE FUNCTION public.tg_fechar_taloes_ao_concluir_setor()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'concluido'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'concluido') THEN
    PERFORM public.fechar_taloes_setor_concluido(NEW.order_id, NEW.stage_name, NULL, NULL);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.tg_fechar_taloes_ao_concluir_setor() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_zz_fechar_taloes_ao_concluir_setor ON public.order_stages;
CREATE TRIGGER trg_zz_fechar_taloes_ao_concluir_setor
  AFTER INSERT OR UPDATE OF status ON public.order_stages
  FOR EACH ROW
  WHEN (NEW.status = 'concluido')
  EXECUTE FUNCTION public.tg_fechar_taloes_ao_concluir_setor();

-- Talão novo numa OP que já tem setor concluído (ex.: Ateliê fez Costura antes dos talões).
CREATE OR REPLACE FUNCTION public.tg_fechar_talao_novo_setores_concluidos()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  r record;
BEGIN
  IF NEW.grade IS NULL OR NEW.status = 'cancelled' THEN RETURN NULL; END IF;
  FOR r IN
    SELECT os.stage_name FROM public.order_stages os
     WHERE os.order_id = NEW.order_id AND os.status = 'concluido'
     ORDER BY os.stage_order, os.id
  LOOP
    PERFORM public.fechar_taloes_setor_concluido(NEW.order_id, r.stage_name, NEW.id, NULL);
  END LOOP;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.tg_fechar_talao_novo_setores_concluidos() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_zz_fechar_talao_novo_setores_concluidos ON public.order_lots;
CREATE TRIGGER trg_zz_fechar_talao_novo_setores_concluidos
  AFTER INSERT ON public.order_lots
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_fechar_talao_novo_setores_concluidos();

-- Reforço idempotente (nenhuma tabela nova nesta migration).
SELECT public.aplicar_bloqueio_operador_corte();
