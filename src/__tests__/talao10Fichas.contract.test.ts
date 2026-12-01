import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SQL = readFileSync(resolve(process.cwd(), 'supabase/migrations/20270101074000_talao_10_fichas.sql'), 'utf8');
const REGEN = readFileSync(resolve(process.cwd(), 'scripts/regerar-taloes-10-fichas.sql'), 'utf8');

describe('74000 — talão de 10 fichas', () => {
  it('gerador único com 10 fichas e último com o resto', () => {
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.talao_lots_por_fichas(');
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.talao_lots_for_order(p_order_id uuid)');
    expect(SQL).toContain('ELSE 10');
    expect(SQL).toContain('v_lots := public.talao_lots_for_order(p_order_id);');
    expect(SQL).toContain('v_lots := public.talao_lots_for_order(v_rec.id);');
    expect(SQL).not.toMatch(/talao_split_grade\(v_rec/);
  });
  it('não altera talão existente nem roda o backfill', () => {
    expect(SQL).not.toMatch(/^\s*(UPDATE|DELETE)\s/im);
    expect(SQL).not.toMatch(/^SELECT public\.backfill_taloes_ops_existentes\(\)/m);
    expect(SQL).not.toMatch(/CREATE TABLE/i);
  });
  it('script de regeração só mexe em talão sem progresso e protege PVs', () => {
    expect(REGEN).toContain("'PV-00249', 'PV-00251'");
    expect(REGEN).toContain('production_pointings');
    expect(REGEN).toContain('atelier_talao_os_items');
    expect(REGEN).toMatch(/ROLLBACK;\s*$/);
  });
});
