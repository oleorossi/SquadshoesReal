import { describe, expect, it } from 'vitest';
import {
  CORTE_DE_TIRAS,
  applyCorteTirasToSectors,
  formatPartConsumption,
  isCorteDeTiras,
  partsFromStrapColors,
  sheetHasCorteDeTiras,
  summarizeParts,
} from '@/lib/corteTiras';
import { faseProducao, isSetorPreparacao } from '@/lib/sectors';

describe('Corte de Tiras', () => {
  it('reconhece grafias do setor', () => {
    expect(isCorteDeTiras('Corte de Tiras')).toBe(true);
    expect(isCorteDeTiras('corte tiras')).toBe(true);
    expect(isCorteDeTiras('Corte Cabedal')).toBe(false);
    expect(isCorteDeTiras('Aviamento')).toBe(false);
  });

  it('insere o setor depois do Corte Cabedal e tira só ele ao desligar', () => {
    const base = ['Palmilha · Fibra', 'Corte Cabedal', 'Acabamento Palmilha', 'Aviamento', 'Expedição'];
    const on = applyCorteTirasToSectors(base, true);
    expect(on).toEqual([
      'Palmilha · Fibra', 'Corte Cabedal', CORTE_DE_TIRAS, 'Acabamento Palmilha', 'Aviamento', 'Expedição',
    ]);
    expect(applyCorteTirasToSectors(on, false)).toEqual(base);
    expect(applyCorteTirasToSectors(on, true)).toEqual(on);
  });

  it('em rota vazia a marcação ainda coloca o setor — senão a OP nova nasce sem a etapa', () => {
    expect(applyCorteTirasToSectors([], true)).toEqual([CORTE_DE_TIRAS]);
    expect(sheetHasCorteDeTiras({ requires_corte_tiras: true, production_sectors: [] })).toBe(true);
    expect(sheetHasCorteDeTiras({ requires_corte_tiras: false, production_sectors: [] })).toBe(false);
  });

  it('monta partes a partir das tiras da ficha, sem marcar sozinho se já houver rascunho', () => {
    const straps = [
      { id: 'a', label: 'FRENTE', group_name: 'TIRA OVERLOCK 5MM', consumption: 30 },
      { id: 'b', label: 'TRASEIRA', group_name: 'TIRA OVERLOCK 5MM', consumption: 40 },
    ];
    const fresh = partsFromStrapColors(straps);
    expect(fresh.map((p) => p.label)).toEqual(['FRENTE', 'TRASEIRA']);
    expect(fresh.every((p) => p.enabled)).toBe(true);
    const kept = partsFromStrapColors(straps, [{ id: 'a', kind: 'tira', label: 'FRENTE', enabled: true }, { id: 'b', kind: 'tira', label: 'TRASEIRA', enabled: false }]);
    expect(kept.find((p) => p.id === 'b')?.enabled).toBe(false);
    expect(summarizeParts(kept)).toContain('FRENTE');
    expect(summarizeParts(kept)).not.toContain('TRASEIRA');
    expect(formatPartConsumption(fresh[0])).toBe('30 cm/par');
  });

  it('classifica Corte de Tiras como Preparação, junto com o Corte Cabedal', () => {
    expect(isSetorPreparacao('Corte de Tiras')).toBe(true);
    expect(isSetorPreparacao('Corte Cabedal')).toBe(true);
    expect(isSetorPreparacao('Palmilha · Fibra')).toBe(true);
    expect(isSetorPreparacao('Aviamento')).toBe(false);
    expect(faseProducao('Corte de Tiras')).toBe('preparacao');
    expect(faseProducao('Aviamento')).toBe('costura');
  });
});
