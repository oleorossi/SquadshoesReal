/**
 * PDF de verdade (arquivo .pdf) da Ficha de acompanhamento / Relatório do
 * encarregado: cada folha A4 paisagem da tela de impressão vira uma página
 * (html2canvas → jsPDF), com o MESMO layout do "Imprimir". Só leitura.
 *
 * Entrega:
 *  - Mac/desktop: baixa direto (Downloads) com o nome do arquivo.
 *  - iPhone/iPad (Safari): o toque do usuário "expira" enquanto o PDF é
 *    gerado, então o arquivo fica pronto e um novo toque abre a folha de
 *    compartilhamento (Salvar em Arquivos, Imprimir, AirDrop…) ou o PDF.
 */

export type SelecaoPdf = { todos: true } | { pvs: string[] };

/** ficha-acompanhamento-PV-00255.pdf · relatorio-encarregado-2026-12-01.pdf (vários ou todos). */
export function nomePdfFicha(sel: SelecaoPdf, dataIso: string): string {
  const dia = (dataIso || new Date().toISOString()).slice(0, 10);
  if ('todos' in sel || sel.pvs.length !== 1) return `relatorio-encarregado-${dia}.pdf`;
  const pv = sel.pvs[0].trim().toUpperCase().replace(/[^A-Z0-9-]+/g, '-');
  return `ficha-acompanhamento-${pv}.pdf`;
}

/** iPhone, iPod e iPad (o iPadOS se apresenta como "Macintosh" com toque). */
export function ehIOS(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> | undefined = typeof navigator === 'undefined' ? undefined : navigator): boolean {
  if (!nav) return false;
  if (/iPad|iPhone|iPod/.test(nav.userAgent)) return true;
  return /Macintosh/.test(nav.userAgent) && (nav.maxTouchPoints ?? 0) > 1;
}

/** A4 paisagem em mm. */
export const A4_PAISAGEM = { largura: 297, altura: 210 } as const;

/** Altura da imagem na página (mm) mantendo a proporção da folha, sem passar da A4. */
export function alturaImagemMm(larguraPx: number, alturaPx: number): number {
  if (!larguraPx || !alturaPx) return A4_PAISAGEM.altura;
  return Math.min(A4_PAISAGEM.altura, (alturaPx / larguraPx) * A4_PAISAGEM.largura);
}

/** Gera o PDF (Blob application/pdf) a partir das folhas `.folha-acomp` renderizadas na tela. */
export async function gerarPdfDasFolhas(
  folhas: HTMLElement[],
  onProgresso?: (feitas: number, total: number) => void,
): Promise<Blob> {
  if (!folhas.length) throw new Error('nenhuma folha para gerar');
  const [{ default: html2canvas }, { default: jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape', compress: true });
  const ios = ehIOS();
  // O preflight (img block) desloca a linha de base do texto no html2canvas.
  const fix = document.createElement('style');
  fix.textContent = 'img { display: inline-block; }';
  document.head.appendChild(fix);
  try {
    onProgresso?.(0, folhas.length);
    for (let i = 0; i < folhas.length; i += 1) {
      const canvas = await html2canvas(folhas[i], {
        // Safari do iPhone limita o tamanho do canvas: 1.5x ainda fica nítido no A4.
        scale: ios ? 1.5 : 2,
        useCORS: true,
        backgroundColor: '#ffffff',
        logging: false,
        onclone: (doc) => {
          const st = doc.createElement('style');
          st.textContent = '.ficha-acomp-folhas { zoom: 1 !important; }';
          doc.head.appendChild(st);
        },
      });
      if (i > 0) pdf.addPage('a4', 'landscape');
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, A4_PAISAGEM.largura, alturaImagemMm(canvas.width, canvas.height));
      onProgresso?.(i + 1, folhas.length);
    }
    pdf.setProperties({ title: 'Ficha de acompanhamento do pedido', creator: 'Squad Shoes' });
    return pdf.output('blob');
  } finally {
    fix.remove();
  }
}

/** Baixa o arquivo pelo navegador (Mac/desktop; no iPhone abre o PDF no visualizador). */
export function baixarArquivo(blob: Blob, nome: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Folha de compartilhamento do sistema com o arquivo (iPhone: Salvar em Arquivos / Imprimir). */
export function podeCompartilharArquivo(blob: Blob, nome: string): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function' || typeof File === 'undefined') return false;
  try {
    return navigator.canShare({ files: [new File([blob], nome, { type: 'application/pdf' })] });
  } catch {
    return false;
  }
}

/** true = compartilhou/salvou; false = cancelado pelo usuário. */
export async function compartilharArquivo(blob: Blob, nome: string): Promise<boolean> {
  const file = new File([blob], nome, { type: 'application/pdf' });
  try {
    await navigator.share({ files: [file], title: nome.replace(/\.pdf$/, '') });
    return true;
  } catch (e) {
    if ((e as DOMException)?.name === 'AbortError') return false;
    throw e;
  }
}
