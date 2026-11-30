import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from '@phosphor-icons/react';

import { cn } from "@/lib/utils";
import { ModalCloseAnchor, modalCloseButtonClassName } from "@/components/ui/modal-close-button";

const Dialog = DialogPrimitive.Root;

const DialogTrigger = DialogPrimitive.Trigger;

const DialogPortal = DialogPrimitive.Portal;

const DialogClose = DialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      "fixed inset-0 z-modal bg-black/80 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className,
    )}
    {...props}
  />
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

/**
 * Quando Dialog está aberto, Enter aciona o botão primário declarado:
 *   - <button type="submit"> (forms já fazem isso nativamente, mas alguns
 *     Dialogs põem o submit-equivalent sem form wrapping)
 *   - Elemento com data-dialog-primary="true" (atribua explicitamente no
 *     botão "Salvar"/"Confirmar"/"Adicionar" pra ativar)
 *
 * Ignora:
 *   - Enter em <textarea> (newline)
 *   - Enter com Shift/Ctrl/Alt/Meta (atalhos reservados)
 *   - Dialog que já tem <form> com submit listener (deixa o form nativo agir)
 */
function handleDialogEnter(e: React.KeyboardEvent<HTMLDivElement>) {
  if (e.key !== "Enter") return;
  if (e.defaultPrevented) return;
  if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
  const target = e.target as HTMLElement;
  if (target.tagName === "TEXTAREA") return;
  // Enter num botão focado ativa o PRÓPRIO botão (Cancelar, X, SelectTrigger…)
  // — nunca sequestrar pro primário, senão "Cancelar" vira "Salvar" no teclado
  if (target.tagName === "BUTTON" || target.closest('[aria-haspopup],[role="combobox"]')) return;
  // Se está dentro de form, deixa o submit nativo agir (não interfere)
  if (target.closest("form")) return;
  // Procura botão primário explícito
  const primary =
    e.currentTarget.querySelector<HTMLButtonElement>(
      '[data-dialog-primary="true"]',
    ) ||
    e.currentTarget.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (primary && !primary.disabled) {
    e.preventDefault();
    primary.click();
  }
}

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    /** Esconde o X padrão (16px, canto) — use quando o diálogo traz o próprio fechar. */
    hideCloseButton?: boolean;
  }
>(({ className, children, onKeyDown, hideCloseButton = false, ...props }, ref) => (
  <DialogPortal>
    <DialogOverlay />
    <DialogPrimitive.Content
      ref={ref}
      className={cn(
        // Industrial Editorial Pro (22/05/2026): dialog com borda 2px decisive
        // INK em vez de shadow-lg, rounded-sm (era lg). Bg PAPER (background).
        // Sem zoom/slide animations excessivas — só fade.
        // max-h em dvh (não vh): no mobile o vh inclui a barra do browser e o
        // rodapé do dialog (botões de confirmação) ficaria escondido sob ela.
        // flex-col (não grid): o X sticky fica fora do fluxo de rolagem.
        // overflow-y-auto no próprio painel + âncora sticky no topo: o botão
        // Fechar permanece visível no iPhone mesmo com conteúdo longo.
        "fixed left-[50%] top-[50%] z-modal flex flex-col w-[95vw] max-w-3xl translate-x-[-50%] translate-y-[-50%] gap-2.5 sm:gap-3 border-[2px] border-foreground bg-background p-3 sm:p-4 duration-150 max-h-[min(90dvh,calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)))] overflow-y-auto overscroll-contain data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 rounded-sm",
        className,
      )}
      onKeyDown={(e) => {
        handleDialogEnter(e);
        onKeyDown?.(e);
      }}
      {...props}
    >
      {!hideCloseButton && (
        <ModalCloseAnchor>
          <DialogPrimitive.Close aria-label="Fechar diálogo" className={modalCloseButtonClassName}>
            <X className="h-5 w-5" aria-hidden="true" />
            <span className="sr-only">Fechar</span>
          </DialogPrimitive.Close>
        </ModalCloseAnchor>
      )}
      {children}
    </DialogPrimitive.Content>
  </DialogPortal>
));
DialogContent.displayName = DialogPrimitive.Content.displayName;

const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col space-y-1.5 text-center sm:text-left", className)} {...props} />
);
DialogHeader.displayName = "DialogHeader";

// `sm:flex-wrap` (29/07/2026): sem ele a fileira de botões é indivisível e vira
// a largura MÍNIMA do DialogContent — que é grid, então a coluna estica até o
// rodapé e arrasta junto todos os irmãos (cards, alerts), cortando o que passa
// da moldura. Sintoma no SectorOverloadDialog (4 botões p/ admin): scroll
// horizontal dentro do modal e conteúdo invisível à direita.
const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end", className)} {...props} />
);
DialogFooter.displayName = "DialogFooter";

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  // Industrial Editorial Pro: título em ed-display (Anton uppercase) com
  // tamanho compacto. Espelha a hierarquia do EditorialPageHeader.
  <DialogPrimitive.Title
    ref={ref}
    className={cn("ed-display text-2xl text-foreground leading-none", className)}
    {...props}
  />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description ref={ref} className={cn("text-sm text-muted-foreground", className)} {...props} />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogClose,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
