import { describe, expect, it } from 'vitest';
import {
  applyOvernightCarry,
  dayNeedsOvernightExit,
  detectOvernightCarries,
  orderPunchMinutesForIntervals,
  takeDawnPrefix,
} from './overnightPunches';
import { splitDayMinutes } from '../hourlyPayroll';
import { computePeriodFolha } from '../salaryPayroll';

const WED = 3;

describe('overnightPunches', () => {
  it('dayNeedsOvernightExit cobre 1 batida, ímpar e n=3 ainda sem saída final', () => {
    expect(dayNeedsOvernightExit(['08:14'])).toBe(true);
    expect(dayNeedsOvernightExit(['08:00', '12:00', '13:00', '18:00', '20:00'])).toBe(true);
    expect(dayNeedsOvernightExit(['08:12', '12:41', '13:08'])).toBe(true);
    expect(dayNeedsOvernightExit(['08:00', '12:00', '13:00', '18:00'])).toBe(false);
    // n=3 com última após 16h ainda pode receber madrugada de D+1
    expect(dayNeedsOvernightExit(['08:00', '13:00', '21:28'])).toBe(true);
    expect(dayNeedsOvernightExit(['13:15', '16:32', '16:51'])).toBe(true);
  });

  it('takeDawnPrefix separa só o prefixo < 05:00', () => {
    expect(takeDawnPrefix(['00:48', '08:23', '12:12'])).toEqual({
      dawn: ['00:48'],
      rest: ['08:23', '12:12'],
    });
    expect(takeDawnPrefix(['06:13', '14:57'])).toEqual({
      dawn: [],
      rest: ['06:13', '14:57'],
    });
  });

  it('detecta virada Tália 02–03/07 (entrada sozinha + saída 03:04)', () => {
    const map = new Map<string, string[]>([
      ['2026-07-02', ['08:14']],
      ['2026-07-03', ['03:04']],
    ]);
    const carries = detectOvernightCarries(map);
    expect(carries).toHaveLength(1);
    expect(carries[0]).toMatchObject({
      workDate: '2026-07-02',
      nextDate: '2026-07-03',
      carriedPunches: ['03:04'],
      workPunchesAfter: ['08:14', '03:04'],
      remainingNextPunches: [],
    });
  });

  it('não carrega 06:13 (após o corte da madrugada)', () => {
    const map = new Map<string, string[]>([
      ['2026-08-03', ['08:02', '13:05', '21:42']],
      ['2026-08-04', ['06:13', '14:57', '17:58']],
    ]);
    // 08-03 tem 3 batidas com última 21:42 → não precisa saída (já tem)
    expect(detectOvernightCarries(map)).toHaveLength(0);
  });

  it('carrega 00:48 do dia seguinte quando D está incompleto (n=3 almoço)', () => {
    const map = new Map<string, string[]>([
      ['2026-08-05', ['08:12', '12:41', '13:08']],
      ['2026-08-06', ['00:48', '08:23', '12:12', '12:26']],
    ]);
    const { punchesByDate, carries } = applyOvernightCarry(map);
    expect(carries).toHaveLength(1);
    expect(punchesByDate.get('2026-08-05')).toEqual(['08:12', '12:41', '13:08', '00:48']);
    expect(punchesByDate.get('2026-08-06')).toEqual(['08:23', '12:12', '12:26']);
  });

  it('orderPunchMinutesForIntervals sobe a saída de madrugada (+1440)', () => {
    expect(orderPunchMinutesForIntervals(['08:14', '03:04'])).toEqual([8 * 60 + 14, 27 * 60 + 4]);
    // Import ordenado: madrugada no início ainda vira saída +1440
    expect(orderPunchMinutesForIntervals(['02:22', '07:18'])).toEqual([7 * 60 + 18, 26 * 60 + 22]);
    expect(orderPunchMinutesForIntervals(['00:26', '18:02'])).toEqual([18 * 60 + 2, 24 * 60 + 26]);
    // Turno noturno curto continua no mesmo dia
    expect(orderPunchMinutesForIntervals(['00:03', '08:24'])).toEqual([3, 8 * 60 + 24]);
    // Dia normal não mexe
    expect(orderPunchMinutesForIntervals(['08:00', '12:00', '13:00', '18:00']))
      .toEqual([480, 720, 780, 1080]);
  });

  it('n=3 após 16h puxa 01:23 do dia seguinte', () => {
    const map = new Map<string, string[]>([
      ['2026-12-10', ['13:15', '16:32', '16:51']],
      ['2026-12-11', ['01:23', '08:00', '12:00', '18:00']],
    ]);
    const { punchesByDate, carries } = applyOvernightCarry(map);
    expect(carries).toHaveLength(1);
    expect(punchesByDate.get('2026-12-10')).toEqual(['13:15', '16:32', '16:51', '01:23']);
    expect(punchesByDate.get('2026-12-11')).toEqual(['08:00', '12:00', '18:00']);
  });

  it('viradas em noites seguidas não duplicam a madrugada no dia seguinte', () => {
    // D ímpar puxa 03:04 de D+1. D+1 original também é ímpar e tem madrugada
    // em D+2. Aplicar os dois pares no mapa original recolocava 03:04 em D+1
    // (folha pagava o mesmo horário nos dois dias).
    const map = new Map<string, string[]>([
      ['2026-07-02', ['08:14']],
      ['2026-07-03', ['03:04', '08:00', '12:00']],
      ['2026-07-04', ['02:00']],
    ]);
    const { punchesByDate, carries } = applyOvernightCarry(map);
    expect(carries).toHaveLength(1);
    expect(punchesByDate.get('2026-07-02')).toEqual(['08:14', '03:04']);
    expect(punchesByDate.get('2026-07-03')).toEqual(['08:00', '12:00']);
    expect(punchesByDate.get('2026-07-04')).toEqual(['02:00']);
    const dawnOnBothDays = [...punchesByDate.entries()]
      .filter(([, punches]) => punches.includes('03:04'));
    expect(dawnOnBothDays.map(([date]) => date)).toEqual(['2026-07-02']);

    const again = applyOvernightCarry(punchesByDate);
    expect(again.carries).toHaveLength(0);
    expect(again.punchesByDate.get('2026-07-02')).toEqual(['08:14', '03:04']);
    expect(again.punchesByDate.get('2026-07-03')).toEqual(['08:00', '12:00']);
  });

  it('depois de ceder a madrugada, D+1 que ficou ímpar ainda puxa D+2', () => {
    const map = new Map<string, string[]>([
      ['2026-07-02', ['08:14']],
      ['2026-07-03', ['03:04', '08:00', '12:00', '13:00']],
      ['2026-07-04', ['02:00']],
    ]);
    const { punchesByDate, carries } = applyOvernightCarry(map);
    expect(carries).toHaveLength(2);
    expect(punchesByDate.get('2026-07-02')).toEqual(['08:14', '03:04']);
    expect(punchesByDate.get('2026-07-03')).toEqual(['08:00', '12:00', '13:00', '02:00']);
    expect(punchesByDate.has('2026-07-04')).toBe(false);
  });
});

describe('splitDayMinutes — virada à noite', () => {
  it('08:14 + 03:04 (só 2 batidas) paga a virada com 1h de almoço', () => {
    const r = splitDayMinutes(['08:14', '03:04'], WED, false);
    expect(r.incomplete).toBe(false);
    expect(r.normal + r.premium).toBeGreaterThan(10 * 60);
  });

  it('pares reais de virada pagam e não ficam pendentes', () => {
    for (const punches of [['07:18', '02:22'], ['08:08', '01:14'], ['18:02', '00:26']] as string[][]) {
      const r = splitDayMinutes(punches, WED, false);
      expect(r.incomplete, punches.join('→')).toBe(false);
      expect(r.normal + r.premium, punches.join('→')).toBeGreaterThan(0);
    }
    // 18:02→00:26 não cruza o meio-dia → sem desconto de almoço (6h24).
    const evening = splitDayMinutes(['18:02', '00:26'], WED, false);
    expect(evening.normal + evening.premium).toBe(6 * 60 + 24);
  });

  it('n=4 com saída 00:48 na cauda pareia a virada', () => {
    const r = splitDayMinutes(['08:12', '12:41', '13:08', '00:48'], WED, false);
    expect(r.incomplete).toBe(false);
    expect(r.normal + r.premium).toBeGreaterThan(10 * 60);
  });
});

describe('computePeriodFolha — virada carrega sozinha', () => {
  const SCHED = {
    entry_time: '08:00:00', exit_time: '17:48:00', lunch_start: '12:00:00', lunch_end: '13:00:00',
    saturday_entry: '08:00:00', saturday_exit: '12:00:00',
    works_sunday: false, works_monday: true, works_tuesday: true, works_wednesday: true,
    works_thursday: true, works_friday: true, works_saturday: false,
    weekly_hours: 44, overtime_multiplier: 1.5, night_overtime_multiplier: 1.7,
    holiday_multiplier: 1.5, tolerance_minutes: 0, minimum_overtime_minutes: 10, is_default: true,
  };

  it('Tália 02–03/07: carry une as batidas em D e n=2 paga a virada (21/12/2026)', () => {
    const punches = new Map<string, string[]>([
      ['2026-07-02', ['08:14']],
      ['2026-07-03', ['03:04']],
    ]);
    const r = computePeriodFolha({
      salary: 2200,
      from: '2026-07-02',
      to: '2026-07-03',
      schedule: SCHED as never,
      holidaysSet: new Set(),
      punchesByDate: punches,
      coveredDates: new Set(['2026-07-02', '2026-07-03']),
      heNormalRate: 15,
    });
    const d2 = r.day_ledger!.find(d => d.date === '2026-07-02')!;
    const d3 = r.day_ledger!.find(d => d.date === '2026-07-03')!;
    expect(d2.status).not.toBe('pending');
    expect(d2.worked_minutes || 0).toBeGreaterThan(10 * 60);
    expect(d2.punches).toEqual(['08:14', '03:04']);
    // 03/07 quinta: sem batida após o carry → débito de jornada, não pendência de batida
    expect(d3.status).not.toBe('pending');
    expect(d3.worked_minutes || 0).toBe(0);
  });

  it('3 batidas após 16h + 01:23 no dia seguinte fecham os dois dias', () => {
    const punches = new Map<string, string[]>([
      ['2026-12-10', ['13:15', '16:32', '16:51']],
      ['2026-12-11', ['01:23']],
    ]);
    const r = computePeriodFolha({
      salary: 2200,
      from: '2026-12-10',
      to: '2026-12-11',
      schedule: SCHED as never,
      holidaysSet: new Set(),
      punchesByDate: punches,
      coveredDates: new Set(['2026-12-10', '2026-12-11']),
      heNormalRate: 15,
    });
    const d10 = r.day_ledger!.find(d => d.date === '2026-12-10')!;
    const d11 = r.day_ledger!.find(d => d.date === '2026-12-11')!;
    expect(d10.status).not.toBe('pending');
    expect(d10.punches).toEqual(['13:15', '16:32', '16:51', '01:23']);
    expect((d10.worked_minutes || 0)).toBeGreaterThan(0);
    expect(d11.status).not.toBe('pending');
  });

  it('viradas em noites seguidas não pagam a mesma madrugada duas vezes', () => {
    const punches = new Map<string, string[]>([
      ['2026-07-02', ['08:14']],
      ['2026-07-03', ['03:04', '08:00', '12:00']],
      ['2026-07-04', ['02:00']],
    ]);
    const r = computePeriodFolha({
      salary: 2200,
      from: '2026-07-02',
      to: '2026-07-04',
      schedule: SCHED as never,
      holidaysSet: new Set(),
      punchesByDate: punches,
      coveredDates: new Set(['2026-07-02', '2026-07-03', '2026-07-04']),
      heNormalRate: 15,
    });
    const d2 = r.day_ledger!.find(d => d.date === '2026-07-02')!;
    const d3 = r.day_ledger!.find(d => d.date === '2026-07-03')!;
    expect(d2.punches).toEqual(['08:14', '03:04']);
    expect(d3.punches).toEqual(['08:00', '12:00']);
    expect(d3.punches).not.toContain('03:04');
    expect((d2.worked_minutes || 0)).toBeGreaterThan(10 * 60);
    expect((d3.worked_minutes || 0)).toBe(4 * 60);
  });

  it('virada com 4 batidas após carry conta a jornada', () => {
    const punches = new Map<string, string[]>([
      ['2026-07-02', ['08:14', '12:00', '13:00']],
      ['2026-07-03', ['03:04']],
    ]);
    const r = computePeriodFolha({
      salary: 2200,
      from: '2026-07-02',
      to: '2026-07-03',
      schedule: SCHED as never,
      holidaysSet: new Set(),
      punchesByDate: punches,
      coveredDates: new Set(['2026-07-02', '2026-07-03']),
      heNormalRate: 15,
    });
    const d2 = r.day_ledger!.find(d => d.date === '2026-07-02')!;
    expect(d2.status).not.toBe('pending');
    expect((d2.worked_minutes || 0)).toBeGreaterThan(10 * 60);
  });
});
