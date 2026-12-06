
import { useMemo, useState } from 'react';
import { ZoomableImage } from '@/components/ui/image-lightbox';
import { useNavigate } from 'react-router-dom';
import { usePersistedState } from '@/hooks/usePersistedState';
import { Printer, Funnel as Filter, CheckCircle as CheckCircle2, CaretDown as ChevronDown, CaretRight as ChevronRight, Storefront as Store, Buildings as Building2, Stack as Layers, Scissors, DotsThreeVertical, LinkSimple, Clock, ArrowsClockwise, MagnifyingGlass, Warning as AlertTriangle, CircleNotch as Loader2 } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuLabel } from '@/components/ui/dropdown-menu';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Panel } from '@/components/ui/panel';
import { StatCard, StatGrid } from '@/components/ui/stat-card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { SectorStageActions } from '@/components/production/SectorStageActions';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useQueryClient } from '@tanstack/react-query';
import { useOrders } from '@/hooks/useOrders';
import { useTechnicalSheets } from '@/hooks/useTechnicalSheets';
import { useAllOrderStages, useRealtimeOrderStages } from '@/hooks/useOrderStages';
import { sameStage } from '@/lib/production/stageFlow';
import { useSaleOrders } from '@/hooks/useSaleOrders';
import { useClients, useEconomicGroups } from '@/hooks/useClients';
import { useProductionTransitions } from '@/hooks/useProductionTransitions';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { printHtml, openPrintWindow, writePrintWindow } from '@/lib/printOrder';
import { getClientLogoUrl } from '@/lib/getClientLogo';
import { useOrderStraps } from '@/hooks/useOrderStraps';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { OrderMultiSelectToolbar } from '@/components/orders/OrderMultiSelectToolbar';
import { useMarqueeSelection } from '@/hooks/useMarqueeSelection';
import { MarqueeOverlay } from '@/components/ui/bulk-actions-bar';
import {
  findIdsMatchingOrderCodes,
  matchesOrderSearch,
  parseOrderCodeList,
} from '@/lib/orderCodeSearch';
import { matchesDeliveryWeek } from '@/lib/deliveryWeekOptions';
import { confirmIfHiddenSelection } from '@/lib/confirmHiddenSelection';
import { TableSkeleton } from '@/components/layout/PageSkeleton';
import { resolveFicha } from '@/components/production/worksheet/fichaSize';
import { RefChip } from '@/components/ui/ref-chip';
import { safeUrlAttr } from '@/lib/htmlUtils';
import { scaleGradeWithLargestRemainder } from '@/lib/scaleGrade';

const SIZES = ['17','18','19','20','21','22','23','24','25','26','27','28','29','30','31','32','33','34','35','36','37','38','39','40','41','42','43','44','45'];

const SECTOR_NAME = 'Corte Forração';
const SECTOR_EMOJI = '🧵';

export default function Costura() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: orders = [], isLoading: ordersLoading, isError: ordersError, refetch: refetchOrders, isFetching: ordersFetching } = useOrders();
  const { data: references = [] } = useTechnicalSheets();
  const orderIds = useMemo(() => orders.map(o => o.id), [orders]);
  const { data: allStages = [] } = useAllOrderStages(orderIds.length > 0 ? orderIds : undefined);
  // Realtime: OP liberada/apontada em outro terminal reflete aqui em ~1s.
  useRealtimeOrderStages();
  const { data: saleOrders = [] } = useSaleOrders();
  const { data: clients = [] } = useClients();
  const { data: economicGroups = [] } = useEconomicGroups();
  const { getStrapsLabel } = useOrderStraps();
  const [filterStatus, setFilterStatus] = usePersistedState<string>('costura-filterStatus', 'active');
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [finalizingOrders, setFinalizingOrders] = useState(false);
  const { finalizeSectorTask } = useProductionTransitions();

  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [collapsedSaleOrders, setCollapsedSaleOrders] = useState<Set<string>>(new Set());
  // Busca NÃO persiste: reseta ao sair e voltar pra tela (useState remonta limpo).
  const [searchQuery, setSearchQuery] = useState('');
  const [clientFilter, setClientFilter] = useState('all');
  const [weekFilter, setWeekFilter] = useState('all');

  const toggleCollapse = (key: string, setter: React.Dispatch<React.SetStateAction<Set<string>>>) => {
    setter(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // OPs do setor (status + estágio), ANTES da busca — base do contador "N de M".
  const sectorOrders = useMemo(() => {
    return orders.filter(order => {
      const status = (order.status || '').toLowerCase().normalize('NFC');
      if (filterStatus === 'active' && status !== 'em produção') return false;

      const stages = allStages.filter(s => s.order_id === order.id);
      const stage = stages.find(s => sameStage(s.stage_name, SECTOR_NAME));
      if (!stage) return filterStatus === 'all';
      if (filterStatus === 'active' && stage.status !== 'pendente' && stage.status !== 'em_andamento') return false;

      return true;
    });
  }, [orders, allStages, filterStatus]);

  const costuraOrders = useMemo(() => {
    const filtered = sectorOrders.filter(order => {
      const so = saleOrders.find((s: any) => s.id === order.sale_order_id);
      if (clientFilter !== 'all' && (so?.client_name || '').trim() !== clientFilter) return false;
      if (weekFilter !== 'all' && !matchesDeliveryWeek(so?.delivery_deadline || (order as any).planned_delivery, weekFilter)) {
        return false;
      }
      if (!searchQuery.trim()) return true;
      const ref = (references as any[]).find(t => t.id === (order as any).reference_id);
      return matchesOrderSearch(searchQuery, {
        orderNumber: order.order_number,
        saleOrderNumber: so?.order_number,
        clientName: so?.client_name,
        clientOrderNumber: so?.client_order_number,
        referenceName: ref?.name,
        referenceCode: ref?.code,
        color: order.color,
      });
    });
    return filtered.sort((a, b) => {
      const dl = (o: any) => saleOrders?.find((s: any) => s.id === o.sale_order_id)?.delivery_deadline || '';
      const da = dl(a), db = dl(b);
      if (da !== db) { if (!da) return 1; if (!db) return -1; return da.localeCompare(db); }
      const sa = String(a.sale_order_id || ''), sb = String(b.sale_order_id || '');
      if (sa !== sb) return sa.localeCompare(sb);
      const pa = (a as any).planned_delivery || '', pb = (b as any).planned_delivery || '';
      if (!pa && !pb) return 0;
      if (!pa) return 1;
      if (!pb) return -1;
      return pa.localeCompare(pb);
    });
  }, [sectorOrders, searchQuery, clientFilter, weekFilter, saleOrders, references]);

  const sel = useMarqueeSelection(costuraOrders, (o) => o.id);

  const clientOptions = useMemo(() => {
    const set = new Set<string>();
    for (const order of sectorOrders) {
      const so = saleOrders.find((s: any) => s.id === order.sale_order_id);
      const name = (so?.client_name || '').trim();
      if (name) set.add(name);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [sectorOrders, saleOrders]);

  const pastedCodes = useMemo(() => parseOrderCodeList(searchQuery), [searchQuery]);
  const matchedCodeIds = useMemo(
    () => findIdsMatchingOrderCodes(sectorOrders, pastedCodes, (o) => {
      const so = saleOrders.find((s: any) => s.id === o.sale_order_id);
      return { id: o.id, orderNumber: o.order_number, saleOrderNumber: so?.order_number };
    }),
    [sectorOrders, pastedCodes, saleOrders],
  );

  const allVisibleSelected =
    costuraOrders.length > 0 && costuraOrders.every((o) => sel.isSelected(o.id));

  const toggleVisible = () => {
    if (allVisibleSelected) sel.deselectVisible();
    else sel.selectAll();
  };

  const confirmSelection = (actionLabel: string) =>
    confirmIfHiddenSelection({
      totalSelected: sel.count,
      hiddenSelectedCount: sel.hiddenSelectedCount,
      entityLabel: 'OP',
      actionLabel,
    });

  const handleFinishSelectedOrders = async () => {
    if (sel.count === 0) return;
    if (!confirmSelection('Finalizar')) return;
    setFinalizingOrders(true);
    try {
      const orderIds = Array.from(sel.selectedIds);
      const settled = await Promise.allSettled(
        orderIds.map(orderId => finalizeSectorTask(orderId, SECTOR_NAME))
      );
      const successCount = settled.filter(
        s => s.status === 'fulfilled' && (s.value as any)?.success
      ).length;
      const failedCount = orderIds.length - successCount;
      if (successCount > 0) {
        if (failedCount === 0) toast.success(`${SECTOR_NAME} finalizado para ${successCount} OP(s)!`);
        else toast.warning(`${SECTOR_NAME} finalizado para ${successCount} OP(s); ${failedCount} falhou(aram).`);
        sel.clear();
        queryClient.invalidateQueries({ queryKey: ['order_stages'] });
        queryClient.invalidateQueries({ queryKey: ['orders'] });
      } else if (failedCount > 0) {
        toast.error(`Falha ao finalizar ${failedCount} OP(s).`);
      }
    } catch (err: any) {
      toast.error(`Erro ao finalizar: ${err.message}`);
    } finally {
      setFinalizingOrders(false);
    }
  };

  const getDeliveryInfo = (order: any) => {
    const so = saleOrders.find((s: any) => s.id === order.sale_order_id);
    const deadline = so?.delivery_deadline;
    if (!deadline) return { deadline: null, isAdiantado: false };
    const deadlineDate = new Date(deadline);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diffDays = Math.ceil((deadlineDate.getTime() - today.getTime()) / 86400000);
    return { deadline, isAdiantado: diffDays > 7, deadlineFormatted: new Date(deadline).toLocaleDateString('pt-BR') };
  };

  // Group by sale order → economic group
  const groupedBySaleOrder = useMemo(() => {
    const map = new Map<string, { so: any; orders: typeof costuraOrders; client: any; economicGroup: any }>();
    for (const order of costuraOrders) {
      const soId = order.sale_order_id || '__orphan__';
      if (!map.has(soId)) {
        const so = saleOrders.find((s: any) => s.id === soId);
        const client = clients.find((c: any) => c.id === so?.client_id);
        const economicGroup = client?.economic_group_id
          ? economicGroups.find((eg: any) => eg.id === client.economic_group_id)
          : null;
        map.set(soId, { so, orders: [], client, economicGroup });
      }
      map.get(soId)!.orders.push(order);
    }
    return Array.from(map.entries()).sort(([, a], [, b]) => {
      const nameA = a.economicGroup?.name || a.client?.razao_social || '';
      const nameB = b.economicGroup?.name || b.client?.razao_social || '';
      return nameA.localeCompare(nameB, 'pt-BR');
    });
  }, [costuraOrders, saleOrders, clients, economicGroups]);

  // Group by economic group
  const groupedByEconomicGroup = useMemo(() => {
    const map = new Map<string, { name: string; entries: typeof groupedBySaleOrder }>();
    for (const entry of groupedBySaleOrder) {
      const egName = entry[1].economicGroup?.name || entry[1].client?.razao_social || 'Sem Grupo';
      if (!map.has(egName)) map.set(egName, { name: egName, entries: [] });
      map.get(egName)!.entries.push(entry);
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [groupedBySaleOrder]);

  const handlePrintOrder = async (order: any) => {
    const ref = references.find(r => r.id === order.reference_id);
    const grade = order.grade as Record<string, number> | null;
    const activeSizes = SIZES.filter(s => grade && Number(grade[s]) > 0);
    const gradeSum = grade ? Object.values(grade).reduce((s, v) => s + Number(v), 0) : 0;
    const totalPairs = order.quantity || gradeSum || 0;
    // 7º passe (2026-06-12): pares/ficha = CORRUGADO físico (12/15/18)
    // derivado pelo resolveFicha — `grade` pode ser curva-base OU grade
    // total do pedido (antes mostrava "120 pares/ficha" · 1 ficha).
    const fichaRes = resolveFicha(totalPairs, grade || {});
    const pairsPerFicha = fichaRes.corrugado;
    const totalFichas = Math.max(1, fichaRes.fichas);

    let imageUrl = '';
    if (ref) {
      const images = ref.images as string[] | null;
      if (images && images.length > 0) imageUrl = images[0];
      else if (ref.image_url) imageUrl = ref.image_url;
    }

    const silkLogoUrl = await getClientLogoUrl(order);

    const imageHtml = imageUrl
      ? `<img src="${safeUrlAttr(imageUrl)}" style="width:200px;height:200px;object-fit:contain;border:1px solid #ddd;border-radius:6px;" />`
      : `<div style="width:200px;height:200px;background:#f0f0f0;border:1px solid #ddd;border-radius:6px;display:flex;align-items:center;justify-content:center;color:#999;font-size:10px;">Sem foto</div>`;

    const silkHtml = silkLogoUrl
      ? `<img src="${safeUrlAttr(silkLogoUrl)}" style="width:100px;height:100px;object-fit:contain;" />`
      : '';

    const showScaledRow = totalPairs !== gradeSum;
    const scaledGrade = (grade && showScaledRow && gradeSum > 0)
      ? scaleGradeWithLargestRemainder(grade, totalPairs / gradeSum, totalPairs)
      : {};
    let gradeHtml = '';
    if (grade && activeSizes.length > 0) {
      gradeHtml = `<table style="border-collapse:collapse;margin-top:8px;width:100%;">
        <tr style="background:#1a1a1a;color:#fff;">
          <th style="border:1px solid #555;padding:3px 6px;font-size:9px;text-align:center;">Nº</th>
          ${activeSizes.map(s => `<th style="border:1px solid #555;padding:3px 8px;font-size:11px;text-align:center;">${s}</th>`).join('')}
          <th style="border:1px solid #555;padding:3px 8px;font-size:11px;text-align:center;background:#333;">TOTAL</th>
        </tr>
        <tr style="background:#f9f9f0;">
          <td style="border:1px solid #999;padding:3px 6px;font-size:8px;font-weight:700;text-align:center;color:#666;">Grade (${gradeSum}p)</td>
          ${activeSizes.map(s => `<td style="border:1px solid #999;padding:3px 8px;font-size:12px;text-align:center;font-family:monospace;font-weight:700;">${Number(grade[s]) || 0}</td>`).join('')}
          <td style="border:1px solid #999;padding:3px 8px;font-size:12px;text-align:center;font-family:monospace;font-weight:700;background:#f0f0e8;">${gradeSum}</td>
        </tr>
        ${showScaledRow ? `<tr>
          <td style="border:1px solid #999;padding:3px 6px;font-size:8px;font-weight:700;text-align:center;color:#333;background:#e8e8d8;">Total (${totalPairs}p)</td>
          ${activeSizes.map(s => {
            return `<td style="border:1px solid #999;padding:4px 8px;font-size:14px;text-align:center;font-family:monospace;font-weight:900;">${scaledGrade[s] || 0}</td>`;
          }).join('')}
          <td style="border:1px solid #999;padding:4px 8px;font-size:16px;text-align:center;font-family:monospace;font-weight:900;background:#f0f0e8;">${totalPairs}</td>
        </tr>` : ''}
      </table>`;
    }

    const squaresHtml = Array.from({ length: totalFichas }, (_, i) =>
      `<div style="width:44px;height:44px;border:2px solid #333;border-radius:3px;display:inline-flex;align-items:center;justify-content:center;font-size:14px;color:#cc0000;margin:2px;font-weight:700;font-family:'Fira Code',monospace;">${i + 1}</div>`
    ).join('');

    const html = `
      <div style="display:flex;gap:16px;align-items:flex-start;margin-bottom:16px;">
        ${imageHtml}
        <div style="flex:1;">
          <h1 style="font-size:16px;margin-bottom:2px;">${SECTOR_EMOJI} Ficha de ${SECTOR_NAME}</h1>
          <p style="font-size:12px;margin-bottom:8px;"><strong>OP:</strong> ${order.order_number}</p>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:2px 16px;font-size:11px;">
            <div><strong>Referência:</strong> ${ref?.code || ''} — ${ref?.name || ''}</div>
            <div><strong>Cor:</strong> ${order.color || '—'}</div>
            <div><strong>Quantidade:</strong> ${totalPairs} pares</div>
            <div><strong>Status:</strong> ${order.status}</div>
          </div>
          ${gradeHtml}
        </div>
        <div style="text-align:center;">
          <p style="font-size:8px;color:#999;margin-bottom:2px;">SILK</p>
          ${silkHtml}
        </div>
      </div>
      <h2 style="font-size:13px;margin:16px 0 8px;border-bottom:1px solid #ccc;padding-bottom:3px;">
        Controle de ${SECTOR_NAME} — ${totalFichas} fichas (${totalPairs} pares | ${pairsPerFicha} pares/ficha)
      </h2>
      <p style="font-size:9px;color:#666;margin-bottom:8px;">Marque cada quadrado conforme concluir a ficha de ${pairsPerFicha} pares.</p>
      <div style="display:flex;flex-wrap:wrap;gap:0;">
        ${squaresHtml}
      </div>
    `;

    printHtml(`${SECTOR_NAME} - ${order.order_number}`, html);
  };

  // Estado de carga/erro ANTES do EmptyState: sem isto, o "nenhuma OP pendente"
  // mentia durante a carga e virava permanente no erro (auditoria 2026-08-01).
  if (ordersLoading) {
    return (
      <div className="space-y-5 page-enter">
        <EditorialPageHeader
          sectionLabel="PRODUÇÃO · CORTE FORRAÇÃO"
          title={`Setor de ${SECTOR_NAME}`}
          description="Fichas de controle com checklist de pares para corte de forração"
        />
        <TableSkeleton rows={8} />
      </div>
    );
  }

  if (ordersError) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-3 text-center">
        <AlertTriangle className="h-10 w-10 text-destructive" />
        <p className="font-semibold text-foreground">Falha ao carregar as OPs do setor</p>
        <p className="text-sm text-muted-foreground">Pode ser uma instabilidade momentânea de conexão. Tente novamente sem recarregar a página.</p>
        <Button onClick={() => refetchOrders()} disabled={ordersFetching} className="mt-1 gap-1.5">
          {ordersFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {ordersFetching ? 'Carregando…' : 'Tentar novamente'}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-5 page-enter">
      <EditorialPageHeader
        sectionLabel="PRODUÇÃO · CORTE FORRAÇÃO"
        title={`Setor de ${SECTOR_NAME}`}
        description="Fichas de controle com checklist de pares para corte de forração"
        actions={<>
          {sel.count > 0 && (
            <Button
              size="sm"
              className="bg-success hover:bg-success/90 text-success-foreground gap-2 shadow-sm"
              disabled={finalizingOrders}
              onClick={handleFinishSelectedOrders}
            >
              <CheckCircle2 className="h-4 w-4" />
              Finalizar {SECTOR_NAME} ({sel.count}{sel.hiddenSelectedCount > 0 ? ` · ${sel.hiddenSelectedCount} fora do filtro` : ''})
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" className="gap-1">
                <DotsThreeVertical className="h-4 w-4" /> Ações
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              {sel.count > 0 && (
                <DropdownMenuItem onClick={() => {
                  if (!confirmSelection('Agrupar')) return;
                    const ids = Array.from(sel.selectedIds).join(',');
                  navigate(`/orders/grouped-summary?sector=corte_forracao&ids=${ids}`);
                }}>
                  <Layers className="h-3.5 w-3.5 mr-2" /> Agrupar ({sel.count})
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </>}
      />

      <OrderMultiSelectToolbar
        search={searchQuery}
        onSearchChange={setSearchQuery}
        resultCount={costuraOrders.length}
        totalCount={sectorOrders.length}
        clientOptions={clientOptions}
        clientFilter={clientFilter}
        onClientFilterChange={setClientFilter}
        weekFilter={weekFilter}
        onWeekFilterChange={setWeekFilter}
        allVisibleSelected={allVisibleSelected}
        visibleCount={costuraOrders.length}
        onToggleVisible={toggleVisible}
        matchedCodeCount={matchedCodeIds.length}
        onSelectMatched={() => sel.selectMatchingIds(matchedCodeIds)}
        extraFilters={
          <Select value={filterStatus} onValueChange={setFilterStatus}>
            <SelectTrigger className="h-9 w-[140px] text-xs">
              <Filter className="h-3.5 w-3.5 mr-1" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="active">Ativas</SelectItem>
              <SelectItem value="all">Todas</SelectItem>
            </SelectContent>
          </Select>
        }
      />

      <StatGrid>
        <StatCard
          label={`OPs em ${SECTOR_NAME}`}
          value={costuraOrders.length.toLocaleString('pt-BR')}
          hint="na fila do setor"
        />
        <StatCard
          label="Total de pares"
          value={costuraOrders.reduce((s, o) => s + (o.quantity || 0), 0).toLocaleString('pt-BR')}
          hint="somatório das OPs"
        />
        <StatCard
          label="Selecionadas"
          value={sel.count.toLocaleString('pt-BR')}
          hint={sel.hiddenSelectedCount > 0 ? `${sel.hiddenSelectedCount} fora do filtro` : 'para finalizar / agrupar'}
          tone={sel.count > 0 ? 'primary' : 'default'}
        />
      </StatGrid>

      <div
        ref={sel.containerRef}
        data-marquee-container
        onMouseDown={sel.onContainerMouseDown}
        className="relative space-y-3"
      >
      {groupedByEconomicGroup.map((eg) => {
        const isGroupCollapsed = collapsedGroups.has(eg.name);
        const groupTotalPairs = eg.entries.reduce((s, [, g]) => s + g.orders.reduce((s2, o) => s2 + (o.quantity || 0), 0), 0);
        const groupTotalOps = eg.entries.reduce((s, [, g]) => s + g.orders.length, 0);

        return (
          <div key={eg.name} className="space-y-2">
            <button
              onClick={() => toggleCollapse(eg.name, setCollapsedGroups)}
              className="flex items-center gap-2 w-full text-left py-1.5 px-2 rounded-lg hover:bg-muted/50 transition-colors"
            >
              {isGroupCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              <Building2 className="h-4 w-4 text-muted-foreground" />
              <span className="font-semibold text-sm">{eg.name}</span>
              <Badge variant="outline" className="ml-auto text-xs">{groupTotalOps} OPs — {groupTotalPairs} pares</Badge>
            </button>

            {!isGroupCollapsed && eg.entries.map(([soId, group]) => {
              const isSoCollapsed = collapsedSaleOrders.has(soId);
              const soTotalPairs = group.orders.reduce((s, o) => s + (o.quantity || 0), 0);
              const pvLabel = group.so?.order_number || 'Sem PV';
              const clientLabel = group.client?.razao_social || '';

              return (
                <div key={soId} className="ml-4 space-y-1">
                  <button
                    onClick={() => toggleCollapse(soId, setCollapsedSaleOrders)}
                    className="flex items-center gap-2 w-full text-left py-1 px-2 rounded hover:bg-muted/30 transition-colors"
                  >
                    {isSoCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    <Store className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="text-xs font-medium">{pvLabel}</span>
                    {clientLabel && <span className="text-xs text-muted-foreground">— {clientLabel}</span>}
                    <Badge variant="outline" className="ml-auto text-xs">{group.orders.length} OPs — {soTotalPairs} pares</Badge>
                  </button>

                  {!isSoCollapsed && (
                    <div className="ml-4 space-y-1.5">
                      {group.orders.map(order => {
                        const ref = references.find(r => r.id === order.reference_id);
                        const grade = order.grade as Record<string, number> | null;
                        const gradeSum = grade ? Object.values(grade).reduce((s, v) => s + Number(v), 0) : 0;
                        const totalPairs = order.quantity || gradeSum || 0;
                        const stages = allStages.filter(s => s.order_id === order.id);
                        const stage = stages.find(s => sameStage(s.stage_name, SECTOR_NAME));
                        const stageStatus = stage?.status || 'pendente';
                        const strapsLabel = getStrapsLabel(order);
                        const images = ref?.images as string[] | null;
                        const imageUrl = images?.[0] || ref?.image_url || '';

                        return (
                          <Card key={order.id} data-marquee-item data-marquee-id={order.id} className={`border ${stageStatus === 'concluido' ? 'opacity-60 bg-muted/20' : ''}${sel.isSelected(order.id) ? ' ring-2 ring-success' : ''}`}>
                            <CardContent className="p-3">
                              <div className="flex flex-wrap items-center gap-3 lg:flex-nowrap" data-op-card-cabecalho>
                                <Checkbox
                                  className="h-6 w-6 lg:h-4 lg:w-4"
                                  checked={sel.isSelected(order.id)}
                                  onCheckedChange={() => sel.toggle(order.id)}
                                />
                                {imageUrl && (
                                  <ZoomableImage src={imageUrl} alt={ref?.name || ''} className="w-12 h-12 rounded object-contain border" />
                                )}
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-mono text-xs font-bold">{order.order_number}</span>
                                    {ref?.code && <RefChip code={ref.code} />}
                                    <Badge variant="secondary" className="text-xs">{order.color || '—'}</Badge>
                                    {strapsLabel && <Badge variant="outline" className="text-xs gap-1"><LinkSimple className="h-3.5 w-3.5" /> {strapsLabel}</Badge>}
                                  </div>
                                  <div className="text-xs text-muted-foreground mt-0.5">
                                    {ref?.name || ''} — {totalPairs} pares
                                  </div>
                                </div>
                                <div className="flex w-full flex-wrap items-center gap-1.5 lg:w-auto" data-op-card-acoes>
                                  <SectorStageActions stage={stage} orderNumber={order.order_number} />
                                  <Badge
                                    variant={stageStatus === 'concluido' ? 'default' : stageStatus === 'em_andamento' ? 'secondary' : 'outline'}
                                    className="text-xs gap-1"
                                  >
                                    {stageStatus === 'concluido' ? <><CheckCircle2 className="h-3.5 w-3.5" /> Concluído</> : stageStatus === 'em_andamento' ? <><ArrowsClockwise className="h-3.5 w-3.5" /> Em andamento</> : <><Clock className="h-3.5 w-3.5" /> Pendente</>}
                                  </Badge>
                                  <Button variant="ghost" size="icon" className="h-11 w-11 lg:h-7 lg:w-7" onClick={() => handlePrintOrder(order)} aria-label={`Imprimir OP ${order.order_number}`}>
                                    <Printer className="h-3.5 w-3.5" />
                                  </Button>
                                </div>
                              </div>
                            </CardContent>
                          </Card>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
        <MarqueeOverlay rect={sel.marqueeRect} />
      </div>

      {costuraOrders.length === 0 && (
        <Panel flush>
          {searchQuery.trim() ? (
            <EmptyState
              size="sm"
              icon={MagnifyingGlass}
              title={`Nenhum resultado para "${searchQuery}"`}
              action={
                <Button variant="outline" size="sm" onClick={() => setSearchQuery('')}>
                  Limpar busca
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={Scissors}
              title={`Nenhuma OP pendente de ${SECTOR_NAME}`}
              description={`As OPs aparecerão aqui quando tiverem o setor de ${SECTOR_NAME} configurado na ficha técnica.`}
            />
          )}
        </Panel>
      )}
    </div>
  );
}
