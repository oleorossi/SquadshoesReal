/**
 * PDF em PARTES — contorno do limite de corpo da Vercel (~4,5MB).
 *
 * Bug vivo 02/12/2026: o rótulo de caixa do PV-00250 (948 etiquetas, uma por
 * par) respondeu `413 FUNCTION_PAYLOAD_TOO_LARGE`. O guard antigo media o HTML
 * CRU (4MB), mas o corpo que viaja é `application/x-www-form-urlencoded`: `<`,
 * `"`, espaço e acento viram `%3C`, `%22`, `+`, `%C3%A9` e o corpo cresce ~1,4×.
 * Um HTML de 4,0MB já chegava a ~5,6MB.
 *
 * Aqui ficam as peças PURAS do plano B: medir o corpo de verdade, dividir os
 * ITENS (não o HTML) em partes que cabem com folga e juntar os PDFs de volta
 * num arquivo único. Quem fala com o servidor é `printHtmlPartsAsPdf`.
 */

/** Alvo por parte, MEDIDO sobre o corpo codificado — folga de ~1,5MB sobre o teto. */
export const PART_TARGET_BYTES = 3 * 1024 * 1024;

/** Campos que acompanham o HTML no POST (token de acesso, filename, flags). */
const BODY_OVERHEAD_BYTES = 8 * 1024;

/**
 * Tamanho do corpo do POST pra este HTML, já codificado como form-urlencoded.
 *
 * Conta direto na string (um `URLSearchParams` + `Blob` levou 2,4s num HTML de
 * 3MB). Cota SUPERIOR: o `<form>` do desktop normaliza `\n` em `\r\n` (`%0D%0A`,
 * 6 bytes), então cada quebra de linha vale 6 mesmo no `fetch` (3).
 */
export function encodedBodyBytes(html: string): number {
  let n = 5 + BODY_OVERHEAD_BYTES; // "html=" + token/filename/flags
  for (let i = 0; i < html.length; i++) {
    const c = html.charCodeAt(i);
    if (
      (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) ||
      c === 42 || c === 45 || c === 46 || c === 95 || c === 32
    ) n += 1;
    else if (c === 10) n += 6;
    else if (c < 0x80) n += 3;
    else if (c < 0x800) n += 6;
    else if (c >= 0xd800 && c <= 0xdbff) { n += 12; i++; }
    else n += 9;
  }
  return n;
}

/**
 * Monta o HTML dos itens e, se o corpo passar de `maxBytes`, parte os ITENS em
 * pedaços e monta um HTML por pedaço — a ordem das etiquetas é preservada.
 *
 * `align` mantém cada parte fechando FOLHA cheia (rótulo de caixa = 2 por A4):
 * cortar num número ímpar deixaria meia folha em branco no meio do arquivo.
 */
export function splitHtmlParts<T>(
  items: readonly T[],
  build: (slice: T[]) => string,
  opts: { align?: number; maxBytes?: number } = {},
): string[] {
  const align = Math.max(1, Math.floor(opts.align ?? 1));
  const maxBytes = opts.maxBytes ?? PART_TARGET_BYTES;
  const whole = build(items as T[]);
  const size = encodedBodyBytes(whole);
  if (items.length <= align || size <= maxBytes) return [whole];

  const n = Math.max(2, Math.ceil((size / maxBytes) * 1.1));
  let partSize = Math.max(align, Math.ceil(items.length / n / align) * align);
  if (partSize >= items.length) {
    partSize = Math.max(align, Math.floor(items.length / 2 / align) * align);
  }
  const parts: string[] = [];
  for (let i = 0; i < items.length; i += partSize) {
    parts.push(...splitHtmlParts(items.slice(i, i + partSize), build, { align, maxBytes }));
  }
  return parts;
}

/** Junta vários PDFs num só, na ordem recebida. `pdf-lib` carrega sob demanda. */
export async function mergePdfBytes(pdfs: Uint8Array[]): Promise<Uint8Array> {
  if (pdfs.length === 1) return pdfs[0];
  const { PDFDocument } = await import('pdf-lib');
  const out = await PDFDocument.create();
  for (const bytes of pdfs) {
    const src = await PDFDocument.load(bytes);
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((p) => out.addPage(p));
  }
  return out.save();
}
