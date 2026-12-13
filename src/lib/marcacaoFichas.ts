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

/** Linhas de uma folha cheia (cabeçalho + totais, sem o visto). */
export const LINHAS_FOLHA = 28;
/** A última folha reserva espaço para nome, data, assinatura e visto. */
export const LINHAS_FOLHA_COM_VISTO = 22;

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

export interface DocMarcacao {
  op: TalaoOp;
  setor: string;
  linhas: LinhaFicha[];
  sizes: string[];
  totais: Grade;
  pares: number;
  corrugado: number;
  /** true quando o papel não leva todos os talões da OP. */
  parcial: boolean;
  /** Rótulos das tiras, só no Corte de Tiras e quando a OP já traz as partes. */
  tiras: string | null;
}

export interface PaginaMarcacao {
  linhas: LinhaFicha[];
  visto: boolean;
}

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

function rotuloTiras(op: TalaoOp, setor: string): string | null {
  if (!isCorteDeTiras(setor)) return null;
  const labels = (op.tirasCorte ?? []).map((p) => (p.label ?? '').trim()).filter(Boolean);
  if (!labels.length) return null;
  return [...new Set(labels)].join(' · ');
}

/**
 * Um documento por OP que passa pelo setor. A ordem é a da seleção.
 * Talão cancelado não entra. OP que não passa pelo setor não entra.
 */
export function documentosMarcacao(
  itens: Array<{ op: TalaoOp; talao: Talao }>,
  setor: string,
): DocMarcacao[] {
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
  const docs: DocMarcacao[] = [];
  for (const { op, taloes } of porOp.values()) {
    const linhas = linhasDosTaloes(op, taloes);
    if (!linhas.length) continue;
    const totais = totaisDasLinhas(linhas);
    const vivos = op.lots.filter((t) => t.status !== 'cancelled');
    docs.push({
      op,
      setor: nomeSetorCanonico(setor),
      linhas,
      sizes: sortSizes(Object.keys(totais)),
      totais,
      pares: gradeTotal(totais),
      corrugado: corrugadoDaOp(op),
      parcial: taloes.filter((t) => t.status !== 'cancelled').length < vivos.length,
      tiras: rotuloTiras(op, setor),
    });
  }
  return docs;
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
 * A última folha é a única com o bloco de visto, e nunca estoura a altura.
 * Folha cheia sem visto quando ainda sobra ficha.
 */
export function paginarMarcacao(linhas: LinhaFicha[]): PaginaMarcacao[] {
  if (!linhas.length) return [];
  const pages: PaginaMarcacao[] = [];
  let i = 0;
  while (i < linhas.length) {
    const restam = linhas.length - i;
    if (restam <= LINHAS_FOLHA_COM_VISTO) {
      pages.push({ linhas: linhas.slice(i), visto: true });
      break;
    }
    const n = Math.min(LINHAS_FOLHA, restam - 1);
    pages.push({ linhas: linhas.slice(i, i + n), visto: false });
    i += n;
  }
  return pages;
}
