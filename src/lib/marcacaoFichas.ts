/**
 * Folha de marcação por ficha (papel). Uma linha por corrugado, com a grade
 * daquela ficha, para a operadora riscar à mão. Não lança produção.
 *
 * A divisão é a mesma da etiqueta do talão (`corrugadosDoTalao`): ficha de
 * 12/15/18, última menor quando sobra par. Só leitura.
 */
import { isCorteDeTiras } from '@/lib/corteTiras';
import { opPassaPeloSetor } from '@/lib/gestaoLancamento';
import { corrugadoDaOp, corrugadosDoTalao } from '@/lib/talaoCorrugados';
import {
  FLUXO_SETORES,
  canonicalStage,
  gradeTotal,
  nomeSetorCanonico,
  sortSizes,
  type Grade,
  type Talao,
  type TalaoOp,
} from '@/lib/taloes';

export interface LinhaFicha {
  /** 1..N neste papel (a OP inteira, ou só os talões escolhidos). */
  n: number;
  talaoN: number;
  /** Posição desta ficha dentro do talão (1..noTalaoTotal). */
  noTalao: number;
  noTalaoTotal: number;
  grade: Grade;
  pares: number;
  sobra: boolean;
}

/** Um talão dentro do documento: cabeçalho próprio e as fichas dele. */
export interface BlocoTalao {
  op: TalaoOp;
  talaoN: number;
  linhas: LinhaFicha[];
  pares: number;
  /** O bloco não coube inteiro e esta parte continua o mesmo talão. */
  continuacao: boolean;
}

/**
 * Um documento só, como a ficha de operador antiga: várias OPs, cores e
 * referências juntas. A ordem é a da ficha de corte da semana — por
 * referência, depois cor e OP. Os blocos (um por talão) ficam dentro.
 */
export interface DocMarcacao {
  setor: string;
  blocos: BlocoTalao[];
  sizes: string[];
  totais: Grade;
  pares: number;
  fichas: number;
  ops: number;
  refs: string[];
}

export interface PaginaMarcacao {
  blocos: BlocoTalao[];
  visto: boolean;
}

/** 1 ficha = 1 unidade. O cabeçalho do bloco custa isto, fora as fichas. */
const CUSTO_BLOCO = 3;
/** Folha cheia, sem o visto. */
export const UNIDADES_FOLHA = 26;
/** A última folha reserva o nome, a data, a assinatura e o visto. */
export const UNIDADES_FOLHA_COM_VISTO = 18;

function gradeLimpa(grade: Grade | null | undefined): Grade {
  const out: Grade = {};
  for (const [k, v] of Object.entries(grade ?? {})) {
    if (k.startsWith('_')) continue;
    const n = Math.trunc(Number(v));
    if (n > 0) out[k] = n;
  }
  return out;
}

/** Quantas fichas o papel teria, sem filtrar setor. */
export function contarFichas(itens: Array<{ op: TalaoOp; talao: Talao }>): number {
  return itens.reduce((s, it) => s + linhasDosTaloes(it.op, [it.talao]).length, 0);
}

export function linhasDosTaloes(op: TalaoOp, taloes: Talao[]): LinhaFicha[] {
  const corrugado = corrugadoDaOp(op);
  const linhas: LinhaFicha[] = [];
  const ordenados = taloes
    .filter((t) => t.status !== 'cancelled')
    .slice()
    .sort((a, b) => a.n - b.n);
  for (const talao of ordenados) {
    const partes = corrugadosDoTalao(gradeLimpa(talao.grade), corrugado);
    for (const p of partes) {
      linhas.push({
        n: linhas.length + 1,
        talaoN: talao.n,
        noTalao: p.n,
        noTalaoTotal: p.total,
        grade: { ...p.grade },
        pares: p.pares,
        sobra: p.sobra,
      });
    }
  }
  return linhas;
}

export function totaisDasLinhas(linhas: LinhaFicha[]): Grade {
  const out: Grade = {};
  for (const linha of linhas) {
    for (const [k, v] of Object.entries(linha.grade)) out[k] = (out[k] ?? 0) + v;
  }
  return out;
}

function ordemDaFichaAntiga(a: TalaoOp, b: TalaoOp): number {
  const ref = (a.ref ?? '').localeCompare(b.ref ?? '', 'pt-BR');
  if (ref) return ref;
  const cor = (a.color ?? '').localeCompare(b.color ?? '', 'pt-BR');
  if (cor) return cor;
  return a.op.localeCompare(b.op, 'pt-BR');
}

function fatiarBloco(bloco: BlocoTalao, maxLinhas: number): BlocoTalao[] {
  if (bloco.linhas.length <= maxLinhas) return [bloco];
  const out: BlocoTalao[] = [];
  for (let i = 0; i < bloco.linhas.length; i += maxLinhas) {
    const linhas = bloco.linhas.slice(i, i + maxLinhas);
    out.push({
      ...bloco,
      linhas,
      pares: linhas.reduce((s, l) => s + l.pares, 0),
      continuacao: i > 0 || bloco.continuacao,
    });
  }
  return out;
}

function custoBloco(bloco: BlocoTalao): number {
  return CUSTO_BLOCO + bloco.linhas.length;
}

/**
 * Um documento com todas as OPs que passam pelo setor.
 * Talão cancelado não entra. Dentro, um bloco por talão.
 */
export function documentoMarcacao(
  itens: Array<{ op: TalaoOp; talao: Talao }>,
  setor: string,
): DocMarcacao | null {
  const porOp = new Map<string, { op: TalaoOp; taloes: Talao[] }>();
  for (const item of itens) {
    if (!opPassaPeloSetor(item.op, setor)) continue;
    const atual = porOp.get(item.op.order_id);
    if (atual) {
      if (!atual.taloes.some((t) => t.id === item.talao.id)) atual.taloes.push(item.talao);
    } else {
      porOp.set(item.op.order_id, { op: item.op, taloes: [item.talao] });
    }
  }
  const grupos = [...porOp.values()].sort((a, b) => ordemDaFichaAntiga(a.op, b.op));
  const blocos: BlocoTalao[] = [];
  for (const { op, taloes } of grupos) {
    const ordenados = taloes.filter((t) => t.status !== 'cancelled').slice().sort((a, b) => a.n - b.n);
    for (const talao of ordenados) {
      const linhas = linhasDosTaloes(op, [talao]);
      if (!linhas.length) continue;
      blocos.push({
        op,
        talaoN: talao.n,
        linhas,
        pares: linhas.reduce((s, l) => s + l.pares, 0),
        continuacao: false,
      });
    }
  }
  if (!blocos.length) return null;
  const linhas = blocos.flatMap((b) => b.linhas);
  const totais = totaisDasLinhas(linhas);
  const refs: string[] = [];
  for (const b of blocos) {
    const ref = (b.op.ref ?? '—').trim() || '—';
    if (!refs.includes(ref)) refs.push(ref);
  }
  return {
    setor: nomeSetorCanonico(setor),
    blocos,
    sizes: sortSizes(Object.keys(totais)),
    totais,
    pares: gradeTotal(totais),
    fichas: linhas.length,
    ops: new Set(blocos.map((b) => b.op.order_id)).size,
    refs,
  };
}

/** Setores que aparecem no roteiro das OPs, na ordem do fluxo. */
export function setoresDaSelecao(ops: TalaoOp[]): string[] {
  const nomes = new Map<string, string>();
  for (const op of ops) {
    for (const st of op.stages) {
      const nome = nomeSetorCanonico(st.name);
      if (!nome) continue;
      nomes.set(canonicalStage(nome), nome);
    }
  }
  const ordem = FLUXO_SETORES.map((s) => canonicalStage(s));
  return [...nomes.values()].sort((a, b) => {
    const ia = ordem.indexOf(canonicalStage(a));
    const ib = ordem.indexOf(canonicalStage(b));
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b, 'pt-BR');
  });
}

/** Corte de Tiras quando a seleção passa por ele; senão o primeiro do fluxo. */
export function setorPreferido(setores: string[], pedido: string | null | undefined): string | null {
  if (pedido) {
    const pedidoCanon = canonicalStage(pedido);
    const achado = setores.find((s) => canonicalStage(s) === pedidoCanon);
    if (achado) return achado;
  }
  return setores.find((s) => isCorteDeTiras(s)) ?? setores[0] ?? null;
}

/**
 * A última folha é a única com o visto. Um bloco que cabe numa folha vazia
 * não é partido; bloco maior que a folha parte e repete o cabeçalho.
 */
export function paginarBlocos(blocos: BlocoTalao[]): PaginaMarcacao[] {
  if (!blocos.length) return [];
  const maxLinhas = Math.max(1, UNIDADES_FOLHA - CUSTO_BLOCO);
  const partes = blocos.flatMap((b) => fatiarBloco(b, maxLinhas));
  const pages: BlocoTalao[][] = [];
  let atual: BlocoTalao[] = [];
  let usado = 0;
  const fechar = () => {
    if (atual.length) pages.push(atual);
    atual = [];
    usado = 0;
  };
  for (const parte of partes) {
    const c = custoBloco(parte);
    if (atual.length && usado + c > UNIDADES_FOLHA) fechar();
    atual.push(parte);
    usado += c;
  }
  fechar();
  const ultimo = pages[pages.length - 1] ?? [];
  const custoUltimo = ultimo.reduce((s, b) => s + custoBloco(b), 0);
  if (custoUltimo > UNIDADES_FOLHA_COM_VISTO && ultimo.length > 1) {
    const tirado = ultimo.pop()!;
    pages.push([tirado]);
  }
  return pages.map((p, i) => ({ blocos: p, visto: i === pages.length - 1 }));
}
