import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const FIX = '20270109210000_fix_live_blocked_e_custodia_kit.sql';
const SQL = readFileSync(resolve(ROOT, 'supabase/migrations', FIX), 'utf8');
const FASE23 = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270109200000_fases2_3_auditoria_producao.sql'),
  'utf8',
);

describe('Fases 2/3 — correção live_blocked e custódia do kit', () => {
  it('é a última migration, depois da Fase 2/3', () => {
    const files = readdirSync(resolve(ROOT, 'supabase/migrations'))
      .filter((f) => f.endsWith('.sql'))
      .sort();
    expect(files[files.length - 1]).toBe(FIX);
    expect(files.indexOf(FIX)).toBeGreaterThan(
      files.indexOf('20270109200000_fases2_3_auditoria_producao.sql'),
    );
  });

  it('bloqueio de solado usa quantity_short + kind sole_grade, não estoque global', () => {
    expect(SQL).toContain("metadata ->> 'kind', '') = 'sole_grade'");
    expect(SQL).toContain('quantity_short');
    expect(SQL).toContain('motor_material_eta');
    expect(SQL).not.toContain('p.quantity, 0) < COALESCE(mr.quantity_reserved');
    expect(SQL).not.toMatch(/JOIN public\.products p ON p\.id = mr\.product_id/);
  });

  it('falta física com OC hoje não usa o ok=false do gate de onda', () => {
    expect(SQL).toContain("pendencias_cadastrais");
    expect(SQL).not.toMatch(/v_gate->>'ok'\)::boolean/);
  });

  it('remove o gatilho que misturava kit de cabedal na custódia das tiras', () => {
    expect(FASE23).toContain('trg_custody_from_atelier_kit_movement');
    expect(SQL).toContain('DROP TRIGGER IF EXISTS trg_custody_from_atelier_kit_movement');
    expect(SQL).toContain('DROP FUNCTION IF EXISTS public.tg_custody_from_atelier_kit_movement()');
    expect(SQL).toContain("'atelier_kit_enviado'");
    expect(SQL).toContain('contractor_material_custody_movements');
    expect(SQL).not.toMatch(/CREATE TRIGGER trg_custody_from_atelier_kit_movement/);
  });
});
