import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FIELD_GRANTS, DEFAULT_MATRIX, PERM_MODULES, PERM_PROFILES, SENSITIVE_FIELDS,
  canSeeField, cloneDefaults, diffMatrix, effectiveActions, hasAction, profileSummary,
  profilesFromLegacyRoles, toggleAction,
} from '@/lib/permissionModel';

const state = cloneDefaults();

describe('matriz padrão', () => {
  it('só referencia perfis, módulos e campos que existem', () => {
    const profiles = new Set(PERM_PROFILES.map((p) => p.key));
    const modules = new Set(PERM_MODULES.map((m) => m.key));
    for (const [p, mods] of Object.entries(DEFAULT_MATRIX)) {
      expect(profiles.has(p), p).toBe(true);
      for (const m of Object.keys(mods)) expect(modules.has(m), `${p}.${m}`).toBe(true);
    }
    const fields = new Set(SENSITIVE_FIELDS.map((f) => f.key));
    for (const [f, ps] of Object.entries(DEFAULT_FIELD_GRANTS)) {
      expect(fields.has(f), f).toBe(true);
      for (const p of ps) expect(profiles.has(p), `${f}:${p}`).toBe(true);
    }
  });

  it('só concede ações que o módulo admite e sempre com "ver"', () => {
    for (const [p, mods] of Object.entries(DEFAULT_MATRIX)) {
      for (const [m, letters] of Object.entries(mods)) {
        const mod = PERM_MODULES.find((x) => x.key === m)!;
        for (const l of letters.split('')) {
          const action = { v: 'ver', c: 'criar', e: 'editar', x: 'excluir', a: 'aprovar' }[l]!;
          expect(mod.actions, `${p}.${m}.${l}`).toContain(action);
        }
        expect(letters.includes('v'), `${p}.${m} sem ver`).toBe(true);
      }
    }
  });

  it('padrão fechado: nenhum perfil (exceto admin) vê custo industrial nem folha', () => {
    for (const p of PERM_PROFILES.filter((x) => x.key !== 'admin')) {
      expect(canSeeField({ profiles: [p.key], state }, 'ref.custo'), p.key).toBe(false);
      expect(canSeeField({ profiles: [p.key], state }, 'rh.folha'), p.key).toBe(false);
    }
  });

  it('Corte, Produção, Estoque, Expedição e Consulta não veem nenhum valor', () => {
    for (const p of ['corte', 'producao', 'estoque', 'expedicao', 'consulta', 'atelie']) {
      for (const f of SENSITIVE_FIELDS) expect(canSeeField({ profiles: [p], state }, f.key), `${p}:${f.key}`).toBe(false);
    }
  });

  it('exclusão é restrita: só admin exclui em Pedidos/Estoque/Financeiro', () => {
    for (const p of PERM_PROFILES.filter((x) => x.key !== 'admin')) {
      for (const m of ['pedidos', 'estoque', 'financeiro', 'compras', 'fiscal']) {
        expect(hasAction(DEFAULT_MATRIX[p.key]?.[m], 'excluir'), `${p.key}.${m}`).toBe(false);
      }
    }
  });
});

describe('resolução', () => {
  it('admin vê tudo', () => {
    expect(effectiveActions({ profiles: ['admin'], state }, 'financeiro')).toBe('vcexa');
    expect(effectiveActions({ profiles: ['admin'], state }, 'lancar')).toBe('vcex'); // lançar não tem aprovar
    expect(canSeeField({ profiles: ['admin'], state }, 'ref.custo')).toBe(true);
  });

  it('une perfis (Thais = consulta + producao + rh)', () => {
    const profiles = profilesFromLegacyRoles(['consulta', 'producao', 'rh']);
    expect(profiles.sort()).toEqual(['consulta', 'producao', 'rh']);
    expect(effectiveActions({ profiles, state }, 'lancar')).toBe('vce');
    expect(effectiveActions({ profiles, state }, 'rh')).toBe('vce');
    expect(canSeeField({ profiles, state }, 'pedido.valor')).toBe(false);
  });

  it('exceção "negar" vence "permitir" e perfil', () => {
    const base = { profiles: ['comercial'], state };
    expect(canSeeField(base, 'pedido.valor')).toBe(true);
    expect(canSeeField({ ...base, overrides: [{ kind: 'campo', key: 'pedido.valor', effect: 'negar' }] }, 'pedido.valor')).toBe(false);
    expect(canSeeField({ profiles: ['corte'], state, overrides: [{ kind: 'campo', key: 'pedido.valor', effect: 'permitir' }] }, 'pedido.valor')).toBe(true);
  });

  it('exceção de módulo: permitir soma, negar tira; sem "ver" não sobra nada', () => {
    const o = (effect: 'permitir' | 'negar', letters: string) => ({ kind: 'modulo' as const, key: 'pedidos', effect, letters });
    expect(effectiveActions({ profiles: ['corte'], state, overrides: [o('permitir', 've')] }, 'pedidos')).toBe('ve');
    expect(effectiveActions({ profiles: ['comercial'], state, overrides: [o('negar', 'e')] }, 'pedidos')).toBe('vc');
    expect(effectiveActions({ profiles: ['comercial'], state, overrides: [o('negar', 'v')] }, 'pedidos')).toBe('');
  });

  it('perfil sem grant = sem acesso (padrão fechado)', () => {
    expect(effectiveActions({ profiles: ['corte'], state }, 'financeiro')).toBe('');
    expect(effectiveActions({ profiles: [], state }, 'pedidos')).toBe('');
  });
});

describe('edição da matriz', () => {
  it('agir liga "ver"; desligar "ver" zera tudo', () => {
    expect(toggleAction('', 'editar')).toBe('ve');
    expect(toggleAction('vce', 'ver')).toBe('');
    expect(toggleAction('vce', 'criar')).toBe('ve');
  });

  it('diffMatrix lista só o que mudou, sem tocar em admin', () => {
    const next = cloneDefaults();
    next.matrix.corte.pedidos = toggleAction(next.matrix.corte.pedidos, 'editar');
    next.fields['pedido.valor'] = [...next.fields['pedido.valor'], 'corte'];
    const d = diffMatrix(state, next);
    expect(d).toEqual([
      { profile: 'corte', kind: 'modulo', key: 'pedidos', from: 'v', to: 've' },
      { profile: 'corte', kind: 'campo', key: 'pedido.valor', from: '', to: 'ver' },
    ]);
  });

  it('profileSummary conta módulos, escrita e valores', () => {
    expect(profileSummary(state, 'corte')).toEqual({ modules: 4, writes: 1, fields: 0 });
    expect(profileSummary(state, 'admin').fields).toBe(SENSITIVE_FIELDS.length);
  });
});
