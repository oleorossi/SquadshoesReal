-- Remessa ao prestador por talão = uma OS (OS-xxxxx) com os talões escolhidos.
-- NÃO altera atelier_lots nem service_orders já existentes (LOTE-00004, OS atuais).
-- O número da OS sai da sequência oficial so_number_seq. Não inserimos em
-- service_orders aqui para não disparar gatilhos financeiros/de fila; a OS
-- vive em atelier_talao_os e aparece na tela de remessa/retorno.

CREATE TABLE IF NOT EXISTS public.atelier_talao_os (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  os_number text NOT NULL UNIQUE,
  contractor_id uuid REFERENCES public.contractors(id),
  contractor_name text,
  status text NOT NULL DEFAULT 'enviada'
    CHECK (status IN ('aberta', 'enviada', 'parcial', 'retornada', 'cancelada')),
  sent_at date,
  due_back_on date,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);

CREATE TABLE IF NOT EXISTS public.atelier_talao_os_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  os_id uuid NOT NULL REFERENCES public.atelier_talao_os(id) ON DELETE CASCADE,
  order_lot_id uuid NOT NULL REFERENCES public.order_lots(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'enviado' CHECK (status IN ('a_enviar', 'enviado', 'retornado')),
  sent_at date,
  returned_at date,
  UNIQUE (os_id, order_lot_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS atelier_talao_os_items_open_lot_uidx
  ON public.atelier_talao_os_items (order_lot_id)
  WHERE status IN ('a_enviar', 'enviado');

CREATE TABLE IF NOT EXISTS public.order_lot_components (
  order_lot_id uuid NOT NULL REFERENCES public.order_lots(id) ON DELETE CASCADE,
  component text NOT NULL CHECK (component IN ('palmilha', 'solado', 'cabedal')),
  ready_at timestamptz,
  PRIMARY KEY (order_lot_id, component)
);

ALTER TABLE public.atelier_talao_os ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.atelier_talao_os_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_lot_components ENABLE ROW LEVEL SECURITY;

CREATE POLICY atelier_talao_os_select ON public.atelier_talao_os
  FOR SELECT TO authenticated USING (true);
CREATE POLICY atelier_talao_os_items_select ON public.atelier_talao_os_items
  FOR SELECT TO authenticated USING (true);
CREATE POLICY order_lot_components_select ON public.order_lot_components
  FOR SELECT TO authenticated USING (true);

COMMENT ON TABLE public.atelier_talao_os IS
  'OS de remessa de cabedal composta por talões inteiros. Não substitui atelier_lots existentes.';

CREATE OR REPLACE FUNCTION public.proximo_numero_os_talao()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_n bigint;
BEGIN
  v_n := nextval('public.so_number_seq');
  RETURN 'OS-' || lpad(v_n::text, 5, '0');
END;
$$;
REVOKE ALL ON FUNCTION public.proximo_numero_os_talao() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.proximo_numero_os_talao() TO service_role;

CREATE OR REPLACE FUNCTION public.enviar_os_taloes(
  p_contractor_id uuid,
  p_lot_ids uuid[],
  p_due_back_on date DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_client_request_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_cutover timestamptz;
  v_os text;
  v_id uuid;
  v_name text;
  v_lot uuid;
  v_ok int;
BEGIN
  IF p_lot_ids IS NULL OR array_length(p_lot_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Escolha ao menos 1 talão inteiro para a OS.' USING ERRCODE = '22023';
  END IF;
  SELECT cutover_at INTO v_cutover FROM public.production_lot_settings LIMIT 1;
  IF v_cutover IS NULL THEN
    RAISE EXCEPTION 'Configuração de talões ausente.' USING ERRCODE = '22023';
  END IF;
  SELECT c.name INTO v_name FROM public.contractors c WHERE c.id = p_contractor_id;
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Prestador não encontrado.' USING ERRCODE = '22023';
  END IF;

  FOREACH v_lot IN ARRAY p_lot_ids LOOP
    SELECT COUNT(*) INTO v_ok
      FROM public.order_lots l
      JOIN public.orders o ON o.id = l.order_id
     WHERE l.id = v_lot
       AND o.created_at >= v_cutover
       AND l.grade IS NOT NULL;
    IF v_ok = 0 THEN
      RAISE EXCEPTION 'O talão % não pode ir em OS nova (só talões de OPs novas).', v_lot USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.atelier_talao_os_items i
       WHERE i.order_lot_id = v_lot AND i.status IN ('a_enviar', 'enviado')
    ) THEN
      RAISE EXCEPTION 'Há talão que já está em uma OS em aberto.' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  v_os := public.proximo_numero_os_talao();
  INSERT INTO public.atelier_talao_os (os_number, contractor_id, contractor_name, status, sent_at, due_back_on, notes, created_by)
  VALUES (v_os, p_contractor_id, v_name, 'enviada', CURRENT_DATE, p_due_back_on, p_notes, auth.uid())
  RETURNING id INTO v_id;

  INSERT INTO public.atelier_talao_os_items (os_id, order_lot_id, status, sent_at)
  SELECT v_id, x, 'enviado', CURRENT_DATE FROM unnest(p_lot_ids) AS x;

  RETURN jsonb_build_object('success', true, 'os_id', v_id, 'os', v_os, 'taloes', array_length(p_lot_ids, 1));
END;
$$;
REVOKE ALL ON FUNCTION public.enviar_os_taloes(uuid, uuid[], date, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enviar_os_taloes(uuid, uuid[], date, text, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.receber_talao_os(p_lot_id uuid, p_client_request_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_os_id uuid;
  v_os text;
  v_open int;
  v_back int;
BEGIN
  UPDATE public.atelier_talao_os_items i
     SET status = 'retornado', returned_at = CURRENT_DATE
   WHERE i.order_lot_id = p_lot_id
     AND i.status = 'enviado'
  RETURNING i.os_id INTO v_os_id;
  IF v_os_id IS NULL THEN
    RAISE EXCEPTION 'Este talão não está na rua para conferir.' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) FILTER (WHERE status = 'enviado'),
         count(*) FILTER (WHERE status = 'retornado')
    INTO v_open, v_back
    FROM public.atelier_talao_os_items WHERE os_id = v_os_id;
  UPDATE public.atelier_talao_os
     SET status = CASE WHEN v_open = 0 THEN 'retornada' ELSE 'parcial' END
   WHERE id = v_os_id
  RETURNING os_number INTO v_os;
  RETURN jsonb_build_object('success', true, 'os', v_os, 'lot_id', p_lot_id, 'falta', v_open, 'voltaram', v_back);
END;
$$;
REVOKE ALL ON FUNCTION public.receber_talao_os(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receber_talao_os(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_os_taloes_painel()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', os.id,
    'os', os.os_number,
    'prestador', os.contractor_name,
    'prestadorId', os.contractor_id,
    'status', os.status,
    'enviadaEm', os.sent_at,
    'prazoVolta', os.due_back_on,
    'itens', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'lotId', i.order_lot_id,
                'n', l.lot_number,
                'quantity', l.quantity,
                'grade', l.grade,
                'status', i.status,
                'enviadoEm', i.sent_at,
                'retornadoEm', i.returned_at,
                'op', o.order_number,
                'pv', so.order_number,
                'pedido_cliente', NULLIF(btrim(so.client_order_number), ''),
                'client', so.client_name,
                'ref', ts.name,
                'color', o.color
              ) ORDER BY l.lot_number), '[]'::jsonb)
              FROM public.atelier_talao_os_items i
              JOIN public.order_lots l ON l.id = i.order_lot_id
              JOIN public.orders o ON o.id = l.order_id
              LEFT JOIN public.sale_orders so ON so.id = o.sale_order_id
              LEFT JOIN public.technical_sheets ts ON ts.id = o.reference_id
              WHERE i.os_id = os.id)
  ) ORDER BY os.sent_at DESC, os.os_number), '[]'::jsonb)
  FROM public.atelier_talao_os os
  WHERE os.status IS DISTINCT FROM 'cancelada'
    AND (auth.uid() IS NOT NULL OR current_user IN ('postgres', 'service_role'));
$$;
REVOKE ALL ON FUNCTION public.get_os_taloes_painel() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_os_taloes_painel() TO authenticated, service_role;

COMMENT ON FUNCTION public.enviar_os_taloes(uuid, uuid[], date, text, uuid) IS
  'Cria uma OS (número oficial OS-xxxxx) com os talões inteiros escolhidos. Não altera atelier_lots existentes.';
