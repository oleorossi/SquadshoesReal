import { describe, expect, it } from 'vitest';
import { faixasDoTicket, paginarTickets, tipoTicketQtd } from '@/components/taloes/FichasTalaoPrintWork';
import type { TalaoOp } from '@/lib/taloes';

describe('quantidade no ticket por setor', () => {
  it('Palmilha mostra grade; Cabedal mostra faixa; os outros não mudam', () => {
    for (const s of ['Palmilha · Fibra', 'Palmilha · Forração', 'Acabamento Palmilha']) expect(tipoTicketQtd(s)).toBe('palmilha');
    for (const s of ['Corte Cabedal', 'Corte de Tiras', 'Costura Cabedal', 'Aviamento', 'Silk']) expect(tipoTicketQtd(s)).toBe('cabedal');
    for (const s of ['Colagem', 'Montagem', 'Solagem', 'Acabamento', 'Expedição']) expect(tipoTicketQtd(s)).toBeNull();
  });
  it('faixas P/M/G das navalhas do Cabedal; Tiras usa as próprias', () => {
    const op = {
      facasCabedal: [{ label: 'P', sizes: ['34', '35'] }, { label: 'M', sizes: ['36', '37'] }, { label: 'G', sizes: ['38', '39', '40'] }],
      facasTiras: null,
    } as unknown as TalaoOp;
    const g = { '34': 10, '35': 10, '36': 20, '37': 30, '38': 20, '39': 20, '40': 10 };
    expect(faixasDoTicket(op, 'Aviamento', g).map((f) => [f.label, f.pares])).toEqual([['P', 20], ['M', 50], ['G', 50]]);
    expect(faixasDoTicket(op, 'Corte de Tiras', g)).toEqual([]);
  });
  it('tickets com quantidade podem seguir numa 2ª folha', () => {
    const setores = ['Palmilha · Fibra', 'Corte de Tiras', 'Palmilha · Forração', 'Acabamento Palmilha', 'Aviamento', 'Silk', 'Colagem', 'Montagem', 'Solagem', 'Acabamento', 'Expedição'];
    const p = paginarTickets(setores, 177, 267);
    expect(p.flat().flat().map((t) => t.setor)).toEqual(setores);
    expect(p.length).toBe(2);
  });
});
