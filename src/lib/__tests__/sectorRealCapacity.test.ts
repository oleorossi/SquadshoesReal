import { describe, expect, it } from 'vitest';
import {
  daysToDrainQueue,
  draftFromSector,
  findBottleneck,
  isGenericDailyCapacity,
  lookupMinutesPerPair,
  parseSectorDraft,
  summarizePointings,
  theoreticalPairsPerDay,
} from '@/lib/sectorRealCapacity';

const PARAMS = { journey_minutes: 540, efficiency_pct: 85, working_days_per_month: 22 };

describe('capacidade teórica', () => {
  it('usa jornada × eficiência × equipe ÷ min/par', () => {
    // 540 × 0,85 = 459 min efetivos; Aviamento 2 pessoas × 2,0 min/par = 459 pares/dia
    expect(theoreticalPairsPerDay(2, 2, PARAMS)).toBe(459);
    expect(theoreticalPairsPerDay(1, 1.8, PARAMS)).toBeCloseTo(255, 5);
  });

  it('não inventa número sem equipe ou sem tempo', () => {
    expect(theoreticalPairsPerDay(null, 2, PARAMS)).toBeNull();
    expect(theoreticalPairsPerDay(2, null, PARAMS)).toBeNull();
    expect(theoreticalPairsPerDay(0, 2, PARAMS)).toBeNull();
  });
});

describe('apontamentos reais', () => {
  const cloneDays: Array<[string, number]> = [
    ['2026-12-05T15:00:00.000Z', 600],
    ['2026-12-06T15:00:00.000Z', 876],
    ['2026-12-07T15:00:00.000Z', 168],
    ['2026-12-08T15:00:00.000Z', 240],
    ['2026-12-11T15:00:00.000Z', 420],
  ];

  it('marca amostra curta e lançamento em lote quando vários setores repetem os mesmos dias', () => {
    const rows = ['Montagem', 'Solagem', 'Silk', 'Acabamento'].flatMap((stage) =>
      cloneDays.map(([created_at, quantity]) => ({ stage_name: stage, quantity, created_at })),
    );
    rows.push({ stage_name: 'Aviamento', quantity: 1620, created_at: '2026-12-11T15:00:00.000Z' });
    const stats = summarizePointings(rows);
    expect(stats.Montagem.days).toBe(5);
    expect(stats.Montagem.average).toBeCloseTo(460.8, 5);
    expect(stats.Montagem.peak).toBe(876);
    expect(stats.Montagem.shortSample).toBe(true);
    expect(stats.Montagem.batchClone).toBe(true);
    expect(stats.Montagem.clonePeers).toEqual(expect.arrayContaining(['Solagem', 'Silk', 'Acabamento']));
    expect(stats.Aviamento.batchClone).toBe(false);
  });

  it('canoniza Corte Palmilha para Palmilha · Fibra', () => {
    const stats = summarizePointings([
      { stage_name: 'Corte Palmilha', quantity: 360, created_at: '2026-11-15T12:00:00.000Z' },
    ]);
    expect(stats['Palmilha · Fibra']?.days).toBe(1);
  });
});

describe('gargalo e fila', () => {
  it('empate de 600 aponta todos os setores ativos', () => {
    const bottleneck = findBottleneck([
      { sector: 'Montagem', enabled: true, daily_capacity_pairs: 600 },
      { sector: 'Silk', enabled: true, daily_capacity_pairs: 600 },
      { sector: 'Expedição', enabled: false, daily_capacity_pairs: 100 },
    ]);
    expect(bottleneck).toEqual({ capacity: 600, sectors: ['Montagem', 'Silk'], tied: true });
    expect(daysToDrainQueue(9000, 600)).toBe(15);
    expect(daysToDrainQueue(0, 600)).toBe(0);
    expect(daysToDrainQueue(9000, 0)).toBeNull();
  });
});

describe('rascunho e padrões', () => {
  it('destaca o 600 genérico e lê minutos pelo alias da palmilha', () => {
    expect(isGenericDailyCapacity(600)).toBe(true);
    expect(isGenericDailyCapacity(459)).toBe(false);
    expect(lookupMinutesPerPair('Palmilha · Fibra', [
      { sector: 'Corte Palmilha', shoe_category: '', minutes_per_pair: 1.5 },
    ])).toBe(1.5);
  });

  it('recusa capacidade zerada e aceita equipe vazia como seguir o RH', () => {
    const draft = draftFromSector({
      sector: 'Montagem',
      daily_capacity_pairs: 600,
      enabled: true,
      check_prev_sector_limit: true,
      check_material_reserved: true,
    });
    expect(parseSectorDraft('Montagem', { ...draft, daily_capacity_pairs: '0' }).ok).toBe(false);
    const parsed = parseSectorDraft('Montagem', { ...draft, headcount: '' });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.headcount).toBeNull();
  });
});
