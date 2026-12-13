import { describe, expect, it } from 'vitest';
import { opExemplo06293, rascunhoExemplo, GRADE_FICHA_06293, FICHAS_06293 } from '@/lib/modoOperadorExemplo';
import {
  definirRascunho,
  dinamicasDoPapel,
  faltaLinha,
  fichasDaOp,
  fichasDoTalao,
  montarCorte,
  paresDoTalao,
  planejarFechamentoTalao,
  planejarLancamentoTotal,
  previsaoPorNumero,
  rotuloAtraso,
  ACESSO_MODO_OPERADOR,
} from '@/lib/modoOperador';
import { SETOR_CORTE_EXEMPLO } from '@/lib/modoOperadorExemplo';

const hoje = new Date('2026-12-13T12:00:00');

describe('Modo Operador · OP 06293', () => {
  const op = montarCorte(opExemplo06293(), SETOR_CORTE_EXEMPLO, rascunhoExemplo());

  it('parte 30 fichas em 3 talões de 10, grade 34:10 … 39:20', () => {
    expect(op.numeroOp).toBe('06293');
    expect(op.ref).toBe('NL02');
    expect(op.color).toBe('PRATA');
    expect(op.pv).toBe('PV-00269');
    expect(op.taloes).toHaveLength(3);
    expect(fichasDaOp(op).total).toBe(FICHAS_06293);
    const t1 = op.taloes[0];
    expect(fichasDoTalao(t1).total).toBe(10);
    const porNumero = Object.fromEntries(t1.numeros.map((n) => [n.numero, n.noTalao]));
    expect(porNumero).toEqual({
      '34': GRADE_FICHA_06293['34'] * 10,
      '35': 20,
      '36': 20,
      '37': 30,
      '38': 20,
      '39': 20,
    });
  });

  it('mostra a falta de cada número e do talão sem lançar o setor', () => {
    const n34 = op.taloes[0].numeros.find((n) => n.numero === '34')!;
    expect(n34.rascunho).toBe(6);
    expect(faltaLinha(n34)).toBe(4);
    expect(paresDoTalao(op.taloes[0]).falta).toBe(91);
    expect(paresDoTalao(op.taloes[0]).rascunho).toBe(29);
    expect(fichasDaOp(op).lancadas).toBe(0);
    expect(rotuloAtraso(op.prazo, hoje)).toBe('12 dias de atraso');
  });
});

describe('Modo Operador · fechar ficha sem duplicar', () => {
  it('não lança enquanto um número da ficha está em zero', () => {
    const op = montarCorte(opExemplo06293(), SETOR_CORTE_EXEMPLO, rascunhoExemplo());
    const efeito = planejarFechamentoTalao(op, rascunhoExemplo(), op.taloes[0].id);
    expect(efeito.fichas).toBe(0);
    expect(efeito.partes).toEqual([]);
  });

  it('uma ficha inteira vira um lançamento e o segundo fechamento não repete', () => {
    const base = rascunhoExemplo();
    const lotId = 'op-06293::T1';
    const umaFicha = definirRascunho(
      definirRascunho(
        definirRascunho(
          definirRascunho(
            definirRascunho(definirRascunho(base, lotId, '34', 1, 10), lotId, '35', 2, 20),
            lotId, '36', 2, 20,
          ),
          lotId, '37', 3, 30,
        ),
        lotId, '38', 2, 20,
      ),
      lotId, '39', 2, 20,
    );
    const op = montarCorte(opExemplo06293(), SETOR_CORTE_EXEMPLO, umaFicha);
    const efeito = planejarFechamentoTalao(op, umaFicha, lotId);
    expect(efeito.fichas).toBe(1);
    expect(efeito.partes[0].sizes).toEqual(GRADE_FICHA_06293);
    expect(efeito.paresRascunhoConsumidos).toBe(12);

    const depois = montarCorte(opExemplo06293(), SETOR_CORTE_EXEMPLO, efeito.rascunho);
    // O teste do segundo fechamento usa o rascunho já consumido, com o lançado ainda 0
    // na OP crua: o que impede a duplicata é o rascunho ter saído.
    const deNovo = planejarFechamentoTalao(depois, efeito.rascunho, lotId);
    expect(deNovo.fichas).toBe(0);
    expect(deNovo.partes).toEqual([]);
  });
});

describe('Modo Operador · lançamento total', () => {
  it('30 fichas de uma vez consomem o rascunho em vez de somar', () => {
    const cru = opExemplo06293();
    const op = montarCorte(cru, SETOR_CORTE_EXEMPLO, rascunhoExemplo());
    const efeito = planejarLancamentoTotal(op, rascunhoExemplo(), 30);
    expect(efeito.fichas).toBe(30);
    expect(efeito.partes).toHaveLength(3);
    expect(efeito.paresRascunhoConsumidos).toBe(29);
    const pares34 = efeito.partes.reduce((s, p) => s + (p.sizes['34'] ?? 0), 0);
    expect(pares34).toBe(30);
    expect(previsaoPorNumero(op, 30)['37']).toBe(90);
    expect(() => planejarLancamentoTotal(op, rascunhoExemplo(), 31)).toThrow(/passa o que falta/);
  });

  it('depois de lançar, a mesma OP não aceita as 30 de novo', () => {
    const op = montarCorte(opExemplo06293(), SETOR_CORTE_EXEMPLO, rascunhoExemplo());
    const efeito = planejarLancamentoTotal(op, rascunhoExemplo(), 30);
    // Simula o done: monta de novo com rascunho vazio e... o lancado mora no talão.
    // Aqui o planejador lê `lancado` do corte montado. Reaplicamos os sizes no done
    // através de um corte já com lancado preenchido.
    const comLancado = {
      ...op,
      taloes: op.taloes.map((t) => {
        const parte = efeito.partes.find((p) => p.lotId === t.id);
        if (!parte) return t;
        return {
          ...t,
          numeros: t.numeros.map((n) => ({
            ...n,
            lancado: n.lancado + (parte.sizes[n.numero] ?? 0),
            rascunho: efeito.rascunho[t.id]?.[n.numero] ?? 0,
          })),
        };
      }),
    };
    expect(() => planejarLancamentoTotal(comLancado, efeito.rascunho, 30)).toThrow(/passa o que falta \(0 fichas\)/);
  });
});

describe('Modo Operador · quem vê o quê', () => {
  it('admin vê as três, operador as duas, encarregado só o lançamento do setor', () => {
    expect(dinamicasDoPapel('admin')).toEqual(['setor', 'corte', 'total']);
    expect(dinamicasDoPapel('operador')).toEqual(['corte', 'total']);
    expect(dinamicasDoPapel('encarregado')).toEqual(['setor']);
    expect(ACESSO_MODO_OPERADOR).toMatch(/production_operator_scopes/);
    expect(ACESSO_MODO_OPERADOR).toMatch(/sem escopo/);
  });
});
