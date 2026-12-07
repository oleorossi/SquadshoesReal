import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const root = resolve(__dirname, '..', '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

function walk(dir: string, acc: string[] = []): string[] {
  if (!statSync(dir, { throwIfNoEntry: false })) return acc;
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === 'coverage' || name === '__tests__') continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      walk(full, acc);
      continue;
    }
    if (!/\.(ts|tsx)$/.test(name)) continue;
    if (name.includes('.test.') || name.includes('.spec.')) continue;
    acc.push(full);
  }
  return acc;
}

/** PostgREST .select(...) string literals in a file. */
function selectLiterals(src: string): { table: string | null; select: string; index: number }[] {
  const out: { table: string | null; select: string; index: number }[] = [];
  const selectRe = /\.select\(\s*(?:`([^`]+)`|'([^']+)'|"([^"]+)")/g;
  const fromRe = /\.from\(\s*['"]([^'"]+)['"]\s*\)/g;
  const froms: { table: string; index: number }[] = [];
  let fm: RegExpExecArray | null;
  while ((fm = fromRe.exec(src))) {
    froms.push({ table: fm[1], index: fm.index });
  }
  let sm: RegExpExecArray | null;
  while ((sm = selectRe.exec(src))) {
    const select = sm[1] ?? sm[2] ?? sm[3] ?? '';
    const before = froms.filter((f) => f.index < sm!.index);
    const table = before.length ? before[before.length - 1].table : null;
    // Ignore a from that's more than 800 chars earlier — probably a different query.
    const last = before[before.length - 1];
    const linked = last && sm.index - last.index < 800 ? last.table : table;
    out.push({ table: linked, select, index: sm.index });
  }
  return out;
}

const BARE_ORDERS = /(?<![\w!])orders\s*\(/;
const BARE_SALE_ORDERS = /(?<![\w!])sale_orders\s*\(/;
const NESTED_UNHINTED = /orders\s*\([^)]*sale_orders\s*\(|sale_orders\s*\([^)]*orders\s*\(/;

function offensesIn(src: string): string[] {
  const found: string[] = [];
  for (const q of selectLiterals(src)) {
    if (NESTED_UNHINTED.test(q.select)) {
      found.push(`nested unhinted in from(${q.table}) select: ${q.select.trim().slice(0, 120)}`);
    }
    if (q.table === 'sale_orders' && BARE_ORDERS.test(q.select)) {
      found.push(`from(sale_orders) bare orders(: ${q.select.trim().slice(0, 120)}`);
    }
    if (q.table === 'orders' && BARE_SALE_ORDERS.test(q.select)) {
      found.push(`from(orders) bare sale_orders(: ${q.select.trim().slice(0, 120)}`);
    }
  }
  return found;
}

describe('embed sale_orders ↔ orders desambiguado', () => {
  it('Conferência de Saída usa orders!orders_sale_order_id_fkey', () => {
    const src = read('src/pages/OrderPickingPage.tsx');
    expect(src).toMatch(/orders!orders_sale_order_id_fkey\s*\(\s*id,\s*status\s*\)/);
    expect(offensesIn(src)).toEqual([]);
  });

  it('histórico de tiras desambigua o embed aninhado sale_orders', () => {
    const src = read('src/components/inventory/tabs/StrapStockLogTab.tsx');
    expect(src).toMatch(/sale_orders!orders_sale_order_id_fkey\s*\(\s*order_number\s*\)/);
    expect(offensesIn(src)).toEqual([]);
  });

  it('nenhum select em src/ ou functions deixa o embed sale_orders↔orders ambíguo', () => {
    const files = [
      ...walk(join(root, 'src')),
      ...walk(join(root, 'supabase', 'functions')),
    ];
    const offenders: string[] = [];
    for (const file of files) {
      const hits = offensesIn(readFileSync(file, 'utf8'));
      if (hits.length) offenders.push(`${relative(root, file)}: ${hits.join(' | ')}`);
    }
    expect(offenders).toEqual([]);
  });
});
