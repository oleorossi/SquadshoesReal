import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { fabsVisiveis, SELETOR_OVERLAY } from '@/lib/fabsVisiveis';

/**
 * true quando os botões flutuantes podem aparecer. Observa o DOM porque os
 * modais (Radix) e o teclado de fichas são montados em lugares diferentes.
 */
export function useFabsVisiveis(): boolean {
  const { pathname } = useLocation();
  const [overlay, setOverlay] = useState(false);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    let raf = 0;
    const checar = () => {
      raf = 0;
      setOverlay(!!document.querySelector(SELETOR_OVERLAY));
    };
    const agendar = () => { if (!raf) raf = requestAnimationFrame(checar); };
    checar();
    const mo = new MutationObserver(agendar);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => { mo.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, []);

  return fabsVisiveis(pathname, overlay);
}
