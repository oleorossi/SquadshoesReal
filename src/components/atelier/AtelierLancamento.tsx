/**
 * Lançamento do pedido no Ateliê: quantos pares de cada cor vão para cada prestador.
 * Cabedal é lançado por TAMANHO (P/M/G da ficha técnica), já preenchido com o
 * saldo de cada tamanho; o banco guarda a grade por numeração (repartida no envio).
 * Com o job cortado, "Lançar e enviar" faz tudo de uma vez: cria a OS de cada
 * prestador e registra o envio. Se o kit não fechou, é o envio com ressalva:
 * a falta fica registrada no lote e é baixada quando a nota de entrada chegar.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleNotch as Loader2, Truck } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { AtelierReceiptDialog } from '@/components/atelier/AtelierReceiptDialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NumberInput } from '@/components/ui/number-input';
import { ReferenceThumb } from '@/components/production/kanban/CorteCabedalQueue';
import { resolveCutPhoto } from '@/lib/corteCabedal';
import { Panel } from '@/components/ui/panel';
import { SearchInput } from '@/components/ui/search-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useContractors, type Contractor } from '@/hooks/useContractors';
import {
  atelierKeys,
  lancarEEnviarAtelier,
  useAtelierContractorSectors,
  useAtelierOpenRates,
  type AtelierLotJob,
} from '@/hooks/useAtelier';
import { useAccessControl } from '@/hooks/useAccessControl';
import { printAtelierShipment } from '@/lib/printAtelierShipment';
import { supabase } from '@/integrations/supabase/client';
import {
  ATELIER_PIPELINE_LABEL,
  ATELIER_SECTOR_LABEL,
  type AtelierPipelineStatus,
  type AtelierSector,
} from '@/lib/atelier';
import { atelierContractorCanTake, atelierOpenRatePrice, atelierRateSector, atelierTodayISO } from '@/lib/atelierAdmin';
import {
  buildLaunchSendPlan,
  kitShortageHeadline,
  launchSendState,
  launchPriceSourceLabel,
  parseLaunchPayload,
  providerColorLines,
  providerFichaWarning,
  resolveLaunchPairPrice,
  type LaunchColor,
  type LaunchPayload,
  type LaunchPriceSource,
  type LaunchSendPlan,
  type ProviderColorLine,
} from '@/lib/atelierLancamento';
import { useOutsourcedPairLedger } from '@/hooks/useOutsourcedPairLedger';
import { totalsFromLedger } from '@/lib/outsourcedPairLedger';
import { gradeSizeKeys, gradeTotal, priceWasEdited, type SizeGrade } from '@/lib/atelierSplit';
import { bucketsFor, useAtelierTamanhoRanges } from '@/hooks/useAtelierTamanho';
import {
  TAMANHO_TOTAL,
  gradeToTamanho,
  semSaldoMensagem,
  tamanhoMeters,
  tamanhoRowCap,
  tamanhoRowsToGrades,
  type TamanhoBucket,
  type TamanhoGrade,
} from '@/lib/atelierTamanho';
import { cn, formatCurrency } from '@/lib/utils';

interface DraftRow {
  key: string;
  mode: 'contractor' | 'internal';
  contractorId: string;
  /** Pares por tamanho (P/M/G da ficha ou "Pares"). */
  sizes: TamanhoGrade;
  price: string;
  defaultPrice: number | null;
  defaultSource: LaunchPriceSource | null;
}

function blankRow(sizes: TamanhoGrade = {}): DraftRow {
  return {
    key: `${Date.now()}-${Math.random()}`,
    mode: 'contractor',
    contractorId: '',
    sizes,
    price: '',
    defaultPrice: null,
    defaultSource: null,
  };
}

function priceInput(price: number | null): string {
  if (price == null) return '';
  return price.toFixed(2).replace('.', ',');
}

function parsePrice(raw: string): number | null {
  const text = raw.trim().replace(',', '.');
  if (text === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

function pipelineLabel(status: string): string {
  return ATELIER_PIPELINE_LABEL[status as AtelierPipelineStatus] ?? status;
}

function sectorLabel(sector: string): string {
  return ATELIER_SECTOR_LABEL[sector as AtelierSector] ?? sector;
}

function useOrderLaunch(orderNumber: string) {
  const number = orderNumber.trim();
  return useQuery({
    queryKey: ['atelier-order-launch', number],
    enabled: number.length > 0,
    staleTime: 10_000,
    queryFn: async (): Promise<LaunchPayload> => {
      const { data, error } = await supabase.rpc(
        'list_atelier_order_launch' as never,
        { p_order_number: number } as never,
      );
      if (error) throw error;
      return parseLaunchPayload(data, number);
    },
  });
}

function Meter({ remaining, drafts, buckets }: { remaining: SizeGrade; drafts: TamanhoGrade[]; buckets: TamanhoBucket[] }) {
  const meters = tamanhoMeters(remaining, drafts, buckets);
  if (meters.length === 0) return null;
  return (
    <div className="flex gap-2 overflow-x-auto pb-1">
      {meters.map((meter) => (
        <div key={meter.label} className="w-[4.75rem] shrink-0 text-center">
          <p className="font-mono text-sm font-semibold text-foreground">{meter.label}</p>
          {meter.label !== TAMANHO_TOTAL && meter.faixa && (
            <p className="text-[10px] text-muted-foreground">{meter.faixa}</p>
          )}
          <p className="font-mono text-xs" aria-live="polite">
            <span className="text-foreground">{meter.launched}</span>
            <span className="text-muted-foreground">/</span>
            <span className={cn(
              'font-semibold',
              meter.over && 'text-destructive',
              meter.done && 'text-green-600 dark:text-green-400',
              !meter.over && !meter.done && 'text-amber-600 dark:text-amber-400',
            )}>
              {meter.cap}
            </span>
          </p>
          <p className={cn(
            'text-[10px] font-semibold',
            meter.done ? 'text-green-600 dark:text-green-400' : 'text-muted-foreground',
          )}>
            {meter.over ? 'acima' : meter.done ? 'completo' : `faltam ${meter.falta}`}
          </p>
        </div>
      ))}
    </div>
  );
}

export function AtelierLancamento() {
  const [params, setParams] = useSearchParams();
  const pedido = params.get('pedido') ?? '';
  const [typed, setTyped] = useState(pedido);
  const launch = useOrderLaunch(pedido);
  const contractors = useContractors();
  const sectors = useAtelierContractorSectors();
  const rates = useAtelierOpenRates();
  const qc = useQueryClient();
  const [drafts, setDrafts] = useState<Record<string, DraftRow[]>>({});
  const defaults = useRef<Record<string, DraftRow[]>>({});
  const [busyJob, setBusyJob] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ProviderColorLine | null>(null);
  const [sendConfirm, setSendConfirm] = useState<{
    color: LaunchColor;
    plan: LaunchSendPlan;
    kitPending: boolean;
  } | null>(null);
  const [kitAck, setKitAck] = useState(false);
  const [sending, setSending] = useState(false);
  const { roles } = useAccessControl();
  const canEditPrice = roles.includes('admin') || roles.includes('gerente');
  const today = atelierTodayISO();
  const payload = launch.data;
  const ledger = useOutsourcedPairLedger('week');
  const preferredByJob = useMemo(() => {
    const map = new Map<string, string>();
    for (const line of ledger.data ?? []) {
      if (line.jobId && line.contractorId && !map.has(line.jobId)) map.set(line.jobId, line.contractorId);
    }
    return map;
  }, [ledger.data]);
  useEffect(() => {
    if (!payload?.colors.length) return;
    setDrafts((current) => {
      let changed = false;
      const next = { ...current };
      for (const color of payload.colors) {
        const preferred = preferredByJob.get(color.jobId);
        if (!preferred) continue;
        const rows = next[color.jobId] ?? defaults.current[color.jobId];
        if (!rows || rows.length !== 1 || rows[0].contractorId) continue;
        const filled = [{ ...rows[0], mode: 'contractor' as const, contractorId: preferred }];
        next[color.jobId] = filled;
        defaults.current[color.jobId] = filled;
        changed = true;
      }
      return changed ? next : current;
    });
  }, [payload, preferredByJob]);
  const contractorRows = (contractors.data ?? []) as Contractor[];
  const jobIds = (payload?.colors ?? []).map((color) => color.jobId).filter(Boolean);
  const sheetsQuery = useQuery({
    queryKey: ['atelier-launch-sheets', jobIds],
    enabled: jobIds.length > 0,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('cabedal_prep_jobs' as never)
        .select('id, technical_sheet_id')
        .in('id', jobIds);
      if (error) throw error;
      const rows = (data ?? []) as { id: string; technical_sheet_id: string | null }[];
      return new Map(rows.map((row) => [row.id, row.technical_sheet_id]));
    },
  });
  const sheetIds = [...new Set(
    [...(sheetsQuery.data?.values() ?? [])].filter((id): id is string => !!id),
  )];
  const tamanhoRanges = useAtelierTamanhoRanges(sheetIds);
  const bucketsOf = (color: LaunchColor): TamanhoBucket[] => {
    const numeros = [...new Set([...gradeSizeKeys(color.grade), ...gradeSizeKeys(color.remaining)])];
    return bucketsFor(tamanhoRanges.data, sheetsQuery.data?.get(color.jobId), numeros);
  };
  const tamanhoReady = !sheetsQuery.isLoading && !tamanhoRanges.isLoading;
  /** O que foi digitado por tamanho, repartido nas numerações do saldo (linha a linha). */
  const gradesOf = (color: LaunchColor, rows: DraftRow[]): SizeGrade[] => (
    tamanhoRowsToGrades(rows.map((row) => row.sizes), color.remaining, bucketsOf(color))
  );
  const overOf = (color: LaunchColor, rows: DraftRow[]) => (
    tamanhoMeters(color.remaining, rows.map((row) => row.sizes), bucketsOf(color)).some((meter) => meter.over)
  );
  const referenceRates = useQuery({
    queryKey: ['atelier-launch-reference-rates', sheetIds],
    enabled: sheetIds.length > 0,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('contractor_reference_rates' as never)
        .select('contractor_id, technical_sheet_id, sector, price_per_pair, valid_from, valid_to')
        .in('technical_sheet_id', sheetIds)
        .is('valid_to', null);
      if (error) throw error;
      return (data ?? []) as {
        contractor_id: string;
        technical_sheet_id: string;
        sector: string;
        price_per_pair: number;
        valid_from: string;
      }[];
    },
  });
  const photos = useQuery({
    queryKey: ['atelier-launch-photos', sheetIds],
    enabled: sheetIds.length > 0,
    staleTime: 30_000,
    queryFn: async () => {
      const [sheets, variants] = await Promise.all([
        supabase.from('technical_sheets').select('id, image_url, images').in('id', sheetIds),
        supabase.from('reference_color_variants').select('reference_id, color, image_url').in('reference_id', sheetIds),
      ]);
      if (sheets.error) throw sheets.error;
      return {
        sheets: (sheets.data ?? []) as Array<{ id: string; image_url: string | null; images: unknown }>,
        variants: (variants.data ?? []) as Array<{ reference_id: string; color: string | null; image_url: string | null }>,
      };
    },
  });
  const photoFor = (jobId: string, colorName: string) => {
    const sheetId = sheetsQuery.data?.get(jobId);
    if (!sheetId || !photos.data) return '';
    const sheet = photos.data.sheets.find((row) => row.id === sheetId);
    const variants = photos.data.variants.filter((row) => row.reference_id === sheetId);
    const exact = variants.find((row) => (row.color || '').trim().toLowerCase() === colorName.trim().toLowerCase())?.image_url;
    const preto = variants.find((row) => (row.color || '').trim().toLowerCase() === 'preto')?.image_url;
    return resolveCutPhoto({
      variantImageUrl: exact,
      pretoImageUrl: preto,
      images: sheet?.images,
      imageUrl: sheet?.image_url,
    });
  };
  const sheetPrices = useQuery({
    queryKey: ['atelier-launch-sheet-prices', sheetIds],
    enabled: sheetIds.length > 0,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('atelier_complex_references' as never)
        .select('reference_id, sector, value_per_pair, active')
        .in('reference_id', sheetIds)
        .eq('active', true);
      if (error) throw error;
      return (data ?? []) as {
        reference_id: string;
        sector: string;
        value_per_pair: number | null;
      }[];
    },
  });

  const quoteFor = (color: LaunchColor, contractorId: string) => {
    const sheetId = sheetsQuery.data?.get(color.jobId) ?? null;
    const rateSector = atelierRateSector(color.sector);
    const reference = (referenceRates.data ?? []).find((row) => (
      row.contractor_id === contractorId
      && row.technical_sheet_id === sheetId
      && row.sector === rateSector
      && row.valid_from.slice(0, 10) <= today
    ));
    return resolveLaunchPairPrice({
      referencePrice: reference?.price_per_pair,
      sectorPrice: atelierOpenRatePrice(rates.data ?? [], contractorId, color.sector, today),
      sheetPrice: (sheetPrices.data ?? []).find((row) => (
        row.reference_id === sheetId && row.sector === color.sector
      ))?.value_per_pair,
    });
  };

  const optionsFor = (sectorName: string) => contractorRows.filter((contractor) => (
    atelierContractorCanTake(contractor, sectorName, sectors.data ?? [])
  ));

  const setPedido = (value: string) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      const clean = value.trim();
      if (clean) next.set('pedido', clean);
      else next.delete('pedido');
      return next;
    }, { replace: true });
  };

  /** 1ª linha já vem com o saldo de cada tamanho (a pessoa só ajusta). */
  const rowsOf = (color: LaunchColor) => {
    const jobId = color.jobId;
    if (drafts[jobId]) return drafts[jobId];
    if (!defaults.current[jobId]) {
      if (!tamanhoReady) return [blankRow()];
      defaults.current[jobId] = [blankRow(gradeToTamanho(color.remaining, bucketsOf(color)))];
    }
    return defaults.current[jobId];
  };

  const setRows = (jobId: string, next: DraftRow[]) => {
    setDrafts((current) => ({ ...current, [jobId]: next }));
  };

  const summary = useMemo(
    () => providerColorLines(payload?.colors ?? []),
    [payload],
  );

  const reserve = async (color: LaunchColor) => {
    const rows = rowsOf(color);
    const grades = gradesOf(color, rows);
    if (overOf(color, rows)) {
      toast.error('Algum tamanho passou do saldo desta cor.');
      return;
    }
    const parts = rows.flatMap((row, index) => {
      const grade = grades[index];
      if (gradeTotal(grade) <= 0 || !row.contractorId) return [];
      const price = row.price.trim().replace(',', '.');
      return [{
        contractor_id: row.contractorId,
        grade,
        unit_price: price === '' ? null : Number(price),
      }];
    });
    if (parts.length === 0) {
      toast.error('Escolha o prestador e ao menos 1 par para reservar.');
      return;
    }
    setBusyJob(color.jobId);
    try {
      const { error } = await supabase.rpc('save_atelier_launch_reservation' as never, {
        p_job_id: color.jobId,
        p_parts: parts,
      } as never);
      if (error) throw error;
      toast.success(`${color.color}: divisão reservada. A OS sai depois do corte.`);
      await qc.invalidateQueries({ queryKey: ['atelier-launch-reservations'] });
    } catch (error) {
      const message = error && typeof error === 'object' && 'message' in error
        ? String((error as { message?: string }).message)
        : 'Falha ao reservar a divisão';
      toast.error(message);
    } finally {
      setBusyJob(null);
    }
  };

  const contractorName = (id: string) => contractorRows.find((c) => c.id === id)?.name ?? null;

  const openSend = (color: LaunchColor) => {
    const state = launchSendState(color);
    if (state !== 'ready' && state !== 'kit_pending') return;
    const rows = rowsOf(color);
    const grades = gradesOf(color, rows);
    if (overOf(color, rows)) {
      toast.error('Algum tamanho passou do saldo desta cor.');
      return;
    }
    const inputs = rows.map((row, index) => {
      const quote = row.contractorId ? quoteFor(color, row.contractorId) : { price: null, source: null };
      const typed = row.price.trim() === '' ? quote.price : parsePrice(row.price);
      return { contractorId: row.contractorId, contractorName: contractorName(row.contractorId), grade: grades[index], price: typed, quote: quote.price };
    });
    if (!canEditPrice && inputs.some((row) => row.contractorId && gradeTotal(row.grade) > 0 && priceWasEdited(row.price, row.quote))) {
      toast.error('Só admin ou gerência altera o R$/par.');
      return;
    }
    const result = buildLaunchSendPlan(inputs, { saveAsDefault: canEditPrice });
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    setKitAck(false);
    setSendConfirm({ color, plan: result.plan, kitPending: state === 'kit_pending' });
  };

  const confirmSend = async () => {
    if (!sendConfirm) return;
    const { color, plan, kitPending } = sendConfirm;
    if (kitPending && !kitAck) return;
    setSending(true);
    try {
      const data = await lancarEEnviarAtelier({ jobId: color.jobId, parts: plan.parts, ressalva: kitPending });
      const ids = data?.service_order_ids ?? [];
      toast.success(`${color.color}: ${plan.pairs} pares enviados · ${ids.length} OS criada${ids.length === 1 ? '' : 's'}.`);
      // O saldo mudou: a próxima linha volta preenchida com o que sobrou.
      setDrafts((current) => {
        const next = { ...current };
        delete next[color.jobId];
        return next;
      });
      delete defaults.current[color.jobId];
      setSendConfirm(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['atelier-order-launch'] }),
        qc.invalidateQueries({ queryKey: atelierKeys.all }),
      ]);
      if (ids[0]) void printAtelierShipment(ids[0]).catch(() => toast.error('A OS foi criada, mas a impressão não abriu'));
    } catch (error) {
      const message = error && typeof error === 'object' && 'message' in error
        ? String((error as { message?: string }).message)
        : 'Falha ao lançar e enviar';
      if (/kit ainda não fechou/i.test(message) && !kitPending) {
        // O kit abriu depois que a tela carregou: pede a ressalva na mesma janela.
        setKitAck(false);
        setSendConfirm({ color: { ...color, blockReason: message }, plan, kitPending: true });
      } else if (/atelier_lancar_e_enviar/.test(message)) {
        toast.error('Falta aplicar a atualização do banco do “Lançar e enviar”. Nada foi gravado.');
      } else {
        toast.error(message);
      }
      await qc.invalidateQueries({ queryKey: ['atelier-order-launch'] });
    } finally {
      setSending(false);
    }
  };

  const receiptJob: AtelierLotJob | null = receipt && payload ? {
    id: receipt.jobId,
    sector: receipt.sector as AtelierSector,
    pipeline_status: 'sent_to_contractor',
    pairs: receipt.sent,
    sale_order_item_id: null,
    order_number: payload.orderNumber,
    contractor_id: null,
    contractor_name: receipt.contractorName,
    atelier_service_number: receipt.serviceOrderNumber,
    target_end: null,
    execution_mode: receipt.contractorKey === 'internal' ? 'internal' : 'contractor',
    received_pairs: receipt.received,
  } : null;

  const grouped = new Map<string, LaunchColor[]>();
  for (const color of payload?.colors ?? []) {
    const list = grouped.get(color.sector) ?? [];
    list.push(color);
    grouped.set(color.sector, list);
  }

  return (
    <div className="space-y-4">
      <Panel flush className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
        <label className="flex-1 space-y-1">
          <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Pedido</span>
          <SearchInput
            value={typed}
            onChange={setTyped}
            placeholder="PV-00…"
            className="h-9"
            onKeyDown={(event) => {
              if (event.key === 'Enter') setPedido(typed);
            }}
          />
        </label>
        <Button type="button" size="sm" className="h-9" onClick={() => setPedido(typed)}>
          Abrir pedido
        </Button>
      </Panel>
      <p className="text-sm text-muted-foreground">
        A ficha de 12, 15 ou 18 é do pedido. A parte de um prestador pode não fechar ficha: a tela avisa e a OS segue.
      </p>

      {!pedido.trim() ? null : launch.isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : launch.isError ? (
        <p className="text-sm text-destructive">Não foi possível ler o lançamento deste pedido.</p>
      ) : payload && !payload.found ? (
        <p className="text-sm text-muted-foreground">Nenhum pedido ativo com esse número.</p>
      ) : payload ? (
        <div className="space-y-4">
          <p className="text-sm text-foreground">
            <span className="font-semibold">{payload.orderNumber}</span>
            {payload.status ? ` · ${payload.status}` : ''}
          </p>
          {payload.gaps.length > 0 && (
            <Panel flush className="space-y-1 border-amber-500/40 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                Divergência de quantidade
              </p>
              {payload.gaps.map((gap, index) => (
                <p key={`${gap.kind}-${index}`} className="text-sm text-foreground">
                  {gap.color ? `${gap.color} · ` : ''}{gap.detail}
                </p>
              ))}
            </Panel>
          )}
          {[...grouped.entries()].map(([sector, colors]) => (
            <section key={sector} className="space-y-3">
              <h2 className="text-sm font-semibold text-foreground">{sectorLabel(sector)}</h2>
              {colors.map((color) => {
                const rows = rowsOf(color);
                const grades = gradesOf(color, rows);
                const buckets = bucketsOf(color).filter((bucket) => gradeToTamanho(color.remaining, [bucket])[bucket.label] > 0);
                const sendState = launchSendState(color);
                const sendable = sendState === 'ready' || sendState === 'kit_pending';
                const semSaldo = sendState === 'no_balance' ? semSaldoMensagem(color) : null;
                // Mesma cor, outro processo (costura × aviamento) que ainda tem saldo para enviar.
                const outroComSaldo = sendState === 'no_balance'
                  ? (payload.colors ?? []).filter((other) => (
                    other.jobId !== color.jobId
                    && other.color === color.color
                    && other.referenceCode === color.referenceCode
                    && gradeTotal(other.remaining) > 0
                  ))
                  : [];
                return (
                  <Panel flush key={color.jobId} className="space-y-3 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex items-start gap-2">
                        <ReferenceThumb url={photoFor(color.jobId, color.color)} size={44} />
                        <div>
                        <p className="font-semibold text-foreground">
                          {color.color}
                          {color.referenceCode ? ` · ${color.referenceCode}` : ''}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {color.pairs} pares · {pipelineLabel(color.pipelineStatus)}
                          {(() => {
                            const motor = totalsFromLedger((ledger.data ?? []).filter((line) => line.jobId === color.jobId));
                            if (!ledger.data) return '';
                            return ` · motor: a enviar ${motor.balance} · na rua ${motor.street} · recebido ${motor.received}`;
                          })()}
                          {color.itemPairs != null && color.itemPairs !== color.pairs
                            ? ` · item do PV ${color.itemPairs}`
                            : ''}
                          {color.opPairs != null && color.itemPairs != null && color.opPairs !== color.itemPairs
                            ? ` · OP ${color.opPairs}`
                            : ''}
                        </p>
                        </div>
                      </div>
                    </div>
                    {color.parts.length > 0 && (
                      <ul className="space-y-1 text-xs text-muted-foreground">
                        {color.parts.map((part) => (
                          <li key={part.id}>
                            {part.executionMode === 'internal' ? 'Interno em aberto' : (part.contractorName ?? 'Prestador')}
                            {` · ${part.pairs} enviados · ${part.receivedPairs} recebidos`}
                            {part.serviceOrderNumber ? ` · ${part.serviceOrderNumber}` : ''}
                          </li>
                        ))}
                      </ul>
                    )}
                    {sendState === 'kit_pending' && (
                      <p className="text-sm text-red-700 dark:text-red-400">
                        {kitShortageHeadline(color.blockReason)}
                        {' '}Dá para enviar daqui mesmo: em “Lançar e enviar” você confirma a ressalva. O que tem em estoque é baixado agora; a falta fica registrada no lote e é baixada quando a nota de entrada chegar.
                      </p>
                    )}
                    {sendState === 'not_cut' && !color.canSend && (
                      <p className="text-sm text-muted-foreground">
                        {color.blockReason || 'O envio espera o corte e o kit.'}
                      </p>
                    )}
                    {semSaldo && (
                      <p className={cn('text-sm', semSaldo.concluido ? 'text-green-700 dark:text-green-400' : 'text-muted-foreground')}>
                        {semSaldo.texto}
                        {outroComSaldo.map((other) => (
                          ` A ${sectorLabel(other.sector)} desta cor ainda tem ${gradeTotal(other.remaining)} pares para enviar: veja o bloco ${sectorLabel(other.sector)}.`
                        )).join('')}
                      </p>
                    )}
                    {sendState !== 'no_balance' && !tamanhoReady && (
                      <div className="flex justify-center py-2"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
                    )}
                    {sendState !== 'no_balance' && tamanhoReady && (
                      <>
                        <p className="text-[11px] text-muted-foreground">
                          {buckets.length === 1 && buckets[0].label === TAMANHO_TOTAL
                            ? 'Por pares (a ficha tem um tamanho só). Já vem com o saldo; ajuste se for dividir.'
                            : 'Por tamanho da ficha técnica. Já vem com o saldo de cada tamanho; ajuste se for dividir.'}
                        </p>
                        <Meter remaining={color.remaining} drafts={rows.map((row) => row.sizes)} buckets={buckets} />
                        {rows.map((row, index) => {
                          const warning = providerFichaWarning(color.color, grades[index]);
                          const quote = row.mode === 'contractor' && row.contractorId
                            ? quoteFor(color, row.contractorId)
                            : { price: null as number | null, source: null as LaunchPriceSource | null };
                          const shownPrice = row.price !== '' ? row.price : priceInput(quote.price);
                          const differs = row.mode === 'contractor' && priceWasEdited(parsePrice(shownPrice), quote.price);
                          return (
                            <div key={row.key} className="space-y-2 rounded-md border border-border p-2">
                              <div className="flex flex-wrap items-center gap-2">
                                {row.mode === 'contractor' && (
                                  <Select
                                    value={row.contractorId || undefined}
                                    onValueChange={(value) => {
                                      const next = quoteFor(color, value);
                                      setRows(color.jobId, rows.map((item, i) => (
                                        i === index ? {
                                          ...item,
                                          contractorId: value,
                                          price: priceInput(next.price),
                                          defaultPrice: next.price,
                                          defaultSource: next.source,
                                        } : item
                                      )));
                                    }}
                                  >
                                    <SelectTrigger className="h-8 w-[220px] text-xs" aria-label="Prestador">
                                      <SelectValue placeholder="Prestador" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {optionsFor(color.sector).map((contractor) => (
                                        <SelectItem key={contractor.id} value={contractor.id}>{contractor.name}</SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                )}
                                {row.mode === 'contractor' && (
                                  <label className="text-[11px] text-muted-foreground">
                                    R$/par
                                    <Input
                                      inputMode="decimal"
                                      aria-label="R$/par"
                                      className={cn(
                                        'ml-1 h-8 w-24 font-mono text-xs',
                                        differs && 'border-amber-500',
                                      )}
                                      value={shownPrice}
                                      onChange={(event) => setRows(color.jobId, rows.map((item, i) => (
                                        i === index ? { ...item, price: event.target.value } : item
                                      )))}
                                    />
                                  </label>
                                )}
                                {row.mode === 'contractor' && quote.price != null && quote.source && (
                                  <span className="text-[11px] text-muted-foreground">
                                    Padrão {formatCurrency(quote.price)} · {launchPriceSourceLabel(quote.source)}
                                  </span>
                                )}
                                {row.mode === 'contractor' && row.contractorId && quote.price == null && (
                                  <span className="text-[11px] text-muted-foreground">
                                    Sem padrão nesta ficha. O valor fica só nesta OS.
                                  </span>
                                )}
                                {differs && (
                                  <span className="text-[11px] text-amber-700 dark:text-amber-400">
                                    Diferente do padrão. Vale só nesta OS. A ficha não muda.
                                  </span>
                                )}
                              </div>
                              <div className="flex gap-2 overflow-x-auto">
                                {buckets.map((bucket) => {
                                  const size = bucket.label;
                                  const cap = tamanhoRowCap(color.remaining, rows.map((item) => item.sizes), index, bucket);
                                  const typedQty = Math.min(Math.trunc(row.sizes[size] || 0), cap);
                                  return (
                                    <div key={size} className="flex w-[4.75rem] shrink-0 flex-col gap-1">
                                      <span className="text-center font-mono text-sm font-semibold text-foreground">
                                        {size}
                                      </span>
                                      <NumberInput
                                        aria-label={`${color.color} ${size}`}
                                        inputMode="numeric"
                                        decimals={0}
                                        min={0}
                                        max={cap}
                                        value={typedQty}
                                        disabled={cap === 0 && typedQty === 0}
                                        onClamp={(attempted) => setBlocked(`${color.color} ${size}: só há ${cap} pares neste saldo. O campo voltou para ${cap}. Tentativa ${attempted}.`)}
                                        onChange={(next) => {
                                          setBlocked(null);
                                          setRows(color.jobId, rows.map((item, i) => (
                                            i === index ? { ...item, sizes: { ...item.sizes, [size]: next } } : item
                                          )));
                                        }}
                                        className="h-11 px-1 text-center md:h-10"
                                      />
                                    </div>
                                  );
                                })}
                              </div>
                              {warning && (
                                <p className="text-xs text-amber-700 dark:text-amber-400">{warning}</p>
                              )}
                            </div>
                          );
                        })}
                        {blocked && <p role="alert" className="text-xs font-medium text-destructive">{blocked}</p>}
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-9"
                            onClick={() => setRows(color.jobId, [...rows, blankRow()])}
                          >
                            Outro prestador
                          </Button>
                          {sendable ? (
                            <Button
                              type="button"
                              size="sm"
                              className="h-9 gap-2"
                              disabled={sending}
                              onClick={() => openSend(color)}
                            >
                              <Truck className="h-3.5 w-3.5" />
                              Lançar e enviar ao prestador
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-9"
                              disabled={busyJob === color.jobId}
                              onClick={() => void reserve(color)}
                            >
                              Reservar divisão
                            </Button>
                          )}
                          <p className="text-xs text-muted-foreground">
                            {sendable
                              ? 'Cria a OS de cada prestador, registra o envio de hoje, baixa o kit do lote e anota o kit em poder do prestador numa só confirmação.'
                              : 'A OS desta cor nasce na aprovação do corte, uma por prestador e por lançamento.'}
                          </p>
                        </div>
                      </>
                    )}
                  </Panel>
                );
              })}
            </section>
          ))}
          {payload.colors.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Este pedido não tem costura nem aviamento no Ateliê.
            </p>
          )}
          <Panel flush className="space-y-2 p-4">
            <h2 className="text-sm font-semibold text-foreground">Com cada prestador</h2>
            {summary.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhuma parte enviada ainda.</p>
            ) : (
              <ul className="divide-y divide-border/60">
                {summary.map((line) => (
                  <li key={line.partId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div>
                      <p className="text-sm text-foreground">
                        {line.contractorName} · {line.color}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {sectorLabel(line.sector)}
                        {` · ${line.sent} enviados · ${line.received} recebidos · ${line.pending} pendentes`}
                        {line.serviceOrderNumber ? ` · ${line.serviceOrderNumber}` : ''}
                      </p>
                    </div>
                    {line.pending > 0 && (
                      <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => setReceipt(line)}>
                        Lançar recebimento
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      ) : null}
      <Dialog open={!!sendConfirm} onOpenChange={(next) => { if (!next && !sending) setSendConfirm(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="pr-8 text-base leading-tight">
              Lançar e enviar {sendConfirm?.color.color}
              {sendConfirm?.color.referenceCode ? ` · ${sendConfirm.color.referenceCode}` : ''}
            </DialogTitle>
            <DialogDescription>
              {sendConfirm ? `${sectorLabel(sendConfirm.color.sector)} · ${payload?.orderNumber ?? ''}` : ''}
            </DialogDescription>
          </DialogHeader>
          {sendConfirm && (
            <div className="space-y-3">
              <ul className="divide-y divide-border/60 rounded-md border border-border">
                {sendConfirm.plan.lines.map((line) => (
                  <li key={line.contractorId} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                    <span className="font-medium text-foreground">{line.contractorName}</span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {line.pairs} pares{canEditPrice ? ` · ${formatCurrency(line.price)}/par · ${formatCurrency(line.value)}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-sm text-foreground">
                Nesta confirmação o sistema cria {sendConfirm.plan.lines.length === 1 ? 'a OS' : `${sendConfirm.plan.lines.length} OS (uma por prestador)`},
                registra o envio de hoje de {sendConfirm.plan.pairs} pares, anota o kit em poder do prestador e abre a impressão da remessa.
                {canEditPrice ? ' O R$/par fica como padrão deste prestador nesta ficha.' : ''}
                {gradeTotal(sendConfirm.color.remaining) > sendConfirm.plan.pairs
                  ? ` Ficam ${gradeTotal(sendConfirm.color.remaining) - sendConfirm.plan.pairs} pares no saldo para outro envio.`
                  : ''}
              </p>
              {sendConfirm.kitPending ? (
                <div className="space-y-2 rounded-md border border-red-500/40 bg-red-500/10 p-3">
                  <p className="text-sm font-medium text-red-700 dark:text-red-400">
                    {kitShortageHeadline(sendConfirm.color.blockReason)}
                  </p>
                  <label className="flex items-start gap-2 text-xs text-foreground">
                    <Checkbox checked={kitAck} onCheckedChange={(v) => setKitAck(v === true)} aria-label="Confirmar envio com ressalva do kit" />
                    <span>
                      Confirmo o envio com ressalva. A falta fica registrada no lote e é baixada do estoque quando a nota de entrada
                      chegar. Nada entra no estoque sem nota.
                    </span>
                  </label>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  O kit deste lote está fechado: a napa já saiu no corte, e o que ainda faltar baixar da liberação do kit é baixado nesta mesma confirmação.
                </p>
              )}
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" className="h-9" disabled={sending} onClick={() => setSendConfirm(null)}>
              Voltar
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-9 gap-2"
              disabled={sending || (!!sendConfirm?.kitPending && !kitAck)}
              onClick={() => void confirmSend()}
            >
              {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Truck className="h-3.5 w-3.5" />}
              {sendConfirm?.kitPending ? 'Baixar o kit e enviar' : 'Enviar ao prestador'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AtelierReceiptDialog
        job={receiptJob}
        initialPartId={receipt?.partId ?? null}
        onClose={() => {
          setReceipt(null);
          void qc.invalidateQueries({ queryKey: ['atelier-order-launch'] });
        }}
      />
    </div>
  );
}
