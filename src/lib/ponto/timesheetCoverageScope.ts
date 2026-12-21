import type { Employee } from '@/hooks/useEmployees';
import { listSystemTimesheetEmployees } from '@/lib/ponto/systemTimesheet';

export type TimesheetCoverageScope = 'all_employees' | 'listed_employees';

export interface TimesheetCoverageScopeSuggestion {
  suggestedScope: TimesheetCoverageScope | null;
  coversFullRoster: boolean;
  fileExternalIds: string[];
  rosterExternalIds: string[];
  missingFromFile: string[];
}

function splitExternalIds(value: string | null | undefined): string[] {
  return String(value || '')
    .split(',')
    .map(id => id.trim())
    .filter(Boolean);
}

function uniqueSorted(ids: string[]): string[] {
  return Array.from(new Set(ids.map(id => id.trim()).filter(Boolean))).sort();
}

/**
 * Detecta se o arquivo já traz o quadro ativo do relógio (ou todas as
 * matrículas cadastradas no período). Nesse caso a prévia pode pré-selecionar
 * `all_employees` — único escopo que avança a cobertura global da folha.
 */
export function suggestTimesheetCoverageScope(args: {
  fileExternalIds: Array<string | null | undefined>;
  employees: Array<Pick<Employee, 'name' | 'external_id' | 'active' | 'admission_date' | 'termination_date' | 'payment_type'>>;
  from: string;
  to: string;
}): TimesheetCoverageScopeSuggestion {
  const fileExternalIds = uniqueSorted(args.fileExternalIds.map(id => String(id || '')));
  const roster = listSystemTimesheetEmployees(args.employees as Employee[], args.from, args.to);
  const rosterExternalIds = uniqueSorted(roster.flatMap(employee => splitExternalIds(employee.external_id)));
  const registeredExternalIds = uniqueSorted(
    args.employees.flatMap(employee => splitExternalIds(employee.external_id)),
  );

  const fileSet = new Set(fileExternalIds);
  const missingFromRoster = rosterExternalIds.filter(id => !fileSet.has(id));
  const missingFromRegistered = registeredExternalIds.filter(id => !fileSet.has(id));
  const coversActiveRoster = rosterExternalIds.length > 0 && missingFromRoster.length === 0;
  const coversRegistered = registeredExternalIds.length > 0 && missingFromRegistered.length === 0;
  const coversFullRoster = coversActiveRoster || coversRegistered;

  return {
    suggestedScope: coversFullRoster ? 'all_employees' : null,
    coversFullRoster,
    fileExternalIds,
    rosterExternalIds,
    missingFromFile: coversActiveRoster ? [] : missingFromRoster,
  };
}
