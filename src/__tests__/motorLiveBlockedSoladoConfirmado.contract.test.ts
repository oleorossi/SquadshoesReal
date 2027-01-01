import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const FILE = '20270109250000_motor_live_blocked_solado_confirmado.sql';
const SQL = readFileSync(resolve(ROOT, 'supabase/migrations', FILE), 'utf8');

function fnBody(name: string): string {
  const marker = `CREATE OR REPLACE FUNCTION public.${name}(`;
  const start = SQL.indexOf(marker);
  expect(start, `${name} ausente`).toBeGreaterThanOrEqual(0);
  const tail = SQL.slice(start);
  const open = tail.indexOf('$function$');
  const close = tail.indexOf('$function$', open + 10);
  return tail.slice(open, close);
}

describe('motor live_blocked — solado com data confirmada não trava a OP', () => {
  it('é a definição vigente de production_motor_live_blocked', () => {
    const dir = resolve(ROOT, 'supabase/migrations');
    const definers = readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .filter((f) =>
        readFileSync(resolve(dir, f), 'utf8').includes(
          'FUNCTION public.production_motor_live_blocked(',
        ),
      )
      .sort();
    expect(definers[definers.length - 1]).toBe(FILE);
  });

  it('não trata qualquer falta do gate como bloqueio duro', () => {
    const body = fnBody('production_motor_live_blocked');
    expect(body).not.toMatch(
      /v_gate := public\.check_order_material_gate\(p_order_id\);\s*IF COALESCE\(\(v_gate->>'ok'\)::boolean, true\) IS NOT TRUE THEN\s*RETURN true;/,
    );
    expect(body).toContain("v_gate->>'pendencias_cadastrais'");
    expect(body).toContain("NOT LIKE 'solado%'");
    expect(body).toContain("metadata ->> 'kind', '') = 'sole_grade'");
  });

  it('solado em falta só trava sem promised_date confirmada ou com data futura', () => {
    const body = fnBody('production_motor_live_blocked');
    expect(body).toContain("mr.status IN ('reserved', 'partially_consumed')");
    expect(body).toContain('po.promised_date >= CURRENT_DATE');
    expect(body).toContain('po.cancelled_at IS NULL');
    expect(body).toContain('received_quantity');
    expect(body).toContain(
      'v_sole_short AND (NOT v_sole_confirmed OR v_sole_eta > public.br_today())',
    );
    expect(body).not.toContain("'pending', 'partial', 'shortage'");
  });

  it('não mexe em flags, sequência, nem nos documentos protegidos', () => {
    expect(SQL).not.toMatch(/\bsetval\s*\(/);
    expect(SQL).not.toMatch(/auto_motor_enabled|urgent_release_without_material/);
    expect(SQL).not.toMatch(
      /(UPDATE|DELETE|INSERT)[\s\S]{0,120}(PV-00249|PV-00251|LOTE-00004|OC-01396)/,
    );
    expect(SQL).not.toMatch(/CREATE TABLE/i);
  });
});
