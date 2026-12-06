
import { useMemo, useState } from 'react';
import { ZoomableImage } from '@/components/ui/image-lightbox';
import { useNavigate } from 'react-router-dom';
import { usePersistedState } from '@/hooks/usePersistedState';
import { Printer, Funnel as Filter, CheckSquare, Stack as Layers, DotsThreeVertical, CaretRight, Package, Palette, ListChecks, CheckCircle, Warning as AlertTriangle, CircleNotch as Loader2 } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuLabel } from '@/components/ui/dropdown-menu';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import { useSaleOrders, PACKAGING_MODE_LABELS, type PackagingMode } from '@/hooks/useSaleOrders';
import { useClients } from '@/hooks/useClients';
import { supabase } from '@/integrations/supabase/client';
import { printHtml, openPrintWindow, writePrintWindow } from '@/lib/printOrder';
import { getClientLogoUrl } from '@/lib/getClientLogo';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useProductionTransitions } from '@/hooks/useProductionTransitions';
import { OrderMultiSelectToolbar } from '@/components/orders/OrderMultiSelectToolbar';
import { useMarqueeSelection } from '@/hooks/useMarqueeSelection';
import { MarqueeOverlay } from '@/components/ui/bulk-actions-bar';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { TableSkeleton } from '@/components/layout/PageSkeleton';
import { resolveFicha } from '@/components/production/worksheet/fichaSize';

import { useOrderStraps } from '@/hooks/useOrderStraps';
import {
  findIdsMatchingOrderCodes,
  matchesOrderSearch,
  parseOrderCodeList,
} from '@/lib/orderCodeSearch';
import { matchesDeliveryWeek } from '@/lib/deliveryWeekOptions';
import { confirmIfHiddenSelection } from '@/lib/confirmHiddenSelection';
import { safeUrlAttr } from '@/lib/htmlUtils';
import { scaleGradeWithLargestRemainder } from '@/lib/scaleGrade';

const SIZES = ['17','18','19','20','21','22','23','24','25','26','27','28','29','30','31','32','33','34','35','36','37','38','39','40','41','42','43','44','45'];

export default function Acabamento() {
  const navigate = useNavigate();
  const { data: orders = [], isLoading: ordersLoading, isError: ordersError, refetch: refetchOrders, isFetching: ordersFetching } = useOrders();
  const { data: references = [] } = useTechnicalSheets();
  const orderIds = useMemo(() => orders.map(o => o.id), [orders]);
  const { data: allStages = [] } = useAllOrderStages(orderIds.length > 0 ? orderIds : undefined);
  // Realtime: OP liberada/apontada em outro terminal reflete aqui em ~1s.
  useRealtimeOrderStages();
  const { data: saleOrders = [] } = useSaleOrders();
  const { data: clients = [] } = useClients();
  const queryClient = useQueryClient();
  const { getStrapsLabel } = useOrderStraps();
  const [filterStatus, setFilterStatus] = usePersistedState<string>('acabamento-filterStatus', 'active');
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [finalizingOrders, setFinalizingOrders] = useState(false);
  const { finalizeSectorTask } = useProductionTransitions();
  // Busca NÃO persiste: reseta ao sair e voltar pra tela (useState remonta limpo).
  const [searchQuery, setSearchQuery] = useState('');
  const [clientFilter, setClientFilter] = useState('all');
  const [weekFilter, setWeekFilter] = useState('all');

  const sectorBaseOrders = useMemo(() => {
    const filtered = orders.filter(order => {
      const status = (order.status || '').toLowerCase().normalize('NFC');
      if (filterStatus === 'active' && status !== 'em produção') return false;
      const stages = allStages.filter(s => s.order_id === order.id);
      const stage = stages.find(s => sameStage(s.stage_name, 'Acabamento'));
      if (!stage) return filterStatus === 'all';
      if (filterStatus === 'active' && stage.status !== 'pendente' && stage.status !== 'em_andamento') return false;
      return true;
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
  }, [orders, allStages, filterStatus, saleOrders]);

  const acabamentoOrders = useMemo(() => {
    return sectorBaseOrders.filter(order => {
      const so = saleOrders.find((s: any) => s.id === order.sale_order_id);
      if (clientFilter !== 'all' && (so?.client_name || '').trim() !== clientFilter) return false;
      if (weekFilter !== 'all' && !matchesDeliveryWeek(so?.delivery_deadline || (order as any).planned_delivery, weekFilter)) {
        return false;
      }
      if (searchQuery.trim()) {
        const ref = references.find(r => r.id === order.reference_id);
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
      return true;
    });
  }, [sectorBaseOrders, searchQuery, clientFilter, weekFilter, saleOrders, references]);

  const sel = useMarqueeSelection(acabamentoOrders, (o) => o.id);

  const clientOptions = useMemo(() => {
    const set = new Set<string>();
    for (const order of sectorBaseOrders) {
      const so = saleOrders.find((s: any) => s.id === order.sale_order_id);
      const name = (so?.client_name || '').trim();
      if (name) set.add(name);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [sectorBaseOrders, saleOrders]);

  const pastedCodes = useMemo(() => parseOrderCodeList(searchQuery), [searchQuery]);
  const matchedCodeIds = useMemo(
    () => findIdsMatchingOrderCodes(sectorBaseOrders, pastedCodes, (o) => {
      const so = saleOrders.find((s: any) => s.id === o.sale_order_id);
      return { id: o.id, orderNumber: o.order_number, saleOrderNumber: so?.order_number };
    }),
    [sectorBaseOrders, pastedCodes, saleOrders],
  );

  const allVisibleSelected =
    acabamentoOrders.length > 0 && acabamentoOrders.every((o) => sel.isSelected(o.id));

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
        orderIds.map(orderId => finalizeSectorTask(orderId, 'Acabamento'))
      );
      const successCount = settled.filter(
        s => s.status === 'fulfilled' && (s.value as any)?.success
      ).length;
      const failedCount = orderIds.length - successCount;

      if (successCount > 0) {
        const opsLabel = successCount === 1 ? 'OP' : 'OPs';
        if (failedCount === 0) {
          toast.success(`Acabamento finalizado para ${successCount} ${opsLabel}!`);
        } else {
          toast.warning(`Acabamento finalizado para ${successCount} ${opsLabel}; ${failedCount} ${failedCount === 1 ? 'falhou' : 'falharam'}.`);
        }
        sel.clear();
        queryClient.invalidateQueries({ queryKey: ['order_stages'] });
        queryClient.invalidateQueries({ queryKey: ['orders'] });
      } else if (failedCount > 0) {
        toast.error(`Falha ao finalizar ${failedCount} ${failedCount === 1 ? 'OP' : 'OPs'}.`);
      }
    } catch (err: any) {
      toast.error('Erro ao finalizar: ' + (err.message || 'Erro desconhecido'));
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

  const buildPrintContent = (order: any) => {
    const ref = references.find(r => r.id === order.reference_id);
    const grade = order.grade as Record<string, number> | null;
    const activeSizes = SIZES.filter(s => grade && Number(grade[s]) > 0);
    const gradeSum = grade ? Object.values(grade).reduce((s, v) => s + Number(v), 0) : 0;
    const totalPairs = order.quantity || gradeSum || 0;
    const fichas = gradeSum > 0 ? totalPairs / gradeSum : 1;
    // 7º passe (2026-06-12): pares/ficha = CORRUGADO físico (12/15/18)
    // derivado pelo resolveFicha — `grade` pode ser curva-base OU grade
    // total do pedido (antes mostrava "120 pares/ficha" · 1 ficha).
    // `fichas` (acima) segue sendo o MULTIPLICADOR de exibição da grade.
    const fichaRes = resolveFicha(totalPairs, grade || {});
    const pairsPerFicha = fichaRes.corrugado;
    const totalFichas = Math.max(1, fichaRes.fichas);

    let imageUrl = '';
    if (ref) {
      const images = ref.images as string[] | null;
      if (images && images.length > 0) imageUrl = images[0];
      else if (ref.image_url) imageUrl = ref.image_url;
    }

    return { ref, grade, activeSizes, gradeSum, totalPairs, pairsPerFicha, totalFichas, fichas, imageUrl };
  };

  const handlePrintOrder = async (order: any) => {
    let { ref, grade, activeSizes, gradeSum, totalPairs, pairsPerFicha, totalFichas, imageUrl } = buildPrintContent(order);

    // Async fallback for image
    if (!imageUrl && ref) {
      const { data: prodRef } = await supabase
        .from('product_references')
        .select('image_url')
        .eq('technical_sheet_id', ref.id)
        .maybeSingle();
      if (prodRef?.image_url) imageUrl = prodRef.image_url;
    }

    // Fetch client SILK logo
    const silkLogoUrl = await getClientLogoUrl(order);

    const imageHtml = imageUrl
      ? `<img src="${safeUrlAttr(imageUrl)}" style="width:200px;height:200px;object-fit:contain;border:1px solid #ddd;border-radius:6px;" />`
      : `<div style="width:200px;height:200px;background:#f0f0f0;border:1px solid #ddd;border-radius:6px;display:flex;align-items:center;justify-content:center;color:#999;font-size:10px;">Sem foto</div>`;

    const silkHtml = `<img src="${safeUrlAttr(silkLogoUrl)}" style="width:100px;height:100px;object-fit:contain;" />`;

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
          <h1 style="font-size:16px;margin-bottom:2px;">✨ Ficha de Acabamento</h1>
          <p style="font-size:12px;margin-bottom:8px;"><strong>OP:</strong> ${order.order_number}</p>
           <div style="display:grid;grid-template-columns:1fr 1fr;gap:2px 16px;font-size:11px;">
            <div><strong>Referência:</strong> ${ref?.code || ''} — ${ref?.name || ''}</div>
            <div><strong>Cor:</strong> ${order.color || '—'}</div>
            <div><strong>Quantidade:</strong> ${totalPairs} pares</div>
            <div><strong>Embalagem:</strong> ${(() => {
              const so = saleOrders.find((s: any) => s.id === order.sale_order_id);
              const mode = (so as any)?.packaging_mode || 'individual_amarrado';
              return PACKAGING_MODE_LABELS[mode as PackagingMode] || mode;
            })()}</div>
          </div>
          ${gradeHtml}
        </div>
        <div style="text-align:center;">
          <p style="font-size:8px;color:#999;margin-bottom:2px;">SILK</p>
          ${silkHtml}
        </div>
      </div>
      <h2 style="font-size:13px;margin:16px 0 8px;border-bottom:1px solid #ccc;padding-bottom:3px;">
        Controle de Acabamento — ${totalFichas} fichas (${totalPairs} pares | ${pairsPerFicha} pares/ficha)
      </h2>
      <p style="font-size:9px;color:#666;margin-bottom:8px;">Marque cada quadrado conforme concluir a ficha de ${pairsPerFicha} pares.</p>
      <div style="display:flex;flex-wrap:wrap;gap:0;">
        ${squaresHtml}
      </div>
    `;

    printHtml(`Acabamento - ${order.order_number}`, html);
  };

  const handlePrintByClient = () => {
    if (!confirmSelection('Imprimir relatório de')) return;
    const ordersToReport = orders.filter(o => sel.selectedIds.has(o.id));
    if (ordersToReport.length === 0) { toast.info('Selecione ao menos uma OP para gerar o relatório.'); return; }
    const printWin = openPrintWindow('Relatório por Cliente - Acabamento');

    // Group orders by client (from sale order)
    type ClientGroup = {
      clientName: string;
      clientCity: string;
      clientCnpj: string;
      clientNumber: string;
      saleOrderNumbers: string[];
      clientOrderNumbers: string[];
      packagingMode: string;
      items: Array<{
        opNumber: string;
        refCode: string;
        refName: string;
        color: string;
        grade: Record<string, number> | null;
        totalPairs: number;
        strapsLabel: string;
        imageUrl: string;
      }>;
    };
    const clientMap = new Map<string, ClientGroup>();

    for (const order of ordersToReport) {
      const so = saleOrders.find((s: any) => s.id === order.sale_order_id);
      const clientName = (so as any)?.client_name || 'Sem Cliente';
      const clientCnpj = (so as any)?.client_cnpj || '';
      const clientNumber = (so as any)?.client_number || '';
      const matchedClient = clients.find(c => c.razao_social === clientName || (clientCnpj && c.cnpj === clientCnpj));
      const clientCity = matchedClient ? [matchedClient.cidade, matchedClient.estado].filter(Boolean).join('/') : '';
      const clientCnpjDisplay = matchedClient?.cnpj || clientCnpj || '';
      const clientNumberDisplay = clientNumber || matchedClient?.client_number || '';
      const clientKey = clientName.toLowerCase().trim();
      const ref = references.find(r => r.id === order.reference_id);
      const grade = order.grade as Record<string, number> | null;
      const gradeSum = grade ? Object.values(grade).reduce((s, v) => s + Number(v || 0), 0) : 0;
      const totalPairs = Number(order.quantity) || gradeSum || 0;

      let imageUrl = '';
      if (ref) {
        const images = ref.images as string[] | null;
        if (images && images.length > 0) imageUrl = images[0];
        else if (ref.image_url) imageUrl = ref.image_url;
      }

      if (!clientMap.has(clientKey)) {
        clientMap.set(clientKey, {
          clientName,
          clientCity,
          clientCnpj: clientCnpjDisplay,
          clientNumber: clientNumberDisplay,
          saleOrderNumbers: [],
          clientOrderNumbers: [],
          packagingMode: (so as any)?.packaging_mode || 'individual_amarrado',
          items: [],
        });
      }
      const group = clientMap.get(clientKey)!;
      const pvNum = (so as any)?.order_number || '';
      const clientOrdNum = (so as any)?.client_order_number || '';
      if (pvNum && !group.saleOrderNumbers.includes(pvNum)) group.saleOrderNumbers.push(pvNum);
      if (clientOrdNum && !group.clientOrderNumbers.includes(clientOrdNum)) group.clientOrderNumbers.push(clientOrdNum);

      group.items.push({
        opNumber: order.order_number || '',
        refCode: ref?.code || '',
        refName: ref?.name || '',
        color: order.color || '—',
        grade,
        totalPairs,
        strapsLabel: getStrapsLabel(order),
        imageUrl,
      });
    }

    // Build HTML per client
    const allActiveSizes = SIZES.filter(s => ordersToReport.some(o => {
      const g = o.grade as Record<string, number> | null;
      return g && Number(g[s]) > 0;
    }));

    let clientSections = '';
    const sortedClients = Array.from(clientMap.values()).sort((a, b) => a.clientName.localeCompare(b.clientName, 'pt-BR'));
    const grandTotal = ordersToReport.reduce((s, o) => s + (Number(o.quantity) || 0), 0);

    for (const client of sortedClients) {
      const clientTotalPairs = client.items.reduce((s, i) => s + i.totalPairs, 0);

      // Consolidate by ref+color
      type ConsolidatedItem = { refCode: string; refName: string; color: string; sizes: Record<string, number>; totalPairs: number; opNumbers: string[]; strapsLabel: string; imageUrl: string };
      const consolidatedMap = new Map<string, ConsolidatedItem>();
      for (const item of client.items) {
        const key = `${item.refCode}|${item.color}`;
        if (!consolidatedMap.has(key)) {
          consolidatedMap.set(key, { refCode: item.refCode, refName: item.refName, color: item.color, sizes: {}, totalPairs: 0, opNumbers: [], strapsLabel: item.strapsLabel, imageUrl: item.imageUrl });
        }
        const c = consolidatedMap.get(key)!;
        c.opNumbers.push(item.opNumber);
        c.totalPairs += item.totalPairs;
        if (item.grade) {
          for (const s of allActiveSizes) {
            c.sizes[s] = (c.sizes[s] || 0) + (Number(item.grade[s]) || 0);
          }
        }
      }

      const consolidated = Array.from(consolidatedMap.values()).sort((a, b) => `${a.refCode} ${a.refName}`.localeCompare(`${b.refCode} ${b.refName}`, 'pt-BR'));

      // Compute client size totals
      const clientSizeTotals: Record<string, number> = {};
      allActiveSizes.forEach(s => { clientSizeTotals[s] = 0; });
      consolidated.forEach(c => { allActiveSizes.forEach(s => { clientSizeTotals[s] += (c.sizes[s] || 0); }); });

      let rows = '';
      for (const c of consolidated) {
        const imgTag = c.imageUrl
          ? `<img src="${safeUrlAttr(c.imageUrl)}" style="width:50px;height:50px;object-fit:contain;border:1px solid #ddd;border-radius:3px;" />`
          : `<div style="width:50px;height:50px;background:#f0f0f0;border:1px solid #ddd;border-radius:3px;display:flex;align-items:center;justify-content:center;color:#aaa;font-size:7px;">—</div>`;
        rows += `<tr>`;
        rows += `<td style="border:1px solid #999;padding:3px 6px;text-align:center;">${imgTag}</td>`;
        rows += `<td style="border:1px solid #999;padding:3px 6px;font-size:10px;">${c.refCode}</td>`;
        rows += `<td style="border:1px solid #999;padding:3px 6px;font-size:10px;">${c.refName}</td>`;
        rows += `<td style="border:1px solid #999;padding:3px 6px;font-size:10px;">${c.color}</td>`;
        if (c.strapsLabel) rows += `<td style="border:1px solid #999;padding:3px 6px;font-size:9px;">${c.strapsLabel}</td>`;
        else rows += `<td style="border:1px solid #999;padding:3px 6px;font-size:9px;">—</td>`;
        for (const s of allActiveSizes) {
          const qty = c.sizes[s] || 0;
          rows += `<td style="border:1px solid #999;padding:3px 6px;text-align:center;font-family:monospace;font-size:11px;font-weight:${qty > 0 ? '700' : '400'}">${qty || ''}</td>`;
        }
        rows += `<td style="border:1px solid #999;padding:3px 6px;text-align:center;font-family:monospace;font-weight:700;font-size:11px;background:#f5f5f0;">${c.totalPairs}</td>`;
        rows += `<td style="border:1px solid #999;padding:3px 6px;font-size:9px;color:#666;">${c.opNumbers.join(', ')}</td>`;
        rows += `</tr>`;
      }
      // Totals row
      rows += `<tr style="background:#e8e8d0;font-weight:700;border-top:2px solid #333;">`;
      rows += `<td colspan="5" style="border:1px solid #999;padding:3px 6px;text-align:right;font-size:10px;">TOTAL</td>`;
      for (const s of allActiveSizes) {
        rows += `<td style="border:1px solid #999;padding:3px 6px;text-align:center;font-family:monospace;font-size:11px;">${clientSizeTotals[s] || ''}</td>`;
      }
      rows += `<td style="border:1px solid #999;padding:3px 6px;text-align:center;font-family:monospace;font-size:12px;font-weight:700;">${clientTotalPairs}</td>`;
      rows += `<td style="border:1px solid #999;padding:3px 6px;"></td>`;
      rows += `</tr>`;

      clientSections += `
        <div style="page-break-inside:avoid;margin-bottom:20px;">
          <div style="background:#e8e8d0;padding:6px 10px;border-radius:4px;margin-bottom:6px;">
            <h2 style="font-size:14px;font-weight:700;margin:0;">🏪 ${client.clientNumber ? `<span style="color:#1a56db;">${client.clientNumber}</span> — ` : ''}${client.clientName}</h2>
            <p style="font-size:9px;color:#555;margin:2px 0 0;">
              ${client.clientCity ? `📍 ${client.clientCity}` : ''}${client.clientCnpj ? ` | CNPJ: ${client.clientCnpj}` : ''}
            </p>
            <p style="font-size:9px;color:#555;margin:2px 0 0;">
              PV: ${client.saleOrderNumbers.join(', ') || '—'}
              ${client.clientOrderNumbers.length > 0 ? ` | Ped. Cliente: ${client.clientOrderNumbers.join(', ')}` : ''}
              | ${client.items.length} ${client.items.length === 1 ? 'OP' : 'OPs'} | ${clientTotalPairs} pares
              | 📦 ${PACKAGING_MODE_LABELS[client.packagingMode as PackagingMode] || client.packagingMode}
            </p>
          </div>
          <table style="width:100%;border-collapse:collapse;">
            <thead><tr style="background:#f5f5f0;">
              <th style="border:1px solid #999;padding:3px 6px;text-align:center;font-size:9px;">Foto</th>
              <th style="border:1px solid #999;padding:3px 6px;text-align:left;font-size:9px;">Ref</th>
              <th style="border:1px solid #999;padding:3px 6px;text-align:left;font-size:9px;">Nome</th>
              <th style="border:1px solid #999;padding:3px 6px;text-align:left;font-size:9px;">Cor</th>
              <th style="border:1px solid #999;padding:3px 6px;text-align:left;font-size:9px;">Tiras</th>
              ${allActiveSizes.map(s => `<th style="border:1px solid #999;padding:3px 6px;text-align:center;font-size:9px;">${s}</th>`).join('')}
              <th style="border:1px solid #999;padding:3px 6px;text-align:center;font-size:9px;background:#e0e0c8;">Total</th>
              <th style="border:1px solid #999;padding:3px 6px;text-align:left;font-size:9px;">OPs</th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`;
    }

    const html = `
      <h1 style="font-size:18px;margin-bottom:4px;">📦 Relatório de Acabamento por Cliente</h1>
      <p style="font-size:10px;color:#666;margin-bottom:12px;">Gerado em ${new Date().toLocaleString('pt-BR')} | ${sortedClients.length} ${sortedClients.length === 1 ? 'cliente' : 'clientes'} | ${ordersToReport.length} ${ordersToReport.length === 1 ? 'OP' : 'OPs'} | ${grandTotal} pares</p>
      <div style="display:flex;gap:16px;margin-bottom:16px;flex-wrap:wrap;">
        <div style="text-align:center;padding:6px 14px;background:#f5f5f0;border:1px solid #ddd;border-radius:6px;"><p style="font-size:18px;font-weight:700;">${sortedClients.length}</p><p style="font-size:9px;color:#666;">Clientes</p></div>
        <div style="text-align:center;padding:6px 14px;background:#f5f5f0;border:1px solid #ddd;border-radius:6px;"><p style="font-size:18px;font-weight:700;">${ordersToReport.length}</p><p style="font-size:9px;color:#666;">OPs</p></div>
        <div style="text-align:center;padding:6px 14px;background:#f5f5f0;border:1px solid #ddd;border-radius:6px;"><p style="font-size:18px;font-weight:700;">${grandTotal}</p><p style="font-size:9px;color:#666;">Total Pares</p></div>
      </div>
      ${clientSections}
    `;
    writePrintWindow(printWin, 'Relatório por Cliente - Acabamento', html);
  };

  // Estado de carga/erro ANTES do EmptyState: sem isto, o "nenhuma OP pendente"
  // mentia durante a carga e virava permanente no erro (auditoria 2026-08-01).
  if (ordersLoading) {
    return (
      <div className="space-y-5 page-enter">
        <EditorialPageHeader
          sectionLabel="PRODUÇÃO · ACABAMENTO"
          title="Setor de Acabamento"
          description="Fichas de controle com checklist de pares para acabamento"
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
          sectionLabel="PRODUÇÃO · ACABAMENTO"
          title="Setor de Acabamento"
          description="Fichas de controle com checklist de pares para acabamento"
          actions={<>
            {sel.count > 0 && (
              <Button
                size="sm"
                variant="default"
                className="bg-success hover:bg-success/90 text-success-foreground"
                disabled={finalizingOrders}
                onClick={handleFinishSelectedOrders}
              >
                <CheckSquare className="h-3.5 w-3.5 mr-1" />
                Finalizar OP's selecionadas ({sel.count}{sel.hiddenSelectedCount > 0 ? ` · ${sel.hiddenSelectedCount} fora do filtro` : ''})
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
                    navigate(`/orders/grouped-summary?sector=acabamento&ids=${ids}`);
                  }}>
                    <Layers className="h-3.5 w-3.5 mr-2" /> Imprimir Relatório ({sel.count})
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-xs text-muted-foreground font-normal">Impressão</DropdownMenuLabel>
                <DropdownMenuItem onClick={() => handlePrintByClient()} disabled={sel.count === 0}>
                  <Printer className="h-3.5 w-3.5 mr-2" /> Relatório por Cliente ({sel.count})
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>}
        />

        <OrderMultiSelectToolbar
          search={searchQuery}
          onSearchChange={setSearchQuery}
          resultCount={acabamentoOrders.length}
          totalCount={sectorBaseOrders.length}
          clientOptions={clientOptions}
          clientFilter={clientFilter}
          onClientFilterChange={setClientFilter}
          weekFilter={weekFilter}
          onWeekFilterChange={setWeekFilter}
          allVisibleSelected={allVisibleSelected}
          visibleCount={acabamentoOrders.length}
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
                <SelectItem value="active">OPs Ativas</SelectItem>
                <SelectItem value="all">Todas</SelectItem>
              </SelectContent>
            </Select>
          }
        />

        {/* Stats - dynamic based on selection */}
        {(() => {
          const hasSelection = sel.count > 0;
          const statsOrders = hasSelection ? orders.filter(o => sel.selectedIds.has(o.id)) : acabamentoOrders;
          const totalPares = statsOrders.reduce((s, o) => s + (o.quantity || 0), 0);
          const clientSet = new Set(statsOrders.map(o => {
            const so = saleOrders.find((s: any) => s.id === o.sale_order_id);
            return (so as any)?.client_name || 'Sem Cliente';
          }));
          return (
            <StatGrid>
              <StatCard
                label={hasSelection ? 'OPs Selecionadas' : 'OPs p/ Acabamento'}
                value={statsOrders.length}
                tone="primary"
                className={hasSelection ? 'ring-2 ring-primary/30' : ''}
              />
              <StatCard
                label="Total de Pares"
                value={totalPares}
                className={hasSelection ? 'ring-2 ring-primary/30' : ''}
              />
              <StatCard
                label="Clientes"
                value={clientSet.size}
                className={hasSelection ? 'ring-2 ring-primary/30' : ''}
              />
              {hasSelection && (
                <StatCard
                  label="Não selecionadas"
                  value={acabamentoOrders.length - statsOrders.length}
                  className="ring-2 ring-primary/30"
                />
              )}
            </StatGrid>
          );
        })()}

        {/* Orders list */}
        {acabamentoOrders.length === 0 ? (
          <EmptyState
            icon={Layers}
            title="Nenhuma OP com acabamento pendente"
            description="Não há ordens de produção aguardando acabamento no momento."
          />
        ) : (
          <div
            ref={sel.containerRef}
            data-marquee-container
            onMouseDown={sel.onContainerMouseDown}
            className="relative space-y-3"
          >
            {sel.count > 0 && (
              <p className="px-1 text-xs text-muted-foreground font-mono">
                {sel.count} selecionada{sel.count === 1 ? '' : 's'}
                {sel.hiddenSelectedCount > 0 ? ` · ${sel.hiddenSelectedCount} fora do filtro` : ''}
              </p>
            )}
            {acabamentoOrders.map(order => {
              const { ref, grade, activeSizes, gradeSum, totalPairs, totalFichas, fichas, imageUrl } = buildPrintContent(order);
              const scaledTotal = gradeSum > 0
                ? scaleGradeWithLargestRemainder(grade || {}, fichas || 1, totalPairs)
                : {};
              const isExpanded = expandedOrderId === order.id;

              const acabamentoStage = allStages.find(s => s.order_id === order.id && sameStage(s.stage_name, 'Acabamento'));
              const stageColor = acabamentoStage?.status === 'concluido' ? 'border-l-emerald-500' : acabamentoStage?.status === 'em_andamento' ? 'border-l-amber-500' : 'border-l-red-500';

              const isSelected = sel.isSelected(order.id);
              return (
                <Card
                  key={order.id}
                  data-marquee-item
                  data-marquee-id={order.id}
                  className={`border-l-4 transition-all ${isSelected ? 'ring-2 ring-success' : ''} ${stageColor}`}
                >
                  <CardHeader
                    className="py-3 px-4 cursor-pointer hover:bg-muted/50 transition-colors"
                    onClick={() => setExpandedOrderId(isExpanded ? null : order.id)}
                  >
                    <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between" data-op-card-cabecalho>
                      <div className="flex min-w-0 items-center gap-3" onClick={e => e.stopPropagation()}>
                        <Checkbox
                          className="h-6 w-6 lg:h-4 lg:w-4"
                          checked={isSelected}
                          onCheckedChange={() => sel.toggle(order.id)}
                        />
                      </div>
                       <div className="flex-1 ml-2">
                        <CardTitle className="text-sm flex flex-wrap items-center gap-x-2 gap-y-1">
                          <CaretRight className={`h-3.5 w-3.5 transition-transform ${isExpanded ? 'rotate-90' : ''}`} />
                          {order.order_number} — {ref?.code} {ref?.name}
                          {(() => {
                            const info = getDeliveryInfo(order);
                            return info.deadline ? (
                              <span className="flex items-center gap-1.5">
                                {info.isAdiantado && <Badge className="bg-amber-500 text-white text-xs px-1.5">ADIANTADO</Badge>}
                                <span className="text-xs text-muted-foreground font-normal">Fat: {info.deadlineFormatted}</span>
                              </span>
                            ) : null;
                          })()}
                        </CardTitle>
                        {(() => {
                          const so = saleOrders.find((s: any) => s.id === order.sale_order_id);
                          return so ? (
                            <p className="text-xs text-muted-foreground ml-5 mt-0.5 inline-flex items-center gap-1">
                              <Package className="h-3.5 w-3.5" /> <span className="font-semibold">{so.order_number}</span>
                              {so.client_order_number ? <> | Ped. Cliente: <span className="font-semibold">{so.client_order_number}</span></> : null}
                              {so.client_name ? <> | {(so as any).client_number ? <span className="font-bold text-primary">{(so as any).client_number}</span> : null}{(so as any).client_number ? ' — ' : ''}{so.client_name}</> : null}
                              {' | '}<Badge variant="outline" className="text-[8px] h-4 px-1">{PACKAGING_MODE_LABELS[(so as any).packaging_mode as PackagingMode] || 'Cx Individual + Amarrado'}</Badge>
                            </p>
                          ) : null;
                        })()}
                        <p className="text-xs text-muted-foreground mt-0.5 ml-5">
                          Cor: <span className="font-medium text-foreground">{order.color || '—'}</span>
                          {' | '}
                          <span className="font-bold">{totalPairs} pares</span>
                          {' | '}
                          <span className="text-primary">{totalFichas} fichas</span>
                        </p>
                        {(() => { const sl = getStrapsLabel(order); return sl ? (
                          <p className="text-xs ml-5 mt-0.5 inline-flex items-center gap-1">
                            <Palette className="h-3.5 w-3.5" /> Tiras: <span className="font-bold text-red-600">{sl}</span>
                          </p>
                        ) : null; })()}
                      </div>
                      <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto lg:shrink-0" data-op-card-acoes>
                        <SectorStageActions stage={acabamentoStage} orderNumber={order.order_number} />
                        <Badge variant="outline" className="text-xs">
                          {(order.status || '').toString()}
                        </Badge>
                      </div>
                    </div>
                  </CardHeader>

                  {isExpanded && (
                    <CardContent className="px-4 pb-4 space-y-4 border-t">
                      {/* Image + info */}
                      <div className="flex items-start gap-4 pt-3">
                        {imageUrl ? (
                          <ZoomableImage src={imageUrl} alt={ref?.name || ''} className="w-28 h-28 object-cover rounded-md border" />
                        ) : (
                          <div className="w-28 h-28 bg-muted rounded-md border flex items-center justify-center text-xs text-muted-foreground">Sem foto</div>
                        )}
                        <div className="space-y-1.5">
                          <p className="text-sm font-semibold">{ref?.code} — {ref?.name}</p>
                          <p className="text-xs">Cor: <strong>{order.color || '—'}</strong></p>
                          {(() => { const sl = getStrapsLabel(order); return sl ? (
                            <p className="text-xs">Tiras: <strong className="text-red-600">{sl}</strong></p>
                          ) : null; })()}
                          <p className="text-xs">Quantidade: <strong>{totalPairs} pares</strong></p>
                          <p className="text-xs">Fichas: <strong>{totalFichas}</strong> (12 pares/ficha)</p>
                          <p className="text-xs">Status: <Badge variant="secondary" className="text-xs">{order.status}</Badge></p>
                        </div>
                      </div>

                      {/* Grade table */}
                      {grade && activeSizes.length > 0 && (
                        <div>
                          <p className="text-xs font-semibold mb-2 inline-flex items-center gap-1"><ListChecks className="h-3.5 w-3.5" /> Grade</p>
                          <div className="overflow-x-auto">
                            <Table>
                              <TableHeader>
                                <TableRow className="bg-muted/40 [&_th]:text-xs [&_th]:font-bold [&_th]:uppercase [&_th]:tracking-wider [&_th]:text-muted-foreground">
                                  <TableHead></TableHead>
                                  {activeSizes.map(s => (
                                    <TableHead key={s} className="text-center w-14">{s}</TableHead>
                                  ))}
                                  <TableHead className="text-center bg-muted">Total</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                <TableRow>
                                  <TableCell className="text-xs font-medium">Por ficha</TableCell>
                                  {activeSizes.map(s => (
                                    <TableCell key={s} className="text-xs text-center font-mono">{grade[s] || 0}</TableCell>
                                  ))}
                                  <TableCell className="text-xs text-center font-mono bg-muted">{gradeSum}</TableCell>
                                </TableRow>
                                <TableRow className="bg-muted/50 font-bold border-t-2">
                                  <TableCell className="text-xs font-bold">Total ({totalFichas} fichas)</TableCell>
                                  {activeSizes.map(s => (
                                    <TableCell key={s} className="text-sm text-center font-mono font-bold">
                                      {scaledTotal[s] || 0}
                                    </TableCell>
                                  ))}
                                  <TableCell className="text-sm text-center font-mono font-bold bg-muted">{totalPairs}</TableCell>
                                </TableRow>
                              </TableBody>
                            </Table>
                          </div>
                        </div>
                      )}

                      {/* Checklist preview */}
                      <div>
                        <p className="text-xs font-semibold mb-2 inline-flex items-center gap-1"><CheckCircle className="h-3.5 w-3.5" /> Checklist de Fichas ({totalFichas})</p>
                        <div className="flex flex-wrap gap-1">
                          {Array.from({ length: Math.min(totalFichas, 60) }, (_, i) => (
                            <div key={i} className="w-11 h-11 border-2 border-foreground/30 rounded flex items-center justify-center text-sm font-bold text-destructive font-mono">
                              {i + 1}
                            </div>
                          ))}
                          {totalFichas > 60 && (
                            <div className="flex items-center text-xs text-muted-foreground ml-2">+{totalFichas - 60} mais</div>
                          )}
                        </div>
                      </div>

                      <div className="flex justify-end pt-2">
                        <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); handlePrintOrder(order); }}>
                          <Printer className="h-3.5 w-3.5 mr-1" /> Imprimir Ficha
                        </Button>
                      </div>
                    </CardContent>
                  )}
                </Card>
              );
            })}
            <MarqueeOverlay rect={sel.marqueeRect} />
          </div>
        )}
      </div>
    
  );
}
