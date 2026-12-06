import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const MIGRATION = resolve(__dirname, '../../supabase/migrations/20270104050000_solados_embalagem_por_pedido.sql');
const sql = readFileSync(MIGRATION, 'utf8');
// Remove comentários para os asserts olharem só o código.
const code = sql.replace(/--[^\n]*/g, '');

describe('migration 20270104050000 — solados e embalagem por pedido', () => {
  it('cria só funções de leitura (sem tabela, trigger ou escrita)', () => {
    expect(code).not.toMatch(/\bCREATE\s+TABLE\b/i);
    expect(code).not.toMatch(/\bCREATE\s+(OR\s+REPLACE\s+)?TRIGGER\b/i);
    expect(code).not.toMatch(/\b(INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM)\b/i);
    expect(code).not.toMatch(/\bsetval\b/i);
    expect((code.match(/\bSTABLE\b/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it('exige usuário aprovado e não expõe ao anon', () => {
    expect((code.match(/is_approved_user\(\)/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(code).toMatch(/REVOKE ALL ON FUNCTION public\.pv_sole_packaging_lines\(uuid\[\]\) FROM PUBLIC, anon/);
    expect(code).toMatch(/REVOKE ALL ON FUNCTION public\.sole_packaging_integrity_report\(\) FROM PUBLIC, anon/);
    expect(code).toMatch(/SET search_path TO 'public', 'extensions'/);
  });

  it('usa o mesmo plano de caixas do débito real', () => {
    expect(code).toMatch(/plan_packaging_for_order\(r\.o_id\)/);
  });

  it('não toca PVs protegidos nem flags do motor', () => {
    expect(sql).not.toMatch(/auto_motor_enabled|urgent_release_without_material/);
    expect(code).not.toMatch(/PV-00249|PV-00251|LOTE-00004/);
  });
});
