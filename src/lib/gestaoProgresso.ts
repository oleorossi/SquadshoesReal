import { canonicalStage, doneFor, sortSizes, type Grade, type TalaoOp } from '@/lib/taloes';
import { chaveLancamento, gradeFicha, opPassaPeloSetor } from '@/lib/gestaoLancamento';

/**
 * Feito × falta do lançamento por FICHAS (Gestão › Lançar produção).
 * Regra do Leonardo: sempre mostrar "feito/falta" com o total visível — ex.: OP de 80 fichas,
 * setor fez 20 → "20/60" (de 80). Mesma conta do lançamento: 1 ficha = grade da OP ÷ MDC,
 * e o que falta é o mesmo `fichasRestantesItem` que o botão "Conferir fichas" usa (nunca divergem).
 * Só lê o que o painel de talões já traz (done por setor e por número) — não há fonte paralela.
 */

export interface Progresso {
  /** Total da unidade (fichas ou pares). */
  total: number;
  feito: number;
  falta: number;
}

export interface ProgressoFichasPares {
  fichas: Progresso;
  pares: Progresso;
}

/** Uma célula da grade do pedido: quanto tem, quanto já foi e quanto falta neste número. */
export interface CelulaGrade {
  numero: string;
  total: number;
  feito: number;
  falta: number;
}

function somar(g: Grade): number {
  return Object.values(g).reduce((s, v) => s + (v > 0 ? v : 0), 0);
}

const vazio = (): ProgressoFichasPares => ({
  fichas: { total: 0, feito: 0, falta: 0 },
  pares: { total: 0, feito: 0, falta: 0 },
});

function somarProgresso(a: ProgressoFichasPares, b: ProgressoFichasPares): ProgressoFichasPares {
  return {
    fichas: { total: a.fichas.total + b.fichas.total, feito: a.fichas.feito + b.fichas.feito, falta: a.fichas.falta + b.fichas.falta },
    pares: { total: a.pares.total + b.pares.total, feito: a.pares.feito + b.pares.feito, falta: a.pares.falta + b.pares.falta },
  };
}

/** Progresso de UM talão da OP no setor. */
export function progressoTalao(op: TalaoOp, talao: TalaoOp['lots'][number], setor: string): ProgressoFichasPares {
  const out = vazio();
  const grade = talao.grade ?? {};
  const done = doneFor(talao, setor);
  const total = somar(grade);
  let feito = 0;
  for (const [k, v] of Object.entries(grade)) feito += Math.min(Math.max(0, Number(v) || 0), Math.max(0, done[k] ?? 0));
  out.pares = { total, feito, falta: Math.max(0, total - feito) };

  const f = gradeFicha(op);
  const keys = Object.keys(f);
  if (keys.length) {
    const fichasTotal = Math.min(...keys.map((k) => Math.floor((grade[k] ?? 0) / f[k])));
    const fichasFalta = Math.min(
      fichasTotal,
      Math.min(...keys.map((k) => Math.floor(Math.max(0, (grade[k] ?? 0) - (done[k] ?? 0)) / f[k]))),
    );
    out.fichas = { total: fichasTotal, feito: Math.max(0, fichasTotal - fichasFalta), falta: fichasFalta };
  }
  return out;
}

/** Progresso de uma OP no setor (soma dos talões ativos). */
export function progressoOp(op: TalaoOp, setor: string): ProgressoFichasPares {
  if (!opPassaPeloSetor(op, setor)) return vazio();
  return op.lots
    .filter((l) => l.status !== 'cancelled')
    .reduce((acc, l) => somarProgresso(acc, progressoTalao(op, l, setor)), vazio());
}

/** Identidade só de ref+cor. O cartão de lançamento usa `chaveLancamento` (inclui o pedido). */
export function chaveRefCor(op: Pick<TalaoOp, 'ref' | 'color'>): string {
  const ref = (op.ref ?? '—').trim() || '—';
  const color = (op.color ?? '—').trim().toUpperCase() || '—';
  return `${ref}|${color}`;
}

function doCartao(op: TalaoOp, key: string): boolean {
  return chaveLancamento(op) === key;
}

/** Progresso de um cartão (ref+cor+pedido) no setor. Inclui talões já concluídos. */
export function progressoRefCor(ops: TalaoOp[], setor: string, key: string): ProgressoFichasPares {
  return ops
    .filter((o) => doCartao(o, key))
    .reduce((acc, o) => somarProgresso(acc, progressoOp(o, setor)), vazio());
}

/** Progresso do setor inteiro (todas as OPs). */
export function progressoSetor(ops: TalaoOp[], setor: string): ProgressoFichasPares {
  return ops.reduce((acc, o) => somarProgresso(acc, progressoOp(o, setor)), vazio());
}

/** Grade (tamanho × total/feito/falta) de um cartão ref+cor+pedido no setor. */
export function gradeRefCor(ops: TalaoOp[], setor: string, key: string): CelulaGrade[] {
  const tot: Grade = {};
  const fei: Grade = {};
  for (const op of ops) {
    if (!doCartao(op, key) || !opPassaPeloSetor(op, setor)) continue;
    for (const talao of op.lots) {
      if (talao.status === 'cancelled') continue;
      const done = doneFor(talao, setor);
      for (const [k, raw] of Object.entries(talao.grade ?? {})) {
        if (k.startsWith('_')) continue;
        const v = Math.max(0, Number(raw) || 0);
        tot[k] = (tot[k] ?? 0) + v;
        fei[k] = (fei[k] ?? 0) + Math.min(v, Math.max(0, done[k] ?? 0));
      }
    }
  }
  return sortSizes(Object.keys(tot)).map((numero) => ({
    numero,
    total: tot[numero],
    feito: fei[numero] ?? 0,
    falta: Math.max(0, tot[numero] - (fei[numero] ?? 0)),
  }));
}

/**
 * Pares que a etapa da OP já tem como feitos mas que NÃO aparecem por número nos talões
 * (o setor apontou só o total — ex.: Aviamento, Silk, Montagem). A grade por número é derivada do
 * talão e nunca inventa número: esse resto é só avisado ("sem detalhe por número").
 */
export function feitoSemNumero(ops: TalaoOp[], setor: string, key: string): number {
  let resto = 0;
  for (const op of ops) {
    if (!doCartao(op, key) || !opPassaPeloSetor(op, setor)) continue;
    const st = op.stages.find((x) => canonicalStage(x.name) === canonicalStage(setor));
    if (!st) continue;
    const p = progressoOp(op, setor).pares;
    const daEtapa = Math.min(Math.max(0, st.processed), p.total);
    if (daEtapa > p.feito) resto += daEtapa - p.feito;
  }
  return resto;
}

/** Grade de UMA OP no setor (para o Fluxo). */
export function gradeOpNoSetor(op: TalaoOp, setor: string): CelulaGrade[] {
  return gradeRefCor([op], setor, chaveLancamento(op));
}

/** "20/60" — feito/falta. */
export type UnidadeQtd = 'fichas' | 'pares';

/** "1 ficha", "20 fichas", "1 par", "60 pares": nenhuma quantidade sem unidade. */
export function comUnidade(n: number, un: UnidadeQtd = 'fichas'): string {
  const singular = un === 'fichas' ? 'ficha' : 'par';
  return `${n.toLocaleString('pt-BR')} ${n === 1 ? singular : un}`;
}

/** "feito 20 fichas · falta 29 fichas" (sempre com a unidade por extenso). */
export function textoFeitoFalta(p: Progresso, un: UnidadeQtd = 'fichas'): string {
  return `feito ${comUnidade(p.feito, un)} · falta ${comUnidade(p.falta, un)}`;
}

export function setorCanonicoIgual(a: string, b: string): boolean {
  return canonicalStage(a) === canonicalStage(b);
}

/** Grade individual da ficha (pares de cada número em 1 ficha: 12, 15, 18…). */
export interface GradeDaFicha {
  grade: Grade;
  pares: number;
  /** false quando as OPs deste pedido e ref/cor têm fichas com grades diferentes (mostra a da primeira OP). */
  uniforme: boolean;
}

export function gradeDaFichaRefCor(ops: TalaoOp[], key: string): GradeDaFicha | null {
  const doGrupo = ops.filter((o) => doCartao(o, key));
  const grades = doGrupo.map((o) => gradeFicha(o)).filter((g) => Object.keys(g).length > 0);
  if (!grades.length) return null;
  const assinatura = (g: Grade) => sortSizes(Object.keys(g)).map((k) => `${k}:${g[k]}`).join('|');
  const uniforme = grades.every((g) => assinatura(g) === assinatura(grades[0]));
  return { grade: grades[0], pares: somar(grades[0]), uniforme };
}

export function gradeDaFichaOp(op: TalaoOp): GradeDaFicha | null {
  return gradeDaFichaRefCor([op], chaveLancamento(op));
}
