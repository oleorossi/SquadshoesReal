/**
 * Medidas da folha do talão (194 × 281 mm úteis). Com 11–13 tickets o de
 * Expedição é o último e era cortado pelo overflow:hidden. Este layout
 * encolhe cabeçalho, foto e QR pra TODOS os tickets caberem numa folha.
 */
export const FOLHA_TALAO_W_MM = 194;
export const FOLHA_TALAO_H_MM = 281;

export interface FolhaTalaoLayout {
  rows: number;
  qrTalaoPx: number;
  qrTicketPx: number;
  photoWmm: number;
  photoHmm: number;
  paresFontPx: number;
  gradeFontPx: number;
  ticketPadMm: number;
  ticketTitlePx: number;
  ticketCodePx: number;
  ticketMetaPx: number;
  usedHmm: number;
}

export function layoutFolhaTalao(stageCount: number): FolhaTalaoLayout {
  const rows = Math.max(1, Math.ceil(Math.max(stageCount, 1) / 2));
  const compact = rows >= 6;
  const dense = rows >= 7;

  const qrTalaoPx = dense ? 88 : compact ? 96 : 112;
  const headerHmm = compact ? 26 : 32;
  const photoHmm = dense ? 40 : compact ? 44 : 56;
  const photoWmm = dense ? 34 : compact ? 38 : 46;
  const midHmm = photoHmm + 6;
  const cutHmm = compact ? 8 : 10;
  const ticketArea = FOLHA_TALAO_H_MM - headerHmm - midHmm - cutHmm;
  const ticketRowHmm = ticketArea / rows;

  // QR do ticket cabe na linha com folga de 2 mm.
  const qrTicketPx = Math.max(40, Math.min(
    dense ? 52 : compact ? 58 : 72,
    Math.floor((ticketRowHmm - 3) * 3.78),
  ));

  const usedHmm = headerHmm + midHmm + cutHmm + ticketRowHmm * rows;

  return {
    rows,
    qrTalaoPx,
    qrTicketPx,
    photoWmm,
    photoHmm,
    paresFontPx: dense ? 36 : compact ? 40 : 52,
    gradeFontPx: compact ? 14 : 17,
    ticketPadMm: dense ? 1.2 : 2,
    ticketTitlePx: dense ? 10 : 12,
    ticketCodePx: dense ? 13 : compact ? 15 : 18,
    ticketMetaPx: dense ? 9 : compact ? 10 : 11,
    usedHmm,
  };
}

export function folhaTalaoCabe(stageCount: number): boolean {
  const l = layoutFolhaTalao(stageCount);
  return l.usedHmm <= FOLHA_TALAO_H_MM + 0.05 && l.rows === Math.max(1, Math.ceil(Math.max(stageCount, 1) / 2));
}
