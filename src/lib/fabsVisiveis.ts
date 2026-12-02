/**
 * Regras de visibilidade dos botões flutuantes (+ de ações rápidas e diagnóstico).
 *
 * Eles ficam por cima do conteúdo (fixed, z-50) e, no celular, cobriam o teclado
 * de fichas (6, 9 e OK) e a aba "Mais". Por isso somem:
 *  - na tela de Lançar (Gestão), onde o teclado e o botão "Lançar" ocupam o rodapé;
 *  - enquanto houver um modal, folha ou teclado aberto.
 */
export const ROTAS_SEM_FAB = ['/producao/gestao'] as const;

export function rotaSemFab(pathname: string): boolean {
  return ROTAS_SEM_FAB.some((r) => pathname === r || pathname.startsWith(`${r}/`));
}

export function fabsVisiveis(pathname: string, overlayAberto: boolean): boolean {
  return !overlayAberto && !rotaSemFab(pathname);
}

/** Seletor de tudo que se comporta como folha/modal/teclado e deve esconder os FABs. */
export const SELETOR_OVERLAY = '[role="dialog"],[role="alertdialog"],[data-teclado]';

/**
 * Títulos com mais de 13 caracteres não cabem ao lado da seta e do logo no
 * cabeçalho do celular ("PEDIDOS DE C…"): nesses casos o logo some e o título
 * ganha o espaço.
 */
export function tituloLongoNoCelular(label: string | undefined | null): boolean {
  return (label ?? '').trim().length > 13;
}
