-- Estorno e correção de lançamento por setor (Gestão).
--
-- O que esta migration faz (só schema e funções — nenhum UPDATE/DELETE de dado de produção,
-- nenhum setval):
--   1. estornar_lancamento_setores: estorna um ou mais setores de um lote, reusando
--      apontar_talao_registrado com origem 'estorno_admin'. Idempotente pelo
--      client_request_id. Grava o motivo. Admin estorna qualquer um. Encarregado
--      (papel gerente) só o próprio, em até 24 horas, e só se nenhum setor seguinte
--      ainda tiver saldo. Se um setor seguinte ficou com mais pares do que o saldo
--      novo, devolve SETORES_SEGUINTES (a tela oferece desfazer esses também).
--      OP finalizada, faturada ou expedida não estorna.
--   2. corrigir_fichas_setor: leva o setor a N fichas gerando o estorno da diferença.
--      Não faz UPDATE direto em order_stages.
--   3. get_historico_lancamentos marca estorno por setor (e talão), não pelo lote inteiro.
--   4. get_lancamentos_da_op: a lista da OP na Gestão.
--   5. Solado: fatia pending_reconciliation ligada ao lançamento é cancelada (não apagada)
--      e a quantidade e a grade voltam para a reserva-mãe. Saída em stock_movements
--      volta como entrada de estorno no ledger.
--   6. debit_sole_grade_up_to passa a contar o que já está pendente ou reservado fora
--      da grade, e a baixa fica limitada à quantidade do apontamento. Sem isso, a
--      Solagem de 240 pares gerava fatia pendente de 720.
--
-- Cenário que a função cobre: lote nos 10 setores, estorno de 8, Fibra e Forração
-- intactos, talão de volta em Palmilha · Forração, fatias de solado canceladas.
--
-- Nenhuma tabela nova → aplicar_bloqueio_operador_corte() não se aplica.

-- ---------------------------------------------------------------------------
-- 1. Baixa da Solagem: só a quantidade do apontamento
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sole_grade_already_debited_pairs(p_order_id uuid)
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  SELECT COALESCE(sum(q), 0)
    FROM (
      -- Já convertido (baixa física que virou consumed).
      SELECT COALESCE(mr.quantity_consumed, 0) AS q
        FROM public.material_reservations mr
       WHERE mr.order_id = p_order_id
         AND mr.status = 'converted'
         AND COALESCE(mr.metadata->>'kind', '') = 'sole_grade'
      UNION ALL
      -- Fatia já pendente da Solagem: não gerar outra da mesma quantidade.
      SELECT COALESCE(mr.quantity_reserved, 0)
        FROM public.material_reservations mr
       WHERE mr.order_id = p_order_id
         AND mr.status = 'pending_reconciliation'
         AND (
           COALESCE(mr.metadata->>'solagem_pointing', '') IN ('true', 't')
           OR COALESCE(mr.metadata->>'kind', '') = 'sole_grade'
           OR mr.metadata ? 'partial_of'
         )
      UNION ALL
      -- Reservado: o que já saiu da grade efetiva (fatia separada) mais o que
      -- já foi consumido e a reserva ainda não virou converted.
      SELECT COALESCE(mr.quantity_consumed, 0)
             + GREATEST(
                 0,
                 COALESCE(mr.quantity_reserved, 0) - COALESCE((
                   SELECT sum(g.value::numeric)
                     FROM jsonb_each_text(COALESCE(mr.metadata->'effective_grade', '{}'::jsonb)) g
                    WHERE left(g.key, 1) <> '_'
                      AND g.value ~ '^-?[0-9]+(\.[0-9]+)?$'
                      AND g.value::numeric > 0
                 ), 0)
               )
        FROM public.material_reservations mr
       WHERE mr.order_id = p_order_id
         AND mr.status IN ('reserved', 'partially_consumed')
         AND COALESCE(mr.metadata->>'kind', '') = 'sole_grade'
    ) s;
$function$;

COMMENT ON FUNCTION public.sole_grade_already_debited_pairs(uuid) IS
  'Pares de solado já tratados nesta OP: converted, fatia pending_reconciliation da Solagem e o que a reserva-mãe já separou da grade. A baixa seguinte não repete esses pares.';

CREATE OR REPLACE FUNCTION public.debit_sole_grade_up_to(
  p_order_id uuid,
  p_target_pairs numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_already numeric;
  v_take numeric;
  v_cap numeric;
  v_ja numeric;
  v_pid text;
  v_pid_ja text;
  v_result jsonb;
BEGIN
  IF p_order_id IS NULL OR COALESCE(p_target_pairs, 0) <= 0 THEN
    RETURN jsonb_build_object(
      'order_id', p_order_id,
      'target_pairs', p_target_pairs,
      'already_debited', 0,
      'requested_pairs', 0,
      'skipped', true
    );
  END IF;

  v_already := public.sole_grade_already_debited_pairs(p_order_id);
  v_take := GREATEST(0, p_target_pairs - v_already);

  -- Teto = quantidade DESTE apontamento. O alvo acumulado (a OP inteira, ex. 720)
  -- não pode virar a baixa de um apontamento de 240.
  -- O contador é por pointing_id: o gatilho do estágio chama de novo na mesma
  -- transação e não pode somar outra fatia; o talão seguinte começa do zero.
  v_cap := NULLIF(current_setting('app.solagem_pointing_pairs', true), '')::numeric;
  v_pid := NULLIF(current_setting('app.solagem_pointing_id', true), '');
  v_pid_ja := NULLIF(current_setting('app.solagem_debitado_pid', true), '');
  v_ja := COALESCE(NULLIF(current_setting('app.solagem_debitado_tx', true), '')::numeric, 0);
  IF v_pid IS DISTINCT FROM v_pid_ja THEN
    v_ja := 0;
  END IF;
  IF v_cap IS NOT NULL THEN
    v_take := LEAST(v_take, GREATEST(0, v_cap - v_ja));
  END IF;

  IF v_take <= 0 THEN
    RETURN jsonb_build_object(
      'order_id', p_order_id,
      'target_pairs', p_target_pairs,
      'already_debited', v_already,
      'requested_pairs', 0,
      'skipped', true,
      'capped_to_pointing', v_cap
    );
  END IF;

  PERFORM set_config('app.solagem_debitado_pid', COALESCE(v_pid, ''), true);
  PERFORM set_config('app.solagem_debitado_tx', (v_ja + v_take)::text, true);

  v_result := public.debit_sole_grade_for_solagem_pointing(
    p_order_id,
    CEIL(v_take)::integer
  );

  RETURN COALESCE(v_result, '{}'::jsonb) || jsonb_build_object(
    'target_pairs', p_target_pairs,
    'already_debited_before', v_already,
    'taken_pairs', v_take,
    'capped_to_pointing', v_cap
  );
END;
$function$;

COMMENT ON FUNCTION public.debit_sole_grade_up_to(uuid, numeric) IS
  'Baixa solado até o acumulado, descontando converted, pending e o reservado que já saiu da grade. A quantidade desta chamada não passa da quantidade do apontamento (app.solagem_pointing_pairs). Solagem de 240 não gera fatia de 720.';

-- Um caminho só. No schema atual os gatilhos são:
--   trg_debit_sole_on_solagem_stage_progress (order_stages, função
--     tg_debit_sole_on_solagem_stage_progress) — disparava primeiro, no UPDATE
--     de quantity_processed, sem teto;
--   trg_debit_sole_on_solagem_pointing (production_pointings, função
--     tg_debit_sole_on_solagem_pointing) — disparava de novo no INSERT.
-- Os dois juntos, num relançamento de 24 pares depois do estorno, geravam
-- duas fatias pendentes de 24 (48) e, com estoque, dois stock_movements de saída.
-- Quem baixa é o apontamento, que tem a quantidade exata. O do estágio não baixa.
CREATE OR REPLACE FUNCTION public.tg_debit_sole_on_solagem_stage_progress()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  RETURN NEW;
END;
$function$;

COMMENT ON FUNCTION public.tg_debit_sole_on_solagem_stage_progress() IS
  'Não baixa solado. O caminho único é trg_debit_sole_on_solagem_pointing: este gatilho rodava antes, sem teto, e duplicava a fatia e o movimento de estoque.';

CREATE OR REPLACE FUNCTION public.tg_debit_sole_on_solagem_pointing()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_stage text;
BEGIN
  IF NEW.order_id IS NULL OR COALESCE(NEW.quantity, 0) <= 0 THEN
    RETURN NEW;
  END IF;

  v_stage := public.canonical_stage_name(NEW.stage_name);
  IF v_stage IS DISTINCT FROM 'Solagem' THEN
    RETURN NEW;
  END IF;

  -- Teto = a quantidade deste apontamento, não o acumulado da etapa.
  PERFORM set_config('app.solagem_pointing_pairs', NEW.quantity::text, true);
  PERFORM set_config('app.solagem_pointing_id', NEW.id::text, true);
  PERFORM set_config('app.solagem_batch_id', COALESCE(NEW.launch_batch_id::text, ''), true);

  BEGIN
    PERFORM public.debit_sole_grade_up_to(
      NEW.order_id,
      public.sole_grade_already_debited_pairs(NEW.order_id) + NEW.quantity
    );
  EXCEPTION WHEN OTHERS THEN
    BEGIN
      PERFORM public.record_op_reserve_failure_alert(
        NEW.order_id,
        'Baixa de solado na Solagem falhou: ' || SQLERRM,
        'solagem_sole_debit_falhou',
        'critical'
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING
        '[tg_debit_sole_on_solagem_pointing] alerta também falhou OP %: %',
        NEW.order_id, SQLERRM;
    END;
    RAISE WARNING
      '[tg_debit_sole_on_solagem_pointing] OP % Solagem qty=% falhou: %',
      NEW.order_id, NEW.quantity, SQLERRM;
  END;

  RETURN NEW;
END;
$function$;

COMMENT ON FUNCTION public.tg_debit_sole_on_solagem_pointing() IS
  'Único caminho que baixa solado na Solagem: a quantidade do apontamento, descontando o que já está pendente ou baixado. Estornar cancela a fatia e credita o ledger; relançar X pares gera de novo exatamente X.';

-- Pulo da Solagem no command: a chamada já existe (migration 65000) e baixa
-- p_quantity, mas sem a trava app.solagem_pointing_pairs. Sem o teto, um alvo
-- acumulado maior que o apontamento vira baixa a mais, e uma segunda chamada
-- na mesma transação repete. O teto deixa uma baixa só, do tamanho do apontamento.
DO $patch_skip_cap$
DECLARE
  v_oid oid;
  v_def text;
  v_old text;
  v_new text;
  v_count integer;
BEGIN
  SELECT p.oid INTO v_oid
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname = 'execute_production_pointing_command'
     AND pg_get_function_identity_arguments(p.oid) LIKE '%p_skip_stage_names%';
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'execute_production_pointing_command(...p_skip_stage_names...) não encontrada';
  END IF;

  v_def := pg_get_functiondef(v_oid);
  v_old := 'IF v_skip_canon = ''Solagem'' AND COALESCE(p_quantity, 0) > 0 THEN';
  v_count := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  IF v_count = 0 THEN
    RAISE EXCEPTION 'bloco do pulo da Solagem não encontrado em execute_production_pointing_command';
  END IF;
  IF v_count > 1 THEN
    RAISE EXCEPTION 'bloco do pulo da Solagem apareceu % vezes', v_count;
  END IF;
  IF position(v_old in v_def) > 0
     AND position('app.solagem_pointing_pairs' in substring(v_def from position(v_old in v_def) for 400)) > 0 THEN
    RAISE NOTICE 'pulo da Solagem já tem teto';
    RETURN;
  END IF;

  -- Teto + o apontamento de origem (o que pulou a Solagem). Sem o id, a baixa
  -- saía com production_pointing_id nulo e o estorno não achava o movimento.
  v_new := v_old || E'\n          PERFORM set_config(''app.solagem_pointing_pairs'', p_quantity::text, true);\n          PERFORM set_config(''app.solagem_pointing_id'', COALESCE((SELECT pp.id::text FROM public.production_pointings pp WHERE pp.order_id = p_order_id AND public.canonical_stage_name(pp.stage_name) = public.canonical_stage_name(p_stage_name) AND pp.quantity = p_quantity ORDER BY pp.created_at DESC LIMIT 1), ''''), true);';
  v_def := replace(v_def, v_old, v_new);
  IF v_def NOT LIKE '%app.solagem_pointing_pairs%' THEN
    RAISE EXCEPTION 'teto do pulo da Solagem não aplicou';
  END IF;
  EXECUTE v_def;
END;
$patch_skip_cap$;

-- O correlation_id do movimento é o da reserva (o mesmo em todo lançamento
-- da OP, ex. md5 da reserva-mãe). A baixa física deste apontamento fica numa
-- coluna própria, não no texto da descrição.
ALTER TABLE public.stock_movements
  ADD COLUMN IF NOT EXISTS production_pointing_id uuid;

DO $fk_pointing$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'stock_movements_production_pointing_fkey'
  ) THEN
    ALTER TABLE public.stock_movements
      ADD CONSTRAINT stock_movements_production_pointing_fkey
      FOREIGN KEY (production_pointing_id)
      REFERENCES public.production_pointings(id);
  END IF;
END;
$fk_pointing$;

CREATE INDEX IF NOT EXISTS stock_movements_production_pointing_idx
  ON public.stock_movements (production_pointing_id)
  WHERE production_pointing_id IS NOT NULL;

COMMENT ON COLUMN public.stock_movements.production_pointing_id IS
  'Apontamento de Solagem que gerou esta baixa física. O estorno devolve esta saída pelo id, não pela descrição.';

-- Marca o teto antes da baixa (o INSERT do apontamento dispara o débito e, em seguida, o avanço da etapa).
CREATE OR REPLACE FUNCTION public.tg_bi_solagem_cap_baixa()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF public.canonical_stage_name(NEW.stage_name) = 'Solagem'
     AND COALESCE(NEW.quantity, 0) > 0 THEN
    PERFORM set_config('app.solagem_pointing_pairs', NEW.quantity::text, true);
    PERFORM set_config('app.solagem_pointing_id', NEW.id::text, true);
    PERFORM set_config('app.solagem_batch_id', COALESCE(NEW.launch_batch_id::text, ''), true);
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_ad_solagem_cap_baixa ON public.production_pointings;
CREATE TRIGGER trg_ad_solagem_cap_baixa
  BEFORE INSERT ON public.production_pointings
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_bi_solagem_cap_baixa();

-- Amarra a fatia pendente e o movimento de saída ao apontamento, para o estorno achar.
CREATE OR REPLACE FUNCTION public.tg_bi_marcar_fatia_solagem()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_batch text := NULLIF(current_setting('app.solagem_batch_id', true), '');
  v_pid text := NULLIF(current_setting('app.solagem_pointing_id', true), '');
BEGIN
  IF NEW.status = 'pending_reconciliation'
     AND COALESCE(NEW.metadata->>'solagem_pointing', '') IN ('true', 't')
     AND v_pid IS NOT NULL THEN
    NEW.metadata := COALESCE(NEW.metadata, '{}'::jsonb) || jsonb_build_object(
      'launch_batch_id', NULLIF(v_batch, ''),
      'pointing_id', v_pid,
      'solagem_pointing', true
    );
    IF NEW.correlation_id IS NULL THEN
      NEW.correlation_id := v_pid::uuid;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_bi_marcar_fatia_solagem ON public.material_reservations;
CREATE TRIGGER trg_bi_marcar_fatia_solagem
  BEFORE INSERT ON public.material_reservations
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_bi_marcar_fatia_solagem();

CREATE OR REPLACE FUNCTION public.tg_bi_marcar_movimento_solagem()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_pid text := NULLIF(current_setting('app.solagem_pointing_id', true), '');
BEGIN
  -- correlation_id já pode ser o da reserva (trg_a_trace_op_stock_movement
  -- roda antes e grava o mesmo id em todo lançamento). O apontamento vai
  -- na coluna, mesmo quando o correlation_id já está preenchido.
  IF NEW.movement_type = 'out'
     AND COALESCE(NEW.description, '') ILIKE 'Baixa Solagem%'
     AND v_pid IS NOT NULL
     AND NEW.production_pointing_id IS NULL THEN
    NEW.production_pointing_id := v_pid::uuid;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_bi_marcar_movimento_solagem ON public.stock_movements;
CREATE TRIGGER trg_bi_marcar_movimento_solagem
  BEFORE INSERT ON public.stock_movements
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_bi_marcar_movimento_solagem();

REVOKE ALL ON FUNCTION public.tg_bi_solagem_cap_baixa() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_bi_marcar_fatia_solagem() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_bi_marcar_movimento_solagem() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Encarregado pode gravar estorno_admin quando a Gestão autorizou
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_pointing_launch_meta_scope()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_raw text;
  v_meta jsonb;
  v_uid uuid := auth.uid();
  v_scope text[];
  v_last uuid;
  v_owner uuid;
  v_net integer;
BEGIN
  v_raw := current_setting('app.pointing_meta', true);
  IF v_raw IS NOT NULL AND btrim(v_raw) <> '' THEN
    v_meta := v_raw::jsonb;
    IF NEW.order_lot_id IS NOT NULL AND (v_meta ->> 'lot_id')::uuid = NEW.order_lot_id THEN
      NEW.launch_batch_id := (v_meta ->> 'batch_id')::uuid;
      NEW.launch_origin := NULLIF(v_meta ->> 'origin', '');
      NEW.reverses_batch_id := (v_meta ->> 'reverses_batch_id')::uuid;
      PERFORM pg_catalog.set_config('app.pointing_meta', '', true);
    END IF;
  END IF;

  IF v_uid IS NULL THEN RETURN NEW; END IF;

  -- Admin estorna direto. Encarregado só pela função da Gestão, que liga o GUC
  -- depois de checar dono, 24 horas, setor seguinte e OP encerrada.
  IF NEW.launch_origin = 'estorno_admin'
     AND NOT public.has_role(v_uid, 'admin'::public.app_role) THEN
    IF NOT public.has_role(v_uid, 'gerente'::public.app_role)
       OR pg_catalog.current_setting('app.estorno_autorizado', true) IS DISTINCT FROM '1' THEN
      RAISE EXCEPTION 'Só administrador estorna pelo histórico. Encarregado estorna o próprio lançamento na Gestão.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.reverses_batch_id IS NOT NULL AND NOT public.has_role(v_uid, 'admin'::public.app_role) THEN
    SELECT pp.created_by INTO v_owner FROM public.production_pointings pp
     WHERE COALESCE(pp.launch_batch_id, pp.id) = NEW.reverses_batch_id AND pp.quantity > 0
     ORDER BY pp.created_at LIMIT 1;
    IF v_owner IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Você só pode desfazer um lançamento seu.' USING ERRCODE = '42501';
    END IF;
  END IF;

  v_scope := public.operator_scope_sectors(v_uid);
  IF v_scope IS NULL THEN RETURN NEW; END IF;

  IF NEW.order_lot_id IS NULL THEN
    RAISE EXCEPTION 'Operador de corte lança só pelo Modo corte (por talão).' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM unnest(v_scope) s
                  WHERE public.canonical_stage_name(s) = public.canonical_stage_name(NEW.stage_name)) THEN
    RAISE EXCEPTION 'O setor % não está liberado para você.', NEW.stage_name USING ERRCODE = '42501';
  END IF;

  IF COALESCE(NEW.quantity, 0) < 0 THEN
    IF NEW.launch_origin IS DISTINCT FROM 'desfazer' OR NEW.reverses_batch_id IS NULL THEN
      RAISE EXCEPTION 'Operador de corte só pode desfazer o próprio último lançamento.' USING ERRCODE = '42501';
    END IF;
    SELECT pp.launch_batch_id INTO v_last FROM public.production_pointings pp
     WHERE pp.created_by = v_uid AND pp.quantity > 0 AND pp.launch_batch_id IS NOT NULL
     ORDER BY pp.created_at DESC LIMIT 1;
    IF v_last IS DISTINCT FROM NEW.reverses_batch_id THEN
      RAISE EXCEPTION 'Só dá para desfazer o seu último lançamento. Peça ao administrador para estornar este.'
        USING ERRCODE = '42501';
    END IF;
    SELECT COALESCE(SUM(pp.quantity), 0) INTO v_net FROM public.production_pointings pp
     WHERE pp.order_lot_id = NEW.order_lot_id
       AND public.canonical_stage_name(pp.stage_name) = public.canonical_stage_name(NEW.stage_name)
       AND (pp.launch_batch_id = NEW.reverses_batch_id OR pp.reverses_batch_id = NEW.reverses_batch_id);
    IF v_net + NEW.quantity < 0 THEN
      RAISE EXCEPTION 'Este lançamento já foi desfeito.' USING ERRCODE = '22023';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Solado: cancela a fatia e devolve grade; credita a saída no ledger
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.somar_grades_json(p_a jsonb, p_b jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT COALESCE(jsonb_object_agg(t.k, t.q), '{}'::jsonb)
    FROM (
      SELECT s.k, sum(s.v) AS q
        FROM (
          SELECT e.key AS k, e.value::numeric AS v
            FROM jsonb_each_text(COALESCE(p_a, '{}'::jsonb)) e
           WHERE left(e.key, 1) <> '_'
             AND e.value ~ '^-?[0-9]+(\.[0-9]+)?$'
          UNION ALL
          SELECT e.key, e.value::numeric
            FROM jsonb_each_text(COALESCE(p_b, '{}'::jsonb)) e
           WHERE left(e.key, 1) <> '_'
             AND e.value ~ '^-?[0-9]+(\.[0-9]+)?$'
        ) s
       GROUP BY s.k
      HAVING sum(s.v) <> 0
    ) t;
$$;

CREATE OR REPLACE FUNCTION public.estornar_efeito_solado_lancamento(
  p_order_id uuid,
  p_pointing_ids uuid[],
  p_desde timestamptz,
  p_ate timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slice record;
  v_out record;
  v_mother uuid;
  v_grade jsonb;
  v_qty numeric;
  v_prev numeric;
  v_grade_stock jsonb;
  v_new_grade jsonb;
  v_size text;
  v_add numeric;
  v_cancel integer := 0;
  v_pares_cancel numeric := 0;
  v_credit integer := 0;
  v_pares_credit numeric := 0;
  v_synced uuid[] := '{}';
BEGIN
  IF p_order_id IS NULL OR COALESCE(cardinality(p_pointing_ids), 0) = 0 THEN
    RETURN jsonb_build_object('cancelled_slices', 0, 'credited_movements', 0);
  END IF;

  FOR v_slice IN
    SELECT mr.*
      FROM public.material_reservations mr
     WHERE mr.order_id = p_order_id
       AND mr.status = 'pending_reconciliation'
       AND (
         mr.correlation_id = ANY (p_pointing_ids)
         OR (mr.metadata->>'pointing_id')::uuid = ANY (p_pointing_ids)
         OR (
           COALESCE(mr.metadata->>'solagem_pointing', '') IN ('true', 't')
           AND mr.metadata->>'pointing_id' IS NULL
           AND mr.correlation_id IS NULL
           AND p_desde IS NOT NULL
           AND mr.created_at >= p_desde
           AND mr.created_at < COALESCE(p_ate, p_desde + interval '15 seconds')
         )
       )
     FOR UPDATE
  LOOP
    v_qty := COALESCE(v_slice.quantity_reserved, 0);
    v_grade := COALESCE(v_slice.metadata->'effective_grade', '{}'::jsonb);
    v_mother := NULLIF(v_slice.metadata->>'partial_of', '')::uuid;

    UPDATE public.material_reservations
       SET status = 'cancelled',
           updated_at = pg_catalog.now(),
           notes = left(COALESCE(notes, '') || ' [estornado: lançamento de Solagem desfeito, fatia cancelada]', 2000)
     WHERE id = v_slice.id;

    IF v_mother IS NOT NULL THEN
      UPDATE public.material_reservations m
         SET status = CASE WHEN m.status = 'cancelled' THEN 'reserved' ELSE m.status END,
             quantity_reserved = COALESCE(m.quantity_reserved, 0) + v_qty,
             quantity_short = 0,
             metadata = pg_catalog.jsonb_set(
               COALESCE(m.metadata, '{}'::jsonb),
               '{effective_grade}',
               public.somar_grades_json(m.metadata->'effective_grade', v_grade)
             ) || pg_catalog.jsonb_build_object('solagem_estorno_em', pg_catalog.now()),
             updated_at = pg_catalog.now(),
             notes = left(COALESCE(m.notes, '') || ' [grade devolvida do estorno da Solagem]', 2000)
       WHERE m.id = v_mother;
    END IF;

    v_cancel := v_cancel + 1;
    v_pares_cancel := v_pares_cancel + v_qty;
    IF v_slice.product_id IS NOT NULL AND NOT (v_slice.product_id = ANY (v_synced)) THEN
      v_synced := v_synced || v_slice.product_id;
    END IF;
  END LOOP;

  FOR v_out IN
    SELECT sm.*
      FROM public.stock_movements sm
     WHERE sm.order_id = p_order_id
       AND sm.movement_type = 'out'
       AND sm.production_pointing_id = ANY (p_pointing_ids)
       AND NOT EXISTS (
         SELECT 1 FROM public.stock_movements i
          WHERE i.correlation_id = sm.id
            AND i.movement_type = 'in'
            AND i.movement_reason = 'estorno'
            AND i.production_pointing_id IS NOT DISTINCT FROM sm.production_pointing_id
       )
     FOR UPDATE
  LOOP
    SELECT p.quantity, COALESCE(p.stock_grade, '{}'::jsonb)
      INTO v_prev, v_grade_stock
      FROM public.products p
     WHERE p.id = v_out.product_id
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Estorno do solado falhou: o produto % da baixa % não existe. Nada foi devolvido.',
        v_out.product_id, v_out.id
        USING ERRCODE = 'P0001';
    END IF;

    v_new_grade := v_grade_stock;
    -- Devolve a grade que saiu: previous_grade - new_grade do movimento, ou a quantidade escalar.
    IF v_out.previous_grade IS NOT NULL AND v_out.new_grade IS NOT NULL
       AND pg_catalog.jsonb_typeof(v_out.previous_grade) = 'object' THEN
      FOR v_size, v_add IN
        SELECT g.key, g.value::numeric
          FROM jsonb_each_text(v_out.previous_grade) g
         WHERE left(g.key, 1) <> '_' AND g.value ~ '^-?[0-9]+(\.[0-9]+)?$'
      LOOP
        v_new_grade := pg_catalog.jsonb_set(
          v_new_grade,
          ARRAY[v_size],
          to_jsonb(COALESCE((v_new_grade ->> v_size)::numeric, 0)
                   + GREATEST(0, v_add - COALESCE((v_out.new_grade ->> v_size)::numeric, 0)))
        );
      END LOOP;
    END IF;

    UPDATE public.products
       SET quantity = COALESCE(quantity, 0) + COALESCE(v_out.quantity, 0),
           stock_grade = v_new_grade,
           updated_at = pg_catalog.now()
     WHERE id = v_out.product_id;

    INSERT INTO public.stock_movements (
      product_id, movement_type, quantity, previous_stock, new_stock,
      previous_grade, new_grade, description, movement_reason, order_id,
      material_reservation_id, origin_type, correlation_id, production_pointing_id, user_id
    ) VALUES (
      v_out.product_id,
      'in',
      COALESCE(v_out.quantity, 0),
      COALESCE(v_prev, 0),
      COALESCE(v_prev, 0) + COALESCE(v_out.quantity, 0),
      v_grade_stock,
      v_new_grade,
      'Estorno Solagem — devolução do solado',
      'estorno',
      p_order_id,
      v_out.material_reservation_id,
      NULL,
      v_out.id,
      v_out.production_pointing_id,
      auth.uid()
    );

    v_credit := v_credit + 1;
    v_pares_credit := v_pares_credit + COALESCE(v_out.quantity, 0);
    IF NOT (v_out.product_id = ANY (v_synced)) THEN
      v_synced := v_synced || v_out.product_id;
    END IF;
  END LOOP;

  BEGIN
    PERFORM public.sync_product_reserved_stock(pid) FROM unnest(v_synced) AS pid;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[estornar_efeito_solado] sync reserved_stock OP %: %', p_order_id, SQLERRM;
  END;

  RETURN pg_catalog.jsonb_build_object(
    'cancelled_slices', v_cancel,
    'cancelled_pairs', v_pares_cancel,
    'credited_movements', v_credit,
    'credited_pairs', v_pares_credit
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Estorno por setor e correção para N fichas
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.op_bloqueia_estorno(p_order_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN lower(btrim(o.status)) IN ('finalizado', 'finalizada', 'faturado', 'faturada', 'expedido', 'expedida', 'cancelado', 'cancelada')
      THEN 'OP ' || o.order_number || ' está ' || o.status
    WHEN lower(btrim(COALESCE(so.status, ''))) IN ('faturado', 'expedido', 'entregue', 'concluído', 'concluido', 'finalizado s/ nf', 'cancelado', 'cancelada')
      THEN 'Pedido ' || COALESCE(so.order_number, '') || ' está ' || so.status
    ELSE NULL
  END
    FROM public.orders o
    LEFT JOIN public.sale_orders so ON so.id = o.sale_order_id
   WHERE o.id = p_order_id;
$$;

CREATE OR REPLACE FUNCTION public.estornar_lancamento_setores(
  p_batch_key uuid,
  p_setores text[],
  p_client_request_id uuid,
  p_motivo text,
  p_confirmar_cascata boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_admin boolean;
  v_gerente boolean;
  v_motivo text := NULLIF(btrim(COALESCE(p_motivo, '')), '');
  v_new_batch uuid;
  v_ids uuid[];
  v_nomes text[];
  v_item record;
  v_extra record;
  v_res jsonb;
  v_itens integer := 0;
  v_pares integer := 0;
  v_fichas integer := 0;
  v_orders uuid[];
  v_lots uuid[];
  v_solagem_ids uuid[];
  v_desde timestamptz;
  v_ate timestamptz;
  v_solado jsonb := '{}'::jsonb;
  v_bloqueio text;
  v_seguintes text[];
  v_pass integer := 0;
  v_order uuid;
BEGIN
  v_admin := v_uid IS NOT NULL AND public.has_role(v_uid, 'admin'::public.app_role);
  v_gerente := v_uid IS NOT NULL AND public.has_role(v_uid, 'gerente'::public.app_role);
  IF v_uid IS NULL OR NOT (v_admin OR v_gerente) THEN
    RAISE EXCEPTION 'Só administrador ou encarregado estorna lançamento.' USING ERRCODE = '42501';
  END IF;
  IF p_batch_key IS NULL OR p_client_request_id IS NULL THEN
    RAISE EXCEPTION 'Lançamento e client_request_id são obrigatórios.' USING ERRCODE = '22004';
  END IF;
  IF v_motivo IS NULL THEN
    RAISE EXCEPTION 'Informe o motivo do estorno.' USING ERRCODE = '22023';
  END IF;
  v_motivo := left(v_motivo, 500);

  v_new_batch := md5('estorno-setores:' || p_batch_key::text || ':' || p_client_request_id::text)::uuid;
  IF EXISTS (SELECT 1 FROM public.production_pointings pp WHERE pp.launch_batch_id = v_new_batch) THEN
    RETURN pg_catalog.jsonb_build_object('success', true, 'idempotent', true, 'batch_id', v_new_batch);
  END IF;

  SELECT COALESCE(array_agg(x::uuid), '{}') INTO v_ids
    FROM unnest(COALESCE(p_setores, ARRAY[]::text[])) s(x)
   WHERE btrim(x) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  SELECT COALESCE(array_agg(DISTINCT public.canonical_stage_name(btrim(x))), '{}') INTO v_nomes
    FROM unnest(COALESCE(p_setores, ARRAY[]::text[])) s(x)
   WHERE btrim(x) <> ''
     AND btrim(x) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

  IF COALESCE(cardinality(v_ids), 0) = 0 AND COALESCE(cardinality(v_nomes), 0) = 0 THEN
    RAISE EXCEPTION 'Escolha ao menos um setor.' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.production_pointings pp
     WHERE COALESCE(pp.launch_batch_id, pp.id) = p_batch_key AND pp.quantity > 0
  ) THEN
    RAISE EXCEPTION 'Lançamento não encontrado (ou já é um estorno).' USING ERRCODE = 'P0002';
  END IF;

  -- Cascata: inclui setores seguintes que ficariam com mais pares do que o saldo novo.
  LOOP
    v_pass := v_pass + 1;
    EXIT WHEN v_pass > 12;
    SELECT COALESCE(array_agg(DISTINCT s.setor), '{}') INTO v_seguintes
      FROM (
        WITH base AS (
          SELECT pp.order_lot_id,
                 public.canonical_stage_name(pp.stage_name) AS setor,
                 sum(pp.quantity) AS q
            FROM public.production_pointings pp
           WHERE pp.order_lot_id IN (
             SELECT p2.order_lot_id FROM public.production_pointings p2
              WHERE COALESCE(p2.launch_batch_id, p2.id) = p_batch_key AND p2.quantity > 0
           )
           GROUP BY 1, 2
        ),
        escolhido AS (
          SELECT b.order_lot_id, b.setor, b.q
            FROM base b
           WHERE b.q > 0
             AND (
               b.setor = ANY (COALESCE(v_nomes, ARRAY[]::text[]))
               OR EXISTS (
                 SELECT 1 FROM public.production_pointings p3
                  WHERE p3.id = ANY (COALESCE(v_ids, ARRAY[]::uuid[]))
                    AND p3.order_lot_id = b.order_lot_id
                    AND public.canonical_stage_name(p3.stage_name) = b.setor
               )
             )
        )
        SELECT later.setor
          FROM escolhido e
          JOIN base later
            ON later.order_lot_id = e.order_lot_id
           AND public.canonical_stage_order(later.setor) > public.canonical_stage_order(e.setor)
           AND later.q > 0
         WHERE later.setor <> ALL (COALESCE(v_nomes, ARRAY[]::text[]))
      ) s;

    EXIT WHEN COALESCE(cardinality(v_seguintes), 0) = 0;
    IF NOT COALESCE(p_confirmar_cascata, false) THEN
      IF NOT v_admin THEN
        RAISE EXCEPTION 'Encarregado só estorna se nenhum setor seguinte tiver lançado: %.', array_to_string(v_seguintes, ', ')
          USING ERRCODE = '42501';
      END IF;
      RAISE EXCEPTION 'SETORES_SEGUINTES: %', array_to_string(v_seguintes, ', ')
        USING ERRCODE = 'P0001',
              HINT = 'Desfaça esses setores também.';
    END IF;
    v_nomes := (
      SELECT COALESCE(array_agg(DISTINCT x), '{}')
        FROM unnest(COALESCE(v_nomes, ARRAY[]::text[]) || v_seguintes) u(x)
       WHERE x IS NOT NULL AND btrim(x) <> ''
    );
  END LOOP;

  -- Dono, prazo e OP encerrada, nas linhas que vão sair.
  FOR v_item IN
    SELECT pp.order_id, pp.created_by, pp.created_at, pp.order_lot_id
      FROM public.production_pointings pp
     WHERE pp.quantity > 0
       AND pp.order_lot_id IS NOT NULL
       AND COALESCE(pp.launch_batch_id, pp.id) = p_batch_key
       AND (
         public.canonical_stage_name(pp.stage_name) = ANY (COALESCE(v_nomes, ARRAY[]::text[]))
         OR pp.id = ANY (COALESCE(v_ids, ARRAY[]::uuid[]))
       )
  LOOP
    IF NOT v_admin THEN
      IF v_item.created_by IS DISTINCT FROM v_uid THEN
        RAISE EXCEPTION 'Encarregado só estorna lançamento que ele mesmo fez.' USING ERRCODE = '42501';
      END IF;
      IF v_item.created_at < pg_catalog.now() - interval '24 hours' THEN
        RAISE EXCEPTION 'Encarregado só estorna lançamento das últimas 24 horas.' USING ERRCODE = '42501';
      END IF;
    END IF;
    v_bloqueio := public.op_bloqueia_estorno(v_item.order_id);
    IF v_bloqueio IS NOT NULL THEN
      RAISE EXCEPTION '% — lançamento encerrado, não dá para estornar.', v_bloqueio USING ERRCODE = '22023';
    END IF;
  END LOOP;

  PERFORM pg_catalog.set_config('app.estorno_autorizado', '1', true);

  FOR v_item IN
    WITH linhas AS (
      SELECT pp.order_lot_id,
             pp.order_id,
             public.canonical_stage_name(pp.stage_name) AS setor,
             e.key AS k,
             SUM((e.value)::integer) AS q
        FROM public.production_pointings pp
        CROSS JOIN LATERAL jsonb_each_text(COALESCE(pp.lot_size_breakdown, '{}'::jsonb)) e
       WHERE pp.order_lot_id IS NOT NULL
         AND (
           COALESCE(pp.launch_batch_id, pp.id) = p_batch_key AND pp.quantity > 0
           OR pp.reverses_batch_id = p_batch_key
         )
         AND (
           public.canonical_stage_name(pp.stage_name) = ANY (COALESCE(v_nomes, ARRAY[]::text[]))
           OR pp.id = ANY (COALESCE(v_ids, ARRAY[]::uuid[]))
         )
       GROUP BY 1, 2, 3, 4
    )
    SELECT l.order_lot_id, l.order_id, l.setor,
           jsonb_object_agg(l.k, -l.q) FILTER (WHERE l.q > 0) AS neg,
           SUM(l.q) FILTER (WHERE l.q > 0) AS pares
      FROM linhas l
     GROUP BY 1, 2, 3
    HAVING COALESCE(SUM(l.q) FILTER (WHERE l.q > 0), 0) > 0
     ORDER BY 1, 3
  LOOP
    v_res := public.apontar_talao_registrado(
      v_item.order_lot_id, v_item.setor, v_item.neg,
      md5(p_client_request_id::text || ':' || p_batch_key::text || ':' || v_item.order_lot_id::text || ':' || v_item.setor)::uuid,
      v_new_batch, 'estorno_admin', p_batch_key, NULL);
    IF COALESCE((v_res ->> 'needs_confirmation')::boolean, false) THEN
      RAISE EXCEPTION 'O estorno pediu confirmação: %', v_res -> 'warnings' USING ERRCODE = '22023';
    END IF;
    v_itens := v_itens + 1;
    v_pares := v_pares + v_item.pares;
    v_orders := (
      SELECT COALESCE(array_agg(DISTINCT x), '{}')
        FROM unnest(COALESCE(v_orders, ARRAY[]::uuid[]) || v_item.order_id) u(x)
    );
    v_lots := (
      SELECT COALESCE(array_agg(DISTINCT x), '{}')
        FROM unnest(COALESCE(v_lots, ARRAY[]::uuid[]) || v_item.order_lot_id) u(x)
    );
  END LOOP;

  -- Cascata confirmada: setores seguintes lançados em OUTRO lote, no mesmo talão.
  IF COALESCE(p_confirmar_cascata, false) THEN
    FOR v_extra IN
      WITH linhas AS (
        SELECT CASE WHEN pp.quantity > 0 THEN COALESCE(pp.launch_batch_id, pp.id) ELSE pp.reverses_batch_id END AS origem,
               pp.order_lot_id,
               pp.order_id,
               public.canonical_stage_name(pp.stage_name) AS setor,
               e.key AS k,
               SUM((e.value)::integer) AS q
          FROM public.production_pointings pp
          CROSS JOIN LATERAL jsonb_each_text(COALESCE(pp.lot_size_breakdown, '{}'::jsonb)) e
         WHERE pp.order_lot_id IN (
                 SELECT p2.order_lot_id FROM public.production_pointings p2
                  WHERE COALESCE(p2.launch_batch_id, p2.id) = p_batch_key AND p2.order_lot_id IS NOT NULL
               )
           AND public.canonical_stage_name(pp.stage_name) = ANY (COALESCE(v_nomes, ARRAY[]::text[]))
           AND CASE WHEN pp.quantity > 0 THEN COALESCE(pp.launch_batch_id, pp.id) ELSE pp.reverses_batch_id END
               IS DISTINCT FROM p_batch_key
         GROUP BY 1, 2, 3, 4, 5
      )
      SELECT l.origem, l.order_lot_id, l.order_id, l.setor,
             jsonb_object_agg(l.k, -l.q) FILTER (WHERE l.q > 0) AS neg,
             SUM(l.q) FILTER (WHERE l.q > 0) AS pares
        FROM linhas l
       WHERE l.origem IS NOT NULL
       GROUP BY 1, 2, 3, 4
      HAVING COALESCE(SUM(l.q) FILTER (WHERE l.q > 0), 0) > 0
       ORDER BY 2, 4
    LOOP
      v_res := public.apontar_talao_registrado(
        v_extra.order_lot_id, v_extra.setor, v_extra.neg,
        md5(p_client_request_id::text || ':cascata:' || v_extra.origem::text || ':' || v_extra.order_lot_id::text || ':' || v_extra.setor)::uuid,
        v_new_batch, 'estorno_admin', v_extra.origem, NULL);
      IF COALESCE((v_res ->> 'needs_confirmation')::boolean, false) THEN
        RAISE EXCEPTION 'O estorno pediu confirmação: %', v_res -> 'warnings' USING ERRCODE = '22023';
      END IF;
      v_itens := v_itens + 1;
      v_pares := v_pares + COALESCE(v_extra.pares, 0);
      v_lots := (
        SELECT COALESCE(array_agg(DISTINCT x), '{}')
          FROM unnest(COALESCE(v_lots, ARRAY[]::uuid[]) || v_extra.order_lot_id) u(x)
      );
      v_orders := (
        SELECT COALESCE(array_agg(DISTINCT x), '{}')
          FROM unnest(COALESCE(v_orders, ARRAY[]::uuid[]) || v_extra.order_id) u(x)
      );
    END LOOP;
  END IF;

  IF v_itens = 0 THEN
    RAISE EXCEPTION 'Nada para estornar nestes setores (já estornado ou sem saldo).' USING ERRCODE = '22023';
  END IF;

  UPDATE public.production_pointings
     SET note = left('Estorno: ' || v_motivo, 500),
         created_by = COALESCE(created_by, v_uid)
   WHERE launch_batch_id = v_new_batch;

  -- Talão volta para o setor mais à frente que ainda tem saldo (ex.: Forração).
  UPDATE public.order_lots ol
     SET current_sector = r.stage_name
    FROM (
      SELECT DISTINCT ON (n.order_lot_id) n.order_lot_id, os.stage_name
        FROM (
          SELECT pp.order_lot_id, public.canonical_stage_name(pp.stage_name) AS setor, sum(pp.quantity) AS q
            FROM public.production_pointings pp
           WHERE pp.order_lot_id = ANY (COALESCE(v_lots, ARRAY[]::uuid[]))
           GROUP BY 1, 2
          HAVING sum(pp.quantity) > 0
        ) n
        JOIN public.order_lots l ON l.id = n.order_lot_id
        JOIN public.order_stages os
          ON os.order_id = l.order_id
         AND public.canonical_stage_name(os.stage_name) = n.setor
       ORDER BY n.order_lot_id, public.canonical_stage_order(n.setor) DESC, os.stage_order DESC
    ) r
   WHERE ol.id = r.order_lot_id;

  -- Solado de qualquer apontamento estornado: o da Solagem e o que pulou a
  -- Solagem (a baixa ficou ligada ao apontamento de origem).
  SELECT COALESCE(array_agg(DISTINCT pp.id), '{}'), min(pp.created_at), max(pp.created_at) + interval '15 seconds'
    INTO v_solagem_ids, v_desde, v_ate
    FROM public.production_pointings rev
    JOIN public.production_pointings pp
      ON COALESCE(pp.launch_batch_id, pp.id) = rev.reverses_batch_id
     AND pp.order_lot_id IS NOT DISTINCT FROM rev.order_lot_id
     AND public.canonical_stage_name(pp.stage_name) = public.canonical_stage_name(rev.stage_name)
     AND pp.quantity > 0
   WHERE rev.launch_batch_id = v_new_batch;
  IF COALESCE(cardinality(v_solagem_ids), 0) > 0 THEN
    FOREACH v_order IN ARRAY COALESCE(v_orders, ARRAY[]::uuid[]) LOOP
      v_solado := v_solado || public.estornar_efeito_solado_lancamento(v_order, v_solagem_ids, v_desde, v_ate);
    END LOOP;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'batch_id', v_new_batch,
    'itens', v_itens,
    'pares', v_pares,
    'fichas', v_fichas,
    'setores', to_jsonb(v_nomes),
    'motivo', v_motivo,
    'solado', v_solado,
    'cascata', COALESCE(p_confirmar_cascata, false)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.corrigir_fichas_setor(
  p_order_id uuid,
  p_setor text,
  p_fichas integer,
  p_client_request_id uuid,
  p_motivo text,
  p_confirmar_cascata boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_admin boolean;
  v_setor text;
  v_bloqueio text;
  v_atual integer := 0;
  v_delta integer;
  v_lot record;
  v_ficha jsonb;
  v_gcd integer;
  v_k text;
  v_v integer;
  v_take integer;
  v_sizes jsonb;
  v_batch uuid;
  v_new_batch uuid;
  v_res jsonb;
  v_itens integer := 0;
  v_pares integer := 0;
  v_motivo text := NULLIF(btrim(COALESCE(p_motivo, '')), '');
  v_owner uuid;
  v_quando timestamptz;
  v_seguintes text[];
  v_netk integer;
BEGIN
  v_admin := v_uid IS NOT NULL AND public.has_role(v_uid, 'admin'::public.app_role);
  IF v_uid IS NULL OR NOT (v_admin OR public.has_role(v_uid, 'gerente'::public.app_role)) THEN
    RAISE EXCEPTION 'Só administrador ou encarregado corrige lançamento.' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL OR p_client_request_id IS NULL OR NULLIF(btrim(COALESCE(p_setor, '')), '') IS NULL THEN
    RAISE EXCEPTION 'OP, setor e client_request_id são obrigatórios.' USING ERRCODE = '22004';
  END IF;
  IF v_motivo IS NULL THEN
    RAISE EXCEPTION 'Informe o motivo da correção.' USING ERRCODE = '22023';
  END IF;
  IF p_fichas IS NULL OR p_fichas < 0 THEN
    RAISE EXCEPTION 'Informe quantas fichas o setor deve ficar.' USING ERRCODE = '22023';
  END IF;
  v_setor := public.canonical_stage_name(p_setor);
  v_bloqueio := public.op_bloqueia_estorno(p_order_id);
  IF v_bloqueio IS NOT NULL THEN
    RAISE EXCEPTION '% — lançamento encerrado, não dá para corrigir.', v_bloqueio USING ERRCODE = '22023';
  END IF;

  v_new_batch := md5('corrigir-fichas:' || p_client_request_id::text)::uuid;
  IF EXISTS (SELECT 1 FROM public.production_pointings WHERE launch_batch_id = v_new_batch) THEN
    RETURN pg_catalog.jsonb_build_object('success', true, 'idempotent', true, 'batch_id', v_new_batch);
  END IF;

  v_atual := 0;
  FOR v_lot IN
    SELECT l.id, l.grade, l.lot_number
      FROM public.order_lots l
     WHERE l.order_id = p_order_id AND l.status <> 'cancelled' AND l.grade IS NOT NULL
     ORDER BY l.lot_number, l.id
  LOOP
    v_gcd := 0;
    FOR v_k, v_v IN
      SELECT g.key, trunc(g.value::numeric)::integer
        FROM jsonb_each_text(v_lot.grade) g
       WHERE left(g.key, 1) <> '_' AND g.value ~ '^[0-9]+$' AND g.value::numeric > 0
    LOOP
      IF v_gcd = 0 THEN v_gcd := v_v; ELSE v_gcd := public.gcd_pair(v_gcd, v_v); END IF;
    END LOOP;
    IF v_gcd <= 0 THEN CONTINUE; END IF;
    v_take := NULL;
    FOR v_k, v_v IN
      SELECT g.key, trunc(g.value::numeric)::integer / v_gcd
        FROM jsonb_each_text(v_lot.grade) g
       WHERE left(g.key, 1) <> '_' AND g.value ~ '^[0-9]+$' AND g.value::numeric > 0
    LOOP
      SELECT COALESCE(sum((e.value)::integer), 0) INTO v_netk
        FROM public.production_pointings pp
        CROSS JOIN LATERAL jsonb_each_text(COALESCE(pp.lot_size_breakdown, '{}'::jsonb)) e
       WHERE pp.order_lot_id = v_lot.id
         AND public.canonical_stage_name(pp.stage_name) = v_setor
         AND e.key = v_k;
      IF v_v <= 0 THEN CONTINUE; END IF;
      v_take := LEAST(COALESCE(v_take, 1000000), floor(v_netk::numeric / v_v)::integer);
    END LOOP;
    v_atual := v_atual + COALESCE(v_take, 0);
  END LOOP;

  IF p_fichas > v_atual THEN
    RAISE EXCEPTION 'O setor tem % fichas. Para aumentar, lance na Gestão. A correção só estorna a diferença.', v_atual
      USING ERRCODE = '22023';
  END IF;
  IF p_fichas = v_atual THEN
    RETURN pg_catalog.jsonb_build_object('success', true, 'antes', v_atual, 'depois', p_fichas, 'pares', 0, 'itens', 0);
  END IF;
  v_delta := v_atual - p_fichas;

  -- Setor seguinte com mais pares do que o saldo novo (p_fichas × pares da ficha, aproximado pelo que sobra).
  SELECT COALESCE(array_agg(DISTINCT later.setor), '{}') INTO v_seguintes
    FROM (
      SELECT public.canonical_stage_name(pp.stage_name) AS setor, sum(pp.quantity) AS q
        FROM public.production_pointings pp
       WHERE pp.order_id = p_order_id AND pp.quantity <> 0
       GROUP BY 1
      HAVING sum(pp.quantity) > 0
    ) later
   WHERE public.canonical_stage_order(later.setor) > public.canonical_stage_order(v_setor)
     AND later.q > (
       SELECT COALESCE(sum(pp.quantity), 0) * p_fichas / NULLIF(v_atual, 0)
         FROM public.production_pointings pp
        WHERE pp.order_id = p_order_id
          AND public.canonical_stage_name(pp.stage_name) = v_setor
     );
  IF COALESCE(cardinality(v_seguintes), 0) > 0 AND NOT COALESCE(p_confirmar_cascata, false) THEN
    IF NOT v_admin THEN
      RAISE EXCEPTION 'Encarregado só corrige se nenhum setor seguinte tiver lançado mais do que o saldo novo: %.',
        array_to_string(v_seguintes, ', ') USING ERRCODE = '42501';
    END IF;
    RAISE EXCEPTION 'SETORES_SEGUINTES: %', array_to_string(v_seguintes, ', ')
      USING ERRCODE = 'P0001', HINT = 'Desfaça esses setores também.';
  END IF;

  IF NOT v_admin THEN
    SELECT pp.created_by, max(pp.created_at) INTO v_owner, v_quando
      FROM public.production_pointings pp
     WHERE pp.order_id = p_order_id
       AND public.canonical_stage_name(pp.stage_name) = v_setor
       AND pp.quantity > 0
     GROUP BY pp.created_by
     ORDER BY max(pp.created_at) DESC
     LIMIT 1;
    IF v_owner IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Encarregado só corrige lançamento que ele mesmo fez.' USING ERRCODE = '42501';
    END IF;
    IF v_quando < pg_catalog.now() - interval '24 hours' THEN
      RAISE EXCEPTION 'Encarregado só corrige lançamento das últimas 24 horas.' USING ERRCODE = '42501';
    END IF;
  END IF;

  PERFORM pg_catalog.set_config('app.estorno_autorizado', '1', true);
  v_pares := 0;
  v_itens := 0;

  FOR v_lot IN
    SELECT l.id, l.grade
      FROM public.order_lots l
     WHERE l.order_id = p_order_id AND l.status <> 'cancelled' AND l.grade IS NOT NULL
     ORDER BY (
       SELECT max(pp.created_at) FROM public.production_pointings pp
        WHERE pp.order_lot_id = l.id AND public.canonical_stage_name(pp.stage_name) = v_setor
     ) DESC NULLS LAST, l.lot_number DESC
  LOOP
    EXIT WHEN v_delta <= 0;
    v_gcd := 0;
    FOR v_k, v_v IN
      SELECT g.key, trunc(g.value::numeric)::integer
        FROM jsonb_each_text(v_lot.grade) g
       WHERE left(g.key, 1) <> '_' AND g.value ~ '^[0-9]+$' AND g.value::numeric > 0
    LOOP
      IF v_gcd = 0 THEN v_gcd := v_v; ELSE v_gcd := public.gcd_pair(v_gcd, v_v); END IF;
    END LOOP;
    IF v_gcd <= 0 THEN CONTINUE; END IF;
    v_take := NULL;
    v_ficha := '{}'::jsonb;
    FOR v_k, v_v IN
      SELECT g.key, trunc(g.value::numeric)::integer / v_gcd
        FROM jsonb_each_text(v_lot.grade) g
       WHERE left(g.key, 1) <> '_' AND g.value ~ '^[0-9]+$' AND g.value::numeric > 0
    LOOP
      v_ficha := pg_catalog.jsonb_set(v_ficha, ARRAY[v_k], to_jsonb(v_v));
      SELECT COALESCE(sum((e.value)::integer), 0) INTO v_netk
        FROM public.production_pointings pp
        CROSS JOIN LATERAL jsonb_each_text(COALESCE(pp.lot_size_breakdown, '{}'::jsonb)) e
       WHERE pp.order_lot_id = v_lot.id
         AND public.canonical_stage_name(pp.stage_name) = v_setor
         AND e.key = v_k;
      IF v_v > 0 THEN
        v_take := LEAST(COALESCE(v_take, 1000000), floor(GREATEST(v_netk, 0)::numeric / v_v)::integer);
      END IF;
    END LOOP;
    v_take := LEAST(COALESCE(v_take, 0), v_delta);
    IF v_take <= 0 THEN CONTINUE; END IF;
    v_sizes := '{}'::jsonb;
    FOR v_k, v_v IN SELECT g.key, (g.value)::integer FROM jsonb_each_text(v_ficha) g LOOP
      v_sizes := pg_catalog.jsonb_set(v_sizes, ARRAY[v_k], to_jsonb(-(v_v * v_take)));
    END LOOP;
    SELECT COALESCE(pp.launch_batch_id, pp.id) INTO v_batch
      FROM public.production_pointings pp
     WHERE pp.order_lot_id = v_lot.id
       AND public.canonical_stage_name(pp.stage_name) = v_setor
       AND pp.quantity > 0
     ORDER BY pp.created_at DESC
     LIMIT 1;
    v_res := public.apontar_talao_registrado(
      v_lot.id, v_setor, v_sizes,
      md5(p_client_request_id::text || ':' || v_lot.id::text || ':' || v_setor)::uuid,
      v_new_batch, 'estorno_admin', v_batch, NULL);
    IF COALESCE((v_res ->> 'needs_confirmation')::boolean, false) THEN
      RAISE EXCEPTION 'A correção pediu confirmação: %', v_res -> 'warnings' USING ERRCODE = '22023';
    END IF;
    v_itens := v_itens + 1;
    v_delta := v_delta - v_take;
    SELECT COALESCE(sum(abs((g.value)::integer)), 0) INTO v_netk FROM jsonb_each_text(v_sizes) g;
    v_pares := v_pares + COALESCE(v_netk, 0);
  END LOOP;

  IF v_itens = 0 THEN
    RAISE EXCEPTION 'Não foi possível montar o estorno da diferença.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.production_pointings
     SET note = left('Correção para ' || p_fichas::text || ' fichas: ' || v_motivo, 500),
         created_by = COALESCE(created_by, v_uid)
   WHERE launch_batch_id = v_new_batch;

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'batch_id', v_new_batch,
    'antes', v_atual,
    'depois', p_fichas,
    'fichas', v_atual - p_fichas,
    'itens', v_itens,
    'motivo', v_motivo
  );
END;
$$;

-- gcd usado acima. Se a função já existir com outro nome, criamos a nossa.
CREATE OR REPLACE FUNCTION public.gcd_pair(a integer, b integer)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  WITH RECURSIVE g(x, y) AS (
    SELECT abs(COALESCE(a, 0)), abs(COALESCE(b, 0))
    UNION ALL
    SELECT y, x % y FROM g WHERE y <> 0
  )
  SELECT x FROM g WHERE y = 0 LIMIT 1;
$$;

-- ---------------------------------------------------------------------------
-- 5. Histórico por setor + lista da OP
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_historico_lancamentos(timestamp with time zone, timestamp with time zone, uuid, text, text, integer, boolean);
CREATE OR REPLACE FUNCTION public.get_historico_lancamentos(
  p_desde timestamp with time zone,
  p_ate timestamp with time zone,
  p_user_id uuid DEFAULT NULL::uuid,
  p_setor text DEFAULT NULL::text,
  p_busca text DEFAULT NULL::text,
  p_limite integer DEFAULT 500,
  p_incluir_testes boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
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
                   'quantity_net', (
                      SELECT COALESCE(sum(z.quantity), 0)
                        FROM public.production_pointings z
                       WHERE z.order_lot_id IS NOT DISTINCT FROM pp.order_lot_id
                         AND public.canonical_stage_name(z.stage_name) = public.canonical_stage_name(pp.stage_name)
                         AND (
                           (COALESCE(z.launch_batch_id, z.id) = COALESCE(pp.launch_batch_id, pp.id) AND z.quantity > 0)
                           OR z.reverses_batch_id = COALESCE(pp.launch_batch_id, pp.id)
                         )
                   ),
                   'sizes', COALESCE(pp.lot_size_breakdown, pp.size_breakdown),
                   'note', pp.note,
                   'order_id', pp.order_id,
                   'op', o.order_number,
                   'pv', so.order_number,
                   'ref', ts.name,
                   'color', o.color,
                   'lot_id', pp.order_lot_id,
                   'lot_n', ol.lot_number,
                   -- Por setor e talão. Um setor estornado não marca o lote inteiro.
                   'reversed', (
                      SELECT COALESCE(sum(z.quantity), 0) <= 0
                        FROM public.production_pointings z
                       WHERE z.order_lot_id IS NOT DISTINCT FROM pp.order_lot_id
                         AND public.canonical_stage_name(z.stage_name) = public.canonical_stage_name(pp.stage_name)
                         AND (
                           (COALESCE(z.launch_batch_id, z.id) = COALESCE(pp.launch_batch_id, pp.id) AND z.quantity > 0)
                           OR z.reverses_batch_id = COALESCE(pp.launch_batch_id, pp.id)
                         )
                   ),
                   'reversed_at', (
                      SELECT max(z.created_at)
                        FROM public.production_pointings z
                       WHERE z.reverses_batch_id = COALESCE(pp.launch_batch_id, pp.id)
                         AND z.quantity < 0
                         AND public.canonical_stage_name(z.stage_name) = public.canonical_stage_name(pp.stage_name)
                         AND z.order_lot_id IS NOT DISTINCT FROM pp.order_lot_id
                   ),
                   'reversed_by_name', (
                      SELECT COALESCE(NULLIF(btrim(pr2.full_name), ''), pr2.email)
                        FROM public.production_pointings z
                        LEFT JOIN public.profiles pr2 ON pr2.id = z.created_by
                       WHERE z.reverses_batch_id = COALESCE(pp.launch_batch_id, pp.id)
                         AND z.quantity < 0
                         AND public.canonical_stage_name(z.stage_name) = public.canonical_stage_name(pp.stage_name)
                         AND z.order_lot_id IS NOT DISTINCT FROM pp.order_lot_id
                       ORDER BY z.created_at DESC
                       LIMIT 1
                   )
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

CREATE OR REPLACE FUNCTION public.get_lancamentos_da_op(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rows jsonb;
BEGIN
  IF v_uid IS NULL
     OR NOT (public.has_role(v_uid, 'admin'::public.app_role) OR public.has_role(v_uid, 'gerente'::public.app_role)) THEN
    RAISE EXCEPTION 'Só administrador ou encarregado vê os lançamentos da OP.' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'OP obrigatória.' USING ERRCODE = '22004';
  END IF;

  WITH base AS (
        SELECT pp.id,
               COALESCE(pp.launch_batch_id, pp.id) AS batch_key,
               public.canonical_stage_name(pp.stage_name) AS stage,
               pp.created_at,
               pp.created_by,
               COALESCE(NULLIF(btrim(pr.full_name), ''), pr.email) AS user_name,
               pp.launch_origin,
               pp.quantity,
               pp.note,
               pp.order_lot_id,
               ol.lot_number
          FROM public.production_pointings pp
          LEFT JOIN public.profiles pr ON pr.id = pp.created_by
          LEFT JOIN public.order_lots ol ON ol.id = pp.order_lot_id
         WHERE pp.order_id = p_order_id
           AND pp.quantity > 0
           AND COALESCE(pp.launch_origin, '') IS DISTINCT FROM 'estorno_admin'
           AND COALESCE(pp.launch_origin, '') IS DISTINCT FROM 'desfazer'
      )
  SELECT COALESCE(jsonb_agg(r ORDER BY (r->>'created_at') DESC), '[]'::jsonb) INTO v_rows
        FROM (
          SELECT jsonb_build_object(
                   'id', min(b.id::text),
                   'batch_key', b.batch_key,
                   'stage', b.stage,
                   'created_at', min(b.created_at),
                   'user_id', (array_agg(b.created_by ORDER BY b.created_at))[1],
                   'user_name', (array_agg(b.user_name ORDER BY b.created_at))[1],
                   'origin', (array_agg(b.launch_origin ORDER BY b.created_at))[1],
                   'quantity', sum(b.quantity),
                   'note', (array_agg(b.note ORDER BY b.created_at DESC))[1],
                   'taloes', jsonb_agg(jsonb_build_object(
                     'lot_id', b.order_lot_id, 'n', b.lot_number, 'pares', b.quantity
                   ) ORDER BY b.lot_number, b.order_lot_id),
                   'reversed', (
                     SELECT COALESCE(sum(z.quantity), 0) <= 0
                       FROM public.production_pointings z
                      WHERE z.order_id = p_order_id
                        AND public.canonical_stage_name(z.stage_name) = b.stage
                        AND (
                          (COALESCE(z.launch_batch_id, z.id) = b.batch_key AND z.quantity > 0)
                          OR z.reverses_batch_id = b.batch_key
                        )
                   ),
                   'reversed_at', (
                     SELECT max(z.created_at) FROM public.production_pointings z
                      WHERE z.reverses_batch_id = b.batch_key
                        AND z.quantity < 0
                        AND public.canonical_stage_name(z.stage_name) = b.stage
                   ),
                   'reversed_by_name', (
                     SELECT COALESCE(NULLIF(btrim(pr2.full_name), ''), pr2.email)
                       FROM public.production_pointings z
                       LEFT JOIN public.profiles pr2 ON pr2.id = z.created_by
                      WHERE z.reverses_batch_id = b.batch_key
                        AND z.quantity < 0
                        AND public.canonical_stage_name(z.stage_name) = b.stage
                      ORDER BY z.created_at DESC LIMIT 1
                   ),
                   'solado_pendente', CASE WHEN b.stage = 'Solagem' THEN (
                     SELECT COALESCE(sum(mr.quantity_reserved), 0)
                       FROM public.material_reservations mr
                      WHERE mr.order_id = p_order_id
                        AND mr.status = 'pending_reconciliation'
                        AND COALESCE(mr.metadata->>'solagem_pointing', '') IN ('true', 't')
                        AND (
                          mr.correlation_id IN (
                            SELECT p2.id FROM public.production_pointings p2
                             WHERE COALESCE(p2.launch_batch_id, p2.id) = b.batch_key
                               AND public.canonical_stage_name(p2.stage_name) = 'Solagem')
                          OR (mr.metadata->>'launch_batch_id') = b.batch_key::text
                        )
                   ) ELSE 0 END
                 ) AS r
            FROM base b
           GROUP BY b.batch_key, b.stage
        ) q;

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'bloqueio', public.op_bloqueia_estorno(p_order_id),
    'rows', v_rows
  );
END;
$$;

REVOKE ALL ON FUNCTION public.somar_grades_json(jsonb, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.estornar_efeito_solado_lancamento(uuid, uuid[], timestamptz, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.op_bloqueia_estorno(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gcd_pair(integer, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.estornar_lancamento_setores(uuid, text[], uuid, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.corrigir_fichas_setor(uuid, text, integer, uuid, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_historico_lancamentos(timestamp with time zone, timestamp with time zone, uuid, text, text, integer, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_lancamentos_da_op(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.somar_grades_json(jsonb, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.estornar_efeito_solado_lancamento(uuid, uuid[], timestamptz, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.op_bloqueia_estorno(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gcd_pair(integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.estornar_lancamento_setores(uuid, text[], uuid, text, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.corrigir_fichas_setor(uuid, text, integer, uuid, text, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_historico_lancamentos(timestamp with time zone, timestamp with time zone, uuid, text, text, integer, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_lancamentos_da_op(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.estornar_lancamento_setores(uuid, text[], uuid, text, boolean) IS
  'Estorna setores de um lote (ou ids de apontamento no mesmo array). Reusa apontar_talao_registrado origem estorno_admin. Admin: qualquer um. Encarregado: o próprio, 24h, sem setor seguinte consumido. SETORES_SEGUINTES pede cascata.';
COMMENT ON FUNCTION public.corrigir_fichas_setor(uuid, text, integer, uuid, text, boolean) IS
  'Corrige o setor para N fichas gerando estorno auditado da diferença. Não faz UPDATE direto no estágio.';
COMMENT ON FUNCTION public.get_historico_lancamentos(timestamp with time zone, timestamp with time zone, uuid, text, text, integer, boolean) IS
  'Histórico de lançamentos. reversed é por setor e talão, não pelo lote inteiro.';
COMMENT ON FUNCTION public.get_lancamentos_da_op(uuid) IS
  'Lançamentos de uma OP, do mais novo ao mais antigo, com estorno por setor. Admin e encarregado.';
