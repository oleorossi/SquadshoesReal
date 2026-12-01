/**
 * Talões de produção (modelo B). A OP continua sendo o item do PV; o chão anda
 * por talão de grades musicais inteiras. Espelha `talao_split_grade` do banco
 * para a prévia e para os contadores do que falta.
 */
import { resolveReferenceImageUrl } from '@/lib/referenceImage';

export type Grade = Record<string, number>;

export interface TalaoStage {
  name: string;
  order: number;
  status: string | null;
  processed: number;
  total: number;
}

export interface Talao {
  id: string;
  n: number;
  quantity: number;
  grade: Grade;
  status: string;
  sector: string | null;
  /** feito por setor canônico → por numeração */
  done: Record<string, Grade>;
  /** Palmilha conferida neste talão (10 fichas). Se omitido, deriva do apontamento. */
  palmilhaPronto?: boolean;
  /** Solado separado/conferido neste talão (10 fichas). */
  soladoPronto?: boolean;
  /** Cabedal deste talão (mesmo código/QR na ida e na volta do prestador). */
  cabedal?: {
    modo: 'interno' | 'prestador';
    status: 'aguardando' | 'na_rua' | 'pronto';
    prestador?: string | null;
    os?: string | null;
  };
}

export interface TalaoOp {
  order_id: string;
  op: string;
  pv: string;
  /** Nº de pedido/OC do cliente cadastrado no PV (sale_orders.client_order_number). */
  pedido_cliente: string | null;
  client: string | null;
  ref: string | null;
  color: string | null;
  quantity: number;
  grade: Grade | null;
  status: string;
  billing_week: string | null;
  deadline: string | null;
  motor_position: number | null;
  wait_reason: string | null;
  stages: TalaoStage[];
  lots: Talao[];
  /** Foto da sandália (ref/cor da ficha técnica). Ausente = aviso na ficha. */
  photo?: TalaoPhoto | null;
  /** Partes/tiras do Corte de Tiras (consumo na ficha impressa). */
  tirasCorte?: Array<{
    label: string;
    group_name?: string | null;
    consumption?: number | null;
    consumption_per_size?: Record<string, number> | null;
  }> | null;
  /** Navalhas do Corte Cabedal já resolvidas (null = por número). */
  facasCabedal?: Array<{ label: string; sizes: string[]; code?: string }> | null;
  /** Navalhas do Corte de Tiras (cadastro próprio; null = por número, sem herdar o Cabedal). */
  facasTiras?: Array<{ label: string; sizes: string[]; code?: string }> | null;
}

export type TalaoPhotoMatch = 'exact' | 'fallback' | 'missing';

export interface TalaoPhoto {
  url: string | null;
  match: TalaoPhotoMatch;
  source: 'color' | 'ref' | null;
}

export const TALAO_PADRAO = 120;


/** Ordem do fluxo (setores reais do cadastro). */
export const FLUXO_SETORES = [
  'Palmilha · Fibra',
  'Palmilha · Forração',
  'Corte Cabedal',
  'Corte de Tiras',
  'Acabamento Palmilha',
  'Costura Cabedal',
  'Aviamento',
  'Silk',
  'Colagem',
  'Montagem',
  'Solagem',
  'Acabamento',
  'Expedição',
] as const;

/** Mesma normalização usada pelo banco para comparar nomes de setor. */
export function canonicalStage(name: string | null | undefined): string {
  return (name ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[·.\-_/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Nome oficial do setor (espelha canonical_stage_name no banco). */
const SETOR_CANONICO: Record<string, string> = {
  'corte palmilha': 'Palmilha · Fibra',
  'corte fibra': 'Palmilha · Fibra',
  'palmilha fibra': 'Palmilha · Fibra',
  'corte forracao': 'Palmilha · Forração',
  'palmilha forracao': 'Palmilha · Forração',
  'forracao': 'Palmilha · Forração',
  'corte cabedal': 'Corte Cabedal',
  'corte de tiras': 'Corte de Tiras',
  'corte tiras': 'Corte de Tiras',
  'costura': 'Acabamento Palmilha',
  'costura palmilha': 'Acabamento Palmilha',
  'acabamento palmilha': 'Acabamento Palmilha',
  'costura cabedal': 'Costura Cabedal',
  'mesa': 'Aviamento',
  'aviamento': 'Aviamento',
  'silk': 'Silk',
  'colagem': 'Colagem',
  'montagem': 'Montagem',
  'solagem': 'Solagem',
  'acabamento': 'Acabamento',
  'expedicao': 'Expedição',
};

export function nomeSetorCanonico(name: string | null | undefined): string {
  const key = canonicalStage(name);
  return SETOR_CANONICO[key] ?? (name ?? '').trim();
}

export function sortSizes(keys: string[]): string[] {
  return keys.slice().sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
}

function cleanGrade(grade: Grade | null | undefined): Grade {
  const out: Grade = {};
  for (const [k, v] of Object.entries(grade ?? {})) {
    if (k.startsWith('_')) continue;
    const n = Math.trunc(Number(v));
    if (Number.isFinite(n) && n > 0) out[k] = n;
  }
  return out;
}

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

export function gradeTotal(grade: Grade | null | undefined): number {
  return Object.values(cleanGrade(grade)).reduce((s, v) => s + v, 0);
}

/** Quebra a grade da OP em talões (mesma regra do SQL). */
export function splitGradeIntoTaloes(gradeIn: Grade | null | undefined, size = TALAO_PADRAO): Grade[] {
  const grade = cleanGrade(gradeIn);
  const keys = Object.keys(grade);
  const total = gradeTotal(grade);
  if (!keys.length || size <= 0) return [];
  if (total <= size) return [grade];
  const g = keys.reduce((acc, k) => gcd(acc, grade[k]), 0);
  const per = total / g;
  if (per <= size && g > 1) {
    const gpt = Math.max(1, Math.floor(size / per));
    const k = Math.ceil(g / gpt);
    const base = Math.floor(g / k);
    const extra = g % k;
    return Array.from({ length: k }, (_, i) => {
      const c = base + (i < extra ? 1 : 0);
      const lot: Grade = {};
      for (const key of keys) lot[key] = (grade[key] / g) * c;
      return lot;
    });
  }
  const k = Math.ceil(total / size);
  const out: Grade[] = Array.from({ length: k }, () => ({}));
  let off = 0;
  for (const key of keys.slice().sort()) {
    const v = grade[key];
    const q = Math.floor(v / k);
    const rem = v % k;
    for (let i = 0; i < k; i++) {
      const c = q + (((i - off + k) % k) < rem ? 1 : 0);
      if (c > 0) out[i][key] = c;
    }
    off = (off + rem) % k;
  }
  return out;
}

export function doneFor(talao: Talao, stage: string): Grade {
  const key = canonicalStage(stage);
  for (const [k, g] of Object.entries(talao.done ?? {})) {
    if (canonicalStage(k) === key) return g;
  }
  return {};
}

/** O que falta no talão neste setor, por numeração. */
export function faltaTalao(talao: Talao, stage: string): Grade {
  const done = doneFor(talao, stage);
  const out: Grade = {};
  for (const [k, v] of Object.entries(talao.grade)) out[k] = Math.max(0, v - (done[k] ?? 0));
  return out;
}

export function faltaTotal(talao: Talao, stage: string): number {
  return Object.values(faltaTalao(talao, stage)).reduce((s, v) => s + v, 0);
}

/** Falta da OP neste setor (pelo saldo da etapa; cai para a soma dos talões). */
export function faltaOp(op: TalaoOp, stage: string): number {
  const st = op.stages.find((s) => canonicalStage(s.name) === canonicalStage(stage));
  if (st && st.total > 0) return Math.max(0, st.total - st.processed);
  return op.lots.reduce((s, l) => s + faltaTotal(l, stage), 0);
}

export interface ValidacaoLancamento {
  ok: boolean;
  total: number;
  erros: string[];
}

/** Trava igual à do banco: nunca passa do que falta por numeração. */
export function validarLancamento(talao: Talao, stage: string, marcado: Grade): ValidacaoLancamento {
  const falta = faltaTalao(talao, stage);
  const erros: string[] = [];
  let total = 0;
  for (const [k, raw] of Object.entries(marcado)) {
    const v = Math.trunc(Number(raw) || 0);
    if (!v) continue;
    if (!(k in talao.grade)) erros.push(`Nº ${k} não existe neste talão.`);
    else if (v < 0) erros.push(`Nº ${k}: quantidade negativa.`);
    else if (v > (falta[k] ?? 0)) erros.push(`Nº ${k}: ${v} passa o que falta (${falta[k] ?? 0}).`);
    total += v;
  }
  if (!erros.length && total === 0) erros.push('Marque ao menos 1 par.');
  return { ok: erros.length === 0, total, erros };
}

/** Setor em que o talão está (primeiro setor com falta, na ordem da OP). */
export function setorAtual(op: TalaoOp, talao: Talao): string | null {
  const stages = op.stages.length
    ? op.stages.slice().sort((a, b) => a.order - b.order).map((s) => s.name)
    : [...FLUXO_SETORES];
  for (const s of stages) if (faltaTotal(talao, s) > 0) return s;
  return null;
}

export function codigoTalao(op: string, n: number): string {
  const num = op.replace(/^OP-\d{4}-/, '');
  return `${num}-T${String(n).padStart(2, '0')}`;
}

export function qrTalao(op: string, n: number): string {
  return `SQ:TALAO:${op}:T${String(n).padStart(2, '0')}`;
}


export function codigoTicket(op: string, n: number, setorIndex: number): string {
  return `${codigoTalao(op, n)}-${String(setorIndex).padStart(2, '0')}`;
}

export function qrTicket(op: string, n: number, setorIndex: number): string {
  return `${qrTalao(op, n)}:S${String(setorIndex).padStart(2, '0')}`;
}

/** Resolve a foto da sandália: cor exata, senão foto da ref, senão vazio. */
export function resolveTalaoPhoto(input: {
  colorUrl?: string | null;
  sheetImages?: unknown;
  sheetImageUrl?: string | null;
}): TalaoPhoto {
  const color = (input.colorUrl ?? '').trim();
  if (color) return { url: color, match: 'exact', source: 'color' };
  const sheet = resolveReferenceImageUrl({ images: input.sheetImages, image_url: input.sheetImageUrl });
  if (sheet) return { url: sheet, match: 'fallback', source: 'ref' };
  return { url: null, match: 'missing', source: null };
}

export function fotoTalao(op: Pick<TalaoOp, 'photo'>): TalaoPhoto {
  return op.photo ?? { url: null, match: 'missing', source: null };
}

export interface FotoFaltando {
  ref: string;
  color: string;
  pv: string;
  op: string;
  motivo: 'sem_foto_da_cor' | 'sem_foto';
}

/** Refs/cores sem foto específica (ou sem foto nenhuma) — para aviso e relatório. */
export function fotosFaltando(ops: TalaoOp[]): FotoFaltando[] {
  const out: FotoFaltando[] = [];
  const seen = new Set<string>();
  for (const op of ops) {
    const photo = fotoTalao(op);
    if (photo.match === 'exact') continue;
    const key = `${op.ref ?? '—'}|${(op.color ?? '—').toUpperCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      ref: op.ref ?? '—',
      color: op.color ?? '—',
      pv: op.pv,
      op: op.op,
      motivo: photo.match === 'missing' ? 'sem_foto' : 'sem_foto_da_cor',
    });
  }
  return out;
}

/** OC do cliente no PV; null se o campo estiver vazio. */
export function pedidoCliente(op: { pedido_cliente?: string | null }): string | null {
  const v = (op.pedido_cliente ?? '').trim();
  return v || null;
}

/** OP · PV · Ped. cliente (omite a OC se o PV não tiver). */
export function rotuloOpPvPedido(op: { op: string; pv: string; pedido_cliente?: string | null }): string {
  const oc = pedidoCliente(op);
  return oc ? `${op.op} · ${op.pv} · Ped. cliente ${oc}` : `${op.op} · ${op.pv}`;
}

/** Lê o texto bipado (QR ou digitado: 06203-T01, 6203-T1, 6203 t1, SQ:TALAO:OP-2026-06203:T01). */
export function parseCodigoTalao(raw: string): { opSuffix: string; n: number } | null {
  const m = raw.trim().toUpperCase().match(/(\d{3,6})\s*[-:./ ]?\s*T\s*(\d{1,3})\s*$/);
  if (!m) return null;
  return { opSuffix: m[1], n: Number(m[2]) };
}

/**
 * A OP "OP-2026-06203" é a do código digitado? Compara o número (6203 =
 * 06203), em vez de "termina com" — "203" não pega mais a OP 06203.
 */
export function opTemSufixo(op: string, opSuffix: string): boolean {
  const m = String(op ?? '').trim().toUpperCase().match(/(\d+)$/);
  return !!m && Number(m[1]) === Number(opSuffix);
}

export interface ResumoSetor {
  setor: string;
  taloes: number;
  pares: number;
  emAndamento: number;
}

/** Quadro geral: quantos talões e pares estão em cada setor agora. */
export function resumoPorSetor(ops: TalaoOp[]): ResumoSetor[] {
  const map = new Map<string, ResumoSetor>();
  for (const op of ops) {
    for (const l of op.lots) {
      const s = setorAtual(op, l);
      if (!s) continue;
      const key = canonicalStage(s);
      const row = map.get(key) ?? { setor: s, taloes: 0, pares: 0, emAndamento: 0 };
      row.taloes += 1;
      row.pares += faltaTotal(l, s);
      if (gradeTotal(doneFor(l, s)) > 0) row.emAndamento += 1;
      map.set(key, row);
    }
  }
  const ordem = new Map(FLUXO_SETORES.map((s, i) => [canonicalStage(s), i]));
  return [...map.values()].sort((a, b) => (ordem.get(canonicalStage(a.setor)) ?? 99) - (ordem.get(canonicalStage(b.setor)) ?? 99));
}

/** Monta talões só para visualização (prévia de OPs que ainda não têm talão). */
export function simularTaloes(op: Omit<TalaoOp, 'lots'>, size = TALAO_PADRAO): TalaoOp {
  const lots = splitGradeIntoTaloes(op.grade, size).map((grade, i) => ({
    id: `${op.order_id}::T${i + 1}`,
    n: i + 1,
    quantity: gradeTotal(grade),
    grade,
    status: 'pending',
    sector: null,
    done: {},
  }));
  return { ...op, lots };
}

/** Setores que lançam par a par, por numeração (Preparação). A partir da Costura, só o total. */
const SETORES_POR_NUMERACAO = new Set([
  'palmilha fibra',
  'palmilha forracao',
  'corte cabedal',
  'corte de tiras',
  'acabamento palmilha',
]);

export function setorLancaPorNumeracao(stage: string): boolean {
  return SETORES_POR_NUMERACAO.has(canonicalStage(stage));
}

/** Reparte um total do que falta, da menor numeração para a maior (lançamento por total). */
export function distribuirLancamento(falta: Grade, total: number): Grade {
  const out: Grade = {};
  let rest = Math.max(0, Math.trunc(Number(total) || 0));
  for (const k of sortSizes(Object.keys(falta))) {
    if (rest <= 0) break;
    const take = Math.min(falta[k] ?? 0, rest);
    if (take > 0) {
      out[k] = take;
      rest -= take;
    }
  }
  return out;
}

export interface TalaoPendente {
  op: TalaoOp;
  talao: Talao;
  setor: string;
  falta: number;
}

/** Talões que estão neste setor agora (etapa atual com falta). */
export function taloesPendentesDoSetor(ops: TalaoOp[], setor: string): TalaoPendente[] {
  const key = canonicalStage(setor);
  const out: TalaoPendente[] = [];
  for (const op of ops) {
    for (const talao of op.lots) {
      const atual = setorAtual(op, talao);
      if (!atual || canonicalStage(atual) !== key) continue;
      out.push({ op, talao, setor: atual, falta: faltaTotal(talao, atual) });
    }
  }
  return out;
}

/** Busca simples de pendentes (pedido, OP, ref, cor, cliente, código do talão). */
export function filtrarPendentesBusca(itens: TalaoPendente[], busca: string): TalaoPendente[] {
  const q = busca.trim().toLowerCase();
  if (!q) return itens;
  const compact = q.replace(/[\s.\-_/]/g, '');
  return itens.filter(({ op, talao }) => {
    const hay = [op.op, op.pv, op.pedido_cliente, op.client, op.ref, op.color, codigoTalao(op.op, talao.n)]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(q) || hay.replace(/[\s.\-_/]/g, '').includes(compact);
  });
}
