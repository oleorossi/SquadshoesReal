-- Navalhas do balancim do Corte de Tiras, separadas das facas do Corte Cabedal.
-- Formato igual a knife_size_ranges: [{"label":"P","sizes":["34","35"],"code":"..."}].
-- NULL = sem navalha cadastrada: o Corte de Tiras lança número a número.
-- Não preenche nenhuma ficha (o cadastro é feito pelo dono na ficha técnica).
ALTER TABLE public.technical_sheets
  ADD COLUMN IF NOT EXISTS corte_tiras_knife_ranges jsonb;

ALTER TABLE public.technical_sheets
  DROP CONSTRAINT IF EXISTS technical_sheets_corte_tiras_knife_ranges_array;
ALTER TABLE public.technical_sheets
  ADD CONSTRAINT technical_sheets_corte_tiras_knife_ranges_array
  CHECK (corte_tiras_knife_ranges IS NULL OR jsonb_typeof(corte_tiras_knife_ranges) = 'array');

COMMENT ON COLUMN public.technical_sheets.corte_tiras_knife_ranges IS
  'Navalhas do balancim do Corte de Tiras (1 ou 2 tamanhos, ex.: P/G ou único), separadas de knife_size_ranges (Corte Cabedal). NULL = lança por número.';
