import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  CircleNotch as Loader2,
  ShareNetwork,
  DownloadSimple,
  FilePdf,
  X,
} from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import {
  downloadPdfFile,
  openPdfInSafari,
  sharePdfFile,
} from '@/lib/pdfDelivery';
import {
  cancelPdfDelivery,
  clearPdfShareFailed,
  closePdfDelivery,
  getPdfDeliveryState,
  markPdfShareFailed,
  pdfDeliveryStageText,
  subscribePdfDelivery,
} from '@/lib/pdfDeliveryStore';
import { toast } from 'sonner';

function usePdfDeliveryState() {
  return useSyncExternalStore(subscribePdfDelivery, getPdfDeliveryState, getPdfDeliveryState);
}

/**
 * Host global do overlay iOS de PDF. Montar uma vez em App.
 * Fora do iOS o store quase nunca abre — o host fica inerte.
 *
 * Sem prévia embutida: WebKit/PWA não pinta PDF em iframe+blob (quadro preto).
 * "Abrir no Safari" usa a URL do job; sem URL, cai no Compartilhar.
 */
export default function PdfDeliveryHost() {
  const state = usePdfDeliveryState();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!state.open) setBusy(false);
  }, [state.open]);

  if (!state.open) return null;

  const onShare = async () => {
    if (!state.bytes || busy) return;
    setBusy(true);
    try {
      await sharePdfFile(state.bytes, state.filename, state.title);
      clearPdfShareFailed();
      toast.success('PDF enviado para a folha de compartilhar.');
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'AbortError') {
        // Usuário fechou a folha — não é falha.
        return;
      }
      markPdfShareFailed();
      toast.error(err instanceof Error ? err.message : 'Não foi possível compartilhar o PDF.');
    } finally {
      setBusy(false);
    }
  };

  const onRetryDownload = () => {
    if (!state.bytes) return;
    try {
      downloadPdfFile(state.bytes, state.filename);
      toast('Se o arquivo não aparecer em Downloads, use Compartilhar → Salvar em Arquivos.', {
        duration: 8_000,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Falha ao tentar baixar.');
    }
  };

  const onOpenSafari = async () => {
    if (!state.bytes || busy) return;

    if (state.safariUrl) {
      setBusy(true);
      try {
        await openPdfInSafari(state.safariUrl);
        return;
      } catch {
        // Plano B: Compartilhar (já validado no PWA).
        toast('Não abriu no Safari — abrindo compartilhar…', { duration: 4_000 });
        try {
          await sharePdfFile(state.bytes, state.filename, state.title);
          clearPdfShareFailed();
          toast.success('PDF enviado para a folha de compartilhar.');
        } catch (shareErr) {
          const name = shareErr instanceof Error ? shareErr.name : '';
          if (name !== 'AbortError') {
            markPdfShareFailed();
            toast.error(
              shareErr instanceof Error
                ? shareErr.message
                : 'Não foi possível compartilhar o PDF.',
            );
          }
        }
        return;
      } finally {
        setBusy(false);
      }
    }

    // Sem URL de servidor (jsPDF / etiquetas): Abrir = Compartilhar.
    await onShare();
  };

  return (
    <div
      className="fixed inset-0 z-modal flex items-end justify-center bg-black/80 p-4 pt-[max(1rem,env(safe-area-inset-top,0px))] pb-[max(1rem,env(safe-area-inset-bottom,0px))] sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pdf-delivery-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && state.phase !== 'generating') {
          closePdfDelivery();
        }
      }}
    >
      <div className="w-full max-w-md rounded-lg border border-border bg-card p-5 shadow-lg">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
              Squad Shoes
            </p>
            <h2 id="pdf-delivery-title" className="font-display text-2xl uppercase leading-none tracking-wide text-foreground">
              {state.title}
            </h2>
          </div>
          {state.phase !== 'generating' && (
            <button
              type="button"
              className="flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted/40 hover:text-foreground"
              aria-label="Fechar"
              onClick={() => closePdfDelivery()}
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {state.phase === 'generating' && (
          <div className="space-y-4 py-2 text-center">
            <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" aria-hidden />
            <p className="text-sm text-foreground">{state.progress || pdfDeliveryStageText(state.stage)}</p>
            <p className="text-xs text-muted-foreground">Não feche o app enquanto gera.</p>
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => cancelPdfDelivery()}
            >
              Cancelar
            </Button>
          </div>
        )}

        {state.phase === 'error' && (
          <div className="space-y-4">
            <p className="text-sm text-destructive">{state.error || 'Não foi possível gerar o PDF.'}</p>
            <Button type="button" className="w-full" onClick={() => closePdfDelivery()}>
              Concluído
            </Button>
          </div>
        )}

        {state.phase === 'ready' && (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              O arquivo está pronto. Compartilhe ou salve pela folha do iPhone, ou abra no Safari pra conferir.
            </p>
            <Button
              type="button"
              className="w-full gap-2"
              data-dialog-primary="true"
              disabled={busy || !state.bytes}
              onClick={() => void onShare()}
            >
              <ShareNetwork className="h-4 w-4" />
              Compartilhar ou salvar
            </Button>
            <Button
              type="button"
              variant="outline"
              className="w-full gap-2"
              disabled={busy || !state.bytes}
              onClick={() => void onOpenSafari()}
            >
              <FilePdf className="h-4 w-4" />
              Abrir no Safari
            </Button>
            {state.shareFailed && (
              <Button
                type="button"
                variant="outline"
                className="w-full gap-2"
                disabled={!state.bytes}
                onClick={onRetryDownload}
              >
                <DownloadSimple className="h-4 w-4" />
                Tentar baixar de novo
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              className="w-full"
              onClick={() => closePdfDelivery()}
            >
              Concluído
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
