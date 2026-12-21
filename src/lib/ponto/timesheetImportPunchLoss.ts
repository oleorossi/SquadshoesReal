export interface TimesheetPunchSnapshot {
  employeeExternalId: string;
  recordDate: string;
  punches: string[];
}

export interface TimesheetPunchLossDay {
  employeeExternalId: string;
  recordDate: string;
  storedCount: number;
  incomingCount: number;
  missingPunches: string[];
}

export interface TimesheetPunchLossReport {
  days: TimesheetPunchLossDay[];
  storedPunchCount: number;
  incomingPunchCount: number;
  lostPunchCount: number;
}

function punchKey(punch: string): string {
  const clean = String(punch || '').replace(/[*"]/g, '').trim();
  return /^\d{2}:\d{2}/.test(clean) ? clean.slice(0, 5) : clean;
}

function uniqueKeys(punches: string[]): string[] {
  return Array.from(new Set((punches || []).map(punchKey).filter(Boolean))).sort();
}

/**
 * Compara o arquivo da prévia com o que já está gravado no período.
 * RelatórioPresença (resumo) pode trazer menos batidas que um RegistroPresença
 * anterior; a importação substitui as batidas brutas do dia.
 */
export function detectTimesheetImportPunchLoss(
  incoming: TimesheetPunchSnapshot[],
  stored: TimesheetPunchSnapshot[],
): TimesheetPunchLossReport {
  const storedByKey = new Map<string, string[]>();
  for (const row of stored || []) {
    const externalId = String(row.employeeExternalId || '').trim();
    const date = String(row.recordDate || '');
    if (!externalId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    storedByKey.set(`${externalId}__${date}`, uniqueKeys(row.punches));
  }

  const days: TimesheetPunchLossDay[] = [];
  let storedPunchCount = 0;
  let incomingPunchCount = 0;
  let lostPunchCount = 0;

  for (const row of incoming || []) {
    const externalId = String(row.employeeExternalId || '').trim();
    const date = String(row.recordDate || '');
    if (!externalId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const incomingPunches = uniqueKeys(row.punches);
    if (incomingPunches.length === 0) continue;
    const storedPunches = storedByKey.get(`${externalId}__${date}`) || [];
    storedPunchCount += storedPunches.length;
    incomingPunchCount += incomingPunches.length;
    const incomingSet = new Set(incomingPunches);
    const missingPunches = storedPunches.filter(punch => !incomingSet.has(punch));
    if (missingPunches.length === 0) continue;
    lostPunchCount += missingPunches.length;
    days.push({
      employeeExternalId: externalId,
      recordDate: date,
      storedCount: storedPunches.length,
      incomingCount: incomingPunches.length,
      missingPunches,
    });
  }

  days.sort((a, b) => a.recordDate.localeCompare(b.recordDate) || a.employeeExternalId.localeCompare(b.employeeExternalId));
  return { days, storedPunchCount, incomingPunchCount, lostPunchCount };
}
