import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270109150000_corrigir_fichas_setor_total_op.sql'),
  'utf8',
);

describe('migration 20270109150000 — corrigir fichas no total da OP', () => {
  it('não grava dado de produção nem cria tabela', () => {
    expect(SQL).not.toMatch(/setval\s*\(/i);
    expect(SQL).not.toMatch(/CREATE TABLE/i);
    expect(SQL).not.toMatch(/\bDELETE FROM public\./);
    expect(SQL).not.toMatch(/\bINSERT INTO public\./);
  });

  it('p_fichas continua sendo o total do setor e SETORES_SEGUINTES não fura com cascata', () => {
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.corrigir_fichas_setor');
    expect(SQL).toContain('SETORES_SEGUINTES:');
    expect(SQL).not.toMatch(/AND NOT COALESCE\(p_confirmar_cascata/);
    expect(SQL).toContain('p_confirmar_cascata NÃO desfaz os seguintes');
  });

  it('depois da correção o talão volta ao setor que ainda tem saldo', () => {
    expect(SQL).toContain('current_sector');
    expect(SQL).toContain('v_lots uuid[]');
    expect(SQL).toContain('canonical_stage_order');
  });
});
