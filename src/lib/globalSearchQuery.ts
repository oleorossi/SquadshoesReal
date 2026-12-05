/**
 * Motor da busca rápida (⌘K): normalização de números de documento
 * ("255" → PV-00255), ranking e destinos de navegação.
 */

export type BuscaTipo =
  | 'pv'
  | 'op'
  | 'talao'
  | 'cliente'
  | 'referencia'
  | 'oc'
  | 'os'
  | 'os_tira'
  | 'produto'
  | 'fornecedor'
  | 'nfe'
  | 'pessoa'
  | 'grupo'
  | 'grupo_economico'
  | 'tela'
  | 'acao';

export interface DocumentQueryParts {
  raw: string;
  digits: string;
  compact: string;
  padded: string;
}

export function digitsOnly(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}

/** "255" / "PV-255" / "pv00255" → dígitos sem zeros à esquerda e forma com 5 dígitos. */
export function documentQueryParts(query: string | null | undefined): DocumentQueryParts | null {
  const raw = (query ?? '').trim();
  const digits = digitsOnly(raw);
  if (digits.length < 2) return null;
  const compact = digits.replace(/^0+/, '') || '0';
  if (compact.length > 12) return null;
  const padded = compact.length >= 5 ? compact : compact.padStart(5, '0');
  return { raw, digits, compact, padded };
}

/**
 * Maior é melhor. Um número de documento (PV-00255, OP-2026-06227, OC-01249)
 * que é o próprio pedido pesquisado vence um match incidental no nome.
 */
export function rankDocumentNumber(query: string, orderNumber: string | null | undefined): number {
  const parts = documentQueryParts(query);
  if (!parts || !orderNumber) return 0;
  const numDigits = digitsOnly(orderNumber);
  if (!numDigits) return 0;
  const compactNum = numDigits.replace(/^0+/, '') || '0';
  const foldedOrder = orderNumber.toUpperCase().replace(/[\s-]/g, '');
  const foldedQuery = parts.raw.toUpperCase().replace(/[\s-]/g, '');

  if (orderNumber.trim().toUpperCase() === parts.raw.toUpperCase()) return 100;
  if (foldedOrder === foldedQuery) return 96;
  if (compactNum === parts.compact && /^(PV|OC|OS|OP)/i.test(orderNumber.trim())) return 90;
  if (numDigits === parts.padded || numDigits === parts.compact) return 80;
  if (compactNum === parts.compact) return 70;
  if (foldedOrder.includes(`PV${parts.padded}`) || foldedOrder.includes(`OC${parts.padded}`) || foldedOrder.includes(`OS${parts.padded}`)) {
    return 85;
  }
  const last5 = numDigits.length >= 5 ? numDigits.slice(-5) : numDigits.padStart(5, '0');
  const last5Compact = last5.replace(/^0+/, '') || '0';
  if (last5 === parts.padded || last5Compact === parts.compact) return 85;
  if (numDigits.endsWith(parts.padded) || numDigits.endsWith(parts.compact)) return 50;
  if (foldedOrder.includes(foldedQuery) || numDigits.includes(parts.compact)) return 30;
  return 0;
}

export function isMissingRpc(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const rec = error as { code?: unknown; message?: unknown; details?: unknown };
  const code = String(rec.code ?? '');
  const message = String(rec.message ?? '');
  const details = String(rec.details ?? '');
  const blob = `${code} ${message} ${details}`;
  return (
    code === 'PGRST202' ||
    code === '42883' ||
    /could not find the function/i.test(blob) ||
    /function public\.busca_rapida/i.test(blob) ||
    /schema cache/i.test(blob) && /busca_rapida/i.test(blob)
  );
}

export function hrefForBusca(
  tipo: BuscaTipo,
  id: string,
  titulo: string,
): string {
  const q = encodeURIComponent(titulo || '');
  switch (tipo) {
    case 'pv':
      return `/sales/edit/${id}`;
    case 'grupo_economico':
      return `/grupos-economicos/${id}`;
    case 'op':
      return `/orders/${id}/edit`;
    case 'talao':
      // titulo = código do talão (06199-T01); a tela de talões filtra por ?q=
      return `/producao/taloes?q=${q}`;
    case 'cliente':
      return `/clients?q=${q}`;
    case 'referencia':
      return `/fichas-tecnicas?q=${q}`;
    case 'oc':
      return `/purchase-orders?q=${q}`;
    case 'os':
      return `/terceirizados?tab=orders&q=${q}`;
    case 'os_tira':
      return `/tiras-artesanais?tab=producao&q=${q}`;
    case 'produto':
      return `/estoque?q=${q}`;
    case 'fornecedor':
      return `/suppliers?q=${q}`;
    case 'nfe':
      return `/nfe?q=${q}`;
    case 'pessoa':
      return `/rh?tab=funcionarios&q=${q}`;
    case 'grupo':
      return `/grupos?q=${q}`;
    case 'tela':
    case 'acao':
      return id;
    default:
      return '/';
  }
}

/** Valor único pro cmdk — evita que dois itens com o mesmo texto abram o destino errado. */
export function commandItemValue(tipo: string, id: string, href?: string): string {
  return [tipo, id, href ?? ''].join('::');
}

export const BUSCA_GROUP_LABEL: Record<string, string> = {
  pv: 'Pedidos',
  op: 'OPs',
  talao: 'Talões',
  cliente: 'Clientes',
  referencia: 'Referências',
  oc: 'OCs',
  os: 'Ordens de serviço',
  os_tira: 'Ordens de Tiras',
  produto: 'Materiais',
  fornecedor: 'Fornecedores',
  nfe: 'NF-e',
  pessoa: 'Pessoas',
  grupo: 'Grupos',
  grupo_economico: 'Grupo econômico',
  tela: 'Telas',
  acao: 'Ações rápidas',
};

export interface BuscaRapidaRow {
  tipo: BuscaTipo;
  id: string;
  titulo: string;
  subtitulo?: string | null;
  meta?: string | null;
  rank?: number | null;
}

export function sortBuscaRows(query: string, rows: BuscaRapidaRow[]): BuscaRapidaRow[] {
  return [...rows].sort((a, b) => {
    const ra = Math.max(a.rank ?? 0, rankDocumentNumber(query, a.titulo), rankDocumentNumber(query, a.meta ?? undefined));
    const rb = Math.max(b.rank ?? 0, rankDocumentNumber(query, b.titulo), rankDocumentNumber(query, b.meta ?? undefined));
    if (rb !== ra) return rb - ra;
    return (a.titulo || '').localeCompare(b.titulo || '', 'pt-BR', { numeric: true });
  });
}
