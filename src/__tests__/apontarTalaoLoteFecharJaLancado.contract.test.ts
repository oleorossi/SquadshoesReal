import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(resolve(__dirname, '../../supabase/migrations/20270104080000_apontar_talao_lote_fechar_ja_lancado.sql'), 'utf8');

describe('migration: apontar_talao_lote fecha talões já lançados antes dos talões', () => {
  it('fecha com apontamento quantity 0 (não soma pares nem mexe em estoque) e origem legado', () => {
    expect(sql).toMatch(/quantity,\s*note/);
    expect(sql).toMatch(/v_os_id, v_os_name, 0,/);
    expect(sql).toMatch(/'legado'/);
    expect(sql).toMatch(/production_pointings_launch_origin_chk[\s\S]*'legado'/);
  });
  it('é idempotente, atômico e exige a mesma permissão do apontamento', () => {
    expect(sql).toMatch(/ON CONFLICT \(id\) DO NOTHING/);
    expect(sql).toMatch(/md5\(p_batch_id::text \|\| ':' \|\| v_idx::text \|\| ':fecha'\)/);
    expect(sql).toMatch(/can_execute_production_pointing\(\)/);
    expect(sql).toMatch(/FOR UPDATE/);
  });
  it('só fecha o que o banco explica como já lançado antes dos talões (folga) e nunca por faixa', () => {
    expect(sql).toMatch(/pointing_legacy_gap/);
    expect(sql).toMatch(/v_gap_total/);
    expect(sql).toMatch(/IN \('size', 'total'\)/);
  });
  it('mantém compatibilidade: parâmetro novo com padrão false e assinatura antiga removida', () => {
    expect(sql).toMatch(/p_fechar_ja_lancado boolean DEFAULT false/);
    expect(sql).toMatch(/DROP FUNCTION IF EXISTS public\.apontar_talao_lote\(uuid, text, jsonb, text\[\], boolean\)/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.apontar_talao_lote\(uuid, text, jsonb, text\[\], boolean, boolean\) TO authenticated, service_role/);
  });
});
