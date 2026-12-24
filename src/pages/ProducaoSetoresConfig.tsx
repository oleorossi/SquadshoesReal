import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { Card, CardContent } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Panel } from '@/components/ui/panel';
import { StatCard, StatGrid } from '@/components/ui/stat-card';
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
import {
  DotsSixVertical as GripVertical,
  Factory,
  Users,
  ArrowsCounterClockwise as RefreshCw,
  Info,
  Clock,
  FloppyDisk,
  Warning,
} from '@phosphor-icons/react';
import {
  useSectorSettings, useUpdateSectorSetting, useRecomputeSchedule,
  useLastEngineRun, useEnsureFreshSchedule, useSaveSectorCapacityBatch,
  type SectorSetting,
} from '@/hooks/useProductionEngine';
import { useCan } from '@/hooks/useAccessControl';
import { useIsMobile } from '@/hooks/use-mobile';
import { toast } from 'sonner';
import { SectorTeamPanel } from '@/components/production/SectorTeamPanel';
import { PlanningCapacityComparison } from '@/components/production/PlanningCapacityComparison';
import {
  useCapacityParameters,
  useMotorQueuePairs,
  useRecentPointingStats,
  useSectorMinutesDefault,
  useSectorTeamRows,
} from '@/hooks/useSectorRealCapacity';
import { assertCapacityParams, updateCapacityParameters } from '@/services/capacityService';
import { useQueryClient } from '@tanstack/react-query';
import { cn, formatNumber } from '@/lib/utils';
import {
  daysToDrainQueue,
  draftFromSector,
  findBottleneck,
  isGenericDailyCapacity,
  lookupMinutesPerPair,
  paramsDraftChanged,
  parseDecimal,
  parseSectorDraft,
  sectorDraftChanged,
  storedTeamMissing,
  theoreticalPairsPerDay,
  type SectorCapacityDraft,
} from '@/lib/sectorRealCapacity';
import type { CapacityParameters } from '@/types/capacity';

const OFFSET_VIA_ATELIER = new Set(['Costura Cabedal', 'Aviamento']);

function paramsFromSaved(params: CapacityParameters | null | undefined) {
  return {
    journey_minutes: params ? String(params.journey_minutes) : '',
    efficiency_pct: params ? String(params.efficiency_pct) : '',
    working_days_per_month: params ? String(params.working_days_per_month) : '',
  };
}

/**
 * Tela SETORES — capacidade real por setor. Edição em rascunho, salvar em lote,
 * referências (teórico, apontamento, gargalo) sem sobrescrever sozinho.
 */
export default function ProducaoSetoresConfig() {
  const qc = useQueryClient();
  const isPhone = useIsMobile();
  const { data: sectors = [], isLoading, isError, error, refetch } = useSectorSettings();
  const update = useUpdateSectorSetting();
  const saveBatch = useSaveSectorCapacityBatch();
  const recompute = useRecomputeSchedule();
  const { data: lastRun } = useLastEngineRun();
  const canEdit = useCan('/producao/setores').canEdit;
  useEnsureFreshSchedule();

  const paramsQuery = useCapacityParameters();
  const minutesQuery = useSectorMinutesDefault();
  const teamQuery = useSectorTeamRows();
  const pointingQuery = useRecentPointingStats();
  const queueQuery = useMotorQueuePairs();

  const [drafts, setDrafts] = useState<Record<string, SectorCapacityDraft>>({});
  const [paramsDraft, setParamsDraft] = useState(paramsFromSaved(null));
  const [dragSector, setDragSector] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [recalcOpen, setRecalcOpen] = useState(false);

  useEffect(() => {
    if (!sectors.length) return;
    setDrafts((prev) => {
      const next = { ...prev };
      for (const row of sectors) {
        if (!next[row.sector] || !sectorDraftChanged(row, next[row.sector])) {
          next[row.sector] = draftFromSector(row);
        }
      }
      return next;
    });
  }, [sectors]);

  useEffect(() => {
    if (!paramsQuery.data) return;
    setParamsDraft((prev) => {
      const empty = prev.journey_minutes === '' && prev.efficiency_pct === '' && prev.working_days_per_month === '';
      if (empty || !paramsDraftChanged(paramsQuery.data, prev)) return paramsFromSaved(paramsQuery.data);
      return prev;
    });
  }, [paramsQuery.data]);

  const ordered = useMemo(
    () => [...sectors].sort((a, b) => a.flow_order - b.flow_order),
    [sectors],
  );

  const teamBySector = useMemo(() => {
    const map = new Map((teamQuery.data ?? []).map((row) => [row.sector, row]));
    return map;
  }, [teamQuery.data]);

  const dirtySectors = ordered.filter((row) => drafts[row.sector] && sectorDraftChanged(row, drafts[row.sector]));
  const paramsDirty = paramsDraftChanged(paramsQuery.data, paramsDraft);
  const dirty = dirtySectors.length > 0 || paramsDirty;

  const liveCapacities = ordered.map((row) => {
    const draft = drafts[row.sector];
    const parsed = draft ? parseDecimal(draft.daily_capacity_pairs) : row.daily_capacity_pairs;
    return {
      sector: row.sector,
      enabled: draft?.enabled ?? row.enabled,
      daily_capacity_pairs: parsed && parsed > 0 ? Math.round(parsed) : row.daily_capacity_pairs,
    };
  });
  const bottleneck = findBottleneck(liveCapacities);
  const drainDays = daysToDrainQueue(queueQuery.data?.pairs ?? null, bottleneck?.capacity ?? null);
  const genericCount = liveCapacities.filter((row) => row.enabled && isGenericDailyCapacity(row.daily_capacity_pairs)).length;
  const missingTeam = ordered.filter((row) => {
    const team = teamBySector.get(row.sector);
    return storedTeamMissing(row) && (team?.origem === 'nao_informado' || !team);
  }).length;

  const parsedParams = {
    journey_minutes: parseDecimal(paramsDraft.journey_minutes) ?? Number(paramsQuery.data?.journey_minutes ?? 540),
    efficiency_pct: parseDecimal(paramsDraft.efficiency_pct) ?? Number(paramsQuery.data?.efficiency_pct ?? 85),
    working_days_per_month: parseDecimal(paramsDraft.working_days_per_month) ?? Number(paramsQuery.data?.working_days_per_month ?? 22),
  };

  const handleDrop = async (targetSector: string) => {
    if (!dragSector || dragSector === targetSector) return;
    const list = [...ordered];
    const fromIdx = list.findIndex((s) => s.sector === dragSector);
    const toIdx = list.findIndex((s) => s.sector === targetSector);
    if (fromIdx < 0 || toIdx < 0) return;
    const [moved] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, moved);
    setDragSector(null);
    try {
      await Promise.all(
        list.map((s, i) => {
          const newOrder = (i + 1) * 10;
          return s.flow_order === newOrder
            ? Promise.resolve()
            : update.mutateAsync({ sector: s.sector, flow_order: newOrder });
        }),
      );
    } catch {
      // toast de erro já emitido pela mutation
    }
  };

  const patchDraft = (sector: string, patch: Partial<SectorCapacityDraft>) => {
    setDrafts((prev) => ({ ...prev, [sector]: { ...prev[sector], ...patch } }));
  };

  const applyTheoretical = (sector: string, value: number) => {
    patchDraft(sector, { daily_capacity_pairs: String(Math.round(value)) });
  };

  const validateAll = (): string | null => {
    for (const row of dirtySectors) {
      const parsed = parseSectorDraft(row.sector, drafts[row.sector]);
      if (parsed.ok === false) return parsed.error;
    }
    if (paramsDirty) {
      try {
        assertCapacityParams({
          journey_minutes: parseDecimal(paramsDraft.journey_minutes) ?? undefined,
          efficiency_pct: parseDecimal(paramsDraft.efficiency_pct) ?? undefined,
          working_days_per_month: parseDecimal(paramsDraft.working_days_per_month) ?? undefined,
        });
      } catch (e) {
        return e instanceof Error ? e.message : 'Parâmetros inválidos';
      }
      if (
        parseDecimal(paramsDraft.journey_minutes) == null
        || parseDecimal(paramsDraft.efficiency_pct) == null
        || parseDecimal(paramsDraft.working_days_per_month) == null
      ) {
        return 'Preencha jornada, eficiência e dias úteis.';
      }
    }
    return null;
  };

  const requestSave = () => {
    const problem = validateAll();
    if (problem) {
      toast.error(problem);
      return;
    }
    if (!dirty) {
      toast.message('Nada pendente para salvar.');
      return;
    }
    setConfirmOpen(true);
  };

  const confirmSave = async () => {
    const changes = [];
    for (const row of dirtySectors) {
      const parsed = parseSectorDraft(row.sector, drafts[row.sector]);
      if (parsed.ok === false) {
        toast.error(parsed.error);
        return;
      }
      changes.push({ sector: row.sector, ...parsed.value });
    }
    try {
      if (changes.length) await saveBatch.mutateAsync(changes);
      if (paramsDirty) {
        await updateCapacityParameters({
          journey_minutes: Number(parseDecimal(paramsDraft.journey_minutes)),
          efficiency_pct: Number(parseDecimal(paramsDraft.efficiency_pct)),
          working_days_per_month: Number(parseDecimal(paramsDraft.working_days_per_month)),
        });
        qc.invalidateQueries({ queryKey: ['capacity-parameters'] });
        qc.invalidateQueries({ queryKey: ['model-productivity'] });
        toast.success('Parâmetros de capacidade salvos.');
      }
      setConfirmOpen(false);
      setRecalcOpen(true);
    } catch {
      // toasts já emitidos
    }
  };

  if (isError) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-destructive">Não foi possível ler a capacidade dos setores.</p>
        <p className="text-xs text-muted-foreground">{error instanceof Error ? error.message : 'Falha de rede'}</p>
        <Button variant="outline" className="h-9" onClick={() => refetch()}>Tentar de novo</Button>
      </div>
    );
  }

  return (
    <div className="space-y-5 page-enter pb-24">
      <EditorialPageHeader
        sectionLabel="PRODUÇÃO · SETORES"
        title="Capacidade real por setor"
        description="A capacidade em pares/dia é a regra do motor. Teórico, média e pico são só referência — nada é aplicado sozinho. Salvar em lote pede confirmação."
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" className="h-9 gap-2" asChild>
              <Link to="/atelie">
                <Clock className="h-4 w-4" />
                Ateliê
              </Link>
            </Button>
            <Button
              variant="outline"
              className="h-9 gap-2"
              onClick={() => recompute.mutate()}
              disabled={recompute.isPending || !canEdit}
            >
              <RefreshCw className={`h-4 w-4 ${recompute.isPending ? 'animate-spin' : ''}`} />
              Recalcular fila
            </Button>
          </div>
        }
      />

      {lastRun && (
        <p className="text-xs text-muted-foreground flex items-center gap-1.5">
          <Info className="h-3.5 w-3.5" />
          Último recálculo: {new Date(lastRun.ran_at).toLocaleString('pt-BR')} ·{' '}
          {lastRun.queue_size} OPs · {lastRun.scheduled_pairs?.toLocaleString('pt-BR')} pares-etapa ·{' '}
          {lastRun.duration_ms}ms · gatilho: {lastRun.triggered_by}
        </p>
      )}

      {isPhone ? (
        <PhoneCapacityNotice
          loading={isLoading}
          sectors={ordered}
          genericCount={genericCount}
          missingTeam={missingTeam}
        />
      ) : (
        <>
          <StatGrid>
            <StatCard
              label="Capacidade genérica"
              value={genericCount}
              unit="setores"
              hint="ainda em 600 pares/dia"
              tone={genericCount > 0 ? 'warning' : 'success'}
              icon={Warning}
            />
            <StatCard
              label="Sem equipe"
              value={missingTeam}
              unit="setores"
              hint="sem headcount e sem RH"
              tone={missingTeam > 0 ? 'warning' : 'success'}
              icon={Users}
            />
            <StatCard
              label="Gargalo"
              value={bottleneck ? formatNumber(bottleneck.capacity, 0) : '—'}
              unit="pares/dia"
              hint={bottleneck
                ? (bottleneck.tied
                  ? `${bottleneck.sectors.length} setores empatados`
                  : bottleneck.sectors[0])
                : 'sem setor ativo'}
              tone="primary"
              icon={Factory}
            />
            <StatCard
              label="Fila do motor"
              value={queueQuery.data ? formatNumber(queueQuery.data.pairs, 0) : '—'}
              unit="pares"
              hint={drainDays == null
                ? 'aguardando fila e gargalo'
                : `${drainDays} dia${drainDays === 1 ? '' : 's'} úteis no gargalo`}
            />
          </StatGrid>

          {genericCount > 0 && (
            <div className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
              {genericCount} setor{genericCount === 1 ? '' : 'es'} ainda usa{genericCount === 1 ? '' : 'm'} 600 pares/dia.
              Esse valor genérico distorce as datas do motor. Ajuste com a referência ao lado e salve em lote.
            </div>
          )}

          <Panel
            eyebrow="Fábrica"
            title="Parâmetros globais"
            subtitle="Jornada, eficiência e dias úteis entram só no cálculo teórico. O motor de datas continua lendo pares/dia."
          >
            <div className="grid gap-3 sm:grid-cols-3">
              {[
                { key: 'journey_minutes' as const, label: 'Jornada', unit: 'min/dia' },
                { key: 'efficiency_pct' as const, label: 'Eficiência', unit: '%' },
                { key: 'working_days_per_month' as const, label: 'Dias úteis', unit: 'dias/mês' },
              ].map((field) => (
                <label key={field.key} className="space-y-1">
                  <span className="text-xs text-muted-foreground">{field.label}</span>
                  <div className="flex items-center gap-2">
                    <Input
                      inputMode="decimal"
                      aria-label={`${field.label} (${field.unit})`}
                      className="h-11 font-mono text-right"
                      value={paramsDraft[field.key]}
                      disabled={!canEdit || paramsQuery.isLoading}
                      onChange={(e) => setParamsDraft((prev) => ({ ...prev, [field.key]: e.target.value }))}
                    />
                    <span className="w-16 text-[11px] text-muted-foreground">{field.unit}</span>
                  </div>
                </label>
              ))}
            </div>
            {paramsQuery.isError && (
              <p className="mt-2 text-xs text-destructive">Os parâmetros globais não carregaram.</p>
            )}
          </Panel>

          {isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-28 w-full" />)}
            </div>
          ) : (
            <div className="space-y-2">
              {ordered.map((s, idx) => (
                <SectorCapacityCard
                  key={s.sector}
                  sector={s}
                  index={idx}
                  draft={drafts[s.sector] ?? draftFromSector(s)}
                  dirty={!!drafts[s.sector] && sectorDraftChanged(s, drafts[s.sector])}
                  canEdit={canEdit}
                  dragging={dragSector === s.sector}
                  team={teamBySector.get(s.sector)}
                  minutes={lookupMinutesPerPair(s.sector, minutesQuery.data ?? [])}
                  params={parsedParams}
                  pointing={pointingQuery.data?.[s.sector]}
                  pointingFailed={pointingQuery.isError}
                  bottleneck={!!bottleneck?.sectors.includes(s.sector)}
                  onDraft={(patch) => patchDraft(s.sector, patch)}
                  onApplyTheoretical={applyTheoretical}
                  onDragStart={() => setDragSector(s.sector)}
                  onDragEnd={() => setDragSector(null)}
                  onDrop={() => handleDrop(s.sector)}
                />
              ))}
            </div>
          )}
        </>
      )}

      {!isPhone && (
        <>
          <Card>
            <CardContent className="pt-5">
              <h2 className="display text-sm uppercase tracking-wide mb-3">Equipe por setor</h2>
              <SectorTeamPanel />
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-5">
              <h2 className="display text-sm uppercase tracking-wide mb-3">Capacidade do Planejamento — hoje × derivada</h2>
              <PlanningCapacityComparison />
            </CardContent>
          </Card>
        </>
      )}

      <p className="text-xs text-muted-foreground">
        “Lançamento por numeração” pede a grade na janela de apontamento. Setores
        marcados com ‖ rodam em paralelo. A ordem daqui define o fluxo da OP sem
        ficha preenchida. “Dias antes” antecipa o setor no planejamento; Costura
        Cabedal e Aviamento seguem a agenda do Ateliê. O chão (apontamento) não muda.
      </p>

      {canEdit && !isPhone && dirty && (
        <div className="fixed inset-x-0 bottom-16 z-30 border-t border-border bg-background/95 px-4 py-3 backdrop-blur md:bottom-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm">
              {dirtySectors.length > 0 && (
                <span>{dirtySectors.length} setor{dirtySectors.length === 1 ? '' : 'es'} com alteração pendente. </span>
              )}
              {paramsDirty && <span>Parâmetros globais alterados. </span>}
              Nada foi gravado ainda.
            </p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="h-11"
                onClick={() => {
                  setDrafts(Object.fromEntries(sectors.map((row) => [row.sector, draftFromSector(row)])));
                  setParamsDraft(paramsFromSaved(paramsQuery.data));
                }}
              >
                Descartar
              </Button>
              <Button className="h-11 gap-2" onClick={requestSave} disabled={saveBatch.isPending}>
                <FloppyDisk className="h-4 w-4" />
                Salvar em lote
              </Button>
            </div>
          </div>
        </div>
      )}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Salvar a capacidade dos setores?</AlertDialogTitle>
            <AlertDialogDescription>
              {dirtySectors.length} setor{dirtySectors.length === 1 ? '' : 'es'}
              {paramsDirty ? ' e os parâmetros globais' : ''} serão gravados.
              Referências teóricas e apontamentos não entram sozinhas. O motor automático continua desligado.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="max-h-40 overflow-y-auto text-sm text-muted-foreground">
            {dirtySectors.map((row) => (
              <li key={row.sector}>• {row.sector}</li>
            ))}
          </ul>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={confirmSave} disabled={saveBatch.isPending}>
              Confirmar e salvar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={recalcOpen} onOpenChange={setRecalcOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Recalcular as datas da fila?</AlertDialogTitle>
            <AlertDialogDescription>
              A capacidade foi salva. O motor automático permanece desligado.
              Recalcular agora atualiza as datas previstas com os novos pares/dia.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Agora não</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => recompute.mutate()}
              disabled={recompute.isPending}
            >
              Recalcular fila
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function PhoneCapacityNotice({
  loading,
  sectors,
  genericCount,
  missingTeam,
}: {
  loading: boolean;
  sectors: SectorSetting[];
  genericCount: number;
  missingTeam: number;
}) {
  return (
    <div className="space-y-3">
      <div className="rounded-md border border-border bg-muted/40 px-3 py-3 text-sm">
        No iPhone esta tela só mostra o essencial. Para ajustar capacidade, equipe e parâmetros, use o iPad ou o computador.
      </div>
      {(genericCount > 0 || missingTeam > 0) && (
        <p className="text-xs text-muted-foreground">
          {genericCount > 0 && <>{genericCount} setor{genericCount === 1 ? '' : 'es'} ainda em 600 pares/dia. </>}
          {missingTeam > 0 && <>{missingTeam} sem equipe cadastrada.</>}
        </p>
      )}
      {loading ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {sectors.map((s) => (
            <li key={s.sector} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span>{s.sector}</span>
              <span className="font-mono tabular-nums">{s.daily_capacity_pairs} pares/dia</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SectorCapacityCard({
  sector: s,
  index,
  draft,
  dirty,
  canEdit,
  dragging,
  team,
  minutes,
  params,
  pointing,
  pointingFailed,
  bottleneck,
  onDraft,
  onApplyTheoretical,
  onDragStart,
  onDragEnd,
  onDrop,
}: {
  sector: SectorSetting;
  index: number;
  draft: SectorCapacityDraft;
  dirty: boolean;
  canEdit: boolean;
  dragging: boolean;
  team?: { valor: number | null; origem: string; rh_count: number };
  minutes: number | null;
  params: { journey_minutes: number; efficiency_pct: number };
  pointing?: {
    days: number;
    average: number;
    peak: number;
    shortSample: boolean;
    batchClone: boolean;
    clonePeers: string[];
  };
  pointingFailed: boolean;
  bottleneck: boolean;
  onDraft: (patch: Partial<SectorCapacityDraft>) => void;
  onApplyTheoretical: (sector: string, value: number) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDrop: () => void;
}) {
  const draftTeam = parseDecimal(draft.headcount);
  const teamForCalc = draftTeam != null ? draftTeam : (team?.valor ?? null);
  const theoretical = theoreticalPairsPerDay(teamForCalc, minutes, params);
  const generic = isGenericDailyCapacity(parseDecimal(draft.daily_capacity_pairs) ?? s.daily_capacity_pairs);
  const missingStoredTeam = storedTeamMissing(s) && (team?.origem === 'nao_informado' || draft.headcount.trim() === '');

  return (
    <Card
      className={cn(
        'transition-opacity',
        dragging && 'opacity-40',
        !draft.enabled && 'bg-muted/30',
        dirty && 'border-primary/50',
        bottleneck && 'ring-1 ring-primary/40',
      )}
      draggable={canEdit}
      onDragStart={(e) => {
        onDragStart();
        e.dataTransfer.setData('text/sector', s.sector);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragEnd={onDragEnd}
      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }}
      onDrop={(e) => { e.preventDefault(); onDrop(); }}
    >
      <CardContent className="space-y-3 p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-muted-foreground" />}
          <span className="w-6 font-mono text-xs text-muted-foreground">{String(index + 1).padStart(2, '0')}</span>
          <Factory className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className={cn('text-sm font-semibold', !draft.enabled && 'text-muted-foreground line-through')}>
            {s.sector}
          </span>
          {s.parallel_group && (
            <Badge variant="outline" className="text-[10px] uppercase">‖ {s.parallel_group}</Badge>
          )}
          {generic && <Badge variant="warning-soft">padrão 600</Badge>}
          {missingStoredTeam && <Badge variant="warning-soft">sem equipe</Badge>}
          {storedTeamMissing(s) && team?.origem === 'rh' && (
            <Badge variant="info">equipe só no RH</Badge>
          )}
          {bottleneck && <Badge variant="destructive-soft">gargalo</Badge>}
          {dirty && <Badge variant="outline">pendente</Badge>}
        </div>

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <label className="space-y-1">
            <span className="text-[11px] text-muted-foreground">Capacidade</span>
            <div className="flex items-center gap-1.5">
              <Input
                inputMode="numeric"
                aria-label={`Capacidade de ${s.sector} em pares por dia`}
                className="h-11 w-full font-mono text-right"
                value={draft.daily_capacity_pairs}
                disabled={!canEdit}
                onChange={(e) => onDraft({ daily_capacity_pairs: e.target.value })}
              />
              <span className="shrink-0 text-[11px] text-muted-foreground">pares/dia</span>
            </div>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-muted-foreground">
              Equipe {team?.origem === 'rh' ? '· RH' : team?.origem === 'manual' ? '· manual' : ''}
            </span>
            <div className="flex items-center gap-1.5">
              <Input
                inputMode="decimal"
                aria-label={`Equipe de ${s.sector}`}
                placeholder={team?.rh_count ? String(team.rh_count) : '—'}
                className="h-11 w-full font-mono text-right"
                value={draft.headcount}
                disabled={!canEdit}
                onChange={(e) => onDraft({ headcount: e.target.value })}
              />
              <span className="shrink-0 text-[11px] text-muted-foreground">pessoas</span>
            </div>
          </label>

          {OFFSET_VIA_ATELIER.has(s.sector) ? (
            <div className="space-y-1">
              <span className="text-[11px] text-muted-foreground">Antecipação</span>
              <p className="flex h-11 items-center text-xs text-muted-foreground">
                Agenda no{' '}
                <Link to="/atelie" className="ml-1 text-foreground underline-offset-2 hover:underline">Ateliê</Link>
              </p>
            </div>
          ) : (
            <label className="space-y-1">
              <span className="text-[11px] text-muted-foreground">Dias antes</span>
              <Input
                inputMode="numeric"
                aria-label={`Dias de antecipação de ${s.sector}`}
                className="h-11 font-mono text-right"
                value={draft.start_offset_days}
                disabled={!canEdit}
                onChange={(e) => onDraft({ start_offset_days: e.target.value })}
              />
            </label>
          )}

          <div className="flex flex-col justify-end gap-2">
            <label className="flex min-h-11 items-center gap-2 text-xs">
              <Switch
                checked={draft.pays_by_pair}
                disabled={!canEdit}
                onCheckedChange={(v) => onDraft({ pays_by_pair: v })}
              />
              Paga por par
            </label>
            <label className="flex min-h-11 items-center gap-2 text-xs">
              <Switch
                checked={draft.pays_by_difficulty}
                disabled={!canEdit || !draft.pays_by_pair}
                onCheckedChange={(v) => onDraft({ pays_by_difficulty: v })}
              />
              Separa dificuldade
            </label>
          </div>
        </div>

        <div className="grid gap-2 rounded-md bg-muted/40 px-3 py-2 text-xs text-muted-foreground md:grid-cols-2">
          <div>
            <span className="font-medium text-foreground">Teórico: </span>
            {theoretical == null
              ? 'sem equipe ou sem min/par para calcular'
              : `${formatNumber(theoretical, 0)} pares/dia · ${formatNumber(minutes ?? 0, 2)} min/par`}
            {theoretical != null && canEdit && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="ml-2 h-8"
                onClick={() => onApplyTheoretical(s.sector, theoretical)}
              >
                Aplicar cálculo
              </Button>
            )}
          </div>
          <div>
            <span className="font-medium text-foreground">Apontado: </span>
            {pointingFailed
              ? 'não leu os apontamentos'
              : !pointing
                ? 'sem lançamento recente'
                : `média ${formatNumber(pointing.average, 0)} · pico ${formatNumber(pointing.peak, 0)} · ${pointing.days} dia${pointing.days === 1 ? '' : 's'}`}
            {pointing?.shortSample && <span className="ml-1 text-warning">amostra curta</span>}
            {pointing?.batchClone && (
              <span className="ml-1 text-warning">
                mesmos dias/totais de {pointing.clonePeers.slice(0, 3).join(', ')}
                {pointing.clonePeers.length > 3 ? '…' : ''} — possível lançamento em lote
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <label className="flex min-h-11 items-center gap-1.5 text-xs text-muted-foreground">
            <Switch
              checked={draft.check_prev_sector_limit}
              onCheckedChange={(v) => onDraft({ check_prev_sector_limit: v })}
              disabled={!canEdit}
            />
            Limite do setor anterior
          </label>
          <label className="flex min-h-11 items-center gap-1.5 text-xs text-muted-foreground">
            <Switch
              checked={draft.check_material_reserved}
              onCheckedChange={(v) => onDraft({ check_material_reserved: v })}
              disabled={!canEdit}
            />
            Material reservado
          </label>
          <label className="flex min-h-11 items-center gap-1.5 text-xs text-muted-foreground">
            <span className="shrink-0">Lançamento</span>
            <Select
              value={draft.point_by_size_mode}
              onValueChange={(value) => {
                const mode = value === 'knife_range' || value === 'size' ? value : 'total';
                onDraft({ point_by_size_mode: mode });
              }}
              disabled={!canEdit}
            >
              <SelectTrigger className="h-11 w-[9.5rem] text-xs" aria-label={`Lançamento de ${s.sector}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="total">Total de pares</SelectItem>
                <SelectItem value="size">Por numeração</SelectItem>
                <SelectItem value="knife_range">Faixa P/M/G</SelectItem>
              </SelectContent>
            </Select>
          </label>
          <label className="ml-auto flex min-h-11 items-center gap-1.5 text-xs font-medium">
            <Switch
              checked={draft.enabled}
              onCheckedChange={(v) => onDraft({ enabled: v })}
              disabled={!canEdit}
            />
            {draft.enabled ? 'Ativo' : 'Inativo'}
          </label>
        </div>

        <Input
          placeholder="Equipe / observações do setor (informativo)..."
          aria-label={`Observações de ${s.sector}`}
          value={draft.team_notes}
          disabled={!canEdit}
          onChange={(e) => onDraft({ team_notes: e.target.value })}
          className="h-11 text-xs"
        />
      </CardContent>
    </Card>
  );
}
