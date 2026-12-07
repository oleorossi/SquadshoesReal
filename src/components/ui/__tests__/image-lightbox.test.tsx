import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ImageLightbox, ZoomableImage } from '@/components/ui/image-lightbox';

vi.mock('@/components/ui/signed-image', () => ({
  SignedImage: ({ src, alt, className }: { src: string; alt: string; className?: string }) => (
    <img src={src} alt={alt} className={className} />
  ),
}));

describe('ImageLightbox', () => {
  it('mostra a imagem ampliada quando aberto', () => {
    render(
      <ImageLightbox
        src="https://cdn.example.com/i100.jpg"
        alt="I100"
        open
        onOpenChange={() => {}}
      />,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByAltText('I100')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fechar ampliação' })).toBeInTheDocument();
  });

  it('fecha pelo botão X', () => {
    const onOpenChange = vi.fn();
    render(
      <ImageLightbox
        src="https://cdn.example.com/i100.jpg"
        alt="I100"
        open
        onOpenChange={onOpenChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Fechar ampliação' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('cobre a tela inteira com fundo opaco, acima do chrome, e o X cabe no dedo', () => {
    render(
      <ImageLightbox
        src="https://cdn.example.com/i100.jpg"
        alt="I100"
        open
        onOpenChange={() => {}}
      />,
    );

    const backdrop = document.querySelector('[data-lightbox-backdrop]') as HTMLElement;
    const stage = document.querySelector('[data-lightbox-stage]') as HTMLElement;
    for (const el of [backdrop, stage]) {
      expect(el.className).toContain('fixed');
      expect(el.className).toContain('inset-0');
      expect(el.className).toContain('z-tooltip');
      expect(el.className).toContain('bg-[hsl(var(--ink))]');
      expect(el.className).not.toMatch(/bg-(?:black|foreground)\/\d+/);
      expect(el.className).not.toContain('100dvh');
    }

    const fechar = screen.getByRole('button', { name: 'Fechar ampliação' });
    expect(fechar.className).toContain('h-11');
    expect(fechar.className).toContain('w-11');
    expect(fechar.className).toContain('min-h-11');
    expect(fechar.className).toContain('min-w-11');
    expect(fechar.className).toContain('safe-area-inset-top');
    expect(fechar.className).toContain('safe-area-inset-right');
    expect(fechar.className).toContain('bg-[hsl(var(--paper))]');
  });

  it('fecha com Escape e com toque fora da foto, e não fecha ao tocar na foto', () => {
    const onOpenChange = vi.fn();
    render(
      <ImageLightbox
        src="https://cdn.example.com/i100.jpg"
        alt="I100"
        open
        onOpenChange={onOpenChange}
      />,
    );

    fireEvent.click(screen.getByAltText('I100'));
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);

    onOpenChange.mockClear();
    fireEvent.click(screen.getByRole('dialog'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe('ZoomableImage', () => {
  it('abre o lightbox no clique e não propaga pro pai', () => {
    const parentClick = vi.fn();
    render(
      <div onClick={parentClick}>
        <ZoomableImage
          src="https://cdn.example.com/i100.jpg"
          alt="Foto da referência I100"
          className="aspect-video w-full"
        />
      </div>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Ampliar foto/ }));
    expect(parentClick).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getAllByAltText('Foto da referência I100').length).toBeGreaterThanOrEqual(1);
  });

  it('abre com Enter na miniatura', () => {
    render(
      <ZoomableImage src="https://cdn.example.com/i100.jpg" alt="I91" />,
    );

    fireEvent.keyDown(screen.getByRole('button', { name: /Ampliar foto/ }), { key: 'Enter' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('usa div role=button pra poder viver dentro de um botão pai', () => {
    render(
      <button type="button" aria-label="Abrir item">
        <ZoomableImage src="https://cdn.example.com/i100.jpg" alt="I100" />
      </button>,
    );

    const zoom = screen.getByRole('button', { name: /Ampliar foto/ });
    expect(zoom.tagName).toBe('DIV');
    fireEvent.click(zoom);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
