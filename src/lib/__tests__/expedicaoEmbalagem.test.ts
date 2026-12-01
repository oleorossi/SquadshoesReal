import { describe, expect, it } from 'vitest';
import { summarizeExpedicaoEmbalagem } from '../expedicaoEmbalagem';

describe('summarizeExpedicaoEmbalagem', () => {
  it('trata colmeia/grade como caixas coletivas', () => {
    const r = summarizeExpedicaoEmbalagem([
      { packaging_mode: 'colmeia', sole_name: 'SOLADO INFANTIL', total_pairs: 1500, pairs_per_box: 12 },
    ]);
    expect(r.soCaixas).toBe(true);
    expect(r.soVolumes).toBe(false);
    expect(r.totalBoxes).toBe(125);
    expect(r.totalCaixaPairs).toBe(1500);
    expect(r.totalVolumes).toBe(0);
  });

  it('trata fitilho como volumes (1 par = 1 volume), sem caixa coletiva', () => {
    const r = summarizeExpedicaoEmbalagem([
      { packaging_mode: 'individual_fitilho', sole_name: 'DAKOTOON', total_pairs: 1368, pairs_per_box: 1 },
    ]);
    expect(r.soVolumes).toBe(true);
    expect(r.soCaixas).toBe(false);
    expect(r.totalBoxes).toBe(0);
    expect(r.totalVolumes).toBe(1368);
    expect(r.volumesBySole[0]).toEqual({ soleName: 'DAKOTOON', pairs: 1368, volumes: 1368 });
  });

  it('separa grupo misto (caixa + fitilho) em duas seções', () => {
    const r = summarizeExpedicaoEmbalagem([
      { packaging_mode: 'colmeia', sole_name: 'INF', total_pairs: 24, pairs_per_box: 12 },
      { packaging_mode: 'individual_amarrado', sole_name: 'ADU', total_pairs: 10, pairs_per_box: 1 },
    ]);
    expect(r.misto).toBe(true);
    expect(r.soVolumes).toBe(false);
    expect(r.totalBoxes).toBe(2);
    expect(r.totalVolumes).toBe(10);
  });

  it('sem packaging_mode assume caixa coletiva (não inventa fitilho)', () => {
    const r = summarizeExpedicaoEmbalagem([
      { packaging_mode: null, sole_name: 'X', total_pairs: 12, pairs_per_box: 12 },
    ]);
    expect(r.soCaixas).toBe(true);
    expect(r.totalBoxes).toBe(1);
  });
});
