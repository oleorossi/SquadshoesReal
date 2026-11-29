import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle,
  CircleNotch as Loader2,
  Copy,
  Palette,
  Ruler,
  WarningCircle,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NumberInput } from '@/components/ui/number-input';
import { CurrencyInput } from '@/components/ui/currency-input';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { RequiredMark } from '@/components/ui/required-mark';
import { useColors } from '@/hooks/useColors';
import type { ProductGroup } from '@/hooks/useGroups';
import type { Product } from '@/types/inventory';
import { supabase } from '@/integrations/supabase/client';
import {
  createQuickGroupVariant,
  formatQuickVariantColor,
  normalizeQuickVariantColor,
  type QuickGroupVariantInput,
  type QuickGroupVariantResult,
} from '@/lib/quickGroupVariant';
import {
  buildFamilySku,
  isSkuAvailable,
  normalizeColorHex,
  normalizeSku,
  suggestFamilyColorCode,
} from '@/lib/familyColor';

interface Props {
  group: ProductGroup;
  template: Product | null;
  products: Product[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (result: QuickGroupVariantResult) => void | Promise<void>;
  initialColor?: string;
  /** No PV, a nova cor é cadastro sem entrada de estoque. */
  fixedQuantity?: number;
  contextNote?: ReactNode;
  /** O cadastro contextual valida a ficha no servidor; o cadastro geral mantém sua RPC. */
  createVariant?: (input: QuickGroupVariantInput) => Promise<QuickGroupVariantResult>;
}

const money = (value: number) => new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
}).format(value || 0);

function dimensionsSummary(group: ProductGroup, template: Product): { label: string; source: string } {
  const usesGroupGeometry = Number(group.dimensions_width) > 0;
  const length = usesGroupGeometry
    ? Number(group.dimensions_length) || 0
    : Number(template.dimensions_length) || 0;
  const width = usesGroupGeometry
    ? Number(group.dimensions_width) || 0
    : Number(template.dimensions_width) || 0;
  const thickness = usesGroupGeometry
    ? Number(group.dimensions_thickness) || 0
    : Number(template.dimensions_thickness) || 0;
  const unit = usesGroupGeometry
    ? group.dimensions_unit || 'mm'
    : template.dimensions_unit || 'mm';
  const parts = [length, width, thickness].filter(value => value > 0);
  return {
    label: parts.length > 0
      ? `${parts.map(value => value.toLocaleString('pt-BR')).join(' × ')} ${unit}`
      : 'Não informadas',
    source: usesGroupGeometry ? 'grupo de material' : 'item-modelo',
  };
}

export default function QuickColorVariantDialog({
  group,
  template,
  products,
  open,
  onOpenChange,
  onCreated,
  initialColor = '',
  fixedQuantity,
  contextNote,
  createVariant = createQuickGroupVariant,
}: Props) {
  const queryClient = useQueryClient();
  const { data: catalogColors = [] } = useColors();
  const [color, setColor] = useState('');
  const [quantity, setQuantity] = useState(0);
  const [unitPrice, setUnitPrice] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  // Identidade da cor: código sugerido, SKU editável (ex.: código do
  // fornecedor), código do fornecedor para reposição e amostra.
  const [colorCode, setColorCode] = useState('');
  const [sku, setSku] = useState('');
  const [skuTouched, setSkuTouched] = useState(false);
  const [supplierCode, setSupplierCode] = useState('');
  const [colorHex, setColorHex] = useState('');
  const [skuStatus, setSkuStatus] = useState<'idle' | 'checking' | 'ok' | 'taken'>('idle');
  const [customize, setCustomize] = useState(false);
  const inheritsFamily = group.inherit_specs === true;
  const usesFamilyIdentity = createVariant === createQuickGroupVariant;
  const requestIdRef = useRef<string | null>(null);
  const initializedSessionRef = useRef<string | null>(null);
  const createdResultRef = useRef<QuickGroupVariantResult | null>(null);
  const [createdResult, setCreatedResult] = useState<QuickGroupVariantResult | null>(null);

  const {
    data: templateSheet,
    isLoading: sheetLoading,
    isError: sheetError,
    refetch: refetchTemplateSheet,
  } = useQuery({
    queryKey: ['quick_variant_template_sheet', template?.id],
    enabled: open && !!template?.id,
    queryFn: async () => {
      if (!template?.id) return null;
      const { data, error } = await supabase
        .from('component_sheets')
        .select('id, dimensions_length, dimensions_width, dimensions_thickness, dimensions_unit, yield_per_size, yield_per_sole, default_sole_group_id, notes')
        .eq('product_id', template.id)
        .maybeSingle();
      if (error) throw error;
      return data as {
        id: string;
        yield_per_size: Record<string, unknown> | null;
        yield_per_sole: Record<string, unknown> | null;
        default_sole_group_id: string | null;
        notes: string | null;
      } | null;
    },
    staleTime: 60_000,
  });

  const { data: suggestion } = useQuery({
    queryKey: ['family_color_code_suggestion', group.id],
    enabled: open && usesFamilyIdentity,
    queryFn: () => suggestFamilyColorCode(group.id),
    staleTime: 0,
  });

  useEffect(() => {
    if (!open) {
      initializedSessionRef.current = null;
      return;
    }
    const sessionKey = `${group.id}:${template?.id || ''}`;
    // Uma nova sugestão externa não apaga a operação já iniciada nem o recibo
    // necessário para retomar a seleção sem cadastrar o mesmo produto outra vez.
    if (initializedSessionRef.current === sessionKey) return;
    initializedSessionRef.current = sessionKey;
    setColor(initialColor);
    setQuantity(fixedQuantity ?? 0);
    // O usuário redigita o custo e confirma que bate com o modelo. Isso evita
    // aceitar um preço herdado sem que ele tenha sido conferido.
    setUnitPrice(0);
    setConfirmed(false);
    setFormError('');
    setColorCode('');
    setSku('');
    setSkuTouched(false);
    setSupplierCode('');
    setColorHex('');
    setSkuStatus('idle');
    setCustomize(false);
    requestIdRef.current = null;
    createdResultRef.current = null;
    setCreatedResult(null);
  }, [open, group.id, template?.id, initialColor, fixedQuantity]);

  const existingColors = useMemo(
    () => new Set(products.map(product => normalizeQuickVariantColor(product.color || '')).filter(Boolean)),
    [products],
  );
  const normalizedColor = normalizeQuickVariantColor(color);
  const formattedColor = formatQuickVariantColor(color);
  const duplicateColor = Boolean(normalizedColor && existingColors.has(normalizedColor));
  const standardPrice = Number(template?.unit_price) || 0;
  const samePrice = Boolean(template)
    && Math.abs(Number(unitPrice) - standardPrice) < 0.0000005;
  const effectiveQuantity = fixedQuantity ?? quantity;

  // Família com herança: o preço vem da família e já fica conferido; só muda
  // se o usuário abrir "Personalizar".
  useEffect(() => {
    if (!open || !inheritsFamily || customize || !template) return;
    setUnitPrice(standardPrice);
    setConfirmed(true);
  }, [open, inheritsFamily, customize, template, standardPrice]);

  useEffect(() => {
    if (!suggestion) return;
    setColorCode(current => current || suggestion.color_code);
    if (!skuTouched) setSku(buildFamilySku(suggestion.prefix, colorCode || suggestion.color_code));
  }, [suggestion, colorCode, skuTouched]);

  useEffect(() => {
    if (!open || !usesFamilyIdentity) return;
    const value = normalizeSku(sku);
    if (!value) { setSkuStatus('idle'); return; }
    let cancelled = false;
    setSkuStatus('checking');
    const timer = setTimeout(() => {
      isSkuAvailable(value)
        .then(ok => { if (!cancelled) setSkuStatus(ok ? 'ok' : 'taken'); })
        .catch(() => { if (!cancelled) setSkuStatus('idle'); });
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [open, sku, usesFamilyIdentity]);

  const hexValue = normalizeColorHex(colorHex);
  const invalidHex = Boolean(colorHex.trim()) && !hexValue;
  const validNumbers = Number.isFinite(effectiveQuantity) && effectiveQuantity >= 0
    && Number.isFinite(unitPrice) && unitPrice >= 0;
  const canSubmit = Boolean(
    !submitting && (createdResult || (template
      && !sheetLoading
      && !sheetError
      && normalizedColor
      && !duplicateColor
      && validNumbers
      && samePrice
      && confirmed
      && skuStatus !== 'taken'
      && skuStatus !== 'checking'
      && !invalidHex
    )),
  );

  const handlePriceChange = (value: number) => {
    setUnitPrice(value);
    setConfirmed(false);
    setFormError('');
    requestIdRef.current = null;
  };
  const handleColorChange = (value: string) => {
    setColor(value);
    setConfirmed(false);
    setFormError('');
    requestIdRef.current = null;
  };

  const handleSubmit = async () => {
    if (!template || !canSubmit) return;
    setSubmitting(true);
    setFormError('');
    try {
      let result = createdResultRef.current;
      if (!result) {
        const requestId = requestIdRef.current || globalThis.crypto?.randomUUID?.();
        if (!requestId) throw new Error('O navegador não oferece uma identificação segura para esta operação.');
        requestIdRef.current = requestId;
        const input = {
          groupId: group.id,
          templateProductId: template.id,
          color: formattedColor,
          quantity: effectiveQuantity,
          unitPrice,
          requestId,
        };
        result = await createVariant(usesFamilyIdentity
          ? {
            ...input,
            family: {
              sku: normalizeSku(sku) || null,
              colorCode: colorCode || null,
              supplierColorCode: supplierCode || null,
              colorHex: hexValue,
            },
          }
          : input);
        // O produto já existe. Qualquer falha posterior repete só a atualização,
        // nunca o cadastro (nem mesmo se o catálogo já mostrar cor duplicada).
        createdResultRef.current = result;
        setCreatedResult(result);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['products'] }),
          queryClient.invalidateQueries({ queryKey: ['component_sheets'] }),
          queryClient.invalidateQueries({ queryKey: ['component_sheets_by_product', group.id] }),
          queryClient.invalidateQueries({ queryKey: ['quick_variant_group_sheets', group.id] }),
          queryClient.invalidateQueries({ queryKey: ['group_stock_rollups'] }),
        ]);
      }
      await onCreated?.(result);
      toast.success(`Variação ${result.color} criada`, {
        description: `Saldo inicial: ${effectiveQuantity.toLocaleString('pt-BR')} ${template.unit || ''} · ${money(unitPrice)} por ${template.unit || 'unidade'}.`,
      });
      onOpenChange(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível criar a variação.';
      const created = !!createdResultRef.current;
      const description = created
        ? `A cor já foi criada. ${message} Use “Recarregar e continuar”; não é necessário criar novamente.`
        : message;
      setFormError(description);
      toast.error(created ? 'Cor criada; atualização pendente' : 'Variação não criada', { description });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!submitting) onOpenChange(next); }}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Palette className="h-5 w-5 text-primary" />
            {usesFamilyIdentity ? 'Nova cor' : 'Nova variação'} · {group.name}
          </DialogTitle>
          <DialogDescription>
            {fixedQuantity == null
              ? 'Informe somente a nova cor, o saldo inicial e o mesmo valor unitário do item-modelo.'
              : fixedQuantity === 0
                ? 'Informe a nova cor e confirme o valor do item-modelo. Este cadastro não registra entrada de estoque.'
                : 'Informe a nova cor e confirme o valor do item-modelo. A quantidade inicial foi definida pelo cadastro de origem.'}
          </DialogDescription>
        </DialogHeader>

        {contextNote}

        {!template ? (
          <div className="border border-warning/30 bg-warning/10 p-3 text-sm text-warning">
            Escolha o ícone “Usar como modelo” em uma das linhas do grupo.
          </div>
        ) : (
          <fieldset disabled={submitting || !!createdResult} className="space-y-4">
            <div className="border-l-2 border-primary bg-primary/5 px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-mono text-[9px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Item-modelo</p>
                  <p className="truncate text-sm font-semibold">{template.name}</p>
                  <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">{template.sku || 'Sem SKU'} · {template.color || 'Sem cor'}</p>
                </div>
                <Badge variant="outline" className="font-mono text-xs">{template.unit || '—'}</Badge>
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="border border-foreground/15 bg-muted/20 px-3 py-2">
                <p className="flex items-center gap-1.5 font-mono text-[9px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  <Ruler className="h-3.5 w-3.5" /> Dimensões herdadas
                </p>
                <p className="mt-1 text-sm font-semibold">{dimensionsSummary(group, template).label}</p>
                <p className="mt-0.5 text-[10px] text-muted-foreground">Fonte: {dimensionsSummary(group, template).source}</p>
              </div>
              <div className="border border-foreground/15 bg-muted/20 px-3 py-2">
                <p className="flex items-center gap-1.5 font-mono text-[9px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  <Copy className="h-3.5 w-3.5" /> Padrões herdados
                </p>
                <p className="mt-1 text-sm font-semibold">
                  {sheetLoading
                    ? 'Verificando ficha…'
                    : sheetError
                      ? 'Falha ao verificar a ficha'
                      : templateSheet ? 'Ficha técnica do modelo' : 'Metadados do modelo'}
                </p>
                <p className="mt-0.5 text-[10px] text-muted-foreground">
                  {sheetError
                    ? 'A criação fica bloqueada até confirmar os padrões do modelo.'
                    : templateSheet
                      ? 'Rendimentos, notas e solado padrão serão copiados.'
                      : 'O modelo não possui ficha de componente; nenhuma regra será inventada.'}
                </p>
                {sheetError && (
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="mt-1 h-auto p-0 text-[10px]"
                    onClick={() => refetchTemplateSheet()}
                  >
                    Tentar novamente
                  </Button>
                )}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Label htmlFor="quick-variant-color" className="text-xs">Nome da nova cor <RequiredMark /></Label>
                <Input
                  id="quick-variant-color"
                  list="quick-variant-color-catalog"
                  autoFocus
                  value={color}
                  onChange={event => handleColorChange(event.target.value)}
                  onBlur={() => setColor(formattedColor)}
                  className="mt-1 h-10 uppercase"
                  placeholder="Ex.: AZUL MARINHO"
                  aria-invalid={duplicateColor}
                />
                <datalist id="quick-variant-color-catalog">
                  {catalogColors.map(item => <option key={item.id} value={item.nome} />)}
                </datalist>
                {duplicateColor && !createdResult && <p className="mt-1 text-xs text-destructive">Esta cor já existe no grupo.</p>}
              </div>

              {usesFamilyIdentity && <>
                <div>
                  <Label htmlFor="quick-variant-color-code" className="text-xs">Código da cor</Label>
                  <Input
                    id="quick-variant-color-code"
                    value={colorCode}
                    onChange={event => { setColorCode(event.target.value.toUpperCase()); requestIdRef.current = null; }}
                    className="mt-1 font-mono uppercase"
                    placeholder={suggestion?.color_code || '001'}
                  />
                  <p className="mt-1 text-[11px] text-muted-foreground">Sugerido automaticamente; pode editar.</p>
                </div>
                <div>
                  <Label htmlFor="quick-variant-sku" className="text-xs">Código SKU <RequiredMark /></Label>
                  <Input
                    id="quick-variant-sku"
                    value={sku}
                    onChange={event => { setSku(event.target.value.toUpperCase()); setSkuTouched(true); requestIdRef.current = null; }}
                    className="mt-1 font-mono uppercase"
                    placeholder={suggestion?.sku || 'FAMILIA-001'}
                    aria-invalid={skuStatus === 'taken'}
                  />
                  <p className={`mt-1 text-[11px] ${skuStatus === 'taken' ? 'text-destructive' : 'text-muted-foreground'}`}>
                    {skuStatus === 'taken'
                      ? 'Este SKU já existe. Use outro código.'
                      : skuStatus === 'checking'
                        ? 'Verificando SKU…'
                        : skuStatus === 'ok'
                          ? 'SKU disponível. Pode usar o código do fornecedor.'
                          : 'Pré-preenchido: código da família + código da cor.'}
                  </p>
                </div>
                <div>
                  <Label htmlFor="quick-variant-supplier-code" className="text-xs">Código do fornecedor</Label>
                  <Input
                    id="quick-variant-supplier-code"
                    value={supplierCode}
                    onChange={event => setSupplierCode(event.target.value)}
                    className="mt-1 font-mono"
                    placeholder="Ex.: 7415"
                  />
                  <p className="mt-1 text-[11px] text-muted-foreground">Aparece na OC para facilitar a reposição.</p>
                </div>
                <div>
                  <Label htmlFor="quick-variant-hex" className="text-xs">Amostra (hex, opcional)</Label>
                  <div className="mt-1 flex items-center gap-2">
                    <span
                      className="h-9 w-9 shrink-0 rounded border"
                      style={{ backgroundColor: hexValue || 'transparent' }}
                      aria-hidden
                    />
                    <Input
                      id="quick-variant-hex"
                      value={colorHex}
                      onChange={event => setColorHex(event.target.value)}
                      className="font-mono uppercase"
                      placeholder="#D4B483"
                      aria-invalid={invalidHex}
                    />
                  </div>
                  {invalidHex && <p className="mt-1 text-[11px] text-destructive">Use o formato #RRGGBB.</p>}
                </div>
              </>}

              {inheritsFamily && !customize && (
                <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-success/30 bg-success/5 px-3 py-2 text-xs">
                  <span>
                    Dados técnicos e preço vêm da família: <strong>{money(standardPrice)}</strong>/{template.unit || 'un'}
                    {fixedQuantity == null ? ' · saldo inicial 0' : ''}.
                  </span>
                  <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setCustomize(true)}>
                    Personalizar
                  </Button>
                </div>
              )}

              {(!inheritsFamily || customize) && <>
              <div>
                {fixedQuantity != null ? <>
                  <p className="text-xs font-medium">Quantidade inicial</p>
                  <p className="mt-1 rounded-md border bg-muted/20 px-3 py-2 text-sm">
                    {fixedQuantity.toLocaleString('pt-BR')} {template.unit || ''}{fixedQuantity === 0 ? ' — sem entrada de estoque' : ' — quantidade fixa'}
                  </p>
                </> : <>
                  <Label htmlFor="quick-variant-quantity" className="text-xs">Quantidade inicial <RequiredMark /></Label>
                  <NumberInput
                    id="quick-variant-quantity"
                    value={quantity}
                    onChange={(value) => {
                      setQuantity(value);
                      setFormError('');
                      requestIdRef.current = null;
                    }}
                    min={0}
                    unit={template.unit || undefined}
                    className="mt-1"
                  />
                </>}
              </div>
              <div>
                <Label htmlFor="quick-variant-price" className="text-xs">Valor unitário <RequiredMark /></Label>
                <CurrencyInput
                  id="quick-variant-price"
                  value={unitPrice}
                  onChange={handlePriceChange}
                  className="mt-1"
                />
                <p className={`mt-1 text-[11px] ${unitPrice > 0 && !samePrice ? 'text-destructive' : 'text-muted-foreground'}`}>
                  Digite o padrão do modelo: <strong>{money(standardPrice)}</strong>/{template.unit || 'un'}.
                </p>
              </div>
              </>}
            </div>

            {(!inheritsFamily || customize) && <label className={`flex items-start gap-2 border px-3 py-2.5 ${samePrice ? 'border-success/30 bg-success/5' : 'border-foreground/15 bg-muted/20'}`}>
              <Checkbox
                checked={confirmed}
                disabled={!samePrice || submitting}
                onCheckedChange={(checked) => setConfirmed(checked === true)}
                aria-invalid={!confirmed}
                className="mt-0.5"
              />
              <span className="text-xs leading-relaxed">
                <strong>Confirmo que o valor unitário é o mesmo padrão das demais cores:</strong>{' '}
                {money(standardPrice)} por {template.unit || 'unidade'}.
              </span>
            </label>}

            {formError && (
              <div className="flex items-start gap-2 border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive" role="alert">
                <WarningCircle className="mt-0.5 h-4 w-4 shrink-0" weight="fill" />
                {formError}
              </div>
            )}
          </fieldset>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" disabled={submitting} onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button type="button" className="gap-1.5" disabled={!canSubmit} onClick={handleSubmit}>
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
            {createdResult ? 'Recarregar e continuar' : (usesFamilyIdentity ? 'Criar cor' : 'Criar variação')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
