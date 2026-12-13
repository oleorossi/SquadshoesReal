import { describe, expect, it } from 'vitest';
import { GRADE_FICHA_06293 } from '@/lib/modoOperadorExemplo';
import { montarCorte, planejarLancamentoTotal } from '@/lib/modoOperador';
import { opExemplo06293, rascunhoExemplo, SETOR_CORTE_EXEMPLO } from '@/lib/modoOperadorExemplo';
import {
  consumirRascunhoCoberto,
  cortesDoEstado,
  estadoExemplo,
  filaDeOps,
  filaDeTaloes,
  lancarFichasEstado,
  modoInicial,
  numeroQueTrava,
  opcaoUxFromParam,
  papelUxFromParam,
} from '@/lib/gestaoUxPrevia';

const hoje = new Date('2026-12-13T12:00:00');

describe('Prévia de UX da Gestão', () => {
  it('só reconhece ux-a, ux-b e ux-c', () => {
    expect(opcaoUxFromParam('ux-a')).toBe('a');
    expect(opcaoUxFromParam('ux-b')).toBe('b');
    expect(opcaoUxFromParam('ux-c')).toBe('c');
    expect(opcaoUxFromParam('1')).toBeNull();
    expect(opcaoUxFromParam(null)).toBeNull();
    expect(papelUxFromParam('encarregado')).toBe('encarregado');
    expect(modoInicial('encarregado')).toBe('lancar');
    expect(modoInicial('operador')).toBe('cortar');
  });

  it('abre a OP 06293 com talão 1 parcial e o 39 travando a ficha', () => {
    const cortes = cortesDoEstado(estadoExemplo(), SETOR_CORTE_EXEMPLO);
    const op = cortes.find((o) => o.numeroOp === '06293')!;
    expect(op.ref).toBe('NL02');
    expect(op.color).toBe('PRATA');
    expect(op.pv).toBe('PV-00269');
    expect(op.taloes).toHaveLength(3);
    expect(op.taloes[0].numeros.find((n) => n.numero === '34')?.rascunho).toBe(6);
    expect(numeroQueTrava(op.taloes[0])).toBe('39');
    const fila = filaDeTaloes(cortes, hoje);
    expect(fila[0]).toMatchObject({ numeroOp: '06293', n: 1, coluna: 'cortando' });
    expect(fila.filter((t) => t.numeroOp === '06293' && t.coluna === 'fila').map((t) => t.n)).toEqual([2, 3]);
    expect(filaDeOps(cortes, hoje)[0].numeroOp).toBe('06293');
    expect(filaDeOps(cortes, hoje)[0].faltaFichas).toBe(30);
  });

  it('lançar fichas tira do rascunho só o que ficou coberto', () => {
    const op = montarCorte(opExemplo06293(), SETOR_CORTE_EXEMPLO, rascunhoExemplo());
    const quatro = planejarLancamentoTotal(op, rascunhoExemplo(), 4);
    const sizes = quatro.partes[0].sizes;
    expect(sizes).toEqual({
      '34': GRADE_FICHA_06293['34'] * 4,
      '35': 8,
      '36': 8,
      '37': 12,
      '38': 8,
      '39': 8,
    });
    const limpo = consumirRascunhoCoberto(rascunhoExemplo(), op.taloes[0].id, sizes);
    expect(limpo.rascunho[op.taloes[0].id]).toEqual({ '34': 2 });
    expect(limpo.pares).toBe(quatro.paresRascunhoConsumidos);
    const deNovo = consumirRascunhoCoberto(limpo.rascunho, op.taloes[0].id, { '34': 10, '35': 4 });
    expect(deNovo.rascunho[op.taloes[0].id]).toEqual({});
    expect(deNovo.pares).toBe(2);

    const estado = lancarFichasEstado(estadoExemplo(), 'op-06293', SETOR_CORTE_EXEMPLO, 4);
    expect(estado.pares).toBe(limpo.pares);
    expect(estado.estado.rascunho['op-06293::T1']).toEqual({ '34': 2 });
    const depois = cortesDoEstado(estado.estado, SETOR_CORTE_EXEMPLO)[0];
    const n34 = depois.taloes[0].numeros.find((n) => n.numero === '34')!;
    expect(n34.lancado).toBe(4);
    expect(n34.rascunho).toBe(2);
    expect(n34.noTalao - n34.lancado - n34.rascunho).toBe(4);
  });

  it('estorno e outro talão não mexem no rascunho', () => {
    const base = rascunhoExemplo();
    const estorno = consumirRascunhoCoberto(base, 'op-06293::T1', { '34': -4, '39': 0 });
    expect(estorno.pares).toBe(0);
    expect(estorno.rascunho['op-06293::T1']['34']).toBe(6);
    const outro = consumirRascunhoCoberto(base, 'op-06293::T2', { '34': 4 });
    expect(outro.rascunho['op-06293::T1']['34']).toBe(6);
    expect(outro.pares).toBe(0);
  });
});
