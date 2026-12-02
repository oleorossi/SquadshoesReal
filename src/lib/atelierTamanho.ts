/**
 * Cabedal no Ateliê por TAMANHO (P/M/G da ficha técnica), não por numeração.
 *
 * As faixas vêm da mesma regra da ficha de acompanhamento e do talão de setor:
 * navalhas do Cabedal da ficha (technical_sheets.knife_size_ranges) ou o padrão
 * global knife_facas_default. Ficha com uma faixa só (ou sem faixa) → só o total.
 *
 * O banco continua guardando a grade por numeração (atelier_job_parts.grade):
 * o que a pessoa digita por tamanho é repartido nas numerações daquele tamanho,
 * proporcional ao saldo de cada uma (maior resto). Tamanho cheio = numerações
 * cheias, sem arredondamento.
 */
import { apportionIntegers, gradeSizeKeys, gradeTotal, type SizeGrade } from '@/lib/atelierSplit';
import { facasDaLinha } from '@/lib/modoCorte';
import type { FacaBoundary, KnifeBucket } from '@/lib/knifeFacas';

export interface TamanhoBucket {
  /** P, M, G… ou "Pares" quando a ficha tem um tamanho só. */
  label: string;
  /** Numerações deste tamanho (ordem crescente). */
  sizes: string[];
}

export type TamanhoGrade = Record<string, number>;

export const TAMANHO_TOTAL = 'Pares';
export const TAMANHO_OUTROS = 'Outros';

function sortTamanhoSizes(sizes: string[]): string[] {
  return [...sizes].sort((a, b) => {
    if (a === 'pares') return 1;
    if (b === 'pares') return -1;
    return parseInt(a, 10) - parseInt(b, 10);
  });
}

/** Tamanhos da linha. Sem faixa ou com uma só → um balde "Pares" com todas as numerações. */
export function tamanhoBuckets(
  numeros: string[],
  override: KnifeBucket[] | null | undefined,
  padrao: FacaBoundary[] | null | undefined,
): TamanhoBucket[] {
  const nums = numeros.filter((n) => n !== 'pares');
  const all = [...nums, ...numeros.filter((n) => n === 'pares')];
  if (all.length === 0) return [];
  const facas = nums.length > 0 ? facasDaLinha(nums, override, padrao) : null;
  if (!facas || facas.length <= 1 || numeros.includes('pares')) {
    return [{ label: TAMANHO_TOTAL, sizes: all }];
  }
  const buckets: TamanhoBucket[] = facas.map((faca) => ({
    label: faca.label,
    sizes: faca.sizes.map(String),
  }));
  // Navalha explícita da ficha lista tamanhos um a um. O que o pedido tem e a
  // ficha não listou (ex.: P={34} G={40} com 35–39 no PV) não pode sumir: a
  // régua mostraria "completo" e o Lançar/Enviar deixaria esses pares no job.
  const covered = new Set(buckets.flatMap((bucket) => bucket.sizes));
  const uncovered = all.filter((size) => !covered.has(size));
  if (uncovered.length === 1 && uncovered[0] !== 'pares') {
    buckets.push({ label: uncovered[0], sizes: uncovered });
  } else if (uncovered.length > 0) {
    buckets.push({ label: TAMANHO_OUTROS, sizes: sortTamanhoSizes(uncovered) });
  }
  return buckets;
}

/** Soma a grade por numeração em cada tamanho. */
export function gradeToTamanho(grade: SizeGrade | null | undefined, buckets: readonly TamanhoBucket[]): TamanhoGrade {
  const out: TamanhoGrade = {};
  for (const bucket of buckets) {
    out[bucket.label] = bucket.sizes.reduce((sum, size) => sum + Math.max(0, Math.trunc(Number(grade?.[size]) || 0)), 0);
  }
  return out;
}

/** Faixa de numeração do tamanho, para a legenda: "34–35". */
export function tamanhoFaixa(bucket: TamanhoBucket): string {
  const nums = bucket.sizes.filter((s) => s !== 'pares');
  if (nums.length === 0) return '';
  return nums.length === 1 ? nums[0] : `${nums[0]}–${nums[nums.length - 1]}`;
}

/**
 * Converte o que foi digitado por tamanho em grade por numeração, contra o saldo.
 * Cada tamanho é repartido nas suas numerações proporcional ao saldo; nunca passa
 * do saldo da numeração. Se pedir mais que o saldo do tamanho, fica no saldo.
 */
export function tamanhoToGrade(
  typed: TamanhoGrade,
  remaining: SizeGrade,
  buckets: readonly TamanhoBucket[],
): SizeGrade {
  const out: SizeGrade = {};
  for (const bucket of buckets) {
    const want = Math.max(0, Math.trunc(Number(typed[bucket.label]) || 0));
    if (want <= 0) continue;
    const caps = bucket.sizes.map((size) => Math.max(0, Math.trunc(Number(remaining[size]) || 0)));
    const capTotal = caps.reduce((sum, cap) => sum + cap, 0);
    const target = Math.min(want, capTotal);
    const shares = apportionIntegers(caps, target);
    bucket.sizes.forEach((size, index) => {
      const qty = Math.min(shares[index] || 0, caps[index]);
      if (qty > 0) out[size] = qty;
    });
  }
  return out;
}

/**
 * Várias linhas (prestadores) por tamanho → grade por numeração de cada uma.
 * Em sequência: a linha 2 reparte o que sobrou depois da linha 1, e assim por
 * diante. A soma das linhas nunca passa do saldo de nenhuma numeração.
 */
export function tamanhoRowsToGrades(
  rows: readonly TamanhoGrade[],
  remaining: SizeGrade,
  buckets: readonly TamanhoBucket[],
): SizeGrade[] {
  const left: SizeGrade = {};
  for (const size of gradeSizeKeys(remaining)) left[size] = Math.trunc(remaining[size]);
  return rows.map((row) => {
    const grade = tamanhoToGrade(row, left, buckets);
    for (const [size, qty] of Object.entries(grade)) left[size] = (left[size] || 0) - qty;
    return grade;
  });
}

export interface TamanhoMeter {
  label: string;
  faixa: string;
  cap: number;
  launched: number;
  falta: number;
  done: boolean;
  over: boolean;
}

/** Saldo × lançado por tamanho (a régua da cor). Tamanho com saldo 0 não aparece. */
export function tamanhoMeters(
  remaining: SizeGrade,
  rows: readonly TamanhoGrade[],
  buckets: readonly TamanhoBucket[],
): TamanhoMeter[] {
  const caps = gradeToTamanho(remaining, buckets);
  return buckets
    .filter((bucket) => (caps[bucket.label] || 0) > 0)
    .map((bucket) => {
      const cap = caps[bucket.label] || 0;
      const launched = rows.reduce((sum, row) => sum + Math.max(0, Math.trunc(Number(row[bucket.label]) || 0)), 0);
      return {
        label: bucket.label,
        faixa: tamanhoFaixa(bucket),
        cap,
        launched,
        falta: Math.max(0, cap - launched),
        done: launched === cap,
        over: launched > cap,
      };
    });
}

/** Teto da linha neste tamanho: o saldo do tamanho menos o que as outras linhas tomaram. */
export function tamanhoRowCap(
  remaining: SizeGrade,
  rows: readonly TamanhoGrade[],
  rowIndex: number,
  bucket: TamanhoBucket,
): number {
  const cap = gradeToTamanho(remaining, [bucket])[bucket.label] || 0;
  const others = rows.reduce((sum, row, index) => (
    index === rowIndex ? sum : sum + Math.max(0, Math.trunc(Number(row[bucket.label]) || 0))
  ), 0);
  return Math.max(0, cap - others);
}

export function tamanhoTotal(row: TamanhoGrade): number {
  return Object.values(row).reduce((sum, qty) => sum + Math.max(0, Math.trunc(Number(qty) || 0)), 0);
}

/** Situação de uma cor sem saldo de envio: tudo voltou, ou falta voltar do prestador. */
export function semSaldoMensagem(input: {
  pairs: number;
  parts: readonly { pairs: number; receivedPairs: number; contractorName?: string | null; serviceOrderNumber?: string | null }[];
}): { concluido: boolean; texto: string } {
  const sent = input.parts.reduce((sum, part) => sum + (Number(part.pairs) || 0), 0);
  const received = input.parts.reduce((sum, part) => sum + (Number(part.receivedPairs) || 0), 0);
  if (sent > 0 && received >= sent) {
    const os = input.parts.map((part) => part.serviceOrderNumber).filter(Boolean).join(', ');
    return {
      concluido: true,
      texto: `Concluído: os ${received} pares foram enviados e voltaram${os ? ` (${os})` : ''}. Não há nada para enviar nesta cor.`,
    };
  }
  return {
    concluido: false,
    texto: `Tudo já foi enviado. Faltam ${Math.max(0, sent - received)} pares voltarem do prestador; o recebimento é na lista abaixo.`,
  };
}

export { gradeTotal };
