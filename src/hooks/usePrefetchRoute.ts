import { useCallback, useRef } from 'react';
import { getNavigationResource } from '@/data/navigation';

const prefetched = new Set<string>();

function resourceFor(path: string) {
  return getNavigationResource(path) ?? getNavigationResource(path.split('?')[0].split('#')[0]);
}

function runPrefetch(path: string) {
  if (prefetched.has(path)) return;
  const preload = resourceFor(path)?.preload;
  if (!preload) return;
  prefetched.add(path);
  preload().catch(() => prefetched.delete(path));
}

export function usePrefetchRoute() {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const prefetch = useCallback((path: string) => {
    if (prefetched.has(path)) return;

    timerRef.current = setTimeout(() => {
      // O catálogo conhece a relação destino → chunk. Se uma futura rota não
      // tiver loader, hover continua sendo inofensivo em vez de lançar erro.
      runPrefetch(path);
    }, 80);
  }, []);

  /** Toque/clique: o dedo já decidiu — não espera o atraso do hover. */
  const prefetchNow = useCallback((path: string) => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    runPrefetch(path);
  }, []);

  const cancel = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  return { prefetch, prefetchNow, cancel };
}
