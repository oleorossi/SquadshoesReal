import { doneFor, sortSizes, type Grade, type TalaoOp } from '@/lib/taloes';
import { diasAtraso, gradeFicha } from '@/lib/gestaoLancamento';

/**
 * Modo Operador (prévia). Duas dinâmicas, além do lançamento do encarregado:
 *  - corte: o talão é de 10 fichas; o operador digita os pares cortados em cada número
 *    e vê a falta do número e do talão. O rascunho NÃO entra no feito do setor.
 *  - total: com o corte adiantado, lança de uma vez as fichas já cortadas da OP
 *    (em vez de fechar de 10 em 10).
 *
 * O rascunho vira lançamento do setor só quando fecha fichas inteiras, pelos mesmos
 * pares, uma vez. O que já está em `done` do talão não é somado de novo.
 *
 * Acesso (sistema que já existe, sem papel novo):
 *  - Operador = linha ativa em production_operator_scopes. Vê corte e total, só nos
 *    setores do escopo. is_cutting_operator_restricted continua fechando o resto do
 *    ERP, inclusive o lançamento do encarregado.
 *  - Encarregado = acesso a /producao/gestao sem escopo de operador. Vê só o
 *    lançamento do setor.
 *  - Admin = papel admin (o escopo é ignorado). Vê o alternador com as três.
 */
export const ACESSO_MODO_OPERADOR =
  'Operador: production_operator_scopes. Encarregado: /producao/gestao sem escopo. Admin: alternador.';

export type PapelModoOperador = 'admin' | 'encarregado' | 'operador';
export type DinamicaModoOperador = 'setor' | 'corte' | 'total';

export function papelFromParam(value: string | null | undefined): PapelModoOperador | null {
  if (value === 'admin' || value === 'encarregado' || value === 'operador') return value;
  return null;
}

export function dinamicasDoPapel(papel: PapelModoOperador): DinamicaModoOperador[] {
  if (papel === 'admin') return ['setor', 'corte', 'total'];
  if (papel === 'operador') return ['corte', 'total'];
  return ['setor'];
}

export function rotuloDinamica(papel: PapelModoOperador, dinamica: DinamicaModoOperador): { curto: string; longo: string } {
  if (dinamica === 'setor') return { curto: 'Setor', longo: 'Lançamento do setor' };
  if (dinamica === 'corte') return { curto: 'Talão', longo: 'Corte por talão' };
  if (papel === 'operador') return { curto: 'Lançar', longo: 'Lançamento' };
  return { curto: 'Total', longo: 'Total da OP' };
}

export interface LinhaNumero {
  numero: string;
  porFicha: number;
  noTalao: number;
  /** Pares que já viraram lançamento do setor (talão.done). */
  lancado: number;
  /** Pares digitados pelo operador e ainda não lançados no setor. */
  rascunho: number;
}

export interface TalaoCorte {
  id: string;
  n: number;
  numeros: LinhaNumero[];
}

export interface CorteOp {
  orderId: string;
  op: string;
  numeroOp: string;
  ref: string;
  color: string;
  pv: string;
  client: string | null;
  prazo: string | null;
  porFicha: Grade;
  taloes: TalaoCorte[];
}

export type RascunhoCorte = Record<string, Grade>;

export interface ParteOficial {
  lotId: string;
  sizes: Grade;
}

export interface EfeitoCorte {
  rascunho: RascunhoCorte;
  partes: ParteOficial[];
  fichas: number;
  paresRascunhoConsumidos: number;
}

function somarGrade(g: Grade): number {
  return Object.values(g).reduce((s, v) => s + (v > 0 ? v : 0), 0);
}

export function faltaLinha(l: LinhaNumero): number {
  return Math.max(0, l.noTalao - l.lancado - l.rascunho);
}

export function tetoRascunho(l: LinhaNumero): number {
  return Math.max(0, l.noTalao - l.lancado);
}

export function opCurta(op: string): string {
  return op.replace(/^OP-\d{4}-/, '');
}

export function montarCorte(op: TalaoOp, setor: string, rascunho: RascunhoCorte): CorteOp {
  const ficha = gradeFicha(op);
  const taloes: TalaoCorte[] = op.lots
    .filter((l) => l.status !== 'cancelled')
    .map((lot) => {
      const done = doneFor(lot, setor);
      const draft = rascunho[lot.id] ?? {};
      const keys = sortSizes(Object.keys(lot.grade).filter((k) => !k.startsWith('_') && (lot.grade[k] ?? 0) > 0));
      return {
        id: lot.id,
        n: lot.n,
        numeros: keys.map((numero) => ({
          numero,
          porFicha: ficha[numero] ?? 0,
          noTalao: Math.max(0, Math.trunc(lot.grade[numero] ?? 0)),
          lancado: Math.max(0, Math.trunc(done[numero] ?? 0)),
          rascunho: Math.max(0, Math.trunc(draft[numero] ?? 0)),
        })),
      };
    });
  return {
    orderId: op.order_id,
    op: op.op,
    numeroOp: opCurta(op.op),
    ref: (op.ref ?? '—').trim() || '—',
    color: (op.color ?? '—').trim().toUpperCase() || '—',
    pv: (op.pv ?? '').trim(),
    client: op.client,
    prazo: op.deadline,
    porFicha: ficha,
    taloes,
  };
}

function minFichas(vals: number[]): number {
  if (!vals.length) return 0;
  return Math.min(...vals);
}

export function fichasDoTalao(t: TalaoCorte): { total: number; cortadas: number; lancadas: number } {
  const vivos = t.numeros.filter((n) => n.porFicha > 0 && n.noTalao > 0);
  if (!vivos.length) return { total: 0, cortadas: 0, lancadas: 0 };
  return {
    total: minFichas(vivos.map((n) => Math.floor(n.noTalao / n.porFicha))),
    cortadas: minFichas(vivos.map((n) => Math.floor((n.lancado + n.rascunho) / n.porFicha))),
    lancadas: minFichas(vivos.map((n) => Math.floor(n.lancado / n.porFicha))),
  };
}

export function fichasDaOp(op: CorteOp): { total: number; cortadas: number; lancadas: number; falta: number } {
  const acc = op.taloes.reduce(
    (s, t) => {
      const f = fichasDoTalao(t);
      return { total: s.total + f.total, cortadas: s.cortadas + f.cortadas, lancadas: s.lancadas + f.lancadas };
    },
    { total: 0, cortadas: 0, lancadas: 0 },
  );
  return { ...acc, falta: Math.max(0, acc.total - acc.cortadas) };
}

export function paresDoTalao(t: TalaoCorte): { total: number; cortados: number; falta: number; rascunho: number } {
  let total = 0;
  let cortados = 0;
  let falta = 0;
  let rascunho = 0;
  for (const n of t.numeros) {
    total += n.noTalao;
    cortados += Math.min(n.noTalao, n.lancado + n.rascunho);
    falta += faltaLinha(n);
    rascunho += n.rascunho;
  }
  return { total, cortados, falta, rascunho };
}

export function paresDaOp(op: CorteOp): { total: number; falta: number; rascunho: number; lancados: number } {
  return op.taloes.reduce(
    (s, t) => {
      const p = paresDoTalao(t);
      return {
        total: s.total + p.total,
        falta: s.falta + p.falta,
        rascunho: s.rascunho + p.rascunho,
        lancados: s.lancados + (p.cortados - p.rascunho),
      };
    },
    { total: 0, falta: 0, rascunho: 0, lancados: 0 },
  );
}

export function rotuloAtraso(prazo: string | null, hoje = new Date()): string {
  const d = diasAtraso(prazo, hoje);
  if (!d) return '';
  return d === 1 ? '1 dia de atraso' : `${d} dias de atraso`;
}

export function definirRascunho(rascunho: RascunhoCorte, lotId: string, numero: string, pares: number, teto: number): RascunhoCorte {
  const n = Math.max(0, Math.min(Math.trunc(Number(pares) || 0), Math.max(0, teto)));
  const atual = { ...(rascunho[lotId] ?? {}) };
  if (n <= 0) delete atual[numero];
  else atual[numero] = n;
  return { ...rascunho, [lotId]: atual };
}

function gradeDoRascunho(g: Grade | undefined): Grade {
  const out: Grade = {};
  for (const [k, v] of Object.entries(g ?? {})) {
    const n = Math.trunc(Number(v) || 0);
    if (n > 0) out[k] = n;
  }
  return out;
}

/** Fichas inteiras que o rascunho deste talão já cobre. O resto fica no rascunho. */
export function fichasInteirasNoRascunho(t: TalaoCorte): number {
  const vivos = t.numeros.filter((n) => n.porFicha > 0);
  if (!vivos.length) return 0;
  return minFichas(vivos.map((n) => Math.floor(n.rascunho / n.porFicha)));
}

function consumir(draft: Grade, sizes: Grade): { draft: Grade; pares: number } {
  const next: Grade = { ...draft };
  let pares = 0;
  for (const [k, v] of Object.entries(sizes)) {
    const come = Math.min(next[k] ?? 0, v);
    if (come <= 0) continue;
    pares += come;
    const fica = (next[k] ?? 0) - come;
    if (fica <= 0) delete next[k];
    else next[k] = fica;
  }
  return { draft: next, pares };
}

/**
 * Fecha as fichas inteiras do rascunho deste talão: os pares vão para o lançamento
 * do setor e saem do rascunho. Chamar de novo não gera outra parte.
 */
export function planejarFechamentoTalao(op: CorteOp, rascunho: RascunhoCorte, lotId: string): EfeitoCorte {
  const t = op.taloes.find((x) => x.id === lotId);
  const base = { ...rascunho, [lotId]: gradeDoRascunho(rascunho[lotId]) };
  if (!t) return { rascunho: base, partes: [], fichas: 0, paresRascunhoConsumidos: 0 };
  const fichas = fichasInteirasNoRascunho(t);
  if (fichas <= 0) return { rascunho: base, partes: [], fichas: 0, paresRascunhoConsumidos: 0 };
  const sizes: Grade = {};
  for (const n of t.numeros) {
    if (n.porFicha > 0) sizes[n.numero] = n.porFicha * fichas;
  }
  const comeu = consumir(base[lotId] ?? {}, sizes);
  return {
    rascunho: { ...base, [lotId]: comeu.draft },
    partes: [{ lotId, sizes }],
    fichas,
    paresRascunhoConsumidos: comeu.pares,
  };
}

function fichasQueCabem(t: TalaoCorte): number {
  const vivos = t.numeros.filter((n) => n.porFicha > 0);
  if (!vivos.length) return 0;
  return minFichas(vivos.map((n) => Math.floor(Math.max(0, n.noTalao - n.lancado) / n.porFicha)));
}

export function fichasQueCabemNaOp(op: CorteOp): number {
  return op.taloes.reduce((s, t) => s + fichasQueCabem(t), 0);
}

/** Quanto o lançamento de N fichas mostra em cada número, na ordem dos talões. */
export function previsaoPorNumero(op: CorteOp, fichas: number): Grade {
  let resto = Math.max(0, Math.trunc(fichas) || 0);
  const out: Grade = {};
  for (const t of op.taloes) {
    if (resto <= 0) break;
    const n = Math.min(resto, fichasQueCabem(t));
    if (n <= 0) continue;
    for (const lin of t.numeros) {
      if (lin.porFicha <= 0) continue;
      out[lin.numero] = (out[lin.numero] ?? 0) + lin.porFicha * n;
    }
    resto -= n;
  }
  return out;
}

/**
 * Lança N fichas de uma vez, talão mais antigo primeiro.
 * O rascunho que já cobria esses pares é consumido — não soma por cima do lançamento.
 */
export function planejarLancamentoTotal(op: CorteOp, rascunho: RascunhoCorte, fichas: number): EfeitoCorte {
  const pedido = Math.max(0, Math.trunc(Number(fichas) || 0));
  const cabem = fichasQueCabemNaOp(op);
  if (pedido > cabem) throw new Error(`${pedido} fichas passa o que falta (${cabem} fichas).`);
  let resto = pedido;
  const next: RascunhoCorte = {};
  for (const [id, g] of Object.entries(rascunho)) next[id] = gradeDoRascunho(g);
  const partes: ParteOficial[] = [];
  let consumidos = 0;
  for (const t of op.taloes) {
    if (resto <= 0) break;
    const n = Math.min(resto, fichasQueCabem(t));
    if (n <= 0) continue;
    const sizes: Grade = {};
    for (const lin of t.numeros) {
      if (lin.porFicha > 0) sizes[lin.numero] = lin.porFicha * n;
    }
    const comeu = consumir(next[t.id] ?? {}, sizes);
    next[t.id] = comeu.draft;
    consumidos += comeu.pares;
    partes.push({ lotId: t.id, sizes });
    resto -= n;
  }
  return { rascunho: next, partes, fichas: pedido, paresRascunhoConsumidos: consumidos };
}

export function somarPares(g: Grade): number {
  return somarGrade(g);
}
