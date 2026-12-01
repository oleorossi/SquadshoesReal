/**
 * Escopo do catálogo de fichas técnicas (Engenharia).
 *
 * Hub `/fichas-tecnicas` = só `publicada`.
 * `/engenharia/fichas-rascunho` = tudo ainda não publicado
 * (`rascunho` | `em_revisao` | `validada`), sem `arquivada`.
 */

export const FICHAS_RASCUNHO_PATH = '/engenharia/fichas-rascunho';

export type TechnicalSheetCatalogScope = 'published' | 'drafts';

export function normalizeStatusFicha(status: string | null | undefined): string {
  return String(status || 'rascunho').trim().toLowerCase();
}

export function isPublishedCatalogFicha(status: string | null | undefined): boolean {
  return normalizeStatusFicha(status) === 'publicada';
}

/** Entra na área "Fichas em rascunho" (não publicada e não arquivada). */
export function isDraftCatalogFicha(status: string | null | undefined): boolean {
  const s = normalizeStatusFicha(status);
  return s !== 'publicada' && s !== 'arquivada';
}

export function matchesCatalogScope(
  status: string | null | undefined,
  scope: TechnicalSheetCatalogScope,
): boolean {
  return scope === 'drafts' ? isDraftCatalogFicha(status) : isPublishedCatalogFicha(status);
}

/** Erro do portão `tg_block_publish_with_draft_materials`. */
export function isPublishBlockedByDraftMaterials(message: string | null | undefined): boolean {
  const m = String(message || '').toLowerCase();
  return m.includes('sem vínculo com o estoque')
    || m.includes('linhas-rascunho')
    || (m.includes('não é possível publicar') && m.includes('material'));
}

/** Status que disparam o portão de vínculo com o estoque. */
export function isReleaseStatusFicha(status: string | null | undefined): boolean {
  const s = normalizeStatusFicha(status);
  return s === 'validada' || s === 'publicada';
}

/** Transição rascunho/em_revisao → validada/publicada (o portão do banco só age aqui). */
export function isPublishStatusTransition(
  from: string | null | undefined,
  to: string | null | undefined,
): boolean {
  if (!isReleaseStatusFicha(to)) return false;
  if (isReleaseStatusFicha(from)) return false;
  return normalizeStatusFicha(from) !== normalizeStatusFicha(to);
}

export function draftMaterialsPublishBlockMessage(names: string[]): string {
  const list = names.map((name) => String(name || '').trim() || 'sem nome');
  return (
    `Não é possível publicar a ficha: ${list.length} material(is) ainda sem vínculo com o estoque`
    + ` (${list.join(', ')}). Vincule ou desative/remova as linhas-rascunho na aba Precificação.`
  );
}

/** Tira status_ficha do patch de Salvar quando a publicação seria bloqueada. */
export function stripPublishStatusFromPatch<T extends Record<string, unknown>>(
  patch: T,
  persistedStatus: string | null | undefined,
  unlinkedNames: string[],
): { patch: T; blockedMessage: string | null } {
  if (!('status_ficha' in patch)) return { patch, blockedMessage: null };
  if (!isPublishStatusTransition(persistedStatus, String(patch.status_ficha ?? '')) || unlinkedNames.length === 0) {
    return { patch, blockedMessage: null };
  }
  const { status_ficha: _status, ...rest } = patch;
  return { patch: rest as T, blockedMessage: draftMaterialsPublishBlockMessage(unlinkedNames) };
}

