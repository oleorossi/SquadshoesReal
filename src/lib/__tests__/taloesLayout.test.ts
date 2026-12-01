import { describe, expect, it } from 'vitest';
import { FOLHA_TALAO_H_MM, folhaTalaoCabe, layoutFolhaTalao } from '@/lib/taloesLayout';

describe('layout da folha do talão', () => {
  it.each([10, 11, 12, 13])('cabe os %s tickets (Expedição por último) numa folha de 281 mm', (n) => {
    expect(folhaTalaoCabe(n)).toBe(true);
    const l = layoutFolhaTalao(n);
    expect(l.usedHmm).toBeLessThanOrEqual(FOLHA_TALAO_H_MM);
    expect(l.qrTicketPx).toBeGreaterThanOrEqual(40);
  });
});
