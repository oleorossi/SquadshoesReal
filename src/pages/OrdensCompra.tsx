import { lazy, Suspense, useState } from 'react';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { HubTabsList } from '@/components/layout/HubTabs';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { BuscaAvancadaBarra, BuscaAvancadaChips } from '@/components/purchasing/BuscaAvancadaOc';
import { BuscaAvancadaOcProvider } from '@/hooks/useBuscaAvancadaOc';
import { useUrlTabState } from '@/hooks/useUrlTabState';
import { useCan } from '@/hooks/useAccessControl';
import {
  CircleNotch as Loader2,
  ListChecks,
  PaperPlaneTilt,
  Plus,
  Receipt,
  ShoppingCart,
  Stack,
  Warning,
} from '@phosphor-icons/react';
import {
  ORDENS_COMPRA_TABS,
  ORDENS_COMPRA_TAB_ALIASES,
  type OrdensCompraTab,
} from '@/lib/ordensCompraTabs';

const PurchaseOrdersPerPv = lazy(() => import('@/pages/PurchaseOrdersPerPv'));
const CompraPorTipoPanel = lazy(() => import('@/components/purchasing/CompraPorTipoPanel'));
const PurchaseItems = lazy(() => import('@/pages/PurchaseItems'));
const PurchaseOrders = lazy(() => import('@/pages/PurchaseOrders'));
const RelatorioPendenciaMaterial = lazy(() => import('@/pages/RelatorioPendenciaMaterial'));
const PurchaseDispatchQueuePanel = lazy(() => import('@/components/financial/PurchaseDispatchQueuePanel'));
const CreatePurchaseOrderDialog = lazy(() => import('@/components/purchase/CreatePurchaseOrderDialog'));

const TabLoader = () => (
  <div className="flex items-center justify-center py-12">
    <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
  </div>
);

/**
 * Ordens de compra — menu único (auditoria 05/12/2026).
 *
 * Antes eram 7 portas para a mesma OC: Ordens de compra, Compras por Pedido,
 * Itens de compra (DES-68), Relatório de Pendência, Planejamento › Fila de
 * envio / Gerar OC, Aprovação de OCs e Motor › Compras. Agora uma página com
 * abas na URL (?aba=):
 *   · por-pedido — OCs agrupadas por PV (padrão)
 *   · por-tipo   — o que comprar, agrupado pelo tipo do cadastro (só leitura)
 *   · itens      — todas as linhas das OCs em aberto, com filtros e arquivo
 *   · todas      — lista completa, Nova OC, Lançar avulsa, recebimento
 *   · faltas     — material em falta nos PVs aprovados (sem gerar OC: ela
 *                  nasce na aprovação do PV, regra de 29/11)
 *   · envio      — OCs automáticas a enviar (aprovadas e rascunhos)
 * As rotas antigas redirecionam para a aba equivalente (App.tsx).
 */
export default function OrdensCompra() {
  return (
    <BuscaAvancadaOcProvider>
      <OrdensCompraPagina />
    </BuscaAvancadaOcProvider>
  );
}

function OrdensCompraPagina() {
  const { value: aba, setValue: setAba } = useUrlTabState<OrdensCompraTab>({
    values: ORDENS_COMPRA_TABS,
    defaultValue: 'por-pedido',
    param: 'aba',
    aliases: ORDENS_COMPRA_TAB_ALIASES,
    // Filtros de uma aba não vazam para a outra.
    clearOnChange: ['q', 'pv', 'cor', 'fornecedor', 'tipo', 'grupo', 'status', 'agrupar', 'supplier', 'item', 'content', 'origin', 'minValue', 'maxValue', 'from', 'to', 'basis', 'tab', 'open', 'returnTo'],
  });
  const perm = useCan('/purchase-orders/per-pv');
  const [createOpen, setCreateOpen] = useState(false);

  return (
    <div className="w-full space-y-4 page-enter editorial-stagger">
      <EditorialPageHeader
        sectionLabel="COMPRAS · ORDENS"
        title="Ordens de compra"
        description="Tudo de OC num lugar: por pedido, por tipo de item, itens, lista completa, faltas e envio ao fornecedor"
        actions={(
          <>
            <BuscaAvancadaBarra />
            {perm.canCreate && (
              <Button onClick={() => setCreateOpen(true)} className="h-11 gap-2">
                <Plus className="h-4 w-4" /> Nova OC
              </Button>
            )}
          </>
        )}
      />
      <BuscaAvancadaChips />

      <Tabs value={aba} onValueChange={(v) => setAba(v as OrdensCompraTab)} className="space-y-4">
        <HubTabsList
          ariaLabel="Seções de Ordens de compra"
          tabs={[
            { value: 'por-pedido', label: 'Por pedido', icon: ShoppingCart },
            { value: 'por-tipo', label: 'Por tipo', icon: Stack },
            { value: 'itens', label: 'Itens', icon: ListChecks },
            { value: 'todas', label: 'Todas', icon: Receipt },
            { value: 'faltas', label: 'Faltas', icon: Warning },
            { value: 'envio', label: 'Envio', icon: PaperPlaneTilt },
          ]}
        />

        <TabsContent value="por-pedido">
          <Suspense fallback={<TabLoader />}><PurchaseOrdersPerPv embedded /></Suspense>
        </TabsContent>
        <TabsContent value="por-tipo">
          <Suspense fallback={<TabLoader />}><CompraPorTipoPanel /></Suspense>
        </TabsContent>
        <TabsContent value="itens">
          <Suspense fallback={<TabLoader />}><PurchaseItems embedded /></Suspense>
        </TabsContent>
        <TabsContent value="todas">
          <Suspense fallback={<TabLoader />}><PurchaseOrders embedded /></Suspense>
        </TabsContent>
        <TabsContent value="faltas">
          <Suspense fallback={<TabLoader />}><RelatorioPendenciaMaterial embedded /></Suspense>
        </TabsContent>
        <TabsContent value="envio">
          <Suspense fallback={<TabLoader />}><PurchaseDispatchQueuePanel /></Suspense>
        </TabsContent>
      </Tabs>

      {createOpen && (
        <Suspense fallback={null}>
          <CreatePurchaseOrderDialog open={createOpen} onOpenChange={setCreateOpen} />
        </Suspense>
      )}
    </div>
  );
}
