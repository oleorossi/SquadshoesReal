import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MATRIX, PERM_PROFILES, PERM_SCREENS, SENSITIVE_FIELDS, canSeeField, cloneDefaults, describeLetters, diffMatrix,
  effectiveActions, missingFields, phoneScreens, profileFromLegacyRoles, profileSummary, toggleAction,
} from '@/lib/permissionModel';

const st = () => cloneDefaults();
const eff = (profile: string, screen: string, overrides = []) => effectiveActions({ profile, state: st(), overrides }, screen);

describe('permissionModel v2 — matriz padrão', () => {
  it('toda letra da matriz é permitida pela tela e toda tela com acesso tem "v"', () => {
    for (const [p, row] of Object.entries(DEFAULT_MATRIX)) {
      expect(PERM_PROFILES.some((x) => x.key === p)).toBe(true);
      for (const [s, letters] of Object.entries(row)) {
        const screen = PERM_SCREENS.find((x) => x.key === s);
        expect(screen, `${p}/${s}`).toBeTruthy();
        for (const l of letters) expect(screen!.actions).toContain(l);
        expect(letters).toContain('v');
      }
    }
  });

  it('Administrador tem tudo; Usuários e permissões é só dele', () => {
    for (const s of PERM_SCREENS) expect(eff('admin', s.key)).toBe(s.actions);
    for (const p of PERM_PROFILES.filter((x) => x.key !== 'admin')) expect(eff(p.key, 'usuarios')).toBe('');
  });

  it('"só Admin vê valor de pedido e da sandália" — exceto Comercial (decisão) e Financeiro (pedido)', () => {
    const sees = (p: string, f: string) => canSeeField({ profile: p, state: st() }, f);
    for (const p of ['gerencia', 'administrativo', 'encarregado', 'operador', 'corte', 'consulta']) {
      expect(sees(p, 'pedido.valor')).toBe(false);
      expect(sees(p, 'ref.preco_venda')).toBe(false);
    }
    expect(sees('comercial', 'pedido.valor')).toBe(true);
    expect(sees('comercial', 'ref.preco_venda')).toBe(true);
    expect(sees('comercial', 'ref.custo')).toBe(true); // mesmo "$" da ficha: custo e preço andam juntos
    expect(sees('financeiro', 'pedido.valor')).toBe(true);
    expect(sees('financeiro', 'ref.preco_venda')).toBe(false);
  });

  it('salário/PIX/CPF: só Financeiro e Admin; Administrativo/RH cadastra sem ver salário', () => {
    expect(canSeeField({ profile: 'financeiro', state: st() }, 'rh.salario')).toBe(true);
    expect(canSeeField({ profile: 'administrativo', state: st() }, 'rh.salario')).toBe(false);
    expect(eff('administrativo', 'funcionarios')).toBe('vle');
    expect(eff('administrativo', 'folha')).toBe('');
  });

  it('campo desconhecido = oculto (padrão fechado), menos para o Admin', () => {
    expect(canSeeField({ profile: 'comercial', state: st() }, 'nao.existe')).toBe(false);
    expect(canSeeField({ profile: 'admin', state: st() }, 'nao.existe')).toBe(true);
    expect(canSeeField({ profile: null, state: st() }, 'pedido.valor')).toBe(false);
  });

  it('todo campo sensível aponta para uma tela que tem "$"', () => {
    for (const f of SENSITIVE_FIELDS) expect(PERM_SCREENS.find((s) => s.key === f.screen)?.actions).toContain('$');
  });
});

describe('toggleAction', () => {
  it('ligar Lançar liga Ver junto; desligar Ver zera a tela', () => {
    let s = toggleAction(st(), 'consulta', 'gestao', 'lancar');
    expect(s.matrix.consulta.gestao).toBe('vl');
    s = toggleAction(s, 'consulta', 'gestao', 'ver');
    expect(s.matrix.consulta.gestao).toBeUndefined();
  });
  it('ligar R$ numa tela vazia liga Ver e mantém a ordem V L E X $', () => {
    const s = toggleAction(toggleAction(st(), 'operador', 'estoque', 'valores'), 'operador', 'estoque', 'lancar');
    expect(s.matrix.operador.estoque).toBe('vl$');
  });
  it('não mexe no Admin, em tela só-admin nem em ação que a tela não tem', () => {
    const base = st();
    expect(toggleAction(base, 'admin', 'pedidos', 'ver')).toBe(base);
    expect(toggleAction(base, 'gerencia', 'usuarios', 'ver')).toBe(base);
    expect(toggleAction(base, 'gerencia', 'motor', 'valores')).toBe(base);
  });
});

describe('exceções por usuário', () => {
  it('"permitir" soma, "negar" vence, sem Ver não sobra nada', () => {
    expect(effectiveActions({ profile: 'administrativo', state: st(), overrides: [{ screen: 'funcionarios', allow: '$' }] }, 'funcionarios')).toBe('vle$');
    expect(effectiveActions({ profile: 'comercial', state: st(), overrides: [{ screen: 'pedidos', allow: 'x', deny: 'x' }] }, 'pedidos')).toBe('vle$');
    expect(effectiveActions({ profile: 'comercial', state: st(), overrides: [{ screen: 'pedidos', deny: 'v' }] }, 'pedidos')).toBe('');
  });
});

describe('perfil sugerido a partir dos papéis de hoje (usuários reais)', () => {
  it('Leonardo e Sandy (admin + outros) → Administrador', () => {
    expect(profileFromLegacyRoles(['admin', 'gerente', 'producao', 'almoxarifado', 'comercial', 'consulta', 'nfe_operator', 'rh'])).toBe('admin');
    expect(profileFromLegacyRoles(['admin', 'gerente', 'producao', 'almoxarifado', 'comercial', 'nfe_operator', 'rh'])).toBe('admin');
  });
  it('Thais (consulta + producao + rh) → Administrativo / RH', () => {
    expect(profileFromLegacyRoles(['producao', 'consulta', 'rh'])).toBe('administrativo');
  });
  it('produção → Encarregado; operador de corte → Corte; sem papel → null', () => {
    expect(profileFromLegacyRoles(['producao'])).toBe('encarregado');
    expect(profileFromLegacyRoles(['producao'], { corte: true })).toBe('corte');
    expect(profileFromLegacyRoles([])).toBeNull();
  });
});

describe('iPhone e resumo', () => {
  it('Operador no iPhone: só Painel, Gestão e Talões', () => {
    expect(phoneScreens('operador', st())).toEqual(['painel', 'gestao', 'taloes']);
  });
  it('Encarregado no iPhone não abre Fichas (só iPad/PC); Admin abre tudo', () => {
    expect(phoneScreens('encarregado', st())).not.toContain('fichas');
    expect(phoneScreens('admin', st())).toHaveLength(PERM_SCREENS.length);
  });
  it('Corte: uma tela, lança, sem R$', () => {
    expect(profileSummary(st(), 'corte')).toEqual({ screens: 1, writes: 1, values: 0 });
  });
  it('diff e descrição', () => {
    const d = diffMatrix(st(), toggleAction(st(), 'gerencia', 'pedidos', 'valores'));
    expect(d).toEqual([{ profile: 'gerencia', screen: 'pedidos', from: 'vle', to: 'vle$' }]);
    expect(describeLetters('vl$')).toBe('Ver, Lançar e Ver R$');
  });
});

describe('cadastro de funcionário', () => {
  it('lista o que falta; por par não exige jornada', () => {
    expect(missingFields({ setor: 'Colagem', cargo: null, tem_cpf: false, tem_fone: true, tem_jornada: false, tem_id_relogio: true, tem_pix: true, tipo_pagto: 'producao' }))
      .toEqual(['cargo', 'CPF']);
    expect(missingFields({ tipo_pagto: 'mensalista' })).toEqual(['setor', 'cargo', 'CPF', 'telefone', 'jornada', 'ID do relógio', 'PIX']);
  });
});
