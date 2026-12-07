/**
 * Talões de produção (modelo B). A OP continua sendo o item do PV; o chão anda
 * por talão de 10 fichas (12/15/18 pares). Espelha `talao_lots_for_order` do banco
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
    /** Resumo por setor do Ateliê (ex.: "Costura Cabedal: aguardando envio · Aviamento: recebido (Claudio · OS-00395)"). */
    detalhe?: string | null;
    /** 'atelie' quando o estado veio dos jobs do Ateliê (Lançar e enviar). */
    origem?: string | null;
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

/** Fichas (corrugados) por talão — regra combinada em 29/11/2026. */
export const FICHAS_POR_TALAO = 10;

const CORRUGADOS_TALAO = [12, 15, 18] as const;

/**
 * Pares da ficha (corrugado 12/15/18) de uma grade: a curva-base quando ela já
 * soma 12/15/18, senão o primeiro corrugado que divide o total. Espelha
 * `talao_ficha_pares_for_order` (que prefere a grade da ficha do item do PV).
 */
export function fichaParesDaGrade(gradeIn: Grade | null | undefined, quantity?: number | null): number | null {
  const grade = cleanGrade(gradeIn);
  const sum = gradeTotal(grade);
  const total = Number(quantity) > 0 ? Math.trunc(Number(quantity)) : sum;
  if (total <= 0) return null;
  if ((CORRUGADOS_TALAO as readonly number[]).includes(sum) && total % sum === 0) return sum;
  for (const c of CORRUGADOS_TALAO) if (total % c === 0) return c;
  return null;
}

/**
 * Talões de N fichas (padrão 10) de `ficha` pares; o último leva o resto.
 * Mesma conta de `talao_lots_por_fichas` no banco: cada talão recebe a
 * numeração em proporção ao que sobra (maior resto; empate na menor numeração).
 * Grade musical sai exata (curva da ficha × nº de fichas do talão).
 * Devolve null quando a ficha não fecha o total.
 */
export function splitGradeEmFichas(
  gradeIn: Grade | null | undefined,
  ficha: number,
  fichasPorTalao = FICHAS_POR_TALAO,
  quantity?: number | null,
): Grade[] | null {
  const base = cleanGrade(gradeIn);
  const keys = sortSizes(Object.keys(base));
  let sum = gradeTotal(base);
  if (!keys.length || ficha <= 0 || fichasPorTalao <= 0 || sum <= 0) return null;
  const pool: number[] = keys.map((k) => base[k]);
  const q = Math.trunc(Number(quantity) || 0);
  if (q > 0 && q !== sum && q % sum === 0) {
    const f = q / sum;
    for (let i = 0; i < pool.length; i++) pool[i] *= f;
    sum = q;
  }
  if (sum % ficha !== 0) return null;
  const bloco = ficha * fichasPorTalao;
  const n = Math.ceil(sum / bloco);
  let restante = sum;
  const out: Grade[] = [];
  for (let t = 1; t <= n; t++) {
    const lot: Grade = {};
    if (t === n) {
      keys.forEach((k, i) => { if (pool[i] > 0) lot[k] = pool[i]; });
      out.push(lot);
      break;
    }
    const baseRow = pool.map((v) => Math.floor((v * bloco) / restante));
    const frac = pool.map((v) => (v * bloco) % restante);
    let falta = bloco - baseRow.reduce((a, b) => a + b, 0);
    while (falta > 0) {
      let best = -1;
      for (let i = 0; i < frac.length; i++) if (frac[i] > 0 && (best < 0 || frac[i] > frac[best])) best = i;
      if (best < 0) break;
      baseRow[best] += 1;
      frac[best] = 0;
      falta -= 1;
    }
    keys.forEach((k, i) => { if (baseRow[i] > 0) lot[k] = baseRow[i]; pool[i] -= baseRow[i]; });
    restante -= bloco;
    out.push(lot);
  }
  return out;
}

/**
 * Quebra a grade da OP em talões (mesma regra do SQL `talao_lots_for_order`):
 * 10 fichas por talão, último com o resto. `size` diferente do padrão (talão
 * da ficha técnica, em pares) vira `size / ficha` fichas. Quando a quantidade
 * não fecha em ficha de 12/15/18, cai na quebra antiga por pares.
 */
export function splitGradeIntoTaloes(
  gradeIn: Grade | null | undefined,
  size = TALAO_PADRAO,
  quantity?: number | null,
): Grade[] {
  const ficha = fichaParesDaGrade(gradeIn, quantity);
  if (ficha) {
    const fpt = size === TALAO_PADRAO ? FICHAS_POR_TALAO : Math.max(1, Math.floor(size / ficha));
    const lots = splitGradeEmFichas(gradeIn, ficha, fpt, quantity);
    if (lots && lots.length) return lots;
  }
  return splitGradeIntoTaloesPorPares(gradeIn, size);
}

/** Regra antiga por pares (fallback quando a ficha não fecha). */
function splitGradeIntoTaloesPorPares(gradeIn: Grade | null | undefined, size = TALAO_PADRAO): Grade[] {
  const grade = cleanGrade(gradeIn);
  const keys = Object.keys(grade);
  const total = gradeTotal(grade);
  if (!keys.length || size <= 0) return [];
  if (total <= size) return [grade];
  const g = keys.reduce((acc, k) => gcd(acc, grade[k]), 0);
  const per = total / g;
  if (per <= size && g > 1) {
    // Enche talões com grades mínimas inteiras; o resto vai no último.
    const gpt = Math.max(1, Math.floor(size / per));
    const full = Math.floor(g / gpt);
    const rem = g % gpt;
    const counts = [...Array.from({ length: full }, () => gpt), ...(rem > 0 ? [rem] : [])];
    return counts.map((c) => {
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
/** Nomes de razão social únicos, já aparados (ignora vazio). */
export function nomesRazaoSocial(ops: { client?: string | null }[]): string[] {
  const vistos = new Set<string>();
  const out: string[] = [];
  for (const o of ops) {
    const n = (o.client ?? '').trim();
    if (!n) continue;
    const k = n.toLocaleLowerCase('pt-BR');
    if (vistos.has(k)) continue;
    vistos.add(k);
    out.push(n);
  }
  return out;
}

/**
 * Texto da razão social no cartão de Gestão.
 * Um cliente: o nome. Dois ou mais (PVs de clientes diferentes): "N clientes"
 * no cartão compacto, para o segundo nome não sumir nas reticências do iPhone.
 * No painel aberto, passe resumir=false para listar todos os nomes.
 * Use tituloRazaoSocial no title (sempre a lista completa).
 */
export function rotuloRazaoSocial(
  ops: { client?: string | null }[],
  opcoes: { resumir?: boolean } = {},
): string | null {
  const nomes = nomesRazaoSocial(ops);
  if (nomes.length === 0) return null;
  const resumir = opcoes.resumir !== false;
  if (resumir && nomes.length >= 2) return `${nomes.length} clientes`;
  return nomes.join(' · ');
}

/** Texto completo para o title/tooltip (todos os nomes, mesmo quando o cartão mostra "N clientes"). */
export function tituloRazaoSocial(ops: { client?: string | null }[]): string | undefined {
  const nomes = nomesRazaoSocial(ops);
  return nomes.length ? nomes.join(' · ') : undefined;
}

export function rotuloOpPvPedido(op: { op: string; pv: string; pedido_cliente?: string | null }): string {
  const oc = pedidoCliente(op);
  return oc ? `${op.op} · ${op.pv} · Ped. cliente ${oc}` : `${op.op} · ${op.pv}`;
}

/** Lê o texto bipado (QR ou digitado: 06203-T01, SQ:TALAO:OP-2026-06203:T01). */
export function parseCodigoTalao(raw: string): { opSuffix: string; n: number } | null {
  const m = raw.trim().toUpperCase().match(/(\d{3,6})\s*[-:]?\s*T(\d{1,3})\s*$/);
  if (!m) return null;
  return { opSuffix: m[1], n: Number(m[2]) };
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
  const lots = splitGradeIntoTaloes(op.grade, size, op.quantity).map((grade, i) => ({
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

/** Número a número / faixa: Preparação e Costura Cabedal. Setores de total (Aviamento, Montagem…) só fichas. */
export function setorLancaPorFaixaOuNumero(stage: string): boolean {
  return setorLancaPorNumeracao(stage) || canonicalStage(stage) === canonicalStage('Costura Cabedal');
}

export function setoresPermitemNumeroANumero(setores: string[]): boolean {
  return setores.length > 0 && setores.every(setorLancaPorFaixaOuNumero);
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
