import { describe, expect, it } from 'vitest';
import {
  CABECALHO_PAISAGEM_MM, FOLHA_PAISAGEM_H_MM, FOLHA_PAISAGEM_W_MM, LINHAS_TICKET_PAISAGEM, LINHA_TICKET_PAISAGEM_MM,
  QR_TICKET_MM, folhasDoTalao, paginarTicketsPaisagem,
} from '@/lib/taloesLayout';

describe('layout da folha do talão em A4 paisagem', () => {
  it('a folha cabe no A4 deitado com margem de 7 mm', () => {
    expect(FOLHA_PAISAGEM_W_MM).toBeLessThanOrEqual(297 - 14);
    expect(FOLHA_PAISAGEM_H_MM).toBeLessThanOrEqual(210 - 14);
    expect(CABECALHO_PAISAGEM_MM + LINHAS_TICKET_PAISAGEM * LINHA_TICKET_PAISAGEM_MM).toBeCloseTo(FOLHA_PAISAGEM_H_MM, 5);
  });

  it('o ticket comporta o QR de 19 mm, o título e a quantidade', () => {
    expect(QR_TICKET_MM).toBeGreaterThanOrEqual(18);
    expect(LINHA_TICKET_PAISAGEM_MM).toBeGreaterThanOrEqual(QR_TICKET_MM + 22);
  });

  it.each([1, 4, 8, 10, 11, 12])('roteiro de %s setores cabe numa folha só, em 4 colunas', (n) => {
    const p = paginarTicketsPaisagem(n);
    expect(p).toHaveLength(1);
    expect(p[0].cols).toBe(4);
    expect(p[0].idx).toEqual(Array.from({ length: n }, (_, i) => i));
  });

  it.each([13, 14, 15])('roteiro de %s setores ainda cabe numa folha (5 colunas)', (n) => {
    const p = paginarTicketsPaisagem(n);
    expect(p).toHaveLength(1);
    expect(p[0].cols).toBe(5);
  });

  it('roteiro maior divide por igual e nunca deixa ticket órfão', () => {
    const p = paginarTicketsPaisagem(16);
    expect(p.map((f) => f.idx.length)).toEqual([8, 8]);
    expect(p.flatMap((f) => f.idx)).toEqual(Array.from({ length: 16 }, (_, i) => i));
    expect(folhasDoTalao(31)).toBe(3);
    for (const f of paginarTicketsPaisagem(31)) expect(f.idx.length).toBeGreaterThan(1);
  });
});
