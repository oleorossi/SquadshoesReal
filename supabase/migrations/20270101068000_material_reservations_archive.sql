-- Arquivo de reservas canceladas (P7, autorizado 29/11/2026).
-- A tabela já foi criada em produção e recebeu 3.339 linhas (hash
-- 8a539ddd9c1ec7af1137972d0bcffe1d). Esta migration é idempotente:
-- CREATE IF NOT EXISTS + PK/RLS/privilégios iguais ao que está no banco.
-- Não insere nem apaga reserva. Não toca nas 956 pending_reconciliation
-- nem nas canceladas de tira / com FK / com menos de 7 dias.

CREATE TABLE IF NOT EXISTS public.material_reservations_archive (
  LIKE public.material_reservations INCLUDING DEFAULTS INCLUDING COMMENTS,
  archived_at timestamptz NOT NULL DEFAULT now(),
  archive_reason text NOT NULL DEFAULT 'P7 29/11/2026: cancelada >7d, sem tira, sem referencia'
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'material_reservations_archive_pkey'
       AND conrelid = 'public.material_reservations_archive'::regclass
  ) THEN
    ALTER TABLE public.material_reservations_archive
      ADD CONSTRAINT material_reservations_archive_pkey PRIMARY KEY (id);
  END IF;
END $$;

ALTER TABLE public.material_reservations_archive ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.material_reservations_archive FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.material_reservations_archive TO postgres, service_role;

COMMENT ON TABLE public.material_reservations_archive IS
  'Arquivo de reservas canceladas antigas (P7, autorizado pelo dono 29/11/2026). Copia integral; restaurar com INSERT ... SELECT.';
