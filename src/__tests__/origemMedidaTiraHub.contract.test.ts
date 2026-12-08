import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const migration = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270109090000_origem_medida_tira_hub.sql'),
  'utf8',
);

describe('origem da medida no assistente do Hub', () => {
  it('aprova a receita desta medida e não reescreve o catálogo existente', () => {
    expect(migration).toContain('public.confirm_artisanal_strap_material_conversion');
    expect(migration).toContain("'identity_basis', 'reference_base'");
    expect(migration).toContain('Só a tira overlock 5 mm é feita na fábrica');
    expect(migration).toContain('WHERE id = v_strap_group_id');
    expect(migration).not.toMatch(/UPDATE\s+public\.artisanal_strap_measures/i);
    expect(migration).not.toContain('INSERT INTO public.products');
    expect(migration).not.toContain('CREATE TABLE');
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.register_strap_measure_hub_origin[\s\S]*FROM PUBLIC, anon/);
  });
});
