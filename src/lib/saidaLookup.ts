/**
 * Busca da tela de Saída: o caminho principal é digitar o código do talão
 * ou o número do PV (Safari do iPhone, sem câmera). A classificação só
 * decide a ordem da procura; o resultado vem do banco ou da lista já carregada.
 */

export type SaidaDestino = 'cliente' | 'prestador';
export type SaidaQueryKind = 'talao' | 'pv' | 'texto';

const TALAO_QR = /^SQ:TALAO:/i;
const TALAO_CODE = /\d{3,}-T\d{2}\b/i;
const PV_CODE = /^PV[-\s]?\d+/i;
const PV_DIGITS = /^\d{3,6}$/;

export function classifySaidaQuery(raw: string): SaidaQueryKind {
  const v = raw.trim();
  if (!v) return 'texto';
  if (TALAO_QR.test(v) || TALAO_CODE.test(v)) return 'talao';
  if (PV_CODE.test(v) || PV_DIGITS.test(v)) return 'pv';
  return 'texto';
}

/** Normaliza "257", "pv 257" e "PV-00257" para o formato PV-00000. */
export function normalizePvNumber(raw: string): string | null {
  const v = raw.trim().toUpperCase().replace(/\s+/g, '');
  const m = v.match(/^PV-?(\d+)$/) ?? v.match(/^(\d{3,6})$/);
  if (!m) return null;
  return `PV-${m[1].padStart(5, '0')}`;
}

export function suggestedDestino(kind: SaidaQueryKind): SaidaDestino {
  return kind === 'talao' ? 'prestador' : 'cliente';
}

export function matchesPvNumber(orderNumber: string | null | undefined, raw: string): boolean {
  const wanted = normalizePvNumber(raw);
  if (!wanted || !orderNumber) return false;
  return orderNumber.trim().toUpperCase() === wanted;
}
