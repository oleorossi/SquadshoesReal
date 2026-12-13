/**
 * Busca e filtros do Chão de fábrica (talões). Tudo no client, sobre as OPs
 * já carregadas — sem RPC nova. "Rossdo" deve sugerir e achar ROSADO.
 */
import { parseSearchTerms } from '@/lib/search';
import {
  canonicalStage, codigoTalao, doneFor, faltaTotal, gradeTotal, setorAtual,
  type Talao, type TalaoOp,
} from '@/lib/taloes';

function termosBusca(termo: string): string[] {
  return parseSearchTerms(termo).map((t) => normalizarBusca(t)).filter(Boolean);
}

export function normalizarBusca(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

/** Distância de Levenshtein (edição). */
export function distanciaEdicao(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  if (Math.abs(m - n) > 2 && Math.min(m, n) >= 4) {
    // Recorte barato: quem pede fuzzy leve não passa de 2 edições.
    // Ainda calculamos se a diferença for 2, para "Rossd"/"ROSADO".
  }
  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j];
  }
  return prev[n];
}

/** Quantas edições ainda contam como typo (mín. 4 letras; 2 se tiver 6+). */
export function toleranciaTypo(termo: string): number {
  const t = normalizarBusca(termo);
  if (t.length < 4 || /^\d+$/.test(t)) return 0;
  return t.length >= 6 ? 2 : 1;
}

export type CampoBuscaTalao = 'pv' | 'pedido' | 'op' | 'ref' | 'cor' | 'cliente' | 'tamanho' | 'talao' | 'prestador' | 'os';

function tokensCampo(valor: string): string[] {
  return normalizarBusca(valor).split(/[^A-Z0-9]+/).filter(Boolean);
}

/** Casa um termo com um valor: exato/parcial (contém) ou typo leve. */
export function casaTermo(termo: string, valor: string | null | undefined): 'exato' | 'parcial' | 'fuzzy' | null {
  return casaNormalizado(normalizarBusca(termo), normalizarBusca(valor));
}

/** Igual a `casaTermo`, mas com termo e valor JÁ normalizados (índice pré-calculado). */
function casaNormalizado(t: string, v: string, tokens?: string[]): 'exato' | 'parcial' | 'fuzzy' | null {
  if (!t || !v) return null;
  if (t === v) return 'exato';
  if (v.includes(t)) return 'parcial';
  const tol = toleranciaTypo(t);
  if (!tol) return null;
  if (Math.abs(v.length - t.length) <= tol && distanciaEdicao(t, v) <= tol) return 'fuzzy';
  for (const tok of tokens ?? tokensCampo(v)) {
    if (tok.includes(t) && t.length >= 3) return 'parcial';
    if (Math.abs(tok.length - t.length) <= tol && distanciaEdicao(t, tok) <= tol) return 'fuzzy';
  }
  return null;
}

function camposDaOp(op: TalaoOp): { campo: CampoBuscaTalao; valor: string }[] {
  const out: { campo: CampoBuscaTalao; valor: string }[] = [];
  const add = (campo: CampoBuscaTalao, valor: string | null | undefined) => {
    if (valor && valor.trim()) out.push({ campo, valor });
  };
  add('pv', op.pv);
  add('pedido', op.pedido_cliente);
  add('op', op.op);
  add('ref', op.ref);
  add('cor', op.color);
  add('cliente', op.client);
  const tamanhos = new Set<string>();
  for (const l of op.lots) {
    add('talao', codigoTalao(op.op, l.n));
    add('prestador', l.cabedal?.prestador ?? null);
    add('os', l.cabedal?.os ?? null);
    for (const [k, q] of Object.entries(l.grade ?? {})) {
      if ((q ?? 0) > 0) tamanhos.add(k);
    }
  }
  for (const [k, q] of Object.entries(op.grade ?? {})) {
    if ((q ?? 0) > 0) tamanhos.add(k);
  }
  for (const t of tamanhos) add('tamanho', t);
  return out;
}


interface CampoIndexado {
  campo: CampoBuscaTalao;
  valor: string;
  norm: string;
  tokens: string[];
}

/** Campos da OP já normalizados, calculados UMA vez por OP (a busca roda a cada tecla). */
const CACHE_CAMPOS = new WeakMap<TalaoOp, CampoIndexado[]>();
function camposIndexados(op: TalaoOp): CampoIndexado[] {
  let c = CACHE_CAMPOS.get(op);
  if (!c) {
    c = camposDaOp(op).map((x) => {
      const norm = normalizarBusca(x.valor);
      return { campo: x.campo, valor: x.valor, norm, tokens: tokensCampo(norm) };
    });
    CACHE_CAMPOS.set(op, c);
  }
  return c;
}

/**
 * Termo no formato de código de talão: "06199-T01", "6199-T1" ou "6199-T" (parcial).
 * O nº da OP aceita sem zeros à esquerda; o talão, com 1 ou 2 dígitos.
 */
export function parseTermoTalao(termo: string): { suffix: string; n: number | null } | null {
  const m = /^(\d{1,5})-T(\d{0,2})$/.exec(normalizarBusca(termo));
  if (!m) return null;
  return { suffix: m[1].padStart(5, '0'), n: m[2] ? Number(m[2]) : null };
}

function opTemTalaoDoTermo(op: TalaoOp, p: { suffix: string; n: number | null }): boolean {
  if (!op.op.endsWith(p.suffix)) return false;
  return p.n == null || op.lots.some((l) => l.n === p.n);
}

/** Talões da OP que a busca por código ("06199-T01") deixa de pé; sem código, todos. */
export function lotesDaBusca(op: TalaoOp, lots: Talao[], termo: string): Talao[] {
  const codigos = termosBusca(termo)
    .map(parseTermoTalao)
    .filter((p): p is { suffix: string; n: number | null } => !!p);
  if (!codigos.length) return lots;
  const casam = codigos.filter((p) => op.op.endsWith(p.suffix));
  if (!casam.length) return lots;
  return lots.filter((l) => casam.some((p) => p.n == null || p.n === l.n));
}

export interface SugestaoBusca {
  texto: string;
  campo: CampoBuscaTalao;
  distancia: number;
}

const CAMPO_LABEL: Record<CampoBuscaTalao, string> = {
  pv: 'pedido',
  pedido: 'pedido do cliente',
  op: 'OP',
  ref: 'referência',
  cor: 'cor',
  cliente: 'cliente',
  tamanho: 'tamanho',
  talao: 'talão',
  prestador: 'prestador',
  os: 'OS',
};

export function rotuloCampoBusca(campo: CampoBuscaTalao): string {
  return CAMPO_LABEL[campo];
}

const PRIORIDADE_CAMPO: Record<CampoBuscaTalao, number> = {
  cor: 0, ref: 1, cliente: 2, pv: 3, pedido: 4, op: 5, prestador: 6, os: 7, talao: 8, tamanho: 9,
};

function melhorCasaOp(op: TalaoOp, termo: string): 'exato' | 'parcial' | 'fuzzy' | null {
  const codigo = parseTermoTalao(termo);
  if (codigo) return opTemTalaoDoTermo(op, codigo) ? 'exato' : null;
  const t = normalizarBusca(termo);
  let melhor: 'exato' | 'parcial' | 'fuzzy' | null = null;
  const rank = { exato: 0, parcial: 1, fuzzy: 2 };
  for (const c of camposIndexados(op)) {
    const r = casaNormalizado(t, c.norm, c.tokens);
    if (!r) continue;
    if (!melhor || rank[r] < rank[melhor]) melhor = r;
    if (melhor === 'exato') return 'exato';
  }
  return melhor;
}

function opCasaTodos(op: TalaoOp, termos: string[], aceitarFuzzy: boolean): boolean {
  return termos.every((t) => {
    const r = melhorCasaOp(op, t);
    if (!r) return false;
    if (r === 'fuzzy' && !aceitarFuzzy) return false;
    return true;
  });
}

/** Sugestões de typo a partir dos valores carregados ("Rossdo" → ROSADO). */
export function sugerirBusca(ops: TalaoOp[], termo: string, limite = 3): SugestaoBusca[] {
  const termos = termosBusca(termo);
  if (!termos.length) return [];
  const seen = new Map<string, SugestaoBusca>();
  for (const t of termos) {
    const tol = toleranciaTypo(t);
    // Mesmo termo curto pode sugerir um valor quase igual (ex.: "INL0" → INL01),
    // mas números puros ficam de fora para não confundir "250" com "25".
    if (/^\d+$/.test(t)) continue;
    for (const op of ops) {
      for (const c of camposDaOp(op)) {
        const v = normalizarBusca(c.valor);
        const tokens = [v, ...tokensCampo(c.valor)];
        for (const tok of tokens) {
          if (!tok || tok === t || tok.includes(t) || t.includes(tok) && tok.length >= 3) {
            // Já é match parcial/exato deste token — não sugere.
            if (tok === t || (tok.includes(t) && t.length >= 3)) continue;
          }
          const maxTol = tol || (t.length >= 3 && tok.length >= 4 ? 1 : 0);
          if (!maxTol) continue;
          if (Math.abs(tok.length - t.length) > maxTol) continue;
          const d = distanciaEdicao(t, tok);
          if (d === 0 || d > maxTol) continue;
          const key = `${c.campo}:${tok}`;
          const prev = seen.get(key);
          if (!prev || d < prev.distancia) {
            // Preserva a grafia original quando o valor inteiro coincide.
            const texto = normalizarBusca(c.valor) === tok ? c.valor : tok;
            seen.set(key, { texto, campo: c.campo, distancia: d });
          }
        }
      }
    }
  }
  return [...seen.values()]
    .sort((a, b) => a.distancia - b.distancia || PRIORIDADE_CAMPO[a.campo] - PRIORIDADE_CAMPO[b.campo] || a.texto.localeCompare(b.texto, 'pt-BR'))
    .slice(0, limite);
}

export interface ResultadoBuscaTaloes {
  ops: TalaoOp[];
  modo: 'livre' | 'exato' | 'fuzzy' | 'vazio';
  sugestoes: SugestaoBusca[];
}

/**
 * Filtra OPs pela busca. Primeiro tenta match exato/parcial (sem acento, caixa,
 * substring). Se não houver, aceita typo leve e devolve sugestões
 * ("Você quis dizer ROSADO?").
 */
export function buscarOps(ops: TalaoOp[], termo: string): ResultadoBuscaTaloes {
  const termos = termosBusca(termo);
  if (!termos.length) return { ops, modo: 'livre', sugestoes: [] };
  const exatos = ops.filter((o) => opCasaTodos(o, termos, false));
  if (exatos.length) return { ops: exatos, modo: 'exato', sugestoes: [] };
  const fuzzy = ops.filter((o) => opCasaTodos(o, termos, true));
  const sugestoes = sugerirBusca(ops, termo);
  if (fuzzy.length) return { ops: fuzzy, modo: 'fuzzy', sugestoes };
  return { ops: [], modo: 'vazio', sugestoes };
}

/** Compatível com a busca antiga (só exato/parcial). */
export function filtrarOpsPorBuscaExata(ops: TalaoOp[], termo: string): TalaoOp[] {
  const termos = termosBusca(termo);
  if (!termos.length) return ops;
  return ops.filter((o) => opCasaTodos(o, termos, false));
}

export type StatusTalaoFiltro = 'aguardando' | 'em_andamento' | 'concluido' | 'no_prestador';

export const STATUS_TALAO_LABEL: Record<StatusTalaoFiltro, string> = {
  aguardando: 'Aguardando',
  em_andamento: 'Em andamento',
  concluido: 'Concluído',
  no_prestador: 'No prestador',
};

export type ComplexidadeCabedal = 'simples' | 'complexo';

export const COMPLEXIDADE_LABEL: Record<ComplexidadeCabedal, string> = {
  simples: 'Cabedal simples',
  complexo: 'Cabedal complexo',
};

export function statusTalao(op: TalaoOp, talao: Talao): StatusTalaoFiltro {
  if (talao.cabedal?.status === 'na_rua') return 'no_prestador';
  const s = setorAtual(op, talao);
  if (!s) return 'concluido';
  if (gradeTotal(doneFor(talao, s)) > 0) return 'em_andamento';
  return 'aguardando';
}

/** Cabedal complexo vai ao prestador; simples fica interno. Sem dado, null. */
export function complexidadeOp(op: TalaoOp): ComplexidadeCabedal | null {
  const modos = op.lots.map((l) => l.cabedal?.modo).filter((m): m is 'interno' | 'prestador' => m === 'interno' || m === 'prestador');
  if (modos.some((m) => m === 'prestador')) return 'complexo';
  if (modos.some((m) => m === 'interno')) return 'simples';
  return null;
}

function setoresDaOp(op: TalaoOp): string[] {
  return op.stages.length
    ? op.stages.slice().sort((a, b) => a.order - b.order).map((s) => s.name)
    : [];
}

export function setoresPendentes(op: TalaoOp, talao: Talao): string[] {
  const stages = setoresDaOp(op);
  if (!stages.length) return setorAtual(op, talao) ? [setorAtual(op, talao)!] : [];
  return stages.filter((s) => faltaTotal(talao, s) > 0);
}

export interface FiltrosTaloes {
  cores: string[];
  tamanhos: string[];
  refs: string[];
  pvs: string[];
  pedidos: string[];
  clientes: string[];
  ops: string[];
  setores: string[];
  pendentes: string[];
  status: StatusTalaoFiltro[];
  complexidade: ComplexidadeCabedal[];
  semanas: string[];
  prazos: string[];
  prestadores: string[];
  oss: string[];
}

export function filtrosVazios(): FiltrosTaloes {
  return {
    cores: [], tamanhos: [], refs: [], pvs: [], pedidos: [], clientes: [], ops: [],
    setores: [], pendentes: [], status: [], complexidade: [], semanas: [], prazos: [],
    prestadores: [], oss: [],
  };
}

export function contarFiltrosAtivos(f: FiltrosTaloes): number {
  return (Object.keys(f) as (keyof FiltrosTaloes)[]).reduce((s, k) => s + f[k].length, 0);
}

function tem(lista: string[], valor: string | null | undefined): boolean {
  if (!lista.length) return true;
  const v = (valor ?? '').trim();
  if (!v) return false;
  const n = normalizarBusca(v);
  return lista.some((x) => normalizarBusca(x) === n);
}

function paresDoTamanho(talao: Talao, tamanhos: string[]): number {
  if (!tamanhos.length) return talao.quantity;
  let q = 0;
  for (const t of tamanhos) {
    const key = Object.keys(talao.grade ?? {}).find((k) => k === t || normalizarBusca(k) === normalizarBusca(t));
    if (key) q += talao.grade[key] ?? 0;
  }
  return q;
}

function talaoTemTamanho(talao: Talao, tamanhos: string[]): boolean {
  if (!tamanhos.length) return true;
  return paresDoTamanho(talao, tamanhos) > 0;
}

function talaoPassaFiltrosLot(op: TalaoOp, talao: Talao, f: FiltrosTaloes): boolean {
  if (!talaoTemTamanho(talao, f.tamanhos)) return false;
  if (f.setores.length) {
    const atual = setorAtual(op, talao);
    if (!atual || !f.setores.some((s) => canonicalStage(s) === canonicalStage(atual))) return false;
  }
  if (f.pendentes.length) {
    const pend = setoresPendentes(op, talao);
    if (!f.pendentes.some((s) => pend.some((p) => canonicalStage(p) === canonicalStage(s)))) return false;
  }
  if (f.status.length && !f.status.includes(statusTalao(op, talao))) return false;
  if (f.prestadores.length && !tem(f.prestadores, talao.cabedal?.prestador ?? null)) return false;
  if (f.oss.length && !tem(f.oss, talao.cabedal?.os ?? null)) return false;
  return true;
}

function opPassaFiltrosOp(op: TalaoOp, f: FiltrosTaloes): boolean {
  if (!tem(f.cores, op.color)) return false;
  if (!tem(f.refs, op.ref)) return false;
  if (!tem(f.pvs, op.pv)) return false;
  if (!tem(f.pedidos, op.pedido_cliente)) return false;
  if (!tem(f.clientes, op.client)) return false;
  if (!tem(f.ops, op.op)) return false;
  if (f.complexidade.length) {
    const c = complexidadeOp(op);
    if (!c || !f.complexidade.includes(c)) return false;
  }
  if (!tem(f.semanas, op.billing_week)) return false;
  if (!tem(f.prazos, op.deadline)) return false;
  return true;
}

export interface OpFiltrada {
  op: TalaoOp;
  lots: Talao[];
}

export function aplicarFiltros(ops: TalaoOp[], f: FiltrosTaloes): OpFiltrada[] {
  const out: OpFiltrada[] = [];
  for (const op of ops) {
    if (!opPassaFiltrosOp(op, f)) continue;
    const lots = op.lots.filter((l) => talaoPassaFiltrosLot(op, l, f));
    if (!lots.length) continue;
    out.push({ op, lots });
  }
  return out;
}

export interface OpcaoFiltro {
  valor: string;
  label: string;
  ops: number;
  taloes: number;
  pares: number;
}

export interface OpcoesFiltrosTaloes {
  cores: OpcaoFiltro[];
  tamanhos: OpcaoFiltro[];
  refs: OpcaoFiltro[];
  pvs: OpcaoFiltro[];
  pedidos: OpcaoFiltro[];
  clientes: OpcaoFiltro[];
  ops: OpcaoFiltro[];
  setores: OpcaoFiltro[];
  pendentes: OpcaoFiltro[];
  status: OpcaoFiltro[];
  complexidade: OpcaoFiltro[];
  semanas: OpcaoFiltro[];
  prazos: OpcaoFiltro[];
  prestadores: OpcaoFiltro[];
  oss: OpcaoFiltro[];
}

function cmpNum(a: string, b: string): number {
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb) && a.trim() !== '' && b.trim() !== '') return na - nb;
  return a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' });
}

/** Opções e contagens facetadas: cada grupo ignora o próprio filtro. */
export function opcoesFiltros(ops: TalaoOp[], f: FiltrosTaloes): OpcoesFiltrosTaloes {
  const base = (exceto: (ff: FiltrosTaloes) => FiltrosTaloes) => aplicarFiltros(ops, exceto({ ...f }));

  const porOp = (
    lista: OpFiltrada[],
    valor: (op: TalaoOp) => string | null | undefined,
    label: (v: string) => string = (v) => v,
  ): OpcaoFiltro[] => {
    const map = new Map<string, OpcaoFiltro>();
    for (const { op, lots } of lista) {
      const raw = valor(op);
      const v = (raw ?? '').trim();
      if (!v) continue;
      const key = normalizarBusca(v);
      const row = map.get(key) ?? { valor: v, label: label(v), ops: 0, taloes: 0, pares: 0 };
      row.ops += 1;
      row.taloes += lots.length;
      row.pares += lots.reduce((s, l) => s + l.quantity, 0);
      map.set(key, row);
    }
    return [...map.values()].sort((a, b) => cmpNum(a.label, b.label));
  };

  const porTalao = (
    lista: OpFiltrada[],
    valor: (op: TalaoOp, t: Talao) => string | null | undefined,
    pares?: (op: TalaoOp, t: Talao, valor: string) => number,
    label: (v: string) => string = (v) => v,
  ): OpcaoFiltro[] => {
    const map = new Map<string, OpcaoFiltro & { opIds: Set<string> }>();
    for (const { op, lots } of lista) {
      for (const t of lots) {
        const raw = valor(op, t);
        if (raw == null) continue;
        const values = Array.isArray(raw) ? raw : [raw];
        for (const item of values) {
          const v = String(item ?? '').trim();
          if (!v) continue;
          const key = normalizarBusca(v);
          const row = map.get(key) ?? { valor: v, label: label(v), ops: 0, taloes: 0, pares: 0, opIds: new Set() };
          row.taloes += 1;
          row.pares += pares ? pares(op, t, v) : t.quantity;
          row.opIds.add(op.order_id);
          map.set(key, row);
        }
      }
    }
    return [...map.values()]
      .map(({ opIds, ...r }) => ({ ...r, ops: opIds.size }))
      .sort((a, b) => cmpNum(a.label, b.label));
  };

  const cores = porOp(base((ff) => ({ ...ff, cores: [] })), (o) => o.color);
  const refs = porOp(base((ff) => ({ ...ff, refs: [] })), (o) => o.ref);
  const pvs = porOp(base((ff) => ({ ...ff, pvs: [] })), (o) => o.pv);
  const pedidos = porOp(base((ff) => ({ ...ff, pedidos: [] })), (o) => o.pedido_cliente);
  const clientes = porOp(base((ff) => ({ ...ff, clientes: [] })), (o) => o.client);
  const opsOpts = porOp(base((ff) => ({ ...ff, ops: [] })), (o) => o.op);
  const semanas = porOp(base((ff) => ({ ...ff, semanas: [] })), (o) => o.billing_week);
  const prazos = porOp(
    base((ff) => ({ ...ff, prazos: [] })),
    (o) => o.deadline,
    (v) => formatarPrazo(v),
  );
  const complexidade = porOp(
    base((ff) => ({ ...ff, complexidade: [] })),
    (o) => complexidadeOp(o),
    (v) => COMPLEXIDADE_LABEL[v as ComplexidadeCabedal] ?? v,
  );

  const tamanhosFix = (() => {
    const lista = base((ff) => ({ ...ff, tamanhos: [] }));
    const map = new Map<string, OpcaoFiltro & { opIds: Set<string> }>();
    for (const { op, lots } of lista) {
      for (const t of lots) {
        for (const [k, q] of Object.entries(t.grade ?? {})) {
          if ((q ?? 0) <= 0) continue;
          const key = normalizarBusca(k);
          const row = map.get(key) ?? { valor: k, label: k, ops: 0, taloes: 0, pares: 0, opIds: new Set() };
          row.taloes += 1;
          row.pares += q;
          row.opIds.add(op.order_id);
          map.set(key, row);
        }
      }
    }
    return [...map.values()].map(({ opIds, ...r }) => ({ ...r, ops: opIds.size })).sort((a, b) => cmpNum(a.label, b.label));
  })();

  const setores = porTalao(base((ff) => ({ ...ff, setores: [] })), (op, t) => setorAtual(op, t));
  const pendentes = (() => {
    const lista = base((ff) => ({ ...ff, pendentes: [] }));
    const map = new Map<string, OpcaoFiltro & { opIds: Set<string> }>();
    for (const { op, lots } of lista) {
      for (const t of lots) {
        for (const s of setoresPendentes(op, t)) {
          const key = canonicalStage(s);
          const row = map.get(key) ?? { valor: s, label: s, ops: 0, taloes: 0, pares: 0, opIds: new Set() };
          row.taloes += 1;
          row.pares += faltaTotal(t, s);
          row.opIds.add(op.order_id);
          map.set(key, row);
        }
      }
    }
    return [...map.values()].map(({ opIds, ...r }) => ({ ...r, ops: opIds.size })).sort((a, b) => cmpNum(a.label, b.label));
  })();

  const status = porTalao(
    base((ff) => ({ ...ff, status: [] })),
    (op, t) => statusTalao(op, t),
    undefined,
    (v) => STATUS_TALAO_LABEL[v as StatusTalaoFiltro] ?? v,
  );
  const prestadores = porTalao(base((ff) => ({ ...ff, prestadores: [] })), (_op, t) => t.cabedal?.prestador ?? null);
  const oss = porTalao(base((ff) => ({ ...ff, oss: [] })), (_op, t) => t.cabedal?.os ?? null);

  return {
    cores, tamanhos: tamanhosFix, refs, pvs, pedidos, clientes, ops: opsOpts,
    setores, pendentes, status, complexidade, semanas, prazos, prestadores, oss,
  };
}

export function formatarPrazo(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function paresDoFiltroTamanho(talao: Talao, tamanhos: string[]): number {
  return paresDoTamanho(talao, tamanhos);
}

/** Substitui no termo o typo pela sugestão (Rossdo → ROSADO). */
export function aplicarSugestaoNoTermo(termo: string, sugestao: string): string {
  const partes = termo.split(/(\s+|[/;]+)/);
  let melhorIdx = -1;
  let melhorD = Infinity;
  const alvo = normalizarBusca(sugestao);
  partes.forEach((p, i) => {
    if (/^\s+$/.test(p) || !p) return;
    const d = distanciaEdicao(normalizarBusca(p), alvo);
    if (d < melhorD) { melhorD = d; melhorIdx = i; }
  });
  if (melhorIdx < 0) return sugestao;
  partes[melhorIdx] = sugestao;
  return partes.join('').trim();
}

export const PARAMS_FILTRO_TALAO = [
  'q', 'f_cor', 'f_tam', 'f_ref', 'f_pv', 'f_ped', 'f_cli', 'f_op',
  'f_setor', 'f_pend', 'f_st', 'f_cx', 'f_sem', 'f_prazo', 'f_prest', 'f_os',
] as const;

function listaUrl(params: URLSearchParams, key: string): string[] {
  return (params.get(key) ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

function setLista(params: URLSearchParams, key: string, valores: string[]) {
  if (valores.length) params.set(key, valores.join(','));
  else params.delete(key);
}

export function lerFiltrosDaUrl(params: URLSearchParams): { busca: string; filtros: FiltrosTaloes } {
  const statusRaw = listaUrl(params, 'f_st') as StatusTalaoFiltro[];
  const status = statusRaw.filter((s): s is StatusTalaoFiltro => s in STATUS_TALAO_LABEL);
  const cxRaw = listaUrl(params, 'f_cx') as ComplexidadeCabedal[];
  const complexidade = cxRaw.filter((s): s is ComplexidadeCabedal => s in COMPLEXIDADE_LABEL);
  return {
    busca: params.get('q') ?? '',
    filtros: {
      cores: listaUrl(params, 'f_cor'),
      tamanhos: listaUrl(params, 'f_tam'),
      refs: listaUrl(params, 'f_ref'),
      pvs: listaUrl(params, 'f_pv'),
      pedidos: listaUrl(params, 'f_ped'),
      clientes: listaUrl(params, 'f_cli'),
      ops: listaUrl(params, 'f_op'),
      setores: listaUrl(params, 'f_setor'),
      pendentes: listaUrl(params, 'f_pend'),
      status,
      complexidade,
      semanas: listaUrl(params, 'f_sem'),
      prazos: listaUrl(params, 'f_prazo'),
      prestadores: listaUrl(params, 'f_prest'),
      oss: listaUrl(params, 'f_os'),
    },
  };
}

export function escreverFiltrosNaUrl(params: URLSearchParams, busca: string, filtros: FiltrosTaloes): void {
  const q = busca.trim();
  if (q) params.set('q', q); else params.delete('q');
  setLista(params, 'f_cor', filtros.cores);
  setLista(params, 'f_tam', filtros.tamanhos);
  setLista(params, 'f_ref', filtros.refs);
  setLista(params, 'f_pv', filtros.pvs);
  setLista(params, 'f_ped', filtros.pedidos);
  setLista(params, 'f_cli', filtros.clientes);
  setLista(params, 'f_op', filtros.ops);
  setLista(params, 'f_setor', filtros.setores);
  setLista(params, 'f_pend', filtros.pendentes);
  setLista(params, 'f_st', filtros.status);
  setLista(params, 'f_cx', filtros.complexidade);
  setLista(params, 'f_sem', filtros.semanas);
  setLista(params, 'f_prazo', filtros.prazos);
  setLista(params, 'f_prest', filtros.prestadores);
  setLista(params, 'f_os', filtros.oss);
}

/** Troca só os params de filtro, preservando aba/previa/pv/op etc. */
export function mesclarFiltrosNaUrl(atual: URLSearchParams, busca: string, filtros: FiltrosTaloes): URLSearchParams {
  const n = new URLSearchParams(atual);
  escreverFiltrosNaUrl(n, busca, filtros);
  return n;
}
