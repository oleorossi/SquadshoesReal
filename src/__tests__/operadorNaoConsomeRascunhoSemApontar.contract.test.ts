import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270109140000_operador_nao_consome_rascunho_sem_apontar.sql'),
  'utf8',
);

function corpo(nome: string): string {
  const i = SQL.indexOf(`FUNCTION public.${nome}`);
  expect(i, nome).toBeGreaterThan(0);
  const resto = SQL.slice(i + 1);
  const j = resto.indexOf('CREATE OR REPLACE FUNCTION');
  return SQL.slice(i, j < 0 ? undefined : i + 1 + j);
}

describe('migration 20270109140000 — operador não consome rascunho sem apontar', () => {
  it('não mexe em dado de produção, não faz setval e não cria tabela', () => {
    expect(SQL).not.toMatch(/setval\s*\(/i);
    expect(SQL).not.toMatch(/CREATE TABLE/i);
    expect(SQL).not.toMatch(/SELECT\s+public\.aplicar_bloqueio_operador_corte/i);
  });

  it('aborta com P0900 quando o apontamento pede confirmação e não gravou', () => {
    const fn = corpo('exigir_apontamento_gravado');
    expect(fn).toContain('needs_confirmation');
    expect(fn).toContain("USING ERRCODE = 'P0900'");
    expect(fn).toContain('warnings');
    expect(fn).toContain('O lançamento precisa de confirmação. Nada foi gravado.');
  });

  it('fecha a ficha só depois de exigir que o apontamento tenha gravado', () => {
    const fn = corpo('fechar_fichas_corte_operador');
    const exige = fn.indexOf('exigir_apontamento_gravado(public.apontar_talao_registrado');
    const consome = fn.indexOf('UPDATE public.operador_corte_numeros');
    expect(exige).toBeGreaterThan(0);
    expect(consome).toBeGreaterThan(exige);
    expect(fn).not.toMatch(/PERFORM public\.apontar_talao_registrado\(/);
  });

  it('o lançamento total aborta o lote se um talão pedir confirmação', () => {
    const fn = corpo('lancar_fichas_operador');
    const exige = fn.indexOf('exigir_apontamento_gravado(public.apontar_talao_registrado');
    const consome = fn.indexOf('UPDATE public.operador_corte_numeros');
    expect(exige).toBeGreaterThan(0);
    expect(consome).toBeGreaterThan(exige);
    expect(fn).toContain('aborta o lote inteiro');
    expect(fn).not.toMatch(/PERFORM public\.apontar_talao_registrado\(/);
  });
});
