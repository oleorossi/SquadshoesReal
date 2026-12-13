 // VariantOverviewHeader removido — variantes de cor não fazem mais parte da
 // ficha técnica (cor é definida no PV). Variantes de material aparecem na
 // tab "Variantes" da ficha. Componente substituído por inline <></> abaixo
 // pra não quebrar callers.
 function VariantOverviewHeader(_: { sheet: any }) {
   return null;
 }
 
 import { CaretRight as ChevronRight, CheckCircle } from '@phosphor-icons/react';
 
import React, { useState, useMemo, useEffect, lazy, Suspense } from 'react';
import { buildBulkSolePatch, evaluateTechnicalSheetReadiness } from '@/lib/technicalSheetReadiness';
import type { TechnicalSheetAuditSignals, TechnicalSheetReadinessInput } from '@/lib/technicalSheetReadiness';
import { buildTechnicalSheetPatch, cloneTechnicalSheetSnapshot } from '@/lib/technicalSheetPatch';
import { useUrlTabState } from '@/hooks/useUrlTabState';
import { useSearchParams, Link, useNavigate } from 'react-router-dom';
import {
  FICHAS_RASCUNHO_PATH,
  isDraftCatalogFicha,
  isPublishBlockedByDraftMaterials,
  matchesCatalogScope,
  normalizeStatusFicha,
  stripPublishStatusFromPatch,
  type TechnicalSheetCatalogScope,
} from '@/lib/technicalSheetCatalogScope';
import {
  isUnlinkedDraftMaterial,
  lineDisplayName,
  sumActivePricingLines,
} from '@/lib/pricingSheetLineCost';
import { SignedImage } from '@/components/ui/signed-image';
import { ZoomableImage } from '@/components/ui/image-lightbox';
import { useDisplaySizeKeys } from '@/lib/soleGradeKeys';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { FileText, Plus, Trash as Trash2, PencilSimple as Pencil, CircleNotch as Loader2, Package, Copy, Stack as Layers, Scissors, Drop as Droplets, Shield, Cube as Box, Footprints, FloppyDisk as Save, Wrench, Tag, ImageSquare as ImagePlus, Warning as AlertTriangle, ClockCounterClockwise as History, Factory, MagicWand as Wand2, ArrowsClockwise as RefreshCw, Gauge, ArrowLeft, ClipboardText as ClipboardCopy, Lock, Palette, CurrencyDollar as DollarSign, GridFour, ListBullets } from '@phosphor-icons/react';
import DeleteConfirmButton from '@/components/ui/delete-confirm-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NumberInput } from '@/components/ui/number-input';
import { Label } from '@/components/ui/label';
import { RequiredMark } from '@/components/ui/required-mark';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { FichaCortePrintTab } from '@/components/technical-sheets/FichaCortePrintTab';
import { PhotosByColorTab } from '@/components/technical-sheets/PhotosByColorTab';
import PerPairConsumptionSummary from '@/components/technical-sheets/PerPairConsumptionSummary';
import { ProductionSectorsTab, STRAP_LABEL_OPTIONS } from '@/components/technical-sheets/ProductionSectorsTab';
import { SheetImageUpload } from '@/components/technical-sheets/SheetImageUpload';
import { SectionTitle, FieldInput, FieldSelect } from '@/components/technical-sheets/sheetFormFields';
import { DeferredMount } from '@/components/technical-sheets/DeferredMount';
import { getSizesForCategory, parseSizesFromRange, ADULT_SIZES, CHILD_SIZES } from '@/lib/technicalSheetSizes';
import { Checkbox } from '@/components/ui/checkbox';

const SheetBOM = lazy(() =>
  import('@/components/technical-sheets/SheetBOM').then((m) => ({ default: m.SheetBOM })),
);
const CostsTab = lazy(() =>
  import('@/components/technical-sheets/CostsAnalysisTab').then((m) => ({ default: m.CostsAnalysisTab })),
);
const PricingBomGrid = lazy(() =>
  import('@/components/technical-sheets/PricingBomGrid').then((m) => ({ default: m.PricingBomGrid })),
);
import { Switch } from '@/components/ui/switch';
import { Separator } from '@/components/ui/separator';
import {
  useTechnicalSheetsCatalog, useTechnicalSheetDetail, useAddSheet, useUpdateSheet,
  useSheetMaterials, useAddSheetMaterial, useUpdateSheetMaterial, useDeleteSheetMaterial, useBulkAddSheetMaterials,
  SheetFormData, emptySheetForm, useCloneSheet,
} from '@/hooks/useTechnicalSheets';
import { useComponentSheets } from '@/hooks/useComponentSheets';
import ComponentSheets from '@/pages/ComponentSheets';

 import { OperationsTab } from '@/components/technical-sheets/OperationsTab';
 // ColorVariantsTab removido — cor é definida no PV, não na ficha técnica.
 import { MaterialVariantsTab } from '@/components/technical-sheets/MaterialVariantsTab';
 import { useAllActiveReferenceMaterialVariants, type ReferenceMaterialVariant } from '@/hooks/useReferenceMaterialVariants';
import { VersionsTab } from '@/components/technical-sheets/VersionsTab';
import { TechnicalReferencePanel } from '@/components/technical-sheets/TechnicalReferencePanel';
import { NonFiniteDevWatcher } from '@/components/technical-sheets/NonFiniteDevWatcher';
import { SheetsAuditButton, useSheetsAudit } from '@/components/technical-sheets/SheetsAuditPanel';
import { CatalogModelsPanel } from '@/components/technical-sheets/CatalogModelsPanel';
import { TechnicalSheetCardGrid, type TechnicalSheetGridItem } from '@/components/technical-sheets/TechnicalSheetCardGrid';
import { TechnicalSheetRetirementDialog } from '@/components/technical-sheets/TechnicalSheetRetirementDialog';
import { QuickSheetSelector } from '@/components/technical-sheets/QuickSheetSelector';
import { AviamentoRangeTab } from '@/components/technical-sheets/AviamentoRangeTab';
import { TechnicalSheetReadinessRail } from '@/components/technical-sheets/TechnicalSheetReadinessRail';
import { useBomOperations } from '@/hooks/useBomOperations';
import { useSoleColorMappings, useUpsertSoleColorMapping } from '@/hooks/useSoleColorMappings';
 import { usePalmilhaColorMappings, useUpsertPalmilhaColorMapping, PALMILHA_DEFAULT_KEY } from '@/hooks/usePalmilhaColorMappings';
 import { useLiningColorMappings, useUpsertLiningColorMapping, LINING_DEFAULT_KEY } from '@/hooks/useLiningColorMappings';
import { useCostPolicies } from '@/hooks/useCostPolicies';
import { useArtisanalStrapCatalog, useStrapBaseGroupCandidates } from '@/hooks/useArtisanalStraps';
import { useTechnicalSheetLocalDraft } from '@/hooks/useTechnicalSheetLocalDraft';
import { useProducts } from '@/hooks/useProducts';
import { useReadyStock } from '@/hooks/useReadyStock';
import { useCan } from '@/hooks/useAccessControl';
import { SensitiveValue, ValueGate, ValoresRestritos } from '@/components/permissions/SensitiveValue';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Check, CaretUpDown as ChevronsUpDown, Paperclip, Handshake } from '@phosphor-icons/react';
import { AtelierReferencePanel } from '@/components/technical-sheets/AtelierReferencePanel';
import { cn, getSoleModelName, parseSafeNumber, formatCurrency as globalFormatCurrency, safeToFixed } from '@/lib/utils';
import { needsWidthForConversion, effectiveConversionFactor } from '@/lib/purchaseConversion';
import { bomMaterialCostPerPair } from '@/lib/materialConsumption';
import { resolveConsumptionUnit, type GroupLike } from '@/lib/materialUnit';
import {
  isLeftoverCabedalExtra,
  leftoverRequiresPin,
  validateCabedalLeftovers,
} from '@/lib/cabedalLeftover';
import { getShoeSizeMappings } from '@/utils/shoeUtils';
import {
  applyTechnicalStrapColorMode,
  applyTechnicalStrapMulticolor,
  ensureTechnicalStrapLineIds,
  findDuplicateTechnicalStrapLabel,
  newTechnicalStrapLineFromConsumptionTemplate,
  replicateFirstTechnicalStrapType,
  strapColorMode,
  technicalStrapMulticolorSummary,
  type StrapColorMode,
} from '@/lib/technicalStrapLines';
import { strapIdentityBasis } from '@/lib/strapIdentity';
import { technicalStrapIdentityGapMessage, technicalStrapSourceDecision, technicalStrapSourcePolicy } from '@/lib/technicalStrapSourcePolicy';
import {
  applyStockStrapGroupToLine,
  hasTechnicalStrapLineIdentity,
  hasStrapFamilyGroup,
  isStrapInventorySelectableGroup,
  strapStockGroupDisplayValue,
  strapStockGroupSelectedId,
} from '@/lib/strapInventorySelection';
import { normalizeStrapMaterialPolicy, strapMaterialMode, validateStrapMaterialPolicy } from '@/lib/strapMaterialPolicy';
import TechnicalStrapMaterialPolicyEditor from '@/components/technical-sheets/TechnicalStrapMaterialPolicyEditor';
import TechnicalStrapSourceEditor from '@/components/technical-sheets/TechnicalStrapSourceEditor';
import { referenceStrapBaseGroups } from '@/lib/referenceStrapBaseGroups';
import { CONSUMPTION_SECTORS, normalizeDirectComponentSectors } from '@/lib/consumptionSector';
import {
  directComponentDisplayUnit,
  refreshDirectComponentLabels,
  type DirectComponentLabelLike,
  type LiveProductLabelLike,
} from '@/lib/directComponentLabel';

import { useShoeCategories } from '@/hooks/useShoeCategories';
import { SHOE_CATEGORIES } from '@/lib/shoeCategories';
import { AppErrorBoundary } from '@/components/ErrorBoundary';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { EmptyState } from '@/components/ui/empty-state';
import { SearchInput } from '@/components/ui/search-input';
import { HighlightMatch } from '@/components/ui/highlight-match';
import { searchMatchesAllTerms, rankBySearchScore, scoreSearchMatchAny } from '@/lib/searchUtils';
import { getTechnicalSheetAuditGaps, type TechnicalSheetAuditRow } from '@/lib/technicalSheetAudit';
import { needsCabedalParConfirmation, CABEDAL_PAR_CONFIRM_MESSAGE } from '@/lib/cabedalParPeGuard';
import { Link as Link2, Info } from '@phosphor-icons/react';
import { SoleSizeConjugationsEditor } from '@/components/inventory/SoleSizeConjugationsEditor';
import { ComponentGroupSelect, GroupMaterialSelect, SoleClassificationBadge, SoleProductSelect, DirectComponentSelect, NcmInlineEditor } from '@/components/technical-sheets/sheetSelectors';
import { emptyDirectComponentLine, validateDirectComponentsForSave } from '@/lib/directComponentGroup';
import {
  UNICOLOR_SOLE_CLASSIFICATION,
  UNICOLOR_SOLE_COLOR,
  UNICOLOR_SOLE_LABEL,
  isUnicolorPadronizadoClassification,
  soleClassificationOf,
} from '@/lib/soleClassification';
import { updateSoleProfile } from '@/services/soleProfileService';
import DublagemGlueSelect from '@/components/technical-sheets/DublagemGlueSelect';
import StrapViabilityNotice from '@/components/strap-viability/StrapViabilityNotice';
import StrapViabilityFixDialog from '@/components/strap-viability/StrapViabilityFixDialog';
import {
  checkTechnicalSheetViability,
  correctionQueueHref,
  technicalSheetVerdict,
  type StrapViabilityIssue,
  type ViabilityVerdict,
} from '@/lib/strapViability';
const STATUSES = ['Ativo', 'Em desenvolvimento', 'Descontinuado'] as const;
const STATUS_FICHA = ['rascunho', 'em_revisao', 'validada', 'publicada'] as const;
const STATUS_FICHA_LABELS: Record<string, string> = { rascunho: 'Rascunho', em_revisao: 'Em Revisão', validada: 'Validada', publicada: 'Publicada' };
// GENDERS removido em 2026-05: campo `gender` foi marcado como dead code
// (nunca era lido em business logic, search, filtros ou cálculos).
const SOLE_PROCESSES = ['Injetada', 'Colada', 'Costurada', 'Vulcanizada'] as const;
const ACABAMENTOS_TIRAS = ['brilho', 'fosco', 'metálico', 'metalic', 'glow', 'texturizado', 'envernizado'] as const;
const MATERIAIS_SOLADO = ['TR', 'EVA', 'Borracha', 'PVC', 'TPU'] as const;
type CatalogView = 'cards' | 'list';
const normalizeGroupName = (value?: string | null) =>
  (value || '').trim().toLocaleLowerCase('pt-BR');

/** Calculate plate area in dm² from group dimensions (stored in mm by default) */
function calcPlateAreaDm2(group: any): number {
  if (!group?.dimensions_length || !group?.dimensions_width) return 0;
  const unit = (group.dimensions_unit || 'mm').toLowerCase();
  let l = Number(group.dimensions_length);
  let w = Number(group.dimensions_width);
  if (unit === 'cm') { l *= 10; w *= 10; }
  if (unit === 'm') { l *= 1000; w *= 1000; }
  return (l * w) / 10000;
}

function YieldFromPlate({ groupName, consumptionDm2, groups }: { groupName: string; consumptionDm2: number; groups: any[] }) {
  const group = groups?.find((g: any) => g.name === groupName);
  const area = calcPlateAreaDm2(group);
  if (area <= 0 || consumptionDm2 <= 0) return null;
  const safeArea = parseSafeNumber(area);
  const safeConsumption = parseSafeNumber(consumptionDm2);
  const pairs = Math.floor(safeArea / safeConsumption);
  const aproveitamento = ((pairs * safeConsumption) / safeArea * 100).toFixed(1);
  return (
    <div className="text-xs text-muted-foreground mt-0.5 font-mono leading-tight">
      Placa: {safeArea.toFixed(1)} dm² → <span className="font-semibold text-primary">{pairs} pares/placa</span>
      <span className="ml-1 opacity-70">({aproveitamento}%)</span>
    </div>
  );
}


export default function TechnicalSheets({
  embedded,
  catalogScope = 'published',
}: {
  embedded?: boolean;
  /** Hub = só publicada; área Engenharia = rascunho/em_revisão/validada. */
  catalogScope?: TechnicalSheetCatalogScope;
} = {}) {
  const isDraftCatalog = catalogScope === 'drafts';
  const navigate = useNavigate();
  const { data: sheets = [], isLoading, isError, error, refetch } = useTechnicalSheetsCatalog();
  const { data: stock = [] } = useReadyStock();
  const sheetsAuditQuery = useSheetsAudit();
  const auditBySheetId = useMemo(() => new Map(
    (sheetsAuditQuery.data || []).map((row) => [row.id, row]),
  ), [sheetsAuditQuery.data]);
  const auditGapsBySheet = useMemo(() => new Map(
    (sheetsAuditQuery.data || []).map((row) => [row.id, getTechnicalSheetAuditGaps(row)]),
  ), [sheetsAuditQuery.data]);
  // Map sheet_id -> array de variantes de material ativas. Usado pra exibir
  // badge na lista de fichas indicando que tem opções de material extra.
  const { data: materialVariantsBySheet } = useAllActiveReferenceMaterialVariants();
  const addSheet = useAddSheet();
  const updateSheet = useUpdateSheet();
  // Mesma capacidade do hub (Q12): criar/editar/publicar usam a permissão de fichas.
  const perm = useCan('/fichas-tecnicas');

  const cloneSheet = useCloneSheet();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [cloneDialogOpen, setCloneDialogOpen] = useState(false);
  const [cloneSourceId, setCloneSourceId] = useState<string>('');
  const [cloneNewName, setCloneNewName] = useState<string>('');
  const [cloneSearchTerm, setCloneSearchTerm] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [publishTarget, setPublishTarget] = useState<TechnicalSheetGridItem | null>(null);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  // Deep-link via ?ref=<id> (usado pelo IncompleteWeightWarning em outras
  // telas pra pular direto pra ficha que precisa cadastrar peso).
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    const refFromUrl = searchParams.get('ref');
    const createFromUrl = searchParams.get('new') === '1';
    if (createFromUrl && !perm.loading) {
      if (perm.canCreate) setDialogOpen(true);
      else toast.error('Você não tem permissão para criar ficha técnica.');
    }
    if (refFromUrl && refFromUrl !== expandedId) {
      const target = sheets.find((s) => s.id === refFromUrl) as
        | (typeof sheets[number] & { status_ficha?: string | null })
        | undefined;
      if (target && !matchesCatalogScope(target.status_ficha, catalogScope)) {
        // Ficha no escopo errado desta tela → manda pro catálogo certo.
        const dest = isDraftCatalogFicha(target.status_ficha)
          ? `${FICHAS_RASCUNHO_PATH}?ref=${refFromUrl}`
          : `/fichas-tecnicas?ref=${refFromUrl}`;
        const tab = searchParams.get('tab');
        navigate(tab ? `${dest}&tab=${encodeURIComponent(tab)}` : dest, { replace: true });
        return;
      }
      setExpandedId(refFromUrl);
    }
    if ((refFromUrl && refFromUrl !== expandedId) || (createFromUrl && !perm.loading)) {
      // Remove só os comandos consumidos. `tab=variants`, por exemplo, precisa
      // permanecer pra abrir a ficha diretamente na seleção de materiais.
      const next = new URLSearchParams(searchParams);
      if (refFromUrl) next.delete('ref');
      if (createFromUrl && !perm.loading) next.delete('new');
      setSearchParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, sheets, catalogScope]);
  const [imageDialogSheet, setImageDialogSheet] = useState<any>(null);
  const [deleteSheetTarget, setDeleteSheetTarget] = useState<TechnicalSheetGridItem | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [soleFilter, setSoleFilter] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [catalogView, setCatalogView] = useState<CatalogView>(() => {
    if (typeof window === 'undefined') return 'cards';
    try {
      return window.localStorage.getItem('technical-sheets-catalog-view') === 'list' ? 'list' : 'cards';
    } catch {
      return 'cards';
    }
  });
  const [bulkSoleApplying, setBulkSoleApplying] = useState(false);
  const [bulkSoleDialogOpen, setBulkSoleDialogOpen] = useState(false);
   const [bulkSoleSelected, setBulkSoleSelected] = useState<string>('');
    const [bulkSoleOverwrite, setBulkSoleOverwrite] = useState(false);

  // Fichas aposentadas continuam no cache global para resolver pedidos e
  // históricos, mas não podem voltar a aparecer no catálogo nem em ações que
  // criam/copiam configuração operacional.
  const nonRetiredSheets = useMemo(
    () => sheets.filter((sheet) => !(
      sheet as typeof sheet & { retired_at?: string | null }
    ).retired_at),
    [sheets],
  );

  // Hub = só publicada; área de rascunhos = rascunho/em_revisão/validada.
  const activeSheets = useMemo(
    () => nonRetiredSheets.filter((sheet) =>
      matchesCatalogScope(
        (sheet as typeof sheet & { status_ficha?: string | null }).status_ficha,
        catalogScope,
      )),
    [nonRetiredSheets, catalogScope],
  );

  // Clone pode usar qualquer ficha ativa como origem (publicado → rascunho).
  const cloneSourceSheets = nonRetiredSheets;

  const openCreatedOrClonedSheet = (id: string) => {
    if (isDraftCatalog) {
      setExpandedId(id);
      return;
    }
    // Hub só lista publicada: cria/clone nasce rascunho → área de rascunhos.
    navigate(`${FICHAS_RASCUNHO_PATH}?ref=${id}`);
  };

  const handleConfirmPublish = async () => {
    if (!publishTarget) return;
    const id = publishTarget.id;
    const name = publishTarget.name;
    setPublishingId(id);
    try {
      await updateSheet.mutateAsync({ id, data: { status_ficha: 'publicada' }, silentError: true });
      toast.success(`${name} publicada — agora aparece em Fichas Técnicas e no PV.`);
      setPublishTarget(null);
      if (expandedId === id) setExpandedId(null);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      toast.error(`Não foi possível publicar: ${message}`);
      if (isPublishBlockedByDraftMaterials(message)) {
        setPublishTarget(null);
        navigate(`${FICHAS_RASCUNHO_PATH}?ref=${id}&tab=costs`);
      }
    } finally {
      setPublishingId(null);
    }
  };

  // Distinct sole list from sheets (sorted, with count of reference sheets per sole)
  const soleOptions = useMemo(() => {
    const map = new Map<string, { total: number; refs: number }>();
    activeSheets.forEach((s) => {
      if (!s.sole_material) return;
      const cur = map.get(s.sole_material) || { total: 0, refs: 0 };
      cur.total += 1;
      if (s.sole_consumption > 0 || s.sole_process || s.sole_group_id) cur.refs += 1;
      map.set(s.sole_material, cur);
    });
    return Array.from(map.entries())
      .map(([name, info]) => ({ name, ...info }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [activeSheets]);

  const filteredSheets = useMemo(() => {
    let result = activeSheets;
    if (categoryFilter === 'Infantil') result = result.filter((s) => s.shoe_category === 'Infantil');
    else if (categoryFilter === 'Feminino') result = result.filter((s) => s.shoe_category !== 'Infantil');
    if (soleFilter !== 'all') {
      result = result.filter((s) => s.sole_material === soleFilter);
    }
    if (searchTerm.trim()) {
      result = rankBySearchScore(
        result.filter((s) =>
          searchMatchesAllTerms(searchTerm, s.name, s.code, s.collection, s.shoe_category, s.colors, s.description, s.status)
        ),
        searchTerm,
        (s) => s.name,
        (s) => s.code,
      );
    }
    return result;
  }, [activeSheets, categoryFilter, soleFilter, searchTerm]);

  // Fichas candidatas do dialog de cópia (busca própria do dialog)
  const cloneFilteredSheets = useMemo(
    () => rankBySearchScore(
      cloneSourceSheets.filter((s) => searchMatchesAllTerms(cloneSearchTerm, s.name, s.code)),
      cloneSearchTerm,
      (s) => s.name,
      (s) => s.code,
    ),
    [cloneSourceSheets, cloneSearchTerm],
  );

  const handleCatalogViewChange = (view: CatalogView) => {
    setCatalogView(view);
    try {
      window.localStorage.setItem('technical-sheets-catalog-view', view);
    } catch {
      // A preferência permanece válida durante a sessão quando o navegador bloqueia o storage.
    }
  };

  /** Open the bulk-sole dialog so the user can choose which sole to apply */
  const handleBulkApplySoleSettings = () => {
    if (filteredSheets.length === 0) {
      toast.error('Nenhuma ficha listada para aplicar');
      return;
    }
    if (soleOptions.length === 0) {
      toast.error('Nenhum solado cadastrado em fichas existentes');
      return;
    }
    setBulkSoleSelected('');
    setBulkSoleOverwrite(false);
    setBulkSoleDialogOpen(true);
  };

  /** Apply the selected sole (with reference patch) to all listed sheets */
  const runBulkApplySoleSettings = async () => {
    const soleName = bulkSoleSelected;
    if (!soleName) { toast.error('Selecione um solado'); return; }
    const overwrite = bulkSoleOverwrite;
    setBulkSoleApplying(true);
    let applied = 0;
    let skippedNoCandidate = 0;
    let skippedNoChange = 0;
    let failed = 0;
    try {
      const sheetsArr = filteredSheets as any[];
      const referenceCandidates = activeSheets
        .filter((s: any) =>
          s.sole_material === soleName &&
          (s.sole_consumption > 0 || s.sole_process || s.sole_group_id)
        )
        .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());

      if (referenceCandidates.length === 0) {
        toast.error(`Nenhuma ficha de referência encontrada para o solado "${soleName}"`);
        setBulkSoleApplying(false);
        return;
      }

      const BATCH_SIZE = 5;
      for (let i = 0; i < sheetsArr.length; i += BATCH_SIZE) {
        const batch = sheetsArr.slice(i, i + BATCH_SIZE);
        await Promise.all(batch.map(async (target) => {
          const isInfantil = target.shoe_category === 'Infantil';
          const src =
            referenceCandidates.find((s: any) => (isInfantil ? s.shoe_category === 'Infantil' : s.shoe_category !== 'Infantil') && s.id !== target.id) ||
            referenceCandidates.find((s: any) => s.id !== target.id) ||
            referenceCandidates[0];
          if (!src) { skippedNoCandidate++; return; }
          const patch = buildBulkSolePatch(target, src, soleName, overwrite);
          if (Object.keys(patch).length === 0) { skippedNoChange++; return; }
          try {
            await updateSheet.mutateAsync({ id: target.id, data: patch });
            applied++;
          } catch (err) {
            console.error('Falha ao atualizar ficha', target.id, err);
            failed++;
          }
        }));
      }
      const parts = [`Solado "${soleName}" aplicado em ${applied} ${applied === 1 ? 'ficha' : 'fichas'}.`];
      if (skippedNoCandidate) parts.push(`${skippedNoCandidate} sem ficha de referência.`);
      if (skippedNoChange) parts.push(`${skippedNoChange} já sincronizadas.`);
      if (failed) parts.push(`${failed} falharam.`);
      if (applied > 0) toast.success(parts.join(' '));
      else toast.warning(parts.join(' '));
      setBulkSoleDialogOpen(false);
    } catch (e: any) {
      toast.error('Erro ao aplicar em massa: ' + (e?.message || e));
    } finally {
      setBulkSoleApplying(false);
    }
  };

  if (isLoading) {
    return <><div className="flex items-center justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div></>;
  }

  if (isError) {
    return (
      <>
        <div className="space-y-4 page-enter">
          <EditorialPageHeader
            sectionLabel="ENGENHARIA · FICHAS"
            title={isDraftCatalog ? 'Fichas em rascunho' : 'Fichas Técnicas'}
            description={
              isDraftCatalog
                ? 'Referências ainda não publicadas'
                : 'Catálogo publicado — materiais, consumos e custos'
            }
          />
          <EmptyState
            icon={AlertTriangle}
            title="Erro ao carregar fichas técnicas"
            description={error instanceof Error ? error.message : 'Tente recarregar a lista.'}
            action={
              <Button variant="outline" onClick={() => refetch()} className="gap-2">
                <RefreshCw className="h-4 w-4" />
                Tentar novamente
              </Button>
            }
          />
        </div>
      </>
    );
  }

  return (
    <>
      <div className="space-y-4 page-enter editorial-stagger">
        <NonFiniteDevWatcher />
        <EditorialPageHeader
          sectionLabel="ENGENHARIA · FICHAS"
          title={isDraftCatalog ? 'Fichas em rascunho' : 'Fichas Técnicas'}
          description={
            isDraftCatalog
              ? 'Referências ainda não publicadas — rascunho, em revisão e validadas'
              : 'Catálogo publicado — materiais, consumos e custos'
          }
          actions={
            <>
              <SheetsAuditButton onJumpToSheet={(id) => setExpandedId(id)} />
              {!isDraftCatalog && (
                <Button variant="outline" asChild className="gap-2">
                  <Link to={FICHAS_RASCUNHO_PATH}>
                    <FileText className="h-4 w-4" />
                    <span className="hidden sm:inline">Rascunhos</span>
                  </Link>
                </Button>
              )}
              {isDraftCatalog && (
                <Button variant="outline" asChild className="gap-2">
                  <Link to="/fichas-tecnicas">
                    <CheckCircle className="h-4 w-4" />
                    <span className="hidden sm:inline">Publicadas</span>
                  </Link>
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" className="gap-2" aria-label="Abrir ferramentas das fichas técnicas">
                    <Wrench className="h-4 w-4" />
                    <span className="hidden sm:inline">Ferramentas</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  <DropdownMenuItem asChild className="gap-2">
                    <Link to="/fichas-tecnicas/padroes">
                      <Palette className="h-4 w-4" /> Padrões por cor
                    </Link>
                  </DropdownMenuItem>
                  {!expandedId && (
                    <DropdownMenuItem
                      onSelect={handleBulkApplySoleSettings}
                      disabled={bulkSoleApplying || filteredSheets.length === 0}
                      className="gap-2"
                    >
                      {bulkSoleApplying ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
                      Aplicar solado em massa
                    </DropdownMenuItem>
                  )}
                  {perm.canCreate && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onSelect={() => { setCloneSourceId(''); setCloneNewName(''); setCloneSearchTerm(''); setCloneDialogOpen(true); }}
                        className="gap-2"
                      >
                        <ClipboardCopy className="h-4 w-4" /> Copiar ficha
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
              {perm.canCreate && (
                <Button onClick={() => setDialogOpen(true)} className="gap-2" aria-label="Criar nova ficha técnica" title="Nova ficha técnica">
                  <Plus className="h-4 w-4" />
                  <span className="hidden sm:inline">Nova Ficha</span>
                </Button>
              )}
            </>
          }
        />

         {!expandedId && (
           <QuickSheetSelector
             sheets={activeSheets}
             onSelect={(id) => setExpandedId(id)} 
           />
         )}
 
        {/* Bulk Apply Sole Dialog */}
        <Dialog open={bulkSoleDialogOpen} onOpenChange={setBulkSoleDialogOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Wand2 className="h-5 w-5 text-primary" />
                Aplicar Solado em Massa
              </DialogTitle>
              <DialogDescription>
                Aplicar em <span className="font-semibold text-foreground">{filteredSheets.length}</span> {filteredSheets.length === 1 ? 'ficha listada' : 'fichas listadas'}.
                Os dados (consumo, processo e grupo) serão copiados da ficha mais recente que utiliza o solado escolhido.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-2">
              <div className="space-y-2">
                <Label>Solado a aplicar</Label>
                <Select value={bulkSoleSelected} onValueChange={setBulkSoleSelected}>
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione um solado" />
                  </SelectTrigger>
                  <SelectContent>
                    {soleOptions.map(s => (
                      <SelectItem key={s.name} value={s.name} disabled={s.refs === 0}>
                        <span className="flex items-center justify-between gap-3 w-full">
                          <span>{s.name}</span>
                          <span className="text-xs text-muted-foreground">
                            {s.refs > 0 ? `${s.refs} ref. disponível` : 'sem referência'}
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Apenas solados com pelo menos uma ficha de referência (com consumo, processo ou grupo definidos) podem ser aplicados.
                </p>
              </div>

              <div className="flex items-start gap-2 p-3 rounded-md border bg-muted/30">
                <Checkbox
                  id="bulk-sole-overwrite"
                  checked={bulkSoleOverwrite}
                  onCheckedChange={(v) => setBulkSoleOverwrite(!!v)}
                />
                <div className="space-y-0.5">
                  <Label htmlFor="bulk-sole-overwrite" className="text-sm font-medium cursor-pointer">
                    Sobrescrever valores existentes
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Se desmarcado, apenas campos vazios serão preenchidos.
                  </p>
                </div>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setBulkSoleDialogOpen(false)} disabled={bulkSoleApplying}>
                Cancelar
              </Button>
              <Button onClick={runBulkApplySoleSettings} disabled={bulkSoleApplying || !bulkSoleSelected} className="gap-2">
                {bulkSoleApplying ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
                {bulkSoleApplying ? 'Aplicando...' : 'Aplicar'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Search & Filters — catálogo some durante a edição da ficha. */}
        {!expandedId && (
          <div className="flex flex-col gap-2 border-y border-border py-2 lg:flex-row lg:items-center">
            <SearchInput
              className="w-full lg:max-w-md lg:flex-1"
              value={searchTerm}
              onChange={setSearchTerm}
              placeholder="Buscar por nome, código, coleção, cor…"
              resultCount={filteredSheets.length}
              totalCount={activeSheets.length}
            />
            <div className="flex items-center gap-2 overflow-x-auto pb-1 lg:ml-auto lg:flex-wrap lg:overflow-visible lg:pb-0">
              {[
                { key: 'all', label: 'Todos' },
                { key: 'Feminino', label: 'Adulto' },
                { key: 'Infantil', label: 'Infantil' },
              ].map(f => (
                <Button
                  key={f.key}
                  variant={categoryFilter === f.key ? 'default' : 'outline'}
                  size="sm"
                  className="h-8 shrink-0 text-xs"
                  aria-pressed={categoryFilter === f.key}
                  onClick={() => setCategoryFilter(f.key)}
                >
                  {f.label}
                </Button>
              ))}
              <Select value={soleFilter} onValueChange={setSoleFilter}>
                <SelectTrigger className="h-8 w-[180px] shrink-0 text-xs">
                  <Footprints className="mr-1 h-3.5 w-3.5 opacity-70" />
                  <SelectValue placeholder="Filtrar por solado" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos os solados</SelectItem>
                  {soleOptions.map(s => (
                    <SelectItem key={s.name} value={s.name}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Badge variant="secondary" className="ml-1 shrink-0 font-mono text-xs" aria-live="polite">
                {filteredSheets.length} {filteredSheets.length === 1 ? 'ficha' : 'fichas'}
              </Badge>
              <div className="ml-1 flex shrink-0 items-center rounded-md border bg-background p-0.5" role="group" aria-label="Modo de visualização das fichas">
                <Button
                  type="button"
                  variant={catalogView === 'cards' ? 'secondary' : 'ghost'}
                  size="sm"
                  className="h-7 gap-1.5 px-2 text-xs"
                  aria-pressed={catalogView === 'cards'}
                  onClick={() => handleCatalogViewChange('cards')}
                >
                  <GridFour className="h-3.5 w-3.5" />
                  Pranchetas
                </Button>
                <Button
                  type="button"
                  variant={catalogView === 'list' ? 'secondary' : 'ghost'}
                  size="sm"
                  className="h-7 gap-1.5 px-2 text-xs"
                  aria-pressed={catalogView === 'list'}
                  onClick={() => handleCatalogViewChange('list')}
                >
                  <ListBullets className="h-3.5 w-3.5" />
                  Lista
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Empty State */}
        {!expandedId && filteredSheets.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="p-0">
              <EmptyState
                icon={FileText}
                title={
                  activeSheets.length === 0
                    ? (isDraftCatalog
                      ? 'Nenhuma ficha em rascunho'
                      : 'Nenhuma ficha técnica publicada')
                    : searchTerm.trim()
                      ? `Nenhum resultado para "${searchTerm}"`
                      : 'Nenhuma ficha encontrada'
                }
                description={
                  activeSheets.length === 0
                    ? (isDraftCatalog
                      ? 'Crie uma nova ficha ou copie uma publicada para começar a elaborar.'
                      : 'Publique uma referência em Fichas em rascunho para ela aparecer aqui.')
                    : 'Ajuste a busca ou os filtros de categoria.'
                }
                action={activeSheets.length > 0 ? <Button variant="link" onClick={() => { setCategoryFilter('all'); setSoleFilter('all'); setSearchTerm(''); }}>Limpar filtros</Button> : undefined}
              />
            </CardContent>
          </Card>
        ) : expandedId ? (
          <TechnicalSheetExpandedPanel
            sheetId={expandedId}
            onBack={() => setExpandedId(null)}
            materialVariantsBySheet={materialVariantsBySheet}
            auditBySheetId={auditBySheetId}
            auditLoaded={sheetsAuditQuery.isSuccess}
          />
        ) : (
          /* ── Catálogo · opção 05 (pranchetas) ou relação nominal ── */
          catalogView === 'cards' ? (
            <TechnicalSheetCardGrid
              sheets={filteredSheets}
              searchTerm={searchTerm}
              materialVariantsBySheet={materialVariantsBySheet}
              auditGapsBySheet={auditGapsBySheet}
              canDelete={perm.isAdmin}
              onOpenSheet={setExpandedId}
              onEditImage={setImageDialogSheet}
              onDeleteSheet={setDeleteSheetTarget}
              onPublishSheet={isDraftCatalog && perm.canEdit ? setPublishTarget : undefined}
              publishingSheetId={publishingId}
            />
          ) : (
            <div className="overflow-hidden border-2 border-foreground bg-card">
              <div className="flex items-center justify-between border-b border-foreground bg-muted/30 px-3 py-2">
                <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
                  Referências
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {filteredSheets.length}
                </span>
              </div>
              <div className="divide-y divide-border">
                {[...filteredSheets]
                  .sort((a, b) => {
                    if (searchTerm.trim()) {
                      const diff = scoreSearchMatchAny(searchTerm, b.name, b.code)
                        - scoreSearchMatchAny(searchTerm, a.name, a.code);
                      if (diff) return diff;
                    }
                    return String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR');
                  })
                  .map(sheet => {
                    const gaps = auditGapsBySheet.get(sheet.id) || [];
                    const gapLabels = gaps.map((gap) => gap.label).join(', ');
                    const hasCriticalGap = gaps.some((gap) => gap.severity === 'critical');
                    return (
                      <button
                        key={sheet.id}
                        type="button"
                        className={cn(
                          'flex min-h-10 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm font-semibold transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-4',
                          gaps.length > 0 && (hasCriticalGap ? 'bg-destructive/5' : 'bg-warning/5'),
                        )}
                        aria-label={`Abrir ficha técnica ${sheet.name}${gaps.length > 0 ? `. ${gaps.length} ${gaps.length === 1 ? 'pendência' : 'pendências'}: ${gapLabels}` : ''}`}
                        onClick={() => setExpandedId(sheet.id)}
                      >
                        <span className="min-w-0 truncate" title={sheet.name}><HighlightMatch text={sheet.name} term={searchTerm} /></span>
                        {gaps.length > 0 && (
                          <span className={cn(
                            'flex min-w-0 shrink items-center justify-end gap-2',
                            hasCriticalGap ? 'text-destructive' : 'text-warning',
                          )}>
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" weight="fill" />
                            <span className="shrink-0 text-xs">
                              {gaps.length} {gaps.length === 1 ? 'pendência' : 'pendências'}
                            </span>
                            <span className="hidden max-w-[360px] truncate text-xs font-normal text-muted-foreground md:inline" title={gapLabels}>
                              {gapLabels}
                            </span>
                          </span>
                        )}
                      </button>
                    );
                  })}
              </div>
            </div>
          )
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Nova Ficha Técnica</DialogTitle>
            <DialogDescription className="sr-only">
              Preencha os dados de identificação para criar uma nova ficha técnica.
            </DialogDescription>
          </DialogHeader>
          <QuickCreateForm onCreated={(id) => { setDialogOpen(false); openCreatedOrClonedSheet(id); }} onCancel={() => setDialogOpen(false)} />
        </DialogContent>
      </Dialog>

      {/* Clone / Copy sheet dialog */}
      <Dialog open={cloneDialogOpen} onOpenChange={setCloneDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ClipboardCopy className="h-5 w-5 text-primary" />
              Copiar Ficha Técnica
            </DialogTitle>
            <DialogDescription className="sr-only">
              Escolha a ficha de origem e o nome da nova ficha.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label className="text-xs font-bold text-muted-foreground uppercase">Ficha de Origem</Label>
              <SearchInput
                inputClassName="h-9"
                placeholder="Buscar por nome ou código…"
                value={cloneSearchTerm}
                onChange={setCloneSearchTerm}
                resultCount={cloneFilteredSheets.length}
                totalCount={cloneSourceSheets.length}
              />
              <div className="max-h-56 overflow-y-auto rounded-md border border-border divide-y divide-border/50">
                {cloneFilteredSheets.length === 0 && cloneSearchTerm.trim() && (
                  <div className="flex items-center justify-center gap-2 py-4">
                    <p className="text-xs text-muted-foreground">Nenhum resultado para "{cloneSearchTerm}"</p>
                    <Button variant="outline" size="sm" className="h-6 text-xs" onClick={() => setCloneSearchTerm('')}>
                      Limpar busca
                    </Button>
                  </div>
                )}
                {cloneFilteredSheets
                  .slice(0, 30)
                  .map((s: any) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        setCloneSourceId(s.id);
                        setCloneNewName(`Cópia de ${s.name || s.code || 'Ficha'}`);
                      }}
                      className={`w-full text-left px-3 py-2 text-sm flex items-center justify-between transition-colors ${
                        cloneSourceId === s.id
                          ? 'bg-primary/10 text-primary font-medium'
                          : 'hover:bg-muted/40'
                      }`}
                    >
                      <span className="truncate"><HighlightMatch text={s.name || '(sem nome)'} term={cloneSearchTerm} /></span>
                      <span className="text-xs text-muted-foreground shrink-0 ml-2 font-mono"><HighlightMatch text={s.code} term={cloneSearchTerm} /></span>
                    </button>
                  ))}
              </div>
            </div>

            {cloneSourceId && (
              <div className="space-y-2">
                <Label className="text-xs font-bold text-muted-foreground uppercase">Nome da Nova Ficha *</Label>
                <Input
                  className="h-9"
                  value={cloneNewName}
                  onChange={e => setCloneNewName(e.target.value)}
                  placeholder="Nome da nova referência..."
                  autoFocus
                />
                <p className="text-xs text-muted-foreground">
                  Serão copiados: identificação, materiais (BOM) e mapeamentos de cor de solado e palmilha. A embalagem é herdada do tipo de solado.
                </p>
              </div>
            )}

            <DialogFooter className="pt-2">
              <Button variant="outline" onClick={() => setCloneDialogOpen(false)}>Cancelar</Button>
              <Button
                disabled={!cloneSourceId || !cloneNewName.trim() || cloneSheet.isPending}
                onClick={async () => {
                  const newId = await cloneSheet.mutateAsync({ sourceId: cloneSourceId, newName: cloneNewName.trim() });
                  setCloneDialogOpen(false);
                  openCreatedOrClonedSheet(newId);
                }}
              >
                {cloneSheet.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Copy className="h-4 w-4 mr-2" />}
                Copiar Ficha
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!imageDialogSheet} onOpenChange={(open) => { if (!open) setImageDialogSheet(null); }}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Alterar Foto — {imageDialogSheet?.name}</DialogTitle>
            <DialogDescription className="sr-only">
              Envie ou substitua a foto desta ficha técnica.
            </DialogDescription>
          </DialogHeader>
          {imageDialogSheet && (
            <SheetImageEditor sheet={imageDialogSheet} onSaved={() => setImageDialogSheet(null)} updateSheet={updateSheet} />
          )}
        </DialogContent>
      </Dialog>

      <TechnicalSheetRetirementDialog
        open={!!deleteSheetTarget}
        sheet={deleteSheetTarget}
        onOpenChange={(open) => { if (!open) setDeleteSheetTarget(null); }}
      />

      <AlertDialog open={!!publishTarget} onOpenChange={(open) => { if (!open && !publishingId) setPublishTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Publicar {publishTarget?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              A referência passa a aparecer em Fichas Técnicas e fica disponível para Pedidos de Venda.
              Materiais ainda sem estoque na Precificação bloqueiam a publicação.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={!!publishingId}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={!!publishingId}
              onClick={(e) => {
                e.preventDefault();
                void handleConfirmPublish();
              }}
            >
              {publishingId ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              Publicar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function SheetImageEditor({ sheet, onSaved, updateSheet }: { sheet: any; onSaved: () => void; updateSheet: ReturnType<typeof useUpdateSheet> }) {
  const currentImage = sheet.images && Array.isArray(sheet.images) && sheet.images.length > 0 ? sheet.images[0] : null;
  const [previewUrl, setPreviewUrl] = useState<string | null>(currentImage);
  const [uploading, setUploading] = useState(false);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const ext = file.name.split('.').pop();
      const fileName = `${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
      const { error } = await supabase.storage.from('reference-images').upload(fileName, file);
      if (error) throw error;
      const { data: { publicUrl } } = supabase.storage.from('reference-images').getPublicUrl(fileName);
      setPreviewUrl(publicUrl);
    } catch (err: any) {
      toast.error(`Erro ao enviar imagem: ${err.message}`);
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async () => {
    if (!previewUrl) return;
    updateSheet.mutate({ id: sheet.id, data: { images: [previewUrl] } as any }, {
      onSuccess: () => { toast.success('Foto atualizada!'); onSaved(); },
    });
  };

  return (
    <div className="space-y-4">
      {previewUrl ? (
        <div className="relative w-full h-64 rounded-lg border overflow-hidden bg-muted">
          <ZoomableImage
            src={previewUrl}
            alt={sheet.name}
            fit="contain"
            buttonClassName="h-full w-full"
            className="h-full w-full object-contain"
          />
          <Button type="button" variant="destructive" size="icon" aria-label="Remover foto" className="absolute top-2 right-2 z-10 h-7 w-7"
            onClick={() => setPreviewUrl(null)}>
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      ) : (
        <label className="cursor-pointer w-full">
          <input type="file" accept="image/*" className="hidden" onChange={handleImageUpload} disabled={uploading} />
          <div className="w-full h-48 rounded-lg border-2 border-dashed border-muted-foreground/30 flex flex-col items-center justify-center gap-2 hover:border-primary/50 transition-colors">
            {uploading ? <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /> : (
              <>
                <ImagePlus className="h-10 w-10 text-muted-foreground/50" />
                <span className="text-sm text-muted-foreground">Clique para selecionar uma nova foto</span>
              </>
            )}
          </div>
        </label>
      )}
      {previewUrl && !uploading && (
        <label className="cursor-pointer">
          <input type="file" accept="image/*" className="hidden" onChange={handleImageUpload} disabled={uploading} />
          <div className="text-sm text-primary hover:underline text-center">Escolher outra imagem</div>
        </label>
      )}
      <div className="flex justify-end gap-3">
        <Button variant="outline" onClick={onSaved}>Cancelar</Button>
        <Button onClick={handleSave} disabled={!previewUrl || previewUrl === currentImage || updateSheet.isPending}>
          {updateSheet.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
          Salvar Foto
        </Button>
      </div>
    </div>
  );
}

function QuickCreateForm({ onCreated, onCancel }: { onCreated: (id: string) => void; onCancel: () => void }) {
  const addSheet = useAddSheet();
  const { data: shoeCategories = [] } = useShoeCategories();
  const shoeCategoryOptions = shoeCategories.length > 0 ? shoeCategories : SHOE_CATEGORIES;
  // Form reformulado em 2026-05: agora inclui campos essenciais (descrição,
  // coleção, preço-base, status da ficha) pra reduzir asymmetry com edit. Removido
  // 'gender' — campo morto sem uso em business logic. Layout em 2 seções
  // (Identidade + Especificações) com Cancelar visível no rodapé.
  const [form, setForm] = useState({
    name: '', brand: '', model: '', code: '', shoe_category: '',
    sizes: '33-41', status: 'Ativo',
    collection: '', description: '', sale_price: 0,
    images: [] as string[],
  });
  const [uploading, setUploading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  const nameMissing = touched && !form.name.trim();
  const categoryMissing = touched && !form.shoe_category;

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const ext = file.name.split('.').pop();
      const fileName = `${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
      const { error } = await supabase.storage.from('reference-images').upload(fileName, file);
      if (error) throw error;
      const { data: { publicUrl } } = supabase.storage.from('reference-images').getPublicUrl(fileName);
      setForm(f => ({ ...f, images: [publicUrl] }));
      setPreviewUrl(publicUrl);
      toast.success('Imagem enviada!');
    } catch (err: any) {
      toast.error(`Erro ao enviar imagem: ${err.message}`);
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!form.name.trim() || !form.shoe_category) {
      toast.error('Preencha Referência e Categoria.');
      return;
    }
    const result = await addSheet.mutateAsync(form);
    if (result?.sheet?.id) onCreated(result.sheet.id);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5 mt-2">
      {/* ── Seção 1: Identidade ──────────────────────────────── */}
      <div className="rounded-lg border border-border bg-card p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
          <Package className="h-3.5 w-3.5" /> Identidade
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* Foto (full width) */}
          <div className="md:col-span-2">
            <Label className="text-xs">Foto do Produto</Label>
            <div className="mt-1">
              {previewUrl ? (
                <div className="relative w-full h-36 rounded-lg border overflow-hidden bg-muted">
                  <ZoomableImage
                    src={previewUrl}
                    alt="Preview"
                    fit="contain"
                    buttonClassName="h-full w-full"
                    className="h-full w-full object-contain"
                  />
                  <Button type="button" variant="destructive" size="icon" aria-label="Remover foto" className="absolute top-2 right-2 z-10 h-6 w-6"
                    onClick={() => { setPreviewUrl(null); setForm(f => ({ ...f, images: [] })); }}>
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>
              ) : (
                <label className="cursor-pointer w-full">
                  <input type="file" accept="image/*" className="hidden" onChange={handleImageUpload} disabled={uploading} />
                  <div className="w-full h-28 rounded-lg border-2 border-dashed border-muted-foreground/30 flex flex-col items-center justify-center gap-1 hover:border-primary/50 transition-colors">
                    {uploading ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /> : (
                      <>
                        <Package className="h-6 w-6 text-muted-foreground/50" />
                        <span className="text-xs text-muted-foreground">Clique pra adicionar foto</span>
                      </>
                    )}
                  </div>
                </label>
              )}
            </div>
          </div>

          <div className="md:col-span-2">
            <Label htmlFor="qc-name" className="text-xs">Referência <RequiredMark /></Label>
            <Input
              id="qc-name"
              value={form.name}
              onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
              required
              className={cn("mt-1 h-9", nameMissing && "border-destructive")}
              placeholder="Ex.: DS20 / SP101"
              autoFocus
            />
          </div>

          <div>
            <Label htmlFor="qc-code" className="text-xs">Código interno / SKU <span className="text-muted-foreground normal-case font-normal">(opcional)</span></Label>
            <Input
              id="qc-code"
              value={form.code}
              onChange={e => setForm(f => ({ ...f, code: e.target.value }))}
              className="mt-1 h-9 font-mono"
              placeholder="Uso interno, se necessário"
            />
          </div>

          <div>
            <Label htmlFor="qc-category" className="text-xs">Categoria <RequiredMark /></Label>
            <Select value={form.shoe_category} onValueChange={v => setForm(f => ({ ...f, shoe_category: v, sizes: v === 'Infantil' ? '21-33' : '34-40' }))}>
              <SelectTrigger id="qc-category" className={cn("mt-1 h-9", categoryMissing && "border-destructive")}>
                <SelectValue placeholder="Selecione…" />
              </SelectTrigger>
              <SelectContent>{shoeCategoryOptions.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
            </Select>
          </div>

          <div>
            <Label htmlFor="qc-brand" className="text-xs">Marca</Label>
            <Input id="qc-brand" value={form.brand} onChange={e => setForm(f => ({ ...f, brand: e.target.value }))} className="mt-1 h-9" placeholder="Ex: Squad Shoes" />
          </div>
          <div>
            <Label htmlFor="qc-model" className="text-xs">Modelo</Label>
            <Input id="qc-model" value={form.model} onChange={e => setForm(f => ({ ...f, model: e.target.value }))} className="mt-1 h-9" placeholder="Ex: Air Max Style" />
          </div>

          <div className="md:col-span-2">
            <Label htmlFor="qc-description" className="text-xs">Descrição (opcional)</Label>
            <Input
              id="qc-description"
              value={form.description}
              onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
              className="mt-1 h-9"
              placeholder="Detalhes do modelo, especificações breves…"
            />
          </div>
        </div>
      </div>

      {/* ── Seção 2: Especificações ───────────────────────────── */}
      <div className="rounded-lg border border-border bg-card p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
          <Footprints className="h-3.5 w-3.5" /> Especificações
        </div>

        <div>
          <Label htmlFor="qc-collection" className="text-xs">Coleção (opcional)</Label>
          <Input id="qc-collection" value={form.collection} onChange={e => setForm(f => ({ ...f, collection: e.target.value }))} className="mt-1 h-9" placeholder="Ex: Verão 2026" />
        </div>

        <div>
          <Label htmlFor="qc-sale-price" className="text-xs">Preço-base comercial (R$/par)</Label>
          <NumberInput
            id="qc-sale-price"
            value={form.sale_price}
            onChange={v => setForm(f => ({ ...f, sale_price: v }))}
            className="mt-1 h-9"
            min={0}
            step="0.01"
            decimals={2}
            unit="R$"
            placeholder="0,00"
          />
          <p className={cn('mt-1 text-xs', form.sale_price > 0 ? 'text-muted-foreground' : 'text-warning')}>
            Tabela do cliente ou preço próprio da variante prevalecem. Se nenhuma das três fontes tiver preço, o valor positivo informado no item será aceito sem validação de piso comercial.
          </p>
        </div>

        <div>
          <Label className="text-xs mb-1.5 block">Grade de Numeração</Label>
          <div className="flex gap-2 mb-2 flex-wrap">
            <Button type="button" variant={form.sizes === '34-40' || form.sizes === '33-41' ? 'default' : 'outline'} size="sm" className="gap-1.5 h-8"
              onClick={() => setForm(f => ({ ...f, sizes: '34-40' }))}>
              <Footprints className="h-3.5 w-3.5" /> Adulto (34-40)
            </Button>
            <Button type="button" variant={form.sizes === '21-33' ? 'default' : 'outline'} size="sm" className="gap-1.5 h-8"
              onClick={() => setForm(f => ({ ...f, sizes: '21-33' }))}>
              <Footprints className="h-3.5 w-3.5" /> Infantil (21-33)
            </Button>
          </div>
          <div className="rounded-lg border overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/50">
                  <TableHead className="h-7 text-xs text-center px-1">BR</TableHead>
                  <TableHead className="h-7 text-xs text-center px-1">EU</TableHead>
                  <TableHead className="h-7 text-xs text-center px-1">US</TableHead>
                  <TableHead className="h-7 text-xs text-center px-1">UK</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  {getSizesForCategory(form.shoe_category).slice(0, 8).map(size => {
                    const mappings = getShoeSizeMappings(size);
                    return (
                      <TableCell key={size} className="p-0 border-r last:border-0">
                        <div className="grid grid-rows-4 text-xs font-mono">
                          <div className="px-2 py-0.5 border-b bg-primary/10 font-bold text-center">{mappings.br}</div>
                          <div className="px-2 py-0.5 border-b text-center">{mappings.eu}</div>
                          <div className="px-2 py-0.5 border-b text-center">{mappings.us}</div>
                          <div className="px-2 py-0.5 text-center">{mappings.uk}</div>
                        </div>
                      </TableCell>
                    );
                  })}
                </TableRow>
              </TableBody>
            </Table>
          </div>
        </div>
      </div>

      {/* ── Aviso de próximos passos + ações ──────────────────────── */}
      <div className="rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-muted-foreground flex items-start gap-2">
        <span className="font-bold text-primary mt-0.5">→</span>
        <span>Após criar, você poderá completar materiais, consumo por setor, custos e variantes de cor na tela de edição.</span>
      </div>

      <div className="flex justify-end gap-2 pt-1 border-t pt-3">
        <Button type="button" variant="outline" onClick={onCancel} disabled={addSheet.isPending}>
          Cancelar
        </Button>
        <Button type="submit" disabled={addSheet.isPending || uploading} className="gap-2">
          {addSheet.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
          Criar e abrir edição
        </Button>
      </div>
    </form>
  );
}

/* ===== Completeness Indicator ===== */
/* ===== DETAIL SHELL (catalog list stays lite; full row loads here) ===== */
function TechnicalSheetExpandedPanel({
  sheetId,
  onBack,
  materialVariantsBySheet,
  auditBySheetId,
  auditLoaded,
}: {
  sheetId: string;
  onBack: () => void;
  materialVariantsBySheet: Map<string, ReferenceMaterialVariant[]> | undefined;
  auditBySheetId: Map<string, TechnicalSheetAuditRow>;
  auditLoaded: boolean;
}) {
  const { data: sheet, isLoading, isError, error, refetch } = useTechnicalSheetDetail(sheetId);

  if (isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  if (isError) {
    return (
      <Card className="border-dashed">
        <CardContent className="flex flex-col items-center justify-center py-16 text-muted-foreground space-y-4">
          <div className="h-12 w-12 rounded-full bg-destructive/10 flex items-center justify-center">
            <AlertTriangle className="h-6 w-6 text-destructive" />
          </div>
          <div className="text-center">
            <p className="font-semibold text-foreground">Erro ao carregar a ficha</p>
            <p className="text-sm">
              {error instanceof Error
                ? error.message
                : 'Não foi possível carregar os dados desta referência.'}
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => refetch()} className="gap-2">
              <RefreshCw className="h-4 w-4" />
              Tentar novamente
            </Button>
            <Button variant="outline" onClick={onBack} className="gap-2">
              <ArrowLeft className="h-4 w-4" />
              Voltar para a Lista
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!sheet) {
    return (
      <Card className="border-dashed">
        <CardContent className="flex flex-col items-center justify-center py-16 text-muted-foreground space-y-4">
          <div className="h-12 w-12 rounded-full bg-muted flex items-center justify-center">
            <Package className="h-6 w-6 text-muted-foreground/50" />
          </div>
          <div className="text-center">
            <p className="font-semibold text-foreground">Ficha não encontrada</p>
            <p className="text-sm">Esta referência não existe mais ou foi removida.</p>
          </div>
          <Button variant="outline" onClick={onBack} className="gap-2">
            <ArrowLeft className="h-4 w-4" />
            Voltar para a Lista
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" /> Voltar à lista
        </Button>
        <Separator orientation="vertical" className="h-5" />
        <div className="flex items-center gap-2 min-w-0">
          {sheet.images && Array.isArray(sheet.images) && sheet.images.length > 0 ? (
            <ZoomableImage
              src={String(sheet.images[0])}
              alt={sheet.name}
              buttonClassName="h-8 w-8 rounded border shrink-0"
              className="rounded object-cover"
            />
          ) : (
            <div className="h-8 w-8 rounded bg-muted flex items-center justify-center border shrink-0">
              <Package className="h-4 w-4 text-muted-foreground/40" />
            </div>
          )}
          <div className="flex flex-col">
            <h3 className="font-bold text-lg truncate leading-tight">{sheet.name}</h3>
            <div className="flex items-center gap-2 text-xs text-muted-foreground uppercase font-bold flex-wrap">
              <span>{sheet.upper_material || 'Material s/ def.'}</span>
              <ChevronRight className="h-2.5 w-2.5" />
              <span className="text-primary truncate max-w-[150px]">
                {/* reference_color_variants não vem no select('*') do detail. */}
                Sem cores
              </span>
              <ChevronRight className="h-2.5 w-2.5" />
              <SensitiveValue field="ref.preco_venda"><span className="bg-primary/10 text-primary px-1 rounded">{globalFormatCurrency(sheet.sale_price || 0)}</span></SensitiveValue>
            </div>
          </div>
          {(materialVariantsBySheet?.get(sheet.id)?.length ?? 0) > 0 && (
            <Badge
              variant="secondary"
              className="px-2 py-0 h-5 text-xs bg-warning/10 text-warning border-warning/30 gap-1 shrink-0"
              title={materialVariantsBySheet!.get(sheet.id)!.map((v) => v.material_name).join(', ')}
            >
              <Package className="h-3 w-3" /> {materialVariantsBySheet!.get(sheet.id)!.length} Materiais
            </Badge>
          )}
          {sheet.shoe_category && <Badge variant="outline" className="text-xs shrink-0">{sheet.shoe_category}</Badge>}
        </div>
      </div>

      <AppErrorBoundary key={sheet.id} fallbackTitle="Não foi possível abrir esta Ficha Técnica">
        <SheetCompleteness
          sheet={sheet}
          audit={auditBySheetId.get(sheet.id)}
          auditLoaded={auditLoaded}
        />
        <VariantOverviewHeader sheet={sheet} />
        <Card>
          <CardContent className="p-4 sm:p-6">
            <SheetDetail sheet={sheet} onSaveSuccess={onBack} />
          </CardContent>
        </Card>
      </AppErrorBoundary>
    </div>
  );
}

function SheetCompleteness({
  sheet,
  audit,
  auditLoaded,
}: {
  sheet: TechnicalSheetReadinessInput;
  audit?: TechnicalSheetAuditSignals | null;
  auditLoaded: boolean;
}) {
  const stageIcons = { identity: Tag, engineering: Wrench, stock: Package, production: Factory, release: Check };
  const checks = evaluateTechnicalSheetReadiness(
    sheet,
    auditLoaded ? (audit || {}) : undefined,
  ).map((stage) => ({
    label: stage.label,
    ok: stage.ready,
    icon: stageIcons[stage.key],
  }));
  const completed = checks.filter(c => c.ok).length;
  const pct = Math.round((completed / checks.length) * 100);

  return (
    <div className="rounded-lg border bg-card p-3">
      <div className="flex items-center gap-3 mb-2">
        <div className="flex items-center gap-2 flex-1">
          <span className="text-xs font-semibold text-muted-foreground">Prontidão industrial</span>
          <Badge variant={pct === 100 ? 'default' : pct >= 60 ? 'secondary' : 'destructive'} className="text-xs font-mono">
            {pct}%
          </Badge>
        </div>
        <span className="text-xs text-muted-foreground">{completed}/{checks.length} itens</span>
      </div>
      <div className="w-full h-2 rounded-full bg-muted overflow-hidden mb-3">
        <div
          className={cn(
            'h-full rounded-full transition-all duration-500',
            pct === 100 ? 'bg-success' : pct >= 60 ? 'bg-primary' : 'bg-warning'
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {checks.map(c => {
          const Icon = c.icon;
          return (
            <div
              key={c.label}
              className={cn(
                'flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium border transition-colors',
                c.ok
                  ? 'bg-success/10 text-success border-success/30'
                  : 'bg-muted/50 text-muted-foreground border-border'
              )}
            >
              {c.ok ? <Check className="h-3 w-3" /> : <Icon className="h-3 w-3 opacity-50" />}
              {c.label}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ===== SHEET DETAIL (all tabs) ===== */
function SheetDetail({ sheet, onSaveSuccess }: { sheet: any; onSaveSuccess: () => void }) {
  // A aba mora na URL (contrato do lote L6a). As abas acompanham a sequência
  // operacional: cadastro → materiais/consumo → produção → precificação →
  // complementos e documentação. Quem estava em Custos
  // ou Variantes e dava F5 voltava pra Identificação e perdia o lugar.
  const { value: abaAtiva, setValue: setAbaAtiva } = useUrlTabState({
    values: ['id', 'engineering', 'range-aviamento', 'production', 'costs', 'variants', 'media', 'ficha-corte', 'terceirizados'] as const,
    defaultValue: 'id',
  });
  // Trava de tira/componente sem consumo, OC ou OS (mesma regra do banco).
  const [viability, setViability] = useState<ViabilityVerdict | null>(null);
  const [viabilityFix, setViabilityFix] = useState<{ issue: StrapViabilityIssue; related: StrapViabilityIssue[] } | null>(null);
  const tabGuidance: Record<string, { eyebrow: string; title: string; description: string }> = {
    id: {
      eyebrow: 'ETAPA 1 · CADASTRO',
      title: 'Defina a identidade e a estrutura do modelo',
      description: 'Nome, categoria, grade, solado e informações comerciais que identificam a referência.',
    },
    engineering: {
      eyebrow: 'ETAPA 2 · ENGENHARIA',
      title: 'Monte os materiais e o consumo por par',
      description: 'Cadastre o BOM, confira unidades e consumos antes de liberar o modelo para a produção.',
    },
    production: {
      eyebrow: 'ETAPA 3 · PRODUÇÃO',
      title: 'Defina a rota, tempos e capacidade',
      description: 'Organize os setores, operações, lead time e capacidade necessários para fabricar esta referência.',
    },
    costs: {
      eyebrow: 'ETAPA 4 · PRECIFICAÇÃO',
      title: 'Revise custo, margem e preço de venda',
      description: 'Use o custo consolidado de material, mão de obra e overhead para orientar a precificação.',
    },
    variants: {
      eyebrow: 'COMPLEMENTO · MATERIAIS',
      title: 'Cadastre alternativas de material',
      description: 'As cores continuam no pedido de venda; aqui ficam as opções de material que alteram a composição.',
    },
    'range-aviamento': {
      eyebrow: 'COMPLEMENTO · AVIAMENTO',
      title: 'Configure os ranges das tiras e aviamentos',
      description: 'Disponível apenas para modelos com tiras e usado para manter o corte e a separação consistentes.',
    },
    'ficha-corte': {
      eyebrow: 'SAÍDA · CHÃO DE FÁBRICA',
      title: 'Confira a ficha antes de imprimir',
      description: 'Esta é a versão operacional que acompanha o trabalho no setor de corte.',
    },
    media: {
      eyebrow: 'DOCUMENTAÇÃO',
      title: 'Mantenha fotos, versões e especificações técnicas',
      description: 'Registre evidências do modelo e acompanhe as alterações que orientam a produção.',
    },
    terceirizados: {
      eyebrow: 'COMPLEMENTO · ATELIÊ',
      title: 'Decida o que esta referência faz fora da fábrica',
      description: 'Marque os setores que vão para o prestador. O corte sai em lote por cor antes da OP.',
    },
  };
  const activeTabGuidance = tabGuidance[abaAtiva] ?? tabGuidance.id;
  const queryClient = useQueryClient();
  const updateSheet = useUpdateSheet();
  const { data: sheetAudit, isSuccess: sheetAuditLoaded } = useQuery({
    queryKey: ['technical_sheet_audit', sheet.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('v_technical_sheets_audit')
        .select('*')
        .eq('id', sheet.id)
        .maybeSingle();
      if (error) throw error;
      return data as unknown as TechnicalSheetAuditSignals | null;
    },
    staleTime: 60_000,
  });
  // Mesma queryKey do componente pai — React Query dedupa, não é request extra.
  // Serve pra só mostrar as travas de "segue o material da variante" quando a
  // ficha realmente tem variante cadastrada.
  const { data: materialVariantsBySheet } = useAllActiveReferenceMaterialVariants();
  const { data: shoeCategories = [] } = useShoeCategories();
  const shoeCategoryOptions = shoeCategories.length > 0 ? shoeCategories : SHOE_CATEGORIES;
  const { data: products = [] } = useProducts();
  const strapCatalogQuery = useArtisanalStrapCatalog(false);
  const strapCatalog = strapCatalogQuery.data;
  const { data: sheetMaterials = [] } = useSheetMaterials(sheet.id);
  const { data: soleColorMappings = [] } = useSoleColorMappings(sheet.id);
  // soleSizeKeys deve refletir a grade do solado com conjugações aplicadas
  // (ex: solado com 23/24 conjugado mostra "23/24" em vez de "23" e "24"
  // separados). Usado em todas as tabelas por numeração: cabedal, forro,
  // palmilha, fachete, tiras. Vazia até o solado ser selecionado.
  const upsertSoleColor = useUpsertSoleColorMapping();
   const { data: palmilhaColorMappings = [] } = usePalmilhaColorMappings(sheet.id);
   const upsertPalmilhaColor = useUpsertPalmilhaColorMapping();
   const { data: liningColorMappings = [] } = useLiningColorMappings(sheet.id);
   const upsertLiningColor = useUpsertLiningColorMapping();
    const [isSoleFachetado, setIsSoleFachetado] = useState(false);
 
  const { data: componentSheets = [] } = useComponentSheets();
  const { data: allSheets = [] } = useTechnicalSheetsCatalog();
  const activeAllSheets = useMemo(
    () => allSheets.filter((candidate) => !(
      candidate as typeof candidate & { retired_at?: string | null }
    ).retired_at),
    [allSheets],
  );
  const { data: groups = [] } = useQuery({
    queryKey: ['product_groups_for_straps'],
    queryFn: async () => {
      // consumption_unit ADICIONADO em 2026-05-31: sem ele, getUnitForGroupName
      // caía no fallback dimensions_unit (geralmente 'mm'), exibindo MM em
      // grupos cuja UoM canónica de BOM é 'm' (ex: ELÁSTICO SARJA).
      // is_artisanal_strap / strap_origin existem no banco e não no types.ts
      // gerado — o select tipado recusa a coluna. O cast fica só nesta leitura.
      const { data, error } = await supabase.from('product_groups').select('id, name, parent_group_id, consumption_unit, dimensions_length, dimensions_width, dimensions_unit').order('name');
      if (error) {
        console.error('[TechnicalSheets] Falha ao carregar product_groups:', error);
        return [];
      }
      // Colunas fora do types.ts gerado. Falha aqui não pode zerar a lista.
      const flags = await (supabase as unknown as {
        from: (table: string) => {
          select: (columns: string) => Promise<{
            data: Array<{
              id: string;
              is_artisanal_strap: boolean | null;
              strap_origin: 'comprar_pronto' | 'fabrica' | 'prestador' | null;
            }> | null;
            error: { message?: string } | null;
          }>;
        };
      }).from('product_groups').select('id, is_artisanal_strap, strap_origin');
      const byId = new Map((flags.error ? [] : flags.data ?? []).map((row) => [row.id, row]));
      return (data ?? []).map((row) => ({
        ...row,
        is_artisanal_strap: byId.get(row.id)?.is_artisanal_strap ?? null,
        strap_origin: byId.get(row.id)?.strap_origin ?? null,
      }));
    },
  });
  const { data: strapPeelLayers = [] } = useQuery({
    queryKey: ['product_group_layers', 'strap-peel'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('product_group_layers')
        .select('composite_group_id, component_group_id, is_color_source');
      if (error) {
        console.error('[TechnicalSheets] Falha ao carregar product_group_layers:', error);
        return [];
      }
      return data ?? [];
    },
  });
  const [form, setForm] = useState<SheetFormData>(() => {
    const f = { ...emptySheetForm };
    Object.keys(f).forEach(key => {
      if (sheet[key] !== undefined && sheet[key] !== null) {
        (f as any)[key] = sheet[key];
      }
    });
    // Hidrata campos extras que existem no DB mas não no emptySheetForm
    // (ex.: fachete_consumption, fachete_consumption_per_size). Sem isso, ao
    // abrir uma ficha existente os valores desses campos sumiam do form e
    // qualquer save os zerava. (fachete_material foi promovido pra
    // SheetFormData/emptySheetForm em 2026-06-10 — hidrata no loop acima.)
    const EXTRA_DB_FIELDS = [
      'fachete_consumption', 'fachete_consumption_per_size',
      'lead_time_corte_dias', 'lead_time_costura_dias', 'lead_time_silk_dias',
      'lead_time_colagem_dias', 'lead_time_montagem_dias',
      'lead_time_acabamento_dias', 'lead_time_expedicao_dias',
      'lead_time_buffer_material_dias',
      'cutting_capacity_per_day', 'sewing_capacity_per_day',
      'silk_capacity_per_day', 'gluing_capacity_per_day',
      'assembly_capacity_per_day', 'soling_capacity_per_day',
      'expedition_capacity_per_day', 'finishing_capacity_per_day',
      'costura_capacity_per_day', 'costura_cabedal_capacity_per_day',
      'costura_palmilha_capacity_per_day',
      // production_sectors NÃO entra no form: tem caminho de escrita próprio
      // (ProductionSectorsTab → updateSheet direto). Hidratado aqui, o saveAll
      // reenviava o valor STALE (re-sync bloqueado com dirty=true) por cima do
      // que o painel acabou de salvar — setor removido "ressuscitava" e a
      // ficha dele voltava a sair na impressão.
      'shoe_category_id', 'primary_sole_id', 'upper_material_group_id',
      'dublagem_glue_id',
      'assembly_time_minutes', 'process_difficulty',
    ];
    for (const key of EXTRA_DB_FIELDS) {
      if (sheet[key] !== undefined && sheet[key] !== null) {
        (f as any)[key] = sheet[key];
      }
    }
    f.strap_colors = ensureTechnicalStrapLineIds(f.strap_colors);
    return f;
  });
  // Baseline isolado do formulário para que o save geral mande somente as
  // colunas realmente alteradas. Não comparar direto com `sheet`: o form
  // hidrata defaults e normaliza identidades legadas de tiras ao abrir.
  const persistedFormRef = React.useRef<SheetFormData>(cloneTechnicalSheetSnapshot(form));
  const strapMaterialCandidatesQuery = useStrapBaseGroupCandidates(!!form.has_straps);
  const hasReferenceBaseStrapLine = useMemo(
    () => (form.strap_colors || []).some(line => strapIdentityBasis(line) === 'reference_base'),
    [form.strap_colors],
  );
  const strapsFollowLining = !!form.has_straps
    && !normalizeGroupName(form.upper_material)
    && !form.upper_material_group_id
    && !form.upper_material_product_id;
  const possibleReferenceNapaGroups = useMemo(() => {
    const liningGroupId = products.find(product => product.id === form.lining_material_product_id)?.group_id
      || groups.find(group => normalizeGroupName(group.name) === normalizeGroupName(form.lining_material))?.id
      || null;
    return referenceStrapBaseGroups({
      sheet: {
        id: sheet.id,
        has_straps: form.has_straps,
        upper_material: form.upper_material,
        upper_material_group_id: form.upper_material_group_id,
        upper_material_product_id: form.upper_material_product_id,
        lining_material: form.lining_material,
        lining_material_product_id: form.lining_material_product_id,
        variant_drives_lining: form.variant_drives_lining,
        // O trigger persiste exatamente este UUID no save. Antecipá-lo aqui
        // faz a aba Range mostrar imediatamente a mesma identidade operacional.
        // Antecipa a Forração, mas NÃO apaga a base já persistida se o UUID da
        // forração ainda não resolveu (grupos carregando / nome legado).
        strap_base_group_id: strapsFollowLining && hasReferenceBaseStrapLine
          ? (liningGroupId || sheet.strap_base_group_id || null)
          : sheet.strap_base_group_id || null,
      },
      groups,
      products,
      variants: materialVariantsBySheet?.get(sheet.id) || [],
      layers: strapPeelLayers,
    });
  }, [
    sheet,
    strapsFollowLining,
    form.has_straps,
    hasReferenceBaseStrapLine,
    form.upper_material,
    form.upper_material_group_id,
    form.upper_material_product_id,
    form.lining_material,
    form.lining_material_product_id,
    form.variant_drives_lining,
    groups,
    products,
    materialVariantsBySheet,
    strapPeelLayers,
  ]);
  const [dirty, setDirty] = useState(false);
  const localDraft = useTechnicalSheetLocalDraft({
    sheetId: sheet.id,
    updatedAt: sheet.updated_at,
    form,
    dirty,
  });

  // Quando o sheet prop muda (após re-fetch pós-save), sincroniza form pra
  // refletir os dados frescos do banco — antes o useState init só rodava
  // 1x e ignorava mudanças subsequentes, deixando a UI defasada.
  React.useEffect(() => {
    if (dirty) return; // não sobrescreve mudanças não-salvas do usuário
    const f = { ...emptySheetForm };
    Object.keys(f).forEach(key => {
      if (sheet[key] !== undefined && sheet[key] !== null) {
        (f as any)[key] = sheet[key];
      }
    });
    const EXTRA = [
      'fachete_consumption','fachete_consumption_per_size',
      'lead_time_corte_dias','lead_time_costura_dias','lead_time_silk_dias',
      'lead_time_colagem_dias','lead_time_montagem_dias',
      'lead_time_acabamento_dias','lead_time_expedicao_dias',
      'lead_time_buffer_material_dias','cutting_capacity_per_day',
      'sewing_capacity_per_day','silk_capacity_per_day','gluing_capacity_per_day',
      'assembly_capacity_per_day','soling_capacity_per_day',
      'expedition_capacity_per_day','finishing_capacity_per_day',
      // production_sectors fora do form — vide comentário do init acima.
      'costura_capacity_per_day','costura_cabedal_capacity_per_day',
      'costura_palmilha_capacity_per_day','shoe_category_id',
      'primary_sole_id','upper_material_group_id','assembly_time_minutes','process_difficulty',
    ];
    for (const key of EXTRA) {
      if (sheet[key] !== undefined && sheet[key] !== null) {
        (f as any)[key] = sheet[key];
      }
    }
    f.strap_colors = ensureTechnicalStrapLineIds(f.strap_colors);
    persistedFormRef.current = cloneTechnicalSheetSnapshot(f);
    setForm(f);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet.id, sheet.updated_at]);

  // Catálogo vivo pra COMPONENTES: nome, unidade e grupo — o JSONB é snapshot.
  const directComponentLiveProducts = useMemo((): LiveProductLabelLike[] => {
    return (products || []).map((p) => {
      const embedName = (p as { product_groups?: { name?: string | null } | null })
        .product_groups?.name;
      return {
        id: p.id,
        name: p.name,
        unit: p.unit,
        group_id: p.group_id,
        groupName:
          embedName
          || (groups || []).find((g) => g.id === p.group_id)?.name
          || null,
      };
    });
  }, [products, groups]);

  // Auto-heal ao abrir/editar: unit/nome/grupo defasados alinhados ao estoque.
  // Não marca dirty — o próximo Salvar (também chama refresh) persiste.
  React.useEffect(() => {
    if (!directComponentLiveProducts.length) return;
    setForm((current) => {
      const next = refreshDirectComponentLabels(
        (current.direct_components || []) as DirectComponentLabelLike[],
        directComponentLiveProducts,
      );
      if (next === current.direct_components) return current;
      return { ...current, direct_components: next };
    });
  }, [directComponentLiveProducts, sheet.id, sheet.updated_at]);

  // Grade de tamanhos do solado com conjugações aplicadas (ex: 23/24 vira
  // 1 entrada em vez de 23 + 24). Bug visto em 19/05/2026: tabela "Consumo
  // por Numeração" só listava individuais, então consumo dos conjugados
  // ficava sempre 0 e BOM custo saía errado.
  const soleSizeKeysNumeric = useMemo(
    () => parseSizesFromRange(form.sizes, form.shoe_category),
    [form.sizes, form.shoe_category],
  );
  const soleSizeKeys = useDisplaySizeKeys({
    sizes: soleSizeKeysNumeric,
    soleGroupId: form.sole_group_id,
  });

  // Set de campos recentemente importados/auto-preenchidos. Cada entrada
  // some sozinha após 2s. Usado pra aplicar flash verde nas linhas/inputs
  // que receberam valor de "Puxar do Solado" ou autoFillFromSoleSpecs.
  const [flashFields, setFlashFields] = useState<Set<string>>(new Set());
  const flashField = (key: string) => {
    setFlashFields(prev => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
    setTimeout(() => {
      setFlashFields(prev => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }, 2_000);
  };

    const updateField = (key: keyof SheetFormData, value: any) => {
      setForm(f => ({ ...f, [key]: value }));
      setDirty(true);
    };

    type UpperMaterialIdentity = SheetFormData & { upper_material_group_id?: string | null };
    const storedUpperMaterialGroupId = ((form as UpperMaterialIdentity).upper_material_group_id || null) as string | null;
    // UUID vence o texto legado. O fallback pelo nome mantém fichas anteriores à
    // coluna upper_material_group_id editáveis e permite gravar o vínculo no
    // próximo save sem exigir migração manual de cada ficha.
    const upperMaterialGroup = (groups || []).find((group) => group.id === storedUpperMaterialGroupId)
      || (groups || []).find((group) => normalizeGroupName(group.name) === normalizeGroupName(form.upper_material));

    const applyUpperMaterialGroup = (groupName: string, groupId?: string | null) => {
      const selectedGroup = (groupId
        ? (groups || []).find((group) => group.id === groupId)
        : null)
        || (groups || []).find((group) => normalizeGroupName(group.name) === normalizeGroupName(groupName));
      const nextGroupId = selectedGroup?.id || groupId || null;
      const nextGroupName = selectedGroup?.name || groupName;
      const previousGroupId = upperMaterialGroup?.id || storedUpperMaterialGroupId;

      setForm(current => {
        const currentUpperGroupId = ((current as UpperMaterialIdentity).upper_material_group_id || null) as string | null;
        const predominantTracksUpper = !current.cor_predominante_id
          || current.cor_predominante_id === previousGroupId
          || current.cor_predominante_id === currentUpperGroupId;
        // Preencher o UUID ausente de uma ficha legada não é troca de grupo e
        // não deve apagar um SKU pinado que continua pertencendo ao mesmo nome.
        const changedGroup = normalizeGroupName(current.upper_material) !== normalizeGroupName(nextGroupName)
          || (!!currentUpperGroupId && !!nextGroupId && currentUpperGroupId !== nextGroupId);

        return {
          ...current,
          upper_material: nextGroupName,
          upper_material_group_id: nextGroupId,
          // Não sobrescreve um grupo de cor escolhido manualmente nas
          // harmonizações. Se ele ainda acompanhava o Cabedal, mantém a sincronia.
          cor_predominante_id: predominantTracksUpper ? nextGroupId : current.cor_predominante_id,
          upper_material_product_id: changedGroup ? null : current.upper_material_product_id,
        };
      });
      setDirty(true);
    };

    const clearUpperMaterial = () => {
      const previousGroupId = upperMaterialGroup?.id || storedUpperMaterialGroupId;
      setForm(current => ({
        ...current,
        upper_material: '',
        upper_material_group_id: null,
        upper_material_product_id: null,
        upper_consumption: 0,
        upper_consumption_per_size: {},
        // Um override manual de cor predominante continua intacto.
        cor_predominante_id: previousGroupId && current.cor_predominante_id === previousGroupId
          ? null
          : current.cor_predominante_id,
      }));
      setDirty(true);
    };

    const selectedSoleProduct = useMemo(() => products.find((product) =>
      product.id === form.primary_sole_id,
    ) || products.find((product) =>
      product.group_id === form.sole_group_id
      && getSoleModelName(product.name, product.color) === form.sole_material,
    ), [products, form.primary_sole_id, form.sole_group_id, form.sole_material]);
    const facheteMaterialGroup = useMemo(() => groups.find((group) =>
      group.id === selectedSoleProduct?.fachete_material_group_id,
    ), [groups, selectedSoleProduct?.fachete_material_group_id]);

    React.useEffect(() => {
      setIsSoleFachetado(Boolean(selectedSoleProduct?.is_fachetado));
    }, [selectedSoleProduct?.id, selectedSoleProduct?.is_fachetado]);

  /** Auto-fill consumption from last sheet that used the same group, filtered by adult/infantil */
  const autoFillConsumption = (groupName: string, materialField: 'upper_material' | 'lining_material' | 'insole_material') => {
    const consumptionField = materialField === 'upper_material' ? 'upper_consumption'
      : materialField === 'lining_material' ? 'lining_consumption' : 'insole_consumption';

    const isInfantil = form.shoe_category === 'Infantil';
    const candidates = activeAllSheets
      .filter((s: any) =>
        s.id !== sheet.id &&
        s[materialField] === groupName &&
        s[consumptionField] > 0 &&
        (isInfantil ? s.shoe_category === 'Infantil' : s.shoe_category !== 'Infantil')
      )
      .sort((a: any, b: any) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());

    if (candidates.length > 0) {
      const lastConsumption = candidates[0][consumptionField];
      if (lastConsumption > 0) {
        updateField(consumptionField, lastConsumption);
        // A unidade sai do mesmo resolvedor da grade — dizer "dm²/par" fixo aqui
        // mentia para material linear direto (elástico/tira vendido a metro).
        const autoUnit = resolveConsumptionUnit(groupName, groups, products, componentSheets).unit;
        toast.info(`Consumo preenchido automaticamente: ${safeToFixed(lastConsumption, 4)} ${autoUnit}/par (baseado em "${candidates[0].name}")`);

        // lining_accessories NÃO é mais copiado de fichas antigas (2026-07-11):
        // é mecanismo legado de forração alternativa (pick-one) mantido só nas
        // fichas que já o têm — propagá-lo pra fichas novas criava alternativas
        // invisíveis (a UI de edição foi removida). Vários materiais = variações.
        if (materialField === 'upper_material' && Array.isArray(candidates[0].components_accessories) && (candidates[0].components_accessories as any[]).length > 0) {
          updateField('components_accessories', candidates[0].components_accessories);
        }
      }
    }
  };

  /** Auto-fill sole specs from last sheet that used the same sole_material, filtered by adult/infantil */
  const autoFillSole = async (soleName: string) => {
    const isInfantil = form.shoe_category === 'Infantil';
    const candidates = activeAllSheets
      .filter((s: any) =>
        s.id !== sheet.id &&
        s.sole_material === soleName &&
        (isInfantil ? s.shoe_category === 'Infantil' : s.shoe_category !== 'Infantil')
      )
      .sort((a: any, b: any) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());

    if (candidates.length > 0) {
      const src = candidates[0];
      const filled: string[] = [];
      // A ficha antiga pode ter herdado o legado "2 unidades por par". O
      // estoque, a compra e a baixa trabalham com pares completos, portanto o
      // consumo do solado é sempre 1 par/par.
      updateField('sole_consumption', 1);
      filled.push('consumo: 1 par/par');
      if (src.sole_process) {
        updateField('sole_process', src.sole_process);
        filled.push(`processo: ${src.sole_process}`);
      }
      if (src.sole_group_id) {
        updateField('sole_group_id', src.sole_group_id);
      }
      if (filled.length > 0) {
        toast.info(`Configurações de solado aplicadas: ${filled.join(', ')}`);
      }
    }
  };

  const autoFillFromSoleSpecs = async (soleProductId: string) => {
    if (!soleProductId) return;
    try {
      // Quantidade por numeração de placa / forração da palmilha é padrão do
      // SOLADO (Consumo Padrão → sole_group_standard_items → mirror em
      // sole_technical_specs). A ficha só escolhe o GRUPO do material.
      // ⚠ NÃO gravar *_per_size na ficha: mergePerSizeConsumption deixa a ficha
      // por cima do solado e "Puxar do Solado" congelava o mapa — editar o
      // Consumo Padrão depois não mudava o modal/débito.
      // Forro do CABEDAL: escalar opcional na ficha; mapa por número também é do
      // solado (papel forro_cabedal) quando sole_drives_consumption.
      const { data: specs } = await supabase
        .from('sole_technical_specs')
        .select('size, insole_consumption_dm2, insole_lining_consumption_dm2')
        .eq('sole_id', soleProductId);

      const hasDirectSpecs = specs && specs.some(s => s.insole_consumption_dm2 !== null || (s as any).insole_lining_consumption_dm2 !== null);

      if (hasDirectSpecs) {
        const insoleVals: number[] = [];
        const insoleLiningVals: number[] = [];
        specs!.forEach(s => {
          if (s.insole_consumption_dm2 !== null) insoleVals.push(Number(s.insole_consumption_dm2));
          const il = (s as any).insole_lining_consumption_dm2;
          if (il !== null && il !== undefined) insoleLiningVals.push(Number(il));
        });
        if (insoleVals.length > 0) {
          updateField('insole_consumption', Number((insoleVals.reduce((a, b) => a + b, 0) / insoleVals.length).toFixed(4)));
          updateField('insole_consumption_per_size', {});
          flashField('insole_consumption');
        }
        if (insoleLiningVals.length > 0) {
          updateField('insole_lining_consumption', Number((insoleLiningVals.reduce((a, b) => a + b, 0) / insoleLiningVals.length).toFixed(4)));
          updateField('insole_lining_consumption_per_size', {});
          flashField('insole_lining_consumption');
        }
        toast.success('Escalars sincronizados. O mapa por numeração continua no Hub → Solados → Consumo Padrão.');
        return;
      }

      // 2. Fallback: pull from component_sheets.yield_per_sole for the lining/insole groups
      const liningGroupName = form.lining_material;
      const insoleGroupName = form.insole_material;
      const groupNames = [liningGroupName, insoleGroupName].filter(Boolean);

      if (groupNames.length === 0) {
        toast.info("Selecione os grupos de Forração e/ou Palmilha primeiro.");
        return;
      }

      // Find group IDs
      const matchedGroups = (groups || []).filter((g: any) => groupNames.includes(g.name));
      if (matchedGroups.length === 0) {
        toast.info("Nenhum grupo de material encontrado para puxar consumos.");
        return;
      }

      const groupIds = matchedGroups.map((g: any) => g.id);
      const { data: csData } = await supabase
        .from('component_sheets')
        .select('product_id, yield_per_sole, products!inner(group_id)')
        .in('group_id', groupIds);

      if (!csData || csData.length === 0) {
        toast.info("Nenhuma ficha de componentes encontrada. Configure o consumo por solado na edição do grupo em Estoque.");
        return;
      }

      let liningApplied = false;
      let insoleApplied = false;

      // For each group, find the yield_per_sole entry for this soleProductId
      for (const cs of csData) {
        const yps = cs.yield_per_sole as Record<string, Record<string, number>> | null;
        if (!yps || !yps[soleProductId]) continue;

        const sizeMap = yps[soleProductId];
        const vals = Object.values(sizeMap).filter(v => Number(v) > 0);
        if (vals.length === 0) continue;

        const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
        const productGroupId = (cs as any).products?.group_id;

        const liningGroup = matchedGroups.find((g: any) => g.name === liningGroupName);
        const insoleGroup = matchedGroups.find((g: any) => g.name === insoleGroupName);

        if (liningGroup && productGroupId === liningGroup.id && !liningApplied) {
          // Forro do cabedal: só o escalar como fallback. O consumo por número
          // vive no SOLADO (sole_technical_specs.lining_consumption_dm2), não na
          // ficha — não repopular lining_consumption_per_size aqui (2026-07-01).
          updateField('lining_consumption', Number(avg.toFixed(4)));
          liningApplied = true;
        }
        if (insoleGroup && productGroupId === insoleGroup.id && !insoleApplied) {
          // Mesma regra da placa: escalar só; mapa por número no Consumo Padrão.
          updateField('insole_consumption', Number(avg.toFixed(4)));
          updateField('insole_consumption_per_size', {});
          flashField('insole_consumption');
          insoleApplied = true;
        }
      }

      if (liningApplied || insoleApplied) {
        const parts = [];
        if (liningApplied) parts.push('forração');
        if (insoleApplied) parts.push('palmilha');
        toast.success(`Escalars de ${parts.join(' e ')} aplicados. Mapa por numeração: Hub → Solados → Consumo Padrão.`);
      } else {
        toast.info("Consumo para este solado não encontrado nas fichas de componentes. Configure na edição do grupo em Estoque.");
      }

    } catch (err: any) {
      console.error("Error auto-filling from sole specs:", err);
      toast.error("Erro ao puxar dados do solado: " + err.message);
    }
  };

   /**
    * Puxa a grade do solado (yield_per_size do component_sheet do solado)
    * para preencher a grade de consumo por numeração de qualquer item de cabedal.
    * Retorna a grade vazia por numeração; o consumo do Cabedal é preenchido
    * explicitamente em dm²/par pelo operador.
    */
   const fetchSoleGradeForCabedal = async (): Promise<Record<string, number> | null> => {
    if (!form.sole_group_id) {
      toast.error("Selecione o Grupo de Solado primeiro.");
      return null;
    }
    try {
      const soleProduct = (products || []).find((p: any) => p.group_id === form.sole_group_id);
      if (!soleProduct) {
        toast.error("Produto do solado não localizado.");
        return null;
      }

      // Aplica conjugações: 23/24 vira 1 entrada (key conjugado) em vez de
      // 23 e 24 separados — alinhado com o débito de estoque do solado.
      const sizes: (string | number)[] = soleSizeKeys.length > 0
        ? soleSizeKeys
        : parseSizesFromRange(form.sizes, form.shoe_category);
      const grid: Record<string, number> = {};
      sizes.forEach(s => { grid[String(s)] = 0; });
      return grid;
    } catch (err: any) {
      console.error("Error fetching sole grade:", err);
      toast.error("Erro ao puxar grade do solado: " + err.message);
      return null;
    }
  };

  const saveAll = async () => {
    try {
      // Cinto-e-suspensório: garante que production_sectors/aviamento_steps
      // jamais saem pelo save geral (escrita exclusiva do ProductionSectorsTab).
      const { production_sectors: _ps, aviamento_steps: _as, ...payload } = form as any;
      // Snapshot de COMPONENTES envelhece (nome, unit, grupo). Realinhar no
      // save ao catálogo vivo — product_id, quantidade e unit_price ficam.
      payload.direct_components = refreshDirectComponentLabels(
        normalizeDirectComponentSectors(
          (payload.direct_components || []) as DirectComponentLabelLike[],
        ),
        directComponentLiveProducts,
      );
      const directComponentsError = validateDirectComponentsForSave(
        payload.direct_components as Parameters<typeof validateDirectComponentsForSave>[0],
      );
      if (directComponentsError) {
        toast.error(directComponentsError, { duration: 8000 });
        setAbaAtiva('engineering');
        return;
      }
      // Pin de SKU é a única fonte — flag/mapa por cor ficam no banco mas mortos no vivo.
      payload.component_colors_enabled = false;
      const hasUpperMaterial = String(payload.upper_material || '').trim().length > 0;
      if (hasUpperMaterial && !upperMaterialGroup) {
        toast.error(
          `O material de Cabedal “${payload.upper_material}” não corresponde a um grupo atual. Selecione novamente o tipo de material antes de salvar.`,
          { duration: 8000 },
        );
        setAbaAtiva('engineering');
        return;
      }
      if (hasUpperMaterial && upperMaterialGroup) {
        const upperPointsToContainer = (groups || []).some((group) => group.parent_group_id === upperMaterialGroup.id);
        if (upperPointsToContainer) {
          toast.error(
            `“${upperMaterialGroup.name}” é uma família de materiais. Escolha um tipo de material dentro dela antes de salvar.`,
            { duration: 8000 },
          );
          setAbaAtiva('engineering');
          return;
        }
        const upperHasActiveProduct = (products || []).some(product =>
          product.group_id === upperMaterialGroup.id && product.active !== false);
        if (!upperHasActiveProduct) {
          toast.error(
            `“${upperMaterialGroup.name}” ainda não possui item ativo. Cadastre ao menos um SKU/cor antes de usar este material.`,
            { duration: 8000 },
          );
          setAbaAtiva('engineering');
          return;
        }

        // Mantém o texto legado sincronizado, mas o UUID é a identidade estável.
        // Assim, renomear o grupo não deixa a ficha apontando para outro material.
        payload.upper_material_group_id = upperMaterialGroup.id;
        payload.upper_material = upperMaterialGroup.name;
      }
      const leftoverIssues = validateCabedalLeftovers(
        payload.components_accessories || [],
        payload,
      );
      if (leftoverIssues.length > 0) {
        toast.error(leftoverIssues[0].message, { duration: 8000 });
        setAbaAtiva('engineering');
        return;
      }
      const normalizedStraps = ensureTechnicalStrapLineIds(payload.strap_colors);
      const duplicateStrapLabel = findDuplicateTechnicalStrapLabel(normalizedStraps);
      if (duplicateStrapLabel) {
        toast.error(
          `Label de tira duplicado (${duplicateStrapLabel}). Remova a linha fantasma antes de salvar — a ficha é replace total.`,
          { duration: 8000 },
        );
        setAbaAtiva('range-aviamento');
        return;
      }
      if (form.has_straps) {
        const incompleteStrapLines = normalizedStraps.filter((line) => (
          !line.measure_id
          && !line.identity_group_id
          && !(line as { group_id?: string | null }).group_id
          && !(Number((line as { consumption?: number | null }).consumption) > 0)
        ));
        if (incompleteStrapLines.length > 0 && incompleteStrapLines.length < normalizedStraps.length) {
          const dropped = new Set(incompleteStrapLines);
          const kept = normalizedStraps.filter((line) => !dropped.has(line));
          const labels = incompleteStrapLines.map((line, index) => line.label || `Tira ${index + 1}`).join(', ');
          normalizedStraps.length = 0;
          normalizedStraps.push(...kept);
          payload.strap_colors = normalizedStraps;
          toast.message(`Removemos as linhas de tira vazias (${labels}) antes de salvar.`);
        }
        // Catálogo Hub é ponte opcional (measure_id). Identidade canônica da
        // ficha = grupo de estoque (spec tira-material-de-estoque R4).
        if (strapCatalogQuery.isError) {
          toast.error('Catálogo de tiras indisponível. Recarregue a página antes de salvar.');
          return;
        }
        const needsOwnMaterial = normalizedStraps.some(line => strapMaterialMode(line) !== 'follow_reference');
        if (needsOwnMaterial && (strapMaterialCandidatesQuery.isLoading || strapMaterialCandidatesQuery.isError || !strapMaterialCandidatesQuery.data)) {
          toast.error('Aguarde o catálogo de materiais elegíveis ou recarregue a ficha antes de salvar.');
          setAbaAtiva('range-aviamento');
          return;
        }
        const eligibleMaterialIds = strapMaterialCandidatesQuery.data
          ? new Set(strapMaterialCandidatesQuery.data.map(group => group.id))
          : undefined;
        const materialIssues = normalizedStraps.flatMap((line, index) => validateStrapMaterialPolicy(line, eligibleMaterialIds)
          .map(issue => `${line.label || `Tira ${index + 1}`}: ${issue}`));
        if (materialIssues.length > 0) {
          toast.error(materialIssues[0], { duration: 8000 });
          setAbaAtiva('range-aviamento');
          return;
        }
        const measures = strapCatalog?.measures || [];
        const types = strapCatalog?.types || [];
        const missingFamily = normalizedStraps.filter((line) => !hasStrapFamilyGroup(line));
        if (missingFamily.length > 0) {
          const labels = missingFamily.map((line) => line.label || 'Tira').join(', ');
          toast.error(
            `${labels}: selecione o tipo/família da tira antes de salvar. Remova as linhas que não for usar.`,
            { duration: 9000 },
          );
          setAbaAtiva('range-aviamento');
          return;
        }
        const identityGap = normalizedStraps
          .map((line) => technicalStrapIdentityGapMessage(line, measures, types))
          .find((message): message is string => !!message);
        if (identityGap) {
          toast.error(identityGap, { duration: 9000 });
          setAbaAtiva('range-aviamento');
          return;
        }
        const sourceDecisions = normalizedStraps.map((line) => {
          const groupId = line.identity_group_id || (line as { group_id?: string | null }).group_id;
          const group = (groups || []).find((entry) => entry.id === groupId) || null;
          const measure = measures.find((entry) => entry.id === line.measure_id) || null;
          return technicalStrapSourceDecision(line, technicalStrapSourcePolicy(strapCatalog, line.measure_id), {
            group,
            measure,
          });
        });
        const blockedSource = sourceDecisions.find((decision) => !decision.allowed);
        if (blockedSource?.blockMessage) {
          toast.error(blockedSource.blockMessage, { duration: 9000 });
          setAbaAtiva('range-aviamento');
          return;
        }
        const originWarning = sourceDecisions.find((decision) => decision.warning)?.warning;
        if (originWarning) {
          toast.message(originWarning, {
            description: 'A ficha salva com aviso. Esta tira não gera ordem de compra nem OS até ter receita e prestador.',
            duration: 8000,
          });
        }
      }
      payload.strap_colors = normalizedStraps;
      const patch = buildTechnicalSheetPatch(
        persistedFormRef.current as unknown as Record<string, unknown>,
        payload as Record<string, unknown>,
        ['production_sectors', 'aviamento_steps'],
      ) as Partial<SheetFormData>;

      // O usuário pode editar e voltar ao valor original. Nesse caso a UI
      // estava dirty, mas não existe alteração persistível — não há motivo
      // para emitir UPDATE nem acionar os gatilhos da ficha.
      if (Object.keys(patch).length === 0) {
        localDraft.clear();
        setDirty(false);
        onSaveSuccess();
        return;
      }

      // Tira/componente que não gera consumo, OC nem OS não entra na ficha.
      // Só linhas novas/alteradas travam; legadas intactas viram aviso.
      if ('strap_colors' in patch || 'direct_components' in patch) {
        const persisted = persistedFormRef.current as unknown as Record<string, unknown>;
        let result = null;
        try {
          result = await checkTechnicalSheetViability({
            strapColors: (payload.strap_colors || []) as unknown[],
            directComponents: (payload.direct_components || []) as unknown[],
            strapBaseGroupId: (payload as { strap_base_group_id?: string | null }).strap_base_group_id
              ?? sheet.strap_base_group_id ?? null,
          });
        } catch {
          result = null; // a checagem é ajuda; o gatilho do banco segue como trava final
        }
        const verdict = technicalSheetVerdict({
          result,
          sheet: { id: sheet.id, ref: form.name || sheet.name, version: sheet.version },
          beforeStraps: (persisted.strap_colors || []) as Array<Record<string, unknown>>,
          afterStraps: (payload.strap_colors || []) as Array<Record<string, unknown>>,
          beforeComponents: (persisted.direct_components || []) as Array<Record<string, unknown>>,
          afterComponents: (payload.direct_components || []) as Array<Record<string, unknown>>,
        });
        setViability(verdict.blocking.length || verdict.warnings.length ? verdict : null);
        if (verdict.blocking.length > 0) {
          toast.error('Tira ou componente sem consumo, OC ou OS. Veja o aviso no topo da ficha.', { duration: 8000 });
          setAbaAtiva(verdict.blocking.some((i) => i.kind === 'componente') && verdict.blocking.every((i) => i.kind === 'componente')
            ? 'engineering' : 'range-aviamento');
          return;
        }
      }

      // Anula risco ~2× (cadastro por pé): exige confirmação explícita POR PAR
      // antes de gravar consumo de cabedal. Heurística/peer no painel de
      // Diagnósticos; aqui a confirmação é barata e fecha a porta do save.
      if (needsCabedalParConfirmation({
        hasUpperMaterial: String(payload.upper_material || '').trim().length > 0,
        upperConsumption: Number(payload.upper_consumption) || 0,
        upperConsumptionPerSize: (payload as any).upper_consumption_per_size || null,
      })) {
        const confirmed = window.confirm(CABEDAL_PAR_CONFIRM_MESSAGE);
        if (!confirmed) {
          setAbaAtiva('engineering');
          return;
        }
      }

      const unlinkedNames = (sheetMaterials as Array<Parameters<typeof isUnlinkedDraftMaterial>[0] & Parameters<typeof lineDisplayName>[0]>)
        .filter(isUnlinkedDraftMaterial)
        .map(lineDisplayName);
      const { patch: publishSafePatch, blockedMessage } = stripPublishStatusFromPatch(
        patch as Record<string, unknown>,
        persistedFormRef.current.status_ficha,
        unlinkedNames,
      );
      if (blockedMessage) {
        const remaining = publishSafePatch as Partial<SheetFormData>;
        const persistedStatus = persistedFormRef.current.status_ficha;
        if (Object.keys(remaining).length > 0) {
          await updateSheet.mutateAsync({ id: sheet.id, data: remaining });
          const savedPayload = { ...payload, status_ficha: persistedStatus } as SheetFormData;
          persistedFormRef.current = cloneTechnicalSheetSnapshot(savedPayload);
          setForm(savedPayload);
          void queryClient.invalidateQueries({ queryKey: ['sheet_variant_cascade', sheet.id] });
          localDraft.clear();
          onSaveSuccess();
        } else {
          setForm((current) => ({ ...current, status_ficha: persistedStatus }));
        }
        localDraft.clear();
        setDirty(false);
        toast.error(blockedMessage, { duration: 10000 });
        setAbaAtiva('costs');
        return;
      }

      await updateSheet.mutateAsync({ id: sheet.id, data: patch });
      // A ficha já foi persistida; a aba de variantes pode revalidar em
      // segundo plano sem manter a ação "Salvar" presa a outra ida à rede.
      void queryClient.invalidateQueries({ queryKey: ['sheet_variant_cascade', sheet.id] });
      persistedFormRef.current = cloneTechnicalSheetSnapshot(payload as SheetFormData);
      localDraft.clear();
      setDirty(false);
      onSaveSuccess();
    } catch (err) {
      // toast is already handled by the hook
      const message = err instanceof Error ? err.message : String(err);
      if (isPublishBlockedByDraftMaterials(message)) setAbaAtiva('costs');
    }
  };

  const formatCurrency = (v: number) =>
    new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(v);

  // Precificação: kit/ajuste em R$/par + consumo × preço (média da grade quando houver).
  const materialCost = useMemo(
    () => sumActivePricingLines(sheetMaterials as Parameters<typeof sumActivePricingLines>[0]),
    [sheetMaterials],
  );
  const unlinkedDraftMaterialNames = useMemo(
    () => (sheetMaterials as Array<Parameters<typeof isUnlinkedDraftMaterial>[0] & Parameters<typeof lineDisplayName>[0]>)
      .filter(isUnlinkedDraftMaterial)
      .map(lineDisplayName),
    [sheetMaterials],
  );
  const persistedStatusFicha = normalizeStatusFicha(sheet.status_ficha);
  const formStatusFicha = normalizeStatusFicha(form.status_ficha);

  return (
      <div className="space-y-4">
      {localDraft.offer && (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="text-sm text-foreground">
            Há alterações não salvas neste aparelho, mais recentes que a ficha gravada.
            Restaurar devolve o formulário. Descartar apaga só esta cópia local.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              type="button"
              className="min-h-11"
              onClick={() => {
                const restored = localDraft.restore();
                if (!restored) return;
                setForm(restored);
                setDirty(true);
                toast.message('Alterações não salvas restauradas. Salve a ficha para gravar.');
              }}
            >
              Restaurar alterações não salvas
            </Button>
            <Button type="button" variant="outline" className="min-h-11" onClick={localDraft.discard}>
              Descartar
            </Button>
          </div>
        </div>
      )}
      {/* Sticky toolbar: identidade da ficha + ações sempre visíveis */}
      <div className="sticky top-2 z-30 bg-background/95 backdrop-blur-md border rounded-lg shadow-md">
        <div className="flex items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="bg-primary/10 p-1.5 rounded-md shrink-0">
              <Tag className="h-4 w-4 text-primary" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-sm truncate">{form.name || sheet.name || '(sem nome)'}</span>
                {/* SKU/code removido do header sticky em 2026-05: referência = Nome do Modelo. */}
                {form.shoe_category && (
                  <Badge variant="secondary" className="text-xs h-4.5">{form.shoe_category}</Badge>
                )}
                {persistedStatusFicha && (
                  <Badge
                    className={cn(
                      'text-xs h-4.5 uppercase tracking-wider',
                      persistedStatusFicha === 'publicada' && 'bg-success/10 text-success border-success/30',
                      persistedStatusFicha === 'validada' && 'bg-blue-500/10 text-blue-600 border-blue-500/30',
                      persistedStatusFicha === 'em_revisao' && 'bg-warning/10 text-warning border-warning/30',
                      persistedStatusFicha === 'rascunho' && 'bg-muted text-muted-foreground border-border',
                    )}
                  >
                    {STATUS_FICHA_LABELS[persistedStatusFicha] || persistedStatusFicha}
                  </Badge>
                )}
                {formStatusFicha !== persistedStatusFicha && (
                  <Badge variant="outline" className="text-xs h-4.5 border-warning/40 text-warning">
                    não salvo: {STATUS_FICHA_LABELS[formStatusFicha] || formStatusFicha}
                  </Badge>
                )}
              </div>
              <div className="flex items-center gap-3 text-xs text-muted-foreground mt-0.5 flex-wrap">
                {form.ncm && (
                  <span className="font-mono">
                    NCM <span className={cn('font-bold', /^\d{8}$/.test(form.ncm) ? 'text-foreground' : 'text-warning')}>{form.ncm}</span>
                  </span>
                )}
                {form.sole_material && (
                  <span>Solado: <span className="font-semibold text-foreground">{form.sole_material}</span></span>
                )}
                <span>Materiais: <span className="font-semibold text-foreground">{sheetMaterials.length}</span></span>
                <span>Custo/par: <SensitiveValue field="ref.custo"><span className="font-mono font-bold text-foreground">{formatCurrency(materialCost)}</span></SensitiveValue></span>
              </div>
            </div>
          </div>
          <div className="shrink-0">
            {dirty ? (
              <Button size="sm" onClick={saveAll} disabled={updateSheet.isPending} className="gap-1.5 h-8">
                <span className="inline-block h-2 w-2 rounded-full bg-warning animate-pulse" />
                <Save className="h-3.5 w-3.5" /> Salvar
              </Button>
            ) : (
              <span className="text-xs text-success font-medium flex items-center gap-1">
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-success" /> Salvo
              </span>
            )}
          </div>
        </div>
      </div>

      {viability && (
        <StrapViabilityNotice
          context="ficha"
          blocking={viability.blocking}
          warnings={viability.warnings}
          correctionHref={correctionQueueHref({ ficha: sheet.id })}
          onFix={(issue, related) => setViabilityFix({ issue, related })}
          onDismiss={() => setViability(null)}
        />
      )}
      <StrapViabilityFixDialog
        issue={viabilityFix?.issue ?? null}
        related={viabilityFix?.related}
        open={!!viabilityFix}
        onOpenChange={(open) => { if (!open) setViabilityFix(null); }}
        openInNewTab
        onResolved={() => {
          setViability(null);
          toast.success('Cadastro feito. Salve a ficha de novo.');
        }}
      />

      <TechnicalSheetReadinessRail
        sheet={{
          ...sheet,
          ...form,
          production_sectors: sheet.production_sectors,
          unlinked_draft_materials: unlinkedDraftMaterialNames,
        }}
        audit={sheetAudit || undefined}
        auditLoaded={sheetAuditLoaded}
        onSelectTab={setAbaAtiva}
      />

      <Tabs
        value={abaAtiva}
        onValueChange={(nextTab) => {
          if (nextTab === 'variants' && dirty) {
            toast.info('Salve a ficha antes de editar as variantes de material.');
            return;
          }
          setAbaAtiva(nextTab as typeof abaAtiva);
        }}
      >
        <div className="rounded-xl border bg-muted/20 p-2 sm:p-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 px-1">
              <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-primary">{activeTabGuidance.eyebrow}</p>
              <p className="mt-0.5 text-sm font-bold text-foreground">{activeTabGuidance.title}</p>
              <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-muted-foreground">{activeTabGuidance.description}</p>
            </div>
            <div className="shrink-0 px-1 text-xs text-muted-foreground">
              {abaAtiva === 'engineering' ? `${sheetMaterials.length} material${sheetMaterials.length === 1 ? '' : 'is'} no BOM` :
                abaAtiva === 'costs' ? <>Custo material: <SensitiveValue field="ref.custo">{formatCurrency(materialCost)}/par</SensitiveValue></> :
                  abaAtiva === 'production' ? 'Rota e capacidade do modelo' : null}
            </div>
          </div>
        </div>
        <TabsList indicator="none" aria-label="Etapas da ficha técnica" className="mt-3 flex h-auto flex-nowrap gap-1 overflow-x-auto rounded-lg border bg-muted/50 p-1.5 sm:flex-wrap sm:overflow-visible">
          {/* Cada tab agora mostra um indicador discreto de "completude" ou
              contagem (badge) pro usuário saber onde tem trabalho pendente. */}
          <TabsTrigger value="id" className="gap-1.5 text-xs data-[state=active]:bg-background data-[state=active]:shadow-sm rounded-md px-3 py-1.5">
            <Tag className="h-3.5 w-3.5" /> Identificação
            {form.name && form.code && form.shoe_category ? (
              <span className="ml-1 inline-flex items-center justify-center h-4 w-4 rounded-full bg-success/10 text-success text-xs font-bold">✓</span>
            ) : (
              <span className="ml-1 inline-flex items-center justify-center h-4 w-4 rounded-full bg-warning/10 text-warning text-xs font-bold">!</span>
            )}
          </TabsTrigger>
          <TabsTrigger value="engineering" className="gap-1.5 text-xs data-[state=active]:bg-background data-[state=active]:shadow-sm rounded-md px-3 py-1.5">
            <Wrench className="h-3.5 w-3.5" /> Materiais & Consumo
            <Badge variant="outline" className="ml-1 h-4 px-1.5 text-xs font-mono">
              {sheetMaterials.length}
            </Badge>
          </TabsTrigger>
          {/* Aba só existe quando o modelo TEM tiras (config de tiras + range P/M/G). */}
          {form.has_straps && (
            <>
              <TabsTrigger value="range-aviamento" className="gap-1.5 text-xs data-[state=active]:bg-background data-[state=active]:shadow-sm rounded-md px-3 py-1.5">
                <Paperclip className="h-3.5 w-3.5" /> Range Aviamento
              </TabsTrigger>
            </>
          )}
          {/* Aba "Escalonamento" movida pra menu lateral (/escalonamento) em 2026-06-28
              — virou calculadora independente (EscalonamentoCadPage). */}
          <TabsTrigger value="production" className="gap-1.5 text-xs data-[state=active]:bg-background data-[state=active]:shadow-sm rounded-md px-3 py-1.5">
            <Factory className="h-3.5 w-3.5" /> Produção
            {form.sole_group_id ? (
              <span className="ml-1 inline-flex items-center justify-center h-4 w-4 rounded-full bg-success/10 text-success text-xs font-bold">✓</span>
            ) : (
              <span className="ml-1 inline-flex items-center justify-center h-4 w-4 rounded-full bg-muted text-muted-foreground text-xs font-bold">·</span>
            )}
          </TabsTrigger>
          <ValueGate anyOf={['ref.custo', 'ref.preco_venda']}><TabsTrigger value="costs" className="gap-1.5 text-xs data-[state=active]:bg-background data-[state=active]:shadow-sm rounded-md px-3 py-1.5">
            <DollarSign className="h-3.5 w-3.5" /> Precificação
            {materialCost > 0 && (
              <span className="ml-1 text-xs font-mono text-muted-foreground">
                {formatCurrency(materialCost).replace('R$', '')}
              </span>
            )}
          </TabsTrigger></ValueGate>
          <TabsTrigger value="variants" className="gap-1.5 text-xs data-[state=active]:bg-background data-[state=active]:shadow-sm rounded-md px-3 py-1.5">
            <Palette className="h-3.5 w-3.5" /> Variantes
          </TabsTrigger>
          <TabsTrigger value="ficha-corte" className="gap-1.5 text-xs data-[state=active]:bg-background data-[state=active]:shadow-sm rounded-md px-3 py-1.5">
            <Scissors className="h-3.5 w-3.5" /> Imprimir Ficha
          </TabsTrigger>
          <TabsTrigger value="media" className="gap-1.5 text-xs data-[state=active]:bg-background data-[state=active]:shadow-sm rounded-md px-3 py-1.5">
            <History className="h-3.5 w-3.5" /> Documentação
          </TabsTrigger>
          <TabsTrigger value="terceirizados" className="gap-1.5 text-xs data-[state=active]:bg-background data-[state=active]:shadow-sm rounded-md px-3 py-1.5">
            <Handshake className="h-3.5 w-3.5" /> Ateliê
          </TabsTrigger>
        </TabsList>


        {/* TAB: Identificação — reorganizada em cards temáticos.
            (0) Consumo e custo por par (só itens exclusivos do modelo)
            (1) Dados Principais (Referência + Código interno + Marca + Modelo)
            (2) Categoria & Grade
            (3) Comercial & Tributário
            (4) Foto
            Removido "Gênero" — campo morto sem uso em business logic. */}
        <TabsContent value="id" className="mt-4 space-y-4">
          {/* CARD 0 — Consumo e custo por par: primeiro da aba (dono, 11/10/2026).
              R$ só para quem vê custo de tira (mesma regra do Hub de Tiras). */}
          <PerPairConsumptionSummary
            form={form}
            sizes={soleSizeKeys}
            sheetMaterials={sheetMaterials}
            componentSheets={componentSheets}
            products={products}
            groups={groups}
            strapCatalog={strapCatalog}
            referenceBaseGroups={possibleReferenceNapaGroups}
            canSeeCost={strapCatalog?.capabilities?.can_see_financial_values === true}
            onOpenMaterials={() => setAbaAtiva('engineering')}
          />

          {/* CARD 1 — Dados Principais */}
          <div className="rounded-xl border bg-card shadow-sm">
            <div className="px-4 py-3 border-b flex items-center gap-2">
              <Tag className="h-4 w-4 text-primary" />
              <h3 className="text-sm font-bold">Dados Principais</h3>
              <span className="text-xs text-muted-foreground ml-auto">Identificação comercial do produto</span>
            </div>
            <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="md:col-span-2">
                <FieldInput label="Referência" value={form.name || ''} onChange={v => updateField('name', v)} placeholder="Ex.: ST 10" />
                <p className="mt-1 text-xs text-muted-foreground">Identificação principal da ficha, exibida na produção, pedidos e impressões.</p>
              </div>
              <FieldInput label="Código interno / SKU (opcional)" value={form.code || ''} onChange={v => updateField('code', v)} placeholder="Uso interno, se necessário" mono />
              <FieldInput label="Marca" value={form.brand || ''} onChange={v => updateField('brand', v)} placeholder="Ex: Squad Shoes" />
              <FieldInput label="Modelo" value={form.model || ''} onChange={v => updateField('model', v)} placeholder="Ex: Air Max Style" />
              <div className="md:col-span-2">
                <Label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Descrição</Label>
                <Textarea
                  value={form.description || ''}
                  onChange={e => updateField('description', e.target.value)}
                  rows={2}
                  placeholder="Detalhes do modelo, especificações, observações…"
                  className="mt-1"
                />
              </div>
              <FieldInput label="Coleção" value={form.collection || ''} onChange={v => updateField('collection', v)} placeholder="Ex: Verão 2026" />
            </div>
          </div>

          {/* CARD 2 — Categoria & Grade */}
          <div className="rounded-xl border bg-card shadow-sm">
            <div className="px-4 py-3 border-b flex items-center gap-2">
              <Footprints className="h-4 w-4 text-primary" />
              <h3 className="text-sm font-bold">Categoria & Grade</h3>
              <span className="text-xs text-muted-foreground ml-auto">Define numeração automaticamente</span>
            </div>
            <div className="p-4 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FieldSelect
                  label="Categoria"
                  value={form.shoe_category}
                  onChange={v => {
                    updateField('shoe_category', v);
                    updateField('sizes', v === 'Infantil' ? '21-33' : '34-40');
                  }}
                  options={[...shoeCategoryOptions]}
                  placeholder="Tipo"
                />
                <FieldSelect label="Status Produção" value={form.status} onChange={v => updateField('status', v)} options={[...STATUSES]} />
              </div>
              <div className="rounded-md border bg-muted/30 px-3 py-2.5 flex items-center gap-3 text-xs">
                <Footprints className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                <div className="flex-1 min-w-0">
                  <span className="font-semibold text-muted-foreground uppercase text-xs tracking-wider">Grade Resultante</span>
                  <div className="text-sm font-mono text-foreground font-bold mt-0.5 break-words">
                    {soleSizeKeys.length > 0
                      ? soleSizeKeys.join(', ')
                      : (form.sizes || (form.shoe_category === 'Infantil' ? '21-33' : '34-40'))}
                    <span className="text-muted-foreground text-xs ml-2 font-sans normal-case font-normal">
                      derivada da categoria{form.sole_material ? ` + solado "${form.sole_material}"` : ''}
                    </span>
                  </div>
                </div>
              </div>

              {/* Editor de conjugações inline. Aparece quando há solado vinculado.
                  Sem ele, o user tinha que ir em Solados Hub pra cadastrar — fluxo
                  quebrado quando estava editando uma ficha. Reuso do componente
                  compartilhado que já existe em SolesCadastroTab/VariantListPanel. */}
              {form.sole_group_id && (
                <details className="rounded-md border bg-muted/20" open={soleSizeKeys.some(k => k.includes('/'))}>
                  <summary className="px-3 py-2 cursor-pointer text-xs font-semibold flex items-center gap-2 select-none">
                    <Link2 className="h-3.5 w-3.5 text-primary" />
                    Numerações Conjugadas
                    <span className="text-xs text-muted-foreground font-normal ml-1">
                      (ex: 33/34 = 1 par único)
                    </span>
                  </summary>
                  <div className="border-t px-3 py-3">
                    <SoleSizeConjugationsEditor
                      soleGroupId={form.sole_group_id}
                      sizeFrom={soleSizeKeysNumeric.length > 0 ? Math.min(...soleSizeKeysNumeric) : null}
                      sizeTo={soleSizeKeysNumeric.length > 0 ? Math.max(...soleSizeKeysNumeric) : null}
                    />
                  </div>
                </details>
              )}
            </div>
          </div>

          {/* CARD 3 — Status da Ficha & Custos */}
          <div className="rounded-xl border bg-card shadow-sm">
            <div className="px-4 py-3 border-b flex items-center gap-2">
              <Shield className="h-4 w-4 text-primary" />
              <h3 className="text-sm font-bold">Status da Ficha & Custos</h3>
              <span className="text-xs text-muted-foreground ml-auto">Revisão e overhead customizado</span>
            </div>
            <div className="p-4 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Label className="text-xs text-muted-foreground">Status da Ficha</Label>
                  <Select value={form.status_ficha || 'rascunho'} onValueChange={v => updateField('status_ficha', v)}>
                    <SelectTrigger className="mt-1 h-9 text-sm"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {STATUS_FICHA.map(s => (
                        <SelectItem key={s} value={s}>
                          <div className="flex items-center gap-2">
                            <span className={cn('h-2 w-2 rounded-full',
                              s === 'rascunho' ? 'bg-muted-foreground' :
                              s === 'em_revisao' ? 'bg-warning' :
                              s === 'validada' ? 'bg-blue-500' : 'bg-success'
                            )} />
                            {STATUS_FICHA_LABELS[s]}
                          </div>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Overhead Customizado (R$/par)</Label>
                  <div className="relative">
                    <NumberInput
                      value={(form as any).custom_overhead ?? ''}
                      onChange={v => {
                        if (v !== null && v < 0) { toast.error('O overhead não pode ser negativo'); return; }
                        updateField('custom_overhead' as any, v);
                      }}
                      className={cn('mt-1 h-9 text-sm font-mono', (form as any).custom_overhead < 0 && 'border-destructive focus-visible:ring-destructive')}
                      placeholder="Padrão global"
                      step="0.01"
                      min={0}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">Se vazio, usa o overhead global.</p>
                </div>
              </div>

              {persistedStatusFicha === 'publicada' && (
                <div className="rounded-lg border border-success/30 bg-success/10 p-3 flex items-center gap-2">
                  <Shield className="h-4 w-4 text-success" />
                  <span className="text-xs text-success">
                    Ficha publicada — campos críticos (cor e material) bloqueados. Mude pra "Em Revisão" pra alterar.
                  </span>
                </div>
              )}

              {materialCost > 0 && (
                <div className="rounded-lg border bg-muted/30 p-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Package className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="text-xs text-muted-foreground">Custo total de materiais (BOM)</span>
                  </div>
                  <span className="text-base font-bold font-mono text-foreground">{formatCurrency(materialCost)}</span>
                </div>
              )}
            </div>
          </div>

          {/* CARD 4 — Peso & Embalagem (alimenta cálculo automático em NF-e, romaneio, MDF-e e rota) */}
          <div className="rounded-xl border bg-card shadow-sm">
            <div className="px-4 py-3 border-b flex items-center gap-2">
              <Package className="h-4 w-4 text-primary" />
              <h3 className="text-sm font-bold">Peso &amp; Embalagem</h3>
              <span className="text-xs text-muted-foreground ml-auto">Usado em NF-e, romaneio, MDF-e e rota</span>
            </div>
            <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label className="text-xs text-muted-foreground">Peso do par (kg) — produto acabado</Label>
                <NumberInput
                  value={form.weight_per_pair_kg ?? ''}
                  onChange={v => {
                    if (v !== null && v < 0) { toast.error('Peso não pode ser negativo'); return; }
                    updateField('weight_per_pair_kg' as any, v);
                  }}
                  className="mt-1 h-9 text-sm font-mono"
                  placeholder="ex: 0,450"
                  step="0.001"
                  min={0}
                />
                <p className="text-xs text-muted-foreground mt-1">
                  Cabedal + forração + solado + ferragens montados. Sem este valor, o PV deste item entra como "peso incompleto" nas telas fiscais.
                </p>
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">Peso da caixinha individual (kg)</Label>
                <NumberInput
                  value={form.box_weight_kg ?? ''}
                  onChange={v => {
                    if (v !== null && v < 0) { toast.error('Peso não pode ser negativo'); return; }
                    updateField('box_weight_kg' as any, v);
                  }}
                  className="mt-1 h-9 text-sm font-mono"
                  placeholder="ex: 0,080 (opcional)"
                  step="0.001"
                  min={0}
                />
                <p className="text-xs text-muted-foreground mt-1">
                  Soma ao peso bruto da NF-e. Deixe vazio se a caixinha individual já está embutida no peso do par.
                </p>
              </div>
            </div>
          </div>

          {/* CARD 5 — Fotos */}
          <div className="rounded-xl border bg-card shadow-sm">
            <div className="px-4 py-3 border-b flex items-center gap-2">
              <History className="h-4 w-4 text-primary" />
              <h3 className="text-sm font-bold">Fotos do Produto</h3>
              <span className="text-xs text-muted-foreground ml-auto">Primeira foto vira capa do produto</span>
            </div>
            <div className="p-4">
              <SheetImageUpload images={form.images} onChange={(imgs) => updateField('images', imgs)} />
            </div>
          </div>
        </TabsContent>


        {/* TAB: Engenharia (BOM, Consumo & Custos) */}
        <TabsContent value="engineering" className="mt-4 space-y-4">

          {/* CARD DE RESUMO — mostra panorama do BOM logo no topo
              Materiais carregados | Custo de material | Tipo de solado |
              Status. Ajuda o usuário a entender onde está antes de scrollar. */}
          <div className="rounded-xl border bg-gradient-to-r from-card to-muted/20 p-4 grid grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <div className="text-xs uppercase tracking-wider font-bold text-muted-foreground">Materiais no BOM</div>
              <div className="text-xl font-bold font-mono mt-1">{sheetMaterials.length}</div>
            </div>
            <div>
              <div className="text-xs uppercase tracking-wider font-bold text-muted-foreground">Custo de Material</div>
              <div className="text-xl font-bold font-mono mt-1">{formatCurrency(materialCost)}</div>
              <div className="text-xs text-muted-foreground">por par</div>
            </div>
            <div>
              <div className="text-xs uppercase tracking-wider font-bold text-muted-foreground">Solado</div>
              <div className="text-sm font-bold mt-1">{form.sole_material || <span className="text-muted-foreground italic font-normal">não definido</span>}</div>
            </div>
            <div>
              <div className="text-xs uppercase tracking-wider font-bold text-muted-foreground">Grade</div>
              <div className="text-sm font-bold font-mono mt-1">{form.sizes || '—'}</div>
            </div>
          </div>

          {/* ═══ SECTION 0: Grupo de Solado (driver técnico central) ═══
              Visual: borda colorida só quando solado AINDA não foi selecionado
              (chama atenção). Depois de selecionar, neutral (não confunde com
              estado de erro, já que primary=vermelho no tema). */}
          <div className={cn(
            "rounded-xl border-2 p-5 space-y-4 shadow-sm transition-colors",
            form.sole_material
              ? "border-border bg-card"
              : "border-primary/40 bg-gradient-to-br from-primary/5 to-primary/10"
          )}>
            <div className="flex items-center gap-3">
              <div className="bg-primary/15 p-2 rounded-lg">
                <Footprints className="h-5 w-5 text-primary" />
              </div>
              <div>
                <h3 className="text-base font-bold text-foreground">Solado · Item Principal do Modelo</h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Define grade, classificação (tradicional/palmilha pronta/conjugado) e materiais de consumo padrão (cola, linha, forração…). Tudo aplicado ao BOM ao salvar.
                </p>
              </div>
              <Badge variant="outline" className="text-xs bg-muted text-muted-foreground ml-auto">
                Driver técnico
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              O solado define a estrutura base do produto: fôrma, numeração, consumo de palmilha e forração. Selecione o grupo de solado antes de preencher os demais materiais.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
              <SoleProductSelect
                label="Solado"
                value={form.sole_material || ''}
                onChange={(productName, groupId, productId) => {
                   updateField('sole_material', productName);
                   updateField('sole_group_id', groupId);
                   updateField('primary_sole_id', productId || null);
                   autoFillSole(productName);
                   updateField('sole_consumption', productName || groupId || productId ? 1 : 0);
                   // Auto-fill NCM da última ficha cadastrada para esse solado.
                   // Trigger DB `tg_autofill_ncm_from_sole` aplica essa mesma
                   // regra no INSERT/UPDATE — chamamos aqui pra dar feedback
                   // visual imediato no formulário (sem precisar salvar).
                   if (!form.ncm || !/^\d{8}$/.test(form.ncm)) {
                     supabase.rpc('suggest_ncm_for_sheet', {
                       p_sole_group_id: groupId || null,
                       p_primary_sole_id: productId || null,
                       p_shoe_category: form.shoe_category || null,
                     }).then(({ data: suggested }) => {
                       if (suggested && /^\d{8}$/.test(String(suggested))) {
                         updateField('ncm', String(suggested));
                         flashField('ncm');
                         toast.success(`NCM ${suggested} preenchido com base no solado`);
                       }
                     });
                   }
                   // Auto-sync ficha.sizes a partir do range agregado (MIN/MAX)
                   // das variantes do solado — mesma lógica do trigger DB
                   // tg_sync_ficha_sizes_from_sole. Regra de produto:
                   // solado é fonte da verdade do range físico produzível.
                   if (groupId && products && products.length > 0) {
                     const variants = products.filter((p: any) =>
                       p.group_id === groupId && p.category === 'Solado' && p.stock_grade);
                     let minFrom: number | null = null;
                     let maxTo: number | null = null;
                     for (const v of variants) {
                       const g = (v as any).stock_grade as Record<string, any>;
                       const sf = g?._size_from != null ? Number(g._size_from) : null;
                       const st = g?._size_to != null ? Number(g._size_to) : null;
                       if (sf != null) minFrom = minFrom == null ? sf : Math.min(minFrom, sf);
                       if (st != null) maxTo = maxTo == null ? st : Math.max(maxTo, st);
                     }
                     if (minFrom != null && maxTo != null && minFrom <= maxTo) {
                       const newSizes = `${minFrom}-${maxTo}`;
                       if (newSizes !== form.sizes) {
                         updateField('sizes', newSizes);
                         flashField('sizes');
                         toast.success(`Grade atualizada para ${newSizes} (faixa do solado)`);
                       }
                     }
                   }
                   if (productId) {
                     // Check if sole is fachetado
                     const soleProd = products.find(p => p.id === productId);
                     setIsSoleFachetado(!!soleProd?.is_fachetado);

                     if (isUnicolorPadronizadoClassification(soleClassificationOf(soleProd))) {
                       updateField('insole_ready_made', true);
                       updateField('sole_consumption', 1);
                     }

                     // Auto-fill lining/insole specs from sole technical specs
                     autoFillFromSoleSpecs(productId);
                     // Cola, linha, EVA e os demais itens padrão permanecem
                     // vinculados ao grupo do solado em
                     // `sole_group_standard_items`. O motor de consumo herda
                     // esse cadastro ao vivo; copiá-lo para `sheet_materials`
                     // congela valores e unidades no BOM da referência.
                   } else {
                     setIsSoleFachetado(false);
                   }
                 }}
              />
              {(() => {
                const soleProd = form.primary_sole_id
                  ? products.find((p) => p.id === form.primary_sole_id)
                  : form.sole_group_id
                    ? products.find((p) => p.group_id === form.sole_group_id && String(p.category || '').toLowerCase().includes('solado'))
                    : null;
                const soleClass = soleClassificationOf(soleProd);
                const isUnicolor = isUnicolorPadronizadoClassification(soleClass);
                if (!soleProd) return null;
                if (isUnicolor) {
                  return (
                    <div className="sm:col-span-3 rounded-md border border-violet-500/30 bg-violet-500/5 px-3 py-2 text-xs space-y-1">
                      <p className="font-medium text-foreground">{UNICOLOR_SOLE_LABEL}</p>
                      <p className="text-muted-foreground">
                        Cor do solado travada em <strong>{UNICOLOR_SOLE_COLOR}</strong>. Preencha só o cabedal
                        (tira ou área); palmilha/fibra/forração ficam no kit do solado.
                      </p>
                      <div className="flex items-center gap-2 pt-1">
                        <Label className="text-xs text-muted-foreground">Cor do solado</Label>
                        <Input value={UNICOLOR_SOLE_COLOR} disabled className="h-8 w-40 text-sm font-medium" />
                      </div>
                    </div>
                  );
                }
                // Atalho só quando ainda é tradicional (ou sem classificação).
                if (soleClass && soleClass !== 'tradicional') return null;
                return (
                  <div className="sm:col-span-3 rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs flex flex-wrap items-center gap-2">
                    <span className="text-muted-foreground">
                      Se este solado for kit comprado (sempre caramelo):
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={async () => {
                        try {
                          await updateSoleProfile(soleProd.id, {
                            sole_classification: UNICOLOR_SOLE_CLASSIFICATION,
                            insole_mode: 'pronta_na_cor',
                          });
                          updateField('insole_ready_made', true);
                          updateField('sole_consumption', 1);
                          toast.success(`Solado classificado como ${UNICOLOR_SOLE_LABEL}`);
                          queryClient.invalidateQueries({ queryKey: ['products'] });
                        } catch (err: unknown) {
                          const message = err instanceof Error ? err.message : 'Não foi possível classificar o solado';
                          toast.error(message);
                        }
                      }}
                    >
                      Classificar como {UNICOLOR_SOLE_LABEL}
                    </Button>
                    <Link to="/solados" className="underline text-muted-foreground">
                      Abrir Solados
                    </Link>
                  </div>
                );
              })()}
              <div>
                <Label className="text-xs text-muted-foreground">Processo de Colagem</Label>
                <Select value={form.sole_process || ''} onValueChange={v => updateField('sole_process', v)}>
                  <SelectTrigger className="mt-1 h-9 text-sm"><SelectValue placeholder="Selecionar processo..." /></SelectTrigger>
                  <SelectContent>
                    {SOLE_PROCESSES.map(p => (
                      <SelectItem key={p} value={p}>{p}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">Consumo do solado (par/par)</Label>
                <NumberInput
                  value={form.sole_material || form.sole_group_id || form.primary_sole_id ? 1 : 0}
                  onChange={() => undefined}
                  className="mt-1 h-9 text-sm"
                  step="1"
                  decimals={0}
                  disabled
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  1 par completo (pé esquerdo + pé direito) para cada par de calçado.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3 items-end pt-2 border-t border-border/40">
              <div>
                <Label className="text-xs text-muted-foreground flex items-center gap-2">
                  NCM da ficha
                  {form.ncm && /^\d{8}$/.test(form.ncm) ? (
                    <Badge variant="outline" className="h-4 text-xs font-mono">válido</Badge>
                  ) : form.ncm ? (
                    <Badge variant="outline" className="h-4 text-xs bg-warning/10 text-warning border-warning/30">precisa 8 dígitos</Badge>
                  ) : (
                    <Badge variant="outline" className="h-4 text-xs bg-warning/10 text-warning border-warning/30">obrigatório p/ NF-e</Badge>
                  )}
                </Label>
                <Input
                  value={form.ncm || ''}
                  onChange={e => updateField('ncm', e.target.value.replace(/\D/g, '').slice(0, 8))}
                  placeholder="8 dígitos — ex: 64022000"
                  className="mt-1 h-9 text-sm font-mono"
                  maxLength={8}
                />
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9"
                disabled={!form.sole_group_id && !form.shoe_category}
                onClick={async () => {
                  const { data: suggested } = await supabase.rpc('suggest_ncm_for_sheet', {
                    p_sole_group_id: form.sole_group_id || null,
                    p_primary_sole_id: null,
                    p_shoe_category: form.shoe_category || null,
                  });
                  if (suggested && /^\d{8}$/.test(String(suggested))) {
                    updateField('ncm', String(suggested));
                    flashField('ncm');
                    toast.success(`NCM ${suggested} preenchido com base no solado/categoria`);
                  } else {
                    toast.warning('Nenhuma sugestão de NCM encontrada — solado sem histórico e categoria desconhecida.');
                  }
                }}
              >
                Sugerir do solado
              </Button>
            </div>
            <p className="text-xs text-muted-foreground -mt-2">
              O NCM é definido principalmente pelo solado. Quando você troca o solado acima, o campo é preenchido automaticamente com o NCM da última ficha cadastrada para esse solado.
            </p>
            {form.sole_material && (
              <SoleClassificationBadge
                groupId={form.sole_group_id || ''}
                soleMaterial={form.sole_material}
                process={form.sole_process || ''}
                products={products || []}
              />
            )}
            {!form.sole_material && (
              <div className="flex items-center gap-2 p-2 rounded-md bg-warning/10 border border-warning/30">
                <AlertTriangle className="h-3.5 w-3.5 text-warning" />
                <span className="text-xs text-warning">
                  Defina o grupo de solado para habilitar o preenchimento automático de palmilha e forração.
                </span>
              </div>
            )}
          </div>

          {/* Regra padrão: sandália preta → solado preto, demais cores → solado caramelo */}
          <div className="rounded-lg border bg-card p-4 space-y-4">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-primary" />
              <h3 className="text-sm font-semibold">Especificações por Componente</h3>
            </div>
            {/* ⚠ NÃO afirme uma unidade única aqui. Este parágrafo dizia "informe a
                área consumida em dm² por par" e ficava logo acima da grade do
                Cabedal — que desde 12/10/2026 mostra a unidade do ITEM. Com um
                elástico selecionado a tela se contradizia: o parágrafo pedia dm²
                e o cabeçalho logo abaixo dizia m/par. A unidade concreta sai de
                `resolveConsumptionUnit`, por bloco; aqui descreve-se a REGRA. */}
            <p className="text-xs text-muted-foreground">
              Defina o grupo de material para cada componente. O consumo é sempre <strong className="text-foreground">por par</strong>, na unidade do item selecionado:
              material cortado de bobina (napa, couro) entra em <strong className="text-foreground">dm²/par</strong> e o sistema converte pela largura da ficha de componente;
              material linear direto (elástico, tira) entra na <strong className="text-foreground">própria unidade de estoque</strong>, sem conversão.
            </p>

            {/* Helper: unidade do grupo via 1º produto ativo do grupo */}
            {(() => null)()}

            {/* Materiais Técnicos (Cabedal, Forro, Palmilha) */}
            <div className="space-y-6">
              {/* Cabedal */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Layers className="h-3.5 w-3.5 text-amber-600" />
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Cabedal</span>
                  </div>
                  {(() => {
                    const ups = (form as any).upper_consumption_per_size || {};
                    const vals = Object.values(ups).map(Number).filter((v: number) => v > 0);
                    const avg = vals.length ? vals.reduce((a: number, b: number) => a + b, 0) / vals.length : (Number(form.upper_consumption) || 0);
                    const complete = !!form.upper_material && avg > 0;
                    return complete ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-[11px] font-medium text-success">
                        <CheckCircle className="h-3 w-3" weight="fill" /> Completo
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-[11px] font-medium text-warning">
                        <AlertTriangle className="h-3 w-3" weight="fill" /> {!form.upper_material ? 'Falta material' : 'Falta consumo'}
                      </span>
                    );
                  })()}
                </div>
                 {isSoleFachetado && (
                   <div className="p-3 border border-warning/30 bg-warning/10 rounded-lg space-y-2 animate-in fade-in slide-in-from-left-2 duration-300">
                     <div className="flex items-center gap-2">
                       <div className="h-5 w-5 rounded bg-warning/15 flex items-center justify-center">
                         <Wand2 className="h-3 w-3 text-warning" />
                       </div>
                       <Label className="text-xs font-bold text-warning">Forração de Salto (Fachete)</Label>
                     </div>
                     {/* Material do fachete é escolha da REFERÊNCIA (mig 20270101035400):
                         vence o grupo cadastrado no solado e entra no débito como
                         a linha "Fachete". O consumo (dm²/par por numeração)
                         continua sendo do solado. */}
                     <div className="rounded-md border bg-background/70 p-3 space-y-2">
                       <div className="flex flex-wrap items-center justify-between gap-2">
                         <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Material do fachete</p>
                         {(form.fachete_material || '').trim() ? (
                           <span className="inline-flex items-center gap-1 rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-[11px] font-medium text-success">
                             <CheckCircle className="h-3 w-3" weight="fill" /> Preenchido
                           </span>
                         ) : (
                           <span className="inline-flex items-center gap-1 rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-[11px] font-medium text-warning">
                             <AlertTriangle className="h-3 w-3" weight="fill" /> Falta material
                           </span>
                         )}
                       </div>
                       <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2 items-end">
                         <GroupMaterialSelect
                           label="Grupo de material do fachete"
                           value={form.fachete_material || ''}
                           onChange={v => updateField('fachete_material', v)}
                         />
                         {(form.fachete_material || '').trim() && (
                           <Button
                             variant="ghost"
                             size="icon"
                             aria-label="Limpar material do fachete"
                             className="h-9 w-9 text-destructive hover:text-destructive"
                             onClick={() => updateField('fachete_material', '')}
                           >
                             <Trash2 className="h-4 w-4" />
                           </Button>
                         )}
                       </div>
                       {!(form.fachete_material || '').trim() && (
                         <p className="text-xs text-warning">
                           Sem material escolhido, o débito usa{' '}
                           <strong>{facheteMaterialGroup?.name || form.lining_material || 'nenhum material'}</strong>
                           {facheteMaterialGroup?.name ? ' (padrão do solado)' : form.lining_material ? ' (forração da ficha)' : ' — o fachete NÃO será debitado'}.
                         </p>
                       )}
                       <p className="text-xs text-muted-foreground">
                         A cor segue a forração do PV. O consumo por numeração vem do solado{' '}
                         (<Link to="/solados?tab=consumos" className="underline">Solados → Consumos</Link>) e é debitado na finalização da OP.
                       </p>
                     </div>
                     {/* A trava do fachete MUDOU DE LUGAR (21/08/2026): agora vive
                         no diálogo da variante, junto de Cabedal e Forração, em
                         "Componentes que seguem esta variante". Aqui ela era a
                         terceira perna do no-op silencioso — quem cadastrava a
                         variante estava noutra aba e não achava esta caixa. Só o
                         estado atual é exibido; a edição é lá. */}
                     {((materialVariantsBySheet as any)?.get?.(sheet?.id) || []).length > 0 && (
                       <p className="rounded-md border border-border/60 bg-background/60 px-2 py-1.5 text-[11px] leading-snug text-muted-foreground">
                         <strong className="text-foreground">
                           {(form as any).variant_drives_fachete
                             ? 'O fachete segue o material da variante vendida.'
                             : 'O fachete usa sempre o grupo cadastrado no solado.'}
                         </strong>{' '}
                         Para mudar, abra a aba <strong>Variantes</strong> e edite
                         "Componentes que seguem esta variante" — a decisão vale para
                         todas as variantes desta ficha.
                       </p>
                     )}
                   </div>
                 )}
              {(() => {
                // Resolve a unidade de CONSUMO de um grupo (pra label da grade).
                // Prioridade (consumo NÃO é dimensão da peça):
                //   1) group.consumption_unit  — UoM canônica de consumo, quando cadastrada
                //   2) product.unit (variante ativa do grupo) — unidade de estoque real
                //   3) storedUnit (cache salvo na ficha)
                //   4) group.dimensions_unit — ÚLTIMO recurso; é dimensão física (largura
                //      de bobina, espessura, diâmetro), NÃO unidade de consumo. Antes
                //      estava em #2 e quebrava grupos como "Ilhós 51" (dimensions_unit=mm
                //      por causa do diâmetro físico) cujos produtos vendem por 'un'.
                //   5) 'un' default
                // Fonte ÚNICA, extraída pra `@/lib/materialUnit` (testável por
                // comportamento — este arquivo tem 5.5k linhas e o resolvedor
                // ficava intestável aqui dentro). Ela espelha o motor: a largura
                // sai da FICHA DE COMPONENTE, igual a `get_material_conversion_info`.
                //
                // ⚠ A versão anterior morava aqui e tratava QUALQUER `width > 0`
                // do GRUPO como sinal de bobina. Com isso o ELÁSTICO ESPECIAL G
                // (fita de 25 mm, SKU próprio vendido a metro) era rotulado
                // 'dm²/par' — e o motor ainda dividia 1,37 por 2,5, debitando
                // 0,548 m/par. Ver ROLL_WIDTH_FLOOR_MM em materialConsumption.ts.
                const resolveUnitFor = (groupName?: string | null, storedUnit?: string, groupId?: string | null) =>
                  resolveConsumptionUnit(groupName, groups, products, componentSheets, { groupId, storedUnit });
                const getUnitForGroupName = (groupName: string, storedUnit?: string): string =>
                  resolveUnitFor(groupName, storedUnit).unit;
                // Aviso do quebra-silencioso nº 1: material de ÁREA (napa/couro,
                // cortado de bobina) cujo grupo NÃO tem largura cadastrada → o consumo
                // (gravado em dm²/par) não converte pra metro e infla ~100× no
                // PV/custeio. Detecta: produto linear (m/cm) + sinal de bobina
                // (consumption_unit de área OU comprimento de rolo) + largura ausente.
                // Materiais lineares NATIVOS (elástico, tira) NÃO disparam.
                // Dispara quando o material é tratado como ÁREA (dm²/par) mas não
                // há largura cadastrada pra converter — aí o consumo sai ~100×
                // inflado no PV/custeio.
                //
                // ⚠ Lê a largura pelo RESOLVEDOR (ficha de componente), não por
                // `product_groups.dimensions_width`. Com a leitura antiga a NAPA
                // PALHA (grupo 0, ficha 1370) mostrava "Sem largura cadastrada"
                // ao lado do texto que diz que o sistema divide pela largura da
                // ficha — dois avisos contraditórios na mesma tela.
                const cabedalWidthWarning = (groupName?: string, groupId?: string | null): boolean => {
                  if (!(groupName || '').trim() && !groupId) return false;
                  const r = resolveUnitFor(groupName, undefined, groupId);
                  return r.basis === 'roll_area' && r.widthMm <= 0;
                };
                // Largura estreita COM comprimento de rolo na mesma ficha: quase
                // sempre é um zero a menos (137 em vez de 1370). Como o material
                // passa a ser classificado como linear direto, o consumo sai 137×
                // — e nenhum outro aviso pega, porque a largura não está vazia.
                const cabedalNarrowWidthWarning = (groupName?: string, groupId?: string | null): string | null => {
                  if (!(groupName || '').trim() && !groupId) return null;
                  const r = resolveUnitFor(groupName, undefined, groupId);
                  if (r.basis !== 'native_linear' || r.widthMm <= 0) return null;
                  const g: GroupLike | undefined | null = (groupId ? (groups || []).find((x: GroupLike) => x.id === groupId) : null)
                    || (groups || []).find((x: GroupLike) => (x.name || '').trim() === (groupName || '').trim());
                  const lengthMm = Number(g?.dimensions_length) || 0;
                  return lengthMm >= 400 ? `${r.widthMm} mm` : null;
                };
                const renderWidthWarn = (groupName?: string, groupId?: string | null) => {
                  if (cabedalWidthWarning(groupName, groupId)) {
                    return (
                      <div className="mt-1.5 flex items-start gap-1.5 rounded-md border border-warning/30 bg-warning/10 px-2 py-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning mt-0.5" weight="fill" />
                        <span className="text-[11px] leading-snug text-warning">
                          Sem largura cadastrada — o consumo pode inflar ~100×. Cadastre a largura em <strong>Materiais → Ficha de Componente (Dimensões)</strong>.
                        </span>
                      </div>
                    );
                  }
                  const narrow = cabedalNarrowWidthWarning(groupName, groupId);
                  if (!narrow) return null;
                  return (
                    <div className="mt-1.5 flex items-start gap-1.5 rounded-md border border-warning/30 bg-warning/10 px-2 py-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning mt-0.5" weight="fill" />
                      <span className="text-[11px] leading-snug text-warning">
                        Largura de <strong>{narrow}</strong> com comprimento de bobina cadastrado — confira se não falta um zero.
                        Abaixo de 400 mm o material é tratado como linear direto (sem conversão de área).
                      </span>
                    </div>
                  );
                };

                // A trava por componente do MATERIAL PRINCIPAL da variante saiu
                // DAQUI em 21/08/2026 e passou a viver no diálogo da variante
                // (aba Variantes), junto com a escolha do material principal.
                //
                // ⚠ NÃO recriar esta caixa aqui. Ela era metade de uma duplicação:
                // o mesmo `variant_drives_*` editável em duas abas, com semânticas
                // diferentes — esta ignorava os pinos por componente, a do diálogo
                // desabilita quando há pino. Só um lugar edita a decisão.
                const sheetHasVariants = ((materialVariantsBySheet as any)?.get?.(sheet?.id) || []).length > 0;
                const renderVariantDrivesToggle = (
                  field: 'variant_drives_upper' | 'variant_drives_lining',
                  componentLabel: string,
                ) => {
                  if (!sheetHasVariants) return null;
                  const on = !!(form as any)[field];
                  return (
                    <p className="mt-1.5 rounded-md border border-border/60 bg-muted/20 px-2 py-1.5 text-[11px] leading-snug text-muted-foreground">
                      <strong className="text-foreground">
                        {on
                          ? `${componentLabel} segue o material da variante vendida.`
                          : `${componentLabel} usa sempre o material cadastrado aqui.`}
                      </strong>{' '}
                      Para mudar, abra a aba <strong>Variantes</strong> e edite
                      "Componentes que seguem esta variante".
                    </p>
                  );
                };
                // Tamanhos numéricos individuais (35, 36, 37...) e a versão
                // com conjugações aplicadas (substitui 23,24 → "23/24" quando
                // o solado tem conjugação cadastrada). Usar a lista conjugada
                // pra renderizar a grade — assim o user só preenche 1 célula
                // por conjugação, alinhada com o débito de estoque (que usa
                // get_sole_size_key() pra resolver o key conjugado).
                const cabedalSizesNumeric = parseSizesFromRange(form.sizes, form.shoe_category);
                const cabedalSizes: (string | number)[] = soleSizeKeys.length > 0
                  ? soleSizeKeys
                  : cabedalSizesNumeric;

                // Renderiza a grade de consumo por numeração. A unidade é um
                // RÓTULO recebido pronto (ver resolveConsumptionUnit): dm²/par
                // pra material cortado de bobina, unidade de estoque do item pra
                // material linear direto. Nada aqui calcula com ela.
                // showPerFoot: readout "= X/pé" junto da média — guard anti-deriva
                // pé×par do CABEDAL (spec consumo-cabedal-padrao-par). O canônico é
                // POR PAR; o readout é só referência visual pra quem mede 1 peça.
                const renderSizeGrid = (
                  perSize: Record<string, number>,
                  unit: string,
                  onChangeGrid: (newPerSize: Record<string, number>) => void,
                  highlightColor: 'amber' | 'primary' | 'emerald' = 'primary',
                  showPerFoot = false,
                ) => {
                  const colorClass = highlightColor === 'emerald'
                    ? 'border-success/30'
                    : highlightColor === 'amber'
                    ? 'border-warning/30'
                    : 'border-primary/30';
                  const filledVals = cabedalSizes.map(s => Number(perSize[String(s)] || 0)).filter(v => v > 0);
                  const avg = filledVals.length > 0 ? (filledVals.reduce((a, b) => a + b, 0) / filledVals.length) : 0;
                  return (
                    <div className={`mt-2 p-2.5 rounded-md border bg-muted/30 ${colorClass}`}>
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground/80">
                          Por numeração
                        </span>
                        {/* Esta grade pertence ao material exibido no bloco atual.
                            Tiras habilitadas têm grades próprias na aba de Aviamento
                            e não escondem mais a média do Cabedal. */}
                        <span className="text-xs text-muted-foreground">
                          Média <strong className="tabular-nums text-foreground">{avg.toFixed(4)}</strong> {unit}/par
                          {showPerFoot && avg > 0 && (
                            <span className="ml-1.5 text-muted-foreground/70 tabular-nums">= {(avg / 2).toFixed(4)} {unit}/pé</span>
                          )}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {cabedalSizes.map(size => {
                          const sizeKey = String(size);
                          return (
                            <div key={size} className="flex flex-col items-center gap-0.5">
                              <span className="text-xs font-mono text-muted-foreground">{size}</span>
                              <NumberInput
                                value={perSize[sizeKey] || 0}
                                onChange={v => {
                                  const next = { ...perSize, [sizeKey]: v };
                                  onChangeGrid(next);
                                }}
                                className="w-[58px] h-8 text-xs text-center tabular-nums"
                                placeholder="0"
                                step="0.0001"
                              />
                            </div>
                          );
                        })}
                        <div className="flex flex-col gap-1 self-end">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-8 text-xs"
                            title="Preenche a grade com a numeração do solado (não sobrescreve valores já digitados)"
                            onClick={async () => {
                              const grid = await fetchSoleGradeForCabedal();
                              if (grid) {
                                // Preserve existing values, only fill empty sizes from sole template
                                const merged = { ...grid, ...perSize };
                                onChangeGrid(merged);
                                toast.success("Grade do solado aplicada. Preencha os consumos por numeração.");
                              }
                            }}
                          >
                            <RefreshCw className="h-3 w-3 mr-1" /> Puxar Grade do Solado
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-8 text-xs"
                            title="Copia o valor do 1º número preenchido para todas as numerações"
                            onClick={() => {
                              const firstFilled = cabedalSizes.map(s => perSize[String(s)] || 0).find(v => v > 0);
                              if (!firstFilled || firstFilled <= 0) {
                                toast.info("Preencha o primeiro número antes de replicar.");
                                return;
                              }
                              const next: Record<string, number> = {};
                              cabedalSizes.forEach(s => { next[String(s)] = firstFilled; });
                              onChangeGrid(next);
                            }}
                          >
                            Replicar 1º
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                };

                return (
                  <>
                    <div className="space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-4 items-end">
                        <GroupMaterialSelect
                          label="Material 1 (Principal)"
                          value={form.upper_material}
                          onChange={v => {
                            applyUpperMaterialGroup(v);
                            autoFillConsumption(v, 'upper_material');
                          }}
                          // Callback estrutural opcional do seletor hierárquico. O
                          // onChange acima mantém compatibilidade pelo nome; este
                          // confirma o UUID estável da folha selecionada. O helper
                          // é idempotente porque o seletor dispara os dois callbacks.
                          onGroupSelect={(group) => applyUpperMaterialGroup(group.name, group.id)}
                        />
                        {form.upper_material && (
                          <Button variant="ghost" size="icon" aria-label="Limpar material do cabedal" className="h-9 w-9 text-destructive hover:text-destructive" onClick={clearUpperMaterial}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        )}
                      </div>

                      {renderWidthWarn(form.upper_material, form.upper_material_group_id)}
                      {renderVariantDrivesToggle('variant_drives_upper', 'Cabedal')}

                      {/* Item específico (pin de SKU) do Cabedal Material 1 — opcional.
                          Fixa o produto exato pro débito (vence a cor do PV; perde só pra
                          variante). Em branco = resolve pela cor do PV. Auditoria 2026-06-28. */}
                      {form.upper_material && (() => {
                        const grp = upperMaterialGroup;
                        const itemsOfGroup = grp ? (products || []).filter((p: any) => p.group_id === grp.id) : [];
                        const activeItems = itemsOfGroup.filter((p: any) => p.active);
                        const pinId = (form as any).upper_material_product_id || '__none__';
                        const pinOrphanInactive = pinId !== '__none__' && !activeItems.some((p: any) => p.id === pinId) && itemsOfGroup.some((p: any) => p.id === pinId);
                        return (
                          <div className="mt-2">
                            <Label className="text-xs text-muted-foreground">
                              Item específico <span className="text-muted-foreground/60">(opcional — débito exato)</span>
                            </Label>
                            <Select
                              value={pinId}
                              onValueChange={(v) => updateField('upper_material_product_id' as any, v === '__none__' ? null : v)}
                            >
                              <SelectTrigger className="h-8 text-xs mt-1"><SelectValue placeholder="Resolver pela cor (padrão)" /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__none__" className="text-xs">Resolver pela cor (padrão)</SelectItem>
                                {activeItems.map((p: any) => (
                                  <SelectItem key={p.id} value={p.id} className="text-xs">
                                    {p.name}{p.color ? ` (${p.color})` : ''} [{p.unit || 'un'}]
                                  </SelectItem>
                                ))}
                                {pinOrphanInactive && (
                                  <SelectItem value={pinId} className="text-xs">
                                    {(itemsOfGroup.find((p: any) => p.id === pinId)?.name) || 'Produto'} (inativo)
                                  </SelectItem>
                                )}
                              </SelectContent>
                            </Select>
                            {(form as any).upper_material_product_id ? (
                              <p className="text-xs text-success mt-1">Débito fixo neste item (ignora a cor do PV).</p>
                            ) : activeItems.length === 1 ? (
                              <p className="text-xs text-muted-foreground mt-1">Grupo tem 1 produto — o débito já é determinístico.</p>
                            ) : null}
                          </div>
                        );
                      })()}

                      {/* Tabela de consumo por numeração INLINE — quando o cabedal é
                          selecionado, o usuário precisa preencher quanto consome
                          de material por par em cada tamanho. Antes essa tabela
                          ficava lá embaixo numa seção separada e o usuário não
                          achava. Renderiza imediatamente após o seletor.
                          (A tabela completa multi-material ainda aparece abaixo
                          como cross-check.) */}
                      {form.upper_material && (() => {
                        // A unidade do Cabedal é DERIVADA do item selecionado —
                        // nunca mais um literal. Napa/couro (bobina) segue em
                        // dm²/par; material linear direto (elástico, tira: SKU
                        // próprio vendido a metro) usa a unidade de estoque dele.
                        // Decisão do dono 12/10/2026. O "POR PAR (não por pé)"
                        // continua travado — era isso que a spec
                        // consumo-cabedal-padrao-par protegia, nunca o "é área".
                        const upperUnit = resolveUnitFor(
                          form.upper_material,
                          undefined,
                          form.upper_material_group_id,
                        );
                        // A frase que EXPLICA a unidade só aparece quando as 3
                        // queries que a decidem já chegaram. São useQuery
                        // independentes (products, componentSheets, groups) e,
                        // carregando, o resolvedor via só parte do cadastro —
                        // a tela afirmava "sem conversão" pra napa por um instante.
                        // O rótulo da unidade pode esperar; uma instrução errada, não.
                        const unitReady = (groups || []).length > 0
                          && (products || []).length > 0
                          && Array.isArray(componentSheets);
                        const isRollArea = upperUnit.basis === 'roll_area';
                        // "= X/pé" é guard anti-deriva pé×par e só faz sentido em
                        // grandeza contínua: dividir contagem discreta por 2 daria
                        // "0,5 un/pé", que não quer dizer nada.
                        const showPerFoot = upperUnit.basis !== 'count';
                        return (
                        <div>
                          <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                            Consumo de Cabedal por Numeração — POR PAR ({upperUnit.unit}/par, não por pé)
                          </Label>
                          <p className="text-xs text-muted-foreground mt-0.5 mb-1.5">
                            Informe o <strong className="text-foreground">consumo do par (2 pés)</strong> número a número, sempre em {upperUnit.unit}.
                            {unitReady && (isRollArea
                              ? ' É área por par — o sistema divide pela largura cadastrada na ficha de componente para chegar na unidade de estoque.'
                              : upperUnit.basis === 'native_linear'
                                ? ' É material linear direto (SKU próprio) — entra no estoque exatamente neste valor, sem conversão.'
                                : '')}
                            {' '}A média alimenta o custo do PV.
                          </p>
                          {renderSizeGrid(
                            form.upper_consumption_per_size || {},
                            upperUnit.unit,
                            (newPerSize) => {
                              updateField('upper_consumption_per_size', newPerSize);
                              const filled = Object.values(newPerSize).filter(value => Number(value) > 0);
                              if (filled.length > 0) {
                                const avg = filled.reduce((sum, value) => sum + Number(value), 0) / filled.length;
                                updateField('upper_consumption', Math.round(avg * 10000) / 10000);
                              }
                            },
                            'amber',
                            showPerFoot, // readout "= X/pé" anti-deriva pé×par
                          )}
                        </div>
                        );
                      })()}

                      {/* Corte a fio (2026-06-12): cabedal sem costura — não
                          gera a ficha de operador "Costura Cabedal". Só camada
                          de impressão; não altera fluxo/ondas de produção. */}
                      <div className="flex items-center justify-between gap-3 p-3 rounded-lg border bg-muted/30">
                        <div className="space-y-0.5">
                          <Label htmlFor="upper-corte-a-fio" className="text-sm font-medium">
                            Corte a fio (cabedal sem costura)
                          </Label>
                          <p className="text-xs text-muted-foreground">
                            Quando ativo, o cabedal sai do corte com borda crua (sem costura) —
                            a ficha de operador "Costura Cabedal" não é gerada para este modelo.
                          </p>
                        </div>
                        <Switch
                          id="upper-corte-a-fio"
                          checked={!!(form as any).upper_corte_a_fio}
                          onCheckedChange={v => updateField('upper_corte_a_fio' as any, !!v)}
                        />
                      </div>
                      {/* Peças/par (2026-09-23): a costureira conta peças físicas,
                          não pares. Default 2; SP201 e similares cadastram 4. */}
                      <div className="space-y-1.5 p-3 rounded-lg border bg-muted/30">
                        <Label htmlFor="upper-sewing-pieces" className="text-sm font-medium">
                          Peças de cabedal por par
                        </Label>
                        <p className="text-xs text-muted-foreground">
                          Quantas peças o operador costura em cada par. Sai na ficha
                          "Costura Cabedal" como total = pares × este valor. Não altera
                          consumo nem estoque.
                        </p>
                        <Input
                          id="upper-sewing-pieces"
                          type="number"
                          min={1}
                          max={24}
                          step={1}
                          className="h-9 w-24"
                          disabled={!!(form as any).upper_corte_a_fio}
                          value={Number((form as any).upper_sewing_pieces_per_pair) > 0
                            ? Number((form as any).upper_sewing_pieces_per_pair)
                            : 2}
                          onChange={e => {
                            const n = Math.round(Number(e.target.value));
                            if (!Number.isFinite(n)) return;
                            updateField(
                              'upper_sewing_pieces_per_pair' as any,
                              Math.min(24, Math.max(1, n)),
                            );
                          }}
                        />
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Baixa de estoque: cabedal no início de <strong className="text-foreground">Corte Cabedal</strong>.
                      </p>

                      {/* Cola padrão de dublagem — só quando o cabedal é composto. */}
                      {form.upper_material_group_id && (
                        <DublagemGlueSelect
                          compositeGroupId={form.upper_material_group_id}
                          value={form.dublagem_glue_id || null}
                          onChange={(glueId) => updateField('dublagem_glue_id', glueId)}
                        />
                      )}
                    </div>

                    {/* Acessórios alternativos de cabedal removidos da UI conforme decisão
                        do usuário: cada referência tem APENAS um material principal.
                        Variações de material (Napa, Santorini, …) são gerenciadas em
                        Variantes de Material (não como acessórios). Mantemos render
                        condicional só pra fichas legacy que ainda têm dados gravados —
                        em fichas novas o array fica vazio e nada renderiza. */}
                    {false && (form.components_accessories || []).map((extra: any, rawIdx: number) => ({ extra, rawIdx })).filter(({ extra }) => extra.material !== undefined && !extra.id && !extra.mandatory).map(({ extra, rawIdx }, displayIdx) => {
                      const unit = getUnitForGroupName(extra.material || '', extra.material_unit);
                      return (
                        <div key={rawIdx} className="space-y-2 border-l-2 border-primary/30 pl-3">
                          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-4 items-end">
                            <GroupMaterialSelect
                              label={`Opção ${displayIdx + 2}`}
                              value={extra.material || ''}
                              onChange={v => {
                                const arr = [...(form.components_accessories || [])];
                                const grp = (groups || []).find((x: any) => (x.name || '').trim() === v.trim());
                                const resolvedProd = grp
                                  ? ((products || []).find((p: any) => p.group_id === grp.id && p.active && (p.unit || '').trim())
                                     || (products || []).find((p: any) => p.group_id === grp.id && (p.unit || '').trim()))
                                  : null;
                                // Prioriza UoM canónica do grupo (consumption_unit/dimensions_unit)
                                // sobre o unit do produto — variantes podem estar mal cadastradas.
                                const material_unit =
                                  ((grp as any)?.consumption_unit || '').toString().trim()
                                  || ((grp as any)?.dimensions_unit || '').toString().trim()
                                  || (resolvedProd?.unit || '').trim()
                                  || undefined;
                                arr[rawIdx] = { ...arr[rawIdx], material: v, ...(material_unit ? { material_unit } : {}) };
                                updateField('components_accessories', arr);
                              }}
                            />
                            <Button variant="ghost" size="icon" aria-label="Remover componente" className="h-9 w-9 text-destructive hover:text-destructive" onClick={() => {
                              const arr = [...(form.components_accessories || [])];
                              arr.splice(rawIdx, 1);
                              updateField('components_accessories', arr);
                            }}>
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                               {extra.material && renderSizeGrid(
                                 extra.consumption_per_size || {},
                                 unit,
                                 (next) => {
                              const arr = [...(form.components_accessories || [])];
                              const vals = Object.values(next).filter((v: any) => Number(v) > 0).map(Number);
                              const avg = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
                              arr[rawIdx] = { ...arr[rawIdx], consumption_per_size: next, consumption: Number(avg.toFixed(4)) };
                              updateField('components_accessories', arr);
                            },
                            'primary',
                          )}
                        </div>
                      );
                    })}

                    {/* Materiais mandatórios também ocultos — pertencem a outro
                        local (Materiais Padrão do Solado: cola, palmilha, linha). */}
                    {/* Componentes Extras do Cabedal — cada um soma ao consumo principal
                        (mandatory=true → débito independente, não substitui o cabedal).
                        Ex: Napa principal (dm²) + Elástico Traseiro 6mm (m) +
                        Elástico Frente 8mm (m) + Tira reforço (m) + Sobra de napa
                        de outra espessura (NAPA CONHAQUE 1.2 além da 1.0).
                        Cada componente tem label livre pra distinguir na ficha. */}
                    <div className="mt-3 pt-3 border-t border-dashed border-amber-300 dark:border-amber-800">
                      <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2">
                          <Plus className="h-3.5 w-3.5 text-amber-600" />
                          <span className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                            Materiais do Cabedal
                          </span>
                          <span className="text-xs text-muted-foreground">
                            · vários materiais, inclusive sobra de napa de outra espessura; cada um debita estoque
                          </span>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 gap-1.5 text-xs"
                          onClick={() => {
                            const arr = [...(form.components_accessories || [])];
                            arr.push({ material: '', mandatory: true, leftover: false, label: '', consumption: 0, consumption_per_size: {} });
                            updateField('components_accessories', arr);
                          }}
                        >
                          <Plus className="h-3 w-3" /> Adicionar Material
                        </Button>
                      </div>

                      {(() => {
                        const mandatoryItems = (form.components_accessories || []).map((extra: any, rawIdx: number) => ({ extra, rawIdx })).filter(({ extra }) => extra.mandatory === true);
                        if (mandatoryItems.length === 0) {
                          return (
                            <div className="flex items-start gap-2 rounded-md border border-dashed border-border bg-muted/20 px-3 py-2.5">
                              <Layers className="h-4 w-4 shrink-0 text-muted-foreground/60 mt-0.5" />
                              <p className="text-xs text-muted-foreground">
                                Só o <strong>Material 1</strong>. Adicione Material 2 quando o cabedal tiver elástico, reforço
                                ou <strong>sobra de napa de outra espessura</strong> (ex.: CONHAQUE 1.2 além da 1.0).
                              </p>
                            </div>
                          );
                        }
                        return mandatoryItems.map(({ extra, rawIdx }, displayIdx) => {
                          const unit = getUnitForGroupName(extra.material || '', extra.material_unit);
                          const leftover = isLeftoverCabedalExtra(extra, form);
                          const needsPin = leftover && leftoverRequiresPin(extra, form);
                          const leftoverIssue = leftover
                            ? validateCabedalLeftovers([extra], form)[0]
                            : null;
                          return (
                            <div key={rawIdx} className="space-y-2 border-l-2 border-amber-400/60 pl-3 mb-4">
                              {/* Material (grupo) + remover. Campo de nome livre removido —
                                  o material selecionado já identifica (Material 1, 2, 3…). */}
                              <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3 items-end">
                                <GroupMaterialSelect
                                label={`Material ${displayIdx + 2}${leftover ? ' · Sobra' : ''}`}
                                value={extra.material || ''}
                                onChange={v => {
                                  const arr = [...(form.components_accessories || [])];
                                  const grp = (groups || []).find((x: any) => (x.name || '').trim() === v.trim());
                                  const resolvedProd = grp
                                    ? ((products || []).find((p: any) => p.group_id === grp.id && p.active && (p.unit || '').trim())
                                       || (products || []).find((p: any) => p.group_id === grp.id && (p.unit || '').trim()))
                                    : null;
                                  const material_unit =
                                    ((grp as any)?.consumption_unit || '').toString().trim()
                                    || ((grp as any)?.dimensions_unit || '').toString().trim()
                                    || (resolvedProd?.unit || '').trim()
                                    || undefined;
                                  // Trocar o grupo invalida o item fixado de outro grupo.
                                  const prevGrpName = (arr[rawIdx]?.material || '').trim();
                                  const clearPin = prevGrpName !== v.trim();
                                  const nextExtra = {
                                    ...arr[rawIdx], material: v, mandatory: true, label: v,
                                    leftover: false,
                                    ...(material_unit ? { material_unit } : {}),
                                    ...(clearPin ? { product_id: null, product_name: null } : {}),
                                  };
                                  nextExtra.leftover = isLeftoverCabedalExtra(nextExtra, form);
                                  if (nextExtra.leftover) nextExtra.label = `Sobra · ${v}`;
                                  arr[rawIdx] = nextExtra;
                                  updateField('components_accessories', arr);
                                }}
                                />
                                <Button variant="ghost" size="icon" aria-label="Remover componente" className="h-9 w-9 text-destructive hover:text-destructive" onClick={() => {
                                  const arr = [...(form.components_accessories || [])];
                                  arr.splice(rawIdx, 1);
                                  updateField('components_accessories', arr);
                                }}>
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>

                              {leftover && (
                                <p className="text-xs text-amber-700 dark:text-amber-400">
                                  Sobra de outra espessura — soma ao Material 1 e debita o SKU próprio. Não substitui a napa principal.
                                </p>
                              )}

                              {renderWidthWarn(extra.material)}

                              {/* Linha 2b: Item específico. Sobra do mesmo grupo exige pin;
                                  em branco = resolve pela cor do PV (padrão). */}
                              {extra.material && (() => {
                                const grp = (groups || []).find((x: any) => (x.name || '').trim() === (extra.material || '').trim());
                                const itemsOfGroup = grp ? (products || []).filter((p: any) => p.group_id === grp.id && p.active) : [];
                                return (
                                  <div>
                                    <Label className="text-xs text-muted-foreground">
                                      Item específico {needsPin
                                        ? <span className="text-destructive">(obrigatório na sobra do mesmo grupo)</span>
                                        : <span className="text-muted-foreground/60">(opcional — débito exato)</span>}
                                    </Label>
                                    <Select
                                      value={extra.product_id || '__none__'}
                                      onValueChange={(v) => {
                                        const arr = [...(form.components_accessories || [])];
                                        if (v === '__none__') {
                                          arr[rawIdx] = { ...arr[rawIdx], product_id: null, product_name: null };
                                        } else {
                                          const prod = itemsOfGroup.find((p: any) => p.id === v);
                                          arr[rawIdx] = { ...arr[rawIdx], product_id: v, product_name: prod?.name || '' };
                                        }
                                        updateField('components_accessories', arr);
                                      }}
                                    >
                                      <SelectTrigger className="h-8 text-xs mt-1">
                                        <SelectValue placeholder={needsPin ? 'Escolher o SKU da sobra' : 'Resolver pela cor (padrão)'} />
                                      </SelectTrigger>
                                      <SelectContent>
                                        {!needsPin && (
                                          <SelectItem value="__none__" className="text-xs">Resolver pela cor (padrão)</SelectItem>
                                        )}
                                        {itemsOfGroup.map((p: any) => (
                                          <SelectItem key={p.id} value={p.id} className="text-xs">
                                            {p.name}{p.color ? ` (${p.color})` : ''} [{p.unit || 'un'}]
                                          </SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                    {extra.product_id && (
                                      <p className="text-xs text-success mt-1">
                                        Débito fixo neste item (ignora a cor do PV).
                                      </p>
                                    )}
                                    {leftoverIssue && (
                                      <p className="text-xs text-destructive mt-1">{leftoverIssue.message}</p>
                                    )}
                                  </div>
                                );
                              })()}

                              {/* Linha 3: Grade de consumo por numeração — MESMA lógica da
                                  Opção 1 (cabedal principal): cabeçalho + grade compartilhada
                                  (Puxar Grade do Solado / Replicar 1º / Média) + a média
                                  alimenta o custo do PV. */}
                              {extra.material && (
                                <div>
                                  <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                                    Consumo do Material {displayIdx + 2} por Numeração ({unit}/par)
                                  </Label>
                                  <p className="text-xs text-muted-foreground mt-0.5 mb-1.5">
                                    Preencha o consumo número a número. A média alimenta o custo do PV automaticamente.
                                  </p>
                                  {renderSizeGrid(
                                    extra.consumption_per_size || {},
                                    unit,
                                    (next) => {
                                      const arr = [...(form.components_accessories || [])];
                                      const vals = Object.values(next).filter((v: any) => Number(v) > 0).map(Number);
                                      const avg = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
                                      arr[rawIdx] = { ...arr[rawIdx], consumption_per_size: next, consumption: Number(avg.toFixed(4)), mandatory: true };
                                      updateField('components_accessories', arr);
                                    },
                                    'amber',
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        });
                      })()}
                    </div>
                    {/* ── Forração (forro do cabedal) ──
                        A ficha escolhe só o GRUPO/cor do material. As cores vêm dos
                        produtos deste grupo (mapa "Cor da Forração por Cor de Cabedal"
                        + débito por cor). O CONSUMO por número saiu daqui em 2026-07-01
                        e vive no SOLADO (Solados → Consumos → "Forro do Cabedal"), único
                        por referência — o motor lê `sole_technical_specs.lining_consumption_dm2`. */}
                    <div className="space-y-2 pt-2 border-t border-border/40">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Scissors className="h-3.5 w-3.5 text-purple-600" />
                          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Forração</span>
                          {form.lining_material && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                              Consumo por número no solado
                            </span>
                          )}
                        </div>
                        {form.sole_group_id && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 text-xs gap-1"
                            onClick={() => {
                              const soleId = products.find(p => p.group_id === form.sole_group_id)?.id;
                              if (soleId) autoFillFromSoleSpecs(soleId);
                              else toast.error('Não foi possível localizar o produto do solado para buscar consumos.');
                            }}
                          >
                            <RefreshCw className="h-3 w-3" /> Puxar do Solado
                          </Button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-4 items-end">
                        <GroupMaterialSelect
                          label="Grupo de material de forração"
                          value={form.lining_material}
                          onChange={v => {
                            const prev = (form.lining_material || '').trim();
                            updateField('lining_material', v);
                            if (prev !== (v || '').trim()) updateField('lining_material_product_id' as any, null);
                            autoFillConsumption(v, 'lining_material');
                          }}
                        />
                        {form.lining_material && (
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="Limpar material do forro"
                            className="h-9 w-9 text-destructive hover:text-destructive"
                            onClick={() => {
                              updateField('lining_material', '');
                              updateField('lining_material_product_id' as any, null);
                              updateField('lining_consumption', 0);
                              updateField('lining_consumption_per_size' as any, {});
                            }}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        )}
                      </div>

                      {form.has_straps && hasReferenceBaseStrapLine && !form.upper_material && !storedUpperMaterialGroupId && !form.upper_material_product_id && (
                        <p className="rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
                          Neste modelo sem cabedal, a <strong className="text-foreground">Forração é o material principal da referência</strong> e também será usada como napa-base das tiras.
                        </p>
                      )}

                      {renderWidthWarn(form.lining_material)}
                      {renderVariantDrivesToggle('variant_drives_lining', 'Forração')}

                      {/* Item específico (pin de SKU) da Forração — opcional (mesma lógica do Cabedal). */}
                      {form.lining_material && (() => {
                        const grp = (groups || []).find((x: any) => (x.name || '').trim() === (form.lining_material || '').trim());
                        const itemsOfGroup = grp ? (products || []).filter((p: any) => p.group_id === grp.id) : [];
                        const activeItems = itemsOfGroup.filter((p: any) => p.active);
                        const pinId = (form as any).lining_material_product_id || '__none__';
                        const pinOrphanInactive = pinId !== '__none__' && !activeItems.some((p: any) => p.id === pinId) && itemsOfGroup.some((p: any) => p.id === pinId);
                        return (
                          <div className="mt-2">
                            <Label className="text-xs text-muted-foreground">
                              Item específico <span className="text-muted-foreground/60">(opcional — débito exato)</span>
                            </Label>
                            <Select
                              value={pinId}
                              onValueChange={(v) => updateField('lining_material_product_id' as any, v === '__none__' ? null : v)}
                            >
                              <SelectTrigger className="h-8 text-xs mt-1"><SelectValue placeholder="Resolver pela cor (padrão)" /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__none__" className="text-xs">Resolver pela cor (padrão)</SelectItem>
                                {activeItems.map((p: any) => (
                                  <SelectItem key={p.id} value={p.id} className="text-xs">
                                    {p.name}{p.color ? ` (${p.color})` : ''} [{p.unit || 'un'}]
                                  </SelectItem>
                                ))}
                                {pinOrphanInactive && (
                                  <SelectItem value={pinId} className="text-xs">
                                    {(itemsOfGroup.find((p: any) => p.id === pinId)?.name) || 'Produto'} (inativo)
                                  </SelectItem>
                                )}
                              </SelectContent>
                            </Select>
                            {(form as any).lining_material_product_id ? (
                              <p className="text-xs text-success mt-1">Débito fixo neste item (ignora a cor do PV).</p>
                            ) : activeItems.length === 1 ? (
                              <p className="text-xs text-muted-foreground mt-1">Grupo tem 1 produto — o débito já é determinístico.</p>
                            ) : null}
                          </div>
                        );
                      })()}

                      {/* Consumo do forro do cabedal por número saiu daqui (2026-07-01):
                          é definido no SOLADO (Solados → Consumos → "Forro do Cabedal"),
                          único por referência. A ficha só define o grupo/cor. */}
                      {form.lining_material && (
                        <p className="text-[11px] text-muted-foreground mt-1 flex items-start gap-1.5">
                          <Info className="h-3.5 w-3.5 mt-px shrink-0" />
                          <span>
                            O <strong>consumo</strong> do forro é por número, definido no{' '}
                            <strong>Solado</strong> (Solados → Consumos → “Forro do Cabedal”) —
                            vale pra todas as referências que usam esse solado. Aqui você escolhe só o material.
                          </span>
                        </p>
                      )}

                      {/* Forração multi-grupo REMOVIDA (2026-07-11): 1 ficha = 1 grupo
                          de forração (regra de negócio). Vários materiais = variações
                          de material (aba Variantes). A coluna lining_materials nunca
                          foi lida por nenhum motor de consumo/débito. */}
                    </div>
                  </>
                );
              })()}
              {/* Palmilha furada (2026-10-10): só camada de impressão — liga o
                  destaque "PALMILHA FURADA" nas fichas de operador de Silk e
                  Palmilha. Não altera consumo, débito nem roteiro. */}
              <div className="flex items-center justify-between gap-3 p-3 rounded-lg border bg-muted/30">
                <div className="space-y-0.5">
                  <Label htmlFor="insole-perforated" className="text-sm font-medium">
                    Palmilha furada
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Quando ativo, as fichas de operador de Silk e de Palmilha saem com o
                    destaque "PALMILHA FURADA" para esta referência.
                  </p>
                </div>
                <Switch
                  id="insole-perforated"
                  checked={!!(form as any).insole_perforated}
                  onCheckedChange={v => updateField('insole_perforated' as any, !!v)}
                />
              </div>
              {/* Botões removidos: cada ref tem APENAS material principal de cabedal.
                  Variações de material (Napa, Santorini, …) → Tab "Variantes". */}
            </div>

            {/* Forração + Palmilha REMOVIDOS da UI (user pediu em 2026-05):
                'retirar de ficha técnica a partir de seleção de palmilha e
                de forração — tudo isso já está contido em solados'.
                Ambos os materiais vêm agora do cadastro do solado (Solados
                → Consumos → Forração/Palmilha). Os campos lining_material
                e insole_material continuam no DB pra compatibilidade com
                fichas legacy + autoFillFromSoleSpecs que popula via puxar
                do solado.
                Bloco original wrapped em {false && (...)} pra preservar
                código e reabilitar se necessário. */}
            {false && (
              <>
            <Separator />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              {/* Forro */}
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Scissors className="h-3.5 w-3.5 text-purple-600" />
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Forração</span>
                  </div>
                  {form.sole_group_id && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs gap-1"
                      onClick={() => {
                        const soleId = products.find(p => p.group_id === form.sole_group_id)?.id;
                        if (soleId) autoFillFromSoleSpecs(soleId);
                        else toast.error("Não foi possível localizar o produto do solado para buscar consumos.");
                      }}
                    >
                      <RefreshCw className="h-3 w-3" /> Puxar do Solado
                    </Button>
                  )}
                </div>
                <div className="space-y-3">
                  <GroupMaterialSelect label="Material Principal" value={form.lining_material} onChange={v => { updateField('lining_material', v); autoFillConsumption(v, 'lining_material'); }} />

                  {/* Acessórios alternativos de forração removidos. Cada ref tem
                      APENAS um material principal de forração. Botão "Outra Opção" e
                      blocos extras escondidos (mantidos no banco pra fichas legacy). */}
                </div>
              </div>

              {/* Palmilha */}
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Shield className="h-3.5 w-3.5 text-blue-600" />
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Palmilha · placa/EVA</span>
                  </div>
                  {form.sole_group_id && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs gap-1"
                      onClick={() => {
                        const soleId = products.find(p => p.group_id === form.sole_group_id)?.id;
                        if (soleId) autoFillFromSoleSpecs(soleId);
                        else toast.error("Não foi possível localizar o produto do solado para buscar consumos.");
                      }}
                    >
                      <RefreshCw className="h-3 w-3" /> Puxar do Solado
                    </Button>
                  )}
                </div>
                <div className="space-y-3">
                  <GroupMaterialSelect label="Fibra / placa" value={form.insole_material} onChange={v => { updateField('insole_material', v); autoFillConsumption(v, 'insole_material'); }} />
                  {/* Tipo de Placa removido — o SKU da fibra pinado em Solados →
                      Consumo Padrão manda no débito; a ficha só escolhe o grupo
                      como fallback quando o solado não tem pin. */}

                  {(() => {
                    const soleProd = form.sole_group_id ? products.find(p => p.group_id === form.sole_group_id) : null;
                    const mode = (soleProd as any)?.insole_mode || 'cortar';
                    if (mode === 'pronta_na_cor') {
                      return (
                        <div className="bg-blue-500/10 border border-blue-500/20 rounded-lg p-2">
                          <p className="text-xs text-blue-600 dark:text-blue-400 font-medium">
                            Modo <strong>Pronta na cor</strong> ativo: consumo automático de 1 par por unidade.
                          </p>
                        </div>
                      );
                    }
                    return null;
                  })()}
                </div>
              </div>
            </div>

            <Separator />
              </>
            )}

            <Separator />

            {/* Componentes Diretos — SKU obrigatório (débito exato). */}
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Box className="h-3.5 w-3.5 text-green-600" />
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Componentes</span>
              </div>
              <p className="text-xs text-muted-foreground">
                Componentes avulsos (ABS, fivelas, ilhós…). Escolha o{' '}
                <strong className="text-foreground">item (SKU)</strong> — o débito usa exatamente esse produto.
                A unidade da quantidade vem do cadastro do item.
              </p>

              {(form.direct_components || []).map((comp: any, idx: number) => {
                const live = directComponentLiveProducts.find((p) => p.id === comp.product_id);
                const unit = directComponentDisplayUnit(comp, live);
                return (
                <div key={idx} className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end border-l-2 border-green-400/30 pl-3">
                  <DirectComponentSelect
                    label={`Componente ${idx + 1}`}
                    value={comp.product_id || ''}
                    fallbackLabel={comp.product_name || ''}
                    fallbackGroupLabel={comp.group_name || ''}
                    onChange={(pid, pname, price, pUnit) => {
                      const prod = (products || []).find((p: any) => p.id === pid);
                      const gid = prod?.group_id || null;
                      const gname = (groups || []).find((g: any) => g.id === gid)?.name
                        || prod?.product_groups?.name
                        || prod?.groupName
                        || null;
                      const liveUnit = (pUnit || prod?.unit || '').toString().trim() || null;
                      const arr = [...(form.direct_components || [])];
                      arr[idx] = {
                        ...arr[idx],
                        product_id: pid,
                        product_name: pname,
                        unit_price: price,
                        unit: liveUnit,
                        group_id: gid,
                        group_name: gname,
                      };
                      updateField('direct_components', arr);
                    }}
                  />
                  <div>
                    <Label className="text-xs text-muted-foreground">
                      Qtd por par
                      {unit ? <span className="font-mono"> ({unit})</span> : null}
                    </Label>
                    <NumberInput value={comp.quantity || 0} onChange={v => {
                      const arr = [...(form.direct_components || [])];
                      arr[idx] = { ...arr[idx], quantity: v };
                      updateField('direct_components', arr);
                    }} className="mt-1 h-9 text-sm" placeholder="0" step={!unit || unit === 'un' ? '1' : '0.01'} />
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">Setor de consumo</Label>
                    <Select
                      value={comp.consumption_sector || 'Aviamento'}
                      onValueChange={(sector) => {
                        const arr = [...(form.direct_components || [])];
                        arr[idx] = { ...arr[idx], consumption_sector: sector };
                        updateField('direct_components', arr);
                      }}
                    >
                      <SelectTrigger className="mt-1 h-9 text-sm"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {CONSUMPTION_SECTORS.map(sector => <SelectItem key={sector} value={sector}>{sector}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex items-end gap-2">
                    <Button variant="ghost" size="icon" aria-label="Remover componente" className="h-9 w-9 text-destructive hover:text-destructive" onClick={() => {
                      const arr = [...(form.direct_components || [])];
                      arr.splice(idx, 1);
                      updateField('direct_components', arr);
                    }}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              );})}
              <Button variant="outline" size="sm" className="gap-1.5" onClick={() => {
                      updateField('direct_components', [...(form.direct_components || []), emptyDirectComponentLine()]);
              }}>
                <Plus className="h-3.5 w-3.5" /> Adicionar Componente
              </Button>
            </div>
          </div>

          </div>

          {/* Tabela "Consumo por Numeração — Produção" REMOVIDA em 2026-05-31:
              era duplicação visual do mesmo upper_consumption_per_size que já
              é editado na seção "Especificações por Componente → Cabedal"
              (via renderSizeGrid inline). Manter as duas confundia o user
              ("qual delas é a real?") e dobrava o trabalho de preenchimento.
              A grade inline acima fixa o Cabedal principal em dm²/par e
              suporta "Puxar Grade do Solado" +
              "Replicar 1º". Fonte única. */}

          {/* ═══ SECTION 2: Tiras ═══ */}
          <div className="rounded-lg border bg-card p-4 space-y-4">
            <div className="flex items-center gap-2">
              <Scissors className="h-4 w-4 text-primary" />
              <h3 className="text-sm font-semibold">Configuração de Tiras</h3>
            </div>
            <div className="flex items-center gap-3 p-3 rounded-lg border bg-muted/30">
              <Checkbox
                id="has-straps"
                checked={form.has_straps}
                onCheckedChange={v => {
                  updateField('has_straps', !!v);
                  if (v && (!form.strap_colors || form.strap_colors.length === 0)) {
                    updateField('strap_colors', ensureTechnicalStrapLineIds([
                      { label: 'TIRA 1', color: '' },
                    ]));
                  }
                  // BUG ANTIGO: ao desmarcar 'Habilitar tiras', strap_colors
                  // ficava órfão no JSON. Resultado: PV não sabia se tinha
                  // tiras (has_straps=false mas strap_colors preenchido) e
                  // a seção de cores nunca aparecia.
                  // FIX: ao desmarcar, limpa strap_colors também.
                  if (!v && (form.strap_colors || []).length > 0) {
                    updateField('strap_colors', []);
                  }
                }}
              />
              <Label htmlFor="has-straps" className="text-sm font-medium">Habilitar tiras neste modelo</Label>
            </div>
            {form.has_straps && (
              <p className="text-xs text-muted-foreground">
                {hasReferenceBaseStrapLine && strapsFollowLining
                  ? <>Por padrão, esta ficha sem Cabedal usa o material de <strong className="text-foreground">Forração</strong> nas tiras. Na aba Range Aviamento, cada posição pode ter material próprio; tiras compradas prontas mantêm o grupo acabado.</>
                  : hasReferenceBaseStrapLine
                  ? <>Por padrão, as tiras usam o material definido em <strong className="text-foreground">Cabedal</strong>. Na aba Range Aviamento, defina um material fixo por posição ou os materiais permitidos no pedido; tiras compradas prontas mantêm o grupo acabado.</>
                  : <>Estas tiras são compradas prontas e usam o próprio grupo configurado na aba <strong className="text-foreground">Range Aviamento</strong>.</>}
              </p>
            )}
 
             {/* ═══ SECTION: Harmonização de Cores (Mapeamentos) ═══ */}
             <div className="space-y-4">
               <div className="flex items-center gap-2">
                 <Wand2 className="h-4 w-4 text-primary" />
                 <h3 className="text-sm font-semibold">Harmonização de Cores</h3>
               </div>
               <div className="grid grid-cols-1 gap-6">
                 {/* Palmilha/Forração mapping — unicolor não usa coligação por cor */}
                  {(() => {
                    const sole = products.find((p) => p.id === form.primary_sole_id)
                      || products.find((p) => p.group_id === form.sole_group_id);
                    if (isUnicolorPadronizadoClassification(soleClassificationOf(sole))) {
                      return (
                        <p className="text-xs text-muted-foreground">
                          Solado {UNICOLOR_SOLE_LABEL}: sem mapeamento de cor de palmilha/forração — kit sempre {UNICOLOR_SOLE_COLOR}.
                        </p>
                      );
                    }
                    return (
                      <>
                        <PalmilhaColorMappingPanel
                          sheetId={sheet.id}
                          corPredominanteId={form.cor_predominante_id}
                          corSoladoId={form.cor_solado_id}
                          insoleGroupName={form.insole_material || ''}
                          palmilhaColorMappings={palmilhaColorMappings}
                          upsertPalmilha={upsertPalmilhaColor}
                          products={products}
                          groups={groups}
                        />
                        <ForracaoColorMappingPanel
                          sheetId={sheet.id}
                          corPredominanteId={form.cor_predominante_id}
                          liningGroupName={form.lining_material || ''}
                          liningColorMappings={liningColorMappings}
                          upsertLining={upsertLiningColor}
                          products={products}
                          groups={groups}
                        />
                      </>
                    );
                  })()}
               </div>
             </div>
          </div>

          {/* Seções pesadas (BOM / consumos / custos) só depois do idle —
              specs da Engenharia ficam interativos no first paint (Fase 3.3). */}
          <DeferredMount>
            <Suspense fallback={<div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}>
              {/* ═══ SECTION 3: BOM (Bill of Materials) ═══ */}
              <div className="rounded-lg border bg-card p-4">
                <SheetBOM sheetId={sheet.id} safetyPct={form.safety_margin_pct}
                  onSafetyChange={v => updateField('safety_margin_pct', v)} shoeCategory={form.shoe_category} />
              </div>

              {/* ═══ SECTION 4: Consumos Técnicos de Componentes ═══ */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-4">
                <div className="rounded-lg border bg-card p-4">
                  <div className="mb-4">
                    <h3 className="text-sm font-bold flex items-center gap-2">
                      <Layers className="h-4 w-4 text-primary" />
                      Consumos Técnicos
                    </h3>
                  </div>
                  <div className="mb-4 rounded-lg border bg-muted/20 p-3">
                    <p className="text-xs font-semibold">Setor de consumo dos componentes técnicos</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Informe o setor físico responsável pelo consumo. O roteamento é obrigatório para liberar fichas novas.
                    </p>
                    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {[
                        ['fibra', 'Fibra'],
                        ['forracao_palmilha', 'Forração da Palmilha'],
                        ['cabedal', 'Cabedal'],
                        ['solado', 'Solado'],
                      ].map(([key, label]) => (
                        <div key={key}>
                          <Label className="text-xs text-muted-foreground">{label}</Label>
                          <Select
                            value={(form.component_consumption_sectors || {})[key] || ''}
                            onValueChange={(sector) => updateField('component_consumption_sectors', {
                              ...(form.component_consumption_sectors || {}), [key]: sector,
                            })}
                          >
                            <SelectTrigger className="mt-1 h-8 text-xs"><SelectValue placeholder="Selecione" /></SelectTrigger>
                            <SelectContent>{CONSUMPTION_SECTORS.map(sector => <SelectItem key={sector} value={sector}>{sector}</SelectItem>)}</SelectContent>
                          </Select>
                        </div>
                      ))}
                    </div>
                  </div>
                  <ComponentSheets
                    embedded
                    filterProductIds={sheetMaterials.map((m) => m.product_id).filter((id): id is string => Boolean(id))}
                    hideSoles={true}
                  />
                </div>

                {/* ═══ SECTION 5: Análise de Custos Unificada ═══ */}
                <div className="rounded-lg border bg-card p-4 h-full">
                  <CostsTab sheetId={sheet.id} form={form} groups={groups || []} />
                </div>
              </div>
            </Suspense>
          </DeferredMount>
        </TabsContent>

        {/* TAB: Range Aviamento — faixas P/M/G próprias do setor de Aviamento */}
        <TabsContent value="range-aviamento" className="mt-4 space-y-4">
          <div className="flex flex-col gap-3 rounded-lg border bg-muted/20 px-4 py-3 sm:flex-row sm:items-center">
            <Paperclip className="h-4 w-4 shrink-0 text-primary" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold">Range Aviamento</div>
              <div className="text-xs text-muted-foreground">
                Define as faixas P/M/G do setor de Aviamento. A ficha de operador de Aviamento agrupa as numerações
                por faixa (segmento próprio, independente das facas de Corte Cabedal).
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              className="min-h-11 shrink-0 gap-2"
              onClick={() => {
                void queryClient.invalidateQueries({ queryKey: ['artisanal-strap-catalog'] });
                toast.success('Catálogo de tiras atualizado.');
              }}
            >
              <RefreshCw className="h-4 w-4" />
              Atualizar catálogo de tiras
            </Button>
          </div>
            {form.has_straps && (
              <div className="space-y-3">
                <p className="text-xs text-muted-foreground">
                  Defina quantas tiras este modelo possui e o <strong>grupo de estoque</strong> de cada uma
                  e o consumo por numeração <strong>por pé</strong> (em cm). Tira pronta (ex.: Strass) não usa napa
                  nem Ateliê — a cor é escolhida no pedido. Tira artesanal segue o material da referência
                  ou um material fixo/escolhido no pedido.
                  O sistema multiplica por <strong>2</strong> (par = 2 pés) ao calcular o consumo.
                  A <strong>política de cor</strong> define se cada tira segue a cor principal ou recebe
                  uma seleção própria no Pedido de Venda; a identidade técnica fica fixa aqui por UUID.
                </p>

                {/* Tiras com cores combinadas (grill 10/10/2026, Q23). Derivado das
                    políticas por linha — não há coluna própria: ligado = alguma
                    tira interna escolhe cor no pedido. */}
                {(() => {
                  const multicolor = technicalStrapMulticolorSummary(form.strap_colors);
                  if (multicolor.configurable === 0) return null;
                  return (
                    <div className="flex flex-col gap-2 rounded-lg border bg-muted/20 p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Label htmlFor="strap-multicolor-switch" className="text-sm font-medium">
                            Tiras com cores combinadas
                          </Label>
                          {multicolor.multicolor && (
                            <Badge variant="secondary" className="text-[10px] font-semibold uppercase tracking-wider">
                              Multicolor
                            </Badge>
                          )}
                        </div>
                        <p id="strap-multicolor-help" className="text-xs text-muted-foreground">
                          {multicolor.mixed
                            ? `${multicolor.selectOnOrder} de ${multicolor.configurable} tiras com cor no pedido. As demais seguem a cor principal.`
                            : multicolor.multicolor
                              ? 'Todas as tiras recebem a cor no pedido, vindo preenchidas com a cor principal. Ajuste uma tira abaixo para que ela siga a cor principal.'
                              : 'Ligue quando cada tira puder ter uma cor diferente no pedido. Hoje todas seguem a cor principal.'}
                        </p>
                      </div>
                      <Switch
                        id="strap-multicolor-switch"
                        aria-describedby="strap-multicolor-help"
                        checked={multicolor.multicolor}
                        onCheckedChange={(checked) => {
                          updateField('strap_colors', applyTechnicalStrapMulticolor(form.strap_colors, checked));
                          toast.success(checked
                            ? 'Todas as tiras com cor no pedido. Salve a ficha para confirmar.'
                            : 'Todas as tiras seguem a cor principal. Salve a ficha para confirmar.');
                        }}
                      />
                    </div>
                  );
                })()}

                {(form.strap_colors || []).length > 1 && (
                  <div className="flex flex-col gap-2 rounded-lg border bg-muted/20 p-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1">
                      <p className="text-sm font-medium">Mesma estrutura em várias tiras</p>
                      <p id="replicate-strap-type-help" className="text-xs text-muted-foreground">
                        Copia família, medida, base e políticas de material e cor da primeira tira para as demais.
                        Os nomes e consumos de cada tira são mantidos.
                        {strapIdentityBasis(form.strap_colors?.[0]) === 'finished_product_group'
                          ? ' Indisponível enquanto a 1ª tira for SKU acabado (ex.: Strass) — isso converteria as tiras de fábrica.'
                          : ''}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="shrink-0 gap-1.5"
                      aria-describedby="replicate-strap-type-help"
                      disabled={strapCatalogQuery.isLoading || strapCatalogQuery.isError
                        || strapIdentityBasis(form.strap_colors?.[0]) === 'finished_product_group'
                        || !hasTechnicalStrapLineIdentity(
                        form.strap_colors[0],
                        strapCatalog?.measures || [],
                        strapCatalog?.types || [],
                      )}
                      title={strapIdentityBasis(form.strap_colors?.[0]) === 'finished_product_group'
                        ? 'A 1ª tira é SKU acabado; não replicar para não converter as demais'
                        : 'Configure o grupo de estoque da primeira tira para aplicar às demais'}
                      onClick={() => {
                        updateField('strap_colors', replicateFirstTechnicalStrapType(form.strap_colors));
                        toast.success('Estrutura e políticas de material e cor aplicadas às demais. Salve a ficha para confirmar.');
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Replicar estrutura da 1ª tira
                    </Button>
                  </div>
                )}

                {/* Handling time — only for strap models */}
                {(form.strap_colors || []).map((strap: any, idx: number) => {
                  // Conjugações aplicadas (23/24 vira 1 célula).
                  const strapSizes: (string | number)[] = soleSizeKeys.length > 0
                    ? soleSizeKeys
                    : parseSizesFromRange(form.sizes, form.shoe_category);
                  const consumptionPerSize: Record<string, number> = strap.consumption_per_size || {};
                  const filledSizes = strapSizes.filter(s => (consumptionPerSize[String(s)] || 0) > 0);
                  const avgConsumption = filledSizes.length > 0
                    ? filledSizes.map(s => parseSafeNumber(consumptionPerSize[String(s)])).reduce((sum, v) => sum + v, 0) / filledSizes.length
                    : parseSafeNumber(strap.consumption);
                  return (
                    <div key={strap.id || idx} className="p-3 rounded-lg border bg-background space-y-3">
                      {/* Header: numeração + ações.
                          O MATERIAL fica em linha própria abaixo (com label
                          explícito) — antes ficava num combobox sem label
                          espremido entre badge e média, parecia opcional. */}
                      <div className="flex items-center gap-3">
                        {/* Rótulo da tira — selecionável (antes era badge fixo
                            "TIRA N"). Permite marcar tira única ("TIRA") ou a
                            de trás ("TRASEIRA"). Se o valor gravado não estiver
                            na lista (cadastro antigo customizado), entra como
                            1ª opção pra não sumir da seleção. */}
                        {(() => {
                          const currentLabel = strap.label || `TIRA ${idx + 1}`;
                          const options = STRAP_LABEL_OPTIONS.includes(currentLabel as any)
                            ? [...STRAP_LABEL_OPTIONS]
                            : [currentLabel, ...STRAP_LABEL_OPTIONS];
                          return (
                            <Select
                              value={currentLabel}
                              onValueChange={(val) => {
                                const updated = [...(form.strap_colors || [])];
                                updated[idx] = { ...updated[idx], label: val };
                                updateField('strap_colors', updated);
                              }}
                            >
                              <SelectTrigger className="h-7 w-auto min-w-[112px] text-xs font-semibold">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {options.map(opt => (
                                  <SelectItem key={opt} value={opt} className="text-xs">{opt}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          );
                        })()}
                        <span className="text-xs text-muted-foreground ml-auto">
                          Média: <strong>{safeToFixed(avgConsumption / 2, 1)} cm</strong>/pé
                        </span>
                        {(form.strap_colors || []).length > 1 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label="Remover cor da tira"
                            className="h-8 w-8 text-destructive"
                            onClick={() => {
                              const updated = (form.strap_colors || []).filter((_: any, i: number) => i !== idx);
                              updateField('strap_colors', updated);
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                      <TechnicalStrapSourceEditor
                        line={strap}
                        label={strap.label || `Tira ${idx + 1}`}
                        catalog={strapCatalog}
                        sourceContext={{
                          group: (groups || []).find((entry) => entry.id === (
                            strap.identity_group_id || strap.group_id
                          )) || null,
                          measure: (strapCatalog?.measures || []).find((entry) => entry.id === strap.measure_id) || null,
                        }}
                        loading={strapCatalogQuery.isLoading}
                        failed={strapCatalogQuery.isError}
                        onChange={nextLine => {
                          const updated = [...(form.strap_colors || [])];
                          updated[idx] = nextLine;
                          updateField('strap_colors', updated);
                        }}
                      >
                        {strapIdentityBasis(strap) === 'reference_base' && strapMaterialMode(strap) === 'follow_reference' && (
                          <div className="space-y-1.5">
                            <Label className="text-xs font-semibold">Napa-base definida pela referência</Label>
                            <div className={cn(
                              'flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border px-3 py-2',
                              possibleReferenceNapaGroups.length === 0 && 'border-warning/40 bg-warning/5',
                            )}>
                              {possibleReferenceNapaGroups.length > 0 ? possibleReferenceNapaGroups.map((group) => (
                                <Badge
                                  key={group.id}
                                  variant="secondary"
                                  className="font-mono text-xs"
                                  title={group.origins.join(' · ')}
                                >
                                  {group.name}
                                </Badge>
                              )) : (
                                <span className="flex items-center gap-1.5 text-xs font-medium text-warning">
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                  Nenhum grupo de napa resolvido
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-muted-foreground">
                              {possibleReferenceNapaGroups.length > 0
                                ? (strapsFollowLining
                                  ? 'A tira usa a Forração da ficha; quando a variante também dirige a Forração, ambas mudam juntas.'
                                  : 'O pedido seleciona automaticamente a napa correta conforme a variante de material.')
                                : (strapsFollowLining
                                  ? 'Selecione o grupo de Forração antes de liberar a produção.'
                                  : 'Configure o material padrão ou as variantes desta referência antes de liberar a produção.')}
                            </p>
                            {possibleReferenceNapaGroups.some((group) => !group.canonical) && (
                              <p className="text-xs font-medium text-warning">
                                Salve a ficha para consolidar o vínculo operacional deste grupo.
                              </p>
                            )}
                          </div>
                        )}
                      </TechnicalStrapSourceEditor>
                      {strapIdentityBasis(strap) === 'reference_base' && (
                        <TechnicalStrapMaterialPolicyEditor
                          line={strap}
                          label={strap.label || `Tira ${idx + 1}`}
                          groups={strapMaterialCandidatesQuery.data || []}
                          knownGroups={groups}
                          loading={strapMaterialCandidatesQuery.isLoading}
                          failed={strapMaterialCandidatesQuery.isError}
                          onChange={nextLine => {
                            const updated = [...(form.strap_colors || [])];
                            updated[idx] = nextLine;
                            updateField('strap_colors', updated);
                          }}
                        />
                      )}
                      <div className="space-y-1.5">
                        <Label className="text-xs font-semibold">Política de cor</Label>
                        <Select
                          value={strapColorMode(strap)}
                          disabled={strapIdentityBasis(strap) === 'finished_product_group'}
                          onValueChange={(value) => {
                            const updated = [...(form.strap_colors || [])];
                            updated[idx] = applyTechnicalStrapColorMode(
                              updated[idx],
                              value as StrapColorMode,
                            );
                            updateField('strap_colors', updated);
                          }}
                        >
                          <SelectTrigger aria-label={`Política de cor de ${strap.label || `Tira ${idx + 1}`}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="follow_main">Segue a cor principal</SelectItem>
                            <SelectItem value="select_on_order">Selecionar no pedido</SelectItem>
                          </SelectContent>
                        </Select>
                        {strapIdentityBasis(strap) === 'finished_product_group' && (
                          <p className="text-xs text-muted-foreground">
                            Tiras compradas prontas sempre exigem seleção de cor no pedido.
                          </p>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Label className="text-xs font-semibold">
                            Tipo / família da tira <span className="text-destructive">*</span>
                          </Label>
                          <Link
                            to="/estoque?tab=grupos"
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            Abrir grupos de estoque
                          </Link>
                        </div>
                        <GroupMaterialSelect
                          label=""
                          value={strapStockGroupDisplayValue(strap)}
                          selectedGroupId={strapStockGroupSelectedId(strap)}
                          groupFilter={(group) => isStrapInventorySelectableGroup(group, new Set())}
                          // Tira nova (ex.: 20 mm) ainda sem SKU: o PV cria o SKU ao salvar.
                          allowEmptyGroups
                          triggerClassName={cn(
                            !hasStrapFamilyGroup(strap)
                              && 'border-destructive focus:ring-destructive',
                          )}
                          onChange={() => { /* path vem via onGroupSelect */ }}
                          onGroupSelect={(group, path) => {
                            const familyName = path.includes(' › ')
                              ? path.split(' › ').slice(0, -1).join(' › ')
                              : null;
                            const updated = [...(form.strap_colors || [])];
                            updated[idx] = applyStockStrapGroupToLine(
                              updated[idx],
                              group,
                              path,
                              strapCatalog,
                              familyName,
                            );
                            updateField('strap_colors', updated);
                          }}
                        />
                        {strapCatalogQuery.isError ? (
                          <p className="text-xs font-medium text-destructive">Catálogo auxiliar indisponível. Recarregue a página antes de salvar.</p>
                        ) : !hasStrapFamilyGroup(strap) ? (
                          <p className="text-xs font-medium text-destructive">
                            Selecione o tipo/família da tira (ex.: ELÁSTICO ESPECIAL G › 25MM).
                          </p>
                        ) : null}
                        {strap.measure_id && (
                          <p className="text-xs text-muted-foreground">
                            Medida Hub vinculada automaticamente para o pedido de venda.
                          </p>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-muted-foreground">Consumo por Numeração (cm/pé)</Label>
                        <div className="flex flex-wrap gap-1.5">
                          {strapSizes.map(size => {
                            const sizeKey = String(size);
                            return (
                              <div key={size} className="flex flex-col items-center gap-0.5">
                                <span className="text-xs font-mono text-muted-foreground">{size}</span>
                                <NumberInput
                                  // UI por PÉ; storage segue por PAR (÷2 ao exibir, ×2 ao salvar).
                                  // Mantém motores/SQL/fichas do operador intactos (todos usam par).
                                  value={Math.round(((consumptionPerSize[sizeKey] || 0) / 2) * 100) / 100}
                                  onChange={(footVal) => {
                                    const pairVal = (Number(footVal) || 0) * 2;
                                    const updated = [...(form.strap_colors || [])];
                                    const newPerSize = { ...(updated[idx].consumption_per_size || {}), [sizeKey]: pairVal };
                                    const filled = strapSizes.filter(s => (newPerSize[String(s)] || 0) > 0);
                                    const avg = filled.length > 0
                                      ? filled.reduce((sum, s) => sum + (newPerSize[String(s)] || 0), 0) / filled.length
                                      : 0;
                                    updated[idx] = { ...updated[idx], consumption_per_size: newPerSize, consumption: Math.round(avg * 100) / 100 };
                                    updateField('strap_colors', updated);
                                  }}
                                  className="w-[52px] h-7 text-xs text-center"
                                  placeholder="0"
                                  step="0.1"
                                />
                              </div>
                            );
                          })}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 text-xs self-end"
                            onClick={() => {
                              const firstVal = consumptionPerSize[String(strapSizes[0])] || 0;
                              if (firstVal <= 0) return;
                              const updated = [...(form.strap_colors || [])];
                              const newPerSize: Record<string, number> = {};
                              strapSizes.forEach(s => { newPerSize[String(s)] = firstVal; });
                              updated[idx] = { ...updated[idx], consumption_per_size: newPerSize, consumption: firstVal };
                              updateField('strap_colors', updated);
                            }}
                          >
                            Replicar 1º
                          </Button>
                        </div>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {strapColorMode(strap) === 'follow_main'
                          ? 'A tira seguirá a cor principal no Pedido de Venda.'
                          : 'A cor desta tira será selecionada no Pedido de Venda.'}
                      </span>
                    </div>
                  );
                })}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1"
                  onClick={() => {
                    const current = form.strap_colors || [];
                    const next = current.length + 1;
                    const last = current[current.length - 1];
                    updateField('strap_colors', [
                      ...current,
                      newTechnicalStrapLineFromConsumptionTemplate(last, `TIRA ${next}`),
                    ]);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" /> Adicionar Tira
                </Button>

                 {/* Catalog Models - pre-defined color combinations */}
                 <CatalogModelsPanel sheetId={sheet.id} strapColors={form.strap_colors || []} />
               </div>
             )}
          <AviamentoRangeTab form={form} updateField={updateField} />
        </TabsContent>

         {/* TAB: Produção & Embalagens */}
         <TabsContent value="production" className="mt-4 space-y-4">
           {/* Header explicativo — orienta o usuário do que essa aba faz */}
           <div className="rounded-lg border bg-muted/20 px-4 py-2.5 flex items-center gap-3">
             <Factory className="h-4 w-4 text-primary shrink-0" />
             <div>
               <div className="text-sm font-bold">Fluxo de Produção</div>
               <div className="text-xs text-muted-foreground">
                 Setores ativos + capacidades por dia + lead times. As faixas P/M/G do cabedal ficam em Facas de Corte, logo abaixo da rota.
               </div>
             </div>
           </div>
           <ProductionSectorsTab
             sectors={sheet.production_sectors || ['Corte Fibra', 'Corte Forração', 'Acabamento Palmilha', 'Costura Cabedal', 'Colagem', 'Montagem', 'Solagem', 'Acabamento', 'Expedição']}
             insoleReadyMade={(sheet as any).insole_ready_made === true}
             aviamentoSteps={Array.isArray((sheet as any).aviamento_steps) ? ((sheet as any).aviamento_steps as string[]) : []}
             strapColors={form.strap_colors || sheet.strap_colors}
             corteTirasParts={Array.isArray(sheet.corte_tiras_parts) ? sheet.corte_tiras_parts : []}
             onSave={(sectors: string[], steps: string[], tirasParts) => {
               const routingData: Partial<SheetFormData> & {
                 production_sectors: string[];
                 aviamento_steps?: string[];
                 requires_corte_tiras?: boolean;
                 corte_tiras_parts?: unknown;
               } = {
                 production_sectors: sectors,
                 requires_corte_tiras: sectors.includes('Corte de Tiras'),
                 corte_tiras_parts: tirasParts ?? [],
                 ...(sectors.includes('Aviamento') ? { aviamento_steps: steps } : {}),
               };
               updateSheet.mutate({
                 id: sheet.id,
                 data: routingData,
               });
             }}
             saving={updateSheet.isPending}
           />
          <Separator />
          <OperationsTab
            sheetId={sheet.id}
            assemblyTimeMinutes={Number(sheet.assembly_time_minutes || 0)}
            processDifficulty={sheet.process_difficulty || 'medio'}
            dailyCapacityPairs={0 /* coluna removida — capacidades agora são por setor */}
            leadTimeCorteDias={Number((sheet as any).lead_time_corte_dias ?? 2)}
            leadTimeCosturaDias={Number((sheet as any).lead_time_costura_dias ?? 3)}
            leadTimeSilkDias={Number((sheet as any).lead_time_silk_dias ?? 1)}
            leadTimeColagemDias={Number((sheet as any).lead_time_colagem_dias ?? 1)}
            leadTimeMontagemDias={Number((sheet as any).lead_time_montagem_dias ?? 2)}
            leadTimeAcabamentoDias={Number((sheet as any).lead_time_acabamento_dias ?? 1)}
            leadTimeExpedicaoDias={Number((sheet as any).lead_time_expedicao_dias ?? 2)}
            leadTimeBufferMaterialDias={Number((sheet as any).lead_time_buffer_material_dias ?? 2)}
            cuttingCapacityPerDay={Number((sheet as any).cutting_capacity_per_day ?? 0)}
            sewingCapacityPerDay={Number((sheet as any).sewing_capacity_per_day ?? 0)}
            costuraCapacityPerDay={Number((sheet as any).costura_capacity_per_day ?? 0)}
            costuraCabedalCapacityPerDay={Number((sheet as any).costura_cabedal_capacity_per_day ?? 0)}
            costuraPalmilhaCapacityPerDay={Number((sheet as any).costura_palmilha_capacity_per_day ?? 0)}
            silkCapacityPerDay={Number((sheet as any).silk_capacity_per_day ?? 0)}
            gluingCapacityPerDay={Number((sheet as any).gluing_capacity_per_day ?? 0)}
            assemblyCapacityPerDay={Number((sheet as any).assembly_capacity_per_day ?? 0)}
            expeditionCapacityPerDay={Number((sheet as any).expedition_capacity_per_day ?? 0)}
            finishingCapacityPerDay={Number((sheet as any).finishing_capacity_per_day ?? 0)}
            onUpdateSheet={async (data) => {
              await updateSheet.mutateAsync({ id: sheet.id, data: data as Partial<SheetFormData> });
            }}
            activeSectors={Array.isArray((sheet as any).production_sectors) ? ((sheet as any).production_sectors as string[]) : undefined}
            sheetSizes={sheet.sizes || ''}
            // Lê do FORM (não do sheet) e propaga toda edição pro form via
            // updateField — sem isso, o "Salvar" geral mandava o knife_size_ranges
            // ANTIGO (null) e sobrescrevia a faca cadastrada (perda silenciosa:
            // 0 fichas persistiam). (PV-00142, 2026-06-17.)
            knifeSizeRanges={Array.isArray((form as any).knife_size_ranges) ? ((form as any).knife_size_ranges as any[]) : null}
            onKnifeSizeRangesChange={(v) => updateField('knife_size_ranges' as any, v)}
            corteTirasKnifeRanges={Array.isArray(form.corte_tiras_knife_ranges) ? form.corte_tiras_knife_ranges : null}
            onCorteTirasKnifeRangesChange={(v) => updateField('corte_tiras_knife_ranges', v)}
          />
        </TabsContent>

        {/* TAB: Precificação — grade BOM+valores + preço de venda */}
        <TabsContent value="costs" className="mt-4 space-y-4">
<ValueGate anyOf={['ref.custo', 'ref.preco_venda']} fallback={<ValoresRestritos title="Precificação restrita" />}>
          <div className="rounded-lg border bg-muted/20 px-4 py-2.5 flex items-center gap-3">
            <DollarSign className="h-4 w-4 text-primary shrink-0" />
            <div>
              <div className="text-sm font-bold">Precificação da referência</div>
              <div className="text-xs text-muted-foreground">
                Selecione materiais, informe consumo/valores, salve a ficha. Kit base vem da categoria na criação.
              </div>
            </div>
          </div>

          <Suspense fallback={<div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}>
            <PricingBomGrid sheetId={sheet.id} form={form} />
          </Suspense>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <DollarSign className="h-4 w-4 text-primary" /> Preço-base comercial da referência
              </CardTitle>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Valor padrão por par usado quando o cliente não tem tabela de preço e a variante não possui preço próprio. Use o botão Salvar da ficha.
              </p>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="max-w-sm">
                <Label htmlFor={`sheet-sale-price-${sheet.id}`} className="text-xs text-muted-foreground">
                  Preço-base comercial (R$/par)
                </Label>
                <NumberInput
                  id={`sheet-sale-price-${sheet.id}`}
                  value={form.sale_price || 0}
                  onChange={v => updateField('sale_price', v)}
                  className="mt-1 h-9"
                  min={0}
                  step="0.01"
                  decimals={2}
                  unit="R$"
                  placeholder="0,00"
                />
              </div>
              <div className={cn(
                'rounded-md border px-3 py-2.5 text-xs leading-relaxed flex items-start gap-2',
                Number(form.sale_price) > 0
                  ? 'border-success/30 bg-success/10 text-success'
                  : 'border-warning/30 bg-warning/10 text-warning',
              )}>
                {Number(form.sale_price) > 0
                  ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
                <span>
                  {Number(form.sale_price) > 0
                    ? 'Preço-base informado; tabela do cliente ou variante continuam tendo prioridade.'
                    : 'Sem preço-base nesta ficha: se também não houver tabela efetiva nem preço próprio da variante, o valor positivo informado no item será aceito sem validação de piso comercial.'}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                Prioridade automática: tabela do cliente → variante de material → preço-base da referência. Na ausência das três fontes, vale o preço positivo informado no item.
              </p>
            </CardContent>
          </Card>

          <Suspense fallback={<div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}>
            <CostsTab sheetId={sheet.id} form={form} groups={groups || []} />
          </Suspense>
        </ValueGate>
</TabsContent>

         {/* TAB: Variantes — apenas MATERIAL (cor é definida no PV)
              Conforme requisito: a mesma referência pode ter até 5 opções de
              material; cada material+ref tem SKU próprio; no PV aparece
              UMA referência agrupando cores de TODOS os materiais cadastrados. */}
         <TabsContent value="variants" className="mt-4 space-y-6">
           <Card>
             <CardHeader className="pb-3">
               <CardTitle className="text-sm font-semibold flex items-center gap-2">
                 <Package className="h-4 w-4 text-primary" /> Variações de Material
               </CardTitle>
               <p className="text-xs text-muted-foreground mt-1">
                 Cadastre aqui até 5 opções de <strong>material principal</strong> (ex.: Napa, Santorini, Metálica).
                 Cada uma tem SKU próprio. As <strong>cores</strong> são definidas no pedido de venda.
               </p>
             </CardHeader>
             <CardContent>
               <MaterialVariantsTab sheetId={sheet.id} sheetCode={sheet.code} />
             </CardContent>
           </Card>
         </TabsContent>
 
         {/* TAB: Fotos & Histórico */}
        <TabsContent value="media" className="mt-4 space-y-6">
          <PhotosByColorTab sheetId={sheet.id} form={form} groups={groups || []} products={products} />
          <Separator />
          <VersionsTab sheetId={sheet.id} form={form} updateField={updateField} />
          <Separator />
          <TechnicalReferencePanel sheetId={sheet.id} sheetName={sheet.name || ''} />
        </TabsContent>

        {/* TAB: Ateliê — setores que esta referência faz fora da fábrica.
            Value 'terceirizados' mantido: links antigos (?tab=terceirizados) seguem válidos. */}
        <TabsContent value="terceirizados" className="mt-4 space-y-4">
          <AtelierReferencePanel
            sheet={sheet}
            dirty={dirty}
            draft={{
              upper_material: form.upper_material,
              upper_material_group_id: form.upper_material_group_id,
              upper_consumption: form.upper_consumption,
              upper_corte_a_fio: form.upper_corte_a_fio,
              has_straps: form.has_straps,
            }}
            onDraftChange={(patch) => {
              if (patch.upper_material !== undefined) updateField('upper_material', patch.upper_material);
              if (patch.upper_material_group_id !== undefined) {
                updateField('upper_material_group_id', patch.upper_material_group_id);
              }
              if (patch.upper_consumption !== undefined) {
                updateField('upper_consumption', patch.upper_consumption);
              }
              if (patch.upper_corte_a_fio !== undefined) {
                updateField('upper_corte_a_fio', patch.upper_corte_a_fio);
              }
              if (patch.has_straps !== undefined) updateField('has_straps', patch.has_straps);
            }}
            onGoToMaterials={() => setAbaAtiva('engineering')}
          />
        </TabsContent>

        <TabsContent value="ficha-corte" className="mt-0">
          <FichaCortePrintTab sheet={sheet} />
        </TabsContent>
      </Tabs>
    </div>
  );
}



function ModelColorGallery({ colorPredominanteId, products, colorImages, onChange, sheetId }: {
  colorPredominanteId: string | null;
  products: any[];
  colorImages: any[];
  onChange: (val: any[]) => void;
  sheetId: string;
}) {
  const { data: stock = [] } = useReadyStock();
  const availableColors = useMemo(() => {
    if (!colorPredominanteId) return [];
    const groupProducts = products.filter((p: any) => p.active && p.group_id === colorPredominanteId);
    const colors = new Set<string>();
    groupProducts.forEach((p: any) => {
      if (p.color?.trim()) {
        p.color.split(',').forEach((c: string) => {
          const t = c.trim();
          if (t) colors.add(t);
        });
      }
    });
    return Array.from(colors).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [colorPredominanteId, products]);

  const [uploading, setUploading] = useState<string | null>(null);

  const handleUpload = async (color: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(color);
    try {
      const ext = file.name.split('.').pop();
      const fileName = `color-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
      const { error } = await supabase.storage.from('reference-images').upload(fileName, file);
      if (error) throw error;
      const { data: { publicUrl } } = supabase.storage.from('reference-images').getPublicUrl(fileName);
      
      const newImages = [...(colorImages || [])];
      const idx = newImages.findIndex(ci => ci.color === color);
      if (idx >= 0) {
        newImages[idx] = { ...newImages[idx], url: publicUrl };
      } else {
        newImages.push({ color, url: publicUrl });
      }
      onChange(newImages);
      toast.success(`Foto para ${color} enviada!`);
    } catch (err: any) {
      toast.error(`Erro ao enviar imagem: ${err.message}`);
    } finally {
      setUploading(null);
    }
  };

  if (!colorPredominanteId || availableColors.length === 0) return null;

  return (
    <div className="space-y-4 border rounded-lg p-4 bg-muted/5">
      <div className="flex items-center gap-2 mb-2">
        <Droplets className="h-4 w-4 text-primary" />
        <SectionTitle>Fotos por Cor do Modelo</SectionTitle>
      </div>
      <p className="text-xs text-muted-foreground mb-4">
        Estas fotos serão exibidas no estoque de pronta entrega e no catálogo ao selecionar a cor.
      </p>
      <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-3">
        {availableColors.map(color => {
          const ci = (colorImages || []).find(c => c.color === color);
          const colorStock = stock.filter((s: any) => s.reference_id === sheetId && s.color === color).reduce((sum: number, s: any) => sum + s.quantity, 0);
          return (
            <div key={color} className="relative group flex flex-col items-center">
              <div className="w-full aspect-square rounded-lg border-2 border-border bg-muted overflow-hidden flex items-center justify-center relative shadow-sm group-hover:border-primary/50 transition-colors">
                {ci?.url ? (
                  <img src={ci.url} alt={color} className="w-full h-full object-cover" />
                ) : (
                  <ImagePlus className="h-6 w-6 text-muted-foreground/30" />
                )}
                {colorStock > 0 && (
                  <div className="absolute top-1 left-1 px-1.5 py-0.5 rounded-md bg-background/90 backdrop-blur border text-xs font-bold text-primary shadow-sm z-10">
                    {colorStock}p
                  </div>
                )}
                {uploading === color ? (
                  <div className="absolute inset-0 bg-background/60 flex items-center justify-center">
                    <Loader2 className="h-5 w-5 animate-spin text-primary" />
                  </div>
                ) : (
                  <label className="absolute inset-0 cursor-pointer flex flex-col items-center justify-center opacity-0 group-hover:opacity-100 bg-black/60 transition-opacity">
                    <input type="file" accept="image/*" className="hidden" onChange={(e) => handleUpload(color, e)} />
                    <Plus className="h-6 w-6 text-white mb-1" />
                    <span className="text-xs text-white font-bold">{ci?.url ? 'Alterar' : 'Subir'}</span>
                  </label>
                )}
                {ci?.url && !uploading && (
                   <Button 
                    variant="destructive" 
                    size="icon"
                    aria-label="Remover foto da cor"
                    className="h-5 w-5 absolute -top-1 -right-1 opacity-0 group-hover:opacity-100 shadow-sm"
                    onClick={(e) => {
                        e.stopPropagation();
                        const newImages = (colorImages || []).filter(c => c.color !== color);
                        onChange(newImages);
                    }}
                   >
                     <Trash2 className="h-3 w-3" />
                   </Button>
                )}
              </div>
              <span className="text-xs font-semibold mt-1.5 truncate w-full text-center px-1" title={color}>{color}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}


/* ===== Sole Color Mapping Panel ===== */
function SoleColorMappingPanel({ sheetId, corPredominanteId, groups, products, soleColorMappings, upsertSoleColor }: {
  sheetId: string;
  corPredominanteId: string | null;
  groups: any[];
  products: any[];
  soleColorMappings: any[];
  upsertSoleColor: any;
}) {
  const productColors = useMemo(() => {
    if (!corPredominanteId) return [];
    const groupProducts = products.filter((p: any) => p.active && p.group_id === corPredominanteId);
    const colors = new Set<string>();
    groupProducts.forEach((p: any) => {
      if (p.color?.trim()) {
        p.color.split(',').forEach((c: string) => { const t = c.trim(); if (t) colors.add(t); });
      }
    });
    return Array.from(colors).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [corPredominanteId, products]);

  // Group sole products by base model (strip color suffix)
  const normalizeBaseSole = (name: string, color?: string | null): string => {
    return getSoleModelName(name, color).toLowerCase();
  };

  const soleModels = useMemo(() => {
    const allSoles = products
      .filter((p: any) => p.active && p.category === 'Solado' && p.group_id);
    
    const modelMap = new Map<string, { key: string; displayName: string; groupId: string; groupName: string; ids: string[]; totalStock: number }>();
    allSoles.forEach((p: any) => {
      const key = normalizeBaseSole(p.name, p.color);
      const displayName = getSoleModelName(p.name, p.color);
      const groupName = groups.find((g: any) => g.id === p.group_id)?.name || '';
      const existing = modelMap.get(key);
      if (existing) {
        existing.ids.push(p.id);
        existing.totalStock += Number(p.quantity || 0);
      } else {
        modelMap.set(key, {
          key,
          displayName,
          groupId: p.group_id,
          groupName,
          ids: [p.id],
          totalStock: Number(p.quantity || 0),
        });
      }
    });
    return Array.from(modelMap.values()).sort((a, b) => a.displayName.localeCompare(b.displayName, 'pt-BR'));
  }, [products, groups]);

  const soleFillOptions = useMemo(() => {
    return soleModels.map(m => ({
      key: m.key,
      displayName: m.displayName,
      representativeId: m.ids[0],
      groupId: m.groupId,
    }));
  }, [soleModels]);

  const getMappedProductId = (color: string) => {
    const m = soleColorMappings.find((sc: any) => sc.product_color === color);
    return m?.sole_product_id || null;
  };

  // Find which model a product ID belongs to
  const getModelForProductId = (productId: string | null) => {
    if (!productId) return null;
    return soleModels.find(m => m.ids.includes(productId)) || null;
  };

  const handleChange = (color: string, modelKey: string | null) => {
    if (!modelKey || modelKey === 'none') {
      upsertSoleColor.mutate({ sheetId, productColor: color, soleGroupId: null, soleProductId: null });
      return;
    }
    const model = soleModels.find(m => m.key === modelKey);
    if (!model) return;
    upsertSoleColor.mutate({
      sheetId,
      productColor: color,
      soleGroupId: model.groupId,
      soleProductId: model.ids[0],
    });
  };

  const fillAllWith = (modelKey: string) => {
    const model = soleModels.find(m => m.key === modelKey);
    if (!model) return;
    productColors.forEach(color => {
      upsertSoleColor.mutate({ sheetId, productColor: color, soleGroupId: model.groupId, soleProductId: model.ids[0] });
    });
    toast.success('Todas as cores preenchidas!');
  };

  if (productColors.length === 0) {
    return (
      <div>
        <Label className="text-xs text-muted-foreground">Material do Solado por Cor</Label>
        <p className="text-xs text-warning mt-1 flex items-center gap-1">
          <AlertTriangle className="h-3 w-3" /> Selecione o "Material Predominante (Cabedal)" acima para que as cores fiquem disponíveis.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <Label className="text-xs text-muted-foreground flex items-center gap-1.5">
          <Footprints className="h-3.5 w-3.5" />
          Modelo de Solado por Cor do Produto
        </Label>
        {soleFillOptions.length > 0 && soleFillOptions.length <= 6 && (
          <div className="flex flex-wrap gap-1.5">
            {soleFillOptions.map(opt => (
              <Button
                key={opt.key}
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs gap-1"
                onClick={() => fillAllWith(opt.key)}
              >
                <Wand2 className="h-3 w-3" />
                Preencher com {opt.displayName}
              </Button>
            ))}
          </div>
        )}
      </div>
      <div className="rounded-lg border bg-muted/30 p-3 space-y-2">
        {productColors.map(color => {
          const currentProductId = getMappedProductId(color);
          const currentModel = getModelForProductId(currentProductId);
          return (
            <div key={color} className="flex items-center gap-3 rounded-md border bg-background p-2">
              <Badge variant="secondary" className="shrink-0 min-w-[80px] justify-center">{color}</Badge>
              <span className="text-xs text-muted-foreground shrink-0">→</span>
              <Select value={currentModel?.key || 'none'} onValueChange={v => handleChange(color, v === 'none' ? null : v)}>
                <SelectTrigger className="h-8 text-xs flex-1"><SelectValue placeholder="Selecionar modelo de solado..." /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">— Nenhum —</SelectItem>
                  {soleModels.map((m) => (
                    <SelectItem key={m.key} value={m.key} className="text-xs">
                      {m.displayName} ({m.ids.length} cor{m.ids.length !== 1 ? 'es' : ''} • {m.totalStock.toLocaleString('pt-BR')} un)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        Selecione o modelo de solado (agrupado por base, independente de cor). O sistema identifica automaticamente a variante correta para débito.
      </p>
    </div>
  );
}


/* ===== Insole Plate Product Select (products from Palmilha groups) ===== */
function InsolePlateProductSelect({ label, value, onChange }: { label: string; value: string; onChange: (productName: string) => void }) {
  const { data: products = [] } = useQuery({
    queryKey: ['products_palmilha_groups'],
    queryFn: async () => {
      const { data: groups } = await supabase.from('product_groups').select('id, name').ilike('name', '%palmilha%');
      if (!groups || groups.length === 0) return [];
      const groupIds = groups.map(g => g.id);
      const { data, error } = await supabase
        .from('products')
        .select('id, name, sku, color, group_id, unit_price, quantity')
        .in('group_id', groupIds)
        .eq('active', true)
        .order('name');
      if (error) throw error;
      return (data || []).map((p: any) => ({ ...p, groupName: groups.find(g => g.id === p.group_id)?.name || '' }));
    },
  });
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    if (!search.trim()) return products;
    const hits = products.filter((p) => searchMatchesAllTerms(search, p.name, p.sku, p.color, p.groupName));
    return rankBySearchScore(hits, search, (p) => p.name, (p) => p.sku, (p) => p.color);
  }, [products, search]);

  return (
    <div>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" role="combobox" aria-expanded={open} className="mt-1 h-9 w-full justify-between text-sm font-normal">
            {value || 'Selecionar placa...'}
            <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[350px] p-0" align="start">
          <Command shouldFilter={false}>
            <CommandInput placeholder="Buscar placa de palmilha..." value={search} onValueChange={setSearch} />
            <CommandList>
              <CommandEmpty>Nenhuma placa encontrada nos grupos de palmilha.</CommandEmpty>
              <CommandGroup heading={`Placas disponíveis (${filtered.length})`}>
                {filtered.map((p: any) => (
                  <CommandItem key={p.id} value={p.id} onSelect={() => { onChange(p.name + (p.color ? ` (${p.color})` : '')); setOpen(false); setSearch(''); }}>
                    <Check className={cn("mr-2 h-4 w-4", value === (p.name + (p.color ? ` (${p.color})` : '')) ? "opacity-100" : "opacity-0")} />
                    <div className="flex flex-col">
                      <span className="text-sm"><HighlightMatch text={`${p.name}${p.color ? ` (${p.color})` : ''}`} term={search} /></span>
                      <span className="text-xs text-muted-foreground"><HighlightMatch text={`${p.groupName} • ${p.sku || 'sem SKU'}`} term={search} /> • Estoque: {Number(p.quantity || 0).toLocaleString('pt-BR')}</span>
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

   /* ===== Forração Color Mapping Panel (cabedal color → lining color) ===== */
   function ForracaoColorMappingPanel({ sheetId, corPredominanteId, liningGroupName, liningColorMappings, upsertLining, products, groups }: {
     sheetId: string;
     corPredominanteId: string | null;
     liningGroupName: string;
     liningColorMappings: any[];
     upsertLining: any;
     products: any[];
     groups: any[];
   }) {
     const cabedelColors = useMemo(() => {
       if (!corPredominanteId) return [];
       const groupProducts = products.filter((p: any) => p.active && p.group_id === corPredominanteId);
       const colors = new Set<string>();
       groupProducts.forEach((p: any) => {
         if (p.color?.trim()) {
           p.color.split(',').forEach((c: string) => { const t = c.trim(); if (t) colors.add(t); });
         }
       });
       return Array.from(colors).sort((a, b) => a.localeCompare(b, 'pt-BR'));
     }, [corPredominanteId, products]);
 
     const liningGroup = groups.find((g: any) => g.name === liningGroupName);
     const liningColors = useMemo(() => {
       if (!liningGroup) return [];
       const colors = products
         .filter((p: any) => p.group_id === liningGroup.id && p.color?.trim())
         .map((p: any) => p.color as string);
       return [...new Set(colors)].sort();
     }, [products, liningGroup]);
 
     const mappingMap = useMemo(() => {
       const m = new Map<string, string>();
       liningColorMappings.forEach((mc: any) => m.set((mc.cabedal_color || '').toLowerCase(), mc.lining_color));
       return m;
     }, [liningColorMappings]);
 
     const defaultLining = mappingMap.get(LINING_DEFAULT_KEY) || '';
 
     if (cabedelColors.length === 0) return null;
 
     return (
       <div className="rounded-lg border border-purple-200 dark:border-purple-800 bg-purple-50/50 dark:bg-purple-950/20 p-4 space-y-3">
         <div className="flex items-center gap-2">
           <Scissors className="h-4 w-4 text-purple-600" />
           <h3 className="text-sm font-bold">Cor da Forração por Cor de Cabedal</h3>
           <Badge variant="outline" className="text-xs ml-auto">
             {liningColorMappings.filter((m: any) => m.cabedal_color !== LINING_DEFAULT_KEY).length}/{cabedelColors.length} mapeados
           </Badge>
         </div>
         <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {cabedelColors.map(colorName => {
              const currentLining = mappingMap.get(colorName.toLowerCase()) || (colorName.toLowerCase() === 'preto' ? 'Preto' : defaultLining);
              return (
                <div key={colorName} className="flex flex-col gap-2 p-2 rounded-md border bg-card">
                  <div className="flex items-center gap-2">
                    <div className="flex flex-col min-w-0 flex-1">
                      <span className="text-xs text-muted-foreground uppercase tracking-wider">Cabedal</span>
                      <span className="text-xs font-medium truncate">{colorName}</span>
                    </div>
                    <span className="text-muted-foreground text-xs">→</span>
                    <div className="flex-1 min-w-0">
                      <Select
                        value={currentLining}
                        onValueChange={v => upsertLining.mutate({ sheetId, cabedelColor: colorName, liningColor: v })}
                      >
                        <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Cor forração..." /></SelectTrigger>
                        <SelectContent>
                          {liningColors.map(lc => (
                            <SelectItem key={lc} value={lc} className="text-xs">{lc}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>
              );
            })}
         </div>
       </div>
     );
   }
 
   /* ===== Palmilha Color Mapping Panel (cabedal color → palmilha color) ===== */
    function PalmilhaColorMappingPanel({ sheetId, corPredominanteId, corSoladoId, insoleGroupName, palmilhaColorMappings, upsertPalmilha, products, groups, insoleMode }: {
   sheetId: string;
   corPredominanteId: string | null;
   corSoladoId?: string | null;
   insoleGroupName: string;
   palmilhaColorMappings: any[];
   upsertPalmilha: any;
   products: any[];
   groups: any[];
   insoleMode?: string;
 }) {
   const [sourceType, setSourceType] = useState<'cabedal' | 'solado'>('cabedal');

  // Cabedal colors come from the predominant color group (same source as SoleColorMappingPanel)
  const sourceColors = useMemo(() => {
    const groupId = sourceType === 'cabedal' ? corPredominanteId : corSoladoId;
    if (!groupId) return [];
    const groupProducts = products.filter((p: any) => p.active && p.group_id === groupId);
    const colors = new Set<string>();
    groupProducts.forEach((p: any) => {
      if (p.color?.trim()) {
        p.color.split(',').forEach((c: string) => { const t = c.trim(); if (t) colors.add(t); });
      }
    });
    return Array.from(colors).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [corPredominanteId, corSoladoId, products, sourceType]);

   const normalizeBasePalmilha = (name: string, color?: string | null): string => {
     return getSoleModelName(name, color).toLowerCase();
   };

   const palmilhaModels = useMemo(() => {
     const insoleGroup = groups.find((g: any) => g.name === insoleGroupName);
     if (!insoleGroup) return [];
     const allPalmilhas = products.filter((p: any) => p.active && p.group_id === insoleGroup.id);
     const modelMap = new Map<string, { key: string; displayName: string; groupId: string; groupName: string; ids: string[] }>();
     allPalmilhas.forEach((p: any) => {
       const key = normalizeBasePalmilha(p.name, p.color);
       const displayName = getSoleModelName(p.name, p.color);
       const existing = modelMap.get(key);
       if (existing) {
         existing.ids.push(p.id);
       } else {
         modelMap.set(key, { key, displayName, groupId: p.group_id, groupName: insoleGroupName, ids: [p.id] });
       }
     });
     return Array.from(modelMap.values()).sort((a, b) => a.displayName.localeCompare(b.displayName, 'pt-BR'));
   }, [products, groups, insoleGroupName]);

   const availablePalmilhaColors = useMemo(() => {
     const insoleGroup = groups.find((g: any) => g.name === insoleGroupName);
     if (!insoleGroup) return [];
     const colors = products.filter((p: any) => p.group_id === insoleGroup.id && p.color?.trim()).map((p: any) => p.color as string);
     return [...new Set(colors)].sort();
   }, [products, groups, insoleGroupName]);

   const mappingMap = useMemo(() => {
     const m = new Map<string, any>();
     palmilhaColorMappings.forEach((mc: any) => m.set((mc.cabedal_color || '').toLowerCase(), mc));
     return m;
   }, [palmilhaColorMappings]);

   const defaultMapping = mappingMap.get(PALMILHA_DEFAULT_KEY);
   const defaultPalmilhaColor = defaultMapping?.palmilha_color || '';

   const [selectedModelKey, setSelectedModelKey] = useState<string | null>(() => {
     const firstWithProduct = palmilhaColorMappings.find(m => m.palmilha_product_id);
     if (firstWithProduct) {
       const product = products.find(p => p.id === firstWithProduct.palmilha_product_id);
       if (product) return normalizeBasePalmilha(product.name, product.color);
     }
     return null;
   });

   if (sourceColors.length === 0) {
    return (
      <p className="text-xs text-warning flex items-center gap-1">
        <AlertTriangle className="h-3 w-3" />
        Nenhuma cor encontrada no grupo de cor predominante. Configure as cores do produto primeiro.
      </p>
    );
  }

  return (
    <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/20 p-4 space-y-3">
      <div className="flex items-center gap-2">
        <Shield className="h-4 w-4 text-blue-600" />
        <h3 className="text-sm font-bold">Cor da Palmilha por Cor de Cabedal</h3>
        <Badge variant="outline" className="text-xs ml-auto">
         {palmilhaColorMappings.filter((m: any) => m.cabedal_color !== PALMILHA_DEFAULT_KEY && m.sole_color !== PALMILHA_DEFAULT_KEY).length}/{sourceColors.length} mapeados
        </Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        Para cada cor de cabedal, defina qual palmilha será utilizada. O padrão (exceto Preto) aplica a mesma palmilha para todas as demais cores.
      </p>

       {palmilhaModels.length > 0 && (
         <div className="flex flex-col gap-2 max-w-sm">
           <label className="text-xs font-medium uppercase text-muted-foreground">Modelo de Palmilha (Opcional p/ Unidades)</label>
           <Select value={selectedModelKey || 'none'} onValueChange={v => setSelectedModelKey(v === 'none' ? null : v)}>
             <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Selecione o modelo..." /></SelectTrigger>
             <SelectContent>
               <SelectItem value="none">Apenas cores (Material)</SelectItem>
               {palmilhaModels.map(m => (
                 <SelectItem key={m.key} value={m.key} className="text-xs">{m.displayName}</SelectItem>
               ))}
             </SelectContent>
           </Select>
         </div>
       )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {sourceColors.map(colorName => {
          const isPreto = colorName.toLowerCase() === 'preto';
          const mapping = mappingMap.get(colorName.toLowerCase());
          const currentPalmilhaColor = mapping?.palmilha_color || (isPreto ? 'Preto' : defaultPalmilhaColor);
          const currentProductId = mapping?.palmilha_product_id || null;
          const model = selectedModelKey ? palmilhaModels.find(m => m.key === selectedModelKey) : null;
          return (
            <div key={colorName} className="flex flex-col gap-2 p-2 rounded-md border bg-card">
              <div className="flex items-center gap-2">
                <div className="flex flex-col min-w-0 flex-1">
                  <span className="text-xs text-muted-foreground uppercase tracking-wider">
                    {sourceType === 'cabedal' ? 'Cabedal' : 'Solado'}
                  </span>
                  <span className="text-xs font-medium truncate">{colorName}</span>
                </div>
                <span className="text-muted-foreground text-xs">→</span>
                <div className="flex-1 min-w-0">
                  {model ? (
                    <Select
                      value={currentProductId || 'none'}
                      onValueChange={v => {
                        const pid = v === 'none' ? null : v;
                        const p = products.find(prod => prod.id === pid);
                        upsertPalmilha.mutate({
                          sheetId,
                          cabedelColor: sourceType === 'cabedal' ? colorName : '',
                          soleColor: sourceType === 'solado' ? colorName : '',
                          palmilhaColor: p?.color || '',
                          palmilhaProductId: pid,
                          palmilhaGroupId: model.groupId
                        });
                      }}
                    >
                      <SelectTrigger className="h-8 text-xs truncate">
                        <SelectValue placeholder="Selecione palmilha..." />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none" className="text-xs text-muted-foreground">Nenhuma</SelectItem>
                        {products.filter(p => p.group_id === model.groupId && normalizeBasePalmilha(p.name, p.color) === model.key).map(p => (
                          <SelectItem key={p.id} value={p.id} className="text-xs">{p.color || p.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    availablePalmilhaColors.length > 0 ? (
                      <Select
                        value={currentPalmilhaColor}
                        onValueChange={v => upsertPalmilha.mutate({
                          sheetId,
                          cabedelColor: sourceType === 'cabedal' ? colorName : '',
                          soleColor: sourceType === 'solado' ? colorName : '',
                          palmilhaColor: v
                        })}
                      >
                        <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Cor palmilha..." /></SelectTrigger>
                        <SelectContent>
                          {availablePalmilhaColors.map(pc => (
                            <SelectItem key={pc} value={pc} className="text-xs">{pc}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <p className="text-xs text-warning">Sem cores no grupo</p>
                    )
                  )}
                </div>
              </div>
              {!isPreto && !model && availablePalmilhaColors.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                     const palmilhaToSet = currentPalmilhaColor || availablePalmilhaColors[0];
                     if (!palmilhaToSet) return;
                     if (defaultPalmilhaColor === palmilhaToSet) {
                       upsertPalmilha.mutate({ sheetId, cabedelColor: PALMILHA_DEFAULT_KEY, palmilhaColor: '' });
                     } else {
                       upsertPalmilha.mutate({ sheetId, cabedelColor: PALMILHA_DEFAULT_KEY, palmilhaColor: palmilhaToSet });
                     }
                   }}
                   className={`text-xs px-2 py-1 rounded-md border transition-colors ${
                     defaultPalmilhaColor && defaultPalmilhaColor === currentPalmilhaColor
                       ? 'bg-blue-500/10 border-blue-500/30 text-blue-600 dark:text-blue-400 font-semibold'
                       : 'bg-muted/50 border-border text-muted-foreground hover:bg-muted'
                   }`}
                 >
                   {defaultPalmilhaColor && defaultPalmilhaColor === currentPalmilhaColor
                     ? '✓ Padrão para todas as cores (exceto Preto)'
                     : 'Usar esta palmilha como padrão'}
                 </button>
               )}
               {isPreto && (
                 <p className="text-xs text-blue-600 dark:text-blue-400">
                   Regra recomendada: cabedal preto → palmilha preta.
                 </p>
               )}
             </div>
           );
         })}
       </div>
    </div>
  );
}

/* ===== Sole Color by Insole Color Mapping Panel (legacy, not rendered) ===== */
const TODAS_AS_CORES_KEY = '__TODAS_EXCETO_PRETO__';

function InsoleColorMappingPanel({ sheetId, soleGroupId, insoleGroupName, insoleColorMappings, upsertInsoleColor, products, groups }: {
  sheetId: string;
  soleGroupId: string;
  insoleGroupName: string;
  insoleColorMappings: any[];
  upsertInsoleColor: any;
  products: any[];
  groups: any[];
}) {
  const soleColors = useMemo(() => {
    const colors = products
      .filter((p: any) => p.group_id === soleGroupId && p.color)
      .map((p: any) => p.color as string);
    return [...new Set(colors)].sort();
  }, [products, soleGroupId]);

  const insoleGroup = groups.find((g: any) => g.name === insoleGroupName);
  const insoleColors = useMemo(() => {
    if (!insoleGroup) return [];
    const colors = products
      .filter((p: any) => p.group_id === insoleGroup.id && p.color)
      .map((p: any) => p.color as string);
    return [...new Set(colors)].sort();
  }, [products, insoleGroup]);

  const mappingMap = useMemo(() => {
    const m = new Map<string, string>();
    insoleColorMappings.forEach((ic: any) => m.set(ic.insole_color, ic.sole_color));
    return m;
  }, [insoleColorMappings]);

  const defaultSoleColor = mappingMap.get(TODAS_AS_CORES_KEY) || '';

  const handleToggleTodas = (soleColor: string) => {
    if (defaultSoleColor === soleColor) {
      upsertInsoleColor.mutate({ sheetId, insoleColor: TODAS_AS_CORES_KEY, soleColor: '' });
    } else {
      upsertInsoleColor.mutate({ sheetId, insoleColor: TODAS_AS_CORES_KEY, soleColor });
    }
  };

  if (soleColors.length === 0 || insoleColors.length === 0) return null;

  return (
    <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/20 p-4 space-y-3">
      <div className="flex items-center gap-2">
        <Shield className="h-4 w-4 text-blue-600" />
        <h3 className="text-sm font-bold">Cor do Solado pela Cor da Palmilha</h3>
        <Badge variant="outline" className="text-xs ml-auto">
          {insoleColorMappings.filter((m: any) => m.insole_color !== TODAS_AS_CORES_KEY).length}/{insoleColors.length} mapeados
        </Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        Defina qual cor de solado será usada para cada cor de palmilha. Use a opção de padrão para aplicar a mesma cor de solado em todas as cores, exceto Preto.
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {insoleColors.map(insoleColor => {
          const currentSole = mappingMap.get(insoleColor) || (insoleColor.toLowerCase() === 'preto' ? 'Preto' : defaultSoleColor);
          const isPreto = insoleColor.toLowerCase() === 'preto';
          return (
            <div key={insoleColor} className="flex flex-col gap-2 p-2 rounded-md border bg-card">
              <div className="flex items-center gap-2">
                <div className="flex flex-col min-w-0 flex-1">
                  <span className="text-xs text-muted-foreground uppercase tracking-wider">Palmilha</span>
                  <span className="text-xs font-medium truncate">{insoleColor}</span>
                </div>
                <span className="text-muted-foreground text-xs">→</span>
                <div className="flex-1 min-w-0">
                  <Select
                    value={currentSole}
                    onValueChange={v => {
                      upsertInsoleColor.mutate({ sheetId, insoleColor, soleColor: v });
                    }}
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue placeholder="Cor solado..." />
                    </SelectTrigger>
                    <SelectContent>
                      {soleColors.map(sc => (
                        <SelectItem key={sc} value={sc} className="text-xs">{sc}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {!isPreto && (
                <button
                  type="button"
                  onClick={() => handleToggleTodas(currentSole || 'Caramelo')}
                  className={`text-xs px-2 py-1 rounded-md border transition-colors ${
                    defaultSoleColor === currentSole && currentSole
                      ? 'bg-blue-500/10 border-blue-500/30 text-blue-600 dark:text-blue-400 font-semibold'
                      : 'bg-muted/50 border-border text-muted-foreground hover:bg-muted'
                  }`}
                >
                  {defaultSoleColor === currentSole && currentSole ? '✓ Padrão para todas as cores (exceto Preto)' : 'Usar esta cor de solado como padrão'}
                </button>
              )}
              {isPreto && (
                <p className="text-xs text-blue-600 dark:text-blue-400">
                  Regra recomendada: palmilha preta usa solado preto.
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}




/* ===== Direct Component Select =====
   Lista TODOS os produtos ativos do estoque (não filtra por grupo). Mudado em
   2026-06-04: antes filtrava pelo grupo literal "Componentes" e só achava o
   que estivesse cadastrado nele (1 item no caso do user). O usuário cadastra
   ilhós, fivelas, elásticos, ABS em grupos próprios (ex: "Ilhós 51") —
   trancar pelo nome do grupo escondia 99% do estoque. */



/* PackagingTab is now imported from src/components/technical-sheets/PackagingTab.tsx */
