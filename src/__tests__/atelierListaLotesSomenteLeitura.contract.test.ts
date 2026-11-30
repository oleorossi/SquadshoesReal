import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const SQL = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270101071300_atelie_lista_lotes_somente_leitura.sql'),
  'utf8',
);
const HOOK = readFileSync(resolve(ROOT, 'src/hooks/useAtelier.ts'), 'utf8');

describe('Ateliê — lista de lotes só lê (hotfix FOR UPDATE)', () => {
  it('is_closed, em transação só de leitura, delega para a função sem trava', () => {
    expect(SQL).toContain("current_setting('transaction_read_only', true) = 'on'");
    expect(SQL).toContain('RETURN public.atelier_lot_kit_closed_readonly(p_lot_id)');
    expect(SQL).toContain('v_gate := public.atelier_refresh_lot_kit_gate(p_lot_id)');
    const isClosedStart = SQL.indexOf('FUNCTION public.atelier_lot_kit_is_closed(p_lot_id uuid)');
    const isClosedEnd = SQL.indexOf('$function$;', isClosedStart);
    const body = SQL.slice(isClosedStart, isClosedEnd);
    expect(isClosedStart).toBeGreaterThan(-1);
    expect(body.indexOf('atelier_lot_kit_closed_readonly')).toBeLessThan(
      body.indexOf('atelier_refresh_lot_kit_gate'),
    );
  });

  it('list_atelier_lots troca is_closed pela função só de leitura', () => {
    expect(SQL).toContain("v_old text := 'public.atelier_lot_kit_is_closed(l.id)'");
    expect(SQL).toContain("v_ro  text := 'public.atelier_lot_kit_closed_readonly(l.id)'");
    expect(SQL).toContain('EXECUTE v_new');
    expect(SQL).toContain("NOTIFY pgrst, 'reload schema'");
    expect(SQL).not.toMatch(/\bINSERT\b/);
    expect(SQL).not.toMatch(/\bDELETE\b/);
  });

  it('a tela do Ateliê carrega as duas RPCs STABLE que quebravam no GET', () => {
    expect(HOOK).toContain("rpc(\n        'list_atelier_lots_with_gate_refresh'");
    expect(HOOK).toContain("rpc('list_atelier_lots'");
  });
});
