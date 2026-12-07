import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { MiniaturaOp, legendaFotoOp, urlMiniaturaOp } from '@/components/taloes/MiniaturaOp';
import { TaloesView } from '@/components/taloes/TaloesView';
import { codigoTalao, resolveTalaoPhoto, type TalaoOp } from '@/lib/taloes';
import { opsPrevia } from '@/lib/taloesPrevia';

vi.mock('@/components/ui/signed-image', () => ({
  SignedImage: ({
    src, alt, className, loading,
  }: { src: string; alt: string; className?: string; loading?: 'lazy' | 'eager' }) => (
    <img src={src} alt={alt} className={className} loading={loading ?? 'lazy'} />
  ),
}));

function opMinima(photo: TalaoOp['photo'], extra: Partial<TalaoOp> = {}): TalaoOp {
  return {
    order_id: 'o1', op: 'OP-2026-06227', pv: 'PV-00265', pedido_cliente: '1',
    client: 'DAKOTOON CD', ref: 'I701', color: 'CHAMPAGNE', quantity: 420,
    grade: { '34': 12 }, status: 'Reservado', billing_week: null, deadline: null,
    motor_position: 1, wait_reason: null, stages: [],
    lots: [{
      id: 'l1', n: 1, quantity: 12, grade: { '34': 12 }, status: 'pending', sector: null, done: {},
    }],
    photo,
    ...extra,
  };
}

describe('url e legenda da miniatura', () => {
  it('usa a foto da cor e, sem ela, a da referência', () => {
    const cor = resolveTalaoPhoto({ colorUrl: 'https://cdn.example/cor.png', sheetImageUrl: 'https://cdn.example/ref.png' });
    const ref = resolveTalaoPhoto({ sheetImageUrl: 'https://cdn.example/ref.png' });
    const sem = resolveTalaoPhoto({});
    expect(urlMiniaturaOp({ photo: cor })).toBe('https://cdn.example/cor.png');
    expect(urlMiniaturaOp({ photo: ref })).toBe('https://cdn.example/ref.png');
    expect(urlMiniaturaOp({ photo: sem })).toBeNull();
    expect(legendaFotoOp({ ref: 'I701', color: 'CHAMPAGNE', photo: cor })).toBe('I701 CHAMPAGNE');
    expect(legendaFotoOp({ ref: 'I701', color: 'CHAMPAGNE', photo: ref }))
      .toBe('I701, foto da referência (cor CHAMPAGNE)');
  });

  it('pede miniatura quadrada com cover no storage público', () => {
    const url = urlMiniaturaOp({
      photo: resolveTalaoPhoto({
        sheetImageUrl: 'https://ssvxfoybzmjlypnipqzn.supabase.co/storage/v1/object/public/reference-images/i701.png',
      }),
    });
    expect(url).toContain('/storage/v1/render/image/public/reference-images/i701.png');
    expect(url).toContain('resize=cover');
    expect(url).toContain('width=168');
    expect(url).toContain('height=168');
  });
});

describe('miniatura no cartão de talões', () => {
  it('mostra a foto da referência, abre o lightbox e não marca talão', () => {
    const ops = [opMinima(resolveTalaoPhoto({
      sheetImageUrl: 'https://cdn.example/i701.png',
    }))];
    const cod = codigoTalao(ops[0].op, 1);
    render(
      <MemoryRouter>
        <TaloesView ops={ops} onImprimirSelecao={vi.fn()} />
      </MemoryRouter>,
    );

    const cartao = document.querySelector('[data-cartao-op="OP-2026-06227"]') as HTMLElement;
    expect(within(cartao).getByText('I701')).toBeTruthy();
    expect(within(cartao).getByText('CHAMPAGNE')).toBeTruthy();

    const thumb = within(cartao).getByRole('button', { name: 'Ampliar foto: I701, foto da referência (cor CHAMPAGNE)' });
    expect(thumb.className).toContain('h-11');
    expect(thumb.className).toContain('w-11');
    expect(thumb.className).toContain('md:h-14');
    expect(thumb.className).toContain('md:w-14');
    expect(thumb.className).toContain('rounded-md');
    const img = thumb.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('https://cdn.example/i701.png');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.className).toContain('object-cover');
    expect(cartao.querySelector('[data-foto-match="fallback"]')).toBeTruthy();
    expect(cartao.querySelector('[data-foto-source="ref"]')).toBeTruthy();

    const box = document.querySelector(`[data-marcar-talao="${cod}"]`) as HTMLElement;
    expect(box.getAttribute('data-state')).toBe('unchecked');
    fireEvent.click(cartao);
    expect(box.getAttribute('data-state')).toBe('unchecked');
    fireEvent.click(thumb);
    // O lightbox esconde o resto da página da árvore de acessibilidade; o talão continua desmarcado.
    expect(box.getAttribute('data-state')).toBe('unchecked');
    expect(document.querySelector('[data-resumo-selecao]')?.textContent).toMatch(/nenhum talão selecionado/i);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByAltText('I701, foto da referência (cor CHAMPAGNE)')).toBeTruthy();
    expect(within(dialog).getByRole('img').getAttribute('src')).toBe('https://cdn.example/i701.png');
  });

  it('prefere a foto da cor quando ela existe', () => {
    render(
      <MiniaturaOp
        op={opMinima(resolveTalaoPhoto({
          colorUrl: 'https://cdn.example/champagne.png',
          sheetImageUrl: 'https://cdn.example/i701.png',
        }))}
      />,
    );
    const thumb = screen.getByRole('button', { name: 'Ampliar foto: I701 CHAMPAGNE' });
    expect(thumb.querySelector('img')?.getAttribute('src')).toBe('https://cdn.example/champagne.png');
    expect(document.querySelector('[data-foto-match="exact"]')).toBeTruthy();
    expect(document.querySelector('[data-foto-source="color"]')).toBeTruthy();
  });

  it('sem foto mostra placeholder e o toque não marca talão', () => {
    const ops = [opMinima(resolveTalaoPhoto({}))];
    const cod = codigoTalao(ops[0].op, 1);
    render(
      <MemoryRouter>
        <TaloesView ops={ops} onImprimirSelecao={vi.fn()} />
      </MemoryRouter>,
    );
    const cartao = document.querySelector('[data-cartao-op="OP-2026-06227"]') as HTMLElement;
    const vazio = within(cartao).getByRole('img', { name: 'Sem foto de I701 CHAMPAGNE' });
    expect(vazio.className).toContain('h-11');
    expect(vazio.className).toContain('md:h-14');
    expect(within(cartao).queryByRole('button', { name: /Ampliar foto/ })).toBeNull();
    fireEvent.click(vazio);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('checkbox', { name: `Marcar talão ${cod} para imprimir` }).getAttribute('data-state')).toBe('unchecked');
  });

  it('a prévia das OPs abertas mostra a miniatura da foto da ref em cada cartão', () => {
    render(
      <MemoryRouter>
        <TaloesView ops={opsPrevia()} onImprimirSelecao={vi.fn()} />
      </MemoryRouter>,
    );
    const i701 = document.querySelector('[data-cartao-op="OP-2026-06227"]') as HTMLElement;
    const thumb = within(i701).getByRole('button', { name: /Ampliar foto: I701/ });
    const img = thumb.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toContain('1788111302400-oy0zglswnn.png');
    expect(img.getAttribute('src')).toContain('resize=cover');
    expect(img.getAttribute('src')).not.toContain('/object/public/');
    fireEvent.click(thumb);
    const ampliada = within(screen.getByRole('dialog')).getByRole('img');
    expect(ampliada.getAttribute('src')).toContain('/object/public/reference-images/1788111302400-oy0zglswnn.png');
    expect(ampliada.getAttribute('src')).not.toContain('resize=cover');
    expect(document.querySelectorAll('[data-miniatura-op]').length).toBe(opsPrevia().length);
  });
});
