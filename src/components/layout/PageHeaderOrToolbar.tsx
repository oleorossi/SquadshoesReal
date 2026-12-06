import type { ComponentProps } from 'react';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { cn } from '@/lib/utils';

type HeaderProps = ComponentProps<typeof EditorialPageHeader>;

export interface PageHeaderOrToolbarProps extends HeaderProps {
  /**
   * Tela embutida numa aba de outra página (ex.: Ordens de compra › Todas):
   * o título já está no cabeçalho da página-mãe, então só as ações aparecem,
   * numa barra compacta alinhada à direita. Sem ações, não renderiza nada.
   */
  embedded?: boolean;
}

/** Cabeçalho editorial da página ou, embutida, só a barra de ações. */
export function PageHeaderOrToolbar({ embedded = false, ...props }: PageHeaderOrToolbarProps) {
  if (!embedded) return <EditorialPageHeader {...props} />;
  if (!props.actions) return null;
  return (
    <div
      className={cn('flex flex-wrap items-center justify-end gap-2', props.className)}
      data-embedded-toolbar
    >
      {props.actions}
    </div>
  );
}
