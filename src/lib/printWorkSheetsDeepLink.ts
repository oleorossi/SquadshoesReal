/**
 * Deep-links dos cartões (fardo, caixa, montador) e da ficha de conferência.
 *
 * Os cartões em si não mudam: o cálculo e os códigos continuam os mesmos.
 * Só o endereço da tela mudou — de /imprimir-fichas para a aba
 * "Cartões e etiquetas" dos Talões, ou para Expedição › Ficha de conferência.
 * A rota antiga /imprimir-fichas redireciona para o destino certo.
 */

export type PrintWorkSheetsFormat = 'fardo' | 'montador' | 'caixa';

export const ROTA_FICHA_CONFERENCIA = '/expedicao/ficha-conferencia';
export const ROTA_CARTOES_ETIQUETAS = '/producao/taloes';

export function parsePrintFormatParam(
  raw: string | null | undefined,
): PrintWorkSheetsFormat | null {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'fardo' || v === 'cartao' || v === 'cartao-fisico' || v === 'cartão') {
    return 'fardo';
  }
  if (v === 'montador') return 'montador';
  if (v === 'caixa' || v === 'caixa-transporte') return 'caixa';
  return null;
}

function joinOrderIds(orderIds: readonly string[]): string {
  return orderIds.map((id) => String(id).trim()).filter(Boolean).join(',');
}

/** Prévia dos cartões no mesmo formato de antes, agora na aba dos Talões. */
export function cartoesPrintPath(
  orderIds: readonly string[],
  format: PrintWorkSheetsFormat,
): string {
  const ids = joinOrderIds(orderIds);
  const parts = ['aba=cartoes'];
  if (ids) parts.push(`orderIds=${ids}`);
  parts.push(`sectors=${encodeURIComponent('Palmilha')}`);
  parts.push(`format=${format}`);
  return `${ROTA_CARTOES_ETIQUETAS}?${parts.join('&')}`;
}

/** Caminho direto: prévia dos cartões de palmilha da(s) OP(s), já prontos. */
export function fardoPrintPath(orderIds: readonly string[]): string {
  return cartoesPrintPath(orderIds, 'fardo');
}

/** Caminho direto: prévia dos cartões de caixa de palmilha da(s) OP(s), já prontos. */
export function caixaPrintPath(orderIds: readonly string[]): string {
  return cartoesPrintPath(orderIds, 'caixa');
}

export function montadorPrintPath(orderIds: readonly string[]): string {
  return cartoesPrintPath(orderIds, 'montador');
}

export function fichaConferenciaPath(orderIds: readonly string[] = []): string {
  const ids = joinOrderIds(orderIds);
  return ids ? `${ROTA_FICHA_CONFERENCIA}?orderIds=${ids}` : ROTA_FICHA_CONFERENCIA;
}

function isExpedicaoSector(name: string): boolean {
  return /^expedi[cç][aã]o$/i.test(name.trim());
}

/**
 * Destino da rota antiga /imprimir-fichas.
 *  - sectors=Expedição (sem format) → ficha de conferência
 *  - format=fardo|caixa|montador → aba Cartões e etiquetas, mesmo formato
 *  - demais (ficha A4 de operador) → Talões (substituíram as fichas de operador)
 */
export function destinoImprimirFichas(search: URLSearchParams | string): string {
  const p = typeof search === 'string'
    ? new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
    : search;
  const format = parsePrintFormatParam(p.get('format'));
  const orderIds = (p.get('orderIds') || '').split(',').map((s) => s.trim()).filter(Boolean);
  const sectors = (p.get('sectors') || '').split(',').map((s) => s.trim()).filter(Boolean);
  const isExpedicao = !format && sectors.some(isExpedicaoSector);
  if (isExpedicao) return fichaConferenciaPath(orderIds);
  if (format) return cartoesPrintPath(orderIds, format);
  const q = new URLSearchParams();
  if (orderIds.length) q.set('orderIds', orderIds.join(','));
  return `${ROTA_CARTOES_ETIQUETAS}${q.toString() ? `?${q}` : ''}`;
}
