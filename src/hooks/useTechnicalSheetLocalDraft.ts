import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clearTechnicalSheetDraft,
  readTechnicalSheetDraft,
  technicalSheetDraftIsNewer,
  writeTechnicalSheetDraft,
  type TechnicalSheetLocalDraft,
} from '@/lib/technicalSheetLocalDraft';

interface Args<T> {
  sheetId: string;
  updatedAt?: string | null;
  form: T;
  dirty: boolean;
}

/**
 * Grava o formulário da ficha no aparelho enquanto houver alteração não salva.
 * O banner de versão nova recarrega a página; o rascunho fica e é oferecido
 * se for mais novo que o updated_at gravado.
 */
export function useTechnicalSheetLocalDraft<T>({ sheetId, updatedAt, form, dirty }: Args<T>) {
  const formRef = useRef(form);
  const dirtyRef = useRef(dirty);
  const suppressFlush = useRef(false);
  formRef.current = form;
  dirtyRef.current = dirty;
  const [offer, setOffer] = useState<TechnicalSheetLocalDraft<T> | null>(null);

  const storage = () => (typeof window === 'undefined' ? null : window.localStorage);

  useEffect(() => {
    if (dirtyRef.current) return;
    const local = storage();
    if (!local) return;
    const draft = readTechnicalSheetDraft<T>(local, sheetId);
    if (technicalSheetDraftIsNewer(draft, updatedAt)) {
      setOffer(draft);
      return;
    }
    if (draft) clearTechnicalSheetDraft(local, sheetId);
    setOffer(null);
  }, [sheetId, updatedAt]);

  useEffect(() => {
    if (dirty) suppressFlush.current = false;
  }, [dirty]);

  useEffect(() => {
    if (!dirty) return;
    const timer = window.setTimeout(() => {
      if (suppressFlush.current || !dirtyRef.current) return;
      const local = storage();
      if (!local) return;
      try {
        writeTechnicalSheetDraft(local, sheetId, formRef.current);
      } catch {
        // quota cheia: a ficha aberta continua editável
      }
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [dirty, form, sheetId]);

  useEffect(() => {
    const flush = () => {
      if (suppressFlush.current || !dirtyRef.current) return;
      const local = storage();
      if (!local) return;
      try {
        writeTechnicalSheetDraft(local, sheetId, formRef.current);
      } catch {
        // o reload da versão segue; o último debounce de 1s é o que restou
      }
    };
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    return () => {
      flush();
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
    };
  }, [sheetId]);

  const restore = useCallback((): T | null => {
    const current = offer;
    setOffer(null);
    return current?.form ?? null;
  }, [offer]);

  const discard = useCallback(() => {
    const local = storage();
    if (local) clearTechnicalSheetDraft(local, sheetId);
    setOffer(null);
  }, [sheetId]);

  const clear = useCallback(() => {
    suppressFlush.current = true;
    dirtyRef.current = false;
    const local = storage();
    if (local) clearTechnicalSheetDraft(local, sheetId);
    setOffer(null);
  }, [sheetId]);

  return { offer, restore, discard, clear };
}
