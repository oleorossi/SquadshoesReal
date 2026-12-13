import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270109130000_limpar_rascunho_coberto_no_lancamento.sql'),
  'utf8',
);
const GESTAO = readFileSync(resolve(process.cwd(), 'src/pages/GestaoTaloes.tsx'), 'utf8');
const APP = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');

describe('Limpar rascunho coberto pelo lançamento', () => {
  it('é proposta e não abre a função para anon nem authenticated', () => {
    expect(SQL).toMatch(/NÃO APLICAR/);
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.limpar_rascunho_corte_coberto(');
    expect(SQL).toContain('LEAST(v_antes, v_val)');
    expect(SQL).toContain('IF to_regclass(\'public.operador_corte_numeros\') IS NULL THEN');
    expect(SQL).toContain('REVOKE ALL ON FUNCTION public.limpar_rascunho_corte_coberto(uuid, text, jsonb) FROM PUBLIC, anon, authenticated');
    expect(SQL).not.toContain('GRANT EXECUTE ON FUNCTION public.limpar_rascunho_corte_coberto(uuid, text, jsonb) TO authenticated');
    expect(SQL).not.toContain('CREATE TABLE');
  });

  it('limpa dentro de apontar_talao, depois do recibo e antes de gravar o talão', () => {
    const recibo = SQL.indexOf('IF FOUND THEN RETURN v_receipt');
    const confirma = SQL.indexOf('needs_confirmation');
    const limpa = SQL.indexOf('PERFORM public.limpar_rascunho_corte_coberto(');
    const update = SQL.indexOf('UPDATE public.order_lots');
    expect(recibo).toBeGreaterThan(0);
    expect(recibo).toBeLessThan(limpa);
    expect(confirma).toBeLessThan(limpa);
    expect(limpa).toBeLessThan(update);
    expect(SQL).toContain('apontar_talao_lote');
    expect(SQL).toContain('fechar_fichas_corte_operador');
    expect(SQL).toContain('lancar_fichas_operador');
    expect(SQL).toContain('v_sum > 0');
    expect(SQL).not.toContain('CREATE OR REPLACE FUNCTION public.apontar_talao_lote');
    expect(SQL).not.toContain('CREATE OR REPLACE FUNCTION public.fechar_fichas_corte_operador');
  });

  it('a grade é o corte do operador e a Gestão não tem seletor de prévia', () => {
    const painel = readFileSync(resolve(process.cwd(), 'src/components/taloes/ModoOperadorPainel.tsx'), 'utf8');
    const hook = readFileSync(resolve(process.cwd(), 'src/hooks/useCorteOperador.ts'), 'utf8');
    expect(painel).toContain('<UxGrade');
    expect(painel).toContain('useGuardarCorte');
    expect(hook).toContain('registrar_corte_numero_operador');
    expect(hook).toContain('fechar_fichas_corte_operador');
    expect(GESTAO).not.toContain('opcaoUxFromParam');
    expect(GESTAO).not.toContain('data-seletor-ux');
    expect(GESTAO).not.toContain('papelFromParam');
    expect(APP).toContain('"/gestao-ux-preview"');
  });
});
