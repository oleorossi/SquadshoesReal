/**
 * Modelo só-talão: o talão é a única unidade controlada no sistema.
 *
 * O corrugado (12/15/18 pares) continua sendo a caixinha física da Palmilha,
 * mas NÃO tem código nem registro: só aparece como texto ("corrugado 03/10")
 * na etiqueta Elgin, que leva o CÓDIGO DO TALÃO.
 *
 * Divisão (mesma regra da Palmilha): o tamanho do corrugado vem da OP
 * (`resolveFicha`), cada talão é dividido em corrugados cheios e o último sai
 * menor quando sobra par. Grade "musical" (toda numeração divide pelo nº de
 * corrugados) → todos iguais; senão, preenche em ordem de numeração.
 *
 * Só leitura: nada aqui grava no banco.
 */
import { resolveFicha } from '@/components/production/worksheet/fichaSize';
import { canonicalStage, codigoTalao, gradeTotal, nomeSetorCanonico, sortSizes, type Grade, type Talao, type TalaoOp } from '@/lib/taloes';

export interface CorrugadoDoTalao {
  /** 1..total, dentro do talão. */
  n: number;
  total: number;
  pares: number;
  grade: Grade;
  /** Último corrugado menor (sobra do talão). */
  sobra: boolean;
}

function limpar(grade: Grade | null | undefined): Grade {
  const out: Grade = {};
  for (const [k, v] of Object.entries(grade ?? {})) {
    const n = Math.floor(Number(v) || 0);
    if (n > 0 && !k.startsWith('_')) out[k] = n;
  }
  return out;
}

/** Pares por corrugado da OP (12/15/18), pela regra atual da Palmilha. */
export function corrugadoDaOp(op: Pick<TalaoOp, 'quantity' | 'grade'>): number {
  const total = Number(op.quantity) || gradeTotal(op.grade);
  return resolveFicha(total, op.grade).corrugado || 12;
}

/** Divide a grade de UM talão em corrugados (último menor quando sobra). */
export function corrugadosDoTalao(gradeTalao: Grade | null | undefined, corrugado: number): CorrugadoDoTalao[] {
  const g = limpar(gradeTalao);
  const c = Math.floor(Number(corrugado) || 0);
  const total = gradeTotal(g);
  if (total <= 0 || c <= 0) return [];
  const cheios = Math.floor(total / c);
  const resto = total % c;
  const sizes = sortSizes(Object.keys(g));

  // Grade musical: cada numeração divide pelo nº de corrugados → fatias iguais.
  if (resto === 0 && cheios > 0 && sizes.every((s) => g[s] % cheios === 0)) {
    const fatia: Grade = {};
    for (const s of sizes) fatia[s] = g[s] / cheios;
    return Array.from({ length: cheios }, (_, i) => ({
      n: i + 1, total: cheios, pares: c, grade: { ...fatia }, sobra: false,
    }));
  }

  // Irregular: enche corrugado por corrugado em ordem de numeração.
  const n = cheios + (resto > 0 ? 1 : 0);
  const out: CorrugadoDoTalao[] = [];
  let atual: Grade = {};
  let soma = 0;
  const fechar = () => {
    out.push({ n: out.length + 1, total: n, pares: soma, grade: atual, sobra: soma < c });
    atual = {};
    soma = 0;
  };
  for (const s of sizes) {
    let falta = g[s];
    while (falta > 0) {
      const cabe = Math.min(falta, c - soma);
      atual[s] = (atual[s] ?? 0) + cabe;
      soma += cabe;
      falta -= cabe;
      if (soma === c) fechar();
    }
  }
  if (soma > 0) fechar();
  return out;
}

export function corrugadosDoTalaoDaOp(op: TalaoOp, talao: Pick<Talao, 'grade'>): CorrugadoDoTalao[] {
  return corrugadosDoTalao(talao.grade, corrugadoDaOp(op));
}

export interface GrupoFichas {
  /** Grade de UMA ficha deste grupo. */
  grade: Grade;
  pares: number;
  /** Quantas fichas iguais a esta no talão. */
  qtd: number;
}

export interface ResumoFichasTalao {
  /** Nº de fichas (corrugados) no talão. */
  fichas: number;
  /** Pares do corrugado da OP (12/15/18). */
  corrugado: number;
  /** Fichas agrupadas por grade (1 grupo quando a grade é musical). */
  grupos: GrupoFichas[];
}

/** Resumo das fichas de um talão para impressão: "10 fichas de 12" + grade de cada ficha. */
export function resumoFichasDoTalao(op: TalaoOp, talao: Pick<Talao, 'grade'>): ResumoFichasTalao {
  const corrugado = corrugadoDaOp(op);
  const lista = corrugadosDoTalao(talao.grade, corrugado);
  const grupos: GrupoFichas[] = [];
  const idx = new Map<string, number>();
  for (const c of lista) {
    const sizes = sortSizes(Object.keys(c.grade));
    const chave = sizes.map((s) => `${s}:${c.grade[s]}`).join('|');
    const i = idx.get(chave);
    if (i === undefined) {
      idx.set(chave, grupos.length);
      grupos.push({ grade: { ...c.grade }, pares: c.pares, qtd: 1 });
    } else {
      grupos[i].qtd += 1;
    }
  }
  return { fichas: lista.length, corrugado, grupos };
}

/** "1-1-1-1-2-2-1-1-1-1" na ordem das numerações do talão (0 onde a ficha não tem o número). */
export function textoGradeFicha(grade: Grade, sizes: string[]): string {
  return sizes.map((s) => String(grade[s] ?? 0)).join('-');
}

/** "10 fichas de 12" / "1 ficha de 15". */
export function rotuloFichas(fichas: number, corrugado: number): string {
  return `${fichas} ${fichas === 1 ? 'ficha' : 'fichas'} de ${corrugado}`;
}

/** Texto do corrugado na etiqueta: "03/10". */
export function rotuloCorrugado(n: number, total: number): string {
  return `${String(n).padStart(2, '0')}/${String(total).padStart(2, '0')}`;
}

/** Setores que recebem o cartão A4 do talão (vai dentro da caixa). */
export const SETORES_CARTAO_A4 = ['Costura Cabedal', 'Aviamento'] as const;
export type SetorCartaoA4 = (typeof SETORES_CARTAO_A4)[number];

/** Destino impresso no cartão A4 (para onde a caixa vai depois). */
export const DESTINO_CARTAO_A4: Record<SetorCartaoA4, string> = {
  'Costura Cabedal': 'Aviamento',
  Aviamento: 'Colagem',
};

export const CARTOES_A4_POR_FOLHA = 6;

function temSetor(op: Pick<TalaoOp, 'stages'>, pred: (canon: string, nome: string) => boolean): boolean {
  return (op.stages ?? []).some((st) => pred(canonicalStage(st.name), nomeSetorCanonico(st.name)));
}

/** A OP passa pela Palmilha (Fibra/Forração/Acabamento Palmilha)? */
export function opTemPalmilha(op: Pick<TalaoOp, 'stages'>): boolean {
  return temSetor(op, (canon, nome) => nome.startsWith('Palmilha') || nome === 'Acabamento Palmilha' || canon.includes('palmilha'));
}

/** Setores de cartão A4 que a OP percorre, na ordem do fluxo. */
export function setoresCartaoA4(op: Pick<TalaoOp, 'stages'>): SetorCartaoA4[] {
  return SETORES_CARTAO_A4.filter((s) => temSetor(op, (_c, nome) => nome === s));
}

export interface CartaoA4Talao {
  op: TalaoOp;
  talao: Talao;
  codigo: string;
  setor: SetorCartaoA4;
  destino: string;
}

/** Cartões A4 de uma lista de talões: 1 por talão × setor (Costura Cabedal, Aviamento). */
export function cartoesA4(itens: Array<{ op: TalaoOp; talao: Talao }>): CartaoA4Talao[] {
  const out: CartaoA4Talao[] = [];
  for (const { op, talao } of itens) {
    for (const setor of setoresCartaoA4(op)) {
      out.push({ op, talao, codigo: codigoTalao(op.op, talao.n), setor, destino: DESTINO_CARTAO_A4[setor] });
    }
  }
  return out;
}

export function folhasDeCartoes<T>(cartoes: readonly T[], porFolha = CARTOES_A4_POR_FOLHA): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < cartoes.length; i += porFolha) out.push(cartoes.slice(i, i + porFolha) as T[]);
  return out;
}
