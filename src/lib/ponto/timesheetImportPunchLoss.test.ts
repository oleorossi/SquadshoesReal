import { describe, expect, it } from 'vitest';
import { detectTimesheetImportPunchLoss } from './timesheetImportPunchLoss';

describe('detectTimesheetImportPunchLoss', () => {
  it('acusa quando o arquivo novo tem menos batidas que o dia já gravado', () => {
    const report = detectTimesheetImportPunchLoss(
      [{
        employeeExternalId: '12',
        recordDate: '2026-10-02',
        punches: ['08:01', '12:04', '13:09', '18:26'],
      }],
      [{
        employeeExternalId: '12',
        recordDate: '2026-10-02',
        punches: ['08:01', '12:04', '13:09', '15:40', '15:52', '18:26'],
      }],
    );
    expect(report.lostPunchCount).toBe(2);
    expect(report.days).toEqual([{
      employeeExternalId: '12',
      recordDate: '2026-10-02',
      storedCount: 6,
      incomingCount: 4,
      missingPunches: ['15:40', '15:52'],
    }]);
  });

  it('não acusa perda quando o arquivo novo preserva as batidas gravadas', () => {
    const report = detectTimesheetImportPunchLoss(
      [{
        employeeExternalId: '12',
        recordDate: '2026-10-02',
        punches: ['08:01', '12:04', '13:09', '18:26', '02:22'],
      }],
      [{
        employeeExternalId: '12',
        recordDate: '2026-10-02',
        punches: ['08:01', '12:04', '13:09', '18:26'],
      }],
    );
    expect(report.days).toEqual([]);
    expect(report.lostPunchCount).toBe(0);
  });
});
