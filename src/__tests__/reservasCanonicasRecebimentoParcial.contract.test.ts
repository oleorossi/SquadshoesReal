import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const SQL = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270109240000_reservas_canonicas_e_recebimento_parcial.sql'),
  'utf8',
);
const FASE1 = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270109190000_fase1_auditoria_producao.sql'),
  'utf8',
);

describe('reservas canônicas e received_at só no fechamento da OC', () => {
  it('fica depois da Fase 2/3 e da liberação de capacidade do prestador', () => {
    const files = readdirSync(resolve(ROOT, 'supabase/migrations'))
      .filter((f) => f.endsWith('.sql'))
      .sort();
    expect(files).toContain('20270109240000_reservas_canonicas_e_recebimento_parcial.sql');
    expect(files.indexOf('20270109240000_reservas_canonicas_e_recebimento_parcial.sql')).toBeGreaterThan(
      files.indexOf('20270109200000_fases2_3_auditoria_producao.sql'),
    );
    expect(files.indexOf('20270109240000_reservas_canonicas_e_recebimento_parcial.sql')).toBeGreaterThan(
      files.indexOf('20270109230000_liberar_capacidade_diaria_prestador_tiras.sql'),
    );
  });

  it('estoque futuro e bloqueio ao vivo usam o recorte vivo de v_mrp_needs', () => {
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.production_motor_live_blocked');
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.list_future_stock_projection');
    expect(SQL).toContain("mr.status IN ('reserved', 'partially_consumed')");
    expect(SQL).toContain("COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'");
    expect(SQL).toContain('quantity_reserved, 0) - COALESCE(mr.quantity_consumed, 0)');
    expect(SQL).toContain('poi.quantity, 0) - COALESCE(poi.received_quantity, 0)');
    expect(SQL).not.toContain("'pending', 'partial', 'shortage'");
    expect(SQL).not.toMatch(/^CREATE TABLE/im);
  });

  it('received_at da OC só fecha quando v_is_complete; recibo parcial não apaga a ETA', () => {
    expect(FASE1).toContain('received_at = COALESCE(purchase_order.received_at, pg_catalog.now())');
    expect(SQL).toContain(
      'received_at = CASE WHEN v_is_complete THEN COALESCE(purchase_order.received_at, pg_catalog.now()) ELSE purchase_order.received_at END',
    );
    expect(SQL).toContain("lower(btrim(COALESCE(po.status, ''))) IN ('parcial', 'partial')");
    expect(SQL).toContain("IS DISTINCT FROM 'OC-01396'");
    expect(SQL).toContain('SET received_at = NULL');
  });
});
