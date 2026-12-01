import { useMemo, useState } from 'react';
import { CircleNotch, FilePdf, Tag } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import type { Talao, TalaoOp } from '@/lib/taloes';
import { ETIQUETA_TALAO_PAGINA_MM, etiquetasDoTalao, gerarPdfEtiquetasTalao, nomeArquivoPdfTalao, paresDeEtiquetas } from '@/lib/etiquetaTalaoElgin';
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

  const [gerando, setGerando] = useState(false);
  const { largura, altura } = ETIQUETA_TALAO_PAGINA_MM;

  /** PDF vetorial: no Mac/Windows baixa e abre no visualizador; no iPhone/iPad abre a folha de ações. */
  const baixarPdf = async () => {
    if (!labels.length) { toast.error('Nenhum corrugado nesse talão.'); return; }
    setGerando(true);
    try {
      const doc = await gerarPdfEtiquetasTalao(labels);
      const { deliverJsPdf } = await import('@/lib/pdfDelivery');
      deliverJsPdf(doc, nomeArquivoPdfTalao(titulo), `Etiquetas ${titulo}`);
      toast.success(`${labels.length} etiqueta(s) · ${pares.length} página(s) de ${largura} × ${altura} mm`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível gerar o PDF.');
    } finally {
      setGerando(false);
    }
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
            PDF de {largura} × {altura} mm (2 etiquetas 50 × 30 lado a lado) que abre no Mac, no iPhone e no iPad.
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
        <div className="rounded-md border border-border bg-muted/40 p-3 text-xs leading-relaxed">
          <strong className="text-foreground">Imprimir no Mac:</strong> abra o PDF no Pré-visualização › Arquivo › Imprimir › impressora Elgin L42 Pro ›
          Tamanho do papel <strong>{largura} × {altura} mm</strong> (em Tamanhos Personalizados, margens 0) › Escala <strong>100%</strong>, sem ajustar à página.
          No iPhone/iPad: Compartilhar › Imprimir, ou envie o PDF para o Mac.
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" className="min-h-11" onClick={() => onOpenChange(false)}>Fechar</Button>
          <Button className="min-h-11 gap-2" onClick={() => void baixarPdf()} disabled={!labels.length || gerando}>
            {gerando ? <CircleNotch className="h-4 w-4 animate-spin" aria-hidden /> : <FilePdf className="h-4 w-4" aria-hidden />} Baixar PDF
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
