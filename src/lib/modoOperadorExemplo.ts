import { FLUXO_SETORES, simularTaloes, type Grade, type TalaoOp } from '@/lib/taloes';
import type { RascunhoCorte } from '@/lib/modoOperador';

/** 1 ficha da OP 06293: 12 pares. 30 fichas = 3 talões de 10. */
export const GRADE_FICHA_06293: Grade = { '34': 1, '35': 2, '36': 2, '37': 3, '38': 2, '39': 2 };
export const FICHAS_06293 = 30;
export const SETOR_CORTE_EXEMPLO = 'Corte Cabedal';

function gradeDe(ficha: Grade, fichas: number): Grade {
  const out: Grade = {};
  for (const [k, v] of Object.entries(ficha)) out[k] = v * fichas;
  return out;
}

function opBase(parcial: {
  order_id: string;
  op: string;
  pv: string;
  client: string;
  ref: string;
  color: string;
  fichas: number;
  deadline: string | null;
}): TalaoOp {
  const quantity = parcial.fichas * 12;
  return simularTaloes({
    order_id: parcial.order_id,
    op: parcial.op,
    pv: parcial.pv,
    pedido_cliente: null,
    client: parcial.client,
    ref: parcial.ref,
    color: parcial.color,
    quantity,
    grade: gradeDe(GRADE_FICHA_06293, parcial.fichas),
    status: 'Em Produção',
    billing_week: '2026-12-S2',
    deadline: parcial.deadline,
    motor_position: 1,
    wait_reason: null,
    stages: FLUXO_SETORES.map((name, i) => ({
      name,
      order: i + 1,
      status: 'pendente',
      processed: 0,
      total: quantity,
    })),
    photo: null,
    tirasCorte: null,
    facasCabedal: null,
    facasTiras: null,
  });
}

/** OP do pedido: NL02 PRATA, PV-00269, 30 fichas, atraso. Nada lançado no setor. */
export function opExemplo06293(): TalaoOp {
  return opBase({
    order_id: 'op-06293',
    op: 'OP-2026-06293',
    pv: 'PV-00269',
    client: 'CALCADOS PRATA LTDA',
    ref: 'NL02',
    color: 'PRATA',
    fichas: FICHAS_06293,
    deadline: '2026-11-30',
  });
}

/** Segunda OP só para a lista não ter um cartão único. */
export function opExemploLista(): TalaoOp {
  return opBase({
    order_id: 'op-06310',
    op: 'OP-2026-06310',
    pv: 'PV-00271',
    client: 'BOUTIQUE NORTE LTDA',
    ref: 'SR01',
    color: 'PRETO',
    fichas: 20,
    deadline: '2026-12-20',
  });
}

export function opsExemploOperador(): TalaoOp[] {
  return [opExemplo06293(), opExemploLista()];
}

/**
 * Talão 1 da 06293, no meio do corte: nenhum número fecha ficha
 * (o 39 ainda está em 0), então o setor ainda não recebe lançamento.
 */
export function rascunhoExemplo(): RascunhoCorte {
  return {
    'op-06293::T1': { '34': 6, '35': 8, '36': 4, '37': 9, '38': 2, '39': 0 },
  };
}
