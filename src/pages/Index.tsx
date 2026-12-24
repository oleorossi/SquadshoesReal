import { useEffect, useState, useRef, lazy, Suspense, type ReactNode } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import {
  Package, ArrowLineDown, ClipboardText, Scales, ClockCounterClockwise, ChartBar, CircleNotch, DeviceTablet,
} from '@phosphor-icons/react';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { HubTabsList } from '@/components/layout/HubTabs';
import { useIsAdmin } from '@/hooks/useUserManagement';
import { useMinWidth } from '@/hooks/useMinWidth';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { MaterialsTab } from '@/components/inventory/tabs/MaterialsTab';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import {
  ESTOQUE_TAB_DEFS,
  estoqueTabDef,
  resolveEstoque,
  visibleTabs,
  visibleVistas,
  type EstoqueTab,
} from '@/lib/estoqueTabs';

// Tudo fora da vista aberta entra sob demanda: abrir o Estoque no iPhone não
// baixa gráficos (recharts), histórico, ABC nem a planilha de contagem.
const StockBalancesByFamily = lazy(() => import('@/components/inventory/StockBalancesByFamily'));
const ZeradosPanel = lazy(() => import('@/components/inventory/ZeradosPanel'));
const ReservasEstoquePanel = lazy(() => import('@/components/inventory/ReservasEstoquePanel'));
const GroupOrganizationPanel = lazy(() => import('@/components/groups/GroupOrganizationPanel'));
const StrapTypeClassificationPanel = lazy(() => import('@/components/groups/StrapTypeClassificationPanel'));
const EntradaNfPage = lazy(() => import('./EntradaNfPage'));
const StockMovePanel = lazy(() => import('@/components/inventory/StockMovePanel'));
const StockAdjustmentPage = lazy(() => import('./StockAdjustmentPage'));
const ContagensTab = lazy(() => import('./InventarioABC').then((m) => ({ default: m.ContagensTab })));
const AbcTab = lazy(() => import('./InventarioABC').then((m) => ({ default: m.AbcTab })));
const QualidadeRetencao = lazy(() => import('./EstoqueQualidade').then((m) => ({ default: m.QualidadeRetencao })));
const RecallTab = lazy(() => import('./EstoqueQualidade').then((m) => ({ default: m.RecallTab })));
const StockHistory = lazy(() => import('./StockHistory'));
const ReportTab = lazy(() =>
  import('@/components/inventory/tabs/ReportTab').then((m) => ({ default: m.ReportTab })),
);
const OndeEUsado = lazy(() => import('./OndeEUsado'));
const UnitConversionAuditTab = lazy(() =>
  import('@/components/inventory/tabs/UnitConversionAuditTab').then((m) => ({
    default: m.UnitConversionAuditTab,
  })),
);
const AuditLogTab = lazy(() => import('@/components/inventory/tabs/AuditLogTab'));

function TabFallback() {
  return (
    <div className="flex justify-center py-12">
      <CircleNotch className="h-6 w-6 animate-spin text-muted-foreground" />
    </div>
  );
}

// Categorias de material para filtro inline (chips) — vista "Cadastro de materiais".
// 'Solado' REMOVIDO em 18/05/2026 — gestão de solados vive em /solados (SolesHub).
const MATERIAL_CATEGORIES = [
  { value: 'all',       label: 'Todos' },
  { value: 'Cabedal',   label: 'Cabedal' },
  { value: 'Forração da Palmilha', label: 'Forração' },
  { value: 'Palmilha',  label: 'Palmilha' },
  { value: 'Material Base', label: 'Material Base' },
  { value: 'Cola / Químico', label: 'Químicos' },
  { value: 'Componente',label: 'Componentes' },
];

const TAB_ICONS: Record<EstoqueTab, typeof Package> = {
  saldo: Package,
  entrada: ArrowLineDown,
  contagem: ClipboardText,
  ajuste: Scales,
  historico: ClockCounterClockwise,
  analises: ChartBar,
};

/** Parâmetros que pertencem a uma vista e não devem vazar para outra. */
const VISTA_PARAMS = ['filter', 'search', 'sortKey', 'sortDir', 'pagina', 'threshold', 'autoRefresh', 'refreshSeconds', 'q', 'criar'];

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-sm transition-colors',
        active
          ? 'bg-foreground font-medium text-background'
          : 'border border-border bg-background text-muted-foreground hover:border-foreground/40 hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}

/**
 * Estoque — menu único (pedido do Leonardo em 05/12/2026, mesmo molde das
 * Ordens de compra #861). Abas pelo que a pessoa vai fazer:
 *
 *   Saldo · Entrada · Contagem · Ajuste · Histórico · Análises
 *
 * No iPhone (< 768 px) só aparece o operacional: Saldo, Entrada, Contagem e
 * Ajuste. Histórico e Análises (valor, curva ABC, gráficos, unidades, log)
 * ficam no iPad e no computador. As telas antigas (Grupos, Reservas,
 * Inventário ABC, Qualidade, Ajuste de estoque) viraram vistas e as rotas
 * antigas redirecionam mantendo os filtros (ver `@/lib/estoqueTabs`).
 */
export default function Index() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const isAdmin = useIsAdmin();
  const phone = !useMinWidth(768);
  const requestedTab = searchParams.get('tab');
  const requestedVista = searchParams.get('vista');

  // Tabs que viraram outros hubs (bookmarks antigos).
  useEffect(() => {
    if (requestedTab === 'solados') {
      navigate('/solados', { replace: true });
    } else if (requestedTab === 'strap-stock') {
      navigate('/tiras-artesanais?tab=historico-estoque', { replace: true });
    }
  }, [requestedTab, navigate]);

  const ctx = { phone, admin: isAdmin };
  const { tab, vista, blockedOnPhone } = resolveEstoque(requestedTab, requestedVista, ctx);

  // `?tab=` antigo (materials, alerts, conversion…) vira URL nova uma vez, sem
  // perder os outros parâmetros. A checagem usa o perfil "computador/admin"
  // para não reescrever o link só porque a vista não aparece no iPhone.
  useEffect(() => {
    if (requestedTab === 'solados' || requestedTab === 'strap-stock') return;
    const full = resolveEstoque(requestedTab, requestedVista, { phone: false, admin: true });
    if (full.canonical) return;
    setSearchParams((prev) => {
      const p = new URLSearchParams(prev);
      p.set('tab', full.tab);
      p.set('vista', full.vista);
      return p;
    }, { replace: true });
  }, [requestedTab, requestedVista, setSearchParams]);

  const go = (nextTab: EstoqueTab, nextVista?: string) => {
    setSearchParams((prev) => {
      const p = new URLSearchParams(prev);
      VISTA_PARAMS.forEach((k) => p.delete(k));
      p.set('tab', nextTab);
      if (nextVista) p.set('vista', nextVista);
      else p.delete('vista');
      return p;
    });
  };

  // Filtro de categoria (vista Cadastro). `?tab=componentes` já abre em Componentes.
  const [materialCategory, setMaterialCategory] = useState<string>('all');
  const semeouCategoria = useRef(false);
  useEffect(() => {
    if (semeouCategoria.current) return;
    semeouCategoria.current = true;
    if (requestedTab === 'componentes') setMaterialCategory('Componente');
  }, [requestedTab]);

  const tabs = visibleTabs(ctx);
  const vistas = visibleVistas(tab, ctx);
  const def = estoqueTabDef(tab);

  const vistaChips = vistas.length > 1 && !blockedOnPhone && (
    <div className={cn('flex gap-2', phone ? '-mx-1 overflow-x-auto px-1 pb-1' : 'flex-wrap')} role="group" aria-label={`Vistas de ${def.label}`}>
      {vistas.map((v) => (
        <Chip key={v.value} active={vista === v.value} onClick={() => go(tab, v.value)}>
          {v.label}
        </Chip>
      ))}
    </div>
  );

  return (
    <div className="space-y-5 editorial-stagger">
      <EditorialPageHeader
        sectionLabel="Materiais"
        title="Estoque"
        description={phone
          ? 'Consultar saldo, dar entrada, contar e ajustar.'
          : 'Saldo, entrada, contagem, ajuste, histórico e análises num lugar só.'}
      />

      <Tabs value={tab} onValueChange={(v) => go(v as EstoqueTab)} className="space-y-4">
        {phone ? (
          // iPhone: quatro botões do mesmo tamanho, sempre visíveis (sem rolar).
          <div className="grid grid-cols-4 gap-1 rounded-md border border-border bg-muted/30 p-1" role="tablist" aria-label="Seções do estoque">
            {tabs.map((t) => {
              const Icon = TAB_ICONS[t.value];
              const active = t.value === tab && !blockedOnPhone;
              return (
                <button
                  key={t.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => go(t.value)}
                  className={cn(
                    'flex min-h-[56px] flex-col items-center justify-center gap-1 rounded px-1 text-xs',
                    active ? 'bg-background font-semibold text-foreground shadow-sm' : 'text-muted-foreground',
                  )}
                >
                  <Icon className="h-5 w-5" weight={active ? 'fill' : 'regular'} />
                  {t.label}
                </button>
              );
            })}
          </div>
        ) : (
          <HubTabsList
            ariaLabel="Seções do estoque"
            tabs={ESTOQUE_TAB_DEFS.map((t) => ({ value: t.value, label: t.label, icon: TAB_ICONS[t.value] }))}
          />
        )}

        {!phone && <p className="-mt-1 text-sm text-muted-foreground">{def.hint}.</p>}

        {blockedOnPhone ? (
          <div className="flex flex-col items-center gap-3 rounded-md border border-border bg-card px-4 py-10 text-center">
            <DeviceTablet className="h-8 w-8 text-muted-foreground" />
            <p className="max-w-xs text-sm">
              {def.label} fica no iPad e no computador. No iPhone o estoque mostra só o dia a dia: saldo, entrada, contagem e ajuste.
            </p>
            <Button variant="outline" onClick={() => go('saldo')}>Ver saldo</Button>
          </div>
        ) : (
          <>
            {/* ── Saldo: consultar ── */}
            <TabsContent value="saldo" className="mt-0 space-y-4">
              {vistaChips}
              <Suspense fallback={<TabFallback />}>
                {vista === 'familia' && <StockBalancesByFamily compact={phone} />}
                {vista === 'zerados' && <ZeradosPanel compact={phone} />}
                {vista === 'reservas' && <ReservasEstoquePanel />}
                {vista === 'organizar' && (
                  <div className="space-y-5">
                    <StrapTypeClassificationPanel />
                    <GroupOrganizationPanel permPath="/estoque" />
                  </div>
                )}
                {vista === 'lista' && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-2">
                      {MATERIAL_CATEGORIES.map((cat) => (
                        <Chip key={cat.value} active={materialCategory === cat.value} onClick={() => setMaterialCategory(cat.value)}>
                          {cat.label}
                        </Chip>
                      ))}
                    </div>
                    {materialCategory !== 'all' ? (
                      <MaterialsTab defaultGroupName={materialCategory} title={
                        MATERIAL_CATEGORIES.find(c => c.value === materialCategory)?.label ?? materialCategory
                      } />
                    ) : (
                      <MaterialsTab />
                    )}
                  </div>
                )}
              </Suspense>
            </TabsContent>

            {/* ── Entrada: nota fiscal ou avulsa ── */}
            <TabsContent value="entrada" className="mt-0 space-y-4">
              {vistaChips}
              <Suspense fallback={<TabFallback />}>
                {vista === 'nf' && <EntradaNfPage embedded />}
                {vista === 'avulsa' && (
                  <StockMovePanel
                    kinds={['entrada']}
                    title="Entrada sem nota"
                    hint="Sobra que voltou, devolução, amostra recebida. Para compra com nota, use Nota fiscal (XML)."
                  />
                )}
              </Suspense>
            </TabsContent>

            {/* ── Contagem: contar um material ou cíclica ── */}
            <TabsContent value="contagem" className="mt-0 space-y-4">
              {vistaChips}
              <Suspense fallback={<TabFallback />}>
                {vista === 'material' && (
                  <StockMovePanel
                    kinds={['ajuste']}
                    title="Contar um material"
                    hint="Ache o material e digite quanto tem na prateleira. O sistema lança a diferença como ajuste."
                    planilhaHref="/estoque?tab=ajuste&vista=planilha"
                  />
                )}
                {vista === 'ciclica' && <ContagensTab />}
              </Suspense>
            </TabsContent>

            {/* ── Ajuste: planilha (iPad/computador), saída, perda, bloqueio ── */}
            <TabsContent value="ajuste" className="mt-0 space-y-4">
              {vistaChips}
              <Suspense fallback={<TabFallback />}>
                {vista === 'planilha' && (
                  <div className="space-y-3">
                    <p className="text-sm text-muted-foreground">
                      Baixe a planilha, conte, importe, confira a prévia e salve. Cada linha vira movimento com motivo e responsável.
                    </p>
                    <StockAdjustmentPage embedded />
                  </div>
                )}
                {vista === 'material' && (
                  <StockMovePanel
                    kinds={['saida', 'ajuste']}
                    title="Movimentar estoque"
                    hint="Busque o material, informe a quantidade e grave. Pode juntar vários no mesmo lançamento."
                    planilhaHref="/estoque?tab=ajuste&vista=planilha"
                  />
                )}
                {vista === 'qualidade' && <QualidadeRetencao />}
                {vista === 'recall' && <RecallTab />}
              </Suspense>
            </TabsContent>

            {/* ── Histórico (iPad e computador) ── */}
            <TabsContent value="historico" className="mt-0">
              <Suspense fallback={<TabFallback />}>
                <StockHistory hideHeader />
              </Suspense>
            </TabsContent>

            {/* ── Análises (iPad e computador) ── */}
            <TabsContent value="analises" className="mt-0 space-y-4">
              {vistaChips}
              <Suspense fallback={<TabFallback />}>
                {vista === 'valor' && <ReportTab />}
                {vista === 'abc' && <AbcTab />}
                {vista === 'unidades' && <UnitConversionAuditTab />}
                {vista === 'log' && isAdmin && <AuditLogTab />}
                {vista === 'onde-e-usado' && <OndeEUsado />}
              </Suspense>
            </TabsContent>
          </>
        )}
      </Tabs>
    </div>
  );
}
