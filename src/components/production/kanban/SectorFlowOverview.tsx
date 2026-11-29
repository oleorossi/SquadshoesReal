/**
 * Gestão · Setores — "Fluxo da fábrica" (DES-29).
 *
 * Topo da aba Setores: onde está travado (material × prestador × livre),
 * lead time das OPs e a esteira de setores na ordem do fluxo com WIP, fila em
 * dias, atrasadas, paradas e o primeiro dia com agenda. Clicar num setor foca
 * a fila logo abaixo. Somente leitura.
 */
import { ArrowRight, Clock, Package, Truck, CheckCircle } from '@phosphor-icons/react';
import { fmtDM } from '@/lib/sectorPanorama';
import { PRIORITY_CLASS, PRIORITY_LABEL, type BlockerGroup, type FlowStage, type Priority, type SectorFlowStats } from '@/lib/sectorFlow';

const BLOCKER_META: Record<BlockerGroup['kind'], { title: string; icon: typeof Package; tone: string; release: string }> = {
  material: { title: 'Aguardando material', icon: Package, tone: 'border-red-500/50 bg-red-500/5', release: 'material chega até' },
  prestador: { title: 'Aguardando prestador / Ateliê', icon: Truck, tone: 'border-amber-500/50 bg-amber-500/5', release: 'cabedal volta até' },
  livre: { title: 'Livre para produzir', icon: CheckCircle, tone: 'border-emerald-500/40 bg-emerald-500/5', release: '' },
};

export interface SectorFlowOverviewProps {
  stages: FlowStage[];
  blockers: BlockerGroup[];
  stats: SectorFlowStats | null | undefined;
  priorityCounts: Record<Priority, number>;
  /** Setores ligados fora do roteiro real das OPs abertas (sem uso ou só no prestador). */
  outOfFlow?: { sector: string; reason: 'prestador' | 'sem_uso'; ops: number }[];
  focusSector: string | null;
  onFocusSector: (sector: string | null) => void;
}

export function SectorFlowOverview({ stages, blockers, stats, priorityCounts, outOfFlow = [], focusSector, onFocusSector }: SectorFlowOverviewProps) {
  const withWork = stages.filter(s => s.pendingPairs > 0);
  const maxDays = Math.max(1, ...withWork.map(s => s.daysOfWork));
  // Gargalo de hoje: onde a fila em dias é maior; empate → o primeiro do fluxo.
  const top = withWork.reduce<FlowStage | null>((a, s) => (!a || s.daysOfWork > a.daysOfWork + 0.05 ? s : a), null);
  const blocked = blockers.filter(b => b.kind !== 'livre').reduce((a, b) => a + b.ops, 0);
  const totalOps = blockers.reduce((a, b) => a + b.ops, 0);
  const lead = stats?.lead_time ?? null;

  return (
    <section className="px-2 pb-3 md:px-3" aria-label="Fluxo da fábrica" data-testid="sector-flow-overview">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-bold uppercase tracking-wide">Fluxo da fábrica · onde está travado hoje</h2>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground" aria-label="Legenda de prioridade">
          {(['critica', 'alta', 'media', 'normal'] as Priority[]).map(p => (
            <span key={p} className="inline-flex items-center gap-1">
              <span className={`inline-block h-2.5 w-2.5 rounded-full ${PRIORITY_CLASS[p].dot}`} />
              {PRIORITY_LABEL[p]} <span className="font-mono">{priorityCounts[p]}</span>
            </span>
          ))}
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {blockers.map(b => {
          const meta = BLOCKER_META[b.kind];
          const Icon = meta.icon;
          return (
            <div key={b.kind} className={`rounded-md border px-3 py-2 ${b.ops > 0 ? meta.tone : 'border-border bg-card opacity-70'}`}>
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                <Icon className="h-3.5 w-3.5" /> {meta.title}
              </div>
              <div className="mt-0.5 font-mono text-lg font-bold">
                {b.ops} OP{b.ops === 1 ? '' : 's'} · {b.pairs.toLocaleString('pt-BR')} pares
              </div>
              <div className="text-[11px] text-muted-foreground">
                {b.kind !== 'livre' && b.releaseBy ? `${meta.release} ${fmtDM(b.releaseBy)}` : ''}
                {b.overdueContractor > 0 ? `${b.releaseBy ? ' · ' : ''}${b.overdueContractor} com prazo do prestador vencido` : ''}
                {b.kind === 'livre' && b.ops === 0 ? 'Nenhuma OP pode começar agora' : ''}
              </div>
            </div>
          );
        })}
        <div className="rounded-md border border-border bg-card px-3 py-2" title="Da criação da OP até a última etapa concluída, OPs finalizadas nos últimos 60 dias.">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            <Clock className="h-3.5 w-3.5" /> Lead time da OP ({lead?.window_days ?? 60} dias)
          </div>
          <div className="mt-0.5 font-mono text-lg font-bold">
            {lead?.median_days != null ? `${String(lead.median_days).replace('.', ',')} d mediana` : '—'}
          </div>
          <div className="text-[11px] text-muted-foreground">
            {lead?.avg_days != null ? `média ${String(lead.avg_days).replace('.', ',')} d · ${lead.ops} OPs` : 'sem dado'}
            {totalOps > 0 ? ` · ${blocked}/${totalOps} OPs travadas agora` : ''}
          </div>
        </div>
      </div>

      <ol className="mt-2 flex items-stretch gap-1 overflow-x-auto pb-1" aria-label="Setores na ordem do fluxo">
        {stages.map((s, i) => {
          const isTop = top?.sector === s.sector;
          const isFocus = focusSector === s.sector;
          const pct = Math.round((s.daysOfWork / maxDays) * 100);
          return (
            <li key={s.sector} className="flex shrink-0 items-stretch">
              {i > 0 && <ArrowRight className="mx-0.5 h-3 w-3 self-center text-muted-foreground" aria-hidden />}
              <button
                type="button"
                onClick={() => onFocusSector(isFocus ? null : s.sector)}
                aria-pressed={isFocus}
                title={`${s.sector}: ${s.wipOps} OPs agora (${s.wipPairs.toLocaleString('pt-BR')} pares) · ${s.pendingPairs.toLocaleString('pt-BR')} pares a passar · ${s.daysOfWork.toFixed(1)} dias na capacidade de ${s.capacity}/dia`}
                className={`flex w-32 flex-col rounded-md border px-2 py-1.5 text-left text-[11px] ${isFocus ? 'border-foreground ring-1 ring-foreground' : isTop ? 'border-red-500/60 bg-red-500/5' : s.pendingPairs === 0 ? 'border-border bg-muted/30 text-muted-foreground' : 'border-border bg-card'}`}
              >
                <span className="truncate font-bold uppercase tracking-wide">{s.sector}</span>
                <span className="font-mono">
                  {s.wipOps > 0 ? <strong>{s.wipOps} OP · {s.wipPairs.toLocaleString('pt-BR')} p</strong> : <span className="text-muted-foreground">0 agora</span>}
                </span>
                <span className="font-mono text-muted-foreground">{s.pendingPairs.toLocaleString('pt-BR')} a passar</span>
                <span className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
                  <span className={`block h-full ${isTop ? 'bg-red-500' : s.daysOfWork >= 5 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} />
                </span>
                <span className="font-mono">{s.daysOfWork.toFixed(1)} d de fila</span>
                <span className="mt-0.5 flex flex-wrap gap-1">
                  {s.lateOps > 0 && <span className="rounded bg-red-500/15 px-1 font-semibold text-red-600 dark:text-red-400">{s.lateOps} atras.</span>}
                  {s.stalledOps > 0 && <span className="rounded bg-orange-500/15 px-1 font-semibold text-orange-600 dark:text-orange-400">{s.stalledOps} parada{s.stalledOps === 1 ? '' : 's'}</span>}
                  {s.blockedOps > 0 && <span className="rounded bg-amber-500/15 px-1 font-semibold text-amber-600 dark:text-amber-400">{s.blockedOps} travada{s.blockedOps === 1 ? '' : 's'}</span>}
                </span>
                {s.idleThisWeek && (
                  <span className="mt-0.5 text-[10px] text-muted-foreground">sem agenda nesta semana{s.firstScheduled ? ` · começa ${fmtDM(s.firstScheduled)}` : ''}</span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
      {outOfFlow.length > 0 && (
        <p className="mt-1 text-[11px] text-muted-foreground" title="Só aparecem os setores do roteiro das OPs abertas. O cadastro de setores não muda.">
          Fora do fluxo agora: {outOfFlow.map(o => o.reason === 'prestador'
            ? `${o.sector} (no prestador em ${o.ops} OP${o.ops === 1 ? '' : 's'})`
            : `${o.sector} (sem OP aberta)`).join(' · ')}
        </p>
      )}
    </section>
  );
}

export default SectorFlowOverview;
