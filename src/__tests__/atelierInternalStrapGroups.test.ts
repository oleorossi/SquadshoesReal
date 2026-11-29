import { describe, expect, it } from 'vitest';
import {
  emEstoqueAProduzirLabel,
  groupInternalShortagesByColor,
  napaNeededForStrap,
  netFinishedStrapStock,
  type AtelierStrapShortageLike,
} from '@/lib/atelierInternalStrapGroups';

function row(partial: Partial<AtelierStrapShortageLike> & Pick<AtelierStrapShortageLike, 'group_name' | 'color' | 'to_produce_m' | 'yield_m_per_m'>): AtelierStrapShortageLike {
  return {
    group_id: partial.group_id ?? partial.group_name,
    origin: partial.origin ?? 'fabrica',
    color_id: partial.color_id ?? partial.color,
    napa_group_id: partial.napa_group_id ?? 'napa-soft',
    napa_group_name: partial.napa_group_name ?? 'NAPA SOFT',
    napa_product_name: partial.napa_product_name ?? 'NAPA SOFT',
    napa_stock_m: partial.napa_stock_m ?? 0,
    napa_in_purchase_m: partial.napa_in_purchase_m ?? 0,
    product_name: partial.product_name ?? partial.group_name,
    ...partial,
  };
}

describe('subtotal de napa por cor (produção interna)', () => {
  it('soma a napa dos tipos da mesma cor, independentemente da espessura', () => {
    const groups = groupInternalShortagesByColor([
      row({ group_name: 'TIRA OVERLOCK 5MM', color: 'OFF WHITE', to_produce_m: 646.8, yield_m_per_m: 60 }),
      row({ group_name: 'TIRA CHATA 8MM', color: 'OFF WHITE', origin: 'prestador', to_produce_m: 635.04, yield_m_per_m: 70 }),
      row({ group_name: 'TIRA OVERLOCK 5MM', color: 'ROSADO', to_produce_m: 396, yield_m_per_m: 60 }),
      row({ group_name: 'TIRA CHATA 8MM', color: 'ROSADO', origin: 'prestador', to_produce_m: 388.8, yield_m_per_m: 70 }),
      row({
        group_name: 'TIRA CHATA 20MM',
        color: 'CHAMPAGNE',
        color_id: 'champagne',
        napa_group_id: 'glow',
        napa_group_name: 'GLOW METALIC',
        origin: 'prestador',
        to_produce_m: 386.4,
        yield_m_per_m: 25,
      }),
    ]);

    expect(groups).toHaveLength(3);

    const off = groups.find((g) => g.colorName === 'OFF WHITE')!;
    expect(off.types.map((t) => t.group_name)).toEqual(['TIRA OVERLOCK 5MM', 'TIRA CHATA 8MM']);
    // 646.80/60 = 10.78; 635.04/70 = 9.08 (ceil 2 casas) → 19.86
    expect(napaNeededForStrap(646.8, 60)).toBe(10.78);
    expect(napaNeededForStrap(635.04, 70)).toBe(9.08);
    expect(off.napaRequiredM).toBe(19.86);
    expect(off.napaGroupName).toBe('NAPA SOFT');

    const rosado = groups.find((g) => g.colorName === 'ROSADO')!;
    expect(napaNeededForStrap(396, 60)).toBe(6.6);
    expect(napaNeededForStrap(388.8, 70)).toBe(5.56);
    expect(rosado.napaRequiredM).toBe(12.16);

    const champagne = groups.find((g) => g.colorName === 'CHAMPAGNE')!;
    expect(champagne.types).toHaveLength(1);
    expect(champagne.types[0].group_name).toBe('TIRA CHATA 20MM');
    expect(napaNeededForStrap(386.4, 25)).toBe(15.46);
    expect(champagne.napaRequiredM).toBe(15.46);
    expect(champagne.napaGroupName).toBe('GLOW METALIC');
  });
});

describe('t190u — estoque pronto do SKU canônico antes de produzir/comprar', () => {
  it('desconta o saldo livre do canônico (tipo + cor) e formata o texto da tela', () => {
    const overlockOw = netFinishedStrapStock({ shortageM: 646.8, availableM: 4 });
    expect(overlockOw).toEqual({ inStockM: 4, toProduceM: 642.8 });
    expect(emEstoqueAProduzirLabel(overlockOw.inStockM, overlockOw.toProduceM))
      .toBe('em estoque 4 m / a produzir 642,8 m');

    const overlockRosado = netFinishedStrapStock({ shortageM: 396, availableM: 50 });
    expect(overlockRosado).toEqual({ inStockM: 50, toProduceM: 346 });
    expect(emEstoqueAProduzirLabel(overlockRosado.inStockM, overlockRosado.toProduceM))
      .toBe('em estoque 50 m / a produzir 346 m');

    const chataChampagne = netFinishedStrapStock({ shortageM: 386.4, availableM: 0 });
    expect(chataChampagne).toEqual({ inStockM: 0, toProduceM: 386.4 });
    expect(emEstoqueAProduzirLabel(0, 386.4)).toBe('em estoque 0 m / a produzir 386,4 m');
  });

  it('subtotaliza a napa só sobre o restante a produzir, por tipo (não compartilha estoque entre tipos da mesma cor)', () => {
    const owOverlock = netFinishedStrapStock({ shortageM: 646.8, availableM: 4 });
    const rosadoOverlock = netFinishedStrapStock({ shortageM: 396, availableM: 50 });
    const groups = groupInternalShortagesByColor([
      row({
        group_name: 'TIRA OVERLOCK 5MM',
        color: 'OFF WHITE',
        to_produce_m: owOverlock.toProduceM,
        yield_m_per_m: 60,
      }),
      row({
        group_name: 'TIRA CHATA 8MM',
        color: 'OFF WHITE',
        origin: 'prestador',
        to_produce_m: 635.04,
        yield_m_per_m: 70,
      }),
      row({
        group_name: 'TIRA OVERLOCK 5MM',
        color: 'ROSADO',
        to_produce_m: rosadoOverlock.toProduceM,
        yield_m_per_m: 60,
      }),
      row({
        group_name: 'TIRA CHATA 8MM',
        color: 'ROSADO',
        origin: 'prestador',
        to_produce_m: 388.8,
        yield_m_per_m: 70,
      }),
      row({
        group_name: 'TIRA CHATA 20MM',
        color: 'CHAMPAGNE',
        color_id: 'champagne',
        napa_group_id: 'glow',
        napa_group_name: 'GLOW METALIC',
        origin: 'prestador',
        to_produce_m: 386.4,
        yield_m_per_m: 25,
      }),
    ]);

    const off = groups.find((g) => g.colorName === 'OFF WHITE')!;
    expect(napaNeededForStrap(642.8, 60)).toBe(10.72);
    expect(off.napaRequiredM).toBe(19.8);

    const rosado = groups.find((g) => g.colorName === 'ROSADO')!;
    expect(napaNeededForStrap(346, 60)).toBe(5.77);
    expect(rosado.napaRequiredM).toBe(11.33);

    const champagne = groups.find((g) => g.colorName === 'CHAMPAGNE')!;
    expect(champagne.napaRequiredM).toBe(15.46);
  });
});
