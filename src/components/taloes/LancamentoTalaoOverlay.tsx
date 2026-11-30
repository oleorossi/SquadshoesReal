import { X } from '@phosphor-icons/react';
import { ModalCloseAnchor, modalCloseButtonClassName } from '@/components/ui/modal-close-button';
import { LancamentoTalao } from '@/components/taloes/LancamentoTalao';
import type { Grade, Talao, TalaoOp } from '@/lib/taloes';

interface Props {
  op: TalaoOp;
  talao: Talao;
  stage: string;
  onStageChange: (stage: string) => void;
  onLancar: (sizes: Grade) => Promise<void> | void;
  onClose: () => void;
  onImprimir?: () => void;
  busy?: boolean;
  bloqueio?: string | null;
  travarSetor?: boolean;
}

/**
 * No celular: tela cheia com X fixo (fora do recorte do iPhone).
 * No computador (lg): painel estático, no fluxo da página.
 */
export function LancamentoTalaoOverlay({
  op, talao, stage, onStageChange, onLancar, onClose, onImprimir, busy, bloqueio, travarSetor,
}: Props) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Lançamento do talão"
      data-lancamento-overlay="1"
      className="fixed inset-0 z-modal flex flex-col bg-background p-3 pt-[max(0.75rem,env(safe-area-inset-top,0px))] pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] lg:static lg:inset-auto lg:z-auto lg:bg-transparent lg:p-0"
    >
      <ModalCloseAnchor className="lg:hidden">
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar lançamento"
          className={modalCloseButtonClassName}
        >
          <X className="h-5 w-5" aria-hidden="true" />
          <span className="sr-only">Fechar</span>
        </button>
      </ModalCloseAnchor>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain lg:overflow-visible">
        <LancamentoTalao
          op={op}
          talao={talao}
          stage={stage}
          onStageChange={onStageChange}
          onLancar={onLancar}
          onImprimir={onImprimir}
          busy={busy}
          bloqueio={bloqueio}
          travarSetor={travarSetor}
        />
      </div>
    </div>
  );
}
