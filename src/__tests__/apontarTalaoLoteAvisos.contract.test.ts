import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const SQL = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270103100000_apontar_talao_lote_todos_os_avisos.sql'),
  'utf8',
);
const PAGE = readFileSync(resolve(ROOT, 'src/pages/GestaoTaloes.tsx'), 'utf8');
const CONFIRM = readFileSync(resolve(ROOT, 'src/lib/apontarTalaoLoteConfirm.ts'), 'utf8');

describe('apontar_talao_lote junta todos os avisos (20270103100000)', () => {
  it('não aborta no primeiro item: coleta e só então desfaz', () => {
    expect(SQL).toContain('apontar_talao_lote_todos_os_avisos_20270103100000');
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.apontar_talao_lote(');
    expect(SQL).toContain('v_warnings := v_warnings || COALESCE(v_res -> \'warnings\', \'[]\'::jsonb);');
    expect(SQL).toMatch(/IF v_needs THEN\s+RAISE EXCEPTION 'lote precisa de confirmação'/);
    expect(SQL).not.toMatch(
      /v_warnings := v_warnings \|\| COALESCE\(v_res -> 'warnings', '\[\]'::jsonb\);\s+-- Nada fica gravado: desfaz o que já entrou neste lote\.\s+RAISE EXCEPTION/,
    );
  });

  it('continua devolvendo success false + needs_confirmation, sem gravar', () => {
    expect(SQL).toContain("'success', false");
    expect(SQL).toContain("'needs_confirmation', true");
    expect(SQL).toContain("'success', true");
  });

  it('a Gestão só celebra o lote quando success=true e confirma avisos em loop', () => {
    expect(PAGE).toContain('confirmarLoteComAvisos');
    expect(PAGE).toContain('if (r?.success)');
    expect(CONFIRM).toContain('while (r?.needs_confirmation)');
    expect(CONFIRM).toContain('confirmed.push(...novos)');
  });
});
