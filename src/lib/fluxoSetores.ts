import { matchesAllTerms } from '@/lib/search';
import { canonicalStage, doneFor, nomeSetorCanonico, type Grade, type TalaoOp } from '@/lib/taloes';
import { gradeFicha } from '@/lib/gestaoLancamento';
import { progressoOp, progressoTalao, type Progresso } from '@/lib/gestaoProgresso';
import type { OrderPointing } from '@/hooks/useOrderPointings';

/**
 * Fluxo entre setores (Gestão › Fluxo): o passo a passo de uma OP (ou de um talão), setor a setor.
 * Não existe fonte nova: o "feito" por setor e por número vem do painel de talões (talão.done) e
 * quem/quando vem do ledger production_pointings (useOrderPointings). O que um setor "enviou" ao
 * seguinte é o que ele apontou como feito; o saldo do setor seguinte é o que chegou menos o que ele fez.
 */

export interface LancamentoFluxo {
  id: string;
  quando: string;
  quem: string | null;
  pares: number;
  porNumero: Grade | null;
  nota: string | null;
  estorno: boolean;
  talaoN: number | null;
}

export type EstadoPasso = 'concluido' | 'andamento' | 'aguardando';

export interface PassoFluxo {
  setor: string;
  ordem: number;
  estado: EstadoPasso;
  fichas: Progresso;
  pares: Progresso;
  /** Feito por número neste setor (soma dos talões do recorte). */
  porNumero: Grade;
  /** Pares que o setor anterior liberou para este (null no primeiro). */
  recebido: number | null;
  /** Do que chegou, quanto ainda não foi feito aqui (null no primeiro). */
  saldo: number | null;
  setorAnterior: string | null;
  lancamentos: LancamentoFluxo[];
  /** Feito vem da etapa da OP (setor aponta só o total, sem detalhe por talão). */
  feitoDaEtapa: boolean;
}

/** OPs que já têm algum movimento ou ainda estão abertas, mais atrasadas primeiro. */
export function opsParaFluxo(ops: TalaoOp[], busca: string): TalaoOp[] {
  const lista = busca.trim()
    ? ops.filter((o) => matchesAllTerms(
      [o.op, o.pv, o.ref ?? '', o.color ?? '', o.client ?? '', o.pedido_cliente ?? ''],
      busca,
    ))
    : ops;
  return lista.slice().sort((a, b) => {
    const pa = a.deadline ?? '9999-12-31';
    const pb = b.deadline ?? '9999-12-31';
    return pa === pb ? a.op.localeCompare(b.op) : pa < pb ? -1 : 1;
  });
}

/** Setor em que a OP está agora: primeiro setor com falta, na ordem do roteiro. */
export function setorAtualDaOp(op: TalaoOp): string | null {
  for (const s of passosOrdenados(op)) {
    const p = progressoOp(op, s).pares;
    if (p.falta > 0) return s;
  }
  return null;
}

function passosOrdenados(op: TalaoOp): string[] {
  const vistos = new Set<string>();
  const out: string[] = [];
  for (const st of op.stages.slice().sort((a, b) => a.order - b.order)) {
    const nome = nomeSetorCanonico(st.name);
    const key = canonicalStage(nome);
    if (vistos.has(key)) continue;
    vistos.add(key);
    out.push(nome);
  }
  return out;
}

function somar(g: Grade): number {
  return Object.values(g).reduce((s, v) => s + (v > 0 ? v : 0), 0);
}

/**
 * Passo a passo da OP. `talaoId` restringe ao talão escolhido (progresso, números e lançamentos).
 */
export function montarFluxo(op: TalaoOp, pointings: OrderPointing[], talaoId: string | null): PassoFluxo[] {
  const lots = op.lots.filter((l) => l.status !== 'cancelled' && (!talaoId || l.id === talaoId));
  const numeroDoTalao = new Map(op.lots.map((l) => [l.id, l.n]));
  const setores = passosOrdenados(op);
  const passos: PassoFluxo[] = [];
  let anterior: { setor: string; feito: number } | null = null;
  const indiceAtual = setores.findIndex((s) => lots.some((l) => progressoTalao(op, l, s).pares.falta > 0));
  for (const [i, setor] of setores.entries()) {
    const prog = lots.reduce(
      (acc, l) => {
        const p = progressoTalao(op, l, setor);
        return {
          fichas: { total: acc.fichas.total + p.fichas.total, feito: acc.fichas.feito + p.fichas.feito, falta: acc.fichas.falta + p.fichas.falta },
          pares: { total: acc.pares.total + p.pares.total, feito: acc.pares.feito + p.pares.feito, falta: acc.pares.falta + p.pares.falta },
        };
      },
      { fichas: { total: 0, feito: 0, falta: 0 }, pares: { total: 0, feito: 0, falta: 0 } },
    );
    const porNumero: Grade = {};
    for (const l of lots) for (const [k, v] of Object.entries(doneFor(l, setor))) if (v > 0) porNumero[k] = (porNumero[k] ?? 0) + v;
    // OP inteira: o setor pode ter apontado só o total (sem talão) — a etapa da OP é a verdade.
    let feitoDaEtapa = false;
    if (!talaoId) {
      const st = op.stages.find((x) => canonicalStage(x.name) === canonicalStage(setor));
      const doEtapa = st ? Math.min(Math.max(0, st.processed), prog.pares.total) : 0;
      if (doEtapa > prog.pares.feito) {
        feitoDaEtapa = true;
        const ppf = Object.values(gradeFicha(op)).reduce((a, b) => a + b, 0);
        prog.pares = { total: prog.pares.total, feito: doEtapa, falta: prog.pares.total - doEtapa };
        if (ppf > 0) {
          const f = Math.min(prog.fichas.total, Math.max(prog.fichas.feito, Math.floor(doEtapa / ppf)));
          prog.fichas = { total: prog.fichas.total, feito: f, falta: prog.fichas.total - f };
        }
      }
    }
    const key = canonicalStage(setor);
    const lancs: LancamentoFluxo[] = pointings
      .filter((p) => canonicalStage(nomeSetorCanonico(p.stage_name)) === key)
      .filter((p) => !talaoId || p.order_lot_id === talaoId)
      .map((p) => ({
        id: p.id,
        quando: p.created_at,
        quem: p.author_name,
        pares: p.quantity,
        porNumero: (p.lot_size_breakdown ?? p.size_breakdown) as Grade | null,
        nota: p.note,
        estorno: p.quantity < 0,
        talaoN: p.order_lot_id ? numeroDoTalao.get(p.order_lot_id) ?? null : null,
      }))
      .sort((a, b) => (a.quando < b.quando ? 1 : -1));
    const recebido = anterior ? anterior.feito : null;
    const feito = prog.pares.feito;
    const estado: EstadoPasso = prog.pares.total > 0 && prog.pares.falta === 0
      ? 'concluido'
      : feito > 0 || i === indiceAtual ? 'andamento' : 'aguardando';
    passos.push({
      setor,
      ordem: i + 1,
      estado,
      fichas: prog.fichas,
      pares: prog.pares,
      porNumero,
      recebido,
      saldo: recebido === null ? null : Math.max(0, recebido - feito),
      setorAnterior: anterior?.setor ?? null,
      lancamentos: lancs,
      feitoDaEtapa,
    });
    anterior = { setor, feito };
  }
  return passos;
}

export { somar as somarGrade };
