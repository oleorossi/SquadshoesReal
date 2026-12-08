/**
 * Rascunho local da ficha técnica. Sobrevive a reload (banner de versão nova)
 * porque o localStorage não é limpo pelo VersionChecker.
 */
export interface TechnicalSheetLocalDraft<T> {
  savedAt: string;
  form: T;
}

export function technicalSheetDraftKey(sheetId: string | null | undefined): string {
  const id = String(sheetId || '').trim() || 'nova';
  return `squadshoes.technical-sheet-draft.v1:${id}`;
}

export function readTechnicalSheetDraft<T>(
  storage: Pick<Storage, 'getItem'>,
  sheetId: string | null | undefined,
): TechnicalSheetLocalDraft<T> | null {
  try {
    const raw = storage.getItem(technicalSheetDraftKey(sheetId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TechnicalSheetLocalDraft<T>;
    if (!parsed || typeof parsed.savedAt !== 'string' || parsed.form == null) return null;
    if (!Number.isFinite(Date.parse(parsed.savedAt))) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeTechnicalSheetDraft<T>(
  storage: Pick<Storage, 'setItem'>,
  sheetId: string | null | undefined,
  form: T,
  savedAt: string = new Date().toISOString(),
): void {
  storage.setItem(
    technicalSheetDraftKey(sheetId),
    JSON.stringify({ savedAt, form } satisfies TechnicalSheetLocalDraft<T>),
  );
}

export function clearTechnicalSheetDraft(
  storage: Pick<Storage, 'removeItem'>,
  sheetId: string | null | undefined,
): void {
  storage.removeItem(technicalSheetDraftKey(sheetId));
}

/** O rascunho só é oferecido quando foi gravado depois do updated_at da ficha. */
export function technicalSheetDraftIsNewer(
  draft: { savedAt: string } | null | undefined,
  updatedAt: string | null | undefined,
): boolean {
  if (!draft?.savedAt) return false;
  const draftMs = Date.parse(draft.savedAt);
  if (!Number.isFinite(draftMs)) return false;
  if (!updatedAt) return true;
  const savedMs = Date.parse(updatedAt);
  if (!Number.isFinite(savedMs)) return true;
  return draftMs > savedMs;
}
