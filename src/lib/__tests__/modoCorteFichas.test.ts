import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const rpc = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { buscarFichasModoCorte } from '../modoCorteFichas';

describe('buscarFichasModoCorte', () => {
  beforeEach(() => rpc.mockReset());

  it('repassa refs e devolve fichas + padrão', async () => {
    rpc.mockResolvedValue({ data: { facas_padrao: '[{"label":"P"}]', fichas: [{ name: 'SP143' }] }, error: null });
    const r = await buscarFichasModoCorte(['SP143']);
    expect(rpc).toHaveBeenCalledWith('get_modo_corte_fichas', { p_refs: ['SP143'] });
    expect(r).toEqual({ facas_padrao: '[{"label":"P"}]', fichas: [{ name: 'SP143' }] });
  });

  it('RPC ausente ou negada: null (quem chama mantém o caminho antigo)', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'Could not find the function public.get_modo_corte_fichas' } });
    expect(await buscarFichasModoCorte(null)).toBeNull();
  });
});

describe('migration RLS operador de corte', () => {
  const sql = readFileSync(resolve(__dirname, '../../../supabase/migrations/20270101071600_rls_api_operador_corte.sql'), 'utf8');

  it('não devolve preço/custo na RPC do Modo corte', () => {
    const corpo = sql.slice(sql.indexOf('get_modo_corte_fichas(p_refs'), sql.indexOf('REVOKE ALL ON FUNCTION public.get_modo_corte_fichas'));
    expect(corpo).not.toMatch(/sale_price|cost_price|custom_overhead|unit_price/);
  });

  it('bloqueio restritivo e escrita direta de order_lots só admin', () => {
    expect(sql).toMatch(/AS RESTRICTIVE FOR ALL TO authenticated/);
    expect(sql).toMatch(/DROP POLICY IF EXISTS order_lots_modify/);
    expect(sql).toMatch(/order_lots_admin_write[\s\S]*has_role\(\(SELECT auth\.uid\(\)\), 'admin'/);
  });

  it('marca do Modo corte só é gravada por apontar_talao_registrado', () => {
    const grava = sql.match(/set_config\('app\.modo_corte_operador', auth\.uid\(\)/g) ?? [];
    expect(grava).toHaveLength(1);
  });
});
