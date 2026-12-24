/**
 * Capacidade real por setor — referências de leitura e rascunho de edição.
 *
 * Nada aqui grava no banco. A capacidade teórica, a média dos apontamentos e o
 * gargalo são só para a tela; aplicar um número na capacidade do motor continua
 * sendo clique explícito do usuário.
 */

import type { CapacityParameters } from '@/types/capacity';

/** Valor genérico que hoje distorce as datas do motor. */
export const GENERIC_DAILY_CAPACITY_PAIRS = 600;

/** Amostra com menos dias que isto ganha aviso discreto. */
export const SHORT_POINTING_SAMPLE_DAYS = 8;

/** Corte dos apontamentos recentes (mesmo recorte da leitura de 24/12/2026). */
export const POINTING_SAMPLE_SINCE = '2026-10-20';

export const FACTORY_TIME_ZONE = 'America/Sao_Paulo';

/**
 * `sector_minutes_default` ainda usa o nome antigo de alguns setores.
 * Palmilha · Fibra herda Corte Palmilha; Palmilha · Forração herda Corte Forração.
 */
export const MINUTES_SECTOR_ALIAS: Record<string, string> = {
  'Palmilha · Fibra': 'Corte Palmilha',
  'Palmilha · Forração': 'Corte Forração',
};

export interface PointingSampleRow {
  stage_name: string;
  quantity: number;
  created_at: string;
}

export interface SectorPointingStats {
  sector: string;
  days: number;
  average: number;
  peak: number;
  firstDay: string | null;
  lastDay: string | null;
  /** Assinatura dia:pares — usada para detectar lançamento em lote. */
  fingerprint: string;
  shortSample: boolean;
  batchClone: boolean;
  clonePeers: string[];
}

export interface BottleneckInfo {
  capacity: number;
  sectors: string[];
  tied: boolean;
}

export interface SectorCapacityDraft {
  daily_capacity_pairs: string;
  headcount: string;
  start_offset_days: string;
  pays_by_pair: boolean;
  pays_by_difficulty: boolean;
  enabled: boolean;
  check_prev_sector_limit: boolean;
  check_material_reserved: boolean;
  point_by_size_mode: 'total' | 'size' | 'knife_range';
  team_notes: string;
}

export interface SectorCapacitySource {
  sector: string;
  daily_capacity_pairs: number;
  headcount?: number | null;
  team_size?: number | null;
  start_offset_days?: number | null;
  pays_by_pair?: boolean | null;
  pays_by_difficulty?: boolean | null;
  enabled: boolean;
  check_prev_sector_limit: boolean;
  check_material_reserved: boolean;
  point_by_size?: boolean;
  point_by_size_mode?: string | null;
  team_notes?: string | null;
}

export interface ParsedSectorDraft {
  daily_capacity_pairs: number;
  headcount: number | null;
  start_offset_days: number;
  pays_by_pair: boolean;
  pays_by_difficulty: boolean;
  enabled: boolean;
  check_prev_sector_limit: boolean;
  check_material_reserved: boolean;
  point_by_size_mode: 'total' | 'size' | 'knife_range';
  point_by_size: boolean;
  team_notes: string | null;
}

const STAGE_CANON: Record<string, string> = {
  'corte palmilha': 'Palmilha · Fibra',
  'corte fibra': 'Palmilha · Fibra',
  'palmilha · fibra': 'Palmilha · Fibra',
  'palmilha fibra': 'Palmilha · Fibra',
  'corte forracao': 'Palmilha · Forração',
  'corte forração': 'Palmilha · Forração',
  'palmilha · forracao': 'Palmilha · Forração',
  'palmilha · forração': 'Palmilha · Forração',
  'palmilha forracao': 'Palmilha · Forração',
  'palmilha forração': 'Palmilha · Forração',
  'forração': 'Palmilha · Forração',
  forracao: 'Palmilha · Forração',
  'corte cabedal': 'Corte Cabedal',
  'corte de tiras': 'Corte de Tiras',
  'corte tiras': 'Corte de Tiras',
  corte_tiras: 'Corte de Tiras',
  'corte-tiras': 'Corte de Tiras',
  costura: 'Acabamento Palmilha',
  'costura palmilha': 'Acabamento Palmilha',
  'acabamento palmilha': 'Acabamento Palmilha',
  'costura cabedal': 'Costura Cabedal',
  mesa: 'Aviamento',
  aviamento: 'Aviamento',
  silk: 'Silk',
  colagem: 'Colagem',
  montagem: 'Montagem',
  solagem: 'Solagem',
  acabamento: 'Acabamento',
  expedição: 'Expedição',
  expedicao: 'Expedição',
};

export function canonicalPointingSector(stageName: string): string {
  const key = stageName.trim().toLowerCase();
  return STAGE_CANON[key] ?? stageName.trim();
}

export function pointingDayISO(createdAt: string, timeZone = FACTORY_TIME_ZONE): string {
  return new Date(createdAt).toLocaleDateString('en-CA', { timeZone });
}

export function minutesSectorKey(sector: string): string {
  return MINUTES_SECTOR_ALIAS[sector] ?? sector;
}

export function effectiveMinutesPerDay(params: Pick<CapacityParameters, 'journey_minutes' | 'efficiency_pct'>): number {
  return params.journey_minutes * (params.efficiency_pct / 100);
}

/** pares/dia = equipe × minutos efetivos ÷ min/par. Sem equipe ou sem tempo, não inventa. */
export function theoreticalPairsPerDay(
  team: number | null | undefined,
  minutesPerPair: number | null | undefined,
  params: Pick<CapacityParameters, 'journey_minutes' | 'efficiency_pct'>,
): number | null {
  if (team == null || !Number.isFinite(team) || team <= 0) return null;
  if (minutesPerPair == null || !Number.isFinite(minutesPerPair) || minutesPerPair <= 0) return null;
  const minutes = effectiveMinutesPerDay(params);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  return (team * minutes) / minutesPerPair;
}

export function isGenericDailyCapacity(pairs: number | null | undefined): boolean {
  return Number(pairs) === GENERIC_DAILY_CAPACITY_PAIRS;
}

export function storedTeamMissing(row: { headcount?: number | null; team_size?: number | null }): boolean {
  return row.headcount == null && row.team_size == null;
}

export function launchModeOf(row: {
  point_by_size?: boolean;
  point_by_size_mode?: string | null;
}): 'total' | 'size' | 'knife_range' {
  if (row.point_by_size_mode === 'knife_range') return 'knife_range';
  if (row.point_by_size_mode === 'size' || row.point_by_size) return 'size';
  return 'total';
}

export function draftFromSector(row: SectorCapacitySource): SectorCapacityDraft {
  const headcount = row.headcount ?? row.team_size;
  return {
    daily_capacity_pairs: String(row.daily_capacity_pairs ?? ''),
    headcount: headcount == null ? '' : String(headcount),
    start_offset_days: String(row.start_offset_days ?? 0),
    pays_by_pair: row.pays_by_pair === true,
    pays_by_difficulty: row.pays_by_difficulty !== false,
    enabled: row.enabled !== false,
    check_prev_sector_limit: row.check_prev_sector_limit !== false,
    check_material_reserved: row.check_material_reserved !== false,
    point_by_size_mode: launchModeOf(row),
    team_notes: row.team_notes ?? '',
  };
}

export function parseDecimal(raw: string): number | null {
  const text = raw.trim().replace(',', '.');
  if (text === '') return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

export function parseSectorDraft(sector: string, draft: SectorCapacityDraft): { ok: true; value: ParsedSectorDraft } | { ok: false; error: string } {
  const capacity = parseDecimal(draft.daily_capacity_pairs);
  if (capacity == null || capacity < 1) {
    return { ok: false, error: `${sector}: capacidade precisa ser um número maior que zero.` };
  }
  const offset = parseDecimal(draft.start_offset_days);
  if (offset == null || offset < 0 || offset > 60) {
    return { ok: false, error: `${sector}: dias de antecipação precisam ficar entre 0 e 60.` };
  }
  let headcount: number | null = null;
  if (draft.headcount.trim() !== '') {
    const parsed = parseDecimal(draft.headcount);
    if (parsed == null || parsed < 0) {
      return { ok: false, error: `${sector}: equipe inválida — use um número ≥ 0 (aceita 0,5).` };
    }
    headcount = parsed;
  }
  const mode = draft.point_by_size_mode;
  return {
    ok: true,
    value: {
      daily_capacity_pairs: Math.round(capacity),
      headcount,
      start_offset_days: Math.round(offset),
      pays_by_pair: draft.pays_by_pair,
      pays_by_difficulty: draft.pays_by_pair ? draft.pays_by_difficulty : true,
      enabled: draft.enabled,
      check_prev_sector_limit: draft.check_prev_sector_limit,
      check_material_reserved: draft.check_material_reserved,
      point_by_size_mode: mode,
      point_by_size: mode === 'size',
      team_notes: draft.team_notes.trim() || null,
    },
  };
}

export function sectorDraftChanged(source: SectorCapacitySource, draft: SectorCapacityDraft): boolean {
  const parsed = parseSectorDraft(source.sector, draft);
  if (!parsed.ok) return true;
  const next = parsed.value;
  const currentHead = source.headcount ?? source.team_size ?? null;
  return (
    next.daily_capacity_pairs !== source.daily_capacity_pairs
    || next.headcount !== currentHead
    || next.start_offset_days !== (source.start_offset_days ?? 0)
    || next.pays_by_pair !== (source.pays_by_pair === true)
    || next.pays_by_difficulty !== (source.pays_by_difficulty !== false)
    || next.enabled !== source.enabled
    || next.check_prev_sector_limit !== source.check_prev_sector_limit
    || next.check_material_reserved !== source.check_material_reserved
    || next.point_by_size_mode !== launchModeOf(source)
    || next.team_notes !== (source.team_notes ?? null)
  );
}

export function paramsDraftChanged(
  saved: CapacityParameters | null | undefined,
  draft: { journey_minutes: string; efficiency_pct: string; working_days_per_month: string },
): boolean {
  if (!saved) return draft.journey_minutes !== '' || draft.efficiency_pct !== '' || draft.working_days_per_month !== '';
  return (
    parseDecimal(draft.journey_minutes) !== Number(saved.journey_minutes)
    || parseDecimal(draft.efficiency_pct) !== Number(saved.efficiency_pct)
    || parseDecimal(draft.working_days_per_month) !== Number(saved.working_days_per_month)
  );
}

export function summarizePointings(rows: PointingSampleRow[]): Record<string, SectorPointingStats> {
  const daily = new Map<string, Map<string, number>>();
  for (const row of rows) {
    if (!(row.quantity > 0) || !row.stage_name || !row.created_at) continue;
    const sector = canonicalPointingSector(row.stage_name);
    const day = pointingDayISO(row.created_at);
    const byDay = daily.get(sector) ?? new Map<string, number>();
    byDay.set(day, (byDay.get(day) ?? 0) + row.quantity);
    daily.set(sector, byDay);
  }

  const stats: Record<string, SectorPointingStats> = {};
  for (const [sector, byDay] of daily) {
    const days = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b));
    const totals = days.map(([, pares]) => pares);
    const sum = totals.reduce((acc, n) => acc + n, 0);
    stats[sector] = {
      sector,
      days: days.length,
      average: days.length ? sum / days.length : 0,
      peak: totals.length ? Math.max(...totals) : 0,
      firstDay: days[0]?.[0] ?? null,
      lastDay: days[days.length - 1]?.[0] ?? null,
      fingerprint: days.map(([day, pares]) => `${day}:${pares}`).join(','),
      shortSample: days.length > 0 && days.length < SHORT_POINTING_SAMPLE_DAYS,
      batchClone: false,
      clonePeers: [],
    };
  }

  const byFingerprint = new Map<string, string[]>();
  for (const row of Object.values(stats)) {
    if (!row.fingerprint) continue;
    const list = byFingerprint.get(row.fingerprint) ?? [];
    list.push(row.sector);
    byFingerprint.set(row.fingerprint, list);
  }
  for (const peers of byFingerprint.values()) {
    if (peers.length < 2) continue;
    for (const sector of peers) {
      stats[sector].batchClone = true;
      stats[sector].clonePeers = peers.filter((name) => name !== sector);
    }
  }
  return stats;
}

export function findBottleneck(
  sectors: Array<{ sector: string; enabled: boolean; daily_capacity_pairs: number }>,
): BottleneckInfo | null {
  const active = sectors.filter((s) => s.enabled && Number.isFinite(s.daily_capacity_pairs) && s.daily_capacity_pairs > 0);
  if (active.length === 0) return null;
  const capacity = Math.min(...active.map((s) => s.daily_capacity_pairs));
  const names = active.filter((s) => s.daily_capacity_pairs === capacity).map((s) => s.sector);
  return { capacity, sectors: names, tied: names.length > 1 };
}

/** Dias úteis para escoar a fila no ritmo do gargalo. Sem fila ou sem capacidade, não inventa. */
export function daysToDrainQueue(queuePairs: number | null | undefined, capacity: number | null | undefined): number | null {
  if (queuePairs == null || !Number.isFinite(queuePairs) || queuePairs < 0) return null;
  if (capacity == null || !Number.isFinite(capacity) || capacity <= 0) return null;
  if (queuePairs === 0) return 0;
  return Math.ceil(queuePairs / capacity);
}

export function lookupMinutesPerPair(
  sector: string,
  defaults: Array<{ sector: string; shoe_category: string; minutes_per_pair: number }>,
): number | null {
  const key = minutesSectorKey(sector);
  const exact = defaults.find((row) => row.sector === key && row.shoe_category === '');
  if (exact && Number(exact.minutes_per_pair) > 0) return Number(exact.minutes_per_pair);
  const any = defaults.find((row) => row.sector === key && Number(row.minutes_per_pair) > 0);
  return any ? Number(any.minutes_per_pair) : null;
}
