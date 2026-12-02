import * as React from 'react';
import { cn } from '@/lib/utils';
import { TONE_CLASS, TONE_DOT, type StatusTone } from '@/lib/statusTone';

export interface StatusPillProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone: StatusTone;
  /** Esconde o ponto (use só se o texto já deixa o estado óbvio). */
  semPonto?: boolean;
}

/** Pílula de status: ponto + texto, 12 px, alvo de leitura no celular. Cor = estado. */
export function StatusPill({ tone, semPonto, className, children, ...rest }: StatusPillProps) {
  return (
    <span
      data-status-tone={tone}
      className={cn(
        'inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-semibold leading-none',
        TONE_CLASS[tone],
        className,
      )}
      {...rest}
    >
      {!semPonto && <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', TONE_DOT[tone])} />}
      {children}
    </span>
  );
}
