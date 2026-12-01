/**
 * Deep-links das etiquetas/cartões do talão e da ficha de conferência.
 *
 * Modelo só-talão: o cartão do fardo, o da caixa e o do montador saíram da
 * tela. Links antigos (format=fardo|caixa|montador) caem na aba
 * "Etiquetas e cartões" dos Talões. A rota antiga /imprimir-fichas redireciona.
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

/**
 * Modelo só-talão: não há mais cartão do fardo, da caixa nem do montador.
 * Qualquer link antigo desses formatos abre a aba "Etiquetas e cartões" dos
 * Talões (etiqueta Elgin por corrugado e cartão A4 do talão), com as mesmas OPs.
 */
export function etiquetasTalaoPath(orderIds: readonly string[] = []): string {
  const ids = joinOrderIds(orderIds);
  return `${ROTA_CARTOES_ETIQUETAS}?aba=cartoes${ids ? `&orderIds=${ids}` : ''}`;
}

/** @deprecated Formato antigo; abre as etiquetas/cartões do talão. */
export function cartoesPrintPath(
  orderIds: readonly string[],
  _format?: PrintWorkSheetsFormat,
): string {
  return etiquetasTalaoPath(orderIds);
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
 *  - format=fardo|caixa|montador → aba Etiquetas e cartões dos Talões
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
  if (format) return etiquetasTalaoPath(orderIds);
  const q = new URLSearchParams();
  if (orderIds.length) q.set('orderIds', orderIds.join(','));
  return `${ROTA_CARTOES_ETIQUETAS}${q.toString() ? `?${q}` : ''}`;
}
