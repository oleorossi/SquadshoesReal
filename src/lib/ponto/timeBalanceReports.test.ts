import { describe, expect, it } from 'vitest';
import type { SalaryDayLedger, SalaryDayLedgerStatus } from '@/lib/salaryPayroll';
import {
  buildEmployeeTimeBalanceReport,
  buildTimeBalanceReports,
  formatBalanceMinutes,
  groupWeeksByCivilMonth,
  reportsForKind,
} from './timeBalanceReports';

function ledgerDay(
  date: string,
  expected: number,
  worked: number,
  status: SalaryDayLedgerStatus = worked > expected ? 'credit' : worked < expected ? 'debit' : 'normal',
): SalaryDayLedger {
  const dow = new Date(`${date}T12:00:00`).getDay();
  return {
    date,
    day_of_week: dow,
    punches: worked > 0 ? ['08:00', '18:00'] : [],
    is_holiday: false,
    is_workday: expected > 0,
    expected_minutes: expected,
    worked_minutes: worked,
    raw_balance_minutes: worked - expected,
    raw_credit_minutes: Math.max(0, worked - expected),
    raw_delay_minutes: Math.max(0, expected - worked),
    compensated_credit_minutes: 0,
    compensated_delay_minutes: 0,
    payable_overtime_minutes: Math.max(0, worked - expected),
    payable_delay_minutes: Math.max(0, expected - worked),
    discarded_tolerance_minutes: 0,
    status,
  };
}

describe('timeBalanceReports — fechamento semanal', () => {
  it('reduz a meta somente pelos minutos de abono parcial aplicados no ledger', () => {
    const partial = {
      ...ledgerDay('2026-06-01', 540, 0, 'debit'),
      excused_minutes: 240,
      raw_balance_minutes: -300,
      raw_delay_minutes: 300,
      payable_delay_minutes: 300,
    };
    const report = buildEmployeeTimeBalanceReport({
      id: 'ana',
      name: 'Ana',
      ledger: [partial],
    });

    expect(report.totalExpectedMinutes).toBe(300);
    expect(report.totalDeficitMinutes).toBe(300);
  });

  it('compensa +40min e −1h dentro da semana e gera débito de 20min', () => {
    const report = buildEmployeeTimeBalanceReport({
      id: 'ana',
      name: 'Ana',
      ledger: [
        ledgerDay('2026-06-01', 480, 520),
        ledgerDay('2026-06-02', 480, 420),
        ledgerDay('2026-06-03', 480, 480),
        ledgerDay('2026-06-04', 480, 480),
        ledgerDay('2026-06-05', 480, 480),
      ],
    });

    expect(report.weeks).toHaveLength(1);
    expect(report.weeks[0].balanceMinutes).toBe(-20);
    expect(report.totalDeficitMinutes).toBe(20);
    expect(report.totalOvertimeMinutes).toBe(0);
  });

  it('não compensa o débito de uma semana com a hora extra de outra', () => {
    const report = buildEmployeeTimeBalanceReport({
      id: 'bia',
      name: 'Bia',
      ledger: [
        ledgerDay('2026-06-01', 480, 420), // semana 23: −1h
        ledgerDay('2026-06-08', 480, 570), // semana 24: +1h30
      ],
    });

    expect(report.totalDeficitMinutes).toBe(60);
    expect(report.totalOvertimeMinutes).toBe(90);
    expect(report.deficitWeeks).toBe(1);
    expect(report.overtimeWeeks).toBe(1);
  });

  it('expõe pendência, hora extra e saldo final exatamente como a folha compensa o período', () => {
    const report = buildEmployeeTimeBalanceReport({
      id: 'gerencia',
      name: 'Gerência',
      ledger: [],
      rawDebitMinutes: 360,
      rawCreditMinutes: 300,
      compensatedMinutes: 300,
      payableDebitMinutes: 60,
      payableOvertimeMinutes: 0,
      overtimeValue: 0,
    });

    expect(report.totalRawDebitMinutes).toBe(360);
    expect(report.totalRawCreditMinutes).toBe(300);
    expect(report.totalCompensatedMinutes).toBe(300);
    expect(report.finalPayableBalanceMinutes).toBe(-60);
  });

  it('não cria débito em dia abonado ou sem cobertura', () => {
    const report = buildEmployeeTimeBalanceReport({
      id: 'carla',
      name: 'Carla',
      ledger: [
        ledgerDay('2026-06-01', 480, 240, 'excused'),
        ledgerDay('2026-06-02', 480, 0, 'neutral'),
        ledgerDay('2026-06-03', 480, 480),
      ],
    });

    expect(report.totalExpectedMinutes).toBe(480);
    expect(report.totalWorkedMinutes).toBe(480);
    expect(report.totalDeficitMinutes).toBe(0);
    expect(report.totalOvertimeMinutes).toBe(0);
    expect(report.weeks[0].days[0].balanceMinutes).toBe(0);
  });

  it('falta mantém a meta; batida incompleta fica a confirmar (como na folha)', () => {
    const report = buildEmployeeTimeBalanceReport({
      id: 'dora',
      name: 'Dora',
      ledger: [
        ledgerDay('2026-06-01', 480, 0, 'absence'),
        ledgerDay('2026-06-02', 480, 0, 'pending'),
      ],
    });

    expect(report.totalExpectedMinutes).toBe(480);
    expect(report.totalDeficitMinutes).toBe(480);
    expect(report.pendingPunchDays).toBe(1);
    expect(report.weeks[0].pendingDays).toBe(1);
    expect(report.weeks[0].pendingExpectedMinutes).toBe(480);
  });

  it('meta semanal vem do contrato (44h ÷ 5 dias = 8h48) e não da escala de 9h', () => {
    const week = ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13']
      .map(date => ledgerDay(date, 540, 540));
    const report = buildEmployeeTimeBalanceReport({
      id: 'eva', name: 'Eva', ledger: week, weeklyContractMinutes: 44 * 60, scheduledDows: [1, 2, 3, 4, 5],
    });

    expect(report.weeklyContractMinutes).toBe(2640);
    expect(report.weeks[0].expectedMinutes).toBe(2640);
    expect(report.weeks[0].workedMinutes).toBe(2700);
    expect(report.weeks[0].overtimeMinutes).toBe(60);
    expect(report.weeks[0].deficitMinutes).toBe(0);
  });

  it('sábado fora da escala não tem meta: tudo que trabalhar conta como HE', () => {
    const report = buildEmployeeTimeBalanceReport({
      id: 'eva', name: 'Eva', weeklyContractMinutes: 2640, scheduledDows: [1, 2, 3, 4, 5],
      ledger: [ledgerDay('2026-11-13', 540, 528), ledgerDay('2026-11-14', 540, 240)],
    });

    expect(report.weeks[0].expectedMinutes).toBe(528);
    expect(report.weeks[0].balanceMinutes).toBe(240);
  });

  it('feriado reduz a meta e a semana parcial do período é marcada', () => {
    const holiday = { ...ledgerDay('2026-11-20', 0, 0, 'neutral'), is_holiday: true };
    const report = buildEmployeeTimeBalanceReport({
      id: 'eva', name: 'Eva', weeklyContractMinutes: 2640, scheduledDows: [1, 2, 3, 4, 5],
      ledger: [ledgerDay('2026-11-19', 540, 400), holiday],
    });

    expect(report.weeks[0].expectedMinutes).toBe(528);
    expect(report.weeks[0].deficitMinutes).toBe(128);
    expect(report.weeks[0].partial).toBe(true);
  });

  it('sinaliza noturno, almoço curto e descanso menor que 11h sem mexer no saldo', () => {
    const late = { ...ledgerDay('2026-10-13', 540, 600), punches: ['08:00', '12:00', '12:30', '23:07'] };
    const next = { ...ledgerDay('2026-10-14', 540, 540), punches: ['08:00', '12:00', '13:00', '18:00'] };
    const report = buildEmployeeTimeBalanceReport({ id: 'marcio', name: 'Marcio', ledger: [late, next] });

    expect(report.alerts.nightClockMinutes).toBe(67);
    expect(report.alerts.shortBreakDays).toBe(1);
    expect(report.alerts.shortRestDays).toBe(1);
    expect(report.weeks[0].balanceMinutes).toBe(60);
  });

  it('filtra os dois relatórios e ignora regimes não controlados por meta semanal', () => {
    const reports = buildTimeBalanceReports([
      { id: 'extra', name: 'Extra', paymentType: 'mensalista', ledger: [ledgerDay('2026-06-01', 480, 540)] },
      { id: 'debito', name: 'Débito', paymentType: 'mensalista', ledger: [ledgerDay('2026-06-01', 480, 420)] },
      { id: 'zerado', name: 'Zerado', paymentType: 'mensalista', ledger: [ledgerDay('2026-06-01', 480, 480)] },
      { id: 'remoto', name: 'Remoto', paymentType: 'remoto', ledger: [ledgerDay('2026-06-01', 480, 0)] },
      { id: 'producao', name: 'Produção', paymentType: 'producao', ledger: [ledgerDay('2026-06-01', 480, 0)] },
    ]);

    expect(reports.map(report => report.id)).toEqual(['debito', 'extra', 'zerado']);
    expect(reportsForKind(reports, 'overtime').map(report => report.id)).toEqual(['extra']);
    expect(reportsForKind(reports, 'deficit').map(report => report.id)).toEqual(['debito']);
    expect(reportsForKind(reports, 'all').map(report => report.id)).toEqual(['debito', 'extra', 'zerado']);
  });

  it('exclui mensalista inativo do relatório de HE, mas mantém no Espelho e em Pendências', () => {
    const reports = buildTimeBalanceReports([
      {
        id: 'inativo-he',
        name: 'Inativo HE',
        paymentType: 'mensalista',
        active: false,
        ledger: [
          ledgerDay('2026-06-01', 480, 540), // semana 23: +1h
          ledgerDay('2026-06-08', 480, 420), // semana 24: −1h
        ],
      },
      {
        id: 'ativo-he',
        name: 'Ativo HE',
        paymentType: 'mensalista',
        active: true,
        ledger: [ledgerDay('2026-06-01', 480, 540)],
      },
    ]);

    expect(reportsForKind(reports, 'overtime').map(report => report.id)).toEqual(['ativo-he']);
    expect(reportsForKind(reports, 'all').map(report => report.id)).toEqual(['ativo-he', 'inativo-he']);
    expect(reportsForKind(reports, 'deficit').map(report => report.id)).toEqual(['inativo-he']);
  });
});

describe('timeBalanceReports — formatação', () => {
  it('formata sinais e minutos em linguagem operacional', () => {
    expect(formatBalanceMinutes(40)).toBe('+0h40');
    expect(formatBalanceMinutes(-60)).toBe('−1h00');
    expect(formatBalanceMinutes(125, false)).toBe('2h05');
  });
});

describe('timeBalanceReports — blocos por mês', () => {
  it('agrupa semanas pela startDate civil e preserva breakdown de HE', () => {
    const report = buildEmployeeTimeBalanceReport({
      id: 'marcio',
      name: 'Marcio',
      paymentType: 'mensalista',
      ledger: [
        ledgerDay('2026-05-28', 480, 500),
        ledgerDay('2026-06-01', 480, 520),
        ledgerDay('2026-06-08', 480, 480),
      ],
      payableOvertimeMinutes: 90,
      payableDebitMinutes: 0,
      overtimeValue: 75,
      monthBreakdown: [
        {
          period: '2026-05',
          from: '2026-05-01',
          to: '2026-05-31',
          payableOvertimeMinutes: 60,
          payableDebitMinutes: 0,
          overtimeValue: 50,
        },
        {
          period: '2026-06',
          from: '2026-06-01',
          to: '2026-06-30',
          payableOvertimeMinutes: 30,
          payableDebitMinutes: 0,
          overtimeValue: 25,
        },
      ],
    });

    expect(report.finalPayableBalanceMinutes).toBe(90);
    expect(report.overtimeValue).toBe(75);
    expect(report.payableOvertimeForPaymentMinutes).toBe(90);
    expect(report.monthBreakdown).toHaveLength(2);
    expect(report.monthBreakdown?.map(m => m.overtimeValue)).toEqual([50, 25]);
    const blocks = groupWeeksByCivilMonth(report.weeks);
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    expect(blocks[0].label).toMatch(/de 2026/);
    expect(blocks.every(block => block.weeks.length > 0)).toBe(true);
  });

  it('zera HE a pagar quando o resultado final do período é débito', () => {
    // Caso Daiane: meses com HE somados + atrasos maiores → débito líquido,
    // mas o input ainda traz overtimeValue da soma mensal.
    const report = buildEmployeeTimeBalanceReport({
      id: 'daiane',
      name: 'Daiane Pinheiro',
      paymentType: 'mensalista',
      ledger: [ledgerDay('2026-05-04', 480, 600)],
      payableOvertimeMinutes: 7195, // ~119h55
      payableDebitMinutes: 8361, // débito maior → final −19h26
      overtimeValue: 1447.19,
      monthBreakdown: [
        {
          period: '2026-05',
          from: '2026-05-01',
          to: '2026-05-31',
          payableOvertimeMinutes: 2000,
          payableDebitMinutes: 500,
          overtimeValue: 381.31,
        },
        {
          period: '2026-06',
          from: '2026-06-01',
          to: '2026-06-30',
          payableOvertimeMinutes: 1000,
          payableDebitMinutes: 2000,
          overtimeValue: 211.69,
        },
      ],
    });

    expect(report.finalPayableBalanceMinutes).toBe(-1166);
    expect(report.totalPayableOvertimeMinutes).toBe(7195);
    expect(report.overtimeValue).toBe(0);
    expect(report.payableOvertimeForPaymentMinutes).toBe(0);
    expect(report.monthBreakdown).toHaveLength(2);
    expect(report.monthBreakdown?.every(m => m.overtimeValue === 0)).toBe(true);
  });

  it('zera HE a pagar quando o período fecha compensado (saldo zero)', () => {
    const report = buildEmployeeTimeBalanceReport({
      id: 'zero',
      name: 'Zerado',
      paymentType: 'mensalista',
      ledger: [],
      payableOvertimeMinutes: 120,
      payableDebitMinutes: 120,
      overtimeValue: 40,
      monthBreakdown: [
        {
          period: '2026-07',
          from: '2026-07-01',
          to: '2026-07-31',
          payableOvertimeMinutes: 120,
          payableDebitMinutes: 120,
          overtimeValue: 40,
        },
      ],
    });

    expect(report.finalPayableBalanceMinutes).toBe(0);
    expect(report.overtimeValue).toBe(0);
    expect(report.payableOvertimeForPaymentMinutes).toBe(0);
  });
});
