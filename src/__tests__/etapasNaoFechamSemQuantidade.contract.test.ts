import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const SQL = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270101074400_etapas_nao_fecham_sem_quantidade.sql'),
  'utf8',
);

describe('Etapas da OP não fecham sozinhas com 0 pares', () => {
  it('o gatilho do kanban só fecha etapa anterior completa ou sem quantidade planejada', () => {
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.sync_order_stages_with_kanban()');
    expect(SQL).toContain('COALESCE(quantity_total, 0) <= 0');
    expect(SQL).toContain('COALESCE(quantity_processed, 0) >= quantity_total');
  });

  it('não altera dados e mantém o Pronto como fechamento explícito', () => {
    expect(SQL).not.toMatch(/UPDATE public\.order_stages[\s\S]*OP-2026-06228/);
    expect(SQL).toContain("IF NEW.production_step = 'Pronto' THEN");
  });
});
