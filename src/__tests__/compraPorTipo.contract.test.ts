/**
 * A aba Por tipo só considera pedido Aprovado e Em Produção.
 * O predicado mora na RPC; o teste lê o arquivo da migration viva.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  resolve(__dirname, '../../supabase/migrations/20270109060000_compra_por_tipo.sql'),
  'utf8',
);

function cte(name: string): string {
  const start = sql.indexOf(`${name} AS (`);
  expect(start, name).toBeGreaterThan(-1);
  return sql.slice(start, start + 900);
}

describe('list_compra_por_tipo — filtro de status', () => {
  it('demanda só de Aprovado e Em Produção, sem excluído e sem fechado', () => {
    const ativos = cte('ativos');
    expect(ativos).toContain('so.deleted_at IS NULL');
    expect(ativos).toContain("so.status IN ('Aprovado', 'Em Produção')");
    expect(ativos).toContain('NOT public.is_closed_sale_order_status(so.status)');
    for (const fora of ['Rascunho', 'Pendente', 'Faturado', 'Expedido', 'Cancelado']) {
      expect(ativos).not.toContain(fora);
    }
  });

  it('tira cancelada ou suspensa não entra, e tira pronta não duplica o motor', () => {
    expect(sql).toContain("d.status IN ('planned', 'pending', 'allocated', 'open')");
    expect(sql).toContain('d.is_current');
    expect(sql).not.toMatch(/d\.status IN \([^)]*'cancelled'/);
    expect(sql).not.toMatch(/d\.status IN \([^)]*'suspended'/);
    expect(sql).toContain('AND NOT EXISTS (');
    expect(sql).toContain('e.material_id = COALESCE(t.purchase_product_id, t.finished_product_id)');
  });

  it('OC aberta, aprovada e enviada cobre; rascunho aparece e não cobre', () => {
    expect(sql).toContain("IN ('pending', 'approved', 'sent', 'parcial')");
    expect(sql).toContain('AS po_counts_as_cover');
    const cover = sql.slice(sql.indexOf('AS po_counts_as_cover') - 180, sql.indexOf('AS po_counts_as_cover'));
    expect(cover).not.toContain('draft');
    expect(cover).not.toContain('suggested');
    expect(sql).toContain("'cancelled', 'canceled', 'cancelada'");
    expect(sql).toContain('strap_atelier_jobs');
    expect(sql).toContain('po.source_type AS po_source_type');
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE)\b/);
  });

  it('é leitura para usuário aprovado, sem tabela nova', () => {
    expect(sql).toContain('compra_por_tipo_20270109060000');
    expect(sql).toContain('IF NOT public.is_approved_user() THEN');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.list_compra_por_tipo() FROM PUBLIC, anon');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.list_compra_por_tipo() TO authenticated, service_role');
    expect(sql).not.toMatch(/CREATE TABLE/i);
  });
});
