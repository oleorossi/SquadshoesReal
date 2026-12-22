import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');

const MIGRATION = read('supabase/migrations/20270109190000_ponto_import_preserva_ordem_virada.sql');
const IMPORT_HOOK = read('src/hooks/useTimesheet.ts');
const MERGE_TS = read('src/lib/ponto/systemTimesheet.ts');

describe('importação de ponto preserva a ordem da virada', () => {
  it('o merge SQL deixa de ordenar por HH:MM', () => {
    expect(MIGRATION).toContain("jsonb_agg(raw ORDER BY source_order, ord)");
    expect(MIGRATION).not.toContain("jsonb_agg(raw ORDER BY punch_key");
    expect(MIGRATION).toContain('incoming_first_ord');
  });

  it('o dedup da prévia não reordena batidas do mesmo dia', () => {
    expect(IMPORT_HOOK).toContain('for (const punch of [...existing.punches, ...rec.punches])');
    expect(IMPORT_HOOK).not.toContain('Array.from(new Set([...existing.punches, ...rec.punches])).sort()');
  });

  it('o espelho TS do merge também preserva a cauda', () => {
    expect(MERGE_TS).toContain('return [...merged.values()]');
    expect(MERGE_TS).not.toContain(".sort(([left], [right]) => left.localeCompare(right))");
  });
});
