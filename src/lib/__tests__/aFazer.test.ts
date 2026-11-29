import { describe, expect, it } from 'vitest';
import {
  countAFazerByPrioridade,
  formatAFazerGeneratedAt,
  groupAFazerItems,
  prioridadeRank,
  type AFazerItem,
} from '@/lib/aFazer';

function item(partial: Partial<AFazerItem> & Pick<AFazerItem, 'item_key' | 'prioridade'>): AFazerItem {
  return {
    snapshot_id: 'snap',
    generated_at: '2026-11-29T06:30:00-03:00',
    generated_for_date: '2026-11-29',
    categoria: 'Compras',
    descricao: 'item',
    ref_label: null,
    link: '/compras',
    porque: null,
    sort_w: 50,
    payload: {},
    ...partial,
  };
}

describe('aFazer helpers', () => {
  it('ordena Urgente antes de Hoje e Atenção', () => {
    expect(prioridadeRank('Urgente')).toBeLessThan(prioridadeRank('Hoje'));
    expect(prioridadeRank('Hoje')).toBeLessThan(prioridadeRank('Atenção'));
  });

  it('agrupa e ordena por sort_w dentro da prioridade', () => {
    const groups = groupAFazerItems([
      item({ item_key: 'b', prioridade: 'Hoje', sort_w: 20 }),
      item({ item_key: 'a', prioridade: 'Urgente', sort_w: 30 }),
      item({ item_key: 'c', prioridade: 'Urgente', sort_w: 10 }),
      item({ item_key: 'd', prioridade: 'Atenção', sort_w: 90 }),
    ]);
    expect(groups.Urgente.map((row) => row.item_key)).toEqual(['c', 'a']);
    expect(groups.Hoje.map((row) => row.item_key)).toEqual(['b']);
    expect(groups.Atenção).toHaveLength(1);
    expect(countAFazerByPrioridade(groups.Urgente.concat(groups.Hoje, groups.Atenção))).toEqual({
      Urgente: 2,
      Hoje: 1,
      Atenção: 1,
    });
  });

  it('formata a geração no fuso de Brasília', () => {
    const label = formatAFazerGeneratedAt('2026-11-29T06:30:00-03:00');
    expect(label).toMatch(/29\/11/);
    expect(label).toMatch(/06:30/);
  });
});
