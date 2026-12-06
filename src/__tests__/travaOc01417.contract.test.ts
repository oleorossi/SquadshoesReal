import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const MIGRATION = resolve(
  __dirname,
  '../../supabase/migrations/20270104070000_trava_oc_01417_quantidade_congelada.sql',
);
const sql = readFileSync(MIGRATION, 'utf8');
const code = sql.replace(/--[^\n]*/g, '');

describe('migration 20270104070000 — trava quantidade da OC-01417', () => {
  it('não cria tabela, não mexe em sequência e não altera a linha da OC', () => {
    expect(code).not.toMatch(/\bCREATE\s+TABLE\b/i);
    expect(code).not.toMatch(/\bsetval\b/i);
    expect(code).not.toMatch(/WHERE order_number = 'OC-01417'/);
    expect(code).not.toMatch(/\bUPDATE\s+public\.purchase_order_items\b/i);
    expect(code).not.toMatch(/PV-00249|PV-00251|LOTE-00004/);
  });

  it('recusa remendar ou cancelar a OC-01417 e alerta se a necessidade divergir', () => {
    expect(code).not.toMatch(/pv_purchase_order_is_system_reconcilable/);
    expect(code).toMatch(/IF v_order_number = 'OC-01417'/);
    expect(code).toMatch(/oc_quantidade_congelada_por_decisao/);
    expect(code).toMatch(/RETURN public\.sale_order_outbox_purchase_order_digest/);
  });
});
