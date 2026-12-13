-- Modo Operador — rascunho do corte por numeração, dentro do talão.
--
-- RASCUNHO PARA APROVAÇÃO. NÃO APLICAR nesta etapa.
-- Não grava dado, não faz backfill e não altera lançamento existente.
-- O arquivo só entra no banco quando o dono autorizar.
--
-- O que é
--   O encarregado continua lançando o setor como hoje (apontar_talao /
--   apontar_talao_lote, origem 'fichas' ou 'numero'). Isso não muda.
--   O operador (quem corta) ganha duas dinâmicas na mesma Gestão:
--     1. Corte por talão — talão de 10 fichas. Digita os pares cortados em
--        cada número e vê a falta do número e do talão. Isso fica SÓ nesta
--        tabela, e NÃO mexe em production_pointings nem em order_lots.grade.
--     2. Lançamento — quando o corte está adiantado, lança de uma vez as
--        fichas já cortadas da OP (em vez de fechar de 10 em 10).
--
-- Como o rascunho vira lançamento do setor, sem duplicar
--   Uma ficha fecha quando TODO número do talão tem, no rascunho,
--   pelo menos os pares da ficha (34:1, 35:2, …). fechar_fichas_corte_operador
--   manda esses pares UMA vez para apontar_talao_registrado (origem 'numero',
--   a mesma porta do encarregado) e SÓ ENTÃO tira os pares do rascunho.
--   A falta oficial continua sendo o done do talão. O rascunho nunca é somado
--   por cima. Chamar de novo não acha ficha inteira e não aponta.
--   O lançamento total (lancar_fichas_operador) faz o mesmo em N fichas,
--   talão mais antigo primeiro, e consome o rascunho que já cobria esses
--   pares na mesma transação. apontar_talao recusa o que passa do saldo,
--   então um segundo clique não lança a ficha outra vez.
--
-- Quem acessa (sem papel novo — o que já existe)
--   Operador = linha ativa em production_operator_scopes. Vê as duas
--   dinâmicas, só nos setores do escopo. is_cutting_operator_restricted
--   continua fechando o resto do ERP, inclusive o lançamento do encarregado.
--   Estas RPCs é que escrevem: a policy restritiva zz_bloqueio_operador_corte
--   impede o operador de ler a tabela direto.
--   Encarregado = acesso a /producao/gestao sem escopo de operador. Vê só
--   o lançamento do setor. Não chama estas RPCs.
--   Admin = has_role admin (o escopo é ignorado, como hoje). Vê as três.

CREATE TABLE IF NOT EXISTS public.operador_corte_numeros (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_lot_id uuid NOT NULL REFERENCES public.order_lots(id) ON DELETE CASCADE,
  order_id uuid NOT NULL,
  sector text NOT NULL,
  size_label text NOT NULL,
  pairs integer NOT NULL CHECK (pairs >= 0),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT operador_corte_numeros_unico UNIQUE (order_lot_id, sector, size_label)
);

COMMENT ON TABLE public.operador_corte_numeros IS
  'Rascunho do Modo Operador: pares cortados por número dentro do talão, ainda não lançados no setor. Ao fechar fichas inteiras, os pares saem daqui e entram uma vez por apontar_talao_registrado.';

COMMENT ON COLUMN public.operador_corte_numeros.pairs IS
  'Pares já cortados neste número, neste talão e setor, que ainda não viraram lançamento. Não é delta: é o total digitado.';

CREATE INDEX IF NOT EXISTS operador_corte_numeros_op_setor_idx
  ON public.operador_corte_numeros (order_id, sector);

ALTER TABLE public.operador_corte_numeros ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS operador_corte_numeros_select ON public.operador_corte_numeros;
CREATE POLICY operador_corte_numeros_select ON public.operador_corte_numeros
  FOR SELECT TO authenticated
  USING (true);

REVOKE ALL ON TABLE public.operador_corte_numeros FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.operador_corte_numeros TO authenticated;
GRANT ALL ON TABLE public.operador_corte_numeros TO service_role;

-- Operador não lê a tabela direto (a RPC devolve o rascunho dele).
SELECT public.aplicar_bloqueio_operador_corte();

CREATE OR REPLACE FUNCTION public.operador_pode_cortar(p_sector text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_setores text[];
  v_setor text;
BEGIN
  IF v_uid IS NULL OR NOT public.is_approved_user() THEN
    RETURN false;
  END IF;
  IF public.has_role(v_uid, 'admin'::public.app_role) THEN
    RETURN true;
  END IF;
  v_setores := public.operator_scope_sectors(v_uid);
  IF v_setores IS NULL THEN
    RETURN false;
  END IF;
  FOREACH v_setor IN ARRAY v_setores LOOP
    IF public.canonical_stage_name(v_setor) = public.canonical_stage_name(p_sector) THEN
      RETURN true;
    END IF;
  END LOOP;
  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.operador_pode_cortar(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.operador_pode_cortar(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.registrar_corte_numero_operador(
  p_lot_id uuid,
  p_sector text,
  p_size text,
  p_pairs integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_order uuid;
  v_grade jsonb;
  v_cap integer;
  v_pairs integer := GREATEST(0, COALESCE(p_pairs, 0));
BEGIN
  IF NOT public.operador_pode_cortar(p_sector) THEN
    RAISE EXCEPTION 'Só o operador deste setor registra o corte por número.'
      USING ERRCODE = '42501';
  END IF;
  SELECT l.order_id, l.grade INTO v_order, v_grade
    FROM public.order_lots l
   WHERE l.id = p_lot_id;
  IF v_order IS NULL THEN
    RAISE EXCEPTION 'Talão não encontrado.' USING ERRCODE = 'P0002';
  END IF;
  v_cap := COALESCE((v_grade ->> p_size)::integer, 0);
  IF v_cap <= 0 THEN
    RAISE EXCEPTION 'O número % não está neste talão.', p_size USING ERRCODE = '22023';
  END IF;
  IF v_pairs > v_cap THEN
    v_pairs := v_cap;
  END IF;

  IF v_pairs = 0 THEN
    DELETE FROM public.operador_corte_numeros
     WHERE order_lot_id = p_lot_id
       AND sector = p_sector
       AND size_label = p_size;
  ELSE
    INSERT INTO public.operador_corte_numeros
      (order_lot_id, order_id, sector, size_label, pairs, updated_by)
    VALUES (p_lot_id, v_order, p_sector, p_size, v_pairs, v_uid)
    ON CONFLICT (order_lot_id, sector, size_label)
    DO UPDATE SET pairs = EXCLUDED.pairs, updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;

  RETURN jsonb_build_object('lot_id', p_lot_id, 'size', p_size, 'pairs', v_pairs, 'cap', v_cap);
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_corte_numero_operador(uuid, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_corte_numero_operador(uuid, text, text, integer) TO authenticated, service_role;

-- Pares já lançados no setor, por número, a partir do apontamento do talão.
CREATE OR REPLACE FUNCTION public.corte_lancado_por_numero(p_lot_id uuid, p_sector text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(jsonb_object_agg(s.size_label, s.pares), '{}'::jsonb)
    FROM (
      SELECT e.key AS size_label,
             SUM((e.value)::integer) AS pares
        FROM public.production_pointings pp
        CROSS JOIN LATERAL jsonb_each_text(COALESCE(pp.lot_size_breakdown, '{}'::jsonb)) e
       WHERE pp.order_lot_id = p_lot_id
         AND public.canonical_stage_name(pp.stage_name) = public.canonical_stage_name(p_sector)
       GROUP BY e.key
    ) s
   WHERE s.pares > 0;
$$;

REVOKE ALL ON FUNCTION public.corte_lancado_por_numero(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.corte_lancado_por_numero(uuid, text) TO authenticated, service_role;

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

  PERFORM public.apontar_talao_registrado(
    p_lot_id, p_sector, v_sizes, gen_random_uuid(), v_batch, 'numero', NULL, NULL);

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
  'Quando o rascunho cobre fichas inteiras do talão, lança esses pares uma vez (apontar_talao_registrado, origem numero) e tira o mesmo tanto do rascunho. Sem ficha inteira, não aponta.';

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

    PERFORM public.apontar_talao_registrado(
      v_lot.id, p_sector, v_sizes, gen_random_uuid(), v_batch, 'fichas', NULL, NULL);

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
  'Lança N fichas da OP de uma vez (talão mais antigo primeiro) por apontar_talao_registrado origem fichas, e consome o rascunho dos mesmos pares para não contar duas vezes.';

CREATE OR REPLACE FUNCTION public.listar_corte_numero_operador(p_sector text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'lot_id', n.order_lot_id,
           'size', n.size_label,
           'pairs', n.pairs
         )), '[]'::jsonb)
    FROM public.operador_corte_numeros n
   WHERE public.canonical_stage_name(n.sector) = public.canonical_stage_name(p_sector)
     AND public.operador_pode_cortar(p_sector);
$$;

REVOKE ALL ON FUNCTION public.listar_corte_numero_operador(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_corte_numero_operador(text) TO authenticated, service_role;

COMMENT ON FUNCTION public.listar_corte_numero_operador(text) IS
  'Rascunho do operador neste setor. A policy restritiva impede o SELECT direto; a leitura passa por aqui.';
