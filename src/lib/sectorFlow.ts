// =============================================================================
// Gestão · Setores — fluxo da fábrica (DES-29).
//
// Funções puras sobre o panorama (get_sector_panorama) + estatísticas leves
// (get_sector_flow_stats). Nada aqui consulta o banco: a tela junta os dois
// resultados e estes helpers devolvem o que desenhar.
//
//   • buildFlowStages  — WIP por setor na ordem do fluxo (OPs e pares AGORA,
//                        pares que ainda vão passar, dias de fila, atrasadas,
//                        paradas e o primeiro dia com agenda).
//   • buildBlockers    — "onde está travado": material, prestador/Ateliê ou
//                        livre para produzir, em OPs e pares.
//   • stalledDaysOf    — dias úteis sem movimento real (apontamento/etapa).
//   • priorityOf       — cor de prioridade única para cards e listas.
// =============================================================================
import type { OpFlags, PanoramaOp, PanoramaScheduleRow, PanoramaSector } from '@/lib/sectorPanorama';
import { addDaysISO, workdaysBetween } from '@/lib/sectorPanorama';

/** Dias úteis sem movimento a partir dos quais a OP conta como parada. */
export const STALLED_WORKDAYS = 3;

export interface FlowOpStat {
  order_id: string;
  created_at: string | null;
  last_movement_at: string | null;
  pointings: number;
}

export interface SectorFlowStats {
  generated_at: string;
  ops: FlowOpStat[];
  lead_time: { window_days: number; ops: number; median_days: number | null; avg_days: number | null } | null;
}

export type Priority = 'critica' | 'alta' | 'media' | 'normal';

export const PRIORITY_LABEL: Record<Priority, string> = {
  critica: 'Crítica',
  alta: 'Alta',
  media: 'Atenção',
  normal: 'No prazo',
};

/** Classes de cor (tokens do Tailwind já usados na Central). */
export const PRIORITY_CLASS: Record<Priority, { border: string; dot: string; text: string }> = {
  critica: { border: 'border-l-red-500', dot: 'bg-red-500', text: 'text-red-600 dark:text-red-400' },
  alta: { border: 'border-l-orange-500', dot: 'bg-orange-500', text: 'text-orange-600 dark:text-orange-400' },
  media: { border: 'border-l-amber-400', dot: 'bg-amber-400', text: 'text-amber-600 dark:text-amber-400' },
  normal: { border: 'border-l-emerald-500', dot: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400' },
};

function isoDay(ts: string | null | undefined): string | null {
  return ts ? ts.slice(0, 10) : null;
}

/**
 * Dias úteis desde o último movimento real da OP (ou desde que ela existe,
 * se nunca foi apontada). `null` = sem dado (RPC ausente) — não marca parada.
 */
export function stalledDaysOf(stat: FlowOpStat | undefined, today: string): number | null {
  if (!stat) return null;
  const from = isoDay(stat.last_movement_at) ?? isoDay(stat.created_at);
  if (!from || from >= today) return 0;
  // Dias úteis DEPOIS do movimento e antes de hoje (hoje ainda não acabou).
  return workdaysBetween(addDaysISO(from, 1), today).length;
}

/**
 * Prioridade única:
 *  • crítica — atrasada E travada (material/prestador) ou urgente do motor;
 *  • alta    — atrasada, ou parada há STALLED_WORKDAYS+ dias úteis;
 *  • atenção — prazo de faturamento em até 3 dias úteis, ou travada;
 *  • no prazo — o resto.
 */
export function priorityOf(op: PanoramaOp, f: OpFlags | undefined, stalledDays: number | null, today: string): Priority {
  const blocked = !!f && (f.waitingAtelier || f.waitingMaterial);
  const late = !!f?.late || (op.late_days ?? 0) > 0;
  if ((late && blocked) || f?.urgent) return 'critica';
  if (late || (stalledDays ?? 0) >= STALLED_WORKDAYS) return 'alta';
  const due = op.motor?.billing_anchor ?? op.due_date;
  if (due && (due <= today || workdaysBetween(today, due).length <= 3)) return 'media';
  if (blocked) return 'media';
  return 'normal';
}

export interface FlowStage {
  sector: string;
  parallelGroup: string | null;
  capacity: number;
  /** OPs com este setor como etapa ATUAL. */
  wipOps: number;
  wipPairs: number;
  /** Pares que ainda vão passar por aqui (todas as OPs abertas). */
  pendingPairs: number;
  /** Dias de trabalho na capacidade/dia (pendingPairs ÷ capacidade). */
  daysOfWork: number;
  lateOps: number;
  stalledOps: number;
  blockedOps: number;
  /** Primeiro dia com agenda do motor neste setor (≥ hoje). */
  firstScheduled: string | null;
  /** Sem nada agendado nos próximos 5 dias úteis, mas com pares a passar. */
  idleThisWeek: boolean;
}

export function buildFlowStages(
  sectors: PanoramaSector[],
  ops: PanoramaOp[],
  flags: Map<string, OpFlags>,
  schedule: PanoramaScheduleRow[],
  stalled: Map<string, number | null>,
  today: string,
  /** OPs que definem o roteiro (sem filtros da tela). Padrão: `ops`. */
  routeOps?: PanoramaOp[],
): FlowStage[] {
  const week = new Set(workdaysBetween(today, addDaysISO(today, 7)));
  const first = new Map<string, string>();
  const weekLoad = new Map<string, number>();
  for (const r of schedule) {
    if (r.date < today) continue;
    const cur = first.get(r.sector);
    if (!cur || r.date < cur) first.set(r.sector, r.date);
    if (week.has(r.date)) weekLoad.set(r.sector, (weekLoad.get(r.sector) ?? 0) + (r.planned_pairs || 0));
  }
  const used = sectorsInRoute(sectors, routeOps ?? ops, flags);
  return [...sectors]
    .filter(s => s.enabled && (used.size === 0 || used.has(s.sector)))
    .sort((a, b) => a.flow_order - b.flow_order)
    .map(s => {
      let wipOps = 0, wipPairs = 0, pendingPairs = 0, lateOps = 0, stalledOps = 0, blockedOps = 0;
      for (const op of ops) {
        const f = flags.get(op.order_id);
        const st = (op.open_stages || []).find(x => x.sector === s.sector);
        if (!st || f?.outsourcedSectors.has(s.sector)) continue;
        pendingPairs += st.remaining || 0;
        if (f?.currentSectors.includes(s.sector)) {
          wipOps += 1;
          wipPairs += st.remaining || 0;
          if (f.late) lateOps += 1;
          if ((stalled.get(op.order_id) ?? 0) >= STALLED_WORKDAYS) stalledOps += 1;
          if (f.waitingAtelier || f.waitingMaterial) blockedOps += 1;
        }
      }
      const capacity = s.daily_capacity_pairs || 0;
      return {
        sector: s.sector,
        parallelGroup: s.parallel_group,
        capacity,
        wipOps,
        wipPairs,
        pendingPairs,
        daysOfWork: capacity > 0 ? pendingPairs / capacity : 0,
        lateOps,
        stalledOps,
        blockedOps,
        firstScheduled: first.get(s.sector) ?? null,
        idleThisWeek: pendingPairs > 0 && (weekLoad.get(s.sector) ?? 0) === 0,
      };
    });
}

/**
 * Setores do roteiro REAL: os que têm etapa aberta feita na fábrica em pelo
 * menos uma OP (o roteiro vem da ficha — technical_sheets.production_sectors).
 * Ficam de fora os setores sem uso (ex.: Corte Fibra/Corte Forração, nomes
 * antigos de Palmilha · Fibra/Forração), os desligados e os que, nas OPs
 * abertas, só existem no prestador (ex.: Costura Cabedal terceirizada).
 * Sem nenhuma OP aberta → conjunto vazio = mostra todos os ligados.
 */
export function sectorsInRoute(
  sectors: PanoramaSector[],
  ops: PanoramaOp[],
  flags: Map<string, OpFlags>,
): Set<string> {
  const enabled = new Set(sectors.filter(s => s.enabled).map(s => s.sector));
  const used = new Set<string>();
  for (const op of ops) {
    const f = flags.get(op.order_id);
    for (const st of op.open_stages || []) {
      if (!enabled.has(st.sector) || f?.outsourcedSectors.has(st.sector)) continue;
      used.add(st.sector);
    }
  }
  return used;
}

/** Setores ligados que ficaram fora do fluxo e o motivo (para a legenda). */
export function sectorsOutOfFlow(
  sectors: PanoramaSector[],
  ops: PanoramaOp[],
  flags: Map<string, OpFlags>,
): { sector: string; reason: 'prestador' | 'sem_uso'; ops: number }[] {
  const used = sectorsInRoute(sectors, ops, flags);
  if (used.size === 0) return [];
  return [...sectors]
    .filter(s => s.enabled && !used.has(s.sector))
    .sort((a, b) => a.flow_order - b.flow_order)
    .map(s => {
      const outsourced = ops.filter(op => (op.open_stages || []).some(st => st.sector === s.sector)
        && flags.get(op.order_id)?.outsourcedSectors.has(s.sector)).length;
      return { sector: s.sector, reason: outsourced > 0 ? 'prestador' as const : 'sem_uso' as const, ops: outsourced };
    });
}

export type BlockerKind = 'material' | 'prestador' | 'livre';

export interface BlockerGroup {
  kind: BlockerKind;
  ops: number;
  pairs: number;
  /** Data mais tarde de liberação prevista (material chega / cabedal volta). */
  releaseBy: string | null;
  /** Prazo do prestador já vencido (target_end < hoje e nada recebido). */
  overdueContractor: number;
  orderNumbers: string[];
}

/**
 * Agrupa as OPs pelo motivo que segura o início. Material tem precedência
 * (sem material o prestador nem corta); prestador = cabedal fora/no Ateliê.
 */
export function buildBlockers(ops: PanoramaOp[], flags: Map<string, OpFlags>, today: string): BlockerGroup[] {
  const groups: Record<BlockerKind, BlockerGroup> = {
    material: { kind: 'material', ops: 0, pairs: 0, releaseBy: null, overdueContractor: 0, orderNumbers: [] },
    prestador: { kind: 'prestador', ops: 0, pairs: 0, releaseBy: null, overdueContractor: 0, orderNumbers: [] },
    livre: { kind: 'livre', ops: 0, pairs: 0, releaseBy: null, overdueContractor: 0, orderNumbers: [] },
  };
  for (const op of ops) {
    const f = flags.get(op.order_id);
    const kind: BlockerKind = f?.waitingMaterial ? 'material' : f?.waitingAtelier ? 'prestador' : 'livre';
    const g = groups[kind];
    g.ops += 1;
    g.pairs += op.remaining_pairs_net || 0;
    g.orderNumbers.push(op.order_number);
    const rel = kind === 'material' ? f?.materialEta ?? null : kind === 'prestador' ? f?.cabedalReturn ?? null : null;
    if (rel && (!g.releaseBy || rel > g.releaseBy)) g.releaseBy = rel;
    const overdue = (op.atelier || []).some(j =>
      j.status !== 'cancelled' && !!j.target_end && j.target_end < today && (j.received_pairs || 0) < (j.pairs || 0));
    if (overdue) g.overdueContractor += 1;
  }
  return [groups.material, groups.prestador, groups.livre];
}
