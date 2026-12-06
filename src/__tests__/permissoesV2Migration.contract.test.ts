import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_MATRIX, PERM_PROFILES, PERM_SCREENS, SENSITIVE_FIELDS } from '@/lib/permissionModel';

const dir = resolve(__dirname, '../../supabase/migrations');
const FILE = '20270106010000_permissoes_v2_pessoas_acesso.sql';
const sql = readFileSync(resolve(dir, FILE), 'utf8');

describe('migration permissões v2 (prévia) — contrato', () => {
  it('é a última migration da pasta e substitui a prévia de 02/12', () => {
    const all = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    expect(all).not.toContain('20270101075000_permissoes_matriz_campos_sensiveis.sql');
    expect(all.indexOf(FILE)).toBeGreaterThan(all.indexOf('20270104080000_apontar_talao_lote_fechar_ja_lancado.sql'));
  });

  it('toda tabela nova recebe o bloqueio do Operador de corte', () => {
    expect(sql.trimEnd().endsWith('SELECT public.aplicar_bloqueio_operador_corte();')).toBe(true);
  });

  it('tabelas novas: RLS ligada, só policies de SELECT, sem escrita direta para authenticated', () => {
    const tables = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS public\.(\w+)/g)].map((m) => m[1]);
    expect(tables).toHaveLength(7);
    for (const t of tables) expect(sql, t).toMatch(new RegExp(`ALTER TABLE public\\.${t}\\s+ENABLE ROW LEVEL SECURITY`));
    expect(sql).not.toMatch(/CREATE POLICY[^;]+FOR (INSERT|UPDATE|DELETE|ALL)/);
    expect(sql).toMatch(/REVOKE ALL ON public\.permission_profiles[^;]+FROM PUBLIC, anon, authenticated;/);
  });

  it('funções: search_path fixo, ACL sem PUBLIC/anon; perm_profile/perm_actions não expostas ao app', () => {
    const fns = [...sql.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1]);
    for (const f of fns) expect(sql, `REVOKE ${f}`).toMatch(new RegExp(`public\\.${f}\\(`));
    expect((sql.match(/SET search_path TO 'public'/g) ?? []).length).toBeGreaterThanOrEqual((sql.match(/SECURITY DEFINER/g) ?? []).length);
    const grantApp = sql.match(/GRANT EXECUTE ON FUNCTION public\.perm_can\([^;]+;/)![0];
    expect(grantApp).not.toMatch(/perm_profile|perm_actions|perm_user_sectors|perm_exigir_admin/);
  });

  it('views mascaradas com security_invoker, incluindo salário/PIX/CPF de funcionários', () => {
    expect(sql).toContain('WITH (security_invoker = true)');
    expect(sql).toMatch(/'employees', 'v_employees_mascarado',\s*'\{"salary":"rh\.salario","pix_key":"rh\.salario"/);
    for (const v of ['v_sale_orders_mascarado', 'v_technical_sheets_mascarada', 'v_purchase_orders_mascarada', 'v_service_orders_mascarada']) expect(sql).toContain(v);
  });

  it('pessoas_diretorio devolve só indicadores, nunca salário/CPF/PIX', () => {
    const fn = sql.slice(sql.indexOf('FUNCTION public.pessoas_diretorio'), sql.indexOf('REVOKE ALL ON FUNCTION public.perm_profile'));
    expect(fn).toContain("'tem_cpf'");
    expect(fn).not.toMatch(/'(salary|cpf|pix_key|salario)',/);
  });

  it('não altera dados nem a RLS atual (só ADD COLUMN employees.user_id)', () => {
    expect(sql).not.toMatch(/\bDELETE FROM\s+public\.(?!permission_)/);
    expect(sql).not.toMatch(/\bUPDATE\s+public\.(?!employees SET user_id)/);
    expect(sql).not.toMatch(/DROP POLICY IF EXISTS (?!permission_|user_access_)/);
    expect(sql).not.toMatch(/REVOKE SELECT/);
    expect([...sql.matchAll(/ALTER TABLE public\.(\w+) ADD/g)].map((m) => m[1])).toEqual(['employees']);
  });

  it('seed espelha o código (perfis, telas, campos, matriz)', () => {
    for (const p of PERM_PROFILES) expect(sql).toContain(`('${p.key}', '${p.label}'`);
    for (const s of PERM_SCREENS) expect(sql).toContain(`('${s.key}', '${s.label}', '${s.area}'`);
    for (const f of SENSITIVE_FIELDS) expect(sql).toContain(`('${f.key}', '${f.screen}'`);
    for (const [p, row] of Object.entries(DEFAULT_MATRIX)) {
      if (p === 'admin') continue;
      for (const [s, l] of Object.entries(row)) expect(sql).toContain(`('${p}', '${s}', '${l}')`);
    }
  });
});
