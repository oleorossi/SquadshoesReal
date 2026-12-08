import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const migration = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270109090000_origem_medida_tira_hub.sql'),
  'utf8',
);
const identity = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270109100000_ficha_tira_artesanal_sem_origem_hub.sql'),
  'utf8',
);
const viability = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270109110000_ficha_tira_viabilidade_aviso.sql'),
  'utf8',
);
const ensaio = readFileSync(
  resolve(ROOT, 'scripts/teste-ficha-tira-sem-origem-hub.sql'),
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

describe('ficha aceita tira artesanal sem origem no Hub', () => {
  it('o gatilho segue a mesma política do front e não altera dados', () => {
    expect(identity).toContain('SECURITY DEFINER');
    expect(identity).toContain("SET search_path TO 'public'");
    expect(identity).toContain('ficha_tira_artesanal_sem_origem_hub_20270109100000');
    expect(identity).toContain('strap_group.is_artisanal_strap');
    expect(identity).toContain("strap_group.strap_origin IN ('prestador', 'fabrica')");
    expect(identity).toContain("v_origem = 'sempre_sku_acabado'");
    expect(identity).toContain('public.is_ready_made_strap_group(v_mapped_group)');
    expect(identity).toContain('public.is_ready_made_strap_group(v_line_group_id)');
    expect(identity).toContain('Medida da tira sem producao interna cadastrada');
    expect(identity).not.toMatch(/\bUPDATE\s+public\./);
    expect(identity).not.toContain('INSERT INTO');
    expect(identity).not.toContain('CREATE TABLE');
  });
});

describe('viabilidade da ficha vira aviso sem receita', () => {
  it('mantém SECURITY, search_path e o GRANT só para service_role', () => {
    expect(viability).toContain('SECURITY DEFINER');
    expect(viability).toContain("SET search_path TO 'public'");
    expect(viability).toContain('sem_receita_sem_os');
    expect(viability).toContain("p_scope = 'ficha' AND v_sheet_warning");
    expect(viability).toContain('v_identity_group');
    expect(viability).toMatch(/REVOKE ALL ON FUNCTION public\.strap_line_viability\(jsonb, text, jsonb, uuid\) FROM PUBLIC, anon/);
    expect(viability).toContain('GRANT EXECUTE ON FUNCTION public.strap_line_viability(jsonb, text, jsonb, uuid) TO service_role');
    expect(viability).not.toContain('TO authenticated');
  });

  it('o ensaio cobre os casos que precisam falhar', () => {
    expect(ensaio).toContain('BEGIN;');
    expect(ensaio).toContain('ROLLBACK;');
    expect(ensaio).toContain('Strass 15mm reference_base');
    expect(ensaio).toContain('15mm sem grupo');
    expect(ensaio).toContain('chata 16mm pronta');
    expect(ensaio).toContain('medida 15mm com grupo Strass');
  });
});
