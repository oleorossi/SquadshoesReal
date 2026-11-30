import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * Âncora sticky no topo da janela: o X não rola com o conteúdo e
 * respeita o recorte (notch) do iPhone. O botão em si tem alvo de toque ≥44px.
 *
 * Usar como primeiro filho de Dialog/Sheet/Drawer Content.
 */
export function ModalCloseAnchor({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      data-modal-close-anchor
      className={cn(
        'pointer-events-none sticky z-20 col-span-full h-0',
        'top-[max(0px,env(safe-area-inset-top,0px))]',
        className,
      )}
    >
      <div className="pointer-events-auto absolute right-0 top-0">
        {children}
      </div>
    </div>
  );
}

/** Classes do botão X/Fechar: 44×44, sempre visível no celular. */
export const modalCloseButtonClassName =
  'flex min-h-11 min-w-11 items-center justify-center rounded-md bg-background/95 text-foreground shadow-sm ring-1 ring-border/70 opacity-90 backdrop-blur-sm transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none';
