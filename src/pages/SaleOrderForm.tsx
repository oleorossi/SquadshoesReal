import { FormSkeleton } from '@/components/layout/PageSkeleton';
import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, FileMagnifyingGlass as FileSearch, ArrowCounterClockwise as RotateCcw, Handshake, ArrowsLeftRight, Warning as AlertTriangle } from '@phosphor-icons/react';
// `newISO` é date-only: `new Date(iso)` parseia UTC e o toast confirmava o dia
// ANTERIOR ao que era gravado em `delivery_deadline`.
import { formatDateBR } from '@/lib/dateOnly';
import { fichaGradeBlockMessage } from '@/components/production/worksheet/fichaSize';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import SaleOrderFormPanel, { removeItemsAtIndices, restoreItemsAt } from '@/components/sale-orders/SaleOrderFormPanel';
import { PvServiceOrdersCard } from '@/components/sale-orders/PvServiceOrdersCard';
import {
  buildExtraItemColumns,
  filterProductionSaleOrderItems,
  withoutProductionExclusionMetadata,
  withSaleOrderItemClientKey,
  useCreateSaleOrder,
  useUpdateSaleOrder,
  SaleOrderFormData,
  SaleOrderItemFormData,
  PACKAGING_MODE_LABELS,
  type PackagingMode,
} from '@/hooks/useSaleOrders';
import { calculateOrderCost, type OrderCostResult } from '@/services/costingService';
import { CancelOpsAndEditDialog, type BlockingOp } from '@/components/sale-orders/CancelOpsAndEditDialog';
import { ItemEmProducaoDialog } from '@/components/sale-orders/ItemEmProducaoDialog';
import { MoveItemDialog } from '@/components/sale-orders/MoveItemDialog';
import {
  checkStockBatch,
  fetchItemProductionBlockers,
  fetchPackagingChangePreview,
  type PackagingChangePreview,
} from '@/hooks/useSaleOrderItemMove';
import {
  buildItemProductionKey,
  idsRemovedOrReduced,
  buildItemStockKey,
  diffSaleOrderItems,
  itemsNeedingStockCheck,
  opsRequiringCancelConsent,
  type UpdateProductionBlocker,
} from '@/lib/saleOrderItemMove';
import { pinUnchangedItemsToBaseline, resolveHeaderOnlySaveItems } from '@/lib/saleOrderHeaderOnlySave';
import {
  StrapSourcingAdminOverrideDialog,
  type StrapSourcingAdminOverrideTarget,
} from '@/components/sale-orders/StrapSourcingAdminOverrideDialog';
import { useTechnicalSheetsEditor } from '@/hooks/useTechnicalSheets';
import { useClients } from '@/hooks/useClients';
import { useRepresentatives } from '@/hooks/useRepresentatives';
import { useAuth } from '@/hooks/useAuth';
import { useCan } from '@/hooks/useAccessControl';
import { useCurrentUserRoles, useIsAdmin } from '@/hooks/useUserManagement';
import { useCheckStockAvailability } from '@/hooks/useOrders';
import { getCanonicalReferenceIdMap, getCanonicalSaleOrderReferences } from '@/lib/saleOrderReferences';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { Database } from '@/integrations/supabase/types';
import { toast } from 'sonner';
import { checkSoleAvailability, SoleAvailabilityResult } from '@/lib/soleAvailability';
import { SolePurchaseConfirmDialog } from '@/components/sale-orders/SolePurchaseConfirmDialog';
import {
  enrichMaterialShortages,
  MaterialAvailabilityResult,
  RawMaterialAvailability,
} from '@/lib/materialAvailability';
import { MaterialPurchaseConfirmDialog } from '@/components/sale-orders/MaterialPurchaseConfirmDialog';
import { checkSectorCapacity, CapacityCheckResult } from '@/lib/sectorCapacity';
import { SectorOverloadDialog } from '@/components/sale-orders/SectorOverloadDialog';
import {
  computeMinBillingForNewOrder,
  fetchMinBillingDate,
  fetchMinBillingDateCached,
  isBeforeMinDate,
  toISOWeek,
  type MinBillingResult,
} from '@/lib/minBillingDate';
import { MinBillingDateSuggestionDialog } from '@/components/sale-orders/MinBillingDateSuggestionDialog';
// OverrideOutsourceCosturaDialog removido: distribuição de cabedal abre na APROVAÇÃO
// (PostApprovalCabedalDistributeScreen), não no create.
import { monthWeekToISODate, isoToMonthWeek } from '@/lib/billingWeek';
import {
  listMissingTechnicalStrapSnapshots,
  recoverEmptyStrapSnapshotsForSubmit,
  type StrapSnapshotReferenceLike,
} from '@/lib/strapSnapshotGuard';
import {
  isCommittedStrapSourcingError,
  sameStrapSourcingSelection,
  strapSourcingErrorDetails,
} from '@/lib/strapSourcingOverride';
import {
  clientCommercialBlockMessage,
  fetchClientSalesContext,
} from '@/lib/mobile/clientContext';
import {
  countExpectedRemovedSaleOrderItems,
  formatUnknownSaleOrderUpdateError,
  isStaleSaleOrderVersionError,
  SaleOrderCommandExecutionError,
} from '@/lib/saleOrderCommand';
import { strapColorMode } from '@/lib/technicalStrapLines';
import {
  purchasedReadyStrapMissingSaveIdentity,
  purchasedReadyStrapNeedsSkuPicker,
} from '@/lib/buyReadyStrapGap';
import { getStrapSourcingSelection } from '@/lib/strapSourcing';
import { copyItemStraps, loadStrapCopyContext } from '@/lib/copySaleOrderStraps';
import { useArtisanalStrapCatalog } from '@/hooks/useArtisanalStraps';
import {
  listStrapHubIncompleteForOrigem,
  type StrapHubIncompleteIssue,
} from '@/lib/strapPvOrigem';
import StrapHubIncompleteDialog from '@/components/sale-orders/StrapHubIncompleteDialog';
import type { StrapHubPricePatch } from '@/components/sale-orders/StrapHubIncompleteDialog';

const emptyForm: SaleOrderFormData = {
  client_id: null,
  client_name: '', client_cnpj: '', client_contact: '', client_order_number: '',
  representative: '', payment_condition: '', delivery_deadline: '', delivery_week: '', delivery_month: '',
  notes: '', status: 'Rascunho',
  nfe: '', remessa: '', is_factoring: false, factoring_config_id: '', packaging_mode: 'individual_fitilho',
  box_grouping: 'grade',
  shipping_rate_per_pair: 0,
  nfe_required: true,
  own_delivery: false,
  informacoes_complementares_nf: '',
  brand: 'Squad Shoes',
  order_type: 'carteira',
  nfe_external: false,
  external_nfe_number: '',
};

const emptyItem = (): SaleOrderItemFormData => withSaleOrderItemClientKey({
  reference_id: '', color: '', grade: {}, unit_price: 0, quantity: 0, fichas: 1, observation: null,
  selected_terceirizacao_ids: [],
  terceirizacao_quantities: {},
  outsourced_sectors: {},
  dublagem_mode: null,
  atelier_execution_mode: null,
});

type SaleOrderSnapshotHeader = Database['public']['Tables']['sale_orders']['Row'] & {
  order_version?: number | null;
};
type SaleOrderSnapshotItem = Database['public']['Tables']['sale_order_items']['Row'];
interface SaleOrderEditorSnapshot {
  order: SaleOrderSnapshotHeader | null;
  items: SaleOrderSnapshotItem[];
}
interface SaleOrderEditorSnapshotRpcClient {
  rpc: (
    functionName: 'get_sale_order_editor_snapshot',
    args: { p_sale_order_id: string },
  ) => PromiseLike<{
    data: SaleOrderEditorSnapshot | null;
    error: { message: string } | null;
  }>;
}

const SALE_ORDER_DRAFT_KEY_PREFIX = 'sale_order_draft';

/**
 * Chave do rascunho, NAMESPACED por usuário: o rascunho carrega cliente, condições
 * comerciais e preços, então o de um vendedor não pode ressurgir na conta de outro
 * que usou o mesmo navegador. Fonte única — o componente e o
 * `hasStoredSaleOrderDraft` derivam a chave daqui, senão os dois divergem e a
 * detecção de rascunho olha uma chave que ninguém grava.
 */
function saleOrderDraftKey(userId: string | null | undefined): string {
  return `${SALE_ORDER_DRAFT_KEY_PREFIX}:${userId ?? 'anonymous'}`;
}

export function clearSaleOrderDraft(userId: string | null | undefined): void {
  const key = saleOrderDraftKey(userId);
  try { sessionStorage.removeItem(key); } catch { /* storage indisponível */ }
  try { localStorage.removeItem(key); } catch { /* storage indisponível */ }
}

export function buildItemsPurchaseSignature(
  items: SaleOrderItemFormData[],
  packagingMode: SaleOrderFormData['packaging_mode'],
): string {
  return JSON.stringify({
    packaging_mode: packagingMode || null,
    items: filterProductionSaleOrderItems(items).filter((item) => item.reference_id).map((item) => ({
      r: item.reference_id,
      q: item.quantity,
      c: (item.color || '').trim().toUpperCase(),
      g: item.grade || {},
      mv: item.material_variant_id || null,
      s: Array.isArray(item.strap_colors)
        ? item.strap_colors.map((line) => ({ color: line?.color || '', color_id: line?.color_id || '' }))
        : [],
      so: item.strap_sourcing || {},
    })).sort((left, right) => `${left.r}${left.c}${left.mv || ''}`.localeCompare(`${right.r}${right.c}${right.mv || ''}`)),
  });
}

/** Fingerprint fabril: se não mudou, o save não cancela/recria OPs. */
export function buildSaleOrderProductionSignature(input: {
  items: SaleOrderItemFormData[];
  packagingMode: SaleOrderFormData['packaging_mode'];
  boxGrouping?: SaleOrderFormData['box_grouping'];
  packagingProductId?: string | null;
  packagingQuantity?: number | null;
  outsourceToContractorId?: string | null;
  outsourceToSector?: string | null;
}): string {
  return JSON.stringify({
    packaging_mode: input.packagingMode || null,
    box_grouping: input.boxGrouping || 'grade',
    packaging_product_id: input.packagingProductId || null,
    packaging_quantity: Number(input.packagingQuantity) || 0,
    outsource_to_contractor_id: input.outsourceToContractorId || null,
    outsource_to_sector: input.outsourceToSector || null,
    items: filterProductionSaleOrderItems(input.items).filter((item) => item.reference_id).map((item) => ({
      r: item.reference_id,
      q: item.quantity,
      c: (item.color || '').trim().toUpperCase(),
      g: item.grade || {},
      f: item.fichas || 1,
      mv: item.material_variant_id || null,
      s: Array.isArray(item.strap_colors)
        ? item.strap_colors.map((line) => ({ color: line?.color || '', color_id: line?.color_id || '' }))
        : [],
      so: item.strap_sourcing || {},
      t: [...(item.selected_terceirizacao_ids || [])].sort(),
      tq: item.terceirizacao_quantities || {},
      os: item.outsourced_sectors || {},
    })).sort((left, right) => `${left.r}${left.c}${left.mv || ''}`.localeCompare(`${right.r}${right.c}${right.mv || ''}`)),
  });
}

export function saleOrderProductionFingerprintChanged(
  baseline: string | null,
  current: string,
): boolean {
  return baseline === null || baseline !== current;
}

export function documentaryFieldsFromSnapshot(order: {
  client_order_number?: unknown;
  nfe?: unknown;
  remessa?: unknown;
}): Pick<SaleOrderFormData, 'client_order_number' | 'nfe' | 'remessa'> {
  const asText = (value: unknown) => (value == null ? '' : String(value));
  return {
    client_order_number: asText(order.client_order_number),
    nfe: asText(order.nfe),
    remessa: asText(order.remessa),
  };
}

export function buildSaleOrderEditorRevision(input: {
  form: SaleOrderFormData;
  items: SaleOrderItemFormData[];
  selectedClientId: string;
  packagingProductId: string;
  packagingQuantity: number;
}): string {
  return JSON.stringify(input);
}

export function editorChangedDuringSave(
  submittedRevision: string,
  latestRevision: string,
): boolean {
  return submittedRevision !== latestRevision;
}

export interface CreatedSaleOrderContinuation {
  id: string;
  orderVersion: number;
}

/** CREATE já confirmado com editor divergente deve continuar como UPDATE. */
export function resolveSaleOrderMutationTarget(
  routeOrderId: string | undefined,
  continuation: CreatedSaleOrderContinuation | null,
): string | null {
  return routeOrderId || continuation?.id || null;
}

// Cópia parcial de itens (edição → novo PV): a edição grava o seed aqui e navega
// pra /sales/new, que o consome UMA vez no mount. Chave separada do rascunho:
// o rascunho é opt-in (dialog), a cópia é ação deliberada e aplica direto.
const SALE_ORDER_COPY_SEED_KEY = 'sale_order_copy_seed';

/** Id fixo do toast de exclusão em lote — ver handleDeleteSelectedItems. */
const PV_ITEM_DELETE_TOAST_ID = 'pv-itens-excluidos';

export type SaleOrderCopySeed = {
  sourceOrderNumber: string | null;
  selectedClientId: string;
  form: Partial<SaleOrderFormData>;
  items: SaleOrderItemFormData[];
  /** Ausente ou `copy` = cópia parcial. `move` tira os itens do origem após criar o PV novo. */
  mode?: 'copy' | 'move';
  sourceOrderId?: string;
  /** Só ids já persistidos: item ainda sem `id` no editor não entra no detach. */
  movedItemIds?: string[];
};

export type PendingSaleOrderMove = {
  sourceOrderId: string;
  sourceOrderNumber: string | null;
  movedItemIds: string[];
};

/**
 * Monta o payload do seed de "Copiar itens p/ novo PV" (pura — exportada pra
 * teste, mesmo padrão do mapLoadedSaleOrderItem). Guardas que o teste trava:
 *
 *  - o `id` do item NÃO viaja: copiá-lo faria o save do novo PV "atualizar"
 *    linha de OUTRO pedido — é o campo de identidade estável do item
 *    (migration 20260919120000);
 *  - variante de material inativa é limpa (id obsoleto bloquearia a NF-e do
 *    novo PV — emit-nfe devolve 400 pra variante inativa);
 *  - intenção de terceirização (ids/quantidades/setores) é RESETADA: gera OS
 *    no save, e a decisão pertence ao novo pedido — herdar em silêncio criaria
 *    OS que ninguém pediu;
 *  - empresa emitente só viaja se ainda estiver ATIVA: `useCompanies` só lista as
 *    ativas, então um `company_id` desativado ficaria invisível no seletor (que
 *    mostraria "primária") enquanto o form gravava o CNPJ errado na NF-e. Null =
 *    empresa primária, que é o default documentado da coluna;
 *  - do cabeçalho viajam só cliente + condições comerciais; datas de entrega,
 *    OC do cliente, NF e notas ficam nos defaults (pedido novo, agenda nova).
 *
 * ⚠ O FRETE POR PAR fica de fora de propósito (paridade com o Duplicar por Grupo,
 * que também não o carrega). Dois motivos somados: (1) salvar um Rascunho com
 * `shipping_rate_per_pair > 0` já cria uma despesa 'pendente' em
 * `financial_entries` pelo gatilho `tg_sale_order_creates_shipping_expense`, com
 * vencimento contado de HOJE — desligada da agenda de um pedido que ainda nem tem
 * data; e (2) o painel lê esse campo pra um `useState` no PRÓPRIO mount, e o seed
 * chega depois (efeito de filho roda antes do de pai), então a tela mostraria
 * R$ 0,00 enquanto o valor copiado ia no payload: frete que o usuário nunca viu.
 * Frete é decisão do embarque novo — deixá-lo em zero é o default seguro.
 *
 * ⚠ NÃO gravar `parent_order_id` na cópia parcial. Naquele campo, neste sistema,
 * "pai" quer dizer especificamente *duplicata de grupo econômico*: o dialog
 * Duplicar por Grupo lista como "loja já copiada" todo cliente com PV filho
 * daquele pai (`alreadyCopiedClientIds`, SaleOrders.tsx) e o REMOVE da lista.
 * Como aqui o usuário pode trocar o cliente antes de salvar, marcar a cópia
 * parcial como filha esconderia uma loja que recebeu 2 de 10 itens, bloqueando
 * em silêncio a duplicação do pedido inteiro pra ela.
 */
/**
 * Lê e CONSOME (one-shot) o seed deixado pela cópia parcial. Remove a chave
 * ANTES de interpretar o conteúdo: seed corrompido não pode ficar preso no
 * armazenamento reaparecendo a cada visita a /sales/new.
 *
 * Devolve null quando não há cópia pendente, quando o JSON não parseia, ou
 * quando o seed não traz item nenhum — nos três casos a tela segue no fluxo
 * normal de pedido novo (inclusive o prompt de rascunho).
 *
 * Mora fora do componente pra ser testável: o consumo do seed é justamente o
 * ponto onde a feature quebrou (o efeito de montagem não rodava), e teste de
 * função pura não alcança lógica presa dentro de um useEffect.
 */
export function consumeCopySeed(): SaleOrderCopySeed | null {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(SALE_ORDER_COPY_SEED_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(SALE_ORDER_COPY_SEED_KEY);
  } catch {
    return null; // armazenamento indisponível (modo privado, cota) — sem cópia
  }
  try {
    const seed = JSON.parse(raw) as SaleOrderCopySeed;
    if (!Array.isArray(seed?.items) || seed.items.length === 0) return null;
    return seed;
  } catch {
    return null;
  }
}

/**
 * Há rascunho de pedido guardado PARA ESTE usuário? (o da cópia é outra chave, ver
 * acima). Recebe o id porque a chave é namespaced: sem ele a função olharia uma
 * chave que ninguém grava e devolveria sempre `false`, desarmando a preservação do
 * rascunho na cópia parcial.
 */
export function hasStoredSaleOrderDraft(userId: string | null | undefined): boolean {
  const key = saleOrderDraftKey(userId);
  try {
    return !!(sessionStorage.getItem(key) ?? localStorage.getItem(key));
  } catch {
    return false;
  }
}

export function buildCopySeedPayload(args: {
  seedItems: SaleOrderItemFormData[];
  form: SaleOrderFormData;
  selectedClientId: string;
  sourceOrderNumber: string | null;
  activeVariantIds: Set<string>;
  companyIsActive: boolean;
}): SaleOrderCopySeed {
  const { seedItems, form: f, selectedClientId, sourceOrderNumber, activeVariantIds, companyIsActive } = args;
  return {
    sourceOrderNumber,
    selectedClientId,
    form: {
      client_id: (f as any).client_id ?? null,
      company_id: companyIsActive ? ((f as any).company_id ?? null) : null,
      client_name: f.client_name,
      client_cnpj: f.client_cnpj,
      client_contact: f.client_contact,
      representative: f.representative,
      payment_condition: f.payment_condition,
      is_factoring: f.is_factoring,
      factoring_config_id: f.factoring_config_id,
      packaging_mode: f.packaging_mode,
      nfe_required: f.nfe_required,
      own_delivery: f.own_delivery,
      brand: f.brand,
      order_type: f.order_type,
      status: 'Rascunho',
    },
    items: seedItems.map((item) => {
      const {
        id: _itemId,
        strap_sourcing_revision: _sourceRevision,
        ...rest
      } = withoutProductionExclusionMetadata(item);
      return {
        ...rest,
        material_variant_id:
          rest.material_variant_id && activeVariantIds.has(rest.material_variant_id)
            ? rest.material_variant_id
            : null,
        // As cores/posições são definição física e viajam no novo item, mas a
        // origem contém receita, variante e agenda do PV anterior. O novo writer
        // deve resolvê-la novamente no contexto da nova data/variante.
        strap_sourcing: {},
        selected_terceirizacao_ids: [],
        terceirizacao_quantities: {},
        outsourced_sectors: {},
        atelier_execution_mode: null,
      };
    }),
  };
}

export function persistedSaleOrderItemIds(
  items: readonly Pick<SaleOrderItemFormData, 'id'>[],
): string[] {
  return items
    .map((item) => item.id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);
}

export function remainingItemsAfterMove<T extends { id?: string | null }>(
  sourceItems: readonly T[],
  movedItemIds: readonly string[],
): T[] {
  const moved = new Set(movedItemIds.filter(Boolean));
  if (moved.size === 0) return [...sourceItems];
  return sourceItems.filter((item) => !item.id || !moved.has(item.id));
}

export function buildMoveSeedPayload(args: Parameters<typeof buildCopySeedPayload>[0] & {
  sourceOrderId: string;
  movedItemIds: string[];
}): SaleOrderCopySeed {
  return {
    ...buildCopySeedPayload(args),
    mode: 'move',
    sourceOrderId: args.sourceOrderId,
    movedItemIds: [...new Set(args.movedItemIds.filter(Boolean))],
  };
}

interface SubmitOptions {
  skipMinBillingCheck?: boolean;
}

/**
 * Payload de update = exatamente os itens do editor (com referência).
 * Soft-exclude server-side trata remoções; NÃO reanexar ids carregados
 * que o usuário tirou da lista (regressão PV-00169).
 */
export function buildSaleOrderUpdateItems(
  editorItems: readonly SaleOrderItemFormData[],
  normalize: (item: SaleOrderItemFormData) => SaleOrderItemFormData = (item) => item,
): SaleOrderItemFormData[] {
  return editorItems.filter((item) => !!item.reference_id).map(normalize);
}

// Extraída pra ser testável de fora do componente (guard de regressão do
// incidente PV-00146). O `id` PRECISA viajar junto: é ele que faz o save
// ATUALIZAR a linha do item em vez de apagar+recriar — o que rompia o vínculo
// de OP/OS/alocação e duplicava OPs (migration 20260919120000).
export function mapLoadedSaleOrderItem(
  i: any,
  canonicalReferenceIdMap: Map<string, string>,
): SaleOrderItemFormData {
  const grade = (i.grade as Record<string, number>) || {};
  const gradeTotal = Object.values(grade).reduce((s, v) => s + (Number(v) || 0), 0);
  const qty = Number(i.quantity) || 0;
  const fichas = gradeTotal > 0 ? Math.max(1, Math.round(qty / gradeTotal)) : 1;
  const normalizedReferenceId = canonicalReferenceIdMap.get(i.reference_id) || i.reference_id;
  return {
    id: i.id,
    production_excluded_at: i.production_excluded_at ?? null,
    production_exclusion_reason: i.production_exclusion_reason ?? null,
    production_exclusion_request_id: i.production_exclusion_request_id ?? null,
    reference_id: normalizedReferenceId,
    color: i.color || '',
    grade,
    unit_price: Number(i.unit_price) || 0,
    quantity: qty,
    fichas,
    strap_colors: (i.strap_colors as any[]) || [],
    // Origem explícita por UUID da linha técnica; não existe fallback herdado.
    strap_sourcing: ((i as any).strap_sourcing as SaleOrderItemFormData['strap_sourcing']) ?? null,
    strap_sourcing_revision: Number((i as any).strap_sourcing_revision) || 0,
    observation: (i as any).observation || null,
    // Sem copiar na carga, editar o PV gravava null (o payload de update e o
    // RPC update_sale_order_atomic JÁ persistem a coluna) → perda silenciosa
    // da variante de cor a cada edição. Auditoria 2026-06-14, Top10 #9.
    material_variant_id: (i as any).material_variant_id ?? null,
    // Terceirização integrada: preserva a seleção ao reabrir o PV pra editar.
    selected_terceirizacao_ids: ((i as any).selected_terceirizacao_ids as string[]) ?? [],
    // ...e a quantidade parcial por serviço (split fábrica × rua).
    terceirizacao_quantities: ((i as any).terceirizacao_quantities as Record<string, number>) ?? {},
    // Terceirização por setor: sem copiar na carga, reabrir o PV pra editar
    // gravaria mapa vazio por cima (a edição grava o vazio de propósito, pra
    // desmarcar funcionar) e os setores marcados sumiriam em silêncio.
    outsourced_sectors: ((i as any).outsourced_sectors as Record<string, string>) ?? {},
    // Dublagem: sem copiar na carga, editar o PV gravava null e desmarcava
    // Interna/Externa em silêncio (buildExtraItemColumns sempre manda a chave).
    dublagem_mode: ((i as any).dublagem_mode as SaleOrderItemFormData['dublagem_mode']) ?? null,
    atelier_execution_mode:
      ((i as any).atelier_execution_mode as SaleOrderItemFormData['atelier_execution_mode']) ?? null,
  };
}

export function mapLoadedSaleOrderForm(
  order: any,
  representatives: { id: string; name: string }[] = [],
): SaleOrderFormData {
  const rep = representatives.find(r => r.name === order.representative);
  const documentary = documentaryFieldsFromSnapshot(order);
  return {
    client_id: order.client_id || null,
    company_id: order.company_id || null,
    client_name: order.client_name || '', client_cnpj: order.client_cnpj || '',
    client_contact: order.client_contact || '', client_order_number: documentary.client_order_number,
    representative: rep?.id || order.representative_id || '',
    payment_condition: order.payment_condition || '', delivery_deadline: order.delivery_deadline || '',
    delivery_week: order.delivery_week || '', delivery_month: order.delivery_month || '',
    notes: order.notes || '', status: order.status || 'Pendente',
    nfe: documentary.nfe, remessa: documentary.remessa,
    is_factoring: order.is_factoring || false,
    factoring_config_id: order.factoring_config_id || '',
    packaging_mode: order.packaging_mode || 'individual_fitilho',
    box_grouping: order.box_grouping || 'grade',
    shipping_rate_per_pair: Number(order.shipping_rate_per_pair) || 0,
    nfe_required: order.nfe_required !== false,
    own_delivery: order.own_delivery === true,
    informacoes_complementares_nf: order.informacoes_complementares_nf || '',
    brand: order.brand || 'Squad Shoes',
    order_type: order.order_type || 'carteira',
    nfe_external: order.nfe_external === true,
    external_nfe_number: order.external_nfe_number || '',
    outsource_to_contractor_id: order.outsource_to_contractor_id || null,
    outsource_to_sector: order.outsource_to_sector || null,
  };
}


type RefLite = { id: string; code?: string | null; name?: string | null };
type ItemStockExtras = { grade?: Record<string, number> | null; strap_colors?: unknown[] | null; material_variant_id?: string | null };

export default function SaleOrderForm() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isEdit = !!id;

  const {
    data: references = [],
    isLoading: referencesLoading,
    isError: referencesFailed,
    error: referencesError,
    refetch: refetchReferences,
  } = useTechnicalSheetsEditor();
  const { data: clients = [] } = useClients();
  const { data: representatives = [] } = useRepresentatives();
  const createOrder = useCreateSaleOrder();
  const updateOrder = useUpdateSaleOrder();
  const checkStock = useCheckStockAvailability();
  const { data: strapCatalog, isLoading: strapCatalogLoading } = useArtisanalStrapCatalog(false, {
    includeLegacyHistory: false,
  });
  const { user } = useAuth();
  const perm = useCan('/sales');
  const draftKey = saleOrderDraftKey(user?.id);

  // Hub incompleto (MO/preço): diálogo no PV — não toast pedindo navegar fora.
  const [hubIncompleteDialog, setHubIncompleteDialog] = useState<{
    open: boolean;
    issues: StrapHubIncompleteIssue[];
    resume: null | {
      kind: 'submit';
      opts: SubmitOptions;
    } | {
      kind: 'doSubmit';
      statusOverride?: string;
    };
  }>({ open: false, issues: [], resume: null });
  // Preços acabados de gravar no diálogo — o catálogo React Query pode ainda
  // estar stale no próximo handleSubmit; o override (ref + state) fecha a janela.
  const [hubPriceOverrides, setHubPriceOverrides] = useState<Record<string, {
    preco_artesanal_per_m?: number | null;
    preco_prestador_per_m?: number | null;
  }>>({});
  const hubPriceOverridesRef = useRef(hubPriceOverrides);
  hubPriceOverridesRef.current = hubPriceOverrides;

  const buildStrapMeasuresForGuards = (
    overrides: typeof hubPriceOverrides = hubPriceOverridesRef.current,
  ) => {
    const base = strapCatalog?.measures || [];
    if (Object.keys(overrides).length === 0) return base;
    return base.map((measure) => {
      const patch = overrides[measure.id];
      return patch ? { ...measure, ...patch } : measure;
    });
  };

  const collectStrapHubIncomplete = (
    productionItems: SaleOrderItemFormData[],
    measures = buildStrapMeasuresForGuards(),
  ): StrapHubIncompleteIssue[] => {
    const issues: StrapHubIncompleteIssue[] = [];
    for (const item of productionItems) {
      const straps = Array.isArray(item.strap_colors) ? item.strap_colors : [];
      if (straps.length === 0) continue;
      for (const issue of listStrapHubIncompleteForOrigem(straps, measures)) {
        // Bloqueio atual do save: mão de obra do prestador. Preço artesanal
        // segue listado pela lib; frete/prestador padrão entram na fatia OS.
        if (issue.code !== 'preco_prestador_ausente') continue;
        issues.push(issue);
      }
    }
    return issues;
  };

  const openHubIncompleteIfNeeded = (
    productionItems: SaleOrderItemFormData[],
    resume: NonNullable<typeof hubIncompleteDialog.resume>,
  ): boolean => {
    const hubGaps = collectStrapHubIncomplete(productionItems);
    if (hubGaps.length === 0) return false;
    setHubIncompleteDialog({ open: true, issues: hubGaps, resume });
    return true;
  };

  // A URL direta não pode contornar a matriz CRUD. A proteção de rota governa
  // visualização; aqui a operação exige explicitamente create/edit.
  useEffect(() => {
    if (!perm.loading && ((isEdit && !perm.canEdit) || (!isEdit && !perm.canCreate))) {
      toast.error('Você não tem permissão para editar pedidos de venda.');
      navigate('/sales', { replace: true });
    }
  }, [isEdit, navigate, perm.canCreate, perm.canEdit, perm.loading]);

  // Diálogo "cancelar todas as OPs em produção e editar". A confirmação
  // envia cancelamento + liberação de reservas pendentes + save ao writer
  // transacional único; nenhum
  // cancelamento acontece antecipadamente no browser.
  // pv_mover_item_20270101075100
  const [itemProductionBlockers, setItemProductionBlockers] = useState<UpdateProductionBlocker[]>([]);
  const [moveDialog, setMoveDialog] = useState<{ open: boolean; itemId: string | null }>({ open: false, itemId: null });
  const [cancelOpsDialog, setCancelOpsDialog] = useState<{
    open: boolean;
    ops: BlockingOp[];
    pendingStatusOverride?: string;
  }>({ open: false, ops: [] });
  const [cancelOpsPreflight, setCancelOpsPreflight] = useState<{
    isRunning: boolean;
    error: string | null;
    hasVersionConflict: boolean;
  }>({ isRunning: false, error: null, hasVersionConflict: false });
  const [versionConflictError, setVersionConflictError] = useState<string | null>(null);
  // Estado React desabilita o botão no render seguinte; o ref fecha também a
  // janela de dois cliques no mesmo frame antes de qualquer OP ser cancelada.
  const cancelOpsPreflightRunningRef = useRef(false);

  // Fonte ÚNICA dos papéis. Havia aqui um useQuery inline com a MESMA queryKey
  // do useUserRoles mas devolvendo string[] em vez de UserRole[] — o cache do
  // React Query é por chave, então bastava passar antes por uma tela que usa o
  // hook canônico pra este componente ler OBJETOS e `includes('admin')` dar
  // false. Admin de verdade era barrado ao faturar antes da semana mínima.
  const isAdmin = useIsAdmin();
  const { data: currentRoles = [] } = useCurrentUserRoles();
  // Correções entre pedidos são de Admin e Gerência (regra do Leonardo).
  const canMoveItems = currentRoles.some((r) => r.role === 'admin' || r.role === 'gerente');

  const canonicalReferenceIdMap = useMemo(
    () => getCanonicalReferenceIdMap(references as unknown as Array<{ id: string; code?: string | null; name?: string | null; updated_at?: string | null; retired_at?: string | null }>),
    [references]
  );

  const canonicalReferences = useMemo(
    () => getCanonicalSaleOrderReferences(references as unknown as Array<{ id: string; code?: string | null; name?: string | null; updated_at?: string | null; retired_at?: string | null }>),
    [references]
  );

  const normalizeItemReference = (item: SaleOrderItemFormData): SaleOrderItemFormData => ({
    ...item,
    reference_id: canonicalReferenceIdMap.get(item.reference_id) || item.reference_id,
  });

  // GUARD (auditoria 2026-07-01, achado ALTO — tira com cor vazia): uma linha de
  // tira sem cor passava por TODOS os guards existentes — colorIssues exige cor
  // ESCOLHIDA sem produto (strapMissing pula `!s?.color`), o strapShortages pula
  // a linha sem cor (`if (!color) continue`) e o `incomplete` do pós-save só pega
  // strap_colors=[] inteiro. Resultado: o PV salvava e o débito da tira era
  // PULADO em silêncio na conversão pra OP (debit_strap_stock não resolve produto
  // sem cor). Não há fluxo legítimo de "tira sem cor até definir depois": o
  // O resolvedor canônico não aceita texto/alias como identidade: bloqueamos
  // ANTES do save e exigimos também o UUID de cor persistido no snapshot.
  const findTiraSemCor = (its: SaleOrderItemFormData[]): string | null => {
    for (let i = 0; i < its.length; i++) {
      const straps = Array.isArray((its[i] as any).strap_colors)
        ? ((its[i] as any).strap_colors as any[])
        : [];
      const semCor = straps.filter((s) => {
        if (!s) return false;
        const lineId = s.technical_strap_line_id || s.id;
        const pinned = s.finished_product_id
          || getStrapSourcingSelection(its[i].strap_sourcing, lineId)?.finished_product_id;
        // finished_product_group: writer 49800 aceita SKU pinado OU cor
        // canônica. Exigir só SKU bloqueava fichas com medida (UI de cor).
        if (purchasedReadyStrapMissingSaveIdentity(s, {
          finishedProductId: pinned,
        })) return true;
        // Já coberta acima (tem identidade) — não cai no check genérico.
        if (purchasedReadyStrapNeedsSkuPicker(s)
            || s.identity_basis === 'finished_product_group') return false;
        // follow_main deriva a cor principal; select_on_order precisa UUID.
        if (strapColorMode(s) === 'follow_main'
            && String(its[i].color || '').trim()) return false;
        return !String(s.color || '').trim() || !String(s.color_id || '').trim();
      });
      if (semCor.length === 0) continue;
      const ref = canonicalReferences.find((r: any) => r.id === its[i].reference_id) as any;
      const refLabel = ref
        ? `${ref.code || ''} ${ref.name || ''}`.trim() || `item ${i + 1}`
        : `item ${i + 1}`;
      const tiras = semCor
        .map((s) => String(s.label || s.group_name || 'TIRA').trim() || 'TIRA')
        .join(', ');
      const faltaSku = semCor.some((s) => purchasedReadyStrapNeedsSkuPicker(s));
      return faltaSku
        ? (
          `Selecione o SKU da tira comprada pronta no item ${i + 1} (${refLabel}): ${tiras}. ` +
          `A baixa usa esse produto. O pedido não cria SKU.`
        )
        : (
          `Tira sem cor canônica no item ${i + 1} (${refLabel}): ${tiras}. ` +
          `Selecione a cor no catálogo; texto antigo não identifica estoque nem permite confirmar o pedido.`
        );
    }
    return null;
  };

  const [form, setForm] = useState<SaleOrderFormData>(emptyForm);
  const [items, setItems] = useState<SaleOrderItemFormData[]>([emptyItem()]);
  const originalStrapSourcingRef = useRef(new Map<string, {
    revision: number;
    lines: NonNullable<SaleOrderItemFormData['strap_sourcing']>;
  }>());
  const [strapOverrideTarget, setStrapOverrideTarget] = useState<StrapSourcingAdminOverrideTarget | null>(null);
  // A chave nasce na primeira tentativa e sobrevive a qualquer retry desta tela.
  // Só é descartada após a RPC confirmar a criação, evitando PV duplicado em
  // timeout/resposta perdida.
  const clientRequestIdRef = useRef<string | null>(null);
  // Se o usuário altera o editor no pequeno intervalo entre o clique e a
  // confirmação do CREATE, o PV já existe no servidor. A próxima tentativa
  // precisa atualizar ESSE PV (com expected_version), nunca repetir o CREATE
  // com outra chave e gerar uma duplicata. A continuação também viaja no
  // rascunho local para sobreviver a F5/fechamento da aba.
  const createdOrderContinuationRef = useRef<CreatedSaleOrderContinuation | null>(null);
  // Ligado quando a tela nasce de uma cópia E já havia rascunho salvo. O caminho
  // do seed pula o prompt "Rascunho encontrado" (a cópia vence a tela), e sem
  // esta trava o auto-save de 5s gravaria o pedido copiado POR CIMA de um
  // rascunho que o usuário nunca chegou a ver — perda silenciosa e sem volta,
  // já que o rascunho só é apagado por Restaurar/Descartar explícitos.
  const preserveExistingDraftRef = useRef(false);

  // Itens com cor não cadastrada (cabedal/forração/tira) — BLOQUEIA o save até
  // cadastrar. Reportado por cada SaleOrderItemForm via onColorIssueChange.
  const [colorIssues, setColorIssues] = useState<Record<number, { color: string; materials: string[]; message?: string }>>({});
  const handleColorIssueChange = useCallback((idx: number, info: { color: string; materials: string[]; message?: string } | null) => {
    setColorIssues(prev => {
      if (!info) { if (!(idx in prev)) return prev; const n = { ...prev }; delete n[idx]; return n; }
      const ex = prev[idx];
      if (ex && ex.color === info.color && ex.materials.join(',') === info.materials.join(',') && ex.message === info.message) return prev;
      return { ...prev, [idx]: info };
    });
  }, []);
  const [selectedClientId, setSelectedClientId] = useState('');
  const [packagingProductId, setPackagingProductId] = useState<string>('');
  const [packagingQuantity, setPackagingQuantity] = useState<number>(0);
  const [loading, setLoading] = useState(isEdit || referencesLoading);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  // Pending draft detection: cargas anteriores salvaram um rascunho em
  // sessionStorage (saída pra /estoque) ou localStorage (auto-save).
  // Restauração agora é OPT-IN: user vê toast com botão e decide.
  const [pendingDraft, setPendingDraft] = useState<null | {
    form: SaleOrderFormData;
    items: SaleOrderItemFormData[];
    selectedClientId: string;
    packagingProductId: string;
    packagingQuantity: number;
    savedAt?: number;
    source: 'session' | 'local';
    continuationOrderId?: string;
    continuationOrderVersion?: number;
  }>(null);

  useEffect(() => {
    // Espera o usuário resolver: a chave do rascunho é por conta, e o seed é
    // one-shot — consumi-lo antes da sessão carregar o descartaria sem aplicar.
    // O efeito re-roda quando `user?.id` chega (está nas deps).
    if (isEdit || !user?.id) return;
    // 1) Seed de cópia parcial (veio de "Copiar p/ novo PV" na edição de outro
    //    pedido). Aplica DIRETO, sem opt-in — o usuário acabou de pedir a cópia.
    //    Consome (remove) antes de aplicar: é one-shot, um F5 depois disso volta
    //    ao fluxo normal de rascunho.
    const seed = consumeCopySeed();
    if (seed) {
      // Rascunho anterior fica INTACTO: como aqui não passamos pelo prompt de
      // restauração, o auto-save é desarmado nesta sessão em vez de sobrescrever
      // um trabalho que o usuário não teve chance de ver.
      if (hasStoredSaleOrderDraft(user.id)) {
        preserveExistingDraftRef.current = true;
        toast.info(
          'Havia um rascunho de pedido salvo — ele foi preservado e continua disponível na próxima visita a "Novo Pedido". ' +
          'Esta cópia não será auto-salva; salve o pedido ao terminar.',
          { duration: 12000 },
        );
      }
      setForm({ ...emptyForm, ...seed.form });
      setItems(seed.items.map(withSaleOrderItemClientKey));
      setSelectedClientId(seed.selectedClientId || '');
      const n = seed.items.length;
      toast.success(
        `${n} ${n === 1 ? 'item copiado' : 'itens copiados'}` +
        `${seed.sourceOrderNumber ? ` do ${seed.sourceOrderNumber}` : ' do pedido original'}` +
        ' — revise datas e condições antes de salvar.',
        { duration: 8000 },
      );
      return; // seed vence: não oferece restauração de rascunho antigo por cima
    }
    const sessionRaw = sessionStorage.getItem(draftKey);
    const localRaw = localStorage.getItem(draftKey);
    const raw = sessionRaw ?? localRaw;
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.ownerId === user.id && (parsed?.form || parsed?.items?.length)) {
        setPendingDraft({
          form: parsed.form ?? emptyForm,
          items: parsed.items?.length ? parsed.items : [emptyItem()],
          selectedClientId: parsed.selectedClientId ?? '',
          packagingProductId: parsed.packagingProductId ?? '',
          packagingQuantity: parsed.packagingQuantity ?? 0,
          savedAt: parsed.savedAt,
          source: sessionRaw ? 'session' : 'local',
          continuationOrderId: parsed.continuationOrderId || undefined,
          continuationOrderVersion: Number(parsed.continuationOrderVersion) || undefined,
        });
      }
    } catch { /* ignore corrupted draft */ }
  }, [draftKey, isEdit, user?.id]);

  // Auto-save em localStorage a cada 5s enquanto user mexe no form
  // (sessionStorage continua sendo usado pelo fluxo de saída pra /estoque).
  useEffect(() => {
    // Não autossalva enquanto pendingDraft está aberto, nem quando a tela veio de
    // uma cópia com rascunho anterior guardado (ver preserveExistingDraftRef), nem
    // sem usuário resolvido (a chave é por conta — gravaria em 'anonymous').
    if (isEdit || pendingDraft || !user?.id || preserveExistingDraftRef.current) return;
    const hasContent =
      (form.client_name?.trim() || '').length > 0 ||
      items.some((it) => it.reference_id || (it.quantity ?? 0) > 0);
    if (!hasContent) return;
    const handle = setTimeout(() => {
      try {
        localStorage.setItem(
          draftKey,
          JSON.stringify({
            ownerId: user.id,
            form,
            items,
            selectedClientId,
            packagingProductId,
            packagingQuantity,
            continuationOrderId: createdOrderContinuationRef.current?.id,
            continuationOrderVersion: createdOrderContinuationRef.current?.orderVersion,
            savedAt: Date.now(),
          }),
        );
      } catch { /* ignore quota errors */ }
    }, 5_000);
    return () => clearTimeout(handle);
  }, [draftKey, form, items, selectedClientId, packagingProductId, packagingQuantity, isEdit, pendingDraft, user?.id]);

  const restoreDraft = () => {
    if (!pendingDraft) return;
    preserveExistingDraftRef.current = false;
    setForm(pendingDraft.form);
    setItems(pendingDraft.items.map(withSaleOrderItemClientKey));
    setSelectedClientId(pendingDraft.selectedClientId);
    setPackagingProductId(pendingDraft.packagingProductId);
    setPackagingQuantity(pendingDraft.packagingQuantity);
    if (pendingDraft.continuationOrderId && pendingDraft.continuationOrderVersion) {
      createdOrderContinuationRef.current = {
        id: pendingDraft.continuationOrderId,
        orderVersion: pendingDraft.continuationOrderVersion,
      };
      loadedOrderVersionRef.current = pendingDraft.continuationOrderVersion;
      clientRequestIdRef.current = null;
    }
    sessionStorage.removeItem(draftKey);
    localStorage.removeItem(draftKey);
    setPendingDraft(null);
    toast.success('Rascunho restaurado');
  };

  const discardDraft = () => {
    preserveExistingDraftRef.current = false;
    sessionStorage.removeItem(draftKey);
    localStorage.removeItem(draftKey);
    setPendingDraft(null);
    toast.success('Rascunho descartado');
  };

  // Dispensar (Esc/X/clique fora) ≠ Descartar: fechar o dialog só esconde o
  // aviso — o rascunho continua no storage pra próxima visita. Apagar de vez
  // é SÓ pelo botão "Descartar" explícito.
  const dismissDraftPrompt = () => {
    preserveExistingDraftRef.current = true;
    setPendingDraft(null);
    toast.info(
      'O rascunho anterior foi preservado e continuará disponível na próxima visita a "Novo Pedido". ' +
      'Esta sessão não será auto-salva; salve o pedido ao terminar.',
      { duration: 10000 },
    );
  };

  useEffect(() => {
    if (!referencesLoading && !isEdit) {
      setLoading(false);
    }
  }, [referencesLoading, isEdit]);
  const [checkingStock, setCheckingStock] = useState(false);
  const [checkingReadiness, setCheckingReadiness] = useState(false);
  const [orderLoaded, setOrderLoaded] = useState(false);
  // Snapshot do PV em paralelo com as fichas: não espera `referencesLoading`.
  const pendingSnapshotRef = useRef<SaleOrderEditorSnapshot | null>(null);
  const [snapshotFetched, setSnapshotFetched] = useState(false);

  // Bug histórico: navegar de /sales/edit/A pra /sales/edit/B (via GlobalSearch)
  // não desmontava o componente — `id` mudava no useParams mas o useEffect que
  // carrega o pedido tinha guarda `if (orderLoaded) return`. Resultado: tela
  // continuava mostrando PV A com URL nova. Fix: resetar orderLoaded e o form
  // quando id muda, forçando o reload do useEffect de carregamento.
  useEffect(() => {
    if (!id) return; // criar novo: nada a fazer
    // Reseta só se o componente JÁ tinha carregado um pedido antes (orderLoaded)
    // pra evitar mexer no mount inicial.
    if (orderLoaded) {
      setOrderLoaded(false);
      setLoadError(null);
      setForm(emptyForm);
      setItems([emptyItem()]);
      editorBaselineReadyRef.current = false;
      originalItemsSigRef.current = null;
      originalProductionSigRef.current = null;
      originalDeadlineRef.current = null;
      originalItemReferenceByIdRef.current.clear();
      originalStrapSourcingRef.current.clear();
      setStrapOverrideTarget(null);
      setSelectedClientId('');
      setPackagingProductId('');
      setPackagingQuantity(0);
      pendingSnapshotRef.current = null;
      setSnapshotFetched(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const [soleResult, setSoleResult] = useState<SoleAvailabilityResult | null>(null);
  const [soleDialogOpen, setSoleDialogOpen] = useState(false);
  const [materialResult, setMaterialResult] = useState<MaterialAvailabilityResult | null>(null);
  const [materialDialogOpen, setMaterialDialogOpen] = useState(false);

  // Bug fix (2026-06-02): só re-checar estoque/solado (prévia de compra) quando
  // os itens que afetam COMPRA mudarem. Assinatura dos itens do
  // pedido carregado em edição, comparada no submit. Sem isto, qualquer edição
  // (data, obs, cliente) reabria a prévia porque a falta de estoque persiste.
  // Alterações não salvas derivam da revisão completa do estado persistível.
  // Isso cobre Selects Radix e mudanças programáticas legítimas que não emitem
  // input/change. Na edição, a baseline só fica pronta depois de cabeçalho e
  // itens carregarem juntos; portanto hidratação parcial nunca marca o PV sujo.
  const [hasUnsavedEdits, setHasUnsavedEdits] = useState(false);
  const editorBaselineRevisionRef = useRef(buildSaleOrderEditorRevision({
    form: emptyForm,
    items: [emptyItem()],
    selectedClientId: '',
    packagingProductId: '',
    packagingQuantity: 0,
  }));
  const editorBaselineReadyRef = useRef(!isEdit);
  const currentEditorRevision = useMemo(() => buildSaleOrderEditorRevision({
    form,
    items,
    selectedClientId,
    packagingProductId,
    packagingQuantity,
  }), [form, items, selectedClientId, packagingProductId, packagingQuantity]);
  // Atualizado durante o render (não num effect) para que o callback assíncrono
  // da mutation sempre enxergue a revisão mais recente, inclusive se a resposta
  // chegar antes de effects pendentes rodarem.
  const latestEditorRevisionRef = useRef(currentEditorRevision);
  latestEditorRevisionRef.current = currentEditorRevision;
  const postSaveDivergedRef = useRef(false);
  useEffect(() => {
    if (!editorBaselineReadyRef.current) return;
    if (postSaveDivergedRef.current) {
      setHasUnsavedEdits(true);
      return;
    }
    setHasUnsavedEdits(currentEditorRevision !== editorBaselineRevisionRef.current);
  }, [currentEditorRevision]);
  const [pendingExit, setPendingExit] = useState<null | (() => void)>(null);
  // O mesmo diálogo serve pra Voltar/Cancelar e pra cópia, mas o texto genérico
  // ("descarta o que foi digitado") seria meia-verdade no fluxo de cópia: os
  // valores digitados VÃO junto na cópia; quem se perde é só o pedido original.
  const [pendingExitIsCopy, setPendingExitIsCopy] = useState(false);

  // Sair da tela mata o "Desfazer" pendente: ele restauraria itens de um
  // formulário que não está mais montado — botão morto. O toast não expira
  // sozinho (fica até fechar), então sem isto ele sobreviveria à navegação.
  useEffect(() => () => { toast.dismiss(PV_ITEM_DELETE_TOAST_ID); }, []);

  // Guarda de F5 / fechar aba / sair do site. Só o nativo do browser funciona
  // aqui; diálogo próprio não é permitido neste evento.
  useEffect(() => {
    if (!hasUnsavedEdits) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedEdits]);

  /** Envolve uma saída de tela: sem edição pendente sai direto; com edição, pergunta. */
  const guardExit = (go: () => void, opts?: { isCopy?: boolean }) => () => {
    if (!hasUnsavedEdits) { go(); return; }
    setPendingExitIsCopy(!!opts?.isCopy);
    setPendingExit(() => go);
  };

  const originalItemsSigRef = useRef<string | null>(null);
  const originalProductionSigRef = useRef<string | null>(null);
  const originalDeadlineRef = useRef<string | null>(null);
  const loadedBillingRef = useRef<string | null>(null);
  const originalItemReferenceByIdRef = useRef(new Map<string, string>());
  // pv_mover_item_20270101075100: chave por item para saber o que de fato mudou
  // (só a OP do item mexido pede cancelamento; só item novo/alterado checa estoque).
  const originalItemProdKeyByIdRef = useRef<Map<string, string> | null>(null);
  const originalItemStockKeyByIdRef = useRef<Map<string, string> | null>(null);
  const originalHeaderProdSigRef = useRef<string | null>(null);
  // pv_embalagem_sem_cancelar_op_20270102011000: modo/agrupamento carregados.
  const originalPackagingRef = useRef<{ mode: SaleOrderFormData['packaging_mode']; grouping: SaleOrderFormData['box_grouping'] } | null>(null);
  const [packagingChangeConfirm, setPackagingChangeConfirm] = useState<null | {
    preview: PackagingChangePreview | null;
    error: string | null;
    fromMode: string | null;
    toMode: string;
    items: SaleOrderItemFormData[];
    statusOverride?: string;
  }>(null);
  const originalItemsSnapshotRef = useRef<SaleOrderItemFormData[] | null>(null);
  // Versão observada junto do cabeçalho+itens. O save envia exatamente esta
  // revisão ao command boundary; reler a versão só no clique esconderia uma
  // edição concorrente feita em outra aba entre a carga e o submit.
  const loadedOrderVersionRef = useRef<number | null>(null);
  const updateCommandIntentRef = useRef<{ revision: string; id: string } | null>(null);
  useEffect(() => {
    if (isEdit && originalItemsSigRef.current === null && items.some(i => i.reference_id)) {
      originalItemsSigRef.current = buildItemsPurchaseSignature(items, form.packaging_mode);
      originalProductionSigRef.current = buildSaleOrderProductionSignature({
        items,
        packagingMode: form.packaging_mode,
        boxGrouping: form.box_grouping,
        packagingProductId,
        packagingQuantity,
        outsourceToContractorId: form.outsource_to_contractor_id,
        outsourceToSector: form.outsource_to_sector,
      });
      originalDeadlineRef.current = form.delivery_deadline || '';
    }
  }, [isEdit, items, form.packaging_mode]);
  const [capacityResult, setCapacityResult] = useState<CapacityCheckResult | null>(null);
  const [capacityDialogOpen, setCapacityDialogOpen] = useState(false);
  const [minBillingDialogOpen, setMinBillingDialogOpen] = useState(false);
  const [minBillingSuggestion, setMinBillingSuggestion] = useState<MinBillingResult | null>(null);
  const [computingMinBilling, setComputingMinBilling] = useState(false);
  // Estado (c) das travas de venda: a checagem NÃO rodou (banco fora, rede caída,
  // RPC com erro). Não é "checou e passou" nem "checou e reprovou" — e até
  // 2026-08-05 se comportava como o primeiro: o erro ia pro console (ou era
  // descartado no Promise.allSettled) e o PV salvava como se estivesse tudo em
  // ordem, ou seja, indisponibilidade do banco virava "pode vender".
  // Fail-closed cego também não serve (venda é o fluxo que paga a empresa), então
  // o meio-termo é este: a UI DIZ o que não conseguiu verificar e o usuário
  // confirma explicitamente. `resume` é o ponto exato onde o fluxo continua.
  // (Limite de crédito saiu deste fluxo — decisão do dono: setor não usado.)
  const [unverifiedConfirm, setUnverifiedConfirm] = useState<null | {
    what: string;
    consequence: string;
    detail?: string;
    resume: () => void;
  }>(null);
  const [billingOverrideConfirm, setBillingOverrideConfirm] = useState<null | {
    newISO: string;
    minDateISO: string;
  }>(null);
  const [billingOverrideReason, setBillingOverrideReason] = useState('');
  // Atalho "Gerar OS por Pedido" no edit — assistente manual (não pós-create).
  const queryClient = useQueryClient();
  // Live min billing date for the persistent red badge in the form panel.
  // Edit mode → server compute_min_billing_date(id). New mode → frontend
  // computeMinBillingForNewOrder over current items. Recomputed with debounce.
  const [liveMinBillingISO, setLiveMinBillingISO] = useState<string | null>(null);
  const [computingLive, setComputingLive] = useState(false);

  // Always-current form ref so setTimeout callbacks don't capture stale closures
  const formLatestRef = useRef(form);
  useEffect(() => { formLatestRef.current = form; }, [form]);

  // Auto-deriva delivery_deadline a partir de delivery_month + delivery_week.
  // Antes o usuário tinha QUE preencher os 2 (mês+semana + data) — sem sentido
  // já que a data é determinística (segunda da semana N do mês). Agora só o
  // par mês+semana é editável; a data é resultado.
  useEffect(() => {
    if (!form.delivery_month || !form.delivery_week) return;
    const derived = monthWeekToISODate(form.delivery_month, form.delivery_week);
    if (derived && derived !== form.delivery_deadline) {
      setForm(f => ({ ...f, delivery_deadline: derived }));
    }
  }, [form.delivery_month, form.delivery_week]);

  // Min-billing dialog re-entry: handleMinBillingConfirm/Manual chamam
  // submitInternal({ skipMinBillingCheck: true }) pra evitar reabrir o dialog
  // que o usuário acabou de confirmar. Substitui o antigo skipMinBillingCheckRef
  // (useRef + setTimeout) por passagem explícita de parâmetro — mais previsível
  // em duplo-click / re-render.

  // Min-billing badge: no open de edit lê o CACHE (barato); o motor live só
  // roda depois que o usuário altera itens/quantidade (assinatura ≠ baseline).
  useEffect(() => {
    const productionItems = filterProductionSaleOrderItems(items)
      .filter(i => i.reference_id && i.quantity > 0);
    if (productionItems.length === 0) {
      setLiveMinBillingISO(null);
      return;
    }
    let cancelled = false;
    const timeout = setTimeout(async () => {
      setComputingLive(true);
      try {
        if (isEdit && id) {
          const currentSig = buildItemsPurchaseSignature(items, form.packaging_mode);
          const useCache = originalItemsSigRef.current !== null
            && currentSig === originalItemsSigRef.current;
          const iso = useCache
            ? await fetchMinBillingDateCached(id)
            : await fetchMinBillingDate(id);
          if (!cancelled) setLiveMinBillingISO(iso);
        } else {
          const capInputs = productionItems.map((it) => {
            const ref = canonicalReferences.find((r: any) => r.id === it.reference_id);
            const refLabel = ref ? `${(ref as any).code || ''} - ${(ref as any).name || ''}`.trim() : it.reference_id.substring(0, 8);
            return { reference_id: it.reference_id, reference_label: refLabel, quantity: it.quantity };
          });
          const suggestion = await computeMinBillingForNewOrder(capInputs);
          if (!cancelled) setLiveMinBillingISO(suggestion?.minDateISO || null);
        }
      } catch {
        if (!cancelled) setLiveMinBillingISO(null);
      } finally {
        if (!cancelled) setComputingLive(false);
      }
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [items, isEdit, id, canonicalReferences, form.packaging_mode]);

  // ⚠ PERF: esta função desce como prop até SaleOrderItemForm, que é `memo()`.
  // Se ela mudar de identidade a cada render, o memo vira no-op e TODOS os itens do
  // PV re-renderizam a cada tecla. Não dá pra só envolver em useCallback com as 5
  // dependências (uma delas é `items`, que muda a cada digitação) — então o estado
  // vai num ref lido só na hora do clique, e a função fica estável de verdade.
  const draftStateRef = useRef({ form, items, selectedClientId, packagingProductId, packagingQuantity });
  draftStateRef.current = { form, items, selectedClientId, packagingProductId, packagingQuantity };

  const handleSaveStateAndNavigate = useCallback(() => {
    sessionStorage.setItem(
      draftKey,
      JSON.stringify({
        ownerId: user?.id,
        ...draftStateRef.current,
        continuationOrderId: createdOrderContinuationRef.current?.id,
        continuationOrderVersion: createdOrderContinuationRef.current?.orderVersion,
        savedAt: Date.now(),
      }),
    );
    navigate('/estoque?returnTo=sale-order');
  }, [draftKey, navigate, user?.id]);

  // Snapshot do PV em paralelo com as fichas: não espera `referencesLoading`.
  // Aplica o map canônico só quando as fichas chegam (ou já estão em cache).
  useEffect(() => {
    if (!id || orderLoaded || referencesFailed || snapshotFetched) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const snapshotClient = supabase as unknown as SaleOrderEditorSnapshotRpcClient;
        const { data: snapshotData, error: snapshotError } = await snapshotClient.rpc(
          'get_sale_order_editor_snapshot',
          { p_sale_order_id: id },
        );
        if (cancelled) return;
        if (snapshotError) throw new Error(`Pedido: ${snapshotError.message}`);
        if (!snapshotData?.order) throw new Error('Pedido não encontrado.');
        pendingSnapshotRef.current = snapshotData;
        setSnapshotFetched(true);
      } catch (error: unknown) {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : String(error);
        setLoadError(message);
        setLoading(false);
        setOrderLoaded(false);
        editorBaselineReadyRef.current = false;
        pendingSnapshotRef.current = null;
        setSnapshotFetched(false);
      }
    })();
    return () => { cancelled = true; };
  }, [id, orderLoaded, referencesFailed, snapshotFetched, loadAttempt]);

  // Load existing order for edit. Cabeçalho e itens formam uma única revisão:
  // qualquer erro deixa a tela fechada, sem formulário parcialmente hidratado.
  useEffect(() => {
    if (!id || orderLoaded || referencesLoading || referencesFailed || !snapshotFetched) return;
    const snapshotData = pendingSnapshotRef.current;
    if (!snapshotData?.order) return;

    const order = snapshotData.order;
    const persistedItems = Array.isArray(snapshotData.items) ? snapshotData.items : [];
    try {
      const rep = representatives.find(r => r.name === order.representative);
      const nextForm: SaleOrderFormData = mapLoadedSaleOrderForm(order, representatives);
      const nextPackagingProductId = order.packaging_product_id || '';
      const nextPackagingQuantity = Number(order.packaging_quantity) || 0;
      const nextClientId = String(order.client_id || '');
      let nextItems: SaleOrderItemFormData[] = [emptyItem()];
      if (persistedItems.length > 0) {
        const mapped = persistedItems.map(i => mapLoadedSaleOrderItem(i, canonicalReferenceIdMap));
        // Sort items so that the same reference (and color) always appears together in editing
        const refLabel = (refId: string) => {
          const ref = (references as any[]).find(r => r.id === refId);
          return (ref?.code || ref?.name || refId || '').toString();
        };
        mapped.sort((a, b) => {
          const cmp = refLabel(a.reference_id).localeCompare(refLabel(b.reference_id), 'pt-BR', { numeric: true, sensitivity: 'base' });
          if (cmp !== 0) return cmp;
          return (a.color || '').localeCompare(b.color || '', 'pt-BR', { sensitivity: 'base' });
        });
        originalStrapSourcingRef.current = new Map(mapped.flatMap((item) => {
          if (!item.id) return [];
          return [[item.id, {
            revision: Number(item.strap_sourcing_revision) || 0,
            lines: buildExtraItemColumns(item).strap_sourcing as NonNullable<SaleOrderItemFormData['strap_sourcing']>,
          }]];
        }));
        nextItems = mapped;
      }
      originalItemsSigRef.current = buildItemsPurchaseSignature(nextItems, nextForm.packaging_mode);
      originalProductionSigRef.current = buildSaleOrderProductionSignature({
        items: nextItems,
        packagingMode: nextForm.packaging_mode,
        boxGrouping: nextForm.box_grouping,
        packagingProductId: nextPackagingProductId,
        packagingQuantity: nextPackagingQuantity,
        outsourceToContractorId: nextForm.outsource_to_contractor_id,
        outsourceToSector: nextForm.outsource_to_sector,
      });
      originalDeadlineRef.current = nextForm.delivery_deadline || '';
      loadedBillingRef.current = JSON.stringify({
        delivery_month: nextForm.delivery_month || null,
        delivery_week: nextForm.delivery_week || null,
        delivery_deadline: nextForm.delivery_deadline || null,
        manual_billing_override: Boolean(nextForm.manual_billing_override),
        original_min_billing_date: nextForm.original_min_billing_date || null,
        manual_override_reason: nextForm.manual_override_reason || null,
      });
      originalItemReferenceByIdRef.current = new Map(nextItems.flatMap((item) =>
        item.id ? [[item.id, item.reference_id] as const] : []));
      originalItemProdKeyByIdRef.current = new Map(filterProductionSaleOrderItems(nextItems).flatMap((item) =>
        item.id ? [[item.id, buildItemProductionKey(item)] as const] : []));
      originalItemStockKeyByIdRef.current = new Map(filterProductionSaleOrderItems(nextItems).flatMap((item) =>
        item.id ? [[item.id, buildItemStockKey(item)] as const] : []));
      originalHeaderProdSigRef.current = buildSaleOrderProductionSignature({
        items: [],
        packagingMode: nextForm.packaging_mode,
        boxGrouping: nextForm.box_grouping,
        packagingProductId: nextPackagingProductId,
        packagingQuantity: nextPackagingQuantity,
        outsourceToContractorId: nextForm.outsource_to_contractor_id,
        outsourceToSector: nextForm.outsource_to_sector,
      });
      originalItemsSnapshotRef.current = nextItems;
      originalPackagingRef.current = { mode: nextForm.packaging_mode, grouping: nextForm.box_grouping };
      editorBaselineRevisionRef.current = buildSaleOrderEditorRevision({
        form: nextForm,
        items: nextItems,
        selectedClientId: nextClientId,
        packagingProductId: nextPackagingProductId,
        packagingQuantity: nextPackagingQuantity,
      });
      editorBaselineReadyRef.current = true;
      loadedOrderVersionRef.current = Number(
        (order as unknown as { order_version?: number | null }).order_version,
      ) || 1;
      setForm(nextForm);
      setItems(nextItems);
      setPackagingProductId(nextPackagingProductId);
      setPackagingQuantity(nextPackagingQuantity);
      setSelectedClientId(nextClientId);
      setHasUnsavedEdits(false);
      setOrderLoaded(true);
      setLoading(false);
      pendingSnapshotRef.current = null;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      setLoadError(message);
      setLoading(false);
      setOrderLoaded(false);
      editorBaselineReadyRef.current = false;
      pendingSnapshotRef.current = null;
      setSnapshotFetched(false);
    }
  }, [id, orderLoaded, referencesLoading, referencesFailed, snapshotFetched, canonicalReferenceIdMap, references, representatives, loadAttempt]);

  // Update representative match when reps load after order
  useEffect(() => {
    if (!orderLoaded || !id) return;
    if (form.representative) return; // already matched
    (async () => {
      const { data: order } = await supabase.from('sale_orders').select('representative, representative_id').eq('id', id).single();
      if (!order) return;
      const rep = representatives.find(r => r.name === order.representative);
      if (rep) setForm(f => ({ ...f, representative: rep.id }));
    })();
  }, [representatives.length, orderLoaded]);

  const handleClientSelect = (clientId: string) => {
    setSelectedClientId(clientId);
    const client = clients.find(c => c.id === clientId);
    if (client) {
      // client_id grava o FK pra clients — antes só os campos texto eram
      // salvos, deixando a coluna client_id null e quebrando JOINs.
      setForm(f => ({
        ...f,
        client_id: client.id,
        client_name: client.razao_social,
        client_cnpj: client.cnpj || '',
        client_contact: client.contato || '',
      }));
    }
  };

  /**
   * "Copiar p/ novo PV" (barra de lote da edição): valida a seleção, resolve
   * variantes de material ativas e monta o seed via buildCopySeedPayload (que
   * documenta o que viaja e o que fica). O novo PV nasce Rascunho e passa por
   * TODO o fluxo normal de criação (crédito, semana mínima, estoque, tira sem
   * cor) — por isso a cópia semeia o formulário em vez de criar o PV direto no
   * banco.
   */
  const buildCopySeed = async (indices: number[]): Promise<SaleOrderCopySeed | null> => {
    const selected = indices.map(i => items[i]).filter(Boolean);
    const seedItems = selected.filter(it => it.reference_id);
    if (seedItems.length === 0) {
      toast.error('Selecione ao menos um item com referência preenchida pra copiar.');
      return null;
    }
    if (seedItems.length < selected.length) {
      toast.warning(`${selected.length - seedItems.length} item(ns) sem referência foram ignorados na cópia.`);
    }

    // Mesma guarda do "Duplicar por Grupo": variante de material pode ter sido
    // inativada desde a criação do pedido — copiar o id obsoleto bloquearia a
    // emissão da NF-e do novo PV (emit-nfe devolve 400 pra variante inativa).
    const variantIds = [...new Set(seedItems.map(i => i.material_variant_id).filter(Boolean))] as string[];
    let activeVariantIds = new Set<string>();
    if (variantIds.length > 0) {
      const { data: activeVariants } = await (supabase as any)
        .from('reference_material_variants')
        .select('id')
        .in('id', variantIds)
        .eq('active', true);
      activeVariantIds = new Set((activeVariants || []).map((v: any) => v.id));
      const staleCount = variantIds.filter(vid => !activeVariantIds.has(vid)).length;
      if (staleCount > 0) {
        toast.warning(`${staleCount} variação(ões) de material inativa(s) — o campo será limpo nos itens copiados.`);
      }
    }

    // Tiras: mesma função do "Duplicar para lojas" (specs/tiras-redesenho.md,
    // R-Cópia). A ficha atual manda; cor/material/origem só atravessam quando
    // é a mesma tira. O que não atravessa fica em branco pra escolher no PV novo.
    let strapCopiedItems = seedItems;
    try {
      const strapContext = await loadStrapCopyContext(seedItems);
      const strapPending: string[] = [];
      strapCopiedItems = seedItems.map((item) => {
        const refCode = strapContext.sheetCodeFor(item.reference_id) || '';
        const itemLabel = [refCode, item.color].filter(Boolean).join(' / ') || 'Item';
        const copied = copyItemStraps(item, strapContext, itemLabel);
        strapPending.push(...copied.pending);
        return { ...item, strap_colors: copied.lines as SaleOrderItemFormData['strap_colors'] };
      });
      if (strapPending.length > 0) {
        toast.warning('Algumas tiras precisam de escolha no PV novo', {
          description: strapPending.join(' · '),
          duration: 15000,
        });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao preparar as tiras');
      return null;
    }

    // Empresa emitente: só copiamos se ainda estiver ativa (ver doc de
    // buildCopySeedPayload — desativada some do seletor e o PV nasceria com o
    // CNPJ errado na NF-e sem nada aparecer na tela).
    const copiedCompanyId = (formLatestRef.current as any).company_id as string | null | undefined;
    let companyIsActive = true;
    if (copiedCompanyId) {
      const { data: company } = await supabase
        .from('companies')
        .select('id')
        .eq('id', copiedCompanyId)
        .eq('active', true)
        .maybeSingle();
      companyIsActive = !!company;
      if (!companyIsActive) {
        toast.warning('Empresa emitente do pedido original está inativa — o novo PV usará a empresa primária.');
      }
    }

    // Número do PV de origem pro toast do seed (form.order_number não é
    // populado na carga da edição — buscar é 1 select barato em ação de clique).
    let sourceOrderNumber: string | null = null;
    if (id) {
      const { data: src } = await supabase
        .from('sale_orders')
        .select('order_number')
        .eq('id', id)
        .maybeSingle();
      sourceOrderNumber = (src as any)?.order_number || null;
    }

    return buildCopySeedPayload({
      seedItems: strapCopiedItems,
      form: formLatestRef.current,
      selectedClientId,
      sourceOrderNumber,
      activeVariantIds,
      companyIsActive,
    });
  };

  /**
   * "Excluir selecionados" da barra de lote (só na edição). Tira os itens da
   * lista e oferece Desfazer num toast que fica ATÉ o usuário fechar.
   *
   * A exclusão é local: o banco só perde a linha quando o PV é salvo — aí
   * `update_sale_order_atomic` apaga o que sumiu do payload. Por isso não há
   * diálogo aqui (decisão do dono); o Desfazer é a rede.
   *
   * ⚠ O toast tem id FIXO de propósito: uma segunda exclusão SUBSTITUI o Desfazer
   * anterior, então só a última é desfazível (decisão do dono). Sem id fixo eles
   * empilhariam e, como não expiram sozinhos, entulhariam a tela no celular.
   */
  const handleDeleteSelectedItems = (indices: number[]) => {
    const { remaining, removed } = removeItemsAtIndices(items, indices);
    if (removed.length === 0) return;
    setItems(remaining);

    const n = removed.length;
    toast.warning(
      `${n} ${n === 1 ? 'referência removida' : 'referências removidas'} — salve o pedido para aplicar.`,
      {
        id: PV_ITEM_DELETE_TOAST_ID,
        duration: Infinity,
        action: {
          label: 'Desfazer',
          onClick: () => {
            // Devolve às posições originais. `restoreItemsAt` limita o índice ao
            // tamanho atual: como o toast não expira, a lista pode ter encolhido
            // desde a exclusão.
            setItems(prev => restoreItemsAt(prev, removed));
            toast.dismiss(PV_ITEM_DELETE_TOAST_ID);
            // Não desarma `hasUnsavedEdits`: pode haver outras edições na tela.
          },
        },
      },
    );
  };

  const handleCopyItemsToNewOrder = async (indices: number[]) => {
    const seed = await buildCopySeed(indices);
    if (!seed) return;
    // O seed só toca o storage DENTRO do go(): se o usuário cancelar o diálogo
    // de "sair sem salvar", nada fica pendurado pra uma visita futura a
    // /sales/new consumir por engano.
    guardExit(() => {
      try {
        sessionStorage.setItem(SALE_ORDER_COPY_SEED_KEY, JSON.stringify(seed));
      } catch {
        toast.error('Não foi possível preparar a cópia (armazenamento do navegador indisponível).');
        return;
      }
      navigate('/sales/new');
    }, { isCopy: true })();
  };

  /**
   * #3 Guardrail de margem (pós-save, NÃO bloqueia). Decisão do usuário (2026-06-01):
   * avisar pós-save + piso = prejuízo (<0%). Custeia o pedido recém-salvo via
   * calculate_order_cost e:
   *  - margem < 0 → toast de erro (vende abaixo do custo) — o caso acionável;
   *  - margem ≥ 0 mas custo PARCIAL → toast.info (margem otimista) — porque hoje
   *    o MOD (cronoanálise/bom_operations) e larguras de ficha podem faltar,
   *    subestimando o custo e inflando a margem. persist=true também popula
   *    order_costs (usado no Relatório Gerencial). Falha no custeio é silenciosa
   *    (o pedido já foi salvo); roda async sem travar a navegação.
   */
  const isCostPartial = (c: OrderCostResult): boolean => {
    const noLabor = !c.labor_cost || c.labor_cost <= 0; // MOD ausente (sem cronoanálise)
    const scan = (r?: OrderCostResult) => (r?.breakdown?.materials || []).some(m =>
      !!m.conversion_warning || m.resolution_warning === 'color_mismatch');
    const hasBlockingWarning = (r?: OrderCostResult) => (r?.warnings || []).some(w =>
      w.startsWith('material_color_not_registered:'));
    const details = [c, ...(c.items || [])];
    const materialIncomplete = details.some(scan) || details.some(hasBlockingWarning);
    return noLabor || materialIncomplete;
  };

  const checkMarginAfterSave = async (orderId?: string) => {
    if (!orderId) return;
    try {
      const cost = await calculateOrderCost(orderId, undefined, true);
      const partial = isCostPartial(cost);
      const fmt = (v: number) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
      if (Number(cost.margin) < 0) {
        toast.error(
          `Margem NEGATIVA neste PV: ${Number(cost.margin_pct).toFixed(1)}% ` +
          `(receita ${fmt(cost.revenue)} − custo ${fmt(cost.total_cost)})` +
          (partial ? ' · custo parcial (MOD/largura faltando — margem ainda otimista)' : ''),
          { duration: 12000 },
        );
      } else if (partial && Number(cost.total_cost) > 0) {
        toast.info(
          `Margem estimada ${Number(cost.margin_pct).toFixed(1)}% — custo parcial ` +
          `(MOD/largura faltando), pode estar otimista.`,
          { duration: 7000 },
        );
      } else if (Number(cost.total_cost) > 0) {
        // #4 guardrail: margem ≥ 0 e custo COMPLETO, mas abaixo do PISO da ficha
        // (technical_sheets.safety_margin_pct; a ficha tem id === reference_id do
        // item). Avisa (não bloqueia) — antes só alertava prejuízo (<0%).
        const refIds = items.map(i => i.reference_id).filter((x): x is string => !!x);
        if (refIds.length > 0) {
          const { data: sheets } = await supabase
            .from('technical_sheets')
            .select('safety_margin_pct')
            .in('id', refIds);
          const floors = (sheets || [])
            .map(s => Number((s as { safety_margin_pct: number | null }).safety_margin_pct) || 0)
            .filter(v => v > 0);
          const floor = floors.length ? Math.min(...floors) : 0;
          if (floor > 0 && Number(cost.margin_pct) < floor) {
            toast.warning(
              `Margem ${Number(cost.margin_pct).toFixed(1)}% abaixo do piso da ficha (${floor.toFixed(0)}%).`,
              { duration: 8000 },
            );
          }
        }
      }
    } catch {
      /* custeio falhou — não atrapalha o salvamento, que já foi persistido */
    }
  };

  /**
   * Executa de fato a mutação (sem pre-checks de OPs). Separado de doSubmit
   * pra permitir re-disparo após confirmação do CancelOpsAndEditDialog.
   */
  const dispatchMutation = (
    statusOverride?: string,
    cancelOpIds: string[] = [],
    headerOnlyItems: SaleOrderItemFormData[] | null = null,
  ) => {
    // Snapshot coerente do editor: callbacks de rede podem nascer em um render
    // anterior, mas nunca devem reenviar itens/embalagem antigos.
    const editorSnapshot = draftStateRef.current;
    const f = editorSnapshot.form;
    // pv_header_only_save_20270102: save só de cabeçalho reenvia os itens
    // exatamente como carregados (o servidor classifica neutro).
    const validItems = buildSaleOrderUpdateItems(
      headerOnlyItems ?? (isEdit
        ? pinUnchangedItemsToBaseline(originalItemsSnapshotRef.current, editorSnapshot.items)
        : editorSnapshot.items),
      normalizeItemReference,
    );
    const productionItems = filterProductionSaleOrderItems(validItems);
    const total = validItems.reduce((s, i) => s + i.unit_price * i.quantity, 0);
    const rep = representatives.find(r => r.id === f.representative);
    const commission_value = rep ? total * (rep.commission_pct ?? 0) / 100 : 0;
    const orderData = { ...f, representative: rep?.name || f.representative };
    if (statusOverride) orderData.status = statusOverride;
    const resolvedClientId = f.client_id || editorSnapshot.selectedClientId || null;
    // Snapshot exato associado à mutation. A revisão pode continuar mudando na
    // tela enquanto a rede responde; o sucesso só limpa/navega se ainda for esta.
    const submittedRevision = buildSaleOrderEditorRevision(editorSnapshot);
    // Pedido avulso não passa por política/tabela/limite de um cadastro de
    // cliente. Decisão 11.d: pode ser persistido somente como Rascunho.
    if (!resolvedClientId) orderData.status = 'Rascunho';

    // A origem das tiras já foi escolhida por linha no formulário. Ao salvar,
    // trigger + fila canônicos fazem netting, lote e compra; não existe segundo
    // escritor de OC/OS no cliente.
    const handlePostSave = async (pvId: string | undefined, persistedVersion?: number) => {
      if (editorChangedDuringSave(submittedRevision, latestEditorRevisionRef.current)) {
        if (!isEdit && pvId) {
          const orderVersion = Number(persistedVersion) || 1;
          createdOrderContinuationRef.current = { id: pvId, orderVersion };
          loadedOrderVersionRef.current = orderVersion;
          // CREATE já confirmado: repetir a chave só reproduziria o recibo;
          // trocar a chave criaria um segundo PV. Daqui em diante é UPDATE.
          clientRequestIdRef.current = null;
        }
        postSaveDivergedRef.current = true;
        setHasUnsavedEdits(true);
        toast.warning('A versão enviada foi salva, mas há alterações locais ainda não salvas.', {
          description: pvId && !isEdit
            ? 'Revise os campos e clique em Salvar novamente. A próxima gravação atualizará o mesmo PV, sem duplicá-lo.'
            : 'Revise os campos e clique em Salvar novamente. Esta tela não será fechada.',
          duration: 10000,
        });
        return;
      }

      // Salvou: desarma a guarda. Sem isto o beforeunload continuaria disparando
      // depois do save — o usuário levaria um aviso de "alterações não salvas" logo
      // depois de o toast dizer que salvou.
      postSaveDivergedRef.current = false;
      createdOrderContinuationRef.current = null;
      editorBaselineRevisionRef.current = submittedRevision;
      editorBaselineReadyRef.current = true;
      setHasUnsavedEdits(false);
      if (!isEdit) clientRequestIdRef.current = null;
      if (!isEdit && !preserveExistingDraftRef.current) clearSaleOrderDraft(user?.id);
      // Salvou: a exclusão já foi aplicada no banco. Um "Desfazer" ainda aberto
      // restauraria os itens só na tela e daria a falsa impressão de que voltaram.
      toast.dismiss(PV_ITEM_DELETE_TOAST_ID);
      void checkMarginAfterSave(pvId);
      if (!pvId) { navigate('/sales'); return; }
      if (productionItems.some((item) => Array.isArray(item.strap_colors) && item.strap_colors.length > 0)) {
        toast.info('Demanda de tiras enviada ao processamento canônico. Acompanhe em Central de Tiras → Operação → Demandas.');
      }
      // Distribuição Prep. cabedal / OS de fábrica: só na APROVAÇÃO (lista de PVs),
      // não no create. Spec aprovacao-distribuicao-prep-cabedal.
      navigate('/sales');
    };

    const effectiveOrderId = resolveSaleOrderMutationTarget(id, createdOrderContinuationRef.current);
    if (effectiveOrderId) {
      if (updateCommandIntentRef.current?.revision !== submittedRevision) {
        updateCommandIntentRef.current = {
          revision: submittedRevision,
          id: crypto.randomUUID(),
        };
      }
      const expectedRemovedCount = countExpectedRemovedSaleOrderItems(
        [...originalItemReferenceByIdRef.current.keys()],
        validItems.map((item) => item.id),
      );
      updateOrder.mutate({
        id: effectiveOrderId,
        order: orderData,
        items: validItems,
        client_id: resolvedClientId,
        representative_id: f.representative || null,
        commission_value,
        packaging_product_id: editorSnapshot.packagingProductId || null,
        packaging_quantity: editorSnapshot.packagingQuantity,
        cancel_op_ids: cancelOpIds,
        expected_order_version: loadedOrderVersionRef.current,
        idempotency_key: updateCommandIntentRef.current.id,
        expected_removed_count: expectedRemovedCount,
        skipBillingPatch: loadedBillingRef.current !== null && loadedBillingRef.current === JSON.stringify({
          delivery_month: orderData.delivery_month || null,
          delivery_week: orderData.delivery_week || null,
          delivery_deadline: orderData.delivery_deadline || null,
          manual_billing_override: Boolean(orderData.manual_billing_override),
          original_min_billing_date: orderData.original_min_billing_date || null,
          manual_override_reason: orderData.manual_override_reason || null,
        }),
      } as any, {
        onSuccess: (updated: { receipt?: { order_version?: number } } | undefined) => {
          updateCommandIntentRef.current = null;
          const persistedVersion = Number(updated?.receipt?.order_version) || 0;
          if (persistedVersion > 0) loadedOrderVersionRef.current = persistedVersion;
          if (cancelOpIds.length > 0) {
            cancelOpsPreflightRunningRef.current = false;
            setCancelOpsPreflight({
              isRunning: false,
              error: null,
              hasVersionConflict: false,
            });
            setCancelOpsDialog({ open: false, ops: [] });
            toast.success(
              `${cancelOpIds.length} OP${cancelOpIds.length === 1 ? '' : 's'} cancelada${cancelOpIds.length === 1 ? '' : 's'} e edição salva atomicamente.`,
            );
          }
          handlePostSave(effectiveOrderId, persistedVersion);
        },
        onError: (error: unknown) => {
          // O servidor fechou este receipt como failed: manter a mesma chave
          // apenas repetiria a falha para sempre, mesmo após corrigir uma ficha
          // ou integração que não altera order_version. Erro de transporte sem
          // receipt preserva a chave para recuperar eventual commit ambíguo.
          if (error instanceof SaleOrderCommandExecutionError) {
            updateCommandIntentRef.current = null;
          }
          const message = formatUnknownSaleOrderUpdateError(error);
          const hasVersionConflict = isStaleSaleOrderVersionError(error);
          // Só fala em "remoção" quando o payload realmente ia apagar linhas.
          // Add/edit puro caía neste toast e parecia que a exclusão tinha falhado
          // (incidente PV-00198: Novo Item + soft-delete paralelo na lista).
          if (expectedRemovedCount > 0) {
            toast.warning('Remoção não aplicada — o servidor recusou o salvamento.', {
              id: PV_ITEM_DELETE_TOAST_ID,
              duration: 12000,
              description: message,
            });
          }
          if (cancelOpIds.length > 0) {
            cancelOpsPreflightRunningRef.current = false;
            setCancelOpsPreflight({
              isRunning: false,
              error: message,
              hasVersionConflict,
            });
          } else if (hasVersionConflict) {
            setVersionConflictError(message);
          }
          if (!isCommittedStrapSourcingError(error)) return;
          if (!isAdmin) {
            toast.error(
              'A origem já possui compromisso operacional. Somente o Administrador pode reconciliá-la; nenhum campo do PV foi salvo.',
              { duration: 9000 },
            );
            return;
          }
          const candidate = validItems
            .flatMap((item) => {
              if (!item.id) return [];
              const baseline = originalStrapSourcingRef.current.get(item.id);
              const lines = buildExtraItemColumns(item).strap_sourcing as NonNullable<SaleOrderItemFormData['strap_sourcing']>;
              if (!baseline || sameStrapSourcingSelection(baseline.lines, lines)) return [];
              const reference = canonicalReferences.find((entry) => entry.id === item.reference_id);
              const referenceLabel = reference
                ? `${reference.code || ''} ${reference.name || ''}`.trim() || item.reference_id
                : item.reference_id;
              return [{
                saleOrderItemId: item.id,
                expectedRevision: Number(item.strap_sourcing_revision ?? baseline.revision),
                referenceLabel,
                lines,
                detectionDiagnostic: strapSourcingErrorDetails(error),
              } satisfies StrapSourcingAdminOverrideTarget];
            })
            .sort((left, right) => left.saleOrderItemId.localeCompare(right.saleOrderItemId))[0];
          if (!candidate) {
            toast.error(
              'O servidor detectou uma origem comprometida, mas a linha alterada não pôde ser identificada com segurança. Recarregue o PV; nenhum override foi tentado.',
              { duration: 10000 },
            );
            return;
          }
          setStrapOverrideTarget(candidate);
        },
      });
    } else {
      const clientRequestId = clientRequestIdRef.current ?? crypto.randomUUID();
      clientRequestIdRef.current = clientRequestId;
      createOrder.mutate({
        order: orderData,
        items: validItems,
        client_id: resolvedClientId,
        representative_id: f.representative || null,
        commission_value,
        packaging_product_id: editorSnapshot.packagingProductId || null,
        packaging_quantity: editorSnapshot.packagingQuantity,
        client_request_id: clientRequestId,
      } as any, {
        onSuccess: (created: { id?: string; receipt?: { order_version?: number } } | undefined) => {
          handlePostSave(created?.id, Number(created?.receipt?.order_version) || 1);
        },
        onError: (error: unknown) => {
          // Mesma regra do UPDATE: recibo fechado como failed não criou PV, e
          // reusar a chave com o formulário corrigido só devolvia "Replay
          // idempotente divergente", escondendo o erro real. Erro de
          // transporte sem recibo mantém a chave (commit ambíguo).
          if (error instanceof SaleOrderCommandExecutionError) {
            clientRequestIdRef.current = null;
          }
        },
      });
    }
  };

  /** O que a edição mexe por item (pv_mover_item_20270101075100). */
  const computeEditDiff = (currentItems: SaleOrderItemFormData[], f: SaleOrderFormData) => {
    const prodItems = filterProductionSaleOrderItems(currentItems.filter((item) => item.reference_id));
    const diff = diffSaleOrderItems(originalItemProdKeyByIdRef.current || new Map(), prodItems);
    const headerSig = buildSaleOrderProductionSignature({
      items: [],
      packagingMode: f.packaging_mode,
      boxGrouping: f.box_grouping,
      packagingProductId,
      packagingQuantity,
      outsourceToContractorId: f.outsource_to_contractor_id,
      outsourceToSector: f.outsource_to_sector,
    });
    const headerChanged = originalHeaderProdSigRef.current !== null && originalHeaderProdSigRef.current !== headerSig;
    return { diff, headerChanged, prodItems };
  };

  /**
   * Antes de checar estoque: a edição tira ou recria cor em produção / com
   * prestador? Mostra qual OP/OS e os caminhos, em vez do erro de FK no fim.
   */
  // pv_header_only_save_20270102: NF, observações, cliente, transportadora e
  // datas não mexem em OP, reserva nem OS. Se nenhum item teve decisão de
  // produção alterada pelo usuário (campos derivados da tira recalculados na
  // tela não contam), devolve os itens carregados para salvar direto.
  const resolveHeaderOnlyEdit = (
    currentItems: SaleOrderItemFormData[],
    f: SaleOrderFormData,
  ): SaleOrderItemFormData[] | null => {
    if (!isEdit || !id || originalHeaderProdSigRef.current === null) return null;
    // Modo de embalagem / agrupamento não mexem em OP: só reconciliam o
    // material de embalagem no servidor (com prévia antes de salvar).
    const originalPackaging = originalPackagingRef.current;
    const headerSig = buildSaleOrderProductionSignature({
      items: [],
      packagingMode: originalPackaging ? originalPackaging.mode : f.packaging_mode,
      boxGrouping: originalPackaging ? originalPackaging.grouping : f.box_grouping,
      packagingProductId,
      packagingQuantity,
      outsourceToContractorId: f.outsource_to_contractor_id,
      outsourceToSector: f.outsource_to_sector,
    });
    if (headerSig !== originalHeaderProdSigRef.current) return null;
    return resolveHeaderOnlySaveItems(
      originalItemsSnapshotRef.current,
      currentItems.filter((item) => item.reference_id).map(normalizeItemReference),
    );
  };

  const guardProductionBeforeSave = async (currentItems: SaleOrderItemFormData[], f: SaleOrderFormData): Promise<boolean> => {
    if (!isEdit || !id || !originalItemProdKeyByIdRef.current) return false;
    const originalQty = new Map(
      (originalItemsSnapshotRef.current || []).flatMap((item) =>
        item.id ? [[item.id, Number(item.quantity) || 0] as const] : []),
    );
    const { removedIds, reducedIds } = idsRemovedOrReduced(originalQty, currentItems.filter((item) => item.reference_id));
    if (removedIds.length === 0 && reducedIds.length === 0) return false;
    try {
      const blockers = await fetchItemProductionBlockers({
        removedIds,
        reducedIds,
      });
      if (blockers && blockers.length > 0) {
        setItemProductionBlockers(blockers);
        return true;
      }
    } catch (err) {
      // Prévia indisponível não trava o salvar: o servidor recusa com PZ124.
      console.warn('[pv-save] prévia de produção indisponível', err);
    }
    return false;
  };

  const restoreOriginalItems = () => {
    const original = originalItemsSnapshotRef.current;
    if (!original) return;
    const currentById = new Map(items.filter((item) => item.id).map((item) => [item.id as string, item]));
    const restoredIds = new Set(itemProductionBlockers.map((b) => b.item_id));
    // Devolve as cores bloqueadas como estavam gravadas; o resto da edição fica.
    const next = original.map((item) => (item.id && restoredIds.has(item.id)
      ? item
      : (item.id ? currentById.get(item.id) : undefined))).filter(Boolean) as SaleOrderItemFormData[];
    const added = items.filter((item) => !item.id);
    setItems([...next, ...added]);
    setItemProductionBlockers([]);
    toast.info('Item mantido no pedido como estava gravado. Nada foi salvo ainda.');
  };

  const doSubmit = async (statusOverride?: string) => {
    const f = formLatestRef.current;
    const validItems = items.filter(i => i.reference_id).map(normalizeItemReference);
    const productionItems = filterProductionSaleOrderItems(validItems);
    if (validItems.length === 0) {
      toast.error('Adicione pelo menos um item ao pedido.');
      return;
    }
    if (productionItems.some(i => !i.color?.trim())) {
      toast.error('Selecione uma cor para todos os itens.');
      return;
    }
    // Paridade com handleSubmit: dialogs de confirmação chamam doSubmit direto,
    // então o guard de tira sem cor também precisa valer aqui.
    {
      const tiraSemCor = findTiraSemCor(productionItems);
      if (tiraSemCor) { toast.error(tiraSemCor, { duration: 8000 }); return; }
    }
    {
      // R2 (tiras-redesenho, Revisão 2): a origem nunca "falta" — sem escolha
      // explícita vale o padrão do catálogo (Prestador / Comprar pronto).
      if (openHubIncompleteIfNeeded(productionItems, {
        kind: 'doSubmit',
        statusOverride,
      })) return;
    }
    if (productionItems.some(i => i.quantity <= 0)) {
      toast.error('A quantidade dos itens deve ser maior que zero.');
      return;
    }
    {
      const broken = productionItems
        .map((item) => fichaGradeBlockMessage({
          totalPairs: item.quantity,
          grade: item.grade as Record<string, number>,
          label: item.color?.trim() || 'item sem cor',
        }))
        .find(Boolean);
      if (broken) {
        toast.error(broken, { duration: 9000 });
        return;
      }
    }
    // Audit visual: factoring marcado sem config selecionada criava registro
    // inválido (is_factoring=true, factoring_config_id='') que quebrava o
    // syncFinancialRecords ao faturar. Bloqueia explicitamente.
    if (f.is_factoring && !f.factoring_config_id) {
      toast.error('Selecione qual factoring está antecipando este pedido.');
      return;
    }

    {
      const headerOnlyItems = resolveHeaderOnlyEdit(items, f);
      if (headerOnlyItems) {
        const fromMode = originalPackagingRef.current?.mode || null;
        const toMode = f.packaging_mode || '';
        if (id && fromMode && toMode && fromMode !== toMode) {
          // Aviso do que vai estornar/baixar no estoque antes de gravar.
          let preview: PackagingChangePreview | null = null;
          let error: string | null = null;
          try {
            preview = await fetchPackagingChangePreview(id, toMode);
          } catch (err) {
            error = err instanceof Error ? err.message : String(err);
          }
          setPackagingChangeConfirm({ preview, error, fromMode, toMode, items: headerOnlyItems, statusOverride });
          return;
        }
        dispatchMutation(statusOverride, [], headerOnlyItems);
        return;
      }
    }

    // Pre-check em edição: OPs avançadas só pedem confirmação quando a
    // demanda/embalagem/terceirização mudou. NF, OC, notas e cliente não
    // reescrevem OP (PV-00194).
    const currentProductionSig = buildSaleOrderProductionSignature({
      items,
      packagingMode: f.packaging_mode,
      boxGrouping: f.box_grouping,
      packagingProductId,
      packagingQuantity,
      outsourceToContractorId: f.outsource_to_contractor_id,
      outsourceToSector: f.outsource_to_sector,
    });
    const productionChanged = saleOrderProductionFingerprintChanged(
      originalProductionSigRef.current,
      currentProductionSig,
    );
    if (isEdit && id && productionChanged) {
      const { data: advanced } = await supabase
        .from('orders')
        .select('id, order_number, status, sale_order_item_id')
        .eq('sale_order_id', id)
        .is('deleted_at', null)
        .in('status', ['Em Produção', 'Concluída', 'Finalizado']);
      // pv_mover_item_20270101075100: só a OP do item tirado/alterado é
      // cancelada; as cores que ficaram iguais seguem em produção.
      const { diff, headerChanged } = computeEditDiff(
        pinUnchangedItemsToBaseline(originalItemsSnapshotRef.current, items),
        f,
      );
      const blocking = opsRequiringCancelConsent(advanced || [], diff, headerChanged);
      if (blocking.length > 0) {
        setCancelOpsPreflight({
          isRunning: false,
          error: null,
          hasVersionConflict: false,
        });
        setCancelOpsDialog({
          open: true,
          ops: blocking as BlockingOp[],
          pendingStatusOverride: statusOverride,
        });
        return;
      }
    }

    dispatchMutation(statusOverride);
  };

  const handleConfirmCancelOps = () => {
    if (cancelOpsPreflightRunningRef.current || updateOrder.isPending) return;
    const ops = cancelOpsDialog.ops;
    const pendingOverride = cancelOpsDialog.pendingStatusOverride;
    cancelOpsPreflightRunningRef.current = true;
    setCancelOpsPreflight({
      isRunning: true,
      error: null,
      hasVersionConflict: false,
    });
    dispatchMutation(pendingOverride, ops.map((op) => op.id));
  };

  const validateAuthoritativeSources = async (productionItems: SaleOrderItemFormData[]): Promise<boolean> => {
    const clientId = String(formLatestRef.current.client_id || selectedClientId || '');
    setCheckingReadiness(true);
    try {
      if (clientId) {
        const { commercialDefaults, priceLookup } = await fetchClientSalesContext(clientId);
        if (!isEdit && commercialDefaults.block_new_orders) {
          toast.error(clientCommercialBlockMessage(commercialDefaults), { duration: 9000 });
          return false;
        }
        if (priceLookup.context && !priceLookup.context.effective) {
          toast.error(
            `A tabela de preços “${priceLookup.context.name}” não está vigente. Corrija o cadastro antes de salvar.`,
            { duration: 9000 },
          );
          return false;
        }
      }

      const referenceIds = [...new Set(productionItems.map((item) => item.reference_id))];
      if (referenceIds.length === 0) return true;
      const { data: sheets, error } = await supabase
        .from('technical_sheets')
        .select('id, status_ficha')
        .in('id', referenceIds);
      if (error) throw error;
      const sheetById = new Map((sheets || []).map((sheet) => [sheet.id, sheet]));
      const missing = referenceIds.find((referenceId) => !sheetById.has(referenceId));
      if (missing) {
        toast.error('Uma ficha técnica do pedido não pôde ser localizada. Recarregue a tela antes de salvar.');
        return false;
      }
      const unpublishedChangedItem = productionItems.find((item) => {
        const originalReference = item.id ? originalItemReferenceByIdRef.current.get(item.id) : null;
        const isNewSelection = !item.id || originalReference !== item.reference_id;
        const status = String(sheetById.get(item.reference_id)?.status_ficha || '').toLowerCase();
        return isNewSelection && status !== 'publicada';
      });
      if (unpublishedChangedItem) {
        toast.error('Novos itens só podem usar uma ficha técnica publicada. Publique a referência e tente novamente.');
        return false;
      }
      return true;
    } catch (error: unknown) {
      toast.error('Não foi possível validar política, tabela de preços e fichas técnicas.', {
        description: error instanceof Error ? error.message : String(error),
      });
      return false;
    } finally {
      setCheckingReadiness(false);
    }
  };

  const handleSubmit = async (
    e: React.FormEvent,
    opts: SubmitOptions = {},
  ) => {
    e.preventDefault();
    if (checkingReadiness) return;
    if ((isEdit && !perm.canEdit) || (!isEdit && !perm.canCreate)) {
      toast.error('Você não tem permissão para salvar pedidos de venda.');
      return;
    }
    const f = formLatestRef.current;
    const validItems = items.filter(i => i.reference_id).map(normalizeItemReference);
    // Snapshot vazio em PV comprometido + pv_origem ausente com sourcing já
    // gravado: recupera AQUI (antes dos guards). O efeito do item form não
    // roda pra linha fora da viewport — PV-00168 / DS20 SP124.
    const strapRecovery = recoverEmptyStrapSnapshotsForSubmit(
      validItems,
      canonicalReferences as StrapSnapshotReferenceLike[],
    );
    // Comprar pronto de napa só registra napa · cor + metros (spec
    // tira-comprar-pronto-so-registra): não coerces mais para Prestador por
    // falta de group_id — o writer aceita buy_ready sem SKU.
    const itemsForSubmit = strapRecovery.items;
    if (strapRecovery.recoveredEmpty > 0 || strapRecovery.hydratedOrigem > 0) {
      draftStateRef.current = { ...draftStateRef.current, items: itemsForSubmit };
      setItems(itemsForSubmit);
    }
    const productionItems = filterProductionSaleOrderItems(itemsForSubmit);
    if (validItems.length === 0) { toast.error('Adicione pelo menos um item ao pedido.'); return; }
    if (productionItems.some(i => !i.color?.trim())) { toast.error('Selecione uma cor para todos os itens.'); return; }
    const missingStrapSnapshots = listMissingTechnicalStrapSnapshots(
      productionItems,
      canonicalReferences as StrapSnapshotReferenceLike[],
    );
    if (missingStrapSnapshots.length > 0) {
      toast.error(
        `Demanda de tira não resolvida em ${missingStrapSnapshots[0].label}: a ficha exige tiras, mas o item está sem linhas técnicas. ` +
        'Cadastre as tiras na ficha técnica e volte ao pedido; o sistema não infere cor ou variante.',
        { duration: 8000 },
      );
      return;
    }
    // GUARD: bloqueia salvar com TIRA de cor vazia (débito pulado em silêncio).
    {
      const tiraSemCor = findTiraSemCor(productionItems);
      if (tiraSemCor) { toast.error(tiraSemCor, { duration: 8000 }); return; }
    }
    {
      // R2 (tiras-redesenho, Revisão 2): a origem nunca "falta" — sem escolha
      // explícita vale o padrão do catálogo (Prestador / Comprar pronto).
      if (openHubIncompleteIfNeeded(productionItems, {
        kind: 'submit',
        opts,
      })) return;
    }
    // GUARD: bloqueia salvar com cor não cadastrada no material (cabedal/forração/
    // tira). Sem produto na cor, o débito é pulado (ruptura). Cadastre antes.
    {
      const pendentes = Object.entries(colorIssues).filter(([k]) => {
        const i = Number(k);
        return i < items.length
          && !!items[i]?.reference_id
          && !items[i]?.production_excluded_at;
      });
      if (pendentes.length > 0) {
        const [, first] = pendentes[0];
        toast.error(
          first.message || (
            `Cor "${first.color}" não cadastrada em ${first.materials.join(', ')}. ` +
            `Use o botão "Cadastrar" no item para registrar a cor antes de salvar o pedido.`
          ),
          { duration: 8000 },
        );
        return;
      }
    }
    if (!f.delivery_month) { toast.error('Selecione o mês de faturamento.'); return; }
    if (!f.delivery_week) { toast.error('Selecione a semana de faturamento.'); return; }
    if (f.is_factoring && !f.factoring_config_id) {
      toast.error('Selecione qual factoring está antecipando este pedido.');
      return;
    }

    // Política, tabela e fonte técnica são pré-condições, não avisos
    // contornáveis. Se qualquer leitura falhar, nenhum writer é chamado.
    if (!await validateAuthoritativeSources(productionItems)) return;

    // 1) Sugere a semana mínima de faturamento antes dos checks de estoque.
    //    Se a data estiver vazia OU for anterior ao mínimo calculado, abre o diálogo.
    //    opts.skipMinBillingCheck=true vem de handleMinBillingConfirm/handleMinBillingManual
    //    pra evitar reabrir o dialog após o usuário já ter confirmado.
    const doMinBillingCheck = !isEdit && productionItems.length > 0 && !opts.skipMinBillingCheck;
    if (doMinBillingCheck) {
      setComputingMinBilling(true);
      try {
        // Edit mode: server-side compute_min_billing_date(id) — alinhada com
        // compute_wave_timeline (mesmos 8 setores + buffer + supplier).
        // New mode: itera capacidade setorial via computeMinBillingForNewOrder.
        let suggestion: MinBillingResult | null = null;
        if (isEdit && id) {
          const iso = await fetchMinBillingDate(id);
          // Server-side não detalha gargalo — defaults equivalem aos defaults
          // do MinBillingDateSuggestionDialog (bottleneck 'nenhum' não renderiza
          // a seção de gargalo), preservando o comportamento anterior.
          if (iso) {
            suggestion = {
              minDateISO: iso, minWeekISO: toISOWeek(iso),
              bottleneck: 'nenhum', capacityReadyDateISO: iso,
              materialReadyDateISO: iso, materialShortfalls: [],
            };
          }
        } else {
          const capInputs = productionItems.map((it) => {
            const ref = canonicalReferences.find((r: any) => r.id === it.reference_id);
            const refLabel = ref ? `${(ref as any).code || ''} - ${(ref as any).name || ''}`.trim() : it.reference_id.substring(0, 8);
            return { reference_id: it.reference_id, reference_label: refLabel, quantity: it.quantity };
          });
          suggestion = await computeMinBillingForNewOrder(capInputs);
        }
        setComputingMinBilling(false);
        if (suggestion) {
          const needsConfirm =
            !f.delivery_deadline || isBeforeMinDate(f.delivery_deadline, suggestion.minDateISO);
          if (needsConfirm) {
            setMinBillingSuggestion(suggestion);
            setMinBillingDialogOpen(true);
            return;
          }
        }
      } catch (err: any) {
        setComputingMinBilling(false);
        // Falha silenciosa antes invalidava o fluxo sem aviso ao usuário.
        // Toast garante que problema de capacidade/rede vire visível.
        toast.error('Não foi possível calcular a semana mínima', {
          description: err?.message ?? 'Você pode prosseguir, mas o sistema não verificou a disponibilidade da capacidade dos setores.',
        });
      }
    }

    // pv_mover_item_20270101075100: cor em produção / com prestador não sai
    // nem é recriada pelo salvar. Avisa antes de qualquer checagem demorada.
    // pv_header_only_save_20270102: só cabeçalho (NF etc.) salva direto, sem
    // prévia de produção, estoque ou pedido de cancelar OP.
    if (resolveHeaderOnlyEdit(itemsForSubmit, f)) {
      if (originalDeadlineRef.current !== null && (f.delivery_deadline || '') === originalDeadlineRef.current) {
        doSubmit();
        return;
      }
      await runCapacityCheck(productionItems);
      return;
    }

    if (await guardProductionBeforeSave(itemsForSubmit, f)) return;

    // Bug fix (2026-06-02): em EDIÇÃO, não re-perguntar sobre compra/capacidade
    // quando nada relevante mudou. Itens de compra inalterados (ref/qtd/cor/grade/
    // tiras) → não re-checa estoque/solado (prévia da compra). Se a
    // data de faturamento também não mudou → salva direto (pula a capacidade tb).
    // Só itens OU data mudando é que volta a checar. Na dúvida, checa (seguro).
    if (isEdit && originalItemsSigRef.current !== null
        && buildItemsPurchaseSignature(itemsForSubmit, f.packaging_mode) === originalItemsSigRef.current) {
      if (originalDeadlineRef.current !== null && (f.delivery_deadline || '') === originalDeadlineRef.current) {
        doSubmit();
        return;
      }
      await runCapacityCheck(productionItems);
      return;
    }

    // Um PV pode ficar apenas com linhas comerciais preservadas depois que o
    // admin retira a ficha. Elas precisam continuar no payload do UPDATE, mas
    // não existe estoque, solado ou capacidade a verificar para essas linhas.
    if (productionItems.length === 0) {
      doSubmit();
      return;
    }

    // pv_mover_item_20270101075100: em edição só checa estoque de item novo ou
    // alterado. Cor igual à gravada já tem reserva/consumo; checar a quantidade
    // cheia de novo apontava falta que não existe e abria diálogos à toa.
    const packagingChanged = isEdit && originalHeaderProdSigRef.current !== null
      && computeEditDiff(itemsForSubmit, f).headerChanged;
    const stockItems = isEdit
      ? itemsNeedingStockCheck(productionItems, originalItemStockKeyByIdRef.current, packagingChanged)
      : productionItems;
    if (isEdit && stockItems.length === 0) {
      if (originalDeadlineRef.current !== null && (f.delivery_deadline || '') === originalDeadlineRef.current) {
        doSubmit();
        return;
      }
      await runCapacityCheck(productionItems);
      return;
    }

    setCheckingStock(true);
    const stockStartedAt = performance.now();
    const labelFor = (item: SaleOrderItemFormData) => {
      const ref = (canonicalReferences as unknown as RefLite[]).find((r) => r.id === item.reference_id);
      return ref ? `${ref.code || ''} - ${ref.name || ''}`.trim() : item.reference_id.substring(0, 8);
    };
    const extrasOf = (item: SaleOrderItemFormData) => item as unknown as ItemStockExtras;
    type StockCheckOutcome = { availability: Awaited<ReturnType<typeof checkStock>>; refLabel: string; color: string };
    let stockResults: PromiseSettledResult<StockCheckOutcome>[] = stockItems.map(
      () => ({ status: 'rejected', reason: new Error('A checagem de estoque não respondeu.') }) as PromiseRejectedResult,
    );
    let batch: Awaited<ReturnType<typeof checkStockBatch>> = null;
    try {
      // Uma chamada para o PV inteiro, com limite de 20 s.
      batch = await checkStockBatch(stockItems.map((item, index) => ({
        key: String(index),
        reference_id: item.reference_id,
        quantity: item.quantity,
        color: item.color || '',
        grade: extrasOf(item).grade ?? null,
        strap_colors: extrasOf(item).strap_colors ?? null,
        material_variant_id: extrasOf(item).material_variant_id ?? null,
      })), f.packaging_mode || null, 20000);
    } catch (err: unknown) {
      stockResults = stockItems.map(() => ({ status: 'rejected', reason: err }) as PromiseRejectedResult);
      batch = new Map();
    }
    if (batch && batch.size > 0) {
      stockResults = stockItems.map((item, index) => {
        const entry = batch!.get(String(index));
        if (!entry || !entry.ok) {
          return { status: 'rejected', reason: new Error(entry?.error || 'sem resposta') } as PromiseRejectedResult;
        }
        return {
          status: 'fulfilled',
          value: { availability: entry.rows as StockCheckOutcome['availability'], refLabel: labelFor(item), color: item.color },
        } as PromiseFulfilledResult<StockCheckOutcome>;
      });
    } else if (batch === null) {
      // RPC em lote ainda não existe: caminho antigo, item por item em paralelo.
      stockResults = await Promise.allSettled(
        stockItems.map(async (item) => {
          // Passa strap_colors + grade pra que a checagem detecte shortage
          // de TIRAS (não só componentes regulares).
          const availability = await checkStock(
            item.reference_id,
            item.quantity,
            item.color || '',
            extrasOf(item).grade as Parameters<typeof checkStock>[3],
            extrasOf(item).strap_colors as Parameters<typeof checkStock>[4],
            // Modo de embalagem do PV: filtra a caixa do modo errado quando a
            // ficha tem colmeia E individual no BOM (paridade com o custeio).
            f.packaging_mode || null,
            // Variante de material do item (CONS-4).
            extrasOf(item).material_variant_id ?? null,
          );
          return { availability, refLabel: labelFor(item), color: item.color };
        })
      );
    }
    console.info('[pv-save] checagem de estoque', {
      itens: stockItems.length,
      de: productionItems.length,
      lote: batch !== null,
      ms: Math.round(performance.now() - stockStartedAt),
    });

    // Segunda metade da checagem (materiais → solado → capacidade). Extraída pra
    // poder ser RETOMADA depois que o usuário confirmar um "não consegui verificar"
    // — assim os itens que RESPONDERAM continuam abrindo os diálogos de compra
    // normais em vez de a falta virar save direto.
    const continueAfterStockCheck = async () => {
      try {
        // Colete TODAS as contribuições antes de decidir se há falta. Cada RPC
        // recebe só um item e compara contra o mesmo estoque; filtrar aqui por
        // `mat.sufficient` perderia faltas agregadas (ex.: 3 × 17 kg > 29 kg,
        // embora cada uma das três respostas isoladas diga "suficiente").
        const rawAvailability: RawMaterialAvailability[] = [];
        const validItemsList = stockItems;
        let resultIdx = 0;
        for (const result of stockResults) {
          const sourceItem = validItemsList[resultIdx];
          resultIdx += 1;
          if (result.status !== 'fulfilled' || !result.value.availability) continue;
          const itemGrade = (sourceItem as any)?.grade ?? null;
          const itemColor = result.value.color || null;
          for (const mat of result.value.availability) {
            rawAvailability.push({
              product_id: mat.product_id || null,
              product_name: mat.product_name,
              required: mat.required,
              available: mat.available,
              referenceLabel: `${result.value.refLabel} (${itemColor || 'sem cor'})`,
              color: itemColor,
              grade: itemGrade,
            });
          }
        }
        // TIRAS são tratadas EXCLUSIVAMENTE pela fila canônica após o save. Remove
        // tiras desta prévia porque elas seguem outro planejamento operacional.
        // Exclui: (a) product_id nulo = tira de cor nova sem produto (check_stock_availability
        // agora emite a falta, mas quem resolve é o dialog de tiras); (b) produtos cujo grupo
        // é de tira — identificado pelos group_ids das strap_colors dos itens (autoritativo) +
        // regex de nome de grupo como reforço.
        const strapGroupIds = new Set<string>();
        for (const it of productionItems) {
          const straps = Array.isArray((it as any).strap_colors) ? (it as any).strap_colors : [];
          for (const s of straps) if (s?.group_id) strapGroupIds.add(String(s.group_id));
        }
        const STRAP_GROUP_RE = /tira|el[aá]stic|tran[çc]/i;

        let materialAvailability = rawAvailability.filter((s) => s.product_id != null);
        if (rawAvailability.length > 0) {
          // Enriquece solados: substitui cor do sapato pela cor real cadastrada do solado
          // (check_stock_availability não retorna cor do solado). E identifica tiras pra excluir.
          const productIds = [...new Set(rawAvailability.map((s) => s.product_id).filter(Boolean))];
          const { data: prodMeta } = await supabase
            .from('products')
            .select('id, category, color, group_id, product_groups(name)')
            .in('id', productIds);
          const strapProductIds = new Set(
            (prodMeta || [])
              .filter((p: any) =>
                strapGroupIds.has(String(p.group_id)) || STRAP_GROUP_RE.test(p.product_groups?.name || ''))
              .map((p: any) => p.id as string)
          );
          materialAvailability = materialAvailability.filter((s) => !strapProductIds.has(s.product_id));

          const soleColor = new Map(
            (prodMeta || [])
              .filter((p: any) => p.category === 'Solado' && p.color)
              .map((p: any) => [p.id, p.color as string])
          );
          for (const s of materialAvailability) {
            const realColor = soleColor.get(s.product_id);
            if (realColor) s.color = realColor;
          }
        }

        if (materialAvailability.length > 0) {
          // O enriquecimento conhece a categoria do produto: mantém solados
          // separados por cor/grade e só então colapsa as cores dos materiais
          // comuns, comparando o consumo total contra o estoque uma única vez.
          const enriched = await enrichMaterialShortages(materialAvailability);
          if (enriched.shortages.length > 0) {
            setMaterialResult(enriched);
            setMaterialDialogOpen(true);
            setCheckingStock(false);
            return;
          }
        }

        // Material OK — check sole availability and offer to generate POs
        const soleCheck = await checkSoleAvailability(
          stockItems.map((it) => {
            const ref = canonicalReferences.find((r: any) => r.id === it.reference_id);
            const refLabel = ref ? `${(ref as any).code || ''} - ${(ref as any).name || ''}`.trim() : it.reference_id.substring(0, 8);
            return {
              reference_id: it.reference_id,
              material_variant_id: it.material_variant_id || null,
              color: it.color || '',
              totalPairs: it.quantity,
              referenceLabel: refLabel,
              grade: (it as any).grade || null,
              orderNumber: f.client_order_number || null,
            };
          }),
          // Desconta o empenho dos OUTROS pedidos aprovados (o PV em edição não
          // conta contra ele mesmo). Spec solado-empenho-pedidos-aprovados.md.
          { commitments: { excludeSaleOrderId: isEdit ? id ?? null : null } },
        );
        setCheckingStock(false);
        if (soleCheck.shortages.length > 0 || soleCheck.insoleShortages.length > 0) {
          setSoleResult(soleCheck);
          setSoleDialogOpen(true);
          return;
        }
        // Check de capacidade setorial
        await runCapacityCheck(productionItems);
      } catch (err: any) {
        // (c) a checagem de material/solado morreu no meio (RPC, rede, enriquecimento).
        // Antes caía direto no doSubmit(): o PV era salvo sem ninguém saber que a
        // verificação de compra nem terminou.
        setCheckingStock(false);
        setUnverifiedConfirm({
          what: 'a disponibilidade de materiais e de solado deste pedido',
          consequence: 'O pedido pode ser salvo sem a prévia de compra. O servidor ainda recalcula as faltas após o commit e registra qualquer bloqueio como atenção operacional.',
          detail: err?.message,
          resume: () => { void runCapacityCheck(productionItems); },
        });
      }
    };

    // (c) por item: consulta que NÃO respondeu (RPC com erro, rede fora) ou que
    // voltou sem payload. Antes essas falhas eram descartadas no mesmo `continue`
    // dos itens sem falta, então "não consegui checar" saía do funil idêntico a
    // "checou e está tudo em estoque".
    const unverifiedItems: string[] = [];
    stockResults.forEach((result, idx) => {
      if (result.status === 'fulfilled' && result.value.availability) return;
      const item = stockItems[idx];
      const ref = canonicalReferences.find((r: any) => r.id === item?.reference_id);
      const refLabel = result.status === 'fulfilled'
        ? result.value.refLabel
        : (ref
          ? `${(ref as any).code || ''} - ${(ref as any).name || ''}`.trim()
          : String(item?.reference_id || '').substring(0, 8));
      unverifiedItems.push(`${refLabel} (${item?.color || 'sem cor'})`);
    });

    if (unverifiedItems.length > 0) {
      const failed = stockResults.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
      // PV com muitos itens: lista os 5 primeiros pra não estourar o diálogo.
      const listados = unverifiedItems.slice(0, 5).join('; ')
        + (unverifiedItems.length > 5 ? ` e mais ${unverifiedItems.length - 5}` : '');
      setCheckingStock(false);
      setUnverifiedConfirm({
        what: unverifiedItems.length === 1
          ? `o estoque de 1 item: ${unverifiedItems[0]}`
          : `o estoque de ${unverifiedItems.length} itens: ${listados}`,
        consequence: 'A prévia pode omitir faltas deste item. O servidor ainda recalcula o pedido após o commit; os itens que responderam seguem sendo mostrados normalmente.',
        detail: failed ? (failed.reason?.message ?? String(failed.reason)) : undefined,
        resume: () => { setCheckingStock(true); void continueAfterStockCheck(); },
      });
      return;
    }

    await continueAfterStockCheck();
  };

  const handleMinBillingConfirm = () => {
    if (!minBillingSuggestion) {
      setMinBillingDialogOpen(false);
      return;
    }
    const newISO = minBillingSuggestion.minDateISO;
    const newWeek = minBillingSuggestion.minWeekISO;
    // Recompõe delivery_month + delivery_week (formato "Sn") junto com o
    // deadline ISO. Sem isso o submit subsequente caía no
    // `if (!f.delivery_month)` e abortava silenciosamente.
    const mw = isoToMonthWeek(newISO);
    setForm((f) => ({
      ...f,
      delivery_deadline: newISO,
      delivery_month: mw?.month ?? f.delivery_month,
      delivery_week: mw?.week ?? f.delivery_week,
    }));
    setMinBillingDialogOpen(false);
    toast.success(`Faturamento ajustado para ${formatDateBR(newISO)} (${newWeek}).`);
    setTimeout(() => {
      const fakeEvent = { preventDefault: () => {} } as React.FormEvent;
      handleSubmit(fakeEvent, { skipMinBillingCheck: true });
    }, 50);
  };

  const applyMinBillingManual = (newISO: string, reason: string | null) => {
    if (!minBillingSuggestion) {
      setMinBillingDialogOpen(false);
      return;
    }
    const isOverride = isBeforeMinDate(newISO, minBillingSuggestion.minDateISO);
    // Recompõe month + week (formato "Sn") junto — sem isso o submit subsequente
    // tropeça no `if (!f.delivery_month)` ou na auto-derivação que reescreve o
    // deadline a partir de campos vazios, e o pedido nunca salva (override admin
    // travava aqui: trava por 50ms, abre toast escondido, volta ao pedido).
    const mw = isoToMonthWeek(newISO);
    setForm((f) => ({
      ...f,
      delivery_deadline: newISO,
      delivery_month: mw?.month ?? f.delivery_month,
      delivery_week: mw?.week ?? f.delivery_week,
      manual_billing_override: isOverride,
      original_min_billing_date: isOverride ? minBillingSuggestion.minDateISO : null,
      manual_override_reason: isOverride ? reason : null,
    }));
    setMinBillingDialogOpen(false);
    if (isOverride) {
      toast.warning(
        `Data anterior ao mínimo. O pedido será marcado como override manual.`,
      );
    }
    setTimeout(() => {
      const fakeEvent = { preventDefault: () => {} } as React.FormEvent;
      handleSubmit(fakeEvent, { skipMinBillingCheck: true });
    }, 50);
  };

  const handleMinBillingManual = (newISO: string) => {
    if (!minBillingSuggestion) {
      setMinBillingDialogOpen(false);
      return;
    }
    if (isBeforeMinDate(newISO, minBillingSuggestion.minDateISO)) {
      setBillingOverrideReason('');
      setBillingOverrideConfirm({ newISO, minDateISO: minBillingSuggestion.minDateISO });
      return;
    }
    applyMinBillingManual(newISO, null);
  };

  const handleBillingOverrideConfirm = () => {
    const reason = billingOverrideReason.trim();
    if (!billingOverrideConfirm || !reason) {
      toast.error('Motivo do override é obrigatório para datas abaixo da mínima.');
      return;
    }
    const { newISO } = billingOverrideConfirm;
    setBillingOverrideConfirm(null);
    setBillingOverrideReason('');
    applyMinBillingManual(newISO, reason);
  };

  const runCapacityCheck = async (candidateItems: SaleOrderItemFormData[]) => {
    const productionItems = filterProductionSaleOrderItems(candidateItems);
    if (productionItems.length === 0) {
      doSubmit();
      return;
    }
    const deadline = formLatestRef.current.delivery_deadline;
    if (!deadline) {
      doSubmit();
      return;
    }
    try {
      const capInputs = productionItems.map((it) => {
        const ref = canonicalReferences.find((r: any) => r.id === it.reference_id);
        const refLabel = ref ? `${(ref as any).code || ''} - ${(ref as any).name || ''}`.trim() : it.reference_id.substring(0, 8);
        return { reference_id: it.reference_id, reference_label: refLabel, quantity: it.quantity };
      });
      const cap = await checkSectorCapacity(capInputs, deadline);
      if (cap.hasOverload) {
        setCapacityResult(cap);
        setCapacityDialogOpen(true);
        return;
      }
      doSubmit();
    } catch (err: any) {
      // (c) não deu pra calcular a capacidade. Antes ia direto pro doSubmit(): o
      // PV entrava numa semana possivelmente lotada e ninguém era avisado.
      setUnverifiedConfirm({
        what: 'a capacidade dos setores para a data de faturamento escolhida',
        consequence: 'O pedido pode cair numa semana já lotada, sem OS de terceirização para o excedente.',
        detail: err?.message,
        resume: () => { void doSubmit(); },
      });
    }
  };

  const handleCapacityKeepDate = () => {
    setCapacityDialogOpen(false);
    // Intenção de terceirizar na capacidade: gravada no PV; a distribuição
    // concreta (Prep. cabedal) acontece na APROVAÇÃO, não no create.
    doSubmit();
  };

  const handleCapacityPostpone = (newISO: string) => {
    setCapacityDialogOpen(false);
    setForm((f) => ({ ...f, delivery_deadline: newISO }));
    toast.info(`Data de faturamento ajustada para ${formatDateBR(newISO)}.`);
    setTimeout(() => doSubmit(), 100);
  };

  // Admin override: pula a criação automática de OS terceirizada e salva o PV
  // assumindo que o admin já resolveu por fora (terceirizado próprio, material
  // emprestado, hora extra). Motivo do override é registrado em notes do PV.
  const handleCapacityAdminOverride = (reason: string) => {
    setCapacityDialogOpen(false);
    const existingNotes = (formLatestRef.current as any).notes || '';
    const overrideNote = `[OVERRIDE CAPACIDADE ${new Date().toLocaleDateString('pt-BR')}] ${reason}`;
    setForm((f) => ({
      ...f,
      notes: existingNotes ? `${existingNotes}\n${overrideNote}` : overrideNote,
    } as any));
    toast.warning('Override aplicado — pedido salvo sob sua responsabilidade.');
    setTimeout(() => doSubmit(), 100);
  };

  const handleSoleConfirm = () => {
    setSoleDialogOpen(false);
    if (soleResult?.minBillingDateISO && !form.delivery_deadline) {
      setForm(f => ({ ...f, delivery_deadline: soleResult.minBillingDateISO! }));
    }
    setTimeout(() => {
      const productionItems = filterProductionSaleOrderItems(
        items.filter(i => i.reference_id).map(normalizeItemReference),
      );
      runCapacityCheck(productionItems);
    }, 100);
  };

  /**
   * Fecha um portão do fluxo de save AVISANDO que o pedido não foi salvo.
   *
   * O save do PV passa por até 4 diálogos em sequência (material, solado,
   * capacidade, data mínima). Fechar qualquer um deles — Esc, X, clique fora ou
   * o botão "Cancelar" — apenas escondia a janela: o save nunca acontecia e nada
   * dizia isso. O usuário voltava para o formulário preenchido sem saber se
   * salvou, e o jeito de descobrir era ir na lista procurar o PV.
   * (auditoria PV 07/08/2026)
   *
   * ⚠ Só entra no caminho de ABANDONO. Os botões de confirmação chamam
   * `onConfirm`/`onConfirmMin`, e os handlers fecham por setState — mudança de
   * prop controlada não dispara `onOpenChange`, então não há aviso falso.
   */
  const abortSubmit = (setOpen: (v: boolean) => void, etapa: string) => (open: boolean) => {
    setOpen(open);
    if (open) return;
    toast.info(`Pedido não salvo — você saiu da etapa de ${etapa}.`, {
      description: 'O que você preencheu continua aqui. Clique em Salvar para retomar.',
    });
  };

  const handleMaterialConfirm = (action: 'continue' | 'draft') => {
    setMaterialDialogOpen(false);
    if (action !== 'draft' && materialResult?.minPurchaseDateISO && !form.delivery_deadline) {
      setForm(f => ({ ...f, delivery_deadline: materialResult.minPurchaseDateISO! }));
    }
    setTimeout(() => {
      if (action === 'draft') { doSubmit('Rascunho'); return; }
      const productionItems = filterProductionSaleOrderItems(
        items.filter(i => i.reference_id).map(normalizeItemReference),
      );
      runCapacityCheck(productionItems);
    }, 100);
  };

  if (loading && !referencesFailed && !loadError) {
    return (
      <FormSkeleton blocks={3} fieldsPerBlock={4} />
    );
  }

  if (referencesFailed) {
    const detail = referencesError instanceof Error ? referencesError.message : '';
    const looksLikeTransport =
      /upstream connect|connect error|ECONNREFUSED|Failed to fetch|NetworkError|503|111/i.test(detail);
    return (
      <div className="mx-auto max-w-xl space-y-4 rounded-lg border border-destructive/40 bg-destructive/5 p-6">
        <h1 className="text-lg font-bold">
          {looksLikeTransport
            ? 'Não foi possível conectar ao banco na abertura do pedido'
            : 'Não foi possível carregar o catálogo de fichas técnicas'}
        </h1>
        <p className="text-sm text-muted-foreground">
          {looksLikeTransport
            ? 'Isso aconteceu ao abrir a tela — antes de qualquer preenchimento. A criação e a edição ficam bloqueadas até a API do Supabase responder.'
            : 'O formulário precisa do catálogo de referências para abrir. A criação e a edição ficam bloqueadas até essa leitura responder.'}
          {detail ? ` ${detail}` : ''}
        </p>
        <div className="flex gap-2">
          <Button onClick={() => void refetchReferences()}>Tentar novamente</Button>
          <Button variant="outline" onClick={() => navigate('/sales')}>Voltar</Button>
        </div>
      </div>
    );
  }

  if (isEdit && loadError) {
    return (
      <div className="mx-auto max-w-xl space-y-4 rounded-lg border border-destructive/40 bg-destructive/5 p-6">
        <h1 className="text-lg font-bold">Pedido não carregado</h1>
        <p className="text-sm text-muted-foreground">
          Cabeçalho e itens precisam carregar juntos antes da edição. {loadError}
        </p>
        <div className="flex gap-2">
          <Button onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Tentar novamente</Button>
          <Button variant="outline" onClick={() => navigate('/sales')}>Voltar</Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="w-full space-y-4 pb-16">
        <EditorialPageHeader
          density="compact"
          sectionNumber={isEdit ? '02' : '01'}
          sectionLabel="COMERCIAL · Pedido de Venda"
          title={isEdit ? 'Editar Pedido' : 'Novo Pedido'}
          description={isEdit ? 'Revise o cliente, os itens e as condições antes de salvar.' : 'Cadastre o cliente, inclua as referências e revise as condições antes de criar.'}
          meta={isEdit && form?.order_number ? <span>PEDIDO <strong>{form.order_number}</strong></span> : undefined}
          actions={
            <>
              <Button variant="outline" size="sm" className="h-9 gap-1.5" onClick={guardExit(() => navigate('/sales'))}>
                <ArrowLeft className="h-4 w-4" /> Voltar
              </Button>
              {/* Audit visual #16: mostra order_number (PV-2026-XXXXX) em vez
                  de UUID truncado no header. UUID é interno e irrelevante
                  pra usuário. Cai no UUID truncado só se ainda não carregou. */}
              {isEdit && (form?.order_number || id) && (
                <Badge variant="secondary" className="hidden font-mono sm:inline-flex">
                  {form?.order_number || id?.substring(0, 8)}
                </Badge>
              )}
              {isEdit && id && (
                <Button
                  variant="outline" size="sm" className="h-9 gap-1.5"
                  onClick={() => navigate(`/terceirizados?tab=lancar&pedido=${encodeURIComponent(form?.order_number || '')}`)}
                  disabled={hasUnsavedEdits}
                  title={hasUnsavedEdits ? 'Salve o pedido antes de gerar OS sobre os dados persistidos.' : undefined}
                >
                  <Handshake className="h-4 w-4" /> Gerar OS
                </Button>
              )}
              {isEdit && id && canMoveItems && ['Aprovado', 'Em Produção'].includes(String(form?.status || '')) && (
                <Button
                  variant="outline" size="sm" className="h-9 gap-1.5"
                  onClick={() => setMoveDialog({ open: true, itemId: null })}
                  disabled={hasUnsavedEdits}
                  title={hasUnsavedEdits ? 'Salve ou descarte a edição antes de mover um item.' : 'Levar uma cor, com OP e OS, para outro pedido'}
                >
                  <ArrowsLeftRight className="h-4 w-4" /> Mover item
                </Button>
              )}
            </>
          }
        />

        <fieldset
          disabled={createOrder.isPending || updateOrder.isPending || checkingReadiness || checkingStock || computingMinBilling}
          className="m-0 min-w-0 border-0 p-0 disabled:cursor-wait"
          aria-busy={createOrder.isPending || updateOrder.isPending || checkingReadiness || checkingStock || computingMinBilling}
        >
        <SaleOrderFormPanel
          saleOrderId={isEdit ? id : null}
          form={form}
          setForm={setForm}
          items={items}
          setItems={setItems}
          clients={clients}
          representatives={representatives}
          references={canonicalReferences}
          isAdmin={isAdmin}
          selectedClientId={selectedClientId}
          onClientSelect={handleClientSelect}
          onSubmit={handleSubmit}
          onCancel={guardExit(() => navigate('/sales'))}
          onUserEdit={() => undefined}
          isPending={createOrder.isPending || updateOrder.isPending || checkingReadiness || checkingStock || computingMinBilling}
          submitLabel={
            checkingReadiness
              ? 'Validando política e fichas...'
              : computingMinBilling
              ? 'Calculando semana mínima...'
              : checkingStock
                ? 'Verificando estoque...'
                : (isEdit ? 'Salvar Alterações' : 'Criar Pedido')
          }
          packagingProductId={packagingProductId}
          onPackagingProductChange={setPackagingProductId}
          packagingQuantity={packagingQuantity}
          onPackagingQuantityChange={setPackagingQuantity}
          onSaveStateAndNavigate={!isEdit ? handleSaveStateAndNavigate : undefined}
          onCopyToNewOrder={isEdit ? handleCopyItemsToNewOrder : undefined}
          onDeleteSelectedItems={isEdit ? handleDeleteSelectedItems : undefined}
          minBillingISO={liveMinBillingISO}
          computingMinBilling={computingLive}
          onColorIssueChange={handleColorIssueChange}
          strapCatalog={strapCatalog}
          strapCatalogLoading={strapCatalogLoading}
        />
        </fieldset>

        {/* OS deste pedido (read-only) — geração fica em Terceirizados → Gerar OS por Pedido */}
        {isEdit && id && (
          <div className="mt-4">
            <PvServiceOrdersCard saleOrderId={id} />
          </div>
        )}

      </div>

      {/* Dialog de rascunho — opt-in pra restaurar / descartar */}
      <Dialog
        open={!!pendingDraft}
        onOpenChange={(o) => { if (!o) dismissDraftPrompt(); }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileSearch className="h-5 w-5 text-primary" />
              Rascunho encontrado
            </DialogTitle>
            <DialogDescription>
              {pendingDraft?.savedAt
                ? `Salvo em ${new Date(pendingDraft.savedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`
                : 'Rascunho de pedido encontrado.'}
              {' — '}
              {pendingDraft?.source === 'session'
                ? 'Você saiu pra outra tela e voltou.'
                : 'Você fechou a aba antes de salvar.'}
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-lg border border-border/60 bg-muted/30 p-3 text-xs space-y-1">
            <div><span className="text-muted-foreground">Cliente:</span> <strong>{pendingDraft?.form?.client_name || '—'}</strong></div>
            <div><span className="text-muted-foreground">Itens:</span> <strong>{pendingDraft?.items?.length ?? 0}</strong></div>
            {pendingDraft?.form?.delivery_deadline && (
              <div><span className="text-muted-foreground">Prazo:</span> <strong>{pendingDraft.form.delivery_deadline}</strong></div>
            )}
          </div>

          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={discardDraft}>
              Descartar
            </Button>
            <Button onClick={restoreDraft} className="gap-1.5">
              <RotateCcw className="h-3.5 w-3.5" />
              Restaurar rascunho
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <MaterialPurchaseConfirmDialog
        open={materialDialogOpen}
        onOpenChange={abortSubmit(setMaterialDialogOpen, 'compra de material')}
        result={materialResult}
        onConfirm={handleMaterialConfirm}
      />

      <SolePurchaseConfirmDialog
        open={soleDialogOpen}
        onOpenChange={abortSubmit(setSoleDialogOpen, 'compra de solado')}
        result={soleResult}
        onConfirm={handleSoleConfirm}
      />

      <SectorOverloadDialog
        open={capacityDialogOpen}
        onOpenChange={abortSubmit(setCapacityDialogOpen, 'capacidade de setor')}
        result={capacityResult}
        onKeepDateAndOutsource={handleCapacityKeepDate}
        onPostponeDate={handleCapacityPostpone}
        onAdminOverride={handleCapacityAdminOverride}
      />

      <MinBillingDateSuggestionDialog
        open={minBillingDialogOpen}
        onOpenChange={abortSubmit(setMinBillingDialogOpen, 'data mínima de faturamento')}
        minDateISO={minBillingSuggestion?.minDateISO || ''}
        minWeekISO={minBillingSuggestion?.minWeekISO || ''}
        bottleneck={minBillingSuggestion?.bottleneck}
        capacityReadyDateISO={minBillingSuggestion?.capacityReadyDateISO}
        materialReadyDateISO={minBillingSuggestion?.materialReadyDateISO}
        materialShortfalls={minBillingSuggestion?.materialShortfalls}
        onConfirmMin={handleMinBillingConfirm}
        onPickManual={handleMinBillingManual}
        isAdmin={isAdmin}
        userPickedDateISO={form.delivery_deadline || null}
      />

      {/* pv_embalagem_sem_cancelar_op_20270102011000: trocar a embalagem não
          cancela OP; mostra o que vai estornar e baixar no estoque. */}
      <AlertDialog
        open={packagingChangeConfirm !== null}
        onOpenChange={(open) => { if (!open) setPackagingChangeConfirm(null); }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Trocar embalagem</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3">
                <p>
                  De <strong className="text-foreground">{PACKAGING_MODE_LABELS[packagingChangeConfirm?.fromMode as PackagingMode] || packagingChangeConfirm?.fromMode}</strong>
                  {' '}para <strong className="text-foreground">{PACKAGING_MODE_LABELS[packagingChangeConfirm?.toMode as PackagingMode] || packagingChangeConfirm?.toMode}</strong>.
                  As OPs continuam em produção; só o material de embalagem muda.
                </p>
                {packagingChangeConfirm?.error && (
                  <p className="rounded-md border border-border/60 bg-muted/30 p-3 text-xs break-words">
                    Não foi possível prever o estoque: {packagingChangeConfirm.error}
                  </p>
                )}
                {packagingChangeConfirm?.preview && packagingChangeConfirm.preview.lines.length === 0 && (
                  <p>Nenhum movimento de embalagem no estoque.</p>
                )}
                {packagingChangeConfirm?.preview && packagingChangeConfirm.preview.lines.length > 0 && (
                  <ul className="space-y-2 text-sm">
                    {packagingChangeConfirm.preview.lines.map((line) => (
                      <li key={line.box_type_id} className="rounded-md border border-border/60 p-2">
                        <div className="font-medium text-foreground">{line.box_name}</div>
                        {line.restored_qty > 0 && <div>Volta ao estoque: {line.restored_qty}</div>}
                        {line.debited_qty > 0 && <div>Baixa do estoque: {line.debited_qty}</div>}
                        {line.shortfall_qty > 0 && (
                          <div className="text-destructive">Falta no estoque: {line.shortfall_qty} (fica pendente de compra)</div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const pending = packagingChangeConfirm;
                setPackagingChangeConfirm(null);
                if (!pending) return;
                setTimeout(() => dispatchMutation(pending.statusOverride, [], pending.items), 0);
              }}
            >
              Trocar embalagem e salvar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Estado (c) das travas: a checagem não rodou. Nem salva calado (o que
          fazia até 2026-08-05) nem bloqueia sozinho — diz o que ficou sem
          verificar e exige confirmação explícita (estoque/capacidade). */}
      <AlertDialog
        open={unverifiedConfirm !== null}
        onOpenChange={(open) => { if (!open) setUnverifiedConfirm(null); }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-600" />
              Não foi possível verificar
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3">
                <p>
                  O sistema não conseguiu verificar{' '}
                  <strong className="text-foreground">{unverifiedConfirm?.what}</strong>.
                  Isso <strong className="text-foreground">não</strong> quer dizer que está tudo certo — quer dizer que a consulta falhou.
                </p>
                {unverifiedConfirm?.detail && (
                  <p className="rounded-md border border-border/60 bg-muted/30 p-3 font-mono text-xs break-words">
                    {unverifiedConfirm.detail}
                  </p>
                )}
                <p>{unverifiedConfirm?.consequence}</p>
                <p>Prossiga somente se você já sabe que dá pra atender. Se preferir, volte e salve de novo em instantes.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Revisar pedido</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const pending = unverifiedConfirm;
                setUnverifiedConfirm(null);
                if (!pending) return;
                setTimeout(() => pending.resume(), 0);
              }}
            >
              Prosseguir mesmo assim
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={billingOverrideConfirm !== null}
        onOpenChange={(open) => {
          if (!open) {
            setBillingOverrideConfirm(null);
            setBillingOverrideReason('');
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Justificar antecipação do faturamento</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>A data escolhida é anterior à mínima calculada e exige um motivo para o log de auditoria.</p>
                <div className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 rounded-md border border-border/60 bg-muted/30 p-3 text-sm">
                  <span>Data escolhida</span>
                  <span className="font-mono tabular-nums text-foreground">{billingOverrideConfirm?.newISO || '—'}</span>
                  <span>Data mínima</span>
                  <span className="font-mono tabular-nums text-foreground">{billingOverrideConfirm?.minDateISO || '—'}</span>
                </div>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <label htmlFor="billing-override-reason" className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Motivo obrigatório
            </label>
            <Textarea
              id="billing-override-reason"
              value={billingOverrideReason}
              onChange={(event) => setBillingOverrideReason(event.target.value)}
              placeholder="Explique por que este pedido precisa ser antecipado"
              className="min-h-24 resize-none"
              autoFocus
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                if (!billingOverrideReason.trim()) {
                  event.preventDefault();
                  toast.error('Motivo do override é obrigatório para datas abaixo da mínima.');
                  return;
                }
                handleBillingOverrideConfirm();
              }}
            >
              Confirmar antecipação
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <StrapSourcingAdminOverrideDialog
        target={strapOverrideTarget}
        onClose={() => setStrapOverrideTarget(null)}
        onApplied={(result) => {
          const lines = result.strap_sourcing || strapOverrideTarget?.lines || {};
          originalStrapSourcingRef.current.set(result.sale_order_item_id, {
            revision: result.strap_sourcing_revision,
            lines,
          });
          setItems((current) => current.map((item) => item.id === result.sale_order_item_id
            ? {
              ...item,
              strap_sourcing: lines,
              strap_sourcing_revision: result.strap_sourcing_revision,
            }
            : item));
          setStrapOverrideTarget(null);
          setHasUnsavedEdits(true);
          toast.info('Origem reconciliada. Revise os demais campos e clique em salvar novamente; eles ainda não foram gravados.');
        }}
      />

      <AlertDialog
        open={versionConflictError !== null}
        onOpenChange={(open) => { if (!open) setVersionConflictError(null); }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-600" />
              Este PV mudou enquanto estava aberto
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3">
                <p>{versionConflictError}</p>
                <p>
                  Nenhuma alteração deste envio foi aplicada. Você pode continuar
                  nesta tela para consultar ou copiar seus dados, mas precisa
                  recarregar o PV antes de salvar novamente.
                </p>
                <p className="font-medium text-foreground">
                  Ao recarregar, alterações locais ainda não salvas serão descartadas.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Continuar revisando</AlertDialogCancel>
            <AlertDialogAction onClick={() => window.location.reload()}>
              Recarregar e revisar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ItemEmProducaoDialog
        open={itemProductionBlockers.length > 0}
        blockers={itemProductionBlockers}
        canMove={canMoveItems}
        onKeep={restoreOriginalItems}
        onOpenAtelier={() => {
          setItemProductionBlockers([]);
          navigate('/terceirizados?tab=saldo');
        }}
        onMove={(itemId) => {
          // Volta a cor ao formulário (nada foi salvo) e abre o mover com ela.
          restoreOriginalItems();
          setMoveDialog({ open: true, itemId });
        }}
      />

      {isEdit && id && (
        <MoveItemDialog
          open={moveDialog.open}
          onOpenChange={(open) => setMoveDialog((prev) => ({ ...prev, open }))}
          saleOrderId={id}
          clientId={selectedClientId || null}
          initialItemId={moveDialog.itemId}
          items={filterProductionSaleOrderItems((originalItemsSnapshotRef.current || items).filter((item) => item.id && item.reference_id))
            .map((item) => {
              const ref = (canonicalReferences as unknown as RefLite[]).find((r) => r.id === item.reference_id);
              const code = ref ? (ref.code || ref.name || '') : '';
              return { id: item.id as string, label: `${code} ${item.color || ''} · ${item.quantity} pares`.trim() };
            })}
          onMoved={(result) => {
            navigate(`/sales/edit/${result.target.id}`);
          }}
        />
      )}

      <CancelOpsAndEditDialog
        open={cancelOpsDialog.open}
        onOpenChange={(v) => {
          if (!v && !updateOrder.isPending && !cancelOpsPreflight.isRunning) {
            const hadFailure = Boolean(cancelOpsPreflight.error);
            cancelOpsPreflightRunningRef.current = false;
            setCancelOpsDialog({ open: false, ops: [] });
            setCancelOpsPreflight({
              isRunning: false,
              error: null,
              hasVersionConflict: false,
            });
            if (hadFailure) {
              toast.error('Pedido não salvo — remoções locais não foram aplicadas.', {
                id: PV_ITEM_DELETE_TOAST_ID,
                duration: 10000,
              });
            }
          }
        }}
        ops={cancelOpsDialog.ops}
        isPreflighting={cancelOpsPreflight.isRunning}
        preflightError={cancelOpsPreflight.error}
        hasVersionConflict={cancelOpsPreflight.hasVersionConflict}
        isCancelling={updateOrder.isPending && cancelOpsDialog.open}
        onConfirm={handleConfirmCancelOps}
        onReload={() => window.location.reload()}
      />

      <StrapHubIncompleteDialog
        open={hubIncompleteDialog.open}
        onOpenChange={(open) => {
          if (!open) setHubIncompleteDialog({ open: false, issues: [], resume: null });
        }}
        issues={hubIncompleteDialog.issues}
        catalog={strapCatalog}
        onCompleted={(patches: StrapHubPricePatch[]) => {
          const resume = hubIncompleteDialog.resume;
          const nextOverrides = { ...hubPriceOverridesRef.current };
          for (const patch of patches) {
            nextOverrides[patch.measureId] = {
              ...nextOverrides[patch.measureId],
              ...(patch.precoArtesanalPerM !== undefined
                ? { preco_artesanal_per_m: patch.precoArtesanalPerM }
                : {}),
              ...(patch.precoPrestadorPerM !== undefined
                ? { preco_prestador_per_m: patch.precoPrestadorPerM }
                : {}),
            };
          }
          // Ref síncrono: o handleSubmit/doSubmit seguinte lê daqui antes do
          // re-render aplicar o state.
          hubPriceOverridesRef.current = nextOverrides;
          setHubPriceOverrides(nextOverrides);
          setHubIncompleteDialog({ open: false, issues: [], resume: null });
          if (resume?.kind === 'submit') {
            const fakeEvent = { preventDefault() {} } as React.FormEvent;
            void handleSubmit(fakeEvent, resume.opts);
          } else if (resume?.kind === 'doSubmit') {
            void doSubmit(resume.statusOverride);
          }
        }}
      />


      {/* Saída com alterações pendentes. Cobre Voltar e Cancelar (navegação
          interna do router, que o beforeunload NÃO pega — ele só vale pra F5,
          fechar aba e sair do site). */}
      <AlertDialog
        open={pendingExit !== null}
        onOpenChange={(o) => {
          if (o) return;
          // Desistir aqui aborta a cópia inteira — sem este aviso o clique em
          // "Copiar p/ novo PV" simplesmente não fazia nada visível.
          if (pendingExitIsCopy) toast.info('Cópia cancelada — nada foi copiado.');
          setPendingExitIsCopy(false);
          setPendingExit(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingExitIsCopy ? 'Copiar e sair sem salvar?' : 'Sair sem salvar?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingExitIsCopy
                ? 'Os itens copiados levam o que está na tela agora, inclusive o que você ainda não salvou. ' +
                  'As alterações DESTE pedido, porém, serão descartadas — ele volta ao último estado salvo.'
                : 'Você alterou este pedido e ainda não salvou. Sair agora descarta o que foi digitado.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Continuar editando</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              // preventDefault pelo mesmo motivo do AlertDialog de /sales: o
              // Action é um Dialog.Close e fecharia por conta própria depois do
              // nosso handler. Aqui o efeito seria só cosmético, mas o padrão fica
              // consistente e à prova de encadear outro diálogo depois.
              onClick={(e) => {
                e.preventDefault();
                const go = pendingExit;
                setPendingExit(null);
                setPendingExitIsCopy(false);
                setHasUnsavedEdits(false);
                go?.();
              }}
            >
              {pendingExitIsCopy ? 'Descartar aqui e copiar' : 'Descartar e sair'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
