-- fechar_fichas_corte_operador e lancar_fichas_operador (20270109120000)
-- chamavam apontar_talao_registrado com PERFORM e ignoravam o retorno.
-- Quando o motor devolve {success:false, needs_confirmation:true} (ex.:
-- limite_setor_anterior — Corte Cabedal antes da Palmilha entregar, ou
-- material_nao_reservado), nada é gravado em production_pointings, mas as
-- funções seguíam e zeravam operador_corte_numeros. A tela do operador
-- tratava fichas>0 como lançado. O rascunho sumia e o setor não andava.
--
-- Cenário: operador no Corte Cabedal completa a ficha no talão (34:1 …);
-- Palmilha · Fibra ainda não entregou esses pares; o apontamento avisa e
-- não grava. Sem este patch o rascunho some. Com o patch a transação
-- aborta, o rascunho fica, a UI mostra o aviso.
--
-- CREATE OR REPLACE das duas funções + helper. Sem tabela, sem DELETE de
-- produção, sem setval.

CREATE OR REPLACE FUNCTION public.exigir_apontamento_gravado(p_res jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_msg text;
BEGIN
  IF COALESCE((p_res ->> 'needs_confirmation')::boolean, false) THEN
    SELECT string_agg(w->>'message', E'\n')
      INTO v_msg
      FROM jsonb_array_elements(COALESCE(p_res -> 'warnings', '[]'::jsonb)) w
     WHERE COALESCE(w->>'message', '') <> '';
    RAISE EXCEPTION '%', COALESCE(NULLIF(v_msg, ''), 'O lançamento precisa de confirmação. Nada foi gravado.')
      USING ERRCODE = 'P0900';
  END IF;
  RETURN p_res;
END;
$$;

REVOKE ALL ON FUNCTION public.exigir_apontamento_gravado(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exigir_apontamento_gravado(jsonb) TO authenticated, service_role;

COMMENT ON FUNCTION public.exigir_apontamento_gravado(jsonb) IS
  'Aborta (P0900) se o apontamento pediu confirmação e não gravou. Usado pelo fechamento do operador para não consumir o rascunho à toa.';

CREATE OR REPLACE FUNCTION public.fechar_fichas_corte_operador(
  p_lot_id uuid,
  p_sector text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_grade jsonb;
  v_lancado jsonb;
  v_g integer := 0;
  v_a integer;
  v_b integer;
  v_t integer;
  v_rec record;
  v_fichas integer;
  v_sizes jsonb := '{}'::jsonb;
  v_por integer;
  v_falta integer;
  v_tem integer;
  v_batch uuid := gen_random_uuid();
BEGIN
  IF NOT public.operador_pode_cortar(p_sector) THEN
    RAISE EXCEPTION 'Só o operador deste setor fecha a ficha.'
      USING ERRCODE = '42501';
  END IF;

  SELECT l.grade INTO v_grade FROM public.order_lots l WHERE l.id = p_lot_id;
  IF v_grade IS NULL THEN
    RAISE EXCEPTION 'Talão não encontrado.' USING ERRCODE = 'P0002';
  END IF;
  v_lancado := public.corte_lancado_por_numero(p_lot_id, p_sector);

  FOR v_rec IN
    SELECT e.key AS tamanho, (e.value)::integer AS qtd
      FROM jsonb_each_text(v_grade) e
     WHERE (e.value)::integer > 0 AND left(e.key, 1) <> '_'
  LOOP
    IF v_g = 0 THEN
      v_g := v_rec.qtd;
    ELSE
      v_a := v_g;
      v_b := v_rec.qtd;
      WHILE v_b <> 0 LOOP
        v_t := v_b;
        v_b := v_a % v_b;
        v_a := v_t;
      END LOOP;
      v_g := v_a;
    END IF;
  END LOOP;
  IF v_g <= 0 THEN
    RETURN jsonb_build_object('fichas', 0);
  END IF;

  v_fichas := NULL;
  FOR v_rec IN
    SELECT e.key AS tamanho, (e.value)::integer AS qtd
      FROM jsonb_each_text(v_grade) e
     WHERE (e.value)::integer > 0 AND left(e.key, 1) <> '_'
  LOOP
    v_por := v_rec.qtd / v_g;
    IF v_por <= 0 THEN
      CONTINUE;
    END IF;
    SELECT COALESCE(n.pairs, 0) INTO v_tem
      FROM public.operador_corte_numeros n
     WHERE n.order_lot_id = p_lot_id
       AND n.sector = p_sector
       AND n.size_label = v_rec.tamanho;
    v_tem := COALESCE(v_tem, 0);
    v_falta := GREATEST(0, v_rec.qtd - COALESCE((v_lancado ->> v_rec.tamanho)::integer, 0));
    IF v_tem > v_falta THEN
      v_tem := v_falta;
    END IF;
    IF v_fichas IS NULL OR (v_tem / v_por) < v_fichas THEN
      v_fichas := v_tem / v_por;
    END IF;
  END LOOP;
  v_fichas := COALESCE(v_fichas, 0);
  IF v_fichas <= 0 THEN
    RETURN jsonb_build_object('fichas', 0, 'lot_id', p_lot_id);
  END IF;

  FOR v_rec IN
    SELECT e.key AS tamanho, (e.value)::integer AS qtd
      FROM jsonb_each_text(v_grade) e
     WHERE (e.value)::integer > 0 AND left(e.key, 1) <> '_'
  LOOP
    v_por := (v_rec.qtd / v_g) * v_fichas;
    IF v_por > 0 THEN
      v_sizes := v_sizes || jsonb_build_object(v_rec.tamanho, v_por);
    END IF;
  END LOOP;

  PERFORM public.exigir_apontamento_gravado(public.apontar_talao_registrado(
    p_lot_id, p_sector, v_sizes, gen_random_uuid(), v_batch, 'numero', NULL, NULL));

  UPDATE public.operador_corte_numeros n
     SET pairs = GREATEST(0, n.pairs - COALESCE((v_sizes ->> n.size_label)::integer, 0)),
         updated_at = now()
   WHERE n.order_lot_id = p_lot_id
     AND n.sector = p_sector;
  DELETE FROM public.operador_corte_numeros
   WHERE order_lot_id = p_lot_id
     AND sector = p_sector
     AND pairs = 0;

  RETURN jsonb_build_object('fichas', v_fichas, 'sizes', v_sizes, 'batch_id', v_batch);
END;
$$;

REVOKE ALL ON FUNCTION public.fechar_fichas_corte_operador(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fechar_fichas_corte_operador(uuid, text) TO authenticated, service_role;

COMMENT ON FUNCTION public.fechar_fichas_corte_operador(uuid, text) IS
  'Quando o rascunho cobre fichas inteiras do talão, lança esses pares uma vez (apontar_talao_registrado, origem numero) e tira o mesmo tanto do rascunho. Se o apontamento pedir confirmação, aborta e não consome o rascunho.';

CREATE OR REPLACE FUNCTION public.lancar_fichas_operador(
  p_order_id uuid,
  p_sector text,
  p_fichas integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lot record;
  v_lancado jsonb;
  v_g integer;
  v_a integer;
  v_b integer;
  v_t integer;
  v_rec record;
  v_cabem integer;
  v_pedido integer := GREATEST(0, COALESCE(p_fichas, 0));
  v_resta integer;
  v_n integer;
  v_por integer;
  v_falta integer;
  v_sizes jsonb;
  v_batch uuid := gen_random_uuid();
  v_partes jsonb := '[]'::jsonb;
  v_consumidos integer := 0;
  v_come integer;
BEGIN
  IF NOT public.operador_pode_cortar(p_sector) THEN
    RAISE EXCEPTION 'Só o operador deste setor lança as fichas de uma vez.'
      USING ERRCODE = '42501';
  END IF;
  IF v_pedido <= 0 THEN
    RAISE EXCEPTION 'Marque ao menos 1 ficha.' USING ERRCODE = '22023';
  END IF;

  v_resta := 0;
  FOR v_lot IN
    SELECT l.id, l.grade
      FROM public.order_lots l
     WHERE l.order_id = p_order_id
       AND l.status IS DISTINCT FROM 'cancelled'
     ORDER BY l.lot_number
  LOOP
    v_g := 0;
    FOR v_rec IN
      SELECT (e.value)::integer AS qtd
        FROM jsonb_each_text(v_lot.grade) e
       WHERE (e.value)::integer > 0 AND left(e.key, 1) <> '_'
    LOOP
      IF v_g = 0 THEN v_g := v_rec.qtd;
      ELSE
        v_a := v_g; v_b := v_rec.qtd;
        WHILE v_b <> 0 LOOP v_t := v_b; v_b := v_a % v_b; v_a := v_t; END LOOP;
        v_g := v_a;
      END IF;
    END LOOP;
    IF v_g <= 0 THEN CONTINUE; END IF;
    v_lancado := public.corte_lancado_por_numero(v_lot.id, p_sector);
    v_cabem := NULL;
    FOR v_rec IN
      SELECT e.key AS tamanho, (e.value)::integer AS qtd
        FROM jsonb_each_text(v_lot.grade) e
       WHERE (e.value)::integer > 0 AND left(e.key, 1) <> '_'
    LOOP
      v_por := v_rec.qtd / v_g;
      IF v_por <= 0 THEN CONTINUE; END IF;
      v_falta := GREATEST(0, v_rec.qtd - COALESCE((v_lancado ->> v_rec.tamanho)::integer, 0));
      IF v_cabem IS NULL OR (v_falta / v_por) < v_cabem THEN
        v_cabem := v_falta / v_por;
      END IF;
    END LOOP;
    v_resta := v_resta + COALESCE(v_cabem, 0);
  END LOOP;

  IF v_pedido > v_resta THEN
    RAISE EXCEPTION '% fichas passa o que falta (% fichas).', v_pedido, v_resta
      USING ERRCODE = '22023';
  END IF;

  v_resta := v_pedido;
  FOR v_lot IN
    SELECT l.id, l.grade
      FROM public.order_lots l
     WHERE l.order_id = p_order_id
       AND l.status IS DISTINCT FROM 'cancelled'
     ORDER BY l.lot_number
  LOOP
    EXIT WHEN v_resta <= 0;
    v_g := 0;
    FOR v_rec IN
      SELECT (e.value)::integer AS qtd
        FROM jsonb_each_text(v_lot.grade) e
       WHERE (e.value)::integer > 0 AND left(e.key, 1) <> '_'
    LOOP
      IF v_g = 0 THEN v_g := v_rec.qtd;
      ELSE
        v_a := v_g; v_b := v_rec.qtd;
        WHILE v_b <> 0 LOOP v_t := v_b; v_b := v_a % v_b; v_a := v_t; END LOOP;
        v_g := v_a;
      END IF;
    END LOOP;
    IF v_g <= 0 THEN CONTINUE; END IF;
    v_lancado := public.corte_lancado_por_numero(v_lot.id, p_sector);
    v_cabem := NULL;
    FOR v_rec IN
      SELECT e.key AS tamanho, (e.value)::integer AS qtd
        FROM jsonb_each_text(v_lot.grade) e
       WHERE (e.value)::integer > 0 AND left(e.key, 1) <> '_'
    LOOP
      v_por := v_rec.qtd / v_g;
      IF v_por <= 0 THEN CONTINUE; END IF;
      v_falta := GREATEST(0, v_rec.qtd - COALESCE((v_lancado ->> v_rec.tamanho)::integer, 0));
      IF v_cabem IS NULL OR (v_falta / v_por) < v_cabem THEN
        v_cabem := v_falta / v_por;
      END IF;
    END LOOP;
    v_n := LEAST(v_resta, COALESCE(v_cabem, 0));
    IF v_n <= 0 THEN CONTINUE; END IF;

    v_sizes := '{}'::jsonb;
    FOR v_rec IN
      SELECT e.key AS tamanho, (e.value)::integer AS qtd
        FROM jsonb_each_text(v_lot.grade) e
       WHERE (e.value)::integer > 0 AND left(e.key, 1) <> '_'
    LOOP
      v_por := (v_rec.qtd / v_g) * v_n;
      IF v_por > 0 THEN
        v_sizes := v_sizes || jsonb_build_object(v_rec.tamanho, v_por);
      END IF;
    END LOOP;

    PERFORM public.exigir_apontamento_gravado(public.apontar_talao_registrado(
      v_lot.id, p_sector, v_sizes, gen_random_uuid(), v_batch, 'fichas', NULL, NULL));

    FOR v_rec IN SELECT e.key AS tamanho, (e.value)::integer AS qtd FROM jsonb_each_text(v_sizes) e LOOP
      SELECT LEAST(COALESCE(n.pairs, 0), v_rec.qtd) INTO v_come
        FROM public.operador_corte_numeros n
       WHERE n.order_lot_id = v_lot.id AND n.sector = p_sector AND n.size_label = v_rec.tamanho;
      v_come := COALESCE(v_come, 0);
      v_consumidos := v_consumidos + v_come;
      UPDATE public.operador_corte_numeros
         SET pairs = GREATEST(0, pairs - v_come), updated_at = now()
       WHERE order_lot_id = v_lot.id AND sector = p_sector AND size_label = v_rec.tamanho;
    END LOOP;

    v_partes := v_partes || jsonb_build_array(jsonb_build_object('lot_id', v_lot.id, 'fichas', v_n, 'sizes', v_sizes));
    v_resta := v_resta - v_n;
  END LOOP;

  DELETE FROM public.operador_corte_numeros
   WHERE order_id = p_order_id AND sector = p_sector AND pairs = 0;

  RETURN jsonb_build_object(
    'fichas', v_pedido,
    'batch_id', v_batch,
    'partes', v_partes,
    'pares_rascunho_consumidos', v_consumidos
  );
END;
$$;

REVOKE ALL ON FUNCTION public.lancar_fichas_operador(uuid, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lancar_fichas_operador(uuid, text, integer) TO authenticated, service_role;

COMMENT ON FUNCTION public.lancar_fichas_operador(uuid, text, integer) IS
  'Lança N fichas da OP de uma vez (talão mais antigo primeiro) por apontar_talao_registrado origem fichas, e consome o rascunho dos mesmos pares para não contar duas vezes. Se um apontamento pedir confirmação, aborta o lote inteiro e não consome rascunho.';
