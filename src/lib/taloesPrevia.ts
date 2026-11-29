/**
 * Instantâneo das 7 OPs abertas em 29/11/2026 (America/Sao_Paulo), só para a
 * prévia (`?previa=1`). Nada é gravado. As OPs existentes NÃO recebem talões
 * no banco (cutover); esta simulação existe para o Leonardo ver o fluxo.
 */
import {
  FLUXO_SETORES, canonicalStage, doneFor, simularTaloes, validarLancamento,
  type Grade, type TalaoOp,
} from '@/lib/taloes';

export { validarLancamento };

/** Aplica um lançamento só em memória (prévia). */
export function aplicarLancamentoLocal(ops: TalaoOp[], lotId: string, stage: string, sizes: Grade): TalaoOp[] {
  return ops.map((op) => {
    const lot = op.lots.find((l) => l.id === lotId);
    if (!lot) return op;
    const v = validarLancamento(lot, stage, sizes);
    if (!v.ok) throw new Error(v.erros.join(' '));
    const key = canonicalStage(stage);
    const done = { ...doneFor(lot, stage) };
    for (const [k, raw] of Object.entries(sizes)) {
      const n = Math.trunc(Number(raw) || 0);
      if (n) done[k] = (done[k] ?? 0) + n;
    }
    const doneMap = { ...lot.done };
    const existing = Object.keys(doneMap).find((k) => canonicalStage(k) === key) ?? stage;
    doneMap[existing] = done;
    const lots = op.lots.map((l) => (
      l.id === lotId ? { ...l, done: doneMap, status: 'in_progress', sector: stage } : l
    ));
    const stages = op.stages.map((s) => {
      if (canonicalStage(s.name) !== key) return s;
      const processed = s.processed + v.total;
      return { ...s, processed, status: processed >= s.total ? 'completed' : 'in_progress' };
    });
    return { ...op, lots, stages };
  });
}

type Seed = {
  order_id: string;
  op: string;
  pv: string;
  pedido_cliente: string;
  client: string;
  ref: string;
  color: string;
  quantity: number;
  grade: Record<string, number>;
  status: string;
  deadline: string | null;
};

const SEED: Seed[] = [
  {
    order_id: 'previa-06199', op: 'OP-2026-06199', pv: 'PV-00252', pedido_cliente: '306866',
    client: 'LNG 10 CONFECCOES LTDA', ref: 'INL01', color: 'ROSADO', quantity: 900, status: 'Em Produção',
    deadline: '2026-11-23',
    grade: { '27': 75, '28': 150, '29': 150, '30': 150, '31': 75, '32': 75, '33': 75, '34': 75, '35': 75 },
  },
  {
    order_id: 'previa-06200', op: 'OP-2026-06200', pv: 'PV-00252', pedido_cliente: '306866',
    client: 'LNG 10 CONFECCOES LTDA', ref: 'INL01', color: 'OFF WHITE', quantity: 600, status: 'Em Produção',
    deadline: '2026-11-23',
    grade: { '27': 50, '28': 100, '29': 100, '30': 100, '31': 50, '32': 50, '33': 50, '34': 50, '35': 50 },
  },
  {
    order_id: 'previa-06202', op: 'OP-2026-06202', pv: 'PV-00255', pedido_cliente: '306187',
    client: 'LNG 10 CONFECCOES LTDA', ref: 'SP143', color: 'NATURAL', quantity: 960, status: 'Em Produção',
    deadline: '2026-11-23',
    grade: { '34': 80, '35': 80, '36': 160, '37': 240, '38': 160, '39': 160, '40': 80 },
  },
  {
    order_id: 'previa-06203', op: 'OP-2026-06203', pv: 'PV-00255', pedido_cliente: '306187',
    client: 'LNG 10 CONFECCOES LTDA', ref: 'SP143', color: 'OFF WHITE', quantity: 1200, status: 'Em Produção',
    deadline: '2026-11-23',
    grade: { '34': 100, '35': 100, '36': 200, '37': 300, '38': 200, '39': 200, '40': 100 },
  },
  {
    order_id: 'previa-06226', op: 'OP-2026-06226', pv: 'PV-00250', pedido_cliente: '36053722',
    client: 'DAKOTOON CD', ref: 'I90', color: 'OFF WHITE', quantity: 588, status: 'Reservado',
    deadline: null,
    grade: { '25': 49, '26': 49, '27': 49, '28': 49, '29': 98, '30': 98, '31': 49, '32': 49, '33': 49, '34': 49 },
  },
  {
    order_id: 'previa-06227', op: 'OP-2026-06227', pv: 'PV-00250', pedido_cliente: '36053722',
    client: 'DAKOTOON CD', ref: 'I701', color: 'CHAMPAGNE', quantity: 420, status: 'Reservado',
    deadline: null,
    grade: { '25': 35, '26': 35, '27': 35, '28': 35, '29': 70, '30': 70, '31': 35, '32': 35, '33': 35, '34': 35 },
  },
  {
    order_id: 'previa-06228', op: 'OP-2026-06228', pv: 'PV-00250', pedido_cliente: '36053722',
    client: 'DAKOTOON CD', ref: 'I90', color: 'ROSADO', quantity: 360, status: 'Reservado',
    deadline: null,
    grade: { '25': 30, '26': 30, '27': 30, '28': 30, '29': 60, '30': 60, '31': 30, '32': 30, '33': 30, '34': 30 },
  },
];

function stagesFor(qty: number) {
  return FLUXO_SETORES.map((name, i) => ({
    name, order: i + 1, status: 'pendente', processed: 0, total: qty,
  }));
}

/** Talões simulados das 7 OPs abertas (talão padrão de 120 pares). */
export function opsPrevia(): TalaoOp[] {
  return SEED.map((s, i) => simularTaloes({
    order_id: s.order_id,
    op: s.op,
    pv: s.pv,
    pedido_cliente: s.pedido_cliente,
    client: s.client,
    ref: s.ref,
    color: s.color,
    quantity: s.quantity,
    grade: s.grade,
    status: s.status,
    billing_week: '2026-11-S5',
    deadline: s.deadline,
    motor_position: i + 1,
    wait_reason: null,
    stages: stagesFor(s.quantity),
  }));
}

export const PREVIA_AVISO =
  'PRÉVIA · simulação com dados reais das 7 OPs abertas em 29/11/2026 · nada é gravado. Depois da aprovação, só OPs novas passam a ter talões.';
