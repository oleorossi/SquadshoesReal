import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleNotch as Loader2 } from '@phosphor-icons/react';
import { NumberInput } from '@/components/ui/number-input';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { resolveFicha } from '@/components/production/worksheet/fichaSize';
import { supabase } from '@/integrations/supabase/client';
import { useOrderPointings } from '@/hooks/useOrderPointings';
import { useSectorSettings } from '@/hooks/useProductionEngine';
import { sameStage } from '@/lib/production/stageFlow';
import {
  applyFichaCountFill,
  applyProportionalSizeFill,
  clampSizeQuantity,
  fichaFillLimitMessage,
  formatSizeBreakdown,
  FICHA_FILL_ANCHOR,
  KNIFE_RANGE_MISSING,
  knifeOverMessage,
  knifeRangePlan,
  knownSizesFromPointings,
  pointingSizeBalance,
  remainingStandardFichas,
  sectorPointingMode,
  sizeBreakdownFromEntries,
  sizeLaunchMeter,
  sumSizes,
  type SizeBalance,
  type SizeMap,
} from '@/lib/production/sizePointing';

export interface SizeLaunchState {
  /** off = setor comum; loading = ainda lendo; grid = faixa ou numeração; total = ficha sem faixa; fallback = sem grade. */
  mode: 'off' | 'loading' | 'grid' | 'fallback' | 'total';
  /** Pares deste lançamento (sempre ≥ 0; o estorno troca o sinal na gravação). */
  quantity: number;
  /** Numeração ou faixa deste lançamento, valores positivos. null quando o total é digitado à mão. */
  breakdown: SizeMap | null;
}

export function pointingShowsManualQuantity(mode: SizeLaunchState['mode']): boolean {
  return mode === 'off' || mode === 'fallback' || mode === 'total';
}

interface FieldsProps {
  balance: SizeBalance;
  backward: boolean;
  value: SizeMap;
  readOnly?: boolean;
  kind?: 'size' | 'knife';
  hints?: Record<string, string>;
  onChange: (size: string, quantity: number, blocked: boolean) => void;
  /** Pré-preenche a grade na proporção da ficha ao editar um tamanho âncora. */
  proportionalEnabled?: boolean;
  onProportionalEnabledChange?: (enabled: boolean) => void;
  /** Curva de UMA ficha padrão (12/15/18). Ausente quando a OP não fecha em ficha exata. */
  fichaGrade?: SizeMap | null;
  /** Total de fichas padrão da OP (quando a curva existe). */
  totalStandardFichas?: number;
  onFillByFichas?: (count: number) => void;
  fichaLimitMessage?: string | null;
}

/**
 * Uma célula por numeração. O operador vê, enquanto digita, "lançado/falta":
 * a falta vai em âmbar; zerou, o número fica verde como concluído.
 */
export function SizePointingFields({
  balance, backward, value, readOnly = false, kind = 'size', hints, onChange,
  proportionalEnabled, onProportionalEnabledChange,
  fichaGrade, totalStandardFichas, onFillByFichas, fichaLimitMessage,
}: FieldsProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [blocked, setBlocked] = useState<{ label: string; attempted: number } | null>(null);
  const [fichaCount, setFichaCount] = useState(0);
  const caps = backward ? balance.known : balance.pending;
  const sizes = balance.sizes.filter(size => (backward ? (balance.known[size] || 0) : true));
  const totalCap = sumSizes(caps);
  const totalTyped = sizes.reduce((sum, size) => sum + clampSizeQuantity(value[size] || 0, caps[size] || 0), 0);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter') return;
    const inputs = [...(scrollerRef.current?.querySelectorAll('input') ?? [])];
    const index = inputs.indexOf(event.target as HTMLInputElement);
    if (index < 0 || index >= inputs.length - 1) return;
    event.preventDefault();
    inputs[index + 1].focus();
  };

  if (sizes.length === 0) return null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-xs font-medium text-foreground">
          {backward
            ? (kind === 'knife' ? 'Estorno por faixa' : 'Estorno por numeração')
            : (kind === 'knife' ? 'Lançamento por faixa' : 'Lançamento por numeração')}
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {onProportionalEnabledChange && sizes.length > 1 && !backward && (
            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground">
              <Checkbox
                checked={proportionalEnabled === true}
                disabled={readOnly}
                onCheckedChange={v => onProportionalEnabledChange(v === true)}
                aria-label="Preencher grade proporcional"
              />
              Preencher grade proporcional
            </label>
          )}
          <p className="font-mono text-xs text-muted-foreground">
            {totalTyped}/{Math.max(0, totalCap - totalTyped)} neste lançamento
          </p>
        </div>
      </div>
      {onFillByFichas && kind === 'size' && fichaGrade && sumSizes(fichaGrade) > 0 && !backward && (
        <div data-testid="ficha-fill" className="space-y-2 rounded-md border border-border bg-muted/30 p-2.5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1 space-y-1">
              <Label htmlFor="ficha-fill-count" className="text-xs">Fichas</Label>
              <div
                onKeyDown={event => {
                  if (event.key !== 'Enter') return;
                  event.preventDefault();
                  const n = Math.max(0, Math.trunc(Number(fichaCount) || 0));
                  if (n >= 1 && !readOnly) onFillByFichas(n);
                }}
              >
                <NumberInput
                  id="ficha-fill-count"
                  aria-label="Quantidade de fichas"
                  inputMode="numeric"
                  decimals={0}
                  min={0}
                  value={fichaCount}
                  disabled={readOnly}
                  onChange={next => setFichaCount(Math.max(0, Math.trunc(Number(next) || 0)))}
                  className="h-11 w-full px-2 text-center font-mono sm:w-28 md:h-10"
                />
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={readOnly || Math.trunc(Number(fichaCount) || 0) < 1}
              onClick={() => {
                const n = Math.max(0, Math.trunc(Number(fichaCount) || 0));
                if (n >= 1) onFillByFichas(n);
              }}
              className="h-11 w-full sm:w-auto md:h-10"
            >
              Preencher grade
            </Button>
          </div>
          <p className="text-[11px] leading-snug text-muted-foreground">
            1 ficha = {sumSizes(fichaGrade)} pares ({formatSizeBreakdown(fichaGrade)}).
            Neste saldo cabem {remainingStandardFichas(fichaGrade, caps)}
            {typeof totalStandardFichas === 'number' ? ` de ${totalStandardFichas}` : ''} fichas.
          </p>
          {fichaLimitMessage && (
            <p role="alert" className="text-xs font-medium text-amber-700 dark:text-amber-300">
              {fichaLimitMessage}
            </p>
          )}
        </div>
      )}
      <div
        ref={scrollerRef}
        onKeyDown={onKeyDown}
        data-testid="size-pointing-grid"
        className="grid min-w-0 grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 xl:grid-cols-12"
      >
        {sizes.map(size => {
          const cap = caps[size] || 0;
          const typed = clampSizeQuantity(value[size] || 0, cap);
          const meter = sizeLaunchMeter(typed, cap);
          const already = balance.known[size] || 0;
          const stillOwed = Math.max(0, (balance.target[size] || 0) - already);
          const finishedSize = !backward && cap === 0 && stillOwed === 0;
          const heldForLater = !backward && cap === 0 && stillOwed > 0;
          return (
            <div key={size} className="flex min-w-0 flex-col gap-1">
              <span className="text-center font-mono text-sm font-semibold text-foreground">{size}</span>
              {hints?.[size] && (
                <span className="text-center text-[10px] leading-tight text-muted-foreground">{hints[size]}</span>
              )}
              <NumberInput
                aria-label={kind === 'knife' ? `Faixa ${size}` : `Numeração ${size}`}
                inputMode="numeric"
                decimals={0}
                min={0}
                value={typed}
                disabled={readOnly || cap === 0}
                max={cap}
                onClamp={attempted => setBlocked({ label: size, attempted })}
                onChange={next => {
                  setBlocked(current => (current?.label === size ? null : current));
                  onChange(size, next, false);
                }}
                className="h-11 px-1 text-center md:h-10"
              />
              {finishedSize || heldForLater ? (
                <p className={`text-center text-[10px] font-semibold ${finishedSize ? 'text-green-600 dark:text-green-400' : 'text-muted-foreground'}`}>
                  {finishedSize ? 'concluído' : 'agora 0'}
                </p>
              ) : (
                <p className="text-center font-mono text-xs" aria-live="polite">
                  <span className="text-foreground">{meter.launched}</span>
                  <span className="text-muted-foreground">/</span>
                  <span className={meter.done ? 'font-semibold text-green-600 dark:text-green-400' : 'font-semibold text-amber-600 dark:text-amber-400'}>
                    {meter.falta}
                  </span>
                </p>
              )}
              {meter.done && cap > 0 && (
                <p className="text-center text-[10px] font-semibold text-green-600 dark:text-green-400">concluído</p>
              )}
              {meter.over && (
                <p role="alert" className="text-center text-[10px] font-semibold text-destructive">acima</p>
              )}
              {!backward && already > 0 && cap > 0 && (
                <p className="text-center text-[10px] text-muted-foreground">já {already}</p>
              )}
            </div>
          );
        })}
      </div>
      {blocked && (caps[blocked.label] || 0) > 0 && (
        <p role="alert" className="text-xs font-medium text-destructive">
          {kind === 'knife'
            ? knifeOverMessage(blocked.label, blocked.attempted, caps[blocked.label] || 0)
            : `O ${blocked.label} só tem ${caps[blocked.label]} pares neste saldo. O campo voltou para ${caps[blocked.label]}.`}
        </p>
      )}
      {balance.legacyUnallocated > 0 && (
        <p className="text-[11px] leading-snug text-muted-foreground">
          {balance.legacyUnallocated} pares deste setor já foram lançados sem numeração.
          O saldo de cada número foi ajustado para fechar o que ainda falta.
        </p>
      )}
    </div>
  );
}

interface LaunchProps {
  orderId: string;
  stageName: string;
  quantityTotal: number;
  quantityProcessed: number;
  launchablePairs: number;
  backward: boolean;
  readOnly?: boolean;
  onState: (state: SizeLaunchState) => void;
}

/**
 * Liga a grade quando o cadastro do setor tem `point_by_size`.
 * Sem grade na OP, devolve fallback e a janela continua pelo total.
 */
export function SizePointingLaunch({
  orderId,
  stageName,
  quantityTotal,
  quantityProcessed,
  launchablePairs,
  backward,
  readOnly = false,
  onState,
}: LaunchProps) {
  const { data: sectors = [], isLoading: sectorsLoading } = useSectorSettings();
  const detailMode = sectorPointingMode(sectors, stageName, sameStage);
  const enabled = detailMode != null && !!orderId;
  const gradeQuery = useQuery({
    queryKey: ['order-size-grade', orderId, detailMode],
    enabled,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('orders')
        .select('grade, quantity, reference_id')
        .eq('id', orderId)
        .maybeSingle();
      if (error) throw error;
      const order = data as { grade: SizeMap | null; quantity: number; reference_id: string | null } | null;
      let ranges: unknown = null;
      let stages: { stage_name: string; quantity_processed: number }[] = [];
      if (detailMode === 'knife_range') {
        if (order?.reference_id) {
          const sheet = await supabase
            .from('technical_sheets')
            .select('knife_size_ranges')
            .eq('id', order.reference_id)
            .maybeSingle();
          if (sheet.error) throw sheet.error;
          ranges = sheet.data?.knife_size_ranges ?? null;
        }
        const stageRows = await supabase
          .from('order_stages')
          .select('stage_name, quantity_processed')
          .eq('order_id', orderId);
        if (stageRows.error) throw stageRows.error;
        stages = (stageRows.data ?? []) as { stage_name: string; quantity_processed: number }[];
      }
      return { grade: order?.grade ?? null, ranges, stages };
    },
  });
  const pointings = useOrderPointings(enabled ? orderId : null);
  const knife = useMemo(() => {
    if (detailMode !== 'knife_range' || !gradeQuery.data) return null;
    const me = sectors.find(sector => sameStage(sector.sector, stageName) && sector.point_by_size_mode === 'knife_range');
    const onOrder = (sectorName: string) => (gradeQuery.data?.stages ?? []).some(stage => sameStage(stage.stage_name, sectorName));
    const upstream = me && me.check_prev_sector_limit !== false
      ? (sameStage(stageName, 'Costura Cabedal')
        ? sectors.find(sector => sameStage(sector.sector, 'Corte Cabedal') && onOrder(sector.sector))
        : sectors
          .filter(sector => sector.point_by_size_mode === 'knife_range'
            && sector.flow_order < me.flow_order
            && onOrder(sector.sector))
          .sort((a, b) => b.flow_order - a.flow_order)[0])
      : undefined;
    let upstreamKnown: SizeMap | null = null;
    if (upstream) {
      const known = knownSizesFromPointings(pointings.data ?? [], upstream.sector, sameStage);
      const processed = (gradeQuery.data.stages ?? [])
        .find(stage => sameStage(stage.stage_name, upstream.sector))?.quantity_processed ?? 0;
      upstreamKnown = sumSizes(known) === 0 && processed > 0 ? null : known;
    }
    return knifeRangePlan({
      grade: gradeQuery.data.grade,
      rangesRaw: gradeQuery.data.ranges,
      quantityTotal,
      quantityProcessed,
      known: knownSizesFromPointings(pointings.data ?? [], stageName, sameStage),
      launchablePairs,
      upstreamKnown,
    });
  }, [detailMode, gradeQuery.data, sectors, stageName, pointings.data, quantityTotal, quantityProcessed, launchablePairs]);
  const balance = useMemo(() => {
    if (detailMode === 'knife_range') return knife?.balance ?? null;
    if (detailMode !== 'size') return null;
    return pointingSizeBalance({
      grade: (gradeQuery.data?.grade as SizeMap | null) ?? null,
      quantityTotal,
      quantityProcessed,
      known: knownSizesFromPointings(pointings.data ?? [], stageName, sameStage),
      launchablePairs,
    });
  }, [detailMode, knife, gradeQuery.data, quantityTotal, quantityProcessed, pointings.data, stageName, launchablePairs]);

  const caps = useMemo(
    () => (balance ? (backward ? balance.known : balance.pending) : {}),
    [balance, backward],
  );
  const standardFicha = useMemo(() => {
    const resolved = resolveFicha(quantityTotal, (gradeQuery.data?.grade as SizeMap | null) ?? null);
    if (!resolved.baseCurve || sumSizes(resolved.baseCurve) <= 0) return null;
    return {
      grade: resolved.baseCurve,
      totalFichas: resolved.fichas,
    };
  }, [gradeQuery.data, quantityTotal]);
  const [entries, setEntries] = useState<SizeMap>({});
  const [proportionalEnabled, setProportionalEnabled] = useState(true);
  const [proportionalAnchor, setProportionalAnchor] = useState<string | null>(null);
  const [proportionalPinned, setProportionalPinned] = useState<string[]>([]);
  const [fichaLimitMessage, setFichaLimitMessage] = useState<string | null>(null);
  const dirty = useRef(false);
  const signature = `${orderId}:${stageName}:${backward}:${JSON.stringify(caps)}`;

  useEffect(() => {
    dirty.current = false;
    setProportionalAnchor(null);
    setProportionalPinned([]);
    setProportionalEnabled(true);
    setFichaLimitMessage(null);
  }, [orderId, stageName, backward]);

  useEffect(() => {
    if (!balance) return;
    setEntries(prev => {
      if (!dirty.current) {
        const next: SizeMap = {};
        for (const size of balance.sizes) next[size] = backward ? 0 : (balance.pending[size] || 0);
        return next;
      }
      const next: SizeMap = {};
      for (const size of balance.sizes) {
        next[size] = clampSizeQuantity(prev[size] || 0, caps[size] || 0);
      }
      return next;
    });
    // A assinatura já cobre caps/etapa. balance entra só pra ler o pré-preenchimento.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  const breakdown = useMemo(
    () => (balance ? sizeBreakdownFromEntries(entries, caps) : {}),
    [balance, entries, caps],
  );
  const quantity = sumSizes(breakdown);
  const loading = detailMode != null && (sectorsLoading || gradeQuery.isLoading || pointings.isLoading);
  const mode: SizeLaunchState['mode'] = detailMode == null
    ? 'off'
    : loading
      ? 'loading'
      : detailMode === 'knife_range' && knife?.warning
        ? 'total'
        : balance && balance.sizes.length > 0
          ? 'grid'
          : 'fallback';
  const reported = useRef('');

  useEffect(() => {
    const payload: SizeLaunchState = {
      mode,
      quantity: mode === 'grid' ? quantity : 0,
      breakdown: mode === 'grid' ? breakdown : null,
    };
    const key = JSON.stringify(payload);
    if (reported.current === key) return;
    reported.current = key;
    onState(payload);
  }, [onState, mode, quantity, breakdown]);

  if (!detailMode) return null;
  if (mode === 'loading') {
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Carregando a grade da OP…
      </p>
    );
  }
  if (mode === 'total') {
    return (
      <p role="status" className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-700 dark:text-amber-300">
        {KNIFE_RANGE_MISSING}. O lançamento segue pelo total de pares.
      </p>
    );
  }
  if (mode === 'fallback' || !balance) {
    return (
      <p className="text-[11px] leading-snug text-muted-foreground">
        {detailMode === 'knife_range'
          ? 'Esta OP não tem grade para distribuir nas faixas. O lançamento segue pelo total de pares.'
          : 'Este setor lança por numeração, mas esta OP não tem grade. O lançamento segue pelo total de pares.'}
      </p>
    );
  }

  const hints = Object.fromEntries((knife?.ranges ?? []).map(range => [range.label, range.sizes.join('·')]));

  return (
    <SizePointingFields
      balance={balance}
      backward={backward}
      readOnly={readOnly}
      kind={detailMode === 'knife_range' ? 'knife' : 'size'}
      hints={detailMode === 'knife_range' ? hints : undefined}
      value={entries}
      proportionalEnabled={proportionalEnabled}
      onProportionalEnabledChange={enabled => {
        setProportionalEnabled(enabled);
        if (!enabled) {
          setProportionalAnchor(null);
          setProportionalPinned([]);
        }
      }}
      fichaGrade={detailMode === 'size' ? standardFicha?.grade : null}
      totalStandardFichas={standardFicha?.totalFichas}
      fichaLimitMessage={fichaLimitMessage}
      onFillByFichas={detailMode === 'size' && standardFicha ? (count) => {
        dirty.current = true;
        const result = applyFichaCountFill({
          sizes: balance.sizes,
          fichaGrade: standardFicha.grade,
          count,
          caps,
        });
        setEntries(result.next);
        setProportionalAnchor(FICHA_FILL_ANCHOR);
        setProportionalPinned([]);
        setFichaLimitMessage(fichaFillLimitMessage(
          result,
          remainingStandardFichas(standardFicha.grade, caps),
        ));
      } : undefined}
      onChange={(size, next) => {
        dirty.current = true;
        const result = applyProportionalSizeFill({
          sizes: balance.sizes,
          current: entries,
          editedSize: size,
          editedValue: next,
          gradeTotal: balance.target,
          caps,
          pinned: new Set(proportionalPinned),
          enabled: proportionalEnabled && !backward,
          anchor: proportionalAnchor,
        });
        setProportionalAnchor(result.anchor);
        setProportionalPinned([...result.pinned]);
        setEntries(result.next);
        setFichaLimitMessage(null);
      }}
    />
  );
}
