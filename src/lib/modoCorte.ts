import { canonicalStage, doneFor, faltaOp, faltaTotal, sortSizes, type Grade, type TalaoOp } from '@/lib/taloes';
import {
  distribuirFichas, distribuirPorTaloes, fichasFaltando, opPassaPeloSetor, saldoPorRefCor,
  type ParteLancamento, type SaldoRefCor,
} from '@/lib/gestaoLancamento';
import { resolveSheetFacas, type FacaBoundary, type KnifeBucket } from '@/lib/knifeFacas';

/** Setores do Modo corte (na ordem da fábrica). */
export const SETORES_CORTE = ['Palmilha · Fibra', 'Palmilha · Forração', 'Corte Cabedal', 'Corte de Tiras'] as const;

/** Setores que lançam por faixa P/M/G (navalha no corte; faixa na Costura Cabedal). A grade é só conferência. */
export function setorPorFaca(setor: string): boolean {
  const k = canonicalStage(setor);
  return k === canonicalStage('Corte Cabedal')
    || k === canonicalStage('Corte de Tiras')
    || k === canonicalStage('Costura Cabedal');
}

export function ehCosturaCabedal(setor: string): boolean {
  return canonicalStage(setor) === canonicalStage('Costura Cabedal');
}

/** Agrupa os números da grade em Pequeno/Médio/Grande, só para lançar. Não grava cadastro na ficha. */
export function faixasDaGrade(numeros: string[]): KnifeBucket[] | null {
  const ks = sortSizes(numeros.map((n) => String(n)).filter(Boolean));
  if (!ks.length) return null;
  if (ks.length === 1) return [{ label: 'Pequeno', sizes: ks }];
  if (ks.length === 2) return [{ label: 'Pequeno', sizes: [ks[0]] }, { label: 'Grande', sizes: [ks[1]] }];
  const n = ks.length;
  const base = Math.floor(n / 3);
  const resto = n - base * 3;
  const nP = base + (resto > 0 ? 1 : 0);
  const nM = base + (resto > 1 ? 1 : 0);
  const i1 = nP;
  const i2 = nP + nM;
  return [
    { label: 'Pequeno', sizes: ks.slice(0, i1) },
    { label: 'Médio', sizes: ks.slice(i1, i2) },
    { label: 'Grande', sizes: ks.slice(i2) },
  ].filter((b) => b.sizes.length);
}

export function ehSetorCorte(setor: string): boolean {
  return SETORES_CORTE.some((s) => canonicalStage(s) === canonicalStage(setor));
}

/** Cadastro de navalhas por setor, numa referência. */
export interface FacasDaRef {
  /** Corte Cabedal (e Costura Cabedal): null = herda o padrão global P/M/G. */
  cabedal?: KnifeBucket[] | null;
  /** Corte de Tiras: null = sem cadastro, lança número a número (NÃO herda o padrão do Cabedal). */
  tiras?: KnifeBucket[] | null;
}

/** Facas da ref (override da ficha ou padrão global), só com os números da linha. */
export function facasDaLinha(
  numeros: string[],
  override: KnifeBucket[] | null | undefined,
  padrao: FacaBoundary[] | null | undefined,
): KnifeBucket[] | null {
  const b = resolveSheetFacas(override, padrao, numeros);
  if (!b) return null;
  const set = new Set(numeros);
  const out = b.map((x) => ({ ...x, sizes: x.sizes.filter((s) => set.has(String(s))) })).filter((x) => x.sizes.length);
  return out.length ? out : null;
}

const CHAVE_CABEDAL = 'Corte Cabedal';
const CHAVE_TIRAS = 'Corte de Tiras';

function ehTiras(setor: string): boolean {
  return canonicalStage(setor) === canonicalStage(CHAVE_TIRAS);
}

/** Navalhas do setor: Cabedal herda o padrão global; Tiras só usa o cadastro próprio. */
export function facasDoSetor(
  setor: string,
  numeros: string[],
  cadastro: FacasDaRef | null | undefined,
  padrao: FacaBoundary[] | null | undefined,
): KnifeBucket[] | null {
  if (!setorPorFaca(setor)) return null;
  if (ehTiras(setor)) {
    // Sem cadastro (null/undefined) ou []: não herda o P/M/G do Cabedal.
    const own = cadastro?.tiras;
    if (!Array.isArray(own) || own.length === 0) return null;
    return facasDaLinha(numeros, own, null);
  }
  const daFicha = facasDaLinha(numeros, cadastro?.cabedal, padrao);
  if (daFicha) return daFicha;
  // [] na ficha é opt-out explícito (número a número). Sem cadastro e sem padrão: propõe faixas pela grade, sem gravar.
  if (ehCosturaCabedal(setor) && !Array.isArray(cadastro?.cabedal)) return faixasDaGrade(numeros);
  return null;
}

function chaveFacas(b: KnifeBucket[]): string {
  return b.map((x) => `${x.label}:${x.sizes.join(',')}`).join('|');
}

/**
 * Se todos os setores marcados lançam por navalha e compartilham o mesmo mapeamento,
 * devolve essas facas (um teclado só). Caso contrário, null → número a número / fichas.
 */
export function facasComuns(
  setores: string[],
  numeros: string[],
  cadastro: FacasDaRef | null | undefined,
  padrao: FacaBoundary[] | null | undefined,
): KnifeBucket[] | null {
  if (!setores.length || !setores.every(setorPorFaca)) return null;
  const listas = setores.map((s) => facasDoSetor(s, numeros, cadastro, padrao));
  if (listas.some((l) => !l?.length)) return null;
  const k0 = chaveFacas(listas[0]!);
  if (!listas.every((l) => chaveFacas(l!) === k0)) return null;
  return listas[0]!;
}

/** Quantidade de uma faca → por número, proporcional ao que falta (maiores restos), sem passar da falta. */
export function distribuirFaca(falta: Grade, sizes: string[], qtd: number): Grade {
  const ks = sortSizes(sizes).filter((k) => (falta[k] ?? 0) > 0);
  const total = ks.reduce((s, k) => s + (falta[k] ?? 0), 0);
  let resto = Math.max(0, Math.min(Math.trunc(qtd) || 0, total));
  const out: Grade = {};
  if (!resto || !total) return out;
  const base = ks.map((k) => {
    const exato = ((falta[k] ?? 0) * resto) / total;
    return { k, n: Math.floor(exato), r: exato - Math.floor(exato) };
  });
  let usado = base.reduce((s, x) => s + x.n, 0);
  for (const x of [...base].sort((a, b) => b.r - a.r)) {
    if (usado >= resto) break;
    if (x.n < (falta[x.k] ?? 0)) { x.n += 1; usado += 1; }
  }
  for (const x of base) if (x.n > 0) out[x.k] = x.n;
  resto -= usado;
  return out;
}

/** Coluna da quantidade: Cortei no corte, Costurei na Costura Cabedal, Lancei nos demais. */
export function rotuloQuantidadeLancamento(setores: string[]): string {
  if (setores.length > 0 && setores.every(ehSetorCorte)) return 'Cortei';
  if (setores.length > 0 && setores.every(ehCosturaCabedal)) return 'Costurei';
  return 'Lancei';
}

export type ModoEntrada = 'fichas' | 'numeros';

export interface PlanoSetor {
  setor: string;
  linha: SaldoRefCor | null;
  partes: ParteLancamento[];
  pares: number;
  erro: string | null;
  /** Setor marcado, mas esta ref/cor não passa por ele: não entra no lote. */
  pulado?: boolean;
  aviso?: string;
  /** Os talões passavam do saldo do setor no banco: só o saldo restante entra. */
  limitado?: {
    pedido: number;
    lanca: number;
    /** Pares que o banco fecha como "já lançados antes dos talões" (sem somar no setor). */
    fecha: number;
    antigos: number;
    /** Só para a prévia: o que entra no setor e o que só fecha o talão (por parte do pedido). */
    partesLanca: ParteLancamento[];
    partesFecha: ParteLancamento[];
  };
}

function chaveRefOp(op: TalaoOp): string {
  const ref = (op.ref ?? '—').trim() || '—';
  const color = (op.color ?? '—').trim().toUpperCase() || '—';
  return `${ref}|${color}`;
}

/** Planeja o mesmo lançamento em cada setor marcado, validando o saldo de cada um separadamente.
 *  Setor fora do roteiro desta ref/cor é pulado (aviso), sem bloquear os demais. */
/** Setores por faixa (navalha/Costura): o banco aplica a regra própria de faixas e NÃO limita ao saldo. */
function setorPorFaixaNoBanco(setor: string): boolean {
  const k = canonicalStage(setor);
  return k === canonicalStage('Corte Cabedal') || k === canonicalStage('Costura Cabedal');
}

const somaGrade = (g: Grade) => Object.values(g).reduce((a, b) => a + b, 0);

/** Reduz uma grade a `alvo` pares (maior resto), sem passar do que cada número tinha. */
function reduzirGrade(g: Grade, alvo: number): Grade {
  const total = somaGrade(g);
  if (alvo >= total) return { ...g };
  if (alvo <= 0) return {};
  const base = Object.entries(g).filter(([, v]) => v > 0).map(([k, v]) => {
    const exato = (v * alvo) / total;
    return { k, v, n: Math.min(v, Math.floor(exato)), resto: exato - Math.floor(exato) };
  });
  let falta = alvo - base.reduce((s, x) => s + x.n, 0);
  for (const x of [...base].sort((a, b) => b.resto - a.resto || a.k.localeCompare(b.k, undefined, { numeric: true }))) {
    if (falta <= 0) break;
    if (x.n < x.v) { x.n += 1; falta -= 1; }
  }
  const out: Grade = {};
  for (const x of base) if (x.n > 0) out[x.k] = x.n;
  return out;
}

const comUnidadePares = (n: number) => `${n} ${n === 1 ? 'par' : 'pares'}`;

/** "20 fichas" quando dá certinho; senão pares. */
function textoFecha(pares: number, paresPorFicha = 0): { curto: string; fechadas: string } {
  if (paresPorFicha > 0 && pares % paresPorFicha === 0) {
    const f = pares / paresPorFicha;
    const u = f === 1 ? 'ficha' : 'fichas';
    return { curto: `${f} ${u}`, fechadas: `${f} ${u} ${f === 1 ? 'fechada' : 'fechadas'}` };
  }
  return { curto: comUnidadePares(pares), fechadas: `${comUnidadePares(pares)} ${pares === 1 ? 'fechado' : 'fechados'}` };
}

export interface AjusteSaldo {
  /** O que entra no setor (talões inteiros que couberem, o último parcial). */
  partes: ParteLancamento[];
  /** O excedente: pares que só fecham o talão (já lançados antes dos talões). */
  fechar: ParteLancamento[];
  /** Pares pedidos (soma dos talões) e pares que entram (saldo restante da etapa). */
  pedido: number;
  lanca: number;
  /** Pares já lançados antes dos talões (saíram do saldo da etapa sem número de talão). */
  antigos: number;
}

/**
 * O banco só aceita o que ainda falta na etapa da OP. Se os talões somam mais (parte do setor foi lançada
 * antes dos talões, sem número), lança só o saldo restante: talões inteiros na ordem enquanto couberem,
 * o último parcial, o resto fora. Mesma regra do banco (apontar_talao_lote com limite ao saldo).
 * Devolve null quando tudo cabe ou quando o setor lança por faixa (aí o banco decide).
 */
export function ajustarAoSaldoDoBanco(partes: ParteLancamento[], setor: string): AjusteSaldo | null {
  if (setorPorFaixaNoBanco(setor)) return null;
  const porOp = new Map<string, { op: TalaoOp; partes: ParteLancamento[] }>();
  for (const p of partes) {
    const atual = porOp.get(p.op.order_id) ?? { op: p.op, partes: [] };
    atual.partes.push(p);
    porOp.set(p.op.order_id, atual);
  }
  const final: ParteLancamento[] = [];
  const fechar: ParteLancamento[] = [];
  let pedido = 0;
  let lanca = 0;
  let antigos = 0;
  let cortou = false;
  for (const { op, partes: ps } of porOp.values()) {
    const doOp = ps.reduce((s, p) => s + somaGrade(p.sizes), 0);
    const saldoBanco = Math.max(0, faltaOp(op, setor));
    pedido += doOp;
    if (doOp <= saldoBanco) { final.push(...ps); lanca += doOp; continue; }
    cortou = true;
    const saldoTaloes = op.lots.reduce((s, l) => s + faltaTotal(l, setor), 0);
    antigos += Math.max(0, saldoTaloes - saldoBanco);
    let resta = saldoBanco;
    for (const p of ps) {
      const n = somaGrade(p.sizes);
      const sizes = resta <= 0 ? {} : n <= resta ? p.sizes : reduzirGrade(p.sizes, resta);
      const usado = somaGrade(sizes);
      if (usado > 0) { final.push({ ...p, sizes }); resta -= usado; lanca += usado; }
      const sobra: Grade = {};
      for (const [k, v] of Object.entries(p.sizes)) {
        const resto = v - (sizes[k] ?? 0);
        if (resto > 0) sobra[k] = resto;
      }
      if (somaGrade(sobra) > 0) fechar.push({ ...p, sizes: sobra });
    }
  }
  return cortou ? { partes: final, fechar, pedido, lanca, antigos } : null;
}

export function planejarLote(args: {
  ops: TalaoOp[];
  refKey: string;
  setores: string[];
  modo: ModoEntrada;
  fichas: number;
  porNumero: Grade;
  /** Pares de 1 ficha (só para escrever "20 fichas" no resumo). */
  paresPorFicha?: number;
}): PlanoSetor[] {
  const opsDaRef = args.ops.filter((op) => chaveRefOp(op) === args.refKey);
  return args.setores.map((setor) => {
    const linha = saldoPorRefCor(args.ops, setor).find((l) => l.key === args.refKey) ?? null;
    if (!linha) {
      const noRoteiro = opsDaRef.length > 0 && !opsDaRef.some((op) => opPassaPeloSetor(op, setor));
      if (noRoteiro) {
        return {
          setor, linha: null, partes: [], pares: 0, erro: null, pulado: true,
          aviso: `Fora do roteiro nesta ref — não entra neste lançamento.`,
        };
      }
      return { setor, linha: null, partes: [], pares: 0, erro: `Nada pendente em ${setor} para esta ref/cor.` };
    }
    try {
      const partes = args.modo === 'fichas'
        ? distribuirFichas(linha.itens, args.fichas)
        : distribuirPorTaloes(linha.itens, args.porNumero);
      const pares = partes.reduce((s, p) => s + Object.values(p.sizes).reduce((a, b) => a + b, 0), 0);
      if (!pares) return { setor, linha, partes, pares, erro: 'Nada para lançar.' };
      const ajuste = ajustarAoSaldoDoBanco(partes, setor);
      if (!ajuste) return { setor, linha, partes, pares, erro: null };
      const fecha = ajuste.pedido - ajuste.lanca;
      const txtFecha = textoFecha(fecha, args.modo === 'fichas' ? args.paresPorFicha : 0);
      const aviso = ajuste.lanca <= 0
        ? `${setor}: ${txtFecha.fechadas} — pares já lançados antes dos talões. Nenhum par é somado ao setor.`
        : `${setor}: lança ${comUnidadePares(ajuste.lanca)} e fecha ${txtFecha.curto} (${comUnidadePares(fecha)} já lançados antes dos talões, sem somar no setor).`;
      // O banco recebe o pedido inteiro e decide: o que cabe no saldo entra, o excedente fecha o talão.
      return {
        setor, linha, partes, pares: ajuste.pedido, erro: null,
        limitado: { pedido: ajuste.pedido, lanca: ajuste.lanca, fecha, antigos: ajuste.antigos, partesLanca: ajuste.partes, partesFecha: ajuste.fechar },
        aviso,
      };
    } catch (e) {
      const extra = args.modo === 'fichas' ? ` (faltam ${fichasFaltando(linha)} fichas)` : '';
      return { setor, linha, partes: [], pares: 0, erro: `${(e as Error).message}${extra}` };
    }
  });
}

/** O que foi gravado num lançamento (para Desfazer). */
export interface RegistroLancamento {
  /** Lote gravado no banco (Desfazer do operador exige o lote do próprio último lançamento). */
  batchId?: string;
  quando: string;
  refLabel: string;
  itens: { lotId: string; codigo: string; setor: string; sizes: Grade }[];
}

/** Prévia: estorna localmente (subtrai do feito). */
export function estornarLocal(ops: TalaoOp[], lotId: string, setor: string, sizes: Grade): TalaoOp[] {
  const key = canonicalStage(setor);
  return ops.map((op) => {
    const lot = op.lots.find((l) => l.id === lotId);
    if (!lot) return op;
    const done = { ...doneFor(lot, setor) };
    let tot = 0;
    for (const [k, v] of Object.entries(sizes)) {
      const n = Math.min(done[k] ?? 0, Math.abs(v));
      done[k] = (done[k] ?? 0) - n;
      tot += n;
    }
    const doneKey = Object.keys(lot.done).find((k) => canonicalStage(k) === key) ?? setor;
    const lots = op.lots.map((l) => (l.id === lotId ? { ...l, done: { ...l.done, [doneKey]: done } } : l));
    const stages = op.stages.map((s) => (canonicalStage(s.name) === key ? { ...s, processed: Math.max(0, s.processed - tot) } : s));
    return { ...op, lots, stages };
  });
}

const LS_SETORES = 'gestao.modoCorte.setores';
export function lembrarSetores(setores: string[]): void {
  try { localStorage.setItem(LS_SETORES, JSON.stringify(setores)); } catch { /* sem storage */ }
}
export function setoresLembrados(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(LS_SETORES) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch { return []; }
}
