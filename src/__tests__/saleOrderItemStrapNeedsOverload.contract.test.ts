import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SQL = readFileSync(
  resolve(
    __dirname,
    '../../supabase/migrations/20270109170000_sale_order_item_strap_needs_sem_overload.sql',
  ),
  'utf8',
);

const AUDITORIA2 = readFileSync(
  resolve(
    __dirname,
    '../../supabase/migrations/20270109160000_auditoria2_tiras_fonte_unica.sql',
  ),
  'utf8',
);

describe('sale_order_item_strap_needs — chamada de 1 arg não é ambígua', () => {
  it('Auditoria 2 criou a fonte única de 1 arg sem dropar a de 3 args', () => {
    expect(AUDITORIA2).toContain(
      'CREATE OR REPLACE FUNCTION public.sale_order_item_strap_needs(p_sale_order_item_id uuid)',
    );
    expect(AUDITORIA2).not.toMatch(
      /DROP FUNCTION[^;]*sale_order_item_strap_needs\s*\(\s*uuid\s*,\s*jsonb\s*,\s*numeric\s*\)/i,
    );
  });

  it('recria a fatia de 3 args sem DEFAULT e afirma que f(uuid) continua única', () => {
    expect(SQL).toContain(
      'DROP FUNCTION IF EXISTS public.sale_order_item_strap_needs(uuid, jsonb, numeric)',
    );
    expect(SQL).toContain('CREATE FUNCTION public.sale_order_item_strap_needs(');
    expect(SQL).toContain('p_item_id uuid,\n  p_grade jsonb,\n  p_quantity numeric');
    expect(SQL).not.toMatch(/p_grade jsonb DEFAULT/i);
    expect(SQL).not.toMatch(/p_quantity numeric DEFAULT/i);
    expect(SQL).toContain('pronargdefaults');
    expect(SQL).toContain("pg_get_function_identity_arguments(p.oid) = 'uuid'");
    expect(SQL).toContain('sale_order_item_strap_needs(p_item_id, NULL, NULL)');
    expect(SQL).not.toMatch(/CREATE TABLE/i);
  });
});
