import { describe, expect, it } from 'vitest';
import { SETORES_ICONE, LEGENDA_SETORES, visualDoSetor, type OpcaoIcone } from '@/lib/setorIcone';

describe('visualDoSetor', () => {
  it('tem ícone e cor distintos para os 13 setores na opção A', () => {
    expect(LEGENDA_SETORES).toHaveLength(13);
    const bgs = new Set(LEGENDA_SETORES.map((s) => s.visual.bg));
    const icons = new Set(LEGENDA_SETORES.map((s) => s.visual.Icon.displayName));
    expect(bgs.size).toBe(13);
    expect(icons.size).toBe(13);
    expect(visualDoSetor('Palmilha · Fibra').rotulo).toBe('Fibra');
    expect(visualDoSetor('Palmilha · Fibra').rotuloChip).toBe('Fibra');
    expect(visualDoSetor('Acabamento Palmilha').rotuloChip).toBe('Acab. Palmilha');
    expect(visualDoSetor('corte fibra').bg).toBe(visualDoSetor('Palmilha · Fibra').bg);
  });

  it.each(['A', 'B', 'C'] as OpcaoIcone[])('opção %s tem 13 ícones distintos e 3 opções por setor', (op) => {
    expect(SETORES_ICONE).toHaveLength(13);
    const names = new Set(SETORES_ICONE.map((s) => s.opcoes[{ A: 0, B: 1, C: 2 }[op]].Icon.displayName));
    expect(names.size).toBe(13);
    for (const s of SETORES_ICONE) {
      expect(s.opcoes).toHaveLength(3);
      expect(visualDoSetor(s.nome, op).Icon).toBe(s.opcoes[{ A: 0, B: 1, C: 2 }[op]].Icon);
    }
  });

  it('setor desconhecido cai no fallback sem quebrar', () => {
    const v = visualDoSetor('Setor Inventado');
    expect(v.Icon).toBeTruthy();
    expect(v.bg).toMatch(/^#/);
  });
});
