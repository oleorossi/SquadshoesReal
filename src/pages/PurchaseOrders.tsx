import CreatePurchaseOrderDialog from "@/components/purchase/CreatePurchaseOrderDialog";
import { useUrlTabState } from '@/hooks/useUrlTabState';
import { LancamentoAvulsoDialog } from "@/components/avulso/LancamentoAvulsoDialog";
import { Plus, Receipt, FileArrowUp } from '@phosphor-icons/react';
import { receiptConversionFactor } from '@/lib/purchaseConversion';
import { PurchaseOrderReceiveDialog, type ReceiveLineDraft } from '@/components/purchase/PurchaseOrderReceiveDialog';
import { useState, useMemo, useEffect, useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useBuscaAvancadaOc } from '@/hooks/useBuscaAvancadaOc';
import { usePurchaseOrders, usePurchaseOrder, type PurchaseOrderServerFilters, usePurchaseOrderItems, usePurchaseOrderItemSummaries, usePurchaseOrderPayments, useUpdatePurchaseOrder, useDeletePurchaseOrder, type PurchaseOrder, type PurchaseOrderItem, type PurchaseOrderItemSummary, type POContentType } from '@/hooks/usePurchaseOrders';
import { usePurchaseOrderMotorPriority } from '@/hooks/usePurchaseOrderMotorPriority';
import { motorUrgencyLabel } from '@/lib/purchaseOrderMotorPriority';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { ShoppingCart, Eye, Trash as Trash2, CheckCircle as CheckCircle2, XCircle, PaperPlaneRight as Send, Lightning as Zap, MagnifyingGlass as Search, ClipboardText as ClipboardList, FileText, Warning as AlertTriangle, CalendarBlank as CalendarClock, CircleNotch as Loader2, Footprints, FileArrowDown as FileDown, Package, Funnel, X as XIcon, Scissors } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { HubTabsList } from '@/components/layout/HubTabs';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import SolePurchaseTab from '@/components/purchase/SolePurchaseTab';
import { ArtisanalStrapPurchaseOrdersSurface } from '@/components/artisanal-straps/ArtisanalStrapPurchaseOrdersSurface';
import { printPurchaseOrderGrouped, printSupplierPOs } from '@/lib/printPurchaseOrder';
import { SelectionTotalsBar } from '@/components/ui/selection-totals-bar';
import { generateCostReportPdf } from '@/lib/costReportPdf';
import { type CostReportRow, type DateBasis, summarizeRows, rowDateForBasis, inDateRange } from '@/lib/costReport';
import { format } from 'date-fns';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { destinationAfterClosingLinkedModal } from '@/lib/avisoHref';
import { PageHeaderOrToolbar } from '@/components/layout/PageHeaderOrToolbar';
import { ListPagination } from '@/components/ui/list-pagination';
import { paginateInMemory } from '@/lib/pagination';
import {
  executePurchaseOrderCommand,
  purchaseOrderLogicalKey,
} from '@/services/purchaseOrderCommandService';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/empty-state';
import { searchMatchesAllTerms } from '@/lib/searchUtils';
import { SearchInput } from '@/components/ui/search-input';
import { Skeleton } from '@/components/ui/skeleton';
import { SoleGradeEditorDialog } from '@/components/purchases/SoleGradeEditorDialog';
import { ARTISANAL_PURCHASE_ORDER_GENERIC_CHANNEL_ERROR, isArtisanalStrapPurchaseOrder, isCabedalPrepPurchaseOrder, isPerPvPurchaseOrder } from '@/lib/perPvPurchasing';
import { useCan } from '@/hooks/useAccessControl';
import { applyPrintSandbox } from '@/lib/htmlUtils';
import { exportPurchaseOrdersXlsx, summarizePurchaseOrders } from '@/lib/purchaseOrderReport';
import { inboundEntrySince, openInboundAllocationReview } from '@/lib/inboundAllocationReviewStore';
import { useSaleOrderDisplayStatus } from '@/hooks/useSaleOrderDisplayStatus';

const STATUS_MAP: Record<string, { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }> = {
  pending: { label: 'Pendente', variant: 'outline' },
  approved: { label: 'Aprovada', variant: 'default' },
  sent: { label: 'Enviada', variant: 'secondary' },
  parcial: { label: 'Parcial', variant: 'secondary' },
  received: { label: 'Recebida', variant: 'default' },
  cancelled: { label: 'Cancelada', variant: 'destructive' },
};

const fmt = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// Badge de tipo de conteúdo da OC — cores semânticas dark-safe (bg-*-500/10).
const CONTENT_TYPE_META: Record<POContentType, { label: string; cls: string }> = {
  solado:   { label: 'Solado',   cls: 'bg-violet-500/10 text-violet-600 border-violet-500/20' },
  material: { label: 'Material', cls: 'bg-blue-500/10 text-blue-600 border-blue-500/20' },
  palmilha: { label: 'Palmilha', cls: 'bg-teal-500/10 text-teal-600 border-teal-500/20' },
  embalagem:{ label: 'Embalagem',cls: 'bg-amber-500/10 text-amber-600 border-amber-500/20' },
  misto:    { label: 'Misto',    cls: 'bg-muted text-muted-foreground border-border' },
  vazio:    { label: '—',        cls: 'bg-muted text-muted-foreground border-border' },
};

/** Célula "Itens" da lista de OC — surfa o que a OC compra (tipo + solado + resumo). */
function OrderItemsCell({ summary }: { summary?: PurchaseOrderItemSummary }) {
  if (!summary || summary.itemCount === 0) {
    return <span className="text-xs text-muted-foreground/50">—</span>;
  }
  const meta = CONTENT_TYPE_META[summary.contentType];
  const sole = summary.sole;
  const extra = summary.itemCount > 1 ? ` +${summary.itemCount - 1}` : '';
  // Linha principal: solado → modelo · cor; senão o item representativo.
  const mainLabel = sole
    ? `${sole.model}${sole.color ? ` · ${sole.color}` : ''}`
    : `${summary.label}${summary.color ? ` · ${summary.color}` : ''}`;
  return (
    <div className="flex flex-col gap-0.5 min-w-0 max-w-[260px]">
      <div className="flex items-center gap-1.5">
        <Badge variant="outline" className={cn('text-[10px] h-4 px-1.5 font-medium shrink-0', meta.cls)}>
          {meta.label}
        </Badge>
        <span className="truncate text-sm" title={mainLabel}>{mainLabel}</span>
        {extra && <span className="text-xs text-muted-foreground shrink-0">{extra}</span>}
      </div>
      {sole && (
        sole.hasGrade && sole.sizeFrom != null ? (
          <span className="text-[11px] text-muted-foreground font-mono">
            {sole.sizeFrom === sole.sizeTo ? `Nº${sole.sizeFrom}` : `${sole.sizeFrom}–${sole.sizeTo}`} · {sole.totalPares} pares
          </span>
        ) : (
          <span className="text-[11px] text-amber-600">sem numeração</span>
        )
      )}
    </div>
  );
}

/**
 * M3 (auditoria 2026-06-09): recebimento de SOLADO com grade deve somar a grade
 * recebida (`item.grade`, jsonb por numeração — editável via SoleGradeEditorDialog)
 * ao `products.stock_grade` JUNTO com o crédito de `quantity`. O trigger
 * `check_grade_quantity_coherence` exige SUM(stock_grade) == quantity, então os
 * dois precisam mudar na MESMA operação — a RPC `adjust_stock` aceita
 * `p_new_grade` e atualiza quantity + stock_grade no mesmo UPDATE (atômico).
 *
 * Retorna o stock_grade COMPLETO já mesclado, ou null quando não se aplica
 * (item sem grade, produto sem stock_grade/flat, ou fator de conversão ≠ 1 —
 * grade é contagem de pares, só faz sentido quando 1 un de compra = 1 par).
 * Lança erro com mensagem amigável quando a grade do item não fecha com a
 * quantidade (senão o trigger abortaria com erro críptico de SQL).
 */
function mergeReceivedGrade(
  itemGrade: Record<string, number> | null | undefined,
  itemQty: number,
  prodStockGrade: unknown,
  factor: number,
  productName: string,
): Record<string, number> | null {
  const entries = Object.entries(itemGrade || {}).filter(([size]) => !size.startsWith('_'));
  if (entries.length === 0) return null;
  for (const [, value] of entries) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || !Number.isInteger(value)) {
      throw new Error(
        `${productName}: a grade deve conter apenas quantidades inteiras e não negativas.`,
      );
    }
  }
  const gradeSum = entries.reduce((sum, [, value]) => sum + value, 0);
  if (gradeSum !== itemQty) {
    throw new Error(
      `${productName}: a grade do item soma ${gradeSum} pares mas a quantidade é ${itemQty} — corrija a grade da OC (lápis na coluna Grade) antes de receber.`,
    );
  }
  if (factor !== 1) {
    throw new Error(`${productName}: item com grade não pode usar conversão de unidade no recebimento.`);
  }
  if (!prodStockGrade || typeof prodStockGrade !== 'object' || Array.isArray(prodStockGrade)) return null;
  const merged: Record<string, number> = {};
  for (const [k, v] of Object.entries(prodStockGrade as Record<string, unknown>)) {
    merged[k] = Number(v) || 0;
  }
  for (const [size, qty] of entries) {
    merged[size] = (merged[size] || 0) + Number(qty);
  }
  return merged;
}

/**
 * Pré-voo de recebimento (auditoria 2026-07-02): valida TODAS as conversões e a
 * coerência das grades ANTES de creditar qualquer item. Assim um único item
 * mal-configurado (fator de conversão faltando ou grade que não soma a
 * quantidade) NÃO deixa a OC parcialmente creditada — o loop de crédito só roda
 * quando o lote inteiro está apto. Lança com a mesma mensagem acionável.
 */
async function preflightReceive(items: PurchaseOrderItem[]): Promise<void> {
  const pending = items.filter((it) => {
    const already = Number(it.received_quantity ?? 0);
    return !it.received_at && Number(it.quantity) - already > 0.0001;
  });
  const productItems = pending.filter((it) => Boolean(it.product_id));
  const ids = [...new Set(productItems.map((it) => it.product_id as string))];
  if (ids.length === 0) return;
  const { data: prods, error } = await supabase
    .from('products')
    .select('id, name, stock_grade, conversion_rate, unit, purchase_unit, dimensions_width, dimensions_unit')
    .in('id', ids);
  if (error) throw new Error(error.message);
  const byId = new Map((prods || []).map((p) => [p.id, p]));
  for (const it of productItems) {
    const prod = byId.get(it.product_id as string);
    if (!prod) continue;
    // F3-1/F5-02: fator ciente da unidade da LINHA — item em unidade de estoque
    // (geradores ROP legados) recebe fator 1; item em unidade de compra usa o
    // fator estrito; sem regra segura ou unidade não reconhecida → bloqueia.
    const rc = receiptConversionFactor(it.unit, {
      name: prod.name,
      unit: prod.unit || 'un',
      purchase_unit: prod.purchase_unit,
      conversion_rate: prod.conversion_rate,
      dimensions_width: prod.dimensions_width,
      dimensions_unit: prod.dimensions_unit,
    });
    if (!rc.ok) throw new Error(rc.reason);
    // Mesma condição de mergeReceivedGrade: a grade tem que somar a quantidade.
    mergeReceivedGrade(it.grade, it.quantity, prod.stock_grade, rc.factor, prod.name || 'Produto');
  }
}

const VALID_PO_STATUS_FILTERS = ['all', 'pending', 'approved', 'sent', 'parcial', 'received', 'cancelled'];
// Opções do multi-select de status (sem 'all'; conjunto vazio = todos).
const PO_STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: 'pending', label: 'Pendente' },
  { value: 'approved', label: 'Aprovada' },
  { value: 'sent', label: 'Enviada' },
  { value: 'parcial', label: 'Parcial' },
  { value: 'received', label: 'Recebida' },
  { value: 'cancelled', label: 'Cancelada' },
];

export interface PurchaseOrdersProps {
  /** Dentro de Ordens de compra › Todas: sem cabeçalho de página, ações numa barra. */
  embedded?: boolean;
}

export default function PurchaseOrders({ embedded = false }: PurchaseOrdersProps = {}) {
  // A aba mora na URL (contrato do lote L6a): antes era <Tabs defaultValue>, então
  // F5 e o botão Voltar devolviam o usuário à primeira aba.
  const { value: abaAtiva, setValue: setAbaAtiva } = useUrlTabState({
    values: ['all', 'automaticas', 'solados'] as const,
    defaultValue: 'all',
  });
  // Lista global enxuta (contadores, fornecedores, badges). A lista filtrada vem
  // do servidor mais abaixo, depois que os filtros da URL são lidos.
  const { data: allOrders = [] } = usePurchaseOrders();
  const { data: paymentsMap } = usePurchaseOrderPayments();
  const updateOrder = useUpdatePurchaseOrder();
  const deleteOrder = useDeletePurchaseOrder();
  const perm = useCan('/purchase-orders');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showSummary, setShowSummary] = useState(false);

  // ── Filtros na URL (compartilháveis / voltáveis) ─────────────────────────────
  // q=busca, status=csv (vazio=todos), supplier, from/to=período, basis=base de
  // data (vencimento|criacao). Substituem o antigo localStorage por-filtro.
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const openFromLink = searchParams.get('open');
  useEffect(() => {
    if (openFromLink) setSelectedId(openFromLink);
  }, [openFromLink]);

  const closeOrderDetail = useCallback(() => {
    const result = destinationAfterClosingLinkedModal(openFromLink, searchParams.get('returnTo'));
    setSelectedId(null);
    if (result.type === 'return') {
      navigate(result.href);
      return;
    }
    if (result.type === 'clear-open') {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.delete('open');
        return next;
      }, { replace: true });
    }
  }, [navigate, openFromLink, searchParams, setSearchParams]);
  const search = searchParams.get('q') ?? '';
  const supplierFilter = searchParams.get('supplier') ?? 'all';
  const itemFilter = searchParams.get('item') ?? '';
  const contentFilter = (searchParams.get('content') ?? 'all') as POContentType | 'all';
  const originFilter = searchParams.get('origin') ?? 'all';
  const minValue = searchParams.get('minValue') ?? '';
  const maxValue = searchParams.get('maxValue') ?? '';
  const fromDate = searchParams.get('from') ?? '';
  const toDate = searchParams.get('to') ?? '';
  const basis: DateBasis = searchParams.get('basis') === 'criacao' ? 'criacao' : 'vencimento';
  const statusCsv = searchParams.get('status') ?? '';
  const statusSet = useMemo(
    () => new Set(statusCsv.split(',').map(s => s.trim()).filter(s => VALID_PO_STATUS_FILTERS.includes(s) && s !== 'all')),
    [statusCsv],
  );
  const busca = useBuscaAvancadaOc();

  // Filtro no servidor (status, fornecedor, origem, valor, período por criação).
  // Busca por texto/item, conteúdo e período por vencimento seguem no cliente,
  // sobre a lista já recortada. Sem filtro, reaproveita a lista global (mesma chave).
  const serverFilters = useMemo<PurchaseOrderServerFilters | undefined>(() => {
    const f: PurchaseOrderServerFilters = {
      statuses: Array.from(statusSet),
      supplierName: supplierFilter !== 'all' ? supplierFilter : null,
      origin: originFilter,
      minValue: minValue ? Number(minValue) : null,
      maxValue: maxValue ? Number(maxValue) : null,
      createdFrom: basis === 'criacao' ? fromDate || null : null,
      createdTo: basis === 'criacao' ? toDate || null : null,
    };
    const active = (f.statuses?.length ?? 0) > 0 || !!f.supplierName || (f.origin && f.origin !== 'all')
      || f.minValue != null || f.maxValue != null || !!f.createdFrom || !!f.createdTo;
    return active ? f : undefined;
  }, [statusSet, supplierFilter, originFilter, minValue, maxValue, basis, fromDate, toDate]);
  const { data: orders = [], isLoading } = usePurchaseOrders({ filters: serverFilters });
  const { data: itemSummaries } = usePurchaseOrderItemSummaries(orders.map(o => o.id));
  const [listPage, setListPage] = useState(1);
  const setParam = useCallback((key: string, value: string | null) => {
    setSearchParams(prev => {
      const p = new URLSearchParams(prev);
      if (value) p.set(key, value); else p.delete(key);
      return p;
    }, { replace: true });
  }, [setSearchParams]);
  const toggleStatus = useCallback((value: string) => {
    const next = new Set(statusSet);
    if (next.has(value)) next.delete(value); else next.add(value);
    setParam('status', next.size > 0 ? Array.from(next).join(',') : null);
  }, [statusSet, setParam]);
  const hasActiveFilters = !!(search || itemFilter || contentFilter !== 'all' || originFilter !== 'all' || minValue || maxValue || (supplierFilter && supplierFilter !== 'all') || fromDate || toDate || statusSet.size > 0);
  const clearFilters = useCallback(() => {
    setSearchParams(prev => {
      const p = new URLSearchParams(prev);
      ['q', 'item', 'content', 'origin', 'minValue', 'maxValue', 'supplier', 'status', 'from', 'to', 'basis'].forEach(k => p.delete(k));
      return p;
    }, { replace: true });
  }, [setSearchParams]);

  // OCs por pedido (source_type='per_pv') entram na lista Geral. Antes ficavam
  // atrás de um toggle desligado por padrão — as OCs aprovadas na aprovação do
  // PV (ex.: OC-01397..01400) não apareciam. Tira artesanal continua na aba
  // Demandas automáticas. O canal /purchase-orders/per-pv segue como atalho.
   const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
   const [createDialogOpen, setCreateDialogOpen] = useState(false);
   const [avulsoOpen, setAvulsoOpen] = useState(false);
   const [pdfBusy, setPdfBusy] = useState(false);
   const [bulkBusy, setBulkBusy] = useState(false);

  const perPvCount = useMemo(() => allOrders.filter(isPerPvPurchaseOrder).length, [allOrders]);
  const strapDemandCount = useMemo(
    () => allOrders.filter(isArtisanalStrapPurchaseOrder).length,
    [allOrders],
  );
  const strapDemandPendingCount = useMemo(
    () => allOrders.filter(o => isArtisanalStrapPurchaseOrder(o) && (o.status === 'pending' || o.status === 'Pendente')).length,
    [allOrders],
  );

  // Lista Geral: tiras artesanais têm aba própria; OCs por pedido aparecem aqui.
  const geralOrders = useMemo(() => orders.filter(o => {
    if (isArtisanalStrapPurchaseOrder(o)) return false;
    return true;
  }), [orders]);

  const geralAll = useMemo(() => allOrders.filter(o => !isArtisanalStrapPurchaseOrder(o)), [allOrders]);

  const uniqueSuppliers = useMemo(() => {
    const names = new Set(geralAll.map(o => o.supplier_name).filter(Boolean));
    return Array.from(names).sort();
  }, [geralAll]);

  useEffect(() => {
    const hiddenIds = new Set(
      orders.filter(o => isArtisanalStrapPurchaseOrder(o)).map(o => o.id),
    );
    if (hiddenIds.size === 0) return;
    setSelectedIds(prev => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (hiddenIds.has(id)) { changed = true; continue; }
        next.add(id);
      }
      return changed ? next : prev;
    });
  }, [orders]);

  // OC → linha do relatório de custos (pago/vencimento vêm de accounts_payable).
  const toCostRow = useCallback((o: PurchaseOrder): CostReportRow => {
    const pay = paymentsMap?.get(o.id);
    return {
      id: o.id,
      number: o.order_number,
      provider: o.supplier_name || '—',
      description: (o.notes || '').split('\n')[0]?.slice(0, 80) || (o.auto_generated ? 'OC automática' : 'OC manual'),
      total: Number(o.total_value) || 0,
      createdAt: o.created_at,
      date: o.created_at,
      dueDate: pay?.dueDate ?? null,
      status: o.status,
      statusLabel: STATUS_MAP[o.status]?.label ?? o.status,
      isPaid: pay?.isPaid ?? false,
      isCancelled: o.status === 'cancelled',
    };
  }, [paymentsMap]);

  const filtered = useMemo(() => geralOrders.filter(o => {
    if (statusSet.size > 0 && !statusSet.has(o.status)) return false;
    if (supplierFilter !== 'all' && o.supplier_name !== supplierFilter) return false;
    const itemSummary = itemSummaries?.get(o.id);
    if (!searchMatchesAllTerms(search, o.order_number, o.supplier_name, itemSummary?.searchText)) return false;
    if (!searchMatchesAllTerms(itemFilter, itemSummary?.searchText)) return false;
    if (contentFilter !== 'all' && itemSummary?.contentType !== contentFilter) return false;
    if (originFilter === 'manual' && (o.auto_generated || isPerPvPurchaseOrder(o))) return false;
    if (originFilter === 'automatic' && !o.auto_generated) return false;
    if (originFilter === 'per_pv' && !isPerPvPurchaseOrder(o)) return false;
    const total = Number(o.total_value) || 0;
    if (minValue && total < Number(minValue)) return false;
    if (maxValue && total > Number(maxValue)) return false;
    if (fromDate || toDate) {
      const r = toCostRow(o);
      if (!inDateRange(rowDateForBasis(r, basis), fromDate || null, toDate || null)) return false;
    }
    if (!busca.passaOc(o.id)) return false;
    return true;
  }), [geralOrders, statusSet, supplierFilter, search, itemFilter, contentFilter, originFilter, minValue, maxValue, itemSummaries, fromDate, toDate, basis, toCostRow, busca]);

  // Prioridade do motor: rascunhos/sugeridas que o motor marcou sobem para o topo.
  const { data: motorPriority } = usePurchaseOrderMotorPriority();
  // Abertas mais recentes primeiro, para a OC recém-aprovada na aprovação do PV
  // não ficar atrás das 8 "Atrasada" do motor (no iPhone cabem ~5 linhas).
  // Canceladas e recebidas vão ao fim. O selo Atrasada/Urgente continua na linha.
  const ordered = useMemo(() => {
    const recency = (a: PurchaseOrder, b: PurchaseOrder) =>
      new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    const closed = new Set(['cancelled', 'canceled', 'received']);
    const open = filtered.filter((o) => !closed.has(o.status)).sort(recency);
    const done = filtered.filter((o) => closed.has(o.status)).sort(recency);
    return [...open, ...done];
  }, [filtered]);

  // Página de 50 (≤75 mostra tudo). Volta à 1ª página quando o recorte muda.
  useEffect(() => { setListPage(1); }, [filtered]);
  const pageOfOrders = useMemo(() => paginateInMemory(ordered, { page: listPage }), [ordered, listPage]);

  const filteredSummary = useMemo(() => summarizePurchaseOrders(filtered, new Date().toISOString().slice(0, 10)), [filtered]);

  const selectedOrders = useMemo(
    () => geralOrders.filter(o => selectedIds.has(o.id)),
    [geralOrders, selectedIds],
  );
  const selectionSummary = useMemo(() => summarizeRows(selectedOrders.map(toCostRow)), [selectedOrders, toCostRow]);

  const handleGeneratePdf = useCallback(async (scope: 'filtro' | 'selecao') => {
    const src = scope === 'selecao' ? selectedOrders : filtered;
    if (src.length === 0) {
      toast.error(scope === 'selecao' ? 'Selecione ≥1 OC pra gerar o relatório.' : 'Nenhuma OC no filtro atual.');
      return;
    }
    setPdfBusy(true);
    try {
      const { data: auth } = await supabase.auth.getUser();
      await generateCostReportPdf({
        kind: 'OC',
        rows: src.map(toCostRow),
        period: { from: fromDate || null, to: toDate || null },
        basis,
        providerName: supplierFilter !== 'all' ? supplierFilter : null,
        generatedBy: auth?.user?.email || 'sistema',
        scope,
      });
      toast.success('Relatório PDF gerado.');
    } catch (err: any) {
      toast.error(err.message || 'Falha ao gerar o PDF.');
    } finally {
      setPdfBusy(false);
    }
  }, [selectedOrders, filtered, toCostRow, fromDate, toDate, basis, supplierFilter]);

  const handleExportExcel = useCallback(async () => {
    if (!filtered.length) return toast.error('Nenhuma OC no filtro atual.');
    try {
      await exportPurchaseOrdersXlsx(filtered, itemSummaries, status => STATUS_MAP[status]?.label ?? status);
      toast.success('Relatório Excel detalhado gerado.');
    } catch {
      toast.error('Erro ao gerar Excel.');
    }
  }, [filtered, itemSummaries]);

  const pendingCount = geralAll.filter(o => o.status === 'pending').length;
  const pendingOrders = geralAll.filter(o => o.status === 'pending');
  const todayStr = new Date().toISOString().slice(0, 10);
  const overdueCount = geralAll.filter(o =>
    o.promised_date && o.promised_date < todayStr &&
    o.status !== 'received' && o.status !== 'cancelled'
  ).length;

  const allFilteredSelected = filtered.length > 0 && filtered.every(o => selectedIds.has(o.id));

  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filtered.map(o => o.id)));
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const handleBulkAction = async (action: 'approved' | 'cancelled' | 'sent' | 'delete') => {
    const artisanalIds = new Set(orders.filter(isArtisanalStrapPurchaseOrder).map(o => o.id));
    const ids = Array.from(selectedIds).filter(id => !artisanalIds.has(id));
    const skippedArtisanal = selectedIds.size - ids.length;
    if (ids.length === 0 || bulkBusy) {
      if (skippedArtisanal > 0) {
        toast.error(ARTISANAL_PURCHASE_ORDER_GENERIC_CHANNEL_ERROR);
        setSelectedIds(new Set());
      }
      return;
    }
    setBulkBusy(true);
    try {
      const results = action === 'delete'
        ? await Promise.allSettled(ids.map(id => deleteOrder.mutateAsync(id)))
        : await Promise.allSettled(ids.map(id => updateOrder.mutateAsync({ id, data: { status: action } })));
      const failed = results.filter(r => r.status === 'rejected');
      setSelectedIds(new Set());
      if (failed.length === 0) {
        const skippedNote = skippedArtisanal > 0
          ? ` ${skippedArtisanal} OC(s) de tira ignorada(s) — use a aba Demandas automáticas.`
          : '';
        toast.success(action === 'delete'
          ? `${ids.length} OC(s) excluída(s).${skippedNote}`
          : `${ids.length} OC(s) atualizada(s) para "${STATUS_MAP[action]?.label}".${skippedNote}`);
      } else {
        const successCount = ids.length - failed.length;
        const firstErr = (failed[0] as PromiseRejectedResult).reason?.message || 'erro desconhecido';
        toast.error(`${successCount} OK, ${failed.length} falharam. Primeiro erro: ${firstErr}`);
      }
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkPDF = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    try {
      const { data: rawItems, error } = await supabase
        .from('purchase_order_items')
        .select('*')
        .in('purchase_order_id', ids);
      if (error) throw error;

      const productIds = [...new Set((rawItems || []).map((i) => i.product_id).filter(Boolean))];
      const boxTypeIds = [...new Set((rawItems || []).map((i) => i.box_type_id).filter(Boolean))];
      const [productsResult, boxTypesResult] = await Promise.all([
        productIds.length > 0
          ? supabase.from('products').select('id, name, sku, category, color').in('id', productIds)
          : Promise.resolve({ data: [], error: null }),
        boxTypeIds.length > 0
          ? supabase.from('box_types').select('id, nome, tipo').in('id', boxTypeIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (productsResult.error) throw productsResult.error;
      if (boxTypesResult.error) throw boxTypesResult.error;
      const products = productsResult.data;
      const boxTypes = boxTypesResult.data;

      const productMap = new Map((products || []).map(p => [p.id, p]));
      const boxTypeMap = new Map((boxTypes || []).map(box => [box.id, {
        name: box.nome,
        sku: '',
        category: 'Embalagem',
        color: null,
      }]));
      const items = (rawItems || []).map((item: any) => ({
        ...item,
        product: productMap.get(item.product_id)
          || boxTypeMap.get(item.box_type_id)
          || { name: '?', sku: '?', category: '?', color: null },
      }));

      const selectedOrders = orders.filter(o => selectedIds.has(o.id));
      const bySupplier = new Map<string, { orders: typeof selectedOrders; items: typeof items }>();

      for (const order of selectedOrders) {
        if (!bySupplier.has(order.supplier_name)) {
          bySupplier.set(order.supplier_name, { orders: [], items: [] });
        }
        bySupplier.get(order.supplier_name)!.orders.push(order);
      }
      for (const item of items) {
        const order = selectedOrders.find(o => o.id === item.purchase_order_id);
        if (order) bySupplier.get(order.supplier_name)!.items.push(item);
      }

      for (const [supplierName, { orders: sOrders, items: sItems }] of bySupplier) {
        printSupplierPOs(supplierName, sOrders, sItems);
      }
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  return (
    <div className={embedded ? 'w-full space-y-4' : 'w-full space-y-4 page-enter editorial-stagger'}>
        <PageHeaderOrToolbar
          embedded={embedded}
          sectionLabel="COMPRAS · ORDENS"
          title="Ordens de Compra"
          description="Gestão de compras e reposição de estoque"
          actions={
            <>
              {overdueCount > 0 && (
                <Badge variant="destructive" className="gap-1 text-sm px-3 py-1">
                  <AlertTriangle className="h-3.5 w-3.5" /> {overdueCount} em atraso
                </Badge>
              )}
              <Button variant="outline" asChild className="gap-2">
                <Link to="/compras/entrada-nf">
                  <FileArrowUp className="h-4 w-4" /> Entrada por NF
                </Link>
              </Button>
              {perm.canCreate && (
                <Button variant="outline" onClick={() => setAvulsoOpen(true)} className="gap-2">
                  <Receipt className="h-4 w-4" /> Lançar Avulsa
                </Button>
              )}
              {/* Embutida em Ordens de compra, o "Nova OC" já está no cabeçalho do hub. */}
              {perm.canCreate && !embedded && (
                <Button onClick={() => setCreateDialogOpen(true)} className="gap-2">
                  <Plus className="h-4 w-4" /> Nova OC
                </Button>
              )}
            </>
          }
        />

        <Tabs value={abaAtiva} onValueChange={setAbaAtiva} className="space-y-4">
            <HubTabsList
            tabs={[
              { value: 'all', label: 'Geral', icon: ShoppingCart },
              { value: 'automaticas', label: 'Demandas automáticas', icon: Zap, badge: strapDemandPendingCount || undefined },
              { value: 'solados', label: 'Solados', icon: Footprints },
            ]}
          />

          <TabsContent value="all" className="space-y-4">
            <div className="flex items-center gap-2">
              {pendingCount > 0 && (
                <>
                  <Badge variant="outline" className="gap-1 text-sm px-3 py-1 border-amber-500/50 text-amber-600">
                    <Zap className="h-3.5 w-3.5" /> {pendingCount} pendente{pendingCount > 1 ? 's' : ''}
                  </Badge>
                  <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setShowSummary(true)}>
                    <ClipboardList className="h-4 w-4" />
                    Resumo Detalhado
                  </Button>
                </>
              )}
            </div>

            {/* Filters */}
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <SearchInput
                  className="flex-1 min-w-[200px]"
                  value={search}
                  onChange={v => setParam('q', v || null)}
                  debounceMs={250}
                  placeholder="Buscar OC, fornecedor, item, SKU ou cor…"
                  resultCount={filtered.length}
                  totalCount={geralAll.length}
                />
                {/* Status multi-select (vazio = todos) */}
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" className="h-9 gap-1.5 w-44 justify-between font-normal">
                      <span className="flex items-center gap-1.5 truncate">
                        <Funnel className="h-4 w-4 shrink-0" />
                        {statusSet.size === 0 ? 'Todos os status' : `${statusSet.size} status`}
                      </span>
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="w-52 p-2">
                    {PO_STATUS_OPTIONS.map(opt => (
                      <label key={opt.value} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm cursor-pointer hover:bg-muted/50">
                        <Checkbox checked={statusSet.has(opt.value)} onCheckedChange={() => toggleStatus(opt.value)} />
                        {opt.label}
                      </label>
                    ))}
                  </PopoverContent>
                </Popover>
                <Select value={supplierFilter} onValueChange={v => setParam('supplier', v === 'all' ? null : v)}>
                  <SelectTrigger className="w-52">
                    <SelectValue placeholder="Todos os fornecedores" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos os fornecedores</SelectItem>
                    {uniqueSuppliers.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              {/* Período + base de data + ações de relatório */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex w-full min-w-0 items-center gap-1.5 sm:w-auto">
                  <Label className="text-xs text-muted-foreground flex items-center gap-1"><CalendarClock className="h-3.5 w-3.5" /> De</Label>
                  <Input type="date" value={fromDate} onChange={e => setParam('from', e.target.value || null)} className="h-9 min-w-0 flex-1 sm:w-[150px] sm:flex-none" />
                  <Label className="text-xs text-muted-foreground">até</Label>
                  <Input type="date" value={toDate} onChange={e => setParam('to', e.target.value || null)} className="h-9 min-w-0 flex-1 sm:w-[150px] sm:flex-none" />
                </div>
                <Select value={basis} onValueChange={v => setParam('basis', v === 'criacao' ? 'criacao' : null)}>
                  <SelectTrigger className="w-40 h-9">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="vencimento">Por vencimento</SelectItem>
                    <SelectItem value="criacao">Por criação</SelectItem>
                  </SelectContent>
                </Select>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" size="sm" className="h-9 gap-1.5">
                      <Funnel className="h-4 w-4" /> Mais filtros
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="w-[360px] space-y-3">
                    <div className="space-y-1.5">
                      <Label>Item, SKU, categoria ou cor</Label>
                      <Input value={itemFilter} onChange={e => setParam('item', e.target.value || null)} placeholder="Ex.: napa soft, 204 preto…" />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1.5"><Label>Tipo de item</Label><Select value={contentFilter} onValueChange={v => setParam('content', v === 'all' ? null : v)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Todos</SelectItem><SelectItem value="material">Material</SelectItem><SelectItem value="solado">Solado</SelectItem><SelectItem value="palmilha">Palmilha</SelectItem><SelectItem value="embalagem">Embalagem</SelectItem><SelectItem value="misto">Misto</SelectItem></SelectContent></Select></div>
                      <div className="space-y-1.5"><Label>Origem</Label><Select value={originFilter} onValueChange={v => setParam('origin', v === 'all' ? null : v)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Todas</SelectItem><SelectItem value="manual">Manual</SelectItem><SelectItem value="automatic">Automática</SelectItem><SelectItem value="per_pv">Por pedido</SelectItem></SelectContent></Select></div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1.5"><Label>Valor mínimo</Label><Input type="number" min="0" step="0.01" value={minValue} onChange={e => setParam('minValue', e.target.value || null)} placeholder="R$ 0,00" /></div>
                      <div className="space-y-1.5"><Label>Valor máximo</Label><Input type="number" min="0" step="0.01" value={maxValue} onChange={e => setParam('maxValue', e.target.value || null)} placeholder="Sem limite" /></div>
                    </div>
                  </PopoverContent>
                </Popover>
                {hasActiveFilters && (
                  <Button variant="ghost" size="sm" className="h-9 gap-1.5 text-muted-foreground" onClick={clearFilters}>
                    <XIcon className="h-3.5 w-3.5" /> Limpar filtros
                  </Button>
                )}
                <Button variant="outline" size="sm" className="h-9 gap-1.5 ml-auto" onClick={handleExportExcel}>
                  <FileDown className="h-4 w-4" /> Excel detalhado
                </Button>
                <Button variant="outline" size="sm" className="h-9 gap-1.5" disabled={pdfBusy} onClick={() => handleGeneratePdf('filtro')}>
                  {pdfBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
                  Relatório PDF ({filtered.length})
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
              {[
                ['OCs no recorte', filteredSummary.count.toLocaleString('pt-BR')],
                ['Valor total', fmt(filteredSummary.total)],
                ['Em aberto', fmt(filteredSummary.openTotal)],
                ['Ticket médio', fmt(filteredSummary.average)],
                ['Fornecedores', filteredSummary.supplierCount.toLocaleString('pt-BR')],
                ['Em atraso', filteredSummary.overdueCount.toLocaleString('pt-BR')],
              ].map(([label, value]) => <Panel key={label} className="p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold tabular-nums">{value}</p></Panel>)}
            </div>

            {strapDemandCount > 0 && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <span>
                  {strapDemandCount} OC{strapDemandCount === 1 ? '' : 's'} de tira artesanal {strapDemandCount === 1 ? 'fica' : 'ficam'} na aba Demandas automáticas
                  {strapDemandPendingCount > 0 ? ` (${strapDemandPendingCount} pendente${strapDemandPendingCount === 1 ? '' : 's'})` : ''}
                </span>
                <button
                  type="button"
                  className="text-xs text-primary hover:underline"
                  onClick={() => setAbaAtiva('automaticas')}
                >
                  abrir aba →
                </button>
              </div>
            )}
            {perPvCount > 0 && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <span>{perPvCount} OC{perPvCount === 1 ? '' : 's'} por pedido nesta lista</span>
                <Link to="/purchase-orders/per-pv?aba=por-pedido" className="text-xs text-primary hover:underline">
                  ver na aba Por pedido →
                </Link>
              </div>
            )}

            {/* Bulk actions bar */}
            {selectedIds.size > 0 && (
              <div className="flex flex-wrap items-center gap-2 sm:gap-3 p-3 rounded-lg border bg-muted/40">
                <span className="text-sm font-medium">
                  {bulkBusy ? <Loader2 className="inline h-3.5 w-3.5 animate-spin mr-1.5" /> : null}
                  {selectedIds.size} selecionada(s)
                </span>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button size="sm" variant="outline" className="gap-1.5" disabled={bulkBusy}>
                      <CheckCircle2 className="h-3.5 w-3.5" /> Aprovar
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Aprovar {selectedIds.size} ordem(ns) de compra?</AlertDialogTitle>
                      <AlertDialogDescription>
                        As OCs selecionadas passam para <b>Aprovada</b>. Isto <b>não</b> lança as parcelas no
                        financeiro — para gerar as contas a pagar, abra cada OC e use “Aprovar e Lançar Financeiro”.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Voltar</AlertDialogCancel>
                      <AlertDialogAction onClick={() => handleBulkAction('approved')}>Aprovar</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button size="sm" variant="outline" className="gap-1.5" disabled={bulkBusy}>
                      <Send className="h-3.5 w-3.5" /> Enviar
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Marcar {selectedIds.size} OC(s) como enviadas?</AlertDialogTitle>
                      <AlertDialogDescription>As OCs selecionadas passam para “Enviada ao fornecedor”.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Voltar</AlertDialogCancel>
                      <AlertDialogAction onClick={() => handleBulkAction('sent')}>Enviar</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button size="sm" variant="outline" className="gap-1.5 text-destructive" disabled={bulkBusy}>
                      <XCircle className="h-3.5 w-3.5" /> Cancelar
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Cancelar {selectedIds.size} ordem(ns) de compra?</AlertDialogTitle>
                      <AlertDialogDescription>As OCs selecionadas serão marcadas como canceladas.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Voltar</AlertDialogCancel>
                      <AlertDialogAction onClick={() => handleBulkAction('cancelled')}>Cancelar OCs</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
                {perm.canDelete && (
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button size="sm" variant="destructive" className="gap-1.5" disabled={bulkBusy}>
                      <Trash2 className="h-3.5 w-3.5" /> Excluir
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Excluir {selectedIds.size} ordem(ns) de compra?</AlertDialogTitle>
                      <AlertDialogDescription>Essa ação não pode ser desfeita.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Voltar</AlertDialogCancel>
                      <AlertDialogAction
                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        onClick={() => handleBulkAction('delete')}
                      >
                        Excluir
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
                )}
                <Button size="sm" variant="outline" className="gap-1.5" onClick={handleBulkPDF} disabled={bulkBusy}>
                  <FileDown className="h-3.5 w-3.5" /> PDF por Fornecedor
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())} disabled={bulkBusy}>Limpar seleção</Button>
              </div>
            )}

            {/* Table */}
            <Panel flush>
              <Table className="[&_td]:py-2 [&_th]:py-2">
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40 [&_th]:text-xs [&_th]:font-bold [&_th]:uppercase [&_th]:tracking-wider [&_th]:text-muted-foreground">
                    <TableHead className="w-10">
                      <Checkbox
                        checked={allFilteredSelected}
                        onCheckedChange={toggleSelectAll}
                      />
                    </TableHead>
                    <TableHead>Nº OC</TableHead>
                    <TableHead>Fornecedor</TableHead>
                    <TableHead>Itens</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Valor Total</TableHead>
                    <TableHead>Comprar até</TableHead>
                    <TableHead>Entrega prev.</TableHead>
                    <TableHead>Criada em</TableHead>
                    <TableHead>Origem</TableHead>
                    <TableHead className="text-center">Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading || (busca.recorte && !busca.pronta) ? (
                    Array.from({ length: 6 }).map((_, i) => (
                      <TableRow key={`sk-${i}`}>
                        <TableCell colSpan={11}><Skeleton className="h-8 w-full" /></TableCell>
                      </TableRow>
                    ))
                  ) : filtered.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={11} className="p-0">
                        <EmptyState
                          icon={search ? Search : ShoppingCart}
                          title={search ? `Nenhum resultado para "${search}"` : busca.recorte ? 'Nenhuma OC neste filtro' : 'Nenhuma ordem de compra encontrada'}
                          description={hasActiveFilters || busca.recorte
                            ? 'Nenhuma OC bate com os filtros atuais. Limpe os filtros para ver todas.'
                            : 'As OCs automáticas nascem na aprovação do pedido; use "Nova OC" para uma compra avulsa.'}
                          action={hasActiveFilters || busca.recorte
                            ? <Button variant="outline" size="sm" className="gap-1.5" onClick={() => { clearFilters(); busca.limpar(); }}><XIcon className="h-3.5 w-3.5" /> Limpar filtros</Button>
                            : perm.canCreate ? <Button size="sm" className="gap-1.5" onClick={() => setCreateDialogOpen(true)}><Plus className="h-4 w-4" /> Nova OC</Button> : undefined}
                        />
                      </TableCell>
                    </TableRow>
                  ) : pageOfOrders.items.map(o => {
                    const st = STATUS_MAP[o.status] || STATUS_MAP.pending;
                    const prio = motorPriority?.get(o.id);
                    const prioLabel = prio ? motorUrgencyLabel(prio) : null;
                    const today = new Date().toISOString().slice(0, 10);
                    const isOverdue = o.promised_date && o.promised_date < today && o.status !== 'received' && o.status !== 'cancelled';
                    const buyOverdue = o.purchase_by_date && o.purchase_by_date < today && o.status !== 'received' && o.status !== 'cancelled';
                    return (
                      <TableRow key={o.id} className={`hover:bg-muted/20 cursor-pointer ${selectedIds.has(o.id) ? 'bg-primary/5' : ''}`} onClick={() => setSelectedId(o.id)}>
                        <TableCell onClick={e => e.stopPropagation()}>
                          <Checkbox
                            checked={selectedIds.has(o.id)}
                            onCheckedChange={() => toggleSelect(o.id)}
                          />
                        </TableCell>
                        <TableCell className="font-mono font-semibold text-sm">
                          <div className="flex items-center gap-1.5">
                            <span>{o.order_number}</span>
                            {prioLabel && (
                              <Badge
                                variant="outline"
                                className={cn('text-xs h-4 px-1.5 font-medium', prio?.urgency === 'atrasada' ? 'border-destructive/60 text-destructive' : 'border-amber-500/60 text-amber-600')}
                                title={`Prioridade do motor #${prio?.motor_rank} · ${prio?.reason ?? ''}`}
                              >
                                {prioLabel}
                              </Badge>
                            )}
                            {prio?.over_weekly_cap && (
                              <Badge variant="outline" className="text-xs h-4 px-1.5 font-normal border-destructive/40 text-destructive" title="Passa do teto semanal de compra (Prazos do motor)">
                                Passa do teto
                              </Badge>
                            )}
                            {(() => {
                              const n = o.linked_sale_order_ids?.length ?? 0;
                              if (n === 0 && o.auto_generated) {
                                return (
                                  <Badge
                                    variant="outline"
                                    className="text-xs h-4 px-1.5 font-normal border-amber-500/50 text-amber-600"
                                    title="OC automática sem PV vinculado — vincular manualmente"
                                  >
                                    Sem PV
                                  </Badge>
                                );
                              }
                              if (n === 1) {
                                return (
                                  <Badge
                                    variant="outline"
                                    className="text-xs h-4 px-1.5 font-normal"
                                    title="1 PV vinculado — abra a OC pra ver"
                                  >
                                    1 PV
                                  </Badge>
                                );
                              }
                              if (n > 1) {
                                return (
                                  <Badge
                                    variant="outline"
                                    className="text-xs h-4 px-1.5 font-normal"
                                    title={`${n} PVs vinculados — abra a OC pra ver`}
                                  >
                                    {n} PVs
                                  </Badge>
                                );
                              }
                              return null;
                            })()}
                          </div>
                        </TableCell>
                        <TableCell>{o.supplier_name}</TableCell>
                        <TableCell><OrderItemsCell summary={itemSummaries?.get(o.id)} /></TableCell>
                        <TableCell><Badge variant={st.variant}>{st.label}</Badge></TableCell>
                        <TableCell className="text-right font-medium">{fmt(o.total_value)}</TableCell>
                        <TableCell>
                          {prio?.purchase_by_date ? (
                            <span
                              className={`flex items-center gap-1 text-sm ${prio.urgency === 'atrasada' ? 'text-destructive font-medium' : 'text-foreground'}`}
                              title={`Comprar até (motor) — ${prio.reason ?? ''}`}
                            >
                              {prio.urgency === 'atrasada' && <AlertTriangle className="h-3.5 w-3.5 shrink-0" />}
                              {format(new Date(prio.purchase_by_date + 'T12:00:00'), 'dd/MM/yyyy')}
                            </span>
                          ) : o.purchase_by_date ? (
                            <span className={`flex items-center gap-1 text-sm ${buyOverdue ? 'text-destructive font-medium' : 'text-foreground'}`} title="Comprar até esta data — backward do faturamento, descontando o lead de produção e o lead do fornecedor">
                              {buyOverdue && <AlertTriangle className="h-3.5 w-3.5 shrink-0" />}
                              {format(new Date(o.purchase_by_date + 'T12:00:00'), 'dd/MM/yyyy')}
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground/50">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {o.promised_date ? (
                            <span className={`flex items-center gap-1 text-sm ${isOverdue ? 'text-destructive font-medium' : 'text-muted-foreground'}`}>
                              {isOverdue && <AlertTriangle className="h-3.5 w-3.5 shrink-0" />}
                              {format(new Date(o.promised_date + 'T12:00:00'), 'dd/MM/yyyy')}
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground/50">—</span>
                          )}
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">{format(new Date(o.created_at), 'dd/MM/yyyy HH:mm')}</TableCell>
                        <TableCell>
                          {isCabedalPrepPurchaseOrder(o) ? (
                            <Badge variant="outline" className="gap-1 text-xs border-teal-500/40 text-teal-600"><Scissors className="h-3 w-3" />Prep. cabedal</Badge>
                          ) : o.auto_generated ? (
                            <Badge variant="outline" className="gap-1 text-xs border-amber-500/50 text-amber-600"><Zap className="h-3 w-3" />Auto</Badge>
                          ) : o.source_type === 'manual_avulsa' ? (
                            <Badge variant="outline" className="gap-1 text-xs border-primary/40 text-primary"><Receipt className="h-3 w-3" />Avulsa</Badge>
                          ) : (
                            <span className="text-xs text-muted-foreground">Manual</span>
                          )}
                        </TableCell>
                        <TableCell className="text-center" onClick={e => e.stopPropagation()}>
                          <div className="flex items-center justify-center gap-1">
                            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setSelectedId(o.id)} aria-label="Ver detalhes da ordem de compra">
                              <Eye className="h-4 w-4" />
                            </Button>
                            {o.status === 'pending' && !isArtisanalStrapPurchaseOrder(o) && (
                              <>
                                <Button variant="ghost" size="icon" className="h-8 w-8 text-green-600 hover:text-green-700" disabled={updateOrder.isPending} onClick={() => updateOrder.mutate({ id: o.id, data: { status: 'approved' } })} aria-label="Aprovar ordem de compra">
                                  <CheckCircle2 className="h-4 w-4" />
                                </Button>
                                <AlertDialog>
                                  <AlertDialogTrigger asChild>
                                    <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" disabled={updateOrder.isPending} aria-label="Cancelar ordem de compra">
                                      <XCircle className="h-4 w-4" />
                                    </Button>
                                  </AlertDialogTrigger>
                                  <AlertDialogContent>
                                    <AlertDialogHeader>
                                      <AlertDialogTitle>Cancelar a OC {o.order_number}?</AlertDialogTitle>
                                      <AlertDialogDescription>A ordem de compra será marcada como cancelada.</AlertDialogDescription>
                                    </AlertDialogHeader>
                                    <AlertDialogFooter>
                                      <AlertDialogCancel>Voltar</AlertDialogCancel>
                                      <AlertDialogAction onClick={() => updateOrder.mutate({ id: o.id, data: { status: 'cancelled' } })}>Cancelar OC</AlertDialogAction>
                                    </AlertDialogFooter>
                                  </AlertDialogContent>
                                </AlertDialog>
                              </>
                            )}
                            {o.status === 'approved' && (
                              <Button variant="ghost" size="icon" className="h-8 w-8 text-blue-600" disabled={updateOrder.isPending} onClick={() => updateOrder.mutate({ id: o.id, data: { status: 'sent' } })} aria-label="Marcar OC como enviada ao fornecedor">
                                <Send className="h-4 w-4" />
                              </Button>
                            )}
                            {perm.canDelete && (
                            <AlertDialog>
                              <AlertDialogTrigger asChild>
                                <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive/60 hover:text-destructive" aria-label="Excluir ordem de compra">
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </AlertDialogTrigger>
                              <AlertDialogContent>
                                <AlertDialogHeader>
                                  <AlertDialogTitle>Excluir ordem de compra?</AlertDialogTitle>
                                  <AlertDialogDescription>Essa ação não pode ser desfeita.</AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                  <AlertDialogCancel>Cancelar</AlertDialogCancel>
                                  <AlertDialogAction onClick={() => deleteOrder.mutate(o.id)}>Excluir</AlertDialogAction>
                                </AlertDialogFooter>
                              </AlertDialogContent>
                            </AlertDialog>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              <ListPagination
                className="mt-3"
                page={pageOfOrders.page}
                total={pageOfOrders.total}
                totalPages={pageOfOrders.totalPages}
                showPager={pageOfOrders.showPager}
                onPageChange={setListPage}
                itemLabel="OCs"
              />
            </Panel>
          </TabsContent>

          <TabsContent value="automaticas">
            <ArtisanalStrapPurchaseOrdersSurface mode="operational" />
          </TabsContent>

          <TabsContent value="solados">
            <SolePurchaseTab />
          </TabsContent>
        </Tabs>

      {selectedId && <OrderDetailDialog orderId={selectedId} onClose={closeOrderDetail} />}
       {showSummary && <PendingSummaryDialog orderIds={pendingOrders.map(o => o.id)} orders={pendingOrders} onClose={() => setShowSummary(false)} />}
       <CreatePurchaseOrderDialog open={createDialogOpen} onOpenChange={setCreateDialogOpen} />
       <LancamentoAvulsoDialog open={avulsoOpen} onOpenChange={setAvulsoOpen} mode="oc" />

       {/* Rodapé fixo de seleção: totais somados + relatório PDF das selecionadas */}
       <SelectionTotalsBar
         count={selectedIds.size}
         total={selectionSummary.total}
         paid={selectionSummary.paid}
         pending={selectionSummary.pending}
         onClear={() => setSelectedIds(new Set())}
         onGeneratePdf={() => handleGeneratePdf('selecao')}
         generating={pdfBusy}
       />
     </div>
   );
}

function OrderDetailDialog({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const { data: order } = usePurchaseOrder(orderId);
  const { data: items = [], isLoading } = usePurchaseOrderItems(orderId);
  const updateOrder = useUpdatePurchaseOrder();
  const qc = useQueryClient();
  const [editingItems, setEditingItems] = useState<Record<string, { quantity: number; unit_price: number }>>({});
  const [savingItems, setSavingItems] = useState(false);
  const [receiving, setReceiving] = useState(false);
  const [approving, setApproving] = useState(false);
  const [gradeEditorItemId, setGradeEditorItemId] = useState<string | null>(null);
  // Recebimento parcial por item (Fase C)
  const [partialItem, setPartialItem] = useState<PurchaseOrderItem | null>(null);
  const [receiveAllOpen, setReceiveAllOpen] = useState(false);
  const [partialQtyInput, setPartialQtyInput] = useState('');
  const [partialBusy, setPartialBusy] = useState(false);

  const linkedSoIds = order?.linked_sale_order_ids ?? [];
  const { data: linkedSOs = [] } = useQuery({
    queryKey: ['po_linked_sos', orderId, linkedSoIds],
    enabled: linkedSoIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('sale_orders')
        .select('id, order_number, client_order_number, status')
        .in('id', linkedSoIds as string[]);
      if (error) throw error;
      return (data || []) as Array<{ id: string; order_number: string; client_order_number: string | null; status: string }>;
    },
  });

  // Já existem parcelas de contas a pagar lançadas para esta OC?
  // `createAPEntries` é idempotente pelo token `[OC#<id>]`: no segundo caminho
  // ele detecta a parcela, avisa "Parcelas já lançadas anteriormente" e RETORNA
  // — não recalcula valor. Como nem os hooks de update (que só bloqueiam
  // received/receiving/cancelled) nem nenhum dos triggers vivos de
  // purchase_orders/_items tocam accounts_payable, editar quantidade ou preço de
  // uma OC já lançada mudava o valor da OC e deixava o financeiro com o antigo.
  const { data: apRows } = useQuery({
    queryKey: ['po_ap_exists', orderId],
    enabled: !!orderId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('accounts_payable')
        .select('id')
        .ilike('notes', `%[OC#${orderId}]%`)
        .limit(1);
      if (error) throw error;
      return (data || []) as Array<{ id: string }>;
    },
    staleTime: 30_000,
  });
  const hasLaunchedAP = (apRows?.length ?? 0) > 0;
  const displayLinkedPvStatus = useSaleOrderDisplayStatus(linkedSOs);

  if (!order) return null;

  const isArtisanal = isArtisanalStrapPurchaseOrder(order);
  // 'approved' segue editável enquanto NÃO houver parcela lançada — o caso
  // perigoso é só o de OC que já virou contas a pagar.
  const isEditable = !isArtisanal && (order.status === 'pending' || order.status === 'approved') && !hasLaunchedAP;
  // OC em estado em que dá pra receber (inclui 'parcial' p/ continuar de onde parou).
  const isReceivable = !isArtisanal && (
    order.status === 'sent' || order.status === 'approved' || order.status === 'parcial'
    || order.status === 'draft' || order.status === 'suggested' || order.status === 'pending'
  );

  const handleItemChange = (itemId: string, field: 'quantity' | 'unit_price', value: number) => {
    setEditingItems(prev => ({
      ...prev,
      [itemId]: { ...(prev[itemId] || items.find(i => i.id === itemId)!), [field]: value },
    }));
  };

  const handleSaveItems = async () => {
    if (savingItems) return;
    setSavingItems(true);
    try {
      const edits = Object.entries(editingItems).map(([itemId, data]) => ({
        item_id: itemId,
        quantity: data.quantity,
        unit_price: data.unit_price,
      }));
      await executePurchaseOrderCommand({
        command: 'edit',
        purchaseOrderId: orderId,
        expectedUpdatedAt: order.updated_at,
        payload: { items: edits },
        logicalKey: purchaseOrderLogicalKey('edit-items', orderId, JSON.stringify(edits)),
      });
      setEditingItems({});
      qc.invalidateQueries({ queryKey: ['purchase_order_items'] });
      qc.invalidateQueries({ queryKey: ['purchase_orders'] });
      toast.success('Quantidades atualizadas!');
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSavingItems(false);
    }
  };

  const resolvePaymentDays = async (): Promise<number[]> => {
    let terms: string | null = order.payment_terms ?? null;
    if (!order.quotation_award_snapshot_id) {
      if (!order.supplier_id) return [30];
      const { data: supplier } = await supabase
        .from('suppliers')
        .select('payment_terms')
        .eq('id', order.supplier_id)
        .maybeSingle();
      terms = supplier?.payment_terms ?? null;
    }
    if (!terms) return [30];
    const lower = terms.toLowerCase();
    if (lower.includes('vista') || lower.includes('avista')) return [0];
    const matched = terms.match(/\d+/g);
    return matched && matched.length > 0 ? matched.map(Number) : [30];
  };

  const handleSendToFinance = async () => {
    if (approving) return;
    setApproving(true);
    try {
      const paymentDays = await resolvePaymentDays();
      await executePurchaseOrderCommand({
        command: 'update',
        purchaseOrderId: orderId,
        expectedUpdatedAt: order.updated_at,
        payload: {
          header_patch: { status: 'approved' },
          create_payables: true,
          payment_days: paymentDays,
        },
        logicalKey: purchaseOrderLogicalKey('send-finance', orderId),
      });
      qc.invalidateQueries({ queryKey: ['purchase_orders'] });
      qc.invalidateQueries({ queryKey: ['accounts_payable'] });
      toast.success(`Aprovada — ${paymentDays.length} parcela(s) lançadas no financeiro!`);
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setApproving(false);
    }
  };

  const handleFinalize = async () => {
    if (receiving) return;
    setReceiving(true);
    // Janela do rateio da entrada (quitação automática de falta dos PVs).
    const inboundSince = inboundEntrySince();
    try {
      await preflightReceive(items);
      const paymentDays = await resolvePaymentDays();
      await executePurchaseOrderCommand({
        command: 'receive',
        purchaseOrderId: orderId,
        expectedUpdatedAt: order.updated_at,
        payload: {
          receive_all: true,
          received_date: new Date().toISOString().slice(0, 10),
          reason: `Finalização OC ${order.order_number} — ${order.supplier_name}`,
          create_payables: true,
          payment_days: paymentDays,
        },
        logicalKey: purchaseOrderLogicalKey('finalize', orderId),
      });
      qc.invalidateQueries({ queryKey: ['purchase_orders'] });
      qc.invalidateQueries({ queryKey: ['purchase_order_items'] });
      qc.invalidateQueries({ queryKey: ['mrp-needs'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['box_types'] });
      qc.invalidateQueries({ queryKey: ['box_types_stock'] });
      qc.invalidateQueries({ queryKey: ['stock_movements'] });
      qc.invalidateQueries({ queryKey: ['accounts_payable'] });
      toast.success(`OC finalizada — ${paymentDays.length} parcela(s) lançadas e estoque atualizado!`);
      void openInboundAllocationReview({ productIds: items.map((it) => it.product_id), since: inboundSince });
    } catch (err: any) {
      qc.invalidateQueries({ queryKey: ['purchase_order_items'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['box_types'] });
      qc.invalidateQueries({ queryKey: ['box_types_stock'] });
      toast.error(err.message);
    } finally {
      setReceiving(false);
    }
  };

  const handleMarkReceived = async () => {
    if (receiving) return;
    setReceiving(true);
    const inboundSince = inboundEntrySince();
    try {
      await preflightReceive(items);
      await executePurchaseOrderCommand({
        command: 'receive',
        purchaseOrderId: orderId,
        expectedUpdatedAt: order.updated_at,
        payload: {
          receive_all: true,
          received_date: new Date().toISOString().slice(0, 10),
          reason: `Recebimento OC ${order.order_number} — ${order.supplier_name}`,
        },
        logicalKey: purchaseOrderLogicalKey('receive-all', orderId),
      });
      qc.invalidateQueries({ queryKey: ['purchase_orders'] });
      qc.invalidateQueries({ queryKey: ['purchase_order_items'] });
      qc.invalidateQueries({ queryKey: ['mrp-needs'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['box_types'] });
      qc.invalidateQueries({ queryKey: ['box_types_stock'] });
      qc.invalidateQueries({ queryKey: ['stock_movements'] });
      toast.success('OC marcada como recebida — estoque atualizado!');
      void openInboundAllocationReview({ productIds: items.map((it) => it.product_id), since: inboundSince });
    } catch (err: any) {
      qc.invalidateQueries({ queryKey: ['purchase_order_items'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['box_types'] });
      qc.invalidateQueries({ queryKey: ['box_types_stock'] });
      toast.error(err.message);
    } finally {
      setReceiving(false);
    }
  };

  const handleReceiveAll = async ({ receipts, invoiceId }: { receipts: ReceiveLineDraft[]; invoiceId: string | null }) => {
    if (receiving) return;
    setReceiving(true);
    const inboundSince = inboundEntrySince();
    try {
      await preflightReceive(items);
      await executePurchaseOrderCommand({
        command: 'receive',
        purchaseOrderId: orderId,
        expectedUpdatedAt: order.updated_at,
        payload: {
          receipts: receipts.map((line) => ({
            item_id: line.itemId,
            quantity: line.quantity,
            expected_received_quantity: line.expectedReceived,
            ...(line.grade ? { grade: line.grade } : {}),
          })),
          received_date: new Date().toISOString().slice(0, 10),
          reason: `Entrada OC ${order.order_number} — ${order.supplier_name}`,
          ...(invoiceId ? { invoice_id: invoiceId } : {}),
        },
        logicalKey: purchaseOrderLogicalKey(
          'receive-selected',
          orderId,
          invoiceId ?? 'sem-nf',
          receipts.map((line) => `${line.itemId}:${line.quantity}`).sort().join('|'),
        ),
      });
      qc.invalidateQueries({ queryKey: ['purchase_orders'] });
      qc.invalidateQueries({ queryKey: ['purchase_order_items'] });
      qc.invalidateQueries({ queryKey: ['mrp-needs'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['stock_movements'] });
      toast.success(invoiceId
        ? 'Entrada feita e nota ligada à ordem.'
        : 'Entrada feita. A nota pode ser ligada depois.');
      const { refreshCabedalMotorAfterInbound } = await import('@/lib/cabedalMotorApplyClient');
      void refreshCabedalMotorAfterInbound().catch(() => undefined);
      setReceiveAllOpen(false);
      void openInboundAllocationReview({
        productIds: items.map((it) => it.product_id).filter((id): id is string => !!id),
        since: inboundSince,
      });
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setReceiving(false);
    }
  };

  // ── Recebimento PARCIAL de UM item (Fase C) ────────────────────────────────
  // Credita só o que chegou, acumula received_quantity, marca received_at ao
  // fechar e move a OC pra 'parcial' (ou 'received' quando todos os itens
  // fecharem). Só estoque — o financeiro segue no "Finalizar OC"/"Aprovar".
  // Restrito a itens SEM grade (a grade por numeração de solado seria distribuída
  // errada num recebimento parcial); solados continuam no recebimento completo.
  const handlePartialReceive = async () => {
    if (!partialItem || partialBusy) return;
    const item = partialItem;
    const already = Number(item.received_quantity ?? 0);
    const remaining = Number(item.quantity) - already;
    const qty = Number(String(partialQtyInput).replace(',', '.'));
    if (!Number.isFinite(qty) || qty <= 0) { toast.error('Informe uma quantidade maior que zero.'); return; }
    if (qty > remaining + 0.0001) { toast.error(`Máximo a receber agora: ${remaining} ${item.unit}.`); return; }
    setPartialBusy(true);
    const inboundSince = inboundEntrySince();
    try {
      const newReceived = already + qty;
      const fullyReceived = newReceived >= Number(item.quantity) - 0.0001;
      const allReceived = items.every(it =>
        it.id === item.id
          ? fullyReceived
          : (!!it.received_at || Number(it.received_quantity ?? 0) >= Number(it.quantity) - 0.0001),
      );
      await executePurchaseOrderCommand({
        command: 'receive',
        purchaseOrderId: orderId,
        expectedUpdatedAt: order.updated_at,
        payload: {
          receipts: [{
            item_id: item.id,
            quantity: qty,
            expected_received_quantity: already,
          }],
          received_date: new Date().toISOString().slice(0, 10),
          reason: `Recebimento parcial OC ${order.order_number} — ${order.supplier_name}`,
        },
        logicalKey: purchaseOrderLogicalKey('receive-partial', orderId, item.id, qty),
      });
      qc.invalidateQueries({ queryKey: ['purchase_orders'] });
      qc.invalidateQueries({ queryKey: ['purchase_order_items'] });
      qc.invalidateQueries({ queryKey: ['mrp-needs'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['box_types'] });
      qc.invalidateQueries({ queryKey: ['box_types_stock'] });
      qc.invalidateQueries({ queryKey: ['stock_movements'] });
      const restante = remaining - qty;
      toast.success(fullyReceived
        ? `Item recebido por completo${allReceived ? ' — OC recebida.' : '.'}`
        : `Recebido ${qty} ${item.unit} — faltam ${Number(restante.toFixed(3))} ${item.unit}.`);
      setPartialItem(null);
      setPartialQtyInput('');
      void openInboundAllocationReview({ productIds: [item.product_id], since: inboundSince });
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setPartialBusy(false);
    }
  };

  const st = STATUS_MAP[order.status] || STATUS_MAP.pending;
  // Total dos itens (reflete edições em aberto) — âncora visual do resumo + rodapé.
  const itemsTotal = items.reduce((s, it) => {
    const e = editingItems[it.id];
    return s + (e?.quantity ?? it.quantity) * (e?.unit_price ?? it.unit_price);
  }, 0);
  const lbl = "text-[10px] font-bold uppercase tracking-wider text-muted-foreground";

  return (
    <Dialog open onOpenChange={() => onClose()}>
      <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5 min-w-0">
              <ShoppingCart className="h-5 w-5 text-primary shrink-0" />
              <div className="min-w-0 leading-tight">
                <span className="block text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Compras · Ordem de Compra</span>
                <span className="text-xl font-extrabold tracking-tight">{order.order_number}</span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <Badge variant={st.variant}>{st.label}</Badge>
              {isCabedalPrepPurchaseOrder(order) && <Badge variant="outline" className="gap-1 text-xs border-teal-500/40 text-teal-600"><Scissors className="h-3 w-3" />Prep. cabedal</Badge>}
              {order.auto_generated && !isCabedalPrepPurchaseOrder(order) && <Badge variant="outline" className="gap-1 text-xs border-amber-500/50 text-amber-600"><Zap className="h-3 w-3" />Auto</Badge>}
              {order.source_type === 'manual_avulsa' && <Badge variant="outline" className="gap-1 text-xs border-primary/40 text-primary"><Receipt className="h-3 w-3" />Avulsa</Badge>}
              {isArtisanalStrapPurchaseOrder(order) && <Badge variant="outline" className="gap-1 text-xs border-amber-500/50 text-amber-600"><Zap className="h-3 w-3" />Tira artesanal</Badge>}
            </div>
          </DialogTitle>
          <DialogDescription className="sr-only">Detalhes, itens e recebimento da ordem de compra</DialogDescription>
        </DialogHeader>

        {isArtisanal && (
          <Panel className="border-amber-500/40 bg-amber-500/10 p-3">
            <p className="text-sm text-foreground">
              Esta OC é de tira artesanal e usa a aba Demandas automáticas — aprovação, suspensão e recebimento não passam por aqui.
            </p>
            <Link
              to="/purchase-orders?tab=automaticas"
              className="mt-2 inline-block text-xs text-primary hover:underline"
              onClick={onClose}
            >
              Abrir Demandas automáticas →
            </Link>
          </Panel>
        )}

        {/* Resumo — fornecedor + Valor Total (âncora) no topo; meta/datas abaixo. */}
        <div className="rounded-lg border border-border bg-muted/20 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-4 p-4 border-b border-border/60">
            <div className="min-w-0">
              <p className={lbl}>Fornecedor</p>
              <p className="text-lg font-bold truncate">{order.supplier_name}</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {order.auto_generated ? 'Geração automática · demanda de pedido' : order.source_type === 'manual_avulsa' ? 'Lançamento avulso' : 'Manual'}
              </p>
            </div>
            <div className="text-right shrink-0">
              <p className={lbl}>Valor Total</p>
              <p className="text-3xl font-extrabold text-primary tabular-nums leading-none">{fmt(order.total_value)}</p>
              <p className="text-xs text-muted-foreground mt-1">{items.length} {items.length === 1 ? 'item' : 'itens'}</p>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3 p-4 text-sm">
            <div>
              <p className={lbl}>Criada em</p>
              <p className="tabular-nums">{format(new Date(order.created_at), 'dd/MM/yyyy HH:mm')}</p>
            </div>
            <div>
              <p className={lbl}>Atualizada em</p>
              <p className="tabular-nums">{format(new Date(order.updated_at), 'dd/MM/yyyy HH:mm')}</p>
            </div>
            <div>
              <p className={cn(lbl, "flex items-center gap-1")}><CalendarClock className="h-3 w-3" />Prazo do Fornecedor</p>
              <Input
                type="date"
                className="mt-1 h-8 text-sm"
                value={order.promised_date || ''}
                disabled={isArtisanal}
                onChange={e => updateOrder.mutate({ id: order.id, data: { promised_date: e.target.value || null } })}
              />
            </div>
            <div>
              <p className={lbl}>Data de Recebimento</p>
              <Input
                type="date"
                className="mt-1 h-8 text-sm"
                value={order.received_date || ''}
                disabled={isArtisanal}
                onChange={e => updateOrder.mutate({ id: order.id, data: { received_date: e.target.value || null } })}
              />
            </div>
            <div className="col-span-2 sm:col-span-4">
              <p className={lbl}>Pedido(s) Vinculado(s)</p>
              {linkedSOs.length === 0 ? (
                <p className="text-sm text-muted-foreground italic mt-1">Nenhum PV vinculado.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5 mt-1">
                  {linkedSOs.map(so => (
                    <Link key={so.id} to={`/pedidos/${so.id}`} target="_blank" rel="noopener noreferrer" className="inline-flex">
                      <Badge variant="secondary" className="text-xs hover:bg-primary hover:text-primary-foreground cursor-pointer">
                        {so.order_number}
                        {so.client_order_number && <span className="ml-1 opacity-70">· #{so.client_order_number}</span>}
                        <span className="ml-1 opacity-80">· {displayLinkedPvStatus(so.id, so.status)}</span>
                      </Badge>
                    </Link>
                  ))}
                </div>
              )}
            </div>
            {order.notes && (
              <div className="col-span-2 sm:col-span-4">
                <p className={lbl}>Observações / Rastreabilidade</p>
                <p className="text-sm bg-background rounded-md p-2.5 border border-border/60 mt-1 whitespace-pre-wrap">{order.notes}</p>
              </div>
            )}
          </div>
        </div>

        <div className="mt-4">
          <div className="flex items-baseline justify-between mb-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Itens da Ordem · {items.length}</h3>
            <span className="text-xs text-muted-foreground">Total <strong className="text-foreground tabular-nums">{fmt(itemsTotal)}</strong></span>
          </div>
          <div className="rounded-lg border overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40 [&_th]:text-xs [&_th]:font-bold [&_th]:uppercase [&_th]:tracking-wider [&_th]:text-muted-foreground">
                  <TableHead>Material</TableHead>
                  <TableHead className="text-center">Estoque Atual</TableHead>
                  <TableHead className="text-center">Sugerido</TableHead>
                  <TableHead className="text-center">Quantidade</TableHead>
                  <TableHead className="text-right">Preço Un.</TableHead>
                  <TableHead className="text-right">Subtotal</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow><TableCell colSpan={6} className="text-center py-4">Carregando...</TableCell></TableRow>
                ) : items.map(item => {
                  const edited = editingItems[item.id];
                  const qty = edited?.quantity ?? item.quantity;
                  const price = edited?.unit_price ?? item.unit_price;
                  return (
                    <TableRow key={item.id}>
                      <TableCell>
                        <p className="font-medium text-sm">{item.product?.name}</p>
                        <p className="text-xs text-muted-foreground">SKU: {item.product?.sku} • {item.unit}</p>
                        {item.product?.supplier_color_code && (
                          <p className="text-xs text-muted-foreground">Cód. fornecedor: <span className="font-mono">{item.product.supplier_color_code}</span></p>
                        )}
                        {item.color && <p className="text-xs text-muted-foreground">Cor: {item.color}</p>}
                        {item.product?.category === 'Solado' && isEditable && (
                          (!item.grade || Object.keys(item.grade as any).length === 0) ? (
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-6 mt-1 text-xs text-amber-600 border-amber-500/40 hover:text-amber-700"
                              onClick={() => setGradeEditorItemId(item.id)}
                            >
                              <Footprints className="h-3 w-3 mr-1" />
                              Distribuir por numeração
                            </Button>
                          ) : (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-6 mt-1 text-xs text-muted-foreground hover:text-foreground"
                              onClick={() => setGradeEditorItemId(item.id)}
                            >
                              Editar grade
                            </Button>
                          )
                        )}
                      </TableCell>
                      <TableCell className="text-center">
                        <span>{item.current_stock}</span>
                      </TableCell>
                      <TableCell className="text-center text-muted-foreground">{item.suggested_quantity}</TableCell>
                      <TableCell className="text-center">
                        {isEditable ? (
                          <Input
                            type="number"
                            min={1}
                            className="w-20 mx-auto text-center h-8"
                            value={qty}
                            onChange={e => handleItemChange(item.id, 'quantity', Number(e.target.value))}
                          />
                        ) : (
                          <span className="font-semibold">{qty}</span>
                        )}
                        {(() => {
                          const recv = Number(item.received_quantity ?? 0);
                          const remaining = Number(item.quantity) - recv;
                          const hasGrade = !!item.grade && Object.keys(item.grade as any).filter(k => !k.startsWith('_')).length > 0;
                          const fullyReceived = !!item.received_at || remaining <= 0.0001;
                          const canPartial = isReceivable && !hasGrade && !fullyReceived && remaining > 0.0001;
                          return (
                            <>
                              {(recv > 0 || fullyReceived) && (
                                <div className={cn('mt-1 text-xs flex items-center justify-center gap-1',
                                  fullyReceived ? 'text-green-700 dark:text-green-400' : 'text-amber-700 dark:text-amber-400')}>
                                  {fullyReceived ? <CheckCircle2 className="h-3 w-3" /> : <Package className="h-3 w-3" />}
                                  Recebido {Number(recv.toFixed(3))}/{item.quantity}
                                </div>
                              )}
                              {canPartial && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-6 mt-1 text-xs gap-1"
                                  onClick={() => { setPartialItem(item); setPartialQtyInput(String(Number(remaining.toFixed(3)))); }}
                                >
                                  <Package className="h-3 w-3" /> {recv > 0 ? 'Receber mais' : 'Receber parcial'}
                                </Button>
                              )}
                            </>
                          );
                        })()}
                      </TableCell>
                      <TableCell className="text-right">
                        {isEditable ? (
                          <Input
                            type="number"
                            step="0.01"
                            min={0}
                            className="w-24 ml-auto text-right h-8"
                            value={price}
                            onChange={e => handleItemChange(item.id, 'unit_price', Number(e.target.value))}
                          />
                        ) : (
                          fmt(price)
                        )}
                      </TableCell>
                      <TableCell className="text-right font-medium">{fmt(qty * price)}</TableCell>
                    </TableRow>
                  );
                })}
                {!isLoading && items.length > 0 && (
                  <TableRow className="bg-muted/30 border-t-2 border-border font-bold hover:bg-muted/30">
                    <TableCell colSpan={5} className="text-right text-[11px] uppercase tracking-wider text-muted-foreground">Total da Ordem</TableCell>
                    <TableCell className="text-right text-base text-primary tabular-nums">{fmt(itemsTotal)}</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </div>

        {/* Matriz de Numeração × Cor — exibida quando há itens com grade
            (típico de OC auto-gerada por demanda de PV). Mesmo formato da
            ficha de operador: colunas = numeração, linhas = cor do solado. */}
        {(() => {
          const gradeItems = items.filter(it => it.grade && Object.keys(it.grade as any).length > 0);
          if (gradeItems.length === 0) return null;

          const allSizesSet = new Set<string>();
          for (const it of gradeItems) {
            Object.keys(it.grade as any).forEach(s => allSizesSet.add(s));
          }
          const allSizes = Array.from(allSizesSet).sort((a, b) => {
            const na = parseFloat(a.split('/')[0]);
            const nb = parseFloat(b.split('/')[0]);
            return isNaN(na) || isNaN(nb) ? a.localeCompare(b) : na - nb;
          });

          const sizeTotals: Record<string, number> = {};
          let grandTotal = 0;
          for (const it of gradeItems) {
            const g = (it.grade as Record<string, number>) || {};
            for (const s of allSizes) {
              const v = Number(g[s]) || 0;
              sizeTotals[s] = (sizeTotals[s] || 0) + v;
              grandTotal += v;
            }
          }

          return (
            <div className="mt-4">
              <h3 className="text-sm font-semibold mb-2 flex items-center gap-2">
                Demanda por Numeração × Cor
                <Badge variant="secondary" className="text-xs">
                  {grandTotal} pares · {allSizes.length} numerações · {gradeItems.length} cor{gradeItems.length !== 1 ? 'es' : ''}
                </Badge>
              </h3>
              <div className="rounded-lg border overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40 hover:bg-muted/40 [&_th]:text-xs [&_th]:font-bold [&_th]:uppercase [&_th]:tracking-wider [&_th]:text-muted-foreground">
                      <TableHead className="min-w-[180px]">Solado</TableHead>
                      <TableHead className="min-w-[100px]">Cor</TableHead>
                      {allSizes.map(s => (
                        <TableHead key={s} className="text-center w-12 font-mono">{s}</TableHead>
                      ))}
                      <TableHead className="text-right w-20">Total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {gradeItems.map(it => {
                      const g = (it.grade as Record<string, number>) || {};
                      const rowTotal = allSizes.reduce((s, sz) => s + (Number(g[sz]) || 0), 0);
                      return (
                        <TableRow key={`grade-${it.id}`}>
                          <TableCell className="font-medium">{it.product?.name || '—'}</TableCell>
                          <TableCell>
                            {it.color
                              ? <Badge variant="outline" className="text-xs">{it.color}</Badge>
                              : <span className="text-muted-foreground text-xs">—</span>}
                          </TableCell>
                          {allSizes.map(s => {
                            const v = Number(g[s]) || 0;
                            return (
                              <TableCell
                                key={s}
                                className={`text-center font-mono ${v > 0 ? 'font-bold' : 'text-muted-foreground/40'}`}
                              >
                                {v > 0 ? v : '·'}
                              </TableCell>
                            );
                          })}
                          <TableCell className="text-right font-mono font-bold">
                            {rowTotal} <span className="text-muted-foreground text-xs font-normal">par</span>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                    <TableRow className="bg-muted/30 font-bold border-t-2">
                      <TableCell className="text-xs uppercase tracking-wider text-muted-foreground" colSpan={2}>
                        Total por numeração
                      </TableCell>
                      {allSizes.map(s => (
                        <TableCell key={s} className="text-center font-mono font-bold">
                          {sizeTotals[s] > 0 ? sizeTotals[s] : '·'}
                        </TableCell>
                      ))}
                      <TableCell className="text-right font-mono font-bold">
                        {grandTotal} <span className="text-muted-foreground text-xs font-normal">par</span>
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            </div>
          );
        })()}

        <DialogFooter className="gap-2 mt-4">
          <Button variant="outline" className="gap-1" onClick={() => printPurchaseOrderGrouped(order, items)}>
            <FileText className="h-4 w-4" /> PDF Agrupado
          </Button>
          {isEditable && Object.keys(editingItems).length > 0 && (
              <Button onClick={handleSaveItems} disabled={savingItems}>
              Salvar Alterações
            </Button>
          )}
          {order.status === 'pending' && (
            <Button variant="default" className="gap-1" onClick={handleSendToFinance} disabled={approving}>
              {approving
                ? <><Loader2 className="h-4 w-4 animate-spin" /> Processando...</>
                : <><CheckCircle2 className="h-4 w-4" /> Aprovar e Lançar Financeiro</>}
            </Button>
          )}
          {isReceivable && (
            <>
              <Button variant="outline" className="gap-1" onClick={() => setReceiveAllOpen(true)} disabled={receiving}>
                {receiving
                  ? <><Loader2 className="h-4 w-4 animate-spin" /> Processando...</>
                  : <><CheckCircle2 className="h-4 w-4" /> Dar entrada</>}
              </Button>
              <Button variant="default" className="gap-1 bg-emerald-600 hover:bg-emerald-700" onClick={handleFinalize} disabled={receiving}>
                {receiving
                  ? <><Loader2 className="h-4 w-4 animate-spin" /> Processando...</>
                  : <><CheckCircle2 className="h-4 w-4" /> Finalizar OC (estoque + financeiro)</>}
              </Button>
            </>
          )}
        </DialogFooter>

        {gradeEditorItemId && (() => {
          const target = items.find(i => i.id === gradeEditorItemId);
          if (!target) return null;
          const sg = (target.product?.stock_grade || {}) as Record<string, unknown>;
          const sizes = Object.keys(sg)
            .filter(k => !k.startsWith('_'))
            .sort((a, b) => {
              const na = parseFloat(a.split('/')[0]);
              const nb = parseFloat(b.split('/')[0]);
              return isNaN(na) || isNaN(nb) ? a.localeCompare(b) : na - nb;
            });
          return (
            <SoleGradeEditorDialog
              open
              onOpenChange={(open) => !open && setGradeEditorItemId(null)}
              itemId={target.id}
              productName={target.product?.name || '—'}
              productColor={target.color || target.product?.color}
              totalQuantity={target.quantity}
              availableSizes={sizes}
              currentGrade={(target.grade as Record<string, number>) || null}
              linkedSaleOrderIds={linkedSoIds}
              itemColor={target.color || target.product?.color}
            />
          );
        })()}

        <PurchaseOrderReceiveDialog
          open={receiveAllOpen}
          onOpenChange={setReceiveAllOpen}
          orderNumber={order.order_number}
          orderStatus={order.status}
          items={items}
          busy={receiving}
          onConfirm={handleReceiveAll}
        />

        {/* Recebimento parcial de um item (Fase C) */}
        {partialItem && (() => {
          const recv = Number(partialItem.received_quantity ?? 0);
          const remaining = Number(partialItem.quantity) - recv;
          return (
            <Dialog open onOpenChange={(o) => { if (!o) { setPartialItem(null); setPartialQtyInput(''); } }}>
              <DialogContent className="max-w-sm">
                <DialogHeader>
                  <DialogTitle>Receber parcial</DialogTitle>
                  <DialogDescription>
                    {partialItem.product?.name} — pedido {partialItem.quantity} {partialItem.unit}
                    {recv > 0 ? `, já recebido ${Number(recv.toFixed(3))} ${partialItem.unit}` : ''}.
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-2">
                  <Label htmlFor="partial-qty">Quantidade recebida agora ({partialItem.unit})</Label>
                  <Input
                    id="partial-qty"
                    type="number"
                    step="0.01"
                    min={0}
                    max={remaining}
                    value={partialQtyInput}
                    onChange={e => setPartialQtyInput(e.target.value)}
                    autoFocus
                  />
                  <p className="text-xs text-muted-foreground">
                    Falta receber: {Number(remaining.toFixed(3))} {partialItem.unit}. Credita só o estoque —
                    o financeiro segue no “Finalizar OC”.
                  </p>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => { setPartialItem(null); setPartialQtyInput(''); }} disabled={partialBusy}>
                    Cancelar
                  </Button>
                  <Button onClick={handlePartialReceive} disabled={partialBusy} className="gap-1">
                    {partialBusy
                      ? <><Loader2 className="h-4 w-4 animate-spin" /> Recebendo...</>
                      : <><CheckCircle2 className="h-4 w-4" /> Confirmar</>}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          );
        })()}
      </DialogContent>
    </Dialog>
  );
}

// --- Classify items into groups, with "Tira" items always first ---
function classifyGroup(name: string): string {
  const n = name.toLowerCase();
  if (n.includes('tira') || n.includes('strap')) return '1_Tiras';
  if (n.includes('cola') || n.includes('adesivo')) return '2_Colas';
  if (n.includes('napa') || n.includes('couro')) return '3_Napas / Couros';
  if (n.includes('solado') || n.includes('sola')) return '4_Solados';
  if (n.includes('palmilha')) return '5_Palmilhas';
  if (n.includes('forro')) return '6_Forrações';
  if (n.includes('embalagem') || n.includes('caixa')) return '7_Embalagens';
  return '8_Outros';
}

type SummaryItem = {
  productName: string;
  sku: string;
  unit: string;
  totalQty: number;
  avgPrice: number;
  totalValue: number;
  fromOrders: string[];
};

// PurchaseOrder agora importado no topo do arquivo (era re-importado aqui).
// useQuery já importado no topo; re-import causava SyntaxError "Identifier
// 'useQuery' has already been declared" — auditoria visual 24/05/2026.

function PendingSummaryDialog({ orderIds, orders, onClose }: { orderIds: string[]; orders: PurchaseOrder[]; onClose: () => void }) {
  const { data: allItems = [], isLoading } = useQuery({
    queryKey: ['pending_summary_items', orderIds],
    enabled: orderIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('purchase_order_items')
        .select('*')
        .in('purchase_order_id', orderIds);
      if (error) throw error;

      const productIds = [...new Set(data.map((i) => i.product_id).filter(Boolean))] as string[];
      const boxTypeIds = [...new Set(data.map((i) => i.box_type_id).filter(Boolean))] as string[];
      let products: Array<{ id: string; name: string; sku: string | null; category: string | null }> = [];
      let boxTypes: Array<{ id: string; nome: string; tipo: string | null }> = [];
      if (productIds.length > 0) {
        const result = await supabase.from('products').select('id, name, sku, category').in('id', productIds);
        if (result.error) throw result.error;
        products = result.data || [];
      }
      if (boxTypeIds.length > 0) {
        const result = await supabase.from('box_types').select('id, nome, tipo').in('id', boxTypeIds);
        if (result.error) throw result.error;
        boxTypes = result.data || [];
      }

      const productMap = new Map((products || []).map(p => [p.id, p]));
      const boxTypeMap = new Map((boxTypes || []).map(box => [box.id, {
        name: box.nome,
        sku: '',
        category: 'Embalagem',
      }]));
      return data.map((item: any) => ({
        ...item,
        product: productMap.get(item.product_id)
          || boxTypeMap.get(item.box_type_id)
          || { name: '?', sku: '?', category: '?' },
      }));
    },
  });

  const orderMap = new Map(orders.map(o => [o.id, o]));

  // Group by product, then by category
  const grouped = useMemo(() => {
    const byProduct = new Map<string, SummaryItem>();

    for (const item of allItems) {
      const key = item.product_id || `box:${item.box_type_id}`;
      const existing = byProduct.get(key);
      const orderNum = orderMap.get(item.purchase_order_id)?.order_number || '?';

      if (existing) {
        existing.totalQty += item.quantity;
        existing.totalValue += item.quantity * item.unit_price;
        existing.avgPrice = existing.totalQty > 0 ? existing.totalValue / existing.totalQty : 0;
        if (!existing.fromOrders.includes(orderNum)) existing.fromOrders.push(orderNum);
      } else {
        byProduct.set(key, {
          productName: item.product?.name || '?',
          sku: item.product?.sku || '?',
          unit: item.unit || 'un',
          totalQty: item.quantity,
          avgPrice: item.unit_price,
          totalValue: item.quantity * item.unit_price,
          fromOrders: [orderNum],
        });
      }
    }

    // Group by category
    const byGroup = new Map<string, SummaryItem[]>();
    for (const item of byProduct.values()) {
      const group = classifyGroup(item.productName);
      if (!byGroup.has(group)) byGroup.set(group, []);
      byGroup.get(group)!.push(item);
    }

    // Sort groups, sort items within each group
    const sorted = [...byGroup.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    for (const [, items] of sorted) {
      items.sort((a, b) => a.productName.localeCompare(b.productName));
    }

    return sorted;
  }, [allItems, orders]);

  const grandTotal = allItems.reduce((s: number, i: any) => s + i.quantity * i.unit_price, 0);

  const handlePrintPDF = () => {
    const today = format(new Date(), 'dd/MM/yyyy');
    const groupsHtml = grouped.map(([groupKey, items]) => {
      const label = groupKey.replace(/^\d_/, '');
      const groupTotal = items.reduce((s, i) => s + i.totalValue, 0);
      const rows = items.map(item => `
        <tr>
          <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:500">${item.productName}</td>
          <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-family:monospace;font-size:11px;color:#6b7280">${item.sku}</td>
          <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;text-align:center;font-weight:600">${item.totalQty} ${item.unit}</td>
          <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;text-align:right">${fmt(item.avgPrice)}</td>
          <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;text-align:right;font-weight:600">${fmt(item.totalValue)}</td>
          <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-size:11px;color:#6b7280">${item.fromOrders.join(', ')}</td>
        </tr>
      `).join('');

      return `
        <div style="margin-bottom:20px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <h3 style="margin:0;font-size:14px;font-weight:700;color:#1e40af">${label}</h3>
            <span style="font-size:12px;color:#6b7280">Subtotal: ${fmt(groupTotal)}</span>
          </div>
          <table style="width:100%;border-collapse:collapse;border:1px solid #d1d5db;border-radius:6px;overflow:hidden;font-size:13px">
            <thead>
              <tr style="background:#f3f4f6">
                <th style="padding:8px;text-align:left;font-weight:600;border-bottom:2px solid #d1d5db">Material</th>
                <th style="padding:8px;text-align:left;font-weight:600;border-bottom:2px solid #d1d5db">SKU</th>
                <th style="padding:8px;text-align:center;font-weight:600;border-bottom:2px solid #d1d5db">Qtd Total</th>
                <th style="padding:8px;text-align:right;font-weight:600;border-bottom:2px solid #d1d5db">Preço Médio</th>
                <th style="padding:8px;text-align:right;font-weight:600;border-bottom:2px solid #d1d5db">Valor</th>
                <th style="padding:8px;text-align:left;font-weight:600;border-bottom:2px solid #d1d5db">OCs</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
    }).join('');

    const ocsList = orders.map(o => `${o.order_number} — ${o.supplier_name}`).join(' • ');

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Resumo Detalhado OCs</title>
      <style>
        @page { size: A4 landscape; margin: 5mm 6mm; }
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1f2937; margin: 0; padding: 0; }
        @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
      </style>
    </head><body>
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:24px;border-bottom:3px solid #1e40af;padding-bottom:12px">
        <div>
          <h1 style="margin:0;font-size:22px;color:#1e40af">Resumo Detalhado — Ordens de Compra</h1>
          <p style="margin:4px 0 0;font-size:12px;color:#6b7280">${orderIds.length} ordens pendentes • Gerado em ${today}</p>
          <p style="margin:4px 0 0;font-size:11px;color:#9ca3af">${ocsList}</p>
        </div>
        <div style="text-align:right">
          <p style="margin:0;font-size:11px;color:#6b7280">Total Geral</p>
          <p style="margin:0;font-size:20px;font-weight:700;color:#1e40af">${fmt(grandTotal)}</p>
        </div>
      </div>
      ${groupsHtml}
      <div style="display:flex;justify-content:flex-end;border-top:2px solid #1e40af;padding-top:10px;margin-top:10px">
        <p style="margin:0;font-size:16px;font-weight:700;color:#1e40af">Total Geral: ${fmt(grandTotal)}</p>
      </div>
    </body></html>`;

    const iframe = document.createElement('iframe');
    applyPrintSandbox(iframe); // T6: HTML de impressão sem <script> (ver htmlUtils)
    iframe.style.position = 'fixed';
    iframe.style.left = '-9999px';
    iframe.style.width = '1100px';
    iframe.style.height = '800px';
    document.body.appendChild(iframe);
    iframe.srcdoc = html;
    iframe.onload = () => {
      setTimeout(() => {
        iframe.contentWindow?.print();
        setTimeout(() => document.body.removeChild(iframe), 3000);
      }, 300);
    };
  };

  return (
    <Dialog open onOpenChange={() => onClose()}>
      <DialogContent className="sm:max-w-5xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <ClipboardList className="h-5 w-5 text-primary" />
            Resumo Detalhado — Ordens Pendentes ({orderIds.length})
          </DialogTitle>
          <DialogDescription>Itens agregados das ordens pendentes, agrupados por categoria.</DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <p className="text-center py-8 text-muted-foreground">Carregando itens...</p>
        ) : grouped.length === 0 ? (
          <p className="text-center py-8 text-muted-foreground">Nenhum item encontrado</p>
        ) : (
          <div className="space-y-4">
            {grouped.map(([groupKey, items]) => {
              const label = groupKey.replace(/^\d_/, '');
              const groupTotal = items.reduce((s, i) => s + i.totalValue, 0);
              return (
                <div key={groupKey}>
                  <div className="flex items-center justify-between mb-1">
                    <h3 className="text-sm font-bold text-primary">{label}</h3>
                    <span className="text-xs font-medium text-muted-foreground">Subtotal: {fmt(groupTotal)}</span>
                  </div>
                  <div className="rounded-lg border overflow-hidden">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/40 hover:bg-muted/40 [&_th]:text-xs [&_th]:font-bold [&_th]:uppercase [&_th]:tracking-wider [&_th]:text-muted-foreground">
                          <TableHead>Material</TableHead>
                          <TableHead>SKU</TableHead>
                          <TableHead className="text-center">Qtd Total</TableHead>
                          <TableHead className="text-right">Preço Médio</TableHead>
                          <TableHead className="text-right">Valor</TableHead>
                          <TableHead>OCs</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {items.map((item, idx) => (
                          <TableRow key={idx}>
                            <TableCell className="font-medium text-sm">{item.productName}</TableCell>
                            <TableCell className="text-xs text-muted-foreground font-mono">{item.sku}</TableCell>
                            <TableCell className="text-center font-semibold">{item.totalQty} {item.unit}</TableCell>
                            <TableCell className="text-right">{fmt(item.avgPrice)}</TableCell>
                            <TableCell className="text-right font-medium">{fmt(item.totalValue)}</TableCell>
                            <TableCell className="text-xs text-muted-foreground">{item.fromOrders.join(', ')}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              );
            })}

            <div className="flex justify-end pt-2 border-t">
              <p className="text-sm font-bold">Total Geral: {fmt(grandTotal)}</p>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={handlePrintPDF} disabled={grouped.length === 0}>
            <FileText className="h-4 w-4" /> Gerar PDF
          </Button>
          <Button variant="outline" onClick={onClose}>Fechar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
