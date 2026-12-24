import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const SQL = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270109200000_oc_parcial_nao_marca_received_at.sql'),
  'utf8',
);

describe('OC parcial não marca received_at no cabeçalho', () => {
  it('só grava received_at do cabeçalho quando o recebimento fecha a OC', () => {
    expect(SQL).toContain('WHEN v_is_complete THEN COALESCE(purchase_order.received_at, pg_catalog.now())');
    expect(SQL).toContain('ELSE purchase_order.received_at');
    expect(SQL).toContain('received_at = COALESCE(purchase_order.received_at, pg_catalog.now()),');
    expect(SQL.indexOf('WHEN v_is_complete THEN COALESCE(purchase_order.received_at')).toBeGreaterThan(
      SQL.indexOf('received_at = COALESCE(purchase_order.received_at, pg_catalog.now()),'),
    );
  });

  it('motor_material_eta segue OC parcial pela promised_date do item aberto', () => {
    expect(SQL).toContain("IN ('pending', 'approved', 'sent', 'parcial')");
    expect(SQL).toContain('AND poi.received_at IS NULL');
    expect(SQL).not.toMatch(/AND po\.received_at IS NULL/);
    expect(SQL).toContain('po.promised_date >= public.br_today()');
  });

  it('limpa received_at de OC parcial que ainda tem saldo aberto', () => {
    expect(SQL).toContain("WHERE po.status = 'parcial'");
    expect(SQL).toContain('AND po.received_at IS NOT NULL');
    expect(SQL).toContain('COALESCE(item.received_quantity, 0) < item.quantity - 0.0001');
  });

  it('é a migration mais nova depois da fase 1 da auditoria', () => {
    const files = readdirSync(resolve(ROOT, 'supabase/migrations'))
      .filter((f) => f.endsWith('.sql'))
      .sort();
    expect(files[files.length - 1]).toBe(
      '20270109200000_oc_parcial_nao_marca_received_at.sql',
    );
    expect(files).toContain('20270109190000_fase1_auditoria_producao.sql');
  });
});
