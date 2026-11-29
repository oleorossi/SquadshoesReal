import { useEffect, useState, useMemo, useRef, lazy, Suspense } from 'react';
import { useUrlTabState } from '@/hooks/useUrlTabState';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { Package, GridFour as LayoutGrid, Bell, ClockCounterClockwise as History, ArrowsLeftRight as ArrowRightLeft, Stack as Layers, CircleNotch as Loader2, ArrowsDownUp, ClipboardText, ChartBar, ArrowSquareOut } from '@phosphor-icons/react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useIsAdmin } from '@/hooks/useUserManagement';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';

import { MaterialsTab } from '@/components/inventory/tabs/MaterialsTab';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';

// Abas fora de Materiais entram sob demanda — abrir o hub não paga recharts /
// Overview / histórico (programa otimização Fase 1.2).
const ReportTab = lazy(() =>
  import('@/components/inventory/tabs/ReportTab').then((m) => ({ default: m.ReportTab })),
);
const NotificationsTab = lazy(() =>
  import('@/components/inventory/tabs/NotificationsTab').then((m) => ({ default: m.NotificationsTab })),
);
const UnitConversionAuditTab = lazy(() =>
  import('@/components/inventory/tabs/UnitConversionAuditTab').then((m) => ({
    default: m.UnitConversionAuditTab,
  })),
);
const AuditLogTab = lazy(() => import('@/components/inventory/tabs/AuditLogTab'));
const StockHistory = lazy(() => import('./StockHistory'));
const GroupOrganizationPanel = lazy(() => import('@/components/groups/GroupOrganizationPanel'));
const StockBalancesByFamily = lazy(() => import('@/components/inventory/StockBalancesByFamily'));
const StockMovePanel = lazy(() => import('@/components/inventory/StockMovePanel'));
const StockAdjustmentPage = lazy(() => import('./StockAdjustmentPage'));

function TabFallback() {
  return (
    <div className="flex justify-center py-12">
      <Loader2 className="h-6 w-6 animate-spin text-primary" />
    </div>
  );
}

// Categorias de material para filtro inline (chips).
// 'Solado' REMOVIDO em 18/05/2026 — gestão de solados vive em /solados (SolesHub).
// User pediu deduplicação: "hoje vejo status do Solado em estoque e em gestão
// de solados, quero apenas em gestão de solados".
const MATERIAL_CATEGORIES = [
  { value: 'all',       label: 'Todos' },
  { value: 'Cabedal',   label: 'Cabedal' },
  { value: 'Forração da Palmilha', label: 'Forração' },
  { value: 'Palmilha',  label: 'Palmilha' },
  { value: 'Material Base', label: 'Material Base' },
  { value: 'Cola / Químico', label: 'Químicos' },
  { value: 'Componente',label: 'Componentes' },
  // 'Embalagem' REMOVIDO em 04/07/2026 — embalagem tem módulo próprio em
  // /embalagens (box_types). O silo products/Embalagem estava vazio (0 itens).
];

// ── Estoque em 5 abas (Fase 2, aprovada por Leonardo em 29/11/2026) ──
// Saldos · Movimentar · Contagem · Histórico · Relatórios. As telas antigas
// (Materiais, Organização, Visão geral, Alertas, Auditoria de unidades, Log,
// Ajuste de estoque) viraram sub-vistas; links antigos continuam abrindo a
// vista certa pelos aliases abaixo.
const MAIN_TABS = ['saldos', 'movimentar', 'contagem', 'history', 'relatorios'] as const;
type MainTab = (typeof MAIN_TABS)[number];

type SaldosView = 'familia' | 'lista' | 'organizar';
type ReportView = 'overview' | 'alerts' | 'conversion' | 'audit';

/** `?tab=` antigo → aba nova. */
const TAB_ALIASES: Record<string, MainTab> = {
  materials: 'saldos',
  componentes: 'saldos',
  consumables: 'saldos',
  organization: 'saldos',
  grupos: 'saldos',
  organizacao: 'saldos',
  overview: 'relatorios',
  report: 'relatorios',
  painel: 'relatorios',
  alerts: 'relatorios',
  notifications: 'relatorios',
  conversion: 'relatorios',
  'unit-audit': 'relatorios',
  conversoes: 'relatorios',
  unidades: 'relatorios',
  audit: 'relatorios',
  ajuste: 'contagem',
  inventario: 'contagem',
  historico: 'history',
};

/** `?tab=` antigo → sub-vista de Saldos. */
const SALDOS_VIEW_ALIASES: Record<string, SaldosView> = {
  materials: 'lista',
  componentes: 'lista',
  consumables: 'lista',
  organization: 'organizar',
  grupos: 'organizar',
  organizacao: 'organizar',
};

/** `?tab=` antigo → sub-vista de Relatórios (Auditoria de unidades etc.). */
const REPORT_VIEW_ALIASES: Record<string, ReportView> = {
  overview: 'overview',
  report: 'overview',
  painel: 'overview',
  alerts: 'alerts',
  notifications: 'alerts',
  conversion: 'conversion',
  'unit-audit': 'conversion',
  conversoes: 'conversion',
  unidades: 'conversion',
  audit: 'audit',
};

const TAB_TRIGGER_CLASS =
  'min-w-[150px] justify-start gap-2 border border-transparent px-3 py-2 text-left font-sans normal-case tracking-normal data-[state=active]:border-foreground/20 data-[state=active]:bg-background data-[state=active]:shadow-sm';

const MAIN_TAB_META: { value: MainTab; label: string; hint: string; icon: typeof Package }[] = [
  { value: 'saldos', label: 'Saldos', hint: 'físico, reservado, disponível', icon: Package },
  { value: 'movimentar', label: 'Movimentar', hint: 'entrada · saída · ajuste', icon: ArrowsDownUp },
  { value: 'contagem', label: 'Contagem', hint: 'planilha → prévia → salvar', icon: ClipboardText },
  { value: 'history', label: 'Histórico', hint: 'quem, quando, categoria', icon: History },
  { value: 'relatorios', label: 'Relatórios', hint: 'visão geral, alertas, unidades', icon: ChartBar },
];

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        active
          ? 'px-3 py-1.5 rounded-full text-xs font-semibold bg-foreground text-background transition-colors'
          : 'px-3 py-1.5 rounded-full text-xs font-medium border border-border bg-background text-muted-foreground hover:text-foreground hover:border-foreground/40 transition-colors'
      }
    >
      {children}
    </button>
  );
}

export default function Index() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const isAdmin = useIsAdmin();
  const requestedTab = searchParams.get('tab');

  // Redireciona tabs legadas para seus hubs canônicos. Bookmarks/links antigos
  // continuam funcionando sem manter uma segunda superfície operacional.
  useEffect(() => {
    if (requestedTab === 'solados') {
      navigate('/solados', { replace: true });
    } else if (requestedTab === 'strap-stock') {
      navigate('/tiras-artesanais?tab=historico-estoque', { replace: true });
    }
  }, [requestedTab, navigate]);

  // A aba mora na URL (contrato do lote L6a): F5 e Voltar preservam a aba.
  const { value: activeTab, setValue: setActiveTab } = useUrlTabState({
    values: MAIN_TABS as unknown as string[],
    defaultValue: 'saldos',
    aliases: TAB_ALIASES,
  });

  // Sub-vistas semeadas UMA vez pelo `?tab=` cru, antes da normalização.
  const [saldosView, setSaldosView] = useState<SaldosView>(
    () => (requestedTab && SALDOS_VIEW_ALIASES[requestedTab]) || 'familia',
  );
  const [reportView, setReportView] = useState<ReportView>(() => {
    const v = requestedTab ? REPORT_VIEW_ALIASES[requestedTab] : undefined;
    return v === 'audit' && !isAdmin ? 'overview' : v ?? 'overview';
  });

  // Link interno com `?tab=` antigo enquanto a tela já está aberta (ex.:
  // "Organizar" dentro da lista) também precisa trocar a sub-vista.
  useEffect(() => {
    if (!requestedTab) return;
    const sv = SALDOS_VIEW_ALIASES[requestedTab];
    if (sv) setSaldosView(sv);
    const rv = REPORT_VIEW_ALIASES[requestedTab];
    if (rv && (rv !== 'audit' || isAdmin)) setReportView(rv);
  }, [requestedTab, isAdmin]);

  // Filtro de categoria de material (chip inline) — vista "Lista completa".
  const [materialCategory, setMaterialCategory] = useState<string>('all');
  const semeouCategoria = useRef(false);
  useEffect(() => {
    if (semeouCategoria.current) return;
    semeouCategoria.current = true;
    if (requestedTab === 'componentes') setMaterialCategory('Componente');
  }, [requestedTab]);

  const reportViews = useMemo(
    () => [
      { value: 'overview' as const, label: 'Visão geral' },
      { value: 'alerts' as const, label: 'Alertas' },
      { value: 'conversion' as const, label: 'Auditoria de unidades' },
      ...(isAdmin ? [{ value: 'audit' as const, label: 'Log de alterações' }] : []),
    ],
    [isAdmin],
  );

  return (
    <div className="space-y-6 editorial-stagger">
      <EditorialPageHeader
        sectionNumber="01"
        sectionLabel="INVENTÁRIO SQUAD"
        title="Estoque"
        description="Saldos, movimentações, contagem, histórico e relatórios"
      />

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v)}>
        <TabsList indicator="none" className="h-auto w-full justify-start gap-1 overflow-x-auto border-y border-foreground/15 bg-muted/20 p-1">
          {MAIN_TAB_META.map(({ value, label, hint, icon: Icon }) => (
            <TabsTrigger key={value} value={value} className={TAB_TRIGGER_CLASS}>
              <Icon className="h-4 w-4 shrink-0" />
              <span><span className="block text-xs font-semibold">{label}</span><span className="block text-[9px] font-normal text-muted-foreground">{hint}</span></span>
            </TabsTrigger>
          ))}
        </TabsList>

        <div className="mt-4">
          {/* ── Saldos ── */}
          <TabsContent value="saldos">
            <div className="space-y-4">
              <div className="flex items-center gap-2 flex-wrap">
                <Chip active={saldosView === 'familia'} onClick={() => setSaldosView('familia')}>Por família</Chip>
                <Chip active={saldosView === 'lista'} onClick={() => setSaldosView('lista')}>Lista completa</Chip>
                <Chip active={saldosView === 'organizar'} onClick={() => setSaldosView('organizar')}>
                  <span className="inline-flex items-center gap-1"><Layers className="h-3.5 w-3.5" /> Organizar grupos</span>
                </Chip>
                <Separator orientation="vertical" className="h-5 mx-1" />
                <Button variant="outline" size="sm" className="h-7 text-xs gap-1.5" onClick={() => navigate('/fichas-tecnicas')}>
                  Fichas de Componentes ↗
                </Button>
              </div>

              {saldosView === 'familia' && (
                <Suspense fallback={<TabFallback />}>
                  <StockBalancesByFamily />
                </Suspense>
              )}

              {saldosView === 'organizar' && (
                <Suspense fallback={<TabFallback />}>
                  <GroupOrganizationPanel permPath="/estoque" />
                </Suspense>
              )}

              {saldosView === 'lista' && (
                <div className="space-y-4">
                  <div className="flex items-center gap-2 flex-wrap">
                    {MATERIAL_CATEGORIES.map((cat) => (
                      <Chip key={cat.value} active={materialCategory === cat.value} onClick={() => setMaterialCategory(cat.value)}>
                        {cat.label}
                      </Chip>
                    ))}
                  </div>
                  {/* Solado removido em 18/05/2026 — vive em /solados */}
                  {materialCategory !== 'all' ? (
                    <MaterialsTab defaultGroupName={materialCategory} title={
                      MATERIAL_CATEGORIES.find(c => c.value === materialCategory)?.label ?? materialCategory
                    } />
                  ) : (
                    <MaterialsTab />
                  )}
                </div>
              )}
            </div>
          </TabsContent>

          {/* ── Movimentar ── */}
          <TabsContent value="movimentar">
            <Suspense fallback={<TabFallback />}>
              <StockMovePanel />
            </Suspense>
          </TabsContent>

          {/* ── Contagem (ex-Ajuste de estoque) ── */}
          <TabsContent value="contagem">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>Baixe a planilha, conte, importe, confira a prévia e salve. Cada linha vira movimento com motivo e responsável.</span>
                <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs" onClick={() => navigate('/estoque/inventario')}>
                  Inventário ABC <ArrowSquareOut className="h-3.5 w-3.5" />
                </Button>
              </div>
              <Suspense fallback={<TabFallback />}>
                <StockAdjustmentPage embedded />
              </Suspense>
            </div>
          </TabsContent>

          {/* ── Histórico ── */}
          <TabsContent value="history">
            <Suspense fallback={<TabFallback />}>
              <StockHistory hideHeader />
            </Suspense>
          </TabsContent>

          {/* ── Relatórios ── */}
          <TabsContent value="relatorios">
            <div className="space-y-4">
              <div className="flex items-center gap-2 flex-wrap">
                {reportViews.map((v) => (
                  <Chip key={v.value} active={reportView === v.value} onClick={() => setReportView(v.value)}>
                    {v.value === 'overview' && <LayoutGrid className="mr-1 inline h-3.5 w-3.5" />}
                    {v.value === 'alerts' && <Bell className="mr-1 inline h-3.5 w-3.5" />}
                    {v.value === 'conversion' && <ArrowRightLeft className="mr-1 inline h-3.5 w-3.5" />}
                    {v.label}
                  </Chip>
                ))}
                <Separator orientation="vertical" className="h-5 mx-1" />
                <Button variant="ghost" size="sm" className="h-7 text-xs gap-1" onClick={() => navigate('/estoque/inventario')}>Curva ABC ↗</Button>
                <Button variant="ghost" size="sm" className="h-7 text-xs gap-1" onClick={() => navigate('/estoque/qualidade')}>Qualidade ↗</Button>
                <Button variant="ghost" size="sm" className="h-7 text-xs gap-1" onClick={() => navigate('/reservas-estoque')}>Reservas ↗</Button>
              </div>
              <Suspense fallback={<TabFallback />}>
                {reportView === 'overview' && <ReportTab />}
                {reportView === 'alerts' && <NotificationsTab />}
                {reportView === 'conversion' && <UnitConversionAuditTab />}
                {reportView === 'audit' && isAdmin && <AuditLogTab />}
              </Suspense>
            </div>
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
