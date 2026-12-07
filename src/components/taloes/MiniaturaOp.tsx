/**
 * Miniatura da sandália no cartão da OP (tela Talões).
 *
 * A URL já vem em `op.photo`, resolvida uma vez em `get_taloes_painel`
 * (cor da ficha, senão foto da referência). O cartão não consulta o banco:
 * a lista inteira compartilha a query `taloes-painel`.
 */
import type { MouseEvent, PointerEvent } from 'react';
import { Image as ImageIcon } from '@phosphor-icons/react';
import { ZoomableImage } from '@/components/ui/image-lightbox';
import { thumbUrl } from '@/lib/imageThumb';
import { fotoTalao, type TalaoOp } from '@/lib/taloes';

/** Lado maior da miniatura (iPad/desktop). O iPhone usa 44px via classe. */
export const MINIATURA_OP_PX = 56;

const MOLDURA =
  'h-11 w-11 shrink-0 rounded-md border border-border bg-muted md:h-14 md:w-14';

export function legendaFotoOp(op: Pick<TalaoOp, 'ref' | 'color' | 'photo'>): string {
  const ref = (op.ref ?? '').trim() || 'referência';
  const cor = (op.color ?? '').trim();
  if (!cor) return ref;
  if (fotoTalao(op).source === 'ref') return `${ref}, foto da referência (cor ${cor})`;
  return `${ref} ${cor}`;
}

/** Miniatura quadrada (cover). Sem foto, null — o cartão mostra o placeholder. */
export function urlMiniaturaOp(op: Pick<TalaoOp, 'photo'>): string | null {
  const url = fotoTalao(op).url;
  if (!url) return null;
  return thumbUrl(url, MINIATURA_OP_PX, { resize: 'cover' }) || url;
}

function parar(e: MouseEvent | PointerEvent) {
  e.stopPropagation();
}

export function MiniaturaOp({ op }: { op: Pick<TalaoOp, 'op' | 'ref' | 'color' | 'photo'> }) {
  const photo = fotoTalao(op);
  const alt = legendaFotoOp(op);
  const thumb = urlMiniaturaOp(op);

  if (!photo.url || !thumb) {
    return (
      <div
        className={`${MOLDURA} flex items-center justify-center text-muted-foreground`}
        role="img"
        aria-label={`Sem foto de ${alt}`}
        title="Esta referência não tem foto"
        data-miniatura-op={op.op}
        data-foto-match="missing"
        onClick={parar}
        onPointerDown={parar}
      >
        <ImageIcon className="h-5 w-5" weight="thin" aria-hidden />
      </div>
    );
  }

  const avisoRef = photo.match === 'fallback'
    ? 'Esta cor não tem foto própria. Mostrando a foto da referência.'
    : undefined;

  return (
    <div
      className="shrink-0 self-start"
      data-miniatura-op={op.op}
      data-foto-match={photo.match}
      data-foto-source={photo.source ?? ''}
      title={avisoRef}
      onClick={parar}
      onPointerDown={parar}
    >
      <ZoomableImage
        src={thumb}
        lightboxSrc={photo.url}
        alt={alt}
        fit="cover"
        loading="lazy"
        enlargeLabel="Ampliar foto"
        buttonClassName={`${MOLDURA} block cursor-zoom-in overflow-hidden p-0`}
        className="h-full w-full object-cover"
      />
    </div>
  );
}
