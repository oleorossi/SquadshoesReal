import { describe, expect, it } from 'vitest';
import { SETORES_ICONE, LEGENDA_SETORES, visualDoSetor } from '@/lib/setorIcone';

const ICONES_ESCOLHIDOS: Record<string, string> = {
  'Palmilha · Fibra': 'Square',
  'Palmilha · Forração': 'Copy',
  'Corte Cabedal': 'Scissors',
  'Corte de Tiras': 'Knife',
  'Acabamento Palmilha': 'Footprints',
  'Costura Cabedal': 'Path',
  'Aviamento': 'PuzzlePiece',
  'Silk': 'Stamp',
  'Colagem': 'PaintBucket',
  'Montagem': 'SneakerMove',
  'Solagem': 'Sneaker',
  'Acabamento': 'Broom',
  'Expedição': 'Truck',
};

describe('visualDoSetor', () => {
  it('usa o conjunto fixo escolhido, com ícone e cor distintos nos 13 setores', () => {
    expect(SETORES_ICONE).toHaveLength(13);
    expect(LEGENDA_SETORES).toHaveLength(13);
    const bgs = new Set(LEGENDA_SETORES.map((s) => s.visual.bg));
    const icons = new Set(LEGENDA_SETORES.map((s) => s.visual.Icon.displayName));
    expect(bgs.size).toBe(13);
    expect(icons.size).toBe(13);
    expect(visualDoSetor('Palmilha · Fibra').rotulo).toBe('Fibra');
    expect(visualDoSetor('Palmilha · Fibra').rotuloChip).toBe('Fibra');
    expect(visualDoSetor('Acabamento Palmilha').rotuloChip).toBe('Acab. Palmilha');
    expect(visualDoSetor('Acabamento').rotuloChip).toBe('Acabamento');
    expect(visualDoSetor('corte fibra').bg).toBe(visualDoSetor('Palmilha · Fibra').bg);
    for (const [nome, icon] of Object.entries(ICONES_ESCOLHIDOS)) {
      const nomeIcone = visualDoSetor(nome).Icon.displayName ?? '';
      expect(nomeIcone).toMatch(new RegExp(icon));
    }
  });

  it('não lê gestao.iconeSet — o conjunto é único', () => {
    localStorage.setItem('gestao.iconeSet', 'C');
    expect(visualDoSetor('Palmilha · Fibra').Icon.displayName).toMatch(/Square/);
    expect(visualDoSetor('Acabamento').Icon.displayName).toMatch(/Broom/);
    localStorage.removeItem('gestao.iconeSet');
  });

  it('setor desconhecido cai no fallback sem quebrar', () => {
    const v = visualDoSetor('Setor Inventado');
    expect(v.Icon).toBeTruthy();
    expect(v.bg).toMatch(/^#/);
  });
});
