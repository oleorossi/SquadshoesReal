/**
 * Etiqueta Elgin do corrugado da Palmilha — modelo só-talão.
 *
 * Mesma mídia da L42 Pro (2 × 50 × 30 mm, vão 6 mm, página 106 × 30), mas cada
 * metade é UM corrugado: esquerda = corrugado k, direita = corrugado k+1.
 * O código impresso é o do TALÃO (06199-T03). O nº do corrugado ("03/10") é só
 * texto: sem código próprio, sem código de barras, sem registro no banco.
 */
import { zplField } from '@/lib/printLabels';
import {
  ELGIN_FARDO_LABEL_W_DOTS as LABEL_W,
  ELGIN_FARDO_PAGE_H_DOTS as PAGE_H,
  ELGIN_FARDO_PAGE_W_DOTS as PAGE_W,
  ELGIN_FARDO_RIGHT_X_DOTS as RIGHT_X,
} from '@/lib/etiquetaFardoElgin';
import { codigoTalao, sortSizes, type Grade, type Talao, type TalaoOp } from '@/lib/taloes';
import { corrugadosDoTalaoDaOp, rotuloCorrugado } from '@/lib/talaoCorrugados';

export interface EtiquetaTalaoCorrugado {
  /** Código do talão (06199-T03) — o único código da etiqueta. */
  talao: string;
  /** Corrugado n de total dentro do talão (texto). */
  n: number;
  total: number;
  pares: number;
  sobra: boolean;
  grade: Grade;
  op: string;
  pv: string;
  ref: string;
  cor: string;
}

export function etiquetasDoTalao(op: TalaoOp, talao: Talao): EtiquetaTalaoCorrugado[] {
  const codigo = codigoTalao(op.op, talao.n);
  return corrugadosDoTalaoDaOp(op, talao).map((c) => ({
    talao: codigo,
    n: c.n,
    total: c.total,
    pares: c.pares,
    sobra: c.sobra,
    grade: c.grade,
    op: op.op,
    pv: op.pv,
    ref: op.ref ?? '',
    cor: op.color ?? '',
  }));
}

/** Pares de etiquetas por avanço (esquerda/direita). Ímpar → a última direita fica em branco. */
export function paresDeEtiquetas<T>(labels: readonly T[]): Array<[T, T | null]> {
  const out: Array<[T, T | null]> = [];
  for (let i = 0; i < labels.length; i += 2) out.push([labels[i], labels[i + 1] ?? null]);
  return out;
}

const FH = '^FH_';
function fd(value: unknown, max: number): string {
  return `${FH}^FD${zplField(value, max)}^FS`;
}

/** Comandos de UMA etiqueta 50×30 começando em x0 (dots). */
export function comandosEtiqueta(l: EtiquetaTalaoCorrugado, x0: number): string[] {
  const w = LABEL_W;
  const corr = `CORRUGADO ${rotuloCorrugado(l.n, l.total)}${l.sobra ? ' SOBRA' : ''}`;
  const sizes = sortSizes(Object.keys(l.grade));
  const cols = [...sizes, 'T'];
  const vals = [...sizes.map((s) => String(l.grade[s] ?? 0)), String(l.pares)];
  const cell = Math.floor((w - 20) / Math.max(1, cols.length));
  const gy = 150;
  const cmds: string[] = [
    `^FO${x0},0^GB${w},30,30^FS`,
    `^FO${x0 + 10},6^FR^A0N,22,18${fd('PALMILHA', 12)}`,
    `^FO${x0},6^FB${w - 10},1,0,R,0^FR^A0N,22,18${fd(corr, 26)}`,
    `^FO${x0},38^FB${w},1,0,C,0^A0N,62,50${fd(l.talao, 16)}`,
    `^FO${x0},104^FB${w},1,0,C,0^A0N,20,17${fd(`${l.ref}  ${l.cor}`.trim(), 40)}`,
    `^FO${x0},126^FB${w},1,0,C,0^A0N,18,15${fd(`${l.pv}  ${l.op}`, 40)}`,
  ];
  cols.forEach((c, i) => {
    const x = x0 + 10 + i * cell;
    const tot = c === 'T';
    cmds.push(
      `^FO${x},${gy}^GB${cell},16,${tot ? 16 : 1}^FS`,
      `^FO${x},${gy + 2}^FB${cell},1,0,C,0${tot ? '^FR' : ''}^A0N,13,11${fd(c, 3)}`,
      `^FO${x},${gy + 16}^GB${cell},26,${tot ? 26 : 1}^FS`,
      `^FO${x},${gy + 20}^FB${cell},1,0,C,0${tot ? '^FR' : ''}^A0N,20,17${fd(vals[i], 4)}`,
    );
  });
  cmds.push(`^FO${x0},${gy + 52}^FB${w},1,0,C,0^A0N,26,22${fd(`${l.pares} PARES`, 14)}`);
  return cmds;
}

/** Um ^XA…^XZ por avanço (2 corrugados lado a lado). */
export function zplParEtiquetas(esq: EtiquetaTalaoCorrugado, dir: EtiquetaTalaoCorrugado | null): string {
  return [
    '^XA', '^CI28', `^PW${PAGE_W}`, `^LL${PAGE_H}`, '^LH0,0', '^LT0', '^LS0', '^PR4', '^MD20', '^MNY', '^MMT', '^FWN',
    ...comandosEtiqueta(esq, 0),
    ...(dir ? comandosEtiqueta(dir, RIGHT_X) : []),
    '^PQ1,0,1,Y', '^XZ', '',
  ].join('\n');
}

export function zplEtiquetasTalao(labels: readonly EtiquetaTalaoCorrugado[]): string {
  return paresDeEtiquetas(labels).map(([a, b]) => zplParEtiquetas(a, b)).join('');
}

export function nomeArquivoZplTalao(alvo: string): string {
  const slug = String(alvo || 'talao').trim().replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'talao';
  return `Etiquetas_Talao_${slug}_106x30.zpl`;
}
