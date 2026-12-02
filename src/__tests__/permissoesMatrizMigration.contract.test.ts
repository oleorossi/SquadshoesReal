import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FIELD_GRANTS, DEFAULT_MATRIX, PERM_ACTIONS, PERM_MODULES, PERM_PROFILES, SENSITIVE_FIELDS,
} from '@/lib/permissionModel';

const sql = readFileSync(
  resolve(__dirname, '../../supabase/migrations/20270101075000_permissoes_matriz_campos_sensiveis.sql'),
  'utf8',
);

describe('migration de permissões (prévia) — contrato', () => {
  it('toda tabela nova recebe o bloqueio do Operador de corte', () => {
    expect(sql).toMatch(/SELECT public\.aplicar_bloqueio_operador_corte\(\);/);
  });

  it('todas as tabelas novas têm RLS ligada e nenhuma policy de escrita', () => {
    const tables = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS public\.(\w+)/g)].map((m) => m[1]);
    expect(tables.length).toBe(8);
    for (const t of tables) expect(sql, t).toMatch(new RegExp(`ALTER TABLE public\\.${t}\\s+ENABLE ROW LEVEL SECURITY`));
    expect(sql).not.toMatch(/CREATE POLICY[^;]+FOR (INSERT|UPDATE|DELETE|ALL)/);
  });

  it('funções SECURITY DEFINER têm search_path fixo e ACL sem PUBLIC/anon', () => {
    const fns = [...sql.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1]);
    for (const f of fns) {
      expect(sql, `REVOKE ${f}`).toMatch(new RegExp(`REVOKE ALL ON FUNCTION public\\.${f}\\(`));
    }
    const definers = (sql.match(/SECURITY DEFINER/g) ?? []).length;
    const paths = (sql.match(/SET search_path TO 'public'/g) ?? []).length;
    expect(paths).toBeGreaterThanOrEqual(definers);
  });

  it('views mascaradas usam security_invoker (senão a RLS da base seria ignorada)', () => {
    expect(sql).toContain('WITH (security_invoker = true)');
    for (const v of ['v_sale_orders_mascarado', 'v_sale_order_items_mascarado', 'v_technical_sheets_mascarada',
      'v_service_orders_mascarada', 'v_purchase_orders_mascarada', 'v_purchase_order_items_mascarada']) {
      expect(sql).toContain(v);
    }
  });

  it('não altera dados existentes nem a RLS atual', () => {
    expect(sql).not.toMatch(/\b(UPDATE|DELETE FROM)\s+public\.(user_roles|user_permissions|sale_orders|technical_sheets|profiles)\b/);
    expect(sql).not.toMatch(/DROP POLICY IF EXISTS (?!permission_|user_permission_profiles_)/);
    expect(sql).not.toMatch(/REVOKE SELECT[^;]+(sale_orders|technical_sheets)\b[^;]*FROM authenticated/);
  });

  it('seed espelha a matriz padrão do código (perfis, módulos, campos, grants)', () => {
    for (const p of PERM_PROFILES) expect(sql).toContain(`('${p.key}', '`);
    for (const m of PERM_MODULES) expect(sql).toContain(`('${m.key}', '${m.label}'`);
    for (const f of SENSITIVE_FIELDS) expect(sql).toContain(`('${f.key}', '${f.label}'`);
    const letterToAction = Object.fromEntries(PERM_ACTIONS.map((a) => [a.letter, a.key]));
    for (const [p, mods] of Object.entries(DEFAULT_MATRIX)) {
      if (p === 'admin') continue;
      for (const [m, letters] of Object.entries(mods)) {
        const arr = letters.split('').map((l) => `'${letterToAction[l]}'`).join(', ');
        expect(sql).toContain(`('${p}', '${m}', ARRAY[${arr}]::text[])`);
      }
    }
    for (const f of SENSITIVE_FIELDS) {
      for (const p of PERM_PROFILES.filter((x) => x.key !== 'admin')) {
        const on = (DEFAULT_FIELD_GRANTS[f.key] ?? []).includes(p.key);
        expect(sql).toContain(`('${p.key}', '${f.key}', ${on})`);
      }
    }
  });
});
