import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  resolve(__dirname, '../../supabase/migrations/20270109070000_compra_por_uso.sql'),
  'utf8',
);

describe('list_compra_componentes_peso', () => {
  it('devolve o componente cru da ficha e não promove Forração Palmilha a Forração', () => {
    expect(sql).toContain("NULLIF(btrim(line->>'component'), '') AS component");
    expect(sql).not.toMatch(/CASE[\s\S]*Forração Palmilha[\s\S]*Forração/);
    expect(sql).toContain("so.status IN ('Aprovado', 'Em Produção')");
    expect(sql).toContain('IF NOT public.is_approved_user() THEN');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.list_compra_componentes_peso() FROM PUBLIC, anon');
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE)\b/);
    expect(sql).not.toMatch(/CREATE TABLE/i);
  });
});
