import { describe, expect, it } from 'vitest';
import { LEGENDA_SETORES, visualDoSetor } from '@/lib/setorIcone';

describe('visualDoSetor', () => {
  it('tem ícone e cor distintos para os 13 setores da fábrica', () => {
    expect(LEGENDA_SETORES).toHaveLength(13);
    const bgs = new Set(LEGENDA_SETORES.map((s) => s.visual.bg));
    const icons = new Set(LEGENDA_SETORES.map((s) => s.visual.Icon.displayName));
    expect(bgs.size).toBe(13);
    expect(icons.size).toBe(13);
    expect(visualDoSetor('Palmilha · Fibra').rotulo).toBe('Fibra');
    expect(visualDoSetor('corte fibra').bg).toBe(visualDoSetor('Palmilha · Fibra').bg);
  });

  it('setor desconhecido cai no fallback sem quebrar', () => {
    const v = visualDoSetor('Setor Inventado');
    expect(v.Icon).toBeTruthy();
    expect(v.bg).toMatch(/^#/);
  });
});
