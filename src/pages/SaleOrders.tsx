import { parseDateOnly } from '@/lib/dateOnly';
import { useState, useMemo, useEffect, useRef, lazy, Suspense, type ReactNode } from 'react';
import { useIsMobile } from '@/hooks/use-mobile';
import { ListPagination } from '@/components/ui/list-pagination';
import { PAGE_SIZE, paginateInMemory } from '@/lib/pagination';
import {
  STATUS_OPTIONS,
  FILTER_STATUS_OPTIONS,
  STATUS_TRANSITION_OPTIONS,
  STATUS_COLORS,
  STATUS_DOT,
  STATUS_BAND,
  TERMINAL_BILLED_STATUSES,
  INFANTIL_ORDER_NUMBER_CLASS,
  SORT_ACCESSORS,
  formatSaleOrderCurrency as formatCurrency,
  formatSaleOrderDate as formatDate,
  formatSaleOrderDateShort as formatDateShort,
  type SortKey,
} from '@/components/sale-orders/saleOrderListConstants';
import { SaleOrderSortHead as SortHead } from '@/components/sale-orders/SaleOrderSortHead';
import { SaleOrderMobileCard } from '@/components/sale-orders/SaleOrderMobileCard';
import { SaleOrderFloorProgressSummary } from '@/components/sale-orders/SaleOrderFloorProgressSummary';
import { SaleOrderMaterialShortageBadge } from '@/components/sale-orders/SaleOrderMaterialShortageBadge';
import {
  EMPTY_MATERIAL_SHORTAGES,
  saleOrderShowsMaterialShortage,
  useSaleOrderMaterialShortages,
} from '@/hooks/useSaleOrderMaterialShortages';
import {
  EMPTY_GATE_BLOCKS,
  saleOrderShowsGateBlocks,
  useSaleOrderGateBlocks,
} from '@/hooks/useSaleOrderGateBlocks';
import { SaleOrderGateBlockBadge } from '@/components/sale-orders/SaleOrderGateBlockBadge';
import { SaleOrderAtelierProductionHoldBadge } from '@/components/sale-orders/SaleOrderAtelierProductionHoldBadge';
import { useReleasePreproduction } from '@/hooks/useReleasePreproduction';
import { SaleOrderCabedalHoldPanel } from '@/components/sale-orders/SaleOrderCabedalHoldPanel';
import {
  saleOrderAwaitsCabedal,
  saleOrderDisplayStatus,
  saleOrderMatchesStatusFilter,
} from '@/lib/saleOrderCabedalHold';
import {
  EMPTY_ATELIER_PRODUCTION_HOLDS,
  saleOrderShowsAtelierProductionHold,
  useSaleOrderAtelierProductionHolds,
} from '@/hooks/useSaleOrderAtelierProductionHolds';
import {
  useMinBillingMap,
  useRefreshMinBillingInBackground,
  EMPTY_MIN_BILLING_MAP,
  EMPTY_STALE_IDS,
} from '@/hooks/useMinBillingMap';
import { useMotorPositions } from '@/hooks/useMotorPositions';
import {
  EMPTY_FLOOR_PROGRESS_MAP,
  saleOrderShowsFloorProgress,
  useSaleOrdersFloorProgress,
} from '@/hooks/useSaleOrdersFloorProgress';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useDebounce } from 'use-debounce';
import {
  loadPvConsumption,
  pvConsumptionPath,
  pvConsumptionQueryKey,
  PV_CONSUMPTION_STALE_MS,
} from '@/lib/pvConsumption';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { usePersistedState } from '@/hooks/usePersistedState';
import PendenciasView from '@/components/sale-orders/PendenciasView';
import { abrirJanelaImpressao } from '@/lib/taloesImpressao';
import { urlFichaAcompanhamento } from '@/lib/fichaAcompanhamento';
import { ArrowUp, ArrowsDownUp, Baby, Barcode, Buildings, ShoppingCart, Plus, CircleNotch as Loader2, Copy, Printer, Factory, PencilSimple as Pencil, FileText, Funnel as Filter, X, MagnifyingGlass as Search, Package, Clock, CaretDown, ChartBar as BarChart3, ClipboardText as ClipboardList, ArrowsClockwise as RefreshCw, Tag, SquaresFour as LayoutDashboard, Lightning as Zap, FileXls as FileSpreadsheet, Receipt, XCircle, CheckCircle, Check, CheckSquare, Download, TrendUp as TrendingUp, Warning as AlertTriangle, ArrowCounterClockwise as RotateCcw, HandPalm as Hand, UploadSimple as Upload, Trash as Trash2, ListChecks, ArrowSquareOut as ExternalLink, DotsThree, Images } from '@phosphor-icons/react';
import { useMarqueeSelection } from '@/hooks/useMarqueeSelection';
import { BulkActionsBar, MarqueeOverlay } from '@/components/ui/bulk-actions-bar';
import { cn } from "@/lib/utils";
// ⚠ Estes dialogs são `lazy` E têm guarda de montagem no JSX. As duas coisas:
// `lazy` sozinho não adia nada quando o componente é renderizado
// incondicionalmente com open={false} — o React monta, o chunk é buscado no
// primeiro paint e o ganho é zero. (auditoria PV 07/08/2026)
const MarginDialog = lazy(() => import('@/components/sale-orders/MarginDialog'));
const OrderPhotosDialog = lazy(() => import('@/components/sale-orders/OrderPhotosDialog'));
const OperatorFichasDialog = lazy(() => import('@/components/sale-orders/OperatorFichasDialog'));
const PostApprovalCabedalDistributeScreen = lazy(() =>
  import('@/components/sale-orders/PostApprovalCabedalDistributeScreen').then((m) => ({
    default: m.PostApprovalCabedalDistributeScreen,
  })),
);
import PurchaseOrdersForPvCard from '@/components/purchase/PurchaseOrdersForPvCard';
import { PvOutdatedBadge } from '@/components/sale-orders/PvOutdatedBadge';
import { RevertInvoiceButton } from '@/components/sale-orders/RevertInvoiceButton';
import SummaryConsumptionPanel from '@/components/sale-orders/SummaryConsumptionPanel';
import type { SaleOrderReadinessCorrectionTarget } from '@/components/sale-orders/SaleOrderReadinessCorrectionDialog';
const SaleOrderReadinessCorrectionDialog = lazy(() => import('@/components/sale-orders/SaleOrderReadinessCorrectionDialog'));
import type { AdminCompensatoryCancelTarget } from '@/components/sale-orders/AdminCompensatoryCancelDialog';
const AdminCompensatoryCancelDialog = lazy(() => import('@/components/sale-orders/AdminCompensatoryCancelDialog'));
const SaleOrdersOverviewDialog = lazy(() => import('@/components/sale-orders/SaleOrdersOverviewDialog'));
import DeleteConfirmButton from '@/components/ui/delete-confirm-button';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { SearchInput } from '@/components/ui/search-input';
import { SmartSearch, SmartSearchSuggestion } from '@/components/ui/smart-search';
import { HighlightMatch } from '@/components/ui/highlight-match';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { ZoomableImage } from '@/components/ui/image-lightbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { MaterialReservationErrorBadge } from '@/components/orders/MaterialReservationErrorBadge';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  useSaleOrders,
  useSaleOrderAllItems,
  useCreateSaleOrder,
  useDeleteSaleOrder,
  softDeleteSaleOrderWithBusyRetry,
  useUpdateSaleOrderStatus,
  useRetrySaleOrderMaterialization,
  useDiscardSaleOrderMaterialization,
  useResyncOPsFromSheets,
  useResyncOPsFromPV,
  useCommitPickingForSaleOrder,
  useRealtimeSaleOrders,
  ORDER_TYPE_LABELS,
  PACKAGING_MODE_LABELS,
  PACKAGING_MODE_CANONICAL,
  type PackagingMode,
} from '@/hooks/useSaleOrders';
import {
  applyBulkPackagingModeChange,
  filterBulkPackagingEligibleIds,
  isCanonicalPackagingMode,
} from '@/lib/bulkPackagingMode';
import DuplicateToStoresDialog from '@/components/sales/DuplicateToStoresDialog';
import {
  executeSaleOrderCommand,
  formatSaleOrderSoftDeleteError,
  preflightSaleOrderCommand,
  SALE_ORDER_PZ103_LIST_MESSAGE,
  SaleOrderReadinessBlockedError,
  saleOrderMaterializationRetryBlocked,
  shouldOfferAdminCompensatoryCancel,
} from '@/lib/saleOrderCommand';
import { invalidateSaleOrders } from '@/lib/queryKeys';
import { useTechnicalSheetsLite } from '@/hooks/useTechnicalSheets';
import { useClients, useEconomicGroups } from '@/hooks/useClients';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
const ImportClientsDialog = lazy(() => import('@/components/clients/ImportClientsDialog').then(m => ({ default: m.ImportClientsDialog })));
// BulkNfeDialog arrasta NfePreviewPanel junto — por isso ele também é lazy.
const BulkNfeDialog = lazy(() => import('@/components/nfe/BulkNfeDialog').then(m => ({ default: m.BulkNfeDialog })));
import { useAuth } from '@/hooks/useAuth';
import { useIsAdmin } from '@/hooks/useUserManagement';
import { useAccessControl, useCan } from '@/hooks/useAccessControl';
import { useEmitNfe, useNfeEmitidas, useCheckNfeStatus, useCancelNfe, useCompanies } from '@/hooks/useNfe';
const NfeDevolucaoDialog = lazy(() => import('@/components/nfe/NfeDevolucaoDialog').then(m => ({ default: m.NfeDevolucaoDialog })));
const NfeViewerDialog = lazy(() => import('@/components/nfe/NfeViewerDialog').then(m => ({ default: m.NfeViewerDialog })));
const NfePreviewDialog = lazy(() => import('@/components/nfe/NfePreviewDialog').then(m => ({ default: m.NfePreviewDialog })));
import type { NfeEmitida } from '@/hooks/useNfe';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRepresentatives } from '@/hooks/useRepresentatives';
import { printHtml, buildSaleOrderHtmlWithData, printSaleOrderPdf, fetchCompanySettings } from '@/lib/printOrder';
import { printAllSectorsForSaleOrder } from '@/lib/printSaleOrderOPs';
import { todayISO } from '@/lib/date';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { TableSkeleton } from '@/components/layout/PageSkeleton';
import { getValidNextStatuses } from '@/lib/saleOrderStateMachine';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/empty-state';
import { normalizeForSearch, searchMatchesAllTerms, splitSearchTerms, rankBySearchScore } from '@/lib/searchUtils';
import {
  classifyOrderSearch,
  collectKnownOrderCodes,
  findIdsMatchingOrderCodes,
  looksLikeOrderCodeList,
  orderCodeExactMatch,
  parseOrderCodeList,
  type OrderSearchItemFields,
} from '@/lib/orderCodeSearch';
import { confirmIfHiddenSelection } from '@/lib/confirmHiddenSelection';
import { safeUrlAttr } from '@/lib/htmlUtils';
import SalesOperationsRail, { SalesOperationsRailSkeleton } from '@/components/sale-orders/SalesOperationsRail';

interface ForceProductionCommandResponse {
  ok: boolean;
  error?: { message?: string };
  result?: {
    created_ops?: number;
    updated_ops?: number;
    created_stages?: number;
  };
}

export default function SaleOrders() {
  const { data: orders = [], isLoading, isError, error } = useSaleOrders();
  const { data: allSaleItems = [] } = useSaleOrderAllItems();
  // Só PVs ativos: terminais (Faturado/Expedido/Concluído/Finalizado s/ NF/Cancelado)
  // nunca são inviáveis — pagar compute_min_billing_date por eles é desperdício.
  // Mesmo predicado usado em `activeCount` e no cálculo de `isInfeasible`.
  const activeSaleOrderIds = useMemo(
    () => orders
      .filter(o => !TERMINAL_BILLED_STATUSES.includes(o.status) && o.status !== 'Cancelado')
      .map(o => o.id),
    [orders],
  );
  const { data: minBillingData } = useMinBillingMap(activeSaleOrderIds);
  const minBillingMap = minBillingData?.map ?? EMPTY_MIN_BILLING_MAP;
  useRefreshMinBillingInBackground(minBillingData?.staleIds ?? EMPTY_STALE_IDS);
  // Lite: a lista só usa id/code/name/shoe_category. O hook cheio faz select('*')
  // e traz ~227 kB de colunas que esta tela nunca abre (auditoria PV 07/08/2026).
  const { data: references = [] } = useTechnicalSheetsLite();
  const { data: clients = [] } = useClients();
  const { data: economicGroups = [] } = useEconomicGroups();
  const { data: representatives = [] } = useRepresentatives();
  const createOrder = useCreateSaleOrder();
  const deleteOrder = useDeleteSaleOrder();
  const isAdmin = useIsAdmin();
  // Geração em lote pode encontrar mais de um PV bloqueado. A fila preserva
  // todos eles em vez de deixar o último erro sobrescrever os anteriores.
  const [readinessCorrectionTargets, setReadinessCorrectionTargets] = useState<SaleOrderReadinessCorrectionTarget[]>([]);
  const readinessCorrectionTarget = readinessCorrectionTargets[0] || null;
  // Fila: bulk cancel com vários PVs em fato físico não pode sobrescrever o último.
  const [compensatoryCancelTargets, setCompensatoryCancelTargets] = useState<AdminCompensatoryCancelTarget[]>([]);
  const compensatoryCancelTarget = compensatoryCancelTargets[0] || null;
  const [bulkStatusProgress, setBulkStatusProgress] = useState<{
    done: number;
    total: number;
    status: string;
  } | null>(null);
  /** PVs enfileirados pra Aprovado — abre distribuição quando materializar. */
  const [pendingDistributeIds, setPendingDistributeIds] = useState<Set<string>>(new Set());
  const updateStatus = useUpdateSaleOrderStatus({
    onReadinessBlocked: (blocked, vars) => {
      const isCancelPath = vars.status === 'Cancelado'
        || (vars.status === 'Rascunho' && blocked.preflight.command === 'transition');
      if (isCancelPath && shouldOfferAdminCompensatoryCancel(blocked.preflight, isAdmin)) {
        const nextTarget: AdminCompensatoryCancelTarget = {
          id: vars.id,
          orderNumber: orders.find((order) => order.id === vars.id)?.order_number || null,
          status: vars.status,
          preflight: blocked.preflight,
        };
        setCompensatoryCancelTargets((current) => {
          const existingIndex = current.findIndex((target) => target.id === vars.id);
          if (existingIndex < 0) return [...current, nextTarget];
          return current.map((target, index) => index === existingIndex ? nextTarget : target);
        });
        return;
      }
      const nextTarget: SaleOrderReadinessCorrectionTarget = {
        id: vars.id,
        orderNumber: orders.find((order) => order.id === vars.id)?.order_number || null,
        status: vars.status,
        preflight: blocked.preflight,
      };
      setReadinessCorrectionTargets((current) => {
        const existingIndex = current.findIndex((target) => target.id === vars.id);
        if (existingIndex < 0) return [...current, nextTarget];
        return current.map((target, index) => index === existingIndex ? nextTarget : target);
      });
    },
  });
  // Qual PV está sendo promovido agora — alimenta o indicador da linha (req. 30).
  const statusPendingId = updateStatus.isPending
    ? (updateStatus.variables as { id?: string } | undefined)?.id ?? null
    : null;
  const retryMaterialization = useRetrySaleOrderMaterialization();
  const discardMaterialization = useDiscardSaleOrderMaterialization();
  // Subscribe Realtime: outros users veem mudanças/exclusões em ~200ms via WS.
  useRealtimeSaleOrders();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const emitNfe = useEmitNfe();
  const checkNfeStatus = useCheckNfeStatus();
  const cancelNfe = useCancelNfe();
  const { data: companies = [] } = useCompanies();
  const [nfeCompanyId, setNfeCompanyId] = useState('');
  const [cancelNfeTarget, setCancelNfeTarget] = useState<{ id: string; numero: string | null } | null>(null);
  const [cancelJustificativa, setCancelJustificativa] = useState('');
  const [devolucaoTarget, setDevolucaoTarget] = useState<{ id: string; numero: string | null } | null>(null);
  const [viewNfeTarget, setViewNfeTarget] = useState<NfeEmitida | null>(null);
  // Preview de NF-e (dry_run) — atalho ao lado do botão "Emitir NF-e" no resumo do PV.
  // Abre dialog com payload completo (destinatário, itens, totais, peso, parcelas) antes
  // de qualquer chamada destrutiva ao ClickNotas. Usuário confere e confirma emissão.
  const [previewNfeOrder, setPreviewNfeOrder] = useState<{ id: string; orderNumber: string } | null>(null);
  const resyncOPs = useResyncOPsFromSheets();
  const resyncPVOPs = useResyncOPsFromPV();
  const releasePreproduction = useReleasePreproduction();
  // O fallback de picking pode debitar muitos itens de uma vez; a confirmação
  // estruturada mantém o impacto visível antes de tocar nas reservas das OPs.
  const commitPicking = useCommitPickingForSaleOrder();
  // bulkSyncFinancial removido em 2026-05 — sync acontece automaticamente no faturamento
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // Sugestões para SmartSearch (PV): Cliente, Representante, Referência
  const searchSuggestions = useMemo(() => {
    return (term: string): SmartSearchSuggestion[] => {
      if (!term.trim()) return [];
      const out: SmartSearchSuggestion[] = [];

      // Clientes (name)
      const clientMatches = rankBySearchScore(
        clients.filter((c) => searchMatchesAllTerms(
          term,
          c.razao_social,
          c.nome_fantasia,
          c.cnpj,
        )),
        term,
        (c) => c.razao_social,
        (c) => c.nome_fantasia,
        (c) => c.cnpj,
      ).slice(0, 5);
      for (const c of clientMatches) {
        out.push({ field: 'name', value: c.razao_social || c.nome_fantasia || '', meta: 'Cliente' });
      }

      // Representantes (category — usado como agrupamento)
      const repMatches = rankBySearchScore(
        representatives.filter((r) => searchMatchesAllTerms(term, r.name)),
        term,
        (r) => r.name,
      ).slice(0, 5);
      for (const r of repMatches) {
        out.push({ field: 'category', value: r.name, meta: 'Representante' });
      }

      // Referências (sku). Cast estreito: o tipo gerado de useTechnicalSheetsLite
      // chega como SelectQueryError por causa de retired_at nos types — o runtime
      // devolve code/name. Evita `any` (lint:baseline) sem mentir a forma usada.
      type SearchableRef = { code?: string | null; name?: string | null };
      const refMatches = rankBySearchScore(
        (references as SearchableRef[]).filter((r) => searchMatchesAllTerms(term, r.code, r.name)),
        term,
        (r) => r.code,
        (r) => r.name,
      ).slice(0, 5);
      for (const r of refMatches) {
        out.push({ field: 'sku', value: r.code || r.name || '', meta: r.name || undefined });
      }

      return out;
    };
  }, [clients, representatives, references]);



  // Set de sale_order_ids com NF-e autorizada — fonte da verdade fiscal pra
  // pintar a linha de verde no /sales (pedido user 19/05/2026 — não usar status,
  // usar registro real de NF). Refresh automático quando alguma NF muda status
  // (invalidação por queryKey 'sale_orders_with_nfe' em useNfe).
  const { data: nfeIssuedSaleOrderIds = new Set<string>() } = useQuery({
    queryKey: ['sale_orders_with_nfe'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('nfe_emitidas')
        .select('sale_order_id')
        .eq('status', 'autorizada')
        .not('sale_order_id', 'is', null);
      if (error) throw error;
      const set = new Set<string>();
      for (const row of (data || []) as any[]) {
        if (row.sale_order_id) set.add(row.sale_order_id);
      }
      return set;
    },
    staleTime: 60 * 1000,
  });
  // Mesma colisão de cache do SaleOrderForm: havia aqui um useQuery inline com
  // a queryKey ['user_roles', id] devolvendo string[], enquanto useUserRoles
  // devolve UserRole[]. Uma chave, dois formatos → includes('admin') dava false
  // pra admin de verdade. Usa o hook canônico.
  // Produção/almoxarifado veem PVs pra contexto de produção, mas SEM valores
  // (preço unit, total, comissão). canSeeFinancialValues=false bloqueia colunas
  // e KPIs financeiros sem retirar a navegação.
  const { canSeeFinancialValues, roles } = useAccessControl();
  // Espelha o gate do SaleOrderCommand: admin, gerente ou comercial, sempre
  // respeitando a ação granular `edit` da tela. Mostrar o lápis para um grant
  // somente-leitura permitiria iniciar uma mutação que a própria UI proibiu.
  //
  // ⚠ Antes as duas portas de edição discordavam entre si: o lápis da linha não
  // tinha gate nenhum e o botão "Editar" do detalhe exigia isAdmin. A incoerência
  // mascarava o fato de que NENHUM dos dois era gate de verdade.
  // Gate de permissões da tela de Pedidos (criar/excluir) — esconde ações de
  // usuários explicitamente restritos; admins/sem-grant continuam vendo tudo.
  const perm = useCan('/sales');
  const canEditPv = perm.canEdit
    && (isAdmin || roles.includes('gerente') || roles.includes('comercial'));
  // Espelha a policy de escrita de purchase_orders/items. Acesso de consulta ao
  // módulo financeiro não concede autoridade para criar uma OC.
  const canBuy = isAdmin || roles.includes('gerente');

  // Confirmação estruturada genérica (AlertDialog) — substitui os confirm()
  // nativos de ações de alto impacto da página.
  const [pendingConfirm, setPendingConfirm] = useState<null | {
    title: string;
    description: ReactNode;
    actionLabel: string;
    /** Pinta o botão de confirmação como destrutivo (excluir, cancelar). */
    destructive?: boolean;
    onConfirm: () => void | Promise<void>;
  }>(null);

  const [detailDialogOpen, setDetailDialogOpen] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<any | null>(null);
  const [selectedOrderItems, setSelectedOrderItems] = useState<any[]>([]);
  const confirmLockRef = useRef(false);
  const [loadingOrderItems, setLoadingOrderItems] = useState(false);
  // `enabled` obrigatório: sem PV selecionado o id é undefined e a query varreria
  // nfe_emitidas inteira em vez de não rodar (auditoria PV 07/08/2026).
  const { data: selectedOrderNfes = [] } = useNfeEmitidas(selectedOrder?.id, { enabled: !!selectedOrder?.id });

  const [dupDialog, setDupDialog] = useState(false);
  const [dupOrderId, setDupOrderId] = useState<string | null>(null);
  const [generatingOPs, setGeneratingOPs] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [marginDialogOpen, setMarginDialogOpen] = useState(false);
  const [photosDialogOpen, setPhotosDialogOpen] = useState(false);
  // "Fichas de operador (legado)": diálogo antigo das fichas de operador.
  const [operatorFichasOpen, setOperatorFichasOpen] = useState(false);
  // Canal "Compras por Pedido" — alvo do modal de geração de OCs (1 ou N PVs).
  // netOfStock: true = comprar só a falta; false = necessidade bruta (Consumo total).
  // A OC nasce sozinha na aprovação do PV (regra de 29/11). Aqui o pedido só
  // leva às OCs dele, na aba Itens de Ordens de compra (filtrada pelos PVs).
  const openPvPurchaseOrders = (numbers: string[]) => {
    const pvs = numbers.filter(Boolean);
    const p = new URLSearchParams({ aba: 'itens' });
    if (pvs.length) p.set('pv', pvs.join('|'));
    p.set('agrupar', pvs.length === 1 ? 'fornecedor' : 'pedido');
    navigate(`/purchase-orders/per-pv?${p.toString()}`);
  };

  // Pós-aprovação: tela full-bleed de Prep. cabedal (costura_cabedal + aviamento).
  const [postApprovalDistribute, setPostApprovalDistribute] = useState<{
    saleOrderIds: string[];
    reportOrders: Array<{ id: string; order_number: string; delivery_deadline?: string | null }>;
  } | null>(null);

  const openPostApprovalDistribute = (
    orders: Array<{ id: string; order_number: string; delivery_deadline?: string | null }>,
  ) => {
    const unique = new Map<string, { id: string; order_number: string; delivery_deadline?: string | null }>();
    for (const o of orders) {
      if (o?.id) unique.set(o.id, o);
    }
    const list = [...unique.values()];
    if (list.length === 0) return;
    setPostApprovalDistribute({
      saleOrderIds: list.map((o) => o.id),
      reportOrders: list,
    });
  };

  // Distribuição pós-aprovação só depois que o worker materializou (status=Aprovado
  // e command_phase idle). Enfileirar não abre a tela — OPs ainda não existem.
  useEffect(() => {
    if (pendingDistributeIds.size === 0) return;
    const ready: Array<{ id: string; order_number: string; delivery_deadline?: string | null }> = [];
    const drop = new Set<string>();
    for (const id of pendingDistributeIds) {
      const order = orders.find((o) => o.id === id);
      if (!order) continue;
      const phase = (order as { command_phase?: string }).command_phase || 'idle';
      if (phase === 'failed') {
        drop.add(id);
        continue;
      }
      if (order.status === 'Aprovado' && phase === 'idle') {
        ready.push({
          id: order.id,
          order_number: order.order_number,
          delivery_deadline: order.delivery_deadline,
        });
        drop.add(id);
      }
    }
    if (drop.size === 0) return;
    if (ready.length > 0) openPostApprovalDistribute(ready);
    setPendingDistributeIds((prev) => {
      const next = new Set(prev);
      drop.forEach((id) => next.delete(id));
      return next;
    });
  }, [orders, pendingDistributeIds]);

  // Busca NÃO persiste: reseta ao sair e voltar pra tela (useState remonta
  // limpo). Antes usava usePersistedState com a chave 'searchTerm' — a MESMA
  // de Orders, então o termo vazava entre PVs e OPs.
  const [searchTerm, setSearchTerm] = useState('');
  // Debounce só pra ALIMENTAR o filtro pesado (filteredOrders re-renderiza até
  // 1000 linhas). O input segue ligado a searchTerm (digitação responsiva); o
  // recálculo da lista só roda 250ms após parar de digitar. (auditoria perf)
  const [debouncedSearchTerm] = useDebounce(searchTerm, 250);
  const [filterStatus, setFilterStatus] = usePersistedState<string>('filterStatus', 'all');
  const [filterRep, setFilterRep] = usePersistedState<string>('filterRep', 'all');
  const [filterGroup, setFilterGroup] = usePersistedState<string>('filterGroup', 'all');
  const [filterSegment, setFilterSegment] = usePersistedState<string>('filterSegment', 'all');
  const [filterMonth, setFilterMonth] = usePersistedState<string>('filterMonth', 'all');
  const [showFilters, setShowFilters] = usePersistedState('showFilters', false);
  const [importClientsOpen, setImportClientsOpen] = useState(false);
  const [bulkNfeOpen, setBulkNfeOpen] = useState(false);
  const [bulkNfeMode, setBulkNfeMode] = useState<'preview' | 'emit'>('preview');
  const [bulkStatusOpen, setBulkStatusOpen] = useState(false);
  const [bulkStatusTarget, setBulkStatusTarget] = useState<string>('');
  const [bulkPackagingOpen, setBulkPackagingOpen] = useState(false);
  const [bulkPackagingTarget, setBulkPackagingTarget] = useState<PackagingMode>('individual_fitilho');
  const [bulkPackagingRunning, setBulkPackagingRunning] = useState(false);
  const [mainTab, setMainTab] = usePersistedState<string>('saleOrderMainTab', 'ativos');

  // Derived data
  const clientGroupMap = useMemo(() => {
    const map: Record<string, string> = {};
    clients.forEach(c => { if (c.economic_group_id) map[c.razao_social] = c.economic_group_id; });
    return map;
  }, [clients]);

  // Map: client name (lowercased) -> client record (for CNPJ + client_number lookups)
  const clientByName = useMemo(() => {
    const map: Record<string, typeof clients[number]> = {};
    clients.forEach(c => { if (c.razao_social) map[c.razao_social.toLowerCase()] = c; });
    return map;
  }, [clients]);

  // Map: digits-only CNPJ -> client record (replaces O(n) .find() in dup-order
  // detection, which was scanning all clients for every duplicate-check call).
  const clientByCnpj = useMemo(() => {
    const map = new Map<string, typeof clients[number]>();
    clients.forEach(c => {
      const cnpj = (c.cnpj || '').replace(/\D/g, '');
      if (cnpj) map.set(cnpj, c);
    });
    return map;
  }, [clients]);

  // Reference lookup: id -> { code, name } for searching by referência (code or name)
  const refById = useMemo(() => {
    const map: Record<string, { code: string; name: string }> = {};
    references.forEach((r: any) => {
      map[r.id] = { code: (r.code || '').toLowerCase(), name: (r.name || '').toLowerCase() };
    });
    return map;
  }, [references]);

  // Index: sale_order_id -> itens (ref+cor na mesma linha) + tokens flat pra AND livre
  const itemsBySaleOrder = useMemo(() => {
    const map: Record<string, { items: OrderSearchItemFields[]; tokens: Set<string> }> = {};
    (allSaleItems || []).forEach((it: any) => {
      const id = it.sale_order_id;
      if (!id) return;
      if (!map[id]) map[id] = { items: [], tokens: new Set() };
      const ref = refById[it.reference_id];
      const row: OrderSearchItemFields = {
        referenceCode: ref?.code || null,
        referenceName: ref?.name || null,
        color: it.color ? String(it.color) : null,
      };
      map[id].items.push(row);
      if (ref?.code) map[id].tokens.add(ref.code);
      if (ref?.name) map[id].tokens.add(ref.name);
      if (it.color) map[id].tokens.add(String(it.color).toLowerCase());
    });
    return map;
  }, [allSaleItems, refById]);

  const knownSaleOrderCodes = useMemo(
    () => collectKnownOrderCodes(orders, (o) => ({ saleOrderNumber: o.order_number })),
    [orders],
  );

  // Index: sale_order_id -> total pairs (sum of item.quantity)
  const pairsBySaleOrder = useMemo(() => {
    const map: Record<string, number> = {};
    (allSaleItems || []).forEach((it: any) => {
      const id = it.sale_order_id;
      if (!id) return;
      map[id] = (map[id] || 0) + (Number(it.quantity) || 0);
    });
    return map;
  }, [allSaleItems]);

  // Index: sale_order_id -> Set of segments (Adulto / Infantil) based on items' references
  const segmentsBySaleOrder = useMemo(() => {
    const refSegment: Record<string, 'Adulto' | 'Infantil'> = {};
    references.forEach((r: any) => {
      const cat = (r.shoe_category || '').toLowerCase();
      refSegment[r.id] = cat.includes('infantil') || cat.includes('kids') || cat.includes('crian') || cat.includes('bebe') || cat.includes('bebê')
        ? 'Infantil'
        : 'Adulto';
    });
    const map: Record<string, Set<'Adulto' | 'Infantil'>> = {};
    (allSaleItems || []).forEach((it: any) => {
      const id = it.sale_order_id;
      if (!id) return;
      if (!map[id]) map[id] = new Set();
      const seg = refSegment[it.reference_id];
      if (seg) map[id].add(seg);
    });
    return map;
  }, [allSaleItems, references]);

  // Cabedal complexo ainda no Ateliê: aprovação segue; Em Produção não.
  // Vem ANTES do filtro da lista porque "Aguardando Cabedal" é uma fase derivada
  // de Aprovado (saleOrderCabedalHold): o filtro precisa saber quais PVs estão
  // com cabedal fora, e não só os da página atual.
  const atelierHoldIds = useMemo(() => {
    const ids = orders
      .filter((o) => saleOrderShowsAtelierProductionHold(o.status))
      .map((o) => o.id);
    if (
      selectedOrder
      && saleOrderShowsAtelierProductionHold(selectedOrder.status)
      && !ids.includes(selectedOrder.id)
    ) {
      ids.push(selectedOrder.id);
    }
    return ids;
  }, [orders, selectedOrder]);
  const { data: atelierHoldsById = EMPTY_ATELIER_PRODUCTION_HOLDS } =
    useSaleOrderAtelierProductionHolds(atelierHoldIds);

  // Busca ATRAVESSA as abas (spec melhorias-busca-sistema R5, 2026-07-11 —
  // substitui o comportamento "buscar apenas na aba" de 29/06/2026): o match
  // roda sobre o conjunto todo num único passe; a aba ativa exibe os seus
  // resultados e as outras ganham badge de contagem pra 1 clique achar o PV.
  // Filtros explícitos (status/rep/grupo/segmento/mês) continuam valendo em
  // todas as abas.
  const { filteredOrders, searchTabCounts } = useMemo(() => {
    const searching = !!debouncedSearchTerm && !!debouncedSearchTerm.trim();
    const counts = { ativos: 0, faturados: 0, cancelados: 0 };

    const tabOf = (order: (typeof orders)[number]): keyof typeof counts => {
      if (order.status === 'Cancelado') return 'cancelados';
      if (TERMINAL_BILLED_STATUSES.includes(order.status)) return 'faturados';
      return 'ativos';
    };

    const matchesSearch = (order: (typeof orders)[number]): boolean => {
      const q = debouncedSearchTerm.toLowerCase().trim();
      if (!q) return true;

      const classified = classifyOrderSearch(debouncedSearchTerm, knownSaleOrderCodes);
      if (classified.mode === 'list') {
        return classified.codes.some((code) => orderCodeExactMatch(code, order.order_number));
      }

      // Atalho "/<nome>" → filtra por GRUPO ECONÔMICO do cliente (pedido
      // user 19/05/2026). Ex: "/lng" pega PVs de TODOS os clientes do grupo
      // que tenha "lng" no nome (LNG 10, LNG 30, etc). Quando só "/" foi
      // digitado, mostra tudo (operador ainda está formando a query).
      if (q.startsWith('/')) {
        const groupQuery = q.slice(1).trim();
        if (!groupQuery) return true;
        const cli = clientByName[(order.client_name || '').toLowerCase()];
        const groupId = cli?.economic_group_id;
        if (!groupId) return false;
        const group = (economicGroups as any[]).find((g: any) => g.id === groupId);
        return !!(group && normalizeForSearch(group.name).includes(normalizeForSearch(groupQuery)));
      }

      const client = clientByName[(order.client_name || '').toLowerCase()];
      const cnpjDigits = (client?.cnpj || (order as any).client_cnpj || '').replace(/\D/g, '');
      const itemBag = itemsBySaleOrder[order.id];
      const normCandidates = [
        order.order_number,
        order.client_name,
        order.client_order_number,
        order.representative,
        order.payment_condition,
        order.nfe,
        order.remessa,
        order.delivery_week,
        order.delivery_month,
        order.notes,
        order.status,
        (order as any).client_number,
        client?.client_number,
        client?.nome_fantasia,
      ].map(normalizeForSearch);
      const tokenArr = itemBag
        ? Array.from(itemBag.tokens).map(normalizeForSearch)
        : [];
      const matchTerm = (term: string) => {
        const tNorm = normalizeForSearch(term);
        if (!tNorm) return true;
        const tDigits = term.replace(/\D/g, '');
        return normCandidates.some(v => v.includes(tNorm))
          || (tDigits.length >= 3 && cnpjDigits.includes(tDigits))
          || tokenArr.some(t => t.includes(tNorm));
      };

      if (classified.mode === 'refColor') {
        const lineItems = itemBag?.items ?? [];
        const sameItem = lineItems.some((item) => {
          const refHay = [item.referenceCode, item.referenceName]
            .map(normalizeForSearch)
            .filter(Boolean);
          const colorHay = normalizeForSearch(item.color);
          const refQ = normalizeForSearch(classified.ref);
          const colorQ = normalizeForSearch(classified.color);
          return refHay.some((h) => h.includes(refQ)) && !!colorHay && colorHay.includes(colorQ);
        });
        if (!sameItem) return false;
        if (classified.rest.length === 0) return true;
        return classified.rest.every(matchTerm);
      }

      return splitSearchTerms(q).every(matchTerm);
    };

    const current: typeof orders = [];
    for (const order of orders) {
      if (!saleOrderMatchesStatusFilter(filterStatus, order.status, atelierHoldsById.get(order.id))) continue;
      if (filterRep !== 'all' && order.representative !== filterRep) continue;
      if (filterGroup !== 'all') {
        const grp = clientGroupMap[order.client_name];
        if (grp !== filterGroup) continue;
      }
      if (filterSegment !== 'all') {
        const segs = segmentsBySaleOrder[order.id];
        if (!segs || !segs.has(filterSegment as 'Adulto' | 'Infantil')) continue;
      }
      if (filterMonth !== 'all' && order.delivery_month !== filterMonth) continue;
      if (searching && !matchesSearch(order)) continue;
      const tab = tabOf(order);
      if (searching) counts[tab]++;
      if (tab === mainTab) current.push(order);
    }
    return { filteredOrders: current, searchTabCounts: searching ? counts : null };
  }, [orders, mainTab, filterStatus, filterRep, filterGroup, filterSegment, segmentsBySaleOrder, debouncedSearchTerm, clientGroupMap, clientByName, itemsBySaleOrder, knownSaleOrderCodes, economicGroups, filterMonth, atelierHoldsById]);

  // Marquee selection + range/Ctrl click + Esc-to-clear (replaces ad-hoc
  // useState<Set>). `selectedIds`/`setSelectedIds` shims abaixo mantêm
  // compatibilidade com o restante do componente (~30 referências).
  // Ordenação por coluna. Não persiste entre sessões (mesma decisão dos filtros,
  // 07/08/2026): visita nova começa na ordem natural do banco.
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' } | null>(null);
  const toggleSort = (key: SortKey) =>
    setSort(s => (s?.key !== key ? { key, dir: 'asc' } : s.dir === 'asc' ? { key, dir: 'desc' } : null));

  const motorPositions = useMotorPositions();
  const sortedOrders = useMemo(() => {
    if (!sort) return filteredOrders;
    const mult = sort.dir === 'asc' ? 1 : -1;
    const get = SORT_ACCESSORS[sort.key];
    const rows = sort.key === 'production_order'
      ? filteredOrders.map((o) => ({ ...o, motor_position: motorPositions.data?.bySaleOrder.get(o.id) ?? null }))
      : filteredOrders;
    return [...rows].sort((a, b) => {
      const va = get(a, pairsBySaleOrder);
      const vb = get(b, pairsBySaleOrder);
      // Vazio sempre no fim, independente da direção — senão ordenar por "Entrega"
      // enche o topo da tela de traços e esconde o que o usuário quer ver.
      if (va === null || va === undefined || va === '') return 1;
      if (vb === null || vb === undefined || vb === '') return -1;
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * mult;
      return String(va).localeCompare(String(vb), 'pt-BR', { numeric: true }) * mult;
    });
  }, [filteredOrders, sort, pairsBySaleOrder, motorPositions.data]);

  // Paginação client-side (Fase 1.4): limiar 75 / página 50 — mesmo contrato
  // das outras listagens. Reseta quando o filtro muda.
  const [listPage, setListPage] = useState(1);
  useEffect(() => { setListPage(1); }, [filteredOrders]);
  const paged = useMemo(
    () => paginateInMemory(sortedOrders, { page: listPage }),
    [sortedOrders, listPage],
  );
  const visibleOrders = paged.items;
  const isMobile = useIsMobile();

  // Progresso de chão (setor) — uma RPC em lote só para Aprovado/Em Produção
  // da página visível. Cancelado/Rascunho/Faturado não pedem e não inventam dots.
  const floorProgressIds = useMemo(
    () => visibleOrders
      .filter((o) => saleOrderShowsFloorProgress(o.status))
      .map((o) => o.id),
    [visibleOrders],
  );
  const { data: floorProgressById = EMPTY_FLOOR_PROGRESS_MAP } =
    useSaleOrdersFloorProgress(floorProgressIds);

  // Selo de material (falta / completo) — uma RPC para os PVs Aprovado/Em
  // Produção da página visível. RPC ausente ou com erro → mapa vazio, sem selo.
  const materialShortageIds = useMemo(
    () => visibleOrders
      .filter((o) => saleOrderShowsMaterialShortage(o.status))
      .map((o) => o.id),
    [visibleOrders],
  );
  const { data: materialShortageById = EMPTY_MATERIAL_SHORTAGES } =
    useSaleOrderMaterialShortages(materialShortageIds);

  // Selo "Não aprova" — itens que o motor vai RECUSAR na aprovação. Só nos PVs
  // em Rascunho/Pendente da página visível; RPC ausente/erro → mapa vazio.
  const gateBlockIds = useMemo(
    () => visibleOrders
      .filter((o) => saleOrderShowsGateBlocks(o.status))
      .map((o) => o.id),
    [visibleOrders],
  );
  const { data: gateBlocksById = EMPTY_GATE_BLOCKS } =
    useSaleOrderGateBlocks(gateBlockIds);



  // ⚠ A seleção é alimentada pelas linhas VISÍVEIS (página atual). Shift+clique
  // seleciona intervalo na tela; selectedIds persiste entre páginas.
  const sel = useMarqueeSelection(visibleOrders, (o) => o.id);
  const selectedIds = sel.selectedIds;
  // Shim: aceita Set<string> direto OU updater. Usado em locais como
  // `setSelectedIds(new Set())` (= sel.clear) e em handlers de bulk que
  // resetam após terminar.
  const setSelectedIds = (next: Set<string> | ((prev: Set<string>) => Set<string>)) => {
    const value = typeof next === 'function' ? next(sel.selectedIds) : next;
    if (value.size === 0) sel.clear();
    else {
      // Caso (raro) de set programático com conteúdo: clear + toggle.
      sel.clear();
      value.forEach((id) => sel.toggle(id));
    }
  };
  // Bookmarks da rota legada carregam a mesma ferramenta no host; os IDs ficam
  // na URL para não perder a seleção ao atravessar o redirect.
  // Depende só de view/ids — não de `item` — senão cada toggle do multi-select
  // recria o array e re-renderiza o painel à toa.
  const consumptionViewParam = searchParams.get('view');
  const consumptionIdsParam = searchParams.get('ids') || '';
  const consumptionViewIds = useMemo(() => {
    if (consumptionViewParam !== 'consumo') return [];
    return consumptionIdsParam.split(',').map((id) => id.trim()).filter(Boolean);
  }, [consumptionViewParam, consumptionIdsParam]);
  const isConsumptionView = consumptionViewParam === 'consumo';
  const isPendenciasView = searchParams.get('view') === 'pendencias';
  const consumptionViewOrders = useMemo(
    () => orders.filter((order) => consumptionViewIds.includes(order.id)),
    [orders, consumptionViewIds],
  );
  const closeConsumptionView = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('view');
    next.delete('ids');
    next.delete('item');
    setSearchParams(next, { replace: true });
  };
  const toggleSelect = (id: string) => sel.toggle(id);
  const allVisibleSelected =
    visibleOrders.length > 0 && visibleOrders.every((o) => sel.isSelected(o.id));
  const toggleSelectAll = () => {
    if (allVisibleSelected) sel.deselectVisible();
    else sel.selectAll();
  };

  const matchedCodeIds = useMemo(() => {
    const codes = parseOrderCodeList(debouncedSearchTerm, knownSaleOrderCodes);
    return findIdsMatchingOrderCodes(orders, codes, (order) => ({
      id: order.id,
      orderNumber: order.order_number,
      saleOrderNumber: order.order_number,
    }));
  }, [orders, debouncedSearchTerm, knownSaleOrderCodes]);

  const confirmHidden = (actionLabel: string) =>
    confirmIfHiddenSelection({
      totalSelected: sel.count,
      hiddenSelectedCount: sel.hiddenSelectedCount,
      entityLabel: 'PV',
      actionLabel,
    });

  // Cada badge usa o MESMO predicado do tab gating em filteredOrders.
  // Ativos = não-faturados E não-cancelados (Rascunho continua em Ativos;
  // Cancelado ganhou aba própria em 29/06/2026 pra não poluir Ativos).
  const activeCount = useMemo(() => orders.filter(o => !TERMINAL_BILLED_STATUSES.includes(o.status) && o.status !== 'Cancelado').length, [orders]);
  const billedCount = useMemo(() => orders.filter(o => TERMINAL_BILLED_STATUSES.includes(o.status)).length, [orders]);
  const cancelledCount = useMemo(() => orders.filter(o => o.status === 'Cancelado').length, [orders]);

  const pendingOrders = useMemo(() => orders.filter(o => o.status === 'Rascunho'), [orders]);

  const activeFiltersCount = [filterStatus !== 'all', filterRep !== 'all', filterGroup !== 'all', filterSegment !== 'all', filterMonth !== 'all'].filter(Boolean).length;

  // KPI calculations
  const kpis = useMemo(() => {
    const total = filteredOrders.reduce((s, o) => s + Number(o.total || 0), 0);
    const drafts = filteredOrders.filter(o => o.status === 'Rascunho').length;
    const approved = filteredOrders.filter(o => o.status === 'Aprovado' && !saleOrderAwaitsCabedal(o.status, atelierHoldsById.get(o.id))).length;
    const awaitingCabedal = filteredOrders.filter(o => saleOrderAwaitsCabedal(o.status, atelierHoldsById.get(o.id))).length;
    const inProduction = filteredOrders.filter(o => o.status === 'Em Produção').length;
    return { total, pending: drafts, approved, awaitingCabedal, inProduction, count: filteredOrders.length };
  }, [filteredOrders, atelierHoldsById]);

  const totalPares = useMemo(() =>
    filteredOrders.reduce((s, o) => s + (pairsBySaleOrder[o.id] || 0), 0),
  [filteredOrders, pairsBySaleOrder]);

  const deadlineRiskCount = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return filteredOrders.filter((order) => {
      if (TERMINAL_BILLED_STATUSES.includes(order.status) || order.status === 'Cancelado') return false;
      const overdue = !!order.delivery_deadline && parseDateOnly(order.delivery_deadline) < today;
      const minBilling = minBillingMap.get(order.id) || null;
      const infeasible = !!(minBilling && order.delivery_deadline && order.delivery_deadline < minBilling);
      return overdue || infeasible;
    }).length;
  }, [filteredOrders, minBillingMap]);

  const currentScopeLabel = mainTab === 'faturados'
    ? 'Faturados / sem NF'
    : mainTab === 'cancelados'
      ? 'Pedidos cancelados'
      : 'Pedidos ativos';
  const selectedMinBilling = selectedOrder ? minBillingMap.get(selectedOrder.id) || null : null;
  const selectedDeadlineInfeasible = !!(
    selectedOrder
    && selectedMinBilling
    && selectedOrder.delivery_deadline
    && selectedOrder.delivery_deadline < selectedMinBilling
  );

  const uniqueMonths = useMemo(() => {
    const months = new Set(orders.map(o => o.delivery_month).filter(Boolean));
    return Array.from(months).sort();
  }, [orders]);

  const uniqueReps = useMemo(() => {
    const reps = new Set(orders.map(o => o.representative).filter(Boolean));
    return Array.from(reps).sort();
  }, [orders]);

  const activeFilterChips = useMemo(() => {
    const chips: { key: string; label: string; onRemove: () => void }[] = [];
    if (filterStatus !== 'all') chips.push({ key: 'status', label: `Status: ${filterStatus}`, onRemove: () => setFilterStatus('all') });
    if (filterRep !== 'all') chips.push({ key: 'representante', label: `Rep: ${filterRep}`, onRemove: () => setFilterRep('all') });
    if (filterGroup !== 'all') {
      const groupName = economicGroups.find(g => g.id === filterGroup)?.name || filterGroup;
      chips.push({ key: 'grupo', label: `Grupo: ${groupName}`, onRemove: () => setFilterGroup('all') });
    }
    if (filterSegment !== 'all') chips.push({ key: 'segmento', label: `Segmento: ${filterSegment}`, onRemove: () => setFilterSegment('all') });
    if (filterMonth !== 'all') {
      const [year, month] = filterMonth.split('-').map(Number);
      const formattedMonth = year && month
        ? new Date(year, month - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })
        : filterMonth;
      chips.push({
        key: 'mes',
        label: `Mês: ${formattedMonth.charAt(0).toUpperCase()}${formattedMonth.slice(1)}`,
        onRemove: () => setFilterMonth('all'),
      });
    }
    return chips;
  }, [economicGroups, filterGroup, filterMonth, filterRep, filterSegment, filterStatus, setFilterGroup, setFilterMonth, setFilterRep, setFilterSegment, setFilterStatus]);

  const dupSourceClientId = useMemo(() => {
    if (!dupOrderId) return null;
    const order = orders.find(o => o.id === dupOrderId);
    if (order?.client_id) return order.client_id;

    const normalizedOrderName = (order?.client_name || '').trim().toLowerCase();
    const normalizedOrderCnpj = (order?.client_cnpj || '').replace(/\D/g, '');

    // Prefer CNPJ match (more reliable), fall back to name match.
    const matchedClient =
      (normalizedOrderCnpj && clientByCnpj.get(normalizedOrderCnpj)) ||
      (normalizedOrderName.length > 0 && clientByName[normalizedOrderName]) ||
      null;

    return matchedClient?.id ?? null;
  }, [dupOrderId, orders, clientByCnpj, clientByName]);

  // IDs de clientes que já receberam cópia deste PV (parent_order_id liga ao
  // PV origem). Pedido user 20/05/2026: "duplicar deve desconsiderar lojas do
  // grupo que já foi copiado daquele pedido". Considera também o cliente da
  // ÚLTIMA cópia do encadeamento (ex: A duplica pra B, depois abre B e dup
  // pra C — quero excluir A e B da lista).
  const alreadyCopiedClientIds = useMemo<Set<string>>(() => {
    if (!dupOrderId) return new Set();
    const ids = new Set<string>();
    // PVs filhos: parent_order_id = dupOrderId
    for (const o of orders) {
      if ((o as any).parent_order_id === dupOrderId && o.client_id) {
        ids.add(o.client_id);
      }
    }
    return ids;
  }, [dupOrderId, orders]);

  // Excluir desceu de window.prompt ("digite EXCLUIR <N>") para o mesmo
  // AlertDialog de Aprovar/Cancelar (decisão do dono, 07/08/2026).
  //
  // O prompt nasceu do incidente de mai/2026 — 7 PVs sumiram com um OK acidental
  // no window.confirm — e a lição continua válida: confirmação passiva não serve.
  // O que mudou é a CALIBRAGEM: exclusão aqui é soft-delete restaurável por
  // admin/gerente, enquanto aprovar em massa (que ia sem confirmação alguma)
  // dispara o pipeline produtivo. A fricção foi para onde o estrago é maior, e o
  // AlertDialog — ação destrutiva explícita, com a lista dos PVs à vista — é mais
  // forte que o confirm que causou o incidente.
  const handleBulkDelete = () => {
    const n = selectedIds.size;
    if (n === 0) return;
    setPendingConfirm({
      title: `Excluir ${n} pedido${n === 1 ? '' : 's'}?`,
      description: (
        <div className="space-y-2">
          <div className="space-y-1 rounded-md border border-border/60 bg-muted/30 p-3 text-sm">
            {orders.filter(o => selectedIds.has(o.id)).slice(0, 5).map(o => (
              <div key={o.id}>{o.order_number} — {o.client_name || '—'}</div>
            ))}
            {n > 5 && <div className="text-muted-foreground">… e mais {n - 5}</div>}
          </div>
          <p className="text-muted-foreground">Os pedidos ficam ocultos e podem ser restaurados por admin ou gerente.</p>
        </div>
      ),
      actionLabel: `Excluir (${n})`,
      destructive: true,
      onConfirm: () => { void doBulkDelete(); },
    });
  };

  const doBulkDelete = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    const labelById = new Map(
      orders.filter((o) => ids.includes(o.id)).map((o) => [o.id, o.order_number] as const),
    );
    // Chama o writer direto (não mutateAsync): o onError do hook toasta por item
    // e emburra a lista parcial. Aqui um toast resume o lote.
    const results = await Promise.allSettled(
      ids.map(async (id) => softDeleteSaleOrderWithBusyRetry(id)),
    );
    const failed: Array<{ id: string; label: string; message: string }> = [];
    for (let i = 0; i < results.length; i += 1) {
      const result = results[i];
      const id = ids[i];
      if (result.status === 'fulfilled') continue;
      const reason = result.reason;
      const label = (
        reason && typeof reason === 'object' && 'orderNumber' in reason
          ? String((reason as { orderNumber?: string | null }).orderNumber || '')
          : ''
      ) || labelById.get(id) || id;
      failed.push({
        id,
        label,
        message: formatSaleOrderSoftDeleteError(reason, {
          saleOrderId: id,
          orderNumber: label,
        }),
      });
    }
    setSelectedIds(new Set());
    invalidateSaleOrders(queryClient);
    queryClient.invalidateQueries({ queryKey: ['sale_orders_with_nfe'] });
    queryClient.invalidateQueries({ queryKey: ['orders'] });
    const ok = ids.length - failed.length;
    if (failed.length === 0) {
      toast.success(`${ids.length} pedido(s) excluído(s) — restauráveis se preciso`);
      return;
    }
    if (ok === 0) {
      toast.error(
        `Nenhum pedido foi excluído (${failed.length} falha${failed.length === 1 ? '' : 's'}).`,
        {
          duration: 14000,
          description: failed.slice(0, 4).map((f) => f.message).join(' · '),
        },
      );
      return;
    }
    toast.error(
      `${ok} excluído(s), ${failed.length} falha(s): ${failed.map((f) => f.label).join(', ')}.`,
      {
        duration: 14000,
        description: failed.slice(0, 3).map((f) => f.message).join(' · '),
      },
    );
  };

  const handleBulkStatusChange = async (status: string, viabilityConfirmed = false) => {
    if (!canEditPv) {
      toast.error('Você não tem permissão para alterar o status de pedidos de venda.');
      return;
    }
    const ids = Array.from(selectedIds);
    // Pré-check só se o status alvo é Aprovado/Em Produção (estados que
    // disparam o pipeline produtivo). Cancelar/Rascunho não precisam de
    // viabilidade — são ações de "desistir" ou "voltar atrás".
    if (status === 'Aprovado' || status === 'Em Produção') {
      const targets = filteredOrders.filter((o) => ids.includes(o.id));
      const infeasibleOrders = targets.filter((o) => {
        const min = minBillingMap.get(o.id);
        return min && o.delivery_deadline && o.delivery_deadline < min;
      });
      if (infeasibleOrders.length > 0 && !viabilityConfirmed) {
        setPendingConfirm({
          title: `${infeasibleOrders.length} pedido(s) com data inviável`,
          description: (
            <div className="space-y-3">
              <p>A produção não cabe no prazo informado para estes PVs:</p>
              <div className="space-y-1.5 rounded-md border border-border/60 bg-muted/30 p-3">
                {infeasibleOrders.slice(0, 5).map(order => (
                  <div key={order.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 text-xs">
                    <span className="truncate font-mono font-semibold text-foreground">{order.order_number}</span>
                    <span className="font-mono tabular-nums">{formatDate(order.delivery_deadline)}</span>
                    <span className="font-mono tabular-nums text-destructive">mín. {formatDate(minBillingMap.get(order.id) || null)}</span>
                  </div>
                ))}
                {infeasibleOrders.length > 5 && (
                  <p className="pt-1 text-xs">... e mais {infeasibleOrders.length - 5}</p>
                )}
              </div>
              <p>Recomendado: ajuste as datas antes de mover para “{status}”.</p>
            </div>
          ),
          actionLabel: `Mover para ${status}`,
          onConfirm: () => handleBulkStatusChange(status, true),
        });
        return;
      }
    }
    // Enfileira em paralelo — o worker materializa em série (anti-deadlock).
    // O toast 1/N sumiu: cada clique de enqueue é <1s.
    setBulkStatusProgress(ids.length > 1 ? { done: 0, total: ids.length, status } : null);
    const progressToastId = ids.length > 1
      ? toast.loading(`Enfileirando 0/${ids.length} para "${status}"…`)
      : null;
    let results: PromiseSettledResult<unknown>[] = [];
    try {
      results = await Promise.allSettled(
        ids.map((id) => updateStatus.mutateAsync({ id, status, silent: ids.length > 1 })),
      );
      if (progressToastId) {
        toast.loading(`Enfileirando ${ids.length}/${ids.length} para "${status}"…`, { id: progressToastId });
      }
      if (ids.length > 1) setBulkStatusProgress({ done: ids.length, total: ids.length, status });
    } finally {
      if (progressToastId) toast.dismiss(progressToastId);
      setBulkStatusProgress(null);
    }
    const failed = results.filter(r => r.status === 'rejected').length;
    const readinessBlocked = results.filter(
      (result): result is PromiseRejectedResult =>
        result.status === 'rejected'
        && result.reason instanceof SaleOrderReadinessBlockedError,
    ).length;
    const otherFailures = failed - readinessBlocked;
    const updated = ids.length - failed;
    setSelectedIds(new Set());
    if (failed === 0) {
      toast.success(
        status === 'Aprovado' || status === 'Em Produção' || status === 'Cancelado'
          ? `${ids.length} pedido(s) enfileirado(s) → "${status}"`
          : `${ids.length} pedido(s) atualizado(s) para "${status}"`,
      );
    } else {
      const summary = [`${updated} ok`];
      if (readinessBlocked > 0) summary.push(`${readinessBlocked} aguardam correção`);
      if (otherFailures > 0) summary.push(`${otherFailures} falha(s)`);
      const message = `${summary.join(' · ')}.`;
      if (otherFailures > 0) toast.error(message);
      else toast.warning(message);
    }
    if (status === 'Aprovado' && updated > 0) {
      const okIds = ids.filter((_, index) => results[index]?.status === 'fulfilled');
      setPendingDistributeIds((prev) => {
        const next = new Set(prev);
        okIds.forEach((id) => next.add(id));
        return next;
      });
    }
  };

  // Generate next 6 months for bulk week/month change
  const monthOptions = useMemo(() => {
    const months: { value: string; label: string }[] = [];
    const now = new Date();
    for (let i = 0; i < 6; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
      const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
      months.push({ value, label: label.charAt(0).toUpperCase() + label.slice(1) });
    }
    return months;
  }, []);

  const [bulkMonth, setBulkMonth] = useState<string>('');
  const [bulkWeek, setBulkWeek] = useState<string>('');

  const bulkWeekOptions = useMemo(() => {
    if (!bulkMonth) return [] as { value: string; label: string }[];
    const [year, month] = bulkMonth.split('-').map(Number);
    const weeks: { value: string; label: string }[] = [];
    const firstDay = new Date(year, month - 1, 1);
    const lastDay = new Date(year, month, 0);
    const weekStart = new Date(firstDay);
    const dayOfWeek = weekStart.getDay();
    if (dayOfWeek !== 1) weekStart.setDate(weekStart.getDate() - ((dayOfWeek + 6) % 7));
    let weekNum = 1;
    while (weekStart <= lastDay) {
      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekEnd.getDate() + 4);
      weeks.push({
        value: `S${weekNum}`,
        label: `Semana ${weekNum} (${weekStart.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} - ${weekEnd.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })})`,
      });
      weekStart.setDate(weekStart.getDate() + 7);
      weekNum++;
    }
    return weeks;
  }, [bulkMonth]);

  const handleBulkUpdateDelivery = async () => {
    if (selectedIds.size === 0) return;
    if (!bulkMonth && !bulkWeek) {
      toast.info('Selecione mês e/ou semana para aplicar.');
      return;
    }
    const updates: any = {};
    if (bulkMonth) {
      updates.delivery_month = bulkMonth;
    }
    if (bulkWeek) {
      updates.delivery_week = bulkWeek;
    }
    
    // Sync billing_week for production wave engine
    if (bulkMonth && bulkWeek) {
      updates.billing_week = `${bulkMonth}-${bulkWeek}`;
    } else if (bulkWeek) {
      updates.billing_week = bulkWeek;
    } else if (bulkMonth) {
      // Month-only update: clear billing_week to prevent stale month-week mismatch
      // (e.g., billing_week="2026-04-S2" while delivery_month="2026-05"). The wave
      // engine falls back to delivery_month when billing_week is null.
      updates.billing_week = null;
    }

    // Only allow editing delivery dates for PVs in editable statuses.
    // Faturado/Expedido PVs have NF-e issued against the old delivery date;
    // Cancelado/Concluído PVs should be immutable.
    const PROTECTED_STATUSES = ['Faturado', 'Finalizado s/ NF', 'Expedido', 'Cancelado', 'Concluído'];
    const editableIds = orders
      .filter(o => selectedIds.has(o.id) && !PROTECTED_STATUSES.includes(o.status))
      .map(o => o.id);
    const skipped = selectedIds.size - editableIds.length;
    if (skipped > 0) toast.info(`${skipped} pedido(s) ignorado(s) — status não permite edição de entrega.`);
    if (editableIds.length === 0) return;

    // Um único PATCH direto não tinha expected_version, receipt nem
    // rematerialização de PV ativo. O lote é intencionalmente serial: cada PV
    // passa pelo mesmo command boundary da edição individual e falha isolado.
    let updatedCount = 0;
    const failures: string[] = [];
    for (const orderId of editableIds) {
      try {
        const [{ data: header, error: headerError }, { data: items, error: itemsError }] = await Promise.all([
          supabase.from('sale_orders').select('*').eq('id', orderId).single(),
          supabase.from('sale_order_items').select('*').eq('sale_order_id', orderId).order('created_at'),
        ]);
        if (headerError || !header) throw headerError || new Error('PV não encontrado');
        if (itemsError) throw itemsError;
        if (!items?.length) throw new Error('PV sem itens não pode ser atualizado');
        if (PROTECTED_STATUSES.includes(header.status)) {
          throw new Error(`status mudou para ${header.status}`);
        }

        const expectedOrderVersion = Number(
          (header as unknown as { order_version?: number | null }).order_version,
        ) || 0;
        const preflight = await preflightSaleOrderCommand({
          saleOrderId: orderId,
          command: 'update',
          expectedOrderVersion,
        });
        if (!preflight.ready) throw new SaleOrderReadinessBlockedError(preflight);

        await executeSaleOrderCommand({
          saleOrderId: orderId,
          command: 'update',
          expectedOrderVersion,
          idempotencyKey: `pv:${orderId}:bulk-delivery:${crypto.randomUUID()}`,
          payload: {
            header: { ...header, ...updates },
            items,
            teardown_op_ids: [],
            cancel_op_ids: [],
          },
        });
        updatedCount += 1;
      } catch (error) {
        const label = orders.find((order) => order.id === orderId)?.order_number || orderId.slice(0, 8);
        failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (failures.length > 0) {
      toast.warning(`${failures.length} pedido(s) não foram atualizados.`, {
        description: failures.slice(0, 3).join('\n'),
        duration: 12000,
      });
    }
    queryClient.invalidateQueries({ queryKey: ['sale_orders'] });
    if (updatedCount > 0) toast.success(`${updatedCount} pedido(s) atualizado(s)`);
    setBulkMonth('');
    setBulkWeek('');
    setSelectedIds(new Set());
  };

  const handleBulkPrint = async () => {
    if (selectedIds.size === 0) return;
    const selectedOrders = orders.filter(o => selectedIds.has(o.id));
    const allHtmlParts: string[] = [];
    // Busca a identidade da empresa 1× e reaproveita em todos os PVs do lote.
    const company = await fetchCompanySettings();
    for (const order of selectedOrders) {
      allHtmlParts.push(await buildSaleOrderHtmlWithData(order, company));
    }
    const combinedHtml = allHtmlParts.join('<div style="page-break-before:always"></div>');
    printHtml(`Pedidos de Venda (${selectedOrders.length})`, combinedHtml);
  };

  // Aprovar e cancelar delegam ao mesmo fluxo do diálogo de status para não
  // contornar guards de viabilidade nem o tratamento parcial de falhas.
  // Fricção invertida (decisão do dono, 07/08/2026). Aprovar e Cancelar em massa
  // iam em 1 CLIQUE, enquanto Excluir — que é soft-delete restaurável — exigia
  // digitar uma frase. A justificativa certa é MAGNITUDE DE EFEITO COLATERAL, não
  // reversibilidade: aprovar dispara o pipeline produtivo (OPs, reserva/débito de
  // material, contas a receber), e desfazer isso é muito mais caro do que
  // restaurar um PV oculto.
  const confirmBulkStatus = (status: string, verbo: string, extra?: string, destructive = false) => () => {
    const n = selectedIds.size;
    if (n === 0) return;
    setPendingConfirm({
      title: `${verbo} ${n} pedido${n === 1 ? '' : 's'}?`,
      description: (
        <div className="space-y-2">
          <div className="space-y-1 rounded-md border border-border/60 bg-muted/30 p-3 text-sm">
            {orders.filter(o => selectedIds.has(o.id)).slice(0, 5).map(o => (
              <div key={o.id}>{o.order_number} — {o.client_name || '—'}</div>
            ))}
            {n > 5 && <div className="text-muted-foreground">… e mais {n - 5}</div>}
          </div>
          {extra && <p className="text-muted-foreground">{extra}</p>}
        </div>
      ),
      actionLabel: `${verbo} (${n})`,
      destructive,
      onConfirm: () => { void handleBulkStatusChange(status); },
    });
  };

  const handleBulkApprove = () => {
    if (!confirmHidden('Aprovar')) return;
    confirmBulkStatus(
      'Aprovado', 'Aprovar',
      'Gera as ordens de produção, reserva/debita material e cria as contas a receber.',
    )();
  };
  const handleBulkCancel = () => {
    if (!confirmHidden('Cancelar')) return;
    confirmBulkStatus(
      'Cancelado', 'Cancelar',
      'Estorna OUTs reversíveis e libera reservas; bloqueia se houver fato físico (etapas/lotes/consumo). Admin pode usar cancelamento compensatório.',
      true,
    )();
  };
  const handleBulkExport = () => {
    if (selectedIds.size > 0 && !confirmHidden('Exportar')) return;
    const list = selectedIds.size > 0 ? orders.filter(o => selectedIds.has(o.id)) : filteredOrders;
    handleExportSaleOrdersExcel(list);
  };

  const openPvConsumption = (ids: string[]) => {
    const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
    if (unique.length === 0) return;
    void queryClient.prefetchQuery({
      queryKey: pvConsumptionQueryKey(unique),
      queryFn: () => loadPvConsumption(unique),
      staleTime: PV_CONSUMPTION_STALE_MS,
    });
    // Mesma aba: a tela cheia já vive em `?view=consumo` neste host.
    setDetailDialogOpen(false);
    navigate(pvConsumptionPath(unique));
  };

  const handleBulkConsumption = () => {
    if (selectedIds.size === 0) return;
    if (!confirmHidden('Abrir consumo de')) return;
    openPvConsumption(Array.from(selectedIds));
  };

  const handleBulkPurchaseOrders = () => {
    const selected = orders.filter(o => selectedIds.has(o.id));
    if (selected.length === 0) return;
    if (!confirmHidden('Ver OCs de')) return;
    openPvPurchaseOrders(selected.map(o => o.order_number));
  };

  const handleBulkPackagingChange = async (packagingMode: PackagingMode) => {
    if (selectedIds.size === 0) return;
    if (!isCanonicalPackagingMode(packagingMode)) {
      toast.error('Selecione um modo de embalagem válido.');
      return;
    }

    const { eligibleIds, skipped } = filterBulkPackagingEligibleIds(orders, selectedIds);
    if (skipped > 0) {
      toast.info(`${skipped} pedido(s) ignorado(s) — Faturado/Cancelado/terminais não mudam embalagem.`);
    }
    if (eligibleIds.length === 0) {
      toast.info('Nenhum pedido selecionado permite alterar embalagem.');
      return;
    }

    setBulkPackagingRunning(true);
    try {
      const { updatedCount, failures } = await applyBulkPackagingModeChange({
        orderIds: eligibleIds,
        packagingMode,
        labelFor: (orderId) => orders.find((o) => o.id === orderId)?.order_number || orderId.slice(0, 8),
      });
      if (failures.length > 0) {
        toast.warning(`${failures.length} pedido(s) não tiveram a embalagem alterada.`, {
          description: failures.slice(0, 3).join('\n'),
          duration: 12000,
        });
      }
      queryClient.invalidateQueries({ queryKey: ['sale_orders'] });
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      if (updatedCount > 0) {
        toast.success(
          `${updatedCount} pedido(s) → ${PACKAGING_MODE_LABELS[packagingMode]}`,
        );
        setSelectedIds(new Set());
      }
    } finally {
      setBulkPackagingRunning(false);
    }
  };

  const handleBulkLabels = () => {
    if (selectedIds.size === 0) return;
    if (!confirmHidden('Abrir etiquetas de')) return;
    // A Central é a fonte canônica: exclui OPs canceladas/rascunhos, respeita
    // embalagem Colméia e separa ativas, impressas e finalizadas. O gerador
    // legado desta página consultava TODAS as OPs dos PVs e podia reimprimir
    // canceladas (PV-00162: 2.124 etiquetas indevidas em 25/08/2026).
    const params = new URLSearchParams();
    for (const id of selectedIds) params.append('sale_order', id);
    navigate(`/label-system?${params.toString()}`);
  };

  /** Abre BulkNfeDialog com os PVs selecionados.
   * mode='preview': só mostra previews lado a lado.
   * mode='emit': preview + botão grande de emitir todas em sequência. */
  const openBulkNfe = (mode: 'preview' | 'emit') => {
    if (selectedIds.size === 0) {
      toast.info('Selecione pelo menos um pedido.');
      return;
    }
    if (!confirmHidden(mode === 'emit' ? 'Emitir NF-e de' : 'Pré-visualizar NF-e de')) return;
    setBulkNfeMode(mode);
    setBulkNfeOpen(true);
  };

  const bulkNfeOrders = useMemo(() => {
    return orders.filter(o => selectedIds.has(o.id)).map(o => ({
      id: o.id,
      order_number: o.order_number,
      client_name: o.client_name,
    }));
  }, [orders, selectedIds]);

  const clearFilters = () => {
    setFilterStatus('all');
    setFilterRep('all');
    setFilterGroup('all');
    setFilterSegment('all');
    setFilterMonth('all');
    setSearchTerm('');
  };

  const openDupDialog = (orderId: string) => {
    setDupOrderId(orderId);
    setDupDialog(true);
  };

  // Restaura o detalhe a partir do ?pv= (F5, link colado, aba nova).
  //
  // Espera `orders` carregar: com a lista vazia o find falharia e o param seria
  // apagado antes de ter chance de resolver. Se o id não existir depois de
  // carregada — PV excluído, link velho, id digitado errado —, o param é limpo em
  // vez de ficar preso na URL prometendo um pedido que não abre.
  //
  // A guarda `detailDialogOpen` impede reabrir depois que o usuário fechou: o
  // fechamento limpa o param, mas sem ela um re-render entre as duas coisas
  // reabriria o dialog sozinho.
  const pvParam = searchParams.get('pv');
  useEffect(() => {
    // ⚠ Sem guarda por `selectedOrder?.id === pvParam`. Ela parecia sensata e
    // quebrava o caso principal: `selectedOrder` NUNCA é limpo ao fechar o
    // detalhe, então reabrir o mesmo PV por link (colar a URL de novo, voltar
    // pela aba) casava a guarda e o diálogo não abria mais. `detailDialogOpen`
    // sozinho já impede o efeito de reabrir o que o usuário acabou de fechar.
    if (!pvParam || isLoading || detailDialogOpen) return;
    const target = orders.find((o: any) => o.id === pvParam);
    if (!target) {
      setSearchParams(prev => {
        const next = new URLSearchParams(prev);
        next.delete('pv');
        return next;
      }, { replace: true });
      return;
    }
    void openOrderDetails(target);
    // openOrderDetails é recriada a cada render (não é useCallback); incluí-la
    // aqui dispararia o efeito em loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pvParam, isLoading, orders, detailDialogOpen]);

  // O detalhe copia o PV da lista e não volta a ler o cache. Sem este espelho,
  // Aprovar continua visível depois do confirm (status local = Rascunho) e o
  // segundo clique vira "Aprovado → Aprovado".
  useEffect(() => {
    if (!selectedOrder?.id) return;
    const live = orders.find((order: { id: string }) => order.id === selectedOrder.id);
    if (!live) return;
    if (live.status === selectedOrder.status && live.order_version === selectedOrder.order_version) return;
    setSelectedOrder((prev: { id: string } | null) => (
      prev && prev.id === live.id ? { ...prev, ...live } : prev
    ));
  }, [orders, selectedOrder?.id, selectedOrder?.status, selectedOrder?.order_version]);

  const prefetchPvConsumption = (id: string) => {
    void queryClient.prefetchQuery({
      queryKey: pvConsumptionQueryKey([id]),
      queryFn: () => loadPvConsumption([id]),
      staleTime: PV_CONSUMPTION_STALE_MS,
    });
  };

  const openOrderDetails = async (order: any) => {
    setSelectedOrder(order);
    setDetailDialogOpen(true);
    // Prefetch do consumo enquanto o detalhe ainda carrega os itens — o clique
    // em "Consumo de materiais" (mesma aba) reaproveita o cache.
    prefetchPvConsumption(order.id);
    // ?pv= na URL: o detalhe passa a sobreviver ao F5, abrir em duas abas e ser
    // mandado por link — antes ele só existia em estado local.
    //
    // ⚠ `replace: true`, NÃO push. Uma versão anterior usava push alegando que
    // "o Voltar do browser fecha o dialog" — não fecha: `detailDialogOpen` é
    // estado local e nada o observa quando o param some da URL. O push só
    // empilhava uma entrada morta por PV aberto (e duas, quando a própria URL
    // era a origem), fazendo o primeiro Voltar não fazer nada.
    //
    // ⚠ O NÚMERO do PV continua sendo <button>, não <a> (decisão do dono,
    // 07/08/2026): Ctrl+clique na linha já é o gesto de SELEÇÃO em massa, e um
    // link roubaria esse gesto. A endereçabilidade vem daqui, sem custo de gesto.
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.set('pv', order.id);
      return next;
    }, { replace: true });
    setLoadingOrderItems(true);
    const [itemsResult, productionOrdersResult] = await Promise.all([
      supabase.from('sale_order_items').select('*, technical_sheets(name, code, image_url, images)').eq('sale_order_id', order.id).order('created_at', { ascending: true }),
      supabase.from('orders').select('id, sale_order_item_id, material_status, notes').eq('sale_order_id', order.id),
    ]);
    const { data: items, error } = itemsResult;

    if (error || productionOrdersResult.error) {
      toast.error(`Erro: ${(error || productionOrdersResult.error)?.message}`);
      setSelectedOrderItems([]);
    } else {
      // Fetch color variant images
      const refIds = [...new Set((items || []).map(i => i.reference_id))];
      const { data: colorVariants } = await supabase.from('reference_color_variants').select('reference_id, color, image_url').in('reference_id', refIds);
      
      const mappedItems = (items || []).map(item => {
        const variant = colorVariants?.find(v => v.reference_id === item.reference_id && v.color === item.color);
        const productionOrders = (productionOrdersResult.data || []).filter(op => op.sale_order_item_id === item.id);
        return { ...item, variant_image_url: variant?.image_url || '', productionOrders };
      });
      // Sort by referência (código interno só como fallback) then by color.
      mappedItems.sort((a: any, b: any) => {
        const refA = (a.technical_sheets?.name || a.technical_sheets?.code || a.reference_id || '').toString();
        const refB = (b.technical_sheets?.name || b.technical_sheets?.code || b.reference_id || '').toString();
        const cmp = refA.localeCompare(refB, 'pt-BR', { numeric: true, sensitivity: 'base' });
        if (cmp !== 0) return cmp;
        return (a.color || '').localeCompare(b.color || '', 'pt-BR', { sensitivity: 'base' });
      });
      setSelectedOrderItems(mappedItems);
    }
    setLoadingOrderItems(false);
  };

  const handleBulkGenerateOPs = async (viabilityConfirmed = false) => {
    if (!canEditPv) {
      toast.error('Você não tem permissão para aprovar pedidos de venda.');
      return;
    }
    if (pendingOrders.length === 0) { toast.info('Nenhum rascunho para aprovar.'); return; }

    // Pré-check de viabilidade: bloqueia approval em massa de PVs com
    // delivery_deadline anterior à data mínima viável (capacidade dos
    // 9 setores + buffer + supplier descontando POs pending). Pré-2026-06
    // o sistema aprovava sem checar — geravam OPs que entravam em ondas
    // com purchase_deadline já vencido.
    const infeasibleOrders = pendingOrders.filter((o) => {
      const min = minBillingMap.get(o.id);
      return min && o.delivery_deadline && o.delivery_deadline < min;
    });
    if (infeasibleOrders.length > 0 && !viabilityConfirmed) {
      setPendingConfirm({
        title: `${infeasibleOrders.length} pedido(s) com data inviável`,
        description: (
          <div className="space-y-3">
            <p>A geração de OPs aprovará pedidos cujo prazo não comporta a produção:</p>
            <div className="space-y-1.5 rounded-md border border-border/60 bg-muted/30 p-3">
              {infeasibleOrders.slice(0, 5).map(order => (
                <div key={order.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 text-xs">
                  <span className="truncate font-mono font-semibold text-foreground">{order.order_number}</span>
                  <span className="font-mono tabular-nums">{formatDate(order.delivery_deadline)}</span>
                  <span className="font-mono tabular-nums text-destructive">mín. {formatDate(minBillingMap.get(order.id) || null)}</span>
                </div>
              ))}
              {infeasibleOrders.length > 5 && (
                <p className="pt-1 text-xs">... e mais {infeasibleOrders.length - 5}</p>
              )}
            </div>
            <p>Recomendado: ajuste as datas antes de continuar.</p>
          </div>
        ),
        actionLabel: 'Aprovar e gerar OPs',
        onConfirm: () => handleBulkGenerateOPs(true),
      });
      return;
    }

    setGeneratingOPs(true);
    let ordersProcessed = 0;
    let readinessBlockedCount = 0;
    const errors: string[] = [];
    const approvedOrderIds: string[] = [];

    // Enfileira em paralelo; worker materializa em série.
    try {
      const results = await Promise.allSettled(
        pendingOrders.map((order) => updateStatus.mutateAsync({
          id: order.id,
          status: 'Aprovado',
          silent: pendingOrders.length > 1,
        })),
      );
      results.forEach((result, index) => {
        const order = pendingOrders[index];
        if (result.status === 'fulfilled') {
          ordersProcessed += 1;
          approvedOrderIds.push(order.id);
          return;
        }
        if (result.reason instanceof SaleOrderReadinessBlockedError) {
          readinessBlockedCount += 1;
          return;
        }
        const message = result.reason instanceof Error
          ? result.reason.message
          : String(result.reason);
        errors.push(`${order.order_number}: ${message}`);
      });
    } finally {
      setGeneratingOPs(false);
    }

    if (ordersProcessed > 0) {
      toast.success(`${ordersProcessed} pedido(s) enfileirado(s) para aprovação.`);
      setPendingDistributeIds((prev) => {
        const next = new Set(prev);
        approvedOrderIds.forEach((id) => next.add(id));
        return next;
      });
    }
    if (readinessBlockedCount > 0 || errors.length > 0) {
      const summary: string[] = [];
      if (readinessBlockedCount > 0) summary.push(`${readinessBlockedCount} aguardam correção`);
      if (errors.length > 0) summary.push(`${errors.length} outra(s) falha(s)`);
      toast.warning(summary.join(' · '), errors.length > 0 ? {
        description: errors.slice(0, 3).join('; '),
      } : undefined);
    }
  };

  const handleExportSaleOrdersExcel = async (ordersToExport: typeof filteredOrders) => {
    if (ordersToExport.length === 0) { toast.error('Nenhum pedido para exportar.'); return; }

    // Build reference lookup: sale_order_id -> list of "Referência · código interno · cor"
    const refsByOrder: Record<string, string[]> = {};
    (allSaleItems || []).forEach((it: any) => {
      const id = it.sale_order_id;
      if (!id) return;
      if (!refsByOrder[id]) refsByOrder[id] = [];
      const ref = refById[it.reference_id];
      const label = [ref?.name, ref?.code && ref.code !== ref.name ? `Cód. interno: ${ref.code}` : ''].filter(Boolean).join(' · ') || it.reference_id;
      const entry = it.color ? `${label} (${it.color})` : label;
      if (!refsByOrder[id].includes(entry)) refsByOrder[id].push(entry);
    });

    // Economic group lookup
    const groupById: Record<string, string> = {};
    economicGroups.forEach((g: any) => { groupById[g.id] = g.name; });

    // Sort by economic group name, then by client name (keeps stores from same group together)
    const sorted = [...ordersToExport].sort((a, b) => {
      const aGroupId = clientGroupMap[a.client_name] || '';
      const bGroupId = clientGroupMap[b.client_name] || '';
      const aGroup = groupById[aGroupId] || '';
      const bGroup = groupById[bGroupId] || '';
      if (aGroup !== bGroup) return aGroup.localeCompare(bGroup, 'pt-BR');
      return (a.client_name || '').localeCompare(b.client_name || '', 'pt-BR');
    });

    const ExcelJS = (await import('exceljs')).default;
    const workbook = new ExcelJS.Workbook();
    const ws = workbook.addWorksheet('Pedidos de Venda');
    ws.columns = [
      { header: 'Grupo Econômico', key: 'grupo', width: 25 },
      { header: 'Razão Social', key: 'razao_social', width: 32 },
      { header: 'Nº Pedido Sistema', key: 'order_number', width: 18 },
      { header: 'Nº Pedido Cliente', key: 'client_order_number', width: 18 },
      { header: 'Cidade/UF', key: 'cidade', width: 22 },
      { header: 'Valor Total', key: 'total', width: 16 },
      { header: 'Qtd Pares', key: 'pares', width: 12 },
      { header: 'Referências', key: 'referencias', width: 50 },
      { header: 'Semana Faturamento', key: 'semana', width: 20 },
      { header: 'Status', key: 'status', width: 16 },
      { header: 'Representante', key: 'representante', width: 22 },
    ];

    // Header style
    const headerRow = ws.getRow(1);
    headerRow.font = { bold: true };
    headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };

    sorted.forEach(order => {
      const client = clientByName[(order.client_name || '').toLowerCase()];
      const groupId = clientGroupMap[order.client_name] || '';
      const groupName = groupById[groupId] || '';
      const cidade = client ? [client.cidade, (client as any).estado].filter(Boolean).join('/') : '';
      const semana = (order as any).billing_week || order.delivery_week || '';
      ws.addRow({
        grupo: groupName,
        razao_social: order.client_name || '',
        order_number: order.order_number || '',
        client_order_number: order.client_order_number || '',
        cidade,
        total: Number(order.total || 0),
        pares: pairsBySaleOrder[order.id] || 0,
        referencias: (refsByOrder[order.id] || []).join(', '),
        semana,
        status: order.status || '',
        representante: order.representative || '',
      });
    });

    // Format currency column
    ws.getColumn('total').numFmt = '"R$"#,##0.00';

    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pedidos_venda_${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
    window.URL.revokeObjectURL(url);
    toast.success(`Excel gerado com ${sorted.length} pedido(s)!`);
  };

  if (isLoading) {
    return (
      <div className="w-full space-y-4">
        <EditorialPageHeader
          density="compact"
          sectionLabel="COMERCIAL · PV"
          title="Pedidos de Venda"
          description="Gestão comercial e geração de ordens de produção"
        />
        <SalesOperationsRailSkeleton />
        <TableSkeleton rows={8} />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="w-full space-y-4">
        <EditorialPageHeader
          density="compact"
          sectionLabel="COMERCIAL · PV"
          title="Pedidos de Venda"
          description="Gestão comercial e geração de ordens de produção"
        />
        <EmptyState
          icon={AlertTriangle}
          title="Erro ao carregar pedidos"
          description={error?.message || 'Tente recarregar a página.'}
          action={<Button variant="outline" onClick={() => window.location.reload()}>Recarregar</Button>}
        />
      </div>
    );
  }

  // Aba de Pendências — mesma troca de visão por URL que o `?view=consumo` já usa,
  // sem rota nova (requisito 13 de specs/pv-producao-performance-e-pendencias.md).
  if (isPendenciasView) {
    return (
      <div className="w-full space-y-4">
        <EditorialPageHeader
          density="compact"
          sectionLabel="COMERCIAL · PV"
          title="Pendências de lançamento"
          description="Itens que não viraram OP, material que faltou e prazos inviáveis"
          actions={
            <Button variant="outline" size="sm" className="h-9 gap-2" onClick={() => navigate('/sales')}>
              <ClipboardList className="h-4 w-4" />
              Voltar aos pedidos
            </Button>
          }
        />
        <PendenciasView />
      </div>
    );
  }

  // Consumo de Materiais — página cheia (`?view=consumo&ids=`), na mesma aba
  // a partir do PV. URL compartilhável / F5. Usa `loadPvConsumption`.
  if (isConsumptionView) {
    return (
      <>
        <div className="w-full space-y-4">
          <EditorialPageHeader
            density="compact"
            sectionLabel="COMERCIAL · PV"
            title="Consumo de Materiais"
            description={
              consumptionViewOrders.length === 1
                ? `Pedido ${consumptionViewOrders[0].order_number} — o que comprar, quanto falta e a grade do solado`
                : 'Demanda somada dos pedidos selecionados — o que comprar e quanto falta'
            }
            meta={
              consumptionViewOrders.length > 1
                ? <><strong>{consumptionViewOrders.length}</strong> PEDIDOS NO ESCOPO</>
                : undefined
            }
            actions={
              <Button variant="outline" size="sm" className="h-9 gap-2" onClick={closeConsumptionView}>
                <ClipboardList className="h-4 w-4" />
                Voltar aos pedidos
              </Button>
            }
          />
          {consumptionViewIds.length === 0 ? (
            <EmptyState
              icon={FileText}
              title="Nenhum pedido no escopo"
              description="Volte à lista e selecione os pedidos para ver o consumo."
              action={<Button variant="outline" size="sm" onClick={closeConsumptionView}>Selecionar pedidos</Button>}
            />
          ) : (
            <SummaryConsumptionPanel
              saleOrderIds={consumptionViewIds}
              onGerarOC={canBuy ? () => openPvPurchaseOrders(
                consumptionViewOrders.map((o: { order_number: string }) => o.order_number),
              ) : undefined}
            />
          )}
        </div>

      </>
    );
  }

  return (
    <>
      <div className="w-full space-y-4">
        <EditorialPageHeader
          density="compact"
          sectionLabel="COMERCIAL · PV"
          title="Pedidos de Venda"
          description="Gestão comercial e geração de ordens de produção"
          actions={
            <>
              <Button
                variant="outline"
                size="sm"
                className="h-9 gap-2"
                onClick={() => navigate('/sales?view=pendencias')}
                title="Falhas de lançamento, baixa parcial e datas inviáveis"
              >
                <AlertTriangle className="h-4 w-4" />
                <span className="hidden sm:inline">Pendências</span>
              </Button>
              {perm.canCreate && (
                <Button size="sm" onClick={() => navigate('/sales/new')} className="h-9 gap-2">
                  <Plus className="h-4 w-4" />
                  <span className="hidden sm:inline">Novo Pedido</span>
                </Button>
              )}
              {canEditPv && <Button
                variant="outline"
                size="sm"
                // Confirmação com CONTAGEM antes de rodar. Esta é a ação mais cara
                // da tela — aprova rascunhos, gera OPs, debita estoque e cria
                // contas a receber — e ia em 1 clique, sem aviso. O escopo segue
                // sendo a base inteira (decisão do dono, 07/08/2026): ela ignora
                // aba, filtro e seleção de propósito, por ser rotina de fim de dia.
                // O que faltava era o usuário saber QUANTOS antes de disparar.
                onClick={() => {
                  if (pendingOrders.length === 0) { toast.info('Nenhum rascunho para aprovar.'); return; }
                  setPendingConfirm({
                    title: `Gerar OPs para ${pendingOrders.length} rascunho(s)?`,
                    description: (
                      <div className="space-y-2">
                        <p>Isto aprova <strong>todos</strong> os pedidos em Rascunho do sistema — não apenas os da aba ou do filtro atual.</p>
                        <p className="text-muted-foreground">Gera as ordens de produção, reserva/debita material e cria as contas a receber.</p>
                      </div>
                    ),
                    actionLabel: `Gerar OPs (${pendingOrders.length})`,
                    onConfirm: () => { void handleBulkGenerateOPs(); },
                  });
                }}
                disabled={generatingOPs}
                className="h-9 gap-2"
                // "rascunho", não "pendente": pendingOrders filtra status === 'Rascunho',
                // e 'Pendente' é OUTRO status canônico — o rótulo antigo apontava
                // para o conjunto errado.
                title={pendingOrders.length > 0 ? `Aprovar ${pendingOrders.length} rascunho(s)` : 'Não há rascunhos para aprovar'}
              >
                {generatingOPs ? <Loader2 className="h-4 w-4 animate-spin" /> : <Factory className="h-4 w-4" />}
                <span className="hidden sm:inline">Gerar OPs</span>
                {pendingOrders.length > 0 && (
                  <Badge variant="secondary" className="ml-1 h-5 px-1.5 text-xs">{pendingOrders.length}</Badge>
                )}
              </Button>}
              <Button
                variant="outline"
                size="sm"
                className="h-9 gap-2"
                onClick={() => navigate('/label-system')}
                aria-label="Etiqueta Individual"
                title="Abrir a geração de etiquetas térmicas das caixas individuais"
              >
                <Barcode className="h-4 w-4" />
                <span className="hidden sm:inline">Etiqueta Individual</span>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="h-9 gap-2">
                    <DotsThree className="h-4 w-4" weight="bold" />
                    <span className="hidden sm:inline">Mais</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-56">
                  <DropdownMenuItem onSelect={() => setImportClientsOpen(true)} className="gap-2">
                    <Upload className="h-4 w-4" />
                    Importar Clientes
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => { void handleExportSaleOrdersExcel(sortedOrders); }} className="gap-2">
                    <FileSpreadsheet className="h-4 w-4" />
                    Exportar Excel
                  </DropdownMenuItem>
                  {isAdmin && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        disabled={resyncOPs.isPending}
                        onSelect={() => setPendingConfirm({
                          title: 'Resincronizar OPs com as fichas?',
                          description: 'Cada OP ativa será revalidada e resincronizada em uma transação isolada. OPs com fato físico ou erro permanecem intactas; o histórico não é reescrito.',
                          actionLabel: 'Resincronizar',
                          onConfirm: () => resyncOPs.mutate(),
                        })}
                        className="gap-2"
                      >
                        {resyncOPs.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                        Resync Fichas
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          }
        />

        {/* Main tabs: Ativos vs Faturados */}
        <div className="flex items-center gap-1 overflow-x-auto border-b" role="tablist" aria-label="Situação dos pedidos">
          <button
            type="button"
            onClick={() => setMainTab('ativos')}
            role="tab"
            aria-selected={mainTab === 'ativos'}
            className={cn(
              'px-4 py-2 text-sm font-medium transition-colors border-b-2',
              mainTab === 'ativos'
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            )}
          >
            Pedidos Ativos
            <Badge
              variant={searchTabCounts && searchTabCounts.ativos > 0 && mainTab !== 'ativos' ? 'default' : 'secondary'}
              title={searchTabCounts ? 'Resultados da busca nesta aba' : undefined}
              className="ml-2 h-5 px-1.5 text-xs"
            >
              {searchTabCounts ? searchTabCounts.ativos : activeCount}
            </Badge>
          </button>
          <button
            type="button"
            onClick={() => setMainTab('faturados')}
            role="tab"
            aria-selected={mainTab === 'faturados'}
            className={cn(
              'px-4 py-2 text-sm font-medium transition-colors border-b-2',
              mainTab === 'faturados'
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            )}
          >
            Faturados / Sem NF
            <Badge
              variant={searchTabCounts && searchTabCounts.faturados > 0 && mainTab !== 'faturados' ? 'default' : 'secondary'}
              title={searchTabCounts ? 'Resultados da busca nesta aba' : undefined}
              className="ml-2 h-5 px-1.5 text-xs"
            >
              {searchTabCounts ? searchTabCounts.faturados : billedCount}
            </Badge>
          </button>
          <button
            type="button"
            onClick={() => setMainTab('cancelados')}
            role="tab"
            aria-selected={mainTab === 'cancelados'}
            className={cn(
              'px-4 py-2 text-sm font-medium transition-colors border-b-2',
              mainTab === 'cancelados'
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            )}
          >
            Cancelados
            <Badge
              variant={searchTabCounts && searchTabCounts.cancelados > 0 && mainTab !== 'cancelados' ? 'default' : 'secondary'}
              title={searchTabCounts ? 'Resultados da busca nesta aba' : undefined}
              className="ml-2 h-5 px-1.5 text-xs"
            >
              {searchTabCounts ? searchTabCounts.cancelados : cancelledCount}
            </Badge>
          </button>
        </div>

        <SalesOperationsRail
          scopeLabel={currentScopeLabel}
          orderCount={kpis.count}
          pairs={totalPares}
          drafts={kpis.pending}
          approved={kpis.approved}
          inProduction={kpis.inProduction}
          deadlineRisk={deadlineRiskCount}
          total={canSeeFinancialValues ? formatCurrency(kpis.total) : undefined}
        />

        {/* Search & Filter Bar */}
        <div className="flex flex-col gap-2 rounded-lg border bg-card p-2 shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[16rem] flex-[1_1_32rem] max-w-2xl">
              <SmartSearch
                value={searchTerm}
                onChange={setSearchTerm}
                getSuggestions={searchSuggestions}
                fieldLabels={{ name: 'Cliente', category: 'Representante', sku: 'Referência' }}
                placeholder="Buscar PV, cliente… ; refina, ref/cor, /grupo ou cole vários PVs"
              />
            </div>
            {looksLikeOrderCodeList(searchTerm, knownSaleOrderCodes) && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="h-9 gap-1.5"
                disabled={matchedCodeIds.length === 0}
                onClick={() => sel.selectMatchingIds(matchedCodeIds)}
              >
                <CheckSquare className="h-4 w-4" />
                Selecionar os que bateram
                {matchedCodeIds.length > 0 ? ` (${matchedCodeIds.length})` : ''}
              </Button>
            )}
            <Button
              variant={showFilters || activeFiltersCount > 0 ? 'secondary' : 'outline'}
              size="sm"
              className="gap-2 h-9"
              onClick={() => setShowFilters(!showFilters)}
            >
              <Filter className="h-3.5 w-3.5" />
              Filtros
              {activeFiltersCount > 0 && (
                <Badge variant="default" className="ml-1 h-5 px-1.5 text-xs">{activeFiltersCount}</Badge>
              )}
            </Button>
            {!showFilters && activeFilterChips.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {activeFilterChips.map(chip => (
                  <Badge key={chip.key} variant="outline" className="h-7 gap-1 pl-2 pr-1 text-xs font-medium">
                    {chip.label}
                    <button
                      type="button"
                      onClick={chip.onRemove}
                      className="rounded-sm p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      aria-label={`Remover filtro ${chip.label}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </Badge>
                ))}
              </div>
            )}
            {activeFiltersCount > 0 && (
              <Button variant="ghost" size="sm" className="h-9 text-xs text-muted-foreground" onClick={clearFilters}>
                <X className="h-3 w-3 mr-1" /> Limpar
              </Button>
            )}
            <span className="ml-auto hidden text-right text-[10px] uppercase tracking-wider text-muted-foreground lg:block">
              <strong className="font-mono text-xs text-foreground">{sortedOrders.length}</strong> PVs visíveis<br />
              <strong className="font-mono text-xs text-foreground">{totalPares.toLocaleString('pt-BR')}</strong> pares
            </span>
          </div>

          {/* Busca ATRAVESSA as abas (spec R5): mostra a contagem da aba atual
              e, quando há match em outra aba, um link clicável pra ela — nunca
              deixa um PV existente "invisível" pela aba selecionada. */}
          {searchTerm.trim() && searchTabCounts && (
            <p className="text-xs text-muted-foreground -mt-1">
              {filteredOrders.length} resultado{filteredOrders.length !== 1 ? 's' : ''} em{' '}
              <span className="font-medium text-foreground">{mainTab === 'faturados' ? 'Faturados / Sem NF' : mainTab === 'cancelados' ? 'Cancelados' : 'Pedidos Ativos'}</span>
              {(['ativos', 'faturados', 'cancelados'] as const)
                .filter(t => t !== mainTab && searchTabCounts[t] > 0)
                .map(t => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setMainTab(t)}
                    className="ml-2 underline underline-offset-2 text-primary hover:text-primary/80"
                  >
                    {t === 'ativos' ? 'Ativos' : t === 'faturados' ? 'Faturados / Sem NF' : 'Cancelados'} ({searchTabCounts[t]})
                  </button>
                ))}
              {searchTabCounts.ativos + searchTabCounts.faturados + searchTabCounts.cancelados === 0 && (
                <span className="ml-1">— nenhum resultado em nenhuma aba</span>
              )}
            </p>
          )}

          {/* Filter Row */}
          {showFilters && (
            <div className="flex flex-wrap items-center gap-3 p-3 rounded-lg border bg-muted/30">
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground uppercase tracking-wider">Status</Label>
                <Select value={filterStatus} onValueChange={setFilterStatus}>
                  <SelectTrigger aria-label="Filtrar por status" className="h-9 w-[140px] text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos</SelectItem>
                    {FILTER_STATUS_OPTIONS.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground uppercase tracking-wider">Representante</Label>
                <Select value={filterRep} onValueChange={setFilterRep}>
                  <SelectTrigger aria-label="Filtrar por representante" className="h-9 w-[160px] text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos</SelectItem>
                    {uniqueReps.map(r => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground uppercase tracking-wider">Grupo Econômico</Label>
                <Select value={filterGroup} onValueChange={setFilterGroup}>
                  <SelectTrigger aria-label="Filtrar por grupo econômico" className="h-9 w-[160px] text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos</SelectItem>
                    {economicGroups.map(g => <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground uppercase tracking-wider">Segmento</Label>
                <Select value={filterSegment} onValueChange={setFilterSegment}>
                  <SelectTrigger aria-label="Filtrar por segmento" className="h-9 w-[140px] text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos</SelectItem>
                    <SelectItem value="Adulto">Adulto</SelectItem>
                    <SelectItem value="Infantil">Infantil</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground uppercase tracking-wider">Mês Fat.</Label>
                <Select value={filterMonth} onValueChange={setFilterMonth}>
                  <SelectTrigger aria-label="Filtrar por mês de faturamento" className="h-9 w-[160px] text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos</SelectItem>
                    {uniqueMonths.map(m => {
                      const [y, mo] = m.split('-').map(Number);
                      const label = new Date(y, mo - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
                      return <SelectItem key={m} value={m}>{label.charAt(0).toUpperCase() + label.slice(1)}</SelectItem>;
                    })}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
        </div>

        {/* Table */}
        {filteredOrders.length === 0 ? (
          <Panel flush>
            <EmptyState
              icon={ShoppingCart}
              title={orders.length === 0 ? 'Nenhum pedido de venda' : searchTerm.trim() ? `Nenhum resultado para "${searchTerm.trim()}"` : 'Nenhum pedido encontrado'}
              description={orders.length === 0 ? 'Crie o primeiro pedido de venda.' : searchTerm.trim() ? 'A busca varre todas as abas — confira o termo ou limpe a busca.' : 'Nenhum pedido encontrado com os filtros atuais.'}
              action={
                searchTerm.trim()
                  ? <Button variant="outline" size="sm" onClick={() => setSearchTerm('')}>Limpar busca</Button>
                  : activeFiltersCount > 0 ? <Button variant="link" size="sm" onClick={clearFilters}>Limpar filtros</Button> : undefined
              }
            />
          </Panel>
        ) : (
          <>
          {isMobile ? (
          <div className="space-y-2">
            {visibleOrders.map(order => (
              <SaleOrderMobileCard
                key={order.id}
                order={order}
                pairs={pairsBySaleOrder[order.id] || 0}
                minBilling={minBillingMap.get(order.id) || null}
                floorProgress={floorProgressById.get(order.id)}
                materialShortage={materialShortageById.get(order.id)}
                atelierHolds={atelierHoldsById.get(order.id)}
                selected={sel.isSelected(order.id)}
                isInfantil={!!segmentsBySaleOrder[order.id]?.has('Infantil')}
                canSeeFinancialValues={canSeeFinancialValues}
                canEditPv={canEditPv && (order as { command_phase?: string }).command_phase !== 'processing'}
                onToggleSelect={() => sel.toggle(order.id)}
                onOpenDetails={() => openOrderDetails(order)}
                onPrefetchConsumption={() => prefetchPvConsumption(order.id)}
                onOpenConsumption={() => openPvConsumption([order.id])}
                onEdit={() => navigate(`/sales/edit/${order.id}`)}
              />
            ))}
          </div>
          ) : (
          <div
            ref={sel.containerRef}
            onMouseDown={sel.onContainerMouseDown}
            data-marquee-container
            className="relative overflow-x-auto rounded-lg border border-border bg-card shadow-sm"
          >
            <Table className="min-w-[640px]">
              <TableHeader>
                <TableRow className="sticky top-0 z-sticky bg-muted/40 backdrop-blur-sm hover:bg-muted/40 [&_th]:text-xs [&_th]:font-bold [&_th]:uppercase [&_th]:tracking-wider [&_th]:text-muted-foreground">
                  <TableHead className="w-10">
                    <Checkbox
                      checked={selectedIds.size === filteredOrders.length && filteredOrders.length > 0}
                      onCheckedChange={toggleSelectAll}
                      aria-label="Selecionar todos os pedidos visíveis"
                    />
                  </TableHead>
                  <SortHead sk="order_number" sort={sort} onSort={toggleSort}>Nº Pedido</SortHead>
                  <TableHead>Nº Cliente</TableHead>
                  <SortHead sk="client_name" sort={sort} onSort={toggleSort}>Cliente</SortHead>
                  <TableHead>Cidade</TableHead>
                  {canSeeFinancialValues && <SortHead sk="total" sort={sort} onSort={toggleSort} align="right">Total</SortHead>}
                  <SortHead sk="status" sort={sort} onSort={toggleSort}>Status</SortHead>
                  <TableHead>Setor</TableHead>
                  <SortHead sk="pairs" sort={sort} onSort={toggleSort} align="right">Pares</SortHead>
                  <SortHead sk="delivery_deadline" sort={sort} onSort={toggleSort}>Entrega / Fat.</SortHead>
                  <SortHead sk="production_order" sort={sort} onSort={toggleSort}>Ordem de produção</SortHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleOrders.map(order => {
                  const isSelected = sel.isSelected(order.id);
                  const isOverdue = order.delivery_deadline && parseDateOnly(order.delivery_deadline) < new Date() && !TERMINAL_BILLED_STATUSES.includes(order.status) && order.status !== 'Cancelado';
                  const isInformal = (order as any).nfe_required === false;
                  // PV com NF-e emitida — guiado pela TABELA nfe_emitidas (fonte da
                  // verdade fiscal), não pelo status do PV. User pediu (19/05/2026)
                  // pra usar marcação real de NF: status pode estar inconsistente
                  // (PV faturado externamente, sync errado, etc), mas se existe
                  // registro de NF autorizada no banco, fica verde.
                  const hasEmittedNfe = nfeIssuedSaleOrderIds.has(order.id);
                  const minBilling = minBillingMap.get(order.id) || null;
                  const isInfeasible = !!(
                    minBilling && order.delivery_deadline && order.delivery_deadline < minBilling
                    && !TERMINAL_BILLED_STATUSES.includes(order.status)
                    && order.status !== 'Cancelado'
                  );
                  // Pedido com alguma referência infantil (shoe_category infantil/kids/
                  // criança/bebê). Marca com badge rosa-claro + ícone pra identificar
                  // de relance no meio dos pedidos adultos.
                  const isInfantil = !!segmentsBySaleOrder[order.id]?.has('Infantil');
                  return (
                    <TableRow
                      key={order.id}
                      data-marquee-item
                      data-marquee-id={order.id}
                      className={cn(
                        'group cursor-pointer border-l-4 border-l-transparent transition-colors',
                        isSelected ? 'border-l-primary bg-primary/10 hover:bg-primary/15' : 'hover:bg-muted/50',
                        (isOverdue || isInfeasible) && '!border-l-destructive',
                        isInformal && !isSelected && !(isOverdue || isInfeasible) && 'border-l-amber-500',
                        hasEmittedNfe && !isSelected && !(isOverdue || isInfeasible) && 'border-l-emerald-500',
                      )}
                      onClick={(e) => {
                        const target = e.target as HTMLElement;
                        // Ignora clicks em interativos — Select status, checkbox,
                        // botões da coluna Ações, etc. (idem comportamento anterior).
                        if (target.closest('button, a, input, [role="combobox"], [role="checkbox"], [data-radix-collection-item], [role="menuitem"]')) return;
                        // Modifier-aware select: Shift = range, Ctrl/Cmd = toggle,
                        // click normal abre o dialog de detalhes (preserva UX).
                        if (e.shiftKey || e.ctrlKey || e.metaKey) {
                          sel.toggle(order.id, e);
                          return;
                        }
                        openOrderDetails(order);
                      }}
                    >
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <Checkbox checked={isSelected} onCheckedChange={() => sel.toggle(order.id)} aria-label={`Selecionar pedido ${order.order_number}`} />
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5 min-w-0 max-w-[220px]">
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); openOrderDetails(order); }}
                            className={cn(
                              'font-mono text-sm text-primary hover:underline font-bold text-left shrink-0',
                              isInfantil && INFANTIL_ORDER_NUMBER_CLASS,
                            )}
                          >
                            <HighlightMatch text={order.order_number || '—'} term={searchTerm} />
                          </button>
                          <span
                            className="text-[11px] text-muted-foreground uppercase font-medium truncate"
                            title={formatDate(order.created_at)}
                          >
                            {formatDate(order.created_at)}
                          </span>
                          {hasEmittedNfe && (
                            <Badge variant="outline" className="h-4 px-1 text-[10px] uppercase font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40 shrink-0">
                              NF
                            </Badge>
                          )}
                          {isInformal && (
                            <Badge variant="outline" className="h-4 px-1 text-[10px] uppercase font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40 shrink-0">
                              Sem NF
                            </Badge>
                          )}
                          {isInfantil && (
                            <Badge variant="outline" className="h-4 pl-1 pr-1 text-[10px] uppercase font-bold bg-pink-500/15 text-pink-700 dark:text-pink-300 border-pink-500/40 gap-0.5 shrink-0">
                              <Baby className="h-3 w-3" weight="fill" /> Infantil
                            </Badge>
                          )}
                          {order.order_type && order.order_type !== 'carteira' && ORDER_TYPE_LABELS[order.order_type] && (
                            <Badge variant="outline" className="h-4 px-1 text-[10px] uppercase font-bold bg-primary/10 text-primary border-primary/30 shrink-0">
                              {ORDER_TYPE_LABELS[order.order_type]}
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                        {order.client_order_number
                          ? <HighlightMatch text={order.client_order_number} term={searchTerm} />
                          : '—'}
                      </TableCell>
                      <TableCell>
                        <div
                          className="flex items-baseline gap-1.5 min-w-0 max-w-[240px]"
                          title={[order.client_name, order.client_cnpj].filter(Boolean).join(' · ')}
                        >
                          <span className="font-semibold text-sm truncate min-w-0">
                            <HighlightMatch text={order.client_name} term={searchTerm} />
                          </span>
                          <span className="text-[11px] text-muted-foreground truncate shrink min-w-0">
                            {order.client_cnpj
                              ? <HighlightMatch text={order.client_cnpj} term={searchTerm} />
                              : null}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <span className="text-sm truncate max-w-[120px] block">
                          {(() => {
                            const client = clientByName[(order.client_name || '').toLowerCase()];
                            return client ? [client.cidade, client.estado].filter(Boolean).join('/') : '—';
                          })()}
                        </span>
                      </TableCell>
                      {canSeeFinancialValues && (
                        <TableCell className="text-right tabular-nums">
                          <div className="flex flex-col items-end">
                            <span className="font-mono font-bold text-sm text-primary">{formatCurrency(Number(order.total))}</span>
                          </div>
                        </TableCell>
                      )}
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <div className="flex flex-col items-start gap-1">
                        {(() => {
                          const phase = (order as { command_phase?: string }).command_phase || 'idle';
                          const target = (order as { command_target_status?: string | null }).command_target_status;
                          const cmdError = (order as { command_error?: string | null }).command_error;
                          const isProcessing = phase === 'processing';
                          const isFailed = phase === 'failed';
                          const blocksRetry = isFailed && saleOrderMaterializationRetryBlocked(cmdError);
                          if (isProcessing || isFailed) {
                            return (
                              <div className="flex flex-col gap-1 max-w-[220px]">
                                <Badge
                                  variant="outline"
                                  className={`text-xs gap-1 ${isFailed ? 'bg-destructive/10 text-destructive border-destructive/30' : 'bg-amber-500/10 text-amber-600 border-amber-500/30'}`}
                                >
                                  {isProcessing
                                    ? <Loader2 className="h-3 w-3 animate-spin" aria-label="Processando" />
                                    : <span className="h-1.5 w-1.5 rounded-full bg-destructive" />}
                                  {isProcessing
                                    ? `Processando → ${target || '…'}`
                                    : `Erro → ${target || '…'}`}
                                </Badge>
                                {isFailed && (
                                  <div className="flex flex-wrap gap-1">
                                    {!blocksRetry && (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        className="h-6 px-1.5 text-[10px]"
                                        disabled={retryMaterialization.isPending}
                                        onClick={() => retryMaterialization.mutate(order.id)}
                                      >
                                        Tentar de novo
                                      </Button>
                                    )}
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      className="h-6 px-1.5 text-[10px]"
                                      disabled={discardMaterialization.isPending}
                                      onClick={() => discardMaterialization.mutate(order.id)}
                                    >
                                      Descartar
                                    </Button>
                                  </div>
                                )}
                                {isFailed && blocksRetry && (
                                  <span className="text-[10px] text-destructive" title={cmdError || undefined}>
                                    {SALE_ORDER_PZ103_LIST_MESSAGE}
                                  </span>
                                )}
                                {isFailed && !blocksRetry && cmdError && (
                                  <span className="text-[10px] text-destructive line-clamp-2" title={cmdError}>
                                    {cmdError}
                                  </span>
                                )}
                              </div>
                            );
                          }
                          return (
                        <Select value={order.status} disabled={!canEditPv || updateStatus.isPending || isProcessing} onValueChange={async (v) => {
                          const prev = order.status;
                          try {
                            const result = await updateStatus.mutateAsync({ id: order.id, status: v });
                            if (v === 'Aprovado' && prev !== 'Aprovado') {
                              if ((result as { enqueued?: boolean })?.enqueued) {
                                setPendingDistributeIds((prevSet) => new Set(prevSet).add(order.id));
                              } else {
                                openPostApprovalDistribute([{
                                  id: order.id,
                                  order_number: order.order_number,
                                  delivery_deadline: order.delivery_deadline,
                                }]);
                              }
                            }
                          } catch {
                            // A mutation é a dona única do feedback: readiness abre
                            // a janela estruturada e os demais erros geram um toast.
                            // mutateAsync ainda rejeita depois do onError; engolir
                            // aqui evita duas mensagens para a mesma falha.
                          }
                        }}>
                          <SelectTrigger aria-label={`Status do pedido ${order.order_number}: ${saleOrderDisplayStatus(order.status, atelierHoldsById.get(order.id))}. Alterar`} className="h-7 w-[130px] text-xs border-0 bg-transparent p-0 shadow-none hover:ring-1 hover:ring-border [&>svg]:hidden disabled:opacity-60">
                            <Badge variant="outline" className={`${STATUS_COLORS[saleOrderDisplayStatus(order.status, atelierHoldsById.get(order.id))] || ''} text-xs gap-1`}>
                              {statusPendingId === order.id
                                ? <Loader2 className="h-3 w-3 mr-1 animate-spin" aria-label="Processando" />
                                : <span className={`h-1.5 w-1.5 rounded-full mr-1.5 ${STATUS_DOT[saleOrderDisplayStatus(order.status, atelierHoldsById.get(order.id))]}`} />}
                              {saleOrderDisplayStatus(order.status, atelierHoldsById.get(order.id))}
                              <CaretDown className="h-3 w-3 opacity-50" />
                            </Badge>
                          </SelectTrigger>
                          <SelectContent>
                            {/* Só transições válidas pela state machine (+ o status
                                atual, pra a Select ter um valor selecionável). O `??`
                                é obrigatório: status legado fora de STATUS_OPTIONS
                                deixaria a lista vazia e a Select sem valor. */}
                            {(STATUS_TRANSITION_OPTIONS[order.status] ?? [order.status]).map(s => (
                              <SelectItem key={s} value={s}>
                                <span className="flex items-center gap-2">
                                  <span className={`h-2 w-2 rounded-full ${STATUS_DOT[s]}`} />
                                  {s}
                                </span>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                          );
                        })()}
                        {/* Falta de material do PV: aviso, não trava (decisão do dono). */}
                        <SaleOrderMaterialShortageBadge
                          status={order.status}
                          info={materialShortageById.get(order.id)}
                        />
                        {/* Bloqueio de cadastro: aqui a aprovação FALHA mesmo. */}
                        <SaleOrderGateBlockBadge
                          status={order.status}
                          blocks={gateBlocksById.get(order.id)}
                        />
                        <SaleOrderAtelierProductionHoldBadge
                          status={order.status}
                          holds={atelierHoldsById.get(order.id)}
                          orderNumber={order.order_number}
                        />
                        </div>
                      </TableCell>
                      <TableCell>
                        <SaleOrderFloorProgressSummary
                          status={order.status}
                          progress={floorProgressById.get(order.id)}
                        />
                      </TableCell>
                      <TableCell className="text-right text-xs font-mono font-semibold tabular-nums">
                        {(pairsBySaleOrder[order.id] || 0).toLocaleString('pt-BR')}
                      </TableCell>
                      <TableCell
                        className={cn(
                          'text-xs tabular-nums',
                          (isOverdue || isInfeasible) ? 'text-destructive font-semibold' : 'text-muted-foreground'
                        )}
                        title={
                          isInfeasible && minBilling
                            ? `DATA INVIÁVEL — mínima necessária: ${formatDate(minBilling)} (considera estoque, supplier lead time descontando POs em trânsito, e capacidade dos 9 setores).`
                            : isOverdue
                              ? 'Prazo de entrega já passou.'
                              : undefined
                        }
                      >
                        <div className="flex items-baseline gap-1.5 min-w-0">
                          <span className="shrink-0">
                            {formatDate(order.delivery_deadline)}
                            {(isOverdue || isInfeasible) && <AlertTriangle className="ml-1 inline h-3.5 w-3.5 align-text-bottom" />}
                          </span>
                          {isInfeasible && minBilling ? (
                            <span className="text-[11px] font-mono text-destructive font-bold truncate" title={`Mínima: ${formatDate(minBilling)}`}>
                              MÍN {formatDate(minBilling)}
                            </span>
                          ) : (order.delivery_month || order.delivery_week) ? (
                            <span
                              className="text-[11px] text-muted-foreground font-mono truncate"
                              title={[order.delivery_month, order.delivery_week].filter(Boolean).join(' ')}
                            >
                              {[order.delivery_month, order.delivery_week].filter(Boolean).join(' ')}
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity">
                          <Button variant="ghost" size="icon" className="h-7 w-7" title="Gerar pedido (PDF)" onClick={() => { void printSaleOrderPdf(order); }}>
                            <Printer className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-7 w-7" title="Duplicar para lojas" onClick={() => openDupDialog(order.id)}>
                            <Copy className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            title={(order as { command_phase?: string }).command_phase === 'processing'
                              ? 'Aguarde a materialização terminar'
                              : 'Editar'}
                            disabled={!canEditPv || (order as { command_phase?: string }).command_phase === 'processing'}
                            onClick={() => navigate(`/sales/edit/${order.id}`)}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-7 w-7" title="Consumo de materiais" onMouseEnter={() => prefetchPvConsumption(order.id)} onClick={() => openPvConsumption([order.id])}>
                            <Package className="h-3.5 w-3.5" />
                          </Button>
                          {isAdmin && order.status === 'Faturado' && (
                            <RevertInvoiceButton
                              saleOrderId={order.id}
                              orderNumber={order.order_number}
                              size="icon"
                            />
                          )}
                          {isAdmin && !TERMINAL_BILLED_STATUSES.includes(order.status) && order.status !== 'Cancelado' && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-primary hover:text-primary hover:bg-primary/10"
                              title="Forçar Produção (admin)"
                              onClick={() => setPendingConfirm({
                                title: `Forçar produção do pedido ${order.order_number}?`,
                                description: 'Isso irá colocar o pedido em "Em Produção", criar OPs ausentes e gerar etapas. Apenas administradores podem executar.',
                                actionLabel: 'Forçar produção',
                                onConfirm: async () => {
                                try {
                                  const expectedVersion = Number(order.order_version);
                                  if (!Number.isInteger(expectedVersion) || expectedVersion < 0) {
                                    throw new Error('Versão do PV indisponível. Recarregue a lista antes de promover.');
                                  }
                                  const requestId = crypto.randomUUID();
                                  const { data, error } = await supabase.rpc('force_sale_order_production_command' as never, {
                                    p_sale_order_id: order.id,
                                    p_expected_order_version: expectedVersion,
                                    p_client_request_id: requestId,
                                    p_override_id: null,
                                  } as never);
                                  if (error) throw error;
                                  const response = data as unknown as ForceProductionCommandResponse;
                                  if (!response?.ok) throw new Error(response?.error?.message || 'Promoção recusada pelo servidor.');
                                  const r = response.result || {};
                                  toast.success(`Produção forçada • ${r.created_ops ?? 0} OP(s) criada(s), ${r.updated_ops ?? 0} atualizada(s), ${r.created_stages ?? 0} etapa(s) geradas`);
                                  queryClient.invalidateQueries({ queryKey: ['sale_orders'] });
                                  queryClient.invalidateQueries({ queryKey: ['orders'] });
                                  queryClient.invalidateQueries({ queryKey: ['order_stages'] });
                                  queryClient.invalidateQueries({ queryKey: ['sale_orders_floor_progress'] });
                                } catch (err: any) {
                                  toast.error(`Erro ao forçar produção: ${err.message}`);
                                }
                                },
                              })}
                            >
                              <Zap className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {perm.canDelete && (
                          <DeleteConfirmButton
                            onConfirm={() => deleteOrder.mutate(order.id)}
                            title={`Excluir ${order.order_number}?`}
                            description={`O pedido fica oculto mas pode ser restaurado por admin/gerente. Pra apagar de vez (com estorno de estoque), use "Cancelar" ou contate o admin.`}
                            requireTypedConfirm
                            size="h-7 w-7"
                            iconSize="h-3.5 w-3.5"
                          />
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {/* Table Footer Summary */}
            <div className="flex items-center justify-between px-4 py-2.5 border-t bg-muted/30 text-sm">
              <span className="text-muted-foreground">{filteredOrders.length} pedido(s){filteredOrders.length !== orders.length ? ` de ${orders.length}` : ''}</span>
              <div className="flex items-center gap-4">
                <span className="text-muted-foreground">
                  Total: <span className="font-bold font-mono text-foreground">{formatCurrency(filteredOrders.reduce((s, o) => s + Number(o.total || 0), 0))}</span>
                </span>
              </div>
            </div>
            {/* Retângulo visual do drag-marquee (renderizado dentro do
                container .relative pra coords absolutas funcionarem). */}
            <MarqueeOverlay rect={sel.marqueeRect} />
          </div>
          )}
          <ListPagination
            page={paged.page}
            total={paged.total}
            totalPages={paged.totalPages}
            showPager={paged.showPager}
            onPageChange={setListPage}
            pageSize={PAGE_SIZE}
            itemLabel="pedidos"
          />
          </>
        )}
      </div>

      {/* O header permanece estável; todo comando que depende da seleção nasce
          aqui, junto do contador que deixa explícito quais PVs serão afetados. */}
      <BulkActionsBar
        selectedIds={sel.selectedIds}
        onClear={sel.clear}
        itemLabel={bulkStatusProgress
          ? `${bulkStatusProgress.done}/${bulkStatusProgress.total} → ${bulkStatusProgress.status}`
          : sel.hiddenSelectedCount > 0
            ? `${sel.count} PV(s) · ${sel.hiddenSelectedCount} fora do filtro`
            : (sel.count === 1 ? 'PV selecionado' : 'PVs selecionados')}
        className="bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-4"
        actions={[
          ...(canEditPv ? [{
            label: 'Aprovar',
            icon: <Check className="h-3.5 w-3.5" />,
            onClick: handleBulkApprove,
            disabled: Boolean(bulkStatusProgress),
          }] : []),
          ...(canBuy ? [{ label: 'Ver OCs dos pedidos', icon: <ShoppingCart className="h-3.5 w-3.5" />, variant: 'outline' as const, onClick: handleBulkPurchaseOrders }] : []),
          { label: 'Emitir NF-e', icon: <Receipt className="h-3.5 w-3.5" />, onClick: () => openBulkNfe('emit') },
          {
            label: 'Embalagem',
            icon: <Package className="h-3.5 w-3.5" />,
            variant: 'outline' as const,
            onClick: () => {
              setBulkPackagingTarget('individual_fitilho');
              setBulkPackagingOpen(true);
            },
            disabled: Boolean(bulkPackagingRunning || bulkStatusProgress),
          },
          { label: 'Etiqueta Individual', icon: <Barcode className="h-3.5 w-3.5" />, variant: 'outline' as const, onClick: handleBulkLabels },
          { label: 'Consumo', icon: <BarChart3 className="h-3.5 w-3.5" />, variant: 'outline' as const, onClick: handleBulkConsumption },
          ...(canEditPv ? [{
            label: 'Cancelar',
            icon: <X className="h-3.5 w-3.5" />,
            variant: 'destructive' as const,
            onClick: handleBulkCancel,
            disabled: Boolean(bulkStatusProgress),
          }] : []),
        ]}
        secondaryActions={[
          ...(canEditPv ? [{
            label: 'Alterar Status',
            icon: <ListChecks className="h-3.5 w-3.5" />,
            variant: 'outline' as const,
            onClick: () => { setBulkStatusTarget(''); setBulkStatusOpen(true); },
            disabled: Boolean(bulkStatusProgress),
          }] : []),
          { label: 'Pré-visualizar NF-e', icon: <Receipt className="h-3.5 w-3.5" />, variant: 'outline', onClick: () => openBulkNfe('preview') },
          { label: 'Visão Geral', icon: <LayoutDashboard className="h-3.5 w-3.5" />, variant: 'outline', onClick: () => setOverviewOpen(true) },
          { label: 'Imprimir Fichas', icon: <Printer className="h-3.5 w-3.5" />, variant: 'outline', onClick: handleBulkPrint },
          { label: 'Exportar Excel', icon: <Download className="h-3.5 w-3.5" />, variant: 'outline', onClick: handleBulkExport },
          ...(perm.canDelete ? [{ label: 'Excluir', icon: <Trash2 className="h-3.5 w-3.5" />, variant: 'destructive' as const, onClick: handleBulkDelete }] : []),
        ]}
      />

      {/* Preview + Emit NF-e em LOTE — accordion com 1 NF por PV */}
      {bulkNfeOpen && (
        <Suspense fallback={null}>
          <BulkNfeDialog
            open={bulkNfeOpen}
            onOpenChange={setBulkNfeOpen}
            saleOrders={bulkNfeOrders}
            mode={bulkNfeMode}
          />
        </Suspense>
      )}

      {/* Alterar Status em LOTE — select arbitrário do status alvo */}
      <Dialog open={bulkStatusOpen} onOpenChange={setBulkStatusOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ListChecks className="h-4 w-4" />
              Alterar status em lote
            </DialogTitle>
            <DialogDescription>
              {sel.count} pedido(s) selecionado(s) — escolha o status alvo.
              Cancelado/Rascunho não checam viabilidade; Aprovado/Em Produção
              alertam se houver datas inviáveis.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2.5 pt-1">
            <Label className="text-xs uppercase tracking-wider text-muted-foreground font-bold">Status alvo</Label>
            <Select value={bulkStatusTarget} onValueChange={setBulkStatusTarget}>
              <SelectTrigger><SelectValue placeholder="Selecione o status" /></SelectTrigger>
              <SelectContent>
                {STATUS_OPTIONS.map(s => (
                  <SelectItem key={s} value={s}>
                    <span className="flex items-center gap-2">
                      <span className={`h-2 w-2 rounded-full ${STATUS_DOT[s] || 'bg-muted'}`} />
                      {s}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter className="pt-3">
            <Button variant="outline" onClick={() => setBulkStatusOpen(false)}>Cancelar</Button>
            <Button
              disabled={!bulkStatusTarget}
              onClick={async () => {
                setBulkStatusOpen(false);
                await handleBulkStatusChange(bulkStatusTarget);
                setBulkStatusTarget('');
              }}
            >
              Aplicar para {sel.count} PV(s)
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Alterar embalagem em LOTE — corrige Colméia vs Individual+Fitilho sem abrir cada PV */}
      <Dialog
        open={bulkPackagingOpen}
        onOpenChange={(open) => {
          if (bulkPackagingRunning) return;
          setBulkPackagingOpen(open);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Package className="h-4 w-4" />
              Alterar embalagem em lote
            </DialogTitle>
            <DialogDescription>
              {sel.count} pedido(s) selecionado(s). Em Produção entra; Faturado,
              Cancelado e terminais ficam de fora. Grava só a embalagem (sem
              rematerializar OPs); o débito de caixa é reconciliado pelo gatilho.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2.5 pt-1">
            <Label className="text-xs uppercase tracking-wider text-muted-foreground font-bold">
              Modo de embalagem
            </Label>
            <Select
              value={bulkPackagingTarget}
              onValueChange={(v) => {
                if (isCanonicalPackagingMode(v)) setBulkPackagingTarget(v);
              }}
              disabled={bulkPackagingRunning}
            >
              <SelectTrigger><SelectValue placeholder="Selecione a embalagem" /></SelectTrigger>
              <SelectContent>
                {PACKAGING_MODE_CANONICAL.map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {PACKAGING_MODE_LABELS[mode]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter className="pt-3">
            <Button
              variant="outline"
              disabled={bulkPackagingRunning}
              onClick={() => setBulkPackagingOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              disabled={bulkPackagingRunning || !bulkPackagingTarget}
              onClick={async () => {
                const mode = bulkPackagingTarget;
                setBulkPackagingOpen(false);
                await handleBulkPackagingChange(mode);
              }}
            >
              {bulkPackagingRunning ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Aplicando…
                </>
              ) : (
                `Aplicar para ${sel.count} PV(s)`
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* IMPORT CLIENTS DIALOG */}
      {importClientsOpen && (
        <Suspense fallback={null}>
          <ImportClientsDialog open={importClientsOpen} onOpenChange={setImportClientsOpen} />
        </Suspense>
      )}

      {/* ORDER DETAILS DIALOG */}
      {/* Fechar o detalhe limpa o ?pv=. Fica no onOpenChange e não num useEffect
          de propósito: os outros pontos que fecham este dialog (Editar, ficha
          técnica) navegam para FORA de /sales logo em seguida, e mexer em
          searchParams durante essa transição é pedir aviso de setState em
          componente desmontado. Ali o param some junto com a rota. */}
      <Dialog
        open={detailDialogOpen}
        onOpenChange={(open) => {
          setDetailDialogOpen(open);
          if (!open) {
            setSearchParams(prev => {
              const next = new URLSearchParams(prev);
              next.delete('pv');
              return next;
            }, { replace: true });
          }
        }}
      >
        <DialogContent className="w-[96vw] max-w-[1440px] max-h-[94vh] gap-0 overflow-y-auto p-0">
          <DialogHeader className="sticky top-0 z-30 space-y-0 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/90">
            <div className={cn(
              'border-b px-4 py-2 pr-12',
              STATUS_BAND[saleOrderDisplayStatus(selectedOrder?.status, selectedOrder ? atelierHoldsById.get(selectedOrder.id) : undefined)] || 'bg-muted/30'
            )}>
            <div className="flex items-start justify-between gap-3 gap-y-2 flex-wrap">
              <div className="min-w-0">
                <p className="eyebrow">Comercial · Pedido de Venda</p>
                <div className="flex items-center gap-2 flex-wrap mt-0.5">
                  <DialogTitle className="display text-xl sm:text-2xl m-0 leading-none">{selectedOrder?.order_number || ''}</DialogTitle>
                  {selectedOrder && (() => {
                    const shown = saleOrderDisplayStatus(selectedOrder.status, atelierHoldsById.get(selectedOrder.id));
                    return <Badge variant="outline" className={STATUS_COLORS[shown] || ''}><span className={`h-1.5 w-1.5 rounded-full mr-1.5 ${STATUS_DOT[shown]}`} />{shown}</Badge>;
                  })()}
                  {selectedOrder && (
                    <SaleOrderAtelierProductionHoldBadge
                      status={selectedOrder.status}
                      holds={atelierHoldsById.get(selectedOrder.id)}
                      orderNumber={selectedOrder.order_number}
                    />
                  )}
                  <PvOutdatedBadge saleOrderId={selectedOrder?.id || null} />
                  {/* Badge "Picking individual realizado" — exclui o PV do Picking Semanal. */}
                  {(selectedOrder as any)?.picking_individually_done_at && (
                    <Badge variant="outline" className="bg-emerald-500/10 text-emerald-700 border-emerald-500/30 gap-1.5">
                      <Hand className="h-3 w-3" />
                      Picking individual em {new Date((selectedOrder as any).picking_individually_done_at).toLocaleDateString('pt-BR')}
                    </Badge>
                  )}
                </div>
              </div>
              {/* Faixa de KPIs — totais do PV em destaque editorial (Anton) */}
              {selectedOrder && (
                <div className="flex items-center gap-4 sm:gap-5 shrink-0">
                  <div>
                    <p className="eyebrow">Pares</p>
                    <p className="font-display text-lg leading-none tabular-nums">{loadingOrderItems ? '—' : selectedOrderItems.reduce((s, i) => s + Number(i.quantity || 0), 0).toLocaleString('pt-BR')}</p>
                  </div>
                  {canSeeFinancialValues && (
                    <div>
                      <p className="eyebrow">Total</p>
                      <p className="font-display text-lg leading-none tabular-nums">{loadingOrderItems ? '—' : formatCurrency(selectedOrderItems.reduce((s, i) => s + Number(i.quantity || 0) * Number(i.unit_price || 0), 0))}</p>
                    </div>
                  )}
                  <div>
                    <p className="eyebrow">Itens</p>
                    <p className="font-display text-lg leading-none tabular-nums">{loadingOrderItems ? '—' : selectedOrderItems.length}</p>
                  </div>
                </div>
              )}
            </div>
            </div>
            <DialogDescription className="sr-only">Detalhes, totais e ações do pedido {selectedOrder?.order_number || ''}</DialogDescription>
          </DialogHeader>

          {selectedOrder && (
            <div className="space-y-3 px-4 pb-4 pt-2">
              {selectedOrder && saleOrderAwaitsCabedal(selectedOrder.status, atelierHoldsById.get(selectedOrder.id)) && (
                <SaleOrderCabedalHoldPanel
                  orderNumber={selectedOrder.order_number}
                  holds={atelierHoldsById.get(selectedOrder.id) ?? []}
                  itemIdsWithOp={new Set(
                    selectedOrderItems
                      .filter((i) => (i.productionOrders ?? []).length > 0)
                      .map((i) => String(i.id)),
                  )}
                  totalItems={selectedOrderItems.filter((i) => !i.production_excluded_at).length}
                  canGenerate={isAdmin}
                  generating={releasePreproduction.isPending}
                  onGenerate={() => setPendingConfirm({
                    title: `Gerar as ordens do ${selectedOrder.order_number} agora?`,
                    description: (
                      <div className="space-y-2">
                        <p>Cria a ordem de produção de cada item que ainda não tem, para você imprimir as fichas e adiantar Corte, Palmilha, Fibra e Forração.</p>
                        <p>O pedido <strong>continua Aguardando Cabedal</strong>: não vai para Em Produção. Costura Cabedal e Aviamento seguem travados até o cabedal voltar.</p>
                        <p>Mesma regra da aprovação: o material é só reservado, sem baixa, e a embalagem do pedido é debitada do estoque. Nenhuma ordem de compra é criada.</p>
                      </div>
                    ),
                    actionLabel: 'Gerar ordens e fichas',
                    onConfirm: () => releasePreproduction.mutate(selectedOrder.id),
                  })}
                  onPrintFichas={() => {
                    const ids = selectedOrderItems.flatMap((i) => (i.productionOrders ?? []).map((op: { id: string | number }) => String(op.id)));
                    if (ids.length > 0) navigate(`/producao/taloes?orderIds=${ids.join(',')}`);
                  }}
                />
              )}
              {/* Mesa de liberação do PV: as ações seguem a ordem de trabalho
                  (pedido → materiais/produção → documentos/terceiros). */}
              <div className="grid overflow-hidden rounded-lg border bg-card lg:grid-cols-[0.72fr_1.55fr_0.9fr] [&_button]:h-8 [&_button]:px-2.5 [&_button]:text-xs [&_button]:gap-1.5">
                <section className="border-b border-border p-2.5 lg:border-b-0 lg:border-r" aria-labelledby="pv-actions-order">
                  <p id="pv-actions-order" className="eyebrow mb-2"><span className="mr-1 font-mono text-primary">01</span> Pedido</p>
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Ações do pedido">
                  {canEditPv && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-2"
                      disabled={(selectedOrder as { command_phase?: string }).command_phase === 'processing'}
                      title={(selectedOrder as { command_phase?: string }).command_phase === 'processing'
                        ? 'Aguarde a materialização terminar'
                        : undefined}
                      onClick={() => { setDetailDialogOpen(false); navigate(`/sales/edit/${selectedOrder.id}`); }}
                    >
                      <Pencil className="h-3.5 w-3.5" /> Editar
                    </Button>
                  )}
                  <Button variant="outline" size="sm" className="gap-2" onClick={() => setMarginDialogOpen(true)}><TrendingUp className="h-3.5 w-3.5" /> Margem</Button>
                  <Button variant="outline" size="sm" className="gap-2" onClick={() => setPhotosDialogOpen(true)} disabled={loadingOrderItems || selectedOrderItems.length === 0}><Images className="h-3.5 w-3.5" /> Fotos</Button>
                  {/* Botão "Aprovar" individual — só aparece em Rascunho.
                      Sem esse botão, o usuário só conseguia aprovar via "Gerar OPs"
                      em massa (o que aprovava TODOS os Rascunhos de uma vez).
                      Aqui flipa apenas o status (sem gerar OPs ainda). */}
                  {isAdmin && selectedOrder.status === 'Rascunho' && (
                    <Button
                      variant="default"
                      size="sm"
                      className="gap-2 bg-emerald-600 hover:bg-emerald-700"
                      disabled={updateStatus.isPending}
                      onClick={() => setPendingConfirm({
                        title: `Aprovar o pedido ${selectedOrder.order_number}?`,
                        description: 'Isso permite incluir o pedido em ondas de produção.',
                        actionLabel: 'Aprovar',
                        onConfirm: async () => {
                        try {
                          const result = await updateStatus.mutateAsync({
                            id: selectedOrder.id,
                            status: 'Aprovado',
                            silent: true,
                          });
                          setSelectedOrder((prev: { id: string } | null) => (
                            prev && prev.id === selectedOrder.id
                              ? {
                                ...prev,
                                status: (result as { enqueued?: boolean })?.enqueued
                                  ? selectedOrder.status
                                  : 'Aprovado',
                                command_phase: (result as { enqueued?: boolean })?.enqueued
                                  ? 'processing'
                                  : 'idle',
                                command_target_status: (result as { enqueued?: boolean })?.enqueued
                                  ? 'Aprovado'
                                  : null,
                              }
                              : prev
                          ));
                        } catch {
                          // Prontidão abre o modal estruturado; os demais erros
                          // já geram toast na mutation (dono único).
                          return;
                        }
                        toast.success(
                          `Pedido ${selectedOrder.order_number} enfileirado para aprovação.`,
                        );
                        queryClient.invalidateQueries({ queryKey: ['sale_orders'] });
                        // Fecha por setState (não passa pelo onOpenChange), então
                        // limpa o ?pv= aqui — senão o param fica preso e um F5
                        // reabriria o detalhe de um PV que o usuário já fechou.
                        // Os outros dois pontos que fecham direto navegam pra fora
                        // de /sales, e ali o param sai junto com a rota.
                        setSearchParams(prev => {
                          const next = new URLSearchParams(prev);
                          next.delete('pv');
                          return next;
                        }, { replace: true });
                        setDetailDialogOpen(false);
                        setPendingDistributeIds((prev) => new Set(prev).add(selectedOrder.id));
                        },
                      })}
                    >
                      {updateStatus.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle className="h-3.5 w-3.5" />} Aprovar
                    </Button>
                  )}
                  </div>
                </section>

                <section className="border-b border-border p-2.5 lg:border-b-0 lg:border-r" aria-labelledby="pv-actions-production">
                  <p id="pv-actions-production" className="eyebrow mb-2"><span className="mr-1 font-mono text-primary">02</span> Materiais e produção</p>
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Ações de materiais e produção">
                  {isAdmin && (selectedOrder.status === 'Aprovado' || selectedOrder.status === 'Em Produção') && (
                    <Button variant="outline" size="sm" className="gap-2" disabled={resyncPVOPs.isPending} onClick={() => setPendingConfirm({
                      title: 'Resincronizar as OPs deste pedido?',
                      description: 'Revalida ficha, plano e reservas de cada OP ativa em transação própria, preservando identidade e histórico. OP com fato físico não é reescrita.',
                      actionLabel: 'Resincronizar OPs',
                      onConfirm: () => resyncPVOPs.mutate(selectedOrder.id),
                    })}>
                      {resyncPVOPs.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Resync OPs
                    </Button>
                  )}
                  <Button variant="outline" size="sm" className="gap-2" title="O que comprar, quanto falta e a grade do solado" onMouseEnter={() => prefetchPvConsumption(selectedOrder.id)} onClick={() => openPvConsumption([selectedOrder.id])}><Package className="h-3.5 w-3.5" /> Consumo de materiais</Button>
                  {canBuy && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-2"
                      onClick={() => openPvPurchaseOrders([selectedOrder.order_number])}
                      title="A OC nasce na aprovação do pedido. Abre as OCs e os itens deste pedido em Ordens de compra"
                    >
                      <ShoppingCart className="h-3.5 w-3.5" /> Ver OCs do pedido
                    </Button>
                  )}
                  {/* Picking individual — desde 31/07/2026 a baixa sai sozinha na
                      LIBERAÇÃO PRA PRODUÇÃO (consumeReservationsOnRelease), que
                      também marca picking_individually_done_at. Como este botão só
                      aparece enquanto essa marca está vazia, ele deixou de ser o
                      gesto principal e virou FALLBACK: PV liberado antes da mudança,
                      ou liberação em que a baixa automática falhou (o toast avisa).
                      Manter — é a única forma de repetir a baixa sem esperar o
                      faturamento. Pra reverter, release_order_reservations por OP. */}
                  {!(selectedOrder as any).picking_individually_done_at && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-2"
                      disabled={commitPicking.isPending}
                      onClick={() => setPendingConfirm({
                        title: `Baixar material do pedido ${selectedOrder.order_number}?`,
                        description: (
                          <div className="space-y-2">
                            <p>Normalmente a baixa acontece sozinha quando o pedido é liberado para produção. Use este fallback se o pedido foi liberado antes dessa regra existir ou se a baixa automática falhou.</p>
                            <p>Cada item será subtraído do estoque e registrado como saída. Itens sem saldo serão pulados; o restante continuará, e o que faltar ainda sairá no faturamento.</p>
                          </div>
                        ),
                        actionLabel: 'Baixar material',
                        onConfirm: () => commitPicking.mutate(selectedOrder.id),
                      })}
                      title="Fallback: baixa as reservas deste PV agora, caso a baixa automática da liberação pra produção não tenha rodado"
                    >
                      {commitPicking.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Hand className="h-3.5 w-3.5" />}
                      Baixar material
                    </Button>
                  )}
                  </div>
                </section>

                <section className="p-2.5" aria-labelledby="pv-actions-documents">
                  <p id="pv-actions-documents" className="eyebrow mb-2"><span className="mr-1 font-mono text-primary">03</span> Documentos e terceiros</p>
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Impressão, documentos e terceirização">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline" size="sm" className="h-8 gap-2">
                        <Printer className="h-3.5 w-3.5" />
                        Imprimir / Documentos
                        <CaretDown className="h-3 w-3 text-muted-foreground" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-56">
                      <DropdownMenuItem
                        className="gap-2"
                        onSelect={() => {
                          void printAllSectorsForSaleOrder(selectedOrder.id, selectedOrder.order_number)
                            .catch((err: any) => toast.error(err.message));
                        }}
                      >
                        <FileText className="h-4 w-4" /> OPs
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="gap-2"
                        onSelect={() => navigate(`/producao/taloes?pv=${encodeURIComponent(selectedOrder.order_number)}`)}
                      >
                        <Printer className="h-4 w-4" /> Fichas dos talões
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="gap-2"
                        onSelect={() => abrirJanelaImpressao(urlFichaAcompanhamento(selectedOrder.order_number))}
                      >
                        <ClipboardList className="h-4 w-4" /> Ficha de acompanhamento
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="gap-2"
                        onSelect={() => abrirJanelaImpressao(urlFichaAcompanhamento(selectedOrder.order_number, { baixar: '1' }))}
                      >
                        <Download className="h-4 w-4" /> Ficha de acompanhamento (baixar PDF)
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setOperatorFichasOpen(true)} className="gap-2">
                        <Printer className="h-4 w-4" /> Fichas de operador (legado)
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => { void printSaleOrderPdf(selectedOrder); }} className="gap-2">
                        <FileText className="h-4 w-4" /> Gerar Pedido (PDF)
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  {/* Atalho explícito: o deep-link abre a Central já filtrada e
                      agora também pré-seleciona as referências deste PV. */}
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 gap-2"
                    onClick={() => navigate(`/label-system?sale_order=${selectedOrder.id}`)}
                    title="Abrir as etiquetas térmicas das caixas individuais deste pedido"
                  >
                    <Barcode className="h-3.5 w-3.5" /> Etiqueta Individual
                  </Button>
                {/* Atalho: cria uma Ordem de Serviço com os itens deste pedido
                    (terceirização) — mesmo fluxo/tabela da OS do menu. Primário
                    (vermelho) por ser uma ação de criação, igual Gerar OCs/OPs. */}
                <Button size="sm" className="gap-2" onClick={() => navigate(`/terceirizados?tab=lancar&pedido=${encodeURIComponent(selectedOrder.order_number || '')}`)} title="Abrir o lançamento deste pedido no módulo de terceirizados">
                  <Buildings className="h-3.5 w-3.5" /> Gerar OS
                </Button>
                  </div>
                </section>
              </div>

              <div className={cn(
                'overflow-hidden rounded-lg border border-l-4 bg-card',
                selectedDeadlineInfeasible ? 'border-l-destructive' : 'border-l-foreground',
              )}>
                <div className="border-b bg-muted/30 px-3 py-1.5">
                  <p className="eyebrow">Dados comerciais e entrega</p>
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 p-3 sm:grid-cols-3 xl:grid-cols-6">
                  {([
                    { label: 'Representante', value: selectedOrder.representative || '—' },
                    { label: 'Cliente', value: selectedOrder.client_name || '—' },
                    { label: 'CNPJ', value: selectedOrder.client_cnpj || '—', mono: true },
                    { label: 'Contato', value: selectedOrder.client_contact || '—' },
                    ...(selectedOrder.client_order_number ? [{ label: 'Nº Pedido Cliente', value: selectedOrder.client_order_number, mono: true }] : []),
                    { label: 'Pagamento', value: selectedOrder.payment_condition || '—' },
                    { label: 'Entrega', value: selectedOrder.delivery_deadline ? parseDateOnly(selectedOrder.delivery_deadline).toLocaleDateString('pt-BR') : '—' },
                    ...(selectedMinBilling ? [{ label: 'Data mínima viável', value: formatDate(selectedMinBilling), mono: true, critical: selectedDeadlineInfeasible }] : []),
                    ...(canSeeFinancialValues && Number(selectedOrder.commission_value) > 0 ? [{ label: 'Comissão', value: formatCurrency(Number(selectedOrder.commission_value)), mono: true }] : []),
                    { label: 'Criado em', value: new Date(selectedOrder.created_at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) },
                  ] as { label: string; value: string; mono?: boolean; critical?: boolean }[]).map((f) => (
                    <div key={f.label} className="min-w-0">
                      <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{f.label}</dt>
                      <dd className={cn('truncate text-sm text-foreground', f.mono && 'font-mono', f.critical && 'font-bold text-destructive')} title={String(f.value)}>{f.value}</dd>
                    </div>
                  ))}
                </dl>
                {selectedOrder.notes && (
                  <div className="border-t px-3 py-1.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Observação</span>
                    <p className="text-sm text-foreground">{selectedOrder.notes}</p>
                  </div>
                )}
              </div>

              <div className="rounded-lg border bg-card overflow-hidden overflow-x-auto">
                {loadingOrderItems ? (
                  <div className="text-center py-12 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin inline mr-2" /> Carregando...</div>
                ) : selectedOrderItems.length === 0 ? (
                  <EmptyState icon={Package} title="Nenhum item neste pedido" />
                ) : (
                  <div className="divide-y">
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-foreground px-3 py-1.5 text-background">
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-background/55">Conteúdo do pedido</p>
                        <p className="text-sm font-semibold">Referências, cores e distribuição da grade</p>
                      </div>
                      <p className="font-mono text-xs text-background/70">
                        {selectedOrderItems.length} {selectedOrderItems.length === 1 ? 'item' : 'itens'} · {selectedOrderItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0).toLocaleString('pt-BR')} pares
                      </p>
                    </div>
                    <div className={cn(
                      'grid items-center bg-muted/60 px-3 py-1.5 text-xs font-semibold text-muted-foreground',
                      canSeeFinancialValues
                        ? 'grid-cols-[1fr_auto_auto_auto_auto]'
                        : 'grid-cols-[1fr_auto_auto]'
                    )}>
                      <span>Ref. / Descrição</span>
                      <span className="w-[300px] text-center">Grade</span>
                      <span className="w-16 text-center">Qtd</span>
                      {canSeeFinancialValues && <span className="w-20 text-right">Unitário</span>}
                      {canSeeFinancialValues && <span className="w-24 text-right">Total</span>}
                    </div>
                    {(() => {
                      // Agrupa por referência (name+code): cabeçalho da ref UMA
                      // vez (foto + referência + descrição + totais) e as cores como
                      // sub-linhas abaixo. Pedido user 11/06/2026 — "mesma
                      // referência uma embaixo da outra".
                      const map = new Map<string, { key: string; refId: string | null; refCode: string; refName: string; refImage: string; items: any[] }>();
                      const order: string[] = [];
                      [...selectedOrderItems]
                        .sort((a, b) => {
                          const ra = `${(a as any).technical_sheets?.name || ''} ${(a as any).technical_sheets?.code || ''}`.trim();
                          const rb = `${(b as any).technical_sheets?.name || ''} ${(b as any).technical_sheets?.code || ''}`.trim();
                          const refCmp = ra.localeCompare(rb, 'pt-BR', { numeric: true });
                          if (refCmp !== 0) return refCmp;
                          return String(a.color || '').localeCompare(String(b.color || ''), 'pt-BR');
                        })
                        .forEach((item) => {
                          const refCode = (item as any).technical_sheets?.code || '';
                          const refName = (item as any).technical_sheets?.name || '';
                          const key = `${refName}||${refCode}`.toLowerCase() || item.id;
                          const tsImages = (item as any).technical_sheets?.images as string[] | null;
                          const img = item.variant_image_url || (tsImages && tsImages.length > 0 ? tsImages[0] : ((item as any).technical_sheets?.image_url || ''));
                          let g = map.get(key);
                          if (!g) { g = { key, refId: item.reference_id, refCode, refName, refImage: img, items: [] }; map.set(key, g); order.push(key); }
                          if (!g.refImage && img) g.refImage = img;
                          g.items.push(item);
                        });
                      return order.map((key) => {
                        const g = map.get(key)!;
                        const groupPairs = g.items.reduce((s, i) => s + Number(i.quantity || 0), 0);
                        const groupValue = g.items.reduce((s, i) => s + Number(i.quantity || 0) * Number(i.unit_price || 0), 0);
                        const headLabel = g.refName || g.refCode || '—';
                        return (
                          <div key={key}>
                            {/* Cabeçalho da referência (uma vez por grupo) */}
                            <div className="flex items-center gap-2.5 bg-muted/40 px-3 py-1.5">
                              {g.refImage ? (
                                <ZoomableImage
                                  src={g.refImage}
                                  alt={g.refName || g.refCode || 'Referência'}
                                  buttonClassName="h-10 w-10 rounded-md border shrink-0"
                                  className="rounded-md object-cover"
                                />
                              ) : (
                                <div className="h-10 w-10 rounded-md bg-muted flex items-center justify-center text-muted-foreground text-[10px] shrink-0">Sem foto</div>
                              )}
                              <div className="min-w-0 flex-1">
                                {g.refId ? (
                                  <button type="button" onClick={() => { setDetailDialogOpen(false); navigate(`/fichas-tecnicas?ref=${g.refId}`); }} title="Abrir ficha técnica desta referência" className="group inline-flex items-center gap-1 text-sm font-bold text-primary hover:underline text-left">
                                    {headLabel}<ExternalLink className="h-3 w-3 shrink-0 opacity-50 group-hover:opacity-100 transition-opacity" />
                                  </button>
                                ) : <p className="text-sm font-bold">{headLabel}</p>}
                                <p className="text-xs text-muted-foreground">{g.refCode && g.refCode !== g.refName ? `Cód. interno: ${g.refCode} · ` : ''}{g.items.length} {g.items.length === 1 ? 'cor' : 'cores'}</p>
                              </div>
                              <div className="text-right shrink-0">
                                <p className="font-mono font-bold text-sm">{groupPairs} <span className="text-xs font-normal text-muted-foreground">pares</span></p>
                                {canSeeFinancialValues && <p className="font-mono text-xs text-muted-foreground">{formatCurrency(groupValue)}</p>}
                              </div>
                            </div>
                            {/* Sub-linhas por cor */}
                            <div className="divide-y divide-border/50">
                              {g.items.map((item) => {
                                const grade = (item.grade || {}) as Record<string, number>;
                                const gradeEntries = Object.entries(grade)
                                  .filter(([k, qty]) => !k.startsWith('_') && Number(qty) > 0)
                                  .sort((a, b) => {
                                    const na = parseInt(String(a[0]).split('/')[0], 10);
                                    const nb = parseInt(String(b[0]).split('/')[0], 10);
                                    return (isNaN(na) ? 0 : na) - (isNaN(nb) ? 0 : nb);
                                  });
                                const gradePairs = gradeEntries.reduce((s, [, qty]) => s + Number(qty), 0);
                                const totalQty = Number(item.quantity || 0);
                                const fichas = gradePairs > 0 ? Math.round(totalQty / gradePairs) : 1;
                                const unit = Number(item.unit_price || 0);
                                return (
                                  <div
                                    key={item.id}
                                    className={cn(
                                      'grid items-start px-3 py-1.5 gap-2 pl-5 hover:bg-muted/20 transition-colors',
                                      canSeeFinancialValues
                                        ? 'grid-cols-[1fr_auto_auto_auto_auto]'
                                        : 'grid-cols-[1fr_auto_auto]',
                                    )}
                                  >
                                    <div className="min-w-0">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <p className="text-sm font-semibold">{item.color || '—'}</p>
                                        {item.production_excluded_at && (
                                          <Badge
                                            variant="outline"
                                            className="gap-1 border-warning/40 bg-warning/10 text-warning-foreground"
                                          >
                                            <AlertTriangle className="h-3 w-3" weight="fill" />
                                            Retirado da produção
                                          </Badge>
                                        )}
                                        {(item.productionOrders || []).map((op: any) => (
                                          <MaterialReservationErrorBadge
                                            key={op.id}
                                            materialStatus={op.material_status}
                                            notes={op.notes}
                                          />
                                        ))}
                                      </div>
                                      {item.production_excluded_at && (
                                        <div
                                          role="status"
                                          className="mt-2 border border-warning/40 bg-warning/10 px-2.5 py-2 text-xs text-warning-foreground"
                                        >
                                          <p className="font-semibold">Este item não faz mais parte da carga de produção.</p>
                                          <p className="mt-0.5 break-words">
                                            {item.production_exclusion_reason || 'Exclusão administrativa registrada sem motivo informado.'}
                                          </p>
                                        </div>
                                      )}
                                      {(item.strap_colors as any[])?.length > 0 && (
                                        <div className="flex flex-wrap gap-1.5 mt-1 p-1.5 rounded bg-muted/30 border border-border/40">
                                          <p className="text-xs font-bold text-muted-foreground uppercase w-full">Cores das Tiras:</p>
                                          {(item.strap_colors as any[]).map((s: any, sIdx: number) => (
                                            <div key={sIdx} className="flex items-center gap-1.5 bg-background px-2 py-0.5 rounded border text-xs">
                                              <span className="font-semibold text-muted-foreground truncate max-w-[60px]">{s.label || `TIRA ${sIdx + 1}`}:</span>
                                              <span className="font-bold text-primary">{s.color || '—'}</span>
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                    <div className="w-[300px] text-center space-y-1 pt-0.5">
                                      {gradeEntries.length > 0 ? (
                                        <>
                                          <p className="text-xs text-muted-foreground">Grade: {gradePairs} pares × {fichas} fichas</p>
                                          <div className="flex justify-center gap-0">
                                            <table className="border-collapse">
                                              <thead><tr>{gradeEntries.map(([size]) => <th key={size} className="px-1.5 py-0.5 text-xs text-muted-foreground font-medium border border-border/50 bg-muted/40">{size}</th>)}</tr></thead>
                                              <tbody>
                                                <tr>{gradeEntries.map(([size, qty]) => <td key={size} className="px-1.5 py-0.5 text-xs font-mono font-semibold text-center border border-border/50">{qty}</td>)}</tr>
                                                {fichas > 1 && <tr className="bg-muted/40">{gradeEntries.map(([size, qty]) => <td key={size} className="px-1.5 py-0.5 text-xs font-mono font-bold text-center border border-border/50">{Number(qty) * fichas}</td>)}</tr>}
                                              </tbody>
                                            </table>
                                          </div>
                                        </>
                                      ) : <span className="text-xs text-muted-foreground">—</span>}
                                    </div>
                                    <div className="w-16 text-center font-mono font-bold text-sm pt-1">{totalQty}</div>
                                    {canSeeFinancialValues && (
                                      <>
                                        <div className="w-20 text-right font-mono text-sm pt-1">{formatCurrency(unit)}</div>
                                        <div className="w-24 text-right font-mono font-bold text-sm pt-1">{formatCurrency(totalQty * unit)}</div>
                                      </>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                )}
              </div>

              {/* Totais movidos pra faixa de KPIs do header (Pares/Total/Itens). */}

              {/* Compras deste PV (canal "Compras por Pedido") */}
              {canBuy && <PurchaseOrdersForPvCard pvId={selectedOrder.id} />}

              {/* PV informal: aviso no lugar do painel NF-e */}
              {(selectedOrder as any).nfe_required === false && selectedOrderNfes.length === 0 && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3 flex items-start gap-3">
                  <AlertTriangle className="h-4 w-4 text-amber-600 mt-0.5 flex-shrink-0" />
                  <div className="text-xs">
                    <p className="font-semibold text-amber-700 dark:text-amber-300">Pedido informal — sem NF-e</p>
                    <p className="text-muted-foreground mt-0.5">
                      Material e produção debitam normalmente. Não emite nota, não gera conta a receber.
                      Vai pra <strong>Finalizado s/ NF</strong> ao ser expedido.
                    </p>
                  </div>
                </div>
              )}

              {/* NF-e panel — pra qualquer PV formal (nfe_required≠false) que não esteja
                  cancelado. Antes a condição exigia status='Faturado'|'Aprovado' o que
                  escondia o painel inteiro pra PVs em 'Em Produção'/'Pendente'/etc, e o
                  operador não tinha como emitir nem ver NFs prévias. O backend (emit-nfe)
                  é quem decide se é seguro emitir agora — frontend só deve mostrar a
                  opção. */}
              {(selectedOrder as any).nfe_required !== false && selectedOrder.status !== 'Cancelado' && (
                <div className="rounded-lg border bg-card overflow-hidden">
                  <div className="flex items-center justify-between px-4 py-2.5 bg-muted/30 border-b">
                    <div className="flex items-center gap-2 text-sm font-medium">
                      <Receipt className="h-4 w-4" />
                      NF-e
                    </div>
                    <div className="flex items-center gap-2">
                      {companies.length > 0 && (() => {
                        const primary = companies.find(c => c.is_primary);
                        const primaryLabel = primary
                          ? `${primary.nome_fantasia || primary.razao_social} ★`
                          : 'Empresa principal';
                        return (
                          <Select value={nfeCompanyId || '__primary__'} onValueChange={v => setNfeCompanyId(v === '__primary__' ? '' : v)}>
                            <SelectTrigger className="h-7 text-xs w-52">
                              <SelectValue placeholder={primaryLabel} />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="__primary__">{primaryLabel}</SelectItem>
                              {companies.filter(c => !c.is_primary).map(c => (
                                <SelectItem key={c.id} value={c.id}>
                                  {c.nome_fantasia || c.razao_social}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        );
                      })()}
                      {/* Botão Emitir aparece pra qualquer status não-cancelado SE não
                          houver NF ativa (autorizada/processando/cancelando). Backend
                          re-valida tudo (status, IE, NCM, etc) — esse check de UI só
                          esconde quando claramente não faz sentido tentar.
                          18/05/2026: removido botão "Emitir direto" — agora SEMPRE
                          passa pelo preview (NfePreviewDialog tem botão "Confirmar e
                          emitir" dentro). Evita emissão sem conferência de IE/NCM/peso/
                          volumes/transportador/total. Mesmo fluxo da rota /nfe. */}
                      {!selectedOrderNfes.some((n: any) => ['autorizada', 'processando', 'cancelando'].includes(n.status)) && (
                        <Button
                          size="sm"
                          className="h-7 text-xs gap-1.5"
                          onClick={() => setPreviewNfeOrder({ id: selectedOrder.id, orderNumber: selectedOrder.order_number })}
                          title="Conferir dados antes de emitir (passo obrigatório)"
                        >
                          <Receipt className="h-3 w-3" /> Emitir NF-e
                        </Button>
                      )}
                    </div>
                  </div>
                  {selectedOrderNfes.length === 0 ? (
                    <p className="text-xs text-muted-foreground px-4 py-3">Nenhuma NF-e emitida para este pedido.</p>
                  ) : (
                    <div className="divide-y divide-border/50">
                      {selectedOrderNfes.map((nfe: any) => (
                        <div
                          key={nfe.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => setViewNfeTarget(nfe as NfeEmitida)}
                          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setViewNfeTarget(nfe as NfeEmitida); } }}
                          className="flex items-center gap-3 px-4 py-2.5 text-sm cursor-pointer hover:bg-muted/40 transition-colors"
                          title="Clique para visualizar DANFE e XML"
                        >
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              {nfe.status === 'autorizada' && <CheckCircle className="h-3.5 w-3.5 text-green-500" />}
                              {nfe.status === 'processando' && <Clock className="h-3.5 w-3.5 text-amber-500" />}
                              {(nfe.status === 'rejeitada' || nfe.status === 'erro') && <XCircle className="h-3.5 w-3.5 text-red-500" />}
                              {nfe.status === 'cancelada' && <XCircle className="h-3.5 w-3.5 text-muted-foreground" />}
                              <span className="font-medium capitalize">{nfe.status}</span>
                              {nfe.numero && <span className="text-muted-foreground">NF {nfe.numero}/{nfe.serie}</span>}
                              {nfe.cnpj_emitente && <span className="text-xs text-muted-foreground">CNPJ {nfe.cnpj_emitente}</span>}
                            </div>
                            {nfe.motivo_rejeicao && <p className="text-xs text-red-500 mt-0.5 truncate" title={nfe.motivo_rejeicao}>{nfe.motivo_rejeicao}</p>}
                            <p className="text-xs text-muted-foreground">{new Date(nfe.created_at).toLocaleString('pt-BR')}</p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                            {nfe.status === 'processando' && (
                              <Button variant="ghost" size="icon" className="h-7 w-7" title="Verificar status" onClick={() => checkNfeStatus.mutate(nfe.id)}>
                                {checkNfeStatus.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                              </Button>
                            )}
                            {nfe.danfe_url && (
                              <Button variant="ghost" size="icon" className="h-7 w-7" title="DANFE" asChild>
                                <a href={nfe.danfe_url} target="_blank" rel="noopener noreferrer"><Download className="h-3 w-3" /></a>
                              </Button>
                            )}
                            {nfe.xml_url && (
                              <Button variant="ghost" size="icon" className="h-7 w-7" title="XML" asChild>
                                <a href={nfe.xml_url} target="_blank" rel="noopener noreferrer"><FileText className="h-3 w-3" /></a>
                              </Button>
                            )}
                            {nfe.status === 'autorizada' && (
                              <Button variant="ghost" size="icon" className="h-7 w-7 text-red-500 hover:text-red-600" title="Cancelar NF-e"
                                onClick={() => { setCancelNfeTarget({ id: nfe.id, numero: nfe.numero }); setCancelJustificativa(''); }}>
                                <XCircle className="h-3 w-3" />
                              </Button>
                            )}
                            {nfe.status === 'autorizada' && (
                              <Button variant="ghost" size="icon" className="h-7 w-7 text-amber-600 hover:text-amber-700" title="Emitir NF-e de devolução"
                                onClick={() => setDevolucaoTarget({ id: nfe.id, numero: nfe.numero })}>
                                <RotateCcw className="h-3 w-3" />
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* NF-e cancel dialog */}
      <Dialog open={!!cancelNfeTarget} onOpenChange={() => setCancelNfeTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <XCircle className="h-4 w-4" /> Cancelar NF-e {cancelNfeTarget?.numero}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <p className="text-sm text-muted-foreground">A justificativa deve ter ao menos 15 caracteres e será enviada à SEFAZ.</p>
            <div>
              <Label>Justificativa</Label>
              <Textarea
                className="mt-1 min-h-[80px]"
                value={cancelJustificativa}
                onChange={e => setCancelJustificativa(e.target.value)}
                placeholder="Motivo do cancelamento..."
              />
              <p className="text-xs text-muted-foreground mt-1">{cancelJustificativa.length}/15 mínimo</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelNfeTarget(null)}>Voltar</Button>
            <Button variant="destructive"
              disabled={cancelJustificativa.trim().length < 15 || cancelNfe.isPending}
              onClick={async () => {
                if (!cancelNfeTarget) return;
                await cancelNfe.mutateAsync({ nfeId: cancelNfeTarget.id, justificativa: cancelJustificativa, dataEmissao: (cancelNfeTarget as any).data_emissao });
                setCancelNfeTarget(null);
              }}>
              {cancelNfe.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <XCircle className="h-4 w-4 mr-2" />}
              Confirmar Cancelamento
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* NF-e devolução dialog */}
      {devolucaoTarget && selectedOrder && (
        <Suspense fallback={null}>
          <NfeDevolucaoDialog
            open={!!devolucaoTarget}
            onOpenChange={(v) => { if (!v) setDevolucaoTarget(null); }}
            nfeId={devolucaoTarget.id}
            nfeNumero={devolucaoTarget.numero}
            saleOrderId={selectedOrder.id}
            clientName={selectedOrder.client_name}
          />
        </Suspense>
      )}

      {/* NF-e viewer (DANFE + XML) — abre quando o usuário clica numa NF da lista */}
      {viewNfeTarget && (
        <Suspense fallback={null}>
          <NfeViewerDialog
            nfe={viewNfeTarget}
            open={!!viewNfeTarget}
            onOpenChange={(v) => { if (!v) setViewNfeTarget(null); }}
            clientLabel={selectedOrder?.client_name || viewNfeTarget?.nome_destinatario || undefined}
            orderNumber={selectedOrder?.order_number || undefined}
          />
        </Suspense>
      )}

      {/* NF-e preview (dry_run) — atalho do resumo do PV. Mostra tudo que vai
          pra SEFAZ antes do POST destrutivo. Operador confere e confirma. */}
      {previewNfeOrder && (
        <Suspense fallback={null}>
          <NfePreviewDialog
            saleOrderId={previewNfeOrder?.id || null}
            companyId={nfeCompanyId || undefined}
            orderNumber={previewNfeOrder?.orderNumber}
            open={!!previewNfeOrder}
            onClose={() => setPreviewNfeOrder(null)}
          />
        </Suspense>
      )}

      <DuplicateToStoresDialog
        open={dupDialog}
        onOpenChange={(open) => {
          setDupDialog(open);
          if (!open) setDupOrderId(null);
        }}
        order={dupOrderId ? orders.find(o => o.id === dupOrderId) || null : null}
        clients={clients}
        economicGroups={economicGroups}
        references={(references ?? []).flatMap((row) => {
          const r = row as unknown as { id?: string; code?: string | null; name?: string | null };
          return r?.id ? [{ id: r.id, code: r.code, name: r.name }] : [];
        })}
        sourceClientId={dupSourceClientId}
        alreadyCopiedClientIds={alreadyCopiedClientIds}
        createOrder={createOrder}
      />

      {readinessCorrectionTarget && (
        <Suspense fallback={null}>
          <SaleOrderReadinessCorrectionDialog
            target={readinessCorrectionTarget}
            isAdmin={isAdmin}
            statusChangePending={updateStatus.isPending}
            onClose={() => setReadinessCorrectionTargets((current) => current.slice(1))}
            onEditOrder={() => {
              const target = readinessCorrectionTarget;
              if (!target) return;
              setReadinessCorrectionTargets((current) => current.filter((item) => item.id !== target.id));
              navigate(`/sales/edit/${target.id}`);
            }}
            onRetry={async (overrideId) => {
              const target = readinessCorrectionTarget;
              if (!target) return;
              try {
                await updateStatus.mutateAsync({
                  id: target.id,
                  status: target.status,
                  override_id: overrideId || null,
                });
                setReadinessCorrectionTargets((current) => current.filter((item) => item.id !== target.id));
                if (target.status === 'Aprovado') {
                  setPendingDistributeIds((prev) => new Set(prev).add(target.id));
                }
              } catch {
                // onReadinessBlocked atualiza o mesmo alvo com o preflight novo.
              }
            }}
          />
        </Suspense>
      )}

      {compensatoryCancelTarget && (
        <Suspense fallback={null}>
          <AdminCompensatoryCancelDialog
            target={compensatoryCancelTarget}
            pending={updateStatus.isPending}
            onClose={() => setCompensatoryCancelTargets((current) => current.slice(1))}
            onConfirm={async ({ reason }) => {
              const target = compensatoryCancelTarget;
              if (!target) return;
              await updateStatus.mutateAsync({
                id: target.id,
                status: target.status,
                compensatory: true,
                reason,
              });
              setCompensatoryCancelTargets((current) => current.filter((item) => item.id !== target.id));
            }}
          />
        </Suspense>
      )}

      <AlertDialog open={pendingConfirm !== null} onOpenChange={(o) => { if (!o) setPendingConfirm(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{pendingConfirm?.title}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div>{pendingConfirm?.description}</div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              // Ação destrutiva (excluir/cancelar) tem que PARECER destrutiva —
              // senão o diálogo de excluir 12 PVs é visualmente idêntico ao de
              // aprovar 12, e a confirmação vira reflexo em vez de decisão.
              className={pendingConfirm?.destructive ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90' : undefined}
              // ⚠ preventDefault é LOAD-BEARING, não higiene.
              //
              // AlertDialogAction É um Dialog.Close: o Radix compõe este onClick
              // com `() => onOpenChange(false)`, e o dele roda DEPOIS do nosso.
              // Sem o preventDefault, um onConfirm que abre um SEGUNDO
              // pendingConfirm — é o caso do aviso de data inviável, disparado
              // por handleBulkGenerateOPs e handleBulkStatusChange — tinha o
              // estado sobrescrito por null no mesmo tick: o 2º diálogo nunca
              // aparecia, a ação morria sem toast e o usuário achava que aprovou.
              // composeEventHandlers checa defaultPrevented, então isto desliga
              // o fechamento automático; quem fecha é o setPendingConfirm(null).
              onClick={(e) => {
                e.preventDefault();
                if (confirmLockRef.current) return;
                const fn = pendingConfirm?.onConfirm;
                if (!fn) return;
                confirmLockRef.current = true;
                setPendingConfirm(null);
                void Promise.resolve(fn()).finally(() => {
                  confirmLockRef.current = false;
                });
              }}
            >
              {pendingConfirm?.actionLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {overviewOpen && (
        <Suspense fallback={null}>
          <SaleOrdersOverviewDialog
            open={overviewOpen}
            onOpenChange={setOverviewOpen}
            orders={orders.filter(o => selectedIds.has(o.id))}
            atelierHoldsById={atelierHoldsById}
          />
        </Suspense>
      )}

      {marginDialogOpen && (
        <Suspense fallback={null}>
          <MarginDialog
            open={marginDialogOpen}
            onOpenChange={setMarginDialogOpen}
            saleOrderId={selectedOrder?.id || null}
            orderNumber={selectedOrder?.order_number || ''}
            total={Number(selectedOrder?.total) || 0}
          />
        </Suspense>
      )}

      {photosDialogOpen && (
        <Suspense fallback={null}>
          <OrderPhotosDialog
            open={photosDialogOpen}
            onOpenChange={setPhotosDialogOpen}
            orderNumber={selectedOrder?.order_number || ''}
            clientName={selectedOrder?.client_name || ''}
            items={selectedOrderItems}
          />
        </Suspense>
      )}

      {/* Fichas de operador (legado): seleção de OPs antes de imprimir. */}
      {operatorFichasOpen && (
        <Suspense fallback={null}>
          <OperatorFichasDialog
            open={operatorFichasOpen}
            onOpenChange={setOperatorFichasOpen}
            saleOrderId={selectedOrder?.id || null}
            orderNumber={selectedOrder?.order_number || ''}
          />
        </Suspense>
      )}

      {postApprovalDistribute && (
        <Suspense fallback={null}>
          <PostApprovalCabedalDistributeScreen
            open
            saleOrderIds={postApprovalDistribute.saleOrderIds}
            reportOrders={postApprovalDistribute.reportOrders}
            minBillingById={minBillingMap}
            onDone={() => setPostApprovalDistribute(null)}
          />
        </Suspense>
      )}

    </>
  );
}
