import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Migration viva que define a regra atual (supercede 20270101044300). */
const SQL = readFileSync(
  resolve(__dirname, '../../supabase/migrations/20270109180000_ponto_n2_almoco_automatico.sql'),
  'utf8',
);

describe('diário de ponto — n=2 paga com almoço automático (migration 20270109180000)', () => {
  it('redefine calculate_day_summary, helper e a view de pendências no mesmo arquivo', () => {
    expect(SQL).toMatch(/CREATE OR REPLACE FUNCTION public\.two_punches_need_lunch_marks/);
    expect(SQL).toMatch(/CREATE OR REPLACE FUNCTION public\.calculate_day_summary/);
    expect(SQL).toMatch(/CREATE OR REPLACE VIEW public\.v_pending_time_records/);
    expect(SQL).toMatch(/\nBEGIN;\n/);
    expect(SQL.trimEnd()).toMatch(/COMMIT;$/);
  });

  it('n=2 não vira irregular por falta de almoço', () => {
    expect(SQL).not.toMatch(/v_n2_pending := public\.two_punches_need_lunch_marks/);
    expect(SQL).not.toContain("partial_reason', 'faltam_batidas_almoco'");
    expect(SQL).toContain("WHEN v_count = 3 THEN 'punches_impar'");
    expect(SQL).toContain('v_worked > 360');
    expect(SQL).not.toMatch(/IF v_count < 4 OR \(v_count % 2\) <> 0 THEN/);
  });

  it('a fila não lista n=2', () => {
    expect(SQL).not.toMatch(/rwg\.pc = 2 AND public\.two_punches_need_lunch_marks\(rwg\.punches\)/);
    expect(SQL).toMatch(/\(rwg\.pc % 2\) <> 0/);
  });

  it('helper n=2 nunca pede marcas de almoço', () => {
    expect(SQL).toMatch(/n=2 nunca exige marcas de almoço/);
    expect(SQL).toMatch(/RETURN false;/);
  });

  it('preserva security_invoker na view', () => {
    expect(SQL).toMatch(/WITH \(security_invoker = true\)/);
  });
});
