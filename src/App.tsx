import { ThemeProvider } from "@/components/theme-provider";
import { Toaster as Sonner } from "@/components/ui/sonner";
import PdfDeliveryHost from "@/components/pdf/PdfDeliveryHost";
import { TypedDeleteConfirmHost } from "@/components/ui/typed-delete-confirm-host";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider, QueryCache, MutationCache, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { createBrowserRouter, RouterProvider, Navigate, Outlet, useLocation, useParams, useRouteError, type RouteObject } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useCurrentProfile, useUserRoleNames } from "@/hooks/useUserManagement";
import { resolveRoleHome } from "@/data/navigation";
import { resolveModuleForPath, useAccessControl } from "@/hooks/useAccessControl";
import { CircleNotch as Loader2, ShieldWarning as ShieldAlert, ArrowsClockwise as RefreshCw, SignIn as LogIn } from '@phosphor-icons/react';
import { Button } from "@/components/ui/button";
 import { lazy, Suspense, useState, useEffect, useRef } from "react";
import ScrollRestorationComponent from "@/components/ScrollRestoration";
import { GlobalErrorBoundary } from "@/components/GlobalErrorBoundary";
import { VersionChecker, manualVersionCheck } from "@/components/VersionChecker";
import PageSkeleton, { AppShellSkeleton, DashboardSkeleton, DelayedRouteFallback, MobileAppSkeleton } from "@/components/layout/PageSkeleton";
import { tryReserveReload, reloadFreshPage } from "@/lib/recoveryReload";
import { publicVitrineRoute } from "./router.public";
import { isSchemaCacheTransientError } from "@/lib/postgrestErrors";

// Eager-loaded (auth flow)
import Auth from "./pages/Auth";
import { legacyEstoqueRedirect } from "@/lib/estoqueTabs";

// ⚠ PERF (2026-07-26): AppLayout é lazy DE PROPÓSITO. Como import estático ele
// arrastava a casca inteira do ERP desktop (sidebar, GlobalSearch, NotificationBell
// e os ~49 ícones de src/data/navigation.ts) pro chunk de ENTRADA — ou seja,
// /auth e o PWA mobile /m, que nunca renderizam o layout desktop, baixavam tudo isso
// antes de pintar. Quem está logado não paga nada: o chunk vem em paralelo com as
// queries da rota, sob o <Suspense fallback={<AppShellSkeleton />}> da rota "/".
const AppLayout = lazy(() => import("@/components/layout/AppLayout"));

// Lazy-loaded pages
const Index = lazy(() => import("./pages/Index"));

// Mobile (PWA) pages — fluxo standalone /m/* pra vendedor em campo
const MobileLayout = lazy(() => import("./pages/mobile/MobileLayout"));
const MobileHome = lazy(() => import("./pages/mobile/MobileHome"));
const MobileNewOrder = lazy(() => import("./pages/mobile/MobileNewOrder"));
const MobilePending = lazy(() => import("./pages/mobile/MobilePending"));
const MobileProfile = lazy(() => import("./pages/mobile/MobileProfile"));
// DesignPreview NÃO é declarado aqui de propósito — ver DESIGN_PREVIEW_ROUTES,
// logo acima do createBrowserRouter: a rota (e o import) só existem em DEV.
// References removido em 2026-05 — página estava zerada e o menu apontava
// pra ela sem uso. /references agora redireciona pra /fichas-tecnicas.
// ColorImagesPage removido — duplicava a aba "Fotos & Histórico" da ficha técnica.
// Rota /imagens-cores agora redireciona pra /fichas-tecnicas.
const InputCostsPage = lazy(() => import("./pages/InputCostsPage"));
 const TechnicalSheets = lazy(() => import("./pages/TechnicalSheets"));
const Atelie = lazy(() => import("./pages/Atelie"));
// Padrões do Calçado — regras GLOBAIS de componente/tira por cor
// (component_color_defaults): grupo + cor do pedido → SKU padrão.
const ColorStandards = lazy(() => import("./pages/ColorStandards"));
const EscalonamentoCadPage = lazy(() => import("./pages/EscalonamentoCadPage"));
const ArtisanalStraps = lazy(() => import("./pages/ArtisanalStraps"));
const ArtisanalStrapNeedsPage = lazy(() => import("./pages/ArtisanalStrapNeedsPage"));
const Silks = lazy(() => import("./pages/Silks"));
const ProductDetail = lazy(() => import("./pages/ProductDetail"));
const Orders = lazy(() => import("./pages/Orders"));
const OrderEdit = lazy(() => import("./pages/OrderEdit"));
const SaleOrders = lazy(() => import("./pages/SaleOrders"));
// Catálogo — foto crua → foto de estúdio por IA em cada cor da cartela →
// lâmina do catálogo montada no navegador (Edge Function generate-catalog-photo).
const Catalogo = lazy(() => import("./pages/Catalogo"));
const SaleOrderForm = lazy(() => import("./pages/SaleOrderForm"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
// SalesReport removido — funcionalidade unificada em /comercial (ComercialDashboard).
const Settings = lazy(() => import("./pages/Settings"));
const Suppliers = lazy(() => import("./pages/Suppliers"));
const Finance = lazy(() => import("./pages/Finance"));
const Clients = lazy(() => import("./pages/Clients"));
const EconomicGroupDetail = lazy(() => import("./pages/EconomicGroupDetail"));
const Contractors = lazy(() => import("./pages/Contractors"));
// Employees/Timesheet agora são abas dentro do hub /rh (RHHub).
// Rotas legadas (/employees, /timesheet) redirecionam para /rh?tab=...
// Menu único de OC (auditoria 05/12/2026): /purchase-orders/per-pv?aba=…
const OrdensCompra = lazy(() => import("./pages/OrdensCompra"));
const PurchaseOrderApprovals = lazy(() => import("./pages/PurchaseOrderApprovals"));
const ComercialDashboard = lazy(() => import("./pages/ComercialDashboard"));
// ProductionLive/ProductionTimeline não têm rota própria: views legadas chegam
// em /producao/analises, que mantém esses componentes sob o motor canônico.
const EspelhoPontoPage = lazy(() => import("./pages/EspelhoPontoPage"));
// FinanceiroDashboard removido — /financeiro agora renderiza o Finance.tsx unificado (mai/2026).
const RHHub = lazy(() => import("./pages/RHHub"));
// Labels page removed — unified into LabelSystem
const Transport = lazy(() => import("./pages/Transport"));
const PackagingManagement = lazy(() => import("./pages/PackagingManagement"));
const ExpedicaoHub = lazy(() => import("./pages/ExpedicaoHub"));
const EngenhariaHub = lazy(() => import("./pages/EngenhariaHub"));
const MateriaisBasePage = lazy(() => import("./pages/MateriaisBasePage"));
const FichasEmRascunhoPage = lazy(() => import("./pages/FichasEmRascunhoPage"));
const MateriaisHub = lazy(() => import("./pages/MateriaisHub"));
const ComprasHub = lazy(() => import("./pages/ComprasHub"));
const FiscalHub = lazy(() => import("./pages/FiscalHub"));
const ProducaoHub = lazy(() => import("./pages/ProducaoHub"));
const OrderPickingPage = lazy(() => import("./pages/OrderPickingPage"));
// /setores permanece somente como alias para Gestão › Apontar por setor.

const PickingListPage = lazy(() => import("./pages/PickingListPage"));
// OrderFlowAudit é uma view de /producao/analises; a URL standalone sobrevive
// só como alias para não quebrar bookmarks antigos.
const NavigationAudit = lazy(() => import("./pages/NavigationAudit"));
const NotFound = lazy(() => import("./pages/NotFound"));
const OrdersSummary = lazy(() => import("./pages/OrdersSummary"));
const GroupedReportSummary = lazy(() => import("./pages/GroupedReportSummary"));
// CapacityPlanning: rota standalone /capacity-planning aposentada em favor dos
// tempos-padrão. A filha /capacity-planning/distribuir segue aposentada (R9.3,
// redireciona pro Planejamento novo) — não ressuscitar o 3º motor de PCP.
const TerceirizadosHub = lazy(() => import("./pages/TerceirizadosHub"));
// SectorAggregatedView é a visão legada "lote" de /producao/analises.
const ImprimirFichasRedirect = lazy(() => import("./pages/ImprimirFichasRedirect"));
const FichaConferenciaPage = lazy(() => import("./pages/FichaConferenciaPage"));
const LabelSystem = lazy(() => import("./pages/LabelSystem"));
const ClientLabeling = lazy(() => import("./pages/ClientLabeling"));
const PurchasePlanning = lazy(() => import("./pages/PurchasePlanning"));
const PricingCalculator = lazy(() => import("./pages/PricingCalculator"));
const PCPHub = lazy(() => import("./pages/PCPHub"));
// Remodelagem Produção 2026-07-12 (specs/remodelagem-producao.md): rotas
// diretas no lugar do hub de 14 abas. PCPHub virou só o redirect legado.
const ProducaoCorteLookahead = lazy(() => import("./pages/ProducaoCorteLookahead"));
// Janela só de impressão dos talões (fora do AppLayout: nada da UI vaza para a folha).
const ImprimirTaloes = lazy(() => import("./pages/ImprimirTaloesPrintWork"));
// Ficha de acompanhamento do pedido (A4 paisagem do encarregado) — mesma janela só de impressão.
const ImprimirAcompanhamentoPedido = lazy(() => import("./pages/ImprimirAcompanhamentoPedidoPrintWork"));
const ProducaoEstouro = lazy(() => import("./pages/ProducaoEstouro"));
const MotorProducao = lazy(() => import("./pages/MotorProducao"));
const CalculadoraGrade = lazy(() => import("./pages/CalculadoraGrade"));
const ProducaoAnalises = lazy(() => import("./pages/ProducaoAnalises"));
const ProdutividadeModelos = lazy(() => import("./pages/ProdutividadeModelos"));
const ProntaEntrega = lazy(() => import("./pages/ProntaEntrega"));
// /pcp/ondas é compatibilidade para a rota de Planejamento; ondas foram
// substituídas pelo motor diário canônico.
const NfePage = lazy(() => import("./pages/NfePage"));
const SolesHub = lazy(() => import("./pages/SolesHub"));


const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error: unknown, query) => {
      // Show a toast for every failed query that hasn't been handled locally.
      // Auth errors are silent (user will be redirected to login).
      // Dispara só depois que o retryer esgota — falhas intermediárias não tostam.
      const e = error as any;
      const isAuthError = e?.status === 401 || e?.status === 403 || e?.message?.includes('JWT');
      if (isAuthError) return;

      // PGRST002: janela fria pós-migration. Não mascarar como "falha de conexão".
      if (isSchemaCacheTransientError(error)) {
        toast.error('API atualizando schema — tente de novo em alguns segundos.', {
          id: 'qerr-schema-cache',
          description: e?.message || undefined,
        });
        return;
      }

      // Queries auxiliares do editor (readiness/terceirização) marcam
      // meta.silentError — falha local não vira toast de "sem conexão".
      if ((query.meta as { silentError?: boolean } | undefined)?.silentError === true) {
        return;
      }

      // A queryKey é convenção interna em inglês ('clients', 'orders') — não é
      // texto de UI. Mensagem principal em pt-BR; o detalhe técnico vai na
      // description pra manter a diagnosticabilidade sem virar o título.
      const label = (query.queryKey[0] as string) || 'dados';
      toast.error('Falha ao carregar dados. Verifique a conexão e tente novamente.', {
        id: `qerr-${label}`,
        description: e?.message || undefined,
      });
    },
  }),
  mutationCache: new MutationCache({
    onError: (error: unknown) => {
      const e = error as any;
      const isAuthError = e?.status === 401 || e?.status === 403 || e?.message?.includes('JWT');
      if (!isAuthError && !e?._handled) {
        if (isSchemaCacheTransientError(error)) {
          toast.error('API atualizando schema — tente de novo em alguns segundos.');
          return;
        }
        toast.error(e?.message || 'Operação falhou. Tente novamente.');
      }
    },
  }),
  defaultOptions: {
    queries: {
      retry: (failureCount, error: any) => {
        // Don't retry on auth errors or specific 4xx
        if (error?.status === 401 || error?.status === 403 || error?.message?.includes('JWT')) return false;
        // Timeout de statement: retentar só alonga a tela em "Resolvendo…".
        if (/statement timeout|canceling statement due to statement timeout/i.test(String(error?.message || ''))) {
          return false;
        }
        // Schema cache pós-DDL: mais tentativas antes de toastar.
        if (isSchemaCacheTransientError(error)) return failureCount < 4;
        return failureCount < 2;
      },
      retryDelay: (attemptIndex, error) => {
        if (isSchemaCacheTransientError(error)) {
          return Math.min(800 * 2 ** attemptIndex, 8000);
        }
        return Math.min(1000 * 2 ** attemptIndex, 10000);
      },
      staleTime: 60 * 1000,
      gcTime: 15 * 60 * 1000,
      // refetchOnWindowFocus DESLIGADO (perf): num ERP com 500+ useQuery, voltar
      // pra aba re-disparava dezenas de fetches simultâneos — causa nº1 da
      // lentidão geral / ao navegar. Seguro porque cada mutação já invalida as
      // queries afetadas, e refetchOnMount/Reconnect garantem dado fresco ao
      // navegar entre telas e ao reconectar. staleTime subiu 30s→60s pra cortar
      // refetch redundante das ~228 queries que não definem staleTime próprio.
      refetchOnWindowFocus: false,
      refetchOnMount: true,
      refetchOnReconnect: true,
    },
    mutations: {
      retry: 0,
    },
  },
});

 const PageLoader = () => {
  const [showRetry, setShowRetry] = useState(false);
  const [checkingVersion, setCheckingVersion] = useState(false);
 
   useEffect(() => {
     const timer = setTimeout(() => setShowRetry(true), 8000);
     return () => clearTimeout(timer);
   }, []);
 
   return (
     <div className="min-h-screen bg-background flex flex-col items-center justify-center p-4">
       <Loader2 className="h-8 w-8 animate-spin text-primary mb-4" />
       {showRetry && (
         <div className="text-center animate-in fade-in slide-in-from-bottom-4 duration-500">
           <p className="text-muted-foreground text-sm mb-4 max-w-xs">
             O sistema está demorando mais do que o esperado para carregar.
           </p>
            <div className="flex flex-col gap-2">
              <Button 
                size="sm" 
                variant="outline"
                onClick={() => window.location.reload()}
                className="gap-2"
              >
                <RefreshCw className="h-4 w-4" />
                Recarregar Sistema
              </Button>
              <Button 
                size="sm" 
                variant="ghost"
                disabled={checkingVersion}
                onClick={async () => {
                  setCheckingVersion(true);
                  await manualVersionCheck();
                  setCheckingVersion(false);
                }}
                className="text-xs text-muted-foreground"
              >
                {checkingVersion ? "Verificando..." : "Forçar verificação de versão"}
              </Button>
            </div>
         </div>
       )}
     </div>
   );
 };

const InlinePageLoader = () => (
  <DelayedRouteFallback>
    <PageSkeleton key="page-skeleton" />
  </DelayedRouteFallback>
);

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading, signOut } = useAuth();
  const { data: profile, isLoading: profileLoading, isError: profileError } = useCurrentProfile();
  const [profileTimeout, setProfileTimeout] = useState(false);

  useEffect(() => {
    if (!loading && user && profileLoading && !profile) {
      if (import.meta.env.DEV) console.log("[ProtectedRoute] Profile still loading for authenticated user...");
    }
  }, [loading, user, profileLoading, profile]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    if (profileLoading && !profile && user) {
      timer = setTimeout(() => {
        console.warn("[ProtectedRoute] Profile loading timeout reached");
        setProfileTimeout(true);
      }, 5000);
    }
    return () => clearTimeout(timer);
  }, [profileLoading, profile, user]);

  if (loading) return <PageLoader />;

  if (!user) return <Navigate to="/auth" replace />;

  if (profileLoading && !profile && !profileTimeout) {
    return <PageLoader />;
  }

  // A ausência de profile NUNCA equivale a uma conta aprovada. O `maybeSingle`
  // retorna null sem erro quando a linha não existe; antes isso deixava a conta
  // atravessar esta guarda e acessar o dashboard (que é liberado a todo logado).
  if ((profileTimeout || profileError || !profile) && !profileLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center px-4">
        <div className="text-center space-y-4 max-w-md">
          <ShieldAlert className="h-12 w-12 text-destructive mx-auto" />
          <h2 className="text-xl font-bold">Sessão Expirada ou Erro de Perfil</h2>
          <p className="text-muted-foreground text-sm">
            Não conseguimos carregar suas informações. Por segurança, tente entrar novamente.
          </p>
          <div className="flex flex-col gap-2">
            <Button onClick={() => window.location.href = '/auth'} className="gap-2">
              <LogIn className="h-4 w-4" />
              Ir para Login
            </Button>
            <Button variant="outline" onClick={() => window.location.reload()}>Recarregar</Button>
            <Button variant="ghost" size="sm" onClick={signOut}>Sair</Button>
          </div>
        </div>
      </div>
    );
  }

  if (profile && !profile.approved) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center px-4">
        <div className="text-center space-y-4 max-w-md">
          <ShieldAlert className="h-12 w-12 text-warning mx-auto" />
          <h2 className="text-xl font-bold">Aguardando Aprovação</h2>
          <p className="text-muted-foreground text-sm">
            Sua conta foi criada, mas ainda precisa ser aprovada por um administrador para acessar o sistema.
          </p>
          <Button variant="outline" onClick={signOut}>Sair</Button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

/** Remove dados sensíveis do React Query ao encerrar ou trocar de identidade. */
function AuthCacheBoundary({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const client = useQueryClient();
  const previousUserId = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (previousUserId.current !== undefined && previousUserId.current !== user?.id) {
      client.cancelQueries();
      client.clear();
    }
    previousUserId.current = user?.id;
  }, [client, user?.id]);

  return <>{children}</>;
}

function RouteGuard({ children }: { children: React.ReactNode }) {
  const location = useLocation();
   const { loading, isError, canAccessRoute, permsLoading, permsError, isAdmin, operadorCorte } = useAccessControl();

   // Inclui a query porque alguns aliases legados mudam o dono concedível da
   // rota. Ex.: client-import pertence a /etiquetagem-cliente, não ao sistema
   // padrão; resolveMenuOwner faz a canonicalização antes de avaliar o grant.
   const path = `${location.pathname}${location.search}`;
   // URL que não resolve módulo nenhum é URL que não existe: cai no catch-all e
   // tem que renderizar o NotFound. Sem isso, errar o endereço devolveria
   // "Acesso Restrito" — mensagem de permissão pra um problema de digitação.
   // Toda rota REAL tem módulo: `check-navigation-access.mjs` falha o build se
   // alguém adicionar uma sem classificar (inclusive os aliases legados).
   const isKnownRoute = path === '/' || resolveModuleForPath(path) !== null;
   const canAccess = !isKnownRoute || canAccessRoute(path);

   // Fecha o fail-open da auditoria (P12): pra NÃO-admin, a rota só pode ser
   // avaliada depois que os grants granulares chegam — antes disso `canAccessRoute`
   // cai no RBAC legado e libera telas que a allow-list negaria. Admin não depende
   // de grants (canAccessRoute já retorna true), então não é atrasado.
   const guardLoading = loading || (!isAdmin && permsLoading);
   const guardError = isError || (!isAdmin && permsError);

  // Failsafe DEFENSIVO: se ficar carregando muito tempo (15s) mostramos o
  // skeleton com aviso suave em vez de "Sessão Instável", que assustava
  // usuários em qualquer flutuação de rede.
  const [showSlowHint, setShowSlowHint] = useState(false);
  useEffect(() => {
    if (!guardLoading) { setShowSlowHint(false); return; }
    const t = setTimeout(() => setShowSlowHint(true), 8000);
    return () => clearTimeout(t);
  }, [guardLoading]);

  // Audit visual #10 + #21: grace period antes de mostrar "Acesso Restrito".
  // Bug: navegação direta pra rota nova podia retornar canAccess=false
  // brevemente durante refetch dos roles, gerando flash da página de erro.
  // Aumentado pra 1500ms (era 500ms) — eliminava flash em redes rápidas mas
  // pegava em redes lentas/cancelar form. Negação real continua intacta
  // depois desse intervalo curto.
  const [showDeniedConfirmed, setShowDeniedConfirmed] = useState(false);
  useEffect(() => {
    if (canAccess) { setShowDeniedConfirmed(false); return; }
    const t = setTimeout(() => setShowDeniedConfirmed(true), 1500);
    return () => clearTimeout(t);
  }, [canAccess, path]);

  // Endereço inexistente não é uma negação de permissão: deixa o catch-all
  // renderizar NotFound em vez de converter um erro de digitação em acesso restrito.
  if (!isKnownRoute) return <>{children}</>;

  if (guardLoading) {
    if (!showSlowHint) return <PageSkeleton />;
    return (
      <div className="min-h-[400px] flex items-center justify-center px-4">
        <div className="text-center space-y-3 max-w-md">
          <div className="h-8 w-8 mx-auto animate-spin rounded-full border-2 border-muted border-t-primary" />
          <p className="text-sm text-muted-foreground">
            Validando suas permissões… Isso está demorando mais que o normal.
          </p>
          <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
            Tentar novamente
          </Button>
        </div>
      </div>
    );
  }

  if (guardError) {
    return (
      <div className="min-h-[400px] flex items-center justify-center px-4">
        <div className="text-center space-y-4 max-w-md">
          <ShieldAlert className="h-10 w-10 text-destructive mx-auto" />
          <h3 className="text-lg font-semibold">Sessão Instável</h3>
          <p className="text-sm text-muted-foreground">
            Não foi possível validar suas permissões de acesso. Tente fazer login novamente para restaurar o acesso.
          </p>
          <div className="flex flex-col gap-2">
            <Button onClick={() => window.location.href = '/auth'} className="gap-2">
              <LogIn className="h-4 w-4" />
              Fazer Login
            </Button>
            <Button variant="outline" onClick={() => window.location.reload()}>
              Tentar Novamente
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // Operador de corte: qualquer outra tela (inclusive o Painel) leva ao Modo corte.
  if (!canAccess && operadorCorte) {
    return <Navigate to="/producao/gestao" replace />;
  }

  if (!canAccess && !showDeniedConfirmed) {
    return <PageSkeleton />;
  }

   if (!canAccess) {
     if (import.meta.env.DEV) console.log("[RouteGuard] Access denied for:", path);

    // Se o erro for na dashboard, mostramos uma mensagem específica e evitamos o loop de redirecionamento
    const isAtRoot = path === '/' || path === '/dashboard';

    return (
      <div className="min-h-[400px] flex items-center justify-center px-4">
        <div className="text-center space-y-4 max-w-md">
          <ShieldAlert className="h-10 w-10 text-destructive mx-auto" />
          <h3 className="text-lg font-semibold">{isAtRoot ? "Sem acesso ao Painel" : "Acesso Restrito"}</h3>
          <p className="text-sm text-muted-foreground">
            {isAtRoot 
              ? "Sua conta está ativa, mas você não tem permissão para visualizar o Painel Principal. Peça a um administrador para habilitar o módulo 'Dashboard'."
              : "Você não tem permissão para acessar esta página. Contate um administrador."}
          </p>
          <div className="flex flex-col gap-2">
            {!isAtRoot && (
              <Button variant="outline" asChild>
                <a href="/dashboard">Voltar ao Painel</a>
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => window.location.reload()} className="text-xs">
              Atualizar Permissões
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

function AuthRoute() {
  const { user, loading } = useAuth();
  const [salesRepLoaded, setSalesRepLoaded] = useState<boolean | null>(null);

  // F3 (24/05/2026): se profile.is_sales_rep=true, redireciona pra /m
  // (app mobile) em vez do dashboard desktop. Vendedor logando no celular
  // entra direto no fluxo de venda sem ver o ERP completo.
  useEffect(() => {
    if (!user) { setSalesRepLoaded(null); return; }
    (async () => {
      try {
        const mod = await import('@/integrations/supabase/client');
        const { data } = await mod.supabase
          .from('profiles')
          .select('is_sales_rep')
          .eq('id', user.id)
          .maybeSingle();
        setSalesRepLoaded(Boolean(data?.is_sales_rep));
      } catch {
        setSalesRepLoaded(false);
      }
    })();
  }, [user]);

  if (loading) {
    return <PageLoader />;
  }
  if (user) {
    if (salesRepLoaded === null) return <PageLoader />;
    return <Navigate to={salesRepLoaded ? '/m' : '/dashboard'} replace />;
  }
  return <Auth />;
}

/**
 * F3 (24/05/2026): root index (/). Lê profile.is_sales_rep e redireciona
 * pra /m (mobile) ou /dashboard (desktop). Diferente do AuthRoute que
 * só roda em /auth — este roda em / DEPOIS do login bem-sucedido.
 */
function RootRedirect() {
  const { user, loading } = useAuth();
  const location = useLocation();
  // ⚠ PERF (2026-07-26): antes isto era um fetch de `profiles` num useEffect, FORA do
  // React Query, que segurava a tela num <PageLoader /> — um round-trip bloqueante no
  // caminho de boot, duplicando o profile que o layout já busca logo em seguida.
  // useCurrentProfile tem a mesma origem, staleTime de 5min e é COMPARTILHADO: vira
  // 1 requisição em vez de 2 e, em navegações seguintes, o redirect é instantâneo
  // porque o cache já está quente.
  const { data: profile, isPending, isError } = useCurrentProfile();
  const { data: roleNames = [] } = useUserRoleNames(user?.id);

  if (loading) return <PageLoader />;
  if (user && isPending && !isError) return <PageLoader />;
  // `is_sales_rep` não está na interface Profile (types gerados) — mesmo cast que o
  // código anterior fazia. Erro ao ler o profile cai no desktop, igual ao catch antigo.
  // Round-7 (30/07/2026): a tela inicial passou a ser do PERFIL. Antes todo
  // mundo caía em /dashboard — faz sentido pro gerente, não pra quem aponta
  // produção no chão de fábrica e começa o dia apontando, nem pro RH, que via
  // um painel de KPIs e 8 grupos vazios.
  const destination = (profile as any)?.is_sales_rep ? '/m' : resolveRoleHome(roleNames);
  return <Navigate to={`${destination}${location.search}${location.hash}`} replace />;
}

/**
 * Telas antigas de estoque (Grupos, Reservas, Inventário ABC, Qualidade,
 * Ajuste) viraram abas de /estoque (menu único, 05/12/2026). O destino sai de
 * legacyEstoqueRedirect, que mantém os filtros da URL e traduz a aba antiga
 * (ex.: /estoque/inventario?tab=contagens → Contagem › Contagem cíclica).
 */
function LegacyInventoryRedirect() {
  const location = useLocation();
  const to = legacyEstoqueRedirect(location.pathname.replace(/\/+$/, ''), location.search) ?? '/estoque';
  return <Navigate to={`${to}${location.hash}`} replace />;
}

function LegacyRouteRedirect({ to }: { to: string }) {
  const location = useLocation();
  const [pathname, targetQuery = ''] = to.split('?');
  const targetParams = new URLSearchParams(targetQuery);
  const sourceParams = new URLSearchParams(location.search);

  // A query do destino fixa a visão canônica; os demais parâmetros (IDs, filtros)
  // precisam viajar do link legado para não quebrar fluxos com seleção.
  sourceParams.forEach((value, key) => {
    if (!targetParams.has(key)) targetParams.append(key, value);
  });

  const search = targetParams.toString();
  return <Navigate to={`${pathname}${search ? `?${search}` : ''}${location.hash}`} replace />;
}

/**
 * /producao/planejamento → /motor?tab=plano.
 * Se o bookmark pedia uma aba interna (grade/fila/gestao), ela vira
 * view=dia&subtab=… dentro de Plano e agenda, para a fila diária continuar acessível.
 */
function PlanejamentoToMotorRedirect() {
  const location = useLocation();
  const incoming = new URLSearchParams(location.search);
  const innerTab = incoming.get('tab');
  incoming.delete('tab');
  incoming.set('tab', 'plano');
  if (innerTab && ['grade', 'fila', 'gestao'].includes(innerTab)) {
    incoming.set('view', 'dia');
    if (innerTab !== 'grade') incoming.set('subtab', innerTab);
  }
  const search = incoming.toString();
  return <Navigate to={`/motor?${search}${location.hash}`} replace />;
}

function PedidosRedirect() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const destination = id ? `/sales/edit/${id}` : '/sales';
  return <Navigate to={`${destination}${location.search}${location.hash}`} replace />;
}

/**
 * Compatibilidade de URLs legadas.
 *
 * Só /, /login e /pedidos/:id são permanentes. Todos os demais aliases expiram
 * em 12/01/2027 e devem ser removidos antes disso assim que ficarem 90 dias sem
 * acesso. Este é apenas o contrato de manutenção: não adicionamos telemetria ao
 * roteador para não acoplar observabilidade ao caminho crítico de navegação.
 */
const LEGACY_ALIAS_ROUTES: {
  permanent: { public: RouteObject[]; protected: RouteObject[] };
  expiresOn2027_01_12: RouteObject[];
} = {
  permanent: {
    public: [
      { path: '/login', element: <LegacyRouteRedirect to="/auth" /> },
    ],
    protected: [
      { index: true, element: <RootRedirect /> },
      { path: 'pedidos/:id', element: <PedidosRedirect /> },
    ],
  },
  expiresOn2027_01_12: [
    // Engenharia e estoque
    { path: 'references', element: <LegacyRouteRedirect to="/fichas-tecnicas" /> },
    { path: 'imagens-cores', element: <LegacyRouteRedirect to="/fichas-tecnicas" /> },
    { path: 'silk-registrations', element: <LegacyRouteRedirect to="/silks" /> },
    { path: 'technical-sheets', element: <LegacyRouteRedirect to="/fichas-tecnicas" /> },
    { path: 'products', element: <LegacyRouteRedirect to="/estoque" /> },
    { path: 'component-sheets', element: <LegacyRouteRedirect to="/estoque" /> },
    { path: 'consumo-material', element: <LegacyRouteRedirect to="/estoque" /> },
    { path: 'inventory', element: <LegacyRouteRedirect to="/estoque" /> },
    { path: 'estoque/historico', element: <LegacyInventoryRedirect /> },

    // Produção — /pcp permanece somente para bookmarks até vencer o prazo.
    { path: 'pcp', element: <PCPHub /> },
    { path: 'pcp/ondas', element: <LegacyRouteRedirect to="/producao/planejamento" /> },
    { path: 'lead-time', element: <LegacyRouteRedirect to="/producao/analises?view=lead-time" /> },
    { path: 'setores', element: <LegacyRouteRedirect to="/producao/gestao?aba=setores" /> },
    { path: 'shop-floor', element: <LegacyRouteRedirect to="/producao/planejamento" /> },
    { path: 'pcp-dashboard', element: <LegacyRouteRedirect to="/producao/analises?view=dashboard" /> },
    { path: 'gargalos', element: <LegacyRouteRedirect to="/producao/analises?view=gargalos" /> },
    { path: 'producao/visao-agregada', element: <LegacyRouteRedirect to="/producao/analises?view=lote" /> },
    { path: 'order-flow-audit', element: <LegacyRouteRedirect to="/producao/analises?view=auditoria" /> },
    // /producao é hub canônico (ver children do AppLayout) — não alias.
    { path: 'producao/live', element: <LegacyRouteRedirect to="/producao/gestao?aba=quadro" /> },
    { path: 'producao/timeline', element: <LegacyRouteRedirect to="/producao/analises?view=timeline" /> },
    { path: 'production-dashboard', element: <LegacyRouteRedirect to="/producao/analises?view=dashboard" /> },
    { path: 'production', element: <LegacyRouteRedirect to="/producao/analises?view=dashboard" /> },
    { path: 'producao/fluxo', element: <LegacyRouteRedirect to="/producao/analises?view=matriz" /> },
    { path: 'modules/production', element: <LegacyRouteRedirect to="/producao/planejamento" /> },
    { path: 'capacity-planning', element: <LegacyRouteRedirect to="/producao/analises?view=tempos-padrao" /> },
    { path: 'capacity-planning/distribuir', element: <LegacyRouteRedirect to="/producao/planejamento" /> },
    { path: 'centro-controle', element: <LegacyRouteRedirect to="/producao/analises?view=centro-controle" /> },
    { path: 'quality', element: <LegacyRouteRedirect to="/producao/analises?view=qualidade" /> },
    { path: 'cronoanalise', element: <LegacyRouteRedirect to="/producao/analises?view=cronoanalise" /> },
    { path: 'producao/paradas', element: <LegacyRouteRedirect to="/producao/analises?view=oee" /> },
    { path: 'producao/setup-times', element: <LegacyRouteRedirect to="/producao/analises?view=setup" /> },
    { path: 'corte', element: <LegacyRouteRedirect to="/producao/gestao?aba=setores&sub=corte" /> },
    { path: 'costura', element: <LegacyRouteRedirect to="/producao/gestao?aba=setores&sub=costura" /> },
    { path: 'aviamento', element: <LegacyRouteRedirect to="/producao/gestao?aba=setores&sub=aviamento" /> },
    { path: 'montagem', element: <LegacyRouteRedirect to="/producao/gestao?aba=setores&sub=montagem" /> },
    { path: 'solagem', element: <LegacyRouteRedirect to="/producao/gestao?aba=setores&sub=solagem" /> },
    { path: 'acabamento', element: <LegacyRouteRedirect to="/producao/gestao?aba=setores&sub=acabamento" /> },

    // RH
    { path: 'employees', element: <LegacyRouteRedirect to="/rh?tab=funcionarios" /> },
    { path: 'timesheet', element: <LegacyRouteRedirect to="/rh?tab=ponto" /> },
    { path: 'time-control', element: <LegacyRouteRedirect to="/rh?tab=ponto" /> },
    { path: 'ponto', element: <LegacyRouteRedirect to="/rh?tab=ponto" /> },
    { path: 'rh/fechamento-semanal', element: <LegacyRouteRedirect to="/rh" /> },
    { path: 'rh/ausencias', element: <LegacyRouteRedirect to="/rh?tab=ponto&subtab=corrigir" /> },
    { path: 'rh/banco-de-horas', element: <LegacyRouteRedirect to="/rh" /> },
    { path: 'rh/bank-hours', element: <LegacyRouteRedirect to="/rh" /> },
    { path: 'rh/payroll', element: <LegacyRouteRedirect to="/rh?tab=folha" /> },

    // Comercial, compras e parceiros
    { path: 'sales/consumo', element: <LegacyRouteRedirect to="/sales?view=consumo" /> },
    { path: 'sales-report', element: <LegacyRouteRedirect to="/comercial" /> },
    { path: 'pedidos-venda', element: <LegacyRouteRedirect to="/sales" /> },
    { path: 'finance', element: <LegacyRouteRedirect to="/financeiro" /> },
    { path: 'mrp', element: <LegacyRouteRedirect to="/purchase-planning?tab=mrp" /> },
    { path: 'mrp-advanced', element: <LegacyRouteRedirect to="/purchase-planning?tab=mrp" /> },
    { path: 'weekly-purchasing-plan', element: <LegacyRouteRedirect to="/purchase-planning?tab=weekly" /> },
    // /compras é hub canônico (ver children do AppLayout) — não alias.
    { path: 'fornecedores', element: <LegacyRouteRedirect to="/suppliers" /> },
    { path: 'clientes', element: <LegacyRouteRedirect to="/clients" /> },
    { path: 'ordens-servico', element: <LegacyRouteRedirect to="/terceirizados?tab=orders" /> },
    { path: 'contractors', element: <LegacyRouteRedirect to="/terceirizados?tab=orders" /> },
    { path: 'terceiros', element: <LegacyRouteRedirect to="/terceirizados?tab=orders" /> },
    { path: 'terceiros-na-rua', element: <LegacyRouteRedirect to="/terceirizados?tab=orders" /> },
    { path: 'terceiros/relatorios', element: <LegacyRouteRedirect to="/terceirizados?tab=relatorio" /> },
    { path: 'artisanal-recipes', element: <LegacyRouteRedirect to="/tiras-artesanais?tab=receitas" /> },

    // Logística e sistema
    { path: 'labels', element: <LegacyRouteRedirect to="/label-system" /> },
    { path: 'modules/quality', element: <LegacyRouteRedirect to="/producao/analises?view=qualidade" /> },
    { path: 'modules/reports', element: <LegacyRouteRedirect to="/comercial" /> },
    { path: 'stock', element: <LegacyRouteRedirect to="/estoque" /> },
    { path: 'auditoria', element: <LegacyRouteRedirect to="/audit-logs" /> },
    { path: 'diagnostico', element: <LegacyRouteRedirect to="/system-diagnostics" /> },
    { path: 'monitoramento', element: <LegacyRouteRedirect to="/system-monitor" /> },
    { path: 'ordens-de-producao', element: <LegacyRouteRedirect to="/orders" /> },
    { path: 'ordens', element: <LegacyRouteRedirect to="/orders" /> },
  ],
};

// Router configuration using createBrowserRouter
const RouteErrorFallback = () => {
  const error = useRouteError() as any;
  console.error('[RouteErrorFallback] error:', error);
  try { (window as any).__lastError = error; } catch {}
  const message = error?.message || error?.statusText || error?.toString?.() || 'Erro desconhecido';
  const stack = error?.stack || error?.componentStack;
  const isStaleChunk = /failed to fetch dynamically imported module|importing a module script failed|failed to load module script/i.test(message);

  // Erro de import lazy pode ser capturado pelo React Router antes de chegar aos
  // listeners globais de `main.tsx`. A tela usa o orçamento global
  // (`reloadFreshPage`, não `location.reload()` — no Safari iOS o reload
  // reusa o HTML velho) e mostra "Atualizando…" enquanto tenta. Esgotado o
  // orçamento, ficam os botões (também com cache-bust).
  const [recovering, setRecovering] = useState(isStaleChunk);
  useEffect(() => {
    if (!isStaleChunk) return;
    if (!tryReserveReload()) {
      setRecovering(false);
      return;
    }
    reloadFreshPage();
  }, [isStaleChunk]);

  if (recovering) {
    return (
      <div className="min-h-[300px] flex flex-col items-center justify-center p-8 gap-4">
        <RefreshCw className="h-10 w-10 text-muted-foreground animate-spin" />
        <div className="text-center">
          <h3 className="text-lg font-semibold">Atualizando o app</h3>
          <p className="text-sm text-muted-foreground">Baixando a versão nova após uma atualização.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[300px] flex flex-col items-center justify-center p-8 gap-4">
      <ShieldAlert className="h-10 w-10 text-destructive" />
      <div className="text-center">
        <h3 className="text-lg font-semibold">Algo deu errado</h3>
        <p className="text-sm text-muted-foreground">Ocorreu um erro ao carregar esta página.</p>
      </div>
      <div className="w-full max-w-3xl bg-destructive/5 border border-destructive/30 rounded-lg p-4">
        <p className="text-sm font-semibold text-destructive mb-2">Erro:</p>
        <pre className="text-xs bg-background rounded p-3 overflow-auto max-h-80 whitespace-pre-wrap break-words">
{message}
{stack ? `\n${stack}` : ''}
        </pre>
      </div>
      <div className="flex gap-2">
        <Button onClick={() => { reloadFreshPage(); }}>Recarregar página</Button>
        <Button variant="outline" onClick={() => { window.location.replace('/?_r=' + Date.now()); }}>
          Ir para o início
        </Button>
        <Button variant="ghost" onClick={() => (window as any).forceAppUpdate?.()}>
          Limpar cache
        </Button>
      </div>
    </div>
  );
};

/**
 * /design-preview — showcase do design system: 810 linhas 100% mock, zero
 * chamada ao Supabase, autodeclarado "VERSÃO PREVIEW · NÃO PRODUTIVA".
 *
 * ⚠ SEGURANÇA: era declarada no mesmo nível de /auth — sem ProtectedRoute, sem
 * RouteGuard e sem entrada em ROUTE_MODULE_MAP —, então qualquer pessoa abria
 * /design-preview em produção SEM LOGIN. Agora a rota só EXISTE em
 * desenvolvimento: em produção o array é vazio e a URL cai no catch-all "*" do
 * layout "/" (quem não está logado é mandado pro /auth pelo ProtectedRoute;
 * quem está vê o NotFound) — nunca uma tela em branco.
 *
 * Carrega pela propriedade de rota do próprio router — mesmo padrão de
 * /reports, /patrimonio e das 18 irmãs — em vez de um React.lazy no topo do
 * arquivo: assim o import dinâmico mora DENTRO do ramo morto e o chunk da
 * página não entra no bundle de produção. Um const no topo continuaria sendo
 * retido pelo bundler mesmo com a rota removida.
 *
 * ⚠ Não escreva os nomes de propriedade de rota seguidos de dois-pontos neste
 * comentário: `scripts/ia-inventory.mjs` varre o arquivo inteiro com uma regex
 * que não pula comentários, e um deles aqui corrompe o inventário de rotas.
 */
const DESIGN_PREVIEW_ROUTES: RouteObject[] = import.meta.env.DEV
  ? [
      {
        path: "/design-preview",
        lazy: () => import("./pages/DesignPreview").then(m => ({ Component: m.default })),
        errorElement: <RouteErrorFallback />,
      },
      {
        // Auditoria DEV da densificação — fixtures, sem login. Fora do bundle de prod.
        path: "/density-audit",
        lazy: () => import("./pages/DensityAudit").then(m => ({ Component: m.default })),
        errorElement: <RouteErrorFallback />,
      },
      {
        path: "/corte-preview",
        lazy: () => import("./pages/CortePreview").then(m => ({ Component: m.default })),
        errorElement: <RouteErrorFallback />,
      },
      {
        path: "/tiras-layout-preview",
        lazy: () => import("./pages/TirasLayoutPreview").then(m => ({ Component: m.default })),
        errorElement: <RouteErrorFallback />,
      },
      {
        path: "/modo-operador-preview",
        lazy: () => import("./pages/ModoOperadorPreview").then(m => ({ Component: m.default })),
        errorElement: <RouteErrorFallback />,
      },
      {
        path: "/gestao-ux-preview",
        lazy: () => import("./pages/GestaoUxPreview").then(m => ({ Component: m.default })),
        errorElement: <RouteErrorFallback />,
      },
    ]
  : [];

const router = createBrowserRouter([
  ...LEGACY_ALIAS_ROUTES.permanent.public,
  {
    path: "/auth",
    element: <AuthRoute />,
    errorElement: <RouteErrorFallback />,
  },
  ...DESIGN_PREVIEW_ROUTES,
  publicVitrineRoute,
  {
    // Central de Produção virou a aba "Quadro" da Gestão. Este endereço fica como redirect
    // permanente: o banco (A fazer) e favoritos guardam /producao/kanban/gestao?q=OP. A query
    // viaja junto; o RouteGuard do destino trata a aba como o item Central (/producao/kanban).
    path: "/producao/kanban/gestao",
    element: (
      <ProtectedRoute>
        <LegacyRouteRedirect to="/producao/gestao?aba=quadro" />
      </ProtectedRoute>
    ),
    errorElement: <RouteErrorFallback />,
  },
  {
    // Impressão dos talões — janela dedicada, sem sidebar nem barra inferior do
    // celular (antes a UI do app saía dentro da folha e 1 talão virava 9 páginas).
    // Permissão herda de /producao/taloes pelo prefixo (módulo produção).
    path: "/producao/taloes/imprimir",
    element: (
      <ProtectedRoute>
        <Suspense fallback={<PageLoader />}>
          <RouteGuard>
            <ImprimirTaloes />
          </RouteGuard>
        </Suspense>
      </ProtectedRoute>
    ),
    errorElement: <RouteErrorFallback />,
  },
  {
    // Ficha de acompanhamento do pedido (?pv=PV-…). Só leitura; permissão herda de /producao/taloes.
    path: "/producao/taloes/acompanhamento",
    element: (
      <ProtectedRoute>
        <Suspense fallback={<PageLoader />}>
          <RouteGuard>
            <ImprimirAcompanhamentoPedido />
          </RouteGuard>
        </Suspense>
      </ProtectedRoute>
    ),
    errorElement: <RouteErrorFallback />,
  },
  // ── Mobile app (/m/*) — fluxo PWA standalone ──
  // Layout próprio (sem sidebar desktop), bottom tab nav. Vendedor instala como
  // app no iPhone/iPad ("Add to Home Screen") e usa em campo. A fila de pedidos
  // (IndexedDB + syncEngine) tolera ficar sem sinal e sincroniza ao voltar; o
  // SW de cache offline está desligado (selfDestroying) — o app não carrega a
  // frio totalmente offline (ver vite.config.ts / CLAUDE.md sobre o cache-trap).
  //
  // ⚠ SEGURANÇA: até 05/08/2026 este ramo tinha só o ProtectedRoute, que checa
  // login + `profiles.approved` e mais nada. `profiles.is_sales_rep` NÃO é um
  // portão — ele só decide o DESTINO do redirect em AuthRoute/RootRedirect, ou
  // seja, onde a pessoa CAI ao logar, nunca o que ela ALCANÇA digitando a URL.
  // Resultado: qualquer usuário aprovado abria /m/new e criava PV, inclusive
  // quem a allow-list granular nega em /sales (o RLS de sale_orders também só
  // exige `is_approved_user()`, então o insert passava). Agora as 4 rotas /m/*
  // herdam o módulo 'vendas' pelo prefixo '/m' em ROUTE_MODULE_MAP — mesmo
  // módulo das telas de PV do desktop. Mesmo encadeamento do
  // /producao/taloes/imprimir acima: ProtectedRoute → Suspense → RouteGuard.
  {
    path: "/m",
    element: (
      <ProtectedRoute>
        <Suspense fallback={<MobileAppSkeleton />}>
          <RouteGuard>
            <MobileLayout />
          </RouteGuard>
        </Suspense>
      </ProtectedRoute>
    ),
    errorElement: <RouteErrorFallback />,
    children: [
      { index: true, element: <MobileHome /> },
      { path: "new", element: <MobileNewOrder /> },
      { path: "pending", element: <MobilePending /> },
      { path: "profile", element: <MobileProfile /> },
    ],
  },
  {
    path: "/",
    element: (
      <ProtectedRoute>
        {/* Suspense externo: AppLayout é lazy, então precisa de um boundary
            ACIMA dele. O interno continua cobrindo a troca de rota (Outlet). */}
        <Suspense fallback={<AppShellSkeleton />}>
          <AppLayout>
            <ScrollRestorationComponent />
            <Suspense fallback={<InlinePageLoader />}>
              <RouteGuard>
                <Outlet />
              </RouteGuard>
            </Suspense>
          </AppLayout>
        </Suspense>
      </ProtectedRoute>
    ),
    errorElement: <RouteErrorFallback />,
    children: [
      {
        path: "dashboard",
        // Skeleton dedicado (8 KPIs + 2 gráficos) em vez do PageSkeleton genérico
        // — placeholder fiel ao layout enquanto o chunk + as queries carregam,
        // pra não dar a sensação de "tela branca" no /dashboard (issue ALTA).
        element: (
          <Suspense fallback={<DashboardSkeleton />}>
            <Dashboard />
          </Suspense>
        ),
      },
      {
        path: "a-fazer",
        lazy: () => import("./pages/AFazer").then(m => ({ Component: m.default })),
      },
      {
        // Talões: parte física (imprimir, bipar QR, remessa).
        path: "producao/taloes",
        lazy: () => import("./pages/Taloes").then(m => ({ Component: m.default })),
      },
      {
        // Gestão: lançamentos no sistema + relatório semanal (rota própria).
        path: "producao/gestao",
        lazy: () => import("./pages/GestaoTaloes").then(m => ({ Component: m.default })),
      },
      {
        // Histórico de lançamentos + Operadores de corte (só administrador).
        path: "producao/gestao/historico",
        lazy: () => import("./pages/HistoricoLancamentos").then(m => ({ Component: m.default })),
      },
      // ── Produção remodelada (2026-07-12): rotas diretas ────────────────────
      {
        // Fila diária passou a viver em Motor › Plano e agenda › Fila do dia.
        path: "producao/planejamento",
        element: <PlanejamentoToMotorRedirect />,
      },
      {
        // Antecipação unificada no Ateliê (agenda + fila Costura/Aviamento).
        path: "producao/antecipacao",
        element: <Navigate to="/terceirizados?tab=corte" replace />,
      },
      {
        path: "producao/sequencia",
        element: <LegacyRouteRedirect to="/motor?tab=sequencia" />,
      },
      {
        path: "producao/corte-lookahead",
        element: <ProducaoCorteLookahead />,
      },
      {
        // Central de Produção (Kanban) → aba "Quadro" da Gestão.
        path: "producao/kanban",
        element: <LegacyRouteRedirect to="/producao/gestao?aba=quadro" />,
      },
      {
        path: "producao/estouro",
        element: <ProducaoEstouro />,
      },
      {
        path: "producao/setores",
        element: <LegacyRouteRedirect to="/motor?tab=capacidade" />,
      },
      {
        // Motor de produção: menu único (prazos, plano, sequência, compras,
        // Ateliê, capacidade, equipe, chaves). Deep link: /motor?tab=prazos.
        path: "motor",
        element: <MotorProducao />,
      },
      {
        // Apontamento (ex-Chão de Fábrica) foi para dentro da Gestão (aba "Apontar por setor").
        // Redirect permanente: avisos e favoritos antigos guardam este endereço. A query
        // (?sub=corte…) viaja junto; o RouteGuard trata o destino como o item Apontamento.
        path: "producao/apontamento",
        element: <LegacyRouteRedirect to="/producao/gestao?aba=setores" />,
      },
      {
        path: "producao/calculadora-grade",
        element: <CalculadoraGrade />,
      },
      {
        path: "producao/analises",
        element: <ProducaoAnalises />,
      },
      {
        // Engine de capacidade (specs/produtividade-por-modelo.md) — rota
        // secundária (Cmd+K / hub Atalhos), NÃO entra na sidebar (cap de 7, R7.1).
        path: "producao/produtividade",
        element: <ProdutividadeModelos />,
      },
      {
        path: "pronta-entrega",
        element: <ProntaEntrega />,
      },
      {
        path: "catalogo",
        element: <Catalogo />,
      },
       {
         path: "estoque",
         children: [
           { index: true, element: <Index /> },
           { path: ":id", element: <ProductDetail /> },
         ],
       },
      {
        // Virou Estoque › Saldo › Organizar grupos (menu único, 05/12/2026).
        path: "grupos",
        element: <LegacyInventoryRedirect />,
      },
      {
        // Virou Estoque › Contagem › Planilha (Fase 2 e menu único, 05/12/2026).
        path: "ajuste-estoque",
        element: <LegacyInventoryRedirect />,
      },
       {
         path: "fichas-tecnicas",
         element: <TechnicalSheets />,
       },
       {
         // Corte de Tiras: o dono marca quais refs (e partes) vão à máquina de tiras.
         path: "engenharia/corte-de-tiras",
         lazy: () => import("./pages/CorteDeTirasConfig").then(m => ({ Component: m.default })),
       },
       {
         // Fichas ainda não publicadas (rascunho / em revisão / validada).
         path: "engenharia/fichas-rascunho",
         element: <FichasEmRascunhoPage />,
       },
       {
         // Kits de materiais / preços base por categoria (Precificação da ficha).
         path: "engenharia/materiais-base",
         element: <MateriaisBasePage />,
       },
       {
         // Ateliê — cabedal complexo (rua): cadastro × setor + fila Debitar/Enviado/Recebido.
         path: "atelie",
         element: <Atelie />,
       },
       {
         // Hub de padrões globais do calçado (regras de componente/tira por
         // cor) — acessado pelo botão "Padrões por Cor" em /fichas-tecnicas.
         path: "fichas-tecnicas/padroes",
         element: <ColorStandards />,
       },
       {
         // Escalonamento / CAD — calculadora independente (saiu da ficha técnica
         // em 2026-06-28). Escaneia molde / importa DXF → curva de consumo por nº.
         path: "escalonamento",
         element: <EscalonamentoCadPage />,
       },
       {
         path: "tiras-artesanais/necessidade",
         element: <ArtisanalStrapNeedsPage />,
       },
       {
         path: "tiras-artesanais",
         element: <ArtisanalStraps />,
       },
       {
         // A calculadora permanece acessível por bookmarks, dentro do hub único.
         path: "calculadora-tiras",
         element: <LegacyRouteRedirect to="/tiras-artesanais?tab=calculadora" />,
       },
       {
         path: "silks",
         element: <Silks />,
       },
      {
        // L5: Consumos, silk e o aviso de embalagem agora usam os mesmos painéis
        // dentro de Solados. A query abre a aba certa para não ocultar o conteúdo.
        path: "consumo-base",
        element: <LegacyRouteRedirect to="/solados?tab=consumos" />,
      },
      {
        // Virou Estoque › Saldo › Reservas (menu único, 05/12/2026); filtros viajam.
        path: "reservas-estoque",
        element: <LegacyInventoryRedirect />,
      },
      {
        // Hub unificado de solados (Frente 3 — substitui telas dispersas)
        path: "solados",
        element: <SolesHub />,
      },
      {
        path: "orders",
        children: [
          { index: true, element: <Orders /> },
          { path: ":id/edit", element: <OrderEdit /> },
          // Continuam como rota própria até `/orders` saber ler `?view=`.
          // Redirecionar antes disso deixaria as duas telas INALCANÇÁVEIS: 7
          // telas de setor (Silk, Costura, Aviamento, Colagem, Montagem,
          // Solagem, Acabamento) navegam pra `grouped-summary?sector=…&ids=…`
          // e cairiam na lista simples, sem o preview de impressão. A migração
          // pra `?view=` é do lote L6, junto com o contrato de deep-link.
          { path: "summary", element: <OrdersSummary /> },
          { path: "grouped-summary", element: <GroupedReportSummary /> },
        ],
      },
      {
        path: "picking",
        element: <PickingListPage />,
      },
      {
        // Hub "Terceirizados" (rota canônica) — unifica Na Rua + OS +
        // Planejamento + Prestadores + Relatório em abas.
        // Ver src/pages/TerceirizadosHub.tsx.
        path: "terceirizados",
        element: <TerceirizadosHub />,
      },
      {
        // Legado: fila dedicada → workspace único Ajustar.
        path: "rh/pendencias-ponto",
        element: <LegacyRouteRedirect to="/rh?tab=ponto&subtab=corrigir" />,
      },
      {
        path: "navigation-audit",
        element: <NavigationAudit />,
      },
      {
        // Bookmark legado — a auditoria mora na aba do hub de Estoque.
        path: "unit-audit",
        element: <LegacyInventoryRedirect />,
      },
      {
        path: "label-system",
        element: <LabelSystem />,
      },
      {
        path: "etiquetagem-cliente",
        element: <ClientLabeling />,
      },
      {
        path: "sales",
        children: [
          { index: true, element: <SaleOrders /> },
          // ⚠ As chaves são LOAD-BEARING. As duas rotas abaixo renderizam o MESMO
          // componente na MESMA profundidade, e o react-router monta o wrapper
          // interno (RenderedRoute) sem chave própria — então React reconcilia no
          // lugar e NÃO remonta ao trocar de uma pra outra. Sem as chaves, sair de
          // /sales/edit/:id pra /sales/new mantinha TODO o estado do pedido editado
          // (itens, datas, cliente) numa tela que se diz "Novo Pedido", e "Criar
          // Pedido" nascia com os itens do pedido antigo. É o mesmo mecanismo do bug
          // histórico documentado em SaleOrderForm (editar A -> editar B não
          // desmontava); ali o remédio é o efeito de reset por id, que só cobre
          // troca ENTRE edições. Chaves distintas resolvem o caso novo<->edição na
          // raiz e fazem os efeitos de montagem (ex.: consumo do seed de cópia)
          // voltarem a ser confiáveis. Travado por __tests__/saleOrderRouteRemount.
          { path: "new", element: <SaleOrderForm key="sale-order-new" /> },
          { path: "edit/:id", element: <SaleOrderForm key="sale-order-edit" /> },
        ],
      },
      {
        path: "suppliers",
        element: <Suppliers />,
      },
      {
        path: "clients",
        element: <Clients />,
      },
      {
        path: "grupos-economicos/:id",
        element: <EconomicGroupDetail />,
      },
      {
        path: "custos-insumos",
        element: <InputCostsPage />,
      },
      {
        path: "nfe",
        element: <NfePage />,
      },
      {
        // Ordens de compra — menu único com abas (?aba=por-pedido|itens|todas|faltas|envio).
        path: "purchase-orders/per-pv",
        element: <OrdensCompra />,
      },
      {
        // Itens de compra (DES-68) virou a aba Itens; filtros (?pv=…) viajam junto.
        path: "purchase-orders/itens",
        element: <LegacyRouteRedirect to="/purchase-orders/per-pv?aba=itens" />,
      },
      {
        // Lista tradicional virou a aba Todas; ?open=<id>, ?tab=automaticas e filtros viajam junto.
        path: "purchase-orders",
        element: <LegacyRouteRedirect to="/purchase-orders/per-pv?aba=todas" />,
      },
      {
        path: "admin/aprovacao-ordens-compra",
        element: <PurchaseOrderApprovals />,
      },
      {
        path: "purchase-planning",
        element: <PurchasePlanning />,
      },
      {
        path: "pricing-calculator",
        element: <PricingCalculator />,
      },
      {
        path: "comercial",
        element: <ComercialDashboard />,
      },
      {
        path: "engenharia",
        element: <EngenhariaHub />,
      },
      {
        path: "producao",
        element: <ProducaoHub />,
      },
      {
        path: "materiais",
        element: <MateriaisHub />,
      },
      {
        path: "compras",
        element: <ComprasHub />,
      },
      {
        path: "fiscal",
        element: <FiscalHub />,
      },
      {
        path: "financeiro",
        element: <Finance />,
      },
      {
        path: "rh",
        element: <RHHub />,
      },
      {
        // Espelho de Ponto Eletrônico — Portaria MTE 671/2021 art. 84
        path: "rh/espelho-ponto/:employeeId",
        element: <EspelhoPontoPage />,
      },
      {
        path: "transporte",
        element: <Transport />,
      },
      {
        path: "embalagens",
        element: <PackagingManagement />,
      },
      {
        path: "expedicao",
        element: <ExpedicaoHub />,
      },
      {
        path: "conferencia-saida",
        element: <OrderPickingPage />,
      },
      {
        path: "settings",
        element: <Settings />,
      },
      {
        path: "imprimir-fichas",
        element: <ImprimirFichasRedirect />,
      },
      {
        path: "expedicao/ficha-conferencia",
        element: <FichaConferenciaPage />,
      },
      {
        // Modelo só-talão: não existe mais bipe de fardo. Link antigo → etiquetas do talão.
        path: "bipar",
        element: <Navigate to="/producao/taloes?aba=cartoes" replace />,
      },
      {
        // Ficha de Montadores — fichas de corte/montagem por dia (tabela ficha_montadores)
        path: "fichas-montadores",
        lazy: () => import("./pages/FichaMontadoresPage").then(m => ({ Component: m.default })),
      },
      {
        path: "reports",
        lazy: () => import("./pages/Reports").then(m => ({ Component: m.default })),
      },
      {
        // Hub de Relatórios A4 (Novidade) — index com 6 cards
        path: "relatorios",
        lazy: () => import("./pages/RelatoriosHub").then(m => ({ Component: m.default })),
      },
      {
        // Editor de cost_policies (defaults fiscais + overhead + embalagem)
        path: "cost-policies",
        lazy: () => import("./pages/CostPolicies").then(m => ({ Component: m.default })),
      },
      {
        // Patrimônio / Imobilizado — cadastro de bens, depreciação linear e baixa
        path: "patrimonio",
        lazy: () => import("./pages/Patrimonio").then(m => ({ Component: m.default })),
      },
      {
        // SPED Bloco K — livro de produção e estoque (K100/K200/K230/K235)
        path: "sped/bloco-k",
        lazy: () => import("./pages/BlocoK").then(m => ({ Component: m.default })),
      },
      {
        // Perfis tributários por NCM (CST/CFOP/alíquotas/ST)
        path: "perfis-tributarios",
        lazy: () => import("./pages/PerfisTributarios").then(m => ({ Component: m.default })),
      },
      {
        // Apuração mensal de impostos (estimativa via perfis tributários)
        path: "apuracao-impostos",
        lazy: () => import("./pages/ApuracaoImpostos").then(m => ({ Component: m.default })),
      },
      {
        // Qualidade virou Estoque › Ajuste › Quarentena e bloqueio / Recall (05/12/2026).
        path: "estoque/qualidade",
        element: <LegacyInventoryRedirect />,
      },
      {
        // Alçadas de aprovação de compras (gate por valor)
        path: "compras/alcadas",
        lazy: () => import("./pages/AlcadasCompras").then(m => ({ Component: m.default })),
      },
      {
        // Entrada por NF (XML → prévia → receive da OC)
        path: "compras/entrada-nf",
        lazy: () => import("./pages/EntradaNfPage").then(m => ({ Component: m.default })),
      },
      {
        // Inspeção de recebimento (qualidade/NC → quarentena)
        path: "compras/inspecao",
        lazy: () => import("./pages/InspecaoRecebimento").then(m => ({ Component: m.default })),
      },
      {
        // Relatório de Pendência virou a aba Faltas de Ordens de compra.
        path: "compras/pendencias-material",
        element: <LegacyRouteRedirect to="/purchase-orders/per-pv?aba=faltas" />,
      },
      {
        // Inventário virou Estoque › Análises › Curva ABC e Contagem › Contagem cíclica (05/12/2026).
        path: "estoque/inventario",
        element: <LegacyInventoryRedirect />,
      },
      {
        // Novidade A4 — relatório diário de produção (template do redesign)
        path: "relatorios/diario-producao",
        lazy: () => import("./pages/RelDiarioA4").then(m => ({ Component: m.default })),
      },
      {
        path: "relatorios/op",
        lazy: () => import("./pages/RelOpA4").then(m => ({ Component: m.default })),
      },
      {
        path: "relatorios/oee",
        lazy: () => import("./pages/RelOeeA4").then(m => ({ Component: m.default })),
      },
      {
        path: "relatorios/qualidade",
        lazy: () => import("./pages/RelQualidadeA4").then(m => ({ Component: m.default })),
      },
      {
        path: "relatorios/refugo",
        lazy: () => import("./pages/RelRefugoA4").then(m => ({ Component: m.default })),
      },
      {
        path: "relatorios/semanal",
        lazy: () => import("./pages/RelSemanalA4").then(m => ({ Component: m.default })),
      },
      {
        path: "automations",
        lazy: () => import("./pages/Automations").then(m => ({ Component: m.default })),
      },
       {
         path: "system-monitor",
         lazy: () => import("./pages/SystemMonitor").then(m => ({ Component: m.default })),
       },
       {
         path: "system-diagnostics",
         lazy: () => import("./pages/SystemDiagnostics").then(m => ({ Component: m.default })),
       },
       {
         path: "audit-logs",
         lazy: () => import("./pages/AuditLogs").then(m => ({ Component: m.default })),
       },
       // ─── Expansão ERP (gap analysis 2026-05-10) ───
       { path: "price-lists",         lazy: () => import("./pages/PriceLists").then(m => ({ Component: m.default })) },
       { path: "crm",                 lazy: () => import("./pages/CRM").then(m => ({ Component: m.default })) },
       { path: "notas",               lazy: () => import("./pages/Notes").then(m => ({ Component: m.default })) },
       { path: "tarefas",             lazy: () => import("./pages/Tarefas").then(m => ({ Component: m.default })) },
       { path: "sac",                 lazy: () => import("./pages/SAC").then(m => ({ Component: m.default })) },
       { path: "forecast",            lazy: () => import("./pages/Forecast").then(m => ({ Component: m.default })) },
       { path: "quotations",          lazy: () => import("./pages/Quotations").then(m => ({ Component: m.default })) },
       { path: "cte",                 lazy: () => import("./pages/CTe").then(m => ({ Component: m.default })) },
       { path: "mdfe",                lazy: () => import("./pages/MDFe").then(m => ({ Component: m.default })) },
       { path: "cnab",                lazy: () => import("./pages/CNAB").then(m => ({ Component: m.default })) },
       { path: "bank-reconciliation", lazy: () => import("./pages/BankReconciliation").then(m => ({ Component: m.default })) },
       { path: "sped",                lazy: () => import("./pages/SPED").then(m => ({ Component: m.default })) },
       { path: "picking-sessions",    lazy: () => import("./pages/Picking").then(m => ({ Component: m.default })) },
       { path: "manifests",           lazy: () => import("./pages/Manifests").then(m => ({ Component: m.default })) },
       { path: "transporters",        lazy: () => import("./pages/Transporters").then(m => ({ Component: m.default })) },
       { path: "delivery-tracking",   lazy: () => import("./pages/DeliveryTracking").then(m => ({ Component: m.default })) },
       { path: "entregas",            lazy: () => import("./pages/OwnDeliveriesPage").then(m => ({ Component: m.default })) },
       { path: "lgpd",                lazy: () => import("./pages/LGPD").then(m => ({ Component: m.default })) },
       { path: "security",            lazy: () => import("./pages/Security").then(m => ({ Component: m.default })) },
      ...LEGACY_ALIAS_ROUTES.permanent.protected,
      ...LEGACY_ALIAS_ROUTES.expiresOn2027_01_12,
      {
        path: "*",
        element: <NotFound />,
      },
    ],
  },
], {
  // v7_startTransition não faz parte do FutureConfig do createBrowserRouter
  // (é flag do <RouterProvider future>), mas mantê-lo aqui suprime o
  // deprecation warning do logV6DeprecationWarnings — cast localizado.
  future: {
    v7_startTransition: true,
    v7_relativeSplatPath: true,
    v7_fetcherPersist: true,
    v7_normalizeFormMethod: true,
    v7_partialHydration: true,
    v7_skipActionErrorRevalidation: true,
  } as Record<string, boolean>,
});

const App = () => (
  <GlobalErrorBoundary>
    <ThemeProvider defaultTheme="light" storageKey="squad-shoes-theme">
      <QueryClientProvider client={queryClient}>
        <AuthCacheBoundary>
          <TooltipProvider>
            <VersionChecker />
            <Sonner position="top-right" closeButton richColors />
            <PdfDeliveryHost />
            <TypedDeleteConfirmHost />
            <RouterProvider router={router} />
          </TooltipProvider>
        </AuthCacheBoundary>
      </QueryClientProvider>
    </ThemeProvider>
  </GlobalErrorBoundary>
);

export default App;
