/**
 * Instantâneo das 7 OPs abertas em 29/11/2026 (America/Sao_Paulo), só para a
 * prévia (`?previa=1`). Nada é gravado. Os dados batem com as 7 OPs já no sistema (backfill). Nada é gravado daqui.
 */
import {
  canonicalStage, doneFor, resolveTalaoPhoto, simularTaloes, validarLancamento,
  type Grade, type Talao, type TalaoOp,
} from '@/lib/taloes';
import type { ItemOsTalao, OsTaloes } from '@/lib/taloesOs';
import { facasDoSetor } from '@/lib/modoCorte';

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

/** Prévia: fecha o talão como "já lançado antes dos talões" (sobe o feito do talão, o setor não muda). */
export function fecharLancamentoLocal(ops: TalaoOp[], lotId: string, stage: string, sizes: Grade): TalaoOp[] {
  return ops.map((op) => {
    const lot = op.lots.find((l) => l.id === lotId);
    if (!lot) return op;
    const key = canonicalStage(stage);
    const done = { ...doneFor(lot, stage) };
    for (const [k, raw] of Object.entries(sizes)) {
      const n = Math.trunc(Number(raw) || 0);
      if (n > 0) done[k] = (done[k] ?? 0) + n;
    }
    const doneMap = { ...lot.done };
    const existing = Object.keys(doneMap).find((k) => canonicalStage(k) === key) ?? stage;
    doneMap[existing] = done;
    return { ...op, lots: op.lots.map((l) => (l.id === lotId ? { ...l, done: doneMap } : l)) };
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


/** Fotos reais da ficha técnica em 29/11/2026. Nenhuma cor aberta tem foto específica. */
const FOTOS_REF: Record<string, string> = {
  SP143: 'https://ssvxfoybzmjlypnipqzn.supabase.co/storage/v1/object/public/reference-images/1791732464731-rm6lh2n0pvn.png',
  INL01: 'https://cknbzfqvqwqdhajspazn.supabase.co/storage/v1/object/public/reference-images/1795093736749-ugqg4ih6cs.png',
  I90: 'https://ssvxfoybzmjlypnipqzn.supabase.co/storage/v1/object/public/reference-images/1788114070046-21zxqft2nxp.JPG',
  I701: 'https://ssvxfoybzmjlypnipqzn.supabase.co/storage/v1/object/public/reference-images/1788111302400-oy0zglswnn.png',
};

/** Roteiro das OPs em 30/11/2026 (Corte de Tiras marcado nas 5 refs em produção). */
const ROTEIRO_SIMPLES = [
  'Palmilha · Fibra', 'Palmilha · Forração', 'Corte de Tiras', 'Acabamento Palmilha',
  'Aviamento', 'Silk', 'Colagem', 'Montagem', 'Solagem', 'Acabamento', 'Expedição',
];
const ROTEIRO_COM_CABEDAL = [
  'Palmilha · Fibra', 'Palmilha · Forração', 'Corte de Tiras',
  'Acabamento Palmilha', 'Costura Cabedal',
  'Aviamento', 'Silk', 'Colagem', 'Montagem', 'Solagem', 'Acabamento', 'Expedição',
];
const FACAS_PADRAO_PREVIA = [{ label: 'P', upTo: '35' }, { label: 'M', upTo: '37' }, { label: 'G', upTo: null }];
const TIRAS_SP143 = [
  { label: 'FRENTE', group_name: 'TIRA OVERLOCK 5MM', consumption: 30, consumption_per_size: { '34': 30, '35': 30, '36': 30, '37': 30, '38': 30, '39': 30, '40': 30 } },
];

function stagesFor(qty: number, roteiro: readonly string[] = ROTEIRO_SIMPLES) {
  return roteiro.map((name, i) => ({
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
    stages: stagesFor(s.quantity, s.ref === 'SP143' ? ROTEIRO_COM_CABEDAL : ROTEIRO_SIMPLES),
    photo: resolveTalaoPhoto({ sheetImageUrl: FOTOS_REF[s.ref] ?? null }),
    tirasCorte: s.ref === 'SP143' ? TIRAS_SP143 : null,
    facasCabedal: facasDoSetor('Corte Cabedal', Object.keys(s.grade ?? {}), { cabedal: null }, FACAS_PADRAO_PREVIA),
    // Tiras sem cadastro nesta prévia (não inventamos P/G) — o talão mostra por número.
    facasTiras: null,
  }));
}

export const PREVIA_AVISO =
  'PRÉVIA · simulação com dados reais das 7 OPs · nada é gravado.';


const COMPLEXO = new Set(['OP-2026-06202', 'OP-2026-06203']);

function itemFrom(op: TalaoOp, t: Talao, status: ItemOsTalao['status'], enviadoEm: string | null, retornadoEm: string | null): ItemOsTalao {
  return {
    lotId: t.id, op: op.op, pv: op.pv, pedido_cliente: op.pedido_cliente, client: op.client,
    ref: op.ref, color: op.color, n: t.n, quantity: t.quantity, grade: t.grade,
    status, enviadoEm, retornadoEm,
  };
}

function mark(t: Talao, patch: Partial<Talao>): Talao {
  return { ...t, ...patch };
}

/**
 * Prévia com OS de remessa (não são os LOTE-0000x existentes) e casamento
 * na Montagem. Números de OS seguem o padrão oficial (próximos após OS-00393),
 * só na simulação — nada é gravado.
 */
export function previaCompleta(): { ops: TalaoOp[]; osList: OsTaloes[] } {
  const ops = opsPrevia().map((op) => {
    const lots = op.lots.map((t) => {
      const complexo = COMPLEXO.has(op.op);
      if (op.op === 'OP-2026-06203') {
        if (t.n <= 2) return mark(t, { palmilhaPronto: true, soladoPronto: true, cabedal: { modo: 'prestador', status: 'pronto', prestador: 'PATRÍCIA', os: 'OS-00394' } });
        if (t.n <= 5) return mark(t, { palmilhaPronto: true, soladoPronto: true, cabedal: { modo: 'prestador', status: 'na_rua', prestador: 'PATRÍCIA', os: 'OS-00394' } });
        if (t.n === 6) return mark(t, { palmilhaPronto: true, soladoPronto: true, cabedal: { modo: 'prestador', status: 'aguardando', prestador: null, os: null } });
        if (t.n === 7) return mark(t, { palmilhaPronto: true, soladoPronto: false, cabedal: { modo: 'prestador', status: 'aguardando' } });
        return mark(t, { palmilhaPronto: false, soladoPronto: true, cabedal: { modo: 'prestador', status: 'aguardando' } });
      }
      if (op.op === 'OP-2026-06202') {
        if (t.n <= 4) return mark(t, { palmilhaPronto: true, soladoPronto: true, cabedal: { modo: 'prestador', status: 'na_rua', prestador: 'MARCO', os: 'OS-00395' } });
        if (t.n <= 6) return mark(t, { palmilhaPronto: true, soladoPronto: true, cabedal: { modo: 'prestador', status: 'aguardando' } });
        return mark(t, { palmilhaPronto: false, soladoPronto: false, cabedal: { modo: 'prestador', status: 'aguardando' } });
      }
      if (op.op === 'OP-2026-06226') {
        if (t.n <= 4) return mark(t, { palmilhaPronto: true, soladoPronto: true, cabedal: { modo: 'prestador', status: 'na_rua', prestador: 'Claudio', os: 'OS-00396' } });
        return mark(t, { palmilhaPronto: true, soladoPronto: false, cabedal: { modo: 'prestador', status: 'aguardando' } });
      }
      if (op.op === 'OP-2026-06227' || op.op === 'OP-2026-06228') {
        return mark(t, { palmilhaPronto: t.n === 1, soladoPronto: t.n === 1, cabedal: { modo: 'prestador', status: 'aguardando' } });
      }
      // simples: cabedal interno
      if (t.n === 1) return mark(t, { palmilhaPronto: true, soladoPronto: true, cabedal: { modo: 'interno', status: 'pronto' } });
      if (t.n === 2) return mark(t, { palmilhaPronto: true, soladoPronto: true, cabedal: { modo: 'interno', status: 'aguardando' } });
      return mark(t, { palmilhaPronto: t.n <= 3, soladoPronto: false, cabedal: { modo: 'interno', status: 'aguardando' } });
    });
    return { ...op, lots };
  });

  const by = (opNo: string) => ops.find((o) => o.op === opNo)!;
  const o203 = by('OP-2026-06203');
  const o202 = by('OP-2026-06202');
  const o226 = by('OP-2026-06226');

  const osList: OsTaloes[] = [
    {
      id: 'previa-os-00394', os: 'OS-00394', prestador: 'PATRÍCIA', status: 'parcial',
      enviadaEm: '2026-11-27', prazoVolta: '2026-12-04',
      itens: o203.lots.filter((t) => t.n <= 5).map((t) =>
        itemFrom(o203, t, t.n <= 2 ? 'retornado' : 'enviado', '2026-11-27', t.n <= 2 ? '2026-11-29' : null)),
    },
    {
      id: 'previa-os-00395', os: 'OS-00395', prestador: 'MARCO', status: 'enviada',
      enviadaEm: '2026-11-28', prazoVolta: '2026-12-05',
      itens: o202.lots.filter((t) => t.n <= 4).map((t) => itemFrom(o202, t, 'enviado', '2026-11-28', null)),
    },
    {
      id: 'previa-os-00396', os: 'OS-00396', prestador: 'Claudio', status: 'enviada',
      enviadaEm: '2026-11-26', prazoVolta: '2026-12-03',
      itens: o226.lots.filter((t) => t.n <= 4).map((t) => itemFrom(o226, t, 'enviado', '2026-11-26', null)),
    },
  ];
  return { ops, osList };
}

export function aplicarRetornoLocal(osList: OsTaloes[], ops: TalaoOp[], lotId: string): { osList: OsTaloes[]; ops: TalaoOp[] } {
  const osList2 = osList.map((os) => {
    const itens = os.itens.map((i) => i.lotId === lotId && i.status === 'enviado'
      ? { ...i, status: 'retornado' as const, retornadoEm: '2026-11-29' }
      : i);
    const totEnviados = itens.filter((i) => i.status !== 'a_enviar');
    const voltaram = itens.filter((i) => i.status === 'retornado');
    const status: OsTaloes['status'] = voltaram.length === 0
      ? (totEnviados.length ? 'enviada' : 'aberta')
      : (voltaram.length === totEnviados.length ? 'retornada' : 'parcial');
    return { ...os, itens, status };
  });
  const ops2 = ops.map((op) => ({
    ...op,
    lots: op.lots.map((t) => t.id === lotId && t.cabedal
      ? { ...t, cabedal: { ...t.cabedal, status: 'pronto' as const } }
      : t),
  }));
  return { osList: osList2, ops: ops2 };
}

export const PREVIA_AVISO_OS =
  'PRÉVIA · cada remessa é uma OS (OS-00394 em diante, só simulação). Lotes de envio já existentes (LOTE-00004 etc.) não são alterados. Nada é gravado.';

export function aplicarEnvioLocal(osList: OsTaloes[], ops: TalaoOp[], prestador: string, lotIds: string[]): { osList: OsTaloes[]; ops: TalaoOp[] } {
  const ids = new Set(lotIds);
  const itens: ItemOsTalao[] = [];
  const ops2 = ops.map((op) => ({
    ...op,
    lots: op.lots.map((t) => {
      if (!ids.has(t.id)) return t;
      itens.push(itemFrom(op, t, "enviado", "2026-11-29", null));
      return { ...t, cabedal: { modo: "prestador" as const, status: "na_rua" as const, prestador, os: "OS-NOVA" } };
    }),
  }));
  const n = 394 + osList.length;
  const os: OsTaloes = {
    id: `previa-os-${n}`,
    os: `OS-${String(n).padStart(5, "0")}`,
    prestador,
    status: "enviada",
    enviadaEm: "2026-11-29",
    prazoVolta: null,
    itens,
  };
  const ops3 = ops2.map((op) => ({
    ...op,
    lots: op.lots.map((t) => t.cabedal?.os === "OS-NOVA" ? { ...t, cabedal: { ...t.cabedal, os: os.os } } : t),
  }));
  return { osList: [os, ...osList], ops: ops3 };
}
