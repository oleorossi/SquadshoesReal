import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');

const MIGRATION = read('supabase/migrations/20270109170000_corrigir_escopo_cobertura_importacao_ponto.sql');
const HISTORY_HOOK = read('src/hooks/useTimeImportLogs.ts');
const HISTORY_PANEL = read('src/components/timesheet/ImportHistoryPanel.tsx');
const PAGE = read('src/pages/Timesheet.tsx');

describe('correção de escopo da importação de ponto', () => {
  it('libera só coverage_scope no protocolo fechado, via RPC com justificativa', () => {
    expect(MIGRATION).toContain("current_setting('app.timesheet_coverage_scope_correction', true) = 'on'");
    expect(MIGRATION).toContain('CREATE OR REPLACE FUNCTION public.correct_time_import_coverage_scope');
    expect(MIGRATION).toContain("PERFORM set_config('app.timesheet_coverage_scope_correction', 'on', true)");
    expect(MIGRATION).toContain("GRANT EXECUTE ON FUNCTION public.correct_time_import_coverage_scope(uuid, text, text)");
    expect(MIGRATION).toContain('A correção de escopo só pode alterar coverage_scope e a observação do protocolo.');
    expect(MIGRATION).not.toContain('SELECT public.aplicar_bloqueio_operador_corte()');
  });

  it('expõe a correção no histórico e pré-seleciona quadro completo na prévia', () => {
    expect(HISTORY_HOOK).toContain("'correct_time_import_coverage_scope'");
    expect(HISTORY_HOOK).toContain("queryKey: ['timesheet_coverage']");
    expect(HISTORY_PANEL).toContain('Corrigir escopo da cobertura');
    expect(HISTORY_PANEL).toContain('useCorrectTimeImportCoverageScope');
    expect(PAGE).toContain('suggestTimesheetCoverageScope');
    expect(PAGE).toContain("coverageSuggestion.suggestedScope === 'all_employees'");
    expect(PAGE).toContain('não avança a cobertura global da folha');
    expect(PAGE).toContain('detectTimesheetImportPunchLoss');
    expect(PAGE).toContain('menos batidas do que o já gravado');
  });
});
