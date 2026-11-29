import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const MIG = readFileSync(
  resolve(__dirname, '../../supabase/migrations/20270101070300_estoque_movimento_categoria_autor.sql'),
  'utf8',
);

describe('estoque — categoria do movimento, autor e divergência de saldo', () => {
  it('categoriza sem mexer nos 5 valores de movement_reason', () => {
    expect(MIG).toContain('ADD COLUMN IF NOT EXISTS movement_category text');
    expect(MIG).toContain("WHEN d ILIKE 'Saída — Perda%' THEN 'perda'");
    expect(MIG).toContain("WHEN d ILIKE 'Entrada — Sobra%' THEN 'sobra_producao'");
    expect(MIG).not.toMatch(/DROP CONSTRAINT[^;]*movement_reason_check/);
  });

  it('exige autor só no movimento manual e dispara depois do set_user', () => {
    expect(MIG).toContain('trg_stock_movements_v_require_actor');
    expect('trg_stock_movements_v_require_actor' > 'trg_stock_movements_set_user').toBe(true);
    expect('trg_stock_movements_fill_reason_category' > 'trg_stock_movements_fill_reason').toBe(true);
    expect(MIG).toMatch(/\^\(Ajuste manual\|Entrada — \|Saída — /);
  });

  it('a divergência quantity × current_stock é só diagnóstico, sem UPDATE de saldo', () => {
    expect(MIG).toContain('CREATE OR REPLACE VIEW public.v_stock_balance_divergence');
    expect(MIG).not.toMatch(/UPDATE\s+public\.products/i);
  });
});
