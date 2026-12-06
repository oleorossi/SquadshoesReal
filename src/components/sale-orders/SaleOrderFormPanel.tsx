 import { useMemo, useEffect, useRef, useState, useCallback, Fragment, memo } from 'react';
import { Plus, CircleNotch as Loader2, User, Truck, ClipboardText as ClipboardList, Info, Percent, CaretUpDown as ChevronsUpDown, CaretDown, Check, ClockCounterClockwise as History, Warning as AlertTriangle, CheckCircle as CheckCircle2, Calculator, Money as Banknote, Receipt, Package, Phone, EnvelopeSimple, CopySimple as Copy, ArrowRight, Trash } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  SaleOrderFormData,
  SaleOrderItemFormData,
  PACKAGING_MODE_LABELS,
  PACKAGING_MODE_CANONICAL,
  type PackagingMode,
  ORDER_TYPES,
  filterProductionSaleOrderItems,
  isProductionExcludedSaleOrderItem,
  saleOrderItemQuantityFromGrade,
  withSaleOrderItemClientKey,
} from '@/hooks/useSaleOrders';
import { volumesForPairs, pairsPerVolumeForMode, isPairAsVolumeMode, collectiveTypeForMode } from '@/lib/packagingPairsPerBox';
import { packSaleOrderItem, packSaleOrderItemBySize, singleSizeMisfits } from '@/lib/boxPacking';
import { resolveColmeiaByGrade, type ColmeiaCatalogBox } from '@/lib/resolveColmeiaByGrade';
import { useAccessControl } from '@/hooks/useAccessControl';
import { useSaleOrderAtelierProductionHolds } from '@/hooks/useSaleOrderAtelierProductionHolds';
import { saleOrderDisplayStatus } from '@/lib/saleOrderCabedalHold';
import { useContractors } from '@/hooks/useContractors';
import { DISPLAY_SECTORS, SECTOR_LABELS, type SectorKey } from '@/lib/sectors';
import { useClientCommercialDefaults } from '@/hooks/useEconomicGroup360';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import SaleOrderItemForm from './SaleOrderItemForm';
import {
  isSaleOrderItemStructurallyIncomplete,
  saleOrderItemUiKey,
} from '@/lib/saleOrderItemDensity';
import { OrderStatusStepper } from '@/components/ui/order-status-stepper';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchClientPriceList, type PriceLookup } from '@/lib/mobile/clientContext';
import { supabase } from '@/integrations/supabase/client';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import { useFactoringConfigs } from '@/components/finance/FactoringTab';
import { useCompanies } from '@/hooks/useNfe';
import { useAllActiveReferenceMaterialVariants } from '@/hooks/useReferenceMaterialVariants';
import {
  internalStrapReadinessKey,
  useInternalStrapReadinessBatch,
  type InternalStrapReadiness,
  type InternalStrapReadinessInput,
} from '@/hooks/useInternalStrapReadiness';
import {
  strapStockLinesItemKey,
  useStrapStockLinesBatch,
  type StrapStockLine,
  type StrapStockLinesInput,
} from '@/hooks/useStrapStockLines';
import {
  useActiveReferenceTerceirizacoesBatch,
  type ReferenceTerceirizacao,
} from '@/hooks/useReferenceTerceirizacoes';
import {
  canEditSaleOrderFactoring,
  isCommittedSaleOrderStrapSnapshotStatus,
} from '@/lib/saleOrderStateMachine';
import { applyClientCommercialDefaultsToForm } from '@/lib/saleOrderCommercialDefaults';
import { strapColorMode, technicalStrapLineId } from '@/lib/technicalStrapLines';
import { strapLinesForStockPreview } from '@/lib/reconcileStrapSnapshots';
import {
  applyStrapPvOrigemChangesToItems,
  collectStrapPvOrigemChanges,
} from '@/lib/strapPvOrigem';
import { strapIdentityBasis } from '@/lib/strapIdentity';
import {
  calculateFactoringDiscount,
  parsePaymentConditionInstallments,
} from '@/lib/factoringCalc';
import { computeARSchedule } from '@/lib/saleOrderAR';
import { getMaterialVariantReadinessIssue } from '@/lib/saleOrderCommercialReadiness';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { SearchLocatorStrip } from '@/components/ui/searchable-select';
import { SEARCH_RENDER_CAP, capSearchResults, searchMatchesAllTerms, searchRefineHint, rankBySearchScore } from '@/lib/searchUtils';
import { HighlightMatch } from '@/components/ui/highlight-match';
import { cn } from '@/lib/utils';
import { QuickAddItemsSheet } from '@/components/sale-orders/QuickAddItemsSheet';
import { isBlankSaleOrderDraftItem } from '@/lib/saleOrderQuickAdd';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ArtisanalStrapEditor } from '@/components/artisanal-straps/ArtisanalStrapEditor';
import {
  listOrderBuyReadyStrapGaps,
  strapLineIsPvBuyReadyChoice,
  strapLineWantsBuyReady,
  type OrderBuyReadyStrapGap,
} from '@/lib/buyReadyStrapGap';
import { setStrapSourcing } from '@/lib/strapSourcing';
import type { ArtisanalStrapCatalog } from '@/hooks/useArtisanalStraps';
import { useArtisanalStrapCatalogDiagnostics } from '@/hooks/useArtisanalStraps';


interface Client {
  id: string;
  razao_social: string;
  cnpj?: string | null;
  contato?: string | null;
  active: boolean;
  client_number?: string | null;
  credit_limit?: number | null;
}

interface Representative {
  id: string;
  name: string;
  email: string;
  phone: string;
  commission_pct: number;
  active: boolean;
}

interface SolePackagingGroup {
  id: string;
  name: string;
  box_type_id: string | null;
  box_type_master_id: string | null;
  box_type_colmeia_id: string | null;
  box_type_fitilho_id: string | null;
  pairs_per_box_individual: number | null;
  pairs_per_box_master: number | null;
  pairs_per_box_colmeia: number | null;
  pairs_per_box_fitilho: number | null;
}

interface SaleOrderPackagingBox {
  id: string;
  nome: string;
  tipo: string | null;
  pairs_per_box_default: number | null;
  metros_per_amarrado_default: number | null;
  comprimento_cm: number | null;
  largura_cm: number | null;
  altura_cm: number | null;
  peso_kg: number | null;
  quantity: number | null;
  active: boolean | null;
}

interface Props {
  saleOrderId?: string | null;
  form: SaleOrderFormData;
  setForm: (fn: (f: SaleOrderFormData) => SaleOrderFormData) => void;
  items: SaleOrderItemFormData[];
  setItems: (fn: (prev: SaleOrderItemFormData[]) => SaleOrderItemFormData[]) => void;
  clients: Client[];
  representatives: Representative[];
  references: any[];
  isAdmin: boolean;
  selectedClientId: string;
  onClientSelect: (clientId: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onCancel: () => void;
  /** Disparado no primeiro INPUT REAL do usuário (evento de DOM, não setState).
   *  É o que separa edição de hidratação programática — ver a nota no <form>. */
  onUserEdit?: () => void;
  isPending: boolean;
  submitLabel: string;
  packagingProductId?: string;
  onPackagingProductChange?: (id: string) => void;
  packagingQuantity?: number;
  onPackagingQuantityChange?: (qty: number) => void;
  onSaveStateAndNavigate?: () => void;
  /** "Copiar p/ novo PV" na barra de lote: recebe os índices selecionados e o
   *  pai (SaleOrderForm em modo edição) semeia /sales/new com esses itens +
   *  dados do cliente deste pedido. Ausente = botão não aparece (criação). */
  onCopyToNewOrder?: (indices: number[]) => void;
  /** "Mover p/ novo PV": mesmo seed da cópia, mas o pai tira os itens do PV
   *  origem depois que o pedido novo é criado. Ausente = botão não aparece.
   *  A guarda de "nunca esvaziar o pedido" fica AQUI, igual à exclusão. */
  onMoveToNewOrder?: (indices: number[]) => void;
  /** "Excluir selecionados" na barra de lote: recebe os índices selecionados e o
   *  pai tira os itens da lista e oferece Desfazer. Ausente = botão não aparece.
   *  A guarda de "nunca excluir o último item" fica AQUI no painel, que é quem
   *  conhece a seleção. */
  onDeleteSelectedItems?: (indices: number[]) => void;
  /** Data mínima viável calculada (ISO yyyy-mm-dd). Quando delivery_deadline < esta data,
   *  exibe alerta vermelho persistente ao lado do campo. */
  minBillingISO?: string | null;
  /** True enquanto recalcula a data mínima (mostra spinner em vez de alerta). */
  computingMinBilling?: boolean;
  /** Reporta itens com cor não cadastrada — pra o pai BLOQUEAR o salvamento. */
  onColorIssueChange?: (index: number, info: { color: string; materials: string[] } | null) => void;
  /** Catálogo de tiras já buscado pelo SaleOrderForm — evita N× fetch por item. */
  strapCatalog?: unknown;
  strapCatalogLoading?: boolean;
}

const emptyItem = (): SaleOrderItemFormData => withSaleOrderItemClientKey({
  reference_id: '', color: '', grade: {}, unit_price: 0, quantity: 0, fichas: 1,
});

/**
 * Reindexa a seleção do bulk-edit depois que o item `removedIdx` sai da lista.
 * A seleção é guardada por ÍNDICE, e remover um item desloca todos os que vêm
 * depois — sem isto, a ação em lote (preço, fichas, grade, cópia pra novo PV)
 * cai em silêncio no item que PASSOU a ocupar aquele índice.
 */
export function remapSelectionAfterRemoval(selection: Set<number>, removedIdx: number): Set<number> {
  const next = new Set<number>();
  selection.forEach(i => {
    if (i === removedIdx) return;         // o próprio removido sai da seleção
    next.add(i > removedIdx ? i - 1 : i); // quem vinha depois desce uma posição
  });
  return next;
}

/** Item retirado da lista + de onde ele saiu, pro Desfazer devolver no lugar. */
export interface RemovedItemSnapshot {
  item: SaleOrderItemFormData;
  index: number;
}

/**
 * Tira de uma vez todos os itens dos índices dados. Devolve a lista restante e o
 * que saiu, com a posição original de cada um — é esse retrato que o "Desfazer"
 * usa. Índice repetido ou fora da lista é ignorado.
 */
export function removeItemsAtIndices(
  items: SaleOrderItemFormData[],
  indices: number[],
): { remaining: SaleOrderItemFormData[]; removed: RemovedItemSnapshot[] } {
  const alvo = new Set(indices);
  const remaining: SaleOrderItemFormData[] = [];
  const removed: RemovedItemSnapshot[] = [];
  // Soft-excluded legado também sai: o save faz hard-delete seguro
  // (mig 23300/26300). Sem isso a linha morta nunca deixa o editor.
  items.forEach((item, i) => {
    if (alvo.has(i)) removed.push({ item, index: i });
    else remaining.push(item);
  });
  return { remaining, removed };
}

/**
 * Devolve os itens às posições de onde saíram (menor índice primeiro, pra cada
 * inserção não empurrar as seguintes).
 *
 * ⚠ A lista pode ter ENCOLHIDO entre a exclusão e o Desfazer — o usuário pode ter
 * apagado outro item nesse meio-tempo, e o toast fica aberto até ele fechar. Por
 * isso o índice é limitado ao tamanho atual em vez de virar buraco: melhor o item
 * voltar no fim da lista do que não voltar.
 */
export function restoreItemsAt(
  items: SaleOrderItemFormData[],
  removed: RemovedItemSnapshot[],
): SaleOrderItemFormData[] {
  const next = [...items];
  [...removed]
    .sort((a, b) => a.index - b.index)
    .forEach(({ item, index }) => next.splice(Math.min(index, next.length), 0, item));
  return next;
}

/**
 * Assinatura produtiva das tiras do item. A ordem do array é apenas ordem de
 * apresentação/impressão; a identidade da combinação é o UUID imutável de cada
 * linha técnica com sua política e cor canônica. Ordenar pelos UUIDs evita que
 * uma simples reordenação visual impeça a mesclagem de combinações equivalentes.
 * Se qualquer linha ainda for legada, a ordem vira parte da assinatura: é mais
 * seguro deixar de mesclar do que permutar duas cores sem identidade estável.
 */
export function saleOrderItemStrapCombinationSignature(
  item: Pick<SaleOrderItemFormData, 'strap_colors'>,
): string {
  const lines = Array.isArray(item.strap_colors) ? item.strap_colors : [];
  const lineIds = lines.map((line) => technicalStrapLineId(line)?.toLowerCase() || null);
  const allLinesHaveCanonicalIds = lineIds.every(Boolean);
  const signatureLines = lines
    .map((line, index) => [
      allLinesHaveCanonicalIds
        ? lineIds[index]!
        : lineIds[index]
          ? `uuid:${lineIds[index]}`
          : `legacy:${index}`,
      String(line.color_id || '').trim().toLowerCase(),
      strapColorMode(line),
      String(line.base_group_id || line.material_group_id || '').trim().toLowerCase(),
      String(line.identity_group_id || '').trim().toLowerCase(),
      String(line.measure_id || '').trim().toLowerCase(),
      line.identity_basis || 'reference_base',
    ] as const);
  if (allLinesHaveCanonicalIds) {
    signatureLines.sort((a, b) => (
      a[0].localeCompare(b[0])
      || a[1].localeCompare(b[1])
      || a[2].localeCompare(b[2])
    ));
  }
  return JSON.stringify(signatureLines);
}

/** Identidade completa usada tanto para detectar quanto para mesclar duplicatas. */
export function saleOrderItemDuplicateKey(item: SaleOrderItemFormData): string {
  return JSON.stringify([
    item.reference_id,
    item.color || '',
    item.material_variant_id || '',
    item.fichas ?? 1,
    saleOrderItemStrapCombinationSignature(item),
  ]);
}

/**
 * O aviso imediato precisa usar a mesma identidade produtiva do submit/merge.
 * Comparar só referência + cor principal gera falso positivo quando as cores
 * das posições de tira são diferentes.
 */
export function shouldWarnSaleOrderItemDuplicate(
  items: SaleOrderItemFormData[],
  itemIndex: number,
): boolean {
  const item = items[itemIndex];
  if (!item?.reference_id || !item.color || isProductionExcludedSaleOrderItem(item)) return false;
  const key = saleOrderItemDuplicateKey(item);
  return items.some((candidate, candidateIndex) => (
    candidateIndex !== itemIndex
    && !!candidate.reference_id
    && !isProductionExcludedSaleOrderItem(candidate)
    && saleOrderItemDuplicateKey(candidate) === key
  ));
}

/**
 * Marca somente a segunda ocorrência (e seguintes) na ordem visual. A lista
 * pode conter X, Y, X: por isso não basta comparar com o item adjacente.
 */
export function saleOrderDuplicateVisualIndices(
  items: SaleOrderItemFormData[],
  visualOrder: number[],
): Set<number> {
  const seen = new Set<string>();
  const duplicates = new Set<number>();
  visualOrder.forEach((itemIndex) => {
    const item = items[itemIndex];
    if (!item?.reference_id || !item.color || isProductionExcludedSaleOrderItem(item)) return;
    const key = saleOrderItemDuplicateKey(item);
    if (seen.has(key)) duplicates.add(itemIndex);
    else seen.add(key);
  });
  return duplicates;
}

const formatCurrency = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);

function SearchableClientSelect({ clients, value, onSelect }: {
  clients: { id: string; razao_social: string; cnpj?: string | null; client_number?: string | null }[];
  value: string;
  onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const selected = clients.find(c => c.id === value);
  const label = selected
    ? `${selected.client_number ? `#${selected.client_number} — ` : ''}${selected.razao_social}`
    : 'Buscar cliente...';

  // Fetch recent customers from latest sale orders
  const { data: recentClientNames = [] } = useQuery({
    queryKey: ['recent_sale_order_clients'],
    queryFn: async () => {
      const { data } = await supabase
        .from('sale_orders')
        .select('client_name')
        .order('created_at', { ascending: false })
        .limit(20);
      if (!data) return [];
      const unique = [...new Set(data.map(d => d.client_name).filter(Boolean))];
      return unique.slice(0, 5);
    },
    staleTime: 60_000,
  });

  const recentClients = useMemo(() => {
    return recentClientNames
      .map(name => clients.find(c => c.razao_social === name))
      .filter(Boolean) as typeof clients;
  }, [recentClientNames, clients]);

  const filteredClients = useMemo(() => {
    if (!search.trim()) return clients;
    const hits = clients.filter(c =>
      searchMatchesAllTerms(search, c.razao_social, c.cnpj, c.client_number != null ? String(c.client_number) : null),
    );
    return rankBySearchScore(
      hits,
      search,
      (c) => c.razao_social,
      (c) => c.cnpj,
      (c) => (c.client_number != null ? String(c.client_number) : null),
    );
  }, [clients, search]);

  const { visible, capped, totalMatched, cap } = useMemo(
    () => capSearchResults(filteredClients, SEARCH_RENDER_CAP),
    [filteredClients],
  );

  const clientDisplay = (c: typeof clients[number], withCnpj = false) =>
    `${c.client_number ? `#${c.client_number} — ` : ''}${c.razao_social}${withCnpj && c.cnpj ? ` (${c.cnpj})` : ''}`;

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setSearch(''); }}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={open} className="h-9 w-full justify-between font-normal text-left">
          <span className="truncate">{label}</span>
          <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
        <Command shouldFilter={false} label="Buscar por nome, CNPJ ou código...">
          <SearchLocatorStrip
            label="Localizar cliente"
            matchedCount={totalMatched}
            totalCount={clients.length}
            hasQuery={!!search.trim()}
          />
          <CommandInput
            placeholder="Buscar por nome, CNPJ ou código..."
            aria-label="Buscar por nome, CNPJ ou código..."
            value={search}
            onValueChange={setSearch}
          />
          <CommandList>
            <CommandEmpty>
              {search ? (
                <span className="flex flex-col items-center gap-2">
                  <span>Nenhum resultado para "{search}"</span>
                  <Button type="button" variant="outline" size="sm" onClick={() => setSearch('')}>Limpar busca</Button>
                </span>
              ) : (
                'Nenhum cliente encontrado.'
              )}
            </CommandEmpty>
            {!search.trim() && recentClients.length > 0 && (
              <CommandGroup heading="Recentes">
                {recentClients.map(c => (
                  <CommandItem
                    key={`recent-${c.id}`}
                    value={c.id}
                    onSelect={() => { onSelect(c.id); setOpen(false); setSearch(''); }}
                  >
                    <History className="mr-2 h-3 w-3 text-muted-foreground" />
                    <Check className={cn('mr-2 h-3.5 w-3.5', value === c.id ? 'opacity-100' : 'opacity-0')} />
                    <span className="truncate"><HighlightMatch text={clientDisplay(c)} term={search} /></span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            <CommandGroup heading={recentClients.length > 0 && !search.trim() ? 'Todos os Clientes' : undefined}>
              {visible.map(c => (
                <CommandItem
                  key={c.id}
                  value={c.id}
                  onSelect={() => { onSelect(c.id); setOpen(false); setSearch(''); }}
                >
                  <Check className={cn('mr-2 h-3.5 w-3.5', value === c.id ? 'opacity-100' : 'opacity-0')} />
                  <span className="truncate"><HighlightMatch text={clientDisplay(c, true)} term={search} /></span>
                </CommandItem>
              ))}
              {capped && (
                <div className="px-2 py-1.5 text-xs text-muted-foreground">
                  {searchRefineHint(totalMatched, cap)}
                </div>
              )}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function FactoringField({ form, setForm, totalValue }: {
  form: SaleOrderFormData;
  setForm: (fn: (f: SaleOrderFormData) => SaleOrderFormData) => void;
  totalValue: number;
}) {
  // Detalhes da simulação ficam colapsados por padrão — o card era um wall-of-text.
  // Resumo (taxa%, valor descontado, líquido) sempre visível; detalhamento sob demanda.
  const [showSimDetails, setShowSimDetails] = useState(false);
  const { data: configs = [] } = useFactoringConfigs();
  const activeConfigs = configs.filter(c => c.active);
  const selectedConfig = activeConfigs.find(c => c.id === form.factoring_config_id);
  const factoringEditable = canEditSaleOrderFactoring(form.status);

  const simulation = (() => {
    if (!selectedConfig || totalValue <= 0) return null;
    const days = parsePaymentConditionInstallments(form.payment_condition);
    if (days.length === 0) return null;
    const result = calculateFactoringDiscount({
      total: totalValue,
      monthlyInterestRate: selectedConfig.monthly_interest_rate,
      paymentCondition: form.payment_condition,
      deliveryMonth: form.delivery_month,
      deliveryWeek: form.delivery_week,
      fallbackReceivingDays: selectedConfig.receiving_days,
    });
    return {
      days,
      avgDays: result.totalInterestDays,
      months: result.periods,
      discountPct: result.discountPct,
      discount: result.discount,
      net: result.pv,
      // Audit B2 (round 28): expõe a fonte do cálculo. 'delivery+payment' = exato
      // (data entrega real + condição). 'fallback' = aproximado (faltou data).
      // 'none' = sem desconto. UI usa pra avisar quando desconto pode divergir.
      source: result.source,
    };
  })();

  const fmt = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  return (
    <div className="p-3 rounded-lg border border-border/50 bg-muted/10 space-y-3">
      <div className="flex items-center gap-3">
        <Checkbox
          id="is_factoring"
          checked={form.is_factoring}
          disabled={!factoringEditable}
          onCheckedChange={(checked) => setForm(f => ({
            ...f,
            is_factoring: !!checked,
            factoring_config_id: checked ? (activeConfigs[0]?.id || '') : '',
          }))}
        />
        <Label
          htmlFor="is_factoring"
          className={`text-xs font-bold flex items-center gap-1.5 ${factoringEditable ? 'cursor-pointer' : 'cursor-not-allowed opacity-70'}`}
        >
          <Percent className="h-3.5 w-3.5 text-primary" />
          Pedido via Factoring
        </Label>
      </div>

      {!factoringEditable && (
        <p className="text-xs text-muted-foreground leading-snug">
          Factoring só pode mudar antes da aprovação (Rascunho/Pendente).
        </p>
      )}

      {form.is_factoring && (
        <div className="space-y-3">
          <div>
            <Label className="text-xs text-muted-foreground uppercase font-bold mb-1 block">
              Factoring <span className="text-destructive">*</span>
            </Label>
            {/* Audit visual: factoring marcado mas sem config selecionada gerava
                erro silencioso no save. Agora destaca em vermelho e o handler
                no submit bloqueia. */}
            <Select
              value={form.factoring_config_id}
              disabled={!factoringEditable}
              onValueChange={v => setForm(f => ({ ...f, factoring_config_id: v }))}
            >
              <SelectTrigger className={`h-9 ${!form.factoring_config_id ? 'border-destructive focus:ring-destructive' : ''}`}>
                <SelectValue placeholder="Selecione a factoring..." />
              </SelectTrigger>
              <SelectContent>
                {activeConfigs.map(c => (
                  <SelectItem key={c.id} value={c.id}>{c.name} ({c.monthly_interest_rate}% a.m.)</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!form.factoring_config_id && (
              <p className="text-xs text-destructive mt-1">Selecione qual factoring está antecipando este pedido.</p>
            )}
          </div>

          {form.is_factoring && !form.payment_condition && (
            /* Audit visual: hint pra completar condição pagamento — sem ela o
               cálculo cai no fallback de receiving_days, subestimando o desconto. */
            <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-2 flex items-start gap-2">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 mt-0.5" />
              <div className="text-xs text-amber-700 dark:text-amber-300">
                <span className="font-semibold">Informe a condição de pagamento</span> (ex: 30/60/90 DIAS)
                no campo correspondente — sem ela o desconto factoring é calculado por estimativa
                e pode divergir do valor real.
              </div>
            </div>
          )}

          {/* Simulação de desconto — resumo compacto, expansível pra detalhes */}
          {simulation ? (
            <div className={`rounded-md border p-2.5 ${
              simulation.source === 'fallback'
                ? 'border-orange-500/40 bg-orange-500/5'
                : 'border-amber-500/30 bg-amber-500/5'
            }`}>
              {/* Resumo sempre visível — 1 linha */}
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-bold uppercase text-amber-700 dark:text-amber-300 tracking-wide">
                    Desconto factoring
                  </span>
                  {simulation.source === 'delivery+payment' ? (
                    <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
                      title="Cálculo exato">
                      EXATO
                    </span>
                  ) : (
                    <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-orange-500/15 text-orange-700 dark:text-orange-300 border border-orange-500/40"
                      title="Cálculo aproximado — faltam dados">
                      ESTIMADO
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 text-xs font-mono">
                  <span className="text-destructive font-bold">
                    -{fmt(simulation.discount)} ({simulation.discountPct.toFixed(2)}%)
                  </span>
                  <span className="text-green-700 font-bold">
                    Líquido {fmt(simulation.net)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowSimDetails(s => !s)}
                    className="text-xs font-medium text-muted-foreground hover:text-foreground underline underline-offset-2"
                  >
                    {showSimDetails ? 'Ocultar' : 'Detalhar'}
                  </button>
                </div>
              </div>
              {/* Detalhes — só quando expandido */}
              {showSimDetails && (
                <div className="mt-2 pt-2 border-t border-amber-500/20 text-xs space-y-1">
                  {simulation.source === 'fallback' && (
                    <p className="text-xs text-orange-700 dark:text-orange-300">
                      ⚠ Preencha <span className="font-semibold">mês + semana de faturamento</span> e
                      <span className="font-semibold"> condição de pagamento</span> pra simulação ficar exata.
                    </p>
                  )}
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Parcelas:</span>
                    <span className="font-medium">
                      {simulation.days.join(' / ')} dias → média {simulation.avgDays.toFixed(0)}d ({simulation.months.toFixed(1)} meses)
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Taxa:</span>
                    <span className="font-medium">
                      {selectedConfig!.monthly_interest_rate}% a.m. × {simulation.months.toFixed(1)} meses
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Valor bruto:</span>
                    <span className="font-mono">{fmt(totalValue)}</span>
                  </div>
                </div>
              )}
            </div>
          ) : selectedConfig && totalValue > 0 && (
            <p className="text-xs text-muted-foreground italic">
              Informe a condição de pagamento (ex: 30/60/90 DIAS) para simular o desconto.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** Lista de itens memoizada: tipar no header comercial (cliente/notas) não
 *  re-reconcilia o mapa de SaleOrderItemForm — o memo do item já protege
 *  irmãos na digitação de grade; isto protege a lista inteira na digitação
 *  do cabeçalho. */
interface SaleOrderItemsListProps {
  items: SaleOrderItemFormData[];
  sortedIndices: number[];
  duplicateItemIndices: Set<number>;
  references: any[];
  saleOrderId?: string | null;
  saleOrderStatus?: string | null;
  billingWeek: string | null;
  requiredAt: string | null;
  mainProductionStart?: string | null;
  isAdmin: boolean;
  priceLookup?: PriceLookup;
  maxDiscountPct: number;
  variantsByRef: ReadonlyMap<string, readonly any[]>;
  selectedItemIndices: Set<number>;
  onColorIssueChange?: Props['onColorIssueChange'];
  onSheetMaterialSelectableChange: (index: number, selectable: boolean) => void;
  onUpdate: (idx: number, field: string, value: any) => void;
  onUpdateFields: (idx: number, patch: Partial<SaleOrderItemFormData>) => void;
  onRemove: (idx: number) => void;
  onCopyGradeFromPrevious: (idx: number) => void;
  onSaveStateAndNavigate?: () => void;
  onToggleSelect: (idx: number) => void;
  /** Paint-select: só marca (nunca desmarca). */
  onPaintSelect?: (idx: number) => void;
  sharedProducts: Array<{ id: string; name: string | null; color: string | null; group_id: string | null; category: string | null; active: boolean | null }>;
  sharedProductGroups: Array<{ id: string; name: string | null; colors: unknown; is_color_agnostic: boolean | null }>;
  sharedStrapCatalog?: unknown;
  sharedStrapCatalogLoading?: boolean;
  sharedInternalStrapReadinessByKey?: ReadonlyMap<string, InternalStrapReadiness>;
  sharedStrapStockLinesByKey?: ReadonlyMap<string, StrapStockLine[]>;
  sharedStrapStockLinesLoading?: boolean;
  sharedStrapStockLinesError?: boolean;
  sharedReferenceTerceirizacoesByRef?: ReadonlyMap<string, ReferenceTerceirizacao[]>;
  sharedReferenceTerceirizacoesLoading?: boolean;
  sharedReferenceTerceirizacoesFailed?: boolean;
  onRetrySharedReferenceTerceirizacoes?: () => void;
}

const SaleOrderItemsList = memo(function SaleOrderItemsList({
  items,
  sortedIndices,
  duplicateItemIndices,
  references,
  saleOrderId,
  saleOrderStatus,
  billingWeek,
  requiredAt,
  isAdmin,
  priceLookup,
  maxDiscountPct,
  variantsByRef,
  selectedItemIndices,
  onColorIssueChange,
  onSheetMaterialSelectableChange,
  onUpdate,
  onUpdateFields,
  onRemove,
  onCopyGradeFromPrevious,
  onSaveStateAndNavigate,
  onToggleSelect,
  onPaintSelect,
  sharedProducts,
  sharedProductGroups,
  sharedStrapCatalog,
  sharedStrapCatalogLoading,
  sharedInternalStrapReadinessByKey,
  sharedStrapStockLinesByKey,
  sharedStrapStockLinesLoading,
  sharedStrapStockLinesError,
  sharedReferenceTerceirizacoesByRef,
  sharedReferenceTerceirizacoesLoading,
  sharedReferenceTerceirizacoesFailed,
  onRetrySharedReferenceTerceirizacoes,
  mainProductionStart,
}: SaleOrderItemsListProps) {
  // Densidade do PV (1C/2B/4B): itens colapsados por padrão; vários podem
  // ficar abertos; no load abre só o 1º estruturalmente incompleto.
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const didSeedExpand = useRef(false);
  const prevItemCount = useRef(items.length);
  // Paint-select (mesmo contrato do Duplicar para lojas): arrastar só marca.
  const paintingRef = useRef(false);
  const paintedRef = useRef<Set<number>>(new Set());
  const draggedRef = useRef(false);
  const startWasSelectedRef = useRef(false);

  useEffect(() => {
    if (didSeedExpand.current || items.length === 0) return;
    didSeedExpand.current = true;
    const incompleteIdx = sortedIndices.find((i) => isSaleOrderItemStructurallyIncomplete(items[i]));
    if (incompleteIdx === undefined) {
      setExpandedKeys(new Set());
      return;
    }
    setExpandedKeys(new Set([saleOrderItemUiKey(items[incompleteIdx], incompleteIdx)]));
  }, [items, sortedIndices]);

  useEffect(() => {
    if (items.length > prevItemCount.current) {
      const lastIdx = items.length - 1;
      const key = saleOrderItemUiKey(items[lastIdx], lastIdx);
      setExpandedKeys((prev) => {
        const next = new Set(prev);
        next.add(key);
        return next;
      });
    }
    prevItemCount.current = items.length;
  }, [items]);

  const toggleItemExpanded = useCallback((key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const endPaint = useCallback(() => {
    paintingRef.current = false;
    paintedRef.current = new Set();
  }, []);

  const markPaint = useCallback((idx: number) => {
    if (paintedRef.current.has(idx)) return;
    paintedRef.current.add(idx);
    if (onPaintSelect) onPaintSelect(idx);
    else if (!selectedItemIndices.has(idx)) onToggleSelect(idx);
  }, [onPaintSelect, onToggleSelect, selectedItemIndices]);

  const onItemPointerDown = useCallback((idx: number, e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // Não iniciar paint a partir de controles internos (checkbox, botões, inputs)
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, button, a, textarea, select, [role="combobox"]')) return;
    paintingRef.current = true;
    draggedRef.current = false;
    startWasSelectedRef.current = selectedItemIndices.has(idx);
    paintedRef.current = new Set();
    markPaint(idx);
  }, [markPaint, selectedItemIndices]);

  const onItemPointerEnter = useCallback((idx: number) => {
    if (!paintingRef.current) return;
    draggedRef.current = true;
    markPaint(idx);
  }, [markPaint]);

  const onItemPointerUp = useCallback((idx: number) => {
    if (!paintingRef.current) return;
    const dragged = draggedRef.current;
    const wasSelected = startWasSelectedRef.current;
    endPaint();
    // Clique sem arraste em item já marcado → desmarca (toggle).
    if (!dragged && wasSelected) onToggleSelect(idx);
  }, [endPaint, onToggleSelect]);

  return (
    <div onPointerUp={endPaint} onPointerCancel={endPaint}>
      {sortedIndices.map((idx, sortPos) => {
        const item = items[idx];
        const itemKey = saleOrderItemUiKey(item, idx);
        const prevItem = sortPos > 0 ? items[sortedIndices[sortPos - 1]] : null;
        const isSameRef = prevItem?.reference_id === item.reference_id && !!item.reference_id;
        const isProductiveDuplicate = duplicateItemIndices.has(idx);
        const isNewRefGroup = !!item.reference_id && !isSameRef;
        const groupRef = isNewRefGroup ? references.find((r) => r.id === item.reference_id) : null;
        const groupLabel = groupRef
          ? (groupRef.name || groupRef.code || 'Referência')
          : 'Referência';
        const groupColorCount = isNewRefGroup ? items.filter((i) => i.reference_id === item.reference_id).length : 0;
        return (
          <Fragment key={itemKey}>
            {isNewRefGroup && (
              <div className="flex items-center gap-3 mt-2 mb-0.5 first:mt-0">
                <div className="h-px flex-1 bg-border" />
                <span className="shrink-0 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  {groupLabel}
                  <span className="ml-1.5 font-normal normal-case text-muted-foreground/70">· {groupColorCount} {groupColorCount === 1 ? 'cor' : 'cores'}</span>
                </span>
                <div className="h-px flex-1 bg-border" />
              </div>
            )}
            <div
              data-paint-item
              onPointerDown={(e) => onItemPointerDown(idx, e)}
              onPointerEnter={() => onItemPointerEnter(idx)}
              onPointerUp={() => onItemPointerUp(idx)}
              className={
                isProductiveDuplicate
                  ? 'ml-6 border-l-4 border-destructive/50 pl-3 bg-destructive/5 rounded-r-md relative select-none'
                  : isSameRef
                    ? 'ml-3 border-l-2 border-primary/30 pl-2 bg-primary/5 rounded-r-md select-none'
                    : 'select-none'
              }>
              {isProductiveDuplicate && (
                <div className="absolute -top-2 left-3 px-2 py-0.5 rounded-full bg-destructive text-destructive-foreground text-xs font-bold uppercase tracking-wider shadow-sm z-10">
                  Duplicado · mesma configuração
                </div>
              )}
              <SaleOrderItemForm
                saleOrderId={saleOrderId}
                saleOrderStatus={saleOrderStatus}
                billingWeek={billingWeek}
                requiredAt={requiredAt}
                mainProductionStart={mainProductionStart}
                item={item}
                index={idx}
                isExpanded={expandedKeys.has(itemKey)}
                itemUiKey={itemKey}
                onToggleExpand={toggleItemExpanded}
                onColorIssueChange={onColorIssueChange}
                onSheetMaterialSelectableChange={onSheetMaterialSelectableChange}
                references={references}
                canRemove={items.length > 1}
                isAdmin={isAdmin}
                priceLookup={priceLookup}
                maxDiscountPct={maxDiscountPct}
                variantsByRef={variantsByRef}
                onUpdate={onUpdate}
                onUpdateFields={onUpdateFields}
                onRemove={onRemove}
                onCopyGradeFromPrevious={onCopyGradeFromPrevious}
                onSaveStateAndNavigate={onSaveStateAndNavigate}
                isSelected={selectedItemIndices.has(idx)}
                onToggleSelect={onToggleSelect}
                sharedProducts={sharedProducts}
                sharedProductGroups={sharedProductGroups}
                sharedStrapCatalog={sharedStrapCatalog as any}
                sharedStrapCatalogLoading={sharedStrapCatalogLoading}
                sharedInternalStrapReadiness={
                  sharedInternalStrapReadinessByKey?.get(internalStrapReadinessKey({
                    referenceId: item.reference_id,
                    materialVariantId: item.material_variant_id,
                    color: item.color,
                  }) || '') || undefined
                }
                sharedStrapStockLines={
                  sharedStrapStockLinesByKey
                    ? (sharedStrapStockLinesByKey.get(
                        strapStockLinesItemKey({
                          saleOrderItemId: item.id,
                          clientKey: item.clientKey,
                        }) || '',
                      ) || [])
                    : undefined
                }
                sharedStrapStockLinesLoading={sharedStrapStockLinesLoading}
                sharedStrapStockLinesError={sharedStrapStockLinesError}
                sharedReferenceTerceirizacoes={
                  item.reference_id
                    ? sharedReferenceTerceirizacoesByRef?.get(item.reference_id)
                    : undefined
                }
                sharedReferenceTerceirizacoesLoading={sharedReferenceTerceirizacoesLoading}
                sharedReferenceTerceirizacoesFailed={sharedReferenceTerceirizacoesFailed}
                onRetrySharedReferenceTerceirizacoes={onRetrySharedReferenceTerceirizacoes}
              />
            </div>
          </Fragment>
        );
      })}
    </div>
  );
});

const EMPTY_STRAP_READINESS_MAP: ReadonlyMap<string, InternalStrapReadiness> = new Map();
const EMPTY_STRAP_STOCK_LINES_MAP: ReadonlyMap<string, StrapStockLine[]> = new Map();
const EMPTY_TERCEIRIZACOES_MAP: ReadonlyMap<string, ReferenceTerceirizacao[]> = new Map();

export default function SaleOrderFormPanel({
  saleOrderId, form, setForm, items, setItems, clients, representatives, references,
   isAdmin, selectedClientId, onClientSelect, onSubmit, onCancel, onUserEdit, isPending, submitLabel,
   packagingProductId: _packagingProductId, onPackagingProductChange: _onPackagingProductChange,
   packagingQuantity: _packagingQuantity, onPackagingQuantityChange: _onPackagingQuantityChange,
   onSaveStateAndNavigate, onCopyToNewOrder, onMoveToNewOrder, onDeleteSelectedItems,
   minBillingISO, computingMinBilling, onColorIssueChange,
   strapCatalog: sharedStrapCatalog, strapCatalogLoading: sharedStrapCatalogLoading,
 }: Props) {
   // Índice do item → o material da ficha está oferecido no seletor dele?
   // Quem resolve isso é o SaleOrderItemForm (ficha × grupo efetivo de cada
   // variante); aqui só se guarda o report pra validação de salvamento não
   // chamar de "sem escolha" a escolha "material da ficha".
   const [sheetMaterialSelectableByIndex, setSheetMaterialSelectableByIndex] =
     useState<Record<number, boolean>>({});
   const handleSheetMaterialSelectable = useCallback((index: number, selectable: boolean) => {
     setSheetMaterialSelectableByIndex(prev =>
       prev[index] === selectable ? prev : { ...prev, [index]: selectable });
   }, []);

   const [showDuplicateDialog, setShowDuplicateDialog] = useState(false);
   const [duplicateList, setDuplicateList] = useState<string[]>([]);
   const [confirmedDuplicate, setConfirmedDuplicate] = useState(false);
   const [buyReadyBlockGaps, setBuyReadyBlockGaps] = useState<OrderBuyReadyStrapGap[]>([]);
   const [showBuyReadyGapDialog, setShowBuyReadyGapDialog] = useState(false);
   const [buyReadyCadastroTarget, setBuyReadyCadastroTarget] = useState<OrderBuyReadyStrapGap | null>(null);
   const queryClient = useQueryClient();
   // Barra de passos: PV Aprovado com cabedal complexo fora aparece como
   // "Aguardando Cabedal" (fase derivada, ver saleOrderCabedalHold).
   const { data: cabedalHoldsById } = useSaleOrderAtelierProductionHolds(
     saleOrderId && form.status === 'Aprovado' ? [saleOrderId] : [],
   );
   const cabedalHolds = saleOrderId ? cabedalHoldsById?.get(saleOrderId) : undefined;
   const typedStrapCatalog = sharedStrapCatalog as ArtisanalStrapCatalog | undefined;
   const needsBuyReadyDiagnostics = useMemo(
     () => items.some((item) => (item.strap_colors || []).some((strap) => (
       strapLineWantsBuyReady(strap) || strapLineIsPvBuyReadyChoice(strap)
     ))),
     [items],
   );
   const { data: orderStrapCatalogDiagnostics } = useArtisanalStrapCatalogDiagnostics(
     needsBuyReadyDiagnostics && !!typedStrapCatalog?.capabilities.manage_strap_catalog,
   );
   const referenceCodeById = useMemo(() => {
     const map = new Map<string, string>();
     references.forEach((ref: { id?: string; code?: string }) => {
       if (ref?.id) map.set(ref.id, ref.code || '');
     });
     return map;
   }, [references]);
   const collectBuyReadyGaps = useCallback(
     () => listOrderBuyReadyStrapGaps(
       items,
       typedStrapCatalog,
       orderStrapCatalogDiagnostics,
       referenceCodeById,
     ),
     [items, typedStrapCatalog, orderStrapCatalogDiagnostics, referenceCodeById],
   );
   // Marca true quando o user tentou submeter pela primeira vez. A partir
   // daí, campos obrigatórios vazios mostram border-destructive até serem
   // preenchidos. Antes disso, render limpo (sem ruído visual de erro).
   const [submitAttempted, setSubmitAttempted] = useState(false);
   const formRef = useRef<HTMLFormElement>(null);
  const { canSeeFinancialValues } = useAccessControl();
  // Terceirização planejada (Fase A): prestadores ativos pro picker de "mandar setor pra fora".
  const { data: allContractors = [] } = useContractors();
  const activeContractors = useMemo(() => allContractors.filter((c: any) => c.active !== false), [allContractors]);
  const selectedRep = representatives.find(r => r.id === form.representative);
  const selectedClient = clients.find(c => c.id === selectedClientId);
  const { data: factoringConfigs = [] } = useFactoringConfigs();
  const selectedFactoringConfig = factoringConfigs.find(c => c.id === form.factoring_config_id);
  // Empresas emitentes (CNPJs). Só mostramos o seletor quando há mais de uma —
  // com uma só, todo PV é da primária e o campo seria ruído. NULL = primária.
  const { data: companies = [] } = useCompanies();
  const primaryCompany = companies.find(c => c.is_primary);

  // Shared pelo form inteiro: 1 fetch, N itens leem via props (não N subscribers).
  const { data: sharedProducts = [] } = useQuery({
    queryKey: ['products_for_colors'],
    queryFn: async () => {
      const { data } = await supabase.from('products').select('id, name, color, group_id, category, active');
      return data || [];
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
  });
  const { data: sharedProductGroups = [] } = useQuery({
    queryKey: ['product_groups_colors'],
    queryFn: async () => {
      const { data } = await supabase.from('product_groups').select('id, name, colors, is_color_agnostic');
      return data || [];
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
  });

  // Defaults comerciais do cliente OU do grupo econômico (precedência cliente > grupo).
  // Pré-popula campos vazios quando o cliente é selecionado pela primeira vez.
  // Em edição NÃO injeta factoring_config_id: vazio = sem factoring (intencional).
  const { data: commercialDefaults } = useClientCommercialDefaults(selectedClientId);
  const defaultsApplied = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedClientId || !commercialDefaults) return;
    if (defaultsApplied.current === selectedClientId) return;
    defaultsApplied.current = selectedClientId;
    setForm(f => applyClientCommercialDefaultsToForm(f, commercialDefaults, {
      isEdit: !!saleOrderId,
    }));
  }, [selectedClientId, commercialDefaults, setForm, saleOrderId]);

  // Credit exposure: sum of open AR for selected client
  // Tabela de preço do cliente + teto de desconto — pra auto-aplicar o preço no
  // item e avisar quando o vendedor furar o desconto máximo. Reusa o lookup do
  // mobile (price_list_items via clients.price_list_id). Sem tabela → lookup
  // vazio → cai no sale_price da ficha (comportamento atual inalterado).
  const { data: clientPricing } = useQuery({
    queryKey: ['client_pricing_pv', selectedClientId],
    enabled: !!selectedClientId,
    queryFn: async () => {
      const lookup = await fetchClientPriceList(selectedClientId);
      const { data: c } = await supabase.from('clients').select('max_discount_pct').eq('id', selectedClientId).maybeSingle();
      return { lookup, maxDiscountPct: Number((c as { max_discount_pct?: number } | null)?.max_discount_pct) || 0 };
    },
  });

  const { data: allVariantsByRef = new Map() } = useAllActiveReferenceMaterialVariants();

  // IDs das fichas/referências presentes no PV.
  const selectedSheetIds = useMemo(() => {
    return [...new Set(items.map(i => i.reference_id).filter(Boolean))];
  }, [items]);

  // Readiness de tiras: 1 RPC para todas as tuplas únicas (ref|variant|color).
  const strapReadinessInputs = useMemo((): InternalStrapReadinessInput[] => {
    if (isCommittedSaleOrderStrapSnapshotStatus(form.status)) return [];
    return items.flatMap((item) => {
      if (!item.reference_id) return [];
      const straps = Array.isArray(item.strap_colors) ? item.strap_colors : [];
      const hasFollowMain = straps.some((strap) =>
        strapIdentityBasis(strap) === 'reference_base'
        && strapColorMode(strap) === 'follow_main');
      if (!hasFollowMain && straps.length === 0) {
        // Ficha pode ter reference_base mesmo se o item ainda não reconciliou
        // strap_colors — o diagnose unitário também rodava nesses casos via
        // hasStrapsEffective. Inclui a tupla e deixa o SQL dizer se precisa.
        const ref = references.find((r: any) => r.id === item.reference_id);
        if (!ref?.has_straps) return [];
      } else if (!hasFollowMain) {
        return [];
      }
      return [{
        referenceId: item.reference_id,
        materialVariantId: item.material_variant_id,
        color: item.color,
      }];
    });
  }, [form.status, items, references]);

  const { data: strapReadinessByKey = EMPTY_STRAP_READINESS_MAP } = useInternalStrapReadinessBatch(
    strapReadinessInputs,
    strapReadinessInputs.length > 0,
  );

  const billingWeekForStraps = form.delivery_month && form.delivery_week
    ? `${form.delivery_month}-${form.delivery_week}`
    : null;
  const requiredAtForStraps = form.delivery_deadline || null;
  const mainProductionStartForStraps = minBillingISO || null;

  // Preview de estoque/consumo das tiras: 1 RPC para todos os itens com tiras.
  const strapStockLinesInputs = useMemo((): StrapStockLinesInput[] => {
    return items.flatMap((item) => {
      const itemKey = strapStockLinesItemKey({
        saleOrderItemId: item.id,
        clientKey: item.clientKey,
      });
      if (!itemKey || !item.reference_id) return [];
      const ref = references.find((entry) => entry.id === item.reference_id);
      const straps = strapLinesForStockPreview(
        item.strap_colors,
        ref?.strap_colors,
        isCommittedSaleOrderStrapSnapshotStatus(form.status),
      );
      if (!straps.some((strap) => !!technicalStrapLineId(strap))) return [];
      return [{
        itemKey,
        saleOrderId: saleOrderId || null,
        saleOrderItemId: item.id || null,
        referenceId: item.reference_id,
        materialVariantId: item.material_variant_id,
        itemColor: item.color,
        strapColors: straps,
        strapSourcing: item.strap_sourcing || {},
        quantity: item.quantity,
        grade: item.grade,
        billingWeek: billingWeekForStraps,
        mainProductionStart: mainProductionStartForStraps,
        requiredAt: requiredAtForStraps,
      }];
    });
  }, [
    items,
    references,
    form.status,
    saleOrderId,
    billingWeekForStraps,
    mainProductionStartForStraps,
    requiredAtForStraps,
  ]);

  const {
    data: strapStockLinesByKey = EMPTY_STRAP_STOCK_LINES_MAP,
    isLoading: strapStockLinesLoading,
    isError: strapStockLinesFailed,
  } = useStrapStockLinesBatch(
    strapStockLinesInputs,
    strapStockLinesInputs.length > 0,
  );

  const {
    data: terceirizacoesByRef = EMPTY_TERCEIRIZACOES_MAP,
    isLoading: terceirizacoesLoading,
    isError: terceirizacoesFailed,
    refetch: refetchTerceirizacoes,
  } = useActiveReferenceTerceirizacoesBatch(selectedSheetIds);

  // Visão contextual SOMENTE LEITURA. A configuração canônica é sempre:
  // ficha -> tipo de solado -> slots de caixa em product_groups -> box_types.
  // `packaging_configs` deixou de ser consultada aqui porque era uma segunda
  // fonte, capaz de mostrar uma caixa diferente daquela debitada na OP.
  // Catálogo vivo de colmeias — match por Σgrade (capacidade), não só o pin do solado.
  const { data: colmeiaCatalog = [] } = useQuery({
    queryKey: ['box_types_colmeia_catalog'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('box_types')
        .select('id, nome, tipo, pairs_per_box_default, active')
        .eq('tipo', 'colmeia')
        .eq('active', true);
      if (error) throw error;
      return data || [];
    },
    staleTime: 60_000,
  });

  const { data: sheetPackagingConfigs = [] } = useQuery({
    queryKey: ['sole_packaging_for_sale_order_refs', selectedSheetIds],
    enabled: selectedSheetIds.length > 0,
    queryFn: async () => {
      const { data: sheets, error: sheetsError } = await supabase
        .from('technical_sheets')
        .select('id, sole_group_id')
        .in('id', selectedSheetIds);
      if (sheetsError) throw sheetsError;

      const groupIds = [...new Set((sheets ?? []).map(sheet => sheet.sole_group_id).filter(Boolean))] as string[];
      if (groupIds.length === 0) return [];

      const { data: groups, error: groupsError } = await supabase
        .from('product_groups')
        .select(`
          id, name,
          box_type_id, box_type_master_id, box_type_colmeia_id, box_type_fitilho_id,
          pairs_per_box_individual, pairs_per_box_master, pairs_per_box_colmeia, pairs_per_box_fitilho
        `)
        .in('id', groupIds);
      if (groupsError) throw groupsError;

      const typedGroups = (groups ?? []) as SolePackagingGroup[];
      const boxIds = [...new Set(typedGroups.flatMap(group => [
        group.box_type_id,
        group.box_type_master_id,
        group.box_type_colmeia_id,
        group.box_type_fitilho_id,
      ]).filter(Boolean))] as string[];
      const { data: boxes, error: boxesError } = boxIds.length === 0
        ? { data: [], error: null }
        : await supabase
          .from('box_types')
          .select('id, nome, tipo, pairs_per_box_default, metros_per_amarrado_default, comprimento_cm, largura_cm, altura_cm, peso_kg, quantity, active')
          .in('id', boxIds);
      if (boxesError) throw boxesError;

      const typedBoxes = (boxes ?? []) as SaleOrderPackagingBox[];
      const groupsById = new Map(typedGroups.map(group => [group.id, group]));
      const boxesById = new Map(typedBoxes.map(box => [box.id, box]));
      const slots = [
        ['individual', 'box_type_id', 'pairs_per_box_individual'],
        ['master', 'box_type_master_id', 'pairs_per_box_master'],
        ['colmeia', 'box_type_colmeia_id', 'pairs_per_box_colmeia'],
        ['fitilho', 'box_type_fitilho_id', 'pairs_per_box_fitilho'],
      ] as const;

      return (sheets ?? []).flatMap(sheet => {
        if (!sheet.sole_group_id) return [];
        const group = groupsById.get(sheet.sole_group_id);
        if (!group) return [];
        return slots.flatMap(([type, boxField, pairsField]) => {
          const box = boxesById.get(group[boxField] ?? '');
          if (!box || box.active === false) return [];
          const pairs = Number(group[pairsField] || box.pairs_per_box_default || 12);
          return [{
            id: `${sheet.id}:${type}`,
            sheet_id: sheet.id,
            sole_group_id: group.id,
            sole_group_name: group.name,
            packaging_type: type,
            box_type_id: box.id,
            nome: box.nome,
            pairs_per_box: Math.max(1, pairs),
            metros_per_amarrado: Number(box.metros_per_amarrado_default || 1),
            comprimento_cm: Number(box.comprimento_cm || 0),
            largura_cm: Number(box.largura_cm || 0),
            altura_cm: Number(box.altura_cm || 0),
            peso_kg: Number(box.peso_kg || 0),
            products: { id: box.id, name: box.nome, quantity: Number(box.quantity || 0) },
          }];
        });
      });
    },
    staleTime: 30_000,
  });

  const lastItemRef = useRef<HTMLDivElement>(null);
  // "Adicionar referência": escolhe a referência uma vez, marca várias cores e a
  // grade já vem preenchida. Cada cor vira uma linha IGUAL à do "Novo item" —
  // mesmo formato, mesmo salvamento; o item faz o resto (preço, tiras).
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [manualBlankVisible, setManualBlankVisible] = useState(false);
  const addItemsFromQuickAdd = useCallback((newItems: SaleOrderItemFormData[]) => {
    if (newItems.length === 0) return;
    setItems(prev => [...prev.filter(item => !isBlankSaleOrderDraftItem(item)), ...newItems]);
    onUserEdit?.();
    const ref = references.find((r: { id?: string }) => r?.id === newItems[0].reference_id) as { name?: string; code?: string } | undefined;
    const pairs = newItems.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
    toast.success(
      `${newItems.length} ${newItems.length === 1 ? 'item adicionado' : 'itens adicionados'} · ${ref?.name || ref?.code || 'referência'}`,
      { description: `${pairs.toLocaleString('pt-BR')} pares. Confira preço e tiras em cada item.`, duration: 3500 },
    );
    setTimeout(() => {
      lastItemRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 150);
  }, [setItems, onUserEdit, references]);
  const onlyBlankItems = items.length > 0 && items.every(item => isBlankSaleOrderDraftItem(item));
  const showItemsEmptyState = onlyBlankItems && !manualBlankVisible;
  const addItem = () => {
    if (showItemsEmptyState) {
      // A linha vazia do PV novo já existe — só mostra, não duplica.
      setManualBlankVisible(true);
      return;
    }
    setItems(prev => {
      const last = prev[prev.length - 1];
      const grade = last ? { ...last.grade } : {};
      const fichas = last?.fichas || 1;
      return [...prev, withSaleOrderItemClientKey({
        ...emptyItem(),
        grade,
        fichas,
        quantity: saleOrderItemQuantityFromGrade(grade, fichas),
      })];
    });
    setTimeout(() => {
      lastItemRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 100);
  };
  // A seleção do bulk-edit mora aqui em cima (e não junto do resto da barra de
  // lote) porque `removeItem` PRECISA reindexá-la — ver o comentário lá.
  const [selectedItemIndices, setSelectedItemIndices] = useState<Set<number>>(new Set());

  // Fonte mais recente para callbacks estáveis. Além da performance do memo,
  // centraliza a trave dos itens retirados: nenhuma ação local ou em lote
  // pode alterar/apagar uma linha preservada pelo comando administrativo.
  const itemsRef = useRef(items);
  useEffect(() => { itemsRef.current = items; }, [items]);

  // ⚠ PERF: identidade ESTÁVEL é obrigatória nas funções passadas ao
  // SaleOrderItemForm — ele é `memo()` e uma arrow nova a cada render fura o memo,
  // re-renderizando TODOS os itens do PV a cada tecla digitada numa célula de grade.
  //
  // ⚠ A seleção é por ÍNDICE, e remover um item desloca todo mundo que vem depois:
  // sem reindexar, marcar os itens 1 e 3, apagar o 2 e mandar aplicar faria a ação
  // cair no item que PASSOU a ocupar o índice 3 — outro item, em silêncio. Vale pra
  // todas as ações em lote (preço, fichas, grade) e é grave na cópia pra novo PV,
  // que levaria a referência errada pro pedido novo.
  const removeItem = useCallback(
    (idx: number) => {
      const target = itemsRef.current[idx];
      setItems(prev => prev.filter((_, i) => i !== idx));
      setSelectedItemIndices(prev => (prev.size === 0 ? prev : remapSelectionAfterRemoval(prev, idx)));
      // Tirar item é alteração de verdade. O `onUserEdit` normalmente vem de evento
      // de INPUT, e clique em botão não emite input — sem esta chamada dava pra
      // apagar itens, tocar em Voltar e sair SEM aviso nenhum. A regra de "avisar
      // de menos" documentada no <form> vale pra sinal AMBÍGUO (Radix Select não
      // emite evento); clique na lixeira é intenção inequívoca, sem falso-positivo.
      onUserEdit?.();
      // Soft-excluded legado: save dispara hard-delete seguro no servidor (mig 26300).
      if (isProductionExcludedSaleOrderItem(target)) {
        toast.info('Linha histórica removida do editor — salve o pedido para apagar de vez.');
      }
    },
    [setItems, onUserEdit],
  );

   const updateItem = useCallback((idx: number, field: string, value: any) => {
     setItems(prev => {
       if (isProductionExcludedSaleOrderItem(prev[idx])) return prev;
       const next = prev.map((item, i) => i === idx ? { ...item, [field]: value } : item);

       // Real-time duplicate warning
       if (field === 'reference_id' || field === 'color') {
         const item = next[idx];
         if (item.reference_id && item.color) {
           const isDup = shouldWarnSaleOrderItemDuplicate(next, idx);
           if (isDup) {
             const ref = references.find(r => r.id === item.reference_id);
             toast.info(`Item duplicado: ${ref?.code || 'Ref'} (${item.color})`, {
               description: "Já existe este item no pedido. Deseja manter separado?",
               duration: 3000
             });
           }
         }
       }
       if (field === 'strap_colors' && Array.isArray(value)) {
         const origemChanges = collectStrapPvOrigemChanges(
           prev[idx]?.strap_colors,
           value,
         );
         if (origemChanges.length > 0) {
           return applyStrapPvOrigemChangesToItems(
             next,
             idx,
             origemChanges,
             (item) => isProductionExcludedSaleOrderItem(item),
           );
         }
       }
       return next;
     });
     }, [references, setItems]);

  // Patch multi-campo num único setItems — evita o double-render grade→quantity.
  const updateItemFields = useCallback((idx: number, patch: Partial<SaleOrderItemFormData>) => {
    setItems(prev => {
      if (isProductionExcludedSaleOrderItem(prev[idx])) return prev;
      const next = prev.map((item, i) => i === idx ? { ...item, ...patch } : item);
      if (!Array.isArray(patch.strap_colors)) return next;
      const origemChanges = collectStrapPvOrigemChanges(
        prev[idx]?.strap_colors,
        patch.strap_colors,
      );
      if (origemChanges.length === 0) return next;
      return applyStrapPvOrigemChangesToItems(
        next,
        idx,
        origemChanges,
        (item) => isProductionExcludedSaleOrderItem(item),
      );
    });
  }, [setItems]);

  // Estável de propósito (memo do SaleOrderItemForm): lê o item anterior via
  // itemsRef, então não precisa de `items` nas dependências.
  const copyGradeFromPrevious = useCallback((i: number) => {
    if (i <= 0) return;
    const prev = itemsRef.current[i - 1];
    if (!prev) return;
    const grade = { ...prev.grade };
    const fichas = prev.fichas || 1;
    updateItemFields(i, {
      grade,
      fichas,
      quantity: saleOrderItemQuantityFromGrade(grade, fichas),
    });
  }, [updateItemFields]);

   // ── Bulk-edit de itens (pedido user 20/05/2026) ─────────────────────────
   // Seleção múltipla de itens do PV pra aplicar mudanças em lote: copiar
   // grade do 1º item selecionado nos demais, aplicar preço unitário, ou
   // aplicar número de fichas. Reduz cliques quando o PV tem 5+ refs com
   // mesma grade/preço.
   // (o estado `selectedItemIndices` é declarado junto de removeItem, lá em cima)
   const [bulkPriceInput, setBulkPriceInput] = useState<string>('');
   const [bulkFichasInput, setBulkFichasInput] = useState<string>('');
   const [bulkGradeInput, setBulkGradeInput] = useState<Record<string, string>>({});
   const toggleItemSelection = useCallback((idx: number) => {
     if (isProductionExcludedSaleOrderItem(itemsRef.current[idx])) return;
     setSelectedItemIndices(prev => {
       const next = new Set(prev);
       if (next.has(idx)) next.delete(idx); else next.add(idx);
       return next;
     });
   }, []);
   const paintSelectItem = useCallback((idx: number) => {
     if (isProductionExcludedSaleOrderItem(itemsRef.current[idx])) return;
     setSelectedItemIndices(prev => {
       if (prev.has(idx)) return prev;
       const next = new Set(prev);
       next.add(idx);
       return next;
     });
   }, []);
   const clearItemSelection = useCallback(() => setSelectedItemIndices(new Set()), []);
   const selectAllItems = useCallback(() => {
     setSelectedItemIndices(new Set(
       items
         .map((_, i) => i)
         .filter((i) => !isProductionExcludedSaleOrderItem(items[i])),
     ));
   }, [items]);

   /**
    * Exclui os itens marcados. Sem diálogo de confirmação (decisão do dono): a
    * rede é o "Desfazer" do toast que o pai dispara.
    *
    * ⚠ A guarda do ÚLTIMO item mora aqui porque é o painel que conhece a seleção.
    * E ela avisa em vez de desabilitar o botão de propósito: no celular não existe
    * hover, então botão apagado sem explicação vira beco sem saída.
    */
   const selectedEditableIndices = useCallback(() => (
     Array.from(selectedItemIndices)
       .filter((idx) => !isProductionExcludedSaleOrderItem(items[idx]))
       .sort((a, b) => a - b)
   ), [selectedItemIndices, items]);

   const deleteSelectedItems = useCallback(() => {
     const indices = selectedEditableIndices();
     if (indices.length === 0) return;
     if (indices.length >= items.length) {
       toast.error('O pedido precisa de pelo menos um item — desmarque um deles para excluir os demais.');
       return;
     }
     onUserEdit?.();
     onDeleteSelectedItems?.(indices);
     // Zera em vez de reindexar: os índices selecionados acabaram de sair da lista.
     setSelectedItemIndices(new Set());
   }, [selectedEditableIndices, items.length, onDeleteSelectedItems, onUserEdit]);

   const moveSelectedItems = useCallback(() => {
     const indices = selectedEditableIndices();
     if (indices.length === 0) return;
     if (indices.length >= items.length) {
       toast.error('O pedido precisa de pelo menos um item — desmarque um deles para mover os demais.');
       return;
     }
     onMoveToNewOrder?.(indices);
   }, [selectedEditableIndices, items.length, onMoveToNewOrder]);
   const applyGradeFromFirstSelected = useCallback(() => {
     const sorted = Array.from(selectedItemIndices)
       .filter((idx) => !isProductionExcludedSaleOrderItem(items[idx]))
       .sort((a, b) => a - b);
     if (sorted.length < 2) {
       toast.error('Selecione pelo menos 2 itens — o 1º é a fonte da grade, os demais recebem.');
       return;
     }
     const [firstIdx, ...others] = sorted;
     const sourceGrade = items[firstIdx]?.grade;
     const sourceFichas = items[firstIdx]?.fichas;
     if (!sourceGrade) {
       toast.error('Item de origem não tem grade definida.');
       return;
     }
     setItems(prev => prev.map((item, i) => {
       if (!others.includes(i) || isProductionExcludedSaleOrderItem(item)) return item;
       const fichas = sourceFichas || item.fichas || 1;
       const grade = { ...sourceGrade };
       return {
         ...item,
         grade,
         fichas,
         quantity: saleOrderItemQuantityFromGrade(grade, fichas),
       };
     }));
     toast.success(`Grade copiada do item #${firstIdx + 1} pra ${others.length} ${others.length === 1 ? 'item' : 'itens'}`);
   }, [selectedItemIndices, items, setItems]);
   const applyUnitPriceToSelected = useCallback(() => {
     const price = Number(bulkPriceInput.replace(',', '.'));
     if (!Number.isFinite(price) || price < 0) {
       toast.error('Digite um preço válido (ex: 89,90).');
       return;
     }
     const ids = Array.from(selectedItemIndices)
       .filter((idx) => !isProductionExcludedSaleOrderItem(itemsRef.current[idx]));
     if (ids.length === 0) return;
     setItems(prev => prev.map((item, i) => ids.includes(i) && !isProductionExcludedSaleOrderItem(item) ? { ...item, unit_price: price } : item));
     toast.success(`Preço R$ ${price.toFixed(2)} aplicado em ${ids.length} ${ids.length === 1 ? 'item' : 'itens'}`);
     setBulkPriceInput('');
   }, [bulkPriceInput, selectedItemIndices, setItems]);
   const applyFichasToSelected = useCallback(() => {
     const n = parseInt(bulkFichasInput, 10);
     if (!Number.isFinite(n) || n < 1) {
       toast.error('Digite um número de fichas válido (mínimo 1).');
       return;
     }
     const ids = Array.from(selectedItemIndices)
       .filter((idx) => !isProductionExcludedSaleOrderItem(itemsRef.current[idx]));
     if (ids.length === 0) return;
     setItems(prev => prev.map((item, i) => {
       if (!ids.includes(i) || isProductionExcludedSaleOrderItem(item)) return item;
       return {
         ...item,
         fichas: n,
         quantity: saleOrderItemQuantityFromGrade(item.grade, n),
       };
     }));
     toast.success(`${n} ${n === 1 ? 'ficha' : 'fichas'} aplicado em ${ids.length} ${ids.length === 1 ? 'item' : 'itens'}`);
     setBulkFichasInput('');
   }, [bulkFichasInput, selectedItemIndices, setItems]);

   // União dos tamanhos das grades dos itens selecionados. Fallback 33-41
   // quando nenhum item selecionado tem grade ainda (caso comum: PV novo).
   const bulkGradeSizes = useMemo<string[]>(() => {
     const set = new Set<string>();
     selectedItemIndices.forEach(idx => {
       const g = items[idx]?.grade || {};
       Object.keys(g).forEach(s => set.add(s));
     });
     if (set.size === 0) {
       // fallback: range adulto padrão
       return ['33','34','35','36','37','38','39','40','41'];
     }
     // Sort 20/05/2026: extrai o PRIMEIRO número da key — necessário pra
     // tamanhos conjugados tipo "33/34" e "39/40" (Number("33/34")=NaN sem
     // o split, então caíam no fim da lista quebrando a ordem visual).
     return Array.from(set).sort((a, b) => {
       const na = parseInt(String(a).split('/')[0], 10);
       const nb = parseInt(String(b).split('/')[0], 10);
       return (isFinite(na) ? na : 0) - (isFinite(nb) ? nb : 0);
     });
   }, [selectedItemIndices, items]);

   const applyGradeTableToSelected = useCallback(() => {
     const ids = Array.from(selectedItemIndices)
       .filter((idx) => !isProductionExcludedSaleOrderItem(itemsRef.current[idx]));
     if (ids.length === 0) return;
     // Filtra zeros e converte string→number
     const cleanGrade: Record<string, number> = {};
     for (const [size, val] of Object.entries(bulkGradeInput)) {
       const n = parseInt(val, 10);
       if (Number.isFinite(n) && n > 0) cleanGrade[size] = n;
     }
     if (Object.keys(cleanGrade).length === 0) {
       toast.error('Preencha pelo menos um tamanho antes de aplicar.');
       return;
     }
     const totalPairs = Object.values(cleanGrade).reduce((s, v) => s + v, 0);
     setItems(prev => prev.map((item, i) => {
       if (!ids.includes(i) || isProductionExcludedSaleOrderItem(item)) return item;
       return {
         ...item,
         grade: { ...cleanGrade },
         quantity: saleOrderItemQuantityFromGrade(cleanGrade, item.fichas),
       };
     }));
     toast.success(`Grade aplicada em ${ids.length} ${ids.length === 1 ? 'item' : 'itens'} (${totalPairs} pares por ficha)`);
     setBulkGradeInput({});
   }, [bulkGradeInput, selectedItemIndices, setItems]);

  /**
   * Capacidade por item: em modo colmeia, Σgrade casa com colmeia do catálogo
   * (match exato); senão, pin do solado. Espelha `resolve_colmeia_by_grade`.
   */
  const capacityForItem = useCallback((item: { reference_id?: string; grade?: Record<string, number> }, mode: string) => {
    const collectiveType = collectiveTypeForMode(mode);
    const pin = sheetPackagingConfigs.find(
      (c) => c.sheet_id === item.reference_id && c.packaging_type === collectiveType,
    );
    const gradeSum = Object.values(item.grade || {}).reduce((s: number, v) => s + (Number(v) || 0), 0);
    if (collectiveType === 'colmeia') {
      return resolveColmeiaByGrade({
        gradePairsPerSheet: gradeSum,
        solePinBoxId: pin?.box_type_id ?? null,
        solePinPairs: pin?.pairs_per_box ?? null,
        catalog: colmeiaCatalog as ColmeiaCatalogBox[],
      }).pairsPerBox;
    }
    return Number(pin?.pairs_per_box) > 0 ? Number(pin.pairs_per_box) : 12;
  }, [sheetPackagingConfigs, colmeiaCatalog]);

  const boxGroupingCapacity = useMemo(() => {
    const mode = form.packaging_mode || 'individual_fitilho';
    const caps = items
      .filter((item) => item.reference_id && item.quantity > 0)
      .map((item) => capacityForItem(item, mode));
    return caps.length > 0 ? Math.min(...caps) : 0;
  }, [items, form.packaging_mode, capacityForItem]);

  const boxGroupingBlockers = useMemo(() => {
    const mode = form.packaging_mode || 'individual_fitilho';
    const problemas: string[] = [];
    for (const item of items) {
      if (!item.reference_id || !item.grade) continue;
      const fichas = Number(item.fichas) || 0;
      if (fichas <= 0) continue;
      const capacity = capacityForItem(item, mode);
      const faltas = singleSizeMisfits({ grade: item.grade, fichas, capacity });
      if (faltas.length === 0) continue;
      const ref = references.find((r: any) => r.id === item.reference_id) as any;
      const rotulo = [ref?.name || ref?.code || 'item', item.color].filter(Boolean).join(' ');
      const f = faltas[0];
      problemas.push(`${rotulo}: o nº ${f.size} dá ${f.pairs} pares`);
    }
    return problemas;
  }, [items, capacityForItem, form.packaging_mode, references]);

  const totalPairs = items.reduce((s, i) => s + (i.quantity || 0), 0);
  const totalValue = items.reduce((s, i) => s + (i.quantity || 0) * (i.unit_price || 0), 0);
  // Hidrata do form.shipping_rate_per_pair (persistido no DB).
  // Padrão 0 quando criando um PV novo — só gera entry financeira se user setar > 0.
  const initialRate = Number(form.shipping_rate_per_pair) || 0;
  const [shippingRate, setShippingRate] = useState(initialRate);
  const [shippingRateText, setShippingRateText] = useState(
    initialRate > 0 ? initialRate.toFixed(2).replace('.', ',') : '0'
  );
  const estimatedShippingCost = totalPairs * shippingRate;
  const [shippingCalculatorOpen, setShippingCalculatorOpen] = useState(initialRate > 0);
  const [packagingDetailsOpen, setPackagingDetailsOpen] = useState(form.packaging_mode !== 'colmeia');

  const packagingVolumeSummary = useMemo(() => {
    const mode = form.packaging_mode || 'individual_fitilho';
    let volumes = 0;
    for (const item of items) {
      if (!item.reference_id || item.quantity <= 0) continue;
      const capacity = capacityForItem(item, mode);
      if (isPairAsVolumeMode(mode)) {
        volumes += item.quantity;
        continue;
      }
      const pack = form.box_grouping === 'numeracao_unica'
        ? packSaleOrderItemBySize
        : packSaleOrderItem;
      const packed = pack({
        grade: item.grade,
        fichas: Number(item.fichas) || 1,
        capacity,
      });
      volumes += packed.length > 0
        ? packed.length
        : volumesForPairs(mode, item.quantity, capacity);
    }
    const summary = {
      pairMode: isPairAsVolumeMode(mode),
      pairsPerVolume: pairsPerVolumeForMode(mode, boxGroupingCapacity || undefined),
      volumes,
    };
    return summary;
  }, [form.packaging_mode, form.box_grouping, items, sheetPackagingConfigs, boxGroupingCapacity, capacityForItem, colmeiaCatalog]);

  // Sync de volta pro form quando user digita — assim o save (handleSubmit do
  // SaleOrderForm) já manda shipping_rate_per_pair no payload. Trigger no DB
  // cria a financial_entry automaticamente.
  useEffect(() => {
    if ((Number(form.shipping_rate_per_pair) || 0) !== shippingRate) {
      setForm(f => ({ ...f, shipping_rate_per_pair: shippingRate }));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shippingRate]);

  // Group items by reference_id + color, keeping original indices
  const sortedIndices = useMemo(() => {
    const indices = items.map((_, i) => i);
    const groupKey = (item: SaleOrderItemFormData) => `${item.reference_id}||${item.color || ''}`;
    const groupOrder = new Map<string, number>();
    items.forEach((item, i) => {
      const key = groupKey(item);
      if (item.reference_id && !groupOrder.has(key)) {
        groupOrder.set(key, i);
      }
    });
    // Secondary: first appearance of the reference_id (to keep same refs together)
    const refOrder = new Map<string, number>();
    items.forEach((item, i) => {
      if (item.reference_id && !refOrder.has(item.reference_id)) {
        refOrder.set(item.reference_id, i);
      }
    });
    indices.sort((a, b) => {
      const itemA = items[a], itemB = items[b];
      const refA = itemA.reference_id, refB = itemB.reference_id;
      // First: group by reference_id
      const rOrderA = refA ? (refOrder.get(refA) ?? a) : a;
      const rOrderB = refB ? (refOrder.get(refB) ?? b) : b;
      if (rOrderA !== rOrderB) return rOrderA - rOrderB;
      // Second: within same reference, group by color
      const keyA = groupKey(itemA), keyB = groupKey(itemB);
      const gOrderA = groupOrder.get(keyA) ?? a;
      const gOrderB = groupOrder.get(keyB) ?? b;
      if (gOrderA !== gOrderB) return gOrderA - gOrderB;
      return a - b;
    });
    return indices;
  }, [items]);
  const duplicateItemIndices = useMemo(
    () => saleOrderDuplicateVisualIndices(items, sortedIndices),
    [items, sortedIndices],
  );

   /**
    * Identidade produtiva de um item para fins de duplicata.
    *
    * Antes era só `reference_id + color`, e isso quebrava de três formas ao
    * mesclar:
    *  • `material_variant_id` fora da chave — dois itens da mesma ref/cor mas de
    *    VARIANTES diferentes eram acusados de duplicados, e o merge herdava a
    *    variante do primeiro (spread de `{...item}`). Os pares do outro passavam
    *    a reservar, consumir e ser custeados no material errado.
    *  • `fichas` fora da chave — `grade` é POR FICHA (`totalPairs = gradeTotal ×
    *    fichas`), então somar grades de linhas com fichas diferentes é
    *    aritmeticamente inválido. O cliente e o trigger
    *    `tg_enforce_sale_order_item_qty` recalculam `quantity = fichas × Σgrade`
    *    com o `fichas` herdado, e a diferença sumia (ou inflava, se o primeiro
    *    item tivesse o `fichas` maior).
    *
    *  • `strap_colors` fora da chave — duas combinações independentes de tiras
    *    eram somadas, mas o snapshot do primeiro item vencia e o consumo/débito
    *    dos pares do segundo passava a usar as cores erradas.
    *
    * O helper compartilhado pela detecção e pelo merge inclui tudo isso. Itens
    * realmente idênticos continuam mesclando mesmo se as linhas de tira vierem
    * em outra ordem de apresentação.
    */
   const editableItemCount = useMemo(
     () => items.length,
     [items],
   );

   const handlePreSubmit = (e: React.FormEvent) => {
     e.preventDefault();
     // Dialogs portais (Novo Material, tira, etc.) montam um <form> FORA do DOM
     // do PV mas DENTRO da árvore React. O submit deles borbulha até aqui e
     // disparava o gauntlet de save — "Selecione uma cor para todos os itens"
     // enquanto o operador estava cadastrando justamente essa cor.
     if (e.target !== e.currentTarget) return;
     setSubmitAttempted(true);

     // Comprar pronto sem variante Hub: bloqueia ANTES do save (prepare não
     // cria mais SKU — mig 45200). Lista todas as lacunas; o operador escolhe.
     const buyReadyGaps = collectBuyReadyGaps();
     if (buyReadyGaps.length > 0) {
       setBuyReadyBlockGaps(buyReadyGaps);
       setShowBuyReadyGapDialog(true);
       toast.error(
         buyReadyGaps.length === 1
           ? 'Cadastre a tira comprada pronta no Hub antes de salvar o pedido.'
           : `Há ${buyReadyGaps.length} tiras Comprar pronto sem cadastro no Hub.`,
         { duration: 7000 },
       );
       return;
     }

     // If user already confirmed duplicates, skip the duplicate check and submit directly.
     if (confirmedDuplicate) {
       setConfirmedDuplicate(false);
       onSubmit(e);
       return;
     }

     const seen = new Set<string>();
     const dups: string[] = [];

     items.forEach(item => {
       if (!item.reference_id || isProductionExcludedSaleOrderItem(item)) return;
       const key = saleOrderItemDuplicateKey(item);
       if (seen.has(key)) {
         const ref = references.find(r => r.id === item.reference_id);
         const label = `${ref?.code || 'Ref'} (${item.color || 'Sem cor'})`;
         if (!dups.includes(label)) dups.push(label);
       }
       seen.add(key);
     });

     if (dups.length > 0) {
       setDuplicateList(dups);
       setShowDuplicateDialog(true);
     } else {
       onSubmit(e);
     }
   };
 
   const isNewOrder = form.status === 'Rascunho' || !form.status;

   return (
     <>
     <form
       ref={formRef}
       onSubmit={handlePreSubmit}
       // Enter dentro de um <input> submete o form por padrão (submissão
       // implícita do HTML). Num PV isso disparava o gauntlet inteiro de save —
       // crédito, material, capacidade, data mínima — a partir de uma tecla
       // apertada no meio do preenchimento da grade. Só o Salvar salva.
       // Textarea preserva o Enter (quebra de linha).
       // (auditoria PV 07/08/2026)
       //
       // ⚠ NÃO reintroduzir atalho Ctrl/Cmd+Enter com `requestSubmit()`: chamado
       // sem submitter, ele dispara o evento submit direto no form e NÃO consulta
       // o botão — submete mesmo com o Salvar desabilitado, furando toda a
       // validação que este mesmo diff endureceu. Quem quiser salvar pelo teclado
       // tabula até o botão.
       // Marca "sujo" por EVENTO DE DOM, não por comparar snapshot do form.
       //
       // Snapshot não funciona aqui: os efeitos de hidratação (representante,
       // cliente) alteram `form` DEPOIS do load, então qualquer baseline tirado na
       // montagem nasceria diferente e todo PV seria "sujo". Um aviso que dispara
       // sempre treina o usuário a clicar "sair" sem ler, e aí ele não protege
       // nada. Evento de input só acontece quando alguém digita de verdade.
       //
       // ⚠ Lacuna conhecida: Radix Select (mês, semana, condição de pagamento) não
       // emite `input` nem `change` — mexer só neles não marca sujo. Preferi errar
       // para o lado de avisar de MENOS: falso-negativo perde um aviso, falso-
       // positivo destrói a confiança em todos os outros.
       onInput={onUserEdit}
       onChange={onUserEdit}
       onKeyDown={(e) => {
         if (e.key !== 'Enter') return;
         const el = e.target as HTMLElement;
         if (el?.tagName === 'TEXTAREA') return;
         // Deixa passar quem tem semântica própria de Enter (botão, link, opção
         // de combobox) — bloquear ali quebraria o teclado em vez de proteger.
         if (el?.closest('button, a, [role="option"], [role="combobox"], [contenteditable="true"]')) return;
         e.preventDefault();
       }}
       className="space-y-3 pb-40 sm:pb-24"
     >
      {/* Stepper só faz sentido em PV existente — em "Novo Pedido" o status é sempre
          Rascunho e o widget completo confunde mais do que informa. */}
      {!isNewOrder && (
        <Card className="border-border/60 bg-muted/20 shadow-sm">
          <CardContent className="px-3 py-2 sm:px-4">
            <OrderStatusStepper currentStatus={saleOrderDisplayStatus(form.status, cabedalHolds)} />
          </CardContent>
        </Card>
      )}
      {/* Mapa do preenchimento: mantém a orientação quando o pedido tem muitas
          referências e evita rolagem longa só para voltar aos dados comerciais. */}
      <nav aria-label="Etapas do pedido" className="sticky top-0 z-20 -mx-1 flex gap-1 overflow-x-auto border-y bg-background px-1 py-1.5 sm:static sm:mx-0 sm:rounded-lg sm:border sm:bg-muted/20 sm:px-2">
        <span className="hidden shrink-0 items-center px-2 text-[11px] font-bold uppercase tracking-wider text-muted-foreground lg:flex">Preenchimento</span>
        <Button type="button" variant="ghost" size="sm" className="h-8 min-h-8 shrink-0 gap-1.5 bg-background shadow-sm sm:bg-transparent sm:shadow-none" onClick={() => document.getElementById('pv-cliente')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
          <User className="h-4 w-4" />
          <span>Cliente</span>
          {form.client_name && <Check className="h-3.5 w-3.5 text-success" weight="bold" />}
        </Button>
        <Button type="button" variant="ghost" size="sm" className="h-8 min-h-8 shrink-0 gap-1.5" onClick={() => document.getElementById('pv-itens')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
          <ClipboardList className="h-4 w-4" />
          <span>Itens</span>
          <Badge variant="secondary" className="h-5 min-w-5 px-1 font-mono">{items.filter(i => i.reference_id).length}</Badge>
        </Button>
        <Button type="button" variant="ghost" size="sm" className="h-8 min-h-8 shrink-0 gap-1.5" onClick={() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })}>
          <CheckCircle2 className="h-4 w-4" /> Revisar e salvar
        </Button>
      </nav>
      {/* Header section */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="lg:col-span-2 space-y-3">

          {/* Card 1: Cliente & Representante */}
          <Card id="pv-cliente" className="scroll-mt-20 border-border/60 shadow-sm overflow-hidden">
            <CardHeader className="space-y-1 px-3 py-2 bg-muted/30 border-b">
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <User className="h-4 w-4 text-primary" />
                Identificação do pedido
              </CardTitle>
              <p className="text-xs text-muted-foreground">Comece pelo cliente; as condições e a operação ficam logo abaixo.</p>
            </CardHeader>
            <CardContent className="p-3 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="order-2">
                  <Label className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-1 block">Representante</Label>
                  <Select value={form.representative} onValueChange={v => setForm(f => ({ ...f, representative: v }))}>
                    <SelectTrigger className="h-9"><SelectValue placeholder="Selecione..." /></SelectTrigger>
                    <SelectContent>
                      {representatives.filter(r => r.active).map(r => (
                        <SelectItem key={r.id} value={r.id}>{r.name} ({r.commission_pct}%)</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="order-1 md:col-span-2">
                  <Label className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-1 block">Cliente (Cadastro)</Label>
                  <SearchableClientSelect
                    clients={clients.filter(c => c.active)}
                    value={selectedClientId}
                    onSelect={onClientSelect}
                  />
                  {commercialDefaults?.block_new_orders && (
                    <div className="mt-1.5 flex items-center gap-1.5 text-xs rounded px-2 py-1 bg-destructive/10 text-destructive">
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                      <span>
                        <strong>Bloqueado:</strong> {commercialDefaults.block_reason || 'Cliente ou grupo econômico bloqueado pra novos pedidos'}
                      </span>
                    </div>
                  )}
                  {commercialDefaults && commercialDefaults.inherited_from === 'grupo econômico' && (
                    <div className="mt-1.5 flex items-center gap-1.5 text-xs rounded px-2 py-1 bg-primary/5 text-primary border border-primary/20">
                      <Info className="h-3 w-3 shrink-0" />
                      <span>Condições herdadas do grupo econômico (pgto, factoring, desconto)</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-3 pt-1" aria-hidden="true">
                <span className="h-px flex-1 bg-border" />
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Configuração comercial</span>
                <span className="h-px flex-1 bg-border" />
              </div>

              {/* Tipo de Pedido — natureza comercial (carteira / programado /
                  MTO / amostra / bonificação / troca / exportação). Paridade
                  Tutor32; persiste em sale_orders.order_type. */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-1 block">Tipo de Pedido</Label>
                  <Select value={form.order_type || 'carteira'} onValueChange={v => setForm(f => ({ ...f, order_type: v }))}>
                    <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {ORDER_TYPES.map(t => (
                        <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {/* CNPJ emitente: escolhe sob qual empresa o PV é faturado/etiquetado.
                    Só aparece quando há 2+ empresas cadastradas. NULL = primária. */}
                {companies.length > 1 && (
                  <div>
                    <Label className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-1 block">CNPJ Emitente (NF-e / etiqueta)</Label>
                    <Select
                      value={form.company_id || '__primary__'}
                      onValueChange={v => setForm(f => ({ ...f, company_id: v === '__primary__' ? null : v }))}
                    >
                      <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__primary__">
                          {(primaryCompany?.nome_fantasia || primaryCompany?.razao_social || 'Empresa principal')} (padrão)
                        </SelectItem>
                        {companies.filter(c => !c.is_primary).map(c => (
                          <SelectItem key={c.id} value={c.id}>{c.nome_fantasia || c.razao_social}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>

              {/* Terceirização planejada (Fase A): manda um SETOR deste pedido pra
                  fora (prestador), de propósito, pra evitar gargalo. Ao virar OP, o
                  trigger trg_apply_pv_outsourcing_to_op marca a OP (aparece no hub
                  Terceiros "Na Rua"). Guarda a CHAVE canônica do setor. */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-1 block">Terceirizar setor (evitar gargalo)</Label>
                  <Select
                    value={form.outsource_to_sector || '__none__'}
                    onValueChange={v => setForm(f => ({
                      ...f,
                      outsource_to_sector: v === '__none__' ? null : v,
                      outsource_to_contractor_id: v === '__none__' ? null : f.outsource_to_contractor_id,
                    }))}
                  >
                    <SelectTrigger className="h-9"><SelectValue placeholder="Não terceirizar (fábrica)" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">Não terceirizar (fábrica)</SelectItem>
                      {DISPLAY_SECTORS.map(s => (
                        <SelectItem key={s.key} value={s.key}>{s.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {form.outsource_to_sector && (
                  <div>
                    <Label className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-1 block">Prestador</Label>
                    <Select
                      value={form.outsource_to_contractor_id || ''}
                      onValueChange={v => setForm(f => ({ ...f, outsource_to_contractor_id: v || null }))}
                    >
                      <SelectTrigger className={cn('h-9', !form.outsource_to_contractor_id && 'border-amber-400 focus:ring-amber-400')}>
                        <SelectValue placeholder="Escolha o prestador..." />
                      </SelectTrigger>
                      <SelectContent>
                        {activeContractors.length === 0 ? (
                          <div className="px-2 py-1.5 text-xs text-muted-foreground">Nenhum prestador ativo</div>
                        ) : activeContractors.map((c: any) => (
                          <SelectItem key={c.id} value={c.id}>{c.name}{c.service_type ? ` · ${c.service_type}` : ''}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
              {form.outsource_to_sector && form.outsource_to_contractor_id && (
                <div className="-mt-2 flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-400">
                  <Truck className="h-3.5 w-3.5 shrink-0" />
                  <span>Este pedido sai pra <strong>{activeContractors.find((c: any) => c.id === form.outsource_to_contractor_id)?.name}</strong> no setor <strong>{SECTOR_LABELS[form.outsource_to_sector as SectorKey] ?? form.outsource_to_sector}</strong> — as OPs nascem já terceirizadas nesse setor.</span>
                </div>
              )}

              {/* Razão Social + CNPJ ficam OCULTOS quando o cliente foi
                  selecionado do cadastro — handleClientSelect já preencheu
                  esses campos automaticamente, mostrar os inputs editáveis
                  só duplicava a informação e confundia o operador (pedido
                  do user em 18/05/2026: "1 cliente cadastra e ele joga pra
                  cliente nome fantasia não faz sentido nenhum").
                  Os campos só aparecem em modo "pedido avulso" (sem cliente
                  do cadastro selecionado) pra digitar manualmente. */}
              {selectedClientId ? (
                <div className="rounded-md border border-primary/20 bg-primary/5 px-3 py-2.5 flex items-center gap-3">
                  <Info className="h-4 w-4 text-primary shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold truncate">{form.client_name || '—'}</p>
                    {form.client_cnpj && (
                      <p className="text-xs font-mono text-muted-foreground">{form.client_cnpj}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClientSelect('');
                      setForm(f => ({ ...f, client_id: null as any, client_name: '', client_cnpj: '' }));
                    }}
                    className="text-xs text-muted-foreground hover:text-foreground underline shrink-0"
                  >
                    Trocar cliente
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="md:col-span-2">
                    <Label className="text-xs text-muted-foreground uppercase font-bold mb-1 block">
                      Razão Social / Nome Fantasia *
                      <span className="ml-2 text-xs text-muted-foreground/70 normal-case font-normal">(pedido avulso — sem cadastro)</span>
                    </Label>
                    <Input
                      value={form.client_name}
                      onChange={e => setForm(f => ({ ...f, client_name: e.target.value }))}
                      required
                      className={`h-9 ${submitAttempted && !form.client_name ? 'border-destructive focus-visible:ring-destructive' : ''}`}
                    />
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground uppercase font-bold mb-1 block">CNPJ / CPF</Label>
                    {(() => {
                      const digits = (form.client_cnpj || '').replace(/\D/g, '');
                      const isInvalidLength = digits.length > 0 && digits.length !== 11 && digits.length !== 14;
                      return (
                        <>
                          <Input
                            value={form.client_cnpj}
                            onChange={e => setForm(f => ({ ...f, client_cnpj: e.target.value }))}
                            className={`h-9 font-mono ${isInvalidLength ? 'border-destructive focus-visible:ring-destructive' : ''}`}
                            placeholder="00.000.000/0001-00 ou 000.000.000-00"
                          />
                          {isInvalidLength && (
                            <p className="text-xs text-destructive mt-0.5">
                              CNPJ deve ter 14 dígitos · CPF deve ter 11 dígitos. Tem {digits.length}.
                            </p>
                          )}
                        </>
                      );
                    })()}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Card 2: Condições Comerciais — oculto pra produção/almoxarifado */}
          {canSeeFinancialValues && (
          <Card className="border-border/60 shadow-sm overflow-hidden">
            <CardHeader className="px-3 py-2 bg-muted/30 border-b">
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <Banknote className="h-4 w-4 text-primary" />
                Condições Comerciais
              </CardTitle>
            </CardHeader>
            <CardContent className="p-3 space-y-3">
              {/* Condição de pagamento numa linha só. Prazo de Entrega (date input)
                  foi removido: a data é derivada automaticamente de Mês + Semana
                  via monthWeekToISODate. O comercial só raciocina por
                  semana de faturamento — data exata é detalhe técnico. */}
              <div>
                <Label className="text-xs text-muted-foreground uppercase font-bold mb-1 block">Condição de Pagamento</Label>
                <Input value={form.payment_condition} onChange={e => setForm(f => ({ ...f, payment_condition: e.target.value }))} className="h-9" placeholder="Ex: 30/60/90 DIAS" />
                {(() => {
                  // Preview do cronograma de parcelas que SERÁ gravado em
                  // accounts_receivable ao faturar. Usa exatamente a mesma função
                  // (computeARSchedule) usada por syncFinancialRecords — então o
                  // que aparece aqui é o que o A/R terá. Mostra também o desconto
                  // factoring quando aplicável (calculado em cima do total e
                  // distribuído proporcionalmente entre as parcelas).
                  if (!form.delivery_deadline || totalValue <= 0) {
                    return (
                      <div className="mt-2 text-xs text-muted-foreground">
                        {totalValue <= 0
                          ? 'Adicione itens com valor pra ver o cronograma de vencimento.'
                          : 'Defina mês + semana de faturamento abaixo pra ver o cronograma de vencimento.'}
                      </div>
                    );
                  }
                  const fmt = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
                  const fmtMoney = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
                  let arTotal = totalValue;
                  let factoringDiscount = 0;
                  if (form.is_factoring && selectedFactoringConfig && form.payment_condition) {
                    const { pv } = calculateFactoringDiscount({
                      total: totalValue,
                      monthlyInterestRate: selectedFactoringConfig.monthly_interest_rate,
                      paymentCondition: form.payment_condition,
                      deliveryMonth: form.delivery_month,
                      deliveryWeek: form.delivery_week,
                      fallbackReceivingDays: selectedFactoringConfig.receiving_days,
                    });
                    arTotal = pv;
                    factoringDiscount = totalValue - pv;
                  }
                  const schedule = computeARSchedule({
                    total: arTotal,
                    paymentCondition: form.payment_condition,
                    deliveryDeadline: form.delivery_deadline,
                    isFactoring: !!form.is_factoring,
                    factoringReceivingDays: selectedFactoringConfig?.receiving_days ?? null,
                  });
                  const baseLabel = form.is_factoring && selectedFactoringConfig
                    ? `faturamento + ${selectedFactoringConfig.receiving_days}d factoring`
                    : `data de faturamento`;
                  return (
                    <div className="mt-2 rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-muted-foreground">
                          {schedule.length === 1 ? '1 parcela' : `${schedule.length} parcelas`} — base: {baseLabel}
                        </span>
                        {factoringDiscount > 0 && (
                          <span className="text-xs text-amber-600 dark:text-amber-500">desconto factoring −{fmtMoney(factoringDiscount)}</span>
                        )}
                      </div>
                      <div className="space-y-0.5">
                        {schedule.map((inst) => (
                          <div key={inst.installment_number} className="flex items-baseline justify-between gap-3">
                            <span className="text-muted-foreground">
                              {inst.installment_number}/{inst.total_installments}
                              {inst.days_offset > 0 && <span className="text-muted-foreground/70"> · +{inst.days_offset}d</span>}
                            </span>
                            <span className="font-mono text-foreground">
                              <span className="font-medium">{fmt(inst.due_date)}</span>
                              <span className="text-muted-foreground/70"> · {fmtMoney(inst.amount)}</span>
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs text-muted-foreground uppercase font-bold mb-1 block">Mês de Faturamento <span className="text-destructive">*</span></Label>
                  <Select value={form.delivery_month} onValueChange={v => setForm(f => ({ ...f, delivery_month: v, delivery_week: '' }))}>
                    <SelectTrigger className={`h-9 ${submitAttempted && !form.delivery_month ? 'border-destructive focus:ring-destructive' : ''}`}><SelectValue placeholder="Selecione o mês..." /></SelectTrigger>
                    <SelectContent>
                      {(() => {
                        const months: { value: string; label: string }[] = [];
                        const now = new Date();
                        for (let i = 0; i < 6; i++) {
                          const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
                          const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
                          const label = d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
                          months.push({ value, label: label.charAt(0).toUpperCase() + label.slice(1) });
                        }
                        return months.map(m => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>);
                      })()}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground uppercase font-bold mb-1 block">Semana de Faturamento <span className="text-destructive">*</span></Label>
                  <Select value={form.delivery_week} onValueChange={v => setForm(f => ({ ...f, delivery_week: v }))}>
                    <SelectTrigger className={`h-9 ${submitAttempted && !form.delivery_week ? 'border-destructive focus:ring-destructive' : ''}`}><SelectValue placeholder="Selecione a semana..." /></SelectTrigger>
                    <SelectContent>
                      {(() => {
                        if (!form.delivery_month) return [<SelectItem key="none" value="none" disabled>Selecione o mês primeiro</SelectItem>];
                        const [year, month] = form.delivery_month.split('-').map(Number);
                        const weeks: { value: string; label: string }[] = [];
                        const firstDay = new Date(year, month - 1, 1);
                        const lastDay = new Date(year, month, 0);
                        const weekStart = new Date(firstDay);
                        const dayOfWeek = weekStart.getDay();
                        if (dayOfWeek !== 1) {
                          weekStart.setDate(weekStart.getDate() - ((dayOfWeek + 6) % 7));
                        }
                        let weekNum = 1;
                        while (weekStart <= lastDay) {
                          // Clamp display range to the selected month so users don't see
                          // dates from the previous/following month inside the week label.
                          const displayStart = weekStart < firstDay ? new Date(firstDay) : new Date(weekStart);
                          const weekEnd = new Date(weekStart);
                          weekEnd.setDate(weekEnd.getDate() + 4);
                          const displayEnd = weekEnd > lastDay ? new Date(lastDay) : weekEnd;
                          const label = `Semana ${weekNum} (${displayStart.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} - ${displayEnd.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })})`;
                          weeks.push({ value: `S${weekNum}`, label });
                          weekStart.setDate(weekStart.getDate() + 7);
                          weekNum++;
                        }
                        return weeks.map(w => <SelectItem key={w.value} value={w.value}>{w.label}</SelectItem>);
                      })()}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <FactoringField form={form} setForm={setForm} totalValue={totalValue} />

              {/* Pedido informal — não emite NF-e. Quando marcado, o PV pula
                  Faturado e vai direto a "Finalizado s/ NF" na expedição. Sem
                  AR, sem lançamento financeiro. */}
              <div className="flex items-start gap-3 p-3 rounded-lg border border-amber-500/30 bg-amber-500/5">
                <Checkbox
                  id="nfe_required_off"
                  checked={form.nfe_required === false}
                  onCheckedChange={(checked) => setForm(f => ({ ...f, nfe_required: !checked, nfe_external: false }))}
                  className="mt-0.5"
                />
                <div className="flex-1 -mt-0.5">
                  <Label htmlFor="nfe_required_off" className="text-xs font-bold cursor-pointer flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Pedido informal (sem NF-e)
                  </Label>
                  <p className="text-xs text-muted-foreground mt-1 leading-snug">
                    Marque pra pedidos que <strong>não precisam de NF-e</strong> (venda no atacado direta, amostra, brinde).
                    Material e produção debitam normal, mas: <strong>não emite nota</strong>, <strong>não gera conta a receber</strong> e termina
                    em "Finalizado s/ NF" ao ser expedido.
                  </p>
                </div>
              </div>

              {/* NF emitida por outra empresa — quando uma terceira empresa
                  do grupo/parceiro emite a nota fiscal, esse sistema não
                  precisa exigir NF-e autorizada pra expedir. Registra o
                  número da NF externa pra rastreabilidade fiscal. */}
              {form.nfe_required !== false && (
                <div className="flex items-start gap-3 p-3 rounded-lg border border-blue-500/30 bg-blue-500/5">
                  <Checkbox
                    id="nfe_external_on"
                    checked={(form as any).nfe_external === true}
                    onCheckedChange={(checked) => setForm(f => ({ ...f, nfe_external: !!checked }))}
                    className="mt-0.5"
                  />
                  <div className="flex-1 -mt-0.5 space-y-2">
                    <Label htmlFor="nfe_external_on" className="text-xs font-bold cursor-pointer flex items-center gap-1.5 text-blue-700 dark:text-blue-300">
                      <Receipt className="h-3.5 w-3.5" />
                      NF emitida por outra empresa
                    </Label>
                    <p className="text-xs text-muted-foreground leading-snug">
                      Marque quando a nota fiscal deste pedido é emitida por <strong>outra empresa do grupo / parceiro</strong>, fora deste sistema.
                      A expedição libera sem exigir NF-e autorizada interna. Status final: <strong>Expedido</strong>.
                    </p>
                    {(form as any).nfe_external === true && (
                      <div>
                        <Label className="text-xs text-muted-foreground">Nº/Chave da NF externa (opcional, recomendado)</Label>
                        <Input
                          value={(form as any).external_nfe_number || ''}
                          onChange={e => setForm(f => ({ ...f, external_nfe_number: e.target.value } as any))}
                          placeholder="Ex.: 12345 ou chave 44-dígitos"
                          className="h-8 mt-1 font-mono text-xs"
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
          )}

          {/* Card 3: Logística e Documentação */}
          <Card className="border-border/60 shadow-sm">
            <CardHeader className="px-3 py-2 bg-muted/30 border-b">
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <Truck className="h-4 w-4 text-primary" />
                Logística & Documentação
              </CardTitle>
            </CardHeader>
            <CardContent className="p-3 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div>
                  <Label className="text-xs text-muted-foreground uppercase font-bold mb-1 block">Nº Pedido Cliente</Label>
                  <Input value={form.client_order_number} onChange={e => setForm(f => ({ ...f, client_order_number: e.target.value }))} className="h-9" />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground uppercase font-bold mb-1 block">
                    Marca (NF-e)
                    <span className="ml-1 text-xs font-normal normal-case text-muted-foreground">xMarca no XML</span>
                  </Label>
                  <Input
                    value={form.brand || 'Squad Shoes'}
                    onChange={e => setForm(f => ({ ...f, brand: e.target.value }))}
                    className="h-9"
                    placeholder="Squad Shoes"
                  />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground uppercase font-bold mb-1 block">NF-e</Label>
                  <Input value={form.nfe} onChange={e => setForm(f => ({ ...f, nfe: e.target.value }))} className="h-9 font-mono" />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground uppercase font-bold mb-1 block">Remessa</Label>
                  <Input value={form.remessa} onChange={e => setForm(f => ({ ...f, remessa: e.target.value }))} className="h-9 font-mono" />
                </div>
              </div>

              {/* O campo aceita vírgula ou ponto porque type="number" rejeita
                  valores decimais válidos no teclado pt-BR. */}
              <Collapsible
                open={shippingCalculatorOpen}
                onOpenChange={setShippingCalculatorOpen}
                className="rounded-lg border border-border bg-muted/20"
              >
                <CollapsibleTrigger asChild>
                  <button type="button" className="flex w-full items-center justify-between gap-3 p-3 text-left">
                    <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                      <Calculator className="h-3.5 w-3.5 text-primary" />
                      Calculadora de Frete (Estimativa)
                    </span>
                    <span className="ml-auto flex min-w-0 items-center gap-2">
                      {shippingCalculatorOpen ? (
                        <Badge variant="secondary" className="text-xs">{totalPairs} pares</Badge>
                      ) : (
                        <span className="truncate text-xs text-muted-foreground">
                          Frete: {formatCurrency(shippingRate)}/par · {formatCurrency(estimatedShippingCost)}
                        </span>
                      )}
                      <CaretDown className={cn('h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform', shippingCalculatorOpen && 'rotate-180')} />
                    </span>
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent className="space-y-3 px-3 pb-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <Label className="text-xs uppercase font-bold text-muted-foreground">Taxa por Par (R$)</Label>
                    {/* type="text" + inputMode="decimal" aceita "," ou "." e
                        teclado mobile vem com decimal. type="number" estrangulava
                        valores como 0,33 no locale pt-BR. */}
                    <Input
                      type="text"
                      inputMode="decimal"
                      value={shippingRateText}
                      onChange={e => {
                        const raw = e.target.value;
                        setShippingRateText(raw);
                        // Normaliza vírgula → ponto e parse
                        const parsed = Number(raw.replace(',', '.'));
                        setShippingRate(Number.isFinite(parsed) ? Math.max(0, parsed) : 0);
                      }}
                      onBlur={() => {
                        // Snap visual pra notação consistente (sempre ponto, 2 casas)
                        if (Number.isFinite(shippingRate) && shippingRate > 0) {
                          setShippingRateText(shippingRate.toFixed(2));
                        } else if (!shippingRateText) {
                          setShippingRateText('0');
                        }
                      }}
                      placeholder="0,33"
                      className="h-9 mt-1 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <Label className="text-xs uppercase font-bold text-muted-foreground">Pares × Taxa</Label>
                    <div className="h-9 mt-1 flex items-center px-3 rounded-md border border-border bg-muted/30 font-mono text-xs text-muted-foreground">
                      {totalPairs} × {formatCurrency(shippingRate)}
                    </div>
                  </div>
                  <div>
                    <Label className="text-xs uppercase font-bold text-muted-foreground">Custo Estimado</Label>
                    <div className="h-9 mt-1 flex items-center px-3 rounded-md border border-primary/40 bg-primary/5 font-mono font-bold text-foreground text-sm">
                      {formatCurrency(estimatedShippingCost)}
                    </div>
                  </div>
                </div>

                {/* Frete próprio: opt-in que joga este PV no planejamento de
                    rota em /entregas com cálculo de combustível e desgaste. */}
                <div className="flex items-start gap-3 pt-3 border-t border-border/60">
                  <Switch
                    id="own-delivery-switch"
                    checked={!!form.own_delivery}
                    onCheckedChange={(v) => setForm(f => ({ ...f, own_delivery: v }))}
                  />
                  <div className="flex-1 -mt-0.5">
                    <Label htmlFor="own-delivery-switch" className="text-xs font-bold cursor-pointer flex items-center gap-1.5">
                      <Truck className="h-3.5 w-3.5 text-primary" />
                      Frete próprio (entregar com nossa frota)
                    </Label>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {form.own_delivery
                        ? 'Este pedido entrará no planejamento de rota em Entregas, com projeção de combustível e desgaste do veículo.'
                        : 'Quando ativo, o pedido aparece em Entregas para montar rota, escolher veículo/motorista e ver custo estimado por viagem.'}
                    </p>
                  </div>
                </div>
                </CollapsibleContent>
              </Collapsible>

              {/* ── Caixa fechada por numeração (decisão do dono, 11/08/2026) ──
                  No pedido tradicional a caixa leva a curva completa do cliente.
                  Alguns pedidos vão com a caixa cheia de UMA numeração só, o que
                  muda o rótulo de caixa externa.

                  ⚠ Só é permitido quando cada numeração fecha caixa cheia. É essa
                  condição que garante que o número de VOLUMES não muda — e por isso
                  NF-e e débito de embalagem seguem intactos. Sem ela, cada numeração
                  terminaria numa caixa pela metade (medido no PV-00144: 65 volumes
                  virando 68). */}
              <div className="mt-4 flex items-start justify-between gap-3 rounded-md border border-border/60 bg-muted/30 px-3 py-2.5">
                <div className="min-w-0">
                  <Label htmlFor="box-grouping" className="text-xs font-bold uppercase tracking-wider">
                    Caixa fechada por numeração
                  </Label>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Cada caixa vai com {boxGroupingCapacity || 12} pares da mesma numeração,
                    em vez da grade completa. Muda o rótulo da caixa externa.
                  </p>
                  {boxGroupingBlockers.length > 0 && (
                    <p className="text-xs text-amber-600 mt-1">
                      Não fecha caixa cheia: {boxGroupingBlockers.slice(0, 2).join('; ')}
                      {boxGroupingBlockers.length > 2 ? ` e mais ${boxGroupingBlockers.length - 2}` : ''}.
                    </p>
                  )}
                </div>
                <Switch
                  id="box-grouping"
                  checked={form.box_grouping === 'numeracao_unica'}
                  onCheckedChange={(on) => {
                    if (!on) { setForm(f => ({ ...f, box_grouping: 'grade' })); return; }
                    if (boxGroupingBlockers.length > 0) {
                      toast.error(
                        `Este pedido não fecha caixas de ${boxGroupingCapacity || 12} pares por numeração — ` +
                        `${boxGroupingBlockers[0]}. Ajuste a grade ou o número de fichas.`,
                        { duration: 10_000 },
                      );
                      return;
                    }
                    setForm(f => ({ ...f, box_grouping: 'numeracao_unica' }));
                  }}
                />
              </div>

              <Collapsible
                  open={packagingDetailsOpen}
                  onOpenChange={setPackagingDetailsOpen}
                  className="mt-4 rounded-lg border border-border/50 bg-muted/20"
                >
                  <CollapsibleTrigger asChild>
                    <button type="button" className="flex w-full items-center justify-between gap-3 p-3 text-left">
                      <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                        <Package className="h-3.5 w-3.5 text-primary" />
                        Embalagem definida pelo tipo de solado
                      </span>
                      <span className="ml-auto flex min-w-0 items-center gap-2">
                        {!packagingDetailsOpen && (
                          <span className="truncate text-xs text-muted-foreground">
                            {packagingVolumeSummary.pairMode
                              ? '1 par/volume'
                              : `${packagingVolumeSummary.pairsPerVolume} pares/caixa`}
                            {' · '}{packagingVolumeSummary.volumes} {packagingVolumeSummary.volumes === 1 ? 'volume' : 'volumes'}
                          </span>
                        )}
                        <CaretDown className={cn('h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform', packagingDetailsOpen && 'rotate-180')} />
                      </span>
                    </button>
                </CollapsibleTrigger>
                  <CollapsibleContent className="space-y-4 px-3 pb-3">
                    <Label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Modo de Embalagem</Label>
                  <RadioGroup
                    value={form.packaging_mode}
                    onValueChange={(v) => setForm(f => ({ ...f, packaging_mode: v as PackagingMode }))}
                    className="grid grid-cols-1 sm:grid-cols-3 gap-2"
                  >
                    {/* Mostra os 3 modos canônicos. Se o PV foi salvo com modo legado
                        ('individual_amarrado'), inclui ele na lista pra não quebrar a edição. */}
                    {(() => {
                      const visibleModes: PackagingMode[] = [...PACKAGING_MODE_CANONICAL];
                      if (
                        form.packaging_mode &&
                        !visibleModes.includes(form.packaging_mode as PackagingMode)
                      ) {
                        visibleModes.push(form.packaging_mode as PackagingMode);
                      }
                      return visibleModes.map((value) => (
                        <Label
                          key={value}
                          htmlFor={`pkg-${value}`}
                          className={`flex items-center gap-2 p-3 rounded-lg border cursor-pointer transition-colors ${
                            form.packaging_mode === value
                              ? 'border-primary bg-primary/5'
                              : 'border-border hover:bg-muted/30'
                          }`}
                        >
                          <RadioGroupItem value={value} id={`pkg-${value}`} />
                          <span className="text-xs font-medium">{PACKAGING_MODE_LABELS[value]}</span>
                        </Label>
                      ));
                    })()}
                  </RadioGroup>


                  {/* Mesma regra de empacotamento da NF e do débito: calcula por
                      item/cor, respeita a grade e nunca mistura referências. */}
                  {totalPairs > 0 && (
                    <div className="flex items-center justify-between rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs">
                      <span className="text-muted-foreground">
                        {packagingVolumeSummary.pairMode
                          ? `Cada par = 1 volume · ${totalPairs} pares`
                          : `${packagingVolumeSummary.pairsPerVolume} pares/caixa · cálculo por grade e referência`}
                      </span>
                      <span className="font-mono font-semibold text-foreground whitespace-nowrap">
                        {packagingVolumeSummary.volumes} {packagingVolumeSummary.volumes === 1 ? 'volume' : 'volumes'}
                      </span>
                    </div>
                  )}

                  {/* Exibição contextual; a edição fica somente em /embalagens. */}
                  {sheetPackagingConfigs.length > 0 && (
                    <div className="space-y-2">
                      <Label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground uppercase font-bold">
                        <Package className="h-3.5 w-3.5" /> Configurações herdadas do solado
                      </Label>
                      {(() => {
                        const mode = form.packaging_mode;
                        // Filter configs based on packaging mode
                        const relevantConfigs = sheetPackagingConfigs.filter(cfg => {
                          if (mode === 'colmeia') return cfg.packaging_type === 'colmeia';
                          if (mode === 'individual_amarrado') return cfg.packaging_type === 'individual' || cfg.packaging_type === 'fitilho';
                          if (mode === 'individual_master') return cfg.packaging_type === 'individual' || cfg.packaging_type === 'master';
                          if (mode === 'individual_fitilho') return cfg.packaging_type === 'individual' || cfg.packaging_type === 'fitilho';
                          return true;
                        });

                        if (relevantConfigs.length === 0) {
                          return (
                            <p className="flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-300">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              <span>Nenhuma embalagem deste modo configurada no tipo de solado.</span>
                            </p>
                          );
                        }

                        // Group by reference
                        const bySheet = new Map<string, typeof relevantConfigs>();
                        relevantConfigs.forEach(cfg => {
                          const list = bySheet.get(cfg.sheet_id) || [];
                          list.push(cfg);
                          bySheet.set(cfg.sheet_id, list);
                        });

                        const refNames = references.reduce((acc, r) => {
                          acc[r.id] = r.code && r.code !== r.name ? `${r.name} · Cód. interno: ${r.code}` : r.name;
                          return acc;
                        }, {} as Record<string, string>);

                        return (
                          <div className="space-y-1.5">
                            {Array.from(bySheet.entries()).map(([sheetId, cfgs]) => (
                              <div key={sheetId} className="p-2 rounded bg-background border border-border/40 space-y-1">
                                <p className="text-xs font-bold text-foreground truncate">{refNames[sheetId] || sheetId}</p>
                                {cfgs.map(cfg => {
                                  const sampleItem = items.find(item => item.reference_id === sheetId && item.quantity > 0);
                                  const capacity = sampleItem
                                    ? capacityForItem(sampleItem, form.packaging_mode || 'individual_fitilho')
                                    : Math.max(1, Number(cfg.pairs_per_box) || 1);
                                  const packagesNeeded = items
                                    .filter(item => item.reference_id === sheetId && item.quantity > 0)
                                    .reduce((sum, item) => {
                                      if (cfg.packaging_type === 'fitilho') {
                                        return sum + Math.ceil(item.quantity / capacity) * Number(cfg.metros_per_amarrado || 1);
                                      }
                                      const itemCap = capacityForItem(item, form.packaging_mode || 'individual_fitilho');
                                      const pack = form.box_grouping === 'numeracao_unica'
                                        ? packSaleOrderItemBySize
                                        : packSaleOrderItem;
                                      const packed = pack({
                                        grade: item.grade,
                                        fichas: Number(item.fichas) || 1,
                                        capacity: itemCap,
                                      });
                                      return sum + (packed.length > 0 ? packed.length : Math.ceil(item.quantity / itemCap));
                                    }, 0);
                                  const typeLabel = cfg.packaging_type === 'individual'
                                    ? 'Individual'
                                    : cfg.packaging_type === 'master'
                                      ? 'Master'
                                      : cfg.packaging_type === 'fitilho'
                                        ? 'Fitilho'
                                        : 'Colméia';
                                  const linkedProduct = (cfg as any).products;
                                  const unit = cfg.packaging_type === 'fitilho' ? 'm' : 'cx';
                                  return (
                                    <div key={cfg.id} className="flex items-center justify-between text-xs text-muted-foreground">
                                      <span>
                                        <Badge variant="outline" className="text-xs mr-1">{typeLabel}</Badge>
                                        {cfg.nome || typeLabel} — {Number(cfg.comprimento_cm)}×{Number(cfg.largura_cm)}×{Number(cfg.altura_cm)} cm
                                        {Number(cfg.peso_kg) > 0 ? ` | ${Number(cfg.peso_kg)}g` : ''}
                                        {capacity > 1 ? ` | ${capacity} pares/cx` : ''}
                                      </span>
                                      <span className="font-mono font-medium text-foreground ml-2 whitespace-nowrap">
                                        {packagesNeeded > 0 ? `${packagesNeeded.toLocaleString('pt-BR')} ${unit}` : '—'}
                                        {linkedProduct && (
                                          <span className="text-xs text-muted-foreground ml-1">(est: {linkedProduct.quantity})</span>
                                        )}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {sheetPackagingConfigs.length === 0 && selectedSheetIds.length > 0 && (
                    <p className="flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-300">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>Nenhuma embalagem configurada nos tipos de solado das referências selecionadas.</span>
                    </p>
                  )}
                  </CollapsibleContent>
                </Collapsible>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-3">
          <Card className="border-border/60 shadow-sm overflow-hidden">
            <CardHeader className="space-y-1 px-3 py-2 bg-muted/30 border-b">
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <Info className="h-4 w-4 text-primary" />
                Contato e observações
              </CardTitle>
              <p className="text-xs text-muted-foreground">Use somente o que precisa acompanhar este pedido.</p>
            </CardHeader>
            <CardContent className="p-3 space-y-3">
              <div>
                <Label className="text-xs text-muted-foreground uppercase font-bold mb-1 block">Contato no Cliente</Label>
                <Input value={form.client_contact} onChange={e => setForm(f => ({ ...f, client_contact: e.target.value }))} className="h-9" placeholder="Nome, telefone ou e-mail" />
              </div>
              <div className="border-t pt-4">
                <p className="mb-3 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Notas do pedido</p>
              <div>
                <Label className="text-xs text-muted-foreground uppercase font-bold mb-1 block">Observações do Pedido</Label>
                <Textarea
                  value={form.notes}
                  onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                  className="min-h-[100px] text-sm resize-none"
                  placeholder="Notas internas — NÃO aparecem na NF."
                />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground uppercase font-bold mb-1 block">
                  Informações Complementares (NF-e)
                  <span className="ml-2 text-xs font-normal normal-case text-amber-700">aparece no rodapé da NF</span>
                </Label>
                <Textarea
                  value={form.informacoes_complementares_nf || ''}
                  onChange={e => setForm(f => ({ ...f, informacoes_complementares_nf: e.target.value }))}
                  className="min-h-[80px] text-sm resize-none"
                  placeholder="Ex: 'Frete por conta do destinatário · Conferir embalagem antes de receber'. A OC do cliente é adicionada automaticamente."
                />
              </div>
              </div>
              {selectedRep && (
                <div className="p-3 rounded-lg bg-primary/5 border border-primary/10">
                  <p className="text-xs font-bold text-primary uppercase mb-1">Dados do Representante</p>
                  <p className="text-xs font-medium truncate">{selectedRep.name}</p>
                  {selectedRep.phone && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Phone className="h-3.5 w-3.5 shrink-0" /> {selectedRep.phone}</p>}
                  {selectedRep.email && <p className="flex items-center gap-1.5 text-xs text-muted-foreground truncate"><EnvelopeSimple className="h-3.5 w-3.5 shrink-0" /> {selectedRep.email}</p>}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Items section */}
      <div id="pv-itens" className="scroll-mt-20 space-y-2">
        <div className="flex items-center justify-between border-b border-border/40 pb-1">
          <div className="flex items-center gap-2">
            <ClipboardList className="h-4 w-4 text-primary" />
            <Label className="text-sm font-bold">Itens do Pedido</Label>
          </div>
          <div className="flex items-center gap-2">
            {/* Checkbox master pra selecionar/desmarcar todos os itens (20/05/2026).
                Antes só aparecia DENTRO da barra de bulk-edit que só surgia com
                1+ item selecionado — catch-22 ruim de UX. Agora sempre visível. */}
            {items.length > 1 && (
              <label className="flex items-center gap-1.5 cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground transition-colors">
                <input
                  type="checkbox"
                  checked={editableItemCount > 0 && selectedItemIndices.size === editableItemCount}
                  disabled={editableItemCount === 0}
                  ref={(el) => {
                    if (el) el.indeterminate = selectedItemIndices.size > 0 && selectedItemIndices.size < editableItemCount;
                  }}
                  onChange={(e) => {
                    if (e.target.checked) selectAllItems();
                    else clearItemSelection();
                  }}
                  className="h-4 w-4 rounded border-input cursor-pointer"
                  aria-label="Selecionar todos os itens"
                />
                {editableItemCount > 0 && selectedItemIndices.size === editableItemCount
                  ? 'Desmarcar todos'
                  : `Selecionar todos${selectedItemIndices.size > 0 ? ` (${selectedItemIndices.size}/${editableItemCount})` : ''}`}
              </label>
            )}
            <Badge variant="outline" className="font-mono">{onlyBlankItems ? 0 : items.length} {(onlyBlankItems ? 0 : items.length) === 1 ? 'item' : 'itens'}</Badge>
          </div>
        </div>
        {showItemsEmptyState ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border-2 border-dashed border-border bg-card/60 px-4 py-8 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Plus className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="max-w-sm space-y-1">
              <p className="text-sm font-semibold">Nenhuma referência no pedido ainda</p>
              <p className="text-xs text-muted-foreground">
                Busque pela foto ou pelo código, marque várias cores de uma vez e a grade já vem preenchida.
              </p>
            </div>
            <Button type="button" onClick={() => setQuickAddOpen(true)} className="h-11 gap-2 px-5 font-bold" data-testid="pv-quick-add-empty">
              <Plus className="h-4 w-4" aria-hidden="true" /> Adicionar referência
            </Button>
          </div>
        ) : (
        <SaleOrderItemsList
          items={items}
          sortedIndices={sortedIndices}
          duplicateItemIndices={duplicateItemIndices}
          references={references}
          saleOrderId={saleOrderId}
          saleOrderStatus={form.status}
          billingWeek={billingWeekForStraps}
          requiredAt={requiredAtForStraps}
          mainProductionStart={mainProductionStartForStraps}
          isAdmin={isAdmin}
          priceLookup={clientPricing?.lookup}
          maxDiscountPct={clientPricing?.maxDiscountPct ?? 0}
          variantsByRef={allVariantsByRef}
          selectedItemIndices={selectedItemIndices}
          onColorIssueChange={onColorIssueChange}
          onSheetMaterialSelectableChange={handleSheetMaterialSelectable}
          onUpdate={updateItem}
          onUpdateFields={updateItemFields}
          onRemove={removeItem}
          onCopyGradeFromPrevious={copyGradeFromPrevious}
          onSaveStateAndNavigate={onSaveStateAndNavigate}
          onToggleSelect={toggleItemSelection}
          onPaintSelect={paintSelectItem}
          sharedProducts={sharedProducts}
          sharedProductGroups={sharedProductGroups}
          sharedStrapCatalog={sharedStrapCatalog}
          sharedStrapCatalogLoading={sharedStrapCatalogLoading}
          sharedInternalStrapReadinessByKey={strapReadinessByKey}
          sharedStrapStockLinesByKey={strapStockLinesByKey}
          sharedStrapStockLinesLoading={strapStockLinesLoading}
          sharedStrapStockLinesError={strapStockLinesFailed}
          sharedReferenceTerceirizacoesByRef={terceirizacoesByRef}
          sharedReferenceTerceirizacoesLoading={terceirizacoesLoading}
          sharedReferenceTerceirizacoesFailed={terceirizacoesFailed}
          onRetrySharedReferenceTerceirizacoes={() => { void refetchTerceirizacoes(); }}
        />
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          {!showItemsEmptyState && (
            <Button type="button" onClick={() => setQuickAddOpen(true)} className="h-11 flex-1 gap-2 font-bold" data-testid="pv-quick-add">
              <Plus className="h-4 w-4" aria-hidden="true" /> Adicionar referência
            </Button>
          )}
          <Button type="button" variant="outline" onClick={addItem} className={cn('h-11 gap-1.5', showItemsEmptyState ? 'w-full' : 'sm:w-auto sm:px-5')}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Item manual
          </Button>
        </div>
        <QuickAddItemsSheet
          open={quickAddOpen}
          onOpenChange={setQuickAddOpen}
          references={references}
          variantsByRef={allVariantsByRef}
          products={sharedProducts}
          groups={sharedProductGroups as { id: string; name: string }[]}
          priceLookup={clientPricing?.lookup}
          existingItems={items}
          onAdd={addItemsFromQuickAdd}
        />
      </div>

      {/* ── Barra de edição em lote ──
          Aparece quando há 1+ itens selecionados via checkbox no header de cada
          item. 3 ações: copiar grade do 1º selecionado nos demais, aplicar
          preço unitário, aplicar fichas. Não-flutuante (renderiza inline antes
          dos totais) pra não cobrir o rodapé sticky de Cancelar/Salvar. */}
      {selectedItemIndices.size > 0 && (
        <div className="rounded-lg border-2 border-primary/40 bg-primary/5 px-3 py-2 mb-3 space-y-2">
          {/* Linha 1: contador + ações de preço/fichas + clear */}
          <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-baseline gap-2 pr-3 border-r border-primary/30">
            <span className="font-display text-lg leading-none tabular-nums text-primary">
              {selectedItemIndices.size}
            </span>
            <span className="text-xs font-bold uppercase tracking-wider text-primary">
              {selectedItemIndices.size === 1 ? 'item selecionado' : 'itens selecionados'}
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={applyGradeFromFirstSelected}
            disabled={selectedItemIndices.size < 2}
            className="h-8 text-xs gap-1"
            title={selectedItemIndices.size < 2 ? 'Selecione 2+ itens (1º = fonte, demais recebem)' : 'Copia grade do menor índice selecionado pros demais'}
          >
            Copiar do 1º
          </Button>
          <div className="flex items-center gap-1 border-l border-primary/30 pl-3">
            <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Preço R$</Label>
            <Input
              type="text"
              inputMode="decimal"
              value={bulkPriceInput}
              onChange={(e) => setBulkPriceInput(e.target.value)}
              placeholder="89,90"
              className="h-8 w-24 text-xs"
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyUnitPriceToSelected(); } }}
            />
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={applyUnitPriceToSelected}
              disabled={!bulkPriceInput.trim()}
              className="h-8 text-xs"
            >
              Aplicar
            </Button>
          </div>
          <div className="flex items-center gap-1 border-l border-primary/30 pl-3">
            <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Fichas</Label>
            <Input
              type="number"
              min="1"
              value={bulkFichasInput}
              onChange={(e) => setBulkFichasInput(e.target.value)}
              placeholder="1"
              className="h-8 w-20 text-xs"
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyFichasToSelected(); } }}
            />
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={applyFichasToSelected}
              disabled={!bulkFichasInput.trim()}
              className="h-8 text-xs"
            >
              Aplicar
            </Button>
          </div>
          {/* Cópia parcial (só na edição): leva os itens selecionados pra um PV
              novo em Rascunho, aproveitando cliente + condições comerciais deste
              pedido. O pai decide o que viaja no seed — ver SaleOrderForm. */}
          {(onCopyToNewOrder || onMoveToNewOrder) && (
            <div className="flex items-center gap-2 border-l border-primary/30 pl-3">
              {onCopyToNewOrder && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onCopyToNewOrder(selectedEditableIndices())}
                  className="h-8 text-xs gap-1"
                  title="Cria um novo PV em Rascunho com os itens selecionados, usando os dados do cliente deste pedido"
                >
                  <Copy className="h-3.5 w-3.5" /> Copiar p/ novo PV
                </Button>
              )}
              {onMoveToNewOrder && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={moveSelectedItems}
                  className="h-8 text-xs gap-1"
                  title="Cria um novo PV em Rascunho com os itens selecionados e os tira deste pedido ao salvar o novo"
                >
                  <ArrowRight className="h-3.5 w-3.5" /> Mover p/ novo PV
                </Button>
              )}
            </div>
          )}
          <div className="ml-auto flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={selectAllItems}
              className="h-8 text-xs"
              disabled={selectedItemIndices.size === editableItemCount}
            >
              Selecionar todos
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={clearItemSelection}
              className="h-8 text-xs"
            >
              Limpar
            </Button>
            {/* Destrutivo fica ISOLADO no fim, com separador: "Limpar" (só
                desmarca) encostado em "Excluir" (apaga) é o par que mais gera
                clique errado. Sem confirmação por decisão do dono — a rede é o
                Desfazer do toast que o pai dispara. */}
            {onDeleteSelectedItems && (
              <div className="flex items-center border-l border-primary/30 pl-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={deleteSelectedItems}
                  className="h-8 text-xs gap-1 border-destructive/50 text-destructive hover:bg-destructive/10 hover:text-destructive"
                  title="Remove do pedido as referências selecionadas"
                >
                  <Trash className="h-3.5 w-3.5" /> Excluir selecionados
                </Button>
              </div>
            )}
          </div>
          </div>

          {/* Linha 2: tabela de grade editável (aparece sempre que há 1+ selecionado).
              Tamanhos = união dos tamanhos das grades dos itens selecionados,
              ou fallback 33-41 quando nenhum item tem grade ainda. Aplicar
              sobrescreve a grade dos itens selecionados (decisão user 20/05/2026). */}
          <div className="border-t border-primary/30 pt-3 flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Grade · digite e aplique em todos os selecionados
              </Label>
              <div className="flex flex-wrap items-center gap-2">
                {bulkGradeSizes.map(size => (
                  <div key={size} className="flex flex-col items-center">
                    <span className="text-xs font-mono font-bold text-muted-foreground">{size}</span>
                    <Input
                      type="number"
                      min="0"
                      value={bulkGradeInput[size] || ''}
                      onChange={(e) => setBulkGradeInput(prev => ({ ...prev, [size]: e.target.value }))}
                      placeholder="0"
                      className="h-8 w-14 text-xs text-center"
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyGradeTableToSelected(); } }}
                    />
                  </div>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Total / ficha
              </span>
              <div className="h-8 px-3 flex items-center font-mono font-bold text-sm bg-background border rounded">
                {Object.values(bulkGradeInput).reduce((s, v) => s + (parseInt(v, 10) || 0), 0)}
              </div>
            </div>
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={applyGradeTableToSelected}
              disabled={Object.values(bulkGradeInput).every(v => !v || parseInt(v, 10) === 0)}
              className="h-8 text-xs gap-1"
            >
              Aplicar grade
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setBulkGradeInput({})}
              className="h-8 text-xs"
              disabled={Object.keys(bulkGradeInput).length === 0}
            >
              Zerar tabela
            </Button>
          </div>
        </div>
      )}

      {/* Action bar fixa no rodapé: totais + validações + Cancelar/Salvar.
          Substitui o trio "footer-de-totais + bloco-de-revisão + botões" antigo
          que ocupava 3 alturas de tela e fazia o usuário scrollar pra confirmar.
          Sticky bottom = sempre visível enquanto edita itens. */}
      {(() => {
        // `issues` é calculado SEMPRE (antes só populava após o 1º submit).
        //
        // Aquilo produzia o pior estado possível: no form vazio, `issues` ficava
        // em zero e o rodapé mostrava o selo VERDE "Pronto" ao lado de um Salvar
        // morto — e o motivo, que morava num `title`, era fisicamente inalcançável
        // porque botão desabilitado tem `pointer-events-none` (ui/button.tsx).
        // Quem decide o que APARECE continua sendo `submitAttempted`, logo abaixo,
        // então o form vazio segue limpo. (auditoria PV 07/08/2026)
        const validItems = items.filter(i => i.reference_id);
        const productionItems = filterProductionSaleOrderItems(validItems);
        const validItemsCount = validItems.length;
        const factoringInvalid = form.is_factoring && !form.factoring_config_id;

        const issues: { type: 'error' | 'warning'; msg: string; field?: string }[] = [];
        if (!form.client_name) issues.push({ type: 'error', msg: 'Selecione um cliente antes de salvar', field: 'client_name' });
        if (validItemsCount === 0) issues.push({ type: 'error', msg: 'Adicione pelo menos um item com referência', field: 'items' });
        // Factoring passa a ser ERRO listado, não só um booleano solto: antes ele
        // desabilitava o Salvar sem nunca aparecer na lista de pendências.
        if (factoringInvalid) issues.push({ type: 'error', msg: 'Selecione qual factoring está antecipando o pedido' });
        productionItems.forEach((item) => {
          const itemNumber = items.indexOf(item) + 1;
          if (!item.color?.trim()) issues.push({ type: 'error', msg: `Item ${itemNumber}: cor faltando` });
          if (item.quantity <= 0) issues.push({ type: 'warning', msg: `Item ${itemNumber}: qtd zerada` });
          // Preço zero é ERROR (não warning) — bloqueia submit. Reportado
          // em 20/05/2026: PV-00122 saiu com CF 07 PRETO em R$ 0,00 e
          // 'sumiu' R$ 442,80 do total geral. Regra dura no front + trigger
          // no DB (tg_block_zero_unit_price) cobrem o fluxo.
          if (item.unit_price <= 0) issues.push({ type: 'error', msg: `Item ${itemNumber}: preço unitário não pode ser zero` });
          const refVariants = item.reference_id ? allVariantsByRef.get(item.reference_id) : undefined;
          const materialIssue = getMaterialVariantReadinessIssue({
            itemNumber,
            itemId: item.id,
            activeVariantCount: refVariants?.length ?? 0,
            materialVariantId: item.material_variant_id,
            // O report usa o índice da lista renderizada, não o índice já
            // filtrado de `productionItems`.
            sheetMaterialSelectable: sheetMaterialSelectableByIndex[items.indexOf(item)] === true,
          });
          if (materialIssue) {
            // Item NOVO precisa nascer resolvido: a variante escolhe os grupos
            // que alimentam consumo, custo, estoque e SKU fiscal. Item histórico
            // continua só com aviso; forçar uma escolha retroativa mudaria o que
            // já foi vendido/produzido e bloquearia manutenção do PV.
            // ⚠ WARNING no histórico, ERROR no item novo — deliberado.
            //
            // Com `submitDisabled` derivando de errors.length, marcar isto como
            // erro travaria PVs que já existem: medido em 08/08/2026, são 220
            // itens em 38 PVs com material_variant_id null, TODOS em referências
            // com 2+ variantes (o auto-preenchimento de SaleOrderItemForm só age
            // quando a referência tem exatamente uma). O admin abriria o
            // PV-2026-00089 só pra corrigir a observação e o Salvar nasceria
            // morto, sem saída a não ser escolher variante nos 11 itens — dado
            // que muda consumo e custeio de um PV já faturado.
            //
            // Diferente de cor e preço zero, que o handleSubmit JÁ validava
            // (SaleOrderForm.tsx:744/815) e o banco reforça em
            // tg_block_zero_unit_price, grupo de material nunca foi validado em
            // lugar nenhum. Bloquear agora seria regra nova disfarçada de
            // correção de UI.
            issues.push({ type: materialIssue.type, msg: materialIssue.message });
          }
        });
        if (!form.payment_condition) issues.push({ type: 'warning', msg: 'Sem condição de pagamento' });
        if (!form.delivery_deadline) issues.push({ type: 'warning', msg: 'Sem prazo de entrega' });
        const pricingContext = clientPricing?.lookup?.context;
        if (pricingContext && !pricingContext.effective) {
          const reason = pricingContext.invalidReason === 'inactive' ? 'inativa'
            : pricingContext.invalidReason === 'not_started' ? 'ainda não vigente'
            : pricingContext.invalidReason === 'expired' ? 'vencida'
            : 'indisponível';
          issues.push({
            type: 'warning',
            msg: `Tabela de preço “${pricingContext.name}” ${reason}; preços não foram aplicados`,
          });
        }

        const errors = issues.filter(i => i.type === 'error');
        const warnings = issues.filter(i => i.type === 'warning');

        // ⚠ MUDANÇA: o Salvar agora deriva de `errors`. Antes o popover dizia
        // "Erros bloqueantes" e não bloqueava — cor faltando, preço zero e grupo
        // de material passavam do submit e voltavam como erro cru do Postgres.
        const submitDisabled = errors.length > 0 || isPending;
        const disabledReason = errors[0]?.msg;
        // "O usuário já começou" — usado para decidir quando mostrar a lista de
        // pendências. Ver a nota no JSX: `submitAttempted` não serve aqui, porque
        // com o botão desabilitado o submit nunca acontece.
        const formStarted = submitAttempted || !!form.client_name || validItemsCount > 0;

        return (
          <div className="fixed bottom-0 left-0 right-0 z-30 border-t bg-background shadow-[0_-4px_12px_rgba(0,0,0,0.05)] dark:shadow-[0_-4px_12px_rgba(0,0,0,0.3)]">
            <div className="max-w-[var(--main-max,1600px)] mx-auto px-3 sm:px-6 py-2 flex flex-col items-stretch gap-2 sm:grid sm:grid-cols-[1fr_auto] sm:items-center lg:flex lg:flex-row lg:items-center lg:gap-3">
              {/* Resumo de totais — grid em mobile pra evitar squeeze, inline em lg+ (iPad retrato fica empilhado: a barra lateral deixa a coluna estreita) */}
              <div className="grid grid-cols-3 lg:flex lg:items-center lg:gap-6 lg:flex-1 lg:min-w-0">
                <div className="flex flex-col">
                  <span className="text-xs text-muted-foreground uppercase font-bold tracking-wider">Itens</span>
                  <span className="font-mono font-bold text-base sm:text-lg tracking-tight leading-none tabular-nums">{validItemsCount}</span>
                </div>
                <div className="hidden lg:block h-8 w-px bg-border" />
                <div className="flex flex-col">
                  <span className="text-xs text-muted-foreground uppercase font-bold tracking-wider">Pares</span>
                  <span className="font-mono font-bold text-base sm:text-lg tracking-tight leading-none tabular-nums">{totalPairs.toLocaleString('pt-BR')}</span>
                </div>
                <div className="hidden lg:block h-8 w-px bg-border" />
                <div className="flex flex-col">
                  <span className="text-xs text-muted-foreground uppercase font-bold tracking-wider">Valor Total</span>
                  <span className="font-mono font-bold text-base sm:text-xl text-primary tracking-tight leading-none tabular-nums">
                    {formatCurrency(totalValue + estimatedShippingCost)}
                  </span>
                  {estimatedShippingCost > 0 && (
                    <span className="text-xs text-muted-foreground font-mono mt-0.5 tabular-nums">
                      Mercadoria {formatCurrency(totalValue)} + Frete {formatCurrency(estimatedShippingCost)}
                    </span>
                  )}
                </div>
              </div>

              {/* Indicador de validação — meio */}
              <div className="flex items-center gap-2 justify-end lg:justify-start">
                {/* "Pronto" só quando REALMENTE não há pendência. Antes ele
                    aparecia no form vazio, porque `issues` só populava depois do
                    1º submit. Com pendência e o form ainda intocado, o slot fica
                    VAZIO — form novo continua limpo, mas não afirma o contrário.

                    ⚠ O gatilho é `formStarted`, NÃO `submitAttempted`. Com o
                    Salvar derivando de `errors.length`, havendo erro o botão está
                    desabilitado ⇒ o evento submit nunca dispara ⇒ `submitAttempted`
                    nunca vira true ⇒ o popover com a lista completa de pendências
                    seria inalcançável, e o usuário ficaria só com o 1º erro ao
                    lado do botão, sem como ver os outros. */}
                {issues.length === 0 ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-xs font-semibold">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Pronto
                  </span>
                ) : !formStarted ? null : (
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className={cn(
                          'h-8 gap-1.5 text-xs font-semibold',
                          errors.length > 0
                            ? 'text-destructive hover:bg-destructive/10'
                            : 'text-amber-600 hover:bg-amber-500/10'
                        )}
                      >
                        <AlertTriangle className="h-3.5 w-3.5" />
                        {errors.length > 0
                          ? `${errors.length} erro(s)`
                          : `${warnings.length} aviso(s)`}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent align="end" className="w-80 max-h-80 overflow-y-auto">
                      <div className="space-y-1">
                        {errors.length > 0 && (
                          <>
                            <p className="text-xs font-bold text-destructive uppercase tracking-wider mb-1.5">Erros bloqueantes</p>
                            {errors.map((issue, i) => (
                              <div key={`e-${i}`} className="flex items-start gap-2 text-xs text-destructive/90 py-0.5">
                                <span className="mt-0.5">•</span>
                                <span>{issue.msg}</span>
                              </div>
                            ))}
                          </>
                        )}
                        {warnings.length > 0 && (
                          <>
                            {errors.length > 0 && <div className="h-px bg-border my-2" />}
                            <p className="text-xs font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wider mb-1.5">Avisos</p>
                            {warnings.map((issue, i) => (
                              <div key={`w-${i}`} className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-300 py-0.5">
                                <span className="mt-0.5">•</span>
                                <span>{issue.msg}</span>
                              </div>
                            ))}
                          </>
                        )}
                      </div>
                    </PopoverContent>
                  </Popover>
                )}
              </div>

              {/* Botões — direita; em mobile, full-width pra toque confortável */}
              <div className="flex items-center gap-2 sm:col-span-2 lg:col-span-1">
                {/* Motivo VISÍVEL do bloqueio. O `title` continua para leitor de
                    tela, mas sozinho ele era inútil: `disabled:pointer-events-none`
                    (ui/button.tsx) impede o hover, então a tooltip nunca abria e o
                    usuário ficava com um Salvar morto e nenhuma explicação. */}
                {disabledReason && !isPending && (
                  <span className="hidden xl:inline text-xs text-muted-foreground max-w-[240px] text-right leading-tight">
                    {disabledReason}
                  </span>
                )}
                <Button type="button" variant="outline" onClick={onCancel} className="flex-1 lg:flex-none">
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  disabled={submitDisabled}
                  title={disabledReason}
                  className="flex-[2] lg:flex-none lg:min-w-[160px]"
                >
                  {isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                  {submitLabel}
                </Button>
              </div>
              {/* Em telas estreitas o motivo vai abaixo, onde há largura. */}
              {disabledReason && !isPending && (
                <span className="xl:hidden sm:col-span-2 text-xs text-muted-foreground leading-tight">
                  {disabledReason}
                </span>
              )}
            </div>
          </div>
        );
      })()}
     </form>
 
     <Dialog
       open={showBuyReadyGapDialog}
       onOpenChange={(open) => {
         setShowBuyReadyGapDialog(open);
         if (!open) setBuyReadyBlockGaps([]);
       }}
     >
       <DialogContent className="sm:max-w-lg">
         <DialogHeader>
           <DialogTitle>Cadastro Comprar pronto pendente</DialogTitle>
         </DialogHeader>
         <p className="text-sm text-muted-foreground">
           O pedido não foi salvo. Cadastre no Hub a variante comercial de cada
           tira abaixo (você escolhe qual abrir). Depois clique de novo em{' '}
           {submitLabel || 'Criar Pedido'}.
         </p>
         <ul className="max-h-72 space-y-2 overflow-y-auto">
           {buyReadyBlockGaps.map((gap) => (
             <li
               key={`${gap.itemIndex}:${gap.lineId}`}
               className="flex items-start justify-between gap-2 rounded-md border border-border/60 bg-muted/20 px-2.5 py-2"
             >
               <div className="min-w-0 space-y-0.5">
                 <p className="truncate text-sm font-medium text-foreground">
                   {gap.itemLabel}
                 </p>
                 <p className="truncate text-xs text-muted-foreground">
                   {gap.label}
                   {gap.groupName ? ` · ${gap.groupName}` : ''}
                   {gap.colorName ? ` · ${gap.colorName}` : ''}
                 </p>
               </div>
               {typedStrapCatalog?.capabilities.manage_strap_catalog ? (
                 <Button
                   type="button"
                   variant="outline"
                   size="sm"
                   className="h-8 shrink-0"
                   onClick={() => {
                     setBuyReadyCadastroTarget(gap);
                     setShowBuyReadyGapDialog(false);
                   }}
                 >
                   Cadastrar
                 </Button>
               ) : (
                 <span className="shrink-0 text-[10px] text-muted-foreground">Peça ao admin</span>
               )}
             </li>
           ))}
         </ul>
         <div className="flex justify-end">
           <Button
             type="button"
             variant="ghost"
             onClick={() => setShowBuyReadyGapDialog(false)}
           >
             Revisar pedido
           </Button>
         </div>
       </DialogContent>
     </Dialog>

     {buyReadyCadastroTarget && typedStrapCatalog && (
       <ArtisanalStrapEditor
         open
         onOpenChange={(open) => {
           if (!open) {
             setBuyReadyCadastroTarget(null);
             const remaining = collectBuyReadyGaps();
             if (remaining.length > 0) {
               setBuyReadyBlockGaps(remaining);
               setShowBuyReadyGapDialog(true);
             }
           }
         }}
         catalog={typedStrapCatalog}
         capabilities={typedStrapCatalog.capabilities}
         mode="create"
         origin="pv"
         identityBasis="finished_product_group"
         measureId={buyReadyCadastroTarget.measureId}
         baseGroupId={buyReadyCadastroTarget.identityGroupId}
         colorId={buyReadyCadastroTarget.colorId}
         finishedProductId={buyReadyCadastroTarget.finishedProductId}
         buyReadyReviewId={buyReadyCadastroTarget.reviewId}
         activateOnCreate
         onSaved={(variantId, result, savedColorId) => {
           const target = buyReadyCadastroTarget;
           setBuyReadyCadastroTarget(null);
           if (!target) return;
           const finishedProductId = result?.finished_product_id || target.finishedProductId || null;
           const colorId = savedColorId || target.colorId || null;
           setItems((prev) => prev.map((item, idx) => {
             if (idx !== target.itemIndex) return item;
             const straps = (item.strap_colors || []).map((strap) => {
               if (technicalStrapLineId(strap) !== target.lineId) return strap;
               return {
                 ...strap,
                 ...(colorId ? { color_id: colorId } : {}),
               };
             });
             const line = (item.strap_colors || []).find(
               (strap) => technicalStrapLineId(strap) === target.lineId,
             );
             const wantsHubVariant = strapLineWantsBuyReady(line);
             const nextSourcing = colorId
               ? setStrapSourcing(item.strap_sourcing || {}, target.lineId, {
                 source_mode: 'buy_ready',
                 color_id: colorId,
                 strap_variant_id: wantsHubVariant ? variantId : null,
                 finished_product_id: finishedProductId,
                 recipe_id: null,
               })
               : (item.strap_sourcing || {});
             return {
               ...item,
               strap_colors: straps,
               strap_sourcing: nextSourcing,
             };
           }));
           void queryClient.invalidateQueries({ queryKey: ['artisanal-strap-catalog'] });
           void queryClient.invalidateQueries({ queryKey: ['artisanal-strap-catalog-diagnostics'] });
           void queryClient.invalidateQueries({ queryKey: ['strap_stock_lines_preview'] });
           // Catálogo ainda stale: tira esta lacuna da lista na hora; as outras
           // continuam. No próximo Criar Pedido o catálogo já reflete o Hub.
           const remaining = buyReadyBlockGaps.filter(
             (gap) => !(gap.itemIndex === target.itemIndex && gap.lineId === target.lineId),
           );
           if (remaining.length > 0) {
             setBuyReadyBlockGaps(remaining);
             setShowBuyReadyGapDialog(true);
           } else {
             setBuyReadyBlockGaps([]);
             toast.success('Tira cadastrada. Clique de novo em salvar o pedido.');
           }
         }}
       />
     )}

     <AlertDialog open={showDuplicateDialog} onOpenChange={setShowDuplicateDialog}>
       <AlertDialogContent>
         <AlertDialogHeader>
           <AlertDialogTitle className="flex items-center gap-2 text-amber-600">
             <AlertTriangle className="h-5 w-5" />
             Itens Duplicados Detectados
           </AlertDialogTitle>
           <AlertDialogDescription asChild>
             <div className="text-sm text-muted-foreground">
             Os seguintes itens aparecem mais de uma vez no pedido (mesma configuração produtiva, inclusive cores das tiras):
             <ul className="mt-2 list-disc list-inside font-medium text-foreground">
               {duplicateList.map((item, i) => (
                 <li key={i}>{item}</li>
               ))}
             </ul>
             <p className="mt-3 font-medium">
               Recomendado: mesclar — somamos as quantidades e a grade num único item por combinação produtiva.
               Isso evita criar várias OPs pequenas pra uma mesma combinação na produção.
             </p>
             <p className="mt-2 text-xs text-muted-foreground">
               Use "Manter separado" só se as caixas precisam mesmo ir pra destinos/lotes
               diferentes que justifiquem OPs distintas.
             </p>
             </div>
           </AlertDialogDescription>
         </AlertDialogHeader>
         <AlertDialogFooter className="flex-col sm:flex-row gap-2">
           <AlertDialogCancel>Revisar itens</AlertDialogCancel>
           <Button
             variant="outline"
             onClick={() => {
               setShowDuplicateDialog(false);
               setConfirmedDuplicate(true);
               setTimeout(() => formRef.current?.requestSubmit(), 0);
             }}
           >
             Manter separado
           </Button>
           <AlertDialogAction onClick={() => {
             // Mescla: soma quantities + mescla grades por identidade produtiva
             // (ref + cor + variante + fichas + combinação de tiras — ver helper).
             // A chave TEM que ser a mesma da detecção, senão o diálogo acusa uma
             // duplicata que o merge não junta (ou junta o que não devia).
             const mergedMap = new Map<string, SaleOrderItemFormData>();
             items.forEach((item, itemIndex) => {
               if (isProductionExcludedSaleOrderItem(item)) {
                 mergedMap.set(`__production_excluded__${item.id || itemIndex}`, item);
                 return;
               }
               const key = saleOrderItemDuplicateKey(item);
               if (!item.reference_id) {
                 mergedMap.set(`__nokey__${mergedMap.size}`, item);
                 return;
               }
               const existing = mergedMap.get(key);
               if (!existing) {
                 mergedMap.set(key, { ...item, grade: { ...(item.grade || {}) } });
                 return;
               }
               // Soma quantities
               existing.quantity = (Number(existing.quantity) || 0) + (Number(item.quantity) || 0);
               // Mescla grade JSONB somando por tamanho
               const eg = (existing.grade || {}) as Record<string, number>;
               const ig = (item.grade || {}) as Record<string, number>;
               for (const [size, qty] of Object.entries(ig)) {
                 eg[size] = (Number(eg[size]) || 0) + (Number(qty) || 0);
               }
               existing.grade = eg;
               // Preserva observação concatenando (pra manter rastreabilidade do split original)
               if (item.observation && !existing.observation?.includes(item.observation)) {
                 existing.observation = [existing.observation, item.observation].filter(Boolean).join(' / ');
               }
             });
             const merged = Array.from(mergedMap.values());
             setItems(() => merged);
             setShowDuplicateDialog(false);
             setConfirmedDuplicate(true);
             toast.success(`${items.length - merged.length} item(s) mesclado(s). Total agora: ${merged.length} item(s) únicos.`);
             setTimeout(() => formRef.current?.requestSubmit(), 0);
           }}>
             Mesclar duplicatas (recomendado)
           </AlertDialogAction>
         </AlertDialogFooter>
       </AlertDialogContent>
     </AlertDialog>
     </>
  );
}
