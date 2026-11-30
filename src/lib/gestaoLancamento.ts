import { canonicalStage, faltaTalao, sortSizes, type Grade, type Talao, type TalaoOp } from '@/lib/taloes';
import { roteiroDasOps } from '@/lib/taloesComponentes';

/**
 * Gestão: lançamento por setor → ref/cor → número → quantidade.
 * Ex.: "cortei 60 pares da fibra nº 34 do Rosado" → setor Palmilha · Fibra, INL01 ROSADO, nº 34, 60.
 * A quantidade é repartida entre os talões pendentes daquela ref+cor+número,
 * OP mais antiga/atrasada primeiro, e cada parte vira um apontar_talao.
 */

export interface ItemSaldo {
  op: TalaoOp;
  talao: Talao;
  falta: Grade;
}

export interface SaldoRefCor {
  key: string;
  ref: string;
  color: string;
  /** OPs (na ordem de prioridade) que compõem a linha. */
  ops: TalaoOp[];
  /** Falta somada por número, já sem o que foi lançado. */
  falta: Grade;
  total: number;
  /** Prazo mais antigo (YYYY-MM-DD) entre as OPs; null se nenhuma tem prazo. */
  prazo: string | null;
  /** Talões pendentes, na ordem em que recebem o lançamento. */
  itens: ItemSaldo[];
}

export interface ParteLancamento {
  op: TalaoOp;
  talao: Talao;
  sizes: Grade;
}

/** Todos os setores do roteiro das OPs abertas (não só o setor "atual" de cada talão). */
export function setoresDaGestao(ops: TalaoOp[]): string[] {
  return roteiroDasOps(ops);
}

export function opPassaPeloSetor(op: TalaoOp, setor: string): boolean {
  const key = canonicalStage(setor);
  return op.stages.some((s) => canonicalStage(s.name) === key);
}

/** Mais antiga/atrasada primeiro: prazo, posição no motor, nº da OP, nº do talão. */
function compararPrioridade(a: ItemSaldo, b: ItemSaldo): number {
  const pa = a.op.deadline ?? '9999-12-31';
  const pb = b.op.deadline ?? '9999-12-31';
  if (pa !== pb) return pa < pb ? -1 : 1;
  const ma = a.op.motor_position ?? Number.MAX_SAFE_INTEGER;
  const mb = b.op.motor_position ?? Number.MAX_SAFE_INTEGER;
  if (ma !== mb) return ma - mb;
  if (a.op.op !== b.op.op) return a.op.op.localeCompare(b.op.op);
  return a.talao.n - b.talao.n;
}

function somar(g: Grade): number {
  return Object.values(g).reduce((s, v) => s + (v > 0 ? v : 0), 0);
}

/** Saldo que falta no setor, agrupado por ref + cor e por número. */
export function saldoPorRefCor(ops: TalaoOp[], setor: string): SaldoRefCor[] {
  const map = new Map<string, SaldoRefCor>();
  for (const op of ops) {
    if (!opPassaPeloSetor(op, setor)) continue;
    for (const talao of op.lots) {
      if (talao.status === 'cancelled') continue;
      const falta = faltaTalao(talao, setor);
      if (somar(falta) === 0) continue;
      const ref = (op.ref ?? '—').trim() || '—';
      const color = (op.color ?? '—').trim().toUpperCase() || '—';
      const key = `${ref}|${color}`;
      let row = map.get(key);
      if (!row) {
        row = { key, ref, color, ops: [], falta: {}, total: 0, prazo: null, itens: [] };
        map.set(key, row);
      }
      if (!row.ops.includes(op)) row.ops.push(op);
      for (const [k, v] of Object.entries(falta)) {
        if (v > 0) row.falta[k] = (row.falta[k] ?? 0) + v;
      }
      row.total += somar(falta);
      if (op.deadline && (!row.prazo || op.deadline < row.prazo)) row.prazo = op.deadline;
      row.itens.push({ op, talao, falta });
    }
  }
  const rows = [...map.values()];
  for (const r of rows) {
    r.itens.sort(compararPrioridade);
    r.ops = [...new Set(r.itens.map((i) => i.op))];
  }
  return rows.sort((a, b) => {
    const pa = a.prazo ?? '9999-12-31';
    const pb = b.prazo ?? '9999-12-31';
    return pa === pb ? a.key.localeCompare(b.key) : pa < pb ? -1 : 1;
  });
}

/** Números da linha, em ordem (inclui os que já zeraram, para mostrar "feito"). */
export function numerosDaLinha(row: SaldoRefCor): string[] {
  const keys = new Set<string>();
  for (const it of row.itens) for (const k of Object.keys(it.talao.grade)) keys.add(k);
  return sortSizes([...keys]);
}

/**
 * Reparte o que foi lançado (por número) entre os talões pendentes, na ordem de prioridade.
 * Nunca passa do que falta em cada talão. Lança erro se pedirem mais que o saldo.
 */
export function distribuirPorTaloes(itens: ItemSaldo[], qtd: Grade): ParteLancamento[] {
  const resto: Grade = {};
  for (const [k, raw] of Object.entries(qtd)) {
    const n = Math.trunc(Number(raw) || 0);
    if (n > 0) resto[k] = n;
  }
  const saldo: Grade = {};
  for (const it of itens) for (const [k, v] of Object.entries(it.falta)) saldo[k] = (saldo[k] ?? 0) + v;
  for (const [k, v] of Object.entries(resto)) {
    if (v > (saldo[k] ?? 0)) throw new Error(`Nº ${k}: ${v} passa o que falta (${saldo[k] ?? 0}).`);
  }
  const out: ParteLancamento[] = [];
  for (const it of itens) {
    const sizes: Grade = {};
    for (const k of Object.keys(resto)) {
      const take = Math.min(resto[k], it.falta[k] ?? 0);
      if (take > 0) {
        sizes[k] = take;
        resto[k] -= take;
      }
    }
    if (Object.keys(sizes).length) out.push({ op: it.op, talao: it.talao, sizes });
    if (Object.values(resto).every((v) => v <= 0)) break;
  }
  return out;
}

/** Dias de atraso em relação a hoje (0 se no prazo ou sem prazo). */
export function diasAtraso(prazo: string | null, hoje = new Date()): number {
  if (!prazo) return 0;
  const p = new Date(`${prazo}T23:59:59`);
  const d = Math.floor((hoje.getTime() - p.getTime()) / 86_400_000);
  return d > 0 ? d : 0;
}

/* ───────────── Lançar por fichas ─────────────
 * 1 ficha = 1 unidade da grade da OP (ex.: INL01 1×27, 2×28, 2×29, 2×30, 1×31..35 = 12 pares).
 * No banco: sale_order_items.fichas = quantidade da OP / pares por ficha (OP-06226: 588 p = 49 fichas).
 * Um talão costuma ter 10 fichas (120 p); o último pode ter menos.
 */

function mdc(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

/** Grade de 1 ficha da OP (grade da OP dividida pelo MDC). Vazio se não der para saber. */
export function gradeFicha(op: Pick<TalaoOp, 'grade' | 'lots'>): Grade {
  const fonte: Grade = op.grade && Object.keys(op.grade).length ? op.grade : (op.lots[0]?.grade ?? {});
  const vals = Object.entries(fonte).filter(([k, v]) => !k.startsWith('_') && Number(v) > 0);
  if (!vals.length) return {};
  const g = vals.reduce((acc, [, v]) => mdc(acc, Math.trunc(Number(v))), 0);
  if (!g) return {};
  const out: Grade = {};
  for (const [k, v] of vals) out[k] = Math.trunc(Number(v)) / g;
  return out;
}

export function paresPorFicha(op: Pick<TalaoOp, 'grade' | 'lots'>): number {
  return somar(gradeFicha(op));
}

/** Fichas inteiras que ainda faltam neste talão, no setor. */
export function fichasRestantesItem(it: ItemSaldo): number {
  const f = gradeFicha(it.op);
  const keys = Object.keys(f);
  if (!keys.length) return 0;
  return Math.min(...keys.map((k) => Math.floor((it.falta[k] ?? 0) / f[k])));
}

export function fichasFaltando(row: SaldoRefCor): number {
  return row.itens.reduce((s, it) => s + fichasRestantesItem(it), 0);
}

/**
 * N fichas cortadas → pares por número em cada talão, OP mais atrasada primeiro.
 * Completa um talão antes de passar para o próximo. Erro se pedir mais fichas que as que faltam.
 */
export function distribuirFichas(itens: ItemSaldo[], fichas: number): ParteLancamento[] {
  let resto = Math.max(0, Math.trunc(Number(fichas) || 0));
  const total = itens.reduce((s, it) => s + fichasRestantesItem(it), 0);
  if (resto > total) throw new Error(`${resto} fichas passa o que falta (${total} fichas).`);
  const out: ParteLancamento[] = [];
  for (const it of itens) {
    if (resto <= 0) break;
    const n = Math.min(resto, fichasRestantesItem(it));
    if (n <= 0) continue;
    const f = gradeFicha(it.op);
    const sizes: Grade = {};
    for (const [k, v] of Object.entries(f)) sizes[k] = v * n;
    out.push({ op: it.op, talao: it.talao, sizes });
    resto -= n;
  }
  return out;
}

/** Soma por número das partes (para o resumo antes de gravar). */
export function somaPorNumero(partes: ParteLancamento[]): Grade {
  const out: Grade = {};
  for (const p of partes) for (const [k, v] of Object.entries(p.sizes)) out[k] = (out[k] ?? 0) + v;
  return out;
}
