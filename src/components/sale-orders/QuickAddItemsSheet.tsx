import { strapColorMode, type TechnicalStrapLineLike } from '@/lib/technicalStrapLines';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  Check,
  Minus,
  Package,
  Plus,
  Sparkle,
  Warning,
} from '@phosphor-icons/react';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { SignedImage } from '@/components/ui/signed-image';
import { cn } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';
import { searchMatchesAllTerms } from '@/lib/searchUtils';
import { resolveReferenceThumbnailUrl } from '@/lib/referenceImage';
import type { PriceLookup } from '@/lib/mobile/clientContext';
import { resolveSaleOrderItemPrice } from '@/lib/saleOrderPricing';
import {
  buildSaleOrderMaterialOptions,
  findActiveMaterialVariantProduct,
  type MaterialVariantColorGroup,
  type MaterialVariantColorProduct,
} from '@/lib/materialVariantColorGroup';
import {
  computeSaleOrderGradeSizes,
  fetchSheetSpecsForColors,
  fetchSoleSizeConjugations,
  fetchSoleSizeRange,
  sheetSpecsForColorsKey,
  soleSizeConjugationsKey,
  soleSizeRangeKey,
} from '@/lib/saleOrderGradeSizes';
import {
  buildGradePresets,
  gradeSequence,
  gradeSignature,
  gradeTotal,
  itemColorKey,
  normalizeGrade,
  type GradeMap,
} from '@/lib/saleOrderQuickAdd';
import {
  saleOrderItemQuantityFromGrade,
  withSaleOrderItemClientKey,
  type SaleOrderItemFormData,
} from '@/hooks/useSaleOrders';
import type { ReferenceMaterialVariant } from '@/hooks/useReferenceMaterialVariants';

export interface QuickAddReference {
  id: string;
  code: string;
  name: string;
  colors?: string | null;
  sale_price?: number | null;
  sizes?: string | null;
  shoe_category?: string | null;
  images?: unknown;
  image_url?: string | null;
  status_ficha?: string | null;
  retired_at?: string | null;
  has_straps?: boolean | null;
  strap_colors?: unknown[] | null;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  references: QuickAddReference[];
  variantsByRef: ReadonlyMap<string, readonly ReferenceMaterialVariant[]>;
  products: MaterialVariantColorProduct[];
  groups: MaterialVariantColorGroup[];
  priceLookup?: PriceLookup;
  existingItems: SaleOrderItemFormData[];
  /** Recebe as linhas prontas (mesmo formato do "Novo item"). */
  onAdd: (items: SaleOrderItemFormData[]) => void;
}

const SHEET_OPTION = '__ficha__';
const MAX_FICHAS = 99;

const formatCurrency = (value: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);

const READINESS_ORDER: Record<string, number> = { publicada: 0, validada: 1, em_revisao: 2, rascunho: 3 };

function refLabel(ref: QuickAddReference) {
  return ref.name || ref.code;
}

function ReferenceThumb({ reference, size, className }: { reference: QuickAddReference; size: number; className?: string }) {
  const url = resolveReferenceThumbnailUrl(reference, size);
  return (
    <div className={cn('overflow-hidden rounded-lg border border-border/60 bg-muted/40', className)}>
      {url ? (
        <SignedImage src={url} alt={refLabel(reference)} width={size} height={size} className="h-full w-full" />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-muted-foreground/40">
          <Package className="h-6 w-6" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}

export function QuickAddItemsSheet({
  open,
  onOpenChange,
  references,
  variantsByRef,
  products,
  groups,
  priceLookup,
  existingItems,
  onAdd,
}: Props) {
  const [refId, setRefId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>('');
  const [materialKey, setMaterialKey] = useState<string | null>(null);
  const [selectedColors, setSelectedColors] = useState<string[]>([]);
  const [colorSearch, setColorSearch] = useState('');
  const [grade, setGrade] = useState<GradeMap>({});
  const [gradeTouched, setGradeTouched] = useState(false);
  const [fichas, setFichas] = useState(1);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Sempre abre na busca, limpa.
  useEffect(() => {
    if (!open) return;
    setRefId(null);
    setSearch('');
  }, [open]);

  const selectedRef = useMemo(() => references.find((ref) => ref.id === refId), [references, refId]);

  const resetDetail = () => {
    setMaterialKey(null);
    setSelectedColors([]);
    setColorSearch('');
    setGrade({});
    setGradeTouched(false);
    setFichas(1);
  };

  const pickReference = (id: string) => {
    resetDetail();
    setRefId(id);
    bodyRef.current?.scrollTo({ top: 0 });
  };

  // ── Passo 1: referência ────────────────────────────────────────────────
  const selectable = useMemo(
    () => references.filter((ref) => !ref.retired_at),
    [references],
  );
  const categories = useMemo(() => {
    const set = new Set<string>();
    selectable.forEach((ref) => { if (ref.shoe_category) set.add(ref.shoe_category); });
    return [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [selectable]);
  const refsInOrder = useMemo(() => new Set(existingItems.map((item) => item.reference_id).filter(Boolean)), [existingItems]);
  const filteredRefs = useMemo(() => selectable
    .filter((ref) => !category || ref.shoe_category === category)
    .filter((ref) => {
      const variants = variantsByRef.get(ref.id) ?? [];
      return searchMatchesAllTerms(
        search,
        ref.code,
        ref.name,
        ref.shoe_category,
        ...variants.flatMap((variant) => [variant.material_name, variant.sku || '']),
      );
    })
    .sort((a, b) => {
      const inA = refsInOrder.has(a.id) ? 0 : 1;
      const inB = refsInOrder.has(b.id) ? 0 : 1;
      if (inA !== inB) return inA - inB;
      const byReadiness = (READINESS_ORDER[a.status_ficha || ''] ?? 4) - (READINESS_ORDER[b.status_ficha || ''] ?? 4);
      return byReadiness || refLabel(a).localeCompare(refLabel(b), 'pt-BR');
    }), [selectable, category, search, variantsByRef, refsInOrder]);

  // ── Passo 2: dados da referência (mesmas queries/keys do item) ─────────
  const { data: sheetSpecs, isLoading: specsLoading } = useQuery({
    queryKey: sheetSpecsForColorsKey(refId),
    enabled: open && !!refId,
    queryFn: () => fetchSheetSpecsForColors(refId!),
    staleTime: 60_000,
  });
  const { data: soleSizeRange, isLoading: rangeLoading } = useQuery({
    queryKey: soleSizeRangeKey(sheetSpecs?.sole_group_id, sheetSpecs?.sole_material),
    enabled: open && !!sheetSpecs?.sole_group_id,
    queryFn: () => fetchSoleSizeRange(sheetSpecs!.sole_group_id!, sheetSpecs?.sole_material),
    staleTime: 5 * 60_000,
  });
  const { data: soleConjugations = [] } = useQuery({
    queryKey: soleSizeConjugationsKey(sheetSpecs?.sole_group_id),
    enabled: open && !!sheetSpecs?.sole_group_id,
    queryFn: () => fetchSoleSizeConjugations(sheetSpecs!.sole_group_id!),
    staleTime: 5 * 60_000,
  });
  // Grades dos pedidos recentes — só leitura, para sugerir a grade padrão.
  const { data: recentGrades = [] } = useQuery({
    queryKey: ['sale_order_recent_grades'],
    enabled: open,
    queryFn: async () => {
      const { data } = await supabase
        .from('sale_order_items')
        .select('grade')
        .order('created_at', { ascending: false })
        .limit(400);
      return ((data || []) as Array<{ grade: unknown }>).map((row) => row.grade as GradeMap | null);
    },
    staleTime: 10 * 60_000,
  });

  const detailLoading = !!refId && (specsLoading || (!!sheetSpecs?.sole_group_id && rangeLoading));

  const sizes = useMemo(() => (selectedRef ? computeSaleOrderGradeSizes({
    soleSizeRange,
    soleConjugations,
    sheetSizes: selectedRef.sizes,
    shoeCategory: selectedRef.shoe_category,
    grade: {},
  }) : []), [selectedRef, soleSizeRange, soleConjugations]);

  const lastItemGrade = useMemo(() => {
    for (let i = existingItems.length - 1; i >= 0; i -= 1) {
      const g = existingItems[i]?.grade as GradeMap | undefined;
      if (existingItems[i]?.reference_id && gradeTotal(g) > 0) return g;
    }
    return null;
  }, [existingItems]);

  const presets = useMemo(
    () => (sizes.length ? buildGradePresets({ sizes, lastItemGrade, history: recentGrades }) : []),
    [sizes, lastItemGrade, recentGrades],
  );

  // Grade já vem preenchida com a sugestão (último item → mais usada).
  useEffect(() => {
    if (!refId || detailLoading || gradeTouched) return;
    if (presets[0]) setGrade(presets[0].grade);
  }, [refId, detailLoading, presets, gradeTouched]);

  const variants = useMemo(() => (refId ? variantsByRef.get(refId) ?? [] : []), [variantsByRef, refId]);
  const materialOptions = useMemo(() => buildSaleOrderMaterialOptions({
    sheet: sheetSpecs,
    variants,
    products,
    groups,
  }), [sheetSpecs, variants, products, groups]);

  const options = materialOptions.options;
  useEffect(() => {
    if (!refId || detailLoading) return;
    if (materialKey === null && options.length === 1) {
      setMaterialKey(options[0].variantId ?? SHEET_OPTION);
    }
  }, [refId, detailLoading, options, materialKey]);

  const selectedOption = options.find((option) => (option.variantId ?? SHEET_OPTION) === materialKey);
  const hasStraps = !!selectedRef?.has_straps
    || (Array.isArray(selectedRef?.strap_colors) && selectedRef!.strap_colors!.length > 0);

  // Tiras que pedem cor no pedido (política "Cor escolhida no pedido" da ficha).
  const strapsAskingColor = useMemo(() => {
    const lines = (Array.isArray(selectedRef?.strap_colors) ? selectedRef!.strap_colors! : []) as Array<TechnicalStrapLineLike & { label?: string | null; group_name?: string | null }>;
    return lines
      .filter((line) => strapColorMode(line) === 'select_on_order')
      .map((line) => `${String(line.label || 'Tira').trim()}${line.group_name ? ` (${String(line.group_name).trim()})` : ''}`);
  }, [selectedRef]);
  const followingMainCount = (Array.isArray(selectedRef?.strap_colors) ? selectedRef!.strap_colors!.length : 0) - strapsAskingColor.length;

  // Cor travada na variação (sem tiras + produto de cabedal na variante) —
  // mesma regra do item: a cor vem da variação e não se escolhe.
  const lockedColor = useMemo(() => {
    const variant = selectedOption?.variant;
    if (!variant || hasStraps || !variant.upper_material_product_id) return '';
    const product = findActiveMaterialVariantProduct(products, variant.upper_material_product_id);
    return (product?.color || '').trim().toUpperCase();
  }, [selectedOption, hasStraps, products]);

  const needsMaterial = options.length > 1;
  const colorList = useMemo(() => {
    if (lockedColor) return [lockedColor];
    if (options.length === 0) {
      // Ficha antiga sem identidade de material: lista comercial da própria ficha.
      return (selectedRef?.colors || '')
        .split(',')
        .map((color) => color.trim().toUpperCase())
        .filter(Boolean)
        .filter((color, index, all) => all.indexOf(color) === index)
        .sort((a, b) => a.localeCompare(b, 'pt-BR'));
    }
    return selectedOption?.colors ?? [];
  }, [lockedColor, options.length, selectedOption, selectedRef?.colors]);

  useEffect(() => {
    if (lockedColor) setSelectedColors([lockedColor]);
  }, [lockedColor]);

  const currentVariantId = selectedOption?.variantId ?? null;
  const existingKeys = useMemo(() => new Set(
    existingItems
      .filter((item) => item.reference_id && item.color)
      .map((item) => itemColorKey(item.reference_id, item.material_variant_id, item.color)),
  ), [existingItems]);
  const alreadyInOrder = (color: string) => !!refId && existingKeys.has(itemColorKey(refId, currentVariantId, color));

  const visibleColors = useMemo(() => {
    const term = colorSearch.trim();
    return term ? colorList.filter((color) => searchMatchesAllTerms(term, color)) : colorList;
  }, [colorList, colorSearch]);

  const toggleColor = (color: string) => {
    if (lockedColor) return;
    setSelectedColors((prev) => (prev.includes(color) ? prev.filter((c) => c !== color) : [...prev, color]));
  };

  const pairsPerColor = gradeTotal(grade) * Math.max(1, fichas);
  const lines = useMemo(() => {
    const colors = colorList.length === 0 ? [''] : selectedColors;
    return colors.map((color) => {
      const price = resolveSaleOrderItemPrice({
        lookup: priceLookup,
        referenceId: refId || undefined,
        color,
        quantity: pairsPerColor,
        variantPrice: selectedOption?.variant?.unit_price_override,
        sheetPrice: selectedRef?.sale_price ?? undefined,
      }).price;
      return { color, price, value: price * pairsPerColor, duplicate: !!color && alreadyInOrder(color) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colorList.length, selectedColors, priceLookup, refId, pairsPerColor, selectedOption, selectedRef?.sale_price, existingKeys, currentVariantId]);

  const totalPairs = pairsPerColor * lines.length;
  const totalValue = lines.reduce((sum, line) => sum + line.value, 0);
  const missingPrice = lines.some((line) => line.price <= 0);

  const blockReason = !selectedRef
    ? 'Escolha a referência'
    : detailLoading
      ? 'Carregando a referência…'
      : needsMaterial && !selectedOption
        ? 'Escolha o material'
        : colorList.length > 0 && selectedColors.length === 0
          ? 'Escolha pelo menos uma cor'
          : gradeTotal(grade) === 0
            ? 'Preencha a grade'
            : null;

  const setGradeValue = (size: string, raw: string) => {
    const value = Math.max(0, Math.min(999, Math.floor(Number(raw.replace(/\D/g, '')) || 0)));
    setGradeTouched(true);
    setGrade((prev) => ({ ...prev, [size]: value }));
  };

  const applyPreset = (presetGrade: GradeMap) => {
    setGradeTouched(true);
    setGrade(normalizeGrade(presetGrade));
  };

  const build = (): SaleOrderItemFormData[] => {
    const cleanGrade = normalizeGrade(grade);
    const safeFichas = Math.max(1, fichas);
    return lines.map((line) => withSaleOrderItemClientKey({
      reference_id: selectedRef!.id,
      color: line.color,
      grade: cleanGrade,
      unit_price: 0,
      fichas: safeFichas,
      quantity: saleOrderItemQuantityFromGrade(cleanGrade, safeFichas),
      material_variant_id: currentVariantId,
    } as SaleOrderItemFormData));
  };

  const submit = (another: boolean) => {
    if (blockReason) return;
    onAdd(build());
    if (another) {
      setRefId(null);
      setSearch('');
      resetDetail();
      bodyRef.current?.scrollTo({ top: 0 });
    } else {
      onOpenChange(false);
    }
  };

  const activeGradeSignature = gradeSignature(grade);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 p-0 sm:max-w-[640px] lg:max-w-[720px]"
        data-testid="quick-add-items-sheet"
      >
        {/* Cabeçalho fixo */}
        <div className="border-b border-border/60 bg-background px-4 pb-3 pt-4 pr-14 sm:px-6">
          <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
            <span className={cn('inline-flex items-center gap-1', !selectedRef && 'text-primary')}>
              <span className={cn('flex h-4 w-4 items-center justify-center rounded-full border text-[10px]', !selectedRef ? 'border-primary bg-primary text-primary-foreground' : 'border-border')}>1</span>
              Referência
            </span>
            <span className="h-px w-4 bg-border" />
            <span className={cn('inline-flex items-center gap-1', selectedRef && 'text-primary')}>
              <span className={cn('flex h-4 w-4 items-center justify-center rounded-full border text-[10px]', selectedRef ? 'border-primary bg-primary text-primary-foreground' : 'border-border')}>2</span>
              Cores e grade
            </span>
          </div>
          <SheetTitle className="mt-1 font-display text-xl uppercase tracking-tight">
            {selectedRef ? refLabel(selectedRef) : 'Adicionar referência'}
          </SheetTitle>
          <SheetDescription className="text-xs">
            {selectedRef
              ? 'Marque as cores: cada cor vira um item com a mesma grade.'
              : 'Busque pelo código, nome, material ou SKU.'}
          </SheetDescription>
        </div>

        <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {!selectedRef ? (
            <div className="space-y-3 px-4 py-4 sm:px-6">
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder="Ex.: NL02, Infantil, Napa Soft"
                resultCount={filteredRefs.length}
                totalCount={selectable.length}
                inputClassName="h-11 text-base sm:text-sm"
                enterKeyHint="search"
                autoFocus
                hideHint
              />
              {categories.length > 1 && (
                <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="group" aria-label="Filtrar por categoria">
                  {['', ...categories].map((cat) => (
                    <button
                      key={cat || 'todas'}
                      type="button"
                      onClick={() => setCategory(cat)}
                      aria-pressed={category === cat}
                      className={cn(
                        'h-9 shrink-0 rounded-full border px-3.5 text-xs font-semibold transition-colors',
                        category === cat
                          ? 'border-foreground bg-foreground text-background'
                          : 'border-border bg-card text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {cat || 'Todas'}
                    </button>
                  ))}
                </div>
              )}
              {filteredRefs.length === 0 ? (
                <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed py-10 text-center">
                  <p className="text-sm text-muted-foreground">Nenhuma referência para “{search}”.</p>
                  <Button type="button" variant="outline" size="sm" onClick={() => { setSearch(''); setCategory(''); }}>
                    Limpar busca
                  </Button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
                  {filteredRefs.slice(0, 60).map((ref) => {
                    const price = Number(ref.sale_price) || 0;
                    const variantCount = (variantsByRef.get(ref.id) ?? []).length;
                    return (
                      <button
                        key={ref.id}
                        type="button"
                        onClick={() => pickReference(ref.id)}
                        data-ref-card={ref.name || ref.code}
                        className="group flex flex-col overflow-hidden rounded-xl border border-border/70 bg-card text-left shadow-sm transition-all hover:-translate-y-0.5 hover:border-foreground/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        <div className="relative aspect-square w-full bg-muted/40">
                          <ReferenceThumb reference={ref} size={240} className="h-full w-full rounded-none border-0" />
                          {refsInOrder.has(ref.id) && (
                            <span className="absolute left-1.5 top-1.5 rounded-full bg-foreground px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-background">
                              No pedido
                            </span>
                          )}
                          {ref.status_ficha && ref.status_ficha !== 'publicada' && (
                            <span className="absolute right-1.5 top-1.5 rounded-full bg-amber-500/90 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-background">
                              {ref.status_ficha.replace('_', ' ')}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-1 flex-col gap-0.5 px-2.5 py-2">
                          <span className="truncate font-display text-base uppercase leading-tight tracking-tight">{refLabel(ref)}</span>
                          <span className="truncate text-[11px] text-muted-foreground">
                            {[ref.shoe_category, variantCount > 0 ? `${variantCount} ${variantCount === 1 ? 'variante' : 'variantes'}` : ''].filter(Boolean).join(' · ')}
                          </span>
                          <span className={cn('mt-auto pt-1 font-mono text-xs font-semibold tabular-nums', price > 0 ? 'text-foreground' : 'text-amber-700 dark:text-amber-300')}>
                            {price > 0 ? formatCurrency(price) : 'Sem preço-base'}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
              {filteredRefs.length > 60 && (
                <p className="text-center text-xs text-muted-foreground">Mostrando 60 de {filteredRefs.length}. Refine a busca.</p>
              )}
            </div>
          ) : (
            <div className="space-y-5 px-4 py-4 sm:px-6">
              {/* Referência escolhida */}
              <div className="flex items-center gap-3 rounded-xl border border-border/70 bg-card p-2.5">
                <ReferenceThumb reference={selectedRef} size={128} className="h-16 w-16 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-display text-lg uppercase leading-tight">{refLabel(selectedRef)}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {[selectedRef.shoe_category, selectedRef.code && selectedRef.code !== selectedRef.name ? selectedRef.code : '', sizes.length ? `${sizes[0]} a ${sizes[sizes.length - 1]}` : '']
                      .filter(Boolean).join(' · ')}
                  </p>
                </div>
                <Button type="button" variant="outline" size="sm" className="h-9 shrink-0 gap-1" onClick={() => { setRefId(null); resetDetail(); }}>
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Trocar
                </Button>
              </div>

              {detailLoading ? (
                <div className="space-y-3" aria-busy="true">
                  <div className="h-5 w-24 animate-pulse rounded bg-muted" />
                  <div className="flex flex-wrap gap-2">
                    {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-10 w-24 animate-pulse rounded-full bg-muted" />)}
                  </div>
                </div>
              ) : (
                <>
                  {/* Material */}
                  {needsMaterial && (
                    <section aria-labelledby="qa-material" className="space-y-2">
                      <h3 id="qa-material" className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                        Material <span className="text-destructive">*</span>
                      </h3>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {options.map((option) => {
                          const key = option.variantId ?? SHEET_OPTION;
                          const active = key === materialKey;
                          return (
                            <button
                              key={key}
                              type="button"
                              aria-pressed={active}
                              onClick={() => { setMaterialKey(key); setSelectedColors([]); setColorSearch(''); }}
                              className={cn(
                                'flex min-h-[48px] items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors',
                                active ? 'border-foreground bg-foreground text-background' : 'border-border bg-card hover:border-foreground/40',
                              )}
                            >
                              <span className="min-w-0">
                                <span className="block truncate text-sm font-semibold">{option.label || 'Material'}</span>
                                <span className={cn('block text-[11px]', active ? 'text-background/70' : 'text-muted-foreground')}>
                                  {[option.variant ? option.variant.sku || 'variante' : 'da ficha', `${option.colors.length} cores`].join(' · ')}
                                </span>
                              </span>
                              {active && <Check className="h-4 w-4 shrink-0" weight="bold" aria-hidden="true" />}
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Cores */}
                  <section aria-labelledby="qa-cores" className="space-y-2">
                    <div className="flex items-end justify-between gap-2">
                      <h3 id="qa-cores" className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                        Cores {colorList.length > 0 && <span className="text-destructive">*</span>}
                        {selectedColors.length > 0 && (
                          <span className="ml-2 rounded-full bg-primary px-2 py-0.5 text-[10px] text-primary-foreground">
                            {selectedColors.length} marcada{selectedColors.length > 1 ? 's' : ''}
                          </span>
                        )}
                      </h3>
                      {!lockedColor && colorList.length > 1 && (
                        <button
                          type="button"
                          className="text-xs font-semibold text-primary hover:underline"
                          onClick={() => setSelectedColors(selectedColors.length === colorList.length ? [] : [...colorList])}
                        >
                          {selectedColors.length === colorList.length ? 'Desmarcar todas' : 'Marcar todas'}
                        </button>
                      )}
                    </div>
                    {needsMaterial && !selectedOption ? (
                      <p className="rounded-xl border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
                        Escolha o material para ver as cores.
                      </p>
                    ) : colorList.length === 0 ? (
                      <p className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-200">
                        <Warning className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        Nenhuma cor cadastrada no estoque para este material. O item entra sem cor e você escolhe ou cadastra a cor nele.
                      </p>
                    ) : (
                      <>
                        {colorList.length > 12 && (
                          <SearchInput
                            value={colorSearch}
                            onChange={setColorSearch}
                            placeholder="Buscar cor…"
                            resultCount={visibleColors.length}
                            totalCount={colorList.length}
                            inputClassName="h-10 text-base sm:text-sm"
                            hideHint
                          />
                        )}
                        <div className="flex max-h-[260px] flex-wrap gap-2 overflow-y-auto pr-1" role="group" aria-label="Cores">
                          {visibleColors.map((color) => {
                            const active = selectedColors.includes(color);
                            const dup = alreadyInOrder(color);
                            return (
                              <button
                                key={color}
                                type="button"
                                aria-pressed={active}
                                disabled={!!lockedColor}
                                onClick={() => toggleColor(color)}
                                className={cn(
                                  'inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold uppercase tracking-wide transition-colors disabled:cursor-default',
                                  active
                                    ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                                    : 'border-border bg-card text-foreground hover:border-foreground/50',
                                )}
                              >
                                {active && <Check className="h-3.5 w-3.5" weight="bold" aria-hidden="true" />}
                                {color}
                                {dup && (
                                  <span className={cn('rounded-full px-1.5 py-px text-[9px] font-bold normal-case tracking-normal', active ? 'bg-primary-foreground/20' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300')}>
                                    já no pedido
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                        {lockedColor && (
                          <p className="text-[11px] text-muted-foreground">Sem tiras, a cor segue a variação do material — vai assim para o PV, a NF-e e a etiqueta.</p>
                        )}
                      </>
                    )}
                    {hasStraps && (
                      strapsAskingColor.length > 0 ? (
                        <p className="rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-[11px] text-foreground" data-testid="qa-strap-color-note">
                          <strong>Cor escolhida no pedido:</strong> {strapsAskingColor.join(', ')}. Depois de adicionar, escolha a cor de cada uma no item
                          {followingMainCount > 0 ? <>; as outras {followingMainCount} seguem a cor principal.</> : '.'}
                        </p>
                      ) : (
                        <p className="text-[11px] text-muted-foreground">Esta referência tem tiras: todas seguem a cor principal.</p>
                      )
                    )}
                  </section>

                  {/* Grade */}
                  <section aria-labelledby="qa-grade" className="space-y-2.5">
                    <div className="flex items-end justify-between gap-2">
                      <h3 id="qa-grade" className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                        Grade por ficha <span className="text-destructive">*</span>
                      </h3>
                      <span className="font-mono text-xs font-semibold tabular-nums">{gradeTotal(grade)} pares</span>
                    </div>
                    {presets.length > 0 && (
                      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Grades sugeridas">
                        {presets.map((preset) => {
                          const active = gradeSignature(preset.grade) === activeGradeSignature;
                          return (
                            <button
                              key={preset.key}
                              type="button"
                              aria-pressed={active}
                              onClick={() => applyPreset(preset.grade)}
                              className={cn(
                                'flex shrink-0 flex-col items-start rounded-xl border px-3 py-1.5 text-left transition-colors',
                                active ? 'border-foreground bg-foreground text-background' : 'border-border bg-card hover:border-foreground/40',
                              )}
                            >
                              <span className="flex items-center gap-1 text-xs font-semibold">
                                {preset.source === 'history' && preset.label === 'Mais usada' && <Sparkle className="h-3 w-3" weight="fill" aria-hidden="true" />}
                                {preset.label} · {preset.total} pares
                              </span>
                              <span className={cn('font-mono text-[11px] tabular-nums', active ? 'text-background/70' : 'text-muted-foreground')}>
                                {gradeSequence(preset.grade, sizes)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div
                      className="grid gap-1.5"
                      style={{ gridTemplateColumns: `repeat(${Math.min(sizes.length || 7, 7)}, minmax(0, 1fr))` }}
                    >
                      {sizes.map((size) => (
                        <label key={size} className="flex flex-col items-center gap-1">
                          <span className="font-mono text-[11px] font-semibold text-muted-foreground">{size}</span>
                          <input
                            inputMode="numeric"
                            pattern="[0-9]*"
                            aria-label={`Pares no número ${size}`}
                            value={grade[size] ? String(grade[size]) : ''}
                            placeholder="–"
                            onChange={(event) => setGradeValue(size, event.target.value)}
                            onFocus={(event) => event.currentTarget.select()}
                            className={cn(
                              'h-11 w-full rounded-lg border bg-background text-center font-mono text-base font-semibold tabular-nums focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30',
                              grade[size] ? 'border-foreground/40' : 'border-border text-muted-foreground',
                            )}
                          />
                        </label>
                      ))}
                    </div>
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/30 px-3 py-2">
                      <div>
                        <p className="text-xs font-semibold">Fichas</p>
                        <p className="text-[11px] text-muted-foreground">Quantas vezes a grade se repete</p>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button type="button" variant="outline" size="icon" className="h-10 w-10" aria-label="Menos uma ficha" onClick={() => setFichas((f) => Math.max(1, f - 1))} disabled={fichas <= 1}>
                          <Minus className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <input
                          inputMode="numeric"
                          aria-label="Fichas"
                          value={String(fichas)}
                          onChange={(event) => setFichas(Math.max(1, Math.min(MAX_FICHAS, Number(event.target.value.replace(/\D/g, '')) || 1)))}
                          onFocus={(event) => event.currentTarget.select()}
                          className="h-10 w-14 rounded-lg border bg-background text-center font-mono text-base font-semibold tabular-nums focus:border-primary focus:outline-none"
                        />
                        <Button type="button" variant="outline" size="icon" className="h-10 w-10" aria-label="Mais uma ficha" onClick={() => setFichas((f) => Math.min(MAX_FICHAS, f + 1))}>
                          <Plus className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  </section>

                  {/* Revisão */}
                  {lines.length > 0 && gradeTotal(grade) > 0 && (
                    <section aria-labelledby="qa-revisao" className="space-y-1.5">
                      <h3 id="qa-revisao" className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Vai entrar no pedido</h3>
                      <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 bg-card">
                        {lines.map((line) => (
                          <li key={line.color || 'sem-cor'} className="flex items-center gap-2 px-3 py-2 text-sm">
                            <span className="min-w-0 flex-1 truncate font-semibold uppercase">
                              {line.color || 'Sem cor (escolher no item)'}
                              {line.duplicate && <span className="ml-1.5 text-[10px] font-bold normal-case text-amber-700 dark:text-amber-300">duplicado</span>}
                            </span>
                            <span className="font-mono text-xs tabular-nums text-muted-foreground">{pairsPerColor} pares</span>
                            <span className={cn('w-24 text-right font-mono text-xs font-semibold tabular-nums', line.price > 0 ? '' : 'text-amber-700 dark:text-amber-300')}>
                              {line.price > 0 ? formatCurrency(line.value) : 'sem preço'}
                            </span>
                          </li>
                        ))}
                      </ul>
                      {missingPrice && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-300">Sem preço na tabela do cliente nem na ficha: informe o preço no item.</p>
                      )}
                    </section>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Rodapé fixo com o total */}
        {selectedRef && (
          <div className="border-t-2 border-foreground bg-background px-4 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] pt-3 sm:px-6">
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                {lines.length} {lines.length === 1 ? 'item' : 'itens'} · <span className="font-mono font-semibold tabular-nums text-foreground">{totalPairs.toLocaleString('pt-BR')} pares</span>
              </span>
              <span className="font-mono text-lg font-bold tabular-nums text-primary">{formatCurrency(totalValue)}</span>
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-12 flex-1 text-sm sm:flex-none sm:px-4"
                disabled={!!blockReason}
                onClick={() => submit(true)}
              >
                Adicionar e outra ref.
              </Button>
              <Button
                type="button"
                className="h-12 flex-[1.4] text-sm font-bold"
                disabled={!!blockReason}
                onClick={() => submit(false)}
                data-testid="quick-add-confirm"
              >
                {blockReason ?? `Adicionar ${lines.length} ${lines.length === 1 ? 'item' : 'itens'}`}
              </Button>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

export default QuickAddItemsSheet;
