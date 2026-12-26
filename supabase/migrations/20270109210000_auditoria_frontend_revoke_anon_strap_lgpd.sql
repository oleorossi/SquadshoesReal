-- Auditoria 26/12/2026 — correções de banco seguras, SEM aplicar neste PR.
-- Só revoga SELECT anônimo e solta NOT NULL. Não altera linhas de produção.

-- 1) A view operacional de demanda de tira é lida pelo app autenticado
--    (bomConsumption, useArtisanalStraps, usePerPvPurchasing). O SELECT de
--    `anon` não é usado pelo frontend e expõe a view SECURITY DEFINER.
REVOKE ALL ON TABLE public.v_strap_demands_operational FROM PUBLIC;
REVOKE ALL ON TABLE public.v_strap_demands_operational FROM anon;
GRANT SELECT ON TABLE public.v_strap_demands_operational TO authenticated;
GRANT SELECT ON TABLE public.v_strap_demands_operational TO service_role;

-- 2) Visitante LGPD não tem cadastro. A coluna nasceu NOT NULL e o formulário
--    não conseguia gravar esse tipo de titular.
ALTER TABLE public.lgpd_requests
  ALTER COLUMN subject_id DROP NOT NULL;
