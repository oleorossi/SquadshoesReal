import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isRouteAllowed } from '@/hooks/useAccessControl';
import { agruparLancamentos, papelDoUsuario, rotaLiberadaParaOperador, rotuloOrigem } from '@/lib/lancamentosHistorico';
import { historicoPrevia } from '@/lib/lancamentosHistoricoPrevia';

const SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270101071500_historico_lancamentos_operador_corte.sql'),
  'utf8',
);

describe('Operador de corte — acesso às telas', () => {
  const op = { isAdmin: false, roles: ['producao'], perms: [], operadorSectors: ['Palmilha · Fibra'] };

  it('só abre a Gestão (Modo corte); Painel, vendas, estoque e histórico ficam fechados', () => {
    expect(isRouteAllowed('/producao/gestao', op)).toBe(true);
    expect(isRouteAllowed('/producao/gestao?setor=x', op)).toBe(true);
    for (const p of ['/dashboard', '/sales', '/finance', '/estoque', '/producao/taloes', '/producao/gestao/historico', '/motor']) {
      expect(isRouteAllowed(p, op)).toBe(false);
    }
  });

  it('admin nunca é restringido; sem perfil de operador nada muda', () => {
    expect(isRouteAllowed('/sales', { ...op, isAdmin: true })).toBe(true);
    expect(isRouteAllowed('/producao/taloes', { ...op, operadorSectors: null })).toBe(true);
    expect(rotaLiberadaParaOperador('/producao/gestao/')).toBe(true);
  });
});

describe('Histórico — agrupamento por lançamento', () => {
  const grupos = agruparLancamentos(historicoPrevia().rows);

  it('um "Confirmar e lançar" vira um lançamento só, com todos os setores', () => {
    const b3 = grupos.find((g) => g.key === 'b-3')!;
    expect(b3.setores).toEqual(['Palmilha · Fibra', 'Palmilha · Forração']);
    expect(b3.pares).toBe(240);
    expect(b3.papel).toBe('Operador de corte');
    expect(b3.estornavel).toBe(true);
  });

  it('estorno, já estornado e lançamento direto na OP não são estornáveis', () => {
    expect(grupos.find((g) => g.key === 'b-5')!.estorno).toBe(true);
    expect(grupos.find((g) => g.key === 'b-5')!.estornavel).toBe(false);
    expect(grupos.find((g) => g.key === 'b-4')!.estornavel).toBe(false);
    expect(grupos.find((g) => g.key === 'antigo-1')!.estornavel).toBe(false);
    expect(rotuloOrigem(null)).toBe('Antes do histórico');
  });

  it('papel: admin > operador > gerente/encarregado > produção', () => {
    expect(papelDoUsuario(['admin', 'gerente'])).toBe('Administrador');
    expect(papelDoUsuario(['producao'], ['Palmilha · Fibra'])).toBe('Operador de corte');
    expect(papelDoUsuario(['gerente', 'producao'])).toBe('Gerente / encarregado');
  });
});

describe('Migration — trava no banco, não só na tela', () => {
  it('histórico, estorno e operadores exigem admin', () => {
    for (const fn of ['get_historico_lancamentos', 'estornar_lancamento_admin', 'get_operadores_corte', 'definir_operador_corte']) {
      const i = SQL.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
      expect(i).toBeGreaterThan(0);
      expect(SQL.slice(i, i + 2500)).toContain("has_role(auth.uid(), 'admin'::public.app_role)");
    }
  });

  it('trigger roda depois da captura do talão e trava setor, lançamento pela OP e desfazer alheio', () => {
    expect(SQL).toContain('CREATE TRIGGER trg_ac_pointing_launch_meta_scope');
    expect('trg_ac_pointing_launch_meta_scope' > 'trg_ab_capture_pointing_lot').toBe(true);
    expect(SQL).toContain('não está liberado para você');
    expect(SQL).toContain('Operador de corte lança só pelo Modo corte');
    expect(SQL).toContain('Só dá para desfazer o seu último lançamento');
    expect(SQL).toContain('Você só pode desfazer um lançamento seu.');
  });

  it('não reescreve apontar_talao e não abre nada para anon', () => {
    expect(SQL).not.toContain('CREATE OR REPLACE FUNCTION public.apontar_talao(');
    expect(SQL).toContain('REVOKE ALL ON public.production_operator_scopes FROM anon, authenticated;');
    expect(SQL).toContain('GRANT SELECT ON public.production_operator_scopes TO authenticated;');
  });
});
