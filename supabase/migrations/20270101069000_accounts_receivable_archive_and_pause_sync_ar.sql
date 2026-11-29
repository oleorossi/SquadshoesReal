-- Arquivo de títulos a receber cancelados de sincronismo + pausa reversível
-- do cron sync-ar e do AR gerado em Aprovado/Em Produção (auditoria t194s1448,
-- 29/11/2026). Idempotente. NÃO apaga nem copia linhas — a carga do arquivo
-- e o DELETE dos cancelados rodam à parte, com conferência de somas.
-- Não conflita com as migrations 68500/68600 do PR #774 (Ateliê/tiras).

CREATE TABLE IF NOT EXISTS public.accounts_receivable_archive (
  LIKE public.accounts_receivable INCLUDING DEFAULTS INCLUDING COMMENTS,
  archived_at timestamptz NOT NULL DEFAULT now(),
  archive_reason text NOT NULL DEFAULT 'auditoria t194s1448: título cancelado de sincronismo'
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'accounts_receivable_archive_pkey'
       AND conrelid = 'public.accounts_receivable_archive'::regclass
  ) THEN
    ALTER TABLE public.accounts_receivable_archive
      ADD CONSTRAINT accounts_receivable_archive_pkey PRIMARY KEY (id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS accounts_receivable_archive_sale_order_id_idx
  ON public.accounts_receivable_archive (sale_order_id);
CREATE INDEX IF NOT EXISTS accounts_receivable_archive_archived_at_idx
  ON public.accounts_receivable_archive (archived_at);

ALTER TABLE public.accounts_receivable_archive ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.accounts_receivable_archive FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.accounts_receivable_archive TO postgres, service_role;

COMMENT ON TABLE public.accounts_receivable_archive IS
  'Arquivo restaurável dos títulos a receber cancelados de sincronismo (auditoria t194s1448, 29/11/2026). Restaurar com INSERT INTO accounts_receivable SELECT <colunas originais> FROM accounts_receivable_archive ...';

INSERT INTO public.system_settings (key, value, description)
VALUES
  (
    'sync_ar_cron_enabled',
    'false'::jsonb,
    'Pausa reversível do cron sync-ar-reconcile (t194s1448, 29/11/2026). true religa o job sem recriar o agendamento.'
  ),
  (
    'sync_ar_unbilled_enabled',
    'false'::jsonb,
    'Quando false, o sync-ar não cria/atualiza AR de PVs Aprovado/Em Produção (origem dos títulos cancelados de sincronismo). true restaura o comportamento anterior. Vale após o deploy da edge sync-ar.'
  )
ON CONFLICT (key) DO UPDATE
SET value = EXCLUDED.value,
    description = EXCLUDED.description,
    updated_at = now();

-- Mantém a URL viva do projeto (não a URL antiga do arquivo 20260903131000).
CREATE OR REPLACE FUNCTION public.trigger_sync_ar_cron()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'vault', 'net'
AS $function$
DECLARE
  v_secret text;
  v_request_id bigint;
  v_enabled jsonb;
BEGIN
  SELECT value INTO v_enabled
  FROM public.system_settings
  WHERE key = 'sync_ar_cron_enabled';

  IF v_enabled IS NOT DISTINCT FROM 'false'::jsonb THEN
    RETURN 0;
  END IF;

  SELECT decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets WHERE name = 'nfe_sync_cron_secret' LIMIT 1;

  IF v_secret IS NULL THEN
    RAISE EXCEPTION 'nfe_sync_cron_secret não encontrado no vault';
  END IF;

  SELECT net.http_post(
    url := 'https://cknbzfqvqwqdhajspazn.supabase.co/functions/v1/sync-ar',
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Secret', v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  ) INTO v_request_id;
  RETURN v_request_id;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.trigger_sync_ar_cron() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trigger_sync_ar_cron() TO postgres, service_role;

COMMENT ON FUNCTION public.trigger_sync_ar_cron() IS
  'Dispara sync-ar a cada 30 min. No-op reversível quando system_settings.sync_ar_cron_enabled = false. O job pg_cron sync-ar-reconcile permanece agendado.';
