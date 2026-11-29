-- APROVAÇÃO (a) — preencher tipo/família nas fichas reais I701, S33 e SP143.
-- NÃO EXECUTAR SEM APROVAÇÃO EXPLÍCITA.
--
-- Não auto-preenche na migration 20270101067600 (o trigger só recusa linha
-- sem família quando strap_colors muda).
--
-- Efeito esperado:
--   I701 (049cef09-f46f-4017-b9c7-e927b52b8632)
--     2 tiras chata 20 mm, 46 cm/par cada.
--     PV-00250 item Champagne 420 pares → 420 × 0,46 m × 2 = 386,4 m.
--     PV-00249 e PV-00251 também usam I701, mas estão soft-deleted;
--     a propagação de tiras deve ignorá-los (mig 20270101046000).
--     Mesmo assim: NÃO tocar nesses PVs.
--   S33 (8d6b0dbd-d60e-4a46-af75-07b35ce65985)
--     1 tira chata 20 mm, 120 cm/par. Nenhum PV aberto encontrado.
--   SP143 (e5263807-0dcc-41fa-9c44-58a9f5b2a8db)
--     1 tira overlock 5 mm, 30 cm/par.
--     PV-00255 Aprovado (aberto): Natural 960 pares → 288 m;
--     Off White 1200 pares → 360 m.
--     A alteração da ficha pode disparar auto-resync/propagação para o
--     PV-00255. Revisar esse PV depois, sem passar por 249/251.
--
-- Rode em transação, confira os PVs tocados, só então COMMIT.

BEGIN;

UPDATE public.technical_sheets ts
   SET strap_colors = (
         SELECT jsonb_agg(
                  CASE
                    WHEN nullif(elem ->> 'group_id', '') IS NULL
                     AND nullif(elem ->> 'identity_group_id', '') IS NULL
                     AND (elem ->> 'measure_id') = 'ceda5bc4-208b-4951-a6d5-6aeb4420650f'
                    THEN elem || jsonb_build_object(
                           'group_id', '5a677ff5-185f-4840-a8be-9a3431d385a8',
                           'group_name', 'TIRA CHATA 20MM'
                         )
                    WHEN nullif(elem ->> 'group_id', '') IS NULL
                     AND nullif(elem ->> 'identity_group_id', '') IS NULL
                     AND (elem ->> 'measure_id') = '06500a23-801d-4627-a927-3ce7e5ee2619'
                    THEN elem || jsonb_build_object(
                           'group_id', 'e0301b34-7963-448d-a12a-33a897439282',
                           'group_name', 'TIRA OVERLOCK 5MM'
                         )
                    ELSE elem
                  END
                  ORDER BY ord
                )
           FROM jsonb_array_elements(coalesce(ts.strap_colors, '[]'::jsonb))
                WITH ORDINALITY AS t(elem, ord)
       )
 WHERE ts.id IN (
         '049cef09-f46f-4017-b9c7-e927b52b8632', -- I701
         '8d6b0dbd-d60e-4a46-af75-07b35ce65985', -- S33
         'e5263807-0dcc-41fa-9c44-58a9f5b2a8db'  -- SP143
       );

-- Conferência: as três fichas devem ter group_id em todas as linhas.
SELECT ts.name, elem ->> 'label' AS label,
       elem ->> 'group_id' AS group_id,
       elem ->> 'group_name' AS group_name
  FROM public.technical_sheets ts,
       jsonb_array_elements(ts.strap_colors) elem
 WHERE ts.id IN (
         '049cef09-f46f-4017-b9c7-e927b52b8632',
         '8d6b0dbd-d60e-4a46-af75-07b35ce65985',
         'e5263807-0dcc-41fa-9c44-58a9f5b2a8db'
       );

-- PVs potencialmente afetados (não deve listar 249/251 se soft-deleted for ignorado):
SELECT so.order_number, so.status, so.deleted_at, ts.name, i.color, i.quantity
  FROM public.sale_order_items i
  JOIN public.sale_orders so ON so.id = i.sale_order_id
  JOIN public.technical_sheets ts ON ts.id = i.reference_id
 WHERE ts.id IN (
         '049cef09-f46f-4017-b9c7-e927b52b8632',
         '8d6b0dbd-d60e-4a46-af75-07b35ce65985',
         'e5263807-0dcc-41fa-9c44-58a9f5b2a8db'
       )
 ORDER BY ts.name, so.order_number;

-- ROLLBACK; -- padrão seguro até a conferência
-- COMMIT;   -- só depois da aprovação e da conferência acima
