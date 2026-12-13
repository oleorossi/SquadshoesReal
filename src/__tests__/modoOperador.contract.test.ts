import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const MIG = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270109120000_modo_operador_corte_por_numero.sql'),
  'utf8',
);
const GESTAO = readFileSync(resolve(process.cwd(), 'src/pages/GestaoTaloes.tsx'), 'utf8');

describe('Modo Operador · migration de prévia', () => {
  it('cria a tabela do rascunho e aplica o bloqueio do operador de corte', () => {
    expect(MIG).toMatch(/RASCUNHO PARA APROVAÇÃO/);
    expect(MIG).toMatch(/NÃO APLICAR/);
    expect(MIG).toContain('CREATE TABLE IF NOT EXISTS public.operador_corte_numeros');
    expect(MIG).toContain('SELECT public.aplicar_bloqueio_operador_corte();');
    expect(MIG).toContain('ENABLE ROW LEVEL SECURITY');
    expect(MIG).toContain('REVOKE ALL ON TABLE public.operador_corte_numeros FROM PUBLIC, anon, authenticated');
  });

  it('fecha a ficha pelo apontamento que já existe, sem somar o rascunho de novo', () => {
    expect(MIG).toContain('apontar_talao_registrado');
    expect(MIG).toContain("'numero'");
    expect(MIG).toContain("'fichas'");
    expect(MIG).toMatch(/não contar duas vezes/);
  });

  it('a Gestão só entra na prévia quando o papel vem na URL', () => {
    expect(GESTAO).toContain('modoOperador');
    expect(GESTAO).toContain("papel={ehOperador ? 'operador' : 'admin'}");
    expect(GESTAO).toContain('ops={opsTodas}');
    expect(GESTAO).not.toContain('papelFromParam');
    expect(MIG).toContain('listar_corte_numero_operador');
  });
});
