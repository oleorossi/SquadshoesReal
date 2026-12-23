-- Teste em ROLLBACK (não grava nada): marca itens do cabedal complexo em I701/I90/SP143
-- e compara OC do kit e reserva antecipada dos PV-00250 e PV-00255. Rode depois da 20270101073100.
-- O bloco termina em RAISE EXCEPTION de propósito: o resultado vem na mensagem e tudo é desfeito.
DO $t$
DECLARE
  v_admin uuid := '49371f4d-641f-466d-be26-686ef57743ec';
  r text := '';
  pv record; ref record; it record;
  t0 timestamptz; ms numeric;
  scen text;
  items jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  FOREACH scen IN ARRAY ARRAY['antes','A_tiras','B_cabedal_bom'] LOOP
    IF scen <> 'antes' THEN
      FOR ref IN SELECT DISTINCT ts.id, ts.name, ts.strap_colors, ts.upper_material_product_id, ts.upper_material_group_id
                   FROM public.technical_sheets ts WHERE ts.name IN ('I701','I90','SP143') LOOP
        IF scen = 'A_tiras' THEN
          SELECT coalesce(jsonb_agg(jsonb_build_object('kind','strap','key',coalesce(nullif(e->>'technical_strap_line_id',''), e->>'id'),'label',coalesce(e->>'label', e->>'name', 'tira'))), '[]')
            INTO items FROM jsonb_array_elements(CASE WHEN jsonb_typeof(ref.strap_colors)='array' THEN ref.strap_colors ELSE '[]' END) e;
        ELSE
          SELECT coalesce(jsonb_agg(x), '[]') INTO items FROM (
            SELECT jsonb_build_object('kind','upper','key','upper','label','cabedal') x WHERE ref.upper_material_product_id IS NOT NULL OR ref.upper_material_group_id IS NOT NULL
            UNION ALL SELECT jsonb_build_object('kind','bom','key',sm.id::text,'label','bom') FROM public.sheet_materials sm WHERE sm.sheet_id = ref.id) z;
        END IF;
        PERFORM public.atelier_set_complex_items(ref.id, items);
        r := r || E'\n[' || scen || '] ' || ref.name || ' marcados=' || jsonb_array_length(items);
      END LOOP;
    END IF;
    FOR pv IN SELECT id, order_number FROM public.sale_orders WHERE order_number IN ('PV-00250','PV-00255') ORDER BY 2 LOOP
      t0 := clock_timestamp();
      r := r || E'\n[' || scen || '] ' || pv.order_number || ' OC-kit produtos=' ||
        (SELECT count(*) FROM public.cabedal_prep_material_product_ids(pv.id));
      ms := extract(epoch from clock_timestamp() - t0) * 1000;
      r := r || ' (' || round(ms) || 'ms)';
      t0 := clock_timestamp();
      r := r || ' kit_lines: ' || coalesce((SELECT string_agg(p.name || coalesce(' ' || p.color,'') || '=' || round(k.req, 2) || '/' || k.kit_mode, '; ' ORDER BY p.name, p.color)
               FROM (SELECT product_id, kit_mode, sum(required) req FROM public.atelier_pv_kit_lines(pv.id) GROUP BY 1,2) k JOIN public.products p ON p.id = k.product_id), '-');
      ms := extract(epoch from clock_timestamp() - t0) * 1000;
      r := r || ' (' || round(ms) || 'ms)';
      FOR it IN SELECT soi.id, ts.name, soi.color, public.atelier_reference_street_sectors(soi.reference_id) secs
                  FROM public.sale_order_items soi JOIN public.technical_sheets ts ON ts.id = soi.reference_id
                 WHERE soi.sale_order_id = pv.id AND soi.production_excluded_at IS NULL LOOP
        t0 := clock_timestamp();
        r := r || E'\n   reserva ' || it.name || ' ' || it.color || ': ' || coalesce((
          SELECT string_agg(s || '→' || coalesce((SELECT string_agg(p.name || coalesce(' ' || p.color,''), ',' ORDER BY p.name) FROM public.atelier_resolve_sector_product_ids(it.id, s) x JOIN public.products p ON p.id = x.product_id), '∅'), ' | ')
            FROM unnest(it.secs) s), '-');
        r := r || ' (' || round(extract(epoch from clock_timestamp() - t0) * 1000) || 'ms)';
      END LOOP;
    END LOOP;
  END LOOP;
  RAISE EXCEPTION 'RESULTADO(rollback): %', r;
END $t$;
