import { describe, expect, it } from 'vitest';
import { resolveUseAndBuyDates, subtractBusinessDays } from '@/lib/purchaseProjectionWeekly';

describe('projeção de compras usa dias úteis e feriado do banco', () => {
  it('pula fim de semana ao voltar o lead time', () => {
    // 2026-09-23 é quarta; 7 dias úteis antes = 2026-09-14 (segunda)
    expect(subtractBusinessDays('2026-09-23', 7)).toBe('2026-09-14');
  });

  it('pula feriado obrigatório além do fim de semana', () => {
    const holidays = new Set(['2026-09-07']); // segunda, Independência cai no domingo e não entra
    // 2026-09-08 terça menos 1 dia útil, com 07/09 feriado, cai em 04/09 sexta
    expect(subtractBusinessDays('2026-09-08', 1, holidays)).toBe('2026-09-04');
  });

  it('resolveUseAndBuyDates não usa mais dia corrido', () => {
    const r = resolveUseAndBuyDates({
      useDate: '2026-09-23',
      leadTimeDays: 7,
    });
    expect(r.buyByDate).toBe('2026-09-14');
  });
});
