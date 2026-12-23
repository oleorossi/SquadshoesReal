import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270101073100_cabedal_complexo_itens_por_componente.sql'),
  'utf8',
);

describe('cabedal complexo por item — correção por componente (mig 73100)', () => {
  it('só troca duas funções e não mexe em dados', () => {
    expect(sql.match(/CREATE OR REPLACE FUNCTION/g)).toHaveLength(2);
    expect(sql).toContain('FUNCTION public.atelier_pv_kit_lines');
    expect(sql).toContain('FUNCTION public.atelier_resolve_sector_product_ids');
    expect(sql).not.toMatch(/\b(INSERT INTO|UPDATE public\.|DELETE FROM|ALTER TABLE|DROP )/);
  });

  it('cabedal marcado usa a linha "Cabedal" do consumo (variante do PV)', () => {
    expect(sql).toContain("(tg.item_kind = 'upper' AND dl.comp = 'Cabedal')");
    expect(sql).toContain('COALESCE(d.component, \'\') AS comp');
  });

  it('tira marcada não puxa forração nem cabedal para a OC do kit', () => {
    expect(sql).not.toMatch(/item_kind = 'strap'[\s\S]{0,120}group_ids/);
    expect(sql).not.toContain('strap_p');
    expect(sql).toContain("dl.comp NOT IN ('Cabedal', 'Forração Palmilha', 'Palmilha')");
  });

  it('reserva de cabedal prefere o material da variante do PV', () => {
    expect(sql).toContain('LEFT JOIN public.reference_material_variants v ON v.id = soi.material_variant_id');
    expect(sql).toContain('v_kit IS NULL OR o.pid = ANY (v_kit)');
  });
});
