import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270101067400_guard_paralelos_e_retorno_atelie.sql'),
  'utf8',
);

describe('guard de início de setor: paralelos e retorno do Ateliê', () => {
  it('irmão do mesmo grupo paralelo não conta como setor anterior', () => {
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.fn_guard_manual_stage_transition()');
    expect(SQL).toContain('parallel_group');
    expect(SQL).toContain('IS DISTINCT FROM v_my_level');
  });

  it('mantém a regra: anterior concluído ou com pares entregues', () => {
    expect(SQL).toContain("v_prev_status IS DISTINCT FROM 'concluido'");
    expect(SQL).toContain('AND COALESCE(v_prev_processed, 0) <= 0');
    expect(SQL).toContain('não pode iniciar porque o setor anterior');
  });

  it('retorno do Ateliê marca a sincronização e o guard a respeita', () => {
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.atelier_sync_stage_from_job(p_job_id uuid)');
    expect(SQL).toContain("set_config('app.atelier_stage_sync', '1', true)");
    expect(SQL).toContain("current_setting('app.atelier_stage_sync', true)");
  });
});
