import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270109080000_estorno_lancamento_por_setor.sql'),
  'utf8',
);

function corpo(nome: string): string {
  const i = SQL.indexOf(`FUNCTION public.${nome}`);
  expect(i, nome).toBeGreaterThan(0);
  return SQL.slice(i, i + 30000);
}

describe('migration 20270109080000 — estorno por setor', () => {
  it('não mexe em dado de produção, não faz setval e não cria tabela', () => {
    expect(SQL).not.toMatch(/setval\s*\(/i);
    expect(SQL).not.toMatch(/CREATE TABLE/i);
    expect(SQL).not.toMatch(/\bDELETE FROM public\./);
    expect(SQL).not.toMatch(/SELECT\s+public\.aplicar_bloqueio_operador_corte/i);
  });

  it('estorna com apontar_talao_registrado, origem estorno_admin, motivo e idempotência', () => {
    const fn = corpo('estornar_lancamento_setores');
    expect(fn).toContain("apontar_talao_registrado");
    expect(fn).toContain("'estorno_admin'");
    expect(fn).toContain('p_motivo');
    expect(fn).toContain('p_client_request_id');
    expect(fn).toContain('idempotent');
    expect(fn).toContain('Informe o motivo do estorno.');
  });

  it('admin estorna qualquer um; encarregado só o próprio, em 24 horas, sem setor seguinte', () => {
    const fn = corpo('estornar_lancamento_setores');
    expect(fn).toContain("has_role(v_uid, 'admin'::public.app_role)");
    expect(fn).toContain("has_role(v_uid, 'gerente'::public.app_role)");
    expect(fn).toContain("interval '24 hours'");
    expect(fn).toContain('Encarregado só estorna lançamento que ele mesmo fez.');
    expect(fn).toContain('SETORES_SEGUINTES:');
    expect(fn).toContain('p_confirmar_cascata');
    expect(fn).toContain('canonical_stage_order');
  });

  it('bloqueia OP finalizada, faturada ou expedida e devolve o talão ao setor que ainda tem saldo', () => {
    expect(corpo('op_bloqueia_estorno')).toContain("'finalizado'");
    expect(corpo('op_bloqueia_estorno')).toContain("'faturado'");
    expect(corpo('op_bloqueia_estorno')).toContain("'expedido'");
    expect(corpo('estornar_lancamento_setores')).toContain('current_sector');
    expect(SQL).toContain('Palmilha · Forração');
  });

  it('cancela a fatia de solado sem apagar e credita a saída no ledger', () => {
    const fn = corpo('estornar_efeito_solado_lancamento');
    expect(fn).toContain("'pending_reconciliation'");
    expect(fn).toContain("status = 'cancelled'");
    expect(fn).not.toContain('DELETE FROM public.material_reservations');
    expect(fn).toContain("'in'");
    expect(fn).toContain("'estorno'");
    expect(fn).not.toContain('estorno_solagem');
    expect(fn).toContain('Estorno do solado falhou');
    expect(fn).not.toContain('crédito de estoque');
    expect(fn).toContain('effective_grade');
  });

  it('só o apontamento baixa a Solagem; o gatilho do estágio não debita de novo', () => {
    const ate = (nome: string) => {
      const i = SQL.indexOf(`CREATE OR REPLACE FUNCTION public.${nome}`);
      expect(i, nome).toBeGreaterThan(0);
      const resto = SQL.slice(i + 1);
      const j = resto.indexOf('CREATE OR REPLACE FUNCTION');
      return SQL.slice(i, j < 0 ? undefined : i + 1 + j);
    };
    const stage = ate('tg_debit_sole_on_solagem_stage_progress');
    const pointing = ate('tg_debit_sole_on_solagem_pointing');
    expect(stage).not.toContain('debit_sole_grade_up_to');
    expect(stage).toContain('RETURN NEW');
    expect(pointing).toContain('debit_sole_grade_up_to');
    expect(pointing).toContain('NEW.quantity');
    expect(pointing).toContain('sole_grade_already_debited_pairs');
    expect(SQL).toContain('trg_debit_sole_on_solagem_pointing');
    expect(SQL).toContain('trg_debit_sole_on_solagem_stage_progress');
    expect(SQL).toContain('24 pares');
  });

  it('o pulo da Solagem no command grava o teto antes da baixa, uma vez', () => {
    expect(SQL).toContain("v_skip_canon = ''Solagem''");
    expect(SQL).toContain('p_quantity::text, true');
    expect(SQL).toContain('app.solagem_pointing_id');
    expect(SQL).toContain('bloco do pulo da Solagem apareceu');
  });

  it('a baixa física aponta o apontamento pela coluna, e o estorno não lê a descrição', () => {
    expect(SQL).toContain('ADD COLUMN IF NOT EXISTS production_pointing_id uuid');
    expect(SQL).toContain('NEW.production_pointing_id := v_pid::uuid');
    const estorno = (() => {
      const i = SQL.indexOf('CREATE OR REPLACE FUNCTION public.estornar_efeito_solado_lancamento');
      const resto = SQL.slice(i + 1);
      const j = resto.indexOf('CREATE OR REPLACE FUNCTION');
      return SQL.slice(i, i + 1 + j);
    })();
    expect(estorno).toContain('sm.production_pointing_id = ANY (p_pointing_ids)');
    expect(estorno).not.toContain('[pointing:');
    expect(estorno).toContain('v_out.production_pointing_id');
  });

  it('a baixa da Solagem conta pendente e reservado e fica na quantidade do apontamento', () => {
    const ja = corpo('sole_grade_already_debited_pairs');
    expect(ja).toContain("'pending_reconciliation'");
    expect(ja).toContain("'reserved'");
    expect(ja).toContain("'converted'");
    const up = corpo('debit_sole_grade_up_to');
    expect(up).toContain('app.solagem_pointing_pairs');
    expect(up).toContain('240');
    expect(up).toContain('720');
    expect(SQL).toContain('trg_ad_solagem_cap_baixa');
  });

  it('corrigir para N fichas gera estorno e não faz UPDATE direto no estágio', () => {
    const fn = corpo('corrigir_fichas_setor');
    expect(fn).toContain("'estorno_admin'");
    expect(fn).toContain('apontar_talao_registrado');
    expect(fn).not.toMatch(/UPDATE public\.order_stages/);
    expect(fn).toContain('Para aumentar, lance na Gestão');
  });

  it('o histórico marca o estorno por setor, não pelo lote inteiro', () => {
    const fn = corpo('get_historico_lancamentos');
    expect(fn).toContain('canonical_stage_name(z.stage_name) = public.canonical_stage_name(pp.stage_name)');
    expect(fn).toContain('reversed_by_name');
    expect(fn).not.toContain(
      "'reversed', EXISTS (SELECT 1 FROM public.production_pointings x\n                                        WHERE x.reverses_batch_id = COALESCE(pp.launch_batch_id, pp.id))",
    );
    expect(corpo('get_lancamentos_da_op')).toContain('GROUP BY b.batch_key, b.stage');
  });

  it('o gatilho deixa o encarregado gravar estorno_admin só com a autorização da Gestão', () => {
    const fn = corpo('tg_pointing_launch_meta_scope');
    expect(fn).toContain('app.estorno_autorizado');
    expect(fn).toContain("has_role(v_uid, 'gerente'::public.app_role)");
    expect(fn).toContain('Operador de corte só pode desfazer o próprio último lançamento.');
  });
});
