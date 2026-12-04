/**
 * Medidas das folhas de impressão do talão.
 *
 * Retrato (cartões A4 do talão): 194 × 281 mm úteis.
 * Paisagem (ficha do talão): 281 × 194 mm úteis em A4 deitado (margem de 7 mm
 * no @page + 2 mm de folga). A ficha usa um cabeçalho baixo (foto, grade e QR do
 * talão lado a lado) e uma grade de tickets 4 × 3: o roteiro inteiro (até 12
 * setores) cabe numa folha só, com o QR do ticket de 19 mm.
 */
export const FOLHA_TALAO_W_MM = 194;
export const FOLHA_TALAO_H_MM = 281;

/** Folha do talão em A4 paisagem. */
export const FOLHA_PAISAGEM_W_MM = 281;
export const FOLHA_PAISAGEM_H_MM = 194;
/** Altura do bloco de cima (etiqueta, códigos, foto/grade/QR e instrução). */
export const CABECALHO_PAISAGEM_MM = 58;
/** Linhas de tickets por folha e altura de cada uma. */
export const LINHAS_TICKET_PAISAGEM = 3;
export const LINHA_TICKET_PAISAGEM_MM = (FOLHA_PAISAGEM_H_MM - CABECALHO_PAISAGEM_MM) / LINHAS_TICKET_PAISAGEM;
/** Roteiros de até 12 setores usam 4 colunas; de 13 a 15, 5 colunas. */
export const MAX_TICKETS_4_COLUNAS = 12;
export const MAX_TICKETS_5_COLUNAS = 15;
/** QR do ticket (mm): leitura confortável de celular/bipador. */
export const QR_TICKET_MM = 19;
/** Tickets sem tabela de quantidade (Colagem, Montagem…) têm folga: QR maior. */
export const QR_TICKET_GRANDE_MM = 22;

export interface PaginaTickets {
  cols: number;
  /** Índices (0-based) dos setores nesta folha, na ordem do roteiro. */
  idx: number[];
}

/**
 * Distribui os tickets pelas folhas. Até 12 setores: 1 folha, 4 colunas × 3 linhas.
 * 13–15: 1 folha com 5 colunas. Acima disso (não existe hoje) o resto segue em
 * folhas de continuação de 15 tickets — nunca um ticket órfão sozinho.
 */
export function paginarTicketsPaisagem(n: number): PaginaTickets[] {
  const total = Math.max(n, 0);
  if (total <= MAX_TICKETS_4_COLUNAS) return [{ cols: 4, idx: Array.from({ length: total }, (_, i) => i) }];
  const cap = MAX_TICKETS_5_COLUNAS;
  const folhas = Math.ceil(total / cap);
  // Reparte por igual: 16 tickets viram 8 + 8, não 15 + 1.
  const base = Math.floor(total / folhas);
  const sobra = total % folhas;
  const out: PaginaTickets[] = [];
  let ini = 0;
  for (let f = 0; f < folhas; f += 1) {
    const q = base + (f < sobra ? 1 : 0);
    out.push({ cols: q <= MAX_TICKETS_4_COLUNAS ? 4 : 5, idx: Array.from({ length: q }, (_, i) => ini + i) });
    ini += q;
  }
  return out;
}

/** Folhas A4 que um talão com `n` setores ocupa. */
export function folhasDoTalao(n: number): number {
  return paginarTicketsPaisagem(n).length;
}
