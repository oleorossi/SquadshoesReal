import { describe, expect, it } from 'vitest';
import {
  classifyDeadline, deadlineLabel, normalizeOsBoard, previewSampleOsBoard, splitOsBoard, summarizeOsBoard,
} from './osBoard';

const TODAY = '2026-11-30';

describe('osBoard', () => {
  it('semáforo do prazo', () => {
    expect(classifyDeadline(null, TODAY)).toBe('sem_prazo');
    expect(classifyDeadline('2026-11-29', TODAY)).toBe('atrasado');
    expect(classifyDeadline('2026-11-30', TODAY)).toBe('vence');
    expect(classifyDeadline('2026-12-01', TODAY)).toBe('vence');
    expect(classifyDeadline('2026-12-02', TODAY)).toBe('no_prazo');
    // virada de mês/ano
    expect(classifyDeadline('2027-01-01', '2026-12-31')).toBe('vence');
  });

  it('rótulo do prazo', () => {
    expect(deadlineLabel({ deadlineState: 'atrasado', daysLate: 3, deadline: '2026-11-27' }, TODAY)).toBe('Atrasado 3d');
    expect(deadlineLabel({ deadlineState: 'vence', daysLate: 0, deadline: TODAY }, TODAY)).toBe('Vence hoje');
    expect(deadlineLabel({ deadlineState: 'vence', daysLate: 0, deadline: '2026-12-01' }, TODAY)).toBe('Vence amanhã');
    expect(deadlineLabel({ deadlineState: null, daysLate: 0, deadline: null }, TODAY)).toBe('Sem prazo');
  });

  it('normaliza números vindos como texto e campos ausentes', () => {
    const b = normalizeOsBoard({
      today: TODAY, canSeeMoney: false,
      os: [{ id: 'a', osNumber: 'OS-1', street: '10', sent: '10', toSend: '0', valueOnStreet: null, stage: 'na_rua', kind: 'x' }],
      fechar: [{ contractorId: 'c', contractorName: 'C', goodPairs: '5', netAmount: null }],
    });
    expect(b.os[0].street).toBe(10);
    expect(b.os[0].kind).toBe('servico');
    expect(b.os[0].valueOnStreet).toBeNull();
    expect(b.fechar[0].goodPairs).toBe(5);
    expect(normalizeOsBoard(null).os).toEqual([]);
  });

  it('colunas: a enviar, na rua (atrasado primeiro), a fechar (maior valor primeiro)', () => {
    const { board } = previewSampleOsBoard(TODAY);
    const cols = splitOsBoard(board);
    expect(cols.aEnviar.map((o) => o.osNumber)).toEqual(['OS-EX01']);
    expect(cols.naRua.map((o) => o.osNumber)).toEqual(['OS-EX04', 'OS-EX03', 'OS-EX05', 'OS-EX02']);
    expect(cols.fechar[0].contractorName).toBe('Ateliê Exemplo');
  });

  it('envio parcial aparece na rua com saldo a enviar', () => {
    const { board } = previewSampleOsBoard(TODAY);
    const ex2 = board.os.find((o) => o.id === 'ex-2')!;
    expect(ex2.stage).toBe('na_rua');
    expect(ex2.toSend).toBe(120);
  });

  it('KPIs com valores para admin', () => {
    const { board, demand } = previewSampleOsBoard(TODAY);
    const k = summarizeOsBoard(board, demand);
    expect(k.toSendPairs).toBe(360);
    expect(k.streetPairs).toBe(960);
    expect(k.streetContractors).toBe(4);
    expect(k.streetValue).toBe(882);
    expect(k.lateOs).toBe(1);
    expect(k.latePairs).toBe(240);
    expect(k.dueSoonOs).toBe(1);
    expect(k.toCloseAmount).toBe(880.8);
    expect(k.toCloseContractors).toBe(2);
    expect(k.demandItems).toBe(6);
  });

  it('sem papel de gestão os valores somem dos KPIs', () => {
    const { board } = previewSampleOsBoard(TODAY);
    const k = summarizeOsBoard({ ...board, canSeeMoney: false });
    expect(k.streetValue).toBeNull();
    expect(k.toCloseAmount).toBeNull();
  });

  it('tira artesanal entra no mesmo quadro', () => {
    const { board } = previewSampleOsBoard(TODAY);
    expect(splitOsBoard(board).naRua.some((o) => o.kind === 'tira')).toBe(true);
  });
});
