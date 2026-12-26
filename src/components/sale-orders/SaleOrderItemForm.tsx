import { useState, useEffect, useMemo, useRef, memo } from 'react';
import { Link } from 'react-router-dom';
import { NumberInput } from '@/components/ui/number-input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Trash as Trash2, Lock, CaretUpDown as ChevronsUpDown, CaretDown, CaretRight, Check, Package, ArrowSquareOut as ExternalLink, Palette, Plus, X, ChatText as MessageSquare, Warning, ArrowsClockwise as RefreshCw, Tag, CurrencyDollar, Wrench } from '@phosphor-icons/react';
import { Badge } from '@/components/ui/badge';
import { ReferenceLink } from '@/components/ui/reference-link';
import { cn } from '@/lib/utils';
import { resolvePrice, type PriceLookup } from '@/lib/mobile/clientContext';
import { resolveSaleOrderItemPrice, type SaleOrderPriceResolution } from '@/lib/saleOrderPricing';
import {
  SaleOrderItemFormData,
  isProductionExcludedSaleOrderItem,
  saleOrderItemQuantityFromGrade,
} from '@/hooks/useSaleOrders';
import { useAccessControl } from '@/hooks/useAccessControl';
// StockAvailabilityBadge removido do form — checagem só no save
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import StrapCatalogResolutionDrawer, {
  type StrapCatalogResolutionLine,
} from './StrapCatalogResolutionDrawer';
import SaleOrderItemDublagemControls from './SaleOrderItemDublagemControls';
import StrapPvOrigemChooser, {
  StrapPvOrigemBulkActions,
  type StrapPvOrigemChoice,
} from './StrapPvOrigemChooser';
import { ProductFormDialog } from '@/components/inventory/ProductFormDialog';
import {
  applyDefaultStrapPvOrigemChoices,
  defaultStrapPvOrigemForLine,
  resolveEffectiveStrapPvOrigem,
  sourceModeForEffectiveOrigem,
  strapLineAllowsBuyReadyOrigem,
  strapPvOrigemChooserValue,
} from '@/lib/strapPvOrigem';
import { resolveStrapOperationalOrigin } from '@/lib/strapOrigin';
import {
  applyStrapLineColor,
  rehydrateStrapSourcingAfterColor,
  strapColorLineKey,
  strapColorOriginLockReason,
  strapOriginChangeRejection,
} from '@/lib/strapColorEdit';
import { useStrapLinePhysicalFacts } from '@/hooks/useStrapLinePhysicalFacts';
import { useAddProduct, ProductSchema } from '@/hooks/useProducts';
import { useAddComponentSheet } from '@/hooks/useComponentSheets';
import type { ProductFormData } from '@/types/inventory';
import { toast } from 'sonner';
import { type ReferenceMaterialVariant, type VariantSummary } from '@/hooks/useReferenceMaterialVariants';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { normalizeForSearch, searchMatchesAllTerms } from '@/lib/searchUtils';
import { calculateGradeBasedDm2 } from '@/lib/materialConsumption';
import {
  buyReadyStrapSourcingFromPreview,
  getStrapSourcingSelection,
  getStrapSourcingOverride,
  hydrateInternalStrapSourcingMap,
  isCompleteStrapSourcingSelection,
  normalizeStrapColorKey,
  setInternalStrapSourcing,
  setStrapSourcing,
  storedStrapVariantMatchesIdentity,
  strapPreviewIdentityFromLine,
  strapSourcingFieldsEqual,
  strapSourcingKey,
  internalStrapSourcingFromPreview,
  type StrapSourcingMap,
} from '@/lib/strapSourcing';
import { useStrapStockLines, type StrapStockLine } from '@/hooks/useStrapStockLines';
import {
  resolutionLineForStrap,
  useSaleOrderStrapResolution,
} from '@/hooks/useSaleOrderStrapResolution';
import { formatStrapStockUse } from '@/lib/strapStockUse';
import { Checkbox } from '@/components/ui/checkbox';
import {
  READY_FALLBACK,
  type InternalStrapReadiness,
} from '@/hooks/useInternalStrapReadiness';
import {
  useArtisanalStrapCatalog,
  useArtisanalStrapCatalogDiagnostics,
  type ArtisanalStrapCatalog,
} from '@/hooks/useArtisanalStraps';
import type { ReferenceTerceirizacao } from '@/hooks/useReferenceTerceirizacoes';
import { ArtisanalStrapEditor } from '@/components/artisanal-straps/ArtisanalStrapEditor';
import { buyReadyStrapDescription, buyReadyStrapRequiredM } from '@/lib/buyReadyStrap';
import {
  listBuyReadyStrapGaps,
  purchasedReadySkusForGroup,
  purchasedReadyStockGroupId,
  purchasedReadyStrapProductForColor,
  strapLineIsPvBuyReadyChoice,
  strapLineNeedsBuyReadyHubCadastro,
  strapLineWantsBuyReady,
  type BuyReadyStrapGap,
} from '@/lib/buyReadyStrapGap';
import {
  isUuid,
  strapColorMode,
  technicalStrapLineId,
  type StrapColorMode,
} from '@/lib/technicalStrapLines';
import { strapColorsForIdentity } from '@/lib/officialStrapColors';
import { keptStrapColorsMessage, syncMulticolorStrapColors } from '@/lib/multicolorStrapColors';
import { canUseQuickGroupVariantForRoles } from '@/lib/quickGroupVariant';
import SaleOrderStrapColorCreateDialog, {
  type SaleOrderStrapColorCreateContext,
} from '@/components/sale-orders/SaleOrderStrapColorCreateDialog';
import {
  resolveStrapMaterialBaseGroupId,
  strapChoosesReferenceNapa,
  strapMaterialMode,
} from '@/lib/strapMaterialPolicy';
import { useReferenceStrapNapas } from '@/hooks/useReferenceStrapNapas';
import {
  itemDefaultNapaId,
  keptStrapNapasMessage,
  orderNapasForItem,
  strapNapaFollowsItemMaterial,
  type ReferenceStrapNapa,
} from '@/lib/referenceStrapNapas';
import {
  isPurchasedReadyStrap,
  strapIdentityBasis,
  type StrapIdentityBasis,
} from '@/lib/strapIdentity';
import {
  activeProductColorsForGroup,
  buildSaleOrderMaterialOptions,
  findActiveMaterialVariantProduct,
  hasVariantComponentPin,
  resolveMaterialVariantColorGroup,
  resolveSheetCommercialColorGroup,
} from '@/lib/materialVariantColorGroup';
import { SearchInput } from '@/components/ui/search-input';
import { ItemSectorOutsourcingSection } from '@/components/sale-orders/ItemSectorOutsourcingSection';
import { ItemAtelierModeSection } from '@/components/sale-orders/ItemAtelierModeSection';
import { SignedImage } from '@/components/ui/signed-image';
import { resolveReferenceThumbnailUrl } from '@/lib/referenceImage';
import { isCommittedSaleOrderStrapSnapshotStatus } from '@/lib/saleOrderStateMachine';
import { shouldSkipCommittedStrapReconcile } from '@/lib/strapSnapshotGuard';
import StrapViabilityNotice from '@/components/strap-viability/StrapViabilityNotice';
import StrapViabilityFixDialog from '@/components/strap-viability/StrapViabilityFixDialog';
import {
  changedStrapLineIds,
  checkStrapLinesViability,
  correctionQueueHref,
  issueFromLine,
  type StrapLineViability,
  type StrapViabilityIssue,
} from '@/lib/strapViability';
import {
  reconcileEditableStrapSnapshots,
  strapPresentationLines,
  type ReconcileStrapLineLike,
} from '@/lib/reconcileStrapSnapshots';

interface ReferenceOption {
  id: string;
  code: string;
  name: string;
  colors?: string | null;
  sale_price?: number;
  sizes?: string | null;
  shoe_category?: string | null;
  images?: unknown;
  image_url?: string | null;
  ncm?: string | null;
  packaging_box_dimensions?: string | null;
  status_ficha?: string | null;
  status?: string | null;
  retired_at?: string | null;
  has_straps?: boolean | null;
  strap_colors?: any[] | null;
  updated_at?: string | null;
}

interface SaleOrderStrapResolutionLine extends StrapCatalogResolutionLine, ReconcileStrapLineLike {
  identity_basis?: StrapIdentityBasis | null;
  identity_group_id?: string | null;
  color_mode?: StrapColorMode | null;
}

type SaleOrderItemStrap = NonNullable<SaleOrderItemFormData['strap_colors']>[number];
type SaleOrderStrapPresentationLine = SaleOrderStrapResolutionLine & SaleOrderItemStrap;

interface Props {
  item: SaleOrderItemFormData;
  index: number;
  references: ReferenceOption[];
  canRemove: boolean;
  isAdmin: boolean;
  onUpdate: (idx: number, field: string, value: any) => void;
  /** Patch multi-campo num único setState (grade+quantity, fichas+quantity). */
  onUpdateFields?: (idx: number, patch: Partial<SaleOrderItemFormData>) => void;
  onRemove: (idx: number) => void;
  onCopyGradeFromPrevious?: (idx: number) => void;
  onSaveStateAndNavigate?: () => void;
  /** Bulk select (20/05/2026): checkbox no header pra marcar pra edição em lote. */
  isSelected?: boolean;
  onToggleSelect?: (idx: number) => void;
  /** Tabela de preço do cliente (price_list_items) — auto-aplica preço por ref/cor. */
  priceLookup?: PriceLookup;
  /** Desconto máximo permitido (clients.max_discount_pct) — avisa quando furar. */
  maxDiscountPct?: number;
  /** Mapa compartilhado pelo formulário inteiro. Evita uma assinatura/query de
   *  variantes por item em PVs longos. */
  variantsByRef?: ReadonlyMap<string, readonly ReferenceMaterialVariant[]>;
  /** Reporta ao pai se este item tem cor não cadastrada (cabedal/forração/tira),
   *  pra BLOQUEAR o salvamento do PV até cadastrar. null = sem pendência. */
  onColorIssueChange?: (index: number, info: { color: string; materials: string[]; message?: string } | null) => void;
  /** Reporta se o material da própria ficha está oferecido no seletor deste
   *  item. Quem sabe disso é o item (resolve grupo da ficha × grupo efetivo de
   *  cada variante); o painel precisa saber pra não barrar o salvamento
   *  chamando de "sem escolha" o que é a escolha "material da ficha". */
  onSheetMaterialSelectableChange?: (index: number, selectable: boolean) => void;
  /** Contexto do cronograma usado pelo preview canônico das tiras. */
  saleOrderId?: string | null;
  /** Status do PV. Aprovado e Em Produção ainda editam cor/origem da tira.
   *  Faturado/Expedido e tira já consumida ou recebida ficam somente leitura. */
  saleOrderStatus?: string | null;
  billingWeek?: string | null;
  requiredAt?: string | null;
  mainProductionStart?: string | null;
  /** Dados compartilhados pelo panel — evita N× useQuery idêntico por item. */
  sharedProducts?: Array<{ id: string; name: string | null; color: string | null; group_id: string | null; category: string | null; active: boolean | null }>;
  sharedProductGroups?: Array<{ id: string; name: string | null; colors: unknown; is_color_agnostic: boolean | null }>;
  sharedStrapCatalog?: ArtisanalStrapCatalog | null;
  sharedStrapCatalogLoading?: boolean;
  /** Readiness de tiras já batcheado pelo painel. */
  sharedInternalStrapReadiness?: InternalStrapReadiness;
  /** Preview de estoque/consumo já batcheado pelo painel. */
  sharedStrapStockLines?: StrapStockLine[];
  sharedStrapStockLinesLoading?: boolean;
  sharedStrapStockLinesError?: boolean;
  sharedReferenceTerceirizacoes?: ReferenceTerceirizacao[];
  sharedReferenceTerceirizacoesLoading?: boolean;
  sharedReferenceTerceirizacoesFailed?: boolean;
  onRetrySharedReferenceTerceirizacoes?: () => void;
  /** Densidade do PV: quando o pai controla, item colapsa em linha-resumo. */
  isExpanded?: boolean;
  itemUiKey?: string;
  onToggleExpand?: (key: string) => void;
}

function parseSizeRange(sizes?: string | null, shoeCategory?: string | null): number[] {
  if (shoeCategory === 'Infantil' && (!sizes || sizes === '33-41' || sizes === '34-40')) {
    return Array.from({ length: 13 }, (_, i) => 21 + i);
  }
  if (sizes && sizes.includes('-')) {
    const [start, end] = sizes.split('-').map(Number);
    if (!isNaN(start) && !isNaN(end) && start <= end) {
      return Array.from({ length: end - start + 1 }, (_, i) => start + i);
    }
  }
  return [34, 35, 36, 37, 38, 39, 40];
}

const formatCurrency = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);

const EMPTY_VARIANTS_BY_REF = new Map<string, readonly ReferenceMaterialVariant[]>();
const EMPTY_STRAP_SOURCING_MAP = Object.freeze({}) as StrapSourcingMap;
const EMPTY_REFERENCE_NAPAS: readonly ReferenceStrapNapa[] = Object.freeze([]);
// Valor do seletor agrupado napa+cor (tira multicolor): "<napa>|<cor>".
const NAPA_COLOR_SEPARATOR = '|';

// Sentinela do seletor de material: Radix nao aceita SelectItem com value "",
// e nulo no item significa "material da propria ficha", que agora e escolha
// legitima e nao mais ausencia de escolha.
const SHEET_MATERIAL_OPTION = '__ficha__';

function materialBaseForStrap(strap: ReconcileStrapLineLike, inheritedBase?: string | null) {
  return resolveStrapMaterialBaseGroupId(strap, {
    referenceBaseGroupId: inheritedBase,
    selectedBaseGroupId: strap.base_group_id,
  });
}

function SaleOrderItemFormInner({ item, index, references, canRemove, isAdmin, onUpdate, onUpdateFields, onRemove, onCopyGradeFromPrevious, onSaveStateAndNavigate, isSelected, onToggleSelect, priceLookup, maxDiscountPct = 0, variantsByRef = EMPTY_VARIANTS_BY_REF, onColorIssueChange, onSheetMaterialSelectableChange, saleOrderId, saleOrderStatus, billingWeek, requiredAt, mainProductionStart, sharedProducts, sharedProductGroups, sharedStrapCatalog, sharedStrapCatalogLoading, sharedInternalStrapReadiness, sharedStrapStockLines, sharedStrapStockLinesLoading, sharedStrapStockLinesError, sharedReferenceTerceirizacoes, sharedReferenceTerceirizacoesLoading, sharedReferenceTerceirizacoesFailed, onRetrySharedReferenceTerceirizacoes, isExpanded: isExpandedProp, itemUiKey, onToggleExpand }: Props) {
  const densityControlled = typeof onToggleExpand === 'function' && !!itemUiKey;
  const isExpanded = densityControlled ? !!isExpandedProp : true;
  const [coverAlertOpen, setCoverAlertOpen] = useState(false);
  const [strapSnapAlertOpen, setStrapSnapAlertOpen] = useState(false);
  // Q25: "N tiras mantiveram a cor escolhida" após trocar a cor principal.
  const [keptStrapColorsNote, setKeptStrapColorsNote] = useState<string | null>(null);
  const qc = useQueryClient();
  const access = useAccessControl();
  const { canSeeFinancialValues } = access;
  const canCreateStrapColor = !!canSeeFinancialValues
    && !access.loading && (access.isAdmin || !access.permsLoading)
    && !!access.can?.('/estoque', 'create')
    && canUseQuickGroupVariantForRoles(access.roles || []);
  const productionExcluded = isProductionExcludedSaleOrderItem(item);
  const localStrapCatalogQuery = useArtisanalStrapCatalog(false, {
    includeLegacyHistory: false,
    // Painel sempre passa loading (mesmo false); ausência do prop = uso avulso.
    enabled: sharedStrapCatalogLoading === undefined,
  });
  const strapCatalog = sharedStrapCatalogLoading !== undefined
    ? sharedStrapCatalog
    : localStrapCatalogQuery.data;
  const strapCatalogLoading = sharedStrapCatalogLoading !== undefined
    ? !!sharedStrapCatalogLoading
    : localStrapCatalogQuery.isLoading;
  const fichas = item.fichas || 1;
  const setFichas = (v: number) => {
    const nextFichas = Math.max(1, v);
    const patch = {
      fichas: nextFichas,
      quantity: saleOrderItemQuantityFromGrade(item.grade, nextFichas),
    };
    if (onUpdateFields) onUpdateFields(index, patch);
    else {
      onUpdate(index, 'fichas', nextFichas);
      onUpdate(index, 'quantity', patch.quantity);
    }
  };

  // editColorsDialog removido — variante de cor não é mais editada no PV.
  const [strapResolutionOpen, setStrapResolutionOpen] = useState(false);
  // Cadastro comercial da tira COMPRADA PRONTA, aberto a partir da linha exata
  // que trava o salvamento. Não relaxa a regra do servidor (o PV segue exigindo
  // variante ativa); só evita que o operador tenha de caçar a pendência no hub.
  const [buyReadyGapTarget, setBuyReadyGapTarget] = useState<BuyReadyStrapGap | null>(null);
  const [strapColorCreateTarget, setStrapColorCreateTarget] = useState<{
    context: SaleOrderStrapColorCreateContext;
    referenceId: string;
    materialVariantId: string | null;
    itemId: string | null;
    itemSnapshot: SaleOrderItemFormData;
  } | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // Cadastro da COR PRINCIPAL (forração/cabedal) via a MESMA tela do Estoque
  // (ProductFormDialog), aberta como modal aqui no PV. Só o caminho da cor
  // principal usa isto. As tiras artesanais são materializadas automaticamente
  // pela intenção do PV; não abrem cadastro manual de produto neste formulário.
  const addProductMut = useAddProduct();
  const addComponentSheetMut = useAddComponentSheet();
  const [colorProductDialogOpen, setColorProductDialogOpen] = useState(false);
  const [colorProductGroupId, setColorProductGroupId] = useState<string | null>(null);
  const [colorProductColor, setColorProductColor] = useState('');

  // onSubmit do ProductFormDialog: insere o produto igual ao Estoque
  // (MaterialsTab.handleAdd) — valida, cria, cria ficha de componente quando o
  // grupo é auto_component_sheet, revalida o pool de cores e seleciona a cor nova.
  const handleCreateColorProduct = async (data: ProductFormData, createSheet?: boolean) => {
    const validated = ProductSchema.parse(data);
    const result = await addProductMut.mutateAsync(validated as any);
    const grp = (productGroups as any[]).find(g => g.id === data.group_id);
    if ((createSheet || grp?.auto_component_sheet) && result?.id) {
      try {
        await addComponentSheetMut.mutateAsync({
          product_id: result.id,
          dimensions_length: data.dimensions_length || 0,
          dimensions_width: data.dimensions_width || 0,
          dimensions_thickness: data.dimensions_thickness || 0,
          dimensions_unit: data.dimensions_unit || 'mm',
          yield_per_size: {},
          notes: '',
        });
      } catch (err) {
        console.error('Erro ao criar ficha de componente automática:', err);
      }
    }
    // Revalida os caches que alimentam as opções de cor do item.
    qc.invalidateQueries({ queryKey: ['products_for_colors'] });
    qc.invalidateQueries({ queryKey: ['group_supplier_materials_for_colors'] });
    qc.invalidateQueries({ queryKey: ['product_groups_colors'] });
    qc.invalidateQueries({ queryKey: ['products'] });
    // Seleciona a cor recém-criada no item (o form não edita cor → é a semeada).
    const createdColor = (data.color || colorProductColor || '').trim();
    if (createdColor) onUpdate(index, 'color', createdColor);
  };
  const prevRefId = useRef(item.reference_id);
  const isFirstRender = useRef(true);
  const previousStrapMaterialVariantRef = useRef({
    initialized: false,
    value: null as string | null,
  });
  const previousStrapMainColorRef = useRef({
    itemId: item.id || null,
    initialized: false,
    value: '',
    pendingChange: false,
    // Última cor principal já PROCESSADA — base da regra Q25 (tira multicolor
    // na cor antiga acompanha a nova). Só é gravada na 1ª mudança pendente,
    // então A→B→C antes do catálogo carregar compara contra A.
    previousValue: '',
  });
  // Latest-ref pattern: avoids stale closures when items are reordered (sortedIndices
  // in the parent shifts `index` between renders) without triggering effect re-runs.
  const latestRef = useRef({ index, onUpdate, onUpdateFields });
  latestRef.current = { index, onUpdate, onUpdateFields };

  const grade = item.grade as Record<string, number>;
  const selectedRef = references.find(r => r.id === item.reference_id);
  const referenceStrapDefinitions = useMemo(
    () => Array.isArray(selectedRef?.strap_colors)
      ? selectedRef.strap_colors as SaleOrderStrapResolutionLine[]
      : [],
    [selectedRef?.strap_colors],
  );
  // Tira multicolor que segue a referência escolhe também a NAPA, entre as napas
  // da referência — napa-base da ficha + variantes ativas (dono, 11/10/2026;
  // OB01 = NAPA SOFT + GLOW METALIC). Só consulta quando a ficha tem essa tira.
  const referenceHasNapaChoice = useMemo(
    () => referenceStrapDefinitions.some((line) => strapChoosesReferenceNapa(line)),
    [referenceStrapDefinitions],
  );
  const referenceNapasQuery = useReferenceStrapNapas(item.reference_id, referenceHasNapaChoice);
  const referenceNapas = referenceNapasQuery.data || EMPTY_REFERENCE_NAPAS;
  const itemDefaultNapa = itemDefaultNapaId(referenceNapas, item.material_variant_id);
  const orderedReferenceNapas = useMemo(
    () => orderNapasForItem(referenceNapas, itemDefaultNapa),
    [referenceNapas, itemDefaultNapa],
  );
  const preserveCommittedStrapSnapshot = !!item.id
    && isCommittedSaleOrderStrapSnapshotStatus(saleOrderStatus);
  // Cor e origem não seguem o snapshot estrutural: Aprovado e Em Produção
  // ainda salvam pelo writer, que enfileira item_updated. O fato físico
  // (consumo/recebimento) trava a linha mesmo nesses status.
  const strapFactsQuery = useStrapLinePhysicalFacts(saleOrderId, saleOrderStatus);
  const strapFactsByLine = strapFactsQuery.data;
  const strapPresentationDefinitions = useMemo(() => strapPresentationLines(
    Array.isArray(item.strap_colors)
      ? item.strap_colors as SaleOrderStrapPresentationLine[]
      : [],
    selectedRef?.strap_colors === undefined
      ? undefined
      : referenceStrapDefinitions as SaleOrderStrapPresentationLine[],
    preserveCommittedStrapSnapshot,
  ), [item.strap_colors, preserveCommittedStrapSnapshot, referenceStrapDefinitions, selectedRef?.strap_colors]);

  const gradeTotal = Object.values(grade).reduce((s, v) => s + (v || 0), 0);
  const totalPairs = gradeTotal * fichas;
  const itemTotal = totalPairs * (item.unit_price || 0);
  const pdv = selectedRef?.sale_price || 0;

  const { data: sheetSpecs } = useQuery({
    queryKey: ['sheet_specs_for_colors', item.reference_id],
    enabled: !!item.reference_id,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('technical_sheets')
        // variant_drives_*: quais componentes seguem o MATERIAL PRINCIPAL da
        // variante (mig 20261027120000). Sem eles a tela não consegue espelhar a
        // cascata do motor e ofereceria as cores do grupo errado.
        // upper_consumption + upper_consumption_per_size: preview de dublagem
        // usa calculateGradeBasedDm2 (nunca só o escalar — ver noScalarOnlyConsumption).
        .select('upper_material, upper_material_group_id, upper_material_product_id, upper_consumption, upper_consumption_per_size, dublagem_glue_id, lining_material, insole_material, lining_accessories, components_accessories, sole_group_id, sole_material, has_straps, variant_drives_upper, variant_drives_lining')
        .eq('id', item.reference_id!)
        .single();
      if (error) throw error;
      return data;
    },
    staleTime: 60_000,
  });

  /** dm² total de cabedal p/ preview de faces — grade × per-size, escalar só como fallback. */
  const upperDm2TotalForDublagem = useMemo(() => {
    if (!sheetSpecs) return 0;
    const perSize = (sheetSpecs as { upper_consumption_per_size?: Record<string, number> | null })
      .upper_consumption_per_size;
    const hasPerSize = perSize && Object.keys(perSize).length > 0;
    return calculateGradeBasedDm2(
      { grade, fichas, quantity: totalPairs },
      Number((sheetSpecs as { upper_consumption?: number | null }).upper_consumption) || 0,
      null,
      hasPerSize ? perSize : null,
    );
  }, [sheetSpecs, grade, fichas, totalPairs]);

  const { data: soleSizeRange } = useQuery({
    queryKey: ['sole_size_range_specific', sheetSpecs?.sole_group_id, sheetSpecs?.sole_material],
    enabled: !!sheetSpecs?.sole_group_id,
    queryFn: async () => {
      // Prioriza a VARIANTE específica configurada na ficha (sole_material).
      // Também retorna a classificação (tipo) do solado matched pro form
      // poder mostrar o badge contextual.
      const { data } = await supabase
        .from('products')
        .select('name, stock_grade, sole_classification')
        .eq('group_id', sheetSpecs!.sole_group_id!)
        .eq('category', 'Solado')
        .eq('active', true)
        .not('stock_grade', 'is', null);
      if (!data || data.length === 0) return null;

      const aggregate = (rows: typeof data): { sizeFrom: number; sizeTo: number; classification?: string } | null => {
        let minFrom: number | null = null;
        let maxTo: number | null = null;
        for (const row of rows) {
          const g = (row as any).stock_grade as Record<string, any> | null;
          if (!g) continue;
          const sf = g._size_from != null ? Number(g._size_from) : null;
          const st = g._size_to != null ? Number(g._size_to) : null;
          if (sf != null) minFrom = minFrom == null ? sf : Math.min(minFrom, sf);
          if (st != null) maxTo = maxTo == null ? st : Math.max(maxTo, st);
        }
        if (minFrom == null || maxTo == null || minFrom > maxTo) return null;
        return { sizeFrom: minFrom, sizeTo: maxTo };
      };

      const soleMat = (sheetSpecs?.sole_material || '').trim().toLowerCase();
      if (soleMat) {
        const matched = (data as any[]).filter(p => {
          const n = (p.name || '').toLowerCase().trim();
          if (!n) return false;
          if (n === soleMat) return true;
          for (const sep of [' ', '-', '/', '_']) {
            if (n.startsWith(soleMat + sep)) return true;
            if (soleMat.startsWith(n + sep)) return true;
          }
          return false;
        });
        const specificRange = aggregate(matched as typeof data);
        if (specificRange) {
          // Pega a classificação da primeira variante matched
          specificRange.classification = (matched[0] as any)?.sole_classification || 'tradicional';
          return specificRange;
        }
      }

      const fallback = aggregate(data);
      if (fallback) {
        fallback.classification = (data[0] as any)?.sole_classification || 'tradicional';
      }
      return fallback;
    },
    staleTime: 5 * 60_000,
  });

  const { data: soleConjugations = [] } = useQuery({
    queryKey: ['sole_size_conjugations', sheetSpecs?.sole_group_id],
    enabled: !!sheetSpecs?.sole_group_id,
    queryFn: async () => {
      const { data } = await (supabase as any)
        .from('sole_size_conjugations')
        .select('size_key, sizes, display_order')
        .eq('sole_group_id', sheetSpecs!.sole_group_id!)
        .order('display_order');
      return (data || []) as Array<{ size_key: string; sizes: number[]; display_order: number }>;
    },
    staleTime: 5 * 60_000,
  });

  // Grade size list — RANGE vem do SOLADO (fonte da verdade física).
  //
  // Decisão (2026-05): o solado define quais tamanhos podem ser produzidos.
  // Ficha técnica e PV refletem isso. Trigger no DB sincroniza ficha.sizes
  // automaticamente quando sole_group_id muda. Aqui usamos:
  //   1. soleSizeRange (stock_grade._size_from/_to)
  //   2. fallback: conjugações
  //   3. último fallback: ficha.sizes (caso solado não tenha range cadastrado)
  const SIZES = useMemo((): string[] => {
    let sf: number | null = soleSizeRange?.sizeFrom ?? null;
    let st: number | null = soleSizeRange?.sizeTo ?? null;

    if ((sf == null || st == null) && soleConjugations.length > 0) {
      const allSizes = soleConjugations.flatMap(c => c.sizes);
      if (allSizes.length > 0) {
        sf = sf ?? Math.min(...allSizes);
        st = st ?? Math.max(...allSizes);
      }
    }

    let baseSizes: string[];
    if (sf != null && st != null && sf <= st) {
      if (soleConjugations.length > 0) {
        const result: string[] = [];
        const added = new Set<string>();
        for (let s = sf; s <= st; s++) {
          const conj = soleConjugations.find(c => c.sizes.includes(s));
          if (conj) {
            if (!added.has(conj.size_key)) { result.push(conj.size_key); added.add(conj.size_key); }
          } else {
            result.push(String(s));
          }
        }
        baseSizes = result;
      } else {
        baseSizes = Array.from({ length: st - sf + 1 }, (_, i) => String(sf! + i));
      }
    } else {
      baseSizes = parseSizeRange(selectedRef?.sizes, selectedRef?.shoe_category).map(String);
    }

    // Audit visual #15 (CRÍTICO): preservar tamanhos do grade original que
    // estão FORA do range atual do solado. Antes esses pares ficavam invisíveis
    // no editor — ao salvar com matriz "vazia", o usuário sobrescrevia e perdia
    // a distribuição original. Agora mesclamos: range atual primeiro, depois
    // tamanhos órfãos (do grade salvo) ordenados numericamente.
    const gradeKeys = Object.keys(grade || {}).filter(
      k => Number(grade[k]) > 0 && !baseSizes.includes(k),
    );
    if (gradeKeys.length === 0) return baseSizes;

    // Tamanhos órfãos: ordena pelo número inicial (suporta "33/34")
    const orphanSorted = gradeKeys.sort((a, b) => {
      const na = Number(a.split('/')[0]) || 0;
      const nb = Number(b.split('/')[0]) || 0;
      return na - nb;
    });

    // Merge inteligente: insere os órfãos na ordem numérica correta entre baseSizes
    const merged: string[] = [];
    const allKeys = [...baseSizes, ...orphanSorted];
    const seen = new Set<string>();
    for (const k of allKeys.sort((a, b) => {
      const na = Number(a.split('/')[0]) || 0;
      const nb = Number(b.split('/')[0]) || 0;
      return na - nb;
    })) {
      if (!seen.has(k)) { merged.push(k); seen.add(k); }
    }
    return merged;
  }, [soleSizeRange, soleConjugations, selectedRef?.sizes, selectedRef?.shoe_category, grade]);

  // Set de keys que vêm do grade salvo mas NÃO fazem parte do range atual do
  // SOLADO. Pode acontecer se o solado teve seu range alterado depois do PV
  // ser criado — preservamos visualmente pra não perder a distribuição original.
  const orphanSizes = useMemo(() => {
    let sf = soleSizeRange?.sizeFrom;
    let st = soleSizeRange?.sizeTo;
    if ((sf == null || st == null) && soleConjugations.length > 0) {
      const allSizes = soleConjugations.flatMap(c => c.sizes);
      if (allSizes.length > 0) {
        sf = sf ?? Math.min(...allSizes);
        st = st ?? Math.max(...allSizes);
      }
    }
    if (sf == null || st == null) return new Set<string>();
    const baseRangeKeys = new Set<string>();
    if (soleConjugations.length > 0) {
      for (let s = sf; s <= st; s++) {
        const conj = soleConjugations.find(c => c.sizes.includes(s));
        if (conj) baseRangeKeys.add(conj.size_key);
        else baseRangeKeys.add(String(s));
      }
    } else {
      for (let s = sf; s <= st; s++) baseRangeKeys.add(String(s));
    }
    return new Set(
      Object.keys(grade || {}).filter(k => Number(grade[k]) > 0 && !baseRangeKeys.has(k)),
    );
  }, [soleSizeRange, soleConjugations, grade]);

  // colorVariants removido — variante de cor sai do escopo da ficha técnica.
  // As cores disponíveis vêm dos produtos ativos dos grupos efetivos. O campo
  // legado `available_colors` não governa novos itens.

  const activeMaterialVariants = variantsByRef.get(item.reference_id || '') ?? [];
  const selectedMaterialVariant = activeMaterialVariants.find(v => v.id === item.material_variant_id);

  const { data: fetchedProducts = [] } = useQuery({
    queryKey: ['products_for_colors'],
    enabled: sharedProducts === undefined,
    queryFn: async () => {
      // Inclui inativos para distinguir pin legado desativado de produto ainda
      // válido. Os resolvers ignoram o primeiro e continuam pelo grupo/ficha;
      // a enumeração de cores aceita somente produtos ativos.
      const { data } = await supabase.from('products').select('id, name, color, group_id, category, active');
      return data || [];
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
  });
  const allProducts = sharedProducts ?? fetchedProducts;

  const { data: fetchedProductGroups = [] } = useQuery({
    queryKey: ['product_groups_colors'],
    enabled: sharedProductGroups === undefined,
    queryFn: async () => {
      const { data } = await supabase.from('product_groups').select('id, name, colors, is_color_agnostic');
      return data || [];
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
  });
  const productGroups = sharedProductGroups ?? fetchedProductGroups;

  // Resolve o group_id da cor principal do item — usado pra cadastrar a cor
  // do material no ProductFormDialog. Prioriza a variante explicitamente
  // selecionada; sem variante, resolve UMA família canônica da ficha. Retorna
  // null quando não consegue identificar a família (UI
  // esconde o botão "+ Cadastrar" nesse caso).
  const mainGroupForNewColor = useMemo<{ id: string; name: string } | null>(() => {
    if (item.material_variant_id) {
      const variant = activeMaterialVariants.find(v => v.id === item.material_variant_id);
      // A variante selecionada governa um único componente: cabedal primeiro;
      // quando ele não foi delegado/preenchido, forração. Retornar null aqui é
      // intencional — cair no pool legado ofereceria cores de outro componente.
      return resolveMaterialVariantColorGroup({
        variant,
        sheet: sheetSpecs,
        products: allProducts,
        groups: productGroups,
      });
    }
    return resolveSheetCommercialColorGroup({
      sheet: sheetSpecs,
      groups: productGroups,
    });
  }, [item.material_variant_id, activeMaterialVariants, allProducts, sheetSpecs, productGroups]);

  // Opções do seletor "Material". Regra do dono (21/08/2026): cadastrar
  // variante NÃO substitui o material principal da ficha, apenas acrescenta uma
  // opção no PV. `sheetBaseGroup` é a família da PRÓPRIA ficha, sempre;
  // `baseCoveredByVariant` diz se alguma variante já resolve para ela (por
  // GRUPO efetivo, não por nome). ⚠ A aba Variantes da ficha mostra a prévia
  // deste seletor com a MESMA função — não monte a lista à parte aqui.
  const materialOptions = useMemo(
    () => buildSaleOrderMaterialOptions({
      sheet: sheetSpecs,
      variants: activeMaterialVariants,
      products: allProducts,
      groups: productGroups,
    }),
    [sheetSpecs, activeMaterialVariants, allProducts, productGroups],
  );
  const sheetBaseGroup = materialOptions.sheetBaseGroup;
  const baseCoveredByVariant = materialOptions.baseCoveredByVariant;

  // ── Cor não cadastrada (BLOQUEIA salvar o PV) ────────────────────────────
  // Materiais de área (cabedal/forração) cuja cor principal NÃO tem produto no
  // grupo (gerido por cor) → débito PULA (vira ruptura). Carrega o group_id pra
  // cadastrar inline. Fonte única do aviso amarelo + do report ao pai.
  //
  // VARIANT-AWARE (2026-07): com variante de material no item, o gate valida os
  // grupos que a variante REALMENTE resolve (grupo da variante > grupo da ficha)
  // — antes validava sempre o grupo da ficha, deixando passar cor inexistente no
  // grupo trocado pela variante (e vice-versa). Componente com produto PINADO na
  // variante (legado) fica fora: o débito baixa aquele produto exato, a cor do
  // item não participa da resolução. Palmilha NÃO entra no gate bloqueante: a
  // cor dela pode vir de mapeamento (technical_sheet_palmilha_colors), que este
  // form não carrega — checar a cor do item direto geraria bloqueio falso.
  const coverColorIssues = useMemo<{ name: string; groupId: string }[]>(() => {
    const color = (item.color || '').trim().toLowerCase();
    if (!color) return [];
    const sel = item.material_variant_id
      ? activeMaterialVariants.find(v => v.id === item.material_variant_id)
      : undefined;
    type ColorTarget = { name?: string; groupId?: string };
    // Espelha a precedência dos resolvers SQL: pin de produto legado > grupo do
    // slot > MATERIAL PRINCIPAL da variante (só nos slots que a ficha liberou) >
    // grupo da ficha. Sem o material principal aqui, variante criada só com ele
    // caía no grupo da FICHA e a tela avisava a cor errada.
    const resolveTarget = (
      pinProductId: string | null | undefined,
      variantGroupId: string | null | undefined,
      drivenByMain: boolean,
      sheetName: string | null | undefined,
    ): ColorTarget | null => {
      if (findActiveMaterialVariantProduct(allProducts, pinProductId)) {
        return null; // pin ativo: produto fixo, sem resolução por cor
      }
      if (variantGroupId) return { groupId: variantGroupId };
      if (drivenByMain && sel?.main_material_group_id) return { groupId: sel.main_material_group_id };
      const nm = (sheetName || '').trim();
      return nm ? { name: nm } : null;
    };
    const targets = [
      resolveTarget(sel?.upper_material_product_id, sel?.upper_material_group_id,
        !!(sheetSpecs as any)?.variant_drives_upper, sheetSpecs?.upper_material),
      resolveTarget(sel?.lining_material_product_id, sel?.lining_material_group_id,
        !!(sheetSpecs as any)?.variant_drives_lining, sheetSpecs?.lining_material),
    ].filter(Boolean) as ColorTarget[];
    const out: { name: string; groupId: string }[] = [];
    const seen = new Set<string>();
    for (const t of targets) {
      const grp = t.groupId
        ? (productGroups as any[]).find((g: any) => g.id === t.groupId)
        : (productGroups as any[]).find((g: any) => (g.name || '').trim().toLowerCase() === String(t.name).toLowerCase());
      if (!grp || seen.has(grp.id)) continue;
      seen.add(grp.id);
      if (grp.is_color_agnostic) continue; // material base (EVA/cola): cor não se aplica
      const groupProds = (allProducts as any[]).filter((p: any) => p.group_id === grp.id && p.active !== false);
      const colorManaged = groupProds.some((p: any) => (p.color || '').trim() !== '');
      if (!colorManaged) continue; // grupo sem cores = genérico → débito ok
      const hasColor = groupProds.some((p: any) => (p.color || '').trim().toLowerCase() === color);
      if (!hasColor) out.push({ name: grp.name || String(t.name || ''), groupId: grp.id });
    }
    return out;
  }, [item.color, item.material_variant_id, activeMaterialVariants, sheetSpecs, productGroups, allProducts]);

  // O Cabedal define a origem principal de cor/material quando existe. Ele não
  // desabilita as tiras: referências mistas precisam preservar os dois consumos.
  // A ausência real de Cabedal continua sendo usada apenas para a regra especial
  // em que linhas `reference_base` herdam a Forração.
  const modelHasCabedal = !!String(sheetSpecs?.upper_material || '').trim()
    || !!sheetSpecs?.upper_material_group_id
    || !!findActiveMaterialVariantProduct(allProducts, sheetSpecs?.upper_material_product_id);
  const referenceBaseMaterialDirect = modelHasCabedal ? 'o Cabedal' : 'a Forração';
  const referenceBaseMaterialWithArticle = modelHasCabedal ? 'do Cabedal' : 'da Forração';
  const hasStrapsEffective = useMemo(() => {
    const itemStraps = Array.isArray(item.strap_colors) ? item.strap_colors : [];
    return itemStraps.length > 0
      || !!selectedRef?.has_straps
      || referenceStrapDefinitions.length > 0;
  }, [item.strap_colors, referenceStrapDefinitions, selectedRef?.has_straps]);
  const hasFollowMainReferenceBaseStraps = strapPresentationDefinitions.some(
    (strap) => strapIdentityBasis(strap) === 'reference_base'
      && strapColorMode(strap) === 'follow_main'
      && strap.pv_origem !== 'sku_acabado',
  );

  // Snapshot de atendimento por UUID da linha técnica. Nas tiras artesanais a
  // origem interna é derivada da intenção do PV; em grupo acabado permanece fixa
  // em buy_ready. O mapa completo continua preservado ao editar pedidos antigos.
  // Não materialize variante/catálogo aqui: abandonar o rascunho deixaria órfãos.
  // Essa escrita pertence exclusivamente ao writer atômico do salvamento.
  const strapSourcingMap = item.strap_sourcing || EMPTY_STRAP_SOURCING_MAP;
  const latestStrapSourcingMapRef = useRef(strapSourcingMap);
  latestStrapSourcingMapRef.current = strapSourcingMap;
  // Painel bate preview em lote; uso avulso (mobile/testes) mantém o hook unitário.
  const usesSharedStrapStockLines = sharedStrapStockLines !== undefined;
  const localStrapStockLinesQuery = useStrapStockLines(
    {
      saleOrderId,
      saleOrderItemId: item.id || null,
      referenceId: item.reference_id,
      materialVariantId: item.material_variant_id,
      itemColor: item.color,
      // Histórico usa o snapshot integral salvo; somente itens editáveis usam
      // a estrutura atual reconciliada da ficha.
      strapColors: strapPresentationDefinitions,
      strapSourcing: strapSourcingMap,
      quantity: item.quantity,
      grade: item.grade,
      billingWeek,
      mainProductionStart,
      requiredAt,
    },
    hasStrapsEffective && !usesSharedStrapStockLines,
  );
  const strapLines = usesSharedStrapStockLines
    ? (sharedStrapStockLines || [])
    : (localStrapStockLinesQuery.data || []);
  const strapLinesLoading = usesSharedStrapStockLines
    ? !!sharedStrapStockLinesLoading
    : localStrapStockLinesQuery.isLoading;
  const strapLinesError = usesSharedStrapStockLines
    ? !!sharedStrapStockLinesError
    : localStrapStockLinesQuery.isError;
  const strapResolutionQuery = useSaleOrderStrapResolution(
    {
      referenceId: item.reference_id,
      materialVariantId: item.material_variant_id,
      itemColor: item.color,
      quantity: item.quantity,
      grade: item.grade,
      strapColors: strapPresentationDefinitions,
    },
    hasStrapsEffective,
  );
  const strapLineByKey = useMemo(
    () => new Map(strapLines.map((l) => [l.key, l])),
    [strapLines],
  );

  // ── Trava: tira que não gera consumo, OC nem OS (mesma regra do motor) ──
  // Só linhas novas/alteradas travam (igual ao gatilho do banco); o snapshot
  // já congelado de um PV aprovado não é revalidado aqui.
  const initialStrapLinesRef = useRef(Array.isArray(item.strap_colors) ? item.strap_colors : []);
  const viabilityLines = useMemo(
    () => (Array.isArray(item.strap_colors) ? item.strap_colors as unknown as Array<Record<string, unknown>> : []),
    [item.strap_colors],
  );
  const viabilityEnabled = !strapColorOriginLockReason({ status: saleOrderStatus })
    && !productionExcluded
    && viabilityLines.length > 0;
  const strapViabilityQuery = useQuery({
    queryKey: ['strap_line_viability', 'pv', JSON.stringify(viabilityLines), JSON.stringify(strapSourcingMap)],
    enabled: viabilityEnabled,
    staleTime: 30_000,
    // Cadastro do que falta abre em outra aba: ao voltar, revalida esta linha.
    refetchOnWindowFocus: true,
    queryFn: () => checkStrapLinesViability({ lines: viabilityLines, scope: 'pv', sourcing: strapSourcingMap }),
  });
  const viabilityByLine = useMemo(() => {
    const map = new Map<string, StrapLineViability>();
    if (!viabilityEnabled) return map;
    for (const row of strapViabilityQuery.data ?? []) if (row.line_id) map.set(row.line_id, row);
    return map;
  }, [strapViabilityQuery.data, viabilityEnabled]);
  const strapViabilityBlocking = useMemo<StrapViabilityIssue[]>(() => {
    if (!viabilityEnabled) return [];
    const changed = item.id
      ? changedStrapLineIds(initialStrapLinesRef.current as unknown as Array<Record<string, unknown>>, viabilityLines)
      : null;
    return (strapViabilityQuery.data ?? [])
      .filter((row) => !row.viable && (!changed || (row.line_id ? changed.has(row.line_id) : true)))
      .map((row) => issueFromLine(row, {
        kind: 'pv',
        sale_order_id: null,
        sale_order_item_id: item.id ?? null,
        item_color: item.color ?? null,
        ref: selectedRef?.name ?? null,
      }));
  }, [item.color, item.id, selectedRef?.name, strapViabilityQuery.data, viabilityEnabled, viabilityLines]);
  const [strapViabilityFix, setStrapViabilityFix] = useState<{ issue: StrapViabilityIssue; related: StrapViabilityIssue[] } | null>(null);
  // Troca a origem de UMA tira (Prestador × Comprar pronto) gravando origem e
  // sourcing no mesmo setState. Usado pelo seletor e pela correção da trava.
  const applyStrapPvOrigem = (strap: SaleOrderItemStrap, next: StrapPvOrigemChoice) => {
    const measureForOrigin = strapCatalog?.measures.find((entry) => entry.id === strap.measure_id);
    const originRejection = strapOriginChangeRejection({
      identity_basis: strapIdentityBasis(strap),
      typeName: strapCatalog?.types.find((entry) => entry.id === strap.strap_type_id)?.name,
      widthMm: measureForOrigin?.finished_width_mm,
      groupName: strap.group_name,
      measureName: measureForOrigin?.display_name,
    }, next);
    if (originRejection) {
      toast.error(originRejection);
      return;
    }
    const snapshotStraps = (item.strap_colors as SaleOrderItemStrap[]) || [];
    const lineKey = technicalStrapLineId(strap);
    // D2: a tira mantém a napa e a cor que já tem.
    const updated = snapshotStraps.map((entry) => {
      if (technicalStrapLineId(entry) !== lineKey) return entry;
      return { ...entry, pv_origem: next };
    });
    if (lineKey && next === 'sku_acabado' && !isPurchasedReadyStrap(strap)) {
      // Comprar pronto só registra napa · cor + metros;
      // o save recalcula os metros e não cria SKU.
      // Sem color_id UUID o precheck do banco recusa —
      // não congela sourcing incompleto.
      const candidate = buyReadyStrapSourcing(
        strap,
        strapLineByKey.get(lineKey),
      );
      if (!candidate.color_id) {
        if (onUpdateFields) {
          onUpdateFields(index, { strap_colors: updated });
        } else {
          onUpdate(index, 'strap_colors', updated);
        }
        toast.error(
          'Defina a cor canônica da tira antes de escolher Comprar pronto.',
        );
        return;
      }
      const nextSourcing = setStrapSourcing(
        strapSourcingMap,
        lineKey,
        candidate,
      );
      if (onUpdateFields) {
        onUpdateFields(index, {
          strap_colors: updated,
          strap_sourcing: nextSourcing,
        });
      } else {
        onUpdate(index, 'strap_colors', updated);
        onUpdate(index, 'strap_sourcing', nextSourcing);
      }
      // Napa em Comprar pronto não abre cadastro Hub
      // (45300 so-registra). STRASS usa outro caminho.
      return;
    }
    // Prestador: grava origem e sourcing no mesmo
    // setState pra o save ler pv_origem coerente.
    if (lineKey && !isPurchasedReadyStrap(strap)) {
      const nextSourcing = setInternalStrapSourcing(
        strapSourcingMap,
        lineKey,
        strapPreviewIdentityFromLine(
          strapLineByKey.get(lineKey),
          strap.color_id,
        ),
        strap.color_id,
      );
      if (onUpdateFields) {
        onUpdateFields(index, {
          strap_colors: updated,
          strap_sourcing: nextSourcing,
        });
      } else {
        onUpdate(index, 'strap_colors', updated);
        onUpdate(index, 'strap_sourcing', nextSourcing);
      }
    } else if (onUpdateFields) {
      onUpdateFields(index, { strap_colors: updated });
    } else {
      onUpdate(index, 'strap_colors', updated);
    }
  };
  // O cadastro é assíncrono. Um retorno não pode colorir outra posição/item
  // caso o pedido ou a ficha tenham mudado enquanto o modal estava aberto.
  const latestStrapColorContextRef = useRef({
    item, strapPresentationDefinitions, strapLineByKey, preserveCommittedStrapSnapshot,
  });
  latestStrapColorContextRef.current = {
    item, strapPresentationDefinitions, strapLineByKey, preserveCommittedStrapSnapshot,
  };
  // A linha `reference_base` sem `strap_sourcing` (todo item novo) nunca chega a
  // `blocked` no bloco de Origem abaixo — `effective` é null —, então o cadastro
  // faltando da napa-base só aparecia como texto cru do Postgres DEPOIS de o PV
  // inteiro ser montado. O painel bate o diagnose em lote; aqui só lê o mapa.
  const needsInternalStrapReadiness = hasStrapsEffective
    && hasFollowMainReferenceBaseStraps
    && !preserveCommittedStrapSnapshot;
  const internalStrapReadiness: InternalStrapReadiness = needsInternalStrapReadiness
    ? (sharedInternalStrapReadiness || READY_FALLBACK)
    : READY_FALLBACK;
  const canonicalStrapColorByKey = useMemo(() => {
    const candidates = new Map<string, Set<string>>();
    const add = (label: string | null | undefined, colorId: string) => {
      const key = normalizeStrapColorKey(label);
      if (!key) return;
      const ids = candidates.get(key) || new Set<string>();
      ids.add(colorId);
      candidates.set(key, ids);
    };
    (strapCatalog?.colors || [])
      .filter((color) => color.active)
      .forEach((color) => add(color.name, color.id));
    (strapCatalog?.aliases || [])
      .filter((alias) => alias.status === 'approved')
      .forEach((alias) => add(alias.alias, alias.canonical_color_id));

    const unique = new Map<string, { id: string; name: string }>();
    candidates.forEach((ids, key) => {
      if (ids.size !== 1) return;
      const id = Array.from(ids)[0];
      const color = strapCatalog?.colors.find((entry) => entry.id === id && entry.active);
      if (color) unique.set(key, color);
    });
    return unique;
  }, [strapCatalog?.aliases, strapCatalog?.colors]);
  const canonicalMainStrapColor = canonicalStrapColorByKey.get(
    normalizeStrapColorKey(item.color),
  );
  // Comprar pronto (spec tira-comprar-pronto-so-registra): napa · cor da própria
  // tira + metros. Em follow_main a cor canônica do cabedal vence; se ela ainda
  // não resolveu no catálogo, usa o color_id já congelado na linha / preview —
  // senão o sourcing nasce buy_ready sem UUID e o precheck do banco recusa com
  // "Tira sem cor/variante canonica congelada no PV".
  const buyReadyStrapSourcing = (
    strap: ReconcileStrapLineLike & { color_id?: string | null; base_group_name?: string | null },
    preview: StrapStockLine | undefined,
  ) => {
    const colorId = strapColorMode(strap) === 'follow_main'
      ? canonicalMainStrapColor?.id || strap.color_id || preview?.colorId || null
      : strap.color_id || preview?.colorId || null;
    return buyReadyStrapSourcingFromPreview(preview, colorId, {
      baseGroupId: materialBaseForStrap(strap, preview?.baseGroupId),
      baseGroupName: strap.base_group_name || preview?.baseGroupName || null,
      grossRequiredM: buyReadyStrapRequiredM(strap, item.grade, item.fichas),
    });
  };
  const strapStructuralContext = useMemo(() => {
    // A ficha publicada é a autoridade estrutural. O snapshot do item conserva
    // somente escolhas comerciais (como cor) e pode ser legado/incompleto.
    const straps = referenceStrapDefinitions;
    let issueCount = 0;
    const resolvedBaseGroups = new Set<string>();
    let requiresReferenceBase = false;
    let hasPurchasedReady = false;
    straps.forEach((strap) => {
      const lineId = technicalStrapLineId(strap);
      const resolvedLine = lineId ? strapLineByKey.get(lineId) : undefined;
      const resolvedBaseGroupId = materialBaseForStrap(strap, resolvedLine?.baseGroupId);
      const identityBasis = strapIdentityBasis(strap);
      const usesReferenceBase = identityBasis === 'reference_base';
      const usesFinishedGroup = identityBasis === 'finished_product_group';
      requiresReferenceBase ||= usesReferenceBase;
      hasPurchasedReady ||= usesFinishedGroup;
      const stockGroupId = purchasedReadyStockGroupId(strap);
      const identityGroupResolved = usesFinishedGroup
        ? !!stockGroupId
        : strapMaterialMode(strap) === 'select_on_order'
          ? Array.isArray(strap.allowed_material_group_ids) && strap.allowed_material_group_ids.some(isUuid)
          : isUuid(resolvedBaseGroupId);
      const canonicalMeasure = isUuid(strap.measure_id)
        ? strapCatalog?.measures.find((entry) => entry.id === strap.measure_id && entry.active !== false)
        : null;
      const measureResolved = isUuid(strap.strap_type_id)
        && !!canonicalMeasure
        && canonicalMeasure.strap_type_id === strap.strap_type_id;
      const canonicalIdsMissing = !isUuid(strap.measure_id) || !isUuid(strap.strap_type_id);
      if (!usesFinishedGroup && isUuid(resolvedBaseGroupId)) {
        resolvedBaseGroups.add(resolvedBaseGroupId);
      }
      // Enquanto o preview carrega, só a ausência já conhecida da medida abre
      // a pendência; isso evita piscar o CTA em fichas canônicas.
      // Grupo de estoque da tira pronta dispensa medida/família do Hub.
      if (!stockGroupId && (canonicalIdsMissing
          || (!strapCatalogLoading && !measureResolved)
          || (!strapLinesLoading && !identityGroupResolved))) issueCount += 1;
    });
    return {
      hasIssue: issueCount > 0,
      issueCount,
      suggestedBaseGroupId: resolvedBaseGroups.size === 1
        ? Array.from(resolvedBaseGroups)[0]
        : null,
      requiresReferenceBase,
      hasPurchasedReady,
    };
  }, [
    referenceStrapDefinitions,
    strapCatalog?.measures,
    strapCatalogLoading,
    strapLineByKey,
    strapLinesLoading,
  ]);

  // Tira comprada pronta sem variante Hub: o prepare recusa o save. Vale para
  // grupo acabado (STRASS) e para a exceção Comprar pronto no PV (sku_acabado).
  const hasPurchasedReadyStrapLine = useMemo(
    () => ((item.strap_colors as SaleOrderStrapResolutionLine[]) || [])
      .some((strap) => strapLineNeedsBuyReadyHubCadastro(strap)),
    [item.strap_colors],
  );
  const { data: strapCatalogDiagnostics } = useArtisanalStrapCatalogDiagnostics(
    hasPurchasedReadyStrapLine && !!strapCatalog?.capabilities.manage_strap_catalog,
  );
  const buyReadyStrapGaps = useMemo(
    () => listBuyReadyStrapGaps(
      (item.strap_colors as SaleOrderStrapResolutionLine[]) || [],
      strapCatalog,
      strapCatalogDiagnostics,
    ),
    [item.strap_colors, strapCatalog, strapCatalogDiagnostics],
  );
  const buyReadyGapByLineId = useMemo(
    () => new Map(buyReadyStrapGaps.map((gap) => [gap.lineId, gap] as const)),
    [buyReadyStrapGaps],
  );

  // A linha técnica por grupo acabado não oferece uma decisão de origem: assim
  // que cor e variante canônicas resolvem, congela buy_ready no snapshot do PV.
  useEffect(() => {
    // Origem histórica comprometida só muda no writer após edição explícita;
    // hidratar a tela não pode criar demanda/reserva nova.
    if (preserveCommittedStrapSnapshot) return;
    const fixed = (item.strap_colors || [])
      .filter((strap) => isPurchasedReadyStrap(strap));
    if (fixed.length === 0) return;
    let next = strapSourcingMap;
    let changed = false;
    fixed.forEach((strap) => {
      const lineId = technicalStrapLineId(strap);
      const line = lineId ? strapLineByKey.get(lineId) : undefined;
      const colorId = line?.colorId || strap.color_id || null;
      if (!lineId || !line?.strapVariantId || !colorId || !line.canBuyReady) return;
      const candidate = {
        source_mode: 'buy_ready' as const,
        color_id: colorId,
        strap_variant_id: line.strapVariantId,
        recipe_id: null,
        gross_required_m: line.strapRequiredM,
        required_at: line.requiredAt,
        main_production_start: line.mainProductionStart,
        schedule_revision: line.scheduleRevision,
      };
      const current = next[lineId];
      if (current && Object.entries(candidate).every(
        ([key, value]) => current[key as keyof typeof current] === value,
      )) return;
      next = setStrapSourcing(next, lineId, candidate);
      changed = true;
    });
    if (changed) latestRef.current.onUpdate(latestRef.current.index, 'strap_sourcing', next);
  }, [item.strap_colors, preserveCommittedStrapSnapshot, strapLineByKey, strapSourcingMap]);

  // Pin automático do SKU da tira pronta: (1) único ativo no grupo sem medida
  // Hub; (2) cor canônica resolve um único produto (writer 49800).
  useEffect(() => {
    if (preserveCommittedStrapSnapshot || !strapCatalog) return;
    const straps = item.strap_colors || [];
    let nextStraps = straps;
    let nextSourcing = strapSourcingMap;
    let changed = false;
    straps.forEach((strap, sIdx) => {
      const groupId = purchasedReadyStockGroupId(strap);
      if (!groupId) return;
      const lineId = technicalStrapLineId(strap);
      const pinned = (strap as { finished_product_id?: string | null }).finished_product_id
        || getStrapSourcingSelection(nextSourcing, lineId)?.finished_product_id;
      const needsSkuPath = !isUuid(strap.measure_id) || !isUuid(strap.strap_type_id);
      let product = null as ReturnType<typeof purchasedReadySkusForGroup>[number] | null;
      let colorId: string | null = null;
      if (needsSkuPath) {
        const skus = purchasedReadySkusForGroup(strapCatalog, groupId);
        if (skus.length !== 1) return;
        product = skus[0];
        colorId = strapCatalog.colors.find((entry) =>
          entry.active && entry.name.trim().toUpperCase() === String(product?.color || '').trim().toUpperCase(),
        )?.id || null;
      } else {
        colorId = strap.color_id || null;
        if (!colorId) return;
        product = purchasedReadyStrapProductForColor(strapCatalog, groupId, colorId);
        if (!product) return;
      }
      if (!product || pinned === product.id) return;
      const snapshotIndex = lineId
        ? nextStraps.findIndex((entry) => technicalStrapLineId(entry) === lineId)
        : sIdx;
      if (snapshotIndex < 0) return;
      nextStraps = nextStraps.map((entry, index) => index === snapshotIndex ? {
        ...entry,
        finished_product_id: product!.id,
        color: product!.color || product!.name || entry.color,
        color_id: colorId || entry.color_id,
      } : entry);
      nextSourcing = setStrapSourcing(nextSourcing, lineId, {
        source_mode: 'buy_ready',
        color_id: colorId,
        strap_variant_id: null,
        finished_product_id: product.id,
        recipe_id: null,
        gross_required_m: buyReadyStrapRequiredM(strap, item.grade, item.fichas),
      });
      changed = true;
    });
    if (!changed) return;
    const current = latestRef.current;
    if (current.onUpdateFields) current.onUpdateFields(current.index, { strap_colors: nextStraps, strap_sourcing: nextSourcing });
    else {
      current.onUpdate(current.index, 'strap_colors', nextStraps);
      current.onUpdate(current.index, 'strap_sourcing', nextSourcing);
    }
  }, [item.fichas, item.grade, item.strap_colors, preserveCommittedStrapSnapshot, strapCatalog, strapSourcingMap]);

  // Hub origem_padrao + pv_origem → source_mode do motor (internal | buy_ready).
  useEffect(() => {
    if (preserveCommittedStrapSnapshot) return;
    if (!strapCatalog?.measures?.length) return;
    const straps = (item.strap_colors as SaleOrderItemStrap[]) || [];
    if (straps.length === 0) return;
    let next = strapSourcingMap;
    let changed = false;
    for (const strap of straps) {
      const lineId = technicalStrapLineId(strap);
      if (!lineId) continue;
      // Identidade acabada já congela buy_ready no efeito acima.
      if (isPurchasedReadyStrap(strap)) continue;
      const measure = strapCatalog.measures.find((entry) => entry.id === strap.measure_id);
      if (measure?.origem_padrao == null || measure.origem_padrao === '') continue;
      const effective = resolveEffectiveStrapPvOrigem(strap, measure);
      const mode = sourceModeForEffectiveOrigem(effective);
      if (!mode) continue;
      const current = getStrapSourcingOverride(next, lineId);
      const line = strapLineByKey.get(lineId);
      if (mode === 'buy_ready') {
        const colorId = line?.colorId || strap.color_id || null;
        // Comprar pronto de napa só registra napa · cor + metros (spec
        // tira-comprar-pronto-so-registra): cor da própria tira, sem SKU.
        if (strap.pv_origem === 'sku_acabado' && !isPurchasedReadyStrap(strap)) {
          const candidate = buyReadyStrapSourcing(strap, line);
          if (!candidate.color_id) continue;
          if (strapSourcingFieldsEqual(getStrapSourcingSelection(next, lineId), candidate)) continue;
          next = setStrapSourcing(next, lineId, candidate);
        } else {
          if (!line?.strapVariantId || !colorId || !line.canBuyReady) continue;
          const candidate = {
            source_mode: 'buy_ready' as const,
            color_id: colorId,
            strap_variant_id: line.strapVariantId,
            recipe_id: null,
            gross_required_m: line.strapRequiredM,
            required_at: line.requiredAt,
            main_production_start: line.mainProductionStart,
            schedule_revision: line.scheduleRevision,
          };
          if (strapSourcingFieldsEqual(getStrapSourcingSelection(next, lineId), candidate)) continue;
          next = setStrapSourcing(next, lineId, candidate);
        }
      } else {
        const candidate = internalStrapSourcingFromPreview(
          strapPreviewIdentityFromLine(line, strap.color_id),
          strap.color_id,
        );
        const selection = getStrapSourcingSelection(next, lineId);
        if (candidate) {
          // Variante gravada só vence se ainda for da mesma napa · cor.
          if (isUuid(selection?.strap_variant_id)
            && selection.strap_variant_id !== candidate.strap_variant_id
            && storedStrapVariantMatchesIdentity(selection, candidate)) continue;
          if (strapSourcingFieldsEqual(selection, candidate)) continue;
          next = setStrapSourcing(next, lineId, candidate);
        } else {
          if (current === 'internal') continue;
          next = setStrapSourcing(next, lineId, 'internal');
        }
      }
      changed = true;
    }
    if (changed) latestRef.current.onUpdate(latestRef.current.index, 'strap_sourcing', next);
  }, [
    canonicalMainStrapColor?.id,
    item.fichas,
    item.grade,
    item.strap_colors,
    preserveCommittedStrapSnapshot,
    strapCatalog?.measures,
    strapLineByKey,
    strapSourcingMap,
  ]);

  // Origem interna escolhida (Hub, seletor ou "Todas fazer") sem o UUID
  // da variante: o preview devolve `variant_identity_not_persisted`. Completa
  // com a identidade já resolvida — o mesmo contrato do buy_ready acima.
  useEffect(() => {
    if (preserveCommittedStrapSnapshot) return;
    const { map, changed } = hydrateInternalStrapSourcingMap(
      strapSourcingMap,
      (lineId) => {
        const strap = ((item.strap_colors as SaleOrderItemStrap[]) || [])
          .find((entry) => technicalStrapLineId(entry) === lineId);
        if (strap && isPurchasedReadyStrap(strap)) return null;
        return strapPreviewIdentityFromLine(
          strapLineByKey.get(lineId),
          strap?.color_id,
        );
      },
    );
    if (changed) latestRef.current.onUpdate(latestRef.current.index, 'strap_sourcing', map);
  }, [item.strap_colors, preserveCommittedStrapSnapshot, strapLineByKey, strapSourcingMap]);

  const availableColors: string[] = useMemo(() => {
    // Variante selecionada: a cor vem EXCLUSIVAMENTE do grupo efetivo que o
    // resolver estrutural escolheu. `available_colors` é legado/auditoria.
    if (item.material_variant_id) {
      const effectiveGroupId = mainGroupForNewColor?.id;
      return effectiveGroupId
        ? activeProductColorsForGroup(allProducts, effectiveGroupId)
        : [];
    }

    // Sem variante selecionada, a cor vem de UMA família exata da ficha — a
    // própria. A união antiga misturava NAPA SUDANI/NAPA SOFT/GLOW METALIC e
    // deixava salvar OURO LIGHT como cor da napa errada; resolver UMA família
    // não tem esse problema.
    //
    // ⚠ Aqui havia `if (activeMaterialVariants.length > 0) return [];`. Com ele,
    // cadastrar UMA variante apagava o material da ficha das opções — e como o
    // efeito era mudo (lista vazia, não erro), 27 das 30 referências com
    // variante contornaram cadastrando uma variante que DUPLICA o material da
    // própria ficha. As 3 que não contornaram (DS19, DS21, SR02) ficaram sem
    // conseguir vender no material base.
    // Quando a familia da ficha JA e vendavel por uma variante (as 27 que
    // fizeram o contorno), continuar exigindo a escolha: deixar salvar sem
    // variante entregaria o mesmo material sem o SKU/NCM que a variante carrega,
    // e as duas opcoes sao indistinguiveis na tela. A mudanca de comportamento
    // fica restrita as referencias em que o material da ficha nao tem variante
    // nenhuma cobrindo — DS19, DS21 e SR02 na medicao de 21/08/2026.
    if (baseCoveredByVariant) return [];
    if (mainGroupForNewColor?.id) {
      return activeProductColorsForGroup(allProducts, mainGroupForNewColor.id);
    }

    // Último fallback apenas para fichas antigas sem identidade de material.
    // Não infere família pela cor; mantém somente a lista comercial da própria
    // referência até o cadastro ser regularizado.
    return (selectedRef?.colors || '')
      .split(',')
      .map((color) => color.trim().toUpperCase())
      .filter(Boolean)
      .filter((color, position, colors) => colors.indexOf(color) === position)
      .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [item.material_variant_id, mainGroupForNewColor, baseCoveredByVariant, selectedRef?.colors, allProducts]);

  // Cor da VARIAÇÃO do material (cabedal): products.color do produto apontado
  // por upper_material_product_id da variante selecionada. É o "nome da variação
  // de cor" que deve aparecer no item do PV, na NF-e e na etiqueta (pedido user
  // 21/06/2026). Ex.: variante "NAPA SOFT" → produto NAPA SOFT MARROM → "MARROM".
  // Normaliza UPPER pra casar com products.color (trigger normalize_product_color).
  const variantCabedalColor = useMemo(() => {
    if (!item.material_variant_id) return '';
    const v = activeMaterialVariants.find(x => x.id === item.material_variant_id);
    if (!v?.upper_material_product_id) return '';
    const prod = findActiveMaterialVariantProduct(allProducts, v.upper_material_product_id);
    return (prod?.color || '').trim().toUpperCase();
  }, [item.material_variant_id, activeMaterialVariants, allProducts]);

  const strapSnapshotMissing = hasStrapsEffective
    && (!Array.isArray(item.strap_colors) || item.strap_colors.length === 0);
  const strapMaterialIssues = preserveCommittedStrapSnapshot ? []
    : strapPresentationDefinitions.flatMap((strap, ordinal) => {
      if (strapIdentityBasis(strap) !== 'reference_base') return [];
      const mode = strapMaterialMode(strap);
      // Napa gravada que saiu da referência (cópia de PV antigo, variante
      // desativada): o servidor recusaria ao salvar — avisa antes.
      if (strapChoosesReferenceNapa(strap)
          && referenceNapasQuery.data
          && isUuid(strap.base_group_id)
          && strap.base_group_id !== itemDefaultNapa
          && !referenceNapas.some((napa) => napa.id === strap.base_group_id)) {
        return [strap.label || `Tira ${ordinal + 1}`];
      }
      if (mode === 'follow_reference') return [];
      if (mode && isUuid(materialBaseForStrap(strap))) return [];
      return [strap.label || `Tira ${ordinal + 1}`];
    });
  const selectedStrapColorIssues = preserveCommittedStrapSnapshot
    ? []
    : strapPresentationDefinitions.flatMap((strap, ordinal) => {
      if (strapColorMode(strap) !== 'select_on_order') return [];
      const lineId = technicalStrapLineId(strap);
      const resolvedLine = lineId ? strapLineByKey.get(lineId) : undefined;
      const baseGroupId = materialBaseForStrap(strap, resolvedLine?.baseGroupId);
      const availableColorsForLine = strapColorsForIdentity(
        strapCatalog,
        strap,
        baseGroupId,
      );
      const missingIdentity = !String(strap.color || '').trim() || !isUuid(strap.color_id);
      const invalidForResolvedBase = !missingIdentity
        && !!strapCatalog
        && !strapCatalogLoading
        && !strapLinesLoading
        && isUuid(baseGroupId)
        && !availableColorsForLine.some((color) => color.id === strap.color_id);
      if (!missingIdentity && !invalidForResolvedBase) return [];
      return [{
        lineId,
        label: String(strap.label || strap.group_name || '').trim() || `Tira ${ordinal + 1}`,
      }];
    });
  const strapCanonicalMainMissing = hasFollowMainReferenceBaseStraps
    && !!item.color?.trim()
    && !!strapCatalog
    && !strapCatalogLoading
    && !canonicalMainStrapColor;
  const hasColorIssue = coverColorIssues.length > 0
    || strapSnapshotMissing
    || strapCanonicalMainMissing
    || strapMaterialIssues.length > 0
    || selectedStrapColorIssues.length > 0
    || strapViabilityBlocking.length > 0;
  const colorIssueKey = hasColorIssue
    ? `${item.color}|${coverColorIssues.map(i => i.name).join(',')}|${strapSnapshotMissing}|${strapCanonicalMainMissing}|${strapMaterialIssues.join(',')}|${selectedStrapColorIssues.map((issue) => `${issue.lineId}:${issue.label}`).join(',')}|${strapViabilityBlocking.map((issue) => `${issue.line_id}:${issue.reasons?.[0]?.code}`).join(',')}`
    : '';

  // Reporta a pendência ao pai (chave estável evita churn) + limpa no unmount.
  useEffect(() => {
    onColorIssueChange?.(index, hasColorIssue
      ? {
        color: item.color || '',
        materials: [
          ...coverColorIssues.map(i => i.name),
          ...(strapSnapshotMissing ? ['ficha técnica sem linhas de tira'] : []),
          ...(strapCanonicalMainMissing ? ['identidade canônica da cor das tiras'] : []),
          ...strapMaterialIssues.map((label) => `material de ${label}`),
          ...selectedStrapColorIssues.map((issue) => issue.label),
          ...strapViabilityBlocking.map((issue) => `${issue.label}${issue.color ? ` ${issue.color}` : ''} (não gera consumo, OC nem OS)`),
        ],
        message: strapSnapshotMissing
          ? 'Esta referência exige tiras, mas o item não possui snapshot das linhas técnicas. Abra a ficha técnica, cadastre as tiras e volte ao pedido; nenhuma cor ou variante será inferida.'
          : strapCanonicalMainMissing
            ? `A cor ${referenceBaseMaterialWithArticle} não corresponde a uma cor canônica ou alias aprovado. Corrija essa identidade no estoque antes de salvar.`
            : strapMaterialIssues.length > 0
              ? `Selecione um material permitido para ${strapMaterialIssues.join(', ')} antes de salvar o pedido.`
            : selectedStrapColorIssues.length > 0
              ? `Defina uma cor canônica para ${selectedStrapColorIssues.map((issue) => issue.label).join(', ')} antes de salvar o pedido.`
            : strapViabilityBlocking.length > 0
              ? `${strapViabilityBlocking.map((issue) => `${issue.label}${issue.color ? ` (${issue.color})` : ''}: ${issue.reasons?.[0]?.message ?? 'cadastro incompleto'}`).join(' · ')}. Use "Cadastrar o que falta" na tira ou troque a origem antes de salvar.`
              : undefined,
      }
      : null);
  }, [colorIssueKey, index]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onColorIssueChange?.(index, null), []); // eslint-disable-line react-hooks/exhaustive-deps

  const sheetMaterialSelectable = !!sheetBaseGroup && !baseCoveredByVariant;
  useEffect(() => {
    onSheetMaterialSelectableChange?.(index, sheetMaterialSelectable);
  }, [index, sheetMaterialSelectable, onSheetMaterialSelectableChange]);
  // Remover o item tem que limpar o report, senão o índice liberado por ele
  // ficaria valendo pro item que assumir a posição.
  useEffect(() => () => onSheetMaterialSelectableChange?.(index, false), []); // eslint-disable-line react-hooks/exhaustive-deps

  const automaticPriceResolution = useMemo(() => resolveSaleOrderItemPrice({
    lookup: priceLookup,
    referenceId: selectedRef?.id,
    color: item.color,
    quantity: item.quantity,
    variantPrice: selectedMaterialVariant?.unit_price_override,
    sheetPrice: selectedRef?.sale_price,
  }), [
    priceLookup,
    selectedRef?.id,
    selectedRef?.sale_price,
    item.color,
    item.quantity,
    selectedMaterialVariant?.unit_price_override,
  ]);

  // Guarda o último preço realmente aplicado pelo motor. Se o valor atual
  // deixar de coincidir, a edição é manual e mudanças de cor/quantidade não a
  // sobrescrevem. A origem continua rastreável na própria linha do pedido.
  const lastAppliedAutoPrice = useRef<{
    referenceId: string;
    price: number;
    resolution: SaleOrderPriceResolution;
  } | null>(null);
  const manualPriceEdited = useRef(false);

  useEffect(() => {
    const currentStraps: ReconcileStrapLineLike[] = Array.isArray(item.strap_colors)
      ? item.strap_colors
      : [];
    const { index: idx, onUpdate: update } = latestRef.current;
    // BUG ANTIGO 2026-05-12: exigíamos selectedRef.has_straps=true. Mas
    // várias fichas técnicas existem com strap_colors configuradas (TIRA 1,
    // 2…) e has_straps=false (estado inconsistente vindo do save da ficha).
    // Resultado: PV nunca populava as tiras → section "Cores das Tiras"
    // ficava invisível mesmo após cor principal escolhida (SP117/SP119).
    // FIX: derivar — se a ficha tem strap_colors.length>0, considera que
    // tem tiras (independente do flag has_straps).
    const refStrapDefs: ReconcileStrapLineLike[] = Array.isArray(selectedRef?.strap_colors)
      ? selectedRef.strap_colors
      : [];
    // Ausência do campo significa catálogo ainda incompleto. Já []/null numa
    // ficha carregada é uma remoção legítima de todas as tiras do rascunho.
    // Snapshot comprometido VAZIO com ficha que exige tiras: recuperar (PV-00168).
    const skipCommittedReconcile = shouldSkipCommittedStrapReconcile({
      preserveCommitted: preserveCommittedStrapSnapshot,
      snapshotLength: currentStraps.length,
      technicalDefinitionsLength: refStrapDefs.length,
      hasStraps: selectedRef?.has_straps,
    });
    if (skipCommittedReconcile || selectedRef?.strap_colors === undefined) {
      return;
    }

    // A ficha publicada é estruturalmente autoritativa para itens editáveis.
    // O reconciliador casa exclusivamente o UUID da posição, preserva somente
    // escolhas de cor ainda válidas e invalida origem/receita quando qualquer
    // entrada produtiva (inclusive família ou medida) mudou.
    //
    // O padrão "fazer" (fábrica) em escolhe_no_pv vazio entra AQUI,
    // no mesmo write que o reconcile — um efeito separado perdia a corrida:
    // default gravava origem e o reconcile (mesmo tick, snapshot velho)
    // sobrescrevia strap_colors sem pv_origem.
    const reconciled = reconcileEditableStrapSnapshots({
      snapshotLines: currentStraps,
      technicalLines: refStrapDefs,
      sourcing: latestStrapSourcingMapRef.current,
    });
    let nextLines = reconciled.lines as SaleOrderItemStrap[];
    let linesChanged = reconciled.linesChanged;
    let nextSourcing = reconciled.sourcing;
    let sourcingChanged = reconciled.sourcingChanged;
    // Default "fazer" só em rascunho/pendente. Em snapshot comprometido vazio
    // recuperado, não inventa pv_origem (trava o seletor); grava sourcing
    // operacional mínimo pra o guard de origem liberar o ajuste do pedido.
    if (strapCatalog?.measures?.length && !preserveCommittedStrapSnapshot) {
      const defaults = applyDefaultStrapPvOrigemChoices(nextLines, strapCatalog.measures);
      if (defaults.changed) {
        nextLines = defaults.lines;
        linesChanged = true;
      }
    }
    if (preserveCommittedStrapSnapshot && currentStraps.length === 0 && nextLines.length > 0) {
      let seeded = nextSourcing;
      let seededChanged = false;
      for (const line of nextLines) {
        const lineId = technicalStrapLineId(line);
        if (!lineId || getStrapSourcingOverride(seeded, lineId)) continue;
        seeded = setStrapSourcing(seeded, lineId, 'internal');
        seededChanged = true;
      }
      if (seededChanged) {
        nextSourcing = seeded;
        sourcingChanged = true;
      }
    }
    if (linesChanged) update(idx, 'strap_colors', nextLines);
    if (sourcingChanged) update(idx, 'strap_sourcing', nextSourcing);
  }, [
    item.reference_id,
    item.strap_colors,
    item.strap_sourcing,
    preserveCommittedStrapSnapshot,
    referenceStrapDefinitions,
    selectedRef,
    strapCatalog?.measures,
  ]);

  // Recalcula toda a cadeia comercial quando muda referência, material, cor,
  // quantidade/faixa ou tabela do cliente. Só substitui campo vazio ou o último
  // valor que o próprio motor aplicou; preço digitado pelo usuário é preservado.
  useEffect(() => {
    if (!selectedRef) return;
    const current = Number(item.unit_price) || 0;
    const previousAuto = lastAppliedAutoPrice.current;
    const currentIsPreviousAuto = !!previousAuto
      && Math.abs(current - previousAuto.price) < 0.005;

    if (current > 0 && !currentIsPreviousAuto) return;
    if (automaticPriceResolution.price <= 0) {
      if (currentIsPreviousAuto) lastAppliedAutoPrice.current = null;
      return;
    }

    lastAppliedAutoPrice.current = {
      referenceId: selectedRef.id,
      price: automaticPriceResolution.price,
      resolution: automaticPriceResolution,
    };
    manualPriceEdited.current = false;
    if (Math.abs(current - automaticPriceResolution.price) >= 0.005) {
      const { index: idx, onUpdate: update } = latestRef.current;
      update(idx, 'unit_price', automaticPriceResolution.price);
    }
  }, [selectedRef?.id, automaticPriceResolution, item.unit_price]);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      prevRefId.current = item.reference_id;
      return;
    }
    const refChanged = prevRefId.current !== item.reference_id && prevRefId.current !== '';
    if (refChanged) {
      const { index: idx, onUpdate: update } = latestRef.current;
      // Referência é identidade do produto: preço da referência anterior nunca
      // pode atravessar a troca, mesmo para admin. O motor reaplica a nova fonte
      // no render seguinte; se ela não existir, o guard deixa o item pendente.
      lastAppliedAutoPrice.current = null;
      manualPriceEdited.current = false;
      update(idx, 'unit_price', 0);
      update(idx, 'grade', {});
      update(idx, 'color', '');
      update(idx, 'strap_colors', []);
      update(idx, 'strap_sourcing', {});
      update(idx, 'material_variant_id', null);
      // A configuração externa pertence à ficha anterior. Preservá-la na
      // troca de referência poderia mandar a nova OP para um prestador/setor
      // que o usuário nunca escolheu para este produto.
      update(idx, 'selected_terceirizacao_ids', []);
      update(idx, 'terceirizacao_quantities', {});
      update(idx, 'outsourced_sectors', {});
      update(idx, 'atelier_execution_mode', null);
    }
    prevRefId.current = item.reference_id;
  }, [item.reference_id]);

  // ⚠ Aqui havia auto-selecao da variante quando existia exatamente UMA. Com o
  // material da ficha valendo como opcao, auto-selecionar a unica variante
  // escolhia por conta propria o material do item e tornava o material base
  // inalcancavel — era o sintoma relatado na SR02 (uma variante, GLOW METALIC:
  // "so aparece a selecao para o material Glow Metallic"). Nao ha nada a
  // auto-escolher: nulo ja significa "material da ficha".

  // Trocar o material do cabedal invalida somente a identidade das tiras que
  // dependem dele. A primeira hidratação preserva o fato histórico completo;
  // mudanças posteriores deixam o writer do save congelar a nova variante.
  useEffect(() => {
    const current = item.material_variant_id || null;
    const previous = previousStrapMaterialVariantRef.current;
    if (!previous.initialized) {
      previousStrapMaterialVariantRef.current = { initialized: true, value: current };
      return;
    }
    if (previous.value === current) return;
    previousStrapMaterialVariantRef.current = { initialized: true, value: current };

    if (preserveCommittedStrapSnapshot) return;

    let next = strapSourcingMap;
    let changed = false;
    let materialChanged = false;
    // Q5 (napas por tira, 11/10/2026): a tira multicolor que ainda está na napa
    // do material ANTIGO acompanha o novo (e perde a cor se ela não existir na
    // napa nova); a trocada à mão para outra napa fica como está.
    const napasLoaded = !!referenceNapasQuery.data;
    const previousDefaultNapa = itemDefaultNapaId(referenceNapas, previous.value);
    const nextDefaultNapa = itemDefaultNapaId(referenceNapas, current);
    const keptLineIds = new Set<string>();
    const updatedStraps = (item.strap_colors || []).map((strap) => {
      if (strapIdentityBasis(strap) !== 'reference_base'
          || strapMaterialMode(strap) !== 'follow_reference') return strap;
      if (napasLoaded && strapChoosesReferenceNapa(strap)) {
        if (!strapNapaFollowsItemMaterial(strap.base_group_id, previousDefaultNapa)) {
          const lineId = technicalStrapLineId(strap);
          if (lineId) keptLineIds.add(lineId);
          return strap;
        }
        const keepsColor = !isUuid(strap.color_id) || !strapCatalog || !nextDefaultNapa
          || strapColorsForIdentity(strapCatalog, strap, nextDefaultNapa)
            .some((color) => color.id === strap.color_id);
        if (!strap.base_group_id && !strap.base_group_name && keepsColor) return strap;
        materialChanged = true;
        return {
          ...strap,
          base_group_id: null,
          base_group_name: null,
          ...(keepsColor ? {} : { color: '', color_id: null }),
        };
      }
      if (!strap.base_group_id && !strap.base_group_name) return strap;
      materialChanged = true;
      return { ...strap, base_group_id: null, base_group_name: null };
    });
    ((item.strap_colors as SaleOrderItemStrap[]) || []).forEach((strap) => {
      if (strapIdentityBasis(strap) !== 'reference_base'
          || strapMaterialMode(strap) !== 'follow_reference') return;
      const lineId = technicalStrapLineId(strap);
      if (lineId && keptLineIds.has(lineId)) return;
      if (!getStrapSourcingSelection(next, lineId)) return;
      next = setStrapSourcing(next, lineId, null);
      changed = true;
    });
    const keptNapasMessage = keptStrapNapasMessage(keptLineIds.size);
    setKeptStrapColorsNote(keptNapasMessage);
    if (keptNapasMessage) toast.info(keptNapasMessage);
    if (materialChanged) latestRef.current.onUpdate(latestRef.current.index, 'strap_colors', updatedStraps);
    if (changed) latestRef.current.onUpdate(latestRef.current.index, 'strap_sourcing', next);
  }, [
    item.material_variant_id,
    item.strap_colors,
    strapSourcingMap,
    preserveCommittedStrapSnapshot,
    referenceNapasQuery.data,
    referenceNapas,
    strapCatalog,
  ]);

  // Normaliza o rótulo da cor canônica já escolhida. NÃO apaga color_id só
  // porque a cor saiu da lista "disponível" do material (SKU inativo, alias
  // pendente, mapeamento falho): reabrir o PV destruía tira Strass já salva e
  // pedia "Selecione a cor canônica" sem o operador ter mexido no item. A UI
  // já mostra "vínculo inválido" quando a cor não está em identityColors.
  // UUID órfão (sumiu do catálogo) ou texto sem identidade canônica continuam
  // sendo limpos — aí não há o que preservar.
  useEffect(() => {
    if (preserveCommittedStrapSnapshot
        || !strapCatalog
        || strapCatalogLoading
        || strapLinesLoading) return;
    const straps = (item.strap_colors as SaleOrderItemStrap[]) || [];
    let colorsChanged = false;
    let sourcingChanged = false;
    let nextSourcing = strapSourcingMap;
    const updated = straps.map((strap) => {
      if (strapColorMode(strap) !== 'select_on_order') return strap;
      const lineId = technicalStrapLineId(strap);
      const resolvedLine = lineId ? strapLineByKey.get(lineId) : undefined;
      const baseGroupId = materialBaseForStrap(strap, resolvedLine?.baseGroupId);
      if (!isUuid(baseGroupId)) return strap;
      const available = strapColorsForIdentity(
        strapCatalog,
        strap,
        baseGroupId,
      );
      const catalogColor = isUuid(strap.color_id)
        ? (strapCatalog.colors || []).find((color) => color.id === strap.color_id && color.active !== false)
        : null;
      const canonical = isUuid(strap.color_id)
        ? available.find((color) => color.id === strap.color_id) || catalogColor
        : null;
      if (canonical) {
        if (strap.color === canonical.name) return strap;
        colorsChanged = true;
        return { ...strap, color: canonical.name };
      }
      if (!strap.color && !strap.color_id) return strap;
      // color_id órfão (não existe no catálogo) ou só texto sem UUID: limpa.
      // Escolha ainda listada no catálogo já foi tratada acima.
      colorsChanged = true;
      if (getStrapSourcingSelection(nextSourcing, lineId)) {
        nextSourcing = setStrapSourcing(nextSourcing, lineId, null);
        sourcingChanged = true;
      }
      return { ...strap, color: '', color_id: null };
    });
    const { index: idx, onUpdate: update } = latestRef.current;
    if (colorsChanged) update(idx, 'strap_colors', updated);
    if (sourcingChanged) update(idx, 'strap_sourcing', nextSourcing);
  }, [
    item.strap_colors,
    preserveCommittedStrapSnapshot,
    strapCatalog,
    strapCatalogLoading,
    strapLineByKey,
    strapLinesLoading,
    strapSourcingMap,
  ]);

  // Somente linhas `follow_main` seguem a cor do cabedal. A identidade canônica
  // é reaproveitada quando o texto principal é um alias aprovado; cores
  // `select_on_order` permanecem intocadas quando a cor principal muda.
  // Uma origem histórica completa só é removida se a intenção de cor realmente mudou.
  // Reabrir um PV cujo alias/cor saiu do catálogo não pode apagar o UUID
  // congelado nem impedir uma edição não relacionada.
  // finished_product_group: strapColorMode força select_on_order — fora daqui.
  useEffect(() => {
    const straps = (item.strap_colors as SaleOrderItemStrap[]) || [];
    const currentItemId = item.id || null;
    const currentColorKey = normalizeStrapColorKey(item.color);
    const observed = previousStrapMainColorRef.current;
    if (observed.itemId !== currentItemId) {
      previousStrapMainColorRef.current = {
        itemId: currentItemId,
        initialized: true,
        value: currentColorKey,
        pendingChange: false,
        previousValue: currentColorKey,
      };
    } else if (!observed.initialized) {
      observed.initialized = true;
      observed.value = currentColorKey;
      observed.previousValue = currentColorKey;
    } else if (observed.value !== currentColorKey) {
      if (!observed.pendingChange) observed.previousValue = observed.value;
      observed.value = currentColorKey;
      observed.pendingChange = true;
    }

    const colorObservation = previousStrapMainColorRef.current;
    if (straps.length === 0 || strapCatalogLoading || (!!item.color?.trim() && !strapCatalog)) return;
    const mainColorChanged = colorObservation.pendingChange;
    // Abertura/refresh de PV comprometido é leitura: até snapshots legados ou
    // incompletos permanecem congelados. Rascunho continua normalizável.
    if (preserveCommittedStrapSnapshot && !mainColorChanged) {
      colorObservation.pendingChange = false;
      return;
    }

    const targetColor = canonicalMainStrapColor?.name || item.color.trim();
    const targetColorId = canonicalMainStrapColor?.id || null;
    let nextSourcing = strapSourcingMap;
    let colorsChanged = false;
    let sourcingChanged = false;
    const updated = straps.map((strap, ordinal) => {
      const presentation = strapPresentationDefinitions[ordinal] || strap;
      if (strapIdentityBasis(presentation) !== 'reference_base'
          || strapColorMode(presentation) !== 'follow_main') return strap;
      const lineId = technicalStrapLineId(strap);
      const frozen = getStrapSourcingSelection(strapSourcingMap, lineId);
      const frozenSnapshotComplete = isCompleteStrapSourcingSelection(frozen)
        && (frozen.source_mode === 'buy_ready'
          || (isUuid(frozen.recipe_id) && isUuid(frozen.base_product_id)));
      const preserveHistoricalIdentity = preserveCommittedStrapSnapshot
        && !mainColorChanged
        && isUuid(strap.color_id)
        && frozenSnapshotComplete
        && frozen?.color_id === strap.color_id;
      if (preserveHistoricalIdentity) return strap;
      const sameIdentity = targetColorId
        ? strap.color_id === targetColorId || frozen?.color_id === targetColorId
        : normalizeStrapColorKey(strap.color) === normalizeStrapColorKey(targetColor);
      if (!sameIdentity && lineId) {
        nextSourcing = setStrapSourcing(nextSourcing, lineId, null);
        sourcingChanged = true;
      }
      if (strap.color === targetColor && (strap.color_id || null) === targetColorId) return strap;
      colorsChanged = true;
      return { ...strap, color: targetColor, color_id: targetColorId };
    });

    // Tiras com cores combinadas (Q24/Q25): linhas internas `select_on_order`
    // vêm preenchidas com a cor principal quando ela existe para a tira; na
    // troca da principal, só as que ainda estavam na cor ANTIGA acompanham.
    // Snapshot comprometido é histórico (seletor somente leitura) — fica fora.
    const previousMainKey = colorObservation.previousValue;
    const multicolorSync = preserveCommittedStrapSnapshot || !strapCatalog
      ? null
      : syncMulticolorStrapColors(updated, {
        isEligible: (_strap, ordinal) => {
          const presentation = strapPresentationDefinitions[ordinal];
          return !!presentation
            && strapIdentityBasis(presentation) === 'reference_base'
            && strapColorMode(presentation) === 'select_on_order';
        },
        allowedColors: (strap, ordinal) => {
          if (strapLinesLoading) return null;
          const presentation = strapPresentationDefinitions[ordinal] || strap;
          const lineId = technicalStrapLineId(presentation);
          const resolvedLine = lineId ? strapLineByKey.get(lineId) : undefined;
          const baseGroupId = materialBaseForStrap(presentation, resolvedLine?.baseGroupId);
          if (!isUuid(baseGroupId)) return null;
          return strapColorsForIdentity(strapCatalog, presentation, baseGroupId);
        },
        nextMainColor: item.color,
        nextMainColorId: targetColorId,
        ...(mainColorChanged ? {
          previousMainColor: previousMainKey,
          previousMainColorId: canonicalStrapColorByKey.get(previousMainKey)?.id || null,
        } : {}),
      });
    const finalStraps = multicolorSync?.straps || updated;
    if (multicolorSync && multicolorSync.changedIndexes.length > 0) {
      colorsChanged = true;
      multicolorSync.changedIndexes.forEach((ordinal) => {
        const lineId = technicalStrapLineId(finalStraps[ordinal]);
        if (!lineId || !getStrapSourcingSelection(nextSourcing, lineId)) return;
        nextSourcing = setStrapSourcing(nextSourcing, lineId, null);
        sourcingChanged = true;
      });
    }
    const keptMessage = mainColorChanged ? keptStrapColorsMessage(multicolorSync?.kept || 0) : null;
    if (keptMessage) {
      setKeptStrapColorsNote(keptMessage);
      toast.info(keptMessage);
    } else if (mainColorChanged) {
      setKeptStrapColorsNote(null);
    }

    const { index: idx, onUpdate: update } = latestRef.current;
    if (colorsChanged) update(idx, 'strap_colors', finalStraps);
    if (sourcingChanged) update(idx, 'strap_sourcing', nextSourcing);
    colorObservation.pendingChange = false;
    colorObservation.previousValue = currentColorKey;
  }, [
    canonicalMainStrapColor,
    canonicalStrapColorByKey,
    item.color,
    item.id,
    item.strap_colors,
    preserveCommittedStrapSnapshot,
    strapCatalog,
    strapCatalogLoading,
    strapLineByKey,
    strapLinesLoading,
    strapPresentationDefinitions,
    strapSourcingMap,
  ]);

  // Em finished_product_group, confirma automaticamente apenas uma
  // correspondência inequívoca já aprovada. Reference_base fica fora: em
  // `follow_main` a identidade deriva da cor principal; em `select_on_order`
  // o usuário confirma explicitamente a opção canônica no seletor da posição.
  useEffect(() => {
    // Não normalize silenciosamente um snapshot histórico ao apenas abrir o PV.
    if (preserveCommittedStrapSnapshot) return;
    if (!strapCatalog || strapLinesLoading) return;
    const straps = (item.strap_colors as any[]) || [];
    let changed = false;
    let nextSourcing = strapSourcingMap;
    const updated = straps.map((strap) => {
      if (strapIdentityBasis(strap) === 'reference_base') return strap;
      if (isUuid(strap.color_id)) return strap;
      const canonical = canonicalStrapColorByKey.get(normalizeStrapColorKey(strap.color));
      if (!canonical) return strap;
      const lineId = technicalStrapLineId(strap);
      const resolvedLine = lineId ? strapLineByKey.get(lineId) : undefined;
      const available = strapColorsForIdentity(
        strapCatalog,
        strap,
        resolvedLine?.baseGroupId,
      ).some((color) => color.id === canonical.id);
      if (!available) return strap;
      changed = true;
      nextSourcing = setStrapSourcing(nextSourcing, technicalStrapLineId(strap), null);
      return { ...strap, color: canonical.name, color_id: canonical.id };
    });
    if (!changed) return;
    const { index: idx, onUpdate: update } = latestRef.current;
    update(idx, 'strap_colors', updated);
    update(idx, 'strap_sourcing', nextSourcing);
  }, [
    canonicalStrapColorByKey,
    item.strap_colors,
    preserveCommittedStrapSnapshot,
    strapCatalog,
    strapLineByKey,
    strapLinesLoading,
    strapSourcingMap,
  ]);

  // Auto-preenche a Cor Principal com a cor da VARIAÇÃO do material (cabedal),
  // garantindo que PV/NF/etiqueta mostrem o nome da variação de cor (user
  // 21/06/2026). SEM tiras: sincroniza sempre (cabedal = forração = cor única) —
  // a cor fica travada na variação. COM tiras: só quando a cor está vazia, pra
  // preservar override manual (forração/tiras podem ter cor própria) e não
  // quebrar o débito da forração por cor.
  useEffect(() => {
    if (preserveCommittedStrapSnapshot && hasStrapsEffective) return;
    if (!variantCabedalColor) return;
    const current = (item.color || '').trim().toUpperCase();
    const shouldSync = hasStrapsEffective ? current === '' : current !== variantCabedalColor;
    if (shouldSync) {
      const { index: idx, onUpdate: update } = latestRef.current;
      update(idx, 'color', variantCabedalColor);
    }
  }, [variantCabedalColor, hasStrapsEffective, item.color, preserveCommittedStrapSnapshot]);

  // Safety net: se quantity divergir de Σgrade×fichas (carga legada / bulk
  // antigo), alinha. O caminho quente (grade/fichas) já grava os dois juntos.
  useEffect(() => {
    if (totalPairs !== item.quantity) {
      const { index: idx, onUpdate: update } = latestRef.current;
      update(idx, 'quantity', totalPairs);
    }
  }, [totalPairs, item.quantity]);

  const handleGradeChange = (size: string, value: number) => {
    const nextGrade = { ...grade, [size]: value };
    const patch = {
      grade: nextGrade,
      quantity: saleOrderItemQuantityFromGrade(nextGrade, fichas),
    };
    if (onUpdateFields) onUpdateFields(index, patch);
    else {
      onUpdate(index, 'grade', nextGrade);
      onUpdate(index, 'quantity', patch.quantity);
    }
  };

  const finalGrade: Record<string, number> = {};
  SIZES.forEach(s => {
    const key = s; // SIZES is already string[] (may contain "24/25" for conjugated soles)
    const val = (grade[key] || 0) * fichas;
    if (val > 0) finalGrade[key] = val;
  });

  const isInfantil = selectedRef?.shoe_category === 'Infantil';
  const appliedAutoPrice = lastAppliedAutoPrice.current;
  const priceMatchesAuto = !!appliedAutoPrice
    && appliedAutoPrice.referenceId === selectedRef?.id
    && Math.abs((Number(item.unit_price) || 0) - appliedAutoPrice.price) < 0.005;
  const priceSourceLabel = priceMatchesAuto
    ? appliedAutoPrice!.resolution.sourceLabel
    : item.unit_price > 0
      ? manualPriceEdited.current ? 'Informado manualmente' : 'Preço salvo no pedido'
      : automaticPriceResolution.sourceLabel;
  const priceIsManual = item.unit_price > 0 && !priceMatchesAuto && manualPriceEdited.current;

  const toggleExpand = () => {
    if (densityControlled && itemUiKey) onToggleExpand?.(itemUiKey);
  };

  const pendingChipLabels: string[] = [];
  if (coverColorIssues.length > 0) {
    pendingChipLabels.push(`Cor ${item.color || '?'} sem estoque`);
  }
  if (strapSnapshotMissing) pendingChipLabels.push('Tiras sem snapshot');
  if (strapCanonicalMainMissing) pendingChipLabels.push('Cor de tira sem identidade');
  if (strapMaterialIssues.length > 0) pendingChipLabels.push('Material de tira');
  if (selectedStrapColorIssues.length > 0) pendingChipLabels.push('Cor de tira');
  if (!item.reference_id) pendingChipLabels.push('Sem referência');
  else if (!(item.color || '').trim()) pendingChipLabels.push('Sem cor');
  else if (totalPairs <= 0) pendingChipLabels.push('Grade vazia');

  return (
    <div
      className={`rounded-lg border shadow-sm overflow-hidden mb-1.5 transition-colors hover:border-primary/30 ${isSelected ? 'bg-primary/5 border-primary/40' : 'bg-card'}`}
      aria-disabled={productionExcluded || undefined}
      data-expanded={isExpanded ? 'true' : 'false'}
    >
      {/* Item header bar — linha-resumo quando colapsado (6C/7A) */}
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-y-1 bg-muted/20 px-2.5 py-1 border-b',
          !isExpanded && densityControlled && 'cursor-pointer hover:bg-muted/35',
        )}
        onClick={!isExpanded && densityControlled ? toggleExpand : undefined}
        onKeyDown={!isExpanded && densityControlled ? (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleExpand();
          }
        } : undefined}
        role={!isExpanded && densityControlled ? 'button' : undefined}
        tabIndex={!isExpanded && densityControlled ? 0 : undefined}
        aria-expanded={densityControlled ? isExpanded : undefined}
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {densityControlled && (
            <button
              type="button"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label={isExpanded ? `Recolher item ${index + 1}` : `Expandir item ${index + 1}`}
              onClick={(e) => {
                e.stopPropagation();
                toggleExpand();
              }}
            >
              {isExpanded
                ? <CaretDown className="h-3.5 w-3.5" weight="bold" />
                : <CaretRight className="h-3.5 w-3.5" weight="bold" />}
            </button>
          )}
          {/* Checkbox de seleção pra bulk-edit (grade/preço/fichas em lote) */}
          {onToggleSelect && (
            <input
              type="checkbox"
              checked={!!isSelected}
              onChange={() => onToggleSelect(index)}
              onClick={(e) => e.stopPropagation()}
              className="h-4 w-4 rounded border-input cursor-pointer"
              aria-label={`Selecionar item #${index + 1}`}
              title="Selecionar pra edição em lote"
            />
          )}
          <div className="flex min-w-0 items-center gap-1.5">
            <div className={cn(
              'rounded-md border bg-muted overflow-hidden flex-shrink-0',
              isExpanded ? 'h-9 w-9' : 'h-8 w-8',
            )}>
              {(() => {
                const imgSrc = resolveReferenceThumbnailUrl(selectedRef, 40);
                return imgSrc ? (
                  <SignedImage
                    src={imgSrc}
                    alt={selectedRef?.name || selectedRef?.code || 'Referência'}
                    width={40}
                    height={40}
                    className="h-full w-full"
                  />
                ) : (
                  <div className="h-full w-full flex items-center justify-center text-muted-foreground">
                    <Package className="h-4 w-4" />
                  </div>
                );
              })()}
            </div>
            <div className="flex min-w-0 flex-col text-left">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className="inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded border border-border bg-muted px-1 font-mono text-[11px] font-bold tabular-nums text-foreground"
                  title={`Item ${index + 1} do pedido`}
                >
                  {index + 1}
                </span>
                <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Ref</span>
                <ReferenceLink referenceId={selectedRef?.id} newTab title="Abrir ficha técnica (nova aba)">
                  <span
                    className="font-mono font-bold text-sm"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {selectedRef?.code || '—'}
                  </span>
                </ReferenceLink>
                {productionExcluded && (
                  <Badge variant="outline" className="h-5 gap-1 border-warning/40 bg-warning/10 text-warning-foreground">
                    <Warning className="h-3 w-3" weight="fill" />
                    Retirado da produção
                  </Badge>
                )}
                {isExpanded && selectedRef && (() => {
                  const ncm = (selectedRef as any).ncm as string | null | undefined;
                  const valid = ncm && /^\d{8}$/.test(ncm);
                  if (!ncm) {
                    return (
                      <Badge variant="outline" className="h-4 gap-1 text-xs bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40" title="Ficha sem NCM — NF-e será bloqueada">
                        <Warning className="h-3.5 w-3.5" /> NCM
                      </Badge>
                    );
                  }
                  if (!valid) {
                    return (
                      <Badge variant="outline" className="h-4 text-xs bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40 font-mono" title="NCM precisa de 8 dígitos">
                        NCM {ncm}
                      </Badge>
                    );
                  }
                  return (
                    <Badge variant="outline" className="h-4 text-xs font-mono opacity-60" title="NCM válido">
                      {ncm}
                    </Badge>
                  );
                })()}
              </div>
              {isExpanded && (
                <span className="text-xs font-medium text-foreground truncate max-w-[200px]">{selectedRef?.name || 'Selecione uma referência'}</span>
              )}
            </div>
          </div>
          {item.color && (
            <>
              <div className="h-6 w-px bg-border mx-0.5" />
              <Badge variant="outline" className="h-5 px-1.5 text-xs bg-primary/5 text-primary border-primary/20">
                {item.color}
              </Badge>
            </>
          )}
          {isExpanded && item.material_variant_id && (() => {
            const sel = activeMaterialVariants.find(v => v.id === item.material_variant_id);
            if (sel) {
              return (
                <>
                  <div className="h-6 w-px bg-border mx-0.5" />
                  <Badge variant="secondary" className="h-5 px-1.5 text-xs gap-1 font-normal">
                    <span className="font-medium">{sel.material_name}</span>
                    {sel.sku && <span className="font-mono text-primary opacity-70">· {sel.sku}</span>}
                  </Badge>
                </>
              );
            }
            return (
              <>
                <div className="h-6 w-px bg-border mx-0.5" />
                <Badge variant="destructive" className="h-5 px-1.5 text-xs gap-1 font-normal">
                  Material inativo — NF-e será bloqueada
                </Badge>
              </>
            );
          })()}
          {isExpanded && (
            <div className="ml-1 flex items-center gap-0.5" aria-label="Sequência comercial do item">
              {([
                {
                  n: 1,
                  ok: !!selectedRef,
                  warn: false,
                  label: selectedRef
                    ? `Referência ${selectedRef.code}${selectedRef.status_ficha ? ` · ${String(selectedRef.status_ficha).replace('_', ' ')}` : ''}`
                    : '1. Referência pendente',
                },
                {
                  n: 2,
                  ok: true,
                  warn: false,
                  label: `Material: ${selectedMaterialVariant?.material_name || sheetBaseGroup?.name || sheetSpecs?.upper_material || 'Da ficha'}`,
                },
                {
                  n: 3,
                  ok: !!item.color && totalPairs > 0,
                  warn: false,
                  label: `Cor e grade: ${item.color || 'Sem cor'} · ${totalPairs} pares`,
                },
                {
                  n: 4,
                  ok: item.unit_price > 0,
                  warn: !(item.unit_price > 0),
                  label: item.unit_price > 0
                    ? `Preço ${formatCurrency(item.unit_price)} · ${priceSourceLabel}`
                    : `4. Preço pendente · ${priceSourceLabel}`,
                },
              ] as const).map((step) => (
                <span
                  key={step.n}
                  title={step.label}
                  className={cn(
                    'flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold',
                    step.warn
                      ? 'bg-destructive/15 text-destructive'
                      : step.ok
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted text-muted-foreground',
                  )}
                >
                  {step.n}
                </span>
              ))}
            </div>
          )}
          {!isExpanded && pendingChipLabels.length > 0 && (
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              {pendingChipLabels.slice(0, 2).map((label) => (
                <Badge
                  key={label}
                  variant="outline"
                  className="h-5 max-w-[160px] truncate border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] font-medium text-amber-800 dark:text-amber-300"
                  title={label}
                >
                  {label}
                </Badge>
              ))}
              {pendingChipLabels.length > 2 && (
                <Badge variant="outline" className="h-5 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] text-amber-800 dark:text-amber-300">
                  +{pendingChipLabels.length - 2}
                </Badge>
              )}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2.5 sm:gap-3">
          {!isExpanded && canSeeFinancialValues && !productionExcluded && (
            <div
              className="flex items-center gap-1"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
            >
              <Label className="sr-only" htmlFor={`pv-item-price-${index}`}>Preço unitário</Label>
              <span className="text-[10px] font-bold uppercase text-muted-foreground">R$</span>
              <NumberInput
                id={`pv-item-price-${index}`}
                value={item.unit_price || 0}
                onChange={(v) => {
                  lastAppliedAutoPrice.current = null;
                  manualPriceEdited.current = true;
                  onUpdate(index, 'unit_price', Math.max(0, v));
                }}
                className="h-7 w-[4.5rem] font-mono text-xs"
                decimals={2}
                disabled={(() => {
                  const pdv = Number(selectedRef?.sale_price) || 0;
                  return pdv > 0 && !isAdmin;
                })()}
              />
            </div>
          )}
          <div className="text-right">
            <p className="text-[10px] text-muted-foreground uppercase font-bold leading-none">Pares</p>
            <p className="font-mono font-bold text-sm leading-tight">{totalPairs}</p>
          </div>
          {canSeeFinancialValues && (
            <div className="text-right">
              <p className="text-[10px] text-muted-foreground uppercase font-bold leading-none">Subtotal</p>
              <p className="font-mono font-bold text-sm text-primary leading-tight">{formatCurrency(itemTotal)}</p>
            </div>
          )}
          {canRemove && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-destructive"
              onClick={(e) => {
                e.stopPropagation();
                onRemove(index);
              }}
              aria-label={productionExcluded ? 'Remover linha histórica do pedido' : 'Remover item'}
              title={productionExcluded ? 'Remover linha histórica do pedido' : 'Remover item'}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>

      {isExpanded && productionExcluded && (
        <div role="status" className="border-b border-warning/40 bg-warning/10 px-3 py-2 text-warning-foreground">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 items-start gap-2">
              <Lock className="mt-0.5 h-4 w-4 shrink-0" weight="fill" />
              <div className="min-w-0">
                <p className="text-sm font-semibold">Item preservado e bloqueado para edição</p>
                <p className="mt-0.5 text-xs leading-relaxed">
                  Esta linha ficou no Pedido de Venda porque há compra de tira avançada (ou foi retirada antes da regra atual).
                  Para apagá-la de vez, use o botão abaixo e salve o pedido — só funciona se não houver compromisso externo de tira/compra.
                </p>
                <p className="mt-1 break-words text-xs font-medium">
                  Motivo: {item.production_exclusion_reason || 'Exclusão administrativa registrada sem motivo informado.'}
                </p>
              </div>
            </div>
            {canRemove && (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                className="h-8 shrink-0 gap-1.5"
                onClick={() => onRemove(index)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Apagar de vez
              </Button>
            )}
          </div>
        </div>
      )}

      {isExpanded && (
      <fieldset
        disabled={productionExcluded}
        className="m-0 min-w-0 border-0 p-1.5 space-y-1 disabled:cursor-not-allowed disabled:opacity-70 [&_.h-9]:!h-8"
      >
        {/* Main Selection Row
            Layout varies by whether this reference has material groups:
            • No groups:  Ref(4) | Cor(3) | Preço(2) | Fichas(1) | Grade(2) = 12
            • Com grupos: Ref(3) | Material*(3) | Cor(3) | Preço(2) | Fichas(1) = 12
              (grade copy button moves to the grade section header)
        */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
          {/* Referência — narrower when material groups exist.
              Popover auto-abre quando item NÃO tem reference_id ainda
              (= item recém-criado via "+ Novo Item"). Economiza 1 clique:
              user clica "+ Novo Item" → picker aparece direto pra digitar
              a referência. Pedido user 20/05/2026. */}
          <div className={cn("md:col-span-4", activeMaterialVariants.length > 0 && "md:col-span-3")}>
            <Label className="text-xs font-bold text-muted-foreground uppercase mb-1 block">Modelo / Referência</Label>
            <ReferencePickerControlled
              references={references}
              variantsByRef={variantsByRef}
              selectedRef={selectedRef}
              currentId={item.reference_id || ''}
              onSelect={(refId) => onUpdate(index, 'reference_id', refId)}
            />
          </div>

          {/* Material — shown BEFORE color when groups exist (fiscal SKU varies by material) */}
          {activeMaterialVariants.length > 0 && (
            <div className="md:col-span-3">
              <Label className="text-xs font-bold text-muted-foreground uppercase mb-1 block">
                Material *
              </Label>
              <div className="flex gap-1">
                <Select
                  value={item.material_variant_id || SHEET_MATERIAL_OPTION}
                  onValueChange={v => {
                    onUpdate(index, 'material_variant_id',
                      v === SHEET_MATERIAL_OPTION ? null : (v || null));
                    // Clear color — available colors may differ per material group
                    onUpdate(index, 'color', '');
                  }}
                >
                  <SelectTrigger className="h-9 text-xs flex-1">
                    <SelectValue placeholder="Selecione o material…" />
                  </SelectTrigger>
                  <SelectContent>
                    {/* O material da PROPRIA ficha e uma opcao como as demais:
                        variante acrescenta, nao substitui (regra do dono).
                        ⚠ So aparece quando NENHUMA variante ja resolve para a
                        mesma familia. Das 30 referencias com variante, 27
                        cadastraram uma variante que repete o material da ficha
                        como contorno deste bug — e essas 27 carregam SKU
                        proprio (25 com NCM, 1 ja usada em PV). Oferecer as duas
                        criaria entradas identicas no seletor, uma delas sem o
                        SKU, e escolher a errada e invisivel na tela.
                        A lista vem de `buildSaleOrderMaterialOptions`, a mesma
                        que desenha a previa na aba Variantes da ficha. */}
                    {materialOptions.options.map(option => {
                      const v = option.variant;
                      const colorCount = option.colors.length;
                      return v ? (
                        <SelectItem key={v.id} value={v.id}>
                          <span className="font-medium">{v.material_name}</span>
                          <span className="ml-1.5 text-muted-foreground">
                            {[v.sku, colorCount > 0 ? `${colorCount} cores` : '', Number(v.unit_price_override) > 0 ? formatCurrency(Number(v.unit_price_override)) : '']
                              .filter(Boolean).join(' · ')}
                          </span>
                        </SelectItem>
                      ) : (
                        <SelectItem key={SHEET_MATERIAL_OPTION} value={SHEET_MATERIAL_OPTION}>
                          <span className="font-medium">{option.label}</span>
                          <span className="ml-1.5 text-muted-foreground">
                            {['da ficha', colorCount > 0 ? `${colorCount} cores` : '']
                              .filter(Boolean).join(' · ')}
                          </span>
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-9 w-9 flex-shrink-0"
                  title="Configurar variações desta referência"
                  aria-label="Configurar variações desta referência"
                  onClick={() => window.open(`/fichas-tecnicas?ref=${selectedRef?.id || ''}&tab=variants`, '_blank', 'noopener,noreferrer')}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </Button>
              </div>
              {selectedMaterialVariant && (
                <p className="mt-1 truncate text-[11px] text-muted-foreground" title={selectedMaterialVariant.sku || undefined}>
                  {selectedMaterialVariant.sku ? `SKU ${selectedMaterialVariant.sku}` : 'Sem SKU próprio'}
                  {Number(selectedMaterialVariant.unit_price_override) > 0
                    ? ` · preço próprio ${formatCurrency(Number(selectedMaterialVariant.unit_price_override))}`
                    : ' · usa preço da tabela/ficha'}
                </p>
              )}
              {/* Variante que não resolve grupo nenhum: `variant_drives_*` da
                  ficha está desligado e a variante não tem exceção por
                  componente. O sintoma era mudo — a lista de cores vinha vazia
                  ("Nenhuma cor encontrada") e a produção seguia cortando o
                  material da ficha. Diz o motivo e leva ao lugar de resolver.

                  ⚠ `mainGroupForNewColor` sozinho NÃO prova no-op:
                  `resolveMaterialVariantColorGroup` só olha cabedal e forração,
                  então a variante que troca apenas a PLACA/EVA da palmilha
                  (`insole_material_*`) resolve de verdade em
                  `resolve_insole_material_for_variant` e cairia neste aviso
                  dizendo uma falsidade. `hasVariantComponentPin` cobre os pinos
                  de palmilha — é o mesmo helper que o guard de save usa. */}
              {selectedMaterialVariant
                && !mainGroupForNewColor
                && !hasVariantComponentPin(selectedMaterialVariant, allProducts) && (
                <p className="mt-1 text-[11px] leading-snug text-amber-600 dark:text-amber-400">
                  Esta variante não substitui componente nenhum desta ficha: não há cores dela
                  para escolher e o corte/débito continua saindo do material da ficha.{' '}
                  <button
                    type="button"
                    className="underline font-medium"
                    onClick={() => window.open(`/fichas-tecnicas?ref=${selectedRef?.id || ''}&tab=variants`, '_blank', 'noopener,noreferrer')}
                  >
                    Marque os componentes que seguem a variante
                  </button>.
                </p>
              )}
            </div>
          )}

          {/* Fallback: ficha tem upper_material textual mas zero variantes
              cadastradas em reference_material_variants. Mostra read-only pro
              user saber qual cabedal vai ser usado. Débito continua via BOM
              da ficha (sheet_materials). Reportado em 20/05/2026 — user
              cadastrou Napa Santorine no campo Cabedal e estranhou não
              aparecer nada no PV. */}
          {activeMaterialVariants.length === 0 && mainGroupForNewColor && (
            <div className="md:col-span-3">
              <Label className="text-xs font-bold text-muted-foreground uppercase mb-1 block">
                Material
              </Label>
              <div className="h-9 px-3 rounded-md border bg-muted/30 flex items-center text-xs text-muted-foreground">
                {mainGroupForNewColor.name}
                <span className="ml-auto text-xs text-muted-foreground/70 uppercase tracking-wider">
                  da ficha
                </span>
              </div>
            </div>
          )}

          {/* Cor — o material nunca fica "por escolher": nulo = material da ficha.
              O bloqueio "escolha o material primeiro" saiu junto com o estado
              que ele protegia; na SR02 ele deixava a cor sem opção alguma. */}
          {(() => {
            // Sem tiras + variante com cor de cabedal resolvida: a cor fica
            // TRAVADA na variação (read-only) — garante o nome da variação de cor
            // no PV, NF-e e etiqueta. Com tiras, mantém o seletor (forração/tiras
            // podem ter cor própria).
            const lockedToVariation = !hasStrapsEffective && !!variantCabedalColor;
            return (
          <div className="md:col-span-3">
            <Label className="text-xs font-bold uppercase mb-1 block flex items-center gap-1 text-muted-foreground">
              Cor Principal
              {lockedToVariation && (
                <span
                  className="inline-flex items-center gap-1 ml-1 px-1.5 py-0.5 rounded bg-primary/10 text-primary text-xs font-bold border border-primary/20 normal-case"
                  title="Sem tiras, a cor segue a variação do material (cabedal) — vai pro PV, NF-e e etiqueta"
                >
                  variação
                </span>
              )}
            </Label>
            {lockedToVariation ? (
              <div
                className="h-9 px-3 rounded-md border bg-muted/30 flex items-center gap-2 text-xs"
                title="Cor travada na variação do material (cabedal). Sem tiras, a sandália é de cor única — esta cor vai pro PV, NF-e e etiqueta."
              >
                <Palette className="h-3.5 w-3.5 text-primary flex-shrink-0" />
                <span className="font-semibold text-foreground uppercase truncate">{variantCabedalColor}</span>
                <span className="ml-auto text-xs text-muted-foreground/70 uppercase tracking-wider whitespace-nowrap">da variação</span>
              </div>
            ) : (
            <div className="flex gap-1">
              <ColorSearchSelect
                colors={availableColors}
                value={item.color}
                onSelect={(v) => onUpdate(index, 'color', v)}
                emptyHint={selectedMaterialVariant && !mainGroupForNewColor && !hasVariantComponentPin(selectedMaterialVariant, allProducts)
                  ? `A variante ${selectedMaterialVariant.material_name} não substitui componente nenhum desta ficha, então não há cores dela para listar.`
                  : selectedMaterialVariant && !mainGroupForNewColor
                  ? `A variante ${selectedMaterialVariant.material_name} troca só a placa/EVA da palmilha, que não tem cor comercial — a cor aqui continua vindo do material da ficha.`
                  : mainGroupForNewColor
                    ? `Nenhum item ativo com cor no grupo ${mainGroupForNewColor.name}.`
                    : undefined}
                onAddNew={mainGroupForNewColor ? (color) => {
                  // Cor principal (forração/cabedal) → abre a MESMA tela do
                  // Estoque (ProductFormDialog) como modal, com grupo + cor
                  // pré-preenchidos. Tiras são preparadas automaticamente.
                  setColorProductGroupId(mainGroupForNewColor.id);
                  setColorProductColor(color);
                  setColorProductDialogOpen(true);
                } : undefined}
              />
              {onSaveStateAndNavigate && activeMaterialVariants.length === 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-9 w-9 flex-shrink-0"
                  title="Cadastrar material no estoque"
                  aria-label="Cadastrar material no estoque"
                  onClick={onSaveStateAndNavigate}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
            )}
          </div>
            );
          })()}

          {canSeeFinancialValues && (
            <div className="md:col-span-2">
              <Label className="text-xs font-bold text-muted-foreground uppercase mb-1 block">Preço Unitário</Label>
              <div className="relative">
                <NumberInput
                  value={item.unit_price}
                  // Clamp >=0: o NumberInput não impede negativo colado (min é
                  // prop morta lá), e preço negativo entrava no total/AR/margem.
                  onChange={(v) => {
                    lastAppliedAutoPrice.current = null;
                    manualPriceEdited.current = true;
                    onUpdate(index, 'unit_price', Math.max(0, v));
                  }}
                  className="h-9 font-mono text-xs"
                  decimals={2}
                />
                {pdv > 0 && !isAdmin && <div className="absolute right-2 top-1/2 -translate-y-1/2"><Lock className="h-3 w-3 text-muted-foreground opacity-30" /></div>}
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-[11px] leading-tight text-muted-foreground">
                <CurrencyDollar className={cn('h-3 w-3', priceIsManual ? 'text-amber-600' : 'text-primary')} />
                <span className={cn(priceIsManual && 'text-amber-700 dark:text-amber-300')}>{priceSourceLabel}</span>
                {priceMatchesAuto && appliedAutoPrice?.resolution.tableRule?.tier.minQty
                  ? <span>· a partir de {appliedAutoPrice.resolution.tableRule.tier.minQty} pares</span>
                  : null}
              </div>
              {(() => {
                // Teto de desconto (c): avisa (não bloqueia) quando o preço cai mais
                // que max_discount_pct abaixo do preço de tabela do cliente.
                if (!priceLookup || !selectedRef || maxDiscountPct <= 0) return null;
                const tablePrice = resolvePrice(priceLookup, selectedRef.id, item.color || '', Number(item.quantity) || 0);
                if (tablePrice <= 0 || !(item.unit_price > 0)) return null;
                const floor = tablePrice * (1 - maxDiscountPct / 100);
                if (item.unit_price >= floor - 0.005) return null;
                const descPct = ((tablePrice - item.unit_price) / tablePrice) * 100;
                return (
                  <p className="text-[11px] text-amber-600 mt-1 font-medium leading-tight">
                    Desconto {descPct.toFixed(1)}% &gt; teto {maxDiscountPct.toFixed(0)}% · tabela {formatCurrency(tablePrice)}, mín {formatCurrency(floor)}
                  </p>
                );
              })()}
            </div>
          )}

          <div className="md:col-span-1">
            <Label className="text-xs font-bold text-muted-foreground uppercase mb-1 block text-center">Fichas</Label>
              <NumberInput
                value={fichas}
                onChange={(v) => setFichas(Math.max(1, v))}
                className="h-9 font-mono text-xs text-center"
                min={1}
                step="1"
              />
          </div>

          {/* Grade copy button — only in main row when no material groups (to keep 12-col total).
              When material groups exist, this button moves to the grade section header. */}
          {activeMaterialVariants.length === 0 && (
            <div className="md:col-span-2 flex justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 px-3 gap-1.5 text-xs font-bold uppercase tracking-widest w-full"
                onClick={() => onCopyGradeFromPrevious?.(index)}
                disabled={index === 0}
              >
                <Check className="h-3.5 w-3.5 text-primary" /> Grade
              </Button>
            </div>
          )}
        </div>

        {activeMaterialVariants.length === 0 && !!item.material_variant_id && !selectedMaterialVariant && (
          <div className="flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-bold text-destructive">Variante de material inativa</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                Esta referência não possui outra variante ativa. Limpe o vínculo antigo para voltar ao material publicado na ficha.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0"
              onClick={() => {
                // Só limpa o vínculo da variante inativa. A cor comercial do
                // item costuma continuar válida no material da ficha — apagar
                // forçava o operador a reescolher CHAMPAGNE etc. sem necessidade.
                onUpdate(index, 'material_variant_id', null);
              }}
            >
              Usar material da ficha
            </Button>
          </div>
        )}

        {/* Dublagem: só renderiza quando o cabedal resolvido tem ≥2 camadas
            (o próprio controle consulta product_group_layers e some se não for
            composto). Cola é herdada da ficha — somente leitura no PV. */}
        <SaleOrderItemDublagemControls
          upperGroupId={
            selectedMaterialVariant?.upper_material_group_id
            || (!!(sheetSpecs as { variant_drives_upper?: boolean } | null)?.variant_drives_upper
              ? selectedMaterialVariant?.main_material_group_id
              : null)
            || sheetSpecs?.upper_material_group_id
            || null
          }
          pvColor={item.color || ''}
          upperDm2Total={upperDm2TotalForDublagem}
          dublagemMode={item.dublagem_mode ?? null}
          glueId={(sheetSpecs as { dublagem_glue_id?: string | null } | null)?.dublagem_glue_id ?? null}
          onModeChange={(mode) => {
            if (onUpdateFields) onUpdateFields(index, { dublagem_mode: mode });
            else onUpdate(index, 'dublagem_mode', mode);
          }}
        />

        {/* Grade Section — mesma dobra dos campos; classificação do solado
            entra no próprio header da grade, sem faixa extra. */}
        <div className="rounded-md border border-border/60 overflow-hidden bg-muted/5">
          <div className="bg-muted/30 px-2 py-1 border-b flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Grade</span>
              {soleSizeRange?.classification && (
                <span className={cn(
                  'truncate text-[10px] font-bold uppercase tracking-wider',
                  soleSizeRange.classification === 'tradicional' && 'text-emerald-700 dark:text-emerald-400',
                  soleSizeRange.classification === 'palmilha_pronta' && 'text-violet-700 dark:text-violet-400',
                  soleSizeRange.classification === 'conjugado' && 'text-amber-700 dark:text-amber-400',
                )}>
                  · {soleSizeRange.classification === 'tradicional' ? 'Tradicional' : soleSizeRange.classification === 'palmilha_pronta' ? 'Palmilha pronta' : 'Conjugado'}
                  {soleSizeRange.classification === 'conjugado' && soleConjugations.length > 0
                    ? ` · ${soleConjugations.length} slot${soleConjugations.length !== 1 ? 's' : ''}`
                    : ''}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {/* Grade copy button moves here when material groups are present */}
              {activeMaterialVariants.length > 0 && index > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 gap-1 text-xs font-bold uppercase tracking-widest text-muted-foreground"
                  onClick={() => onCopyGradeFromPrevious?.(index)}
                >
                  <Check className="h-3 w-3 text-primary" /> Copiar grade
                </Button>
              )}
              <div className="text-xs font-bold">
                {fichas > 1 ? (
                  <>
                    {gradeTotal} <span className="text-muted-foreground font-normal">×</span> {fichas} ={' '}
                    <span className="text-primary">{totalPairs}</span>
                    <span className="text-muted-foreground font-normal"> pares</span>
                  </>
                ) : (
                  <>
                    {gradeTotal} <span className="text-muted-foreground font-normal">pares</span>
                  </>
                )}
              </div>
            </div>
          </div>
          <div className="p-2">
            <div className="flex gap-1 justify-center flex-wrap">
              {SIZES.map(size => {
                const val = grade[size] || 0;
                const isConjugated = size.includes('/');
                // Audit visual #15: tamanho órfão = está no grade mas fora do
                // range atual do solado. Marcado em âmbar pra usuário ver
                // claramente que é dado preservado (não vai sumir ao salvar).
                const isOrphan = orphanSizes.has(size);
                return (
                  <div key={size} className="text-center relative" style={{ width: isConjugated ? '4.6rem' : (isInfantil ? '3rem' : '3.2rem') }}>
                    {isOrphan && (
                      <span
                        className="absolute -top-1 -right-1 z-10 inline-flex items-center justify-center h-4 w-4 rounded-full bg-amber-500 text-white text-xs font-bold border border-background shadow-sm"
                        title={`Tamanho ${size} fora do range atual do solado, mas preservado do PV original`}
                      >
                        ⚠
                      </span>
                    )}
                    <label
                      className={cn(
                        "text-[10px] font-bold block mb-0.5",
                        isOrphan
                          ? 'text-amber-700 dark:text-amber-300'
                          : isConjugated ? 'text-primary' : 'text-muted-foreground',
                      )}
                      title={isOrphan
                        ? `Tamanho ${size} fora do range atual do solado, mas preservado do PV original`
                        : undefined}
                    >
                      {size}
                    </label>
                    <NumberInput
                      value={val || 0}
                      onChange={(v) => handleGradeChange(size, Math.max(0, Math.floor(v)))}
                      min={0}
                      step="1"
                      decimals={0}
                      inputMode="numeric"
                      placeholder="–"
                      className={cn(
                        "h-8 px-1 text-sm text-center rounded border transition-colors md:text-sm",
                        val > 0 ? 'border-primary/50 bg-primary/5 font-bold ring-1 ring-primary/10' : 'border-input hover:bg-muted/30',
                        isConjugated && 'border-primary/30',
                        isOrphan && 'border-amber-400 bg-amber-50 dark:bg-amber-950/30 ring-1 ring-amber-300/40',
                      )}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Aviso: cor principal não cadastrada nos materiais de área coloridos
            (forração / cabedal). Espelha o aviso das tiras. O débito (SQL)
            resolve esses materiais pela cor principal do PV; se o grupo é
            gerido por cor mas a cor não existe, o débito PULA o material
            (vira ruptura) em vez de baixar a cor errada. Avisar aqui evita
            a surpresa só na produção. */}
        {coverColorIssues.length > 0 && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/5 text-xs text-amber-900 dark:text-amber-300">
            <button
              type="button"
              className="flex w-full items-center gap-1.5 px-2 py-1 text-left hover:bg-amber-500/10"
              aria-expanded={coverAlertOpen}
              onClick={() => setCoverAlertOpen((o) => !o)}
            >
              {coverAlertOpen
                ? <CaretDown className="h-3 w-3 shrink-0" weight="bold" />
                : <CaretRight className="h-3 w-3 shrink-0" weight="bold" />}
              <Warning className="h-3.5 w-3.5 shrink-0" weight="fill" />
              <span className="min-w-0 flex-1 truncate font-medium">
                Cor "{item.color}" sem estoque em {coverColorIssues.map(i => i.name).join(', ')}
              </span>
              <Badge variant="outline" className="h-4 shrink-0 border-amber-500/40 bg-card px-1 text-[10px]">
                bloqueia save
              </Badge>
            </button>
            {coverAlertOpen && (
              <div className="space-y-2 border-t border-amber-500/30 px-2 py-2">
                <p>
                  Sem produto nessa cor o débito é <strong>pulado</strong> (vira ruptura) — e o pedido <strong>não salva</strong> até cadastrar.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {coverColorIssues.map(iss => (
                    <Button
                      key={iss.groupId}
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs gap-1 border-amber-500/40 bg-card hover:bg-amber-500/10 text-amber-700 dark:text-amber-400"
                      onClick={() => {
                        setColorProductGroupId(iss.groupId);
                        setColorProductColor(item.color || '');
                        setColorProductDialogOpen(true);
                      }}
                      title={`Cadastrar produto "${iss.name} - ${item.color}" no estoque`}
                    >
                      <Plus className="h-3 w-3" /> Cadastrar "{iss.name}"
                    </Button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {strapSnapshotMissing && (
          <div className="rounded-md border border-destructive/40 bg-destructive/5 text-sm">
            <button
              type="button"
              className="flex w-full items-center gap-1.5 px-2 py-1 text-left text-xs hover:bg-destructive/10"
              aria-expanded={strapSnapAlertOpen}
              onClick={() => setStrapSnapAlertOpen((o) => !o)}
            >
              {strapSnapAlertOpen
                ? <CaretDown className="h-3 w-3 shrink-0 text-destructive" weight="bold" />
                : <CaretRight className="h-3 w-3 shrink-0 text-destructive" weight="bold" />}
              <Warning className="h-3.5 w-3.5 shrink-0 text-destructive" />
              <span className="min-w-0 flex-1 truncate font-semibold text-destructive">
                Demanda de tira não resolvida
              </span>
            </button>
            {strapSnapAlertOpen && (
              <div className="space-y-1 border-t border-destructive/30 px-2 py-2">
                <p className="text-xs text-muted-foreground">
                  A ficha indica que esta referência usa tiras, mas não há linhas técnicas no snapshot do item. O pedido não pode ser salvo sem identidade canônica.
                </p>
                <ReferenceLink referenceId={item.reference_id} newTab className="text-xs font-semibold">
                  Abrir ficha técnica e cadastrar as tiras
                </ReferenceLink>
              </div>
            )}
          </div>
        )}

        {/* Straps Section — fluxo sequencial: só abre após cor principal definida.
            Sem isso, ao selecionar referência com tiras o user via cor principal +
            tiras juntas e ficava confuso sobre qual preencher primeiro.
            Fallback: se o item já tem alguma tira com cor (edição de PV existente),
            sempre mostra. */}
        {(() => {
          const straps = strapPresentationDefinitions;
          if (straps.length === 0) return null;
          const anyStrapHasColor = straps.some((s: any) => !!s?.color);
          const principalDefined = !!item.color;
          // Se cor principal ainda não foi escolhida E nenhuma tira ainda tem cor,
          // mostra placeholder com hint em vez da section completa.
          if (!principalDefined && !anyStrapHasColor) {
            return (
              <div className="rounded-lg border border-dashed border-border/60 bg-muted/20 px-3 py-2 text-xs text-muted-foreground italic flex items-center gap-2">
                <span className="inline-block w-1.5 h-1.5 rounded-full bg-muted-foreground/40" />
                Defina a <strong className="text-foreground">Cor Principal</strong> acima para abrir as <strong className="text-foreground">cores das {straps.length} tira{straps.length > 1 ? 's' : ''}</strong>.
              </div>
            );
          }
          return null;
        })()}
        {strapViabilityBlocking.length > 0 && (
          <StrapViabilityNotice
            context="pv"
            blocking={strapViabilityBlocking}
            correctionHref={correctionQueueHref()}
            onFix={(issue, related) => setStrapViabilityFix({ issue, related })}
          />
        )}
        <StrapViabilityFixDialog
          issue={strapViabilityFix?.issue ?? null}
          related={strapViabilityFix?.related}
          open={!!strapViabilityFix}
          onOpenChange={(open) => { if (!open) setStrapViabilityFix(null); }}
          onResolved={() => { void strapViabilityQuery.refetch(); }}
          openInNewTab
          onSwitchToPrestador={strapViabilityFix?.issue.options?.prestador.ok
            ? () => {
              const target = ((item.strap_colors as SaleOrderItemStrap[]) || [])
                .find((entry) => technicalStrapLineId(entry) === strapViabilityFix.issue.line_id);
              if (target && !isPurchasedReadyStrap(target)) applyStrapPvOrigem(target, 'fabrica');
            }
            : undefined}
        />
        {(item.strap_colors as any[])?.length > 0 && (!!item.color || ((item.strap_colors as any[]) || []).some((s: any) => !!s?.color)) && (() => {
          const straps = strapPresentationDefinitions;
          const snapshotStraps = (item.strap_colors as SaleOrderItemStrap[]) || [];
          const finishedGroupCount = straps.filter(
            (strap) => strapIdentityBasis(strap) === 'finished_product_group',
          ).length;
          const independentReferenceBaseCount = straps.filter(
            (strap) => strapIdentityBasis(strap) === 'reference_base'
              && strapColorMode(strap) === 'select_on_order',
          ).length;
          const hasOnlyFinishedGroups = finishedGroupCount === straps.length;
          const hasMixedStrapIdentities = finishedGroupCount > 0 && !hasOnlyFinishedGroups;
          const hasIndependentReferenceBase = independentReferenceBaseCount > 0;

          const strapToolbarHint = hasOnlyFinishedGroups
            ? 'Produtos acabados mantêm cor própria e saem diretamente do estoque.'
            : hasIndependentReferenceBase
              ? `${independentReferenceBaseCount} tira${independentReferenceBaseCount === 1 ? '' : 's'} de prestador recebe${independentReferenceBaseCount === 1 ? '' : 'm'} cor no pedido.${hasMixedStrapIdentities ? ' Produtos acabados mantêm cor própria.' : ''}`
              : hasMixedStrapIdentities
                ? `Tiras de prestador usam ${referenceBaseMaterialDirect}; produtos acabados mantêm cor própria.`
                : `As tiras por base da referência seguem a cor ${referenceBaseMaterialWithArticle}.`;

          return (
            <div className="rounded-md border border-border/60 overflow-hidden">
              <div className="px-2 py-1 border-b flex flex-wrap items-center justify-between gap-1.5 bg-muted/30">
                <span className="flex items-center gap-1.5">
                  <span
                    className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider"
                    title={strapToolbarHint}
                  >
                    {hasIndependentReferenceBase ? 'Cores das tiras' : 'Tiras'}
                  </span>
                  {hasIndependentReferenceBase && (
                    <Badge variant="secondary" className="h-4 px-1.5 text-[9px] font-semibold uppercase tracking-wider">
                      Multicolor
                    </Badge>
                  )}
                </span>
                {!productionExcluded && !strapColorOriginLockReason({ status: saleOrderStatus }) && (
                  <StrapPvOrigemBulkActions
                    disabled={productionExcluded}
                    onAllPrestador={() => {
                      // R2: a exceção vale para QUALQUER medida — só a tira de
                      // identidade acabada (sem napa) fica fora do Prestador.
                      const eligible = new Set(
                        straps
                          .filter((strap) => {
                            if (isPurchasedReadyStrap(strap)) return false;
                            const id = technicalStrapLineId(strap);
                            const fact = id ? strapFactsByLine?.[id] : undefined;
                            return !strapColorOriginLockReason({
                              status: saleOrderStatus,
                              consumed: fact?.consumed,
                              received: fact?.received,
                            });
                          })
                          .map((strap) => technicalStrapLineId(strap))
                          .filter((id): id is string => !!id),
                      );
                      if (eligible.size === 0) return;
                      const updated = snapshotStraps.map((strap) => {
                        const lineId = technicalStrapLineId(strap);
                        if (!lineId || !eligible.has(lineId)) return strap;
                        return { ...strap, pv_origem: 'prestador' as const };
                      });
                      let nextSourcing = strapSourcingMap;
                      updated.forEach((strap) => {
                        const lineId = technicalStrapLineId(strap);
                        if (!lineId || isPurchasedReadyStrap(strap)) return;
                        if (strap.pv_origem !== 'prestador') return;
                        nextSourcing = setInternalStrapSourcing(
                          nextSourcing,
                          lineId,
                          strapPreviewIdentityFromLine(strapLineByKey.get(lineId), strap.color_id),
                          strap.color_id,
                        );
                      });
                      // Um único write: dois onUpdate seguidos já são seguros via
                      // setState funcional, mas o patch atômico deixa explícito que
                      // pv_origem=Prestador (`fabrica`) e o sourcing viajam juntos.
                      if (onUpdateFields) onUpdateFields(index, { strap_colors: updated, strap_sourcing: nextSourcing });
                      else {
                        onUpdate(index, 'strap_colors', updated);
                        onUpdate(index, 'strap_sourcing', nextSourcing);
                      }
                    }}
                    onAllBuyReady={() => {
                      const eligible = new Set(
                        straps
                          .filter((strap) => {
                            if (!strapLineAllowsBuyReadyOrigem(strap) || isPurchasedReadyStrap(strap)) return false;
                            const id = technicalStrapLineId(strap);
                            const fact = id ? strapFactsByLine?.[id] : undefined;
                            return !strapColorOriginLockReason({
                              status: saleOrderStatus,
                              consumed: fact?.consumed,
                              received: fact?.received,
                            });
                          })
                          .map((strap) => technicalStrapLineId(strap))
                          .filter((id): id is string => !!id),
                      );
                      if (eligible.size === 0) return;
                      // Comprar pronto só registra napa · cor + metros (spec
                      // tira-comprar-pronto-so-registra, D2): a tira mantém a
                      // napa e a cor que tem — nunca a Cor Principal por cima.
                      const updated = snapshotStraps.map((strap) => {
                        const lineId = technicalStrapLineId(strap);
                        if (!lineId || !eligible.has(lineId)) return strap;
                        return { ...strap, pv_origem: 'sku_acabado' as const };
                      });
                      let nextSourcing = strapSourcingMap;
                      let skippedWithoutColor = 0;
                      updated.forEach((strap) => {
                        const lineId = technicalStrapLineId(strap);
                        if (!lineId || isPurchasedReadyStrap(strap)) return;
                        if (strap.pv_origem !== 'sku_acabado') return;
                        const candidate = buyReadyStrapSourcing(strap, strapLineByKey.get(lineId));
                        if (!candidate.color_id) {
                          skippedWithoutColor += 1;
                          return;
                        }
                        nextSourcing = setStrapSourcing(nextSourcing, lineId, candidate);
                      });
                      if (skippedWithoutColor > 0) {
                        toast.error(
                          skippedWithoutColor === 1
                            ? 'Uma tira ficou sem cor canônica — defina a cor antes de Comprar pronto.'
                            : `${skippedWithoutColor} tiras ficaram sem cor canônica — defina a cor antes de Comprar pronto.`,
                        );
                      }
                      if (onUpdateFields) onUpdateFields(index, { strap_colors: updated, strap_sourcing: nextSourcing });
                      else {
                        onUpdate(index, 'strap_colors', updated);
                        onUpdate(index, 'strap_sourcing', nextSourcing);
                      }
                    }}
                  />
                )}
              </div>
                {hasIndependentReferenceBase && !preserveCommittedStrapSnapshot && (
                  <div className="border-b border-border/60 px-2 py-1 text-[11px] leading-snug text-muted-foreground">
                    Cada tira vem com a cor principal{item.color ? <> (<strong className="text-foreground">{item.color}</strong>)</> : null} quando ela existe para a tira. Troque só as que forem diferentes.
                    {keptStrapColorsNote ? (
                      <span className="ml-1 font-medium text-foreground">{keptStrapColorsNote}</span>
                    ) : null}
                  </div>
                )}
                {!productionExcluded && (
                  <div className="border-b border-border/60 px-2 py-1 text-[10px] leading-snug text-muted-foreground">
                    Origem: padrão do catálogo (Prestador ou Comprar pronto); troque só na exceção. A origem vale para todas as cores do pedido.
                  </div>
                )}

              {strapStructuralContext.hasIssue && (
                <div className="flex flex-col gap-2 border-b border-destructive/30 bg-destructive/5 px-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-start gap-2">
                    <Warning className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                    <div>
                      <p className="text-xs font-semibold text-destructive">
                        Contexto estrutural incompleto em {strapStructuralContext.issueCount} tira{strapStructuralContext.issueCount === 1 ? '' : 's'}
                      </p>
                      <p className="text-xs leading-snug text-muted-foreground">
                        {strapStructuralContext.requiresReferenceBase
                          ? strapStructuralContext.hasPurchasedReady
                            ? 'Vincule a napa-base às linhas que seguem a referência e confirme as medidas e grupos acabados das demais.'
                            : 'Vincule a napa-base e as medidas canônicas das linhas que seguem a referência.'
                          : 'Vincule as medidas e os grupos acabados das tiras compradas. Napa-base não se aplica.'}
                      </p>
                    </div>
                  </div>
                  {preserveCommittedStrapSnapshot ? (
                    <div className="flex shrink-0 flex-col items-start gap-1 sm:items-end">
                      <span className="max-w-xs text-xs font-medium text-muted-foreground sm:text-right">
                        Este pedido já está comprometido. Corrija a ficha para os próximos pedidos; o snapshot atual permanecerá histórico.
                      </span>
                      <ReferenceLink referenceId={item.reference_id} newTab className="text-xs font-semibold">
                        Abrir ficha técnica
                      </ReferenceLink>
                    </div>
                  ) : strapCatalogLoading ? (
                    <span className="shrink-0 text-xs text-muted-foreground">Verificando permissão…</span>
                  ) : strapCatalog?.capabilities.resolve_strap_migration ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 shrink-0 gap-1.5 border-destructive/40 bg-background text-xs"
                      onClick={() => setStrapResolutionOpen(true)}
                    >
                      <Wrench className="h-3.5 w-3.5" /> Corrigir no estoque
                    </Button>
                  ) : (
                    <span className="shrink-0 text-xs font-medium text-muted-foreground">
                      Solicite a correção ao administrador.
                    </span>
                  )}
                </div>
              )}

              {/* O save materializa a tira interna pela napa-base efetiva da referência e
                  aborta o PV INTEIRO quando falta perfil de largura, SKU oficial
                  da cor ou rendimento aprovado. Antes disso só se descobria pelo
                  texto cru do RAISE, que não nomeia item nem napa. */}
              {!preserveCommittedStrapSnapshot
                && hasFollowMainReferenceBaseStraps
                && internalStrapReadiness?.requiresReferenceBase
                && internalStrapReadiness.ready === false && (
                <div className="flex flex-col gap-2 border-b border-amber-500/40 bg-amber-500/10 px-3 py-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex min-w-0 items-start gap-2">
                    <Warning className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    <div className="min-w-0 space-y-1">
                      <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                        Cadastro da tira de prestador incompleto
                        {internalStrapReadiness.baseGroupName
                          ? <> em <strong>{internalStrapReadiness.baseGroupName}</strong></>
                          : null}
                        {internalStrapReadiness.colorName
                          ? <> · {internalStrapReadiness.colorName}</>
                          : null}
                      </p>
                      <ul className="space-y-0.5">
                        {internalStrapReadiness.issues.map((issue) => (
                          <li
                            key={`${issue.code}-${issue.message}`}
                            className="text-[11px] leading-snug text-muted-foreground"
                          >
                            • {issue.message}
                          </li>
                        ))}
                      </ul>
                      <p className="text-[11px] leading-snug text-amber-800 dark:text-amber-300">
                        Enquanto isso não for resolvido o pedido inteiro não salva.
                      </p>
                    </div>
                  </div>
                  <Button asChild type="button" variant="outline" size="sm" className="h-8 shrink-0 gap-1.5 border-amber-500/40 bg-background text-xs">
                    <Link to="/tiras-artesanais?tab=cadastro" target="_blank" rel="noreferrer">
                      Abrir Hub de Tiras
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  </Button>
                </div>
              )}

              <div className="p-2 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                {straps.map((strap: any, sIdx: number) => {
                  const snapshotStrap = snapshotStraps[sIdx];
                  const lineId = technicalStrapLineId(strap);
                  const resolvedLine = lineId ? strapLineByKey.get(lineId) : undefined;
                  const purchasedReady = isPurchasedReadyStrap(strap);
                  const usesFinishedGroup = strapIdentityBasis(strap) === 'finished_product_group';
                  const materialMode = strapMaterialMode(strap);
                  const baseGroupId = materialBaseForStrap(strap, resolvedLine?.baseGroupId);
                  const materialOptions = productGroups.filter((group) =>
                    Array.isArray(strap.allowed_material_group_ids) && strap.allowed_material_group_ids.includes(group.id));
                  const materialName = strap.base_group_name
                    || productGroups.find((group) => group.id === baseGroupId)?.name
                    || resolvedLine?.baseGroupName;
                  // Tira multicolor que segue a referência: um seletor só, com as
                  // cores agrupadas por napa da referência (dono, 11/10/2026).
                  const napaChoice = !usesFinishedGroup
                    && strapChoosesReferenceNapa(strap)
                    && orderedReferenceNapas.length > 1;
                  const colorMode = strapColorMode(strap);
                  const selectsOnOrder = colorMode === 'select_on_order';
                  const resolution = resolutionLineForStrap(strapResolutionQuery.data, strap);
                  const confirmNewSku = (strap as { confirm_new_sku?: boolean }).confirm_new_sku === true;
                  const independentReferenceBase = !usesFinishedGroup && selectsOnOrder;
                  const lineFact = lineId ? strapFactsByLine?.[lineId] : undefined;
                  const colorOriginLock = strapColorOriginLockReason({
                    status: saleOrderStatus,
                    consumed: lineFact?.consumed,
                    received: lineFact?.received,
                  });
                  const readOnlyHistoricalColor = !!colorOriginLock;
                  const identityColors = strapColorsForIdentity(
                    strapCatalog,
                    strap,
                    baseGroupId,
                  );
                  const selectedColor = strapCatalog?.colors.find((entry) => entry.id === strap.color_id);
                  const colorIsAvailable = !!strap.color_id
                    && identityColors.some((entry) => entry.id === strap.color_id);
                  const displayedColors = selectedColor && !colorIsAvailable
                    ? [selectedColor, ...identityColors]
                    : identityColors;
                  const stockGroupId = purchasedReadyStockGroupId(strap);
                  const identityGroupResolved = usesFinishedGroup
                    ? !!stockGroupId
                    : isUuid(baseGroupId);
                  const canonicalMeasure = isUuid(strap.measure_id)
                    ? strapCatalog?.measures.find((entry) => entry.id === strap.measure_id && entry.active !== false)
                    : null;
                  const canonicalType = strapCatalog?.types.find((entry) => entry.id === strap.strap_type_id);
                  const measureResolved = isUuid(strap.strap_type_id)
                    && !!canonicalMeasure
                    && canonicalMeasure.strap_type_id === strap.strap_type_id;
                  const wantsPurchasedReady = strapLineWantsBuyReady(strap);
                  const buyReadyGroupResolved = usesFinishedGroup
                    ? identityGroupResolved
                    : isUuid(strap.group_id);
                  const buyReadyCatalogIncomplete = wantsPurchasedReady
                    && buyReadyGroupResolved
                    && measureResolved
                    && isUuid(strap.color_id)
                    && !strapLinesLoading
                    && !!resolvedLine
                    && (!resolvedLine.strapVariantId || !resolvedLine.canBuyReady);
                  const hasBuyReadyVariant = isUuid(resolvedLine?.strapVariantId)
                    && !!resolvedLine?.canBuyReady;
                  const buyReadyCatalogHref = hasBuyReadyVariant
                    ? `/tiras-artesanais?tab=cadastro&editor=1&mode=review&origin=pv&purpose=stock_variant&variantId=${encodeURIComponent(resolvedLine.strapVariantId)}`
                    : '/tiras-artesanais?tab=diagnostico';
                  const canManageBuyReadyCatalog = strapCatalog?.capabilities.manage_strap_catalog === true;
                  // Lacuna comercial EXATA desta linha (medida, grupo acabado e
                  // cor por UUID). É o que o servidor recusa ao salvar o PV.
                  const buyReadyGap = lineId ? buyReadyGapByLineId.get(lineId) : undefined;
                  return (
                    <div key={strap.id || sIdx} className="space-y-1">
                      <div className="flex min-w-0 items-baseline justify-between gap-2">
                        <span className="text-[10px] font-bold text-muted-foreground uppercase truncate">{strap.label || `Tira ${sIdx + 1}`}</span>
                        <span
                          className="min-w-0 truncate text-[10px] text-muted-foreground"
                          title={`${canonicalType?.name || strap.group_name || 'Não identificado'}${canonicalMeasure?.display_name ? ` · ${canonicalMeasure.display_name}` : ''}${!usesFinishedGroup && !(materialMode === 'select_on_order' && !preserveCommittedStrapSnapshot) ? ` · Material: ${materialName || (materialMode === 'follow_reference' ? 'Segue a referência' : 'Não resolvido')}` : ''}`}
                        >
                          {canonicalType?.name || strap.group_name || 'Não identificado'}
                          {canonicalMeasure?.display_name ? ` · ${canonicalMeasure.display_name}` : ''}
                          {!usesFinishedGroup && !(materialMode === 'select_on_order' && !preserveCommittedStrapSnapshot) ? (
                            <> · Material: {materialName || (materialMode === 'follow_reference' ? 'Segue a referência' : 'Não resolvido')}</>
                          ) : null}
                        </span>
                      </div>
                      {!usesFinishedGroup && materialMode === 'select_on_order' && !preserveCommittedStrapSnapshot ? (
                        <Select
                          value={baseGroupId || ''}
                          disabled={!strapCatalog || strapCatalogLoading}
                          onValueChange={(groupId) => {
                            if (!strapCatalog || strapCatalogLoading) return;
                            const group = materialOptions.find((entry) => entry.id === groupId);
                            if (!group || groupId === baseGroupId) return;
                            const availableColors = strapColorsForIdentity(strapCatalog, strap, groupId);
                            const retainedColor = availableColors.find((entry) => entry.id === strap.color_id);
                            const updated = snapshotStraps.map((entry) => (
                              technicalStrapLineId(entry) === lineId ? {
                                ...entry, base_group_id: group.id, base_group_name: group.name,
                                ...(selectsOnOrder ? {
                                  color_id: retainedColor?.id || null,
                                  color: retainedColor?.name || '',
                                } : {}),
                              } : entry
                            ));
                            onUpdate(index, 'strap_colors', updated);
                            onUpdate(index, 'strap_sourcing', setStrapSourcing(strapSourcingMap, lineId, null));
                          }}
                        >
                          <SelectTrigger className="h-8" aria-label={`Material de ${strap.label || `Tira ${sIdx + 1}`}`}>
                            <SelectValue placeholder="Selecione o material desta posição" />
                          </SelectTrigger>
                          <SelectContent>
                            {materialOptions.map((group) => <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      ) : null}
                      {usesFinishedGroup && stockGroupId && (!isUuid(strap.measure_id) || !isUuid(strap.strap_type_id)) ? (() => {
                        const skus = purchasedReadySkusForGroup(strapCatalog, stockGroupId);
                        const pinned = (strap as { finished_product_id?: string | null }).finished_product_id
                          || getStrapSourcingSelection(strapSourcingMap, lineId)?.finished_product_id
                          || '';
                        const pinSku = (productId: string) => {
                          const product = skus.find((entry) => entry.id === productId);
                          if (!product) return;
                          const colorId = strapCatalog?.colors.find((entry) =>
                            entry.active && entry.name.trim().toUpperCase() === String(product.color || '').trim().toUpperCase(),
                          )?.id || null;
                          const updated = [...snapshotStraps];
                          const snapshotIndex = lineId
                            ? updated.findIndex((entry) => technicalStrapLineId(entry) === lineId)
                            : sIdx;
                          const snapshot = updated[snapshotIndex];
                          if (!snapshot) return;
                          updated[snapshotIndex] = {
                            ...snapshot,
                            finished_product_id: product.id,
                            color: product.color || product.name || snapshot.color,
                            color_id: colorId,
                          };
                          const nextSourcing = setStrapSourcing(strapSourcingMap, lineId, {
                            source_mode: 'buy_ready',
                            color_id: colorId,
                            strap_variant_id: null,
                            finished_product_id: product.id,
                            recipe_id: null,
                            gross_required_m: buyReadyStrapRequiredM(strap, item.grade, item.fichas),
                          });
                          if (onUpdateFields) onUpdateFields(index, { strap_colors: updated, strap_sourcing: nextSourcing });
                          else {
                            onUpdate(index, 'strap_colors', updated);
                            onUpdate(index, 'strap_sourcing', nextSourcing);
                          }
                        };
                        if (skus.length === 0) {
                          return (
                            <p className="text-[11px] leading-snug text-destructive">
                              O grupo {strap.group_name || 'desta tira'} não tem SKU ativo em metros.
                              Cadastre o produto nesse grupo de estoque. O pedido não cria SKU.
                            </p>
                          );
                        }
                        return (
                          <div className="space-y-1">
                            <Select
                              value={skus.some((entry) => entry.id === pinned) ? pinned : ''}
                              disabled={!!readOnlyHistoricalColor || !strapCatalog || strapCatalogLoading}
                              onValueChange={pinSku}
                            >
                              <SelectTrigger className={cn('h-8', !pinned && 'border-amber-500/60')} aria-label={`SKU de ${strap.label || `Tira ${sIdx + 1}`}`}>
                                <SelectValue placeholder="Selecione o SKU da tira" />
                              </SelectTrigger>
                              <SelectContent>
                                {skus.map((product) => (
                                  <SelectItem key={product.id} value={product.id}>
                                    {product.name}{product.color ? ` · ${product.color}` : ''}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            {!pinned && (
                              <p className="text-[11px] leading-tight text-destructive">
                                Selecione o SKU. A baixa usa esse produto, sem medida nem cor do Hub.
                              </p>
                            )}
                          </div>
                        );
                      })() : readOnlyHistoricalColor && (selectsOnOrder || colorMode === 'follow_main') ? (
                        <div className="flex h-8 items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/30 px-2 text-xs">
                          <span className="truncate font-medium">
                            {strap.color || 'Cor histórica não informada'}
                          </span>
                          <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                            histórico
                          </span>
                        </div>
                      ) : napaChoice && selectsOnOrder ? (
                        <Select
                          value={isUuid(strap.color_id) && isUuid(baseGroupId)
                            ? `${baseGroupId}${NAPA_COLOR_SEPARATOR}${strap.color_id}`
                            : ''}
                          disabled={!item.reference_id || !strapCatalog || strapCatalogLoading || !measureResolved}
                          onValueChange={(value) => {
                            const [napaId, colorId] = value.split(NAPA_COLOR_SEPARATOR);
                            const napa = orderedReferenceNapas.find((entry) => entry.id === napaId);
                            const canonical = napa
                              ? strapColorsForIdentity(strapCatalog, strap, napa.id).find((entry) => entry.id === colorId)
                              : undefined;
                            if (!napa || !canonical) return;
                            const updated = [...snapshotStraps];
                            const snapshotIndex = lineId
                              ? updated.findIndex((entry) => technicalStrapLineId(entry) === lineId)
                              : sIdx;
                            const snapshot = updated[snapshotIndex];
                            if (!snapshot) return;
                            const [recolored] = applyStrapLineColor(
                              [snapshot],
                              strapColorLineKey(snapshot),
                              { id: canonical.id, name: canonical.name },
                            );
                            updated[snapshotIndex] = {
                              ...recolored,
                              base_group_id: napa.id,
                              base_group_name: napa.name,
                            };
                            const nextSourcing = rehydrateStrapSourcingAfterColor(
                              strapSourcingMap,
                              technicalStrapLineId(snapshot),
                              canonical.id,
                              snapshot.pv_origem,
                            );
                            if (onUpdateFields) onUpdateFields(index, { strap_colors: updated, strap_sourcing: nextSourcing });
                            else {
                              onUpdate(index, 'strap_colors', updated);
                              onUpdate(index, 'strap_sourcing', nextSourcing);
                            }
                          }}
                        >
                          <SelectTrigger
                            className={cn('h-8', !strap.color_id && 'border-amber-500/60')}
                            aria-label={`Napa e cor de ${strap.label || `Tira ${sIdx + 1}`}`}
                          >
                            <SelectValue placeholder={strap.color
                              ? `${strap.color} — confirme no catálogo`
                              : 'Selecione a napa e a cor'}
                            >
                              {strap.color ? `${materialName ? `${materialName} · ` : ''}${strap.color}` : undefined}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent searchable searchPlaceholder="Buscar napa ou cor…" searchLabel="Cores por napa"
                            searchEmptyText={canCreateStrapColor
                              ? 'Cor não encontrada. Use Cadastrar cor abaixo do seletor.'
                              : 'Nenhuma cor cadastrada corresponde à busca.'}>
                            {orderedReferenceNapas.map((napa) => {
                              const napaColors = strapColorsForIdentity(strapCatalog, strap, napa.id);
                              const invalidSelection = napa.id === baseGroupId
                                && !!selectedColor
                                && !napaColors.some((entry) => entry.id === selectedColor.id);
                              return (
                                <SelectGroup key={napa.id}>
                                  <SelectLabel className="text-[10px] uppercase tracking-wider text-muted-foreground">
                                    {napa.name}{napa.id === itemDefaultNapa ? ' · material do item' : ''}
                                  </SelectLabel>
                                  {invalidSelection && (
                                    <SelectItem value={`${napa.id}${NAPA_COLOR_SEPARATOR}${selectedColor.id}`} disabled>
                                      {selectedColor.name} · vínculo inválido
                                    </SelectItem>
                                  )}
                                  {napaColors.map((entry) => (
                                    <SelectItem
                                      key={entry.id}
                                      value={`${napa.id}${NAPA_COLOR_SEPARATOR}${entry.id}`}
                                      textValue={entry.name}
                                      aria-label={`${napa.name} ${entry.name}`}
                                    >
                                      {entry.name}
                                    </SelectItem>
                                  ))}
                                  {napaColors.length === 0 && (
                                    <SelectItem value={`${napa.id}${NAPA_COLOR_SEPARATOR}sem-cor`} disabled>
                                      Nenhuma cor cadastrada nesta napa
                                    </SelectItem>
                                  )}
                                </SelectGroup>
                              );
                            })}
                          </SelectContent>
                        </Select>
                      ) : (selectsOnOrder || colorMode === 'follow_main') ? (
                        <Select
                          value={strap.color_id || ''}
                          disabled={!item.reference_id || !strapCatalog || strapCatalogLoading || strapLinesLoading || !identityGroupResolved || !measureResolved}
                          onValueChange={(colorId) => {
                            const canonical = identityColors.find((entry) => entry.id === colorId);
                            if (!canonical) return;
                            const updated = [...snapshotStraps];
                            const snapshotIndex = lineId
                              ? updated.findIndex((entry) => technicalStrapLineId(entry) === lineId)
                              : sIdx;
                            const snapshot = updated[snapshotIndex];
                            if (!snapshot) return;
                            updated[snapshotIndex] = applyStrapLineColor(
                              [snapshot],
                              strapColorLineKey(snapshot),
                              { id: canonical.id, name: canonical.name },
                            )[0];
                            const nextSourcing = rehydrateStrapSourcingAfterColor(
                              strapSourcingMap,
                              technicalStrapLineId(snapshot),
                              canonical.id,
                              snapshot.pv_origem,
                            );
                            if (onUpdateFields) onUpdateFields(index, { strap_colors: updated, strap_sourcing: nextSourcing });
                            else {
                              onUpdate(index, 'strap_colors', updated);
                              onUpdate(index, 'strap_sourcing', nextSourcing);
                            }
                          }}
                        >
                          <SelectTrigger
                            className={cn('h-8', !strap.color_id && 'border-amber-500/60')}
                            aria-label={`Cor de ${strap.label || `Tira ${sIdx + 1}`}`}
                          >
                            <SelectValue
                              placeholder={strap.color
                                ? `${strap.color} — confirme no catálogo`
                                : 'Selecione a cor canônica'}
                            />
                          </SelectTrigger>
                          <SelectContent searchable searchPlaceholder="Buscar cor…" searchLabel="Cores do material"
                            searchEmptyText={independentReferenceBase && canCreateStrapColor
                              ? 'Cor não encontrada. Use Cadastrar cor abaixo do seletor.'
                              : 'Nenhuma cor cadastrada corresponde à busca.'}>
                            {displayedColors.map((entry) => (
                              <SelectItem key={entry.id} value={entry.id} disabled={!identityColors.some((color) => color.id === entry.id)}>{entry.name}{entry.id === strap.color_id && !colorIsAvailable ? ' · vínculo inválido' : ''}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <div className="flex h-8 items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/30 px-2 text-xs">
                          <span className="truncate font-medium">{strap.color || item.color || `Aguardando cor ${referenceBaseMaterialWithArticle}`}</span>
                          <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">cor {referenceBaseMaterialWithArticle}</span>
                        </div>
                      )}
                      {(resolution && (resolution.uses_stock_m != null || resolution.shortage_m != null || resolution.status === 'pending')) && (
                        <p className={cn(
                          'text-[11px] leading-snug',
                          (resolution.shortage_m || 0) > 0 ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-muted-foreground',
                        )}>
                          {resolution.status === 'pending' && resolution.message
                            ? resolution.message
                            : formatStrapStockUse(resolution.uses_stock_m, resolution.shortage_m)}
                        </p>
                      )}
                      {((resolution?.needs_confirmation || resolution?.status === 'create_sku')
                        && resolution?.uses_napa === false
                        && !readOnlyHistoricalColor) && (
                        <label className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-50/60 px-2 py-1.5 text-[11px] leading-snug text-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
                          <Checkbox
                            checked={confirmNewSku}
                            onCheckedChange={(checked) => {
                              const updated = [...snapshotStraps];
                              const snapshotIndex = lineId
                                ? updated.findIndex((entry) => technicalStrapLineId(entry) === lineId)
                                : sIdx;
                              const snapshot = updated[snapshotIndex];
                              if (!snapshot) return;
                              updated[snapshotIndex] = {
                                ...snapshot,
                                confirm_new_sku: checked === true,
                              };
                              onUpdate(index, 'strap_colors', updated);
                            }}
                            className="mt-0.5"
                            aria-label={`Confirmar criação do SKU de ${strap.label || `Tira ${sIdx + 1}`}`}
                          />
                          <span>
                            Esta cor ainda não tem SKU desta tira comprada pronta. Confirme para criar
                            {resolution?.product_name ? ` “${resolution.product_name}”` : ''} ao salvar o pedido.
                          </span>
                        </label>
                      )}
                      {independentReferenceBase && !readOnlyHistoricalColor && identityGroupResolved && measureResolved && (
                        <div className="space-y-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-8 gap-1.5 text-xs"
                            disabled={!canCreateStrapColor || strapCatalogLoading}
                            aria-label={`Cadastrar cor de ${strap.label || `Tira ${sIdx + 1}`}`}
                            onClick={() => setStrapColorCreateTarget({
                              referenceId: item.reference_id,
                              materialVariantId: item.material_variant_id || null,
                              itemId: item.id || null,
                              itemSnapshot: item,
                              context: {
                                referenceId: item.reference_id,
                                materialVariantId: item.material_variant_id || null,
                                technicalStrapLineId: lineId,
                                label: strap.label || `Tira ${sIdx + 1}`,
                                typeId: strap.strap_type_id,
                                typeName: canonicalType?.name || strap.group_name || 'Tipo da ficha',
                                measureId: strap.measure_id,
                                measureName: canonicalMeasure?.display_name || 'Medida da ficha',
                                baseGroupId,
                                baseGroupName: materialName || 'Material da ficha',
                                // Q12: a napa da cor nova é escolhida no cadastro.
                                ...(napaChoice ? {
                                  napaOptions: orderedReferenceNapas.map((napa) => ({ id: napa.id, name: napa.name })),
                                } : {}),
                              },
                            })}
                          >
                            <Plus className="h-3.5 w-3.5" /> Cadastrar cor
                          </Button>
                          {!canCreateStrapColor && (
                            <p className="text-xs text-muted-foreground">
                              Para cadastrar uma nova cor, é necessário acesso ao cadastro de estoque e à confirmação do custo.
                            </p>
                          )}
                        </div>
                      )}
                      {!usesFinishedGroup && colorMode === 'follow_main' && !!strapCatalog && !strapCatalogLoading && !!item.color && !canonicalMainStrapColor && (
                        <p className="truncate text-[11px] leading-tight text-destructive" title={`A cor ${referenceBaseMaterialWithArticle} não corresponde a uma cor canônica ou alias aprovado. Corrija essa identidade no estoque antes de salvar.`}>
                          A cor {referenceBaseMaterialWithArticle} não corresponde a uma cor canônica ou alias aprovado. Corrija essa identidade no estoque antes de salvar.
                        </p>
                      )}
                      {!strapLinesLoading && !stockGroupId && (!identityGroupResolved || !measureResolved) && (
                        <p className="truncate text-[11px] leading-tight text-destructive" title={!measureResolved
                            ? 'A linha técnica não identifica uma família e medida canônicas coerentes por UUID.'
                            : usesFinishedGroup
                              ? 'A linha técnica não identifica o grupo do produto acabado por UUID.'
                              : materialMode === 'select_on_order'
                                ? 'Selecione um dos materiais permitidos para esta posição.'
                                : 'A ficha não identifica o material-base desta posição. Revise o cadastro técnico.'}>
                          {!measureResolved
                            ? 'A linha técnica não identifica uma família e medida canônicas coerentes por UUID.'
                            : usesFinishedGroup
                              ? 'A linha técnica não identifica o grupo do produto acabado por UUID.'
                              : materialMode === 'select_on_order'
                                ? 'Selecione um dos materiais permitidos para esta posição.'
                                : 'A ficha não identifica o material-base desta posição. Revise o cadastro técnico.'}
                        </p>
                      )}
                      {selectsOnOrder
                        && (!independentReferenceBase || !readOnlyHistoricalColor)
                        && identityGroupResolved
                        && identityColors.length === 0 && (
                        <p
                          className="truncate text-[11px] leading-tight text-destructive"
                          title={usesFinishedGroup
                            ? 'Este grupo acabado não possui produto ativo com cor canônica. A cor atual não possui produto ativo no grupo acabado.'
                            : 'Este material ainda não possui cores cadastradas utilizáveis. Cadastre uma cor para continuar.'}
                        >
                          {usesFinishedGroup
                            ? 'Este grupo acabado não possui produto ativo com cor canônica.'
                            : 'Este material ainda não possui cores cadastradas utilizáveis. Cadastre uma cor para continuar.'}
                        </p>
                      )}
                      {selectsOnOrder
                        && (!independentReferenceBase || !readOnlyHistoricalColor)
                        && !!strap.color_id
                        && !colorIsAvailable && (
                        <p
                          className="truncate text-[11px] leading-tight text-destructive"
                          title={usesFinishedGroup
                            ? 'A cor atual não possui produto ativo no grupo acabado.'
                            : 'A cor atual não possui produto ativo ou fonte válida neste material. Escolha uma opção válida.'}
                        >
                          {usesFinishedGroup
                            ? 'A cor atual não possui produto ativo no grupo acabado.'
                            : 'A cor atual não possui produto ativo ou fonte válida neste material. Escolha uma opção válida.'}
                        </p>
                      )}
                      {selectsOnOrder && !readOnlyHistoricalColor && !strap.color_id && !strap.color && (
                        <p className="truncate text-[11px] leading-tight text-destructive" title="Selecione uma cor canônica para esta posição antes de salvar.">
                          Selecione uma cor canônica para esta posição antes de salvar.
                        </p>
                      )}
                      {selectsOnOrder && !readOnlyHistoricalColor && !strap.color_id && strap.color && (
                        <p className="truncate text-[11px] leading-tight text-amber-700 dark:text-amber-400" title="A cor antiga é apenas texto. Selecione a identidade canônica para continuar.">
                          A cor antiga é apenas texto. Selecione a identidade canônica para continuar.
                        </p>
                      )}
                      {readOnlyHistoricalColor && (
                        <p className="text-xs leading-tight text-muted-foreground">
                          {colorOriginLock}
                        </p>
                      )}
                      {(buyReadyCatalogIncomplete || !!buyReadyGap) && (
                        <div className="space-y-2 rounded-md border border-amber-500/50 bg-amber-500/10 px-2.5 py-2">
                          <div className="space-y-0.5">
                            <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                              Cadastro da compra pronta incompleto
                            </p>
                            <p className="text-[10px] leading-snug text-muted-foreground">
                              {resolvedLine?.blockReason || 'Cadastre e ative a variante exata deste grupo, medida e cor.'}{' '}
                              Esta tira baixa o SKU acabado e não usa napa-base.
                            </p>
                            {/* Sem nomear a cor o operador não sabe QUAL das tiras do
                                pedido está travando o salvamento. */}
                            {buyReadyGap?.colorName && (
                              <p className="text-[10px] leading-snug text-amber-800 dark:text-amber-300">
                                Falta a variante de <strong>{buyReadyGap.colorName}</strong>
                                {buyReadyGap.finishedProductName
                                  ? <> — produto acabado <strong>{buyReadyGap.finishedProductName}</strong>.</>
                                  : '.'}
                              </p>
                            )}
                          </div>
                          {canManageBuyReadyCatalog ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {/* Cadastra SÓ a tira que este pedido usa, com a
                                  identidade canônica já resolvida pela linha técnica. */}
                              {buyReadyGap && !hasBuyReadyVariant && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="h-7 gap-1.5 px-2 text-[10px]"
                                  onClick={() => setBuyReadyGapTarget(buyReadyGap)}
                                >
                                  Cadastrar esta tira agora
                                </Button>
                              )}
                              <Button asChild type="button" variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-[10px]">
                                <Link to={buyReadyCatalogHref} target="_blank" rel="noreferrer">
                                  {hasBuyReadyVariant ? 'Revisar variante no Hub de Tiras' : 'Abrir diagnóstico no Hub de Tiras'}
                                  <ExternalLink className="h-3 w-3" />
                                </Link>
                              </Button>
                            </div>
                          ) : (
                            <p className="text-[10px] font-medium text-muted-foreground">
                              Solicite ao administrador completar o cadastro comercial.
                            </p>
                          )}
                        </div>
                      )}
                      {/* Origem derivada e congelada por UUID da linha técnica. */}
                      {!!technicalStrapLineId(strap) && (() => {
                        const key = strapSourcingKey(lineId);
                        const line = key ? resolvedLine : undefined;
                        const effective = getStrapSourcingOverride(strapSourcingMap, lineId);
                        const complete = isCompleteStrapSourcingSelection(
                          getStrapSourcingSelection(strapSourcingMap, lineId),
                        );
                        const blocked = !!effective && !!line?.blockReason;
                        const measure = strapCatalog?.measures.find((entry) => entry.id === strap.measure_id);
                        const readinessIssueForLine = internalStrapReadiness?.issues.find(
                          (issue) => !issue.technicalStrapLineId || issue.technicalStrapLineId === lineId,
                        );
                        const readinessBlocksReferenceBase = !usesFinishedGroup
                          && strap.pv_origem !== 'sku_acabado'
                          && colorMode === 'follow_main'
                          && internalStrapReadiness?.requiresReferenceBase === true
                          && internalStrapReadiness.ready === false
                          && !!readinessIssueForLine;
                        const internalCatalogPending = !preserveCommittedStrapSnapshot
                          && !purchasedReady
                          && effective !== 'buy_ready'
                          && (!!line?.internalBlockReason || readinessBlocksReferenceBase);
                        const fmt = (v: number | null | undefined, d = 2) =>
                          v == null ? '—' : v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
                        const originSnap = snapshotStraps.find(
                          (entry) => technicalStrapLineId(entry) === lineId,
                        ) || snapshotStraps[sIdx];
                        const originLine = originSnap?.pv_origem != null ? originSnap : strap;
                        const originValue = strapPvOrigemChooserValue(originLine, measure, strapSourcingMap);
                        const originDefault = measure ? defaultStrapPvOrigemForLine(originLine, measure) : null;
                        return (
                          <div className={cn(
                            'rounded-md border px-2 py-1 space-y-0.5',
                            blocked ? 'border-amber-500/50 bg-amber-500/10' : 'border-border/60 bg-muted/20',
                          )}>
                            <StrapPvOrigemChooser
                              label={strap.label || `Tira ${sIdx + 1}`}
                              value={originValue}
                              catalogDefault={originDefault}
                              allowFactory={resolveStrapOperationalOrigin({
                                canonicalOrigin: (strap as { canonical_origin?: string | null; origem?: string | null }).canonical_origin
                                  ?? (strap as { origem?: string | null }).origem,
                                recipeOrigin: (strap as { recipe_origin?: string | null }).recipe_origin,
                                identityBasis: strap.identity_basis,
                                typeName: canonicalType?.name,
                                widthMm: canonicalMeasure?.finished_width_mm,
                                groupName: strap.group_name,
                                measureName: canonicalMeasure?.display_name,
                              }) === 'fabrica'}
                              allowBuyReady={strapLineAllowsBuyReadyOrigem(strap)}
                              allowPrestador={!isPurchasedReadyStrap(strap)}
                              prestadorBlockedReason={viabilityByLine.get(lineId)?.options.prestador.ok === false
                                ? viabilityByLine.get(lineId)?.options.prestador.message ?? null : null}
                              buyReadyBlockedReason={viabilityByLine.get(lineId)?.options.comprar_pronto.ok === false
                                ? viabilityByLine.get(lineId)?.options.comprar_pronto.message ?? null : null}
                              disabled={!!colorOriginLock || productionExcluded}
                              onChange={(next) => applyStrapPvOrigem(strap, next)}
                            />
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Estoque</span>
                              <span className="text-[10px] text-muted-foreground">
                                {purchasedReady
                                  ? 'Comprar pronto · origem fixa'
                                  : effective === 'buy_ready' && complete
                                    ? 'Comprar pronto · histórico congelado'
                                    : internalCatalogPending
                                      ? 'Prestador · cadastro pendente'
                                      : effective === 'internal' && blocked
                                        ? 'Prestador · pendência'
                                        : originValue === 'sku_acabado'
                                          ? 'Comprar pronto'
                                          : 'Prestador · napa enviada ao prestador'}
                              </span>
                            </div>
                            {!usesFinishedGroup && !effective && internalCatalogPending ? (
                              <p className="text-[10px] leading-snug text-amber-700 dark:text-amber-400">
                                {readinessIssueForLine?.message || line?.internalBlockReason || 'Complete o cadastro desta tira de prestador antes de salvar.'}
                              </p>
                            ) : !usesFinishedGroup && !effective ? (
                              <p className="truncate text-[10px] leading-snug text-muted-foreground" title="A identidade exata pela napa-base e a origem de estoque serão materializadas na mesma transação do salvamento.">
                                Identidade e origem de estoque fecham no salvamento.
                              </p>
                            ) : strapLinesLoading && !line ? (
                              <p className="truncate text-[10px] leading-tight text-muted-foreground">Resolvendo estoque…</p>
                            ) : strapLinesError && !line ? (
                              <p className="text-[10px] leading-snug text-amber-700 dark:text-amber-400">
                                Não foi possível resolver estoque/consumo das tiras. Tente recarregar o pedido.
                              </p>
                            ) : effective === 'internal' ? (
                              line?.snapshotWarning ? (
                                <p className="text-[10px] leading-snug text-muted-foreground">
                                  {line.snapshotWarning}
                                </p>
                              ) : blocked ? (
                                <p className="text-[10px] leading-snug text-amber-700 dark:text-amber-400">
                                  {line?.blockReason}
                                </p>
                              ) : line?.napaProductName ? (
                                <p className="text-[10px] leading-snug text-muted-foreground">
                                  Enviar ao prestador <strong className="text-foreground">{fmt(line.napaRequiredM)} m</strong> de{' '}
                                  <strong className="text-foreground">{line.napaProductName}</strong>{' '}
                                  (rend. {fmt(line.yieldPerMeter, 0)} m/m) para {fmt(line.strapRequiredM, 1)} m de tira.
                                </p>
                              ) : (
                                <p className="text-[10px] leading-snug text-muted-foreground">
                                  Napa-base ainda não resolvida para esta cor.
                                </p>
                              )
                            ) : effective === 'buy_ready' || strap.pv_origem === 'sku_acabado' ? (
                              // Comprar pronto só registra napa · cor + metros
                              // (spec tira-comprar-pronto-so-registra, R3). Os
                              // metros saem da grade, como o save calcula.
                              <p className="text-[10px] leading-snug text-muted-foreground">
                                Comprar{' '}
                                <strong className="text-foreground">
                                  {fmt(buyReadyStrapRequiredM(strap, item.grade, item.fichas), 1)} m
                                </strong>{' '}
                                de{' '}
                                <strong className="text-foreground">
                                  {buyReadyStrapDescription({
                                    strapName: [canonicalType?.name || strap.group_name, canonicalMeasure?.display_name]
                                      .filter(Boolean).join(' '),
                                    napaName: usesFinishedGroup ? null : materialName || line?.baseGroupName,
                                    colorName: selectedColor?.name || strap.color || line?.strapColor,
                                  }) || 'tira'}
                                </strong>
                                {usesFinishedGroup ? '.' : '. A napa não é movimentada.'}
                              </p>
                            ) : (
                              <p className="text-[10px] leading-snug text-muted-foreground">
                                {!usesFinishedGroup
                                  ? `A cor e a napa ${referenceBaseMaterialWithArticle} serão vinculadas automaticamente.`
                                  : buyReadyGap
                                    // Sem isto a tela dizia "aguardando" para um
                                    // estado que só sai com cadastro manual.
                                    ? 'Falta a variante comercial desta cor — cadastre acima para liberar o salvamento.'
                                    : stockGroupId
                                      ? 'Selecione o SKU ativo deste grupo. A baixa usa esse produto.'
                                      : 'Aguardando a identidade canônica do produto acabado.'}
                              </p>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {/* Observation */}
        <div>
          {item.observation !== null && item.observation !== undefined ? (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-bold text-muted-foreground uppercase">Observação</Label>
                <button
                  type="button"
                  onClick={() => onUpdate(index, 'observation', null)}
                  className="text-xs text-muted-foreground hover:text-destructive underline underline-offset-2"
                >
                  remover
                </button>
              </div>
              <div className="relative">
                <textarea
                  value={item.observation || ''}
                  onChange={e => onUpdate(index, 'observation', e.target.value.slice(0, 300))}
                  maxLength={300}
                  rows={2}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 pr-14 text-xs ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring resize-none"
                  placeholder="Observação para esta referência (aparece nos relatórios)..."
                />
                <span className="absolute bottom-1.5 right-2 text-xs text-muted-foreground/70 font-mono bg-background/80 px-1 rounded pointer-events-none">
                  {(item.observation || '').length}/300
                </span>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5 h-7 text-xs"
              onClick={() => onUpdate(index, 'observation', '')}
            >
              <MessageSquare className="h-3 w-3" /> Observação
            </Button>
          )}
        </div>

        {/* Terceirização por setor deste item (intenção; a OS nasce na entrada
            em produção). Só aparece com referência escolhida — sem ela não há
            OP futura pra receber a OS. */}
        {item.reference_id && (
          <ItemAtelierModeSection
            referenceId={item.reference_id}
            contractorId={
              item.outsourced_sectors?.costura_cabedal
              || item.outsourced_sectors?.costura
              || item.outsourced_sectors?.aviamento
              || null
            }
            onContractor={(next) => {
              const sectors = { ...(item.outsourced_sectors || {}) };
              for (const key of ['costura_cabedal', 'costura', 'aviamento', 'mesa']) {
                if (next) sectors[key] = next;
                else delete sectors[key];
              }
              onUpdate(index, 'outsourced_sectors', sectors);
            }}
          />
        )}

        {item.reference_id && (
          <ItemSectorOutsourcingSection
            referenceId={item.reference_id}
            value={item.outsourced_sectors}
            onChange={(next) => onUpdate(index, 'outsourced_sectors', next)}
            sharedReferenceConfigs={sharedReferenceTerceirizacoes}
            sharedConfigsLoading={sharedReferenceTerceirizacoesLoading}
            sharedConfigsFailed={sharedReferenceTerceirizacoesFailed}
            onRetrySharedConfigs={onRetrySharedReferenceTerceirizacoes}
            defaultCollapsed
          />
        )}
      </fieldset>
      )}

      {strapColorCreateTarget && (
        <SaleOrderStrapColorCreateDialog
          open
          context={strapColorCreateTarget.context}
          onOpenChange={(open) => { if (!open) setStrapColorCreateTarget(null); }}
          onCreated={(created) => {
            const current = latestStrapColorContextRef.current;
            const target = strapColorCreateTarget;
            const line = current.strapPresentationDefinitions.find(entry =>
              technicalStrapLineId(entry) === created.technicalStrapLineId);
            const currentBase = line ? materialBaseForStrap(
              line,
              current.strapLineByKey.get(created.technicalStrapLineId)?.baseGroupId,
            ) : null;
            // Q12: na tira multicolor a cor nova pode ter sido criada em outra
            // napa da referência — a tira passa para essa napa junto com a cor.
            const createdNapa = target.context.napaOptions?.find((napa) => napa.id === created.baseGroupId);
            const napaSwitch = !!createdNapa && !!line && strapChoosesReferenceNapa(line);
            if (!mountedRef.current
                || current.item !== target.itemSnapshot
                || created.technicalStrapLineId !== target.context.technicalStrapLineId
                || created.typeId !== target.context.typeId
                || created.measureId !== target.context.measureId
                || (created.baseGroupId !== target.context.baseGroupId && !napaSwitch)
                || current.preserveCommittedStrapSnapshot
                || isProductionExcludedSaleOrderItem(current.item)
                || current.item.reference_id !== target.referenceId
                || (current.item.material_variant_id || null) !== target.materialVariantId
                || (current.item.id || null) !== target.itemId
                || !line || strapIdentityBasis(line) !== 'reference_base'
                || strapColorMode(line) !== 'select_on_order'
                || line.strap_type_id !== created.typeId
                || line.measure_id !== created.measureId
                || (currentBase !== created.baseGroupId && !napaSwitch)) {
              throw new Error('A cor foi cadastrada, mas o contexto do item mudou. Feche o cadastro e selecione a cor na posição desejada.');
            }
            const snapshots = current.item.strap_colors || [];
            if (!snapshots.some(entry => technicalStrapLineId(entry) === created.technicalStrapLineId)) {
              throw new Error('A posição foi removida do item. A cor continua disponível no material cadastrado.');
            }
            const { index: currentIndex, onUpdate: update } = latestRef.current;
            update(currentIndex, 'strap_colors', snapshots.map(entry =>
              technicalStrapLineId(entry) === created.technicalStrapLineId
                ? {
                  ...entry,
                  ...(napaSwitch ? { base_group_id: createdNapa.id, base_group_name: createdNapa.name } : {}),
                  color_id: created.colorId,
                  color: created.colorName,
                }
                : entry));
            update(currentIndex, 'strap_sourcing', setStrapSourcing(
              current.item.strap_sourcing || EMPTY_STRAP_SOURCING_MAP,
              created.technicalStrapLineId,
              null,
            ));
          }}
        />
      )}

      {strapResolutionOpen && item.reference_id && (
        <StrapCatalogResolutionDrawer
          open
          onOpenChange={setStrapResolutionOpen}
          referenceId={item.reference_id}
          referenceLabel={selectedRef
            ? `${selectedRef.code} · ${selectedRef.name}`
            : item.reference_id}
          referenceUpdatedAt={selectedRef?.updated_at}
          lines={referenceStrapDefinitions}
          suggestedBaseGroupId={strapStructuralContext.suggestedBaseGroupId}
          onResolved={(strapColors) => {
            // Em item comprometido, o RPC corrige apenas a ficha. Alterar o
            // snapshot local faria o próximo save preparar uma demanda nova e
            // poderia tocar reservas históricas antes de encontrar um bloqueio
            // comercial. Itens novos ainda adotam a estrutura resolvida.
            if (preserveCommittedStrapSnapshot) {
              return;
            }
            const reconciled = reconcileEditableStrapSnapshots({
              snapshotLines: (item.strap_colors || []) as ReconcileStrapLineLike[],
              technicalLines: strapColors as ReconcileStrapLineLike[],
              sourcing: strapSourcingMap,
            });
            onUpdate(index, 'strap_colors', reconciled.lines);
            if (reconciled.sourcingChanged) {
              onUpdate(index, 'strap_sourcing', reconciled.sourcing);
            }
          }}
        />
      )}

      {/* Cadastro comercial da tira comprada pronta, na mesma tela do hub. O
          editor recebe medida, grupo acabado, cor e produto EXATOS da linha
          técnica; nada é inferido por nome aqui. */}
      {buyReadyGapTarget && strapCatalog && (
        <ArtisanalStrapEditor
          open
          onOpenChange={(open) => { if (!open) setBuyReadyGapTarget(null); }}
          catalog={strapCatalog}
          capabilities={strapCatalog.capabilities}
          mode="create"
          origin="pv"
          identityBasis="finished_product_group"
          measureId={buyReadyGapTarget.measureId}
          baseGroupId={buyReadyGapTarget.identityGroupId}
          colorId={buyReadyGapTarget.colorId}
          finishedProductId={buyReadyGapTarget.finishedProductId}
          buyReadyReviewId={buyReadyGapTarget.reviewId}
          // Medida, grupo, cor e produto vieram do snapshot canônico da linha
          // técnica: a identidade já está decidida, então nascer em revisão só
          // devolveria o mesmo bloqueio ao operador.
          activateOnCreate
          onSaved={(variantId, result, savedColorId) => {
            const target = buyReadyGapTarget;
            setBuyReadyGapTarget(null);
            qc.invalidateQueries({ queryKey: ['artisanal-strap-catalog'] });
            qc.invalidateQueries({ queryKey: ['artisanal-strap-catalog-diagnostics'] });
            qc.invalidateQueries({ queryKey: ['strap_stock_lines_preview'] });
            if (!target) return;
            const finishedProductId = result?.finished_product_id || target.finishedProductId || null;
            const colorId = savedColorId || target.colorId || null;
            const sourceStraps = item.strap_colors || [];
            const updatedStraps = sourceStraps.map((strap) => {
              if (technicalStrapLineId(strap) !== target.lineId) return strap;
              if (!strapLineIsPvBuyReadyChoice(strap) && !strapLineWantsBuyReady(strap)) return strap;
              return {
                ...strap,
                ...(colorId ? { color_id: colorId } : {}),
              };
            });
            const nextSourcing = colorId
              ? setStrapSourcing(strapSourcingMap, target.lineId, {
                source_mode: 'buy_ready',
                color_id: colorId,
                strap_variant_id: strapLineWantsBuyReady(
                  sourceStraps.find((strap) => technicalStrapLineId(strap) === target.lineId),
                ) ? variantId : null,
                finished_product_id: finishedProductId,
                recipe_id: null,
              })
              : strapSourcingMap;
            if (onUpdateFields) {
              onUpdateFields(index, {
                strap_colors: updatedStraps,
                strap_sourcing: nextSourcing,
              });
            } else {
              onUpdate(index, 'strap_colors', updatedStraps);
              onUpdate(index, 'strap_sourcing', nextSourcing);
            }
          }}
        />
      )}

      {/* Cadastro da COR PRINCIPAL na MESMA tela do Estoque. Montado só quando
          aberto (o form carrega vários hooks) — evita overhead por item do PV. */}
      {colorProductDialogOpen && colorProductGroupId && (
        <ProductFormDialog
          open
          onOpenChange={(o) => { if (!o) { setColorProductDialogOpen(false); setColorProductGroupId(null); setColorProductColor(''); } }}
          onSubmit={handleCreateColorProduct}
          defaultGroupId={colorProductGroupId}
          defaultColor={colorProductColor}
        />
      )}

      {/* EditColorVariantsDialog removido — variante de cor saiu do escopo. */}
    </div>
  );
}

const SaleOrderItemForm = memo(SaleOrderItemFormInner);
export default SaleOrderItemForm;

function ColorSearchSelect({
  colors, value, onSelect, onAddNew, emptyHint,
}: {
  colors: string[];
  value: string;
  onSelect: (color: string) => void;
  /** Quando definido, mostra "+ Cadastrar 'X' no estoque" se a busca n\u00e3o casar nenhuma cor. */
  onAddNew?: (color: string) => void;
  /** Por que a lista está vazia. Sem isso o popover terminava em "Nenhuma cor
   *  encontrada." e o vendedor não tinha como saber que o problema era cadastro
   *  da variante, não busca. */
  emptyHint?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const filtered = colors.filter(c => searchMatchesAllTerms(search, c));
  const trimmedSearch = search.trim();
  const showAdd = !!onAddNew && trimmedSearch && !colors.some(c => normalizeForSearch(c) === normalizeForSearch(trimmedSearch));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" className="flex-1 justify-between h-9 text-xs">
          {value || 'Escolha a cor...'}
          <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[300px] sm:w-[340px] p-0" align="start">
        <div className="p-2 space-y-2">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Buscar por cor ou material..."
            resultCount={filtered.length}
            totalCount={colors.length}
            inputClassName="text-sm"
            autoFocus
          />
          <div className="max-h-[250px] overflow-y-auto space-y-0.5">
            {filtered.length === 0 && !showAdd && (
              trimmedSearch ? (
                <div className="flex flex-col items-center gap-1.5 py-4">
                  <p className="text-xs text-muted-foreground text-center">Nenhum resultado para "{search}"</p>
                  <Button type="button" variant="outline" size="sm" onClick={() => setSearch('')}>Limpar busca</Button>
                </div>
              ) : (
                <div className="py-4 px-2 space-y-1">
                  <p className="text-xs text-muted-foreground text-center">Nenhuma cor encontrada.</p>
                  {emptyHint && (
                    <p className="text-[11px] leading-snug text-amber-600 dark:text-amber-400 text-center">{emptyHint}</p>
                  )}
                </div>
              )
            )}
            {filtered.map(color => (
              <button
                key={color}
                onClick={() => { onSelect(color); setOpen(false); setSearch(''); }}
                className={cn(
                  "flex items-center justify-between w-full px-3 py-2 text-xs rounded-sm hover:bg-accent text-left",
                  value === color && "bg-accent font-bold"
                )}
              >
                <span>{color}</span>
                {value === color && <Check className="h-3.5 w-3.5 text-primary" />}
              </button>
            ))}
            {showAdd && (
              <button
                onClick={() => {
                  onAddNew!(trimmedSearch);
                  setOpen(false);
                  setSearch('');
                }}
                className="w-full text-left px-3 py-2 text-xs text-primary font-medium hover:bg-accent rounded-sm flex items-center gap-1.5"
              >
                <Plus className="h-3 w-3" />
                Cadastrar "{trimmedSearch}" no estoque
              </button>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function ReferenceSearch({
  references, onSelect, selectedId, variantsByRef, onRefresh, refreshing, onCreate,
}: {
  references: ReferenceOption[];
  onSelect: (ref: ReferenceOption) => void;
  selectedId?: string;
  variantsByRef?: ReadonlyMap<string, readonly VariantSummary[]>;
  onRefresh: () => void;
  refreshing: boolean;
  onCreate: () => void;
}) {
  const [search, setSearch] = useState('');
  const selectableReferences = references.filter(ref => !ref.retired_at || ref.id === selectedId);
  // Match com espaços/acentos/case ignorados — "SP 10"/"sp10"/"Sp-10"
  // devem todos casar com a referência cadastrada como "SP10". Material e SKU
  // também entram no índice: o vendedor pode lembrar "Santorine" sem lembrar a ref.
  const filtered = selectableReferences
    .filter(r => {
      const variants = variantsByRef?.get(r.id) ?? [];
      return searchMatchesAllTerms(
        search,
        r.code,
        r.name,
        r.shoe_category,
        ...variants.flatMap(v => [v.material_name, v.sku || '']),
      );
    })
    .sort((a, b) => {
      if (a.id === selectedId) return -1;
      if (b.id === selectedId) return 1;
      const statusOrder: Record<string, number> = { publicada: 0, validada: 1, em_revisao: 2, rascunho: 3 };
      const byReadiness = (statusOrder[a.status_ficha || ''] ?? 4) - (statusOrder[b.status_ficha || ''] ?? 4);
      return byReadiness || String(a.code || a.name).localeCompare(String(b.code || b.name), 'pt-BR');
    });
  return (
    <div className="p-2 space-y-2">
      <SearchInput
        value={search}
        onChange={setSearch}
        placeholder="Código, nome, material ou SKU..."
        resultCount={filtered.length}
        totalCount={selectableReferences.length}
        inputClassName="text-sm"
        autoFocus
      />
      {filtered.length > 50 && (
        <p className="px-2 text-xs text-muted-foreground">
          Mostrando 50 de {filtered.length} referências — busque por código ou nome para refinar.
        </p>
      )}
      <div className="max-h-[300px] overflow-y-auto space-y-0.5">
        {filtered.length === 0 && search.trim() && (
          <div className="flex flex-col items-center gap-1.5 py-4">
            <p className="text-xs text-muted-foreground text-center">Nenhum resultado para "{search}"</p>
            <Button type="button" variant="outline" size="sm" onClick={() => setSearch('')}>Limpar busca</Button>
          </div>
        )}
        {filtered.slice(0, 50).map(ref => {
          const variants = variantsByRef?.get(ref.id) ?? [];
          const thumbnailUrl = resolveReferenceThumbnailUrl(ref, 56);
          return (
            <button
              key={ref.id}
              onClick={() => onSelect(ref)}
              className={cn(
                "flex items-start justify-between w-full px-3 py-2 text-xs rounded-sm hover:bg-accent text-left gap-2",
                selectedId === ref.id && "bg-accent font-bold"
              )}
            >
              <div className="flex items-start gap-3 flex-1 min-w-0">
                <div className="h-14 w-14 rounded-md border bg-muted overflow-hidden flex-shrink-0">
                  {thumbnailUrl ? (
                    <SignedImage
                      src={thumbnailUrl}
                      alt={ref.name || ref.code || 'Referência'}
                      width={56}
                      height={56}
                      className="h-full w-full"
                    />
                  ) : (
                    <div className="h-full w-full flex items-center justify-center text-muted-foreground/30">
                      <Package className="h-5 w-5" />
                    </div>
                  )}
                </div>
                <div className="flex flex-col gap-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="font-mono bg-muted px-1.5 rounded text-muted-foreground w-fit">{ref.code}</span>
                    {ref.status_ficha && (
                      <Badge
                        variant="outline"
                        className={cn(
                          'h-4 px-1 text-[10px] font-medium capitalize',
                          ref.status_ficha === 'publicada' && 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
                          ref.status_ficha !== 'publicada' && 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
                        )}
                      >
                        {ref.status_ficha.replace('_', ' ')}
                      </Badge>
                    )}
                  </div>
                  <span className="truncate max-w-[200px] font-medium">{ref.name}</span>
                  {variants.length > 0 && (
                    <span className="flex items-center gap-1 text-xs text-primary/70 font-medium">
                      <Tag className="h-3 w-3" /> {variants.length} grupo{variants.length !== 1 ? 's' : ''} de material
                    </span>
                  )}
                  <span className={cn('text-[11px]', Number(ref.sale_price) > 0 ? 'text-muted-foreground' : 'text-amber-700 dark:text-amber-300')}>
                    {Number(ref.sale_price) > 0 ? `Base ${formatCurrency(Number(ref.sale_price))}` : 'Sem preço-base na ficha'}
                  </span>
                </div>
              </div>
              {ref.shoe_category && (
                <Badge variant="outline" className="text-xs h-4 px-1 shrink-0 mt-0.5">{ref.shoe_category}</Badge>
              )}
            </button>
          );
        })}
      </div>
      <div className="flex items-center justify-between gap-2 border-t pt-2">
        <Button type="button" variant="ghost" size="sm" className="h-7 gap-1.5 text-xs" onClick={onRefresh} disabled={refreshing}>
          <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
          Atualizar referências
        </Button>
        <Button type="button" variant="outline" size="sm" className="h-7 gap-1.5 text-xs" onClick={onCreate}>
          <Plus className="h-3.5 w-3.5" /> Nova referência
        </Button>
      </div>
    </div>
  );
}

function ColorPickerDropdown({ value, colors, onChange, disabled, onAddNew }: { value: string; colors: string[]; onChange: (v: string) => void; disabled?: boolean; onAddNew?: (color: string) => void }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const filtered = colors.filter(c => searchMatchesAllTerms(search, c));
  const showAdd = search.trim() && !colors.some(c => normalizeForSearch(c) === normalizeForSearch(search));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" disabled={disabled} className={cn("w-full h-8 justify-between text-xs font-normal", !value && "text-muted-foreground")}>
          {value || 'Escolha a cor...'}
          <ChevronsUpDown className="h-3 w-3 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[260px] sm:w-[280px] p-1">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Buscar cor..."
          resultCount={filtered.length}
          totalCount={colors.length}
          className="mb-1"
          inputClassName="text-sm"
          autoFocus
        />
        <div className="max-h-48 overflow-y-auto space-y-0.5">
          {filtered.length === 0 && !showAdd && search.trim() && (
            <div className="flex flex-col items-center gap-1.5 py-3">
              <p className="text-xs text-muted-foreground text-center">Nenhum resultado para "{search}"</p>
              <Button type="button" variant="outline" size="sm" onClick={() => setSearch('')}>Limpar busca</Button>
            </div>
          )}
          {filtered.map(c => (
            <button key={c} onClick={() => { onChange(c); setOpen(false); }} className="w-full text-left px-2 py-1.5 text-xs hover:bg-accent rounded-sm break-words">{c}</button>
          ))}
          {showAdd && (
            <button
              onClick={() => {
                if (onAddNew) {
                  onAddNew(search.trim());
                } else {
                  onChange(search.trim());
                }
                setOpen(false);
              }}
              className="w-full text-left px-2 py-1.5 text-xs text-primary font-medium hover:bg-accent rounded-sm"
            >
              + Cadastrar "{search}" no estoque
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Wrapper controlado do ReferenceSearch — abre automaticamente quando o item
 * não tem reference_id e fecha quando uma referência é selecionada.
 * Economiza 1 clique no fluxo "Novo Item → escolher referência".
 */
function ReferencePickerControlled({
  references, variantsByRef, selectedRef, currentId, onSelect,
}: {
  references: ReferenceOption[];
  variantsByRef: ReadonlyMap<string, readonly VariantSummary[]>;
  selectedRef: ReferenceOption | undefined;
  currentId: string;
  onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(!currentId);
  const [refreshing, setRefreshing] = useState(false);
  const qc = useQueryClient();

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        qc.refetchQueries({ queryKey: ['technical_sheets'] }),
        qc.refetchQueries({ queryKey: ['reference_material_variants', 'all_active'] }),
      ]);
      toast.success('Referências e materiais atualizados.');
    } finally {
      setRefreshing(false);
    }
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" className="w-full justify-between h-9 text-xs font-mono">
          {selectedRef
            ? (selectedRef.name || selectedRef.code)
            : "Buscar referência..."}
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(400px,calc(100vw-2rem))] p-0" align="start">
        <ReferenceSearch
          references={references}
          onSelect={(ref) => { onSelect(ref.id); setOpen(false); }}
          selectedId={currentId}
          variantsByRef={variantsByRef}
          onRefresh={handleRefresh}
          refreshing={refreshing}
          onCreate={() => window.open('/fichas-tecnicas?new=1', '_blank', 'noopener,noreferrer')}
        />
      </PopoverContent>
    </Popover>
  );
}
