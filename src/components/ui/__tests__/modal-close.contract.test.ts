import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (name: string) => readFileSync(join(root, name), 'utf8');

describe('botão Fechar das janelas no celular', () => {
  it('o componente base exige alvo de 44px e âncora sticky com safe-area', () => {
    const src = read('modal-close-button.tsx');
    expect(src).toContain('min-h-11');
    expect(src).toContain('min-w-11');
    expect(src).toContain('safe-area-inset-top');
    expect(src).toContain('sticky');
  });

  it('Dialog, Sheet e Drawer usam o botão Fechar do componente base', () => {
    const dialog = read('dialog.tsx');
    const sheet = read('sheet.tsx');
    const drawer = read('drawer.tsx');
    for (const [name, src] of [['dialog', dialog], ['sheet', sheet], ['drawer', drawer]] as const) {
      expect(src).toContain('modalCloseButtonClassName');
      expect(src).toMatch(/aria-label="Fechar (diálogo|painel)"/);
      expect(src).not.toContain('absolute right-4 top-4 p-2 -m-2');
    }
    expect(dialog).toContain('ModalCloseAnchor');
    expect(sheet).toContain('ModalCloseAnchor');
  });

  it('AlertDialog mantém Cancelar visível no rodapé sticky', () => {
    const src = read('alert-dialog.tsx');
    expect(src).toContain('sticky bottom-0');
    expect(src).toContain('min-h-11');
    expect(src).toContain('safe-area-inset-bottom');
  });

  it('lightbox e barra Voltar respeitam o recorte do iPhone e ficam acima do overlay', () => {
    const lightbox = read('image-lightbox.tsx');
    expect(lightbox).toContain('min-h-11');
    expect(lightbox).toContain('safe-area-inset-top');
    const voltar = read('aviso-voltar.tsx');
    expect(voltar).toContain('aviso-voltar-bar');
    const css = readFileSync(join(root, '../../index.css'), 'utf8');
    expect(css).toContain('.aviso-voltar-bar');
    expect(css).toContain('z-index: 450');
  });
});
