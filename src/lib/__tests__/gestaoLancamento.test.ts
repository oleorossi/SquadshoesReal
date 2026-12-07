import { describe, expect, it } from 'vitest';
import { opsPrevia } from '@/lib/taloesPrevia';
import { distribuirPorTaloes, saldoPorRefCor, setoresDaGestao } from '@/lib/gestaoLancamento';
import { faltaTalao } from '@/lib/taloes';

describe('Gestão · saldo por setor → ref/cor → número', () => {
  it('lista todos os setores do roteiro, não só o setor atual de cada talão', () => {
    const setores = setoresDaGestao(opsPrevia());
    expect(setores).toContain('Palmilha · Fibra');
    expect(setores).toContain('Palmilha · Forração');
    expect(setores).toContain('Acabamento Palmilha');
    expect(setores.length).toBeGreaterThan(5);
  });

  it('Forração tem saldo mesmo sem nada lançado na Fibra (setores paralelos)', () => {
    const linhas = saldoPorRefCor(opsPrevia(), 'Palmilha · Forração');
    const rosado = linhas.find((l) => l.ref === 'INL01' && l.color === 'ROSADO');
    expect(rosado?.total).toBe(900);
    expect(rosado?.falta['34']).toBe(75);
  });

  it('cada ref+cor+pedido é uma linha; a falta por número não mistura outro pedido', () => {
    const linhas = saldoPorRefCor(opsPrevia(), 'Palmilha · Fibra');
    const keys = linhas.map((l) => l.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every((k) => k.split('|').length === 3)).toBe(true);
    const i90 = linhas.find((l) => l.ref === 'I90' && l.color === 'ROSADO');
    expect(i90?.key).toBe('I90|ROSADO|PV-00250');
    expect(i90?.total).toBe(360);
  });

  it('"cortei 60 da fibra nº 34 do Rosado" reparte entre talões, sem passar do que falta', () => {
    const rosado = saldoPorRefCor(opsPrevia(), 'Palmilha · Fibra').find((l) => l.ref === 'INL01' && l.color === 'ROSADO')!;
    const partes = distribuirPorTaloes(rosado.itens, { '34': 60 });
    expect(partes.reduce((s, p) => s + (p.sizes['34'] ?? 0), 0)).toBe(60);
    for (const p of partes) {
      expect(p.sizes['34']).toBeLessThanOrEqual(faltaTalao(p.talao, 'Palmilha · Fibra')['34'] ?? 0);
    }
    // talões em ordem: o primeiro talão recebe primeiro
    expect(partes[0].talao.n).toBe(1);
  });

  it('recusa quantidade maior que o saldo do número', () => {
    const rosado = saldoPorRefCor(opsPrevia(), 'Palmilha · Fibra').find((l) => l.ref === 'INL01' && l.color === 'ROSADO')!;
    expect(() => distribuirPorTaloes(rosado.itens, { '34': 76 })).toThrow(/passa o que falta/);
  });

  it('OP atrasada recebe antes da OP sem prazo', () => {
    const ops = opsPrevia();
    const rosadoI90 = ops.find((o) => o.op === 'OP-2026-06228')!;
    const clone = { ...rosadoI90, order_id: 'x-atrasada', op: 'OP-2026-09999', deadline: '2026-01-01' };
    const linhas = saldoPorRefCor([rosadoI90, clone], 'Palmilha · Fibra');
    expect(linhas).toHaveLength(1);
    expect(linhas[0].itens[0].op.op).toBe('OP-2026-09999');
  });
});

import { distribuirFichas, fichasFaltando, gradeFicha, paresPorFicha } from '@/lib/gestaoLancamento';

describe('Gestão · lançar por fichas (1 ficha = 1 grade da OP)', () => {
  it('1 ficha do INL01 = 12 pares; o pedido de 900 p tem 75 fichas', () => {
    const op = opsPrevia().find((o) => o.op === 'OP-2026-06199')!;
    expect(gradeFicha(op)).toEqual({ '27': 1, '28': 2, '29': 2, '30': 2, '31': 1, '32': 1, '33': 1, '34': 1, '35': 1 });
    expect(paresPorFicha(op)).toBe(12);
    const rosado = saldoPorRefCor(opsPrevia(), 'Palmilha · Fibra').find((l) => l.key === 'INL01|ROSADO|PV-00252')!;
    expect(fichasFaltando(rosado)).toBe(75);
  });

  it('10 fichas = 1 talão inteiro (o mais atrasado primeiro)', () => {
    const rosado = saldoPorRefCor(opsPrevia(), 'Palmilha · Fibra').find((l) => l.key === 'INL01|ROSADO|PV-00252')!;
    const partes = distribuirFichas(rosado.itens, 10);
    expect(partes).toHaveLength(1);
    expect(partes[0].talao.n).toBe(1);
    expect(partes[0].sizes).toEqual(partes[0].talao.grade);
  });

  it('13 fichas = talão 1 inteiro + 3 fichas do talão 2', () => {
    const rosado = saldoPorRefCor(opsPrevia(), 'Palmilha · Fibra').find((l) => l.key === 'INL01|ROSADO|PV-00252')!;
    const partes = distribuirFichas(rosado.itens, 13);
    expect(partes.map((p) => p.talao.n)).toEqual([1, 2]);
    expect(Object.values(partes[1].sizes).reduce((a, b) => a + b, 0)).toBe(36);
  });

  it('recusa mais fichas que as que faltam', () => {
    const rosado = saldoPorRefCor(opsPrevia(), 'Palmilha · Fibra').find((l) => l.key === 'INL01|ROSADO|PV-00252')!;
    expect(() => distribuirFichas(rosado.itens, 76)).toThrow(/passa o que falta/);
  });
});
