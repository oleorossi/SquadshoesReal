import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Factory,
  FloppyDisk,
  LockKey,
  Package,
  Scissors,
  ShoppingBag,
  Warning,
} from '@phosphor-icons/react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NumberInput } from '@/components/ui/number-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useContractors } from '@/hooks/useContractors';
import {
  type ArtisanalStrapCapabilities,
  type ArtisanalStrapCatalog,
  type ArtisanalStrapIdentityBasis,
  type ArtisanalStrapSourceMode,
  type SaveArtisanalStrapBundleResult,
  useSaveArtisanalStrapBundle,
  useStrapBaseGroupCandidates,
} from '@/hooks/useArtisanalStraps';
import {
  hubOrigemPadraoChoice,
  normalizeStrapOrigemPadrao,
  suggestSkuAcabadoOrigemFromName,
  type StrapOrigemPadrao,
} from '@/lib/strapBaseNapaPeel';
import { describePostgrestError } from '@/lib/postgrestErrors';
import { saveArtisanalStrapMeasureHubFields } from '@/lib/saveArtisanalStrapMeasureHubFields';
import { useSuppliers } from '@/hooks/useSuppliers';
import {
  canonicalStrapColorForProduct,
  purchasedReadyStrapColorsForGroup,
  registeredBaseMaterialColorsForGroup,
} from '@/lib/officialStrapColors';
import { isPurchasedReadyStrap } from '@/lib/strapIdentity';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { StrapIdentityTrail } from './StrapIdentityTrail';

interface UntypedQueryResult {
  data: unknown;
  error: unknown;
}

interface UntypedSupabaseClient {
  rpc: (name: string, params?: Record<string, unknown>) => PromiseLike<UntypedQueryResult>;
}

const db = supabase as unknown as UntypedSupabaseClient;

export type ArtisanalStrapEditorMode = 'create' | 'edit' | 'review';
export type ArtisanalStrapEditorOrigin =
  | 'hub'
  | 'estoque'
  | 'grupos'
  | 'compras'
  | 'terceirizados'
  | 'pv';

export interface ArtisanalStrapEditorProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  catalog: ArtisanalStrapCatalog;
  capabilities: ArtisanalStrapCapabilities;
  mode: ArtisanalStrapEditorMode;
  origin: ArtisanalStrapEditorOrigin;
  variantId?: string | null;
  identityBasis?: ArtisanalStrapIdentityBasis | null;
  measureId?: string | null;
  baseGroupId?: string | null;
  colorId?: string | null;
  finishedProductId?: string | null;
  buyReadyReviewId?: string | null;
  suggestedRecipeId?: string | null;
  suggestedYieldMPerM?: number | null;
  /** O PV pode ativar uma identidade nova somente quando base, medida e cor
   * ja vieram do contexto canonico. Os demais pontos de entrada continuam
   * criando em revisao. */
  activateOnCreate?: boolean;
  onSaved?: (
    variantId: string,
    result: SaveArtisanalStrapBundleResult,
    colorId: string,
  ) => void;
}

interface EditorForm {
  typeId: string;
  typeName: string;
  measureId: string;
  measureName: string;
  finishedWidthMm: number;
  origemPadrao: StrapOrigemPadrao;
  precoArtesanalPerM: number;
  precoPrestadorPerM: number;
  identityBasis: ArtisanalStrapIdentityBasis;
  identityGroupId: string;
  internalProductionEnabled: boolean;
  baseGroupId: string;
  colorId: string;
  variantId: string;
  finishedProductId: string;
  productName: string;
  sku: string;
  purchaseEnabled: boolean;
  supplierId: string;
  supplierColorCode: string;
  purchaseUnit: string;
  conversionRate: number;
  purchasePrice: number;
  minOrderQuantity: number;
  purchaseMultiple: number;
  preparationDays: number;
  includeRecipe: boolean;
  recipeId: string;
  cutBandWidthMm: number;
  confirmedYield: number;
  executorType: 'factory' | 'contractor';
  contractorId: string;
  transformationCost: number;
  reason: string;
}

const EMPTY_FORM: EditorForm = {
  typeId: '',
  typeName: '',
  measureId: '',
  measureName: '',
  finishedWidthMm: 0,
  origemPadrao: 'escolhe_no_pv',
  precoArtesanalPerM: 0,
  precoPrestadorPerM: 0,
  identityBasis: 'reference_base',
  identityGroupId: '',
  internalProductionEnabled: true,
  baseGroupId: '',
  colorId: '',
  variantId: '',
  finishedProductId: '',
  productName: '',
  sku: '',
  purchaseEnabled: false,
  supplierId: '',
  supplierColorCode: '',
  purchaseUnit: 'm',
  conversionRate: 1,
  purchasePrice: 0,
  minOrderQuantity: 1,
  purchaseMultiple: 1,
  preparationDays: 2,
  includeRecipe: true,
  recipeId: '',
  cutBandWidthMm: 0,
  confirmedYield: 0,
  executorType: 'factory',
  contractorId: '',
  transformationCost: 0,
  reason: '',
};

const ORIGIN_LABEL: Record<ArtisanalStrapEditorOrigin, string> = {
  hub: 'Hub de Tiras',
  estoque: 'Estoque',
  grupos: 'Grupos',
  compras: 'Compras',
  terceirizados: 'Terceirizados',
  pv: 'Pedido de venda',
};

function numberOrZero(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * `artisanal_strap_variants.min_stock_replenishment_mode` continua NOT NULL e
 * guarda a ativação da variante (internal exige base/cor/receita vigentes;
 * buy_ready exige cadastro comercial). Estoque mínimo foi removido
 * (specs/remover-estoque-minimo.md), então o operador não escolhe mais a
 * "origem da reposição do piso": o modo é derivado do que a variante sabe fazer.
 */
function deriveReplenishmentMode(form: Pick<EditorForm, 'internalProductionEnabled' | 'recipeId' | 'purchaseEnabled'>): ArtisanalStrapSourceMode {
  if (!form.internalProductionEnabled) return 'buy_ready';
  if (form.recipeId) return 'internal';
  return form.purchaseEnabled ? 'buy_ready' : 'internal';
}

export function ArtisanalStrapEditor({
  open,
  onOpenChange,
  catalog,
  capabilities,
  mode,
  origin,
  variantId,
  identityBasis,
  measureId,
  baseGroupId,
  colorId,
  finishedProductId,
  buyReadyReviewId,
  suggestedRecipeId,
  suggestedYieldMPerM,
  activateOnCreate = false,
  onSaved,
}: ArtisanalStrapEditorProps) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<EditorForm>(EMPTY_FORM);
  const [validationError, setValidationError] = useState<string | null>(null);
  const saveBundle = useSaveArtisanalStrapBundle();
  const { data: suppliers = [] } = useSuppliers(open);
  const { data: contractors = [] } = useContractors();
  const baseCandidatesQuery = useStrapBaseGroupCandidates(open);

  const variant = useMemo(
    () => catalog.variants.find((item) => item.id === variantId),
    [catalog.variants, variantId],
  );
  // Variante existente mantém o modo gravado: re-derivar ao editar poderia
  // trocar internal↔buy_ready e esbarrar nas checagens de ativação.
  const effectiveReplenishmentMode: ArtisanalStrapSourceMode =
    (variant?.min_stock_replenishment_mode as ArtisanalStrapSourceMode | null | undefined)
      || deriveReplenishmentMode(form);

  useEffect(() => {
    if (!open) {
      setValidationError(null);
      return;
    }
    const selectedVariant = catalog.variants.find((item) => item.id === variantId);
    const selectedMeasure = catalog.measures.find(
      (item) => item.id === (selectedVariant?.measure_id || measureId),
    );
    const selectedType = catalog.types.find((item) => item.id === selectedMeasure?.strap_type_id);
    // Grupo canônico de tira acabada (ex.: TIRA CHATA 20MM) NÃO é napa-base.
    // Links antigos de Grupos mandavam esse id em baseGroupId sem identityBasis
    // → Prestador com cor vazia e "Salvar" bloqueado. Tratar como grupo acabado.
    const urlGroup = baseGroupId
      ? catalog.groups.find((item) => item.id === baseGroupId)
      : undefined;
    const urlGroupIsFinishedStrap = !selectedVariant
      && urlGroup?.is_artisanal_strap === true;
    const resolvedIdentityBasis: ArtisanalStrapIdentityBasis = selectedVariant?.identity_basis
      || (identityBasis === 'finished_product_group' || urlGroupIsFinishedStrap
        ? 'finished_product_group'
        : 'reference_base');
    const selectedProductId = selectedVariant?.finished_product_id
      || (resolvedIdentityBasis === 'finished_product_group' ? finishedProductId : null);
    const product = catalog.products.find((item) => item.id === selectedProductId);
    const selectedInternalProductionEnabled = selectedVariant?.internal_production_enabled !== false
      && resolvedIdentityBasis === 'reference_base';
    const selectedIdentityGroupId = resolvedIdentityBasis === 'finished_product_group'
      ? selectedVariant?.base_group_id || baseGroupId || product?.group_id || ''
      : '';
    const rawBaseId = selectedVariant?.base_group_id || baseGroupId || '';
    const rawBaseGroup = rawBaseId
      ? catalog.groups.find((item) => item.id === rawBaseId)
      : undefined;
    // Napa-base nunca é família de tira acabada — descarta se veio sujo na URL.
    const selectedBaseId = resolvedIdentityBasis === 'reference_base'
      && rawBaseGroup?.is_artisanal_strap !== true
      ? rawBaseId
      : '';
    const derivedProductColorId = resolvedIdentityBasis === 'finished_product_group' && selectedProductId
      ? canonicalStrapColorForProduct(catalog, selectedProductId)?.id || ''
      : '';
    const selectedColorId = selectedVariant?.color_id || colorId || derivedProductColorId;
    const latestRecipe = selectedInternalProductionEnabled ? catalog.recipes
      .filter((item) => item.measure_id === selectedMeasure?.id && item.base_group_id === selectedBaseId)
      .sort((a, b) => Number(b.version) - Number(a.version))[0] : undefined;
    const suggestedRecipe = catalog.recipes.find((item) => item.id === suggestedRecipeId);
    const recipe = selectedInternalProductionEnabled
      && suggestedRecipe
      && suggestedRecipe.measure_id === selectedMeasure?.id
      && suggestedRecipe.base_group_id === selectedBaseId
      ? suggestedRecipe
      : latestRecipe;
    const hasYieldSuggestion = Number.isFinite(Number(suggestedYieldMPerM))
      && Number(suggestedYieldMPerM) > 0;

    setForm({
      ...EMPTY_FORM,
      typeId: selectedType?.id || '',
      typeName: selectedType?.name || '',
      measureId: selectedMeasure?.id || '',
      measureName: selectedMeasure?.display_name || '',
      finishedWidthMm: numberOrZero(selectedMeasure?.finished_width_mm),
      origemPadrao: normalizeStrapOrigemPadrao(
        selectedMeasure?.origem_padrao
          || (suggestSkuAcabadoOrigemFromName(selectedType?.name || selectedMeasure?.display_name)
            ? 'sempre_sku_acabado'
            : 'escolhe_no_pv'),
      ),
      precoArtesanalPerM: numberOrZero(selectedMeasure?.preco_artesanal_per_m),
      precoPrestadorPerM: numberOrZero(selectedMeasure?.preco_prestador_per_m),
      identityBasis: resolvedIdentityBasis,
      identityGroupId: selectedIdentityGroupId,
      internalProductionEnabled: selectedInternalProductionEnabled,
      baseGroupId: selectedBaseId,
      colorId: selectedColorId,
      variantId: selectedVariant?.id || '',
      finishedProductId: selectedProductId || '',
      productName: product?.name || '',
      sku: product?.sku || '',
      purchaseEnabled: !selectedInternalProductionEnabled
        || Boolean(selectedVariant?.purchase_enabled),
      supplierId: product?.supplier_id || '',
      supplierColorCode: product?.supplier_color_code || '',
      purchaseUnit: product?.purchase_unit || 'm',
      conversionRate: numberOrZero(product?.conversion_rate) || 1,
      purchasePrice: numberOrZero(product?.purchase_price),
      minOrderQuantity: numberOrZero(product?.min_order_quantity) || 1,
      purchaseMultiple: numberOrZero(product?.purchase_multiple) || 1,
      preparationDays: product?.material_preparation_days == null
        ? 2
        : numberOrZero(product.material_preparation_days),
      includeRecipe: selectedInternalProductionEnabled && Boolean(recipe),
      recipeId: recipe?.id || '',
      cutBandWidthMm: numberOrZero(recipe?.cut_band_width_mm),
      confirmedYield: hasYieldSuggestion
        ? numberOrZero(suggestedYieldMPerM)
        : numberOrZero(recipe?.confirmed_yield_m_per_m),
      executorType: recipe?.executor_type || 'factory',
      contractorId: recipe?.default_contractor_id || '',
      transformationCost: numberOrZero(recipe?.transformation_cost_per_m),
      reason: hasYieldSuggestion && selectedInternalProductionEnabled
        ? `Sugestão prospectiva baseada no rendimento real apurado de ${numberOrZero(suggestedYieldMPerM).toLocaleString('pt-BR')} m/m`
        : buyReadyReviewId && selectedProductId
          ? 'Cadastro nominal da tira comprada pronta em revisão'
          : mode === 'create'
            ? 'Cadastro inicial da variante'
            : mode === 'review'
              ? 'Revisão e ativação da variante de estoque'
              : '',
    });
    setValidationError(null);
  }, [open, variantId, identityBasis, measureId, baseGroupId, colorId, finishedProductId,
    buyReadyReviewId, suggestedRecipeId, suggestedYieldMPerM, mode, catalog]);

  useEffect(() => {
    if (!open || !form.internalProductionEnabled || form.recipeId || !form.measureId || !form.baseGroupId) return;
    const exactRecipe = catalog.recipes
      .filter((item) => item.measure_id === form.measureId && item.base_group_id === form.baseGroupId)
      .sort((a, b) => Number(b.version) - Number(a.version))[0];
    if (!exactRecipe) return;
    setForm((current) => {
      if (current.recipeId
        || current.measureId !== exactRecipe.measure_id
        || current.baseGroupId !== exactRecipe.base_group_id) return current;
      return {
        ...current,
        includeRecipe: true,
        recipeId: exactRecipe.id,
        cutBandWidthMm: numberOrZero(exactRecipe.cut_band_width_mm),
        confirmedYield: numberOrZero(exactRecipe.confirmed_yield_m_per_m),
        executorType: exactRecipe.executor_type,
        contractorId: exactRecipe.default_contractor_id || '',
        transformationCost: numberOrZero(exactRecipe.transformation_cost_per_m),
      };
    });
  }, [open, form.internalProductionEnabled, form.recipeId, form.measureId, form.baseGroupId, catalog.recipes]);

  const selectedType = catalog.types.find((item) => item.id === form.typeId);
  const selectedMeasure = catalog.measures.find((item) => item.id === form.measureId);
  const selectedBase = catalog.groups.find((item) => item.id === form.baseGroupId);
  const selectedIdentityGroup = catalog.groups.find((item) => item.id === form.identityGroupId);
  const selectedColor = catalog.colors.find((item) => item.id === form.colorId);
  const exactBuyReadyProductPrefill = mode === 'create'
    && !variant
    && identityBasis === 'finished_product_group'
    && Boolean(buyReadyReviewId)
    && Boolean(finishedProductId)
    && Boolean(baseGroupId)
    && catalog.products.some((product) => (
      product.id === finishedProductId && product.group_id === baseGroupId
    ));
  const availableRegisteredBaseColors = registeredBaseMaterialColorsForGroup(
    catalog,
    form.baseGroupId,
  );
  const availablePurchasedColors = purchasedReadyStrapColorsForGroup(catalog, form.identityGroupId);
  const allActiveCanonicalColors = catalog.colors
    .filter((item) => item.active)
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  // Cor do produto acabado (quando já escolhido). Sem mapeamento canônico o
  // operador precisa escolher a cor à mão — o bundle grava o nome no produto.
  const finishedProductDerivedColor = form.identityBasis === 'finished_product_group'
    && form.finishedProductId
    ? canonicalStrapColorForProduct(catalog, form.finishedProductId)
    : null;
  const availableIdentityColors = form.identityBasis === 'finished_product_group'
    ? exactBuyReadyProductPrefill
      || !form.finishedProductId
      || !finishedProductDerivedColor
      ? allActiveCanonicalColors
      : availablePurchasedColors
    : availableRegisteredBaseColors;
  // Napa-base elegível: RPC canônica + nunca família de tira acabada.
  // Sem candidatos (loading/falha) cai no filtro local pra não esvaziar o select.
  const napaBaseGroups = useMemo(() => {
    const nonStrapGroups = catalog.groups
      .filter((group) => group.is_artisanal_strap !== true)
      .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'));
    const candidateIds = new Set((baseCandidatesQuery.data || []).map((item) => item.id));
    if (candidateIds.size === 0) return nonStrapGroups;
    const filtered = nonStrapGroups.filter((group) => candidateIds.has(group.id));
    if (form.baseGroupId && !filtered.some((group) => group.id === form.baseGroupId)) {
      const current = catalog.groups.find((group) => group.id === form.baseGroupId);
      if (current && current.is_artisanal_strap !== true) return [current, ...filtered];
    }
    return filtered;
  }, [catalog.groups, baseCandidatesQuery.data, form.baseGroupId]);
  const selectedColorIsAvailable = !!form.colorId
    && availableIdentityColors.some((item) => item.id === form.colorId);
  const displayedColors = selectedColor && !selectedColorIsAvailable
    ? [selectedColor, ...availableIdentityColors]
    : availableIdentityColors;
  // Cor canônica da tira comprada pronta: DERIVADA só quando o produto acabado
  // já resolve para uma cor canônica (mesma regra do servidor). Sem produto, ou
  // com produto sem cor mapeada, o campo LIBERA — senão "Derivada do produto"
  // + name/SKU bloqueados vira beco sem saída (atalho de Grupos sem SKU no
  // estoque). O bundle grava `products.color = nome canônico` no save.
  const purchasedColorIsDerived = form.identityBasis === 'finished_product_group'
    && !exactBuyReadyProductPrefill
    && !!finishedProductDerivedColor;
  const selectedFinishedProduct = catalog.products.find((item) => item.id === form.finishedProductId);
  const finishedProductColorLabel = (selectedFinishedProduct?.color || '').trim();
  const identityGroupProducts = catalog.products
    .filter((product) => product.group_id === form.identityGroupId
      && (product.active !== false || product.id === form.finishedProductId))
    .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'));
  const creatingFinishedProduct = form.identityBasis === 'finished_product_group'
    && !form.finishedProductId;
  // Napa-base nunca entra em "comprado pronto" — forçava cor canônica no
  // cadastro de medida. Critério: flag false, nome NAPA*, ou candidata a
  // napa-base SEM ser família de tira. Grupo de tira sem flag (legado) fica.
  const isNapaMaterialGroup = (group: { id: string; name: string; is_artisanal_strap?: boolean | null }) => {
    if (group.is_artisanal_strap === true) return false;
    if (group.is_artisanal_strap === false) return true;
    if (/^napa\b/i.test(group.name || '')) return true;
    return napaBaseGroups.some((napa) => napa.id === group.id)
      && !/^tira\b/i.test(group.name || '');
  };
  const finishedIdentityGroups = catalog.groups
    .filter((group) => {
      if (group.id === form.identityGroupId) return !isNapaMaterialGroup(group);
      if (isNapaMaterialGroup(group)) return false;
      return catalog.products.some((product) => (
        product.group_id === group.id && product.active !== false && product.unit === 'm'
      ));
    })
    .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'));
  const inheritedBaseColors = form.identityBasis === 'reference_base'
    ? registeredBaseMaterialColorsForGroup(catalog, form.baseGroupId)
    : [];
  const prestadorInheritsColors = form.identityBasis === 'reference_base'
    && form.internalProductionEnabled
    && !variant;
  const currentRecipe = catalog.recipes.find((item) => item.id === form.recipeId);
  const widthProfile = catalog.width_profiles
    .filter((item) => item.base_group_id === form.baseGroupId && item.status === 'approved')
    .sort((a, b) => String(b.valid_from || '').localeCompare(String(a.valid_from || '')))[0];
  const usefulWidthMm = numberOrZero(widthProfile?.usable_width_mm);
  const theoreticalYield = form.cutBandWidthMm > 0 && usefulWidthMm > 0
    ? Math.floor(usefulWidthMm / form.cutBandWidthMm)
    : 0;
  const lateralRemainder = theoreticalYield > 0
    ? usefulWidthMm - theoreticalYield * form.cutBandWidthMm
    : 0;

  // Identidade já persistida é imutável; um review contextual sem variante
  // precisa continuar permitindo que o operador resolva a opção ambígua.
  const identityLocked = Boolean(variant);
  const canWrite = capabilities.manage_strap_catalog;
  const canSeeFinancial = capabilities.can_see_financial_values === true;
  const readOnly = !canWrite;
  const recipeIsMutable = !currentRecipe
    || currentRecipe.status === 'draft'
    || currentRecipe.status === 'pending_approval';
  const canEditRecipeFields = false;
  const purchasedReady = isPurchasedReadyStrap({
    identity_basis: form.identityBasis,
    internal_production_enabled: form.internalProductionEnabled,
  });

  const setField = <K extends keyof EditorForm>(key: K, value: EditorForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setValidationError(null);
  };

  const setIdentityBasis = (identityBasis: ArtisanalStrapIdentityBasis) => {
    const isFinishedProduct = identityBasis === 'finished_product_group';
    setForm((current) => ({
      ...current,
      identityBasis,
      identityGroupId: isFinishedProduct ? current.identityGroupId : '',
      internalProductionEnabled: !isFinishedProduct,
      baseGroupId: isFinishedProduct ? '' : current.baseGroupId,
      colorId: '',
      finishedProductId: isFinishedProduct ? '' : current.finishedProductId,
      productName: isFinishedProduct ? '' : current.productName,
      sku: isFinishedProduct ? '' : current.sku,
      supplierId: isFinishedProduct ? '' : current.supplierId,
      supplierColorCode: '',
      purchaseEnabled: isFinishedProduct || current.purchaseEnabled,
      includeRecipe: isFinishedProduct ? false : current.includeRecipe,
      recipeId: isFinishedProduct ? '' : current.recipeId,
    }));
    setValidationError(null);
  };

  const validate = (): string | null => {
    const purchased = form.identityBasis === 'finished_product_group';
    if (!purchased && !form.typeId && !form.typeName.trim()) return 'Selecione uma família ou informe uma nova.';
    if (!purchased && !form.measureId && (!form.measureName.trim() || form.finishedWidthMm <= 0)) {
      return 'Selecione uma medida ou informe nome e largura final.';
    }
    if (form.identityBasis === 'reference_base' && !form.baseGroupId) return 'Selecione a napa-base.';
    if (form.identityBasis === 'finished_product_group' && !form.identityGroupId) {
      return 'Selecione o grupo próprio da tira comprada pronta.';
    }
    // Prestador novo: a cor vem da napa (herdada). Não exige seletor — o writer
    // do PV materializa a variante na cor do pedido. Edição de variante já
    // existente continua exigindo a cor gravada.
    if (!prestadorInheritsColors) {
      // Cor derivada (produto com mapeamento): o campo está bloqueado — nunca
      // peça "Selecione a cor canônica" nesse estado. Sem produto / sem mapeamento
      // a cor está liberada e a mensagem abaixo vale.
      if (purchasedColorIsDerived && !form.colorId) {
        return finishedProductColorLabel
          ? `A cor "${finishedProductColorLabel}" cadastrada no produto acabado não corresponde a nenhuma cor canônica nem a um alias aprovado. Cadastre essa identidade de cor antes de salvar.`
          : 'O produto acabado selecionado não tem cor cadastrada, então a cor canônica não pode ser derivada. Informe a cor do produto no Estoque antes de salvar.';
      }
      if (!form.colorId) {
        return creatingFinishedProduct
          ? 'Selecione a cor canônica — ela será gravada no produto acabado novo.'
          : form.identityBasis === 'finished_product_group' && form.finishedProductId
            ? 'Selecione a cor canônica do produto acabado (ainda sem cor mapeada no estoque).'
            : 'Selecione a cor canônica.';
      }
      if (!selectedColorIsAvailable) {
        return form.identityBasis === 'finished_product_group'
          ? creatingFinishedProduct || !finishedProductDerivedColor
            ? 'A cor selecionada precisa estar ativa no catálogo canônico.'
            : 'A cor selecionada não possui produto ativo no grupo acabado.'
          : 'A cor selecionada não está cadastrada em um produto ativo desta napa-base.';
      }
    } else if (form.baseGroupId && inheritedBaseColors.length === 0) {
      return 'A napa-base ainda não tem cores ativas no estoque. Cadastre as cores da napa — a tira herda delas.';
    }
    if (form.identityBasis === 'finished_product_group' && form.identityGroupId) {
      const finishedGroup = catalog.groups.find((item) => item.id === form.identityGroupId);
      if (finishedGroup && isNapaMaterialGroup(finishedGroup)) {
        return 'Napa não é produto comprado pronto. Mude para Prestador e escolha a napa em Material-base.';
      }
    }
    if (purchasedReady && form.internalProductionEnabled) {
      return 'Tira identificada pelo grupo acabado não pode ter origem Prestador.';
    }
    if (exactBuyReadyProductPrefill && (
      form.finishedProductId !== finishedProductId
      || form.identityGroupId !== baseGroupId
    )) {
      return 'A revisão nominal exige exatamente o produto e o grupo informados no diagnóstico.';
    }
    // Prestador novo sem cor: não cria SKU aqui — variantes nascem na cor do PV.
    if (!prestadorInheritsColors
      && !form.finishedProductId
      && (!form.productName.trim() || !form.sku.trim())) {
      return form.identityBasis === 'finished_product_group'
        ? 'Selecione um produto do grupo ou informe nome e SKU para criar o acabado.'
        : 'Informe nome e SKU inequívocos para o produto acabado.';
    }
    if (form.identityBasis === 'finished_product_group'
      && form.finishedProductId
      && selectedFinishedProduct?.group_id !== form.identityGroupId) {
      return 'O produto acabado deve pertencer ao grupo próprio selecionado.';
    }
    if (form.identityBasis === 'finished_product_group'
      && !exactBuyReadyProductPrefill
      && finishedProductDerivedColor
      && finishedProductDerivedColor.id !== form.colorId) {
      return 'A cor canônica deve ser a cor exata do produto acabado selecionado.';
    }
    if (purchasedReady && (!form.purchaseEnabled || form.includeRecipe)) {
      return 'Tira comprada pronta exige compra habilitada e nenhuma receita interna.';
    }
    // Prestador novo (cores herdadas) cadastra tipo/medida aqui; o rendimento
    // fica na janela "Tipo, medida e rendimento" — não exige recipeId.
    if (!prestadorInheritsColors
      && effectiveReplenishmentMode === 'internal'
      && !form.recipeId) {
      return 'Sem conversão cadastrada (aba Receitas) nem compra pronta habilitada, a tira não tem como ser abastecida.';
    }
    if (form.purchaseEnabled) {
      if (!canSeeFinancial && !form.finishedProductId) {
        return 'A compra pronta de um produto novo exige um usuário com acesso financeiro para informar o preço.';
      }
      if (canSeeFinancial && form.purchasePrice <= 0) return 'Informe um preço de compra maior que zero.';
      if (!form.purchaseUnit.trim()) return 'Informe a unidade de compra.';
      if (form.conversionRate <= 0) return 'A conversão de compra deve ser maior que zero.';
      if (form.purchaseUnit === 'm' && form.conversionRate !== 1) {
        return 'Quando a unidade de compra é metro, a conversão deve ser 1.';
      }
      if (form.minOrderQuantity <= 0 || form.purchaseMultiple <= 0) {
        return 'MOQ e múltiplo de compra devem ser maiores que zero.';
      }
      if (form.preparationDays < 0) return 'Os dias de preparo não podem ser negativos.';
    }
    // Prestador novo sem variante: motivo opcional (não há bundle de SKU).
    if (!prestadorInheritsColors && !form.reason.trim()) {
      return 'Informe o motivo para a trilha de auditoria.';
    }
    return null;
  };

  const handleSave = async () => {
    const error = validate();
    if (error) {
      setValidationError(error);
      document.getElementById('strap-editor-reason')?.scrollIntoView({ block: 'nearest' });
      return;
    }

    // Prestador novo: grava tipo/medida + origem/MO. Sem SKU por cor — o PV
    // materializa a variante na cor da napa do pedido.
    if (prestadorInheritsColors) {
      try {
        let typeId = form.typeId;
        if (!typeId) {
          const typeResult = await db.rpc('save_artisanal_strap_type', {
            p_name: form.typeName.trim(),
            p_id: null,
            p_active: true,
            p_reason: form.reason.trim() || 'Hub: tipo Prestador (cores herdadas)',
          });
          if (typeResult.error) throw typeResult.error;
          typeId = String(typeResult.data ?? '');
          if (!typeId) throw new Error('Não foi possível criar o tipo de tira.');
        }

        let measureId = form.measureId;
        if (!measureId) {
          const measureResult = await db.rpc('save_artisanal_strap_measure', {
            p_strap_type_id: typeId,
            p_display_name: form.measureName.trim(),
            p_finished_width_mm: form.finishedWidthMm,
            p_id: null,
            p_active: true,
            p_reason: form.reason.trim() || 'Hub: medida Prestador (cores herdadas)',
          });
          if (measureResult.error) throw measureResult.error;
          measureId = String(measureResult.data ?? '');
          if (!measureId) throw new Error('Não foi possível criar a medida.');
        }

        await saveArtisanalStrapMeasureHubFields(
          measureId,
          {
            origemPadrao: form.origemPadrao,
            precoArtesanalPerM: form.precoArtesanalPerM > 0 ? form.precoArtesanalPerM : null,
            precoPrestadorPerM: form.precoPrestadorPerM > 0 ? form.precoPrestadorPerM : null,
          },
          form.reason.trim() || 'Cadastro Prestador — cores herdadas da napa',
        );
        void queryClient.invalidateQueries({ queryKey: ['artisanal-strap-catalog'] });
        toast.success(
          `Medida salva. ${inheritedBaseColors.length} cor(es) herdada(s) de ${selectedBase?.name || 'napa'} — sem cadastrar cor aqui.`,
        );
        onOpenChange(false);
      } catch (saveError: unknown) {
        setValidationError(describePostgrestError(saveError));
      }
      return;
    }

    const generatedName = [
      selectedType?.name || form.typeName,
      selectedMeasure?.display_name || form.measureName,
      form.identityBasis === 'finished_product_group' ? selectedIdentityGroup?.name : selectedBase?.name,
      selectedColor?.name,
    ].filter(Boolean).join(' · ');

    const result = await saveBundle.mutateAsync({
      reason: form.reason.trim(),
      payload: {
        type: form.typeId
          ? { id: form.typeId }
          : { name: form.typeName.trim(), active: true },
        measure: form.measureId
          ? { id: form.measureId }
          : {
              display_name: form.measureName.trim(),
              finished_width_mm: form.finishedWidthMm,
              active: true,
            },
        variant: {
          id: form.variantId || undefined,
          base_group_id: form.identityBasis === 'finished_product_group'
            ? form.identityGroupId
            : form.baseGroupId,
          identity_basis: form.identityBasis,
          identity_group_id: form.identityBasis === 'finished_product_group'
            ? form.identityGroupId
            : null,
          internal_production_enabled: form.internalProductionEnabled,
          color_id: form.colorId,
          finished_product_id: form.finishedProductId || undefined,
          // Estoque mínimo foi removido (specs/remover-estoque-minimo.md): o
          // catálogo ainda exige as duas colunas (NOT NULL), então vai piso 0
          // e o modo derivado — nenhum dos dois gera demanda.
          min_stock_m: 0,
          min_stock_replenishment_mode: effectiveReplenishmentMode,
          purchase_enabled: form.purchaseEnabled,
          // "Salvar e ativar" (mode=review) ativa mesmo sem variante prévia —
          // o atalho de Grupos abre review+identity sem variantId.
          status: mode === 'review' || exactBuyReadyProductPrefill
            || (mode === 'create' && activateOnCreate)
            ? 'active'
            : variant?.status || 'review_required',
          review_reason: mode === 'review' || exactBuyReadyProductPrefill
            || (mode === 'create' && activateOnCreate)
            ? null
            : variant?.review_reason || null,
        },
        product: form.finishedProductId
          ? {
              id: form.finishedProductId,
              supplier_id: form.supplierId || null,
              supplier_color_code: form.supplierColorCode.trim() || null,
              purchase_unit: form.purchaseUnit,
              conversion_rate: form.conversionRate,
              ...(canSeeFinancial ? { purchase_price: form.purchasePrice } : {}),
              min_order_quantity: form.minOrderQuantity,
              purchase_multiple: form.purchaseMultiple,
              material_preparation_days: form.preparationDays,
            }
          : {
              name: form.productName.trim() || generatedName,
              sku: form.sku.trim(),
              supplier_id: form.supplierId || null,
              supplier_color_code: form.supplierColorCode.trim() || null,
              purchase_unit: form.purchaseUnit,
              conversion_rate: form.conversionRate,
              ...(canSeeFinancial ? { purchase_price: form.purchasePrice } : {}),
              min_order_quantity: form.minOrderQuantity,
              purchase_multiple: form.purchaseMultiple,
              material_preparation_days: form.preparationDays,
            },
        recipe: undefined,
      },
    });
    const measureId = result.measure_id || form.measureId;
    if (measureId) {
      try {
        await saveArtisanalStrapMeasureHubFields(
          measureId,
          {
            origemPadrao: form.origemPadrao,
            precoArtesanalPerM: form.precoArtesanalPerM > 0 ? form.precoArtesanalPerM : null,
            precoPrestadorPerM: form.precoPrestadorPerM > 0 ? form.precoPrestadorPerM : null,
          },
          'Cadastro de origem e preços no Hub de Tiras',
        );
        void queryClient.invalidateQueries({ queryKey: ['artisanal-strap-catalog'] });
      } catch (measureError: unknown) {
        setValidationError(
          `Tira salva, mas origem/preços do Hub falharam: ${describePostgrestError(measureError)}`,
        );
        return;
      }
    }

    onSaved?.(result.variant_id, result, form.colorId);
    onOpenChange(false);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full p-0 sm:max-w-2xl">
        <div className="flex min-h-full flex-col">
          <SheetHeader className="border-b border-border px-4 pb-4 pt-5 pr-12 sm:px-6">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">{ORIGIN_LABEL[origin]}</Badge>
              <Badge variant="secondary">
                {mode === 'create' ? 'Novo cadastro' : mode === 'review' ? 'Revisão' : 'Edição'}
              </Badge>
            </div>
            <SheetTitle>{mode === 'create' ? 'Cadastrar tira' : 'Editar tira'}</SheetTitle>
            <SheetDescription>
              Defina se a tira vem do prestador (napa enviada) ou é comprada pronta. A modalidade governa estoque, baixa e reposição.
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 space-y-6 px-4 py-5 sm:px-6">
            {!canWrite && (
              <Alert>
                <LockKey className="h-4 w-4" />
                <AlertTitle>Consulta somente</AlertTitle>
                <AlertDescription>
                  Sua permissão permite consultar a identidade, mas não alterar o catálogo.
                </AlertDescription>
              </Alert>
            )}

            {exactBuyReadyProductPrefill && (
              <Alert>
                <Package className="h-4 w-4" />
                <AlertTitle>Produto nominal preservado</AlertTitle>
                <AlertDescription>
                  O produto e o grupo vieram da revisão por UUID e permanecem bloqueados.
                  Selecione explicitamente a família, a medida e a cor canônica antes de ativar.
                </AlertDescription>
              </Alert>
            )}

            <StrapIdentityTrail
              typeName={selectedType?.name || form.typeName}
              measureName={selectedMeasure?.display_name || form.measureName}
              baseName={form.identityBasis === 'finished_product_group'
                ? selectedIdentityGroup?.name
                : selectedBase?.name}
              baseLabel={form.identityBasis === 'finished_product_group' ? 'Grupo acabado' : 'Napa-base'}
              colorName={selectedColor?.name}
            />

            <section className="space-y-3" aria-labelledby="strap-editor-identity">
              <div className="flex items-center gap-2">
                <Scissors className="h-4 w-4 text-primary" />
                <h3 id="strap-editor-identity" className="text-sm font-bold">Origem e tipo da tira</h3>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Como esta tira entra no estoque? *</Label>
                  <Select
                    value={form.identityBasis === 'reference_base' && form.internalProductionEnabled
                      ? 'internal'
                      : 'buy_ready'}
                    onValueChange={(value) => {
                      const nextBasis = value === 'internal' ? 'reference_base' : 'finished_product_group';
                      setIdentityBasis(nextBasis);
                      if (nextBasis === 'reference_base') {
                        setField('origemPadrao', 'sempre_fabrica');
                      } else if (form.origemPadrao === 'sempre_fabrica') {
                        setField('origemPadrao', 'sempre_sku_acabado');
                      }
                    }}
                    disabled={readOnly || identityLocked || exactBuyReadyProductPrefill}
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="internal">Prestador</SelectItem>
                      <SelectItem value="buy_ready">Comprar pronto</SelectItem>
                    </SelectContent>
                  </Select>
                  <div className="rounded-md border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                    {form.identityBasis === 'reference_base' && form.internalProductionEnabled
                      ? 'Artesanal: na fábrica é produzida apenas a tira overlock 5 mm; as demais tiras seguem para prestador, que devolve a tira pelo rendimento confirmado. Família e medida do Hub são obrigatórias.'
                      : 'Comprada pronta: o pedido baixa o SKU do grupo, em metros. Não debita napa, não exige rendimento e não exige família nem medida do Hub.'}
                  </div>
                </div>
                {form.identityBasis === 'reference_base' && (
                <>
                <div className="space-y-1.5">
                  <Label>Família/tipo *</Label>
                  <Select
                    value={form.typeId || '__new__'}
                    onValueChange={(value) => {
                      setField('typeId', value === '__new__' ? '' : value);
                      setField('measureId', '');
                    }}
                    disabled={readOnly || identityLocked}
                  >
                    <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__new__">Nova família…</SelectItem>
                      {catalog.types.filter((item) => item.active).map((item) => (
                        <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {!form.typeId && (
                    <Input
                      value={form.typeName}
                      onChange={(event) => setField('typeName', event.target.value)}
                      placeholder="Ex.: TIRA CHATA"
                      disabled={readOnly || identityLocked}
                    />
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label>Medida final *</Label>
                  <Select
                    value={form.measureId || '__new__'}
                    onValueChange={(value) => setField('measureId', value === '__new__' ? '' : value)}
                    disabled={readOnly || identityLocked || (!form.typeId && !form.typeName.trim())}
                  >
                    <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__new__">Nova medida…</SelectItem>
                      {catalog.measures
                        .filter((item) => item.active && item.strap_type_id === form.typeId)
                        .map((item) => (
                          <SelectItem key={item.id} value={item.id}>{item.display_name}</SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  {!form.measureId && (
                    <div className="grid grid-cols-[1fr_110px] gap-2">
                      <Input
                        value={form.measureName}
                        onChange={(event) => setField('measureName', event.target.value)}
                        placeholder="Ex.: 8 mm"
                        disabled={readOnly || identityLocked}
                      />
                      <NumberInput
                        value={form.finishedWidthMm}
                        onChange={(value) => setField('finishedWidthMm', value)}
                        unit="mm"
                        disabled={readOnly || identityLocked}
                      />
                    </div>
                  )}
                </div>
                </>
                )}

                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Origem padrão *</Label>
                  <Select
                    value={hubOrigemPadraoChoice(form.origemPadrao)}
                    onValueChange={(value) => {
                      const next = normalizeStrapOrigemPadrao(value);
                      setField('origemPadrao', next);
                      // Origem Prestador ⇒ identidade napa-base (cores herdadas).
                      // Origem Comprar pronto ⇒ grupo acabado (cor do SKU).
                      if (next === 'sempre_fabrica' && form.identityBasis === 'finished_product_group') {
                        setIdentityBasis('reference_base');
                      } else if (next === 'sempre_sku_acabado' && form.identityBasis === 'reference_base') {
                        setIdentityBasis('finished_product_group');
                      }
                    }}
                    disabled={readOnly}
                  >
                    <SelectTrigger aria-label="Origem padrão"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="sempre_fabrica">Prestador</SelectItem>
                      <SelectItem value="sempre_sku_acabado">Comprar pronto</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {suggestSkuAcabadoOrigemFromName(selectedType?.name || form.typeName)
                      ? 'Nome com Strass: sugerimos Comprar pronto. Confirme ou altere.'
                      : 'Padrão do Pedido de Venda. Na fábrica é produzida apenas a tira overlock 5 mm; as demais tiras seguem para prestador. O pedido pode trocar na exceção.'}
                  </p>
                </div>

                {canSeeFinancial && form.origemPadrao !== 'sempre_sku_acabado' && (
                  <div className="grid gap-3 sm:grid-cols-2 sm:col-span-2">
                    <div className="space-y-1.5">
                      <Label>Mão de obra do prestador (R$/m)</Label>
                      <NumberInput
                        value={form.precoArtesanalPerM}
                        onChange={(value) => setField('precoArtesanalPerM', value)}
                        disabled={readOnly}
                      />
                      <p className="text-xs text-muted-foreground">
                        Valor único da medida — igual para todas as Napas. O que muda o custo
                        final é o preço do material de origem.
                      </p>
                    </div>
                  </div>
                )}

                {form.identityBasis === 'reference_base' ? (
                  <div className="space-y-1.5">
                    <Label>Material-base que será debitado *</Label>
                    <Select
                      value={form.baseGroupId}
                      onValueChange={(value) => {
                        setForm((current) => ({
                          ...current,
                          baseGroupId: value,
                          colorId: '',
                          supplierColorCode: '',
                        }));
                        setValidationError(null);
                      }}
                      disabled={readOnly || identityLocked || exactBuyReadyProductPrefill}
                    >
                      <SelectTrigger><SelectValue placeholder="Ex.: NAPA SOFT" /></SelectTrigger>
                      <SelectContent>
                        {napaBaseGroups.map((item) => (
                          <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      Só famílias de napa/base elegíveis. Grupo de tira acabada (TIRA CHATA, STRASS…) não entra aqui.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label>Grupo do produto comprado pronto *</Label>
                    <Select
                      value={form.identityGroupId}
                      onValueChange={(value) => {
                        setForm((current) => ({
                          ...current,
                          identityGroupId: value,
                          colorId: '',
                          finishedProductId: '',
                          productName: '',
                          sku: '',
                          supplierId: '',
                          supplierColorCode: '',
                        }));
                        setValidationError(null);
                      }}
                      disabled={readOnly || identityLocked || exactBuyReadyProductPrefill}
                    >
                      <SelectTrigger><SelectValue placeholder="Selecione o grupo acabado" /></SelectTrigger>
                      <SelectContent>
                        {finishedIdentityGroups.map((item) => (
                          <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                {prestadorInheritsColors ? (
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label>Cores herdadas do material</Label>
                    {!form.baseGroupId ? (
                      <p className="text-xs text-muted-foreground">
                        Escolha a napa-base acima — as cores ativas dela definem a tira. Não há seletor de cor neste cadastro.
                      </p>
                    ) : inheritedBaseColors.length === 0 ? (
                      <p className="text-xs text-amber-700 dark:text-amber-400">
                        Nenhum produto ativo desta napa-base possui cor cadastrada. Cadastre as cores em Estoque.
                      </p>
                    ) : (
                      <>
                        <div className="flex flex-wrap gap-1.5">
                          {inheritedBaseColors.map((color) => (
                            <Badge key={color.id} variant="secondary">{color.name}</Badge>
                          ))}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Somente leitura. No pedido, a cor da napa define a tira — sem cadastrar cor por medida.
                        </p>
                      </>
                    )}
                  </div>
                ) : (
                <div className="space-y-1.5">
                  <Label>Cor canônica *</Label>
                  <Select
                    value={form.colorId}
                    onValueChange={(value) => {
                      setForm((current) => ({
                        ...current,
                        colorId: value,
                        supplierColorCode: value === current.colorId
                          ? current.supplierColorCode
                          : '',
                      }));
                      setValidationError(null);
                    }}
                    disabled={readOnly || identityLocked || purchasedColorIsDerived}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder={purchasedColorIsDerived
                        ? 'Derivada do produto comprado pronto'
                        : 'Selecione a cor'} />
                    </SelectTrigger>
                    <SelectContent>
                      {displayedColors.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {item.name}{availableIdentityColors.some((color) => color.id === item.id)
                            ? form.identityBasis === 'reference_base'
                              ? ' · Cadastrada na base'
                              : ' · Disponível para adicionar'
                            : ' · vínculo inválido'}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {purchasedColorIsDerived && (
                    <p className="text-xs text-muted-foreground">
                      A cor da tira comprada pronta vem do produto escolhido em <strong>Produto e estoque</strong>; ela não é selecionada aqui.
                    </p>
                  )}
                  {creatingFinishedProduct && (
                    <p className="text-xs text-muted-foreground">
                      Sem produto selecionado: escolha a cor aqui — o save cria o SKU acabado com essa cor no grupo.
                    </p>
                  )}
                  {form.identityBasis === 'finished_product_group'
                    && !!form.finishedProductId
                    && !finishedProductDerivedColor && (
                    <Alert variant="destructive">
                      <Warning className="h-4 w-4" />
                      <AlertTitle>Cor do produto sem identidade canônica</AlertTitle>
                      <AlertDescription>
                        {finishedProductColorLabel
                          ? `A cor "${finishedProductColorLabel}" do produto não casa com nenhuma cor canônica nem alias. Selecione a cor canônica correta — o save sincroniza o cadastro do produto.`
                          : 'Este produto ainda não tem cor no estoque. Selecione a cor canônica — o save grava o nome no produto.'}
                      </AlertDescription>
                    </Alert>
                  )}
                  {(form.identityBasis === 'finished_product_group'
                    ? form.identityGroupId
                    : form.baseGroupId) && availableIdentityColors.length === 0 && (
                    <p className="text-xs text-amber-700 dark:text-amber-400">
                      {form.identityBasis === 'finished_product_group'
                        ? 'Nenhuma cor canônica ativa no catálogo. Cadastre a cor em Tiras antes de salvar.'
                        : form.baseGroupId && selectedBase?.is_artisanal_strap
                          ? 'Este grupo é uma tira acabada, não uma napa-base. Escolha uma napa (ex.: NAPA SOFT) ou mude a origem para Comprar pronto.'
                          : 'Nenhum produto ativo desta napa-base possui uma cor cadastrada.'}
                    </p>
                  )}
                  {form.identityBasis === 'finished_product_group'
                    && form.identityGroupId
                    && availablePurchasedColors.length === 0
                    && identityGroupProducts.length > 0
                    && !form.finishedProductId && (
                    <p className="text-xs text-amber-700 dark:text-amber-400">
                      Os produtos deste grupo ainda não têm cor canônica mapeada. Selecione um produto e a cor, ou cadastre nome/SKU novos abaixo.
                    </p>
                  )}
                  {form.colorId && !selectedColorIsAvailable && (
                    <Alert variant="destructive">
                      <Warning className="h-4 w-4" />
                      <AlertTitle>Cor fora da identidade</AlertTitle>
                      <AlertDescription>
                        {form.identityBasis === 'finished_product_group'
                          ? 'A cor precisa existir como produto ativo dentro do grupo acabado.'
                          : 'Esta cor não está mais cadastrada em um produto ativo desta napa-base.'}
                      </AlertDescription>
                    </Alert>
                  )}
                </div>
                )}
              </div>
            </section>

            <Separator />

            {!prestadorInheritsColors && (
            <section className="space-y-3" aria-labelledby="strap-editor-product">
              <div className="flex items-center gap-2">
                <Package className="h-4 w-4 text-primary" />
                <h3 id="strap-editor-product" className="text-sm font-bold">Produto e estoque</h3>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {form.identityBasis === 'finished_product_group' && (
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label>
                      {identityGroupProducts.length > 0
                        ? 'Produto comprado pronto'
                        : 'Produto comprado pronto (opcional)'}
                    </Label>
                    <Select
                      value={form.finishedProductId || '__new__'}
                      onValueChange={(productId) => {
                        if (productId === '__new__') {
                          setForm((current) => ({
                            ...current,
                            finishedProductId: '',
                            productName: '',
                            sku: '',
                            // Mantém cor já escolhida ao voltar para "produto novo".
                            supplierId: '',
                            supplierColorCode: '',
                          }));
                          setValidationError(null);
                          return;
                        }
                        const product = catalog.products.find((item) => item.id === productId);
                        if (!product) return;
                        const canonicalColor = canonicalStrapColorForProduct(catalog, product.id);
                        setForm((current) => ({
                          ...current,
                          finishedProductId: product.id,
                          productName: product.name,
                          sku: product.sku || '',
                          colorId: canonicalColor?.id || current.colorId || '',
                          supplierId: product.supplier_id || '',
                          supplierColorCode: product.supplier_color_code || '',
                          purchaseUnit: product.purchase_unit || 'm',
                          conversionRate: numberOrZero(product.conversion_rate) || 1,
                          purchasePrice: numberOrZero(product.purchase_price),
                          minOrderQuantity: numberOrZero(product.min_order_quantity) || 1,
                          purchaseMultiple: numberOrZero(product.purchase_multiple) || 1,
                          preparationDays: product.material_preparation_days == null
                            ? 2
                            : numberOrZero(product.material_preparation_days),
                        }));
                        setValidationError(null);
                      }}
                      disabled={readOnly || identityLocked || exactBuyReadyProductPrefill || !form.identityGroupId}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder={identityGroupProducts.length > 0
                          ? 'Selecione um produto ativo do grupo ou cadastre novo abaixo'
                          : 'Nenhum produto no grupo — cadastre nome e SKU abaixo'}
                        />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__new__">Cadastrar produto novo…</SelectItem>
                        {identityGroupProducts.map((product) => (
                          <SelectItem key={product.id} value={product.id}>
                            {product.name}{product.color ? ` · ${product.color}` : ' · sem cor'}{product.sku ? ` · ${product.sku}` : ''}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      {identityGroupProducts.length > 0
                        ? 'Produto existente preenche nome/SKU. Sem produto, informe nome e SKU para criar o acabado no mesmo grupo.'
                        : 'O Hub cria o SKU acabado junto com a variante — informe nome e SKU abaixo.'}
                    </p>
                  </div>
                )}
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Nome do produto acabado *</Label>
                  <Input
                    value={form.productName}
                    onChange={(event) => setField('productName', event.target.value)}
                    placeholder="TIRA CHATA · 20 mm · OFF WHITE"
                    disabled={readOnly || Boolean(form.finishedProductId)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>SKU inequívoco *</Label>
                  <Input
                    value={form.sku}
                    onChange={(event) => setField('sku', event.target.value)}
                    placeholder="TCH-20-OW"
                    disabled={readOnly || Boolean(form.finishedProductId)}
                  />
                </div>
              </div>
            </section>
            )}

            {prestadorInheritsColors && (
              <div className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-3 text-sm text-muted-foreground">
                Prestador não cria SKU por cor nesta janela. Cadastre o rendimento em
                {' '}<span className="font-semibold text-foreground">Tipo, medida e rendimento</span>
                ; as cores seguem a napa escolhida no pedido.
              </div>
            )}

            <Separator />

            <section className="space-y-3" aria-labelledby="strap-editor-recipe">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Factory className="h-4 w-4 text-primary" />
                  <h3 id="strap-editor-recipe" className="text-sm font-bold">Conversão compartilhada</h3>
                </div>
              </div>

              {purchasedReady ? (
                <div className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
                  <Badge variant="secondary" className="mr-2">Comprar pronto</Badge>
                  Receita, rendimento, lote interno e transformação não se aplicam a esta identidade.
                </div>
              ) : form.includeRecipe ? (
                <div className="space-y-3">
                  <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
                    Esta conversão vale para todas as cores da mesma família, medida e napa-base.
                    Para alterar banda ou rendimento, use a aba Receitas.
                  </p>
                  {Number.isFinite(Number(suggestedYieldMPerM)) && Number(suggestedYieldMPerM) > 0 && (
                    <Alert>
                      <Warning className="h-4 w-4" />
                      <AlertTitle>Sugestão do rendimento realizado</AlertTitle>
                      <AlertDescription>
                        O valor de {numberOrZero(suggestedYieldMPerM).toLocaleString('pt-BR')} m/m foi pré-preenchido para uma nova versão em rascunho. A receita aprovada permanece imutável até envio e aprovação explícitos.
                      </AlertDescription>
                    </Alert>
                  )}
                  {currentRecipe && !recipeIsMutable && (
                    <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="text-sm font-semibold">Receita v{currentRecipe.version} preservada</p>
                        <p className="text-xs text-muted-foreground">Receitas vigentes e históricas são imutáveis.</p>
                      </div>
                    </div>
                  )}
                  {!widthProfile && form.baseGroupId && (
                    <Alert>
                      <Warning className="h-4 w-4" />
                      <AlertTitle>Largura útil pendente</AlertTitle>
                      <AlertDescription>
                        Aprove o perfil de largura da napa-base na aba Cadastro antes de salvar a receita.
                      </AlertDescription>
                    </Alert>
                  )}
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label>Largura útil da napa</Label>
                      <NumberInput value={usefulWidthMm} onChange={() => undefined} unit="mm" disabled />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Largura da banda *</Label>
                      <NumberInput
                        value={form.cutBandWidthMm}
                        onChange={(value) => setField('cutBandWidthMm', value)}
                        unit="mm"
                        disabled={readOnly || !canEditRecipeFields}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Rendimento confirmado *</Label>
                      <NumberInput
                        value={form.confirmedYield}
                        onChange={(value) => setField('confirmedYield', value)}
                        unit="m/m"
                        disabled={readOnly || !canEditRecipeFields}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-muted/30 p-3 text-sm sm:grid-cols-3">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Bandas completas</p>
                      <p className="font-mono text-lg font-bold">{theoreticalYield || '—'}</p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Teórico</p>
                      <p className="font-mono text-lg font-bold">{theoreticalYield ? `${theoreticalYield} m/m` : '—'}</p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Sobra lateral</p>
                      <p className="font-mono text-lg font-bold">{theoreticalYield ? `${lateralRemainder} mm` : '—'}</p>
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label>Executor padrão *</Label>
                      <Select
                        value={form.executorType}
                        onValueChange={(value) => setField('executorType', value as 'factory' | 'contractor')}
                        disabled={readOnly || !canEditRecipeFields}
                      >
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="factory">Fábrica</SelectItem>
                          <SelectItem value="contractor">Terceirizado</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {form.executorType === 'contractor' && (
                      <div className="space-y-1.5">
                        <Label>Terceirizado *</Label>
                        <Select
                          value={form.contractorId}
                          onValueChange={(value) => setField('contractorId', value)}
                          disabled={readOnly || !canEditRecipeFields}
                        >
                          <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                          <SelectContent>
                            {contractors.filter((item) => item.active).map((item) => (
                              <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                    {catalog.capabilities.can_see_financial_values !== false && (
                      <div className="space-y-1.5">
                        <Label>Mão de obra da medida</Label>
                        <NumberInput
                          value={form.precoArtesanalPerM > 0
                            ? form.precoArtesanalPerM
                            : form.transformationCost}
                          onChange={() => undefined}
                          unit="R$/m"
                          disabled
                        />
                        <p className="text-xs text-muted-foreground">
                          Igual para todas as Napas desta medida. Altere no campo
                          &quot;Mão de obra fábrica&quot; acima — não por material.
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
                  Nenhuma conversão cadastrada para esta medida e napa-base. Cadastre os números uma única vez na aba Receitas; depois, todas as cores reutilizarão a mesma conversão.
                </p>
              )}
            </section>

            <Separator />

            <section className="space-y-3" aria-labelledby="strap-editor-purchase">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <ShoppingBag className="h-4 w-4 text-primary" />
                  <h3 id="strap-editor-purchase" className="text-sm font-bold">Comprar pronto</h3>
                </div>
                <Switch
                  checked={form.purchaseEnabled}
                  onCheckedChange={(checked) => setField('purchaseEnabled', checked)}
                  disabled={readOnly || purchasedReady}
                  aria-label="Habilitar compra de tira pronta"
                />
              </div>

              {form.purchaseEnabled ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label>Fornecedor</Label>
                    <Select
                      value={form.supplierId || '__none__'}
                      onValueChange={(value) => {
                        const supplierId = value === '__none__' ? '' : value;
                        setForm((current) => ({
                          ...current,
                          supplierId,
                          supplierColorCode: supplierId === current.supplierId
                            ? current.supplierColorCode
                            : '',
                        }));
                        setValidationError(null);
                      }}
                      disabled={readOnly}
                    >
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">Sem fornecedor — OC provisória</SelectItem>
                        {suppliers.filter((item) => item.active).map((item) => (
                          <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="strap-supplier-color-code">Código da cor no fornecedor</Label>
                    <Input
                      id="strap-supplier-color-code"
                      value={form.supplierColorCode}
                      onChange={(event) => setField('supplierColorCode', event.target.value)}
                      placeholder={form.supplierId ? 'Código exato desta cor' : 'Selecione um fornecedor primeiro'}
                      disabled={readOnly || !form.supplierId}
                    />
                    <p className="text-xs text-muted-foreground">Código específico deste produto/cor; não é copiado para outras cores.</p>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Unidade de compra *</Label>
                    <Select value={form.purchaseUnit} onValueChange={(value) => setField('purchaseUnit', value)} disabled={readOnly}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="m">Metro</SelectItem>
                        <SelectItem value="rolo">Rolo</SelectItem>
                        <SelectItem value="pacote">Pacote</SelectItem>
                        <SelectItem value="un">Unidade</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Conversão para metros *</Label>
                    <NumberInput value={form.conversionRate} onChange={(value) => setField('conversionRate', value)} unit="m" disabled={readOnly} />
                  </div>
                  {catalog.capabilities.can_see_financial_values !== false && (
                    <div className="space-y-1.5">
                      <Label>Preço de compra *</Label>
                      <NumberInput value={form.purchasePrice} onChange={(value) => setField('purchasePrice', value)} unit="R$" disabled={readOnly} />
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Label>Quantidade mínima (MOQ) *</Label>
                    <NumberInput value={form.minOrderQuantity} onChange={(value) => setField('minOrderQuantity', value)} disabled={readOnly} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Múltiplo/pacote *</Label>
                    <NumberInput value={form.purchaseMultiple} onChange={(value) => setField('purchaseMultiple', value)} disabled={readOnly} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Dias de preparo *</Label>
                    <NumberInput value={form.preparationDays} onChange={(value) => setField('preparationDays', value)} unit="dias" decimals={0} disabled={readOnly} />
                  </div>
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
                  Compra pronta desabilitada. O produto não será oferecido como origem comprada no PV.
                </p>
              )}
            </section>

            {!readOnly && (
              <section className="space-y-1.5" aria-labelledby="strap-editor-audit">
                <Label id="strap-editor-audit">Motivo da alteração *</Label>
                <Textarea
                  id="strap-editor-reason"
                  value={form.reason}
                  onChange={(event) => setField('reason', event.target.value)}
                  placeholder="Explique o cadastro ou ajuste para a auditoria."
                  rows={2}
                />
              </section>
            )}

            {validationError && (
              <Alert variant="destructive">
                <Warning className="h-4 w-4" />
                <AlertTitle>Revise o cadastro</AlertTitle>
                <AlertDescription className="space-y-2">
                  <p>{validationError}</p>
                </AlertDescription>
              </Alert>
            )}
          </div>

          <SheetFooter className="sticky bottom-0 border-t border-border bg-background px-4 py-4 sm:px-6">
            <Button variant="outline" onClick={() => onOpenChange(false)}>Fechar</Button>
            {!readOnly && (
              <Button onClick={handleSave} disabled={saveBundle.isPending} className="gap-2">
                <FloppyDisk className="h-4 w-4" />
                {saveBundle.isPending ? 'Salvando…' : mode === 'review' ? 'Salvar e ativar' : 'Salvar tudo'}
              </Button>
            )}
          </SheetFooter>
        </div>
      </SheetContent>
    </Sheet>
  );
}
