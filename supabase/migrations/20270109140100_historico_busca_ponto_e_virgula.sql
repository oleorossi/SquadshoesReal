-- Histórico de lançamentos: ';' refina a busca (AND).
-- Sem ';', o ILIKE da frase inteira continua valendo; o normalize_search
-- só acrescenta acerto (acento/caixa). Não grava dado e não cria tabela.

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
             AND (
               v_busca IS NULL
               OR NOT EXISTS (
                 SELECT 1
                   FROM regexp_split_to_table(v_busca, ';') AS s(term)
                  WHERE btrim(term) <> ''
                    AND concat_ws(' ', o.order_number, so.order_number, ts.name, o.color, so.client_name, pp.note)
                          NOT ILIKE '%' || btrim(term) || '%'
                    AND public.normalize_search(concat_ws(' ', o.order_number, so.order_number, ts.name, o.color, so.client_name, pp.note))
                          NOT LIKE '%' || public.normalize_search(btrim(term)) || '%'
               )
             )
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

COMMENT ON FUNCTION public.get_historico_lancamentos(timestamp with time zone, timestamp with time zone, uuid, text, text, integer, boolean) IS
  'Histórico de lançamentos. Busca com ; refina (AND). reversed é por setor e talão, não pelo lote inteiro.';
