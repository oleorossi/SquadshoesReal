import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: vi.fn() } }));

import {
  changedStrapLineIds,
  describeStrapSwitchEffects,
  correctionQueueHref,
  filterStrapViabilityIssues,
  groupStrapViabilityIssues,
  isAlwaysPrestadorStrap,
  isMissingRpcError,
  strapFixHref,
  suggestStrapFix,
  technicalSheetVerdict,
  type StrapSwitchPreview,
  type StrapViabilityIssue,
} from '@/lib/strapViability';

const ok = { ok: true, code: null, message: null };
const no = (code: string, message = code) => ({ ok: false, code, message });

function issue(over: Partial<StrapViabilityIssue> = {}): StrapViabilityIssue {
  return {
    kind: 'pv', sheet_id: 's1', ref: 'NL01', version: 1, sale_order_id: 'pv1', sale_order_item_id: 'i1',
    order_number: 'PV-00268', item_color: 'OFF WHITE', line_id: 'l1', label: 'TIRA 2', group_name: 'Tira Chata 20mm',
    color: 'OFF WHITE', origin: 'comprar_pronto', measure_id: 'm1', base_group_id: 'b1', base_group_name: null,
    color_id: 'c1', reasons: [{ code: 'buy_ready_not_enabled', origin: 'comprar_pronto', message: 'Comprar pronto desligado' }],
    options: { prestador: no('sem_variante_producao'), comprar_pronto: no('buy_ready_not_enabled') }, fix_key: 'k1',
    ...over,
  };
}

describe('suggestStrapFix', () => {
  it('meia cana em Comprar pronto: troca para Prestador, nunca cadastra item pronto', () => {
    const fix = suggestStrapFix(issue({ group_name: 'Meia Cana 10mm' }));
    expect(fix.type).toBe('trocar_prestador');
    expect(fix.detail).toMatch(/prestador/i);
  });

  it('meia cana em Prestador com cadastro incompleto: cadastra produção, não item pronto', () => {
    const fix = suggestStrapFix(issue({
      group_name: 'Meia-cana 7mm', origin: 'prestador',
      reasons: [{ code: 'approved_current_recipe_missing', message: 'falta receita' }],
    }));
    expect(fix.type).toBe('cadastrar_producao');
  });

  it('Comprar pronto com Prestador viável sugere trocar origem', () => {
    const fix = suggestStrapFix(issue({ options: { prestador: ok, comprar_pronto: no('buy_ready_not_enabled') } }));
    expect(fix.type).toBe('trocar_prestador');
  });

  it('variante existente com Comprar pronto desligado: libera Comprar pronto', () => {
    expect(suggestStrapFix(issue()).type).toBe('liberar_comprar_pronto');
  });

  it('sem variante: cadastrar o item pronto', () => {
    const fix = suggestStrapFix(issue({ reasons: [{ code: 'sem_item_pronto', message: 'x' }] }));
    expect(fix.type).toBe('cadastrar_variante');
  });

  it('componente: abrir a ficha', () => {
    expect(suggestStrapFix(issue({ kind: 'componente' })).type).toBe('abrir_ficha');
  });
});

describe('isAlwaysPrestadorStrap', () => {
  it.each(['Meia Cana 10mm', 'MEIA-CANA', 'meia  cana'])('%s', (v) => expect(isAlwaysPrestadorStrap(v)).toBe(true));
  it('outras tiras não', () => expect(isAlwaysPrestadorStrap('Tira Chata 20mm')).toBe(false));
});

describe('groupStrapViabilityIssues', () => {
  it('um cadastro resolve várias cores e PVs', () => {
    const groups = groupStrapViabilityIssues([
      issue({ color: 'OFF WHITE' }),
      issue({ color: 'CHAMPAGNE', order_number: 'PV-00256', sale_order_id: 'pv2' }),
      issue({ kind: 'ficha', order_number: null, sale_order_id: null, ref: 'NL03', version: 2, color: 'OFF WHITE' }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].colors).toEqual(['OFF WHITE', 'CHAMPAGNE']);
    expect(groups[0].affected).toEqual(['PV-00268', 'PV-00256', 'NL03 v2']);
  });
});

describe('filtros e links', () => {
  it('filtra pelo PV do aviso', () => {
    const list = [issue(), issue({ sale_order_id: 'pv2', order_number: 'PV-2' })];
    expect(filterStrapViabilityIssues(list, { pv: 'pv2' })).toHaveLength(1);
    expect(filterStrapViabilityIssues(list, { search: 'pv-2' })).toHaveLength(1);
  });
  it('link do PV abre a edição e volta para a Correção', () => {
    expect(strapFixHref(issue(), '/tiras-artesanais?tab=correcao'))
      .toBe('/sales/edit/pv1?returnTo=%2Ftiras-artesanais%3Ftab%3Dcorrecao');
  });
  it('link da ficha abre na aba de tiras', () => {
    expect(strapFixHref(issue({ kind: 'ficha' }))).toBe('/fichas-tecnicas?ref=s1&tab=range-aviamento');
  });
  it('fila filtrada', () => {
    expect(correctionQueueHref({ pv: 'x' })).toBe('/tiras-artesanais?tab=correcao&pv=x');
  });
});

describe('changedStrapLineIds / technicalSheetVerdict', () => {
  const before = [{ id: 'a', measure_id: 'm1', color_id: 'c1' }, { id: 'b', measure_id: 'm2' }];
  it('só marca linha nova ou alterada', () => {
    const after = [{ id: 'a', measure_id: 'm1', color_id: 'c1', label: 'renomeada' }, { id: 'b', measure_id: 'm3' }, { id: 'c' }];
    expect([...changedStrapLineIds(before, after)].sort()).toEqual(['b', 'c']);
  });
  it('legada intacta vira aviso; alterada trava', () => {
    const row = (line_id: string) => ({
      line_id, label: line_id, group_name: '', color: null, scope: 'ficha' as const, identity_basis: 'reference_base' as const,
      origin: 'prestador' as const, default_origin: 'prestador' as const, viable: false,
      options: { prestador: no('sem_variante_producao'), comprar_pronto: no('sem_item_pronto') },
      reasons: [{ code: 'sem_variante_producao', message: 'x' }], warnings: [],
    });
    const verdict = technicalSheetVerdict({
      result: { viable: false, straps: [row('a'), row('b')], components: [] },
      sheet: { id: 's1' },
      beforeStraps: before,
      afterStraps: [before[0], { id: 'b', measure_id: 'm9' }],
      beforeComponents: [], afterComponents: [],
    });
    expect(verdict.warnings.map((i) => i.line_id)).toEqual(['a']);
    expect(verdict.blocking.map((i) => i.line_id)).toEqual(['b']);
  });
  it('tira artesanal sem receita na ficha é aviso, não bloqueio', () => {
    const verdict = technicalSheetVerdict({
      result: {
        viable: true,
        straps: [{
          line_id: 'c', label: 'TIRA 1', group_name: 'TIRA CHATA 15MM', color: null, scope: 'ficha',
          identity_basis: 'reference_base', origin: 'prestador', default_origin: 'prestador', viable: true,
          options: { prestador: no('sem_variante_producao'), comprar_pronto: no('sem_item_pronto') },
          reasons: [],
          warnings: [{ code: 'sem_receita_sem_os', message: 'não gera OC nem OS' }],
        }],
        components: [],
      },
      sheet: { id: 's1' },
      beforeStraps: [],
      afterStraps: [{ id: 'c' }],
      beforeComponents: [],
      afterComponents: [],
    });
    expect(verdict.blocking).toEqual([]);
    expect(verdict.warnings.map((item) => item.line_id)).toEqual(['c']);
  });
  it('sem RPC (migration não aplicada) não trava', () => {
    expect(technicalSheetVerdict({ result: null, sheet: { id: 's' }, beforeStraps: [], afterStraps: [{ id: 'x' }], beforeComponents: [], afterComponents: [] }))
      .toEqual({ blocking: [], warnings: [] });
    expect(isMissingRpcError({ code: 'PGRST202', message: '' })).toBe(true);
    expect(isMissingRpcError({ message: 'Could not find the function public.check_strap_lines_viability' })).toBe(true);
    expect(isMissingRpcError({ message: 'Permission denied' })).toBe(false);
  });
});

describe('troca administrativa para Prestador', () => {
  const preview = (over: Partial<StrapSwitchPreview> = {}): StrapSwitchPreview => ({
    sale_order_item_id: 'i1', sale_order_id: 'pv1', order_number: 'PV-00268', order_status: 'Aprovado',
    mode: 'override_admin', is_admin: true, line_id: 'l1', label: 'TIRA 2', group_name: 'Meia Cana 10mm', color: 'OFF WHITE',
    current_origin: 'comprar_pronto', target_origin: 'prestador', revision: 2, can_apply: true, block_code: null, block_message: null,
    target: {
      strap_variant_id: 'v1', recipe_id: 'r1', recipe_version: 1, confirmed_yield_m_per_m: 55, executor_type: 'contractor',
      default_contractor_id: 'c1', transformation_cost_per_m: 0.9, base_product_id: 'p1',
    },
    current_demands: [], purchase_orders: [], service_orders: [], blockers: [], suggested_reason: 'x',
    ...over,
  });

  it('mostra receita vigente, rendimento e que nenhuma OC/OS existente muda', () => {
    const text = describeStrapSwitchEffects(preview()).join('\n');
    expect(text).toContain('Comprar pronto para Prestador');
    expect(text).toContain('receita aprovada vigente (v1)');
    expect(text).toContain('55 m de tira por m de napa');
    expect(text).toContain('Nenhuma OC existente é afetada');
    expect(text).toContain('Nenhuma OS existente é afetada');
    expect(text).toContain('A pendência desta tira fecha');
    expect(text).toContain('Tira de prestador não exige capacidade diária');
    expect(text).not.toContain('capacidade diária cadastrada, a demanda nasce suspensa');
  });

  it('lista as OC e OS afetadas sem repetir número', () => {
    const text = describeStrapSwitchEffects(preview({
      purchase_orders: [
        { oc: 'OC-10', oc_status: 'draft', contribution_status: 'awaiting_approval', committed_m: 10 },
        { oc: 'OC-10', oc_status: 'draft', contribution_status: 'awaiting_approval', committed_m: 5 },
      ],
      service_orders: [{ os: 'OS-7', line_status: 'draft', sent_at: null, meters: 3 }],
    })).join('\n');
    expect(text.match(/OC-10/g)).toHaveLength(1);
    expect(text).toContain('OC afetada: OC-10');
    expect(text).toContain('OS afetada: OS-7');
  });
});
