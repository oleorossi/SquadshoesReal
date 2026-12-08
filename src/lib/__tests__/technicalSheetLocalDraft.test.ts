import { describe, expect, it } from 'vitest';
import {
  clearTechnicalSheetDraft,
  readTechnicalSheetDraft,
  technicalSheetDraftIsNewer,
  technicalSheetDraftKey,
  writeTechnicalSheetDraft,
} from '@/lib/technicalSheetLocalDraft';

function memoryStorage() {
  const bag = new Map<string, string>();
  return {
    getItem: (key: string) => bag.get(key) ?? null,
    setItem: (key: string, value: string) => { bag.set(key, value); },
    removeItem: (key: string) => { bag.delete(key); },
  };
}

describe('rascunho local da ficha', () => {
  it('grava por ficha e trata ficha nova', () => {
    expect(technicalSheetDraftKey('abc')).toContain('abc');
    expect(technicalSheetDraftKey('')).toContain('nova');
    expect(technicalSheetDraftKey(null)).toBe(technicalSheetDraftKey(''));
  });

  it('oferece o rascunho só quando ele é mais novo que o updated_at salvo', () => {
    const storage = memoryStorage();
    writeTechnicalSheetDraft(storage, 'ficha-1', { name: 'SP10 editada' }, '2026-12-08T15:00:00.000Z');
    const draft = readTechnicalSheetDraft<{ name: string }>(storage, 'ficha-1');
    expect(draft?.form.name).toBe('SP10 editada');
    expect(technicalSheetDraftIsNewer(draft, '2026-12-08T14:00:00.000Z')).toBe(true);
    expect(technicalSheetDraftIsNewer(draft, '2026-12-08T16:00:00.000Z')).toBe(false);
    expect(technicalSheetDraftIsNewer(draft, null)).toBe(true);
    clearTechnicalSheetDraft(storage, 'ficha-1');
    expect(readTechnicalSheetDraft(storage, 'ficha-1')).toBeNull();
  });

  it('ignora JSON corrompido', () => {
    const storage = memoryStorage();
    storage.setItem(technicalSheetDraftKey('ficha-1'), '{');
    expect(readTechnicalSheetDraft(storage, 'ficha-1')).toBeNull();
  });
});
