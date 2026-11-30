import type { ReactNode } from 'react';
import { CaretRight } from '@phosphor-icons/react';
import { Link, useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { currentLocationPath, withReturnTo } from '@/lib/avisoHref';

interface AvisoLinkProps {
  to: string;
  children: ReactNode;
  className?: string;
  /** Se false, esconde a seta (quando o conteúdo já indica a ação). */
  chevron?: boolean;
  /** Texto do aria-label. Default: descreve que o aviso abre a solução. */
  'aria-label'?: string;
  /** Não acrescenta returnTo (o destino já é a própria origem). */
  skipReturnTo?: boolean;
}

/**
 * Linha inteira clicável de um aviso: alvo de toque alto no celular,
 * seta à direita e retorno automático para a tela de origem.
 */
export function AvisoLink({
  to,
  children,
  className,
  chevron = true,
  skipReturnTo = false,
  'aria-label': ariaLabel,
}: AvisoLinkProps) {
  const location = useLocation();
  const href = skipReturnTo ? to : withReturnTo(to, currentLocationPath(location.pathname, location.search));

  return (
    <Link
      to={href}
      aria-label={ariaLabel}
      className={cn(
        'group flex min-h-11 w-full items-center gap-2 rounded-md text-left outline-none',
        'hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
        className,
      )}
    >
      <span className="min-w-0 flex-1">{children}</span>
      {chevron ? (
        <CaretRight
          className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
          weight="bold"
          aria-hidden="true"
        />
      ) : null}
    </Link>
  );
}
