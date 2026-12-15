/**
 * PV fechado libera o resto de material_reservations parcialmente consumida.
 * Fonte: supabase/migrations/20270115110000_pv_fechado_libera_resto_reserva_parcial.sql
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const FIX = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270115110000_pv_fechado_libera_resto_reserva_parcial.sql'),
  'utf8',
);
const ORIG = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270109020000_pedido_fechado_sem_demanda.sql'),
  'utf8',
);
const MARKER = 'pv_fechado_libera_resto_reserva_parcial_20270115110000';

describe('PV fechado libera resto de reserva parcial', () => {
  const code = FIX.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

  it('o corpo original só cancela reserva com consumed = 0, embora o SET já encolha reserved', () => {
    expect(ORIG).toContain("WHERE r.status IN ('reserved', 'partially_consumed')");
    expect(ORIG).toContain('AND coalesce(r.quantity_consumed, 0) = 0');
    expect(ORIG).toContain('quantity_reserved = coalesce(r.quantity_consumed, 0)');
    expect(ORIG).toContain("status = 'cancelled'");
  });

  it('patcha on_sale_order_closed via pg_get_functiondef, sem redefinir o corpo inteiro', () => {
    expect(FIX).toContain('pg_catalog.pg_get_functiondef(v_fn)');
    expect(FIX).toContain("public.on_sale_order_closed(uuid, text)");
    expect(FIX).toContain(MARKER);
    expect(code).not.toMatch(/CREATE OR REPLACE FUNCTION public\.on_sale_order_closed/);
    expect(code).toContain('IF v_hits IS DISTINCT FROM 1 THEN');
  });

  it('troca consumed = 0 por reserved > consumed e não toca OS enviada', () => {
    expect(FIX).toContain(
      "AND coalesce(r.quantity_reserved, 0) > coalesce(r.quantity_consumed, 0)",
    );
    expect(FIX).toContain("AND coalesce(r.quantity_consumed, 0) = 0");
    expect(code).not.toMatch(/\bINSERT\b|\bDELETE\b|CREATE TABLE/i);
    expect(FIX).toContain('OS/job já enviado');
    expect(FIX).toContain('continua de fora');
  });
});
