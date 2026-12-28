/**
 * Capacidade diária de tiras: só a fábrica (Overlock 5 mm).
 * Prestador não exige cadastro nem é suspenso por falta de capacidade.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const MIG = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270109230000_liberar_capacidade_diaria_prestador_tiras.sql'),
  'utf8',
);

function functionBody(name: string, nextMarker: string) {
  const start = MIG.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  const end = MIG.indexOf(nextMarker, start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return MIG.slice(start, end);
}

describe('capacidade diária só na produção interna de tiras', () => {
  const ensure = functionBody(
    'ensure_strap_production_contribution',
    'COMMENT ON FUNCTION public.ensure_strap_production_contribution',
  );
  const schedule = functionBody(
    'schedule_strap_batch_item',
    'CREATE OR REPLACE FUNCTION public.ensure_strap_production_contribution',
  );
  const queue = functionBody(
    'list_strap_canonical_action_queue',
    '-- 20270109230000 fim da fila',
  );

  it('permite lote de prestador sem perfil de capacidade e mantém a trava da fábrica', () => {
    expect(MIG).toContain('ALTER COLUMN capacity_profile_id DROP NOT NULL');
    expect(MIG).toContain('ALTER COLUMN capacity_m_per_open_day_snapshot DROP NOT NULL');
    expect(MIG).toContain('strap_production_batches_capacity_ck');
    expect(MIG).toContain("executor_type = 'factory'");
    expect(MIG).toContain('capacity_m_per_open_day_snapshot > 0');
    expect(MIG).toContain('capacity_profile_id IS NULL');
    expect(MIG).not.toMatch(/CREATE TABLE/i);
    expect(MIG).not.toMatch(/^UPDATE\s+public\./im);
  });

  it('contractor sem strap_executor_capacities não suspende por capacidade', () => {
    expect(ensure).toContain("IF v_recipe.executor_type = 'factory' THEN");
    expect(ensure).toContain("suspension_reason = 'Capacidade diaria do executor nao cadastrada'");
    expect(ensure).toContain('v_capacity := NULL');
    expect(ensure).toContain('v_calendar_id');
    const factoryOnly = ensure.slice(ensure.indexOf("IF v_recipe.executor_type = 'factory' THEN"));
    expect(factoryOnly.indexOf("RETURN NULL")).toBeGreaterThan(0);
    expect(ensure).toContain('public.calculate_strap_base_napa_m');
  });

  it('contractor sem default_contractor_id reporta falta de prestador, não de capacidade', () => {
    expect(ensure).toContain("v_recipe.executor_type = 'contractor' AND v_recipe.default_contractor_id IS NULL");
    expect(ensure).toContain("suspension_reason = 'Prestador padrao nao definido na receita da tira'");
    const missingContractor = ensure.slice(
      ensure.indexOf("v_recipe.executor_type = 'contractor' AND v_recipe.default_contractor_id IS NULL"),
      ensure.indexOf('SELECT * INTO v_capacity FROM public.strap_executor_capacities c'),
    );
    expect(missingContractor).toContain('Prestador padrao nao definido na receita da tira');
    expect(missingContractor).not.toContain('Capacidade diaria do executor nao cadastrada');
  });

  it('contractor não é suspenso por falta de capacidade diária no scheduler', () => {
    expect(schedule).toContain("IF v_batch.executor_type = 'contractor' THEN");
    const contractorBranch = schedule.slice(
      schedule.indexOf("IF v_batch.executor_type = 'contractor' THEN"),
      schedule.indexOf("RAISE EXCEPTION 'Capacidade vigente do executor nao encontrada para o prazo do lote'"),
    );
    expect(contractorBranch).toContain('scheduled_m = planned_finished_m');
    expect(contractorBranch).toContain('unscheduled_m = 0');
    expect(contractorBranch).toContain("ELSE 'planned'");
    expect(contractorBranch).toContain("status IN ('in_progress', 'partial', 'completed')");
    expect(contractorBranch).toContain(
      'production_start_date = coalesce(production_start_date, least(current_date, deadline))',
    );
    expect(contractorBranch).not.toContain(
      'production_start_date = coalesce(production_start_date, current_date)',
    );
    expect(contractorBranch).not.toContain('Sem capacidade disponivel entre hoje e o prazo da tira');
    expect(contractorBranch).not.toContain('Capacidade vigente do executor nao encontrada');
  });

  it('migration posterior recorta start do prestador ao prazo se 230000 já rodou', () => {
    const patch = readFileSync(
      resolve(ROOT, 'supabase/migrations/20270109240000_prestador_tira_start_nao_passa_do_prazo.sql'),
      'utf8',
    );
    expect(patch).toContain('schedule_strap_batch_item(uuid,text,uuid)');
    expect(patch).toContain(
      'production_start_date = coalesce(production_start_date, current_date)',
    );
    expect(patch).toContain(
      'production_start_date = coalesce(production_start_date, least(current_date, deadline))',
    );
    expect(patch).toContain('strap_production_batches_dates_ck');
    expect(patch).not.toMatch(/CREATE TABLE/i);
    expect(patch).not.toMatch(/^UPDATE\s+public\./im);
  });

  it('factory (Overlock 5 mm) continua usando capacidade diária', () => {
    expect(schedule).toContain("RAISE EXCEPTION 'Capacidade vigente do executor nao encontrada para o prazo do lote'");
    expect(schedule).toContain('Sem capacidade disponivel entre hoje e o prazo da tira');
    expect(schedule).toContain('is_strap_calendar_open(v_capacity.calendar_id, v_day)');
    expect(ensure).toContain("suspension_reason = 'Capacidade diaria do executor nao cadastrada'");
  });

  it('a fila canônica só cobra capacidade diária da fábrica', () => {
    expect(queue).toContain("'executor_capacity_missing'::text");
    expect(queue).toContain("AND recipe.executor_type = 'factory'");
    expect(queue).toContain("AND b.executor_type = 'factory'");
    expect(MIG).toContain('CREATE OR REPLACE FUNCTION public.list_strap_canonical_action_queue()');
  });
});
