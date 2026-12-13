-- Busca global: ';' refina (AND), igual ao helper TS.
-- Sem ';', o recorte é o de sempre (espaço, vírgula e /).
-- Só CREATE OR REPLACE da função. Sem tabela, sem dado, sem índice.

-- Busca global (⌘K / menu) — v5: OS de prestador e OS de tira vêm das views canônicas v_non_strap_service_orders / v_strap_service_orders,
-- cada uma só quando o perfil pode abrir aquele domínio (p_tipos).
-- v3: LIKE ALL (sem subplan por linha), dígitos calculados 1× por linha,
-- sem unaccent por linha; talões limitados a 4 quando a busca é só o nº da OP.
-- (v1 20261205015656 falhava em "rank"; v2 corrigiu o alias.)
--
-- Busca global (⌘K / menu): UM round-trip em vez de 13 consultas (+ cascata de 3 na OS).
--
-- Função só leitura, SECURITY INVOKER (RLS de cada tabela continua valendo: o operador só vê o
-- que já pode ver), STABLE, search_path vazio. Sem tabela nova, sem escrita, sem índice novo
-- (as tabelas têm < 700 linhas; o tempo está no round-trip, não no scan).
--
--  • acento/caixa: public.normalize_search (unaccent + minúsculas + só [a-z0-9]);
--  • número de documento sem zeros e com/sem prefixo: 6199 → OP-2026-06199, 250 / pv250 / PV-250
--    → PV-00250, oc 1249 → OC-01249, nf 120;
--  • código de talão: 06199-T01, 6199-t1, 6199t (todos os talões da OP);
--  • p_tipos: o front manda só os tipos que o perfil pode abrir (menos trabalho no banco; a
--    barreira real continua sendo a RLS);
--  • p_limite por tipo (1..10).
-- Não substitui nem altera public.busca_rapida (migration 20270101074200, nunca aplicada).

CREATE OR REPLACE FUNCTION public.busca_global(
  p_query text,
  p_limite integer DEFAULT 5,
  p_tipos text[] DEFAULT NULL
)
RETURNS TABLE(
  tipo text,
  id uuid,
  titulo text,
  subtitulo text,
  meta text,
  rank integer
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $fn$
#variable_conflict use_column
DECLARE
  v_raw      text := btrim(coalesce(p_query, ''));
  v_norm     text := public.normalize_search(coalesce(p_query, ''));
  v_lim      integer := GREATEST(1, LEAST(coalesce(p_limite, 5), 10));
  v_tokens   text[];
  v_pats     text[];
  v_doc      text[];
  v_prefix   text;
  v_digits   text;
  v_compact  text;
  v_pad5     text;
  v_tal      text[];
  v_tal_suf  text;
  v_tal_n    integer;
  v_cnpj     text := regexp_replace(coalesce(p_query, ''), '\D', '', 'g');
BEGIN
  IF length(v_raw) < 2 OR v_norm = '' THEN
    RETURN;
  END IF;

  SELECT array_agg(t) INTO v_tokens
    FROM (
      SELECT public.normalize_search(x) AS t
        FROM regexp_split_to_table(v_raw, '[\s,/;]+') AS x
       LIMIT 6
    ) s
   WHERE t <> '';
  IF v_tokens IS NULL THEN
    RETURN;
  END IF;
  -- tokens só têm [a-z0-9]: seguros como padrão LIKE (sem % nem _)
  SELECT array_agg('%' || t || '%') INTO v_pats FROM unnest(v_tokens) AS u(t);

  -- "6199", "pv250", "OP-2026-06199", "oc 1249", "nf120"
  v_doc := regexp_match(v_norm, '^(pv|op|oc|os|nfe|nf)?([0-9]{1,12})$');
  IF v_doc IS NOT NULL THEN
    v_prefix := v_doc[1];
    v_digits := v_doc[2];
    IF v_prefix IS NULL AND length(v_digits) < 2 THEN
      v_doc := NULL;
    ELSE
      v_compact := coalesce(nullif(ltrim(v_digits, '0'), ''), '0');
      v_pad5 := lpad(v_compact, 5, '0');
    END IF;
  END IF;

  -- "06199-T01", "6199t1", "op6199t" (sem nº do talão = todos os da OP)
  v_tal := regexp_match(v_norm, '^(?:op)?([0-9]{1,5})t([0-9]{0,2})$');
  IF v_tal IS NOT NULL THEN
    v_tal_suf := lpad(coalesce(nullif(ltrim(v_tal[1], '0'), ''), '0'), 5, '0');
    v_tal_n := nullif(v_tal[2], '')::integer;
  END IF;

  RETURN QUERY
  SELECT * FROM (
    -- Pedidos de venda ---------------------------------------------------------------------
    (SELECT 'pv'::text AS tipo, so.id AS id, so.order_number::text AS titulo, so.client_name::text AS subtitulo, so.status::text AS meta,
            CASE
              WHEN v_doc IS NOT NULL AND coalesce(nullif(ltrim(d.dg, '0'), ''), '0') = v_compact
                THEN CASE WHEN v_prefix = 'pv' THEN 100 ELSE 92 END
              WHEN coalesce(lower(regexp_replace(so.client_order_number, '[^A-Za-z0-9]', '', 'g')), '') = v_norm THEN 90
              WHEN v_doc IS NOT NULL AND right(d.dg, 5) = v_pad5 THEN 85
              WHEN so.search_norm LIKE v_norm || '%' THEN 70
              ELSE 40
            END AS rank
       FROM public.sale_orders so
       CROSS JOIN LATERAL (SELECT regexp_replace(so.order_number, '\D', '', 'g') AS dg) d
      WHERE (p_tipos IS NULL OR 'pv' = ANY (p_tipos))
        AND (v_prefix IS NULL OR v_prefix = 'pv')
        AND so.deleted_at IS NULL
        AND (
          (v_doc IS NOT NULL AND coalesce(nullif(ltrim(d.dg, '0'), ''), '0') = v_compact)
          OR (coalesce(so.search_norm, '') || coalesce(lower(regexp_replace(so.order_number, '[^A-Za-z0-9]', '', 'g')), '') || coalesce(lower(regexp_replace(so.client_order_number, '[^A-Za-z0-9]', '', 'g')), '')) LIKE ALL (v_pats)
        )
      ORDER BY 6 DESC, so.created_at DESC
      LIMIT v_lim)
    UNION ALL
    -- Ordens de produção -------------------------------------------------------------------
    (SELECT 'op'::text, o.id, o.order_number::text,
            concat_ws(' · ', nullif(btrim(o.color), ''), so.client_name)::text, o.status::text,
            CASE
              WHEN v_doc IS NOT NULL AND right(d.dg, 5) = v_pad5
                THEN CASE WHEN v_prefix = 'op' THEN 100 ELSE 95 END
              WHEN v_doc IS NOT NULL AND coalesce(nullif(ltrim(d.dg, '0'), ''), '0') = v_compact THEN 90
              WHEN v_tal IS NOT NULL AND right(d.dg, 5) = v_tal_suf THEN 88
              WHEN o.search_norm LIKE v_norm || '%' THEN 70
              ELSE 40
            END
       FROM public.orders o
       LEFT JOIN public.sale_orders so ON so.id = o.sale_order_id
       CROSS JOIN LATERAL (SELECT regexp_replace(o.order_number, '\D', '', 'g') AS dg) d
      WHERE (p_tipos IS NULL OR 'op' = ANY (p_tipos))
        AND (v_prefix IS NULL OR v_prefix = 'op')
        AND o.deleted_at IS NULL
        AND (
          (v_doc IS NOT NULL AND (
             right(d.dg, 5) = v_pad5
             OR coalesce(nullif(ltrim(d.dg, '0'), ''), '0') = v_compact))
          OR (v_tal IS NOT NULL AND right(d.dg, 5) = v_tal_suf)
          OR (coalesce(o.search_norm, '') || coalesce(so.search_norm, '') || coalesce(lower(regexp_replace(so.order_number, '[^A-Za-z0-9]', '', 'g')), '')) LIKE ALL (v_pats)
        )
      ORDER BY 6 DESC, o.created_at DESC
      LIMIT v_lim)
    UNION ALL
    -- Talões (06199-T01): só quando a consulta é um código de talão ou um nº de OP exato ----
    (SELECT 'talao'::text, l.id,
            (right(d.dg, 5) || '-T' || lpad(l.lot_number::text, 2, '0'))::text,
            concat_ws(' · ', nullif(btrim(o.color), ''), l.quantity::text || ' pares')::text,
            coalesce(l.current_sector, l.status)::text,
            CASE WHEN v_tal_n IS NOT NULL AND l.lot_number = v_tal_n THEN 100 ELSE 86 END
       FROM public.order_lots l
       JOIN public.orders o ON o.id = l.order_id AND o.deleted_at IS NULL
       CROSS JOIN LATERAL (SELECT regexp_replace(o.order_number, '\D', '', 'g') AS dg) d
      WHERE (p_tipos IS NULL OR 'talao' = ANY (p_tipos))
        AND (v_prefix IS NULL OR v_prefix = 'op')
        AND (
          (v_tal IS NOT NULL
             AND right(d.dg, 5) = v_tal_suf
             AND (v_tal_n IS NULL OR l.lot_number = v_tal_n))
          OR (v_tal IS NULL AND v_doc IS NOT NULL
             AND right(d.dg, 5) = v_pad5)
        )
      ORDER BY 6 DESC, l.lot_number
      LIMIT CASE WHEN v_tal IS NULL THEN LEAST(v_lim, 4) ELSE v_lim END)
    UNION ALL
    -- Clientes -----------------------------------------------------------------------------
    (SELECT 'cliente'::text, c.id,
            coalesce(nullif(btrim(c.razao_social), ''), nullif(btrim(c.nome_fantasia), ''), c.cnpj, 'Cliente')::text,
            concat_ws(' · ', nullif(btrim(c.cidade), ''), nullif(btrim(c.estado), ''))::text,
            c.client_number::text,
            CASE WHEN c.search_norm LIKE v_norm || '%' THEN 70 ELSE 40 END
       FROM public.clients c
      WHERE (p_tipos IS NULL OR 'cliente' = ANY (p_tipos))
        AND v_prefix IS NULL
        AND (
          (coalesce(c.search_norm, '')) LIKE ALL (v_pats)
          OR (length(v_cnpj) >= 4 AND regexp_replace(coalesce(c.cnpj, ''), '\D', '', 'g') LIKE '%' || v_cnpj || '%')
        )
      ORDER BY 6 DESC, c.razao_social
      LIMIT v_lim)
    UNION ALL
    -- Referências (fichas técnicas) --------------------------------------------------------
    (SELECT 'referencia'::text, t.id, t.name::text,
            concat_ws(' · ', t.code, t.shoe_category)::text, NULL::text,
            CASE WHEN t.search_norm LIKE v_norm || '%' THEN 70 ELSE 40 END
       FROM public.technical_sheets t
      WHERE (p_tipos IS NULL OR 'referencia' = ANY (p_tipos))
        AND v_prefix IS NULL
        AND t.retired_at IS NULL
        AND (coalesce(t.search_norm, '')) LIKE ALL (v_pats)
      ORDER BY 6 DESC, t.updated_at DESC
      LIMIT v_lim)
    UNION ALL
    -- Ordens de compra ---------------------------------------------------------------------
    (SELECT 'oc'::text, po.id, po.order_number::text, po.supplier_name::text, po.status::text,
            CASE
              WHEN v_doc IS NOT NULL AND coalesce(nullif(ltrim(d.dg, '0'), ''), '0') = v_compact
                THEN CASE WHEN v_prefix = 'oc' THEN 100 ELSE 90 END
              WHEN po.search_norm LIKE v_norm || '%' THEN 70
              ELSE 40
            END
       FROM public.purchase_orders po
       CROSS JOIN LATERAL (SELECT regexp_replace(po.order_number, '\D', '', 'g') AS dg) d
      WHERE (p_tipos IS NULL OR 'oc' = ANY (p_tipos))
        AND (v_prefix IS NULL OR v_prefix = 'oc')
        AND (
          (v_doc IS NOT NULL AND coalesce(nullif(ltrim(d.dg, '0'), ''), '0') = v_compact)
          OR (coalesce(po.search_norm, '')) LIKE ALL (v_pats)
        )
      ORDER BY 6 DESC, po.created_at DESC
      LIMIT v_lim)
    UNION ALL
    -- Ordens de serviço: Terceirizados (domínio 'generic') e Tiras (domínio 'strap') são fontes
    -- e permissões independentes — mesmas views canônicas da separação Tiras × Terceirizados.
    (SELECT 'os'::text,
            s.id, s.order_number::text,
            coalesce(nullif(btrim(ct.trade_name), ''), ct.name)::text,
            coalesce(s.target_sector, s.sector)::text,
            CASE
              WHEN v_doc IS NOT NULL AND coalesce(nullif(ltrim(d.dg, '0'), ''), '0') = v_compact
                THEN CASE WHEN v_prefix = 'os' THEN 100 ELSE 88 END
              ELSE 40
            END
       FROM public.v_non_strap_service_orders s
       LEFT JOIN public.contractors ct ON ct.id = s.contractor_id
       CROSS JOIN LATERAL (SELECT regexp_replace(s.order_number, '\D', '', 'g') AS dg) d
      WHERE (p_tipos IS NULL OR 'os' = ANY (p_tipos))
        AND (v_prefix IS NULL OR v_prefix = 'os')
        AND (
          (v_doc IS NOT NULL AND coalesce(nullif(ltrim(d.dg, '0'), ''), '0') = v_compact)
          OR (coalesce(s.search_norm, '') || coalesce(ct.search_norm, '')) LIKE ALL (v_pats)
        )
      ORDER BY 6 DESC, s.created_at DESC
      LIMIT v_lim)
    UNION ALL
    (SELECT 'os_tira'::text,
            s.id, s.order_number::text,
            coalesce(nullif(btrim(ct.trade_name), ''), ct.name)::text,
            coalesce(s.target_sector, s.sector)::text,
            CASE
              WHEN v_doc IS NOT NULL AND coalesce(nullif(ltrim(d.dg, '0'), ''), '0') = v_compact
                THEN CASE WHEN v_prefix = 'os' THEN 100 ELSE 88 END
              ELSE 40
            END
       FROM public.v_strap_service_orders s
       LEFT JOIN public.contractors ct ON ct.id = s.contractor_id
       CROSS JOIN LATERAL (SELECT regexp_replace(s.order_number, '\D', '', 'g') AS dg) d
      WHERE (p_tipos IS NULL OR 'os_tira' = ANY (p_tipos))
        AND (v_prefix IS NULL OR v_prefix = 'os')
        AND (
          (v_doc IS NOT NULL AND coalesce(nullif(ltrim(d.dg, '0'), ''), '0') = v_compact)
          OR (coalesce(s.search_norm, '') || coalesce(ct.search_norm, '')) LIKE ALL (v_pats)
        )
      ORDER BY 6 DESC, s.created_at DESC
      LIMIT v_lim)
    UNION ALL
    -- Materiais ----------------------------------------------------------------------------
    (SELECT 'produto'::text, p.id, p.name::text, nullif(btrim(p.color), '')::text, p.sku::text,
            CASE WHEN p.search_norm LIKE v_norm || '%' THEN 70 ELSE 40 END
       FROM public.products p
      WHERE (p_tipos IS NULL OR 'produto' = ANY (p_tipos))
        AND v_prefix IS NULL
        AND (coalesce(p.search_norm, '')) LIKE ALL (v_pats)
      ORDER BY 6 DESC, p.updated_at DESC
      LIMIT v_lim)
    UNION ALL
    -- Fornecedores -------------------------------------------------------------------------
    (SELECT 'fornecedor'::text, s.id,
            coalesce(nullif(btrim(s.trade_name), ''), s.name)::text, s.name::text, s.cnpj::text,
            CASE WHEN s.search_norm LIKE v_norm || '%' THEN 70 ELSE 40 END
       FROM public.suppliers s
      WHERE (p_tipos IS NULL OR 'fornecedor' = ANY (p_tipos))
        AND v_prefix IS NULL
        AND (
          (coalesce(s.search_norm, '')) LIKE ALL (v_pats)
          OR (length(v_cnpj) >= 4 AND regexp_replace(coalesce(s.cnpj, ''), '\D', '', 'g') LIKE '%' || v_cnpj || '%')
        )
      ORDER BY 6 DESC, s.name
      LIMIT v_lim)
    UNION ALL
    -- NF-e ---------------------------------------------------------------------------------
    (SELECT 'nfe'::text, n.id, ('NF ' || coalesce(n.numero::text, ''))::text, n.nome_destinatario::text, n.chave_acesso::text,
            CASE
              WHEN v_doc IS NOT NULL AND coalesce(nullif(ltrim(d.dg, '0'), ''), '0') = v_compact
                THEN CASE WHEN v_prefix IN ('nf', 'nfe') THEN 100 ELSE 80 END
              ELSE 40
            END
       FROM public.nfe_emitidas n
       CROSS JOIN LATERAL (SELECT regexp_replace(coalesce(n.numero::text, ''), '\D', '', 'g') AS dg) d
      WHERE (p_tipos IS NULL OR 'nfe' = ANY (p_tipos))
        AND (v_prefix IS NULL OR v_prefix IN ('nf', 'nfe'))
        AND (
          (v_doc IS NOT NULL AND coalesce(nullif(ltrim(d.dg, '0'), ''), '0') = v_compact)
          OR (coalesce(n.search_norm, '')) LIKE ALL (v_pats)
        )
      ORDER BY 6 DESC, n.created_at DESC
      LIMIT v_lim)
    UNION ALL
    -- Pessoas ------------------------------------------------------------------------------
    (SELECT 'pessoa'::text, e.id, e.name::text, e.role::text, e.department::text,
            CASE WHEN e.search_norm LIKE v_norm || '%' THEN 70 ELSE 40 END
       FROM public.employees e
      WHERE (p_tipos IS NULL OR 'pessoa' = ANY (p_tipos))
        AND v_prefix IS NULL
        AND (coalesce(e.search_norm, '')) LIKE ALL (v_pats)
      ORDER BY 6 DESC, e.name
      LIMIT v_lim)
    UNION ALL
    -- Grupos de estoque e grupos econômicos ------------------------------------------------
    (SELECT 'grupo'::text, g.id, g.name::text, g.sector::text, NULL::text,
            CASE WHEN g.search_norm LIKE v_norm || '%' THEN 70 ELSE 40 END
       FROM public.product_groups g
      WHERE (p_tipos IS NULL OR 'grupo' = ANY (p_tipos))
        AND v_prefix IS NULL
        AND (coalesce(g.search_norm, '')) LIKE ALL (v_pats)
      ORDER BY 6 DESC, g.name
      LIMIT v_lim)
    UNION ALL
    (SELECT 'grupo_economico'::text, eg.id, eg.name::text, NULL::text, NULL::text,
            CASE WHEN eg.search_norm LIKE v_norm || '%' THEN 70 ELSE 40 END
       FROM public.economic_groups eg
      WHERE (p_tipos IS NULL OR 'grupo_economico' = ANY (p_tipos))
        AND v_prefix IS NULL
        AND (coalesce(eg.search_norm, '')) LIKE ALL (v_pats)
      ORDER BY 6 DESC, eg.name
      LIMIT v_lim)
  ) r
  ORDER BY r.rank DESC, r.titulo;
END;
$fn$;

COMMENT ON FUNCTION public.busca_global(text, integer, text[]) IS
  'Busca global (⌘K): um round-trip, ponto e virgula refina (AND), sem acento/caixa, número de documento sem zeros (6199 → OP-2026-06199, 250 → PV-00250), código de talão. SECURITY INVOKER (RLS vale), só leitura.';

REVOKE ALL ON FUNCTION public.busca_global(text, integer, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.busca_global(text, integer, text[]) TO authenticated, service_role;
