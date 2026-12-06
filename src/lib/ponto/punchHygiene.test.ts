import { describe, expect, it } from 'vitest';
import { cleanDayPunches } from './punchHygiene';

describe('cleanDayPunches — leitura do arquivo do relógio', () => {
  it('toque duplo no almoço deixa o dia par (Camila 19/08: 5 → 4 batidas)', () => {
    const r = cleanDayPunches(['07:54', '12:42', '12:44', '13:58', '20:01']);
    expect(r.punches).toEqual(['07:54', '12:42', '13:58', '20:01']);
    expect(r.repeatedTaps).toBe(1);
  });

  it('toque duplo na saída (Thais 18/08: 3 → 2 batidas)', () => {
    expect(cleanDayPunches(['07:12', '20:58', '21:00']).punches).toEqual(['07:12', '20:58']);
  });

  it('dia par com saída e volta em 2 min NÃO é mexido (Thais 20/08)', () => {
    const r = cleanDayPunches(['07:56', '18:14', '18:16', '19:00']);
    expect(r.punches).toEqual(['07:56', '18:14', '18:16', '19:00']);
    expect(r.repeatedTaps).toBe(0);
  });

  it('mesmo minuto repetido (segundos cortados do AGL) vira uma batida', () => {
    const r = cleanDayPunches(['08:00', '12:00', '12:00', '13:00', '18:00']);
    expect(r.punches).toEqual(['08:00', '12:00', '13:00', '18:00']);
    expect(r.exactDuplicates).toBe(1);
  });

  it('batida lançada à mão (*) nunca é removida', () => {
    const r = cleanDayPunches(['08:00', '12:00', '12:01*']);
    expect(r.punches).toEqual(['08:00', '12:00', '12:01*']);
  });

  it('ímpar sem toque repetido continua ímpar (pendência de verdade)', () => {
    const r = cleanDayPunches(['08:00', '12:00', '13:00']);
    expect(r.punches).toHaveLength(3);
  });
});
