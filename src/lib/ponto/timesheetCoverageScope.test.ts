import { describe, expect, it } from 'vitest';
import { suggestTimesheetCoverageScope } from './timesheetCoverageScope';

const roster = [
  {
    name: 'Ana',
    external_id: '1',
    active: true,
    admission_date: '2026-01-01',
    termination_date: null,
    payment_type: 'mensalista' as const,
  },
  {
    name: 'Bruno',
    external_id: '2',
    active: true,
    admission_date: '2026-01-01',
    termination_date: null,
    payment_type: 'mensalista' as const,
  },
  {
    name: 'Carla',
    external_id: '3',
    active: true,
    admission_date: '2026-01-01',
    termination_date: null,
    payment_type: 'remoto' as const,
  },
];

describe('suggestTimesheetCoverageScope', () => {
  it('pré-seleciona quadro completo quando o arquivo traz todas as matrículas ativas do relógio', () => {
    const suggestion = suggestTimesheetCoverageScope({
      fileExternalIds: ['1', '2'],
      employees: roster,
      from: '2026-10-01',
      to: '2026-10-15',
    });
    expect(suggestion.coversFullRoster).toBe(true);
    expect(suggestion.suggestedScope).toBe('all_employees');
    expect(suggestion.missingFromFile).toEqual([]);
  });

  it('não sugere quadro completo quando falta matrícula ativa', () => {
    const suggestion = suggestTimesheetCoverageScope({
      fileExternalIds: ['1'],
      employees: roster,
      from: '2026-10-01',
      to: '2026-10-15',
    });
    expect(suggestion.coversFullRoster).toBe(false);
    expect(suggestion.suggestedScope).toBeNull();
    expect(suggestion.missingFromFile).toEqual(['2']);
  });

  it('aceita arquivo que cobre todas as matrículas cadastradas, inclusive remoto', () => {
    const suggestion = suggestTimesheetCoverageScope({
      fileExternalIds: ['1', '2', '3'],
      employees: roster,
      from: '2026-10-01',
      to: '2026-10-15',
    });
    expect(suggestion.suggestedScope).toBe('all_employees');
  });
});
