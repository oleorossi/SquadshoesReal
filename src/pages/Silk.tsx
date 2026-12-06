
import { parseDateOnly, formatDateBR } from '@/lib/dateOnly';
import { useMemo, useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { addDays, endOfMonth, startOfWeek, endOfWeek, isWithinInterval, parseISO, startOfMonth } from 'date-fns';
import { usePersistedState } from '@/hooks/usePersistedState';
import { Footprints, Printer, Funnel as Filter, Stack as Layers, ListChecks, CheckCircle as CheckCircle2, CircleNotch as Loader2, DotsThreeVertical, Warning as AlertTriangle, Package } from '@phosphor-icons/react';
import { TableSkeleton } from '@/components/layout/PageSkeleton';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuLabel } from '@/components/ui/dropdown-menu';
import { Panel } from '@/components/ui/panel';
import { StatCard, StatGrid } from '@/components/ui/stat-card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { SectorStageActions } from '@/components/production/SectorStageActions';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useOrders } from '@/hooks/useOrders';
import { useTechnicalSheets } from '@/hooks/useTechnicalSheets';
import { useAllOrderStages, useRealtimeOrderStages } from '@/hooks/useOrderStages';
import { sameStage } from '@/lib/production/stageFlow';
import { useSaleOrders } from '@/hooks/useSaleOrders';
import { printHtml } from '@/lib/printOrder';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from 'sonner';
import { useOrderStraps } from '@/hooks/useOrderStraps';
import { useProductionTransitions } from '@/hooks/useProductionTransitions';
import { supabase } from '@/integrations/supabase/client';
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
import { safeUrlAttr } from '@/lib/htmlUtils';




const SIZES = ['17','18','19','20','21','22','23','24','25','26','27','28','29','30','31','32','33','34','35','36','37','38','39','40','41','42','43','44','45'];
const SECTOR_NAME = 'Silk';
const SECTOR_EMOJI = '🎨';
const DEFAULT_SOLE_COLORS = ['Preto', 'Caramelo'];
type GradeMap = Record<string, number>;

/**
 * Regra de cor do solado:
 * Cor preta do cabedal → solado Preto; todas as demais → Caramelo.
 */
function getSoleColorForSize(orderColor: string | null | undefined): string {
  const c = (orderColor || '').toLowerCase().trim();
  if (c.includes('pret') || c.includes('black') || c === 'pb') return 'Preto';
  return 'Caramelo';
}

function getPositiveGrade(grade: unknown): GradeMap {
  if (!grade || typeof grade !== 'object' || Array.isArray(grade)) return {};

  return Object.fromEntries(
    Object.entries(grade)
      .map(([size, qty]) => [size, Number(qty) || 0] as const)
      .filter(([, qty]) => qty > 0)
  );
}

function getGradeSum(grade: GradeMap): number {
  return Object.values(grade).reduce((sum, qty) => sum + qty, 0);
}

function getGradeForOrder(order: { grade?: unknown; quantity?: number | null }): GradeMap {
  return getPositiveGrade(order.grade);
}

export default function Silk() {
  const navigate = useNavigate();
  const { data: orders = [], refetch: refetchOrders, isFetching: isFetchingOrders, isLoading: isLoadingOrders, isError: isErrorOrders } = useOrders();
  const { data: references = [] } = useTechnicalSheets();
  const orderIds = useMemo(() => orders.map(o => o.id), [orders]);
  const { data: allStages = [] } = useAllOrderStages(orderIds.length > 0 ? orderIds : undefined);
  const { data: saleOrders = [] } = useSaleOrders();
  const { getStrapsLabel } = useOrderStraps();
  useRealtimeOrderStages();

  // Fetch sole reference names from technical_sheet_sole_colors + products
  const referenceIds = useMemo(() => [...new Set(orders.map(o => o.reference_id).filter(Boolean))], [orders]);
   const { data: soleRefMappings = [] } = useQuery({
     queryKey: ['sole_ref_mappings', referenceIds],
     enabled: referenceIds.length > 0,
     queryFn: async () => {
       const { data, error } = await (supabase as any)
         .from('technical_sheet_sole_colors')
         .select('sheet_id, product_color, sole_product_id, products:sole_product_id(name)')
         .in('sheet_id', referenceIds);
       if (error) throw error;
       return (data || []) as Array<{ sheet_id: string; product_color: string; sole_product_id: string | null; products: { name: string } | null }>;
     },
   });
 
   const { data: silkRegistrations = [] } = useQuery({
     queryKey: ['sole_silk_registrations'],
     queryFn: async () => {
       const { data, error } = await supabase.from('sole_silk_registrations').select('*');
       if (error) throw error;
       return data;
     }
   });

  const getSoleReferenceName = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of soleRefMappings) {
      const prodName = m.products?.name;
      if (prodName) {
        map.set(`${m.sheet_id}__${(m.product_color || '').toLowerCase().trim()}`, prodName);
      }
    }
    return (order: { reference_id: string; color?: string | null }) => {
      const key = `${order.reference_id}__${(order.color || '').toLowerCase().trim()}`;
      return map.get(key);
    };
  }, [soleRefMappings]);

  const [filterStatus, setFilterStatus] = usePersistedState<string>('silk-filterStatus', 'active');
  // Busca NÃO persiste: reseta ao sair e voltar pra tela (useState remonta limpo).
  const [searchQuery, setSearchQuery] = useState('');
  const [clientFilter, setClientFilter] = useState('all');
  const [weekFilter, setWeekFilter] = useState('all');
  const [filterPeriod, setFilterPeriod] = usePersistedState<string>('silkFilterPeriod', 'all');
  const [filterCategoria, setFilterCategoria] = usePersistedState<string>('silkFilterCategoria', 'all');
  const [showDetail, setShowDetail] = useState(false);
  const [finalizingOrders, setFinalizingOrders] = useState(false);
  const { finalizeSectorTask } = useProductionTransitions();
  const [soleColorOverrides, setSoleColorOverrides] = useState<Record<string, string>>({});
  const didAutoResetFilters = useRef(false);
  const didForceOrderSync = useRef(false);
  const queryClient = useQueryClient();

  const silkStagesByOrderId = useMemo(() => {
    return new Map(allStages.filter(stage => sameStage(stage.stage_name, SECTOR_NAME)).map(stage => [stage.order_id, stage]));
  }, [allStages]);

  const hasPendingSilkStages = useMemo(() => {
    return allStages.some(stage => sameStage(stage.stage_name, SECTOR_NAME) && (stage.status === 'pendente' || stage.status === 'em_andamento'));
  }, [allStages]);

  const hasProductionOrdersInCache = useMemo(() => {
    return orders.some(order => (order.status || '').toLowerCase() === 'em produção');
  }, [orders]);

  useEffect(() => {
    if (!didForceOrderSync.current && hasPendingSilkStages && !hasProductionOrdersInCache && !isFetchingOrders) {
      didForceOrderSync.current = true;
      void refetchOrders();
    }

    if (hasProductionOrdersInCache) {
      didForceOrderSync.current = false;
    }
  }, [hasPendingSilkStages, hasProductionOrdersInCache, isFetchingOrders, refetchOrders]);

  const getSoleColorForOrder = (orderId: string, orderColor: string | null | undefined) => {
    if (soleColorOverrides[orderId]) return soleColorOverrides[orderId];
    return getSoleColorForSize(orderColor);
  };

  const toggleSoleColor = (orderId: string, currentColor: string) => {
    const currentIdx = DEFAULT_SOLE_COLORS.findIndex(c => c === currentColor);
    const newColor = DEFAULT_SOLE_COLORS[(currentIdx + 1) % DEFAULT_SOLE_COLORS.length];
    setSoleColorOverrides(prev => ({ ...prev, [orderId]: newColor }));
  };

  const baseSolagemOrders = useMemo(() => {
    const filtered = orders.filter(order => {
      const status = (order.status || '').toLowerCase();
      if (status === 'finalizado' || status === 'cancelada') return false;
      if (order.sale_order_id) {
        const so = saleOrders.find((s: any) => s.id === order.sale_order_id);
        if (so && (so.status === 'Faturado' || so.status === 'Finalizado s/ NF' || so.status === 'Cancelado')) return false;
      }
      // Status filter - only filter if "active" is selected
      if (filterStatus === 'active' && status !== 'em produção') return false;

      const silkStage = silkStagesByOrderId.get(order.id);
      if (filterStatus === 'active' && silkStage?.status === 'concluido') return false;
      if (!silkStage) return filterStatus === 'all';
      if (filterStatus === 'all') return true;

      return silkStage.status === 'pendente' || silkStage.status === 'em_andamento';
    });
    return filtered.sort((a, b) => {
      // Prioridade (2026-06-02): terminar o PEDIDO inteiro por PRAZO. Ordena pela
      // entrega do PV (mais urgente primeiro; sem prazo por último), mantém as OPs
      // do mesmo PV juntas, e dentro do PV pela data planejada da OP.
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
  }, [orders, silkStagesByOrderId, filterStatus]);

  const getDeliveryInfo = (order: any) => {
    const so = saleOrders.find((s: any) => s.id === order.sale_order_id);
    const deadline = so?.delivery_deadline;
    if (!deadline) return { deadline: null, isAdiantado: false };
    const deadlineDate = parseDateOnly(deadline);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diffDays = Math.ceil((deadlineDate.getTime() - today.getTime()) / 86400000);
    return { deadline, isAdiantado: diffDays > 7, deadlineFormatted: formatDateBR(deadline) };
  };

  // Orders at Silk stage after UI filters
  const solagemOrders = useMemo(() => {
    const now = new Date();

    return baseSolagemOrders.filter(order => {
      const so = saleOrders.find((s: any) => s.id === order.sale_order_id);
      if (clientFilter !== 'all' && (so?.client_name || '').trim() !== clientFilter) return false;
      if (weekFilter !== 'all' && !matchesDeliveryWeek(so?.delivery_deadline || (order as any).planned_delivery, weekFilter)) {
        return false;
      }

      if (filterPeriod !== 'all') {
        const deliveryStr = (order as any).planned_delivery;
        if (deliveryStr) {
          const delivery = parseISO(deliveryStr);
          if (filterPeriod === 'week') {
            const weekStart = startOfWeek(now, { weekStartsOn: 1 });
            const weekEnd = endOfWeek(now, { weekStartsOn: 1 });
            if (!isWithinInterval(delivery, { start: weekStart, end: weekEnd })) return false;
          } else if (filterPeriod === '15days') {
            if (!isWithinInterval(delivery, { start: now, end: addDays(now, 15) })) return false;
          } else if (filterPeriod === 'month') {
            const monthStart = startOfMonth(now);
            const monthEnd = endOfMonth(now);
            if (!isWithinInterval(delivery, { start: monthStart, end: monthEnd })) return false;
          }
        }
      }

      if (searchQuery.trim()) {
        const ref = (references as any[])?.find((r: any) => r.id === (order as any).reference_id);
        if (!matchesOrderSearch(searchQuery, {
          orderNumber: order.order_number,
          saleOrderNumber: so?.order_number,
          clientName: so?.client_name,
          clientOrderNumber: so?.client_order_number,
          referenceName: ref?.name,
          referenceCode: ref?.code,
          color: order.color,
        })) return false;
      }

      if (filterCategoria !== 'all') {
        const grade = getPositiveGrade(order.grade as Record<string, number> | null);
        const sizes = Object.keys(grade).map(Number).filter(n => !isNaN(n));
        const hasInfantil = sizes.some(s => s < 34);
        const hasAdulto = sizes.some(s => s >= 34);
        if (filterCategoria === 'infantil' && !hasInfantil) return false;
        if (filterCategoria === 'adulto' && !hasAdulto) return false;
      }

      return true;
    });
  }, [baseSolagemOrders, filterPeriod, filterCategoria, searchQuery, clientFilter, weekFilter, saleOrders, references]);

  const sel = useMarqueeSelection(solagemOrders, (o) => o.id);

  const clientOptions = useMemo(() => {
    const set = new Set<string>();
    for (const order of baseSolagemOrders) {
      const so = saleOrders.find((s: any) => s.id === order.sale_order_id);
      const name = (so?.client_name || '').trim();
      if (name) set.add(name);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [baseSolagemOrders, saleOrders]);

  const pastedCodes = useMemo(() => parseOrderCodeList(searchQuery), [searchQuery]);
  const matchedCodeIds = useMemo(
    () => findIdsMatchingOrderCodes(baseSolagemOrders, pastedCodes, (o) => {
      const so = saleOrders.find((s: any) => s.id === o.sale_order_id);
      return { id: o.id, orderNumber: o.order_number, saleOrderNumber: so?.order_number };
    }),
    [baseSolagemOrders, pastedCodes, saleOrders],
  );

  const allVisibleSelected =
    solagemOrders.length > 0 && solagemOrders.every((o) => sel.isSelected(o.id));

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
      const results = (await Promise.all(
        orderIds.map(orderId => finalizeSectorTask(orderId, SECTOR_NAME))
      )) as any[];

      const successCount = results.filter(r => r && r.success).length;

      if (successCount > 0) {
        toast.success(`${SECTOR_NAME} finalizada para ${successCount} OP(s)!`);
        sel.clear();
        queryClient.invalidateQueries({ queryKey: ['order_stages'] });
        queryClient.invalidateQueries({ queryKey: ['orders'] });
      }
    } catch (err: any) {
      toast.error(`Erro ao finalizar: ${err.message}`);
    } finally {
      setFinalizingOrders(false);
    }
  };

  useEffect(() => {
    const hasUserFilters = !!searchQuery.trim() || filterPeriod !== 'all' || filterCategoria !== 'all';
    const hasHiddenOrders = baseSolagemOrders.length > 0 && solagemOrders.length === 0;

    if (!didAutoResetFilters.current && hasUserFilters && hasHiddenOrders) {
      didAutoResetFilters.current = true;
      setSearchQuery('');
      setFilterPeriod('all');
      setFilterCategoria('all');
    }
  }, [baseSolagemOrders.length, solagemOrders.length, searchQuery, filterPeriod, filterCategoria, setSearchQuery, setFilterPeriod, setFilterCategoria]);

   // Aggregate sole demand by color and size
   const soleData = useMemo(() => {
     const map = new Map<string, { color: string; sizes: Record<string, number>; total: number; silk?: any }>();

    for (const order of solagemOrders) {
      const scaledGrade = getGradeForOrder(order);

      for (const [size, qty] of Object.entries(scaledGrade)) {
        const q = Number(qty) || 0;
        if (q <= 0) continue;
        const sizeNum = Number(size);
        if (isNaN(sizeNum)) continue;
         const soleColor = getSoleColorForOrder(order.id, order.color);
         
         const mapping = soleRefMappings.find(m => m.sheet_id === order.reference_id && m.product_color === order.color);
         const soleProductId = mapping?.sole_product_id;
         const so = saleOrders.find((s: any) => s.id === order.sale_order_id);
         const clientId = so?.client_id;
         const economicGroupId = so?.economic_group_id;
 
         let effectiveSilk: any = null;
         if (soleProductId) {
           effectiveSilk = silkRegistrations.find(s => s.sole_product_id === soleProductId && s.client_id === clientId);
           if (!effectiveSilk && economicGroupId) {
             effectiveSilk = silkRegistrations.find(s => s.sole_product_id === soleProductId && s.economic_group_id === economicGroupId);
           }
           if (!effectiveSilk) {
             effectiveSilk = silkRegistrations.find(s => s.sole_product_id === soleProductId && !s.client_id && !s.economic_group_id);
           }
         }
 
         const groupKey = `${soleColor}_${effectiveSilk?.silk_name || 'no_silk'}`;
 
         if (!map.has(groupKey)) {
           map.set(groupKey, { color: soleColor, sizes: {}, total: 0, silk: effectiveSilk });
         }
         const row = map.get(groupKey)!;
        row.sizes[size] = (row.sizes[size] || 0) + q;
        row.total += q;
      }
    }

    return Array.from(map.values()).filter(r => r.total > 0);
  }, [solagemOrders, soleColorOverrides, silkRegistrations, saleOrders, soleRefMappings, getSoleColorForOrder]);

  const activeSizes = SIZES.filter(s => soleData.some(r => (r.sizes[s] || 0) > 0));
  const grandTotal = soleData.reduce((s, r) => s + r.total, 0);

  const printSoleList = () => {
    const sizeTotals: Record<string, number> = {};
    activeSizes.forEach(s => { sizeTotals[s] = 0; });

     let rowsHtml = '';
     soleData.forEach(row => {
       rowsHtml += '<tr>';
       rowsHtml += `<td style="border:1px solid #999;padding:4px 8px;font-weight:600;font-size:11px;">
         ${row.color}
         ${row.silk ? `<br/><span style="font-size:9px;color:#666;font-weight:400;">Silk: ${row.silk.silk_name}</span>` : ''}
       </td>`;
       activeSizes.forEach(s => {
        const qty = row.sizes[s] || 0;
        sizeTotals[s] += qty;
        rowsHtml += `<td style="border:1px solid #999;padding:4px 8px;text-align:center;font-family:monospace;font-size:12px;font-weight:${qty > 0 ? '700' : '400'}">${qty || ''}</td>`;
      });
      rowsHtml += `<td style="border:1px solid #999;padding:4px 8px;text-align:center;font-family:monospace;font-weight:700;font-size:12px;background:#f5f5f0;">${row.total}</td>`;
      rowsHtml += '</tr>';
    });

    rowsHtml += '<tr style="background:#e8e8d0;font-weight:700;border-top:2px solid #333;">';
    rowsHtml += '<td style="border:1px solid #999;padding:4px 8px;text-align:right;font-size:11px;">TOTAL</td>';
    activeSizes.forEach(s => {
      rowsHtml += `<td style="border:1px solid #999;padding:4px 8px;text-align:center;font-family:monospace;font-size:12px;">${sizeTotals[s] || ''}</td>`;
    });
    rowsHtml += `<td style="border:1px solid #999;padding:4px 8px;text-align:center;font-family:monospace;font-size:13px;">${grandTotal}</td>`;
    rowsHtml += '</tr>';

    // Detail per OP
    let detailHtml = '<h2 style="font-size:13px;margin:20px 0 6px;border-bottom:1px solid #ccc;padding-bottom:3px;">Detalhamento por OP</h2>';
    solagemOrders.forEach(order => {
      const ref = references.find(r => r.id === order.reference_id);
      const scaledGrade = getGradeForOrder(order);
      const totalPairs = getGradeSum(scaledGrade);
      const gradeStr = activeSizes.map(s => `${s}:${scaledGrade[s] || 0}`).join(' | ');
      detailHtml += `<p style="font-size:10px;margin:2px 0;"><strong>${order.order_number}</strong> — ${ref?.code || ''} ${ref?.name || ''} — Cor: ${order.color || '—'} — ${gradeStr} = <strong>${totalPairs} pares</strong></p>`;
    });

     // Silk Artworks Section
     let silkArtworksHtml = '';
     const uniqueSilks = Array.from(new Set(soleData.map(d => d.silk).filter(Boolean)));
     if (uniqueSilks.length > 0) {
       silkArtworksHtml = '<h2 style="font-size:13px;margin:20px 0 6px;border-bottom:1px solid #ccc;padding-bottom:3px;">Artes de Silk</h2>';
       silkArtworksHtml += '<div style="display:flex;flex-wrap:wrap;gap:12px;">';
       uniqueSilks.forEach((silk: any) => {
         silkArtworksHtml += `
           <div style="border:1px solid #ddd;padding:6px;border-radius:4px;text-align:center;width:120px;">
             <p style="font-size:10px;font-weight:700;margin-bottom:4px;">${silk.silk_name}</p>
             ${silk.silk_url ? `<img src="${safeUrlAttr(silk.silk_url)}" style="width:100%;height:100px;object-contain:fit;background:#fff;border:1px solid #eee;"/>` : '<div style="height:100px;display:flex;align-items:center;justify-content:center;font-size:10px;color:#999;background:#f9f9f9;">Sem imagem</div>'}
           </div>
         `;
       });
       silkArtworksHtml += '</div>';
     }
 
     const html = `
       <h1 style="font-size:16px;margin-bottom:4px;">🦶 Demanda de Solados</h1>
       <p style="font-size:10px;color:#666;margin-bottom:12px;">Gerado em ${new Date().toLocaleString('pt-BR')} | ${solagemOrders.length} OP(s)</p>
       <table style="width:100%;border-collapse:collapse;">
         <thead>
           <tr style="background:#e8e8d0;">
             <th style="border:1px solid #999;padding:4px 8px;text-align:left;font-size:11px;">Cor Solado</th>
             ${activeSizes.map(s => `<th style="border:1px solid #999;padding:4px 8px;text-align:center;font-size:11px;">${s}</th>`).join('')}
             <th style="border:1px solid #999;padding:4px 8px;text-align:center;font-size:11px;background:#e0e0c8;">Total</th>
           </tr>
         </thead>
         <tbody>${rowsHtml}</tbody>
       </table>
       ${silkArtworksHtml}
       ${detailHtml}
     `;
    printHtml('Demanda de Solados', html);
  };

  // Estados de carga/erro ANTES do EmptyState — senão "nenhuma demanda" mente
  // durante o fetch e vira permanente se a query falhar (auditoria 2026-08-01, A12).
  if (isLoadingOrders) {
    return (
      <div className="space-y-5 page-enter">
        <EditorialPageHeader
          sectionLabel="PRODUÇÃO · SILK"
          title="Setor de Silk"
          description="Demanda de silks por arte e cor de solado"
        />
        <TableSkeleton rows={8} />
      </div>
    );
  }

  if (isErrorOrders) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-3 text-center">
        <AlertTriangle className="h-10 w-10 text-destructive" />
        <p className="font-semibold text-foreground">Falha ao carregar as OPs do setor</p>
        <p className="text-sm text-muted-foreground">Pode ser uma instabilidade momentânea de conexão. Tente novamente — sem precisar recarregar a página.</p>
        <Button onClick={() => refetchOrders()} disabled={isFetchingOrders} className="mt-1 gap-1.5">
          {isFetchingOrders ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {isFetchingOrders ? 'Carregando…' : 'Tentar novamente'}
        </Button>
      </div>
    );
  }

  return (

      <div className="space-y-5 page-enter">
        <EditorialPageHeader
          sectionLabel="PRODUÇÃO · SILK"
          title="Setor de Silk"
          description="Demanda de silks por arte e cor de solado"
          actions={<>
            {sel.count > 0 && (
              <Button 
                size="sm" 
                className="bg-success hover:bg-success/90 text-success-foreground gap-2 shadow-sm"
                onClick={handleFinishSelectedOrders}
                disabled={finalizingOrders}
              >
                {finalizingOrders ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                Finalizar {sel.count} OP(s){sel.hiddenSelectedCount > 0 ? ` · ${sel.hiddenSelectedCount} fora do filtro` : ''}
              </Button>
            )}
            <div className="flex items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" className="gap-1">
                  <DotsThreeVertical className="h-4 w-4" /> Ações
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem onClick={() => setShowDetail(v => !v)}>
                  <ListChecks className="h-3.5 w-3.5 mr-2" /> {showDetail ? 'Ocultar Detalhes' : 'Resumo Detalhado'}
                </DropdownMenuItem>
                {sel.count > 0 && (
                  <DropdownMenuItem onClick={() => {
                    if (!confirmSelection('Agrupar')) return;
                    const ids = Array.from(sel.selectedIds).join(',');
                    navigate(`/orders/grouped-summary?sector=silk&ids=${ids}`);
                  }}>
                    <Layers className="h-3.5 w-3.5 mr-2" /> Agrupar ({sel.count})
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-xs text-muted-foreground font-normal">Impressão</DropdownMenuLabel>
                <DropdownMenuItem onClick={() => {
              const sizeTotals: Record<string, number> = {};
              activeSizes.forEach(s => { sizeTotals[s] = 0; });
               let rowsHtml = '';
               soleData.forEach(row => {
                 rowsHtml += `<tr><td style="border:1px solid #999;padding:4px 8px;font-weight:600;font-size:11px;">
                   ${row.color}
                   ${row.silk ? `<br/><span style="font-size:9px;color:#666;font-weight:400;">Silk: ${row.silk.silk_name}</span>` : ''}
                 </td>`;
                 activeSizes.forEach(s => { const qty = row.sizes[s] || 0; sizeTotals[s] += qty; rowsHtml += `<td style="border:1px solid #999;padding:4px 8px;text-align:center;font-family:monospace;font-size:12px;font-weight:${qty > 0 ? '700' : '400'}">${qty || ''}</td>`; });
                 rowsHtml += `<td style="border:1px solid #999;padding:4px 8px;text-align:center;font-family:monospace;font-weight:700;font-size:12px;background:#f5f5f0;">${row.total}</td></tr>`;
               });
              rowsHtml += `<tr style="background:#e8e8d0;font-weight:700;border-top:2px solid #333;"><td style="border:1px solid #999;padding:4px 8px;text-align:right;font-size:11px;">TOTAL</td>`;
              activeSizes.forEach(s => { rowsHtml += `<td style="border:1px solid #999;padding:4px 8px;text-align:center;font-family:monospace;font-size:12px;">${sizeTotals[s] || ''}</td>`; });
              rowsHtml += `<td style="border:1px solid #999;padding:4px 8px;text-align:center;font-family:monospace;font-size:13px;">${grandTotal}</td></tr>`;

              // Collect unique client order numbers
              const clientOrderNumbers = new Set<string>();
              solagemOrders.forEach(order => {
                const so = saleOrders.find((s: any) => s.id === order.sale_order_id);
                if (so?.order_number) clientOrderNumbers.add(so.order_number);
                if (so?.client_order_number) clientOrderNumbers.add(`Ped. ${so.client_order_number}`);
              });

               let silkArtworksHtml = '';
               const uniqueSilks = Array.from(new Set(soleData.map(d => d.silk).filter(Boolean)));
               if (uniqueSilks.length > 0) {
                 silkArtworksHtml = '<h2 style="font-size:13px;margin:16px 0 6px;border-bottom:1px solid #ccc;padding-bottom:3px;">Artes de Silk</h2>';
                 silkArtworksHtml += '<div style="display:flex;flex-wrap:wrap;gap:12px;margin-bottom:16px;">';
                 uniqueSilks.forEach((silk: any) => {
                   silkArtworksHtml += `
                     <div style="border:1px solid #ddd;padding:6px;border-radius:4px;text-align:center;width:120px;">
                       <p style="font-size:10px;font-weight:700;margin-bottom:4px;">${silk.silk_name}</p>
                       ${silk.silk_url ? `<img src="${safeUrlAttr(silk.silk_url)}" style="width:100%;height:100px;object-fit:contain;background:#fff;border:1px solid #eee;"/>` : '<div style="height:100px;display:flex;align-items:center;justify-content:center;font-size:10px;color:#999;background:#f9f9f9;">Sem imagem</div>'}
                     </div>
                   `;
                 });
                 silkArtworksHtml += '</div>';
               }

               const html = `
                 <h1 style="font-size:18px;margin-bottom:4px;">${SECTOR_EMOJI} Relatório do Setor de Silk</h1>
                 <p style="font-size:10px;color:#666;margin-bottom:12px;">Gerado em ${new Date().toLocaleString('pt-BR')}</p>
                 <div style="display:flex;gap:24px;margin-bottom:16px;">
                   <div style="text-align:center;padding:8px 16px;background:#f5f5f0;border:1px solid #ddd;border-radius:6px;"><p style="font-size:20px;font-weight:700;color:#333;">${solagemOrders.length}</p><p style="font-size:10px;color:#666;">OPs</p></div>
                   ${soleData.map(d => `<div style="text-align:center;padding:8px 16px;background:#f5f5f0;border:1px solid #ddd;border-radius:6px;"><p style="font-size:20px;font-weight:700;color:#333;">${d.total}</p><p style="font-size:10px;color:#666;">${d.color} (pares)</p></div>`).join('')}
                   <div style="text-align:center;padding:8px 16px;background:#f5f5f0;border:1px solid #ddd;border-radius:6px;"><p style="font-size:20px;font-weight:700;color:#333;">${grandTotal}</p><p style="font-size:10px;color:#666;">Total Geral</p></div>
                 </div>
                 <h2 style="font-size:13px;margin:8px 0 6px;border-bottom:1px solid #ccc;padding-bottom:3px;">Grade Consolidada por Cor de Solado</h2>
                 <table style="width:100%;border-collapse:collapse;margin-bottom:16px;"><thead><tr style="background:#e8e8d0;">
                   <th style="border:1px solid #999;padding:4px 8px;text-align:left;font-size:11px;">Cor Solado</th>
                   ${activeSizes.map(s => `<th style="border:1px solid #999;padding:4px 8px;text-align:center;font-size:11px;">${s}</th>`).join('')}
                   <th style="border:1px solid #999;padding:4px 8px;text-align:center;font-size:11px;background:#e0e0c8;">Total</th>
                 </tr></thead><tbody>${rowsHtml}</tbody></table>
                 ${silkArtworksHtml}
                 ${clientOrderNumbers.size > 0 ? `
                 <h2 style="font-size:13px;margin:16px 0 6px;border-bottom:1px solid #ccc;padding-bottom:3px;">Pedidos Englobados</h2>
                 <p style="font-size:11px;line-height:1.6;">${Array.from(clientOrderNumbers).join(' &nbsp;•&nbsp; ')}</p>
                 ` : ''}`;
              printHtml('Relatório Silk', html);
            }} disabled={soleData.length === 0}>
                  <Printer className="h-3.5 w-3.5 mr-2" /> Relatório PDF
                </DropdownMenuItem>
                <DropdownMenuItem onClick={printSoleList} disabled={soleData.length === 0}>
                  <Printer className="h-3.5 w-3.5 mr-2" /> Imprimir
                </DropdownMenuItem>
                {sel.count > 0 && (
                  <DropdownMenuItem disabled={sel.count === 0} onClick={() => {
              if (!confirmSelection('Imprimir fichas de')) return;
              const ids = Array.from(sel.selectedIds).join(',');
              navigate(`/producao/taloes?orderIds=${ids}`);
            }}>
                    <Printer className="h-3.5 w-3.5 mr-2" /> Talões ({sel.count})
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            </div>
          </>}
        />

        <OrderMultiSelectToolbar
          search={searchQuery}
          onSearchChange={setSearchQuery}
          resultCount={solagemOrders.length}
          totalCount={baseSolagemOrders.length}
          clientOptions={clientOptions}
          clientFilter={clientFilter}
          onClientFilterChange={setClientFilter}
          weekFilter={weekFilter}
          onWeekFilterChange={setWeekFilter}
          allVisibleSelected={allVisibleSelected}
          visibleCount={solagemOrders.length}
          onToggleVisible={toggleVisible}
          matchedCodeCount={matchedCodeIds.length}
          onSelectMatched={() => sel.selectMatchingIds(matchedCodeIds)}
          extraFilters={
            <>
              <Select value={filterStatus} onValueChange={setFilterStatus}>
                <SelectTrigger className="h-9 w-[140px] text-xs">
                  <Filter className="h-3.5 w-3.5 mr-1" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">OPs Ativas</SelectItem>
                  <SelectItem value="all">Todas</SelectItem>
                </SelectContent>
              </Select>
              <Select value={filterPeriod} onValueChange={setFilterPeriod}>
                <SelectTrigger className="h-9 w-[160px] text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos os Prazos</SelectItem>
                  <SelectItem value="week">Esta Semana</SelectItem>
                  <SelectItem value="15days">Próximos 15 dias</SelectItem>
                  <SelectItem value="month">Este Mês</SelectItem>
                </SelectContent>
              </Select>
              <Select value={filterCategoria} onValueChange={setFilterCategoria}>
                <SelectTrigger className="h-9 w-[140px] text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todas Linhas</SelectItem>
                  <SelectItem value="infantil">Infantil</SelectItem>
                  <SelectItem value="adulto">Adulto</SelectItem>
                </SelectContent>
              </Select>
            </>
          }
        />

        {/* Stats */}
        <StatGrid>
          <StatCard
            label="OPs p/ Silk"
            value={solagemOrders.length.toLocaleString('pt-BR')}
            hint="na fila do setor"
            tone="primary"
          />
          {soleData.map(row => (
            <StatCard
              key={row.color}
              label={`${row.color} (pares)`}
              value={row.total.toLocaleString('pt-BR')}
              hint="demanda de solado"
            />
          ))}
        </StatGrid>

        {/* Table */}
        {soleData.length === 0 ? (
          <Panel flush>
            <EmptyState
              icon={Footprints}
              title="Nenhuma demanda de solado no momento"
              description="As demandas aparecerão aqui conforme as OPs entrarem no setor de Silk."
            />
          </Panel>
        ) : (
          <Panel
            eyebrow="PRODUÇÃO · SILK"
            title="Grade Consolidada por Cor de Solado"
            subtitle={`${soleData.length} ${soleData.length === 1 ? 'cor' : 'cores'} · ${grandTotal.toLocaleString('pt-BR')} pares`}
            flush
          >
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40 [&_th]:text-xs [&_th]:font-bold [&_th]:uppercase [&_th]:tracking-wider [&_th]:text-muted-foreground">
                    <TableHead>Cor Solado</TableHead>
                    {activeSizes.map(s => (
                      <TableHead key={s} className="text-center w-16">{s}</TableHead>
                    ))}
                    <TableHead className="text-center bg-muted">Total</TableHead>
                  </TableRow>
                </TableHeader>
                  <TableBody>
                    {soleData.map(row => (
                      <TableRow key={row.color}>
                        <TableCell className="text-sm font-semibold">{row.color}</TableCell>
                        {activeSizes.map(s => (
                          <TableCell key={s} className="text-sm text-center font-mono font-semibold">
                            {row.sizes[s] || ''}
                          </TableCell>
                        ))}
                        <TableCell className="text-sm text-center font-mono font-bold bg-muted">{row.total}</TableCell>
                      </TableRow>
                    ))}
                  <TableRow className="bg-muted/50 font-bold border-t-2">
                    <TableCell className="text-xs text-right font-bold">TOTAL</TableCell>
                    {activeSizes.map(s => (
                      <TableCell key={s} className="text-sm text-center font-mono font-bold">
                        {soleData.reduce((sum, r) => sum + (r.sizes[s] || 0), 0)}
                      </TableCell>
                    ))}
                    <TableCell className="text-sm text-center font-mono font-bold bg-muted">{grandTotal}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          </Panel>
        )}

        {/* Per-OP sole color breakdown */}
        {showDetail && solagemOrders.length > 0 && (
          <Panel eyebrow="PRODUÇÃO · SILK" title="Grade de Solado por OP">
              <div
                ref={sel.containerRef}
                data-marquee-container
                onMouseDown={sel.onContainerMouseDown}
                className="relative space-y-4"
              >
                {sel.count > 0 && (
                  <p className="text-xs text-muted-foreground font-mono">
                    {sel.count} selecionada{sel.count === 1 ? '' : 's'}
                    {sel.hiddenSelectedCount > 0 ? ` · ${sel.hiddenSelectedCount} fora do filtro` : ''}
                  </p>
                )}
                {solagemOrders.map(order => {
                  const ref = references.find(r => r.id === order.reference_id);
                  const baseGrade = getPositiveGrade(order.grade);
                  const scaledGrade = getGradeForOrder(order);
                  const gradeSum = getGradeSum(baseGrade);
                  const totalPairs = getGradeSum(scaledGrade);
                  const multiplier = gradeSum > 0 ? totalPairs / gradeSum : 0;
                  const orderActiveSizes = SIZES.filter(s => Number(scaledGrade[s]) > 0);
                  const soleColorLabel = getSoleColorForSize(order.color);

                  const silkStage = silkStagesByOrderId.get(order.id);
                  const stageColor = silkStage?.status === 'concluido' ? 'border-l-success' : silkStage?.status === 'em_andamento' ? 'border-l-warning' : 'border-l-destructive';

                  return (
                    <div
                      key={order.id}
                      data-marquee-item
                      data-marquee-id={order.id}
                      className={`border rounded-lg p-3 space-y-2 border-l-4 ${stageColor} ${sel.isSelected(order.id) ? 'ring-2 ring-success' : ''}`}
                    >
                      <div className="flex flex-col gap-1">
                        <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between" data-op-card-cabecalho>
                          <div className="flex items-center gap-2 flex-wrap">
                            <Checkbox
                              className="h-6 w-6 lg:h-4 lg:w-4"
                              checked={sel.isSelected(order.id)}
                              onCheckedChange={() => sel.toggle(order.id)}
                            />
                            <Badge variant="outline" className="text-xs shrink-0">{order.order_number}</Badge>
                            <span className="text-xs font-semibold">{ref?.code} {ref?.name}</span>
                            <span className="text-xs text-muted-foreground">Cor: <strong className="text-foreground">{order.color || '—'}</strong></span>
                            {(() => { const sl = getStrapsLabel(order); return sl ? (
                              <span className="text-xs font-bold text-destructive">🎨 {sl}</span>
                            ) : null; })()}
                            <Badge
                              className="text-xs"
                              variant="secondary"
                            >
                              Solado: {soleColorLabel}
                            </Badge>
                            {(() => {
                              const soleRef = getSoleReferenceName(order);
                              return soleRef ? (
                                <Badge className="text-xs" variant="outline">
                                  Ref. Solo: {soleRef}
                                </Badge>
                              ) : null;
                            })()}
                            {(() => {
                              const info = getDeliveryInfo(order);
                              return info.deadline ? (
                                <span className="flex items-center gap-1">
                                  {info.isAdiantado && <Badge className="bg-warning text-warning-foreground text-xs px-1.5">ADIANTADO</Badge>}
                                  <span className="text-xs text-muted-foreground">Fat: {info.deadlineFormatted}</span>
                                </span>
                              ) : null;
                            })()}
                          </div>
                          <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto lg:shrink-0" data-op-card-acoes>
                            <SectorStageActions stage={silkStage} orderNumber={order.order_number} />
                            <span className="text-xs font-bold">{totalPairs} pares</span>
                          </div>
                        </div>
                        {(() => {
                          const so = saleOrders.find((s: any) => s.id === order.sale_order_id);
                          return so ? (
                            <p className="text-xs text-muted-foreground ml-7">
                              <Package className="inline h-3.5 w-3.5 mr-1 align-text-bottom" aria-hidden="true" /><span className="font-semibold">{so.order_number}</span>
                              {so.client_order_number ? <> | Ped. Cliente: <span className="font-semibold">{so.client_order_number}</span></> : null}
                              {so.client_name ? <> | {so.client_name}</> : null}
                            </p>
                          ) : null;
                        })()}
                      </div>
                      <div className="overflow-x-auto">
                        <Table>
                          <TableHeader>
                            <TableRow className="bg-muted/40 hover:bg-muted/40 [&_th]:text-xs [&_th]:font-bold [&_th]:uppercase [&_th]:tracking-wider [&_th]:text-muted-foreground">
                              <TableHead>Tipo</TableHead>
                              {orderActiveSizes.map(s => (
                                <TableHead key={s} className="text-center w-14">{s}</TableHead>
                              ))}
                              <TableHead className="text-center bg-muted">Total</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            <TableRow>
                              <TableCell className="text-xs font-medium">Por ficha</TableCell>
                              {orderActiveSizes.map(s => (
                                <TableCell key={s} className="text-xs text-center font-mono">{baseGrade[s] || 0}</TableCell>
                              ))}
                              <TableCell className="text-xs text-center font-mono bg-muted">{gradeSum}</TableCell>
                            </TableRow>
                            <TableRow className="bg-muted/50 font-bold">
                              <TableCell className="text-xs font-bold">Total ({Math.ceil(multiplier)} fichas)</TableCell>
                              {orderActiveSizes.map(s => (
                                <TableCell key={s} className="text-xs text-center font-mono font-bold">
                                  {scaledGrade[s] || 0}
                                </TableCell>
                              ))}
                              <TableCell className="text-xs text-center font-mono font-bold bg-muted">{totalPairs}</TableCell>
                            </TableRow>
                          </TableBody>
                        </Table>
                      </div>
                    </div>
                  );
                })}
              <MarqueeOverlay rect={sel.marqueeRect} />
              </div>
          </Panel>
        )}
      </div>

  );
}
