-- Setor "Corte de Tiras" (máquina de cortar tiras habilitadas).
-- O valor novo do enum não pode ser usado na mesma transação em que é
-- adicionado; a migration seguinte (20270101071200) passa a usá-lo.
ALTER TYPE public.production_stage_enum
  ADD VALUE IF NOT EXISTS 'corte_tiras';
