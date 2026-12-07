import { useState, type KeyboardEvent, type MouseEvent } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from '@phosphor-icons/react';

import { Dialog, DialogDescription, DialogPortal, DialogTitle } from '@/components/ui/dialog';
import { SignedImage } from '@/components/ui/signed-image';
import { cn } from '@/lib/utils';

/**
 * Palco opaco. `--ink` não inverte no tema escuro (diferente de `bg-foreground`,
 * que vira claro). Sem alfa: no iPhone um fundo /80 ou /92 deixa o cabeçalho,
 * as abas e a BottomNav aparecerem por trás.
 */
const PALCO = 'bg-[hsl(var(--ink))]';

interface ImageLightboxProps {
  src: string;
  alt: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Foto ampliada em tela cheia.
 * O palco é `inset-0` opaco e fica em `z-tooltip` (acima do cabeçalho, das abas
 * e da BottomNav). `100dvh` não entra: no iPhone ele para antes da barra fixa.
 * Fecha com Esc, com o X, ou com toque fora da foto.
 */
export function ImageLightbox({ src, alt, open, onOpenChange }: ImageLightboxProps) {
  if (!src) return null;

  const fechar = () => onOpenChange(false);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPortal>
        <DialogPrimitive.Overlay
          data-lightbox-backdrop
          className={cn('fixed inset-0 z-tooltip', PALCO)}
        />
        <DialogPrimitive.Content
          data-lightbox-stage
          className={cn(
            'fixed inset-0 z-tooltip flex max-w-none',
            'translate-x-0 translate-y-0 gap-0 rounded-none border-0 p-0 shadow-none outline-none',
            PALCO,
            'overflow-hidden duration-150',
            'data-[state=open]:animate-in data-[state=closed]:animate-out',
            'data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0',
          )}
          onClick={fechar}
          onKeyDown={(e) => {
            if (e.key === 'Escape') fechar();
          }}
        >
          <DialogTitle className="sr-only">{alt}</DialogTitle>
          <DialogDescription className="sr-only">
            Foto ampliada em tela cheia. Pressione Escape ou toque fora da foto para fechar.
          </DialogDescription>
          <div
            className="flex h-full w-full items-center justify-center"
            style={{
              paddingTop: 'max(4.25rem, calc(env(safe-area-inset-top, 0px) + 3.5rem))',
              paddingRight: 'max(1rem, env(safe-area-inset-right, 0px))',
              paddingBottom: 'max(1rem, env(safe-area-inset-bottom, 0px))',
              paddingLeft: 'max(1rem, env(safe-area-inset-left, 0px))',
            }}
          >
            <div className="max-h-full max-w-full" onClick={(e) => e.stopPropagation()}>
              <SignedImage
                src={src}
                alt={alt}
                fit="contain"
                className="max-h-[calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)-5.5rem)] max-w-full bg-transparent"
              />
            </div>
          </div>
          <button
            type="button"
            className={cn(
              'absolute z-10 flex h-11 w-11 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full',
              'bg-[hsl(var(--paper))] text-[hsl(var(--ink))] shadow-sm ring-2 ring-[hsl(var(--ink))]',
              'top-[max(0.75rem,env(safe-area-inset-top,0px))] right-[max(0.75rem,env(safe-area-inset-right,0px))]',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--paper))]',
            )}
            onClick={(e) => {
              e.stopPropagation();
              fechar();
            }}
            aria-label="Fechar ampliação"
          >
            <X className="h-5 w-5" weight="bold" aria-hidden="true" />
          </button>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}

interface ZoomableImageProps {
  src: string;
  alt: string;
  className?: string;
  fit?: 'cover' | 'contain';
  /** Classe do botão que envolve a miniatura (ex.: aspect-video w-full). */
  buttonClassName?: string;
  /** Prefixo do aria-label; default "Ampliar foto". */
  enlargeLabel?: string;
  width?: number;
  height?: number;
  loading?: 'lazy' | 'eager';
  /** URL em resolução plena pro lightbox (quando `src` é thumb redimensionada). */
  lightboxSrc?: string;
}

/**
 * Miniatura clicável + lightbox fullscreen.
 * Sempre stopPropagation pra não acionar card/linha pai.
 */
export function ZoomableImage({
  src,
  alt,
  className,
  fit = 'cover',
  buttonClassName,
  enlargeLabel = 'Ampliar foto',
  width,
  height,
  loading,
  lightboxSrc,
}: ZoomableImageProps) {
  const [open, setOpen] = useState(false);
  const fullSrc = lightboxSrc || src;

  if (!src) return null;

  const openZoom = (e: MouseEvent | KeyboardEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setOpen(true);
  };

  return (
    <>
      {/*
        `div role="button"` (não <button>): a miniatura mora dentro de cards/
        linhas que já são <button> (ficha, picker de ref, Kanban). Botão
        aninhado é HTML inválido e o React avisa validateDOMNesting.
      */}
      <div
        role="button"
        tabIndex={0}
        className={cn(
          'group/zoom relative block cursor-zoom-in overflow-hidden p-0',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          buttonClassName,
        )}
        onClick={openZoom}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') openZoom(e);
        }}
        aria-label={`${enlargeLabel}: ${alt}`}
      >
        <SignedImage
          src={src}
          alt={alt}
          fit={fit}
          width={width}
          height={height}
          // Não passar `loading={undefined}` — sobrescreve o default lazy do SignedImage.
          {...(loading ? { loading } : {})}
          className={cn('h-full w-full', className)}
        />
      </div>
      <ImageLightbox src={fullSrc} alt={alt} open={open} onOpenChange={setOpen} />
    </>
  );
}
