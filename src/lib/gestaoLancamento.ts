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
