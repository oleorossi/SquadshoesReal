import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const sql = readFileSync(resolve(ROOT, 'supabase/migrations/20270108050000_lancamentos_saldo_por_item.sql'), 'utf8');

function fn(name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start, `${name} deve existir`).toBeGreaterThanOrEqual(0);
  const tail = sql.slice(start);
  const end = Math.min(...['\n$$;', '\n$function$;'].map((m) => { const i = tail.indexOf(m); return i < 0 ? Infinity : i; }));
  expect(end).toBeLessThan(Infinity);
  return tail.slice(0, end);
}

/** Comandos de topo (fora de corpo de função). */
function topLevel(): string {
  return sql.replace(/\$\$[\s\S]*?\$\$/g, '$$…$$').replace(/\$function\$[\s\S]*?\$function\$/g, '$function$…$function$');
}

describe('migration 20270108050000 — lançamentos com saldo por item', () => {
  it('F1: limita cada item ao que falta no talão antes de lançar', () => {
    const lote = fn('apontar_talao_lote');
    expect(lote).toContain('public.talao_stage_done(v_lot, v_stage)');
    expect(lote).toMatch(/v_take := LEAST\(v_v, v_rem\);/);
    expect(lote).toContain("'o talão já está completo neste setor.'");
  });

  it('F2: com limitar, regra de negócio pula só o item (savepoint) e devolve status', () => {
    const lote = fn('apontar_talao_lote');
    expect(lote).toContain("WHEN SQLSTATE 'P0900' THEN RAISE;");
    expect(lote).toContain("WHEN SQLSTATE 'P0001' OR SQLSTATE '22023' THEN");
    expect(lote).toContain("v_status := 'pulado';");
    for (const k of ["'status', v_status", "'motivo', v_motivo", "'pulados', v_pulados", "'avisos', v_avisos"]) expect(lote).toContain(k);
    // permissão não vira "pulado": continua derrubando o lote
    expect(lote).not.toMatch(/WHEN SQLSTATE '42501' THEN\s+v_status/);
  });

  it('F3: faca entra no saldo do setor e limitar sempre fecha (nada de 0 em silêncio)', () => {
    const lote = fn('apontar_talao_lote');
    expect(lote).not.toContain("IN ('size', 'total')");
    expect(lote).toContain('v_fechar := v_clamp;');
    expect(lote).toContain("v_status := 'sem_saldo';");
  });

  it('F4/F5: setor concluído fecha talões com usuário, sem derrubar quem concluiu', () => {
    const fechar = fn('fechar_taloes_setor_concluido');
    expect(fechar).toContain("launch_origin, created_by");
    expect(fechar).toContain('COALESCE(auth.uid(), v_os.completed_by)');
    expect(fechar).toContain('public.pointing_legacy_gap(p_order_id, v_os.stage_name)');
    expect(fechar).toContain("EXCEPTION WHEN OTHERS THEN");
    expect(fechar).toContain("set_config('app.pointing_meta', '', true)");
    expect(sql).toMatch(/CREATE TRIGGER trg_zz_fechar_taloes_ao_concluir_setor\s+AFTER INSERT OR UPDATE OF status ON public\.order_stages/);
    expect(sql).toMatch(/CREATE TRIGGER trg_zz_fechar_talao_novo_setores_concluidos\s+AFTER INSERT ON public\.order_lots/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.fechar_taloes_setor_concluido\(uuid, text, uuid, text\) FROM PUBLIC, anon, authenticated;/);
  });

  it('F6: desfazer que zera volta a pendente; consulta não aponta; histórico filtra testes', () => {
    const impl = fn('apontar_producao_setor_impl');
    expect(impl).toContain("WHEN COALESCE(p_quantity, 0) < 0 AND v_stage_processed <= 0 THEN 'pendente'");
    const gate = fn('can_execute_production_pointing');
    expect(gate).toContain("ur.role::text IN ('gerente', 'producao')");
    expect(gate).not.toContain("'consulta')\n  );");
    expect(gate).toContain('v_so_consulta');
    const hist = fn('get_historico_lancamentos');
    expect(hist).toContain('p_incluir_testes boolean DEFAULT false');
    expect(hist).toContain("NOT ILIKE 'TESTE AGENTE SEQUENCIA%'");
  });

  it('sem backfill: nenhum comando de topo mexe em dados', () => {
    const top = topLevel();
    expect(top).not.toMatch(/^\s*(INSERT|UPDATE|DELETE)\b/im);
    expect(top).not.toMatch(/^\s*DO\s/im);
    expect(top).not.toMatch(/setval|pv_number_seq|auto_motor_enabled|urgent_release_without_material/i);
    expect(top).toContain('SELECT public.aplicar_bloqueio_operador_corte();');
  });
});
