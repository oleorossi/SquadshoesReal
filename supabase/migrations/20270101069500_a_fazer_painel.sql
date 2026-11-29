-- Painel "A fazer" — snapshot matinal das pendências do chão de fábrica.
-- t198u / t198s1502: lista priorizada, gerada às 06:30 BRT de segunda a sábado.
-- Consultas leves (só PVs abertos, OCs não canceladas, demandas atuais, 300 produtos, 50 títulos).
-- Não altera PV, OC, estoque, flags do motor.

CREATE TABLE IF NOT EXISTS public.a_fazer_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  generated_at timestamptz NOT NULL DEFAULT now(),
  generated_for_date date NOT NULL,
  item_count integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.a_fazer_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_id uuid NOT NULL REFERENCES public.a_fazer_snapshots(id) ON DELETE CASCADE,
  item_key text NOT NULL,
  prioridade text NOT NULL CHECK (prioridade IN ('Urgente', 'Hoje', 'Atenção')),
  categoria text NOT NULL,
  descricao text NOT NULL,
  ref_label text,
  link text,
  porque text,
  sort_w integer NOT NULL DEFAULT 100,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (snapshot_id, item_key)
);

CREATE TABLE IF NOT EXISTS public.a_fazer_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_id uuid NOT NULL REFERENCES public.a_fazer_snapshots(id) ON DELETE CASCADE,
  item_key text NOT NULL,
  action text NOT NULL CHECK (action IN ('feito', 'adiar')),
  actor_id uuid,
  acted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (snapshot_id, item_key)
);

CREATE INDEX IF NOT EXISTS a_fazer_items_snapshot_idx ON public.a_fazer_items (snapshot_id);
CREATE INDEX IF NOT EXISTS a_fazer_actions_snapshot_idx ON public.a_fazer_actions (snapshot_id);

COMMENT ON TABLE public.a_fazer_snapshots IS
  'Geração matinal do painel A fazer. Uma linha por dia; itens feitos ou adiados somem só até a próxima geração.';
COMMENT ON TABLE public.a_fazer_items IS
  'Itens da geração corrente (e das anteriores, por 14 dias).';
COMMENT ON TABLE public.a_fazer_actions IS
  'Feito ou adiar vale só para o snapshot em que foi marcado. Se a pendência continuar, volta na manhã seguinte.';

ALTER TABLE public.a_fazer_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.a_fazer_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.a_fazer_actions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.a_fazer_snapshots FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.a_fazer_items FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.a_fazer_actions FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.fmt_br_money(n numeric)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $fn$
  SELECT 'R$ ' || replace(replace(replace(trim(to_char(coalesce(n, 0), 'FM999,999,990.00')), ',', 'X'), '.', ','), 'X', '.');
$fn$;

CREATE OR REPLACE FUNCTION private.fmt_br_qty(n numeric)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $fn$
  SELECT replace(replace(replace(trim(to_char(round(coalesce(n, 0), 2), 'FM999,999,990.00')), ',', 'X'), '.', ','), 'X', '.');
$fn$;

CREATE OR REPLACE FUNCTION private.build_a_fazer_item_rows()
RETURNS TABLE (
  item_key text,
  prioridade text,
  categoria text,
  descricao text,
  ref_label text,
  link text,
  porque text,
  sort_w integer,
  payload jsonb
)
LANGUAGE sql
STABLE
SET search_path TO public, private
AS $fn$
WITH open_pv AS (
  SELECT so.id, so.order_number, so.status, so.client_name, so.delivery_deadline,
         so.command_phase, so.created_at, so.updated_at,
         CURRENT_DATE - so.delivery_deadline AS days_vs_deadline
  FROM sale_orders so
  WHERE so.deleted_at IS NULL
    AND so.status IN ('Aprovado', 'Em Produção', 'Rascunho', 'Pendente')
),
open_ids AS (
  SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) AS ids FROM open_pv
),
po_open AS (
  SELECT po.*
  FROM purchase_orders po, open_ids oid
  WHERE po.reference_order_id = ANY (oid.ids)
     OR po.source_pv_ids && oid.ids
     OR po.linked_sale_order_ids && oid.ids
),
items AS (
  -- 1. Prazos de pedidos já liberados (rascunho tem item próprio)
  SELECT
    'prazo:' || p.order_number AS item_key,
    CASE
      WHEN p.days_vs_deadline > 0 THEN 'Urgente'
      WHEN p.days_vs_deadline >= -3 THEN 'Hoje'
      ELSE 'Atenção'
    END AS prioridade,
    'Prazo de entrega'::text AS categoria,
    CASE
      WHEN p.days_vs_deadline > 0 THEN
        'O ' || p.order_number || ' de ' || btrim(p.client_name)
        || ' já passou ' || p.days_vs_deadline || ' '
        || CASE WHEN p.days_vs_deadline = 1 THEN 'dia' ELSE 'dias' END
        || ' do prazo (' || to_char(p.delivery_deadline, 'DD/MM') || ').'
      WHEN p.days_vs_deadline = 0 THEN
        'O ' || p.order_number || ' de ' || btrim(p.client_name) || ' vence hoje.'
      ELSE
        'O ' || p.order_number || ' de ' || btrim(p.client_name)
        || ' vence em ' || to_char(p.delivery_deadline, 'DD/MM') || '.'
    END AS descricao,
    p.order_number AS ref_label,
    '/sales?q=' || p.order_number AS link,
    'Prazo de entrega em ' || to_char(p.delivery_deadline, 'DD/MM/YYYY')
      || ' · status ' || p.status AS porque,
    CASE WHEN p.days_vs_deadline > 0 THEN 10 ELSE 40 END AS sort_w,
    jsonb_build_object('sale_order_id', p.id, 'days', p.days_vs_deadline) AS payload
  FROM open_pv p
  WHERE p.delivery_deadline IS NOT NULL
    AND p.status IN ('Aprovado', 'Em Produção')
    AND p.days_vs_deadline >= -7

  UNION ALL

  -- 2. Aguardando Cabedal (fase derivada: Aprovado + OP de pré-produção)
  SELECT
    'cabedal:' || p.order_number,
    CASE WHEN coalesce(p.days_vs_deadline, 0) > 0
              OR (CURRENT_DATE - min(o.cabedal_preproduction_at)::date) >= 2
         THEN 'Urgente' ELSE 'Hoje' END,
    'Aguardando Cabedal',
    'O ' || p.order_number || ' segue em Aguardando Cabedal desde '
      || to_char(min(o.cabedal_preproduction_at), 'DD/MM')
      || '. Costura do cabedal e aviamento continuam travados.',
    p.order_number,
    '/sales?q=' || p.order_number,
    count(*)::text || ' ' || CASE WHEN count(*) = 1 THEN 'OP' ELSE 'OPs' END
      || ' de pré-produção ainda Reservado.',
    15,
    jsonb_build_object('ops', count(*))
  FROM open_pv p
  JOIN orders o
    ON o.sale_order_id = p.id
   AND o.deleted_at IS NULL
   AND o.cabedal_preproduction_at IS NOT NULL
  WHERE p.status = 'Aprovado'
  GROUP BY p.order_number, p.days_vs_deadline

  UNION ALL

  -- 3. OC pending de aprovação, de PV aberto ou recente (14 dias)
  SELECT
    'oc-aprovacao:' || po.order_number,
    'Hoje',
    'Compras',
    'A ' || po.order_number || ' da ' || btrim(po.supplier_name)
      || ' ainda precisa da sua aprovação.'
      || CASE WHEN po.notes ILIKE '%tira%' THEN ' É pedido de tiras/napa.' ELSE '' END,
    po.order_number,
    '/purchase-orders?q=' || po.order_number || '&open=' || po.id::text,
    coalesce(nullif(btrim(po.notes), ''), 'OC pendente de aprovação')
      || ' · ' || itens.n::text || ' ' || CASE WHEN itens.n = 1 THEN 'item' ELSE 'itens' END || '.',
    20,
    jsonb_build_object('purchase_order_id', po.id, 'items', itens.n)
  FROM purchase_orders po
  CROSS JOIN LATERAL (
    SELECT count(*)::int AS n FROM purchase_order_items i WHERE i.purchase_order_id = po.id
  ) itens
  WHERE po.status = 'pending'
    AND po.approval_status = 'pendente_aprovacao'
    AND (
      po.id IN (SELECT id FROM po_open)
      OR po.created_at >= (CURRENT_DATE - 14)
    )

  UNION ALL

  -- 4. OC A definir vinculada a PV aberto (ou com preço provisório nesses PVs)
  SELECT
    'oc-a-definir:' || po.order_number,
    'Hoje',
    'Compras',
    'A ' || po.order_number || ' está com fornecedor A definir'
      || CASE WHEN EXISTS (
           SELECT 1 FROM purchase_order_items i
           WHERE i.purchase_order_id = po.id AND coalesce(i.unit_price, 0) <= 0.01001
         ) THEN ' e preço provisório de R$ 0,01' ELSE '' END
      || '. Falta escolher o fornecedor.',
    po.order_number,
    '/purchase-orders?q=' || po.order_number || '&open=' || po.id::text,
    (
      SELECT string_agg(
               btrim(coalesce(pr.name, 'item')) || ' ('
               || private.fmt_br_qty(i.quantity) || ' ' || coalesce(i.unit, 'un') || ')',
               ', ' ORDER BY pr.name
             )
      FROM purchase_order_items i
      LEFT JOIN products pr ON pr.id = i.product_id
      WHERE i.purchase_order_id = po.id
    ),
    25,
    jsonb_build_object('purchase_order_id', po.id)
  FROM po_open po
  WHERE po.supplier_name ILIKE 'A definir'
    AND po.status NOT IN ('cancelled', 'approved', 'received')

  UNION ALL

  -- 5. Tiras a produzir
  SELECT
    'tiras-produzir:' || p.order_number,
    CASE WHEN min(d.required_at) < CURRENT_DATE THEN 'Urgente' ELSE 'Hoje' END,
    'Tiras',
    'Falta produzir '
      || private.fmt_br_qty(sum(d.replenishment_required_m))
      || ' m de tira no ' || p.order_number
      || ': ' || string_agg(DISTINCT coalesce(pr.name, 'tira'), ', ')
      || '.',
    p.order_number,
    '/atelie?view=tiras&pedido=' || p.order_number,
    'Necessidade com data ' || to_char(min(d.required_at), 'DD/MM')
      || '. Usar estoque pronto e produzir o que faltar.',
    18,
    jsonb_build_object('meters', sum(d.replenishment_required_m))
  FROM open_pv p
  JOIN sale_order_strap_demands d
    ON d.sale_order_id = p.id AND d.is_current AND d.status = 'pending'
  LEFT JOIN products pr ON pr.id = d.finished_product_id
  WHERE d.replenishment_required_m > 0
  GROUP BY p.order_number

  UNION ALL

  -- 6. Tiras suspensas
  SELECT
    'tiras-suspensas:' || p.order_number,
    'Hoje',
    'Tiras',
    'As tiras do ' || p.order_number || ' estão suspensas ('
      || string_agg(DISTINCT coalesce(pr.name, 'tira'), ', ')
      || '). Conferir se a napa já chegou ou se a produção pode seguir.',
    p.order_number,
    '/atelie?view=tiras&pedido=' || p.order_number,
    'Demandas suspensas com '
      || private.fmt_br_qty(sum(d.replenishment_required_m)) || ' m ainda em aberto.',
    28,
    jsonb_build_object('meters', sum(d.replenishment_required_m))
  FROM open_pv p
  JOIN sale_order_strap_demands d
    ON d.sale_order_id = p.id AND d.is_current AND d.status = 'suspended'
  LEFT JOIN products pr ON pr.id = d.finished_product_id
  WHERE d.replenishment_required_m > 0
  GROUP BY p.order_number

  UNION ALL

  -- 7. OPs Em Produção paradas (sem estágio iniciado há 3+ dias)
  SELECT
    'op-parada:' || p.order_number,
    'Urgente',
    'Produção',
    'As OPs do ' || p.order_number || ' ('
      || string_agg(DISTINCT coalesce(nullif(ts.name, ''), o.order_number), ', ')
      || ') estão Em Produção há '
      || (CURRENT_DATE - min(o.created_at)::date)
      || ' dias sem apontamento em nenhum setor.',
    p.order_number,
    '/producao/kanban?q=' || p.order_number,
    'Nenhum setor com estágio iniciado. Pedido ' || p.status || '.',
    16,
    jsonb_build_object('days', (CURRENT_DATE - min(o.created_at)::date))
  FROM open_pv p
  JOIN orders o
    ON o.sale_order_id = p.id
   AND o.deleted_at IS NULL
   AND o.status IN ('Em Produção', 'Em produção')
  LEFT JOIN technical_sheets ts ON ts.id = o.reference_id
  WHERE NOT EXISTS (
    SELECT 1 FROM order_stages s
    WHERE s.order_id = o.id
      AND s.completed_at IS NULL
      AND (s.started_at IS NOT NULL OR s.status IN ('em_andamento', 'Em Andamento'))
  )
  GROUP BY p.order_number, p.status
  HAVING (CURRENT_DATE - min(o.created_at)::date) >= 3

  UNION ALL

  -- 8. Fichas com tira e sem família, em PV aberto
  SELECT
    'ficha-familia:' || coalesce(nullif(ts.code, ''), ts.name),
    'Atenção',
    'Cadastro',
    'A ficha ' || coalesce(nullif(ts.code, ''), ts.name)
      || ' está no ' || string_agg(DISTINCT p.order_number, ', ')
      || ' com tira, mas ainda sem família no cadastro.',
    coalesce(nullif(ts.code, ''), ts.name),
    '/fichas-tecnicas?q=' || replace(coalesce(nullif(ts.code, ''), ts.name), ' ', '%20'),
    'Sem família o estoque e a produção interna de tira não se agrupam pela cor.',
    60,
    jsonb_build_object('sheet_id', ts.id)
  FROM open_pv p
  JOIN orders o ON o.sale_order_id = p.id AND o.deleted_at IS NULL
  JOIN technical_sheets ts ON ts.id = o.reference_id
  WHERE coalesce(ts.has_straps, false) = true
    AND ts.strap_base_group_id IS NULL
  GROUP BY ts.id, ts.code, ts.name

  UNION ALL

  -- 9. Saldos divergentes (agregado)
  SELECT
    'saldos-divergentes',
    'Atenção',
    'Estoque',
    count(*)::text || ' produtos ativos estão com saldo divergente entre a tela e o campo de conferência. Vale uma conferência física.',
    count(*)::text || ' itens',
    '/ajuste-estoque',
    'Os campos quantity e current_stock não batem.',
    70,
    jsonb_build_object('count', count(*))
  FROM products
  WHERE active IS TRUE
    AND abs(coalesce(quantity, 0) - coalesce(current_stock, 0)) > 0.0001
  HAVING count(*) > 0

  UNION ALL

  -- 10. Títulos vencidos (agregado)
  SELECT
    'ar-vencidos',
    'Atenção',
    'Financeiro',
    count(*)::text || ' títulos a receber já venceram, somando '
      || private.fmt_br_money(sum(amount - coalesce(amount_received, 0)))
      || '. O recebimento continua só nos lançamentos avulsos.',
    count(*)::text || ' títulos',
    '/financeiro',
    'De ' || (SELECT count(*) FROM accounts_receivable a2
              WHERE a2.status IN ('pending', 'open', 'parcial', 'partial'))::text
      || ' títulos pendentes ('
      || (SELECT private.fmt_br_money(sum(amount - coalesce(amount_received, 0)))
          FROM accounts_receivable a3
          WHERE a3.status IN ('pending', 'open', 'parcial', 'partial'))
      || ' no total).',
    80,
    jsonb_build_object(
      'overdue', count(*),
      'overdue_amount', sum(amount - coalesce(amount_received, 0))
    )
  FROM accounts_receivable ar
  WHERE ar.status IN ('pending', 'open', 'parcial', 'partial')
    AND ar.due_date < CURRENT_DATE
  HAVING count(*) > 0

  UNION ALL

  -- 11. Rascunhos/sugestões de OC de PVs abertos (sem as A definir já listadas)
  SELECT
    'oc-rascunhos-abertos',
    'Atenção',
    'Compras',
    count(*)::text || ' rascunhos ou sugestões de OC de pedidos ainda abertos esperam revisão. As OCs novas daqui pra frente já saem aprovadas; estas ficaram de fora.',
    count(*)::text || ' OCs',
    '/purchase-orders?status=draft,suggested',
    string_agg(po.order_number, ', ' ORDER BY po.order_number),
    65,
    jsonb_build_object('count', count(*))
  FROM po_open po
  WHERE po.approval_status = 'pendente_aprovacao'
    AND po.status IN ('draft', 'suggested')
    AND po.supplier_name NOT ILIKE 'A definir'
  HAVING count(*) > 0

  UNION ALL

  -- 12. Rascunhos/pendências de pedidos já encerrados (agregado)
  SELECT
    'oc-rascunhos-antigos',
    'Atenção',
    'Compras',
    count(*)::text || ' rascunhos ou pendências de OC de pedidos já encerrados ainda estão abertos. Dá para cancelar ou ignorar com calma.',
    count(*)::text || ' OCs',
    '/purchase-orders?status=draft,suggested,pending',
    'OCs sem vínculo com pedido aberto.',
    90,
    jsonb_build_object('count', count(*))
  FROM purchase_orders po
  WHERE po.approval_status = 'pendente_aprovacao'
    AND po.status IN ('draft', 'suggested', 'pending')
    AND po.id NOT IN (SELECT id FROM po_open)
  HAVING count(*) > 0

  UNION ALL

  -- 13. PVs rascunho com prazo perto ou falha no comando
  SELECT
    'pv-rascunho:' || p.order_number,
    CASE WHEN p.command_phase = 'failed' THEN 'Hoje'
         WHEN p.days_vs_deadline >= -1 THEN 'Hoje'
         ELSE 'Atenção' END,
    'Comercial',
    CASE
      WHEN p.command_phase = 'failed' THEN
        'O rascunho ' || p.order_number || ' de ' || btrim(p.client_name)
        || ' falhou ao tentar ir para produção. Prazo em '
        || to_char(p.delivery_deadline, 'DD/MM') || '.'
      ELSE
        'O rascunho ' || p.order_number || ' de ' || btrim(p.client_name)
        || ' ainda não foi aprovado e o prazo é '
        || to_char(p.delivery_deadline, 'DD/MM') || '.'
    END,
    p.order_number,
    '/sales?q=' || p.order_number,
    CASE WHEN p.command_phase = 'failed' THEN 'A promoção para produção falhou.' ELSE 'Status Rascunho.' END,
    35,
    jsonb_build_object('sale_order_id', p.id, 'command_phase', p.command_phase)
  FROM open_pv p
  WHERE p.status = 'Rascunho'
    AND (p.delivery_deadline IS NOT NULL OR p.command_phase = 'failed')
)
SELECT item_key, prioridade, categoria, descricao, ref_label, link, porque, sort_w, payload
FROM items
ORDER BY CASE prioridade WHEN 'Urgente' THEN 0 WHEN 'Hoje' THEN 1 ELSE 2 END, sort_w, item_key;
$fn$;

CREATE OR REPLACE FUNCTION public.refresh_a_fazer_snapshot()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public, private
AS $fn$
DECLARE
  v_id uuid;
  v_date date := ((now() AT TIME ZONE 'America/Sao_Paulo')::date);
  v_count integer;
BEGIN
  INSERT INTO public.a_fazer_snapshots (generated_for_date)
  VALUES (v_date)
  RETURNING id INTO v_id;

  INSERT INTO public.a_fazer_items (
    snapshot_id, item_key, prioridade, categoria, descricao, ref_label, link, porque, sort_w, payload
  )
  SELECT v_id, item_key, prioridade, categoria, descricao, ref_label, link, porque, sort_w, payload
  FROM private.build_a_fazer_item_rows();

  GET DIAGNOSTICS v_count = ROW_COUNT;
  UPDATE public.a_fazer_snapshots SET item_count = v_count WHERE id = v_id;

  DELETE FROM public.a_fazer_snapshots
  WHERE generated_at < now() - interval '14 days'
    AND id <> v_id;

  RETURN v_count;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.list_a_fazer_items()
RETURNS TABLE (
  snapshot_id uuid,
  generated_at timestamptz,
  generated_for_date date,
  item_key text,
  prioridade text,
  categoria text,
  descricao text,
  ref_label text,
  link text,
  porque text,
  sort_w integer,
  payload jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public, private
AS $fn$
DECLARE
  v_snap public.a_fazer_snapshots%ROWTYPE;
BEGIN
  SELECT * INTO v_snap
  FROM public.a_fazer_snapshots
  ORDER BY generated_at DESC
  LIMIT 1;

  IF v_snap.id IS NULL THEN
    PERFORM public.refresh_a_fazer_snapshot();
    SELECT * INTO v_snap
    FROM public.a_fazer_snapshots
    ORDER BY generated_at DESC
    LIMIT 1;
  END IF;

  RETURN QUERY
  SELECT
    v_snap.id,
    v_snap.generated_at,
    v_snap.generated_for_date,
    i.item_key,
    i.prioridade,
    i.categoria,
    i.descricao,
    i.ref_label,
    i.link,
    i.porque,
    i.sort_w,
    i.payload
  FROM public.a_fazer_items i
  WHERE i.snapshot_id = v_snap.id
    AND NOT EXISTS (
      SELECT 1 FROM public.a_fazer_actions a
      WHERE a.snapshot_id = v_snap.id AND a.item_key = i.item_key
    )
  ORDER BY CASE i.prioridade WHEN 'Urgente' THEN 0 WHEN 'Hoje' THEN 1 ELSE 2 END, i.sort_w, i.item_key;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.act_on_a_fazer_item(p_item_key text, p_action text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public
AS $fn$
DECLARE
  v_snap_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Faça login para marcar o item do painel A fazer'
      USING ERRCODE = '42501';
  END IF;

  IF p_action NOT IN ('feito', 'adiar') THEN
    RAISE EXCEPTION 'Ação inválida no painel A fazer'
      USING ERRCODE = '22023';
  END IF;

  SELECT id INTO v_snap_id
  FROM public.a_fazer_snapshots
  ORDER BY generated_at DESC
  LIMIT 1;

  IF v_snap_id IS NULL THEN
    RAISE EXCEPTION 'O painel A fazer ainda não tem lista gerada'
      USING ERRCODE = 'P0002';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.a_fazer_items i
    WHERE i.snapshot_id = v_snap_id AND i.item_key = p_item_key
  ) THEN
    RAISE EXCEPTION 'Item não encontrado no painel de hoje'
      USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.a_fazer_actions (snapshot_id, item_key, action, actor_id)
  VALUES (v_snap_id, p_item_key, p_action, auth.uid())
  ON CONFLICT (snapshot_id, item_key) DO UPDATE
    SET action = EXCLUDED.action,
        actor_id = EXCLUDED.actor_id,
        acted_at = now();
END;
$fn$;

REVOKE ALL ON FUNCTION public.refresh_a_fazer_snapshot() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.list_a_fazer_items() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.act_on_a_fazer_item(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_a_fazer_items() TO authenticated;
GRANT EXECUTE ON FUNCTION public.act_on_a_fazer_item(text, text) TO authenticated;

DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'a-fazer-snapshot-matinal') THEN
      PERFORM cron.unschedule('a-fazer-snapshot-matinal');
    END IF;
    PERFORM cron.schedule(
      'a-fazer-snapshot-matinal',
      '30 6 * * 1-6',
      $cmd$SELECT public.refresh_a_fazer_snapshot();$cmd$
    );
  END IF;
END;
$cron$;
