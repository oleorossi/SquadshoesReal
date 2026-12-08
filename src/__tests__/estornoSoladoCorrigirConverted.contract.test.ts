import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270109090000_estorno_solado_corrigir_e_converted.sql'),
  'utf8',
);

function corpo(nome: string): string {
  const i = SQL.indexOf(`CREATE OR REPLACE FUNCTION public.${nome}`);
  expect(i, nome).toBeGreaterThan(0);
  const from = SQL.slice(i);
  const j = from.indexOf('\nCREATE OR REPLACE FUNCTION', 1);
  return j < 0 ? from : from.slice(0, j);
}

describe('migration 20270109090000 — estorno de solado na correção e na reserva converted', () => {
  it('não mexe em dado de produção, não faz setval e não cria tabela', () => {
    expect(SQL).toContain('estorno_solado_corrigir_20270109090000');
    expect(SQL).not.toMatch(/setval\s*\(/i);
    expect(SQL).not.toMatch(/CREATE TABLE/i);
    expect(SQL).not.toMatch(/\bDELETE FROM public\./);
  });

  it('a reserva converted volta a reserved quando a saída física é creditada', () => {
    const fn = corpo('restaurar_reserva_solado_apos_estorno');
    expect(fn).toContain("v_status = 'converted'");
    expect(fn).toContain("status = 'reserved'");
    expect(fn).toContain('quantity_consumed = GREATEST(0, v_consumed - v_qty)');
    expect(SQL).toContain('PERFORM public.restaurar_reserva_solado_apos_estorno');
  });

  it('crédito parcial soma os estornos já gravados e não recusa o movimento inteiro', () => {
    const fn = corpo('estornar_efeito_solado_lancamento');
    expect(fn).toContain('p_pares numeric DEFAULT NULL');
    expect(fn).toContain("i.movement_reason = 'estorno'");
    expect(fn).toContain('v_remain := GREATEST(0, COALESCE(v_out.quantity, 0) - COALESCE(v_already, 0))');
    expect(fn).not.toContain('NOT EXISTS');
  });

  it('corrigir fichas desfaz o solado até os pares estornados e devolve o talão', () => {
    const fn = corpo('corrigir_fichas_setor');
    expect(fn).toContain('estornar_efeito_solado_lancamento');
    expect(fn).toContain('v_ate, v_pares)');
    expect(fn).toContain('current_sector');
    expect(fn).not.toMatch(/UPDATE public\.order_stages/);
    expect(fn).toContain("'estorno_admin'");
  });
});
