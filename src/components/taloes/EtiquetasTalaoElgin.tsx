import { useMemo } from 'react';
import { DownloadSimple, Tag } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import type { Talao, TalaoOp } from '@/lib/taloes';
import { etiquetasDoTalao, nomeArquivoZplTalao, paresDeEtiquetas, zplEtiquetasTalao } from '@/lib/etiquetaTalaoElgin';
import { AvancoEtiquetas } from '@/components/taloes/EtiquetaTalaoElginPrintWork';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  itens: Array<{ op: TalaoOp; talao: Talao }>;
  titulo: string;
}

/** Etiquetas Elgin dos corrugados de um ou mais talões. Só gera arquivo; nada é gravado. */
export function EtiquetasTalaoElginDialog({ open, onOpenChange, itens, titulo }: Props) {
  const labels = useMemo(() => itens.flatMap(({ op, talao }) => etiquetasDoTalao(op, talao)), [itens]);
  const pares = useMemo(() => paresDeEtiquetas(labels), [labels]);

  const baixar = () => {
    if (!labels.length) { toast.error('Nenhum corrugado nesse talão.'); return; }
    const blob = new Blob([zplEtiquetasTalao(labels)], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nomeArquivoZplTalao(titulo);
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success(`${labels.length} etiqueta(s) · ${pares.length} avanço(s) · ${a.download}`);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl gap-3 overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Tag className="h-5 w-5" aria-hidden /> Etiquetas Elgin · {titulo}
          </DialogTitle>
          <DialogDescription>
            1 etiqueta por corrugado da Palmilha, com o código do talão. O número do corrugado é só texto: não tem código próprio nem bipe.
            Mídia 106×30 (2 × 50×30, vão 6 mm) na L42 Pro: baixe o .zpl e envie no Gerenciador / DirectPrint.
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {itens.length} talão(ões) · <strong className="text-foreground">{labels.length} etiqueta(s)</strong> · {pares.length} avanço(s)
          {labels.some((l) => l.sobra) ? ' · último corrugado menor marcado SOBRA' : ''}
        </p>
        <div className="flex flex-col items-center gap-2 overflow-x-auto rounded-md border border-border bg-[#ece8de] p-2">
          {pares.slice(0, 12).map((par) => <AvancoEtiquetas key={`${par[0].talao}-${par[0].n}`} par={par} px={3} />)}
          {pares.length > 12 && <p className="text-xs text-muted-foreground">… e mais {pares.length - 12} avanço(s) no arquivo.</p>}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" className="min-h-11" onClick={() => onOpenChange(false)}>Fechar</Button>
          <Button className="min-h-11 gap-2" onClick={baixar} disabled={!labels.length}>
            <DownloadSimple className="h-4 w-4" aria-hidden /> Baixar .zpl
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
